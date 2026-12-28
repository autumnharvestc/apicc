package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.core.ApiException;
import org.springframework.stereotype.Service;
import java.time.OffsetDateTime;
import java.time.ZoneOffset;
import java.util.*;
import static com.autumnharvestc.server.automation.AutomationAccess.*;
import static org.springframework.http.HttpStatus.CONFLICT;
import static org.springframework.http.HttpStatus.TOO_MANY_REQUESTS;

/** Only digests, stable references and decisions are retained. No tool input, response body or credential is recorded. */
@Service
class AutomationCalls {
    private final AutomationAccess auth;
    AutomationCalls(AutomationAccess auth) { this.auth=auth; }
    record Input(String tool,String digest,String objectId,String agentId,List<String> peerAgentIds) {}
    record Result(String state,String jobId) {}

    // Proposal recovery still requires write permission. It can only inspect project assets
    // and private receipts, so a pending write must not consume its read capacity.
    private static String quotaOperation(String tool) {
        return switch (tool) {
            case "changes-get", "changes-list", "changes-reconcile" -> "read";
            default -> TOOLS.get(tool);
        };
    }

    List<Map<String,String>> pending(long ws,long project) {
        return auth.db.query("""
                SELECT c.id,c.grant_id,c.tool,c.object_id,c.agent_id,c.expires_at FROM automation_calls c
                  JOIN automation_grants g ON g.id=c.grant_id
                WHERE g.workspace_id=? AND g.project_id=? AND c.state='pending'
                  AND c.expires_at>CURRENT_TIMESTAMP AND g.expires_at>CURRENT_TIMESTAMP AND NOT g.revoked
                ORDER BY c.expires_at LIMIT 200
                """,(r,i)->Map.of("id",r.getString(1),"grantId",r.getString(2),"tool",r.getString(3),
                "objectId",r.getString(4),"agentId",r.getString(5),"expiresAt",r.getObject(6,OffsetDateTime.class).toInstant().toString()),ws,project);
    }

    void decide(long actor,long ws,long project,String call,boolean allow) {
        var grant=auth.db.query("""
                SELECT g.* FROM automation_grants g JOIN automation_calls c ON c.grant_id=g.id
                WHERE g.workspace_id=? AND g.project_id=? AND c.id=? FOR UPDATE
                """,AutomationAccess::grant,ws,project,call).stream().findFirst().orElseThrow(AutomationAccess::forbidden);
        var current=auth.current(grant);
        if(allow && !current.tools().contains(auth.db.queryForObject(
                "SELECT tool FROM automation_calls WHERE id=? FOR UPDATE",String.class,call)))throw forbidden();
        String decision=allow?"approved":"denied";
        if (auth.db.update("""
                UPDATE automation_calls SET state=? WHERE id=? AND state='pending' AND expires_at>CURRENT_TIMESTAMP
                """,decision,call)!=1) throw forbidden();
        auth.event(grant,actor,call,"confirm","project:"+project,decision);
    }

