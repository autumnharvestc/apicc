# 身份管理与目录同步

2026-12-21 冻结清单基线 `0dcfdcc4`，在已归档的 `7fd92339` 上实施。按 [需求](requirements.md) 和 [逐入口记录](evidence.md) 补齐原有单身份源、人工激活和单进程限制。同名账号不作为跨目录合并依据。

## IDP-7、IDP-8 与 EXT-13

所有副本必须使用同一元数据库、同一公开地址和相同的受信来源配置。控制端不自行信任来路不明的代理转发头。反向代理部署应在受信边界还原真实客户端地址。否则所有走同一代理的请求会共享来源配额。

- 认证前在独立短事务中登记一次尝试。同一账号一分钟内最多 5 次，同一来源最多 60 次，全局同时最多保留 10000 条。账号和来源以摘要保存。认证成功仅释放本次占位。数据库不可用时拒绝请求，不能切回独立计数。
- 授权请求保留 5 分钟，桌面一次性票据保留 60 秒。用摘要索引、事务内加锁删除作为消费条件。无效的校验值也会消耗该票据，必须重新登录。短期关联数据含授权用临时校验材料，应限制数据库和备份访问。跨副本共享这份数据，不向浏览器或桌面回调传递服务端令牌。
- `SharedAuthenticationTest` 在同一数据库上轮换限速器、模拟重启和共享状态失效，验证票据过期与并发单次消费。`EnterpriseIdentityTest` 和 `IdentitySessionTest` 覆盖既有登录路径。定向共 11 项通过。实际部署演练另计。

