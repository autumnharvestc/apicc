<script setup lang="ts">
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import type { DocumentApi, DocumentProjection } from "@apitern/core";
import type { DesignPreviewResult } from "../../../shared/design.js";
import CodeSnippetPanel from "./CodeSnippetPanel.vue";

const props = defineProps<{
  status: "idle" | "loading" | "ready" | "invalid" | "conflict";
  result: DesignPreviewResult | null;
  projection?: DocumentProjection | null;
  error?: string;
}>();
const { t, te, locale } = useI18n();
function diagnosticText(diagnostic:{code:string;message:string}){
  if(locale.value==="zh-CN" && diagnostic.code==="OPENAPI_XML_PATHS_OMITTED")return "无法将 XML 路径、属性和命名空间规则导出为 JSON 属性。";
  if(locale.value==="zh-CN" && diagnostic.code==="OPENAPI_UPLOAD_RULES_OMITTED")return "该格式无法保留文件上传约束。";
  return diagnostic.message;
}
const enumLabel = (prefix: string, value: string) => te(`${prefix}.${value}`) ? t(`${prefix}.${value}`) : value;
const ready = computed(() => props.result?.status === "ready" ? props.result : null);
const document = computed(() => props.projection ?? ready.value?.projection);
const diagnostics = computed(() => ready.value?.diagnostics ?? document.value?.diagnostics ?? []);

type Parameter = DocumentApi["request"]["pathParams"][number];
function parametersFor(api: DocumentApi): Array<{ label: string; rows: Parameter[] }> {
  const request = api.request;
  return [
    { label: t("design.parameter.path"), rows: request.pathParams },
    { label: t("design.parameter.query"), rows: request.query },
    { label: t("design.parameter.header"), rows: request.headers },
    { label: t("design.parameter.cookie"), rows: request.cookies },
  ].filter((group) => group.rows.length > 0);
}

function authDescription(api: DocumentApi): string {
  const auth = api.request.auth;
  switch (auth.kind) {
    case "none": return t("design.authNone");
    case "bearer": return t("design.authBearerPlaceholder");
    case "basic": return t("design.authBasicPlaceholder");
    case "apikey": return t("design.authApiKeyPlaceholder", { name: auth.name, placement: auth.placement });
    case "unresolved": return t("design.authUnresolvedComponent", { id: auth.componentId });
  }
}

function modelReferences(value: unknown): Array<{ id: string; name: string }> {
  const ids = new Set<string>();
  const visit = (node: unknown): void => {
    if (node === null || typeof node !== "object") return;
    if (Array.isArray(node)) { node.forEach(visit); return; }
    const record = node as Record<string, unknown>;
    if (record.kind === "modelRef" && typeof record.modelId === "string") ids.add(record.modelId);
    Object.values(record).forEach(visit);
  };
  visit(value);
  return [...ids].map((id) => ({ id, name: document.value?.apis.flatMap((api) => api.models).find((model) => model.id === id)?.name ?? id }));
}

function parameterName(parameter: Parameter): string {
  return parameter.kind === "unresolved" ? t("design.missingParameter", { id: parameter.componentId }) : parameter.name;
}

function parameterValue(parameter: Parameter): string {
  return parameter.kind === "unresolved" ? "—" : parameter.value ?? "—";
}

function pretty(value: unknown): string { return JSON.stringify(value, null, 2); }
</script>

