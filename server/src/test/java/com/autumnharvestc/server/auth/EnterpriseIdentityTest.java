package com.autumnharvestc.server.auth;

import com.autumnharvestc.server.access.Capability;
import com.autumnharvestc.server.access.ProjectAccessService;
import com.autumnharvestc.server.core.Role;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import com.nimbusds.jose.*;
import com.nimbusds.jose.crypto.RSASSASigner;
import com.nimbusds.jose.jwk.RSAKey;
import com.nimbusds.jose.jwk.gen.RSAKeyGenerator;
import com.nimbusds.jwt.*;
import com.sun.net.httpserver.HttpServer;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.autoconfigure.web.servlet.AutoConfigureMockMvc;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.MvcResult;

import java.net.*;
import java.security.MessageDigest;
import java.time.Instant;
import java.util.*;
import static java.nio.charset.StandardCharsets.UTF_8;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

@SpringBootTest(properties={"spring.datasource.url=jdbc:h2:mem:enterprise-auth;DB_CLOSE_DELAY=-1",
        "apicc.server.admin-password=synthetic-root","apicc.identity.require-oidc=true","apicc.scim.enabled=true",
        "apicc.scim.clients.default.actor=admin","apicc.scim.clients.default.token=synthetic-directory-credential-only-00000000","apicc.identity.emergency-admin=admin",
        "apicc.identity.public-origin=http://127.0.0.1:8080","apicc.identity.client-id=workbench",
        "apicc.identity.client-secret=synthetic-secret","apicc.identity.acr=two-factor","apicc.identity.provision=true",
        "apicc.identity.mappings[0].group=developers","apicc.identity.mappings[0].workspace=1",
        "apicc.identity.mappings[0].role=EDITOR","apicc.identity.mappings[0].projects=301",
        "apicc.identity.mappings[0].capabilities=history.read"})
@AutoConfigureMockMvc
class EnterpriseIdentityTest {
    static HttpServer provider;
    static String issuer;
    static final ObjectMapper json=new ObjectMapper();
    static volatile String nonce,challenge,subject;
    @Autowired MockMvc mvc;
    @Autowired JdbcTemplate db;
    @Autowired ProjectAccessService access;
    String auth="/api/v1/auth/oidc/";

    static String challenge(String verifier) throws Exception {
        return Base64.getUrlEncoder().withoutPadding().encodeToString(MessageDigest.getInstance("SHA-256").digest(verifier.getBytes(UTF_8)));
    }
    static Map<String,String> query(String form) {
        Map<String,String> params=new HashMap<>();
        for(String field:form.split("&")){
            var pair=field.split("=",2);
            params.put(pair[0],URLDecoder.decode(pair[1],UTF_8));
        }
        return params;
    }

