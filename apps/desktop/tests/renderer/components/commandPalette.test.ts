// @vitest-environment jsdom
// 命令面板（front-rebuild）：过滤、键盘导航、执行与关闭；命令清单由组合根注入。
import { describe, expect, it, beforeAll, afterEach } from "vitest";
import { mount, enableAutoUnmount } from "@vue/test-utils";
import { createI18nInstance } from "../../../src/renderer/src/i18n/index.js";
import CommandPalette from "../../../src/renderer/src/components/CommandPalette.vue";
import type { PaletteCommand } from "../../../src/renderer/src/components/commandPalette.js";

beforeAll(() => { localStorage.setItem("apicc.locale", "zh-CN"); });
enableAutoUnmount(afterEach);

const commands: PaletteCommand[] = [
  { id: "module:api", label: "接口", group: "模块" },
  { id: "module:test", label: "测试", group: "模块" },
  { id: "api:1", label: "获取用户", group: "接口", hint: "GET", keywords: "users" },
  { id: "api:2", label: "创建订单", group: "接口", hint: "POST", keywords: "orders" },
  { id: "theme:dark", label: "主题 · 深色", group: "外观", disabled: true },
];

function mountPalette(open = true) {
  const { i18n } = createI18nInstance();
  return mount(CommandPalette, {
    props: { open, commands },
    global: { plugins: [i18n], stubs: { teleport: true } },
  });
}
const rows = (wrapper: ReturnType<typeof mountPalette>) => wrapper.findAll('[data-testid="command-palette-item"]');

describe("CommandPalette", () => {
  it("关闭时不渲染；打开时渲染可用命令（禁用项不出现）并聚焦输入框", async () => {
    const closed = mountPalette(false);
    expect(closed.find('[data-testid="command-palette"]').exists()).toBe(false);
    const wrapper = mountPalette();
    await wrapper.vm.$nextTick();
    expect(rows(wrapper).map((row) => row.attributes("data-command-id"))).toEqual(["module:api", "module:test", "api:1", "api:2"]);
    expect(wrapper.find('[data-testid="command-palette-input"]').attributes("aria-activedescendant")).toBeTruthy();
    expect(wrapper.find('[data-testid="command-palette-item"]').attributes("aria-selected")).toBe("true");
  });

  it("输入关键字过滤：标题命中优先于关键词命中", async () => {
    const wrapper = mountPalette();
    const input = wrapper.get('[data-testid="command-palette-input"]');
    await input.setValue("订单");
    expect(rows(wrapper).map((row) => row.attributes("data-command-id"))).toEqual(["api:2"]);
    await input.setValue("users");
    expect(rows(wrapper).map((row) => row.attributes("data-command-id"))).toEqual(["api:1"]);
    await input.setValue("不存在的关键字");
    expect(rows(wrapper)).toHaveLength(0);
    expect(wrapper.find('[data-testid="command-palette-empty"]').exists()).toBe(true);
  });

  it("方向键移动活动项并可循环，Enter 执行活动项，Esc 关闭", async () => {
    const wrapper = mountPalette();
    const root = wrapper.get('[data-testid="command-palette"]');
    await root.trigger("keydown", { key: "ArrowDown" });
    expect(rows(wrapper)[1]!.attributes("aria-selected")).toBe("true");
    await root.trigger("keydown", { key: "ArrowUp" });
    await root.trigger("keydown", { key: "ArrowUp" });
    expect(rows(wrapper)[3]!.attributes("aria-selected")).toBe("true");
    await root.trigger("keydown", { key: "Enter" });
    expect(wrapper.emitted("run")).toEqual([["api:2"]]);
    await root.trigger("keydown", { key: "Escape" });
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("点击条目执行对应命令；点击遮罩关闭", async () => {
    const wrapper = mountPalette();
    await rows(wrapper)[1]!.trigger("click");
    expect(wrapper.emitted("run")).toEqual([["module:test"]]);
    await wrapper.get(".palette-mask").trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });
});