<template>
  <section class="document-preview" data-testid="design-document-preview" :data-status="status" aria-live="polite">
    <header class="preview-heading">
      <strong>{{ t('design.previewTitle') }}</strong>
      <span class="status" :class="'status-' + status" data-testid="design-preview-status">{{ t('design.previewStatus.' + status) }}</span>
    </header>

    <p v-if="status === 'idle'" class="state-note">{{ t('design.previewIdle') }}</p>
    <p v-else-if="status === 'loading'" class="state-note is-loading" role="status">{{ t('design.previewLoading') }}</p>
    <p v-else-if="error" class="error" role="alert">{{ error }}</p>

    <template v-if="document">
      <dl v-if="ready" class="provenance" data-testid="design-preview-provenance">
        <dt>{{ t('design.previewSource') }}</dt><dd>{{ t('design.previewSourceDraft') }}</dd>
        <dt>{{ t('design.savedRevision') }}</dt><dd data-testid="design-saved-revision"><details class="fingerprint"><summary :title="ready.sourceProjectRevision">{{ ready.sourceProjectRevision?.slice(0, 12) }} · {{ t('scheduleOriginal.fingerprint') }}</summary><code>{{ ready.sourceProjectRevision }}</code></details></dd>
        <dt>{{ t('design.projectionRevision') }}</dt><dd><details class="fingerprint"><summary :title="ready.projection.sourceProjectRevision">{{ ready.projection.sourceProjectRevision?.slice(0, 12) }} · {{ t('scheduleOriginal.fingerprint') }}</summary><code>{{ ready.projection.sourceProjectRevision }}</code></details></dd>
        <dt>{{ t('design.apiRevision') }}</dt><dd><details class="fingerprint"><summary :title="ready.sourceApiRevision">{{ ready.sourceApiRevision?.slice(0, 12) }} · {{ t('scheduleOriginal.fingerprint') }}</summary><code>{{ ready.sourceApiRevision }}</code></details></dd>
      </dl>

      <article v-for="api in document.apis" :key="api.contractId" class="document-api" data-testid="design-readable-document">
        <header class="api-head">
          <h3>{{ api.metadata.name }}</h3>
          <p v-if="api.metadata.description" class="description">{{ api.metadata.description }}</p>
        </header>

        <section class="document-section">
          <h4>{{ t('design.metadataSection') }}</h4>
          <dl class="metadata-grid">
            <dt>{{ t('design.apiName') }}</dt><dd>{{ api.metadata.name }}</dd>
            <dt>{{ t('design.description') }}</dt><dd>{{ api.metadata.description || '—' }}</dd>
            <dt>{{ t('design.version') }}</dt><dd>{{ api.metadata.version || '—' }}</dd>
            <dt>{{ t('design.lifecycle') }}</dt><dd data-testid="document-lifecycle">{{ enumLabel('desktopPresentation.status', api.metadata.status) }}</dd>
            <dt>{{ t('design.tags') }}</dt><dd>{{ api.metadata.tags.join(', ') || '—' }}</dd>
            <dt>{{ t('design.collection') }}</dt><dd>{{ api.collection.name }}</dd>
            <dt>{{ t('design.folders') }}</dt><dd>{{ api.folders.map((folder) => folder.name).join(' / ') || '—' }}</dd>
          </dl>
        </section>

        <section class="document-section">
          <h4>{{ t('design.requestSection') }}</h4>
          <p class="request-line">
            <span class="protocol-badge">{{ api.request.protocol.toUpperCase() }}</span>
            <span v-if="api.request.protocol !== 'websocket'" class="method-badge" :class="'m-' + api.request.method.toLowerCase()">{{ api.request.method }}</span>
            <code class="request-url">{{ api.request.baseUrl }}{{ api.request.path }}</code>
          </p>
          <p class="auth-line">{{ t('design.authKind') }}: {{ authDescription(api) }}</p>
          <div v-for="group in parametersFor(api)" :key="group.label" class="parameter-group">
            <h5>{{ group.label }}</h5>
            <div class="table-scroll">
              <table>
                <thead><tr><th>{{ t('design.parameter.name') }}</th><th>{{ t('design.parameter.value') }}</th><th>{{ t('design.required') }}</th><th>{{ t('design.enabled') }}</th><th>{{ t('design.description') }}</th><th>{{ t('contract.schema') }}</th></tr></thead>
                <tbody>
                  <tr v-for="parameter in group.rows" :key="parameter.id">
                    <td class="mono">{{ parameterName(parameter) }}</td>
                    <td class="preserve-whitespace">{{ parameterValue(parameter) }}</td>
                    <td>{{ parameter.kind === 'unresolved' ? '—' : parameter.required ? t('design.yes') : t('design.no') }}</td>
                    <td>{{ parameter.kind === 'unresolved' ? '—' : parameter.enabled ? t('design.yes') : t('design.no') }}</td>
                    <td>{{ parameter.kind === 'unresolved' ? '—' : parameter.description || '—' }}</td>
                    <td v-if="parameter.kind !== 'unresolved'">
                      <details class="definition-details">
                        <summary>{{ t('contract.schema') }}</summary>
                        <pre class="definition-code" data-testid="document-parameter-schema">{{ pretty(parameter.schema) }}</pre>
                      </details>
                      <p v-if="modelReferences(parameter.schema).length" class="model-references">
                        <a v-for="reference in modelReferences(parameter.schema)" :key="reference.id" :href="'#model-' + reference.id">{{ reference.name }}</a>
                      </p>
                    </td>
                    <td v-else>—</td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <div class="body-definition">
            <h5>{{ t('design.bodySection') }}</h5>
            <template v-if="api.request.protocol === 'http'">
              <p v-if="api.request.body.kind === 'none'" class="state-note">{{ t('design.noBody') }}</p>
              <template v-else-if="api.request.body.kind === 'json' || api.request.body.kind === 'xml' || api.request.body.kind === 'text'">
                <pre class="definition-code">{{ api.request.body.content }}</pre>
                <template v-if="api.request.body.schema">
                  <details class="definition-details">
                    <summary>{{ t('design.bodySchema') }}</summary>
                    <pre class="definition-code" data-testid="document-body-schema">{{ pretty(api.request.body.schema) }}</pre>
                  </details>
                  <p v-if="modelReferences(api.request.body.schema).length" class="model-references">
                    <a v-for="reference in modelReferences(api.request.body.schema)" :key="reference.id" :href="'#model-' + reference.id">{{ reference.name }}</a>
                  </p>
                </template>
              </template>
              <template v-else-if="api.request.body.kind === 'graphql'">
                <p v-if="api.request.body.operationName">{{ t('design.graphqlOperationName') }}: {{ api.request.body.operationName }}</p>
                <pre class="definition-code">{{ api.request.body.query }}</pre>
                <pre v-if="api.request.body.variables" class="definition-code">{{ api.request.body.variables }}</pre>
              </template>
              <div v-else-if="api.request.body.kind === 'urlencoded'" class="table-scroll">
                <table><thead><tr><th>{{ t('design.parameter.name') }}</th><th>{{ t('design.parameter.value') }}</th><th>{{ t('design.enabled') }}</th></tr></thead>
                  <tbody><tr v-for="field in api.request.body.fields" :key="field.id"><td class="mono">{{ field.name }}</td><td class="preserve-whitespace">{{ field.value }}</td><td>{{ field.enabled ? t('design.yes') : t('design.no') }}</td></tr></tbody>
                </table>
              </div>
              <div v-else-if="api.request.body.kind === 'multipart'" class="table-scroll">
                <table><thead><tr><th>{{ t('design.parameter.name') }}</th><th>{{ t('design.kind') }}</th><th>{{ t('design.parameter.value') }}</th><th>{{ t('design.contentType') }}</th><th>{{ t('design.enabled') }}</th></tr></thead>
                  <tbody><tr v-for="entry in api.request.body.entries" :key="entry.id"><td class="mono">{{ entry.name }}</td><td>{{ entry.kind }}</td><td>{{ entry.kind === 'file' ? (entry.filename || t('design.userSuppliedFile')) : entry.value }}</td><td>{{ entry.kind === 'file' ? (entry.contentType || '—') : '—' }}</td><td>{{ entry.enabled ? t('design.yes') : t('design.no') }}</td></tr></tbody>
                </table>
              </div>
              <p v-else-if="api.request.body.kind === 'binary'">{{ t('design.binaryFile') }}<template v-if="api.request.body.contentType"> · {{ api.request.body.contentType }}</template>{{ t('design.binaryFileRequired') }}</p>
            </template>
            <pre v-else-if="api.request.protocol === 'soap'" class="definition-code">{{ api.request.envelope }}</pre>
            <pre v-else class="definition-code">{{ api.request.message || '—' }}</pre>
          </div>
          <CodeSnippetPanel :api="api" />
        </section>

        <section v-if="api.responses.length" class="document-section">
          <h4>{{ t('design.responseSection') }}</h4>
          <article v-for="(response, responseIndex) in api.responses" :key="response.id" class="response-card">
            <template v-if="response.kind === 'unresolved'">
              <h5>{{ t('design.unresolvedResponse', { index: responseIndex + 1 }) }}</h5>
              <p class="state-note">{{ t('design.missingComponent', { id: response.componentId }) }}</p>
            </template>
            <template v-else>
              <h5><span class="status-code">{{ response.status }}</span><span v-if="response.description"> · {{ response.description }}</span></h5>
              <div v-if="Object.keys(response.headers).length" class="table-scroll">
                <table><thead><tr><th>{{ t('design.parameter.name') }}</th><th>{{ t('design.parameter.value') }}</th></tr></thead><tbody>
                  <tr v-for="(value, name) in response.headers" :key="name"><td class="mono">{{ name }}</td><td class="preserve-whitespace">{{ value }}</td></tr>
                </tbody></table>
              </div>
              <div v-for="(content, mediaType) in response.content" :key="mediaType" class="response-content">
                <h6 class="media-type">{{ mediaType }}</h6>
                <details v-if="content.schema" class="definition-details">
                  <summary>{{ t('contract.schema') }}</summary>
                  <pre class="definition-code">{{ pretty(content.schema) }}</pre>
                </details>
                <template v-for="(example, index) in content.examples" :key="example.id">
                  <p v-if="example.kind === 'unresolved'" class="state-note">{{ t('design.missingExample', { id: example.componentId }) }}</p>
                  <details v-else class="definition-details" data-testid="document-response-example">
                    <summary>{{ t('design.example') }} · {{ example.name || index + 1 }}</summary>
                    <pre class="definition-code">{{ typeof example.value === 'string' ? example.value : pretty(example.value) }}</pre>
                  </details>
                </template>
              </div>
            </template>
          </article>
        </section>

        <section v-if="api.models.length" class="document-section">
          <h4>{{ t('design.modelSection') }}</h4>
          <article v-for="model in api.models" :id="'model-' + model.id" :key="model.id" class="model-card">
            <h5>{{ model.name }}</h5>
            <p v-if="model.description" class="description">{{ model.description }}</p>
            <p v-if="modelReferences(model.schema).length" class="model-references">{{ t('design.references') }}
              <a v-for="reference in modelReferences(model.schema)" :key="reference.id" :href="'#model-' + reference.id">{{ reference.name }}</a>
            </p>
            <details class="definition-details">
              <summary>{{ t('contract.schema') }}</summary>
              <pre class="definition-code">{{ pretty(model.schema) }}</pre>
            </details>
          </article>
        </section>

        <section v-if="api.components.length" class="document-section">
          <h4>{{ t('design.componentSection') }}</h4>
          <div class="table-scroll"><table><thead><tr><th>{{ t('design.parameter.name') }}</th><th>{{ t('design.kind') }}</th><th>{{ t('design.description') }}</th><th>{{ t('design.definition') }}</th></tr></thead>
            <tbody><tr v-for="component in api.components" :key="component.id"><td>{{ component.name }}</td><td>{{ enumLabel('contract.componentKind', component.kind) }}</td><td>{{ component.description || '—' }}</td><td><details class="definition-details"><summary>{{ t('desktopPresentation.rawComponent') }}</summary><pre class="definition-code">{{ pretty(component.definition) }}</pre></details></td></tr></tbody>
          </table></div>
        </section>
        <section v-if="api.documentation" class="document-section"><h4>{{ t('design.documentationSection') }}</h4><p class="documentation">{{ api.documentation }}</p></section>
        <ul v-if="api.diagnostics.length" class="diagnostics" data-testid="design-preview-definition-diagnostics">
          <li v-for="(diagnostic, index) in api.diagnostics" :key="diagnostic.code + ':' + diagnostic.path + ':' + index" :class="'diagnostic-' + diagnostic.severity"><span class="diag-message">{{ diagnosticText(diagnostic) }}</span> <code v-if="diagnostic.path">{{ diagnostic.path }}</code></li>
        </ul>
      </article>
      <ul v-if="diagnostics.length" class="diagnostics" data-testid="design-preview-diagnostics">
        <li v-for="(diagnostic, index) in diagnostics" :key="diagnostic.code + ':' + diagnostic.path + ':' + index" :class="'diagnostic-' + diagnostic.severity"><span class="diag-message">{{ diagnosticText(diagnostic) }}</span> <code v-if="diagnostic.path">{{ diagnostic.path }}</code></li>
      </ul>
    </template>

    <template v-else-if="result?.status === 'invalid'">
      <ul class="diagnostics" data-testid="design-preview-diagnostics">
        <li v-for="(diagnostic, index) in result.diagnostics" :key="diagnostic.code + ':' + diagnostic.path + ':' + index" class="diagnostic-error"><span class="diag-message">{{ diagnosticText(diagnostic) }}</span> <code v-if="diagnostic.path">{{ diagnostic.path }}</code></li>
      </ul>
    </template>
    <template v-else-if="result?.status === 'conflict'">
      <p class="error" data-testid="design-preview-conflict">{{ t('design.conflict.' + result.code) }}</p>
      <dl class="provenance"><dt>{{ t('design.savedRevision') }}</dt><dd><details class="fingerprint"><summary :title="result.sourceProjectRevision">{{ result.sourceProjectRevision?.slice(0, 12) }} · {{ t('scheduleOriginal.fingerprint') }}</summary><code>{{ result.sourceProjectRevision }}</code></details></dd><dt v-if="result.currentSourceProjectRevision">{{ t('design.currentRevision') }}</dt><dd v-if="result.currentSourceProjectRevision"><details class="fingerprint"><summary :title="result.currentSourceProjectRevision">{{ result.currentSourceProjectRevision?.slice(0, 12) }} · {{ t('scheduleOriginal.fingerprint') }}</summary><code>{{ result.currentSourceProjectRevision }}</code></details></dd></dl>
      <ul v-if="result.diagnostics.length" class="diagnostics"><li v-for="(diagnostic, index) in result.diagnostics" :key="diagnostic.code + ':' + index"><span class="diag-message">{{ diagnosticText(diagnostic) }}</span></li></ul>
    </template>
  </section>
