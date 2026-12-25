package com.autumnharvestc.server.execution;

import com.autumnharvestc.server.execution.agent.AgentService;
import com.fasterxml.jackson.databind.JsonNode;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.test.web.servlet.ResultActions;
import java.util.*;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class ProtocolMarketApiTest extends ExecutionManagementFixture {
    @Autowired AgentService agents;
    ResultActions request(Fixture f, Map<String,Object> action) throws Exception {
        return mvc.perform(post(f.url()+"/protocols/manage").header("Authorization","Bearer "+f.token())
            .contentType("application/json").content(json.writeValueAsString(action)));
    }
    JsonNode get(Fixture f,boolean managed) throws Exception {
        return body(mvc.perform(org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get(f.url()+"/protocols"+(managed?"/manage":""))
            .header("Authorization","Bearer "+f.token())).andExpect(status().isOk()));
    }
    @Test void reviewDeploymentAndWithdrawalUseTheProjectAndCurrentNodeAssignment() throws Exception {
        var f=fixture();
        String payload="""
            {"format":"apicc-rpc-v1","id":"orders.rpc","version":"1.0.0","name":"Orders RPC","operations":["get"],"fields":[]}
            """;
        var publish=Map.<String,Object>of("action","publish","revision",0,"payload",payload,"source","internal QA","allowOffline",true);
        var bad=new HashMap<>(publish);bad.put("payload",payload.replace("\"fields\"","\"script\":\"x\",\"fields\""));
        request(f,bad).andExpect(status().isBadRequest());
        var view=body(request(f,publish).andExpect(status().isOk()));
        String digest=view.at("/items/0/digest").asText();
        long revision=view.get("revision").longValue();
        assertThat(view.at("/items/0/status").asText()).isEqualTo("pending");
        assertThat(get(f,false).get("items").isEmpty()).isTrue();
        request(f,publish).andExpect(status().isConflict());
        request(f,Map.of("revision",revision,"action","deploy","agentId",f.agent(),"digest",digest)).andExpect(status().isConflict());
        view=body(request(f,Map.of("revision",revision,"action","approve","digest",digest)).andExpect(status().isOk()));
        assertThat(get(f,false).at("/items/0/status").asText()).isEqualTo("approved");
        var deploy=Map.<String,Object>of("revision",view.get("revision").longValue(),"action","deploy","agentId",f.agent(),"digest",digest);
        request(f,deploy).andExpect(status().isForbidden());
        agents.grantWorkspaces(f.admin(),f.agent(),List.of(f.ws()));
        agents.allocate(f.admin(),f.ws(),f.agent(),List.of(f.project()));
        agents.associate(f.admin(),f.ws(),f.project(),List.of(f.agent()),f.agent());
        view=body(request(f,deploy).andExpect(status().isOk()));
        assertThat(get(f,false).at("/items/0/agents/0").asText()).isEqualTo(f.agent());
        view=body(request(f,Map.of("revision",view.get("revision").longValue(),"action","remove","agentId",f.agent(),"digest",digest)).andExpect(status().isOk()));
        assertThat(get(f,false).at("/items/0/agents").isEmpty()).isTrue();
        request(f,Map.of("revision",view.get("revision").longValue(),"action","withdraw","digest",digest)).andExpect(status().isOk());
        assertThat(get(f,false).at("/items/0/status").asText()).isEqualTo("withdrawn");
        assertThat(get(f,true).get("events").size()).isEqualTo(5);
        assertThat(get(fixture(),true).get("items").isEmpty()).isTrue();
    }
}
