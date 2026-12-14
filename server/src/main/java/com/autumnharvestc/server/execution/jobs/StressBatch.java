package com.autumnharvestc.server.execution.jobs;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.node.ObjectNode;
import java.util.*;
import static com.autumnharvestc.server.execution.jobs.JobService.bad;

/** Partitions of one immutable input, never an arbitrary bulk job endpoint. */
final class StressBatch {
    private StressBatch() {}

    static void validate(List<JobDtos.Submit> parts, Map<String,Object> policy) {
        if (parts.size() < 2 || parts.size() > 8) bad("多机压测需要 2 到 8 个代理");
        var first = parts.getFirst();
        if (!StressResourceReservations.isStress(first)) bad("多机压测只接受压测计划");
        var baseline = first.target().path("plan");
        validatePlan(baseline);
        var shared = common(baseline);
        Set<String> seen = new HashSet<>();
        for (int index = 0; index < parts.size(); index++) {
            var next = parts.get(index);
            var plan = next.target().path("plan");
            var tag = plan.path("partition");
            if (!StressResourceReservations.isStress(next) || !seen.add(next.agentId())
                || !tag.path("id").asText().equals(first.intentId()) || tag.path("count").asInt() != parts.size()
                || tag.path("index").asInt(-1) != index || !next.intentId().equals(index == 0 ? first.intentId() : first.intentId()+"-"+index)
                || !first.snapshotId().equals(next.snapshotId()) || !Objects.equals(first.environmentId(),next.environmentId())
                || !Objects.equals(first.materials(),next.materials()) || !Objects.equals(first.network(),next.network())
                || !first.runConfig().equals(next.runConfig()) || next.runConfig().stress() == null || next.runConfig().stress().has("trial")
                || next.runConfig().stress().path("confirmedTargetOrigins").isEmpty()
                || !"constant-vus".equals(plan.path("load").path("kind").asText())
                || plan.path("load").path("vus").asLong() > plan.path("maxVus").asLong(1)
                || !shared.equals(common(plan)))
                bad("多机压测分片的快照、目标、授权或分配不一致");
        }

        long users = total(parts, "/load/vus");
        long capacity = total(parts, "/maxVus");
        long concurrency = total(parts, "/maxRequestConcurrency");
        long rate = total(parts, "/maxRps");
        if (baseline.path("termination").has("maxIterations")) total(parts, "/termination/maxIterations");
        if (users > capacity || capacity > JobService.number(policy,"maxStressVus")
            || concurrency > JobService.number(policy,"maxStressRequestConcurrency")
            || rate > ((Number)policy.get("maxStressRps")).doubleValue())
            bad("压测分片合计超过项目上限");
    }

    /** Match partitionStress: every shard receives the quotient, then the lowest indexes receive the remainder. */
    private static long total(List<JobDtos.Submit> parts, String pointer) {
        long[] values = new long[parts.size()];
        long sum = 0;
        for (int i = 0; i < values.length; i++) {
            JsonNode node = parts.get(i).target().path("plan").at(pointer);
            if (node.isMissingNode() && pointer.equals("/maxVus")) values[i] = 1;
            else {
                if (!node.isNumber() || !node.canConvertToExactIntegral() || !node.canConvertToLong())
                    bad("多机压测分片额度必须是整数");
                values[i] = node.longValue();
            }
            if (values[i] < 1 || values[i] > StressPlanValidation.MAX_SAFE_INTEGER - sum)
                bad("多机压测分片额度或合计超出安全整数范围");
            sum += values[i];
        }
        for (int i = 0; i < values.length; i++) {
            if (values[i] != sum / values.length + (i < sum % values.length ? 1 : 0))
                bad("多机压测必须按分片索引均分负载、并发、请求速率和迭代次数");
        }
        return sum;
    }

    /** Check the baseline before deriving common fields and verifying distribution. */
    private static void validatePlan(JsonNode plan) {
        StressPlanValidation.validate(plan);
        var lifecycle = plan.path("lifecycle");
        var end = plan.path("termination");
        if (lifecycle.has("setup") || lifecycle.has("teardown") || plan.has("stopPolicy")
            || plan.path("thresholds").has("minRps") || (!end.has("durationMs") && !end.has("maxIterations")))
            bad("多机压测需要结束条件，且不支持全局准备或收尾、自动停发和最低请求速率阈值");
    }

    private static JsonNode common(JsonNode input) {
        ObjectNode plan = input.deepCopy();
        plan.remove(List.of("partition","maxVus","maxRequestConcurrency","maxRps","load"));
        if (plan.path("termination") instanceof ObjectNode end && end.has("maxIterations")) end.put("maxIterations",1);
        return plan;
    }
}
