package com.autumnharvestc.server.auth;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;

import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties = {"spring.datasource.url=jdbc:h2:mem:identity-sessions;DB_CLOSE_DELAY=-1",
        "apicc.server.admin-password=synthetic-root", "apicc.server.allow-registration=true",
        "apicc.server.idle-timeout-minutes=10"})
@AutoConfigureMockMvc
class IdentitySessionTest {
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate jdbc;
    @Autowired ObjectMapper json;
    final String auth = "/api/v1/auth/";
    final String root = "{\"username\":\"admin\",\"password\":\"synthetic-root\"}";
    JsonNode body(MvcResult response) throws Exception { return json.readTree(response.getResponse().getContentAsString()); }
    MockHttpServletRequestBuilder postJson(String endpoint,String content) {
        return post(endpoint).contentType("application/json").content(content);
    }
    MockHttpServletRequestBuilder browserLogin() {
        return postJson(auth+"web/login", root).secure(true).header("X-APICC-Web", "1");
    }
    String login(String credentials) throws Exception {
        return "Bearer " + body(mvc.perform(postJson(auth+"login", credentials)).andExpect(status().isOk())
                .andReturn()).path("token").asText();
    }

    @Test void bothBrowserHeaderNamesShareOnlyOneSessionAndAmbiguousHeadersCannotChangeIt() throws Exception {
        mvc.perform(postJson(auth+"login", root).header("X-ApiTern-Web","1")).andExpect(status().isForbidden());
        mvc.perform(browserLogin().header("X-ApiTern-Web","0")).andExpect(status().isBadRequest());
        mvc.perform(browserLogin().header("X-APICC-Web","1")).andExpect(status().isBadRequest());
        var login=mvc.perform(postJson(auth+"web/login",root).secure(true).header("X-ApiTern-Web","1"))
            .andExpect(status().isOk()).andReturn();
        var cookie=login.getResponse().getCookie("apicc_session");
        assertThat(cookie).isNotNull();
        var session=body(login);
        String id=session.path("sessionId").asText(), csrf=session.path("csrfToken").asText();
        mvc.perform(get(auth+"web/session").secure(true).cookie(cookie).header("X-APICC-Web","1"))
            .andExpect(status().isOk()).andExpect(jsonPath("$.sessionId").value(id));
        // Make this session eligible for the normal ten-second activity throttle.
        assertThat(jdbc.update("UPDATE tokens SET last_used_at=DATEADD('MINUTE',-1,CURRENT_TIMESTAMP) WHERE session_id=?",id)).isOne();
        String activityTime="SELECT last_used_at FROM tokens WHERE session_id=?";
        var before=jdbc.queryForObject(activityTime,java.time.OffsetDateTime.class,id);
        for (String name : new String[]{"Session","CSRF","Web"}) {
            var rejected=mvc.perform(post(auth+"logout").secure(true).cookie(cookie).header("X-APICC-Web","1")
                .header("X-APICC-Session",id).header("X-APICC-CSRF",csrf).header("X-ApiTern-"+name,"private-conflict"))
                .andExpect(status().isBadRequest()).andReturn().getResponse();
            assertThat(rejected.getContentAsString()).doesNotContain(id,csrf,cookie.getValue(),"private-conflict");
        }
        mvc.perform(get("/api/v1/me").secure(true).cookie(cookie).header("X-ApiTern-Web","1")
            .header("X-ApiTern-Session",id,id)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/me").secure(true).cookie(cookie).header("X-ApiTern-Web","1")
            .header("X-ApiTern-Session",id).header("X-APICC-Session",id)).andExpect(status().isOk());
        assertThat(jdbc.queryForObject(activityTime,java.time.OffsetDateTime.class,id)).isEqualTo(before);
        var activity=mvc.perform(post(auth+"activity").secure(true).cookie(cookie).header("X-ApiTern-Web","1")
            .header("X-ApiTern-Session",id).header("X-ApiTern-CSRF",csrf)).andExpect(status().isOk()).andReturn().getResponse();
        assertThat(activity.getHeader("X-ApiTern-Activity-At")).isNotBlank().isEqualTo(activity.getHeader("X-Apicc-Activity-At"));
        mvc.perform(post(auth+"logout").secure(true).cookie(cookie).header("X-ApiTern-Web","1")
            .header("X-ApiTern-Session",id).header("X-ApiTern-CSRF",csrf)).andExpect(status().isNoContent());
        mvc.perform(get(auth+"web/session").secure(true).cookie(cookie).header("X-APICC-Web","1"))
            .andExpect(status().isUnauthorized());
    }

