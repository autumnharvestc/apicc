// @vitest-environment jsdom
// M7-B 任务 1：插件管理视图（只读，规格 §2 D3/D5）——清单表格（名称/版本/贡献分类 tag）
// + 失败项红 tag 与原因列（裁定②）+ 空清单空态指引 docs/plugins.md（裁定③）+ 刷新。
import { describe, expect, it, beforeAll } from "vitest";
import { mount, flushPromises } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import { createMemoryApi } from "../../../src/renderer/src/api/memory.js";
import { createPluginsStore } from "../../../src/renderer/src/stores/plugins.js";
import PluginsView from "../../../src/renderer/src/components/PluginsView.vue";

beforeAll(() => {
  // jsdom 未实现 matchMedia；antd 组件（响应式断点）挂载需要。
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
  // 固定语言为 zh-CN，使文案断言与语言文件一致。
  localStorage.setItem("apicc.locale", "zh-CN");
});

/** 显式装配辅助（组合根约定的测试形态）：store 一次性创建，经 props 注入被测组件。 */
async function mountView(api = createMemoryApi()) {
  const plugins = createPluginsStore({ api });
  await plugins.init();
  const { i18n } = createI18nInstance();
  const wrapper = mount(PluginsView, {
    props: { plugins },
    global: { plugins: [i18n] },
  });
  await flushPromises();
  return { wrapper, plugins, api, i18n };
}

