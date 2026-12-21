package com.autumnharvestc.server.execution;

import com.autumnharvestc.server.execution.agent.AgentService;
import com.autumnharvestc.server.store.UserRepo;
import java.util.List;
import java.util.Map;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@org.springframework.test.context.TestPropertySource(properties="spring.datasource.url=jdbc:h2:mem:ops-agent-drill;DB_CLOSE_DELAY=-1")
class AgentLifecycleDrillTest extends OccurrenceFixture {
    @Autowired AgentService service;
    @Autowired UserRepo accounts;

    @Test void isolatedRotationAndRetirementPreserveJobsAndRequireExplicitMigration() throws Exception {
        var f=fixture();var owner=accounts.findByUsername("admin").orElseThrow();
        var id=once(f);String old=f.agent(),impact="/api/v1/agents/"+old+"/impact";
        var queued=body(member(f,post(f.url()+"/jobs"),submission(f,"before-rotation")).andExpect(status().isCreated()));
        for(int i=0;i<2;i++)member(f,get(impact),Map.of()).andExpect(status().isOk())
            .andExpect(jsonPath("$.defaults").value(1)).andExpect(jsonPath("$.schedules").value(1)).andExpect(jsonPath("$.inFlight").value(1));
        registerRuntime(f,"session-one","0");
        member(f,post("/api/v1/jobs/"+queued.get("jobId").asText()+"/cancel"),Map.of()).andExpect(status().isOk());
        member(f,put(f.url()+"/schedules/"+id),Map.of("expectedVersion","2","enabled",false)).andExpect(status().isOk());
        service.patch(owner,old,null,false);
        var stale=service.issueEnrollment(owner,old);
        var issued=service.issueEnrollment(owner,old);
        var rotated=service.enroll((String)issued.get("enrollmentToken"));
        mvc.perform(post("/api/v1/runner/enroll").contentType("application/json").content(json.writeValueAsString(Map.of(
            "enrollmentToken",stale.get("enrollmentToken"))))).andExpect(status().isUnauthorized());
        agent(f,post("/api/v1/runner/runtime"),Map.of()).andExpect(status().isUnauthorized());
        var active=new F(f.token(),f.ws(),f.group(),f.project(),f.snapshot(),old,(String)rotated.get("agentToken"),f.assets());
        registerRuntime(active,"session-rotated","0");

        var replacement=Long.toString(service.create(owner,"isolated replacement").id());
        service.grantWorkspaces(owner,replacement,List.of(f.ws()));
        service.allocate(owner,f.ws(),replacement,List.of(f.project()));
        service.associate(owner,f.ws(),f.project(),List.of(old,replacement),replacement);
        var nextCode=service.issueEnrollment(owner,replacement);
        var nextIdentity=service.enroll((String)nextCode.get("enrollmentToken"));
        var next=new F(f.token(),f.ws(),f.group(),f.project(),f.snapshot(),replacement,(String)nextIdentity.get("agentToken"),f.assets());
        registerRuntime(next,"session-next","0");
        member(next,put(next.url()+"/schedules/"+id),Map.of("expectedVersion","3","refreshExecution",true,"execution",execution(save(next)))).andExpect(status().isOk());
        member(next,get(impact),Map.of()).andExpect(jsonPath("$.defaults").value(0)).andExpect(jsonPath("$.schedules").value(0));
        service.associate(owner,f.ws(),f.project(),List.of(replacement),replacement);
        service.revoke(owner,old);
        agent(active,post("/api/v1/runner/runtime"),Map.of()).andExpect(status().isUnauthorized());
        assertThat(service.candidates(owner,f.ws(),f.project())).allMatch(a->a.id()!=Long.parseLong(old));
        member(f,post(f.url()+"/jobs"),submission(f,"retired")).andExpect(status().is4xxClientError());
        member(next,post(next.url()+"/jobs"),submission(next,"after-retirement")).andExpect(status().isCreated());
    }
}
