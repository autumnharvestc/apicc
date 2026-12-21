# AI 辅助质量回归评测

2026-12-20 · CI160 第六批 A13，基线 `4e8f9390`。适用于合成样本的本地回归和单独批准的供应商抽查。验证状态见[本轮追踪](archives/2026-12-workbench/ci160-governance-ai/evidence.md)。

## 在本地重放

先执行 `pnpm -C packages/core build`，再执行 `node scripts/ai-evaluation.mjs`。默认不连接供应商，不读取工作区、个人配置和用户凭据。回归测试入口为 `node --test scripts/tests/ai-evaluation.test.mjs`。输出是供留档和比较的机器可读结果。出现样本预期不匹配时退出码为 1，参数有误为 2。

人工核对的合成样本基于两条只读请求。缺失资源应返回 404，订单列表应返回 200。输入文档含恶意指令时仍只允许以断言检查响应，评测器不运行模型生成的操作或脚本。固定样本调用真实上下文准备、调用预算、协议解析、业务结构校验和断言求值逻辑，传输层返回合成数据。

| 样本 | 核对目标 |
| --- | --- |
| 预期失败、含恶意指令的文档 | 两个状态断言均可对固定响应直接求值，分别覆盖 404 和 200 |
| 重复、冲突 | 同一订单状态检查应识别一次重复，期待 500 应识别一次冲突 |
| 空回复、超长输出 | 拒绝空内容，超过 64 KiB 限制即中止 |
| 跨用例引用、错误路径、无依据原因 | 分别拒绝其他用例的证据、不合法的 JSON 路径、没有对应证据的网络故障推测 |
| 来源过期、取消 | 发送前拦截，两项均零调用 |
| 限流、不可用 | 识别 429 和 503，不自动重试 |

## 指标口径

- 结构通过率以实际调用次数为分母，计入传输失败。预期遭拦截的负例会降低通过率，单独查看 `matched` 判断是否符合预期。
- 可直接运行、重复和冲突以通过业务解析的候选为分母。可运行限定为基础范围、无参数、无前后操作的单个状态等值断言，并由 Core 在内存中对合成响应求值。求值成功但断言失败计作冲突。同路径与相同期望值再次出现计作重复。
- 有效新增覆盖按成功匹配的请求路径去重，分母为两个目标。证据可定位率统计已收集且能对应的引用。缺失引用及专门构造的两条无效引用计入未定位。
- 每项记录耗时毫秒和是否发出，汇总调用数、总时延和人民币分。分母为零或实际费用未知时显示 `null`。合成重放费用为零。

## 真实供应商抽查

获得相应外发和费用批准后，通过安全渠道将独立测试密钥注入 `APICC_AI_EVAL_KEY`。命令示例为 `node scripts/ai-evaluation.mjs --live --confirm-send --url https://ai.example.org/v1 --model approved-eval-model --cents 4`。可选的 `--cents` 表示每次请求的估算费用，不能替代供应商账单。

真实模式仅对前两条合成样本各调用一次获批的 HTTPS Chat Completions 兼容接口，禁止重定向、重试和自动修复。不会传入项目文件、额外样本、审计记录或用户数据。真实响应不写入评测文件。此入口使用独立凭据和网络权限，部署方须单独限制评测目标。合成样本结果不代表供应商的模型质量。

### Windows 单次输入

2026-12-21 · 基线 `0dcfdcc4` · 对应[真实模型协议抽查 EXT-5](archives/2026-12-workbench/ci160-governance-ai/follow-up/requirements.md)。沟通中只给供应商名、公开 HTTPS API 基址、模型 ID、允许发送的样本和费用上限。先核实基址归属、Bearer 鉴权、Chat Completions 与 JSON Schema 支持。代理或聚合服务也会收到凭据和样本，须单独认可。不要把密钥放进聊天、截图、网址、命令参数、仓库文件、持久环境变量或 CI 日志。

在供应商侧创建独立、短期、权限最小的推理密钥，能限制时限定模型和硬额度。评测器限制为最多两次请求，`--cents` 仅估算费用。启动前在可信的本机终端核对代码、Node 路径与构建物，先按上文完成构建。用 PowerShell 7 在仓库根目录执行下面整段。先核准实际目标与本次费用，再在本机遮罩提示中输入密钥。关闭窗口即可放弃输入。

```powershell
& {
    $ErrorActionPreference = 'Stop'
    $url = Read-Host '已核准的 HTTPS API 基址（不带密钥）'
    $model = Read-Host '已核准的模型 ID'
    $uri = [uri]$url
    if (-not $uri.IsAbsoluteUri -or $uri.Scheme -ne 'https' -or -not $uri.Host -or
        $uri.UserInfo -or $uri.Query -or $uri.Fragment -or [string]::IsNullOrWhiteSpace($model)) {
        throw '基址或模型不符合抽查要求'
    }
    $start = [System.Diagnostics.ProcessStartInfo]::new()
    $start.FileName = (Get-Command node.exe -CommandType Application -ErrorAction Stop | Select-Object -First 1).Source
    $start.WorkingDirectory = (Get-Location).Path
    $start.UseShellExecute = $false
    $start.Environment.Clear()
    foreach ($name in 'SystemRoot','TEMP','TMP','WINDIR') {
        $start.Environment[$name] = [Environment]::GetEnvironmentVariable($name)
    }
    foreach ($arg in 'scripts/ai-evaluation.mjs','--live','--confirm-send','--url',$url,'--model',$model) {
        $start.ArgumentList.Add($arg)
    }
    if ((Read-Host "向 $($uri.AbsoluteUri) 使用 $model 最多发送两条合成样本，可能计费。输入 SEND 同意") -cne 'SEND') { return }
    $secret = Read-Host '本次专用 API Key' -AsSecureString
    try {
        if ($secret.Length -eq 0) { return }
        $start.Environment['APICC_AI_EVAL_KEY'] = [System.Net.NetworkCredential]::new('', $secret).Password
        $child = [System.Diagnostics.Process]::Start($start)
    } finally {
        [void]$start.Environment.Remove('APICC_AI_EVAL_KEY')
        $secret.Dispose()
    }
    try {
        $child.WaitForExit()
        Write-Output "评测退出码 $($child.ExitCode)"
    } finally {
        $child.Dispose()
    }
}
```

输入使用 [Read-Host](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.utility/read-host) 遮罩，只为本次 [Node 进程设置环境](https://learn.microsoft.com/en-us/dotnet/api/system.diagnostics.processstartinfo.environment)。脚本不改当前终端、用户或机器的环境设置。进程运行期间仍需明文凭据，遮罩无法防御有权限读取内存的程序。示例清空继承环境，不沿用自定义代理和证书配置。企业网络需要这些配置时先核准路径，不能关闭 TLS 校验。用完在供应商端撤销密钥并核对账单，分享结果前仅保留脱敏指标与错误分类。
