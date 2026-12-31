package com.autumnharvestc.server.store;

import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.core.Ordered;
import org.springframework.jdbc.core.ConnectionCallback;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.jdbc.core.namedparam.NamedParameterJdbcTemplate;
import org.springframework.jdbc.datasource.SingleConnectionDataSource;
import org.springframework.jdbc.support.JdbcTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.stereotype.Repository;

import java.sql.ResultSet;
import java.sql.SQLException;
import java.time.OffsetDateTime;
import java.time.Instant;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.Optional;

/**
 * tokens 表仓储（用例化方法——裁定 C）：哈希查找只认「未吊销且未过期」的令牌（规格 m3 §2 D4）。
 * 过期判定以应用时钟为参（可测试性）；时间统一 UTC。
 */
@Repository
public class TokenRepo {

    private static final Logger log = LoggerFactory.getLogger(TokenRepo.class);
    private final JdbcTemplate jdbc;
    @org.springframework.beans.factory.annotation.Autowired(required=false)
    private java.time.Clock clock=java.time.Clock.systemUTC();

    public Instant now(){return clock.instant().truncatedTo(java.time.temporal.ChronoUnit.MICROS);}
    private static OffsetDateTime utc(Instant at){return at==null?null:at.atOffset(ZoneOffset.UTC);}
    @org.springframework.beans.factory.annotation.Value("${apicc.server.idle-timeout-minutes:60}")
    private int idleMinutes = 60;
    @org.springframework.beans.factory.annotation.Value("${apicc.identity.require-oidc:false}")
    private boolean requireOidc;
    @org.springframework.beans.factory.annotation.Value("${apicc.identity.emergency-admin:}")
    private String emergencyAdmin = "";

    // Re-evaluate persisted devices on every lookup, including browser resume and device lists.
    // A pre-upgrade password session must never become an audited emergency session implicitly.
    private static final String METHOD_ALLOWED = """
            AND (auth_method='oidc' OR (auth_method='password' AND ?=FALSE)
                OR (auth_method='emergency' AND ?=TRUE AND EXISTS (
                    SELECT 1 FROM users u WHERE u.id=tokens.user_id AND u.username=?
                      AND u.role='SUPERADMIN' AND u.disabled=FALSE)))
            """;

    // All readers (HTTP sessions, sharing and AI policy checks) must enforce the same issuer binding.
    // external_identity.user_id is unique. The join also keeps device lists to a single query.
    private static final String SESSION_SOURCE = """
            FROM tokens LEFT JOIN external_identity identity_link
              ON tokens.auth_method='oidc' AND identity_link.user_id=tokens.user_id
                 AND NOT identity_link.departed AND NOT identity_link.manual_hold
            """;

    @FunctionalInterface
    public interface OidcIssuers { boolean accepts(String issuer); }
    private final OidcIssuers issuers;

    public TokenRepo(JdbcTemplate jdbc, OidcIssuers issuers) {
        this.jdbc = jdbc;
        this.issuers = issuers;
    }

    private boolean trustedSource(ResultSet rs) throws SQLException {
        if (!"oidc".equals(rs.getString("auth_method"))) return true;
        String issuer = rs.getString("issuer");
        return issuer != null && issuers.accepts(issuer);
    }

    private record Session(TokenRecord token, boolean trusted) {}

