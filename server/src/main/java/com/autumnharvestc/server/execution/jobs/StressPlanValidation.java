package com.autumnharvestc.server.execution.jobs;

import com.fasterxml.jackson.databind.JsonNode;
import java.util.HashSet;
import java.util.List;
import java.util.regex.Pattern;
import static com.autumnharvestc.server.execution.jobs.JobService.bad;

/** Cross-field rules of Core's StressPlanSchema, after the generated wire schema.
 * Dataset contents and workflow compilation stay with Core. */
final class StressPlanValidation {
    static final long MAX_SAFE_INTEGER = 9_007_199_254_740_991L;
    private static final long MAX_DURATION_MS = 604_800_000L;
    private static final long NO_DURATION = -1;
    // String.prototype.trim also covers non-breaking spaces and the byte order mark.
    private static final Pattern UNTRIMMED = Pattern.compile("^[\\s\\p{Z}\\uFEFF]|[\\s\\p{Z}\\uFEFF]$");

    private StressPlanValidation() {}

    static void validate(JsonNode plan) {
        var scenarios = plan.path("scenarios");
        var target = plan.path("target");
        boolean hasCase = isCase(target);
        boolean independent = false, phased = false;
        if (plan.has("scenarios")) {
            var lifecycle = plan.path("lifecycle");
            if (plan.has("dataPolicy") || !lifecycle.at("/setup/outputs").isEmpty() || !lifecycle.at("/vuSetup/outputs").isEmpty())
                bad("场景列表不支持旧数据策略或准备输出映射");
            if (!target.equals(StressPlanValidation::compareValue, scenarios.at("/0/target")))
                bad("首个场景必须与计划主目标一致");
            var names = new HashSet<String>();
            var identities = new HashSet<List<String>>();
            for (var row : scenarios) {
                String name = row.path("name").asText();
                var item = row.path("target");
                var identity = isCase(item) ? List.of(item.path("collectionId").asText(), item.path("apiId").asText(), item.path("caseId").asText())
                    : List.of(item.path("workflowId").asText());
                if (name.length() > 80 || UNTRIMMED.matcher(name).find() || !names.add(name) || !identities.add(identity))
                    bad("场景名称最多 80 个字符且首尾不能留空，名称和目标均不能重复");
                hasCase |= isCase(item);
                independent |= row.has("schedule");
                phased |= row.has("keyFlow");
            }
            if (!independent && scenarios.size() < 2) bad("权重分配至少需要两个场景");
        } else if (plan.has("dataPolicy") && !(hasCase ? "vu-round-robin" : "node-selection").equals(plan.path("dataPolicy").asText())) {
            bad("数据策略与目标不匹配");
        }
        if (plan.has("dataAllocation") && (plan.has("dataPolicy") || !hasCase))
            bad("数据分配需要直接用例目标，且不能与旧数据策略同时使用");

        if (phased) validatePhases(plan, independent);
        boolean hasArrival = independent ? validateIndependent(plan, phased) : validateLoad(plan).arrival();
        var policy = plan.path("stopPolicy");
        if (plan.has("stopPolicy") && !policy.has("maxFailureRate") && !policy.has("maxP95Ms")
            && !policy.has("maxDropRate") && !policy.has("maxCpuPercent"))
            bad("请选择至少一项自动停发条件");
        if (policy.has("maxDropRate") && !hasArrival) bad("迭代丢弃率仅适用于到达率负载");
    }

    private static boolean isCase(JsonNode target) {
        return "case".equals(target.path("kind").asText());
    }

    private static int compareValue(JsonNode a, JsonNode b) {
        // Numeric workflow inputs such as 1 and 1.0 are one JSON value for Core.
        if (a.isNumber() && b.isNumber()) return a.decimalValue().compareTo(b.decimalValue());
        return a.equals(b) ? 0 : 1;
    }

    private static void validatePhases(JsonNode plan, boolean independent) {
        if (!independent || plan.path("warmupMs").asLong() != 0 || plan.has("dataAllocation"))
            bad("分阶段压测需要独立负载，不支持预热和静态数据分配");
        int previous = 0, index = 0;
        long capacity = 0;
        var rows = plan.path("scenarios");
        for (var row : rows) {
            var flow = row.path("keyFlow");
            int phase = flow.path("phase").asInt();
            String action = flow.path("action").asText(), variable = flow.path("variable").asText();
            if (phase < 1 || phase < previous || phase > previous + 1 || !variable.matches("[A-Za-z_][A-Za-z0-9_]{0,63}")
                || List.of("constructor", "__proto__", "prototype").contains(variable))
                bad("阶段必须从 1 连续递增，请检查 Key 变量名");
            if (phase == 1) {
                long limit = row.at("/schedule/termination/maxIterations").asLong();
                if (!"publish".equals(action) || limit < 1 || limit > 100000) bad("首阶段必须创建 Key 并限制迭代次数");
                capacity += limit;
            } else if (!"borrow".equals(action) && !("consume".equals(action) && index == rows.size() - 1 && phase != previous))
                bad("后续阶段只能借用 Key，删除需独占最后一个阶段");
            previous = phase;
            index++;
        }
        if (previous < 2 || capacity > 100000) bad("请配置后续阶段，创建总次数不能超过 100000");
    }

