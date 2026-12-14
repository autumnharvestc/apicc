// Edges that cannot be recovered from imports: IPC, persisted assets, HTTP, generated contracts.
const test = prefix => name => prefix + name + '.test.ts';
const desktop = test('apps/desktop/tests/');
const panel = name => desktop('renderer/components/' + name);
const store = name => desktop('renderer/stores/' + name);
const core = test('packages/core/tests/');
const execution = test('packages/execution/tests/');
const admin = test('apps/admin-web/tests/');
const runtime = test('apps/collaboration-runtime/tests/');
const java = name => 'server/src/test/java/com/autumnharvestc/server/' + name + 'Test.java';
const rule = (name, pattern, ...tests) => ({ name, pattern, tests });
export const rules = [
  { ...rule('跨端报告样例', /core\/tests\/(?:helpers\/stressReport|collaboration\/fixtures)\.ts|collaboration-runtime-fixtures\.json|core\/src\/stress\/(?:reportV2|model)\.ts|collaboration-runtime\/(?:tests\/parity\.test|src\/protocol)\.ts/,
    runtime('parity'), java('collaboration/runtime/CollaborationRuntimeClient')), includeTest: true },
  rule('分阶段压测、Key 独占和删除', /(?:stress\/(?:keyBinding|keyPool|loadScheduler|loadWindows|workerProtocol|distributed|workflowSession|caseSession|plan|reportV2|execution)|runner\/(?:runner|caseExecutor)|workflow\/(?:v2Runner|runner)|contract\/stress|stressDeadline|stressTrial|stressPreflight|scenarioLoad)\.ts|Stress(?:Key|Scenario|Scene|PlanConfig|PlanValidation|ResourceReservations|ReviewScope)/i,
    core('stress/keyBinding'), core('stress/keyPhases'), core('stress/workerProtocol'), execution('stressKeyPhases'),
    panel('stressKeyPhases'), panel('stressKeyTrial'), desktop('main/stressPreflight'), java('execution/StressScenarioAdmission')),
  rule('场景负载、试跑子集与跨端准入', /Stress(?:Scenario|Scene|Schedule|Timeline|ReviewScope|LocalPreview|Deadline|Trial|PlanValidation|Batch)|scenarioLoad|core\/src\/stress\/(?:loadWindows|plan|reportV2)\.ts/i,
    panel('stressIndependent'), panel('OnlineStressTrust'), panel('stressPreflight'), execution('stress'),
    core('stress/independentScenarios'), java('execution/StressScenarioAdmission')),
  rule('压测迁移与授权', /stress(?:plan)?transfer|stressplans|stresspanel|stresspreflight|stressdraft/i,
    panel('stressTransfer'), panel('OnlineStressTrust'), panel('OnlineStressPanel'), desktop('main/stressPlans'), panel('stressPreflight')),
  rule('压测目标预检、准备取消与后台任务', /^(?:apps\/desktop\/src\/main\/stress(?:Preflight|Controller)|packages\/core\/src\/stress\/safety)\.ts$/,
    desktop('main/session'), desktop('renderer/App')),
  rule('压测环境指纹与 AI 报告比较', /^packages\/core\/src\/(?:stress\/(?:compare|environmentFingerprint|reportV2)|ai\/analysis)\.ts$/,
    desktop('main/ai/report-sources'), panel('AiReviewFix1')),
  rule('压测执行、试运行与报告', /(?:core\/src\/stress\/|execution\/src\/.*stress|stressBridge|stressController|\/stores\/stress\.|onlineExecution\.|StressPlanConfig)/i,
    core('stress/plan'), core('stress/safety'), core('stress/report'), execution('stress'), store('stress'),
    panel('OnlineStressTrust'), panel('stressTransfer'), panel('reportPresentation'), test('apps/runner-agent/tests/')('stress')),
  rule('分布式执行与资源预留', /stressfleet|stressresource|stressobserved|stress\/distributed|stress\/workerprotocol/i,
    desktop('main/online/stressFleet'), core('stress/distributed'), java('execution/StressFleetApi'), java('execution/StressResourceReservations')),
  rule('任务接口与多机压测', /\/execution\/jobs\/(?:JobController|JobService|JobDtos)\.java$/,
    java('execution/ExecutionJobsApi'), java('execution/StressFleetApi'), desktop('main/online/stressFleet'), execution('contract')),
  rule('数据库建表、升级与任务持久化', /^server\/src\/main\/resources\/schema\.sql$/,
    java('access/AccessSchemaUpgrade'), java('store/MetadataDurability'), java('execution/ExecutionRetention'),
    java('execution/StressFleetApi'), java('execution/StressResourceReservations')),
  rule('桌面测试临时目录清理', /^apps\/desktop\/(?:vitest.config|tests\/setup-memory-temp-roots)\.ts$/,
    desktop('renderer/api/memory'), desktop('renderer/api/memory-online'), panel('components')),
  rule('用例与请求执行', /\/(?:casePanel|testSidebar|cases|caseExecutor|testing|testingCenter|suite|testCase)(?:\/|\.)/i,
    panel('CasePanel'), panel('testingCenter'), store('cases'), desktop('main/debug'), core('testing/suite'),
    core('workflow/runner'), core('stress/caseSession'), panel('OnlineStressPanel')),
  rule('环境与执行位置', /envChain|envPanel|envs\.|executionSelection|\/environment(?:s|Fingerprint)?\./i,
    core('domain/envChain'), core('domain/executionSelection'), panel('EnvPanel'), store('onlineExecution'),
    panel('OnlineRunLaunch'), core('stress/environmentFingerprint'), execution('invoke')),
  rule('桌面进程通信', /^apps\/desktop\/src\/(?:preload\/|.*ipc|shared\/.*(?:contract|bridge))/i,
    desktop('main/preload-contract'), desktop('main/contract-ipc'), desktop('main/ipc'), desktop('renderer/api/ipc-plain-args')),
  rule('在线资产与版本冲突', /projectassets|onlineassets|onlineassetbaselines|projectfiles|contractfiles|contract-assets/i,
    store('onlineAssets'), panel('onlineAssetDrafts'), execution('projectFiles'), java('execution/ProjectAssetsApi')),
  rule('同步契约', /syncContract|sync-input-boundary|generate-java-sync|\/sync\/(?:contract|SyncRuntimeClient|SyncChecks)/i,
    execution('syncContract'), core('sync/contract'), desktop('main/sync/ipc'), java('sync/SyncRuntimeClient')),
  rule('执行边界', /execution-input-boundary|generate-java-input|\/execution\/src\/contract\./i,
    execution('contract'), java('execution/ExecutionJobsApi')),
  rule('协作运行时', /collaboration-runtime-boundary|generate-java-boundary|collaboration-runtime\/src\/|\/core\/src\/collaboration\//i,
    runtime('protocol'), runtime('core-identity'), execution('collaboration-client')),
  rule('定时与通知', /scheduling|schedulepolicy|notificationchannel/i,
    panel('OnlineSchedulesPanel'), admin('views/SchedulePolicyView'), execution('scheduling-contract'), java('execution/ScheduleApi')),
  rule('桌面公共界面与文案', /^apps\/desktop\/src\/renderer\/.*(?:\/i18n\/|messages\.|\/App\.vue|\.css$|\/(?:common|shared|ui)\/)/i,
    desktop('renderer/i18n/parity'), desktop('renderer/shellContinuity'), panel('onlineWorkspace')),
  rule('工作流停止状态与按钮文案', /^apps\/desktop\/src\/renderer\/src\/(?:components\/WfDesigner\.vue|stores\/workflowDesign\.ts|i18n\/zh-CN\.json)$/,
    panel('wfDesigner')),
  rule('管理端公共界面', /^apps\/admin-web\/src\/.*(?:i18n|\.css$|App\.vue|\/common\/|\/components\/)/i,
    admin('App'), admin('views/formContinuity')),
  rule('验证入口', /^scripts\/(?:lib\/affected\/|test-affected\.)/, 'scripts/tests/affected.test.mjs'),
  rule('CI 阶段', /^(?:\.github\/workflows\/ci\.yml|scripts\/ci-stage\.mjs)$/, 'scripts/tests/ci-stage.test.mjs'),
  rule('Windows 门禁', /^scripts\/(?:pre-push-ci|test-all)\.ps1$/, 'scripts/tests/pre-push-ci.test.mjs', 'scripts/tests/test-node-path.test.mjs'),
  rule('品牌扫描', /^scripts\/check-brand-neutral\.mjs$/, 'scripts/tests/check-brand-neutral.test.mjs'),
  rule('验收脚本', /^scripts\/(?:f7[def]-|lib\/f7f-|prepare-git-fixture)/, 'scripts/tests/f7f-acceptance.test.mjs', 'scripts/tests/f7g-acceptance.test.mjs'),
];
