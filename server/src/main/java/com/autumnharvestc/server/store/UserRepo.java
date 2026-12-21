package com.autumnharvestc.server.store;

import org.springframework.dao.EmptyResultDataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.RowMapper;
import org.springframework.jdbc.support.GeneratedKeyHolder;
import org.springframework.jdbc.support.KeyHolder;
import org.springframework.stereotype.Repository;

import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Objects;
import java.util.Optional;

/**
 * users 表仓储（用例化方法，禁泛用 DAO——裁定 C）。
 * 事务边界约定：本任务不引 @Transactional；方法内均为单条 SQL。
 * insert 双分支（规格 2026-09-09 BIGINT 化，全局不变量 4/6）：identity = 不带 id 插入 +
 * GeneratedKeyHolder 取回生成键回填；appAssigned = nextId() 显式带 id 插入（外部策略预留）。
 */
@Repository
public class UserRepo {

    private static final String INSERT_SQL = """
            INSERT INTO users (username, password_hash, display_name, role, disabled, created_at)
            VALUES (?, ?, ?, ?, ?, ?)
            """;

    private static final String INSERT_WITH_ID_SQL = """
            INSERT INTO users (id, username, password_hash, display_name, role, disabled, created_at)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """;

    private final JdbcTemplate jdbc;
    private final IdGeneration ids;

    public UserRepo(JdbcTemplate jdbc, IdGeneration ids) {
        this.jdbc = jdbc;
        this.ids = ids;
    }

    private static final RowMapper<UserAccount> MAPPER = UserRepo::mapRow;

    /** users 表行数（部署线 D6：管理员启动引导判空专用，禁他处泛用）。 */
    public long count() {
        Long n = jdbc.queryForObject("SELECT COUNT(*) FROM users", Long.class);
        return n == null ? 0L : n;
    }

    /** 是否存在启用中的平台超管（启动重引导判据：有超管则引导让位，防超管丢失锁死）。 */
    public boolean existsSuperadmin() {
        Long n = jdbc.queryForObject(
                "SELECT COUNT(*) FROM users WHERE role = 'SUPERADMIN' AND disabled = FALSE", Long.class);
        return n != null && n > 0;
    }

    /**
     * 注册落库，返回补全 id 的新记录（全局不变量 6）。username 唯一约束冲突以
     * DuplicateKeyException 上抛，服务层转 409 username_taken。
     */
    public UserAccount insert(UserAccount user) {
        OffsetDateTime createdAt = OffsetDateTime.ofInstant(user.createdAt(), ZoneOffset.UTC);
        if (ids.appAssigned()) {
            long assigned = ids.nextId();
            jdbc.update(INSERT_WITH_ID_SQL, assigned, user.username(), user.passwordHash(),
                    user.displayName(), user.role().name(), user.disabled(), createdAt);
            return user.withId(assigned);
        }
        KeyHolder keyHolder = new GeneratedKeyHolder();
        jdbc.update(con -> {
            PreparedStatement ps = con.prepareStatement(INSERT_SQL, new String[]{"id"});
            ps.setString(1, user.username());
            ps.setString(2, user.passwordHash());
            ps.setString(3, user.displayName());
            ps.setString(4, user.role().name());
            ps.setBoolean(5, user.disabled());
            ps.setObject(6, createdAt);
            return ps;
        }, keyHolder);
        // 生成键形态随驱动可能是 BigInteger/Long，统一 .longValue()
        Number key = Objects.requireNonNull(keyHolder.getKey(), "users INSERT 未返回生成主键");
        return user.withId(key.longValue());
    }

    /** 账号管理（规格§2）：全量清单（created_at 升序）。 */
    public List<UserAccount> findAll() {
        return jdbc.query("""
                SELECT id, username, password_hash, display_name, role, disabled, created_at
                FROM users ORDER BY created_at, id
                """, MAPPER);
    }

