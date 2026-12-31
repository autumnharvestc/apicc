package com.autumnharvestc.server.auth;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.fasterxml.jackson.databind.node.ObjectNode;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.test.context.TestConfiguration;
import org.springframework.context.annotation.Bean;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.time.Clock;
import java.time.Instant;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:session-renewals;DB_CLOSE_DELAY=-1",
        "apicc.server.admin-password=synthetic-root","apicc.server.allow-registration=true"})
@AutoConfigureMockMvc(printOnlyOnFailure = false, print = org.springframework.boot.test.autoconfigure.web.servlet.MockMvcPrint.NONE)
class SessionRenewalTest {
    static final Instant START=Instant.parse("2027-01-01T00:00:00Z");
    static final String AUTH="/api/v1/auth/", POLICY="/api/v1/admin/session-policy";
    static final String ROOT="admin", MEMBER="renew-user";
    static class SessionClock extends Clock {
        volatile Instant now=START;
        @Override public Instant instant(){return now;}
        @Override public ZoneId getZone(){return ZoneOffset.UTC;}
        @Override public Clock withZone(ZoneId zone){return Clock.fixed(now,zone);}
        void minute(int minute){now=START.plusSeconds(minute*60L);}
    }
    @TestConfiguration static class Timed {
        @Bean SessionClock clock(){return new SessionClock();}
    }
    @Autowired MockMvc mvc;
    @Autowired SessionClock time;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper json;
    @BeforeEach void reset() throws Exception {
        time.minute(0);
        db.update("DELETE FROM tokens");
        if(db.queryForObject("SELECT COUNT(*) FROM users WHERE username=?",Integer.class,MEMBER)==0)
            mvc.perform(postJson("register", Map.of("username",MEMBER,"displayName","Renew","password","synthetic-root")))
                    .andExpect(status().isCreated());
    }