    @DynamicPropertySource
    static void setup(DynamicPropertyRegistry properties) throws Exception {
        provider=HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        issuer="http://127.0.0.1:"+provider.getAddress().getPort();
        properties.add("apicc.identity.issuer",()->issuer);
        var name="apicc.identity.providers[0].";
        properties.add(name+"id",()->"partner");
        properties.add(name+"label",()->"Partner");
        properties.add(name+"issuer",()->issuer+"/other");
        properties.add(name+"authorize-url",()->issuer+"/authorize");
        properties.add(name+"token-url",()->issuer+"/token");
        properties.add(name+"jwks-url",()->issuer+"/keys");
        properties.add(name+"client-id",()->"workbench");
        properties.add(name+"client-secret",()->"other-secret");
        properties.add(name+"acr",()->"two-factor");
        properties.add(name+"provision",()->true);
        properties.add(name+"mappings[0].group",()->"developers");
        properties.add(name+"mappings[0].workspace",()->1);
        properties.add(name+"mappings[0].role",()->"VIEWER");
        properties.add(name+"mappings[0].projects",()->302);
        properties.add("apicc.identity.authorize-url",()->issuer+"/authorize");
        properties.add("apicc.identity.token-url",()->issuer+"/token");
        properties.add("apicc.identity.jwks-url",()->issuer+"/keys");
        properties.add("apicc.identity.logout-url",()->issuer+"/end-session");
        RSAKey key=new RSAKeyGenerator(2048).keyID("synthetic").generate();
        provider.createContext("/",exchange->{
            try(exchange) {
                byte[] content;
                if(exchange.getRequestURI().getPath().equals("/keys")) {
                    content=json.writeValueAsBytes(Map.of("keys",List.of(key.toPublicJWK().toJSONObject())));
                } else {
                    var form=query(new String(exchange.getRequestBody().readAllBytes(),UTF_8));
                    if(!challenge.equals(challenge(form.get("code_verifier")))) throw new IllegalArgumentException();
                    String code=form.get("code");
                    var now=Instant.now();
                    var claims=new JWTClaimsSet.Builder().issuer(code.equals("issuer")?issuer+"/other":issuer)
                            .subject(subject).audience(code.equals("audience")?"different":"workbench")
                            .issueTime(Date.from(now)).expirationTime(Date.from(now.plusSeconds(code.equals("expiry")?-600:300)))
                            .claim("nonce",code.equals("nonce")?"different":nonce)
                            .claim("acr",code.equals("factor")?"password":"two-factor")
                            .claim("preferred_username","admin").claim("email","same@example.invalid")
                            .claim("groups",List.of("developers")).build();
                    var jwt=new SignedJWT(new JWSHeader.Builder(JWSAlgorithm.RS256).keyID("synthetic").build(),claims);
                    jwt.sign(new RSASSASigner(key));
                    content=json.writeValueAsBytes(Map.of("id_token",jwt.serialize(),"access_token","synthetic","token_type","Bearer"));
                }
                exchange.getResponseHeaders().add("Content-Type","application/json");
                exchange.sendResponseHeaders(200,content.length);
                exchange.getResponseBody().write(content);
            } catch(Exception e) { throw new java.io.IOException(e); }
        });
        provider.start();
    }
    @AfterAll static void shutdown(){if(provider!=null)provider.stop(0);}

