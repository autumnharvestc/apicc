package com.autumnharvestc.server.access;

import com.autumnharvestc.server.core.ApiException;
import com.fasterxml.jackson.databind.JsonNode;
import java.util.*;
import org.springframework.http.HttpStatus;
import org.yaml.snakeyaml.LoaderOptions;
import org.yaml.snakeyaml.Yaml;
import org.yaml.snakeyaml.constructor.SafeConstructor;

/** Keep referential integrity when the separate collaboration runtime is offline.
 * Scheduled jobs own immutable snapshots, so they do not reference the editable project.
 */
final class WorkflowWriteGuard {
    private WorkflowWriteGuard() {}
    static ApiException invalid() {
        return new ApiException(HttpStatus.BAD_REQUEST, "invalid_workflow", "工作流配置或引用已失效，请检查调用关系和发布状态");
    }
    static void check(JsonNode before, JsonNode after) {
        var old = documents(before);
        var next = documents(after);
        if (old.equals(next)) return;
        var options = new LoaderOptions();
        options.setAllowDuplicateKeys(false);
        options.setMaxAliasesForCollections(0);
        var yaml = new Yaml(new SafeConstructor(options));
        try {
            var project = map(yaml.load(next.getOrDefault("project.yaml", "{}")));
            var previous = map(yaml.load(old.getOrDefault("project.yaml", "{}")));
            var ids = new HashSet<String>();
            var active = new HashMap<String, Map<?, ?>>();
            var deleted = new HashSet<String>();
            for (var item : list(previous.get("workflows"))) if (map(item).get("id") instanceof String id) deleted.add(id);
            var flows = list(project.get("workflows"));
            for (var item : flows) {
                var flow = map(item);
                if (!(flow.get("id") instanceof String id) || !ids.add(id)) throw invalid();
                deleted.remove(id);
                if (!"draft".equals(flow.get("status"))) {
                    if (list(flow.get("nodes")).isEmpty()) throw invalid();
                    active.put(id,flow);
                }
            }
            var indegree = new HashMap<String,Integer>();
            var children = new HashMap<String,Set<String>>();
            for (var item : flows) {
                var owner = (String) map(item).get("id");
                var calls = new HashSet<String>();
                for (var node : list(map(item).get("nodes"))) {
                    var fields = map(node);
                    if (active.containsKey(owner) && "request".equals(fields.get("kind"))) {
                        if (!(fields.get("apiId") instanceof String api) || api.isBlank()
                            || !(fields.get("caseId") instanceof String test) || test.isBlank()) throw invalid();
                    }
                    var references = new ArrayList<Object>();
                    references.add(fields);
                    references.addAll(list(fields.get("branches")));
                    var policy = map(fields.get("policy"));
                    references.add(policy.get("onError"));
                    references.add(policy.get("finally"));
                    for (var ref : references) if (map(ref).get("workflowId") instanceof String target) {
                        if (deleted.contains(target)) throw invalid();
                        if (active.containsKey(owner)) {
                            if (!active.containsKey(target)) throw invalid();
                            if (calls.add(target)) indegree.merge(target,1,Integer::sum);
                        }
                    }
                }
                children.put(owner,calls);
            }
            var ready = new ArrayDeque<String>();
            for (var id : active.keySet()) if (!indegree.containsKey(id)) ready.add(id);
            int visited=0;
            while (!ready.isEmpty()) {
                visited++;
                for (var child : children.get(ready.remove())) if (indegree.merge(child,-1,Integer::sum)==0) ready.add(child);
            }
            if (visited!=active.size()) throw invalid();
            for (var item : list(project.get("stressPlans"))) {
                var plan = map(map(item).get("plan"));
                reference(plan.get("target"), ids);
                for (var scenario : list(plan.get("scenarios"))) reference(map(scenario).get("target"), ids);
                for (var phase : map(plan.get("lifecycle")).values()) reference(phase, ids);
            }
            for (var entry : next.entrySet()) if (entry.getKey().startsWith("suites/")) {
                var selection = map(map(yaml.load(entry.getValue())).get("selection"));
                for (var item : list(selection.get("entries"))) reference(item, ids);
            }
        } catch (org.yaml.snakeyaml.error.YAMLException e) {
            throw invalid();
        }
    }
    private static Map<String,String> documents(JsonNode files) {
        var result = new HashMap<String,String>();
        for (var file : files) {
            String path = file.path("path").asText();
            if (path.equals("project.yaml") || (path.startsWith("suites/") && path.endsWith(".yaml")))
                result.put(path, file.path("content").asText(""));
        }
        return result;
    }
    private static void reference(Object value, Set<String> ids) {
        var id = map(value).get("workflowId");
        if (id != null && !ids.contains(id)) throw invalid();
    }
    private static Map<?,?> map(Object value) { return value instanceof Map<?,?> m ? m : Map.of(); }
    private static List<?> list(Object value) { return value instanceof List<?> l ? l : List.of(); }
}