    /** Read display fields and their CAS revision together. No password material in the list. */
    public record AccountSummary(Long id,String username,String displayName,PlatformRole role,boolean disabled,
                                 java.time.Instant createdAt,long revision) {}
    private static final String SUMMARY_SQL =
            "SELECT id,username,display_name,role,disabled,created_at,state_revision FROM users ";
    private static final RowMapper<AccountSummary> SUMMARY_MAPPER = (rs,i)->new AccountSummary(
            rs.getLong(1),rs.getString(2),rs.getString(3),PlatformRole.of(rs.getString(4)),
            rs.getBoolean(5),rs.getObject(6,OffsetDateTime.class).toInstant(),rs.getLong(7));

    public List<AccountSummary> summaries() {
        return jdbc.query(SUMMARY_SQL + "ORDER BY created_at,id", SUMMARY_MAPPER);
    }

    public record AccountPage(int total, int matched, int offset, int pageSize, List<AccountSummary> items) {}

    /** LOCATE treats percent and underscore as literal characters, matching the account search box. */
    public AccountPage summaryPage(String term, String role, String status, int offset) {
        final int size = 50;
        String filter = """
                (?='' OR LOCATE(?,LOWER(username))>0 OR LOCATE(?,LOWER(display_name))>0)
                AND (?='' OR role=?) AND (?='' OR disabled=?)
                """;
        Object[] args = {term, term, term, role, role, status, status.equals("disabled")};
        var counts = jdbc.queryForObject("SELECT COUNT(*), COUNT(CASE WHEN "+filter+" THEN 1 END) FROM users",
                (rs,i)->new int[]{rs.getInt(1),rs.getInt(2)},args);
        int start = Math.min(offset, Math.max(0, counts[1]-1)/size*size);
        var query = java.util.Arrays.copyOf(args,args.length+2);
        query[args.length] = size;
        query[args.length+1] = start;
        var rows = jdbc.query(SUMMARY_SQL + "WHERE " + filter + "ORDER BY created_at,id LIMIT ? OFFSET ?", SUMMARY_MAPPER, query);
        return new AccountPage(counts[0], counts[1], start, size, rows);
    }

    public void setDisabled(Long id, boolean disabled) {
        jdbc.update("UPDATE users SET disabled = ? WHERE id = ?", disabled, id);
    }

