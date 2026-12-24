package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.core.Role;
import com.autumnharvestc.server.store.MembershipRepo;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Instant;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:automation;DB_CLOSE_DELAY=-1",
        "apicc.server.admin-password=synthetic-root", "apicc.server.allow-registration=true",
        "apicc.automation.gateway=synthetic-test-gateway-service-authorization-local"})
@AutoConfigureMockMvc(printOnlyOnFailure = false, print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
class AutomationGrantTest {
    @Autowired MockMvc mvc;
    @Autowired ObjectMapper json;
    @Autowired MembershipRepo members;
    @Autowired JdbcTemplate db;
    String owner, member, memberId, ws, pid, other, base, control;
    final String api = "/api/v1/";
    final String gateway = "synthetic-test-gateway-service-authorization-local";
    String id() { return UUID.randomUUID().toString().substring(0, 12); }
    JsonNode read(MockHttpServletRequestBuilder request, String token) throws Exception {
        if (token != null) request.header("Authorization", token);
        var response = mvc.perform(request).andExpect(status().is2xxSuccessful()).andReturn().getResponse();
        return json.readTree(response.getContentAsByteArray());
    }
    MockHttpServletRequestBuilder send(String endpoint, Object data) throws Exception {
        return post(endpoint).contentType("application/json").content(json.writeValueAsBytes(data));
    }
    String login(String name, String password) throws Exception {
        return "Bearer " + read(send(api+"auth/login", Map.of("username", name, "password", password)), null).get("token").asText();
    }
    @BeforeEach void setup() throws Exception {
        owner = login("admin", "synthetic-root");
        String name = "auto" + id();
        memberId = read(send(api+"auth/register", Map.of("username", name, "password", "test-synthetic", "displayName", "author")), null).get("id").asText();
        member = login(name, "test-synthetic");
        ws = read(send(api+"workspaces", Map.of("name", id())), owner).get("id").asText();
        members.insert(Long.parseLong(ws), Long.parseLong(memberId), Role.EDITOR);
        String group = read(get(api+"workspaces/"+ws+"/groups"), owner).get(0).get("id").asText();
        String projects = api+"workspaces/"+ws+"/projects";
        pid = read(send(projects, Map.of("name","orders","groupId",group)), owner).get("id").asText();
        other = read(send(projects, Map.of("name","orders","groupId",group)), owner).get("id").asText();
        base = projects+"/"+pid;
        control = base+"/automation";
    }
    Map<String,Object> config(String mode, List<String> actions, List<String> tools) {
        return Map.of("mode", mode, "memberId", memberId, "name", "release",
                "actions", actions, "tools", tools, "concurrency", 1,
                "expiresAt", Instant.now().plusSeconds(600).toString(), "confirm", true);
    }
    JsonNode grant(String mode) throws Exception {
        return read(send(control, config(mode, List.of("read"), List.of("list-assets"))), owner);
    }
    @Test void scopedDelegationUsesItsOwnSubjectAndLosesAccessImmediatelyAfterRevoke() throws Exception {
        JsonNode created = grant("cli");
        String credential = "Bearer "+created.get("token").asText();
        JsonNode identity = read(get(api+"automation/identity"), credential);
        assertThat(identity.get("subjectId").asText()).isNotEqualTo(memberId);
        assertThat(identity.at("/user/id").asText()).isEqualTo(memberId);
        assertThat(identity.at("/project/projectId").asText()).isEqualTo(pid);
        assertThat(identity.at("/project/name").asText()).isEqualTo("orders");
        assertThat(identity.get("actions").toString()).isEqualTo("[\"read\"]");
        mvc.perform(get(api+"automation/identity").header("Authorization", member)).andExpect(status().isForbidden());
        mvc.perform(get(control).header("Authorization", member)).andExpect(status().isForbidden());
        mvc.perform(get(control).header("Authorization", credential)).andExpect(status().isForbidden());
        mvc.perform(get(api+"workspaces/"+ws+"/projects/"+other+"/assets").header("Authorization", credential)).andExpect(status().isForbidden());
        mvc.perform(send(base+"/jobs", Map.of()).header("Authorization", credential)).andExpect(status().isForbidden());
        mvc.perform(get(api+"auth/sessions").header("Authorization", credential)).andExpect(status().isForbidden());
        mvc.perform(post(api+"execution-snapshots/1/local-materials").header("Authorization", credential)).andExpect(status().isForbidden());
        String revoke = control+"/"+created.get("id").asText()+"/revoke";
        mvc.perform(send(revoke, Map.of("confirm", false)).header("Authorization", owner)).andExpect(status().isBadRequest());
        read(get(api+"automation/identity"), credential);
        read(send(revoke, Map.of("confirm", true)), owner);
        mvc.perform(get(api+"automation/identity").header("Authorization", credential)).andExpect(status().isUnauthorized());
        read(get(api+"me"), member);
        var dashboard = read(get(control), owner);
        assertThat(dashboard.toString()).doesNotContain(created.get("token").asText(), "tokenHash").contains("denied", "revoked");
        assertThat(dashboard.at("/grants/0/revoked").asBoolean()).isTrue();
    }
    @Test void enforcesRoleExpirationExplicitConsentAndKnownTools() throws Exception {
        var accepted = config("cli", List.of("read"), List.of("list-assets"));
        mvc.perform(send(control, accepted).header("Authorization", member)).andExpect(status().isForbidden());
        for (var invalid : List.of(
            Map.of("confirm", false), Map.of("actions", List.of("admin")), Map.of("tools", List.of("shell")),
            Map.of("expiresAt", "2000-01-01T00:00:00Z"), Map.of("concurrency", 0))) {
            var candidate = new HashMap<String,Object>(accepted);
            candidate.putAll(invalid);
            mvc.perform(send(control, candidate).header("Authorization", owner)).andExpect(status().isBadRequest());
        }
        JsonNode created = grant("cli");
        String credential = "Bearer "+created.get("token").asText();
        db.update("UPDATE automation_grants SET expires_at=TIMESTAMP '2000-01-01 00:00:00' WHERE id=?", created.get("id").asText());
        mvc.perform(get(api+"automation/identity").header("Authorization", credential)).andExpect(status().isUnauthorized());
        members.updateRole(Long.parseLong(ws), Long.parseLong(memberId), Role.VIEWER);
        var privileged = config("cli", List.of("read", "run"), List.of("list-assets", "prepare-run", "start-run"));
        mvc.perform(send(control, privileged).header("Authorization", owner)).andExpect(status().isForbidden());
        read(send(control, accepted), owner);
    }
    @Test void remoteAccessRequiresAnAuthenticatedGatewayAndRejectsUnscopedCalls() throws Exception {
        var created = grant("remote-machine");
        var token = "Bearer "+created.get("token").asText();
        mvc.perform(get(api+"automation/identity").header("Authorization", token)).andExpect(status().isForbidden());
        JsonNode identity = read(get(api+"automation/identity").header("X-Apicc-Gateway", gateway), token);
        assertThat(identity.at("/mode").asText()).isEqualTo("remote-machine");
        mvc.perform(get(base+"/assets").header("Authorization", token).header("X-Apicc-Gateway",gateway))
                .andExpect(status().isForbidden());
        mvc.perform(get(api+"admin/users").header("Authorization", token).header("X-Apicc-Gateway",gateway))
                .andExpect(status().isForbidden());
    }

    Map<String,Object> call(String tool, String digest) {
        return Map.of("tool",tool, "digest", digest, "objectId", "ticket:synthetic", "agentId", "5");
    }

    @Test void copySourceIsExplicitAndReadOnlyForEveryAuthorizedCall() throws Exception {
        var grant = new HashMap<>(config("remote-machine",List.of("read","write"),
                List.of("changes-preview","changes-apply","list-assets")));
        grant.put("copySourceProjectId",pid);
        mvc.perform(send(control,grant).header("Authorization",owner)).andExpect(status().isBadRequest());
        grant.put("copySourceProjectId",other);
        var created = read(send(control,grant),owner);
        String token = "Bearer "+created.get("token").asText();
        String header = "X-Apicc-Gateway";
        JsonNode identity=read(get(api+"automation/identity").header(header,gateway),token);
        assertThat(identity.at("/project/projectId").asText()).isEqualTo(pid);
        assertThat(identity.at("/copySource/projectId").asText()).isEqualTo(other);
        assertThat(read(get(control),owner).at("/grants/0/copySourceProjectId").asText()).isEqualTo(other);
        String calls=api+"automation/calls";
        var preview = read(send(calls,call("changes-preview","b".repeat(64))).header(header,gateway),token);
        assertThat(preview.get("state").asText()).isEqualTo("allowed");
        String source = api+"workspaces/"+ws+"/projects/"+other+"/assets";
        String lease=preview.get("id").asText();
        read(get(source).header(header,gateway).header("X-Apicc-Call",lease),token);
        read(send(calls+"/"+lease+"/finish",Map.of("state","ok")).header(header,gateway),token);
        var apply=call("changes-apply","a".repeat(64));
        var confirmation=read(send(calls,apply).header(header,gateway),token);
        assertThat(confirmation.get("state").asText()).isEqualTo("pending");
        read(send(control+"/approvals/"+confirmation.get("id").asText(),Map.of("allow",true)),owner);
        var allowed=read(send(calls,apply).header(header,gateway),token);
        mvc.perform(put(source).header(header,gateway).header("X-Apicc-Call",allowed.get("id").asText())
                .header("Authorization",token).contentType("application/json").content("{}")).andExpect(status().isForbidden());
        members.updateRole(Long.parseLong(ws), Long.parseLong(memberId), Role.VIEWER);
        mvc.perform(get(api+"automation/identity").header(header,gateway).header("Authorization",token))
                .andExpect(status().isUnauthorized());
    }

    @Test void delegatedRunCannotRequestStressOrFreeRequestsAndCanDiscoverProjectAgents() throws Exception {
        JsonNode created = read(send(control,config("cli",List.of("read","run"),
                List.of("list-assets","prepare-run","start-run"))),owner);
        String token = "Bearer "+created.get("token").asText();
        assertThat(read(get(base+"/execution-agents"),token).path("agents").isArray()).isTrue();
        for(var target : List.of(Map.of("kind","stress"), Map.of("kind","debug","invocation",Map.of("mode","free")))){
            mvc.perform(send(base+"/jobs",Map.of("target",target,"agentId","5")).header("Authorization",token))
                    .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("automation_forbidden"));
        }
        mvc.perform(send(base+"/stress-batches",List.of()).header("Authorization",token)).andExpect(status().isForbidden());
        assertThat(read(get(control),owner).toString()).contains("denied");
    }
    @Test void approvalsAreBoundToTheFullActionAndQuotaSpansGatewaySessions() throws Exception {
        JsonNode created = read(send(control, config("remote-member",List.of("read","run","cancel"),
                List.of("list-assets","prepare-run","start-run","cancel-run"))), owner);
        String token = "Bearer "+created.get("token").asText();
        String calls = api+"automation/calls";
        String gatewayHeader = "X-Apicc-Gateway";
        var start = call("start-run", "a".repeat(64));
        var pending = read(send(calls, start).header(gatewayHeader, gateway), token);
        assertThat(pending.path("state").asText()).isEqualTo("pending");
        String approval = control+"/approvals/"+pending.get("id").asText();
        mvc.perform(send(approval, Map.of("allow", true)).header("Authorization",token)).andExpect(status().isForbidden());
        read(send(approval, Map.of("allow", true)), owner);
        assertThat(read(send(calls, call("cancel-run","a".repeat(64))).header(gatewayHeader, gateway), token)
                .path("state").asText()).isEqualTo("pending");
        assertThat(read(send(calls, call("start-run","b".repeat(64))).header(gatewayHeader, gateway), token)
                .path("state").asText()).isEqualTo("pending");
        var accepted = read(send(calls, start).header(gatewayHeader, gateway), token);
        assertThat(accepted.path("state").asText()).isEqualTo("allowed");
        var readCall = call("list-assets", "c".repeat(64));
        var first = read(send(calls, readCall).header(gatewayHeader, gateway), token);
        String lease = first.get("id").asText();
        read(get(base+"/assets").header(gatewayHeader,gateway).header("X-Apicc-Call",lease),token);
        mvc.perform(send(calls, readCall).header(gatewayHeader, gateway).header("Authorization",token))
                .andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("automation_quota"));
        read(send(calls+"/"+lease+"/finish", Map.of("state","ok")).header(gatewayHeader, gateway), token);
        mvc.perform(get(base+"/assets").header(gatewayHeader,gateway).header("X-Apicc-Call",lease)
                .header("Authorization", token)).andExpect(status().isForbidden());
        assertThat(read(send(calls, readCall).header(gatewayHeader, gateway), token).path("state").asText()).isEqualTo("allowed");
        read(send(calls+"/"+accepted.get("id").asText()+"/finish", Map.of("state","unknown")).header(gatewayHeader, gateway), token);
        assertThat(read(get(control),owner).toString()).contains("unknown","approved","denied","ok").doesNotContain("a".repeat(64));
    }

    @Test void multiAgentApprovalCoversEachReservedMachineUntilActualRelease() throws Exception {
        JsonNode created=read(send(control,config("remote-machine",List.of("read","stress"),
                List.of("list-assets","stress-start"))),owner);
        String token="Bearer "+created.get("token").asText();
        String calls=api+"automation/calls",header="X-Apicc-Gateway";
        var batch=new HashMap<>(call("stress-start","c".repeat(64)));
        batch.put("peerAgentIds",List.of("6","7"));
        var first=read(send(calls,batch).header(header,gateway),token);
        String id=first.get("id").asText();
        assertThat(read(get(control),owner).at("/approvals/0/agentId").asText()).isEqualTo("5,6,7");
        read(send(control+"/approvals/"+id,Map.of("allow",true)),owner);
        var changed=new HashMap<>(batch);
        changed.put("peerAgentIds",List.of("6","8"));
        assertThat(read(send(calls,changed).header(header,gateway),token).get("state").asText()).isEqualTo("pending");
        assertThat(read(send(calls,batch).header(header,gateway),token).get("state").asText()).isEqualTo("allowed");
        var competing=new HashMap<>(call("stress-start","d".repeat(64)));
        competing.put("agentId","6");
        var next=read(send(calls,competing).header(header,gateway),token);
        read(send(control+"/approvals/"+next.get("id").asText(),Map.of("allow",true)),owner);
        mvc.perform(send(calls,competing).header(header,gateway).header("Authorization",token)).andExpect(status().isTooManyRequests());
        db.update("""
            INSERT INTO execution_jobs(execution_id,workspace_id,project_id,submitted_by,agent_id,snapshot_id,
              intent_id,intent_hash,submission_json,task_json,inputs_json,inputs_digest,state,cancel_state,execution_released)
              VALUES(201,?,?,?,6,1,'test','a','{}','{}','{}','b','ended','requested',FALSE)
            """,ws,pid,memberId);
        long job=Objects.requireNonNull(db.queryForObject("SELECT id FROM execution_jobs WHERE execution_id=201",Long.class));
        db.update("UPDATE automation_resources SET job_id=? WHERE call_id=? AND agent_id='6'",job,id);
        read(send(calls+"/"+id+"/finish",Map.of("state","unknown")).header(header,gateway),token);
        db.update("UPDATE automation_calls SET expires_at=TIMESTAMP '2000-01-01 00:00:00' WHERE id=?",id);
        mvc.perform(send(calls,competing).header(header,gateway).header("Authorization",token)).andExpect(status().isTooManyRequests());
        db.update("UPDATE execution_jobs SET execution_released=TRUE WHERE id=?",job);
        assertThat(read(send(calls,competing).header(header,gateway),token).get("state").asText()).isEqualTo("allowed");
    }
}
