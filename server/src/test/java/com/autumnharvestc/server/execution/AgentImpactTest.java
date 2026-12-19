package com.autumnharvestc.server.execution;

import org.junit.jupiter.api.Test;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AgentImpactTest extends ExecutionManagementFixture {
    @Test void platformImpactOnlyCountsCurrentSchedulesAndNeverReturnsScheduleContent() throws Exception {
        var f=fixture();
        var path="/api/v1/agents/"+f.agent()+"/impact";
        var owner="Bearer "+f.token();
        mvc.perform(get(path)).andExpect(status().isUnauthorized());
        var admin=member(f,"ADMIN");
        var login=body(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post("/api/v1/auth/login")
            .contentType("application/json").content(json.writeValueAsString(java.util.Map.of(
                "username",admin.username(),"password","password123")))).andExpect(status().isOk()));
        mvc.perform(get(path).header("Authorization","Bearer "+login.get("token").asText()))
            .andExpect(status().isForbidden());
        mvc.perform(get(path).header("Authorization",owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.associated").value(0)).andExpect(jsonPath("$.inFlight").value(0));
        jdbc.update("INSERT INTO execution_project_agents(project_id,agent_id) VALUES (?,?)",f.project(),f.agent());
        jdbc.update("MERGE INTO execution_project_settings(project_id,default_agent_id) KEY(project_id) VALUES(?,?)",f.project(),f.agent());
        jdbc.update("INSERT INTO execution_schedules(workspace_id,project_id,subject_user_id,name,notifications_json,revision) VALUES(?,?,?,'private-asset','{}',2)",
            f.ws(),f.project(),f.admin().id());
        var schedule=jdbc.queryForObject("SELECT id FROM execution_schedules WHERE project_id=?",Long.class,f.project());
        for(int revision: new int[]{1,2}) jdbc.update("""
            INSERT INTO execution_schedule_revisions(workspace_id,project_id,schedule_id,revision,subject_user_id,rule_json,
                policies_json,execution_json,snapshot_version,manifest_hash) VALUES (?,?,?,?,?,'{}','{}',?,'1','hash')
            """,f.ws(),f.project(),schedule,revision,f.admin().id(),json.writeValueAsString(java.util.Map.of("agentId",f.agent())));
        mvc.perform(get(path).header("Authorization",owner)).andExpect(status().isOk())
            .andExpect(jsonPath("$.associated").value(1)).andExpect(jsonPath("$.defaults").value(1))
            .andExpect(jsonPath("$.schedules").value(1)).andExpect(jsonPath("$.enabled").value(0))
            .andExpect(content().string(org.hamcrest.Matchers.not(org.hamcrest.Matchers.containsString("private-asset"))));
        jdbc.update("UPDATE execution_schedule_revisions SET execution_json=? WHERE schedule_id=? AND revision=2",
            json.writeValueAsString(java.util.Map.of("agentId","oops")),schedule);
        mvc.perform(get(path).header("Authorization",owner)).andExpect(jsonPath("$.unknown").value(1))
            .andExpect(jsonPath("$.schedules").value(0)).andExpect(jsonPath("$.workspaceIds").isArray());
        jdbc.update("UPDATE execution_schedules SET deleted=TRUE WHERE id=?",schedule);
        mvc.perform(get(path).header("Authorization",owner)).andExpect(jsonPath("$.schedules").value(0));
    }
}