    public long stateRevision(Long id) {
        return jdbc.queryForObject("SELECT state_revision FROM users WHERE id=?",Long.class,id);
    }
    public boolean departed(Long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject("SELECT departed FROM users WHERE id=?",Boolean.class,id));
    }
    public boolean directoryDeparted(Long id) {
        return Boolean.TRUE.equals(jdbc.queryForObject(
                "SELECT EXISTS(SELECT 1 FROM external_identity WHERE user_id=? AND departed)",Boolean.class,id));
    }
    public void retainManualHold(Long id) {
        jdbc.update("UPDATE external_identity SET manual_hold=TRUE WHERE user_id=? AND departed",id);
    }
    public void markDeparture(Long id,boolean departed) {
        jdbc.update("UPDATE users SET departed=? WHERE id=?",departed,id);
    }
    public int compareAndSetDisabled(Long id,boolean disabled,long expectedRevision) {
        return jdbc.update("UPDATE users SET disabled=?,state_revision=state_revision+1,activation_hash=NULL,activation_email=NULL,recovery_hash=NULL,recovery_factor=FALSE,activation_expires_at=NULL WHERE id=? AND state_revision=?",disabled,id,expectedRevision);
    }
    public Optional<UserAccount> lockById(Long id) {
        var rows=jdbc.query("SELECT id,username,password_hash,display_name,role,disabled,created_at FROM users WHERE id=? FOR UPDATE",MAPPER,id);
        return rows.stream().findFirst();
    }

    public void updatePassword(Long id, String passwordHash) {
        jdbc.update("""
            UPDATE users SET password_hash=?, temporary_until=NULL, activation_hash=NULL,activation_email=NULL,recovery_hash=NULL,recovery_factor=FALSE,
                activation_expires_at=NULL, pending_bootstrap=FALSE WHERE id=?
            """,passwordHash,id);
    }

    public void requireChange(Long id) {
        jdbc.update("UPDATE users SET temporary_until=DATEADD('HOUR',1,CURRENT_TIMESTAMP) WHERE id=?",id);
    }

    public Optional<java.time.Instant> temporaryUntil(Long id) {
        return jdbc.query("SELECT temporary_until FROM users WHERE id=? AND temporary_until IS NOT NULL",
                (rs,i) -> rs.getObject(1,OffsetDateTime.class).toInstant(),id).stream().findFirst();
    }

    public void markPendingBootstrap(Long id) {
        jdbc.update("UPDATE users SET pending_bootstrap=TRUE WHERE id=?",id);
    }

    public void provisionBootstrap(String codeHash) {
        jdbc.update("""
            UPDATE users SET activation_hash=?,activation_email=NULL,recovery_hash=NULL,recovery_factor=FALSE, activation_expires_at=DATEADD('MINUTE',30,CURRENT_TIMESTAMP)
            WHERE pending_bootstrap AND NOT disabled AND role='SUPERADMIN'
              AND (activation_hash IS NULL OR activation_hash<>?)
            """,codeHash,codeHash);
    }

    public void offerActivation(Long id,String codeHash,java.time.Instant expiresAt) {
        jdbc.update("UPDATE users SET activation_hash=?,activation_email=NULL,recovery_hash=NULL,recovery_factor=FALSE, activation_expires_at=? WHERE id=?",
                codeHash,expiresAt.atOffset(ZoneOffset.UTC),id);
    }

    public Optional<Long> lockActivation(String codeHash) {
        return jdbc.query("""
            SELECT id FROM users WHERE activation_hash=? AND NOT disabled
              AND activation_expires_at>CURRENT_TIMESTAMP FOR UPDATE
            """,(rs,i) -> rs.getLong(1),codeHash).stream().findFirst();
    }

    /** 登录用：按用户名精确查找。 */
    public Optional<UserAccount> findByUsername(String username) {
        List<UserAccount> rows = jdbc.query("""
                SELECT id, username, password_hash, display_name, role, disabled, created_at
                FROM users WHERE username = ?
                """, MAPPER, username);
        return rows.isEmpty() ? Optional.empty() : Optional.of(rows.get(0));
    }

    /** 成员候选搜索（规格 2026-09-09 成员搜索）：username/display_name 大小写不敏感包含匹配，
     * 排除已有成员与停用账号，username 升序截前 limit 条。LIKE 通配符转义防关键字注入语义。
     * workspaceId 为 workspaces.id（2026-09-09 BIGINT 化，任务 3 收口 Long）。 */
    public List<UserAccount> searchCandidates(Long workspaceId, String keyword, int limit) {
        String escaped = keyword.toLowerCase()
                .replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_");
        String like = "%" + escaped + "%";
        return jdbc.query("""
                SELECT u.id, u.username, u.password_hash, u.display_name, u.role, u.disabled, u.created_at
                FROM users u
                WHERE u.disabled = FALSE
                  AND NOT EXISTS (SELECT 1 FROM memberships m
                                  WHERE m.workspace_id = ? AND m.user_id = u.id)
                  AND (LOWER(u.username) LIKE ? ESCAPE '\\' OR LOWER(u.display_name) LIKE ? ESCAPE '\\')
                ORDER BY u.username
                LIMIT ?
                """, MAPPER, workspaceId, like, like, limit);
    }

    /** 认证过滤器装载身份：token → userId → 用户（/me 与受保护端点共用）。 */
    public Optional<UserAccount> findById(Long id) {
        try {
            return Optional.ofNullable(jdbc.queryForObject("""
                    SELECT id, username, password_hash, display_name, role, disabled, created_at
                    FROM users WHERE id = ?
                    """, MAPPER, id));
        } catch (EmptyResultDataAccessException ex) {
            return Optional.empty();
        }
    }

    private static UserAccount mapRow(ResultSet rs, int rowNum) throws SQLException {
        return new UserAccount(
                rs.getLong("id"),
                rs.getString("username"),
                rs.getString("password_hash"),
                rs.getString("display_name"),
                PlatformRole.of(rs.getString("role")),
                rs.getBoolean("disabled"),
                rs.getObject("created_at", OffsetDateTime.class).toInstant());
    }
}
