package com.autumnharvestc.server.admin;

import com.autumnharvestc.server.auth.AuthFilter;
import static com.autumnharvestc.server.auth.IdentityAuditRecorder.label;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.EntityIds;
import com.autumnharvestc.server.store.UserAccount;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.web.bind.annotation.*;

import java.time.OffsetDateTime;
import java.util.ArrayList;
import java.util.List;

/** Platform metadata only. Never join private project contents or provider payloads. */
@RestController
@RequestMapping("/api/v1/admin")
public class GovernanceDirectory {
    private final AdminService admin;
    private final JdbcTemplate db;
    public GovernanceDirectory(AdminService admin, JdbcTemplate db) { this.admin=admin; this.db=db; }

    private void requirePage(UserAccount caller, int offset) {
        admin.requireCollaborationPolicyManagement(caller);
        if (offset < 0) throw new ApiException(HttpStatus.BAD_REQUEST, "validation_failed", "请核对分页位置");
    }

    // Each query returns one extra row when another page is available.
    public record Assignment(String workspaceId, String name, String role) {}
    @GetMapping("/users/{id}/assignments")
    public List<Assignment> assignments(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
            @PathVariable String id, @RequestParam(defaultValue="") String search,
            @RequestParam(defaultValue="0") int offset) {
        requirePage(caller,offset);
        var user=EntityIds.parse(id);
        var term=search.strip().toLowerCase(java.util.Locale.ROOT);
        if(term.length()>128)return List.of();
        return db.query("""
                SELECT w.id,w.name,m.role FROM workspaces w
                LEFT JOIN memberships m ON m.workspace_id=w.id AND m.user_id=?
                WHERE (?='' AND m.role IS NOT NULL)
                   OR (?<>'' AND (LOCATE(?,LOWER(w.name))>0 OR CAST(w.id AS VARCHAR)=?))
                ORDER BY CASE WHEN m.role IS NULL THEN 1 ELSE 0 END,w.id LIMIT 101 OFFSET ?
                """,(rs,i)->new Assignment(rs.getString(1),rs.getString(2),rs.getString(3)),user,term,term,term,term,offset);
    }

    public record Activity(String time,String actor,String person,String workspace,String project,String agent,
                           String action,String method,String result) {}
    @GetMapping("/governance-events")
    public List<Activity> events(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller,
            @RequestParam(defaultValue="") String person, @RequestParam(defaultValue="") String project,
            @RequestParam(defaultValue="") String agent, @RequestParam(defaultValue="0") int offset) {
        requirePage(caller,offset);
        var sql=new StringBuilder("""
                SELECT created_at,actor_id,user_id,workspace_id,project_id,agent_id,action,method,outcome FROM (
                  SELECT created_at,actor_id,user_id,NULL workspace_id,NULL project_id,NULL agent_id,action,method,outcome,
                    1 source_order,id event_id FROM identity_activity
                  UNION ALL
                  SELECT created_at,actor_id,user_id,workspace_id,project_id,NULL,action,'access',reason_code,2,id FROM access_audit
                  UNION ALL
                  SELECT created_at,CASE WHEN action='agent.enrolled' THEN NULL ELSE actor_id END,NULL,CASE WHEN UPPER(scope_type)='WORKSPACE' THEN scope_id END,
                    CASE WHEN UPPER(scope_type)='PROJECT' THEN scope_id END,
                    COALESCE(agent_id,CASE WHEN UPPER(scope_type)='AGENT' THEN scope_id END),action,'execution','success',3,id
                    FROM execution_management_audit
                ) activity WHERE 1=1
                """);
        var params=new ArrayList<Long>();
        if(!person.isBlank()) {
            sql.append(" AND (actor_id=? OR user_id=?)");
            params.add(EntityIds.parse(person));params.add(EntityIds.parse(person));
        }
        if(!project.isBlank()) {sql.append(" AND project_id=?");params.add(EntityIds.parse(project));}
        if(!agent.isBlank()) {sql.append(" AND agent_id=?");params.add(EntityIds.parse(agent));}
        sql.append(" ORDER BY created_at DESC, source_order, event_id DESC LIMIT 201 OFFSET ?");
        params.add((long)offset);
        return db.query(sql.toString(),(rs,i)->new Activity(rs.getObject(1,OffsetDateTime.class).toInstant().toString(),
                rs.getString(2),rs.getString(3),rs.getString(4),rs.getString(5),rs.getString(6),
                label(rs.getString(7)),label(rs.getString(8)),label(rs.getString(9))),params.toArray());
    }
}
