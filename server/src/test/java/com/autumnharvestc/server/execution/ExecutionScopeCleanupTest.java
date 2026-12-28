package com.autumnharvestc.server.execution;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.context.TestPropertySource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.hamcrest.Matchers.contains;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@TestPropertySource(properties="spring.datasource.url=jdbc:h2:mem:execution-scope-cleanup;DB_CLOSE_DELAY=-1")
class ExecutionScopeCleanupTest extends ScheduleFixture {
    @Autowired ExecutionScopeCleanup cleanup;

    @Test void retiringProjectReleasesQuotaButRetainsDecisionsAndSnapshots() throws Exception {
        var a=fixture();
        var b=fixture();
        var ws="/api/v1/workspaces/"+a.ws();
        var allocations=ws+"/agent-project-allocations";
        member(a,put(allocations),Map.of("agentId",a.agent(),"projectIds",List.of(a.project(),b.project())))
            .andExpect(status().isOk());
        member(a,get(allocations).param("agentId",a.agent()),null).andExpect(status().isOk())
            .andExpect(jsonPath("$.projectIds",contains(a.project(),b.project())));
        member(a,put(ws+"/schedule-policy"),Map.of("expectedVersion","0","policy",Map.of("maxSchedules",1)))
            .andExpect(status().isOk());
        var id=body(member(a,post(a.url()+"/schedules"),save(a)).andExpect(status().isCreated())).get("id").asText();
        member(b,post(b.url()+"/schedules"),save(b)).andExpect(status().isConflict())
            .andExpect(content().string(org.hamcrest.Matchers.containsString("schedule-capacity")));
        jdbc.update("""
            INSERT INTO execution_schedule_occurrences(workspace_id,project_id,schedule_id,revision,cancellation_version,
                subject_user_id,planned_at_utc,observed_at_utc,queue_deadline_utc,state)
            SELECT workspace_id,project_id,id,revision,cancellation_version,subject_user_id,
                CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,'waiting-overlap' FROM execution_schedules WHERE id=?
            """,id);
        jdbc.update("UPDATE execution_schedules SET enabled=TRUE,next_planned_at_utc=CURRENT_TIMESTAMP WHERE id=?",id);
        member(a,delete(a.url()),null).andExpect(status().isNoContent());
        member(a,get(allocations).param("agentId",a.agent()),null).andExpect(status().isOk())
            .andExpect(jsonPath("$.projectIds",contains(b.project())));
        member(a,put(allocations),Map.of("agentId",a.agent(),"projectIds",List.of(b.project()))).andExpect(status().isOk());
        member(a,get("/api/v1/agents/"+a.agent()+"/impact"),null).andExpect(status().isOk())
            .andExpect(jsonPath("$.associated").value(0))
            .andExpect(jsonPath("$.defaults").value(0)).andExpect(jsonPath("$.schedules").value(0));
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_schedules WHERE id=? AND deleted=TRUE AND enabled=FALSE AND next_planned_at_utc IS NULL",Long.class,id)).isOne();
        assertThat(jdbc.queryForObject("SELECT state FROM execution_schedule_occurrences WHERE schedule_id=?",String.class,id)).isEqualTo("skipped");
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_schedule_revisions WHERE schedule_id=?",Long.class,id)).isOne();
        member(b,post(b.url()+"/schedules"),save(b)).andExpect(status().isCreated());
    }

    @Test void workspaceRetirementLeavesTheOtherGrantAndItsAssignmentsIntact() throws Exception {
        var f=fixture();
        var ws=body(member(f,post("/api/v1/workspaces"),Map.of("name","Temporary grant")).andExpect(status().isCreated())).get("id").asText();
        var path="/api/v1/agents/"+f.agent()+"/workspace-grants";
        member(f,put(path),Map.of("workspaceIds",List.of(f.ws(),ws))).andExpect(status().isOk());
        member(f,get(path),null).andExpect(status().isOk()).andExpect(jsonPath("$.workspaceIds",contains(f.ws(),ws)));
        member(f,delete("/api/v1/workspaces/"+ws),null).andExpect(status().isNoContent());
        member(f,get(path),null).andExpect(status().isOk()).andExpect(jsonPath("$.workspaceIds",contains(f.ws())));
        member(f,put(path),Map.of("workspaceIds",List.of(f.ws()))).andExpect(status().isOk());
        member(f,get("/api/v1/agents/"+f.agent()+"/impact"),null).andExpect(status().isOk())
            .andExpect(jsonPath("$.associated").value(1)).andExpect(jsonPath("$.defaults").value(1))
            .andExpect(jsonPath("$.workspaceIds",contains(f.ws())));
    }

    @Test void repairIsIdempotentAndIgnoresExistingProjectsRegardlessOfCallerVisibility() throws Exception {
        var f=fixture();
        jdbc.update("INSERT INTO execution_agent_workspace_grants(agent_id,workspace_id) VALUES(?,-1)",f.agent());
        jdbc.update("INSERT INTO execution_agent_project_allocations(agent_id,workspace_id,project_id) VALUES(?,?,-1)",f.agent(),f.ws());
        jdbc.update("INSERT INTO execution_project_agents(project_id,agent_id) VALUES(-1,?)",f.agent());
        jdbc.update("INSERT INTO execution_project_settings(project_id,default_agent_id) VALUES(-1,?)",f.agent());
        jdbc.update("INSERT INTO execution_schedules(workspace_id,project_id,subject_user_id,name,notifications_json) VALUES(?,-1,1,'old','{}')",f.ws());
        cleanup.run(null);
        cleanup.run(null);
        member(f,get("/api/v1/agents/"+f.agent()+"/impact"),null).andExpect(status().isOk())
            .andExpect(jsonPath("$.associated").value(1)).andExpect(jsonPath("$.defaults").value(1))
            .andExpect(jsonPath("$.workspaceIds",contains(f.ws())));
        member(f,get("/api/v1/workspaces/"+f.ws()+"/agent-project-allocations").param("agentId",f.agent()),null)
            .andExpect(status().isOk()).andExpect(jsonPath("$.projectIds",contains(f.project())));
        assertThat(jdbc.queryForObject("SELECT version FROM execution_schedules WHERE project_id=-1 AND deleted=TRUE",Long.class)).isEqualTo(2L);
    }
}