</template>

<style scoped>
.document-preview { display: grid; gap: 12px; min-width: 0; padding: 12px 0 4px; border-top: 1px solid var(--divider); color: var(--text); font-size: var(--font-size-md); }
.preview-heading { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: var(--font-size-lg); }
.preview-heading strong { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.status { display: inline-flex; align-items: center; gap: 5px; height: 22px; padding: 0 10px; border: 1px solid var(--border); border-radius: var(--radius-full); background: var(--subtle); color: var(--text-muted); font-size: var(--font-size-xs); font-weight: 600; white-space: nowrap; }
.status::before { content: ""; width: 6px; height: 6px; border-radius: 50%; background: currentColor; }
.status-ready { border-color: var(--pass-border); background: var(--pass-weak); color: var(--pass); }
.status-invalid, .status-conflict { border-color: var(--fail-border); background: var(--fail-weak); color: var(--fail); }
.status-loading { border-color: var(--info-border); background: var(--info-weak); color: var(--info); }
.state-note { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); }
.state-note.is-loading { color: var(--info); }
.error { margin: 0; padding: 8px 10px; border: 1px solid var(--fail-border); border-radius: var(--radius-sm); background: var(--fail-weak); color: var(--fail); font-size: var(--font-size-sm); overflow-wrap: anywhere; }

