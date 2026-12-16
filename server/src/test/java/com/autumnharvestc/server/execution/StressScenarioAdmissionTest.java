package com.autumnharvestc.server.execution;

import com.autumnharvestc.server.execution.jobs.JobDtos;
import com.fasterxml.jackson.databind.node.ObjectNode;
import org.junit.jupiter.api.Test;
import org.springframework.test.web.servlet.ResultActions;
import java.util.List;
import java.util.Map;
import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.*;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.*;

class StressScenarioAdmissionTest extends StressJobsFixture {
    private ObjectNode request(F f, int count, boolean trial) {
        ObjectNode request = json.valueToTree(stress(f, java.util.UUID.randomUUID().toString()));
        var plan = (ObjectNode) request.at("/target/plan");
        int vus = trial ? 1 : count;
        plan.put("maxVus", vus).putObject("load").put("kind", "constant-vus").put("vus", vus);
        var end = plan.putObject("termination");
        if (trial) end.put("maxIterations", count);
        else end.put("durationMs", 1000 + (count - 1) * 100);
        var rows = plan.putArray("scenarios");
        for (int i = 0; i < count; i++) {
            var row = rows.addObject().put("name", "场景" + i).put("weight", 1);
            if (i == 0) row.set("target", plan.get("target").deepCopy());
            else row.putObject("target").put("kind", "workflow").put("workflowId", "flow-" + i);
            if (trial) continue;
            var schedule = row.putObject("schedule").put("maxVus", 1).put("delayMs", i * 100);
            schedule.putObject("termination").put("durationMs", 1000);
            if (i == 0) schedule.putObject("load").put("kind", "constant-vus").put("vus", 1);
            else schedule.putObject("load").put("kind", "constant-arrival").put("rate", 2.5);
        }
        var run = (ObjectNode) request.at("/runConfig/stress");
        if (trial) run.put("trial", true);
        int workers = Math.min(vus, 2);
        int processes = workers == 1 ? 1 : workers + 1;
        run.put("workerCount", workers);
        ((ObjectNode) request.at("/preparation/stressBinding/reservation"))
            .put("vus", vus).put("processes", processes).put("metricMemoryBytes", processes * 1048576);
        return request;
    }

    private ObjectNode keyPhases(F f, boolean trial) {
        var s = request(f, 2, false);
        var plan = (ObjectNode) s.at("/target/plan");
        plan.putObject("termination");
        for (int i = 0; i < 2; i++) {
            var row = (ObjectNode) plan.path("scenarios").get(i);
            row.putObject("keyFlow").put("action", i == 0 ? "publish" : "consume").put("phase", i + 1).put("variable", "orderId");
            var schedule = (ObjectNode) row.path("schedule");
            schedule.put("delayMs", 0).putObject("load").put("kind", "constant-vus").put("vus", 1);
            schedule.putObject("termination").put("maxIterations", trial ? 1 : 50);
        }
        if (trial) {
            ((ObjectNode) s.at("/runConfig/stress")).put("trial", true).put("workerCount", 1);
            ((ObjectNode) s.at("/preparation/stressBinding/reservation")).put("processes", 1).put("metricMemoryBytes", 1048576);
        }
        return s;
    }

    @Test void admitsBoundedKeyPhasesAndRejectsBrokenBarriersAndUnboundedTrials() throws Exception {
        var f = configured();
        var badPhase = keyPhases(f, false);
        ((ObjectNode) badPhase.at("/target/plan/scenarios/1/keyFlow")).put("phase", 3);
        var overflow = keyPhases(f, false);
        ((ObjectNode) overflow.at("/target/plan/scenarios/0/schedule/termination")).put("maxIterations", 100001);
        var unsafe = keyPhases(f, true);
        ((ObjectNode) unsafe.at("/target/plan/scenarios/0/schedule/termination")).put("maxIterations", 2);
        for (var rejected : List.of(badPhase, overflow))
            member(f, post(f.url()+"/jobs"), rejected).andExpect(status().isBadRequest());
        member(f, post(f.url()+"/jobs"), unsafe).andExpect(status().isConflict());
        for (boolean trial : List.of(false, true)) {
            var job = body(member(f, post(f.url()+"/jobs"), keyPhases(f, trial)).andExpect(status().isCreated())).path("jobId").asLong();
            member(f, post("/api/v1/jobs/"+job+"/cancel"), null).andExpect(status().isOk());
        }
    }

