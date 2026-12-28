# 部署模板的增量复核

2026-12-27 · 0.1.1-alpha 第五阶段 · 开发起点 `ec16d359`，本次候选树 `58cb1b45` · 待集成验证

关联[部署、代理和传输](agent-deployment.md)及[增量验证说明](../../../../affected-verification.md)。本条仅补充下列七个配置路径的人工复核范围，其余路径仍按各自的准入规则处理。

| 入口 | 本项增加的精确文件名 | 必查内容 |
| --- | --- | --- |
| [Kubernetes](../../../../../deploy/k8s/README.md) | 仅该目录内的 `configmap.yaml`、`ingress.yaml`、`network-policy.yaml`、`service.yaml` | 关闭公开注册，公开来源、控制地址和 TLS 入口一致。Service 仅供集群内访问。控制器的命名空间与 Pod 条件必须同时满足，端口与实际容器一致。 |
| [执行代理](../../../../../deploy/runner-agent/README.md) | 仅该目录内的 `agent.env.example`、`bootstrap.yml`、`compose.yml` | 区分首次激活与常规启动，检查本机监听、TLS、健康探测、只读材料、独立数据卷、调度模式和停止等待。 |

仍须先核实原交付基线，运行同一基线的 `-AllAffected -Explain`，逐项复核后显式传入 `-ReviewedInfrastructure`。摘要继续绑定基线、待复核路径集合及每个文件的完整内容。配置被删、改名、改写、缺少内容摘要、混入未支持的部署文件或切换基线时，旧确认无效。开发增量和快速核查均不能借此放行。

原有冷备与恢复用例继续入选。七个路径分别追加 [部署定向用例](../../../../../scripts/tests/deployment-templates.test.mjs)。执行代理三份模板经人工确认后，还须运行 [Compose 检查](../../../../../scripts/lib/affected/runner-compose.mjs) 的常规和首次激活两个命令。每次将允许的模板复制到独立空目录，显式使用合成环境文件和隔离的 Docker 配置目录。两个命令均调用 `docker compose config --format json`，比对解析后的服务、端口、环境和挂载，遇到解析失败、错误激活范围或输出不完整即停止。禁止隐式引入项目的私有环境文件。

本轮仅完成候选代码的语法和差异检查。定向用例、真实 Compose 解析、同基线全增量与独立审核待主树复核。没有启动容器或集群。真实证书、网络策略执行、卷恢复、节点登记和停机行为另行验收。

集成版本以[逐文件独审和主树复核](infrastructure-review.md)为准。此前的七项新增模板继续有效。
