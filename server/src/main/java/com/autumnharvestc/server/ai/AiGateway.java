package com.autumnharvestc.server.ai;

import com.autumnharvestc.server.core.ApiException;
import com.autumnharvestc.server.core.Hashes;
import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.io.IOException;
import java.net.URI;
import java.net.http.*;
import java.time.Duration;
import java.util.*;
import java.util.concurrent.TimeUnit;
import org.springframework.boot.context.properties.*;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Component;
import static com.autumnharvestc.server.ai.AiPolicy.*;

/** Only deployment-owned destinations and credentials reach the network. */
@Component
@EnableConfigurationProperties(AiGateway.Deployment.class)
class AiGateway {
    @ConfigurationProperties("apicc.ai")
    record Deployment(boolean allowLoopbackHttp, boolean requireGateway, List<Route> routes) {}
    record Target(String id,String baseUrl,String model,String protocol,boolean gateway,int cents) {
        String fingerprint() { return Hashes.sha256HexUtf8(toString()); }
    }
    record Route(String id,String baseUrl,String model,String protocol,boolean gateway,int cents,String key) {
        Target target() { return new Target(id,baseUrl,model,protocol,gateway,cents); }
        @Override public String toString() { return "Route["+id+"]"; }
    }
    final boolean required;
    private final ObjectMapper json;
    private final Map<String,Route> routes = new LinkedHashMap<>();
    private final HttpClient http = HttpClient.newBuilder().followRedirects(HttpClient.Redirect.NEVER)
            .connectTimeout(Duration.ofSeconds(5)).build();

    AiGateway(Deployment deployment,ObjectMapper json) {
        required=deployment.requireGateway();
        this.json=json;
        if(deployment.routes()==null) return;
        for(Route route:deployment.routes()) {
            URI uri=URI.create(route.baseUrl());
            boolean test=deployment.allowLoopbackHttp() && "http".equals(uri.getScheme())
                    && Set.of("127.0.0.1","[::1]").contains(uri.getHost());
            if(!"https".equals(uri.getScheme()) && !test || uri.getHost()==null || uri.getUserInfo()!=null
                    || uri.getQuery()!=null || uri.getFragment()!=null || route.baseUrl().endsWith("/")
                    || !uri.normalize().equals(uri) || !route.id().matches("[a-zA-Z0-9_-]{1,64}") || route.cents()<0
                    || !PROTOCOLS.contains(route.protocol()) || !route.model().matches("[a-zA-Z0-9_.:/-]{1,256}")
                    || routes.putIfAbsent(route.id(),route)!=null) throw new IllegalArgumentException("Invalid AI route");
        }
    }

    List<Target> targets() { return routes.values().stream().map(Route::target).filter(t->!required||t.gateway()).toList(); }

    Target find(String id,Rule rule) {
        var route=routes.get(id);
        if(route==null || !route.gateway() && (required || rule.mode().equals("gateway"))) throw invalid();
        return route.target();
    }

    private boolean allows(Scope scope,Target target) {
        return !scope.enforced() || target.fingerprint().equals(scope.document().targets().get(target.id()))
                && (target.gateway() || !"gateway".equals(scope.rule().mode()));
    }

    Target resolve(Policies policies, Intent intent) {
        if(policies.enforced().isEmpty()) {
            if(required) throw denied();
            return null;
        }
        var workspace=policies.workspace();
        var project=policies.project();
        boolean workspaceMatch=!workspace.enforced(), projectMatch=!project.enforced();
        for(var target:targets()) {
            if(!target.baseUrl().equals(intent.baseUrl()) || !target.model().equals(intent.model())
                    || !target.protocol().equals(intent.protocol())) continue;
            boolean parent=allows(workspace,target), child=allows(project,target);
            if(parent && child) return target;
            workspaceMatch|=parent;
            projectMatch|=child;
        }
        checkRestrictions(workspaceMatch?null:Reason.TARGET,projectMatch?null:Reason.TARGET);
        // Each level allowed a different route, with no single jointly approved destination.
        throw new Restriction(Reason.TARGET,Reason.TARGET);
    }

