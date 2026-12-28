package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.UserAccount;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

import java.time.Instant;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;

import static com.autumnharvestc.server.automation.AutomationAccess.*;
import static org.springframework.http.HttpStatus.*;

@RestController
@Transactional(noRollbackFor=ApiException.class)
@RequestMapping("/api/v1")
public class AutomationController {
    private static final String BASE = "/workspaces/{ws}/projects/{project}/automation";
    private final AutomationAccess auth;
    private final AutomationCalls calls;
    public AutomationController(AutomationAccess auth,AutomationCalls calls) { this.auth=auth; this.calls=calls; }

    @GetMapping("/automation/identity")
    public Map<String,Object> identity(@RequestAttribute(value=ATTR,required=false) Principal subject) {
        if (subject==null) throw forbidden();
        return auth.identity(subject);
    }

    private void adminOnly(UserAccount actor,long ws,long project) {
        if (!admin(auth.access.resolve(actor.id(),ws,project))) throw forbidden();
    }
    record Config(String mode,String name,String memberId,Set<String> actions,Set<String> tools,
                  int concurrency,Instant expiresAt,boolean confirm,String copySourceProjectId) {}
    record Decision(boolean allow) {}
    record Confirmation(boolean confirm) {}

    @PostMapping(BASE)
    public Map<String,Object> create(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@RequestBody Config input) {
        adminOnly(actor,ws,project);
        if (!input.confirm() || input.mode()==null || !Set.of("cli","remote-member","remote-machine").contains(input.mode())
                || input.name()==null || !input.name().matches("[^\\p{Cntrl}]{1,64}") || input.name().isBlank()
                || input.memberId()==null || !input.memberId().matches("[1-9][0-9]{0,18}")
                || input.concurrency()<1 || input.concurrency()>64 || input.expiresAt()==null
                || !input.expiresAt().isAfter(Instant.now()) || input.expiresAt().isAfter(Instant.now().plusSeconds(90*86400L))
                || input.actions()==null || !input.actions().contains("read") || !TOOLS.values().containsAll(input.actions())
                || input.tools()==null || input.tools().isEmpty() || !TOOLS.keySet().containsAll(input.tools())
                || input.tools().stream().anyMatch(tool -> !input.actions().contains(TOOLS.get(tool)))) throw invalid();
        long member;
        try { member=Long.parseLong(input.memberId()); }
        catch (NumberFormatException bad) { throw invalid(); }
        var role=auth.access.resolve(member,ws,project);
        if (!actions(role).containsAll(input.actions()) || !actions(auth.access.resolve(actor.id(),ws,project)).containsAll(input.actions())
                || !tools(input.tools(),input.actions(),role).containsAll(input.tools())) throw forbidden();
        long group=auth.projects.find(project).orElseThrow(AutomationAccess::forbidden).groupId();
        Long sourceProject=null,sourceGroup=null;
        if (input.copySourceProjectId()!=null) {
            if ("cli".equals(input.mode()) || !input.actions().contains("write") ||
                    !input.copySourceProjectId().matches("[1-9][0-9]{0,18}")) throw invalid();
            try { sourceProject=Long.parseLong(input.copySourceProjectId()); }
            catch (NumberFormatException bad) { throw invalid(); }
            if (sourceProject==project) throw invalid();
            sourceGroup=auth.sourceGroup(ws,sourceProject,member,actor.id());
            if (sourceGroup==null) throw forbidden();
        }
        var enabled=new TreeSet<>(input.tools());
        if (enabled.contains("prepare-run")) enabled.add("discard-run");
        String id=UUID.randomUUID().toString(), token=PREFIX+auth.tokens.issue();
        auth.db.update("""
                INSERT INTO automation_grants(id,token_hash,workspace_id,group_id,project_id,member_id,delegator_id,
                        membership_epoch,label,channel,actions,tools,max_parallel,expires_at,copy_source_project_id,copy_source_group_id)
                VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
                """,id,auth.tokens.sha256Hex(token),ws,group,project,member,actor.id(),role.membershipEpoch(),input.name().trim(),
                input.mode(),String.join(",",new TreeSet<>(input.actions())),String.join(",",enabled),
                input.concurrency(),OffsetDateTime.ofInstant(input.expiresAt(),ZoneOffset.UTC),sourceProject,sourceGroup);
        var grant=owned(ws,project,id);
        auth.event(grant,actor.id(),null,"grant","project:"+project,"issued");
        return Map.of("id",id,"token",token,"expiresAt",grant.expiresAt());
    }

    private Grant owned(long ws,long project,String id) {
        return auth.db.query("SELECT * FROM automation_grants WHERE id=? AND workspace_id=? AND project_id=? FOR UPDATE",
                AutomationAccess::grant,id,ws,project).stream().findFirst().orElseThrow(AutomationAccess::forbidden);
    }

