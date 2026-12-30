package com.autumnharvestc.server.automation;

import com.autumnharvestc.server.core.Role;
import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.store.MembershipRepo;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Instant;
import java.util.*;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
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
    @Autowired AutomationAccess access;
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
        assertThat(dashboard.at("/grants/0/effective/status").asText()).isEqualTo("revoked");
        assertThat(dashboard.at("/grants/0/effective/tools").isEmpty()).isTrue();
    }
    @Test void dashboardRechecksTheSameToolsAsTheLiveCredentialAfterMemberChanges() throws Exception {
        var config=config("cli",List.of("read","write"),List.of("list-assets","changes-preview"));
        var created=read(send(control,config),owner);
        var token="Bearer "+created.get("token").asText();
        var initial=read(get(control),owner);
        assertThat(initial.path("checkedAt").asText()).isNotEmpty();
        assertThat(initial.at("/grants/0/effective/status").asText()).isEqualTo("active");
        members.updateRole(Long.parseLong(ws),Long.parseLong(memberId),Role.VIEWER);
        var scope=read(get(control),owner).at("/grants/0");
        var identity=read(get(api+"automation/identity"),token);
        assertThat(scope.at("/tools").toString()).contains("changes-preview");
        assertThat(scope.at("/effective/status").asText()).isEqualTo("limited");
        assertThat(scope.at("/effective/tools")).isEqualTo(identity.get("tools"));
        assertThat(scope.at("/effective/tools").toString()).doesNotContain("changes-preview");
        assertThat(scope.at("/effective/actions")).isEqualTo(identity.get("actions"));
        db.update("UPDATE automation_grants SET membership_epoch=membership_epoch+1 WHERE id=?",created.get("id").asText());
        var stale=read(get(control),owner).at("/grants/0/effective");
        assertThat(stale.path("status").asText()).isEqualTo("blocked");
        assertThat(stale.path("tools").isEmpty()).isTrue();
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
        assertThat(read(get(control),owner).at("/grants/0/effective/status").asText()).isEqualTo("expired");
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

    @Test void gatewayAndCallAliasesCannotBypassTheBoundProjectOrDisagree() throws Exception {
        var created=grant("remote-machine");
        var token="Bearer "+created.get("token").asText();
        String entry=api+"automation/identity";
        mvc.perform(get(entry).header("Authorization",token).header("X-Apicc-Gateway",gateway)
                .header("X-ApiTern-Gateway","private-conflict")).andExpect(status().isBadRequest());
        mvc.perform(get(entry).header("Authorization",token).header("X-Apicc-Gateway",gateway,gateway))
                .andExpect(status().isBadRequest());
        mvc.perform(get(entry).header("Authorization",token,token).header("X-ApiTern-Gateway",gateway))
                .andExpect(status().isBadRequest());
        assertThat(read(get(entry).header("X-ApiTern-Gateway",gateway).header("X-Apicc-Gateway",gateway),token)
                .path("mode").asText()).isEqualTo("remote-machine");
        var lease=read(send(api+"automation/calls",call("list-assets","c".repeat(64)))
                .header("X-ApiTern-Gateway",gateway),token).path("id").asText();
        mvc.perform(get(base+"/assets").header("X-Apicc-Gateway",gateway).header("Authorization",token)
                .header("X-Apicc-Call",lease).header("X-ApiTern-Call","private-conflict")).andExpect(status().isBadRequest());
        mvc.perform(get(base+"/assets").header("X-Apicc-Gateway",gateway).header("Authorization",token)
                .header("X-ApiTern-Call",lease,lease)).andExpect(status().isBadRequest());
        mvc.perform(get(api+"workspaces/"+ws+"/projects/"+other+"/assets").header("Authorization",token)
                .header("X-ApiTern-Gateway",gateway).header("X-ApiTern-Call",lease)).andExpect(status().isForbidden());
        read(get(base+"/assets").header("X-ApiTern-Gateway",gateway).header("X-ApiTern-Call",lease),token);
        read(send(api+"automation/calls/"+lease+"/finish", Map.of("state","ok")).header("X-ApiTern-Gateway",gateway),token);
        mvc.perform(get(base+"/assets").header("X-ApiTern-Gateway",gateway).header("Authorization",token)
                .header("X-ApiTern-Call",lease)).andExpect(status().isForbidden());
    }

    Map<String,Object> call(String tool, String digest) {
        return Map.of("tool",tool, "digest", digest, "objectId", "ticket:synthetic", "agentId", "5");
    }

    @Test void pendingApprovalCannotRestoreRemovedWriteAccess() throws Exception {
        var created=read(send(control,config("remote-machine",List.of("read","write"),
                List.of("list-assets","changes-apply"))),owner);
        var pending=read(send(api+"automation/calls",call("changes-apply","a".repeat(64)))
                .header("X-Apicc-Gateway",gateway),"Bearer "+created.get("token").asText());
        assertThat(pending.path("state").asText()).isEqualTo("pending");
        members.updateRole(Long.parseLong(ws),Long.parseLong(memberId),Role.VIEWER);
        mvc.perform(send(control+"/approvals/"+pending.path("id").asText(),Map.of("allow",true))
                .header("Authorization",owner)).andExpect(status().isForbidden());
    }

    @Test void unknownWriteDoesNotBlockAuthorizedProposalChecksOrOpenAdditionalWrites() throws Exception {
        String calls=api+"automation/calls", header="X-Apicc-Gateway";
        var tools=List.of("changes-apply","changes-preview","changes-get","changes-list","changes-reconcile","list-assets");
        String token="Bearer "+read(send(control,config("remote-machine",List.of("read","write"),tools)),owner)
                .path("token").asText();
        var mutation=call("changes-apply","a".repeat(64));
        var pending=read(send(calls,mutation).header(header,gateway),token);
        assertThat(pending.path("state").asText()).isEqualTo("pending");
        read(send(control+"/approvals/"+pending.path("id").asText(),Map.of("allow",true)),owner);
        var allowed=read(send(calls,mutation).header(header,gateway),token);
        String prior=allowed.path("id").asText();
        read(send(calls+"/"+prior+"/finish",Map.of("state","unknown")).header(header,gateway),token);

        for(String tool:List.of("changes-get","changes-list","changes-reconcile")) {
            var checked=read(send(calls,call(tool,"b".repeat(64))).header(header,gateway),token);
            String lease=checked.path("id").asText();
            assertThat(checked.path("state").asText()).isEqualTo("allowed");
            read(get(base+"/assets").header(header,gateway).header("X-Apicc-Call",lease),token);
            mvc.perform(get(api+"workspaces/"+ws+"/projects/"+other+"/assets").header(header,gateway)
                    .header("X-Apicc-Call",lease).header("Authorization",token)).andExpect(status().isForbidden());
            mvc.perform(put(base+"/assets").header(header,gateway).header("X-Apicc-Call",lease)
                    .header("Authorization",token).contentType("application/json").content("{}")).andExpect(status().isForbidden());
            mvc.perform(send(calls,call("list-assets","c".repeat(64))).header(header,gateway).header("Authorization",token))
                    .andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("automation_quota"));
            read(send(calls+"/"+lease+"/finish",Map.of("state","ok")).header(header,gateway),token);
        }
        mvc.perform(send(calls,call("changes-preview","d".repeat(64))).header(header,gateway).header("Authorization",token))
                .andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("automation_quota"));
        var replay=read(send(calls,mutation).header(header,gateway),token);
        assertThat(replay.path("state").asText()).isEqualTo("pending");
        read(send(control+"/approvals/"+replay.path("id").asText(),Map.of("allow",true)),owner);
        mvc.perform(send(calls,mutation).header(header,gateway).header("Authorization",token))
                .andExpect(status().isTooManyRequests());
        members.updateRole(Long.parseLong(ws),Long.parseLong(memberId),Role.VIEWER);
        mvc.perform(send(calls,call("changes-reconcile","b".repeat(64))).header(header,gateway).header("Authorization",token))
                .andExpect(status().isForbidden());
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

    @Test void remoteCapabilitiesDiscoverProjectAgentsWithoutExecutionPermission() throws Exception {
        String token = "Bearer "+read(send(control,config("remote-machine",List.of("read"),
                List.of("capabilities"))),owner).get("token").asText();
        String header="X-Apicc-Gateway";
        var lease=read(send(api+"automation/calls",call("capabilities","d".repeat(64))).header(header,gateway),token);
        var callId=lease.path("id").asText();
        assertThat(read(get(base+"/execution-agents").header(header,gateway).header("X-Apicc-Call",callId),token)
                .path("agents").isArray()).isTrue();
        mvc.perform(send(base+"/execution-snapshots",Map.of("expectedVersion","1")).header("Authorization",token)
                .header(header,gateway).header("X-Apicc-Call",callId)).andExpect(status().isForbidden());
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
    @Test void unavailablePreparedHandleIsDeniedBeforeOpeningAnApprovalOrAllocatingCapacity() throws Exception {
        var created = read(send(control,config("remote-member",List.of("read","run","stress"),
                List.of("list-assets","prepare-run","start-run","discard-run","stress-approve","stress-start"))),owner);
        String token = "Bearer "+created.get("token").asText();
        for (String tool : List.of("start-run", "discard-run", "stress-approve", "stress-start")) {
            var input = new HashMap<>(call(tool,"b".repeat(64)));
            input.put("agentId","");
            var response = mvc.perform(send(api+"automation/calls",input).header("X-Apicc-Gateway",gateway)
                    .header("Authorization",token)).andExpect(status().isConflict()).andReturn().getResponse();
            assertThat(response.getContentAsString()).contains("automation_ticket_unavailable");
        }
        var view = read(get(control),owner);
        assertThat(view.path("approvals").isArray()).isTrue();
        assertThat(view.path("approvals").size()).isZero();
        assertThat(view.toString()).contains("denied");
        String grantId=created.get("id").asText();
        assertThat(db.queryForObject("SELECT COUNT(*) FROM automation_calls WHERE grant_id=?",Long.class,grantId)).isZero();
        assertThat(db.queryForObject("""
                SELECT COUNT(*) FROM automation_resources r
                  JOIN automation_calls c ON c.id=r.call_id WHERE c.grant_id=?
                """,Long.class,grantId)).isZero();
        var valid=read(send(api+"automation/calls",call("start-run","b".repeat(64)))
                .header("X-Apicc-Gateway",gateway),token);
        assertThat(valid.path("state").asText()).isEqualTo("pending");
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
        // Enterprise protocol authorization is rechecked after the prepared task's start gate opens.
        assertThat(read(get(base+"/protocols").header(gatewayHeader,gateway)
                .header("X-Apicc-Call",accepted.path("id").asText()),token).path("items").isArray()).isTrue();
        for (String metadata : List.of("attachment-bindings","credentials","attachments")) {
            read(get(base+"/"+metadata).header(gatewayHeader,gateway)
                    .header("X-Apicc-Call",accepted.path("id").asText()),token);
        }
        mvc.perform(get(base+"/attachment-uses").header(gatewayHeader,gateway)
                .header("X-Apicc-Call",accepted.path("id").asText()).header("Authorization",token))
                .andExpect(status().isForbidden());
        var readCall = call("list-assets", "c".repeat(64));
        var first = read(send(calls, readCall).header(gatewayHeader, gateway), token);
        String lease = first.get("id").asText();
        mvc.perform(get(base+"/protocols").header(gatewayHeader,gateway).header("X-Apicc-Call",lease)
                .header("Authorization",token)).andExpect(status().isForbidden());
        mvc.perform(get(base+"/attachment-bindings").header(gatewayHeader,gateway).header("X-Apicc-Call",lease)
                .header("Authorization",token)).andExpect(status().isForbidden());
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

    @Test void syncAndPublicationDelegationsAreSeparateFromAssetWriteAndExternalDelivery() throws Exception {
        String policy="Bearer "+read(send(control,config("cli",List.of("read"),
                List.of("revisions-list","sync-policy","sync-history","publications-list","ai-preview",
                        "history-list","suite-preview","workflow-preview"))),owner).get("token").asText();
        read(get(base+"/jobs"),policy);
        read(get(base+"/sync/policy"),policy);
        read(get(base+"/sync/history"),policy);
        mvc.perform(send(base+"/sync/sources/probe/checks",Map.of()).header("Authorization",policy))
                .andExpect(status().isForbidden());
        mvc.perform(send(base+"/collaboration/publications/10/grants",Map.of("audience","external")).header("Authorization",policy))
                .andExpect(status().isForbidden());
        mvc.perform(send(control,config("cli",List.of("read","write"),List.of("publication-external")))
                .header("Authorization",owner)).andExpect(status().isBadRequest());
        var check=read(send(control,config("cli",List.of("read","external"),List.of("sync-check"))),owner);
        mvc.perform(send(base+"/collaboration/publications/10/grants",Map.of("audience","external"))
                .header("Authorization","Bearer "+check.get("token").asText())).andExpect(status().isForbidden());
    }
    @Test void remoteAssistantReadsOneProjectReportOnlyWhileHistoryIsAllowed() throws Exception {
        var tools=List.of("ai-preview","ai-offer","ai-review");
        var grant=read(send(control,config("remote-machine",List.of("read"),tools)),owner);
        String plain=grant.get("token").asText(), token="Bearer "+plain;
        String calls=api+"automation/calls", header="X-Apicc-Gateway";
        for (String project:List.of(pid,other)) {
            db.update("""
                INSERT INTO execution_jobs(execution_id,workspace_id,project_id,submitted_by,agent_id,snapshot_id,
                    intent_id,intent_hash,submission_json,task_json,inputs_json,inputs_digest,state)
                VALUES(?,?,?,?,4,1,'synthetic','a','{}','{}','{}','b','ended')
                """,project.equals(pid)?301:302,ws,project,memberId);
        }
        String own=api+"jobs/"+db.queryForObject("SELECT id FROM execution_jobs WHERE execution_id=301",Long.class);
        String foreign=api+"jobs/"+db.queryForObject("SELECT id FROM execution_jobs WHERE execution_id=302",Long.class);
        for (String tool:tools) {
            var lease=read(send(calls,call(tool,"a".repeat(64))).header(header,gateway),token).get("id").asText();
            java.util.function.Consumer<String> fetch=path->{
                var request=new MockHttpServletRequest("GET",path);
                request.addHeader(header,gateway);
                request.addHeader("X-Apicc-Call",lease);
                access.authenticate(plain,request);
                assertThat(request.getAttribute(AutomationAccess.ATTR)).isNotNull();
            };
            fetch.accept(own);
            fetch.accept(own+"/report");
            for(String path:List.of(foreign,foreign+"/report",base+"/jobs",own+"/stress-batch"))
                assertThatThrownBy(()->fetch.accept(path)).isInstanceOf(ApiException.class);
            db.update("INSERT INTO access_member_capabilities VALUES(?,?,?,?,?)",ws,pid,memberId,"history.read","deny");
            assertThatThrownBy(()->fetch.accept(own)).isInstanceOf(ApiException.class);
            assertThatThrownBy(()->fetch.accept(own+"/report")).isInstanceOf(ApiException.class);
            fetch.accept(base+"/assets");
            db.update("DELETE FROM access_member_capabilities WHERE workspace_id=? AND user_id=?",ws,memberId);
            read(send(calls+"/"+lease+"/finish",Map.of("state","ok")).header(header,gateway),token);
        }
    }
    @Test void projectMembershipAndJobOriginAreCheckedAgainAfterChanges() throws Exception {
        var grant=read(send(control,config("cli",List.of("read"),
                List.of("team-access","team-members","team-job","materials-list"))),owner);
        String token="Bearer "+grant.get("token").asText();
        assertThat(read(get(base+"/access"),token).get("effectiveRole").asText()).isEqualTo("EDITOR");
        var directory=read(get(control+"/members").param("name","author"),token);
        assertThat(directory.get("items")).hasSize(1);
        assertThat(directory.at("/items/0/memberId").asText()).isEqualTo(memberId);
        assertThat(directory.toString()).doesNotContain("password","token","email");
        db.update("""
            INSERT INTO execution_jobs(execution_id,workspace_id,project_id,submitted_by,agent_id,snapshot_id,
              intent_id,intent_hash,submission_json,task_json,inputs_json,inputs_digest,state)
              VALUES(202,?,?,?,4,1,'synthetic','a','{}','{}','{}','b','running')
            """,ws,pid,memberId);
        long job=Objects.requireNonNull(db.queryForObject("SELECT id FROM execution_jobs WHERE execution_id=202",Long.class));
        db.update("INSERT INTO automation_jobs(job_id,grant_id) VALUES(?,?)",job,grant.get("id").asText());
        JsonNode origin=read(get(control+"/jobs/"+job),token);
        assertThat(origin.get("subjectId").asText()).isEqualTo("automation:"+grant.get("id").asText());
        assertThat(origin.get("agentId").asText()).isEqualTo("4");
        assertThat(origin.get("state").asText()).isEqualTo("running");
        // The schedule can later be taken over by a member. The submitted job retains its original delegation.
        db.update("UPDATE execution_jobs SET schedule_id=301,schedule_revision=1,schedule_occurrence_id=401 WHERE id=?",job);
        JsonNode scheduled=read(get(control+"/jobs/"+job),token);
        assertThat(scheduled.get("source").asText()).isEqualTo("schedule");
        assertThat(scheduled.get("subjectId").asText()).isEqualTo("automation:"+grant.get("id").asText());
        assertThat(scheduled.get("delegatorId").asText()).isNotBlank();
        mvc.perform(get(api+"workspaces/"+ws+"/projects/"+other+"/automation/jobs/"+job)
                .header("Authorization",owner)).andExpect(status().isForbidden());
        members.delete(Long.parseLong(ws),Long.parseLong(memberId));
        assertThat(read(get(control+"/members").param("name","author"),owner).get("items")).isEmpty();
        mvc.perform(get(control+"/jobs/"+job).header("Authorization",token)).andExpect(status().isUnauthorized());
    }
}