.provenance, .metadata-grid { display: grid; grid-template-columns: minmax(110px, 160px) minmax(0, 1fr); gap: 6px 16px; margin: 0; font-size: var(--font-size-sm); }
.provenance { padding: 12px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); }
.provenance dt, .metadata-grid dt { color: var(--text-muted); }
.provenance dd, .metadata-grid dd { margin: 0; overflow-wrap: anywhere; }
.provenance dd { font-family: var(--font-mono); }
.fingerprint > summary { color: var(--accent); font-size: var(--font-size-sm); cursor: pointer; }
.fingerprint > summary:hover { color: var(--accent-hover); }
.fingerprint code { display: block; padding: 6px 0 0; overflow-wrap: anywhere; }

.document-api { display: grid; gap: 12px; min-width: 0; padding: 16px; border: 1px solid var(--border); border-radius: var(--radius-lg); background: var(--bg); box-shadow: var(--shadow-xs); }
.api-head { display: grid; gap: 4px; min-width: 0; }
.document-api > .api-head h3 { margin: 0; font-size: var(--font-size-xl); font-weight: 600; overflow-wrap: anywhere; }
.description { margin: 0; color: var(--text-secondary); overflow-wrap: anywhere; }
.document-section { display: grid; gap: 8px; min-width: 0; padding-top: 12px; border-top: 1px solid var(--divider); }
.document-section h4 { margin: 0; font-size: var(--font-size-md); font-weight: 600; }
.document-section h5, .response-card h5, .model-card h5 { margin: 0; font-size: var(--font-size-sm); font-weight: 600; color: var(--text-secondary); }
.response-content h6 { margin: 0; font-size: var(--font-size-sm); font-weight: 600; }
.request-line { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; margin: 0; overflow-wrap: anywhere; }
.request-url { font-family: var(--font-mono); font-size: var(--font-size-sm); }
.auth-line { margin: 0; color: var(--text-secondary); font-size: var(--font-size-sm); overflow-wrap: anywhere; }
.protocol-badge, .method-badge { display: inline-flex; align-items: center; padding: 1px 7px; border: 1px solid var(--border); border-radius: var(--radius-xs); background: var(--subtle); font-family: var(--font-mono); font-size: var(--font-size-xs); font-weight: 600; }
.method-badge { border-color: transparent; background: transparent; color: var(--workbench-method-get); }
.method-badge.m-post { color: var(--workbench-method-post); }
.method-badge.m-put { color: var(--workbench-method-put); }
.method-badge.m-patch { color: var(--workbench-method-patch); }
.method-badge.m-delete { color: var(--workbench-method-delete); }
.parameter-group { display: grid; gap: 4px; min-width: 0; }