    @PostMapping(BASE+"/{id}/revoke")
    public Map<String,Boolean> revoke(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@PathVariable String id,@RequestBody Confirmation input) {
        adminOnly(actor,ws,project);
        if (!input.confirm()) throw invalid();
        var grant=owned(ws,project,id);
        auth.db.update("UPDATE automation_grants SET revoked=TRUE WHERE id=?",id);
        auth.db.update("UPDATE automation_calls SET state='revoked' WHERE grant_id=? AND state IN ('pending','approved')",id);
        auth.event(grant,actor.id(),null,"revoke","project:"+project,"revoked");
        return Map.of("revoked",true);
    }

    private record Scope(String status,Set<String> actions,Set<String> tools) {}
    private Scope effective(Grant grant) {
        if(grant.revoked())return new Scope("revoked",Set.of(),Set.of());
        if(!grant.active())return new Scope("expired",Set.of(),Set.of());
        try{
            var live=auth.current(grant);
            boolean unchanged=live.actions().equals(grant.actions()) && live.tools().equals(grant.tools());
            String status=live.tools().isEmpty()?"blocked":unchanged?"active":"limited";
            return new Scope(status,new TreeSet<>(live.actions()),new TreeSet<>(live.tools()));
        }catch(ApiException denial){
            if(!"automation_expired".equals(denial.getCode()))throw denial;
            return new Scope(grant.active()?"blocked":"expired",Set.of(),Set.of());
        }
    }

    @GetMapping(BASE)
    public Map<String,Object> dashboard(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project) {
        adminOnly(actor,ws,project);
        var grants=auth.db.query("""
                SELECT * FROM automation_grants WHERE workspace_id=? AND project_id=? ORDER BY created_at DESC
                """,AutomationAccess::grant,ws,project).stream().map(g->Map.ofEntries(
                Map.entry("id",g.id()),Map.entry("name",g.name()),Map.entry("mode",g.mode()),
                Map.entry("copySourceProjectId",Objects.toString(g.sourceProject(),"")),
                Map.entry("memberId",String.valueOf(g.member())),Map.entry("delegatorId",String.valueOf(g.delegator())),
                Map.entry("actions",g.actions()),Map.entry("tools",g.tools()),Map.entry("concurrency",g.concurrency()),
                Map.entry("expiresAt",g.expiresAt()),Map.entry("revoked",g.revoked()),Map.entry("effective",effective(g)))).toList();
        var events=auth.db.query("""
                SELECT e.id,e.grant_id,e.actor_id,e.call_id,e.tool,e.object_id,e.outcome,e.created_at,g.member_id,g.delegator_id,c.job_id
                FROM automation_events e JOIN automation_grants g ON e.grant_id=g.id
                  LEFT JOIN automation_calls c ON e.call_id=c.id
                WHERE g.workspace_id=? AND g.project_id=? ORDER BY e.id DESC LIMIT 200
                """,(r,i)->Map.ofEntries(Map.entry("id",r.getString(1)),Map.entry("grantId",r.getString(2)),Map.entry("actorId",r.getString(3)),
                Map.entry("callId",Objects.toString(r.getString(4),"")),Map.entry("tool",r.getString(5)),Map.entry("objectId",r.getString(6)),
                Map.entry("outcome",r.getString(7)),Map.entry("createdAt",r.getObject(8,OffsetDateTime.class).toInstant()),
                Map.entry("memberId",r.getString(9)),Map.entry("delegatorId",r.getString(10)),Map.entry("jobId",Objects.toString(r.getString(11),""))),ws,project);
        return Map.of("grants",grants,"events",events,"approvals",calls.pending(ws,project),"tools",TOOLS,"checkedAt",Instant.now());
    }

    @PostMapping(BASE+"/approvals/{call}")
    public Map<String,Boolean> decide(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount actor,
            @PathVariable long ws,@PathVariable long project,@PathVariable String call,@RequestBody Decision decision) {
        adminOnly(actor,ws,project);
        calls.decide(actor.id(),ws,project,call,decision.allow());
        return Map.of("allow",decision.allow());
    }

    @PostMapping("/automation/calls")
    public Map<String,String> begin(@RequestAttribute(value=ATTR,required=false) Principal principal,@RequestBody AutomationCalls.Input input) {
        if (principal==null || !principal.grant().remote()) throw forbidden();
        return calls.begin(principal,input);
    }

    @PostMapping("/automation/calls/{id}/finish")
    public Map<String,String> finish(@RequestAttribute(value=ATTR,required=false) Principal principal,
            @PathVariable String id,@RequestBody AutomationCalls.Result result) {
        if (principal==null || !principal.grant().remote()) throw forbidden();
        return calls.finish(principal,id,result);
    }
}