    private ObjectNode projectWithPlan(ObjectNode plan) {
        return json.valueToTree(Map.of("id", UUID, "name", "下单", "globals", Map.of(),
            "collectionOrder", List.of(), "modelOrder", List.of(), "componentOrder", List.of(),
            "stressPlans", List.of(Map.of("formatVersion", 1, "id", "checkout", "name", "下单", "updatedAt", 0, "plan", plan))));
    }

    private ResultActions savePlanProject(F f, ObjectNode project) throws Exception {
        return member(f, put(f.url()+"/assets"), Map.of("format", "contract-files-v1", "contractProjectId", UUID,
            "expectedVersion", "1", "changes", List.of(Map.of("path", "project.yaml", "content", json.writeValueAsString(project))),
            "deletes", List.of()));
    }

    @Test void rejectsUnresolvedWorkflowInSecondaryScenarioWithoutChangingTheProject() throws Exception {
        var f = configured();
        var project = projectWithPlan((ObjectNode) request(f, 2, false).at("/target/plan"));
        var before = body(member(f, get(f.url()+"/assets"), null).andExpect(status().isOk()));
        savePlanProject(f, project).andExpect(status().isBadRequest()).andExpect(jsonPath("$.code").value("invalid_workflow"));
        var after = body(member(f, get(f.url()+"/assets"), null).andExpect(status().isOk()));
        assertThat(after.path("manifestHash")).isEqualTo(before.path("manifestHash"));
        assertThat(after.path("version").asText()).isEqualTo("1");
    }

    @Test void preservesIndependentPlanFromProjectSaveThroughClaimAndReservesItsFullCapacity() throws Exception {
        var f = configured();
        var s = request(f, 2, false);
        var plan = (ObjectNode) s.at("/target/plan");
        plan.putObject("stopPolicy").put("windowSeconds", 1).put("consecutiveWindows", 1)
            .put("minSamples", 1).put("maxDropRate", 0.2);
        var project = projectWithPlan(plan);
        var flow = project.putArray("workflows").addObject();
        flow.put("id", "flow-1").put("name", "等待订单确认").put("executionVersion", 2).put("status", "enabled");
        flow.putArray("nodes").addObject().put("id", "wait").put("kind", "delay").put("delayMs", 20);
        flow.putArray("edges");
        savePlanProject(f, project).andExpect(status().isOk());
        var saved = body(member(f, get(f.url()+"/assets"), null).andExpect(status().isOk()));
        var storedProject = json.readTree(saved.at("/files/0/content").asText());
        var restored = storedProject.at("/stressPlans/0/plan");
        assertThat(restored).isEqualTo(plan);
        assertThat(restored.at("/scenarios/1/target/workflowId")).isEqualTo(storedProject.at("/workflows/0/id"));
        var snapshot = body(member(f, post(f.url()+"/execution-snapshots"), Map.of("expectedVersion", "2"))
            .andExpect(status().isCreated()));
        s.set("snapshotId", snapshot.get("snapshotId"));
        ((ObjectNode) s.path("preparation")).set("manifestHash", saved.get("manifestHash"));
        ((ObjectNode) s.path("target")).set("plan", restored);
        var job = body(member(f, post(f.url()+"/jobs"), s).andExpect(status().isCreated())).path("jobId").asLong();
        stressRuntime(f, "stress-session", "1");
        var batch = body(agent(f, post("/api/v1/runner/heartbeat"), new JobDtos.Exchange("stress-session","1",2L,0L,List.of()))
            .andExpect(status().isOk()));
        assertThat(batch.at("/deliveries/0/task/target/plan")).isEqualTo(plan);
        assertThat(jdbc.queryForObject("SELECT vus FROM execution_stress_reservations WHERE job_id=?", Long.class, job)).isEqualTo(2);
        wire("stress-independent", Map.of("task", batch.at("/deliveries/0/task"), "inputs", jobRepo.inputs(job), "submission", s));
        member(f, post("/api/v1/jobs/"+job+"/cancel"), null).andExpect(status().isOk());
        var released = message(String.valueOf(job), "cancel-confirmed", "independent-cancel");
        released.putAll(Map.of("finishedAt", "2030-01-01T00:00:00Z", "executionReleased", true, "evidenceComplete", false));
        send(f, released).andExpect(status().isOk());
        assertThat(jdbc.queryForObject("SELECT COUNT(*) FROM execution_stress_reservations WHERE job_id=?", Long.class, job)).isZero();
    }