.table-scroll { max-height: 28rem; overflow: auto; border: 1px solid var(--border); border-radius: var(--radius-md); background: var(--bg); }
table { width: 100%; border-collapse: collapse; font-size: var(--font-size-sm); }
th, td { padding: 4px 10px; text-align: start; vertical-align: top; overflow-wrap: anywhere; }
thead th { position: sticky; top: 0; z-index: 1; border-bottom: 1px solid var(--border); background: var(--workbench-form-table-head); color: var(--text-muted); font-size: var(--font-size-sm); font-weight: 600; white-space: nowrap; }
tbody tr + tr { border-top: 1px solid var(--divider); }
tbody tr:hover { background: var(--hover); }
.preserve-whitespace { white-space: pre-wrap; overflow-wrap: anywhere; }
.mono { font-family: var(--font-mono); }

.body-definition { display: grid; gap: 6px; min-width: 0; }
.definition-details { min-width: 0; }
.definition-details > summary { color: var(--accent); font-size: var(--font-size-sm); cursor: pointer; }
.definition-details > summary:hover { color: var(--accent-hover); }
.definition-code { max-height: 220px; margin: 4px 0 0; padding: 8px 10px; overflow: auto; border-radius: var(--radius-sm); background: var(--workbench-code); font-family: var(--font-mono); font-size: var(--font-size-sm); line-height: 1.5; white-space: pre-wrap; overflow-wrap: anywhere; }
.response-card, .model-card { display: grid; gap: 6px; min-width: 0; padding: 2px 0 4px 10px; border-inline-start: 2px solid var(--border); }
.response-card h5 span:not(.status-code) { font-weight: 400; color: var(--text-muted); }
.status-code { font-family: var(--font-mono); font-weight: 600; color: var(--text); }
.response-content { display: grid; gap: 6px; min-width: 0; }
.media-type { font-family: var(--font-mono); overflow-wrap: anywhere; }
.document-preview a { color: var(--accent); }
.document-preview a:hover { color: var(--accent-hover); }
.model-references { margin: 0; color: var(--text-muted); font-size: var(--font-size-sm); }
.model-references a { margin-inline-start: 8px; }
.documentation { margin: 0; white-space: pre-wrap; overflow-wrap: anywhere; }
.diagnostics { display: grid; gap: 4px; margin: 0; padding: 0; list-style: none; font-size: var(--font-size-sm); }
.diagnostics li { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; padding: 6px 10px; border: 1px solid var(--border); border-inline-start-width: 3px; border-radius: var(--radius-sm); background: var(--bg); }
.diagnostics li code { font-family: var(--font-mono); color: var(--text-muted); }
.diagnostic-error { border-color: var(--fail-border); border-inline-start-color: var(--fail); color: var(--fail); }
.diagnostic-warning { border-color: var(--warn-border); border-inline-start-color: var(--warn); }
</style>
