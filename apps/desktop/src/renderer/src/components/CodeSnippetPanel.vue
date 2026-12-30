<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from "vue";
import { message } from "ant-design-vue";
import { CheckOutlined, CopyOutlined } from "@ant-design/icons-vue";
import { generateRequestSnippet } from "@apitern/core/design/document";
import type { DocumentApi, RequestSnippetLanguage } from "@apitern/core";
import { useI18n } from "vue-i18n";

const props = defineProps<{ api: DocumentApi }>();
const { t, locale } = useI18n();

function diagnosticText(code: string, fallback: string) {
  if (locale.value !== "zh-CN") return fallback;
  const request = props.api.request;
  if (request.protocol === "http") {
    if (code === "SNIPPET_FETCH_BODY_UNSUPPORTED") return `fetch 无法发送带正文的 ${request.method} 请求。`;
    if (code === "SNIPPET_POWERSHELL_CONTENT_TYPE_DISABLED") {
      const alternative = request.method === "GET" || request.method === "HEAD" ? "cURL" : "cURL 或 fetch";
      return `PowerShell 可能自动添加已禁用的 Content-Type。请改用 ${alternative}。`;
    }
  }
  if (code === "SNIPPET_JSON_MEDIA_TYPE_INVALID") return "请选择具体的 JSON 媒体类型或手动指定 Content-Type 请求头。";
  return fallback;
}
const language = ref<RequestSnippetLanguage>("curl-posix");
const snippet = computed(() => generateRequestSnippet(props.api, language.value));
const copied = ref(false);
let copiedTimer: ReturnType<typeof setTimeout> | undefined;

async function copySnippet() {
  if (!snippet.value.code) return;
  try {
    await navigator.clipboard.writeText(snippet.value.code);
    copied.value = true;
    if (copiedTimer) clearTimeout(copiedTimer);
    copiedTimer = setTimeout(() => { copied.value = false; }, 1600);
    void message.success(t("design.snippetCopied"));
  } catch {
    void message.error(t("design.snippetCopyFailed"));
  }
}

onBeforeUnmount(() => { if (copiedTimer) clearTimeout(copiedTimer); });
</script>

<template>
  <section class="code-snippet" data-testid="code-snippet-panel">
    <header class="snippet-header">
      <h3 class="snippet-title">{{ t("design.snippetLanguage") }}</h3>
      <div class="snippet-languages" role="group" :aria-label="t('design.snippetLanguage')">
        <button type="button" class="snippet-pill" :class="{ active: language === 'curl-posix' }" :aria-pressed="language === 'curl-posix'"
          data-testid="snippet-language-curl" @click="language = 'curl-posix'">{{ t("design.snippetLanguages.curl") }}</button>
        <button type="button" class="snippet-pill" :class="{ active: language === 'powershell' }" :aria-pressed="language === 'powershell'"
          data-testid="snippet-language-powershell" @click="language = 'powershell'">{{ t("design.snippetLanguages.powershell") }}</button>
        <button type="button" class="snippet-pill" :class="{ active: language === 'javascript-fetch' }" :aria-pressed="language === 'javascript-fetch'"
          data-testid="snippet-language-javascript" @click="language = 'javascript-fetch'">{{ t("design.snippetLanguages.javascript") }}</button>
      </div>
      <div class="snippet-actions">
        <span v-if="copied" class="snippet-copied" role="status" data-testid="snippet-copied"><CheckOutlined /> {{ t("design.snippetCopied") }}</span>
        <button type="button" class="snippet-copy" data-testid="snippet-copy" :disabled="!snippet.code" @click="copySnippet"><CopyOutlined /> {{ t("design.snippetCopy") }}</button>
      </div>
    </header>
    <!-- 语言状态的兼容入口：原生 select 保留既有 testid 与取值契约，视觉与键盘交互由上方胶囊页签承载 -->
    <select id="snippet-language" v-model="language" data-testid="snippet-language" hidden aria-hidden="true" tabindex="-1">
      <option value="curl-posix">{{ t("design.snippetLanguages.curl") }}</option>
      <option value="powershell">{{ t("design.snippetLanguages.powershell") }}</option>
      <option value="javascript-fetch">{{ t("design.snippetLanguages.javascript") }}</option>
    </select>
    <p v-if="snippet.code" class="snippet-help">{{ t("design.snippetPlaceholderHelp") }}</p>
    <pre v-if="snippet.code" class="snippet-code" data-testid="snippet-code"><code>{{ snippet.code }}</code></pre>
    <p v-else-if="api.request.protocol !== 'http'" class="snippet-unsupported" data-testid="snippet-unsupported">{{ t("design.snippetUnsupported") }}</p>
    <ul v-if="api.request.protocol === 'http' && snippet.diagnostics.length" class="snippet-diagnostics" data-testid="snippet-diagnostics">
      <li v-for="(diagnostic, index) in snippet.diagnostics" :key="`${diagnostic.code}:${diagnostic.path}:${index}`" :class="`diagnostic-${diagnostic.severity}`">
        {{ diagnosticText(diagnostic.code, diagnostic.message) }} <code v-if="diagnostic.path">{{ diagnostic.path }}</code>
      </li>
    </ul>
  </section>