    @Test void admitsSingleAndSixteenRowsAndUsesStageDurationsOrCountOnlyBudgets() throws Exception {
        var f = configured();
        var one = request(f, 1, false);
        var plan = (ObjectNode) one.at("/target/plan");
        plan.remove("termination");
        ((ObjectNode) plan.at("/scenarios/0/schedule")).putObject("termination").put("maxIterations", 3);
        member(f, post(f.url()+"/jobs"), one).andExpect(status().isCreated());
        var many = request(f, 16, false);
        var last = (ObjectNode) many.at("/target/plan/scenarios/15/schedule");
        last.putObject("termination");
        last.putObject("load").put("kind", "stages").put("executor", "vus").put("startTarget", 0)
            .putArray("stages").addObject().put("id", "ramp").put("durationMs", 1000).put("target", 1);
        member(f, post(f.url()+"/jobs"), many).andExpect(status().isCreated());
    }

    @Test void preservesLegacyWeightsAndComparesWorkflowInputsByValue() throws Exception {
        var f = configured();
        var s = request(f, 2, false);
        var plan = (ObjectNode) s.at("/target/plan");
        for (var row : plan.path("scenarios")) ((ObjectNode) row).remove("schedule");
        var first = (ObjectNode) plan.at("/scenarios/0");
        first.put("weight", 3).putObject("target").put("kind", "workflow").put("workflowId", "flow-0")
            .putObject("inputs").put("amount", 1).put("currency", "CNY");
        var inputs = plan.putObject("target").put("kind", "workflow").put("workflowId", "flow-0")
            .putObject("inputs").put("currency", "CNY").put("amount", 2);
        member(f, post(f.url()+"/jobs"), s).andExpect(status().isBadRequest());
        inputs.put("amount", 1.0);
        var job = body(member(f, post(f.url()+"/jobs"), s).andExpect(status().isCreated())).path("jobId").asLong();
        assertThat(jobRepo.require(job, false).task().at("/target/plan/scenarios/0/weight").asInt()).isEqualTo(3);
    }

    @Test void rejectsAmbiguousIndependentSchedulesAndUnderstatedBudgetsBeforeQueueing() throws Exception {
        var f = configured();
        for (String mutation : List.of("missing-first", "missing-second", "weight", "capacity", "aggregate-load",
                "no-end", "duration", "count", "delay", "target-vus", "no-arrival-end", "slot-overflow", "sum-overflow",
                "policy", "mapping", "legacy", "duplicate-name", "whitespace", "duplicate-target", "wrong-primary", "partition")) {
            var s = request(f, 2, false);
            var plan = (ObjectNode) s.at("/target/plan");
            var first = (ObjectNode) plan.at("/scenarios/0");
            var second = (ObjectNode) plan.at("/scenarios/1");
            var a = (ObjectNode) first.path("schedule");
            var b = (ObjectNode) second.path("schedule");
            switch (mutation) {
                case "missing-first" -> first.remove("schedule");
                case "missing-second" -> second.remove("schedule");
                case "weight" -> second.put("weight", 2);
                case "capacity" -> b.put("maxVus", 2);
                case "aggregate-load" -> ((ObjectNode) plan.path("load")).put("vus", 1);
                case "no-end" -> { a.putObject("termination"); plan.remove("termination"); }
                case "duration" -> plan.putObject("termination").put("durationMs", 1000);
                case "count" -> ((ObjectNode) plan.path("termination")).put("maxIterations", 5);
                case "delay" -> b.put("delayMs", 604800000);
                case "target-vus" -> ((ObjectNode) a.path("load")).put("vus", 2);
                case "no-arrival-end" -> { b.putObject("termination").put("maxIterations", 2); plan.remove("termination"); }
                case "slot-overflow" -> ((ObjectNode) b.path("load")).put("rate", 1e20);
                case "sum-overflow" -> ((ObjectNode) a.path("termination")).put("maxIterations", 9_007_199_254_740_990L);
                case "policy" -> {
                    b.putObject("load").put("kind", "constant-vus").put("vus", 1);
                    plan.putObject("stopPolicy").put("windowSeconds", 1).put("consecutiveWindows", 1)
                        .put("minSamples", 1).put("maxDropRate", 0);
                }
                case "mapping" -> plan.putObject("lifecycle").putObject("setup").put("workflowId", "init")
                    .putObject("outputs").put("user", "uid");
                case "legacy" -> plan.put("dataPolicy", "vu-round-robin");
                case "duplicate-name" -> second.put("name", "场景0");
                case "whitespace" -> first.put("name", "\u00a0场景0");
                case "duplicate-target" -> second.set("target", first.get("target"));
                case "wrong-primary" -> plan.set("target", second.get("target"));
                case "partition" -> plan.putObject("partition").put("id", UUID).put("index", 0).put("count", 2);
            }
            var response = member(f, post(f.url()+"/jobs"), s).andReturn().getResponse();
            assertThat(response.getStatus()).as(mutation).isEqualTo(400);
        }
        member(f, get(f.url()+"/jobs"), null).andExpect(jsonPath("$.length()").value(0));
    }

