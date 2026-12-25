package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.access.Capability;
import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.store.UserAccount;
import org.springframework.web.bind.annotation.*;

import java.util.*;

import static com.autumnharvestc.server.automation.AutomationAccess.*;

/** Project-scoped projections. Never return workspace-wide contacts, job inputs or request headers. */
@RestController
@RequestMapping("/api/v1/workspaces/{ws}/projects/{project}/automation")
public class AutomationTeamController {
    private final AutomationAccess auth;
    public AutomationTeamController(AutomationAccess auth) { this.auth=auth; }

    @GetMapping("/members")
    public Map<String,Object> members(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@RequestParam(defaultValue="") String name,
            @RequestParam(defaultValue="30") int limit,@RequestParam(defaultValue="0") int offset) {
        if (!actions(auth.access.resolve(actor.id(),ws,project)).contains("read")) throw forbidden();
        if (limit<1 || limit>100 || offset<0 || name.length()>120) throw invalid();
        String query=name.strip().toLowerCase(Locale.ROOT);
        record Candidate(long id,String username,String name) {}
        var candidates=auth.db.query("""
            SELECT u.id,u.username,u.display_name FROM memberships m JOIN users u ON u.id=m.user_id
            WHERE m.workspace_id=? AND NOT u.disabled ORDER BY u.id
            """,(r,i)->new Candidate(r.getLong(1),r.getString(2),r.getString(3)),ws);
        var items=new ArrayList<Map<String,String>>();
        int matched=0;
        for (Candidate user:candidates) {
            if (!user.name().toLowerCase(Locale.ROOT).contains(query) &&
                    !user.username().toLowerCase(Locale.ROOT).contains(query)) continue;
            var access=auth.access.resolve(user.id(),ws,project);
            if (!actions(access).contains("read") || matched++<offset) continue;
            if (items.size()==limit) return Map.of("items",items,"nextOffset",offset+limit);
            items.add(Map.of("memberId",Long.toString(user.id()),"username",user.username(),"name",user.name(),
                    "role",access.effectiveRole().orElseThrow().name()));
        }
        return Map.of("items",items);
    }

    @GetMapping("/jobs/{job}")
    public Map<String,String> origin(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@PathVariable long job) {
        var view=auth.access.resolve(actor.id(),ws,project);
        if (!actions(view).contains("read") || !view.capabilities().contains(Capability.HISTORY_READ)) throw forbidden();
        return auth.db.query("""
            SELECT j.id,j.execution_id,j.project_id,j.submitted_by,j.agent_id,j.state,j.schedule_id,
              g.id AS grant_id,g.delegator_id,g.channel
            FROM execution_jobs j LEFT JOIN automation_jobs a ON a.job_id=j.id
            LEFT JOIN automation_grants g ON g.id=a.grant_id
            WHERE j.id=? AND j.workspace_id=? AND j.project_id=?
            """,(r,i)->{
            String grant=r.getString("grant_id"),member=r.getString("submitted_by");
            return Map.of("jobId",r.getString("id"),"executionId",r.getString("execution_id"),
                    "projectId",r.getString("project_id"),"memberId",member,"agentId",r.getString("agent_id"),
                    "subjectId",grant==null?member:"automation:"+grant,
                    "delegatorId",grant==null?"":r.getString("delegator_id"),
                    "source",r.getString("schedule_id")!=null?"schedule":grant==null?"member":r.getString("channel"),
                    "state",r.getString("state"));
        },job,ws,project).stream().findFirst().orElseThrow(AutomationAccess::forbidden);
    }
}
