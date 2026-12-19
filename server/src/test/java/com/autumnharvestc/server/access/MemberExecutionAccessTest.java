package com.autumnharvestc.server.access;

import com.autumnharvestc.server.execution.agent.AgentRepo;
import java.util.List;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.ResultActions;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;
import static org.assertj.core.api.Assertions.assertThat;

class MemberExecutionAccessTest extends AccessHttpFixture {
    @Autowired JdbcTemplate db;
    @Autowired AgentRepo agents;

    private ResultActions read(Scope scope, Actor caller, Actor person) throws Exception {
        return mvc.perform(get(scope.projectUrl()+"/execution-access/"+person.id())
            .header("Authorization","Bearer "+caller.token()));
    }

    @Test void explainsEffectiveProjectAccessWithoutExposingScriptsOrOtherUsers() throws Exception {
        var f = scope();
        read(f,f.owner(),f.target()).andExpect(status().isNotFound());
        member(f,"EDITOR",0).andExpect(status().isOk());
        read(f,f.target(),f.owner()).andExpect(status().isForbidden());
        read(f,f.owner(),f.target()).andExpect(status().isOk())
            .andExpect(jsonPath("$.role").value("EDITOR"))
            .andExpect(jsonPath("$.task").value(true))
            .andExpect(jsonPath("$.schedule").value(false))
            .andExpect(jsonPath("$.agents").isEmpty());
        db.update("INSERT INTO execution_schedule_grants(workspace_id,project_id,version,user_ids_json) VALUES(?,?,1,?)",
            Long.valueOf(f.workspace()),Long.valueOf(f.project()),json.writeValueAsString(List.of(f.target().id())));
        var node = agents.create("QA-01");
        db.update("INSERT INTO execution_agent_workspace_grants(agent_id,workspace_id) VALUES (?,?)",node.id(),f.workspace());
        db.update("INSERT INTO execution_agent_project_allocations(agent_id,workspace_id,project_id) VALUES (?,?,?)",node.id(),f.workspace(),f.project());
        read(f,f.owner(),f.target()).andExpect(jsonPath("$.agents").isEmpty());
        db.update("INSERT INTO execution_project_agents(project_id,agent_id) VALUES (?,?)",f.project(),node.id());
        var report = body(read(f,f.owner(),f.target()).andExpect(status().isOk()));
        assertThat(report.path("schedule").asBoolean()).isTrue();
        var agent = report.path("agents").get(0);
        assertThat(agent.path("name").asText()).isEqualTo("QA-01");
        assertThat(agent.path("approval").asText()).isIn("blocked","missing");
        assertThat(agent.size()).isEqualTo(3);
        acl(f,"VIEWER",0).andExpect(status().isOk());
        read(f,f.owner(),f.target()).andExpect(jsonPath("$.task").value(false))
            .andExpect(jsonPath("$.schedule").value(false))
            .andExpect(jsonPath("$.reason").value("role-floor"))
            .andExpect(jsonPath("$.agents").isEmpty());
    }

    @Test void separatesDirectoryRestrictionsFromOverridesAwaitingConfirmation() throws Exception {
        var f=scope();
        member(f,"VIEWER",0).andExpect(status().isOk());
        acl(f,"ADMIN",0).andExpect(status().isOk());
        mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete(
            f.workspaceUrl()+"/members/"+f.target().id()).param("expectedRevision","1")
            .header("Authorization","Bearer "+f.owner().token())).andExpect(status().isNoContent());
        member(f,"VIEWER",2).andExpect(status().isOk());
        read(f,f.owner(),f.target()).andExpect(status().isOk())
            .andExpect(jsonPath("$.reason").value("pending-confirmation"));
        var directory=scope();
        member(directory,"EDITOR",0).andExpect(status().isOk());
        db.update("UPDATE memberships SET directory_projects='',directory_capabilities='task.execute' WHERE workspace_id=? AND user_id=?",
            directory.workspace(),directory.target().id());
        read(directory,directory.owner(),directory.target()).andExpect(status().isOk())
            .andExpect(jsonPath("$.reason").value("directory-policy"))
            .andExpect(jsonPath("$.agents").isEmpty());
    }

    @Test void workspaceAdminWithProjectRestrictionCannotInspectProjectExecution() throws Exception {
        var f = scope();
        member(f,"ADMIN",0).andExpect(status().isOk());
        acl(f,"NONE",0).andExpect(status().isOk());
        read(f,f.target(),f.owner()).andExpect(status().isForbidden());
        read(f,f.owner(),f.target()).andExpect(status().isOk())
            .andExpect(jsonPath("$.task").value(false))
            .andExpect(jsonPath("$.reason").value("explicit-none"));
    }
}
