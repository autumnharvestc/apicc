package com.autumnharvestc.server.execution;

import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import org.junit.jupiter.api.Test;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class StressFleetApiTest extends StressJobsFixture {
    private ObjectNode part(F f, String group, String agent, int i) {
        ObjectNode request = json.valueToTree(stress(f, i==0 ? group : group+"-"+i));
        request.put("agentId",agent);
        ((ObjectNode)request.at("/target/plan")).putObject("partition").put("index",i).put("count",2).put("id",group);
        rate(request, i == 0 ? 2 : 1);
        return request;
    }
    private void rate(ObjectNode request, double value) {
        for (var path : List.of("/target/plan","/preparation/stressBinding/requested",
                "/preparation/stressBinding/admissionLimits","/preparation/stressBinding/reservation"))
            ((ObjectNode) request.at(path)).put("maxRps",value);
    }
    private String addPeer(F f) throws Exception {
        var peer=body(member(f,post("/api/v1/agents"),Map.of("name","second")) .andExpect(status().isCreated())).path("id").asText();
        member(f,put("/api/v1/agents/"+peer+"/workspace-grants"),Map.of("workspaceIds",List.of(f.ws()))).andExpect(status().isOk());
        member(f,put("/api/v1/workspaces/"+f.ws()+"/agent-project-allocations"),Map.of("agentId",peer,"projectIds",List.of(f.project()))).andExpect(status().isOk());
        member(f,patch("/api/v1/agents/"+peer),Map.of("expectedVersion","0","config",Map.of("maxConcurrentJobs",2,"maxConcurrentStressJobs",2,"maxStressProcesses",6))).andExpect(status().isOk());
        member(f,put(f.url()+"/execution-settings"),Map.of("expectedVersion","2","agentIds",List.of(f.agent(),peer),"defaultAgentId",f.agent(),
            "policy",Map.of("stressMetricMemoryBytes",1048576,"maxStressRps",3,"maxStressRequestConcurrency",4))).andExpect(status().isOk());
        return peer;
    }
    @Test void rejectsUnevenBudgetsOverflowAndOvercommitBeforeQueueing() throws Exception {
        var f = configured();
        var peer = addPeer(f);
        var id = java.util.UUID.randomUUID().toString();
        String url = f.url()+"/stress-batches";
        var a = part(f,id,f.agent(),0);
        var b = part(f,id,peer,1);
        rate(a,1); rate(b,2);
        member(f,post(url),List.of(a,b)).andExpect(status().isBadRequest());
        rate(a,1.5); rate(b,1.5);
        member(f,post(url),List.of(a,b)).andExpect(status().isBadRequest());
        rate(a,2); rate(b,2);
        member(f,post(url),List.of(a,b)).andExpect(status().isBadRequest());
        rate(b,1);
        for (String field : List.of("maxVus","maxRequestConcurrency","load/vus","termination/maxIterations")) {
            var left = a.deepCopy();
            var right = b.deepCopy();
            int split = field.lastIndexOf('/');
            String path = "/target/plan" + (split < 0 ? "" : "/"+field.substring(0,split));
            String key = field.substring(split+1);
            if (field.equals("maxVus")) ((ObjectNode)right.at(path)).put(key,3);
            else ((ObjectNode)left.at(path)).put(key,1);
            member(f,post(url),List.of(left,right)).andExpect(status().isBadRequest());
        }
        for (var part : List.of(a,b))
            ((ObjectNode)part.at("/target/plan/termination")).put("maxIterations",4_503_599_627_370_496L);
        member(f,post(url),List.of(a,b)).andExpect(status().isBadRequest());
        member(f,get(f.url()+"/jobs"),null).andExpect(jsonPath("$.length()").value(0));
    }

    @Test void rejectsSharedPolicyConflictsAcrossOtherwiseIdenticalPlans() throws Exception {
        var f = configured();
        var peer = addPeer(f);
        var id = java.util.UUID.randomUUID().toString();
        for (var conflict : List.of("setup","teardown","stop","rate","legacy","workflow","duplicate","mapping","target","empty","single-weighted","independent")) {
            var parts = List.of(part(f,id,f.agent(),0),part(f,id,peer,1));
            for (var request : parts) {
                var plan = (ObjectNode)request.at("/target/plan");
                var workflow = Map.of("kind","workflow","workflowId","login");
                switch (conflict) {
                    case "setup","teardown" -> plan.putObject("lifecycle").putObject(conflict).put("workflowId","init");
                    case "stop" -> plan.putObject("stopPolicy").put("windowSeconds",1).put("consecutiveWindows",1).put("minSamples",1).put("maxFailureRate",0.5);
                    case "rate" -> plan.putObject("thresholds").put("minRps",1);
                    case "empty" -> plan.putObject("termination");
                    case "legacy","workflow" -> {
                        plan.putObject("dataAllocation").put("mode","global").put("exhaustion","stop");
                        if (conflict.equals("legacy")) plan.put("dataPolicy","vu-round-robin");
                        else plan.set("target",json.valueToTree(workflow));
                    }
                    default -> {
                        var scenarios = plan.putArray("scenarios");
                        scenarios.addObject().put("name","first").put("weight",1).set("target",plan.get("target"));
                        if (conflict.equals("single-weighted")) break;
                        if (conflict.equals("independent")) {
                            plan.putObject("termination").put("durationMs", 1000);
                            var schedule = ((ObjectNode) scenarios.get(0)).putObject("schedule").put("delayMs", 0).put("maxVus", 2);
                            schedule.set("load", plan.get("load"));
                            schedule.set("termination", plan.get("termination"));
                            break;
                        }
                        scenarios.addObject().put("name","second").put("weight",1).set("target",
                            conflict.equals("duplicate") ? plan.get("target") : json.valueToTree(workflow));
                        if (conflict.equals("target")) plan.set("target",json.valueToTree(workflow));
                        if (conflict.equals("mapping"))
                            plan.putObject("lifecycle").putObject("vuSetup").put("workflowId","init").putObject("outputs").put("token","auth");
                    }
                }
            }
            var rejection = member(f,post(f.url()+"/stress-batches"),parts).andExpect(status().isBadRequest());
            if (conflict.equals("independent")) assertThat(body(rejection).path("message").asText()).contains("独立负载", "单台");
        }
        member(f,get(f.url()+"/jobs"),null).andExpect(jsonPath("$.length()").value(0));
    }
    @Test void atomicAdmissionAndGroupCancellation() throws Exception {
        var f=configured();
        var peer=addPeer(f);
        var id=java.util.UUID.randomUUID().toString();
        String url=f.url()+"/stress-batches";
        // The confirmed first agent gets the third RPS, regardless of lock order.
        var a=part(f,id,peer,0); var b=part(f,id,f.agent(),1);
        member(f,post(f.url()+"/jobs"),a).andExpect(status().isBadRequest());
        member(f,post(url),List.of(a,a)).andExpect(status().isBadRequest());
        ((ObjectNode)b.at("/preparation/stressBinding/reservation")).put("vus",99);
        member(f,post(url),List.of(a,b)).andExpect(status().isConflict());
        member(f,get(f.url()+"/jobs"),null).andExpect(jsonPath("$.length()").value(0));
        b=part(f,id,f.agent(),1);
        var result=body(member(f,post(url),List.of(a,b)).andExpect(status().isCreated()));
        assertThat(result.size()).isEqualTo(2);
        assertThat(body(member(f,post(url),List.of(a,b)).andExpect(status().isCreated()))).isEqualTo(result);
        String first=result.at("/0/jobId").asText(), second=result.at("/1/jobId").asText();
        assertThat(result.at("/0/agentId").asText()).isEqualTo(peer);
        assertThat(jobRepo.require(Long.parseLong(first),false).task().at("/target/plan/maxRps").asDouble()).isEqualTo(2);
        assertThat(jobRepo.require(Long.parseLong(second),false).task().at("/target/plan/maxRps").asDouble()).isEqualTo(1);
        member(f,get("/api/v1/jobs/"+second+"/stress-batch"),null).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));
        member(f,post("/api/v1/jobs/"+second+"/cancel"),null).andExpect(status().isOk());
        for(String job:List.of(first,second))
            member(f,get("/api/v1/jobs/"+job),null).andExpect(jsonPath("$.summary.verdict").value("cancelled"));
    }
}