    JsonNode body(MvcResult r) throws Exception {return json.readTree(r.getResponse().getContentAsString());}
    MockHttpServletRequestBuilder postJson(String action,Object args) throws Exception {
        return post(AUTH+action).contentType("application/json").content(json.writeValueAsBytes(args));
    }
    Map<String,Object> credentials(String username, boolean remember) {
        return Map.of("username",username,"password","synthetic-root","remember",remember);
    }
    JsonNode login(String name,boolean remember) throws Exception {
        return body(mvc.perform(postJson("login",credentials(name,remember))).andExpect(status().isOk())
                .andExpect(jsonPath("$.refreshToken").isNotEmpty()).andExpect(jsonPath("$.remember").value(remember)).andReturn());
    }
    String bearer(JsonNode login){return "Bearer "+login.path("token").asText();}
    void me(JsonNode login,int code) throws Exception {
        mvc.perform(get("/api/v1/me").header("Authorization",bearer(login))).andExpect(status().is(code));
    }
    MockHttpServletRequestBuilder renew(JsonNode login,boolean active) throws Exception {
        return postJson("refresh",Map.of("refreshToken",login.path("refreshToken").asText(),"active",active));
    }
    JsonNode refresh(JsonNode login,boolean active,int code) throws Exception {
        var result=mvc.perform(renew(login,active)).andExpect(status().is(code)).andExpect(header().string("Cache-Control","no-store"));
        if(code==401)result.andExpect(jsonPath("$.code").value("unauthorized")).andExpect(jsonPath("$.reason").doesNotExist());
        return body(result.andReturn());
    }
    @Test void rememberedLapsesOnlyAtIdleOrOriginalHardLimit() throws Exception {
        var grant=login(ROOT,true);
        assertThat(grant.path("idleMinutes").asInt()).isEqualTo(43200);
        assertThat(grant.path("accessExpiresAt").asText()).isEqualTo("2027-01-01T01:00:00Z");
        assertThat(grant.path("expiresAt").asText()).isEqualTo("2027-04-01T00:00:00Z");
        String original=grant.path("sessionId").asText();
        var neglected=login(ROOT,true);
        for(int minute:new int[]{120,1440,4320,20160,43200,72000,100800,129599}){
            time.minute(minute);
            me(grant,401);
            var next=refresh(grant,true,200);
            assertThat(next.path("expiresAt")).isEqualTo(grant.path("expiresAt"));
            assertThat(next.path("sessionId").asText()).isEqualTo(original);
            assertThat(next.path("lastUsedAt").asText()).isEqualTo(time.instant().toString());
            assertThat(next.path("accessExpiresAt").asText()).isLessThanOrEqualTo("2027-04-01T00:00:00Z");
            refresh(grant,true,401);
            grant=next;
            me(grant,200);
            if(minute==43200)refresh(neglected,true,401);
        }
        time.minute(129600);
        me(grant,401);
        refresh(grant,true,401);
    }
    @Test void passiveRefreshAndReadsCannotExtendTemporaryIdle() throws Exception {
        var idle=login(ROOT,false);
        var working=login(MEMBER,false);
        assertThat(idle.path("idleMinutes").asInt()).isEqualTo(60);
        assertThat(idle.path("expiresAt").asText()).isEqualTo("2027-01-01T12:00:00Z");
        time.minute(55);
        me(idle,200);
        mvc.perform(post("/api/v1/background-status").header("Authorization",bearer(idle)))
                .andExpect(header().doesNotExist("X-ApiTern-Activity-At"));
        var newIdle=refresh(idle,false,200);
        assertThat(newIdle.path("lastUsedAt").asText()).isEqualTo(START.toString());
        time.minute(56);
        mvc.perform(post(AUTH+"activity").header("Authorization",bearer(working))).andExpect(status().isOk())
                .andExpect(jsonPath("$[0].lastUsedAt").value("2027-01-01T00:56:00Z"));
        time.minute(60);
        me(newIdle,401);
        refresh(newIdle,true,401);
        me(working,401);
        for(int minute=60;minute<720;minute+=55){
            time.minute(minute);
            working=refresh(working,true,200);
        }
        time.minute(720);
        refresh(working,true,401);
    }
    @Test void oneRotationWinsAndRevocationIsPerAccountAndDevice() throws Exception {
        var a=login(ROOT,true);
        var b=login(ROOT,false);
        var other=login(MEMBER,true);
        var gate=new CountDownLatch(1);
        JsonNode winner;
        try(var pool=Executors.newVirtualThreadPerTaskExecutor()){
            java.util.concurrent.Callable<MvcResult> call=()->{gate.await();return mvc.perform(renew(a,true)).andReturn();};
            var first=pool.submit(call);
            var second=pool.submit(call);
            gate.countDown();
            var one=first.get(10,TimeUnit.SECONDS);
            var two=second.get(10,TimeUnit.SECONDS);
            assertThat(java.util.List.of(one.getResponse().getStatus(),two.getResponse().getStatus())).containsExactlyInAnyOrder(200,401);
            winner=body(one.getResponse().getStatus()==200?one:two);
        }
        assertThat(winner.path("refreshToken")).isNotEqualTo(a.path("refreshToken"));
        assertThat(winner.path("token")).isNotEqualTo(a.path("token"));
        me(a,401);
        me(winner,200);
        var devices=body(mvc.perform(get(AUTH+"sessions").header("Authorization",bearer(winner))).andReturn());
        assertThat(devices).hasSize(2);
        assertThat(devices.toString()).doesNotContain("refreshToken",winner.path("refreshToken").asText(),winner.path("token").asText());
        assertThat(devices.get(0).path("remember").asBoolean()).isTrue();
        mvc.perform(post(AUTH+"logout-others").header("Authorization",bearer(winner))).andExpect(status().isNoContent());
        me(b,401);
        refresh(b,true,401);
        me(other,200);
        me(winner,200);
        var target=login(ROOT,true);
        String revoke=AUTH+"sessions/"+target.path("sessionId").asText()+"/revoke";
        mvc.perform(post(revoke).header("Authorization",bearer(other))).andExpect(status().isNotFound());
        mvc.perform(post(revoke).header("Authorization",bearer(winner))).andExpect(status().isNoContent());
        refresh(target,true,401);
        me(target,401);
        refresh(other,true,200);
        refresh(winner,true,200);
    }
    @Test void passwordChangeAndAccountSuspensionRetireTheWholePair() throws Exception {
        var login=login(MEMBER,true);
        var temporary=login(MEMBER,false);
        var changed=Map.of("username",MEMBER,"password","synthetic-root","newPassword","synthetic-new");
        mvc.perform(postJson("password",changed)).andExpect(status().isNoContent());
        try{
            me(login,401);
            refresh(login,true,401);
            refresh(temporary,true,401);
        } finally {
            mvc.perform(postJson("password",Map.of("username",MEMBER,"password","synthetic-new","newPassword","synthetic-root")))
                    .andExpect(status().isNoContent());
        }
        var grant=login(MEMBER,true);
        var admin=login(ROOT,false);
        String uri="/api/v1/admin/users/"+grant.path("user").path("id").asText();
        for(String action:java.util.List.of("disable","enable")){
            var revision=db.queryForObject("SELECT state_revision FROM users WHERE username=?",Long.class,MEMBER);
            mvc.perform(post(uri+"/"+action).header("Authorization",bearer(admin)).contentType("application/json")
                    .content(json.writeValueAsBytes(Map.of("expectedRevision",revision)))).andExpect(status().isNoContent());
            me(grant,401);
            refresh(grant,true,401);
        }
    }