    private static boolean validateIndependent(JsonNode plan, boolean phased) {
        if (plan.has("partition")) bad("独立负载仅支持单台执行位置");
        long capacity = 0, latest = 0, slots = 0;
        boolean arrival = false;
        for (var row : plan.path("scenarios")) {
            if (!row.has("schedule") || row.path("weight").asInt() != 1)
                bad("独立负载要求每个场景分别设置负载，且权重均为 1");
            var schedule = row.path("schedule");
            var budget = validateLoad(schedule);
            capacity += schedule.path("maxVus").asLong();
            slots += budget.slots();
            if (slots > MAX_SAFE_INTEGER) bad("场景合计迭代数超出安全整数范围");
            arrival |= budget.arrival();
            if (budget.durationMs() == NO_DURATION) latest = NO_DURATION;
            else {
                long end = schedule.path("delayMs").asLong() + budget.durationMs();
                if (end > MAX_DURATION_MS) bad("场景延迟与持续时间之和不能超过七天");
                if (latest != NO_DURATION) latest = Math.max(latest, end);
            }
        }
        if (capacity != plan.path("maxVus").asLong(1) || !"constant-vus".equals(plan.at("/load/kind").asText())
            || plan.at("/load/vus").asLong() != capacity)
            bad("计划虚拟用户容量必须等于全部场景容量之和");
        var end = plan.path("termination");
        if (end.has("maxIterations") || end.path("durationMs").asLong(NO_DURATION) != (phased ? NO_DURATION : latest))
            bad("独立负载不能设置总迭代次数，计划时长必须与最晚结束时间一致，含仅按次数结束的场景时须省略时长");
        return arrival;
    }

    private record Budget(long durationMs, long slots, boolean arrival) {}

    private static Budget validateLoad(JsonNode schedule) {
        var load = schedule.path("load");
        var end = schedule.path("termination");
        long maxVus = schedule.path("maxVus").asLong(1);
        long duration = end.path("durationMs").asLong(NO_DURATION);
        double slots = 0;
        boolean arrival;
        switch (load.path("kind").asText()) {
            case "constant-vus" -> {
                arrival = false;
                if (duration == NO_DURATION && !end.has("maxIterations")) bad("固定虚拟用户负载需要持续时间或迭代次数");
                if (load.path("vus").asLong() > maxVus) bad("虚拟用户目标超过容量");
            }
            case "constant-arrival" -> {
                arrival = true;
                if (duration == NO_DURATION) bad("恒定到达率负载需要持续时间");
                slots = load.path("rate").asDouble() * (duration / 1000.0);
            }
            case "stages" -> {
                if (duration != NO_DURATION) bad("多阶段负载只能按阶段设置持续时间");
                duration = 0;
                arrival = "arrival".equals(load.path("executor").asText());
                double previous = load.path("startTarget").asDouble();
                double peak = previous;
                var ids = new HashSet<String>();
                for (var stage : load.path("stages")) {
                    if (!ids.add(stage.path("id").asText())) bad("阶段标识不能重复");
                    long span = stage.path("durationMs").asLong();
                    double target = stage.path("target").asDouble();
                    duration += span;
                    if (arrival) slots += (previous / 2 + target / 2) * (span / 1000.0);
                    else if (previous != Math.floor(previous) || target != Math.floor(target) || Math.max(previous, target) > maxVus)
                        bad("各阶段虚拟用户目标必须是容量以内的整数");
                    peak = Math.max(peak, target);
                    previous = target;
                }
                if (peak == 0 || duration > MAX_DURATION_MS) bad("阶段负载不能全为零，且总时长不能超过七天");
            }
            default -> throw new IllegalArgumentException("Invalid stress load after wire validation");
        }
        if (!Double.isFinite(slots) || slots > MAX_SAFE_INTEGER) bad("到达率计划迭代数超出安全整数范围");
        return new Budget(duration, end.path("maxIterations").asLong((long) Math.ceil(slots)), arrival);
    }
}
