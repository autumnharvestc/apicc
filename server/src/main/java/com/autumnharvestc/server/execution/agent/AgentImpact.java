package com.autumnharvestc.server.execution.agent;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.auth.AuthFilter;
import com.autumnharvestc.server.store.UserAccount;
import com.fasterxml.jackson.core.JsonProcessingException;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.web.bind.annotation.*;

/** On-demand migration estimate. Do not expose project names, schedule inputs or job contents. */
@RestController
public class AgentImpact {
    private final AgentRepo repo;
    private final JdbcTemplate jdbc;
    private final ObjectMapper json;

    public AgentImpact(AgentRepo repo, JdbcTemplate jdbc, ObjectMapper json) {
        this.repo=repo;
        this.jdbc=jdbc;
        this.json=json;
    }

    public record Counts(long associated, long defaults, long schedules, long enabled, long inFlight, long unknown, java.util.List<String> workspaceIds) {}

    @GetMapping("/api/v1/agents/{id}/impact")
    @Transactional(readOnly=true)
    public Counts read(@RequestAttribute(AuthFilter.ATTR_USER) UserAccount caller, @PathVariable String id) {
        AgentService.requirePlatform(caller);
        long agent=AgentRepo.id(id);
        repo.require(agent,false);
        var workspaces=repo.workspaceGrants(agent);
        long projects=repo.count("SELECT COUNT(*) FROM execution_project_agents WHERE agent_id=?",agent);
        long defaults=repo.count("SELECT COUNT(*) FROM execution_project_settings WHERE default_agent_id=?",agent);
        long jobs=repo.count("SELECT COUNT(*) FROM execution_jobs WHERE agent_id=? AND state IN ('queued','preparing','running')",agent);
        // Agent selection lives inside the active execution snapshot. Older revisions must not count.
        return jdbc.query("""
            SELECT s.enabled,r.execution_json FROM execution_schedules s
            LEFT JOIN execution_schedule_revisions r ON r.schedule_id=s.id AND r.revision=s.revision
              AND r.workspace_id=s.workspace_id AND r.project_id=s.project_id
            WHERE s.deleted=FALSE
            """, rows -> {
            long total=0, enabled=0, unknown=0;
            while (rows.next()) {
                String snapshot=rows.getString(2);
                if (snapshot==null) { unknown++; continue; }
                try {
                    var data=json.readTree(snapshot);
                    var target=data==null ? null : data.get("agentId");
                    if (target==null || !target.isTextual() || target.textValue().isBlank()) { unknown++; continue; }
                    if (agent==AgentRepo.id(target.textValue())) {
                        total++;
                        if (rows.getBoolean(1)) enabled++;
                    }
                } catch (JsonProcessingException | ApiException invalid) { unknown++; }
            }
            return new Counts(projects,defaults,total,enabled,jobs,unknown,workspaces);
        });
    }
}