    Map<String,String> begin(Principal principal,Input input) {
        // Serialize admission for this subject, across processes and HTTP sessions.
        Grant grant=auth.db.query("SELECT * FROM automation_grants WHERE id=? FOR UPDATE", AutomationAccess::grant,
                principal.grant().id()).stream().findFirst().orElseThrow(AutomationAccess::expired);
        if (input.tool()==null || !auth.current(grant).tools().contains(input.tool())) {
            auth.event(grant,grant.member(),null,input.tool()!=null && TOOLS.containsKey(input.tool())?input.tool():"unavailable",
                    "project:"+grant.project(),"denied");
            throw forbidden();
        }
        String action=TOOLS.get(input.tool());
        String agent=Objects.requireNonNullElse(input.agentId(),"");
        if (input.digest()==null || !input.digest().matches("[a-f0-9]{64}") || !agent.matches("[0-9]{0,19}")
                || input.objectId()==null || !input.objectId().matches("[a-zA-Z0-9_.:-]{1,256}")) throw invalid();
        var resources=new LinkedHashSet<>(List.of(agent));
        if (input.peerAgentIds()!=null) {
            if (!input.tool().startsWith("stress-") || agent.isEmpty() || input.peerAgentIds().size()>7) throw invalid();
            for(String peer:input.peerAgentIds()) {
                if(peer==null || !peer.matches("[1-9][0-9]{0,18}") || !resources.add(peer)) throw invalid();
            }
            agent=String.join(",",resources);
        }
        // An expired or discarded gateway preparation has no bound agent. It must not
        // open an approval the administrator cannot use or reserve execution capacity.
        if (agent.isEmpty() && Set.of("start-run","discard-run","stress-approve","stress-start").contains(input.tool())) {
            auth.event(grant,grant.member(),null,input.tool(),input.objectId(),"denied");
            throw new ApiException(CONFLICT,"automation_ticket_unavailable","本会话的准备票据已不可用");
        }
        boolean risky = !"read".equals(action) && !Set.of("prepare-run","discard-run","changes-preview","changes-list",
                "changes-get","changes-materials","changes-dataset","changes-environment","changes-reconcile",
                "materials-preview","documents-preview","import-preview","stress-preview","stress-approve",
                "publication-preview","publication-discard").contains(input.tool());
        var now=OffsetDateTime.now(ZoneOffset.UTC);
        String id=UUID.randomUUID().toString();
        if (risky) {
            var match=auth.db.query("""
                    SELECT id,state FROM automation_calls WHERE grant_id=? AND tool=? AND input_digest=? AND object_id=?
                      AND agent_id=? AND state IN ('pending','approved') AND expires_at>CURRENT_TIMESTAMP FOR UPDATE
                    """,(r,i)->Map.of("id",r.getString(1),"state",r.getString(2)),grant.id(),input.tool(),input.digest(),input.objectId(),agent);
            if (match.isEmpty()) {
                insert(grant,input,id,agent,"pending",now.plusMinutes(5));
                auth.event(grant,grant.member(),id,input.tool(),input.objectId(),"pending");
                return Map.of("id",id,"state","pending");
            }
            var pending=match.getFirst();
            if ("pending".equals(pending.get("state"))) return pending;
            id=pending.get("id");
        }
        for (String resource:resources) {
            var active=auth.db.queryForObject("""
                    SELECT COUNT(*) FROM automation_calls c JOIN automation_resources r ON r.call_id=c.id
                      LEFT JOIN execution_jobs j ON j.id=r.job_id
                    WHERE c.grant_id=? AND c.operation=? AND r.agent_id=? AND
                    ((r.job_id IS NULL AND c.state IN ('allowed','unknown') AND c.expires_at>CURRENT_TIMESTAMP) OR
                     (r.job_id IS NOT NULL AND (j.state IN ('queued','preparing','running') OR j.execution_released=FALSE)))
                    """,Integer.class,grant.id(),quotaOperation(input.tool()),resource);
            if (active!=null && active>=grant.concurrency()) {
                auth.event(grant,grant.member(),null,input.tool(),input.objectId(),"denied");
                throw new ApiException(TOO_MANY_REQUESTS,"automation_quota","该主体在本项目、代理和动作上的并发额度已用完");
            }
        }
        if (risky) {
            if (auth.db.update("UPDATE automation_calls SET state='allowed',expires_at=? WHERE id=? AND state='approved'",
                    now.plusMinutes(5),id)!=1) throw forbidden();
        } else insert(grant,input,id,agent,"allowed",now.plusMinutes(5));
        for (String resource:resources)
            auth.db.update("INSERT INTO automation_resources(call_id,agent_id) VALUES(?,?)",id,resource);
        auth.event(grant,grant.member(),id,input.tool(),input.objectId(),"allowed");
        return Map.of("id",id,"state","allowed");
    }

    private void insert(Grant grant,Input input,String id,String agent,String state,OffsetDateTime expires) {
        auth.db.update("""
                INSERT INTO automation_calls(id,grant_id,tool,operation,object_id,agent_id,input_digest,state,expires_at)
                VALUES(?,?,?,?,?,?,?,?,?)
                """,id,grant.id(),input.tool(),quotaOperation(input.tool()),input.objectId(),agent,input.digest(),state,expires);
    }

    Map<String,String> finish(Principal principal,String call,Result result) {
        Grant grant=principal.grant();
        if (result.state()==null || !Set.of("ok","denied","unknown","recovered").contains(result.state())) throw invalid();
        var record=auth.db.query("""
                SELECT tool,object_id,agent_id FROM automation_calls WHERE grant_id=? AND id=? AND state='allowed' FOR UPDATE
                """,(r,i)->List.of(r.getString(1),r.getString(2),r.getString(3)),grant.id(),call)
                .stream().findFirst().orElseThrow(AutomationAccess::forbidden);
        String job=result.jobId();
        if (job!=null && (!job.matches("[1-9][0-9]{0,18}") || !Set.of("start-run","stress-start").contains(record.getFirst())
                || !Integer.valueOf(1).equals(auth.db.queryForObject("""
                    SELECT COUNT(*) FROM automation_jobs j JOIN automation_resources r ON j.job_id=r.job_id
                      WHERE j.grant_id=? AND r.call_id=? AND j.job_id=?
                    """,Integer.class,grant.id(),call,job)))) throw forbidden();
        auth.db.update("UPDATE automation_calls SET state=?, job_id=COALESCE(job_id,?) WHERE id=?",result.state(),job,call);
        auth.event(grant,grant.member(),call,record.getFirst(),record.get(1),result.state());
        return Map.of("id",call,"state",result.state());
    }
}