    /** 登录签发落库（仅存 SHA-256 哈希）。token_hash 为主键，重复签发同哈希即约束冲突。 */
    public void insert(TokenRecord token) {
        jdbc.update("""
                INSERT INTO tokens (token_hash, user_id, expires_at, revoked, created_at, session_id, device_type, auth_method,
                    refresh_hash,remembered,access_issued_at,access_expires_at,access_minutes,idle_minutes)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                token.tokenHash(), token.userId(),
                OffsetDateTime.ofInstant(token.expiresAt(), ZoneOffset.UTC),
                token.revoked(),
                utc(token.createdAt()),token.sessionId(),token.device(),token.method(),
                token.refreshHash(),token.remember(),utc(token.createdAt()),utc(token.accessExpiresAt()),
                token.accessMinutes(),token.idleMinutes());
    }

    /** 认证过滤器用：按哈希取活动令牌——已吊销或已过期的令牌不返回（等效不存在 → 401）。 */
    public Optional<TokenRecord> findActiveByHash(String tokenHash) {
        return active(tokenHash,"desktop");
    }

    public Optional<TokenRecord> findBrowser(String tokenHash) {
        return active(tokenHash,"web");
    }

    private Optional<TokenRecord> active(String tokenHash,String device) {
        return lookup(tokenHash,device,false);
    }

    public Optional<TokenRecord> renewable(String hash,String device){
        return lookup(hash,device,true);
    }

    private Optional<TokenRecord> lookup(String hash,String device,boolean refresh) {
        var now=utc(now());
        String credential=refresh?"refresh_hash = ?":"token_hash = ? AND COALESCE(access_expires_at,expires_at)>?";
        var params=new java.util.ArrayList<Object>();
        params.add(hash);
        if(!refresh)params.add(now);
        java.util.Collections.addAll(params,device,now,idleMinutes,now,requireOidc,requireOidc,emergencyAdmin);
        List<Session> rows = jdbc.query("""
                SELECT tokens.*,identity_link.issuer
                """ + SESSION_SOURCE + " WHERE " + credential + """
                  AND device_type=? AND NOT revoked AND expires_at>?
                  AND DATEADD(MINUTE,COALESCE(idle_minutes,?),COALESCE(last_used_at,created_at))>?
                """ + METHOD_ALLOWED, (rs,i) -> new Session(mapRow(rs), trustedSource(rs)),
                params.toArray());
        if (rows.isEmpty()) return Optional.empty();
        Session session = rows.getFirst();
        if (!session.trusted()) {
            rejectSession(session.token().tokenHash());
            return Optional.empty();
        }
        return Optional.of(session.token());
    }

    /** Recheck the generation and both session deadlines in the same write that consumes the grant. */
    public boolean rotate(TokenRecord previous,TokenRecord next,Instant at) {
        var now=utc(at);
        return jdbc.update("""
            UPDATE tokens SET token_hash=?,refresh_hash=?,remembered=?,access_issued_at=?,access_expires_at=?,
                   access_minutes=?,idle_minutes=?,expires_at=?,last_used_at=GREATEST(COALESCE(last_used_at,created_at),?)
            WHERE token_hash=? AND refresh_hash=? AND NOT revoked AND expires_at>?
              AND DATEADD(MINUTE,idle_minutes,COALESCE(last_used_at,created_at))>?
              AND expires_at=? AND idle_minutes=? AND access_minutes=?
            """,next.tokenHash(),next.refreshHash(),next.remember(),now,utc(next.accessExpiresAt()),next.accessMinutes(),
                next.idleMinutes(),utc(next.expiresAt()),utc(next.lastUsedAt()),previous.tokenHash(),previous.refreshHash(),
                now,now,utc(previous.expiresAt()),previous.idleMinutes(),previous.accessMinutes())==1;
    }

    public void release(String hash) {
        jdbc.update("""
            UPDATE tokens SET revoked=TRUE,revocation_reason='revoked'
            WHERE refresh_hash=? AND device_type='desktop' AND NOT revoked
            """,hash);
    }

    public void revokeBrowser(String hash) {
        jdbc.update("UPDATE tokens SET revoked=TRUE,revocation_reason='revoked' WHERE token_hash=? AND device_type='web' AND NOT revoked",hash);
    }

    /** A deployment removing an issuer must invalidate even devices not used during that deployment. */
    public void revokeUntrustedOidc(Set<String> trusted) {
        String missing = trusted.isEmpty() ? "" : """
                 AND NOT EXISTS (SELECT 1 FROM external_identity x WHERE x.user_id=tokens.user_id
                     AND NOT x.departed AND NOT x.manual_hold AND x.issuer IN (:issuers))
                """;
        new NamedParameterJdbcTemplate(jdbc).update("""
                UPDATE tokens SET revoked=TRUE,revocation_reason='identity_changed' WHERE auth_method='oidc' AND NOT revoked
                """ + missing, Map.of("issuers",trusted));
    }

    private void rejectSession(String tokenHash) {
        if (!TransactionSynchronizationManager.isActualTransactionActive()) {
            revokeByHash(tokenHash,"identity_changed");
            return;
        }
        boolean readOnly = TransactionSynchronizationManager.isCurrentTransactionReadOnly();
        TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
            @Override public int getOrder() { return Ordered.HIGHEST_PRECEDENCE; }
            @Override public void afterCompletion(int status) {
                if (status == STATUS_UNKNOWN) {
                    log.error("身份源会话吊销未确认，请核对元数据库状态");
                    return;
                }
                if (status == STATUS_COMMITTED && !readOnly) return;
                try {
                    revokeAfterCompletion(tokenHash);
                } catch (RuntimeException failure) {
                    // Never replace the caller's failure or log its credential or JDBC parameters.
                    log.error("身份源会话吊销补偿失败，请核对元数据库状态（{}）",failure.getClass().getSimpleName());
                }
            }
        });
        // Prevent a second lookup in the same writable transaction from reviving this device.
        if (!readOnly) revokeByHash(tokenHash,"identity_changed");
    }

    private void revokeAfterCompletion(String tokenHash) {
        // The original JDBC transaction has ended and released its locks. Its connection is still
        // bound until Spring cleanup. Start a distinct short transaction on that same connection:
        // borrowing a second connection here can starve even a healthy single-connection pool.
        jdbc.execute((ConnectionCallback<Void>) connection -> {
            boolean readOnly = connection.isReadOnly();
            if (readOnly) connection.setReadOnly(false);
            try {
                var borrowed = new SingleConnectionDataSource(connection, true);
                var manager = new JdbcTransactionManager(borrowed);
                manager.setRollbackOnCommitFailure(true);
                var independent = new TransactionTemplate(manager);
                independent.setPropagationBehavior(TransactionDefinition.PROPAGATION_REQUIRES_NEW);
                independent.executeWithoutResult(tx ->
                        new JdbcTemplate(borrowed).update(
                                "UPDATE tokens SET revoked=TRUE,revocation_reason='identity_changed' WHERE token_hash=? AND NOT revoked", tokenHash));
            } finally {
                if (readOnly) connection.setReadOnly(true);
            }
            return null;
        });
    }

    /** Only validated requests advance activity. Never renew absolute expiry. */
    public Instant touch(String tokenHash) {
        var now=utc(now());
        int updated=jdbc.update("""
            UPDATE tokens SET last_used_at=? WHERE token_hash=? AND NOT revoked AND expires_at>?
              AND COALESCE(access_expires_at,expires_at)>?
              AND DATEADD(MINUTE,COALESCE(idle_minutes,?),COALESCE(last_used_at,created_at))>?
              AND COALESCE(last_used_at,created_at)<?
            """, now,tokenHash,now,now,idleMinutes,now,now.minusSeconds(10));
        return updated==1?now.toInstant():null;
    }

    public record Device(String sessionId, String device, String method, Instant createdAt, Instant lastUsedAt,
                         Instant expiresAt, boolean current, boolean active,Boolean providerLogout,int idleMinutes,Instant serverTime,
                         Instant accessExpiresAt, boolean remember) {
        public Device withProviderLogout(boolean allowed) {
            return new Device(sessionId,device,method,createdAt,lastUsedAt,expiresAt,current,active,allowed,idleMinutes,serverTime,
                    accessExpiresAt,remember);
        }
    }

    public List<Device> devices(long userId,String currentHash) {
        var now=utc(now());
        return jdbc.query("""
            SELECT session_id, device_type, auth_method, created_at, COALESCE(last_used_at,created_at),
                   expires_at, token_hash=?, NOT revoked AND expires_at>?
                     AND DATEADD(MINUTE,COALESCE(idle_minutes,?),COALESCE(last_used_at,created_at))>?
                     AND (refresh_hash IS NOT NULL OR COALESCE(access_expires_at,expires_at)>?)
            """ + METHOD_ALLOWED + ",identity_link.issuer,COALESCE(idle_minutes,?),COALESCE(access_expires_at,expires_at),remembered " + SESSION_SOURCE + """
            WHERE tokens.user_id=? ORDER BY (token_hash=?) DESC, revoked, created_at DESC LIMIT 100
            """, (rs,i) -> new Device(rs.getString(1),rs.getString(2),rs.getString(3),
                rs.getObject(4,OffsetDateTime.class).toInstant(),rs.getObject(5,OffsetDateTime.class).toInstant(),
                rs.getObject(6,OffsetDateTime.class).toInstant(),rs.getBoolean(7),rs.getBoolean(8) && trustedSource(rs),null,
                rs.getInt(10),now.toInstant(),rs.getObject(11,OffsetDateTime.class).toInstant(),rs.getBoolean(12)),
                currentHash,now,idleMinutes,now,now,requireOidc,requireOidc,emergencyAdmin,idleMinutes,userId,currentHash);
    }

    public boolean revokeDevice(long userId,String sessionId) {
        return jdbc.update("UPDATE tokens SET revoked=TRUE WHERE user_id=? AND session_id=? AND NOT revoked",userId,sessionId)==1;
    }

    public void revokeOthers(long userId,String sessionId) {
        jdbc.update("UPDATE tokens SET revoked=TRUE,revocation_reason='revoked' WHERE user_id=? AND session_id<>? AND NOT revoked",
                userId,sessionId);
    }

    /** 登出吊销：幂等（无行受影响不报错）。 */
    public void revokeByHash(String tokenHash) {
        revokeByHash(tokenHash,"revoked");
    }

    private void revokeByHash(String hash,String reason) {
        jdbc.update("UPDATE tokens SET revoked=TRUE,revocation_reason=? WHERE token_hash=? AND NOT revoked",reason,hash);
    }

    /** 停用账号时吊销其全部有效令牌（规格§2：停用=拒绝登录+吊销令牌）。 */
    public void revokeAllByUser(Long userId) {
        revokeAllByUser(userId, Revocation.REVOKED);
    }

    public enum Revocation { REVOKED, ACCOUNT_DISABLED, PASSWORD_CHANGED, IDENTITY_CHANGED }
    public void revokeAllByUser(Long userId, Revocation reason) {
        jdbc.update("UPDATE tokens SET revoked=TRUE,revocation_reason=? WHERE user_id=? AND NOT revoked",
                reason.name().toLowerCase(java.util.Locale.ROOT),userId);
    }

    /** Only for the controlled server log. Do not return the classification to an unauthenticated client. */
    public void recordRejection(String hash,boolean browser) {
        recordRejection(hash,browser,false);
    }

    public void recordRejection(String hash,boolean browser,boolean refresh) {
        var now=utc(now());
        String device=browser?"web":"desktop";
        var category=jdbc.query("""
            SELECT CASE WHEN u.disabled THEN 'account_disabled'
              WHEN t.revoked THEN COALESCE(t.revocation_reason,'revoked')
              WHEN t.expires_at<=? THEN 'absolute_expiry'
              WHEN DATEADD(MINUTE,COALESCE(t.idle_minutes,?),COALESCE(t.last_used_at,t.created_at))<=? THEN 'idle_expiry'
              WHEN NOT ? AND t.access_expires_at<=? THEN 'access_expiry'
              ELSE 'identity_changed' END
            FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.device_type=? AND
            """+(refresh?"t.refresh_hash=?":"t.token_hash=?"),(rs,i)->rs.getString(1),now,idleMinutes,now,refresh,now,device,hash);
        if (category.isEmpty()) return;
        String reason=category.getFirst();
        if (!Set.of("account_disabled","revoked","absolute_expiry","idle_expiry","access_expiry","identity_changed","password_changed").contains(reason)) reason="revoked";
        log.info("session stage={} client={} reason={} correlation={} serverTime={}",
                refresh?"refresh":"authenticate",device,reason,java.util.UUID.randomUUID(),now);
    }

    private static TokenRecord mapRow(ResultSet rs) throws SQLException {
        var created=rs.getObject("created_at",OffsetDateTime.class).toInstant();
        var used=rs.getObject("last_used_at",OffsetDateTime.class);
        var access=rs.getObject("access_expires_at",OffsetDateTime.class);
        return new TokenRecord(
                rs.getString("token_hash"),
                rs.getLong("user_id"),
                rs.getObject("expires_at", OffsetDateTime.class).toInstant(),
                rs.getBoolean("revoked"),
                created,rs.getString("session_id"),rs.getString("device_type"),rs.getString("auth_method"),
                used==null?created:used.toInstant(),rs.getString("refresh_hash"),rs.getBoolean("remembered"),
                access==null?null:access.toInstant(),rs.getObject("access_minutes",Integer.class),rs.getObject("idle_minutes",Integer.class));
    }
}
