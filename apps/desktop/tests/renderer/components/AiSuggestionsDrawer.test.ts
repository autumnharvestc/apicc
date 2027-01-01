// @vitest-environment jsdom
// 注：渲染层组件测试用文件级 pragma 指定 jsdom 环境。
//
// M6-C 任务 1（规格 §2 D4）：AiSuggestionsDrawer 组件测试——建议抽屉显隐、只读预览
// （name/scope/断言数 + 「AI 生成」来源标注，裁定④）、勾选联动 store、采用按钮门控
// （未勾选禁用；采用并入 editor.api.cases 且不自动落盘）、关闭即丢弃（零落盘）。
// antd Drawer 传送门渲染到 document.body → body 作用域查询。
import { describe, expect, it, beforeAll, afterEach, vi } from "vitest";
import { mount, flushPromises, enableAutoUnmount, DOMWrapper } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi, AI_FIXTURE_SUGGESTIONS } from "../../../src/renderer/src/api/memory.js";
import { useWorkspaceStore } from "../../../src/renderer/src/stores/workspace.js";
import { useEditorStore } from "../../../src/renderer/src/stores/editor.js";
import { createAiStore } from "../../../src/renderer/src/stores/ai.js";
import type { LocalTreeNodeDTO } from "../../../src/shared/tree-dto.js";
import AiSuggestionsDrawer from "../../../src/renderer/src/components/AiSuggestionsDrawer.vue";
import { createAiBusinessFixture, seedAiBusinessFixture } from '../fixtures/aiBusiness.js';
import { generationCatalog } from "../../../src/shared/ai/generation.js";
import type { ApiContract } from "@apitern/core";

beforeAll(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }),
  });
  localStorage.setItem("apicc.locale", "zh-CN");
});

enableAutoUnmount(afterEach);
afterEach(() => { localStorage.setItem('apicc.locale', 'zh-CN'); });

function bodyFind(testid: string): DOMWrapper<Element> | null {
  const el = document.body.querySelector(`[data-testid="${testid}"]`);
  return el ? new DOMWrapper(el) : null;
}

function expectBody(testid: string): DOMWrapper<Element> {
  const w = bodyFind(testid);
  if (!w) throw new Error(`document.body 中找不到 [data-testid="${testid}"]（Drawer 传送门未渲染？）`);
  return w;
}

function bodyFindAll(testid: string): DOMWrapper<Element>[] {
  return [...document.body.querySelectorAll(`[data-testid="${testid}"]`)].map((el) => new DOMWrapper(el));
}

function bodyHas(testid: string): boolean {
  return bodyFind(testid) !== null;
}

function memStorage(): Storage {
  const map = new Map<string, string>();
  return {
    getItem: (key) => map.get(key) ?? null,
    setItem: (key, value) => {
      map.set(key, String(value));
    },
    removeItem: (key) => {
      map.delete(key);
    },
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    get length() {
      return map.size;
    },
  } as Storage;
}

function firstApiNode(node: LocalTreeNodeDTO): Extract<LocalTreeNodeDTO, { kind: "api" }> | undefined {
  if (node.kind === "api") return node;
  if ("children" in node && node.children) {
    for (const child of node.children) {
      const match = firstApiNode(child);
      if (match) return match;
    }
  }
  return undefined;
}

/** 装配：已加载接口的 editor + ai store；可预取固定建议并打开抽屉。 */
async function mountDrawer({ suggestions = false, open = true }: { suggestions?: boolean; open?: boolean } = {}) {
  const { api } = createAiBusinessFixture();
  api.seedWorkspace();
  const ws = useWorkspaceStore(api);
  await ws.open("/tmp/ws");
  const apiNode = firstApiNode(ws.tree!);
  if (!apiNode) throw new Error("Expected the API fixture to be present in the tree.");
  const editor = useEditorStore(api, () => ({ root: ws.root, readOnly: ws.readOnly }));
  await editor.load(apiNode.locator);
  const ai = createAiStore({ api, editor, storage: memStorage(), getContext: () => ({ root: ws.root, readOnly: ws.readOnly }) });
  if (suggestions) {
    // Preparation binds the existing target; completed candidates are test-only display input until confirmation is implemented.
    await ai.fetchSuggestions();
    ai.outboundPreview = null;
    ai.suggestions = structuredClone([...AI_FIXTURE_SUGGESTIONS]);
    if (!open) ai.drawerOpen = false;
  } else {
    ai.drawerOpen = open;
  }
  const { i18n } = createI18nInstance();
  const wrapper = mount(AiSuggestionsDrawer, { props: { ai }, global: { plugins: [i18n] } });
  await flushPromises();
  return { wrapper, api, editor, ai, ws, i18n };
}