协议核对以 [OAuth 2.0 安全最佳实践](https://www.rfc-editor.org/rfc/rfc9700.html#section-4.4) 的发行方混淆防护和 [PKCE](https://www.rfc-editor.org/rfc/rfc7636.html) 的校验要求为准。

首批版本 `4c0ed1e3`。按 `7fd92339` 复跑增量，报告 `141b38b6-633a-4eea-9c94-3aa8d2d33eeb` 的 12 条命令通过，未执行、失败和缺口均为空。

## IDP-5、IDP-6

原配置为 `default`，可用 `apicc.identity.label` 命名。额外身份源配置在 `apicc.identity.providers[n]` 下，分别提供 id、label、issuer、authorize-url、token-url、jwks-url、client-id、client-secret、acr、provision、mappings 和可选 logout-url。每个来源单独注册精确的回调路径 `/api/v1/auth/oidc/callback/{id}`，默认来源保持无后缀路径。额外来源不继承默认映射、认证强度或客户端凭据。管理台和桌面端从受信配置选源。账号与目录版本用发行方、主体联合定位。同名组不跨来源共享，冲突映射撤销该工作区的目录授权。已有本地账号仅在主动核验后绑定。应用退出仅注销本应用，当前身份源配置注销端点时才显示另行前往身份源的操作。

定向覆盖同一主体、同一邮箱及不同发行方登录，错误回调路径拒绝、同名组映射和原登录回归。跨副本操作见部署记录。

第二批过程验证。管理台选中 36 个文件 593 项通过。原环境 Node 24.21.0 不在产品的受控执行矩阵，且默认 Docker 主机名指向非本机地址，原增量已中止，不能计为通过。使用与 CI 一致的 Node 22.19.0 和 pnpm 11.21.0 对桌面身份框、执行与 IPC 三个文件的 132 项定向复验通过。跨批验收按原基线再跑增量。

## EXT-1、EXT-2

按 [RFC 7643](https://www.rfc-editor.org/rfc/rfc7643.html) 和 [RFC 7644](https://www.rfc-editor.org/rfc/rfc7644.html) 实施 SCIM 2.0 的 Users、Groups 资源子集。默认关闭。启用 `apicc.scim.enabled=true` 后，每个来源配置 `apicc.scim.clients.<来源标识>.actor` 为现有启用的平台管理员，另以密钥管理服务注入同前缀的 `token`。使用至少 40 个字符的独立随机凭据，严禁多源复用。此凭据只允许访问该源的 SCIM 路径。控制端也接受当前有效的平台管理员 Bearer 会话，浏览器 Cookie 不可直接调用。

- 基址为 `/api/v1/scim/v2/default`，其他来源将 default 换成配置的标识。支持 `application/scim+json`、集合查询、单个读取、创建、替换、局部修改、删除。列表支持 startIndex、count（最多 200）及 externalId、userName、displayName、id 的单条件 eq。修改、删除需携带最新 If-Match，未指定或旧版本分别拒绝为 428 和 412。
- 用户 externalId 必须等于该源不可变的 OIDC sub，组 externalId 也须稳定。成员 value 使用当前来源的 SCIM 用户 id，组 displayName 对照该来源的映射。禁用或删除撤销会话并复用离职交接。以相同 externalId 重建时复用用户 id，不解除本地人工停用。普通成员变更不改独立授予的角色。
- 本批仅覆盖上述核心属性和组成员，不支持任意过滤表达式、Bulk 和扩展属性。同一主体只选一个目录写入端，原管理同步接口继续可用。

## IDP-1 至 IDP-4

管理员可以继续人工签发短时码。启用邮件时配置 Spring `spring.mail.host`、端口、账号和密码，并配置 `apicc.identity.mail-from`。除 127.0.0.1 测试服务外要求 TLS，限制超时，发送失败不会向调用方显示 SMTP 原始错误。邮件激活时效 30 分钟，仅激活成功后才确认收件邮箱。设置受信管理台 `apicc.identity.public-origin` 后邮件也含仅放在 URL 片段中的链接。

自助找回限已验证邮箱的普通本地用户。入口统一接受请求，异步投递，邮件验证码 15 分钟内一次有效。成功改密撤销既有会话，普通找回保留原验证器。参见 [OWASP 密码恢复指南](https://cheatsheetseries.owasp.org/cheatsheets/Forgot_Password_Cheat_Sheet.html)。

验证器需在所有副本注入相同的 `apicc.identity.local-factor-key`，使用高熵密钥并安全备份，长度至少 32 个字符。已绑定用户不会因为缺少密钥自动退回免验证登录。新增和更换验证器需重新核验本地密码及已有因子，临时绑定限同一会话，5 分钟超时。使用 [RFC 6238](https://www.rfc-editor.org/rfc/rfc6238.html) 的六位动态码，30 秒步长，允许相邻步的时钟偏差，同一步只可成功一次。确认后所有设备重新登录。

丢失验证器时先通过交接与审批发起恢复，须另一名有效平台管理员批准。发起者再次验证密码及已启用的动态码，系统只投递至原已验证邮箱。收件人完成一次性改密后撤销旧因子和会话。审批拒绝、单管理员、紧急账号、受管身份及未绑定邮箱均不能走此路径。参见 [OWASP 多因素恢复建议](https://cheatsheetseries.owasp.org/cheatsheets/Multifactor_Authentication_Cheat_Sheet.html)。

### 定向及独立复核

- 管理台构建通过。桌面登录、主进程身份 2 个文件共 41 项通过。服务端五类 21 项通过，含 SCIM 条件写入、同源隔离、目录凭据限制、离职重入、人工停用、SMTP 失败、过期重放、换绑、双人审批拒绝与确认、已登录会话撤销。真实部署验证下列另计。
- 复核 `server/pom.xml` 新增 Spring Boot 邮件及 Apache Commons Codec，由现有 Spring Boot BOM 管理。前者提供邮件发送，后者用于验证器密钥的 Base32 表示。未变更管理员引导、会话超时、认证默认开关、数据库驱动。未配置 SMTP 不开放邮件入口。增量规则已补充 SCIM、验证器和账号恢复路径。

桌面 vue-tsc 通过。固定基线 `7fd92339` 的 `-Quick` 被 POM 审查规则拦截（`534f8947-151f-42ce-9e22-787fa657919a`，实际执行 0），不可视为通过。手工核对该配置后，`-AllAffected -Explain -ReviewedInfrastructure` 已识别全部受影响路径。跨批验证由集成树统一执行，按其最终摘要和报告记录结论。