    @BeforeEach void projects(){
        db.update("MERGE INTO projects(id,workspace_id,group_id,name,created_at) KEY(id) VALUES(301,1,1,'Included',CURRENT_TIMESTAMP),(302,1,1,'Excluded',CURRENT_TIMESTAMP)");
        subject=UUID.randomUUID().toString();
    }
    JsonNode body(MvcResult r) throws Exception {return json.readTree(r.getResponse().getContentAsString());}
    record Flow(String state,Cookie cookie) {}
    Flow start(boolean desktop,String verifier) throws Exception {
        MvcResult result=desktop
            ?mvc.perform(get(auth+"desktop").param("port","49156").param("state","s".repeat(43)).param("challenge",challenge(verifier)))
                .andExpect(status().is3xxRedirection()).andReturn()
            :mvc.perform(post(auth+"start").header("X-APICC-Web","1")).andExpect(status().isOk()).andReturn();
        var url=desktop?result.getResponse().getRedirectedUrl():body(result).path("url").asText();
        assertThat(url).startsWith(issuer+"/authorize").doesNotContain("synthetic-secret");
        var params=query(URI.create(url).getRawQuery());
        assertThat(params).containsEntry("code_challenge_method","S256").containsEntry("response_type","code");
        nonce=params.get("nonce");
        challenge=params.get("code_challenge");
        return new Flow(params.get("state"),result.getResponse().getCookie("apicc_oidc_"+params.get("state")));
    }
    MvcResult finish(Flow flow,String code) throws Exception {
        return mvc.perform(get(auth+"callback").param("state",flow.state()).param("code",code).cookie(flow.cookie()))
                .andExpect(status().is3xxRedirection()).andReturn();
    }
    JsonNode session(Cookie cookie,int http) throws Exception {
        var r=mvc.perform(get("/api/v1/auth/web/session").cookie(cookie).header("X-APICC-Web","1"))
            .andExpect(status().is(http)).andReturn();
        return body(r);
    }
    @Test void isolatedIssuersUseDistinctCallbacksAndIdentities() throws Exception {
        mvc.perform(post(auth+"start").header("X-APICC-Web","1").param("provider","unknown"))
                .andExpect(status().isBadRequest());
        assertThat(body(mvc.perform(get("/api/v1/auth/config")).andReturn()).path("oidcProviders").size()).isEqualTo(2);
        var primary=finish(start(false,null),"ok").getResponse().getCookie("apicc_session");
        long employee=session(primary,200).path("user").path("id").asLong();
        assertThat(access.resolve(employee,1L,301L).effectiveRole()).contains(Role.EDITOR);
        assertThat(access.resolve(employee,1L,302L).effectiveRole()).isEmpty();
        for(boolean mixed : List.of(true,false)) {
            var begin=mvc.perform(post(auth+"start").header("X-APICC-Web","1").param("provider","partner"))
                    .andExpect(status().isOk()).andReturn();
            var params=query(URI.create(body(begin).path("url").asText()).getRawQuery());
            assertThat(params.get("redirect_uri")).endsWith("/callback/partner");
            nonce=params.get("nonce");
            challenge=params.get("code_challenge");
            var result=mvc.perform(get(auth+(mixed?"callback":"callback/partner"))
                    .param("state",params.get("state")).param("code","issuer")
                    .cookie(begin.getResponse().getCookie("apicc_oidc_"+params.get("state")))).andReturn().getResponse();
            assertThat(result.getRedirectedUrl()).endsWith(mixed?"identity=denied":"identity=success");
            if(!mixed) {
                var partner=result.getCookie("apicc_session");
                long contractor=session(partner,200).path("user").path("id").asLong();
                assertThat(access.resolve(contractor,1L,301L).effectiveRole()).isEmpty();
                assertThat(access.resolve(contractor,1L,302L).effectiveRole()).contains(Role.VIEWER);
                sync(administrator(),1,false,List.of(),204);
                session(primary,401);
                session(partner,200);
                assertThat(access.resolve(contractor,1L,302L).effectiveRole()).contains(Role.VIEWER);
            }
        }
        assertThat(db.queryForList("SELECT DISTINCT user_id FROM external_identity WHERE subject=?",Long.class,subject)).hasSize(2);
    }

    @Test void browserKeepsIndependentFlowsAndRejectsLateOrExpiredSignIn() throws Exception {
        var early=start(false,null);
        String earlyNonce=nonce, earlyChallenge=challenge;
        var late=start(false,null);
        assertThat(early.cookie().getName()).isNotEqualTo(late.cookie().getName());
        String lateNonce=nonce, lateChallenge=challenge;
        nonce=earlyNonce; challenge=earlyChallenge;
        var result=mvc.perform(get(auth+"callback").param("state",early.state()).param("code","ok")
                .cookie(late.cookie(),early.cookie())).andReturn().getResponse();
        assertThat(result.getRedirectedUrl()).endsWith("identity=success");
        assertThat(result.getCookie(early.cookie().getName()).getMaxAge()).isZero();
        assertThat(result.getCookie(late.cookie().getName())).isNull();
        var active=result.getCookie("apicc_session");
        nonce=lateNonce; challenge=lateChallenge;
        var old=mvc.perform(get(auth+"callback").param("state",late.state()).param("code","ok")
                .cookie(late.cookie(),active)).andReturn().getResponse();
        assertThat(old.getRedirectedUrl()).endsWith("identity=denied");
        assertThat(old.getCookie("apicc_session")).isNull();
        session(active,200);

        var expired=start(false,null);
        db.update("UPDATE auth_exchanges SET expires_at=CURRENT_TIMESTAMP WHERE lookup_hash=?",
                new TokenService().sha256Hex("pending:"+expired.state()));
        assertThat(finish(expired,"ok").getResponse().getRedirectedUrl()).endsWith("identity=denied");
        assertThat(finish(start(false,null),"ok").getResponse().getRedirectedUrl()).endsWith("identity=success");
        session(active,200);
    }