describe("AiSuggestionsDrawer", () => {
  const element=(id:string)=>expectBody(id).element as HTMLElement;
  const find=(selector:string)=>document.body.querySelector<HTMLElement>(selector)!;
  const pressEscape=async(target:HTMLElement)=>{
    target.dispatchEvent(new KeyboardEvent("keydown",{key:"Escape",keyCode:27,bubbles:true,cancelable:true}));
    await flushPromises();
  };
  const click=async(target:HTMLElement)=>{
    target.focus();
    target.click();
    await flushPromises();
  };
  async function review(kind:"case"|"assertion"|"report"|"dataset") {
    const {ai,editor,started}=await seedAiBusinessFixture();
    if(kind==="report"){
      const {workspaceId,groupId,projectId}=editor.locator!;
      await ai.prepareReportAnalysis({source:{kind:"local",project:{workspaceId,groupId,projectId}},
        report:{kind:"current",expectedReportDigest:"a".repeat(64)}});
    }else if(kind==="assertion"){
      const item=editor.api!.cases[0]!;
      item.assertions=[];
      await ai.prepareAssertions({caseId:item.id,scope:item.scope});
    }else await ai.fetchSuggestions();
    await ai.confirmAssistance();
    if(kind==="dataset"){
      const contract={request:{protocol:"http",pathParams:[],headers:[],query:[{kind:"inline",enabled:true,name:"page",
        schema:{kind:"scalar",type:"integer",minimum:1,maximum:9}}],body:{kind:"none"}}} as unknown as ApiContract;
      const catalog=generationCatalog(contract,{kind:"dataset"},[]);
      ai.businessResult!.generation={...catalog,rows:["3","5"].map(value=>({kind:"valid",cells:[{field:"query.page",value}]}))};
      ai.checkGeneration=vi.fn();
    }
    const {i18n}=createI18nInstance();
    const wrapper=mount(AiSuggestionsDrawer,{props:{ai},global:{plugins:[i18n]}});
    await flushPromises();
    return {wrapper,ai,started,editor,body:find(".ar-pane"),viewport:find(".ar-pane").parentElement!};
  }

  it("BACK-11/12 restores the edited case after a nested check and repeated generation details, including keyboard dismissal",async()=>{
    const {wrapper,ai,editor,started,body,viewport}=await review("case");
    const item=ai.suggestions![1]!;
    await bodyFindAll("ai-suggest-item")[1]!.get("button").trigger("click");
    await bodyFindAll("ai-suggest-check")[1]!.setValue(true);
    await click(find(".case-title button"));
    const edit="ai-case-name-"+item.id;
    await expectBody(edit).setValue("手动修改的名称");
    const discard=vi.spyOn(window,"confirm").mockReturnValue(false);
    try{
      const list=find(".ar-list"), detail=find(".ar-detail");
      viewport.scrollTop=647;list.scrollTop=120;detail.scrollTop=276;
      await click(element("ai-adopt-btn"));
      expect(viewport.scrollTop).toBe(0);
      expect(document.activeElement).toBe(body);
      list.scrollTop=0;detail.scrollTop=0;
      for(const [offset,via] of [[242,"Escape"],[413,"header"],[51,"close"]] as const){
        viewport.scrollTop=offset;
        await click(element("ai-generation-detail"));
        expect(expectBody("ai-generation-detail").text()).toContain("返回核对");
        expect(viewport.scrollTop).toBe(0);
        viewport.scrollTop=773;
        if(via==="Escape"){
          await wrapper.setProps({closeReviewOpen:true});
          await pressEscape(body);
          expect(bodyHas("ai-confirm-adopt")).toBe(false);
          expect(viewport.scrollTop).toBe(773);
          await wrapper.setProps({closeReviewOpen:false});
          await pressEscape(body);
        }else await click(via==="header"?element("ai-generation-detail"):find(".ant-drawer-close"));
        expect(viewport.scrollTop).toBe(offset);
        expect(document.activeElement).toBe(element("ai-generation-detail"));
        expect(bodyHas("ai-confirm-adopt")).toBe(true);
      }
      await click(find(".ar-foot button"));
      expect(viewport.scrollTop).toBe(647);
      expect(list.scrollTop).toBe(120);
      expect(detail.scrollTop).toBe(276);
      expect(document.activeElement).toBe(element("ai-adopt-btn"));
      expect((element(edit) as HTMLInputElement).value).toBe("手动修改的名称");
      expect(ai.selectedIds).toEqual([item.id]);
      expect(discard).not.toHaveBeenCalled();
      const input=element(edit) as HTMLInputElement;
      input.focus();
      input.setSelectionRange(2,5);
      await wrapper.setProps({closeReviewOpen:true});
      await pressEscape(element(edit));
      await click(find(".ant-drawer-close"));
      expect(discard).not.toHaveBeenCalled();
      // ConfirmDialog owns focus until v-if removes its portal. The next
      // Escape must originate from the restored field, not a stale reference.
      const cancel=document.body.appendChild(document.createElement("button"));
      cancel.focus();
      input.setSelectionRange(0,0);
      detail.scrollTop=0;
      viewport.scrollTop=0;
      cancel.remove();
      expect(document.activeElement).toBe(document.body);
      await wrapper.setProps({closeReviewOpen:false});
      await flushPromises();
      expect(document.activeElement).toBe(input);
      expect([input.selectionStart,input.selectionEnd]).toEqual([2,5]);
      expect(viewport.scrollTop).toBe(647);
      expect(detail.scrollTop).toBe(276);
      await pressEscape(document.activeElement as HTMLElement);
      expect(discard).toHaveBeenCalledTimes(1);
      expect(ai.drawerOpen).toBe(true);
      expect(item.name).toBe("手动修改的名称");
      expect(started).toHaveLength(1);
      expect(editor.dirty).toBe(false);
    }finally{discard.mockRestore();}
  });

  it("BACK-11 never restores a closed generation's focus over the next editor",async()=>{
    const {wrapper,ai}=await review("case");
    element("ai-generation-detail").focus();
    await wrapper.setProps({closeReviewOpen:true});
    ai.dismissSuggestions();
    await flushPromises();
    const other=document.body.appendChild(document.createElement("input"));
    try {
      other.focus();
      await wrapper.setProps({closeReviewOpen:false});
      await flushPromises();
      expect(document.activeElement).toBe(other);
      expect(ai.drawerOpen).toBe(false);
    }finally{other.remove();}
  });

  it("BACK-12 restores the recreated assertion list and gives Escape to the innermost layer",async()=>{
    const {ai,viewport,body,started}=await review("assertion");
    const id="ai-assert-select-native-ai-assertion";
    await expectBody(id).setValue(true);
    const list=find(".ar-list");
    list.scrollTop=341;viewport.scrollTop=590;
    element(id).focus();
    await expectBody("ai-adopt-btn").trigger("click");
    await flushPromises();
    expect(list.isConnected).toBe(false);
    viewport.scrollTop=85;
    await click(element("ai-generation-detail"));
    await click(find(".ar-foot button"));
    expect(viewport.scrollTop).toBe(85);
    await pressEscape(body);
    expect(viewport.scrollTop).toBe(590);
    expect(find(".ar-list").scrollTop).toBe(341);
    expect(document.activeElement).toBe(element(id));
    expect((element(id) as HTMLInputElement).checked).toBe(true);
    expect(ai.drawerOpen).toBe(true);
    expect(started).toHaveLength(1);
  });

  it("BACK-12 restores the field review scroll and the edited cell after closing details and the check",async()=>{
    const {ai,viewport,body,started}=await review("dataset");
    const cell=()=>find('.dataset-grid tbody tr:nth-child(2) input[aria-label="query.page"]') as HTMLInputElement;
    await new DOMWrapper(cell()).setValue("8");
    const grid=find(".fields-review .wide");
    viewport.scrollTop=389;grid.scrollLeft=166;
    cell().focus();
    await expectBody("ai-fields-adopt").trigger("click");
    await flushPromises();
    expect(bodyHas("ai-fields-confirm")).toBe(true);
    expect(viewport.scrollTop).toBe(0);
    grid.scrollLeft=10;viewport.scrollTop=97;
    await click(element("ai-generation-detail"));
    await pressEscape(body);
    expect(viewport.scrollTop).toBe(97);
    await pressEscape(body);
    expect(viewport.scrollTop).toBe(389);
    expect(grid.scrollLeft).toBe(166);
    expect(cell().value).toBe("8");
    expect(document.activeElement).toBe(cell());
    expect(ai.drawerOpen).toBe(true);
    expect(started).toHaveLength(1);
  });

  it("BACK-11 keeps report evidence ahead of the outer close button and preserves the reading position",async()=>{
    const {ai,started,wrapper}=await review("report");
    const reading=find(".report-reader .reading");
    reading.scrollTop=370;
    await click(element("ai-primary-evidence"));
    element("ai-report-detail").scrollTop=161;
    await click(element("ai-generation-detail"));
    await click(find(".ant-drawer-close"));
    expect(element("ai-report-detail").scrollTop).toBe(161);
    await wrapper.setProps({closeReviewOpen:true});
    await pressEscape(element("ai-report-detail"));
    expect(element("ai-report-detail").scrollTop).toBe(161);
    await wrapper.setProps({closeReviewOpen:false});
    await click(find(".ant-drawer-close"));
    expect(bodyHas("ai-report-detail")).toBe(false);
    expect(ai.drawerOpen).toBe(true);
    expect(reading.scrollTop).toBe(370);
    expect(document.activeElement).toBe(element("ai-primary-evidence"));
    expect(started).toHaveLength(1);
  });
  it("shows the enforcing AI policy and the safe reason without inferring an unknown source", async () => {
    const { ai } = await mountDrawer();
    ai.businessError = "ai-policy-denied-project-disabled";
    await flushPromises();
    expect(document.body.textContent).toContain("项目策略禁止 AI 外发");
    expect(bodyHas("ai-policy-link")).toBe(false);
    ai.businessError = "ai-policy-quota-both-quota";
    await flushPromises();
    expect(document.body.textContent).toContain("工作区和项目的 AI 额度均不足");
    ai.businessError = "ai-policy-denied";
    await flushPromises();
    expect(document.body.textContent).toContain("未提供具体限制来源");
    expect(document.body.textContent).not.toContain("项目策略禁止");
  });

  it('P3d identifies each candidate checkbox by its business name without adopting on selection', async () => {
    const { ai, editor, api } = await mountDrawer({suggestions:true});
    const original = JSON.stringify(editor.api), save = vi.spyOn(api,'apiSave');
    const checks = bodyFindAll('ai-suggest-check');
    expect(checks.map(check=>check.attributes('aria-label'))).toEqual(ai.suggestions!.map(row=>'选择此候选: '+row.name));
    await checks[1]!.setValue(true);
    expect(ai.selectedIds).toEqual([ai.suggestions![1]!.id]);
    expect(JSON.stringify(editor.api)).toBe(original); expect(save).not.toHaveBeenCalled();
    save.mockRestore();
  });
  it.each(['preview', 'prepare-failure', 'start-success'] as const)('final C I6 prior real settings failure cannot override a new business %s', async outcome => {
    const { api, ai } = await seedAiBusinessFixture(), ui = createI18nInstance(); ui.setLocale('en');
    api.aiConnectionTest = async () => { throw new Error('AI 请求失败（network）'); };
    await ai.testConnection('model-a'); expect(ai.settingsIssue?.code).toBe('network');
    if (outcome === 'prepare-failure') api.aiPrepareAssistance = async () => { throw new Error('context-budget'); };
    await ai.fetchSuggestions();
    if (outcome === 'start-success') await ai.confirmAssistance();
    if (outcome === 'preview') expect(ai.outboundPreview).not.toBeNull();
    if (outcome === 'start-success') expect(ai.businessResult).not.toBeNull();
    mount(AiSuggestionsDrawer, { props: { ai }, global: { plugins: [ui.i18n] } }); await flushPromises();
    const alert = document.body.querySelector('[role="alert"]')?.textContent ?? '';
    if (outcome === 'prepare-failure') expect(alert).toMatch(/input|context|selection|smaller/i);
    else expect(alert).toBe('');
    expect(alert).not.toMatch(/network|invalid configuration/i);
  });
  const errors = [
    ['cancelled', /cancel/i, /取消/], ['deadline', /time|deadline/i, /期限|时限|超时/],
    ['refusal', /refus|declin/i, /拒绝/], ['incomplete', /incomplete|not complete/i, /未完成|不完整/],
    ['business-output-invalid', /invalid.*output|output.*invalid/i, /输出.*(?:无效|非法)|(?:无效|非法).*输出/],
    ['evidence-selection-too-large', /evidence.*(?:limit|budget|fewer|too many)|(?:limit|budget).*evidence/i, /证据.*(?:额度|上限|缩小|过多)/],
  ] as const;
  for (const locale of ['zh-CN', 'en'] as const) it.each(errors)('final C I6 real host %s category has a safe current business explanation in ' + locale, async (code, english, chinese) => {
    const { ai, api, started } = await seedAiBusinessFixture(); await ai.fetchSuggestions(); expect(ai.outboundPreview).not.toBeNull();
    // The ordinary IPC rejection shape is the same fixed category emitted by runtime.start.
    api.aiStart = async () => { throw new Error(`Error invoking remote method 'ai:start': Error: AI 辅助失败（${code}）`); };
    await ai.confirmAssistance();
    const ui = createI18nInstance(); ui.setLocale(locale);
    mount(AiSuggestionsDrawer, { props: { ai }, global: { plugins: [ui.i18n] } }); await flushPromises();
    const alert = document.body.querySelector('[role="alert"]')?.textContent ?? '';
    expect(alert).toMatch(locale === 'en' ? english : chinese);
    expect(alert).not.toContain('Error invoking'); expect(alert).not.toContain('aiSettings.'); expect(started).toEqual([]);
  });
  it.each(['case', 'report'] as const)('final C I6 %s prepare normalizes the same safe code and never retains provider text', async purpose => {
    const { ai, api, editor } = await seedAiBusinessFixture(), locator = editor.locator!;
    api.aiPrepareAssistance = async () => { throw new Error("Error invoking remote method 'ai:prepare': Error: AI 辅助失败（refusal）"); };
    if (purpose === 'case') await ai.fetchSuggestions();
    else await ai.prepareReportAnalysis({ source: { kind: 'local', project: { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId } }, report: { kind: 'current', expectedReportDigest: 'a'.repeat(64) } });
    expect.soft(ai.error).toBe('refusal');
    api.aiPrepareAssistance = async () => { throw new Error('FINAL_C_PROVIDER_BODY sk-secret-token request {"secret":"do-not-retain"}'); };
    if (purpose === 'case') await ai.fetchSuggestions();
    else await ai.prepareReportAnalysis({ source: { kind: 'local', project: { workspaceId: locator.workspaceId, groupId: locator.groupId, projectId: locator.projectId } }, report: { kind: 'current', expectedReportDigest: 'a'.repeat(64) } });
    expect(ai.error).not.toContain('FINAL_C_PROVIDER_BODY'); expect(JSON.stringify(ai.$state)).not.toContain('sk-secret-token');
  });
  // Catches a closed UI leaving the original host operation/listener/local timer alive.
  it('T11 B6 closing the real active drawer cancels its exact operation and immediately releases progress and elapsed timer', async () => {
    const { api, ai } = await mountDrawer(); await ai.fetchSuggestions();
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const cancelled: string[] = []; let unsubscribed = 0, operationId = '';
    api.onAiProgress = () => () => { unsubscribed++; };
    api.aiCancel = async input => { cancelled.push(input.operationId); return { cancelled: true }; };
    const start = api.aiStart; api.aiStart = async input => { operationId = input.operationId; const result = await start(input); await gate; return result; };
    const clearTimer = vi.spyOn(globalThis, 'clearInterval');
    const pending = ai.confirmAssistance(); await flushPromises();
    try {
      expect(operationId).toMatch(/^[0-9a-f-]{36}$/);
      const close = document.body.querySelector('.ant-drawer-close'); expect(close).not.toBeNull();
      await new DOMWrapper(close!).trigger('click'); await flushPromises();
      expect.soft(cancelled).toEqual([operationId]);
      expect.soft(unsubscribed).toBe(1);
      expect.soft(clearTimer).toHaveBeenCalledTimes(1);
      const elapsed = ai.businessElapsedMs;
      await new Promise(resolve => setTimeout(resolve, 150));
      expect.soft(ai.businessElapsedMs).toBe(elapsed);
      release(); await pending;
      expect(ai.drawerOpen).toBe(false); expect(ai.businessResult).toBeNull(); expect(ai.suggestions).toBeNull();
      expect(unsubscribed).toBe(1);
    } finally { release(); await pending; clearTimer.mockRestore(); }
  });
  it("SEND-10 关闭在途操作后显式恢复到待确认页，迟到结果不进入新预览", async () => {
    const { api, ai, wrapper } = await mountDrawer();
    await ai.fetchSuggestions();
    ai.updateRequirement("保留要求");
    await ai.refreshPreparation();
    const start = api.aiStart, fired: string[] = [];
    let release!: () => void;
    const gate = new Promise<void>(resolve=> {release=resolve;});
    api.aiStart = async input=>{ fired.push(input.operationId);const result=await start(input);await gate;return result; };
    api.aiCancel=async()=>({cancelled:true});
    const pending=ai.confirmAssistance();
    await flushPromises();
    try {
      await new DOMWrapper(document.body.querySelector('.ant-drawer-close')!).trigger("click");
      await flushPromises();
      expect(ai.drawerOpen).toBe(false);
      await wrapper.get('[data-testid="ai-resume-stopped"]').trigger("click");
      await flushPromises();
      expect(ai.drawerOpen).toBe(true);
      expect(ai.instruction).toBe("保留要求");
      expect(ai.outboundPreview).not.toBeNull();
    } finally { release(); await pending; }
    expect(fired).toHaveLength(1);
    expect(ai.businessResult).toBeNull();
  });

  it("SEND-14 换项目后只向原任务通知结束，不接管新项目或复用授权", async () => {
    const { api, ai } = await mountDrawer();
    await ai.fetchSuggestions();
    const start=api.aiStart, ended=vi.fn();
    let release!:()=>void;
    const gate=new Promise<void>(resolve=>{release=resolve;});
    api.aiStart=async input=>{const result=await start(input);await gate;return result;};
    api.aiCancel=async()=>({cancelled:false});
    const pending=ai.confirmAssistance();
    await flushPromises();
    ai.leaveRunningSource(ended);
    expect(ended).not.toHaveBeenCalled();
    expect(ai.drawerOpen).toBe(false);
    await ai.fetchSuggestions();
    const latest=ai.outboundPreview;
    release(); await pending;
    expect(ended).toHaveBeenCalledOnce();
    expect(ai.businessResult).toBeNull();
    expect(ai.outboundPreview).toBe(latest);
    expect(ai.canResumeStopped).toBe(false);
  });

  // Catches omitting elapsed time or presenting a local clock as a provider progress percentage.
  it('T11 labels elapsed time as local milliseconds while awaiting real host progress', async () => {
    const { api, ai } = await mountDrawer(); await ai.fetchSuggestions();
    let release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; }); const start = api.aiStart;
    api.aiStart = async input => { const result = await start(input); await gate; return result; };
    const pending = ai.confirmAssistance(); await flushPromises();
    try {
      expect(document.body.textContent).toContain('本地耗时');
      expect(document.body.textContent).toContain('ms');
      expect(document.body.querySelector('[role="progressbar"]')).toBeNull();
    } finally { release(); await pending; }
  });
  // Catches true progress existing in the store while the product keeps it invisible.
  it('T11 displays the actual receiving phase attempt and bytes without a percent bar', async () => {
    const { api, ai } = await mountDrawer(); await ai.fetchSuggestions();
    let receive: ((progress: import('../../../src/shared/ai/contract.js').AiProgressDto) => void) | undefined;
    let operationId = '', release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    api.onAiProgress = listener => { receive = listener; return () => {}; };
    const start = api.aiStart; api.aiStart = async input => { operationId = input.operationId; const result = await start(input); await gate; return result; };
    const pending = ai.confirmAssistance(); await flushPromises();
    try {
      receive?.({ operationId, phase: 'receiving', attempt: 2, receivedBytes: 321 }); await flushPromises();
      expect(document.body.textContent).toContain('正在接收');
      expect(document.body.textContent).toContain('321');
      expect(document.body.textContent).toMatch(/尝试.*2/);
      expect(document.body.querySelector('[role="progressbar"]')).toBeNull();
    } finally { release(); await pending; }
  });

  // Catches cancellation being implemented internally but unavailable to the user during a request.
  it('T11 cancels the current AI operation through the visible cancel button', async () => {
    const { api, ai } = await mountDrawer(); await ai.fetchSuggestions();
    let operationId = '', release!: () => void; const gate = new Promise<void>(resolve => { release = resolve; });
    const cancelled: string[] = [], start = api.aiStart;
    api.aiStart = async input => { operationId = input.operationId; const result = await start(input); await gate; return result; };
    api.aiCancel = async input => { cancelled.push(input.operationId); return { cancelled: true }; };
    const pending = ai.confirmAssistance(); await flushPromises();
    try {
      const button = document.body.querySelector('[data-testid="ai-cancel-operation"]');
      if (button) await new DOMWrapper(button).trigger('click');
      expect(cancelled).toEqual([operationId]);
    } finally { release(); await pending; }
  });
  // Catches a prepared preview exposing a permanently disabled confirmation with no start path.
  it('T11 confirms the displayed preview through the visible send button', async () => {
    const { api, ai } = await mountDrawer();
    let starts = 0; const start = api.aiStart;
    api.aiStart = async input => { starts++; return start(input); };
    await ai.fetchSuggestions(); await flushPromises();
    const button = document.body.querySelector('[data-testid="ai-confirm-send"]');
    if (button) await new DOMWrapper(button).trigger('click');
    await flushPromises();
    expect(starts).toBe(1);
    expect(ai.selectedIds).toEqual([]);
    expect(bodyFindAll('ai-suggest-item')).toHaveLength(2);
  });
  it("resumes the same request after a settings visit and never resends on return", async () => {
    const { ai,api }=await mountDrawer();
    await ai.init();
    const prepare=api.aiPrepareAssistance;
    const previews=vi.spyOn(api,'aiPrepareAssistance').mockImplementation(async input=>
      ({...await prepare(input), previewId:crypto.randomUUID()}));
    const starts=vi.spyOn(api,'aiStart');
    await ai.fetchSuggestions();
    ai.updateRequirement("two cases");
    await ai.selectInvocationModel("model-b");
    const previous=ai.outboundPreview!.previewId;
    ai.suspendForSettings(()=>true);
    expect(ai.drawerOpen).toBe(false);
    expect(ai.outboundPreview).toBeNull();
    ai.configDialogOpen=false;
    ai.finishTaskSettings();
    await flushPromises();
    expect(ai.outboundPreview!.previewId).not.toBe(previous);
    expect(ai.drawerOpen).toBe(true);
    expect(ai.instruction).toBe("two cases");
    expect(ai.invocationModel).toBe("model-b");
    expect(previews.mock.calls.at(-1)?.[0]).toMatchObject({instruction:"two cases",modelProfileId:"model-b"});
    expect(starts).not.toHaveBeenCalled();
    ai.suspendForSettings(()=>false);
    ai.configDialogOpen=false;
    ai.finishTaskSettings();
    await flushPromises();
    expect(ai.drawerOpen).toBe(false);
    expect(ai.outboundPreview).toBeNull();
  });
  it("does not show an inert preview or dispatch action after a stale settings revision", async () => {
    const { ai,api }=await mountDrawer();
    await ai.fetchSuggestions();
    const start=vi.spyOn(api,"aiStart").mockRejectedValueOnce(new Error("ai-configuration-changed"));
    await ai.confirmAssistance();
    await flushPromises();
    expect(ai.businessError).toBe("ai-configuration-changed");
    expect(bodyHas("ai-repreview-content")).toBe(false);
    expect(bodyHas("ai-confirm-send")).toBe(false);
    expect(bodyHas("ai-dismiss-btn")).toBe(true);
    await ai.confirmAssistance();
    expect(start).toHaveBeenCalledOnce();
  });
  it("rebuilds a preview for a one-off model selection without sending or rewriting the default", async () => {
    const { ai, api } = await mountDrawer();
    const settings = await api.aiSettingsRead();
    const models = settings.models.map(m => m.id === "model-b" ? { ...m, displayName: "Second profile" } : m);
    expect(await ai.writeSettings({ operation: "preferences", expectedRevision: settings.revision, models })).toBe(true);
    const start = vi.spyOn(api, "aiStart");
    await ai.fetchSuggestions(); await flushPromises();
    expect(expectBody("ai-outbound-scope").text()).toContain("manual-model-A");
    await expectBody("ai-invocation-model").setValue("model-b"); await flushPromises();
    expect(bodyHas("ai-confirm-send")).toBe(true);
    expect(bodyHas("ai-suggestions-empty")).toBe(false);
    expect(start).not.toHaveBeenCalled();
    expect(ai.outboundPreview?.preview.destination.modelProfileId).toBe("model-b");
    expect(expectBody("ai-outbound-scope").text()).toContain("Second profile · manual-model-B");
    expect((await api.aiSettingsRead()).bindings[0]?.modelProfileId).toBe("model-a");
    expect(start).not.toHaveBeenCalled();
    await expectBody("ai-confirm-send").trigger("click"); await flushPromises();
    expect(start).toHaveBeenCalledTimes(1);
  });
  // Catches omitting the explicit send decision and outbound inclusion/omission facts from a prepared preview.
  it('T11 shows the outbound inclusion omission and redaction review before an explicit send decision', async () => {
    const { ai } = await mountDrawer();
    await ai.fetchSuggestions(); await flushPromises();
    expect(expectBody('ai-show-preview').attributes('aria-expanded')).toBe("false");
    await expectBody('ai-show-preview').trigger("click");
    const visible = document.body.textContent ?? '';
    expect(expectBody("ai-confirm-send").text()).toContain('确认发送并生成');
    expect(visible).toContain('1234');
    expect(visible).toContain('manual-model-A');
    expect(visible).toContain('接口契约');
    expect(visible).toContain('操作脚本');
    expect(visible).toMatch(/脱敏/);
    expect(ai.suggestions).toBeNull();
  });

  // Catches replacing candidate business details with only counts before explicit adoption.
  it("T11 shows actual candidate parameters and keeps preview unselected without editing the API", async () => {
    const { editor, ai } = await mountDrawer({ suggestions: true });
    const original = JSON.stringify(editor.api);
    ai.suggestions![0]!.parameters = { tenant: "north", pageSize: "25" };
    await flushPromises();
    for (const detail of document.body.querySelectorAll("details")) detail.open = true;
    expect(document.body.textContent).toContain("tenant");
    expect(document.body.textContent).toContain("north");
    expect(document.body.textContent).toContain("pageSize");
    expect(document.body.textContent).toContain("25");
    expect(ai.selectedIds).toEqual([]);
    expect(JSON.stringify(editor.api)).toBe(original);
    expect(editor.dirty).toBe(false);
  });

  // Catches showing assertion totals while hiding the exact condition a user would adopt.
  it("T11 exposes the assertion target operator path and expected value", async () => {
    const { ai, i18n } = await mountDrawer({ suggestions: true });
    ai.suggestions![0]!.assertions = [{ id: "candidate-condition", target: "bodyJson", op: "eq", path: "$.customer.region", expected: "north" }];
    await flushPromises();
    for (const detail of document.body.querySelectorAll("details")) detail.open = true;
    expect(document.body.textContent).toContain("$.customer.region");
    const details = document.body.querySelector(".ai-assertion-details")!;
    expect(details.querySelector('[title="bodyJson"]')?.textContent).toBe("JSON 正文");
    expect(details.querySelector('[title="eq"]')?.textContent).toBe("等于");
    expect(document.body.textContent).toContain("JSON 正文 $.customer.region 等于 north");
    i18n.global.locale.value = "en"; await flushPromises();
    expect(document.body.textContent).toContain("JSON body $.customer.region Equals north");
    expect(details.querySelector('[title="eq"]')?.textContent).toBe("Equals");
    expect(document.body.textContent).toContain("north");
  });

  it("keeps AI status comparisons readable across languages and preserves custom operators and keys", async () => {
    const { ai, i18n } = await mountDrawer({ suggestions: true });
    const conditions = [
      { id:"old", target:"status" as const, op:"eq", expected:"201" },
      { id:"new", target:"status" as const, op:"eq", expected:"200" },
      { id:"plugin", target:"header" as const, op:"tenant-match", headerName:"X-Region", expected:"north" },
    ];
    ai.suggestions![0]!.assertions = structuredClone(conditions);
    await flushPromises();
    const lines = () => Array.from(document.querySelectorAll(".ar-detail .ai-assertion-line"), el => el.textContent);
    expect(lines()).toEqual(["状态码 等于 201", "状态码 等于 200", "响应头 X-Region tenant-match north"]);
    i18n.global.locale.value = "en"; await flushPromises();
    expect(lines()).toEqual(["Status code Equals 201", "Status code Equals 200", "Response header X-Region tenant-match north"]);
    expect(ai.suggestions![0]!.assertions).toEqual(conditions);
  });

  // Catches dropping script source or post operations under a metadata/JSON restriction.
  it("T11 makes complete pre and post scripts inspectable with a trust warning", async () => {
    const { ai } = await mountDrawer({ suggestions: true });
    ai.suggestions![0]!.preOperations = [{ id: "candidate-pre", type: "script", content: 'const tenant = "north";\nconsole.log("pre-script-end");' }];
    ai.suggestions![0]!.postOperations = [{ id: "candidate-post", type: "script", content: 'console.log("post-script-begin");\nconsole.log("post-script-end");' }];
    await flushPromises();
    for (const detail of document.body.querySelectorAll("details")) detail.open = true;
    expect(document.body.textContent).toContain('const tenant = "north";');
    expect(document.body.textContent).toContain('console.log("pre-script-end");');
    expect(document.body.textContent).toContain('console.log("post-script-begin");');
    expect(document.body.textContent).toContain('console.log("post-script-end");');
    expect(document.body.textContent).toMatch(/受信|信任/);
  });

  it("closed stays unmounted and preparation never claims generation before results", async () => {
    const { ai } = await mountDrawer({ open: false });
    expect(bodyHas("ai-suggestions-drawer")).toBe(false);
    ai.drawerOpen = true;
    await flushPromises();
    expect(document.body.textContent).toContain("生成用例");
    expect(bodyHas("ai-source-tag")).toBe(false);
    expect(bodyHas("ai-adopt-btn")).toBe(false);
    await ai.fetchSuggestions(); await ai.confirmAssistance(); await flushPromises();
    expect(expectBody("ai-source-tag").text()).toContain("AI 生成");
  });

  it("只读预览：两条建议各显 name/scope/断言数（无编辑入口）", async () => {
    const { ai, i18n } = await mountDrawer({ suggestions: true });
    ai.suggestions![1]!.scope = "team-qa";
    await flushPromises();
    const items = bodyFindAll("ai-suggest-item");
    expect(items).toHaveLength(2);
    expect(document.body.textContent).toContain(AI_FIXTURE_SUGGESTIONS[0]!.name);
    expect(document.body.textContent).toContain(AI_FIXTURE_SUGGESTIONS[1]!.name);
    const scope = items[0]!.get('[data-testid="ai-suggest-scope"]');
    expect(scope.attributes("title")).toBe("base");
    expect(scope.text()).toBe("作用域: 基础用例");
    expect(items[1]!.text()).toContain("team-qa");
    i18n.global.locale.value = "en"; await flushPromises();
    expect(scope.text()).toBe("Scope: Base case");
    expect(items[1]!.text()).toContain("team-qa");
    expect(items[0]!.find('[data-testid="ai-suggest-assertions"]').text()).toContain(
      String(AI_FIXTURE_SUGGESTIONS[0]!.assertions.length),
    );
    expect(items[1]!.find('[data-testid="ai-suggest-postoperations"]').text()).toContain(
      String(AI_FIXTURE_SUGGESTIONS[1]!.postOperations.length),
    );
    // 只读：预览区不提供任何文本输入
    expect(document.body.querySelectorAll("input[type=text], textarea").length).toBe(0);
  });

  it("勾选联动 store：勾选 → selectedIds 记录；再勾 → 累积；取消 → 移除", async () => {
    const { ai } = await mountDrawer({ suggestions: true });
    // antd 4 Checkbox 的 data-testid 经属性透传落在内部 <input> 上：直接 setValue
    const checks = bodyFindAll("ai-suggest-check");
    expect(checks).toHaveLength(2);
    await checks[0]!.setValue(true);
    expect(ai.selectedIds).toEqual([ai.suggestions![0]!.id]);
    await checks[1]!.setValue(true);
    expect(ai.selectedIds).toHaveLength(2);
    await checks[0]!.setValue(false);
    expect(ai.selectedIds).toEqual([ai.suggestions![1]!.id]);
  });

  it("采用门控：未勾选禁用；勾选后可用，点击采用并入 editor.api.cases 且不自动保存（裁定③）", async () => {
    const { api, editor, ai, ws } = await mountDrawer({ suggestions: true });
    const before = editor.api!.cases.length;
    expect(expectBody("ai-adopt-btn").attributes("disabled")).toBeDefined();
    let saveCalls = 0;
    const original = api.apiSave.bind(api);
    api.apiSave = async (locator, asset, revision) => {
      saveCalls += 1;
      return original(locator, asset, revision);
    };
    const checks = bodyFindAll("ai-suggest-check");
    await checks[1]!.setValue(true);
    expect(expectBody("ai-adopt-btn").attributes("disabled")).toBeUndefined();
    const beforeReadOnly = JSON.parse(JSON.stringify(editor.api!.cases)) as unknown;
    ws.readOnly = true;
    await flushPromises();
    expect(expectBody("ai-adopt-btn").attributes("disabled")).toBeDefined();
    expect(ai.adopt()).toBe(0);
    expect(JSON.parse(JSON.stringify(editor.api!.cases))).toEqual(beforeReadOnly);
    expect(editor.dirty).toBe(false);
    expect(ai.suggestions).not.toBeNull();
    ws.readOnly = false;
    await flushPromises();
    expect(expectBody("ai-adopt-btn").attributes("disabled")).toBeUndefined();
    await expectBody("ai-adopt-btn").trigger("click");
    await flushPromises();
    expect(editor.api!.cases.length).toBe(before);
    expect(saveCalls).toBe(0);
    expect(document.querySelector(".ar-check")?.textContent).toContain(AI_FIXTURE_SUGGESTIONS[1]!.name);
    await expectBody("ai-confirm-adopt").trigger("click"); await flushPromises();
    expect(editor.api!.cases.length).toBe(before + 1);
    expect(editor.api!.cases[before]!.name).toBe(AI_FIXTURE_SUGGESTIONS[1]!.name);
    expect(saveCalls).toBe(0); // 采用不落盘：保存由用户显式触发
    expect(editor.dirty).toBe(true);
    // 采用后列表清空、抽屉关闭
    expect(ai.suggestions).toBeNull();
    expect(ai.drawerOpen).toBe(false);
  });

  it("关闭抽屉（close 按钮）→ 丢弃建议（零落盘）：suggestions 清空、editor 不动", async () => {
    const { editor, ai } = await mountDrawer({ suggestions: true });
    const casesBefore = JSON.parse(JSON.stringify(editor.api!.cases)) as unknown;
    const closeBtn = document.body.querySelector(".ant-drawer-close");
    expect(closeBtn).not.toBeNull();
    await new DOMWrapper(closeBtn!).trigger("click");
    await flushPromises();
    expect(ai.drawerOpen).toBe(false);
    expect(ai.suggestions).toBeNull();
    expect(editor.dirty).toBe(false);
    expect(JSON.parse(JSON.stringify(editor.api!.cases))).toEqual(casesBefore);
  });

  it("无建议：空态文案（提示先配置）", async () => {
    await mountDrawer({ open: true });
    expect(expectBody("ai-suggestions-empty").text()).toContain("暂无建议");
  });
});
