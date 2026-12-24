package com.autumnharvestc.server.execution;

import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ExecutionAgentLoadTest extends StressJobsFixture {
    @Test void projectLoadRequiresOptInAndOnlyCountsJobsInTheSelectedProject() throws Exception {
        var f=configured(Map.of("maxStressProcesses",3));
        String projects="/api/v1/workspaces/"+f.ws()+"/projects";
        String other=body(member(f,post(projects),Map.of("groupId",f.group(),"name","other")))
                .path("id").asText();
        member(f,put("/api/v1/workspaces/"+f.ws()+"/agent-project-allocations"),
                Map.of("agentId",f.agent(),"projectIds",List.of(f.project(),other))).andExpect(status().isOk());
        member(f,put(projects+"/"+other+"/execution-settings"),Map.of("expectedVersion","0",
                "agentIds",List.of(f.agent()),"defaultAgentId",f.agent(),"policy",Map.of())).andExpect(status().isOk());
        claimStress(f,"project-load-active");
        member(f,post(f.url()+"/jobs"),stress(f,"project-load-next")).andExpect(status().isCreated());
        var old=body(member(f,get(f.url()+"/execution-agents"),Map.of()).andExpect(status().isOk()));
        assertThat(old.path("agents").path(0).has("projectLoad")).isFalse();
        String query="/execution-agents?includeProjectLoad=true";
        var current=body(member(f,get(f.url()+query),Map.of()).andExpect(status().isOk()));
        var shared=body(member(f,get(projects+"/"+other+query),Map.of()).andExpect(status().isOk()));
        assertThat(current.path("agents").path(0).path("projectLoad"))
                .isEqualTo(json.valueToTree(Map.of("active",1,"queued",1)));
        assertThat(shared.path("agents").path(0).path("projectLoad"))
                .isEqualTo(json.valueToTree(Map.of("active",0,"queued",0)));
    }
}
