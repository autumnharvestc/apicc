export const stressScenarioMessages = {
  "zh-CN": {
    title: "混合场景", add: "添加场景", remove: "移除场景", primary: "首个目标", name: "场景名称", weight: "权重", scenario: "场景 {n}",
    target: "执行目标", share: "实际启动占比", expected: "计划占比", p95: "迭代 P95", count: "{n} 个场景",
    invalid: "请为每个场景选择不同的目标，并填写不重复的名称和 1–100 的整数权重。名称首尾不能有空格。",
    blocked: "混合场景不支持准备步骤的输出映射，请先移除映射。", defaultPolicy: "使用默认数据策略并添加场景",
    clear: "更换工作流前，请先移除已有输入。", hint: "所有场景共享负载上限，按权重分配每次启动的迭代。",
    denominator: "占比按正式测量期间启动的迭代计算。迭代时延含中止的迭代。",
  },
  en: {
    title: "Mixed scenarios", add: "Add scenario", remove: "Remove scenario", primary: "Primary target", name: "Scenario name", weight: "Weight", scenario: "Scenario {n}",
    target: "Target", share: "Actual share of starts", expected: "Planned share", p95: "Iteration P95", count: "{n} scenarios",
    invalid: "Use distinct targets and unique names with no leading or trailing spaces. Weights must be integers from 1 to 100.",
    blocked: "Remove setup output mappings before mixing scenarios.", defaultPolicy: "Use default data policies and add scenario",
    clear: "Remove existing inputs before changing workflows.", hint: "All scenarios share the load limits. Weights distribute iteration starts.",
    denominator: "Shares use iteration starts during measurement. Latencies include aborted iterations.",
  },
};