    @Test void rejectsConflictingOrImpossibleStages() throws Exception {
        var f = configured();
        for (String mutation : List.of("duration", "fractional", "over-vus", "zero", "repeated", "overflow")) {
            var s = request(f, 1, false);
            var row = (ObjectNode) s.at("/target/plan/scenarios/0/schedule");
            if (!mutation.equals("duration")) row.putObject("termination");
            var load = row.putObject("load").put("kind", "stages").put("executor", "vus").put("startTarget", 0);
            var stages = load.putArray("stages");
            var a = stages.addObject().put("id", "a").put("durationMs", 500).put("target", 1);
            var b = stages.addObject().put("id", "b").put("durationMs", 500).put("target", 0);
            switch (mutation) {
                case "fractional" -> a.put("target", 0.5);
                case "over-vus" -> load.put("startTarget", 2);
                case "zero" -> a.put("target", 0);
                case "repeated" -> b.put("id", "a");
                case "overflow" -> load.put("executor", "arrival").put("startTarget", 1e20);
            }
            var response = member(f, post(f.url()+"/jobs"), s).andReturn().getResponse();
            assertThat(response.getStatus()).as(mutation).isEqualTo(400);
        }
    }

    @Test void acceptsOnlyDistinctEqualWeightTrialSelectionsWithExactlyOneIterationPerRow() throws Exception {
        var f = configured();
        for (String mutation : List.of("one-weighted", "too-many", "duplicate", "wrong-primary", "weight", "extra",
                "short", "warmup", "grace", "workers", "duration", "schedule")) {
            int count = mutation.equals("one-weighted") ? 1 : mutation.equals("too-many") ? 17 : 2;
            var s = request(f, count, true);
            var plan = (ObjectNode) s.at("/target/plan");
            var second = plan.at("/scenarios/1");
            int expected = switch (mutation) {
                case "one-weighted", "too-many", "duplicate", "wrong-primary" -> 400;
                default -> 409;
            };
            switch (mutation) {
                case "duplicate" -> ((ObjectNode) second).set("target", plan.get("target"));
                case "wrong-primary" -> plan.set("target", second.path("target"));
                case "weight" -> ((ObjectNode) second).put("weight", 2);
                case "extra" -> plan.putObject("termination").put("maxIterations", 3);
                case "short" -> plan.putObject("termination").put("maxIterations", 1);
                case "warmup" -> plan.put("warmupMs", 1);
                case "grace" -> plan.put("gracefulStopMs", 0);
                case "workers" -> ((ObjectNode) s.at("/runConfig/stress")).put("workerCount", 2);
                case "duration" -> ((ObjectNode) plan.get("termination")).put("durationMs", 1000);
                case "schedule" -> ((ObjectNode) second).set("schedule", request(f, 1, false).at("/target/plan/scenarios/0/schedule"));
            }
            var response = member(f, post(f.url()+"/jobs"), s).andReturn().getResponse();
            assertThat(response.getStatus()).as(mutation).isEqualTo(expected);
        }
        member(f, get(f.url()+"/jobs"), null).andExpect(jsonPath("$.length()").value(0));
        for (int count : List.of(2, 16)) {
            var s = request(f, count, true);
            var job = body(member(f, post(f.url()+"/jobs"), s).andExpect(status().isCreated())
                .andExpect(jsonPath("$.stressTrial").value(true))).path("jobId").asLong();
            var fixed = jobRepo.require(job, false).task().path("target").path("plan");
            assertThat(fixed.at("/termination/maxIterations").asInt()).isEqualTo(count);
            assertThat(fixed.path("scenarios")).hasSize(count);
            wire("stress-trial-"+count, s);
        }
    }
}