    @Test void duplicateAgentAuthorizationAndSiteMetadataAreRejectedBeforeAuthentication() throws Exception {
        mvc.perform(post("/api/v1/runner/runtime").header("Authorization","Bearer agent-1","Bearer agent-2"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("ambiguous_header"));
        mvc.perform(browserLogin().header("Sec-Fetch-Site","same-origin","cross-site"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("ambiguous_header"));
        mvc.perform(browserLogin().header("Origin","https://trusted.test","https://other.test"))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("ambiguous_header"));
        mvc.perform(browserLogin().cookie(new Cookie("apicc_session","one"),new Cookie("apicc_session","two")))
            .andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("ambiguous_header"));
    }

    @Test void browserUsesSessionBoundCsrfAndStaleTabsCannotWriteOrReadNewAccount() throws Exception {
        mvc.perform(postJson(auth+"web/login",root)).andExpect(status().isForbidden());
        var first=mvc.perform(browserLogin()).andExpect(status().isOk()).andExpect(jsonPath("$.token").doesNotExist())
                .andExpect(header().string("Cache-Control","no-store")).andReturn();
        String setCookie=first.getResponse().getHeader("Set-Cookie");
        assertThat(setCookie).contains("HttpOnly","Secure","SameSite=Lax","Path=/api/v1").doesNotContain("Domain=");
        Cookie cookie=first.getResponse().getCookie("apicc_session");
        assertThat(cookie).isNotNull();
        JsonNode session=body(first);
        String id=session.path("sessionId").asText(), csrf=session.path("csrfToken").asText();
        assertThat(csrf).hasSizeGreaterThanOrEqualTo(32);
        mvc.perform(get(auth+"web/session").secure(true).cookie(cookie).header("X-APICC-Web","1"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.sessionId").value(id))
                .andExpect(jsonPath("$.csrfToken").value(csrf)).andExpect(header().doesNotExist("Set-Cookie"));
        mvc.perform(get("/api/v1/me").cookie(cookie).secure(true).header("X-APICC-Web","1").header("X-APICC-Session","old"))
                .andExpect(status().isUnauthorized());
        mvc.perform(post(auth+"logout").cookie(cookie).secure(true).header("X-APICC-Web","1").header("X-APICC-Session",id))
                .andExpect(status().isForbidden());
        mvc.perform(get("/api/v1/me").header("Authorization","Bearer "+cookie.getValue())).andExpect(status().isUnauthorized());
        var second=mvc.perform(browserLogin().cookie(cookie)).andExpect(status().isOk()).andReturn();
        assertThat(body(second).path("sessionId").asText()).isNotEqualTo(id);
        mvc.perform(get(auth+"web/session").secure(true).cookie(cookie).header("X-APICC-Web","1")).andExpect(status().isUnauthorized());
        mvc.perform(post(auth+"logout").secure(true).cookie(second.getResponse().getCookie("apicc_session"))
                .header("X-APICC-Web","1").header("X-APICC-Session",body(second).path("sessionId").asText())
                .header("X-APICC-CSRF",body(second).path("csrfToken").asText())).andExpect(status().isNoContent())
                .andExpect(header().doesNotExist("Set-Cookie"));
    }

    @Test
    @org.junit.jupiter.api.extension.ExtendWith(org.springframework.boot.test.system.OutputCaptureExtension.class)
    void rejectionDetailStaysInControlledLogs(org.springframework.boot.test.system.CapturedOutput logs) throws Exception {
        String account="{\"username\":\"logsample\",\"password\":\"sample-pass\",\"displayName\":\"Log sample\"}";
        mvc.perform(postJson(auth+"register",account)).andExpect(status().isCreated());
        String bearer=login(account);
        String owned=" WHERE user_id=(SELECT id FROM users WHERE username='logsample')";
        for(String reason:java.util.List.of("idle_expiry","absolute_expiry","revoked","password_changed","account_disabled","identity_changed")) {
            jdbc.update("UPDATE tokens SET last_used_at=CURRENT_TIMESTAMP,expires_at=DATEADD('DAY',1,CURRENT_TIMESTAMP),revoked=FALSE,revocation_reason=NULL"+owned);
            if(reason.equals("idle_expiry"))jdbc.update("UPDATE tokens SET last_used_at=DATEADD('HOUR',-1,CURRENT_TIMESTAMP)"+owned);
            else if(reason.equals("absolute_expiry"))jdbc.update("UPDATE tokens SET expires_at=DATEADD('MINUTE',-1,CURRENT_TIMESTAMP)"+owned);
            else jdbc.update("UPDATE tokens SET revoked=TRUE,revocation_reason=?"+owned,reason);
            String response=mvc.perform(get(auth+"sessions").header("Authorization",bearer))
                .andExpect(status().isUnauthorized()).andReturn().getResponse().getContentAsString();
            assertThat(response).doesNotContain(reason,"logsample",bearer);
            assertThat(logs.getOut().lines().filter(s->s.contains("session stage=authenticate")).reduce((a,b)->b).orElse(""))
                .contains("client=desktop reason="+reason+" correlation=","serverTime=").doesNotContain(bearer.substring(7),"logsample","sample-pass");
        }
    }

    @Test void readsDoNotRenewAndActivityIsBoundToOneDeviceAndAbsoluteExpiry() throws Exception {
        String account="{\"username\":\"foreground\",\"password\":\"sample-pass\",\"displayName\":\"Foreground\"}";
        mvc.perform(postJson(auth+"register",account)).andExpect(status().isCreated());
        String bearer=login(account);
        login(account);
        String owned=" user_id=(SELECT id FROM users WHERE username='foreground')";
        jdbc.update("UPDATE tokens SET last_used_at=DATEADD('MINUTE',-8,CURRENT_TIMESTAMP) WHERE"+owned);
        var before=body(mvc.perform(get(auth+"sessions").header("Authorization",bearer)).andReturn());
        assertThat(before.get(0).path("idleMinutes").asInt()).isEqualTo(10);
        assertThat(before.get(0).hasNonNull("serverTime")).isTrue();
        String active="SELECT COUNT(*) FROM tokens WHERE last_used_at>DATEADD('MINUTE',-1,CURRENT_TIMESTAMP) AND"+owned;
        assertThat(jdbc.queryForObject(active,Integer.class)).isZero();
        var after=body(mvc.perform(post(auth+"activity").header("Authorization",bearer)).andExpect(status().isOk()).andExpect(header().exists("X-Apicc-Activity-At")).andReturn());
        assertThat(after.size()).isOne();
        assertThat(after.get(0).path("current").asBoolean()).isTrue();
        assertThat(jdbc.queryForObject(active,Integer.class)).isOne();
        jdbc.update("UPDATE tokens SET expires_at=DATEADD('SECOND',-3,CURRENT_TIMESTAMP) WHERE"+owned);
        mvc.perform(post(auth+"activity").header("Authorization",bearer)).andExpect(status().isUnauthorized())
                .andExpect(jsonPath("$.code").value("unauthorized")).andExpect(jsonPath("$.reason").doesNotExist());
    }

    @Test void onlyOwnDevicesCanBeRevokedAndIdleAndAbsoluteExpiryAreIndependent() throws Exception {
        String account="{\"username\":\"devices\",\"password\":\"sample-pass\",\"displayName\":\"Devices\"}";
        mvc.perform(postJson(auth+"register",account)).andExpect(status().isCreated());
        String one=login(account), two=login(account), other=login(root);
        var sample=body(mvc.perform(get(auth+"sessions").header("Authorization",one))
                .andExpect(status().isOk()).andReturn());
        assertThat(sample.size()).isEqualTo(2);
        assertThat(sample.toString()).doesNotContain("token",one.substring(7));
        var id=sample.get(sample.get(0).path("current").asBoolean()?1:0).path("sessionId").asText();
        mvc.perform(post(auth+"sessions/"+id+"/revoke").header("Authorization",other)).andExpect(status().isNotFound());
        mvc.perform(post(auth+"sessions/"+id+"/revoke").header("Authorization",one)).andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/me").header("Authorization",two)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/me").header("Authorization",one)).andExpect(status().isOk());
        jdbc.update("UPDATE tokens SET last_used_at=DATEADD('MINUTE',-11,CURRENT_TIMESTAMP) WHERE user_id=(SELECT id FROM users WHERE username='devices')");
        mvc.perform(get("/api/v1/me").header("Authorization",one)).andExpect(status().isUnauthorized());
        String fresh=login(account);
        assertThat(jdbc.update("UPDATE tokens SET expires_at=DATEADD('MINUTE',-1,CURRENT_TIMESTAMP) WHERE user_id=(SELECT id FROM users WHERE username='devices')")).isEqualTo(3);
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM tokens WHERE user_id=(SELECT id FROM users WHERE username='devices') AND expires_at>CURRENT_TIMESTAMP",Integer.class)).isZero();
        mvc.perform(get("/api/v1/me").header("Authorization",fresh)).andExpect(status().isUnauthorized());
        String active=login(account), sibling=login(account);
        mvc.perform(post(auth+"logout-all").header("Authorization",active)).andExpect(status().isNoContent());
        for (String token: new String[]{active,sibling}) mvc.perform(get("/api/v1/me").header("Authorization",token)).andExpect(status().isUnauthorized());
    }

