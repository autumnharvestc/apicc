package com.autumnharvestc.server.ai;

import com.autumnharvestc.server.access.AccessHttpFixture;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import com.sun.net.httpserver.HttpServer;
import java.net.InetSocketAddress;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.concurrent.*;
import org.junit.jupiter.api.*;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.DynamicPropertyRegistry;
import org.springframework.test.context.DynamicPropertySource;
import org.springframework.test.web.servlet.ResultActions;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class AiPolicyApiTest extends AccessHttpFixture {
    @Autowired JdbcTemplate jdbc;
    static HttpServer gateway;
    static String url;
    static final List<String> deliveries = new CopyOnWriteArrayList<>();
    static volatile CountDownLatch hold;
    static volatile CountDownLatch arrived;

    @DynamicPropertySource static void configure(DynamicPropertyRegistry props) throws Exception {
        gateway = HttpServer.create(new InetSocketAddress("127.0.0.1",0),0);
        gateway.createContext("/v1/chat/completions", exchange -> {
            try (exchange) {
                deliveries.add(exchange.getRequestHeaders().getFirst("Authorization")+" "+
                        new String(exchange.getRequestBody().readAllBytes(), StandardCharsets.UTF_8));
                arrived.countDown();
                try { hold.await(8,TimeUnit.SECONDS); } catch (InterruptedException e) { Thread.currentThread().interrupt(); }
                byte[] result = "{\"choices\":[],\"usage\":{\"prompt_tokens\":18,\"completion_tokens\":2}}".getBytes(StandardCharsets.UTF_8);
                exchange.sendResponseHeaders(200,result.length);
                exchange.getResponseBody().write(result);
            }
        });
        gateway.start();
        url = "http://127.0.0.1:"+gateway.getAddress().getPort()+"/v1";
        props.add("spring.datasource.url",()->"jdbc:h2:mem:ai-policy;DB_CLOSE_DELAY=-1");
        props.add("apicc.ai.allow-loopback-http",()->true);
        props.add("apicc.ai.routes[0].id",()->"office");
        props.add("apicc.ai.routes[0].base-url",()->url);
        props.add("apicc.ai.routes[0].protocol",()->"openai-chat-completions");
        props.add("apicc.ai.routes[0].model",()->"approved");
        props.add("apicc.ai.routes[0].gateway",()->true);
        props.add("apicc.ai.routes[0].cents",()->4);
        props.add("apicc.ai.routes[0].key",()->"synthetic-key");
    }
    @BeforeEach void clear() { deliveries.clear(); hold=new CountDownLatch(0); arrived=new CountDownLatch(1); }
    @AfterAll static void close() { if (gateway!=null) gateway.stop(0); }

    private ObjectNode policy() throws Exception {
        return (ObjectNode)json.readTree("""
        {"expectedRevision":0,"parentRevision":0,"rule":{"mode":"gateway","targets":["office"],
        "purposes":["report-analysis","case-suggestion"],"allowBody":false,"allowEditors":true,"viewerAnalysis":false,
        "approvalRequired":false,"approved":[],"monthlyCalls":3,"monthlyCents":8,"retentionDays":7}}
        """);
    }
    private ResultActions save(String path,Actor actor,JsonNode data) throws Exception {
        return mvc.perform(put(path+"/ai-policy").header("Authorization","Bearer "+actor.token())
            .contentType("application/json").content(json.writeValueAsBytes(data)));
    }
    private ResultActions read(String path,Actor actor) throws Exception {
        return mvc.perform(get(path+"/ai-policy").header("Authorization","Bearer "+actor.token()));
    }
    private ObjectNode request() {
        return json.createObjectNode().put("purpose","case-suggestion").put("withBody",false)
            .put("history",false).put("baseUrl",url).put("model","approved").put("protocol","openai-chat-completions");
    }
    private ResultActions send(Scope f,Actor actor,String action,JsonNode data) throws Exception {
        return mvc.perform(post(f.projectUrl()+"/ai/"+action).header("Authorization","Bearer "+actor.token())
            .contentType("application/json").content(json.writeValueAsBytes(data)));
    }
    private ObjectNode call(Scope f) throws Exception {
        var revision=body(send(f,f.target(),"preview",request()).andExpect(status().isOk())).path("revision").asText();
        var call = json.createObjectNode().put("revision",revision);
        call.set("intent",request());
        call.set("payload",json.readTree("""
            {"model":"approved","stream":false,"store":false,"max_completion_tokens":100,
             "messages":[{"role":"system","content":"structure"},{"role":"user","content":"{\\"purpose\\":\\"case-suggestion\\",\\"view\\":{\\"bodies\\":{}},\\"instruction\\":\\"private-text\\"}"}]}
        """));
        return call;
    }

    @Test void personalOnlyWithoutPolicyAndNeverForViewers() throws Exception {
        var f=scope();
        member(f,"EDITOR",0).andExpect(status().isOk());
        send(f,f.target(),"preview",request()).andExpect(status().isOk()).andExpect(jsonPath("$.mode").value("personal"));
        read(f.workspaceUrl(),f.target()).andExpect(status().isForbidden());
        save(f.workspaceUrl(),f.target(),policy()).andExpect(status().isForbidden());
        member(f,"VIEWER",1).andExpect(status().isOk());
        send(f,f.target(),"preview",request()).andExpect(status().isForbidden());
        var rule=policy();
        rule.withObject("/rule").put("approvalRequired",true).put("viewerAnalysis",true);
        save(f.workspaceUrl(),f.owner(),rule).andExpect(status().isOk());
        var analysis=request().put("purpose","report-analysis").put("history",true);
        send(f,f.target(),"preview",analysis).andExpect(status().isForbidden());
        rule.put("expectedRevision",1).withArray("/rule/approved").add(f.target().id());
        save(f.workspaceUrl(),f.owner(),rule).andExpect(status().isOk());
        send(f,f.target(),"preview",analysis).andExpect(status().isOk()).andExpect(jsonPath("$.mode").value("gateway"));
        send(f,f.target(),"preview",request()).andExpect(status().isForbidden());
        mvc.perform(put(f.projectUrl()+"/access-members/"+f.target().id()).header("Authorization","Bearer "+f.owner().token())
            .contentType("application/json").content("{\"expectedRevision\":0,\"capabilities\":{\"history.read\":\"deny\"}}"))
            .andExpect(status().isOk());
        send(f,f.target(),"preview",analysis).andExpect(status().isForbidden());
        assertThat(deliveries).isEmpty();
    }

    @Test void restrictionHintsIdentifyOnlyTheEnforcingLevelsAndNeverExposeConfiguration() throws Exception {
        var f=scope();
        String hint="X-ApiTern-AI-Restriction";
        save(f.workspaceUrl(),f.owner(),policy()).andExpect(status().isOk());
        send(f,f.target(),"preview",request()).andExpect(status().isForbidden())
            .andExpect(header().doesNotExist(hint));
        member(f,"EDITOR",0).andExpect(status().isOk());
        send(f,f.target(),"preview",request().put("withBody",true))
            .andExpect(status().isForbidden()).andExpect(header().string(hint,"workspace-body"));
        send(f,f.target(),"preview",request().put("model","forbidden-model"))
            .andExpect(status().isForbidden()).andExpect(header().string(hint,"workspace-target"));
        var project=policy().put("parentRevision",1);
        project.withObject("/rule").put("allowEditors",false);
        save(f.projectUrl(),f.owner(),project).andExpect(status().isOk());
        send(f,f.target(),"preview",request()).andExpect(status().isForbidden())
            .andExpect(header().string(hint,"project-member")).andExpect(jsonPath("$.code").value("ai_denied"))
            .andExpect(jsonPath("$.rule").doesNotExist()).andExpect(jsonPath("$.targets").doesNotExist());
        send(f,f.owner(),"preview",request().put("withBody",true))
            .andExpect(status().isForbidden()).andExpect(header().string(hint,"both-body"));
        send(f,f.target(),"preview",request().put("withBody",true))
            .andExpect(status().isForbidden()).andExpect(header().string(hint,"both-multiple"));
        project.withObject("/rule").put("mode","inherit");
        save(f.projectUrl(),f.owner(),project.put("expectedRevision",1)).andExpect(status().isOk());
        send(f,f.owner(),"preview",request().put("withBody",true))
            .andExpect(status().isForbidden()).andExpect(header().string(hint,"workspace-body"));
        assertThat(deliveries).isEmpty();
    }

    @Test void projectCannotRelaxRestrictionsAndOldPreviewCannotSurviveChanges() throws Exception {
        var f=scope();
        member(f,"EDITOR",0).andExpect(status().isOk());
        save(f.workspaceUrl(),f.owner(),policy()).andExpect(status().isOk());
        save(f.workspaceUrl(),f.owner(),policy()).andExpect(status().isConflict());
        var wider=policy().put("parentRevision",1);
        wider.withObject("/rule").put("allowBody",true);
        save(f.projectUrl(),f.owner(),wider).andExpect(status().isBadRequest());
        for(var prohibited:List.of(request().put("withBody",true),request().put("model","other"),
                request().put("baseUrl",url+".other"), request().put("purpose","assertion-suggestion")))
            send(f,f.target(),"preview",prohibited).andExpect(status().isForbidden());
        var stale=call(f);
        send(f,f.owner(),"invoke",stale).andExpect(status().isConflict());
        jdbc.update("UPDATE tokens SET expires_at=DATEADD('MINUTE',1,expires_at) WHERE user_id=?", Long.valueOf(f.target().id()));
        send(f,f.target(),"invoke",stale).andExpect(status().isConflict());
        stale=call(f);
        save(f.projectUrl(),f.owner(),policy().put("parentRevision",1)).andExpect(status().isOk());
        send(f,f.target(),"invoke",stale).andExpect(status().isConflict());
        var deny=policy().put("expectedRevision",1);
        deny.withObject("/rule").put("allowEditors",false);
        save(f.workspaceUrl(),f.owner(),deny).andExpect(status().isOk());
        send(f,f.target(),"preview",request()).andExpect(status().isForbidden());
        assertThat(deliveries).isEmpty();
    }

    @Test void projectAdminCannotOverrideBodyProhibitionOrSmuggleUnselectedBodies() throws Exception {
        var f=scope();
        member(f,"EDITOR",0).andExpect(status().isOk());
        acl(f,"ADMIN",0).andExpect(status().isOk());
        save(f.workspaceUrl(),f.owner(),policy()).andExpect(status().isOk());
        read(f.projectUrl(),f.target()).andExpect(status().isOk());
        var relaxed=policy().put("parentRevision",1);
        relaxed.withObject("/rule").put("allowBody",true);
        save(f.projectUrl(),f.target(),relaxed).andExpect(status().isBadRequest());
        send(f,f.target(),"preview",request().put("withBody",true)).andExpect(status().isForbidden());
        var disguised=call(f);
        ((ObjectNode)disguised.at("/payload/messages/1")).put("content","{\"purpose\":\"case-suggestion\",\"view\":{\"bodies\":\"unselected\"}}");
        send(f,f.target(),"invoke",disguised).andExpect(status().isBadRequest());
        var additional=call(f);
        additional.withArray("/payload/messages").addObject().put("role","user")
            .put("content","{\"purpose\":\"case-suggestion\",\"view\":{\"bodies\":{\"contract:request-body\":\"unselected\"}}}");
        send(f,f.target(),"invoke",additional).andExpect(status().isBadRequest());
        assertThat(deliveries).isEmpty();
        assertThat(body(read(f.projectUrl(),f.target())).path("usage").path("calls").asLong()).isZero();

        var repair=call(f);
        repair.withArray("/payload/messages").addObject().put("role","assistant").put("content","{}");
        repair.withArray("/payload/messages").addObject().put("role","user").put("content",
            "你上一次的输出未通过校验，问题清单：\n- case-output-invalid\n请修正以上问题后重新输出；仍然只输出 JSON 对象 {\"cases\":[...]}，不要包含任何其他文本。");
        send(f,f.target(),"invoke",repair).andExpect(status().isOk());
        assertThat(deliveries).hasSize(1);
    }

    @Test void onlyValidatedOutboundChargedAtDeployedPriceAndNoSecretsPersisted() throws Exception {
        var f=scope();
        member(f,"EDITOR",0).andExpect(status().isOk());
        save(f.workspaceUrl(),f.owner(),policy()).andExpect(status().isOk());
        var tampered=call(f);
        tampered.withObject("/payload").put("model","unapproved");
        send(f,f.target(),"invoke",tampered).andExpect(status().isBadRequest());
        var sensitive=call(f);
        ((ObjectNode)sensitive.at("/payload/messages/1")).put("content","{\"purpose\":\"case-suggestion\",\"view\":{\"bodies\":{\"contract:request-body\":\"forbidden\"}}}");
        send(f,f.target(),"invoke",sensitive).andExpect(status().isBadRequest());
        var valid=call(f);
        for(int i=0;i<2;i++) send(f,f.target(),"invoke",valid).andExpect(status().isOk()).andExpect(jsonPath("$.usage.prompt_tokens").value(18));
        send(f,f.target(),"invoke",valid).andExpect(status().isTooManyRequests())
            .andExpect(header().string("X-ApiTern-AI-Restriction","workspace-quota"));
        assertThat(deliveries).hasSize(2).allMatch(s->s.startsWith("Bearer synthetic-key ")&&s.contains("private-text"));
        var data=body(read(f.workspaceUrl(),f.owner()).andExpect(status().isOk()));
        assertThat(data.at("/usage/calls").asInt()).isEqualTo(2);
        assertThat(data.at("/usage/cents").asInt()).isEqualTo(8);
        assertThat(data.at("/usage/inputBytes").asInt()).isPositive();
        assertThat(data.path("audit").toString()).contains(f.target().id(),f.project(),"quota","success").doesNotContain("private-text","synthetic-key",url);
        assertThat(data.toString()).doesNotContain("synthetic-key","private-text",f.target().token());
    }

    @Test void concurrentReservationAndRevocationWhileWaitingDiscardResponse() throws Exception {
        var f=scope();
        member(f,"EDITOR",0).andExpect(status().isOk());
        var rule=policy();
        rule.withObject("/rule").put("monthlyCalls",1);
        save(f.workspaceUrl(),f.owner(),rule).andExpect(status().isOk());
        var valid=call(f);
        hold=new CountDownLatch(1);
        try(var executor=Executors.newVirtualThreadPerTaskExecutor()) {
            var first=executor.submit(()->send(f,f.target(),"invoke",valid));
            try {
                assertThat(arrived.await(5,TimeUnit.SECONDS)).isTrue();
                send(f,f.target(),"invoke",valid).andExpect(status().isTooManyRequests());
                acl(f,"NONE",0).andExpect(status().isOk());
            } finally { hold.countDown(); }
            first.get().andExpect(status().isForbidden());
        }
        assertThat(deliveries).hasSize(1);
        assertThat(body(read(f.projectUrl(),f.owner())).path("audit").toString()).contains("revoked");
    }
}