    @Test void forgetAndReleaseRetireOriginalCredentials() throws Exception {
        var a=login(ROOT,true);
        var old=login(ROOT,true);
        time.minute(15);
        var temporary=body(mvc.perform(post(AUTH+"forget").header("Authorization",bearer(a)))
                .andExpect(status().isOk()).andExpect(jsonPath("$.remember").value(false)).andReturn());
        assertThat(temporary.path("expiresAt").asText()).isEqualTo("2027-01-01T12:00:00Z");
        me(a,401);
        refresh(a,true,401);
        time.minute(75);
        mvc.perform(postJson("release",Map.of("refreshToken",temporary.path("refreshToken").asText())))
                .andExpect(status().isNoContent());
        refresh(temporary,true,401);
        time.minute(721);
        var next=refresh(old,true,200);
        mvc.perform(post(AUTH+"forget").header("Authorization",bearer(next))).andExpect(status().isUnauthorized());
        refresh(next,true,401);
        me(next,401);
    }

    @Test void webIsCookieOnlyAndRequiresCsrfEvenAfterAccessExpiry() throws Exception {
        var response=mvc.perform(postJson("web/login",credentials(ROOT,true)).secure(true).header("X-ApiTern-Web","1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.token").doesNotExist())
                .andExpect(jsonPath("$.refreshToken").doesNotExist()).andReturn();
        JsonNode current=body(response);
        assertThat(current.path("expiresAt").asText()).isEqualTo("2027-01-01T12:00:00Z");
        Cookie access=response.getResponse().getCookie("apicc_session");
        Cookie grant=response.getResponse().getCookie("apicc_refresh");
        assertThat(grant).isNotNull();
        assertThat(grant.isHttpOnly() && grant.getSecure()).isTrue();
        String session=current.path("sessionId").asText(),csrf=current.path("csrfToken").asText();
        time.minute(56);
        mvc.perform(post(AUTH+"activity").secure(true).cookie(access).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session).header("X-ApiTern-CSRF",csrf)).andExpect(status().isOk());
        time.minute(60);
        mvc.perform(get(AUTH+"web/session").secure(true).cookie(access,grant).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session","stale")).andExpect(status().isUnauthorized());
        mvc.perform(get(AUTH+"web/session").secure(true).cookie(access,grant).header("X-ApiTern-Web","1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.sessionId").value(session))
                .andExpect(header().doesNotExist("Set-Cookie"));
        mvc.perform(get("/api/v1/me").secure(true).cookie(access).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session)).andExpect(status().isUnauthorized());
        mvc.perform(postJson("refresh",Map.of("refreshToken",grant.getValue()))).andExpect(status().isUnauthorized());
        mvc.perform(post(AUTH+"web/refresh").secure(true).cookie(access,grant).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session)).andExpect(status().isForbidden());
        var rotated=mvc.perform(post(AUTH+"web/refresh").secure(true).cookie(access,grant).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session).header("X-ApiTern-CSRF",csrf))
                .andExpect(status().isOk()).andExpect(jsonPath("$.refreshToken").doesNotExist()).andReturn();
        assertThat(rotated.getResponse().getCookie("apicc_refresh").getValue()).isNotEqualTo(grant.getValue());
        assertThat(body(rotated).path("sessionId").asText()).isEqualTo(session);
        mvc.perform(post(AUTH+"web/refresh").secure(true).cookie(access,grant).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session).header("X-ApiTern-CSRF",csrf)).andExpect(status().isUnauthorized());
        time.minute(116);
        mvc.perform(get(AUTH+"web/session").secure(true).cookie(rotated.getResponse().getCookies())
                .header("X-ApiTern-Web","1")).andExpect(status().isUnauthorized());
    }

    @Test void anExpiredWebAccessCookieCanOnlySignOutItsOwnStillLiveGrant() throws Exception {
        var login=mvc.perform(postJson("web/login",credentials(MEMBER,false)).secure(true)
                .header("X-ApiTern-Web","1")).andExpect(status().isOk()).andReturn();
        var current=body(login);
        var cookies=login.getResponse().getCookies();
        String session=current.path("sessionId").asText(),csrf=current.path("csrfToken").asText();
        time.minute(55);
        mvc.perform(post(AUTH+"activity").secure(true).cookie(cookies).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session).header("X-ApiTern-CSRF",csrf)).andExpect(status().isOk());
        time.minute(61);
        mvc.perform(post(AUTH+"web/logout").secure(true).cookie(cookies).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session)).andExpect(status().isForbidden());
        mvc.perform(post(AUTH+"web/logout").secure(true).cookie(cookies).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session).header("X-ApiTern-CSRF",csrf)).andExpect(status().isNoContent());
        mvc.perform(post(AUTH+"web/refresh").secure(true).cookie(cookies).header("X-ApiTern-Web","1")
                .header("X-ApiTern-Session",session).header("X-ApiTern-CSRF",csrf)).andExpect(status().isUnauthorized());
    }
    @Test void policyIsVersionedAuthorizedAndTightenedGrantsDoNotRevive() throws Exception {
        var admin=login(ROOT,false);
        var member=login(MEMBER,false);
        var grant=login(MEMBER,true);
        var original=(ObjectNode)body(mvc.perform(get(POLICY).header("Authorization",bearer(admin))).andExpect(status().isOk()).andReturn());
        mvc.perform(get(POLICY).header("Authorization",bearer(member))).andExpect(status().isForbidden());
        var changed=original.deepCopy().put("allowRemember",false);
        ((ObjectNode)changed.path("temporary")).put("accessMinutes",5).put("idleMinutes",20).put("maxMinutes",360);
        ((ObjectNode)changed.path("web")).put("accessMinutes",1);
        mvc.perform(save(changed,member)).andExpect(status().isForbidden());
        var invalid=changed.deepCopy();
        ((ObjectNode)invalid.path("web")).put("idleMinutes",0);
        mvc.perform(save(invalid,admin)).andExpect(status().isBadRequest());
        try{
            var saved=body(mvc.perform(save(changed,admin)).andExpect(status().isOk()).andReturn());
            mvc.perform(save(changed,admin)).andExpect(status().isConflict());
            original.set("revision",saved.path("revision"));
            mvc.perform(postJson("login",credentials(MEMBER,true))).andExpect(status().isForbidden())
                    .andExpect(jsonPath("$.code").value("remember_disabled"));
            mvc.perform(get(AUTH+"config")).andExpect(jsonPath("$.sessionPolicy.allowRemember").value(false))
                    .andExpect(jsonPath("$.sessionPolicy.temporary.idleMinutes").value(20));
            time.minute(5);
            me(member,401);
            var next=refresh(member,true,200);
            assertThat(next.path("expiresAt").asText()).isEqualTo("2027-01-01T06:00:00Z");
            assertThat(next.path("idleMinutes").asInt()).isEqualTo(20);
            assertThat(next.path("accessExpiresAt").asText()).isEqualTo("2027-01-01T00:10:00Z");
        } finally {
            time.minute(5);
            mvc.perform(save(original,refresh(admin,false,200))).andExpect(status().isOk());
        }
        refresh(grant,true,401);
        me(grant,401);
        time.minute(21);
        refresh(admin,true,401);
    }
    MockHttpServletRequestBuilder save(JsonNode value,JsonNode actor) throws Exception {
        return put(POLICY).header("Authorization",bearer(actor)).contentType("application/json").content(json.writeValueAsBytes(value));
    }
}
