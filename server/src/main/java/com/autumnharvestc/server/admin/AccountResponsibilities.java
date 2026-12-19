package com.autumnharvestc.server.admin;

import com.autumnharvestc.server.execution.scheduling.ScheduleRepo;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.time.Instant;
import java.util.*;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;

/** Only responsibility metadata leaves this service. Never expose a credential reference,
 * schedule payload, share URL, grant content, or a project's stored definitions. */
@Service
public class AccountResponsibilities {
    private final JdbcTemplate db;
    private final ScheduleRepo schedules;
    private final ObjectMapper json;

    AccountResponsibilities(JdbcTemplate db, ScheduleRepo schedules, ObjectMapper json) {
        this.db=db; this.schedules=schedules; this.json=json;
    }

    record Item(String kind,String workspaceId,String projectId,String objectId,long amount) {}
    private record Delegates(long workspace,long project,List<String> accounts) {}

    private List<Delegates> delegated(long user,Long workspace,boolean lock) {
        return db.query("SELECT workspace_id,project_id,user_ids_json FROM execution_schedule_grants WHERE (? IS NULL OR workspace_id=?)"+
                " ORDER BY workspace_id,project_id"+(lock?" FOR UPDATE":""),(rs,n)->{
            try {
                return new Delegates(rs.getLong(1),rs.getLong(2),
                        Arrays.asList(json.readValue(rs.getString(3),String[].class)));
            } catch(java.io.IOException invalid) {
                // Corrupt policy never authorizes a subject. Leave other projects untouched.
                return new Delegates(rs.getLong(1),rs.getLong(2),List.of());
            }
        },workspace,workspace).stream().filter(row->row.accounts().contains(String.valueOf(user))).toList();
    }

    private List<Item> read(String sql,Object... args) {
        return db.query(sql,(r,n)->new Item(r.getString(1),r.getString(2),r.getString(3),r.getString(4),r.getLong(5)),args);
    }

    private List<Item> inventory(long user,Long onlyWorkspace,List<Delegates> grants) {
        var rows=new ArrayList<>(read("""
                SELECT CASE WHEN role='OWNER' THEN 'owner' ELSE 'member' END,workspace_id,0,0,1
                  FROM memberships WHERE user_id=?
                UNION ALL SELECT 'schedule',workspace_id,project_id,id,1 FROM execution_schedules
                  WHERE subject_user_id=? AND enabled AND NOT deleted
                UNION ALL SELECT 'script',workspace_id,project_id,agent_id,1 FROM execution_script_grants
                  WHERE granted_by=? AND (grant_scope='project' OR scripts_json<>'[]')
                UNION ALL SELECT 'share',workspace_id,project_id,id,1 FROM collaboration_grants
                  WHERE responsible_id=? AND state='active'
                UNION ALL SELECT 'credential',c.workspace_id,c.project_id,0,COUNT(*) FROM execution_project_credentials c
                  JOIN memberships m ON m.workspace_id=c.workspace_id WHERE m.user_id=? AND c.ciphertext IS NOT NULL
                  GROUP BY c.workspace_id,c.project_id
                """,user,user,user,user,user));
        if(onlyWorkspace!=null)rows.removeIf(row->!row.workspaceId().equals(onlyWorkspace.toString()));
        for(var grant:grants)rows.add(new Item("delegate",""+grant.workspace(),""+grant.project(),"0",1));
        return rows;
    }

    List<Item> preview(long user) {
        return inventory(user,null,delegated(user,null,false));
    }

    List<Item> pending(long user) {
        return read("""
                SELECT kind,workspace_id,project_id,object_id,amount FROM account_followup f
                  WHERE user_id=? AND (
                    (kind='owner' AND EXISTS(SELECT 1 FROM memberships m WHERE m.user_id=f.user_id AND m.workspace_id=f.workspace_id AND m.role='OWNER')) OR
                    (kind='schedule' AND EXISTS(SELECT 1 FROM execution_schedules s WHERE s.id=f.object_id AND s.subject_user_id=f.user_id AND NOT s.deleted)) OR
                    kind IN ('delegate','script','share'))
                UNION ALL SELECT 'credential',t.workspace_id,t.project_id,0,COUNT(*) FROM account_rotation t
                  JOIN execution_project_credentials c ON c.workspace_id=t.workspace_id AND c.project_id=t.project_id
                     AND c.ref_id=t.ref_id AND c.version=t.version
                  WHERE t.user_id=? AND c.ciphertext IS NOT NULL GROUP BY t.workspace_id,t.project_id
                """,user,user);
    }

    /** Called inside the existing access transaction before grants or memberships disappear.
     * Mark credentials for review by project instead of assuming who owns a shared secret. */
    public void suspend(long user,Long workspace) {
        var grants=delegated(user,workspace,true);
        for(var item:inventory(user,workspace,grants)) {
            if(item.kind().equals("member") || item.kind().equals("credential"))continue;
            db.update("MERGE INTO account_followup KEY(user_id,kind,workspace_id,project_id,object_id) VALUES(?,?,?,?,?,?)",
                    user,item.kind(),Long.valueOf(item.workspaceId()),Long.valueOf(item.projectId()),Long.valueOf(item.objectId()),item.amount());
            if(item.kind().equals("schedule")) {
                long id=Long.parseLong(item.objectId());
                db.update("""
                        UPDATE execution_schedules SET enabled=FALSE,next_planned_at_utc=NULL,
                            paused_reason_code='schedule-subject-unauthorized',notification_pause_source_version=version+1,
                            version=version+1,cancellation_version=cancellation_version+1
                        WHERE id=? AND subject_user_id=? AND enabled AND NOT deleted
                        """,id,user);
                schedules.cancelInvalidated(id,Instant.now());
            }
        }
        db.update("""
                MERGE INTO account_rotation KEY(user_id,workspace_id,project_id,ref_id)
                  SELECT m.user_id,c.workspace_id,c.project_id,c.ref_id,c.version FROM execution_project_credentials c
                  JOIN memberships m ON m.workspace_id=c.workspace_id
                  WHERE m.user_id=? AND c.ciphertext IS NOT NULL AND (? IS NULL OR c.workspace_id=?)
                """,user,workspace,workspace);
        db.update("""
                UPDATE execution_script_grants SET version=version+1,grant_scope='script-version',scripts_json='[]',updated_at=CURRENT_TIMESTAMP
                WHERE granted_by=? AND (? IS NULL OR workspace_id=?) AND (grant_scope='project' OR scripts_json<>'[]')
                """,user,workspace,workspace);
        for(var grant:grants) {
            var remaining=grant.accounts().stream().filter(id->!id.equals(String.valueOf(user))).toList();
            db.update("UPDATE execution_schedule_grants SET user_ids_json=?,version=version+1 WHERE workspace_id=? AND project_id=?",
                    schedules.encode(remaining),grant.workspace(),grant.project());
        }
        db.update("""
                UPDATE governance_requests SET state='expired'
                  WHERE state IN ('pending','approved') AND (actor_id=? OR target_id=? OR successor_id=? OR approver_id=?)
                """,user,user,user,user);
    }
}