describe("PluginsView（M7-B 任务 1）", () => {
  it("官方示例的五组贡献及宿主范围在主行下占满表宽，完整标识不藏进详情", async () => {
    const api = createMemoryApi();
    const requiredHost = ">=0.1.0 <0.2.0 || =0.1.1-alpha";
    const contributions = {
      protocols: ["local.apicc-plugin-demo/protocol.managed"],
      auths: ["local.apicc-plugin-demo/auth.demo-signature", "local.apicc-plugin-demo/auth.standard"],
      asserts: ["local.apicc-plugin-demo/assert.has-field"], scripts: [],
      reporters: ["local.apicc-plugin-demo/reporter.text"], importers: ["local.apicc-plugin-demo/importer.http-lines"],
    };
    api.pluginsList = async () => ({
      plugins: [{ kind: "loaded", name: "apicc-plugin-demo", pluginId: "local.apicc-plugin-demo",
        version: "0.1.0", apiVersion: 1, requiredHost, source: "C:/demo/plugin", contributions }],
      importers: ["http-lines"],
    });
    const { wrapper } = await mountView(api);
    const table = wrapper.get('[data-testid="plugins-table"]');
    expect(table.findAll("thead th").map(header => header.text())).toEqual(["插件", "状态", "版本"]);
    const group = table.get('[data-testid="plugins-row"]');
    const main = group.get("tr");
    expect(main.get('th[scope="rowgroup"]').text()).toBe("apicc-plugin-demo");
    expect(main.findAll("td").map(cell => cell.text())).toEqual(["已加载", "0.1.0"]);
    const body = group.get('td[colspan="3"]');
    expect(body.text()).toContain(requiredHost);
    expect(body.text()).toContain("贡献");
    const tags = body.findAll('[data-testid="plugins-contrib-tag"]');
    expect(tags.map(tag => tag.get(".pv-contrib-kind").text())).toEqual(["协议", "认证", "断言", "报告", "导入器"]);
    expect(tags.map(tag => tag.get(".pv-contrib-count").text())).toEqual(["×1", "×2", "×1", "×1", "×1"]);
    expect(tags.map(tag => tag.findAll(".pv-contrib-id").map(v => v.text()))).toEqual([
      contributions.protocols, contributions.auths, contributions.asserts, contributions.reporters, contributions.importers,
    ]);
    expect(tags[1]!.get(".pv-contrib-names").findAll('[role="listitem"]')).toHaveLength(2);
    expect(tags.every(tag => tag.element.closest("details") === null)).toBe(true);
  });

  it("停用时来源兼作名称，主行只保留一个路径预览，完整来源可在原行打开和收起", async () => {
    const api = createMemoryApi();
    const source = "C:/" + "long/".repeat(60) + "sample-plugin";
    api.pluginsList = async () => ({ plugins: [{ kind: "disabled", name: source, source }], importers: [] });
    const { wrapper } = await mountView(api);
    expect(wrapper.get('[role="region"][aria-label="插件"]').attributes("tabindex")).toBe("0");
    const row = wrapper.get('[data-testid="plugins-row"]');
    expect(row.get(".pv-name.pv-source-text").attributes("title")).toBe(source);
    expect(row.findAll(".pv-source-text")).toHaveLength(1);
    expect(row.get('[data-testid="plugins-kind"]').text()).toBe("已停用");
    const details = row.get('td[colspan="3"] details');
    expect(details.attributes("open")).toBeUndefined();
    const summary = details.get("summary");
    expect(summary.text()).toBe("完整来源");
    await summary.trigger("click");
    expect(details.attributes("open")).toBeDefined();
    expect(details.get("span").text()).toBe(source);
    await summary.trigger("click");
    expect(details.attributes("open")).toBeUndefined();
  });

  it("失败原因、阶段及版本差异直接排在主行下，切换语言后仍能核对原值", async () => {
    const api = createMemoryApi();
    api.pluginsList = async () => ({ plugins: [{ kind: "failed", name: "example.future",
      error: "实际宿主版本 0.1.1-alpha 不满足要求 >=2.0.0", stage: "compatibility", code: "host_incompatible", actual: "0.1.1-alpha", required: ">=2.0.0" }], importers: [] });
    const { wrapper, i18n } = await mountView(api);
    const reason = wrapper.get('[data-testid="plugins-error"]');
    expect(reason.element.closest("td")?.colSpan).toBe(3);
    expect(reason.element.closest("details")).toBeNull();
    const section = wrapper.get(".pv-error-cell");
    expect(section.text()).toContain("失败原因");
    expect(reason.text()).toContain("宿主版本不满足插件要求");
    expect(section.get("dl").text()).toContain("版本兼容性");
    i18n.global.locale.value = "en";
    await flushPromises();
    expect(section.text()).toContain("Failure reason");
    expect(reason.text()).toContain("Host version is incompatible");
    expect(reason.text()).not.toContain("实际宿主版本");
    expect(section.get("details").text()).toContain("实际宿主版本");
    expect(section.findAll("dd").map(cell => cell.text())).toEqual(["host_incompatible", "Version compatibility", "0.1.1-alpha", ">=2.0.0"]);
    expect(section.get("details").attributes("open")).toBeUndefined();
  });
  it("长配置诊断可由键盘进入，末尾字段可查且原因仍在滚动区域外", async () => {
    const api = createMemoryApi();
    api.pluginsList = async () => ({ plugins: [{ kind: "failed", name: "invalid",
      code: "invalid_config", stage: "config", error: Array.from({length: 80}, (_, i) =>
        "config.field" + i + ": Required config field is missing").join("; ") }], importers: [] });
    const { wrapper } = await mountView(api);
    const detail = wrapper.get(".reason-detail");
    expect(detail.attributes("tabindex")).toBe("0");
    expect(detail.text()).toContain("config.field79");
    expect(wrapper.get(".pv-reason").element.closest(".reason-detail,details")).toBeNull();
  });
  it("shows readable compatibility, disabled and binding status in both languages without exposing config", async () => {
    const api = createMemoryApi();
    api.pluginsList = async () => ({ enabled: true, hostVersion: "0.1.0", importers: [],
      plugins: [{ key: "ok", kind: "loaded", name: "same name", pluginId: "example.good", source: "C:/" + "long/".repeat(50), version: "1.2.0", apiVersion: 1, requiredHost: ">=0.1.0 <0.2.0" },
        { key: "bad", kind: "failed", name: "same name", source: "C:/bad", error: "宿主版本不满足要求", code: "host_incompatible", stage: "compatibility", actual: "0.1.0", required: ">=2.0.0", action: "检查用户插件清单、插件版本和配置后重启宿主" },
        { key: "config", kind: "failed", name: "required config", source: "C:/config", error: "config.prefix: Required config field is missing", code: "invalid_config", stage: "config", action: "检查用户插件清单、插件版本和配置后重启宿主" },
        { key: "off", kind: "disabled", name: "disabled source", source: "C:/disabled" }],
      bindings: [{ key: "protocols:http", kind: "protocols", target: "http", contributionId: "example.good/protocol.http", active: true }] });
    const { wrapper } = await mountView(api);
    expect(wrapper.text()).toContain("需要宿主");
    expect(wrapper.text()).toContain("已停用");
    expect(wrapper.text()).toContain("显式绑定");
    expect(wrapper.text()).toContain("重启");
    expect(wrapper.find("details").attributes("open")).toBeUndefined();
    expect(wrapper.findAll('[data-testid="plugins-row"]')).toHaveLength(4);
    const configRow = wrapper.findAll('[data-testid="plugins-row"]').find(row => row.find('strong').text() === "required config")!;
    const configReason = configRow.find('[data-testid="plugins-error"]');
    expect(configReason.element.closest("details")).toBeNull();
    expect(configReason.text()).toContain("config.prefix");
    expect(configReason.text()).toContain("缺少必填配置字段");
    expect(configRow.findAll("details[open]")).toHaveLength(0);
    expect(wrapper.find("details.raw").attributes("open")).toBeUndefined();
    localStorage.setItem("apicc.locale", "en");
    const english = await mountView(api);
    expect(english.wrapper.text()).toContain("Required host");
    expect(english.wrapper.text()).toContain("Disabled");
    expect(english.wrapper.text()).toContain("Explicit bindings");
    expect(english.wrapper.text()).toContain("Host version is incompatible");
    const englishConfigRow = english.wrapper.findAll('[data-testid="plugins-row"]').find(row => row.find('strong').text() === "required config")!;
    const englishConfigReason = englishConfigRow.find('[data-testid="plugins-error"]');
    expect(englishConfigReason.element.closest("details")).toBeNull();
    expect(englishConfigReason.text()).toContain("config.prefix");
    expect(englishConfigReason.text()).toContain("Required config field is missing");
    expect(englishConfigRow.findAll("details[open]")).toHaveLength(0);
    localStorage.setItem("apicc.locale", "zh-CN");
  });
  it("渲染已加载插件行：名称/版本/贡献分类 tag（分类 + 计数 + 名称）", async () => {
    const { wrapper } = await mountView();
    expect(wrapper.find('[data-testid="plugins-view"]').exists()).toBe(true);
    const rows = wrapper.findAll('[data-testid="plugins-row"]');
    expect(rows.length).toBeGreaterThanOrEqual(2);
    const loadedRow = rows.find((r) => r.find('[data-testid="plugins-kind"][data-kind="loaded"]').exists())!;
    expect(loadedRow.text()).toContain("apicc-plugin-example");
    expect(loadedRow.text()).toContain("1.0.0");
    // 贡献分类 tag：分类名 + 计数 + 贡献名称明细
    const tagText = loadedRow
      .findAll('[data-testid="plugins-contrib-tag"]')
      .map((t) => t.text())
      .join("|");
    expect(tagText).toContain("报告");
    expect(tagText).toContain("example-md");
    expect(tagText).toContain("导入器");
    expect(tagText).toContain("example-csv");
  });

  it("失败项：失败红 tag（data-kind=failed）+ 原因列展示 error（裁定②）", async () => {
    const { wrapper } = await mountView();
    const failedRow = wrapper
      .findAll('[data-testid="plugins-row"]')
      .find((r) => r.find('[data-testid="plugins-kind"][data-kind="failed"]').exists())!;
    expect(failedRow).toBeDefined();
    // 行级红标钩子 + 原因列非空
    expect(failedRow.attributes("data-failed")).toBe("true");
    expect(failedRow.find('[data-testid="plugins-error"]').text().length).toBeGreaterThan(0);
  });

  it("空清单：空态指引指向 docs/plugins.md，不渲染表格（裁定③）", async () => {
    const api = createMemoryApi();
    api.pluginsList = async () => ({ plugins: [], importers: [] });
    const { wrapper } = await mountView(api);
    expect(wrapper.find('[data-testid="plugins-empty"]').exists()).toBe(true);
    expect(wrapper.find('[data-testid="plugins-empty"]').text()).toContain("docs/plugins.md");
    expect(wrapper.find('[data-testid="plugins-table"]').exists()).toBe(false);
  });

  it("刷新按钮：重拉清单覆盖状态（诊断链路）", async () => {
    const { wrapper, plugins, api } = await mountView();
    api.pluginsList = async () => ({ plugins: [], importers: [] });
    await wrapper.find('[data-testid="plugins-refresh"]').trigger("click");
    await flushPromises();
    expect(plugins.entries).toEqual([]);
    expect(wrapper.find('[data-testid="plugins-row"]').exists()).toBe(false);
    expect(wrapper.get('[data-testid="plugins-empty"]').text()).toContain("未登记插件");
    expect(wrapper.find("details.raw").exists()).toBe(false);
  });
});