    /** Reject redirects, unrelated API operations, tools, file inputs and unselected body projections. */
    byte[] encode(Target target,Intent intent,JsonNode payload) {
        if(target==null || payload==null || !payload.isObject() || !target.model().equals(payload.path("model").textValue())
                || payload.path("stream").asBoolean(true)) throw invalid();
        boolean anthropic=target.protocol().equals("anthropic-messages"), responses=target.protocol().equals("openai-responses");
        var allowed = anthropic ? Set.of("model","messages","system","stream","max_tokens","output_config")
                : responses ? Set.of("model","input","stream","store","max_output_tokens","text")
                : Set.of("model","messages","stream","store","max_tokens","max_completion_tokens","response_format");
        if(!allowed.containsAll(payload.properties().stream().map(Map.Entry::getKey).toList())
                || !anthropic && !payload.path("store").isBoolean() || payload.path("store").asBoolean()
                || anthropic && !payload.path("system").isTextual()) throw invalid();
        var messages=payload.path(responses?"input":"messages");
        if(!messages.isArray() || messages.isEmpty()) throw invalid();
        boolean first=true, awaitingRepair=false;
        for(JsonNode message:messages) {
            if(!message.isObject() || message.size()!=2 || !message.path("content").isTextual()
                    || !message.path("role").isTextual()) throw invalid();
            switch(message.path("role").asText()) {
                case "system" -> { if(awaitingRepair) throw invalid(); }
                case "assistant" -> {
                    if(first || awaitingRepair) throw invalid();
                    awaitingRepair=true;
                }
                case "user" -> {
                    if(!first) {
                        // Core retries a failed structural parse with an assistant/user pair. Never
                        // forward a second caller-controlled projection as a repair instruction.
                        String repair=message.path("content").textValue();
                        if(!awaitingRepair || repair.length()>1024
                                || !repair.startsWith("你上一次的输出未通过校验，问题清单：\n- ")
                                || !repair.endsWith("，不要包含任何其他文本。")) throw invalid();
                        awaitingRepair=false;
                        continue;
                    }
                    first=false;
                    try {
                        var data=json.reader().with(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
                                .with(com.fasterxml.jackson.databind.DeserializationFeature.FAIL_ON_TRAILING_TOKENS)
                                .readTree(message.path("content").asText());
                        if(!intent.purpose().equals(data.path("purpose").textValue())) throw invalid();
                        var bodies=data.path("view").path("bodies");
                        if(!bodies.isMissingNode() && (!bodies.isObject() || !intent.withBody() && !bodies.isEmpty()))
                            throw invalid();
                        if(data.has("evidence") && !data.path("evidence").isArray()) throw invalid();
                        for(var item:data.path("evidence")) {
                            boolean contract="contract".equals(item.path("kind").asText());
                            if(!contract && !intent.history() || !intent.withBody() && "body".equals(item.path("kind").asText())) throw invalid();
                        }
                    } catch(IOException e) { throw invalid(); }
                }
                default -> throw invalid();
            }
        }
        if(first || awaitingRepair) throw invalid();
        try {
            byte[] bytes=json.writeValueAsBytes(payload);
            if(bytes.length>2_097_152) throw invalid();
            return bytes;
        } catch(IOException e) { throw invalid(); }
    }

    JsonNode send(Target target,byte[] bytes) {
        String path=switch(target.protocol()) {
            case "openai-chat-completions" -> "/chat/completions";
            case "openai-responses" -> "/responses";
            case "anthropic-messages" -> "/messages";
            default -> throw invalid();
        };
        var request=HttpRequest.newBuilder(URI.create(target.baseUrl()+path)).timeout(Duration.ofSeconds(55))
                .header("Content-Type","application/json").POST(HttpRequest.BodyPublishers.ofByteArray(bytes));
        String key=routes.get(target.id()).key();
        boolean anthropic=path.equals("/messages");
        if(anthropic) request.header("anthropic-version","2023-06-01");
        if(key!=null&&!key.isBlank()) request.header(anthropic?"x-api-key":"Authorization",anthropic?key:"Bearer "+key);
        try {
            var response=http.send(request.build(),HttpResponse.BodyHandlers.ofInputStream());
            try(var input=response.body()) {
                if(response.statusCode()!=200) throw new IOException();
                var deadline=java.util.concurrent.CompletableFuture.delayedExecutor(55,TimeUnit.SECONDS);
                var closed=new java.util.concurrent.atomic.AtomicReference<>(input);
                deadline.execute(()->{
                    var stream=closed.getAndSet(null);
                    if(stream!=null) try { stream.close(); } catch(IOException ignored) {}
                });
                byte[] result;
                try { result=input.readNBytes(4_194_305); } finally { closed.set(null); }
                if(result.length>4_194_304) throw new IOException();
                if(key!=null&&!key.isBlank() && new String(result,java.nio.charset.StandardCharsets.UTF_8).contains(key)) throw new IOException();
                var value=json.readTree(result);
                if(value==null || !value.isObject() || value.has("error")) throw new IOException();
                return value;
            }
        } catch(InterruptedException interrupted) { Thread.currentThread().interrupt(); }
        catch(IOException ignored) { /* No upstream body, credential, or URI in errors. */ }
        throw new ApiException(HttpStatus.BAD_GATEWAY,"ai_upstream","受管模型服务不可用，请联系管理员");
    }
}
