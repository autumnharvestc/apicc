package com.autumnharvestc.server.admin;

import com.autumnharvestc.server.store.*;
import com.autumnharvestc.server.core.Role;
import com.fasterxml.jackson.databind.*;
import java.time.Instant;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.security.crypto.bcrypt.BCryptPasswordEncoder;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.test.annotation.DirtiesContext;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:transition-${random.uuid};DB_CLOSE_DELAY=-1",
        "apicc.server.admin-username=admin","apicc.server.admin-password=test-admin-789"})
@AutoConfigureMockMvc
@DirtiesContext(classMode=DirtiesContext.ClassMode.AFTER_EACH_TEST_METHOD)
class AccountTransitionTest {
    @Autowired MockMvc mvc;
    @Autowired UserRepo users;
    @Autowired MembershipRepo members;
    @Autowired ObjectMapper json;
    @Autowired JdbcTemplate db;
    long admin,owner,successor,reviewer;
    String operator,recipient,review;
    static final String REQUESTS="/api/v1/governance/requests";
    static final String USERS="/api/v1/admin/users/";
    long insert(String name,PlatformRole role) {
        return users.insert(new UserAccount(null,name,new BCryptPasswordEncoder(4).encode("test-admin-789"),
                name,role,false,Instant.now())).id();
    }
    String login(String name) throws Exception {
        return send(post("/api/v1/auth/login"),"","{\"username\":\""+name+"\",\"password\":\"test-admin-789\"}",200).path("token").asText();
    }
    JsonNode send(MockHttpServletRequestBuilder request,String token,String body,int expected)throws Exception {
        if(!token.isEmpty())request.header("Authorization","Bearer "+token);
        var response=mvc.perform(request.contentType("application/json").content(body)).andExpect(status().is(expected))
                .andReturn().getResponse().getContentAsString();
        return response.isEmpty()?null:json.readTree(response);
    }
    @BeforeEach void seed() throws Exception {
        admin=users.findByUsername("admin").orElseThrow().id();
        owner=insert("outgoing",PlatformRole.USER);
        successor=insert("incoming",PlatformRole.USER);
        db.update("INSERT INTO workspaces(id,name,created_by,created_at) VALUES(7801,'交接样例',?,CURRENT_TIMESTAMP)",owner);
        members.insert(7801L,owner,Role.OWNER);
        members.insert(7801L,successor,Role.EDITOR);
        operator=login("admin");recipient=login("incoming");
    }
    long request(String action,long target,String extra)throws Exception{
        String data="{\"action\":\""+action+"\",\"targetId\":\""+target+"\","+extra+"}";
        return send(post(REQUESTS),operator,data,200).path("id").asLong();
    }
    void decide(long request,String token,int status)throws Exception {
        send(post(REQUESTS+"/"+request+"/decision"),token,"{\"approve\":true}",status);
    }

    @Test void disableImmediatelyFreezesDelegationsAndRetainsAnInventory()throws Exception {
        db.update("INSERT INTO execution_schedules(id,workspace_id,project_id,subject_user_id,name,enabled,notifications_json) VALUES(10,7801,80,?,'隔离定时任务',TRUE,'{}')",owner);
        db.update("INSERT INTO execution_script_grants VALUES(40,7801,80,5,'project','[]',?,CURRENT_TIMESTAMP)",owner);
        db.update("INSERT INTO execution_schedule_grants VALUES(7801,80,3,?)","[\""+owner+"\",\""+successor+"\"]");
        String uri=USERS+owner;
        send(get(uri+"/transition"),recipient,"",403);
        var preview=send(get(uri+"/transition"),operator,"",200);
        assertThat(preview.path("items").toString()).contains("owner","schedule","script","delegate").doesNotContain("notifications_json");
        send(post(uri+"/disable"),operator,"{\"expectedRevision\":1}",204);
        assertThat(members.findRole(7801L,owner)).contains(Role.OWNER);
        var after=send(get(uri+"/transition"),operator,"",200);
        assertThat(after.path("pending").toString()).contains("owner","schedule","script","delegate");
        send(post(uri+"/enable"),operator,"{\"expectedRevision\":2}",204);
        assertThat(db.queryForObject("SELECT enabled FROM execution_schedules WHERE id=10",Boolean.class)).isFalse();
        assertThat(db.queryForObject("SELECT grant_scope FROM execution_script_grants WHERE agent_id=40",String.class)).isEqualTo("script-version");
        assertThat(db.queryForObject("SELECT user_ids_json FROM execution_schedule_grants WHERE workspace_id=7801",String.class)).isEqualTo("[\""+successor+"\"]");
    }

