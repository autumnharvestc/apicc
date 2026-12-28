package com.autumnharvestc.server.execution;

import com.autumnharvestc.server.execution.scheduling.ScheduleRepo;
import com.autumnharvestc.server.execution.scheduling.ScheduleTimeSource;
import org.springframework.boot.ApplicationArguments;
import org.springframework.boot.ApplicationRunner;
import org.springframework.core.annotation.Order;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

/** Scope rows have already been locked by the deletion service. Keep immutable reports,
 * revisions and admitted jobs, but revoke live assignments and stop future admissions. */
@Service
@Order(3)
@Transactional
public class ExecutionScopeCleanup implements ApplicationRunner {
    private final JdbcTemplate jdbc;
    private final ScheduleRepo schedules;
    private final ScheduleTimeSource time;

    public ExecutionScopeCleanup(JdbcTemplate jdbc, ScheduleRepo schedules, ScheduleTimeSource time) {
        this.jdbc=jdbc;
        this.schedules=schedules;
        this.time=time;
    }

    public void project(long workspace,long project) {
        retire("s.workspace_id=? AND s.project_id=?",workspace,project);
        jdbc.update("DELETE FROM execution_project_agents WHERE project_id=?",project);
        jdbc.update("DELETE FROM execution_project_settings WHERE project_id=?",project);
        jdbc.update("DELETE FROM execution_agent_project_allocations WHERE workspace_id=? AND project_id=?",workspace,project);
        jdbc.update("DELETE FROM execution_script_grants WHERE workspace_id=? AND project_id=?",workspace,project);
        jdbc.update("DELETE FROM execution_schedule_grants WHERE workspace_id=? AND project_id=?",workspace,project);
        jdbc.update("DELETE FROM execution_configs WHERE scope_type IN ('project','schedule-project') AND scope_id=?",project);
    }

    public void workspace(long workspace) {
        for(long project:jdbc.queryForList("SELECT id FROM projects WHERE workspace_id=? ORDER BY id",Long.class,workspace)) {
            project(workspace,project);
        }
        jdbc.update("DELETE FROM execution_agent_workspace_grants WHERE workspace_id=?",workspace);
        jdbc.update("DELETE FROM execution_configs WHERE scope_type IN ('workspace','schedule-ws') AND scope_id=?",workspace);
    }

    private void retire(String scope,Object... params) {
        var ids=jdbc.queryForList("SELECT s.id FROM execution_schedules s WHERE s.deleted=FALSE AND "+scope+" ORDER BY s.id FOR UPDATE",Long.class,params);
        if(ids.isEmpty())return;
        var now=time.now();
        for(long id:ids) {
            schedules.deleteLocked(id);
            schedules.cancelInvalidated(id,now);
        }
    }

    /** Upgrade databases with dangling links. Use the authoritative catalog, never an
     * administrator's potentially filtered project list. Run before schedule control starts. */
    @Override public void run(ApplicationArguments args) {
        retire("NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=s.project_id AND p.workspace_id=s.workspace_id)");
        jdbc.update("DELETE FROM execution_project_agents WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=execution_project_agents.project_id)");
        jdbc.update("DELETE FROM execution_project_settings WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=execution_project_settings.project_id)");
        jdbc.update("DELETE FROM execution_agent_project_allocations WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=execution_agent_project_allocations.project_id AND p.workspace_id=execution_agent_project_allocations.workspace_id)");
        jdbc.update("DELETE FROM execution_script_grants WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=execution_script_grants.project_id AND p.workspace_id=execution_script_grants.workspace_id)");
        jdbc.update("DELETE FROM execution_schedule_grants WHERE NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=execution_schedule_grants.project_id AND p.workspace_id=execution_schedule_grants.workspace_id)");
        jdbc.update("DELETE FROM execution_configs WHERE scope_type IN ('project','schedule-project') AND NOT EXISTS (SELECT 1 FROM projects p WHERE p.id=execution_configs.scope_id)");
        jdbc.update("DELETE FROM execution_agent_workspace_grants WHERE NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id=execution_agent_workspace_grants.workspace_id)");
        jdbc.update("DELETE FROM execution_configs WHERE scope_type IN ('workspace','schedule-ws') AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.id=execution_configs.scope_id)");
    }
}