    @Test void passwordsRequireCurrentSecretAndActivationIsRotatedExpiringAndSingleUse() throws Exception {
        String account="{\"username\":\"recovery\",\"password\":\"sample-pass\",\"displayName\":\"Devices\"}";
        var uid=body(mvc.perform(postJson(auth+"register",account)).andExpect(status().isCreated()).andReturn()).path("id").asText();
        String active=login(account), other=login(root);
        String change="{\"username\":\"recovery\",\"password\":\"sample-pass\",\"newPassword\":\"updated-pass\"}";
        mvc.perform(postJson(auth+"password",change.replace("sample-pass","wrong-pass"))).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/me").header("Authorization",active)).andExpect(status().isOk());
        mvc.perform(postJson(auth+"password",change)).andExpect(status().isNoContent());
        mvc.perform(get("/api/v1/me").header("Authorization",active)).andExpect(status().isUnauthorized());
        String updated=login(account.replace("sample-pass","updated-pass"));
        String issue="/api/v1/admin/users/"+uid+"/activation";
        mvc.perform(post(issue).header("Authorization",updated)).andExpect(status().isForbidden());
        String invalid=body(mvc.perform(post(issue).header("Authorization",other)).andExpect(status().isOk()).andReturn()).path("code").asText();
        String code=body(mvc.perform(post(issue).header("Authorization",other)).andExpect(status().isOk()).andReturn()).path("code").asText();
        assertThat(code).isNotEqualTo(invalid).hasSizeGreaterThanOrEqualTo(32);
        String consume=json.writeValueAsString(Map.of("code",code,"newPassword","recovered-pass"));
        mvc.perform(postJson(auth+"activate",consume.replace(code,invalid))).andExpect(status().isBadRequest());
        mvc.perform(postJson(auth+"activate",consume)).andExpect(status().isNoContent());
        mvc.perform(postJson(auth+"activate",consume)).andExpect(status().isBadRequest());
        mvc.perform(get("/api/v1/me").header("Authorization",updated)).andExpect(status().isUnauthorized());
        login(account.replace("sample-pass","recovered-pass"));
        String expiring=body(mvc.perform(post(issue).header("Authorization",other)).andReturn()).path("code").asText();
        jdbc.update("UPDATE users SET activation_expires_at=CURRENT_TIMESTAMP WHERE username='recovery'");
        mvc.perform(postJson(auth+"activate",consume.replace(code,expiring))).andExpect(status().isBadRequest());
    }

    @Test void failedLoginsShareThrottlingAcrossBrowserAndBearer() throws Exception {
        String wrong="{\"username\":\"unknown\",\"password\":\"incorrect\"}";
        for(int i=0;i<5;i++) mvc.perform(postJson(auth+"login",wrong)).andExpect(status().isUnauthorized());
        mvc.perform(browserLogin().content(wrong)).andExpect(status().isTooManyRequests()).andExpect(jsonPath("$.code").value("auth_rate_limited"));
    }
}