    @Test void emergencySuccessionRequiresExistingRecipientAndBothMembershipVersions()throws Exception {
        send(post(USERS+owner+"/depart"),operator,"{\"expectedRevision\":1}",204);
        send(post(USERS+owner+"/enable"),operator,"{\"expectedRevision\":2}",409);
        var args="\"successorId\":\""+successor+"\",\"workspaceId\":\"7801\",\"expectedRevision\":2";
        var stale=request("owner",owner,args);
        decide(stale,operator,403);
        db.update("INSERT INTO access_members(workspace_id,user_id,revision) VALUES(7801,?,2)",successor);
        decide(stale,recipient,409);
        assertThat(members.findRole(7801L,owner)).contains(Role.OWNER);
        var current=request("owner",owner,args);
        decide(current,recipient,204);
        assertThat(members.findRole(7801L,owner)).isEmpty();
        assertThat(members.findRole(7801L,successor)).contains(Role.OWNER);
        send(post(USERS+owner+"/enable"),operator,"{\"expectedRevision\":2}",204);
        assertThat(members.findRole(7801L,owner)).isEmpty();
    }

    @Test void platformSuccessionNeedsConsentAndRevokesBothDeviceSets()throws Exception {
        var id=request("platform",admin,"\"successorId\":\""+successor+"\",\"expectedRevision\":1");
        decide(id,operator,403);
        assertThat(send(get(REQUESTS),recipient,"",200).get(0).path("canDecide").asBoolean()).isTrue();
        decide(id,recipient,204);
        assertThat(users.findById(admin).orElseThrow().role()).isEqualTo(PlatformRole.USER);
        assertThat(users.findById(successor).orElseThrow().role()).isEqualTo(PlatformRole.SUPERADMIN);
        assertThat(members.findRole(7801L,successor)).contains(Role.EDITOR);
        send(get("/api/v1/me"),operator,"",401);
        send(get("/api/v1/me"),recipient,"",401);
    }

    @Test void approvalIsBoundToTargetActionAndScopeAndConsumedOnlyOnce()throws Exception {
        reviewer=insert("reviewer",PlatformRole.SUPERADMIN);
        review=login("reviewer");
        var activation=USERS+successor+"/activation";
        send(post(activation),operator,"",409);
        var id=request("activation",successor,"\"expectedRevision\":1,\"approverId\":\""+reviewer+"\"");
        decide(id,operator,403);
        decide(id,review,204);
        send(post(USERS+owner+"/activation"),operator,"",409);
        send(post(USERS+successor+"/password-reset"),operator,"{\"newPassword\":\"new-test-456\"}",409);
        send(post(activation),operator,"",200);
        send(post(activation),operator,"",409);
        var endpoint=USERS+successor+"/workspace-role";
        id=request("workspace-role",successor,"\"workspaceId\":\"7801\",\"role\":\"VIEWER\",\"expectedRevision\":1,\"approverId\":\""+reviewer+"\"");
        decide(id,review,204);
        send(put(endpoint),operator,"{\"workspaceId\":\"7801\",\"role\":\"ADMIN\",\"expectedRevision\":1}",409);
        send(put(endpoint),operator,"{\"workspaceId\":\"7801\",\"role\":\"VIEWER\",\"expectedRevision\":1}",204);
        assertThat(members.findRole(7801L,successor)).contains(Role.VIEWER);
    }
}
