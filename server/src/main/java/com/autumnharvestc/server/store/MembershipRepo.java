package com.autumnharvestc.server.store;

import com.autumnharvestc.server.core.Role;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;

import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.List;
import java.util.Optional;

/**
 * memberships 表仓储（用例化方法——裁定 C）：加入/改角色/查角色。
 * 权限矩阵（谁能改谁）在服务层校验；本仓储只保证角色列与 CHECK 约束的正确存取。
 */
@Repository
public class MembershipRepo {

    private final JdbcTemplate jdbc;

    public MembershipRepo(JdbcTemplate jdbc) {
        this.jdbc = jdbc;
    }

    public record DirectoryScope(Role role, java.util.Set<Long> projects, java.util.Set<String> capabilities) {}

    public List<Long> workspacesOf(Long userId,boolean owners) {
        return jdbc.queryForList("SELECT workspace_id FROM memberships WHERE user_id=? AND (role='OWNER')=? ORDER BY workspace_id",
                Long.class,userId,owners);
    }

    public java.util.Map<Long,DirectoryScope> managed(long userId) {
        java.util.Map<Long,DirectoryScope> result=new java.util.TreeMap<>();
        jdbc.query("""
            SELECT workspace_id,role,directory_projects,directory_capabilities FROM memberships
            WHERE user_id=? AND directory_projects IS NOT NULL
            """, rs -> {
                var projects=java.util.Arrays.stream(rs.getString(3).split(",")).filter(id->!id.isBlank())
                        .map(Long::valueOf).collect(java.util.stream.Collectors.toSet());
                String codes=rs.getString(4);
                result.put(rs.getLong(1),new DirectoryScope(Role.valueOf(rs.getString(2)),projects,
                        codes.isEmpty()?java.util.Set.of():java.util.Set.of(codes.split(","))));
            },userId);
        return result;
    }

    public void restrict(long ws,long userId,DirectoryScope mapping) {
        String projects=mapping.projects().stream().sorted().map(String::valueOf).collect(java.util.stream.Collectors.joining(","));
        jdbc.update("UPDATE memberships SET directory_projects=?,directory_capabilities=? WHERE workspace_id=? AND user_id=?",
                projects,String.join(",",new java.util.TreeSet<>(mapping.capabilities())),ws,userId);
    }

    public boolean directoryExcludes(long ws,long userId,long project) {
        var mapping=managed(userId).get(ws);
        return mapping!=null && !mapping.projects().contains(project);
    }

    /** 加入成员（创建工作区时创建者自动 OWNER 也走此方法）。复合主键冲突以 DuplicateKeyException 上抛。 */
    public void insert(Long workspaceId, Long userId, Role role) {
        jdbc.update("""
                INSERT INTO memberships (workspace_id, user_id, role, created_at)
                VALUES (?, ?, ?, ?)
                """, workspaceId, userId, role.toDb(), OffsetDateTime.now(ZoneOffset.UTC));
    }

    /** 权限判定用：查成员在指定工作区的角色。 */
    public Optional<Role> findRole(Long workspaceId, Long userId) {
        List<String> roles = jdbc.queryForList(
                "SELECT role FROM memberships WHERE workspace_id = ? AND user_id = ?",
                String.class, workspaceId, userId);
        return roles.isEmpty() ? Optional.empty() : Optional.of(Role.fromDb(roles.get(0)));
    }

    /** 入区定角色（规格§2「分配使用」，超管直派）：有成员关系则改角色，无则建行（两步 MERGE 语义，主键 (workspace_id, user_id)）。 */
    public void upsert(Long workspaceId, Long userId, String role) {
        int updated = jdbc.update(
                "UPDATE memberships SET role = ? WHERE workspace_id = ? AND user_id = ?",
                role, workspaceId, userId);
        if (updated == 0) {
            jdbc.update("""
                    INSERT INTO memberships (workspace_id, user_id, role, created_at)
                    VALUES (?, ?, ?, ?)
                    """, workspaceId, userId, role, OffsetDateTime.now(ZoneOffset.UTC));
        }
    }

    /** 变更成员角色（PUT members 变更分支）。返回 false = 无此成员关系（服务层转 404）。 */
    public boolean updateRole(Long workspaceId, Long userId, Role role) {
        return jdbc.update(
                "UPDATE memberships SET role = ? WHERE workspace_id = ? AND user_id = ?",
                role.toDb(), workspaceId, userId) > 0;
    }

    /** 成员清单（GET members，任务 4）：memberships ⋈ users，只投影安全字段，按加入时间稳定排序。 */
    public List<MemberRow> listMembers(Long workspaceId) {
        return jdbc.query("""
                SELECT m.user_id, u.username, u.display_name, m.role
                FROM memberships m
                JOIN users u ON u.id = m.user_id
                WHERE m.workspace_id = ?
                ORDER BY m.created_at, m.user_id
                """, (rs, rowNum) -> new MemberRow(
                        rs.getLong("user_id"),
                        rs.getString("username"),
                        rs.getString("display_name"),
                        Role.fromDb(rs.getString("role"))), workspaceId);
    }

    /** 成员计数（GET /workspaces/{id} 的 memberCount，任务 4）。 */
    public long countByWorkspace(Long workspaceId) {
        Long count = jdbc.queryForObject(
                "SELECT COUNT(*) FROM memberships WHERE workspace_id = ?",
                Long.class, workspaceId);
        return count == null ? 0 : count;
    }

    /** 移除单个成员（DELETE members，任务 4）。 */
    public void delete(Long workspaceId, Long userId) {
        jdbc.update(
                "DELETE FROM memberships WHERE workspace_id = ? AND user_id = ?",
                workspaceId, userId);
    }

    /** 删除工作区时清空其全部成员行（裁定 D：DELETE 工作区的第一个 DB 清理步骤）。 */
    public void deleteByWorkspace(Long workspaceId) {
        jdbc.update("DELETE FROM memberships WHERE workspace_id = ?", workspaceId);
    }
}
