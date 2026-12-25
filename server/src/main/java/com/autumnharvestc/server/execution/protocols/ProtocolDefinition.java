package com.autumnharvestc.server.execution.protocols;

import com.fasterxml.jackson.core.JsonParser;
import com.fasterxml.jackson.databind.*;
import java.nio.charset.StandardCharsets;
import java.util.*;
import static com.autumnharvestc.server.execution.agent.AgentRepo.error;
import static org.springframework.http.HttpStatus.BAD_REQUEST;

/** Strict data-only RPC declarations. Keep in sync with Core ProtocolManifestSchema. */
record ProtocolDefinition(String id, String version, String name) {
    private static final ObjectMapper JSON = new ObjectMapper().enable(JsonParser.Feature.STRICT_DUPLICATE_DETECTION)
        .enable(DeserializationFeature.FAIL_ON_TRAILING_TOKENS);
    private static final String TOKEN="[A-Za-z0-9][A-Za-z0-9._~-]{0,95}";
    private static final String NAME="[^\\x00-\\x1f\\x7f<>]{1,80}";
    private static void check(boolean ok) {
        if(!ok) throw error(BAD_REQUEST,"protocol_invalid","仅支持符合声明的 apicc-rpc-v1 包");
    }
    private static String text(JsonNode node,String field,String pattern) {
        var fieldValue=node.path(field);
        check(fieldValue.isTextual() && fieldValue.textValue().matches(pattern));
        return fieldValue.textValue();
    }
    private static void choices(JsonNode array) {
        check(array.isArray() && !array.isEmpty() && array.size()<=32);
        var used=new HashSet<String>();
        for(var item:array) check(item.isTextual() && item.textValue().matches(TOKEN) && used.add(item.textValue()));
    }
    static ProtocolDefinition parse(String payload) {
        check(payload!=null && payload.getBytes(StandardCharsets.UTF_8).length<=32768);
        JsonNode doc;
        try {doc=JSON.readTree(payload);} catch(Exception rejected) {doc=null;}
        check(doc!=null && doc.isObject() && doc.size()==6);
        text(doc,"format","apicc-rpc-v1");
        var result=new ProtocolDefinition(text(doc,"id","[a-z][a-z0-9-]{0,30}\\.[a-z][a-z0-9-]{0,30}"),
            text(doc,"version","(0|[1-9][0-9]{0,5})(\\.(0|[1-9][0-9]{0,5})){2}"),text(doc,"name",NAME));
        choices(doc.path("operations"));
        JsonNode fields=doc.path("fields");
        check(fields.isArray() && fields.size()<=16);
        var used=new HashSet<String>();
        for (var field:fields) {
            check(used.add(text(field,"id","[a-z][a-z0-9-]{0,31}")));
            text(field,"name",NAME);
            check(field.path("required").isBoolean());
            if(text(field,"kind","choice|integer|token").equals("choice")) {
                check(field.size()==5);
                choices(field.path("options"));
            } else check(field.size()==4);
        }
        return result;
    }
}
