# 工作区和项目的 AI 外发策略

2026-12-20 · CI160 第五批 A07–A09，基线 `4e8f9390`。本说明覆盖在线业务调用、CLI 和桌面预览。验证进度见[本轮追踪](archives/2026-12-workbench/ci160-governance-ai/evidence.md)。

## 部署与启用

1. 部署支持本策略的控制端及客户端。控制端自动初始化策略、月用量和审计表。在线业务调用必须能访问相应控制端的策略接口，旧服务、断网和无权读取均会阻断。纯本地项目沿用个人配置。
2. 部署人员在控制端配置明确的 HTTPS 目标、协议、模型和固定估算单价。以下示例用环境变量配置一个企业网关。密钥由部署环境单独注入 `APITERN_AI_ROUTES_0_KEY`，切勿提交到工作区、项目或版本库。

   ```ini
   APITERN_AI_REQUIREGATEWAY=true
   APITERN_AI_ROUTES_0_ID=office
   APITERN_AI_ROUTES_0_BASEURL=https://ai.example.org/v1
   APITERN_AI_ROUTES_0_PROTOCOL=openai-chat-completions
   APITERN_AI_ROUTES_0_MODEL=office-small
   APITERN_AI_ROUTES_0_GATEWAY=true
   APITERN_AI_ROUTES_0_CENTS=4
   ```

   每个目标对应一个模型和协议。基址末尾不加斜线，不带用户信息、查询或片段。可用协议为 `openai-chat-completions`、`openai-responses` 和 `anthropic-messages`。控制端拼接固定操作路径。受管模型使用非流式调用，个人请求头和凭据不会转发给受管目标。回环 HTTP 开关仅供隔离测试，生产保持默认关闭。

3. 工作区管理者进入「AI 外发」，选停用、限定批准目标或仅企业网关，勾选目标、用途、可调用角色、是否允许明确选择正文，填写每月次数、费用上限和审计保留天数。可要求逐人批准。开启后留空将阻止所有人。成员退出再加入需重新批准。调整部署目标后需复核并保存批准关系。
4. 项目管理者从组织项目列表进入相应项目的 AI 外发页面，选择继承或收紧限制。保存时会核对工作区和项目版本。如有并发修改，先重新加载并核对。运行时同时检查两级策略，工作区收紧会立即限制项目。
5. 成员在桌面或 CLI 中配置与获准目标完全匹配的模型、协议和基址。个人连接测试是独立的配置操作，不能替代业务调用授权。先在桌面预览中确认资源、来源版本、正文与目标，可展开已脱敏内容，勾选排除字段后重新预览。CLI 对应选项为 `--show-content` 和可重复的 `--exclude-field`，执行外发需要 `--confirm-send`。

## 权限和审计边界

- 没有策略且未强制网关时，有编辑权限的成员沿用个人连接。开启强制网关后，无批准目标即拒绝。查看者须有工作区明确授权和读取相应历史的权限，限报告分析。允许分析不授予采用、保存或执行权限。禁用编辑者调用同样不改变其编辑权限。
- 桌面主进程和 CLI 绑定实际在线来源与登录会话。预览、每次发送和结果交付前核对授权。控制端在原子预留额度时再次核验，外发等待期间的撤权会阻止结果交付。已经发往供应商的内容无法撤回。更换会话、权限、策略、目标或内容后请重新预览。
- 受管调用按 UTC 自然月计量。每次获准发送前预留一次及目标配置的固定费用，含重试、结构修复和发送后失败。单次输入上限 2 MiB，输出上限 4 MiB。估算费用以人民币分计，实际结算以供应商账单为准。工作区统计跨项目总量，项目统计本项目用量，超出任一上限均拒绝。
- 管理台显示最近 100 条有效审计事件，可按成员 ID 筛选。记录时间、项目、成员、用途、目标标识、结果、字节与费用，不存提示词、正文、响应和凭据。保留期可设 1 至 365 天，按生效策略中的最短期限执行。缩短期限会作用于既有记录，延长不会恢复过期事件。过期记录查询时即不可见，定期清理。个人直连没有控制端用量统计。

## 限制外部访问

需强制企业外发时，同时启用网关约束及网络出口控制。客户端只允许访问经批准的控制端，控制端出口按网关域名和实际目的网段限制，并在网关落实数据检查和限流。客户端确认、预览和结构校验无法识别自由文本中的所有秘密，也无法约束任意第三方客户端、手工导出或其他程序。部署管理员负责 DNS、证书和路由配置，避免向内部管理地址发出请求。

设计采用 [OWASP 逐请求授权建议](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html)、[SSRF 目的地约束](https://cheatsheetseries.owasp.org/cheatsheets/Server_Side_Request_Forgery_Prevention_Cheat_Sheet.html)及[日志数据最小化原则](https://cheatsheetseries.owasp.org/cheatsheets/Logging_Cheat_Sheet.html)。控制端明确[禁用 HTTP 重定向](https://docs.oracle.com/en/java/javase/21/docs/api/java.net.http/java/net/http/HttpClient.Redirect.html)。
