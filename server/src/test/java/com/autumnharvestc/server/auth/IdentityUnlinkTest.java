package com.autumnharvestc.server.auth;

import com.fasterxml.jackson.databind.ObjectMapper;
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
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:identity-unlink;DB_CLOSE_DELAY=-1",
        "apicc.server.admin-password=synthetic-root","apicc.server.allow-registration=true",
        "apicc.identity.issuer=https://issuer.invalid","apicc.identity.authorize-url=https://issuer.invalid/auth",
        "apicc.identity.token-url=https://issuer.invalid/token","apicc.identity.jwks-url=https://issuer.invalid/keys",
        "apicc.identity.public-origin=https://console.invalid","apicc.identity.client-id=demo","apicc.identity.client-secret=sample"})
@AutoConfigureMockMvc
class IdentityUnlinkTest {
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate db;
    @Autowired ObjectMapper json;
    private static final String AUTH="/api/v1/auth/";
    private MockHttpServletRequestBuilder send(String path,Object data)throws Exception {
        return post(AUTH+path).secure(true).header("X-APICC-Web","1").contentType("application/json")
                .content(json.writeValueAsBytes(data));
    }
    private MockHttpServletRequestBuilder web(MockHttpServletRequestBuilder builder,MvcResult session)throws Exception {
        var body=json.readTree(session.getResponse().getContentAsByteArray());
        // send supplies the legacy marker on POST. The web client sends each spelling once.
        return builder.secure(true).header("X-ApiTern-Web","1").cookie(session.getResponse().getCookie(WebSessions.COOKIE))
                .header("X-APICC-Session",body.get("sessionId").asText()).header("X-APICC-CSRF",body.get("csrfToken").asText());
    }
    private void unlink(MvcResult session,String username,String password,boolean confirmed,int expected)throws Exception {
        var data=Map.of("provider","default","confirmed",confirmed,"credentials",new LoginRequest(username,password));
        var result=mvc.perform(web(send("oidc/unlink",data),session)).andExpect(status().is(expected)).andReturn();
        if(expected==400) {
            var code=json.readTree(result.getResponse().getContentAsByteArray()).path("code").asText();
            assertThat(code).isNotBlank().isNotEqualTo("ambiguous_header");
        }
    }
    @Test void requiresExplicitConfirmationAndAnIndependentLoginThenRevokesAllDevices()throws Exception {
        String name="unlink-member",password="synthetic-password";
        var credentials=new LoginRequest(name,password);
        mvc.perform(send("register",Map.of("username",name,"password",password,"displayName","Member")))
                .andExpect(status().isCreated());
        long id=db.queryForObject("SELECT id FROM users WHERE username=?",Long.class,name);
        db.update("INSERT INTO external_identity(issuer,subject,user_id) VALUES('https://issuer.invalid','example',?)",id);
        var first=mvc.perform(send("web/login",credentials)).andExpect(status().isOk()).andReturn();
        var second=mvc.perform(send("web/login",credentials)).andExpect(status().isOk()).andReturn();
        var response=mvc.perform(web(get(AUTH+"oidc/binding"),first)).andExpect(status().isOk()).andReturn().getResponse();
        assertThat(json.readTree(response.getContentAsByteArray()).path("status").asText()).isEqualTo("allowed");
        var confirmed=Map.of("provider","default","confirmed",true,"credentials",credentials);
        var duplicate=web(send("oidc/unlink",confirmed),first).header("X-APICC-Web","1");
        var rejected=mvc.perform(duplicate).andExpect(status().isBadRequest()).andReturn();
        assertThat(json.readTree(rejected.getResponse().getContentAsByteArray()).path("code").asText())
                .isEqualTo("ambiguous_header");
        unlink(first,name,password,false,400);
        unlink(first,name,"invalid-password",true,400);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM external_identity WHERE user_id=?",Integer.class,id)).isEqualTo(1);
        unlink(first,name,password,true,204);
        for(var session:java.util.List.of(first,second)) {
            mvc.perform(web(get(AUTH+"web/session"),session)).andExpect(status().isUnauthorized());
        }
        assertThat(db.queryForObject("SELECT COUNT(*) FROM external_identity WHERE user_id=?",Integer.class,id)).isZero();
        assertThat(db.queryForObject("SELECT COUNT(*) FROM identity_activity WHERE user_id=? AND action='identity-unlinked' AND outcome='success'",Integer.class,id)).isEqualTo(1);
        mvc.perform(send("web/login",credentials)).andExpect(status().isOk());
    }
    @Test void protectsAdministratorAndDirectoryManagedAccounts()throws Exception {
        db.update("INSERT INTO external_identity(issuer,subject,user_id) VALUES('https://issuer.invalid','admin',1)");
        var admin=mvc.perform(send("web/login",new LoginRequest("admin","synthetic-root"))).andExpect(status().isOk()).andReturn();
        unlink(admin,"admin","synthetic-root",true,403);
        String name="managed-member",password="synthetic-password";
        mvc.perform(send("register",Map.of("username",name,"password",password,"displayName","Managed")))
                .andExpect(status().isCreated());
        db.update("INSERT INTO external_identity(issuer,subject,user_id,source_version) SELECT 'https://issuer.invalid','managed',id,1 FROM users WHERE username=?",name);
        var member=mvc.perform(send("web/login",new LoginRequest(name,password))).andExpect(status().isOk()).andReturn();
        unlink(member,name,password,true,403);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM external_identity WHERE subject IN ('admin','managed')",Integer.class)).isEqualTo(2);
    }
}