    @Test void verifiesSignedClaimsRequestAndReplay() throws Exception {
        for(String code:List.of("issuer","audience","expiry","nonce","factor")) {
            var flow=start(false,null);
            var failed=finish(flow,code).getResponse();
            assertThat(failed.getRedirectedUrl()).endsWith("identity=denied");
            assertThat(failed.getCookie("apicc_session")).isNull();
        }
        var flow=start(false,null);
        assertThat(finish(new Flow(flow.state(),new Cookie(flow.cookie().getName(),"wrong")),"ok")
                .getResponse().getRedirectedUrl()).endsWith("identity=denied");
        var retry=start(false,null);
        assertThat(finish(retry,"ok").getResponse().getRedirectedUrl()).endsWith("identity=success");
        assertThat(finish(retry,"ok").getResponse().getRedirectedUrl()).endsWith("identity=denied");
    }
    @Test void desktopLoopbackUsesOneTimePkceCodeAndNeverSetsBrowserSession() throws Exception {
        String verifier="d".repeat(43);
        var first=finish(start(true,verifier),"ok").getResponse();
        assertThat(first.getCookie("apicc_session")).isNull();
        assertThat(first.getRedirectedUrl()).startsWith("http://127.0.0.1:49156/callback?").doesNotContain("token=","synthetic-secret",verifier);
        String firstCode=query(URI.create(first.getRedirectedUrl()).getRawQuery()).get("code");
        mvc.perform(post(auth+"exchange").contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("code",firstCode,"verifier","e".repeat(43))))).andExpect(status().isBadRequest());
        var second=finish(start(true,verifier),"ok").getResponse();
        var callback=query(URI.create(second.getRedirectedUrl()).getRawQuery());
        assertThat(callback.get("state")).isEqualTo("s".repeat(43));
        var input=json.writeValueAsBytes(Map.of("code",callback.get("code"),"verifier",verifier));
        mvc.perform(post(auth+"exchange").contentType("application/json").content(input)).andExpect(status().isOk())
                .andExpect(jsonPath("$.user.role").value("USER")).andExpect(jsonPath("$.token").isNotEmpty());
        mvc.perform(post(auth+"exchange").contentType("application/json").content(input)).andExpect(status().isBadRequest());
    }

    @Test void rememberedOidcMustKeepItsTrustedDirectoryBindingAndEmergencySignInIsTemporary() throws Exception {
        mvc.perform(get("/api/v1/auth/config")).andExpect(status().isOk())
                .andExpect(jsonPath("$.adminOrigin").value("http://127.0.0.1:8080"));
        mvc.perform(post("/api/v1/auth/login").contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("username","admin","password","synthetic-root","remember",true))))
                .andExpect(status().isForbidden()).andExpect(jsonPath("$.code").value("remember_disabled"));
        String verifier="v".repeat(43);
        var callback=query(URI.create(finish(start(true,verifier),"ok").getResponse().getRedirectedUrl()).getRawQuery());
        var input=json.writeValueAsBytes(Map.of("code",callback.get("code"),"verifier",verifier,"remember",true));
        var login=body(mvc.perform(post(auth+"exchange").contentType("application/json").content(input))
                .andExpect(status().isOk()).andExpect(jsonPath("$.remember").value(true)).andReturn());
        String refresh="/api/v1/auth/refresh";
        var renewed=body(mvc.perform(post(refresh).contentType("application/json")
                .content(json.writeValueAsBytes(Map.of("refreshToken",login.path("refreshToken").asText()))))
                .andExpect(status().isOk()).andReturn());
        assertThat(db.update("UPDATE external_identity SET manual_hold=TRUE WHERE issuer=? AND subject=?",issuer,subject)).isOne();
        var body=json.writeValueAsBytes(Map.of("refreshToken",renewed.path("refreshToken").asText()));
        mvc.perform(post(refresh).contentType("application/json").content(body)).andExpect(status().isUnauthorized());
        db.update("UPDATE external_identity SET manual_hold=FALSE WHERE issuer=? AND subject=?",issuer,subject);
        mvc.perform(post(refresh).contentType("application/json").content(body)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/me").header("Authorization","Bearer "+renewed.path("token").asText()))
                .andExpect(status().isUnauthorized());
    }
    @Test void existingBindingSurvivesExplicitPlatformHandoffWithoutBindingByName() throws Exception {
        var first=finish(start(false,null),"ok").getResponse().getCookie("apicc_session");
        var user=session(first,200).path("user");
        assertThat(user.path("role").asText()).isEqualTo("USER");
        long id=user.path("id").asLong();
        // The separate handoff test covers consent, both revisions and both session revocations.
        db.update("UPDATE users SET role='SUPERADMIN',state_revision=state_revision+1 WHERE id=?",id);
        try {
            var next=finish(start(false,null),"ok").getResponse();
            assertThat(next.getRedirectedUrl()).endsWith("identity=success");
            var returned=session(next.getCookie("apicc_session"),200).path("user");
            assertThat(returned.path("id").asLong()).isEqualTo(id);
            assertThat(returned.path("role").asText()).isEqualTo("SUPERADMIN");
            subject=UUID.randomUUID().toString();
            var other=finish(start(false,null),"ok").getResponse();
            assertThat(session(other.getCookie("apicc_session"),200).path("user").path("role").asText()).isEqualTo("USER");
        } finally {
            db.update("UPDATE users SET role='USER',state_revision=state_revision+1 WHERE id=?",id);
        }
    }

    @Test void noNameMergeAndDirectoryRemovalRevokesSessionsAndLimitsAccess() throws Exception {
        var initial=finish(start(false,null),"ok").getResponse();
        var cookie=initial.getCookie("apicc_session");
        JsonNode user=session(cookie,200).path("user");
        assertThat(user.path("role").asText()).isEqualTo("USER");
        long uid=user.path("id").asLong();
        assertThat(user.path("username").asText()).isNotEqualTo("admin");
        assertThat(access.resolve(uid,1L,301L).effectiveRole()).contains(Role.EDITOR);
        assertThat(access.resolve(uid,1L,301L).capabilities()).containsExactly(Capability.HISTORY_READ);
        assertThat(access.resolve(uid,1L,302L).effectiveRole()).isEmpty();
        String admin="Bearer "+body(mvc.perform(post("/api/v1/auth/login").contentType("application/json")
            .content("{\"username\":\"admin\",\"password\":\"synthetic-root\"}")).andExpect(status().isOk()).andReturn()).path("token").asText();
        sync(admin,1,true,List.of(),204);
        session(cookie,401);
        assertThat(access.resolve(uid,1L,301L).effectiveRole()).isEmpty();
        sync(admin,1,true,List.of("developers"),409);
        sync(admin,2,false,List.of(),204);
        assertThat(finish(start(false,null),"ok").getResponse().getRedirectedUrl()).endsWith("identity=denied");
        sync(admin,3,true,List.of("developers"),204);
        var next=finish(start(false,null),"ok").getResponse();
        assertThat(session(next.getCookie("apicc_session"),200).path("user").path("id").asLong()).isEqualTo(uid);
        session(cookie,401);
        assertThat(access.resolve(uid,1L,301L).capabilities()).containsExactly(Capability.HISTORY_READ);
    }
    private static final String SCIM="/api/v1/scim/v2/default/";
    private static final String MEDIA="application/scim+json";
    private MvcResult writeDirectory(String token,String path,String method,Object input,String etag,int expected) throws Exception {
        var req=request(org.springframework.http.HttpMethod.valueOf(method),SCIM+path)
                .header("Authorization",token).contentType(MEDIA).content(json.writeValueAsBytes(input));
        if(etag!=null)req.header("If-Match",etag);
        return mvc.perform(req).andExpect(status().is(expected)).andReturn();
    }
    private Map<String,Object> patch(String op,String path,Object value) {
        return Map.of("schemas",List.of("urn:ietf:params:scim:api:messages:2.0:PatchOp"),
                "Operations",List.of(Map.of("op",op,"path",path,"value",value)));
    }
    @Test void directoryCredentialOnlyAppliesToItsBoundSourceAndCannotAccessTheConsole() throws Exception {
        String header="Bearer synthetic-directory-credential-only-00000000";
        mvc.perform(get(SCIM+"Users").header("Authorization",header)).andExpect(status().isOk());
        mvc.perform(get("/api/v1/scim/v2/partner/Users").header("Authorization",header)).andExpect(status().isUnauthorized());
        mvc.perform(get("/api/v1/admin/users").header("Authorization",header)).andExpect(status().isUnauthorized());
    }
    @Test void directoryUsersAndGroupsBindStableSubjectsAndRevokeBeforeReentry() throws Exception {
        String token=administrator();
        var claim=Map.of("schemas",List.of("urn:ietf:params:scim:schemas:core:2.0:User"),
                "externalId",subject,"userName","staff-"+subject,"displayName","Member","active",true);
        var created=writeDirectory(token,"Users","POST",claim,null,201);
        String user=body(created).get("id").asText(), path="Users/"+user;
        String version=created.getResponse().getHeader("ETag");
        assertThat(body(writeDirectory(token,"Users","POST",claim,null,409)).get("scimType").asText()).isEqualTo("uniqueness");
        var filtered=mvc.perform(get(SCIM+"Users").param("filter","externalId eq \""+subject+"\"")
                .header("Authorization",token)).andExpect(status().isOk()).andReturn();
        assertThat(body(filtered).path("totalResults").asInt()).isEqualTo(1);
        var renamed=writeDirectory(token,path,"PATCH",patch("replace","displayName","New"),version,200);
        assertThat(body(renamed).get("displayName").asText()).isEqualTo("New");
        writeDirectory(token,path,"PATCH",patch("replace","active",false),version,412);
        version=renamed.getResponse().getHeader("ETag");
        var group=Map.of("schemas",List.of("urn:ietf:params:scim:schemas:core:2.0:Group"),
                "externalId","team-"+subject,"displayName","developers","members",List.of(Map.of("value",user)));
        var createdGroup=writeDirectory(token,"Groups","POST",group,null,201);
        String groupPath="Groups/"+body(createdGroup).get("id").asText();
        String groupTag=createdGroup.getResponse().getHeader("ETag");
        writeDirectory(token,groupPath,"PATCH",patch("add","members",List.of(Map.of("value",user))),groupTag,200);
        var cookie=finish(start(false,null),"ok").getResponse().getCookie("apicc_session");
        long uid=session(cookie,200).path("user").path("id").asLong();
        assertThat(access.resolve(uid,1L,301L).effectiveRole()).contains(Role.EDITOR);
        var removed=writeDirectory(token,groupPath,"PATCH",patch("remove","members[value eq \""+user+"\"]",List.of()),groupTag,200);
        assertThat(access.resolve(uid,1L,301L).effectiveRole()).isEmpty();
        session(cookie,401);
        writeDirectory(token,groupPath,"DELETE",Map.of(),removed.getResponse().getHeader("ETag"),204);
        var off=writeDirectory(token,path,"PATCH",patch("replace","active",false),version,200);
        assertThat(finish(start(false,null),"ok").getResponse().getRedirectedUrl()).endsWith("identity=denied");
        var on=writeDirectory(token,path,"PATCH",patch("replace","active",true),off.getResponse().getHeader("ETag"),200);
        var fresh=finish(start(false,null),"ok").getResponse().getCookie("apicc_session");
        assertThat(session(fresh,200).path("user").path("id").asLong()).isEqualTo(uid);
        session(cookie,401);
        localState(token,uid,"disable",204);
        writeDirectory(token,path,"DELETE",Map.of(),on.getResponse().getHeader("ETag"),204);
        var restored=writeDirectory(token,"Users","POST",claim,null,201);
        assertThat(body(restored).get("id").asText()).isEqualTo(user);
        assertThat(db.queryForObject("SELECT disabled FROM users WHERE id=?",Boolean.class,uid)).isTrue();
    }
    private String administrator() throws Exception {
        return "Bearer "+body(mvc.perform(post("/api/v1/auth/login").contentType("application/json")
            .content("{\"username\":\"admin\",\"password\":\"synthetic-root\"}")).andExpect(status().isOk()).andReturn()).path("token").asText();
    }

    private void localState(String token,long user,String action,int expected) throws Exception {
        long revision=db.queryForObject("SELECT state_revision FROM users WHERE id=?",Long.class,user);
        mvc.perform(post("/api/v1/admin/users/"+user+"/"+action).header("Authorization",token)
            .contentType("application/json").content(json.writeValueAsBytes(Map.of("expectedRevision",revision))))
            .andExpect(status().is(expected));
    }

    @Test void manualSuspensionSurvivesDirectoryDepartureAndReentry() throws Exception {
        var cookie=finish(start(false,null),"ok").getResponse().getCookie("apicc_session");
        long id=session(cookie,200).path("user").path("id").asLong();
        String admin=administrator();
        db.update("INSERT INTO memberships(workspace_id,user_id,role,created_at) VALUES(812,?,'EDITOR',CURRENT_TIMESTAMP)",id);
        localState(admin,id,"disable",204);
        sync(admin,1,false,List.of(),204);
        sync(admin,2,false,List.of(),204);
        assertThat(db.queryForObject("SELECT COUNT(*) FROM memberships WHERE user_id=?",Long.class,id)).isZero();
        localState(admin,id,"enable",409);
        sync(admin,3,true,List.of("developers"),204);
        assertThat(db.queryForObject("SELECT disabled FROM users WHERE id=?",Boolean.class,id)).isTrue();
        assertThat(finish(start(false,null),"ok").getResponse().getRedirectedUrl()).endsWith("identity=denied");
        localState(admin,id,"enable",204);
        session(cookie,401);
    }

    @Test void localEnableIsDeniedUntilDirectoryHasReactivatedTheAccount() throws Exception {
        var cookie=finish(start(false,null),"ok").getResponse().getCookie("apicc_session");
        long id=session(cookie,200).path("user").path("id").asLong();
        String admin=administrator();
        sync(admin,1,false,List.of(),204);
        localState(admin,id,"enable",409);
        assertThat(finish(start(false,null),"ok").getResponse().getRedirectedUrl()).endsWith("identity=denied");
        sync(admin,2,true,List.of("developers"),204);
        assertThat(db.queryForObject("SELECT disabled FROM users WHERE id=?",Boolean.class,id)).isFalse();
        session(cookie,401);
    }

    void sync(String admin,long revision,boolean enabled,List<String> groups,int status) throws Exception {
        mvc.perform(post("/api/v1/admin/identity/sync").header("Authorization",admin).contentType("application/json")
            .content(json.writeValueAsBytes(Map.of("issuer",issuer,"subject",subject,"version",revision,
                    "active",enabled,"groups",groups,"displayName","Renamed")))).andExpect(status().is(status));
    }
}
