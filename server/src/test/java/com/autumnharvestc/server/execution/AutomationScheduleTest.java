package com.autumnharvestc.server.execution;

import java.time.Instant;
import java.util.*;
import org.junit.jupiter.api.Test;
import org.springframework.test.context.TestPropertySource;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@TestPropertySource(properties="spring.datasource.url=jdbc:h2:mem:apicc-automation-schedules;DB_CLOSE_DELAY=-1")
class AutomationScheduleTest extends OccurrenceFixture {
    @Test void pausedCreationAndTriggerBothRequireTheOriginalDelegation()throws Exception {
        var f=fixture();now(origin);
        var owner=jdbc.queryForObject("SELECT user_id FROM memberships WHERE workspace_id=? AND role='OWNER'",String.class,Long.valueOf(f.ws()));
        var grant=body(member(f,post(f.url()+"/automation"),Map.of("mode","cli","name","qa-nightly","memberId",owner,
            "actions",List.of("read","schedule"),"tools",List.of("schedule-save","schedule-update","schedule-history","notifications-list"),
            "concurrency",1,"expiresAt",Instant.now().plusSeconds(600).toString(),"confirm",true)).andExpect(status().isOk()));
        var delegated=new F(grant.get("token").asText(),f.ws(),f.group(),f.project(),f.snapshot(),f.agent(),f.agentToken(),f.assets());
        var input=save(f);
        input.put("rule",Map.of("kind","once","atUtc","2035-01-01T00:01:00Z","timeZone","Asia/Shanghai"));
        var result=body(member(delegated,post(f.url()+"/schedules"),input).andExpect(status().isCreated()));
        String schedule=result.get("id").asText();
        assertThat(result.get("enabled").asBoolean()).isFalse();
        member(delegated,put(f.url()+"/schedules/"+schedule),Map.of("expectedVersion","1","enabled",true))
                .andExpect(status().isOk());
        member(delegated,get(f.url()+"/notifications"),Map.of()).andExpect(status().isOk()).andExpect(jsonPath("$.items").isArray());
        member(delegated,get("/api/v1/workspaces/"+f.ws()+"/notifications"),Map.of()).andExpect(status().isForbidden());
        member(f,post(f.url()+"/automation/"+grant.get("id").asText()+"/revoke"),Map.of("confirm",true)).andExpect(status().isOk());
        now(origin.plusSeconds(60));
        assertThat(occurrences.scan("automation-expired")).isEmpty();
        var saved=body(member(f,get(f.url()+"/schedules/"+schedule),Map.of()).andExpect(status().isOk()));
        assertThat(saved.get("enabled").asBoolean()).isFalse();
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_jobs WHERE schedule_id=?",Integer.class,Long.valueOf(schedule))).isZero();
    }
}