</template>

<style scoped>
/* ==========================================================================
   代码片段面板：卡片 + 语言页签胶囊 + 复制动作 + 次级代码表面
   颜色一律取自 styles/theme.css 语义令牌（亮暗双主题通用）。
   ========================================================================== */
.code-snippet {
  display: flex; flex-direction: column; gap: 8px; min-width: 0;
  padding: 12px 14px; border: 1px solid var(--border); border-radius: var(--radius-lg);
  background: var(--bg); box-shadow: var(--shadow-xs);
}
.snippet-header { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.snippet-title { margin: 0; flex: none; color: var(--text-secondary); font-size: 11px; font-weight: 600; letter-spacing: .02em; }
.snippet-languages { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; min-width: 0; }
.snippet-pill {
  height: 26px; padding: 0 10px; border: 1px solid transparent; border-radius: var(--radius-full);
  background: transparent; color: var(--text-muted);
  font: inherit; font-size: 12px; cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std);
}
.snippet-pill:hover { background: var(--hover); color: var(--text); }
.snippet-pill.active { background: var(--accent-weak); border-color: var(--accent-border); color: var(--accent); font-weight: 600; }
.snippet-pill:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.snippet-actions { display: flex; align-items: center; gap: 8px; margin-inline-start: auto; }
.snippet-copy {
  display: inline-flex; align-items: center; gap: 4px; height: 26px; padding: 0 10px;
  border: 1px solid var(--border); border-radius: var(--radius-sm); background: var(--bg); color: var(--text-secondary);
  box-shadow: var(--shadow-xs); font: inherit; font-size: 12px; cursor: pointer;
  transition: background-color var(--dur-fast) var(--ease-std), border-color var(--dur-fast) var(--ease-std), color var(--dur-fast) var(--ease-std);
}
.snippet-copy:hover:not(:disabled) { border-color: var(--accent-border); background: var(--accent-weak); color: var(--accent); }
.snippet-copy:focus-visible { outline: 2px solid var(--accent); outline-offset: 1px; }
.snippet-copy:disabled { opacity: .5; cursor: not-allowed; box-shadow: none; }
.snippet-copied { display: inline-flex; align-items: center; gap: 4px; color: var(--pass); font-size: 11px; font-weight: 600; }
.snippet-help { margin: 0; color: var(--text-muted); font-size: 12px; }
.snippet-code {
  margin: 0; padding: 10px 12px; border: 1px solid var(--border); border-radius: var(--radius-sm);
  background: var(--workbench-code); color: var(--text);
  font-family: var(--font-mono); font-size: 12px; line-height: 1.6;
  overflow: auto; white-space: pre; max-height: 320px;
}
.snippet-code code { font: inherit; }
.snippet-unsupported { margin: 0; color: var(--text-muted); font-size: 12px; }
.snippet-diagnostics { margin: 0; padding-inline-start: 18px; color: var(--text-muted); font-size: 12px; }
.snippet-diagnostics code { font-family: var(--font-mono); font-size: 11.5px; }
.diagnostic-error { color: var(--fail); }
.diagnostic-warning { color: var(--warn); }
</style>
