package com.autumnharvestc.server.execution.agent;

import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.execution.jobs.JobRepo;
import com.autumnharvestc.server.execution.jobs.JobService;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.Map;
import org.springframework.http.HttpStatus;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** A normal retirement must drain. A revoked identity can still be reconciled by the
 * platform administrator after physical isolation, without ever re-enabling uploads. */
@RestController
public class AgentRetirement {
    private final AgentRepo nodes;
    private final JobRepo jobs;
    private final JobService lifecycle;
    private final JdbcTemplate jdbc;

    public AgentRetirement(AgentRepo nodes, JobRepo jobs, JobService lifecycle, JdbcTemplate jdbc) {
        this.nodes=nodes;
        this.jobs=jobs;
        this.lifecycle=lifecycle;
        this.jdbc=jdbc;
    }

    @PostMapping("/api/v1/agents/{id}/retire")
    @Transactional
    public void retire(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller, @PathVariable String id, @RequestBody JsonNode body) {
        AgentService.requirePlatform(caller);
        long agent=AgentRepo.id(id);
        nodes.require(agent,true);
        boolean isolated="isolated".equals(body.path("disposition").textValue());
        if(!isolated && !"drained".equals(body.path("disposition").textValue()))
            throw AgentRepo.error(HttpStatus.BAD_REQUEST,"validation_failed","需要确认排空或隔离处置");
        long active=nodes.inFlight(agent),pending=nodes.pendingReports(agent);
        if(isolated ? !matches(body,"inFlight",active) || !matches(body,"pendingReports",pending) : active>0 || pending>0)
            throw AgentRepo.error(HttpStatus.CONFLICT,"agent_not_drained","在途或待归档数量已变化。请刷新影响，完成排空后再退役。");

        nodes.revoke(agent);
        nodes.audit(caller.id(),"agent.revoke","agent",agent,null);
        if(!isolated)return;

        // Only the operator's explicit stop confirmation permits releasing live reservations.
        // Reuse the normal single terminal transition. No cancelled/success evidence is invented.
        for(long job:jdbc.queryForList("SELECT id FROM execution_jobs WHERE agent_id=? AND state IN ('queued','preparing','running') ORDER BY id FOR UPDATE",Long.class,agent)) {
            var row=jobs.require(job,true);
            boolean queued=row.state().equals("queued");
            lifecycle.end(row, Map.of("verdict",queued?"rejected":"interrupted","reasonCode","agent-retired",
                "executionReleased",true,"evidenceComplete",queued),row.reportHash(),row.reportBytes(),false);
            nodes.audit(caller.id(),"agent.isolated-stop","job",job,null);
        }
        for(long job:jdbc.queryForList("SELECT id FROM execution_jobs WHERE agent_id=? AND state='ended' AND report_state='pending' ORDER BY id FOR UPDATE",Long.class,agent)) {
            lifecycle.abandonPendingReport(agent,job);
            nodes.audit(caller.id(),"agent.report-abandoned","job",job,null);
        }
    }

    private static boolean matches(JsonNode body,String key,long count) {
        var value=body.path(key);
        return value.isIntegralNumber() && value.canConvertToLong() && value.longValue()==count;
    }
}
