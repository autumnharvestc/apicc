// @vitest-environment jsdom
import { afterEach, expect, it } from 'vitest';
import { enableAutoUnmount, mount } from '@vue/test-utils';
import AiModels from '../../../src/renderer/src/components/ai/AiModels.vue';
import { createI18nInstance } from '../../../src/renderer/src/i18n/index.js';
import { createAiStore } from '../../../src/renderer/src/stores/ai.js';
import { useEditorStore } from '../../../src/renderer/src/stores/editor.js';
import { createSafeAiSettingsFixture } from '../fixtures/aiSettings.js';
enableAutoUnmount(afterEach);
it('uses readable AI protocol and structured-output labels without changing their persisted values', async () => {
  const { api } = createSafeAiSettingsFixture();
  const ai = createAiStore({ api, editor: useEditorStore(api, () => ({ root: '', readOnly: false })), storage: localStorage }); await ai.init();
  const { i18n } = createI18nInstance(); i18n.global.locale.value = 'zh-CN';
  const view = mount(AiModels, { props: { ai }, global: { plugins: [i18n] } });
  expect(view.get('[data-testid="model-protocol"] option[value="openai-chat-completions"]').text()).toBe('OpenAI Chat Completions');
  const schema = view.get('option[value="json-schema"]'); expect(schema.text()).toBe('JSON Schema（结构约束）');
  i18n.global.locale.value = 'en'; await view.vm.$nextTick();
  expect(schema.text()).toBe('JSON Schema (structured output)');
});
