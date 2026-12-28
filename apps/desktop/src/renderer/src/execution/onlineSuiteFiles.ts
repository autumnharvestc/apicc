import { computed, onBeforeUnmount, ref, watch } from "vue";
import type { OnlineExecutionStore } from "../stores/onlineExecution.js";
import type { SuitePlanPreview } from "./launch.js";

export interface SuiteFileRow {
  path: string;
  refId?: string;
  version?: string;
  hash?: string;
  name?: string;
  issue?: "quality.fileUnbound" | "onlineMaterials.missing" | "onlineMaterials.stale";
}

// Only files referenced by the resolved cases belong to the review. A project
// revision does not cover temporary bindings, attachment bytes or permissions.
function describe(plan: SuitePlanPreview | undefined, execution: OnlineExecutionStore | undefined) {
  if (!plan?.scale?.needsFile) return;
  const metadata = execution?.materialMetadata;
  const access = metadata?.capabilities;
  const paths = plan.scale.filePaths;
  const issue = !metadata || !paths.length ? "quality.filesUnavailable"
    : !access?.includes("material.read") ? "onlineMaterials.noAccess"
    : !access.includes("task.execute") ? "quality.filesDenied" : undefined;
  const available = new Map(metadata?.attachments.map(file => [file.refId, file]));
  const rows: SuiteFileRow[] = issue ? [] : paths.map(path => {
    const bindings = execution!.materials.attachmentPaths;
    const selected = Object.hasOwn(bindings, path) ? bindings[path] : undefined;
    if (!selected) return { path, issue: "quality.fileUnbound" };
    const file = available.get(selected.refId);
    if (!file) return { path, issue: "onlineMaterials.missing" };
    if (file.version !== selected.version || file.hash !== selected.hash) return { path, issue: "onlineMaterials.stale" };
    return { path, ...selected, name: file.fileName };
  });
  const key = JSON.stringify([execution?.context, execution?.location, execution?.environmentId,
    execution?.visible, execution?.projectAccessLost, execution?.hasProjectUpdates, plan.definitionRevision,
    plan.suiteId, plan.environmentId, plan.allowDraft, issue, rows]);
  return { key, rows, issue, ready: !issue && rows.every(row => !row.issue) };
}

export function useOnlineSuiteFiles(plan: () => SuitePlanPreview | undefined,
  execution: () => OnlineExecutionStore | undefined, clearConsent: () => void) {
  const scope = computed(() => describe(plan(), execution()));
  const displayed = ref<string>(), checking = ref(false);
  let epoch = 0;
  function cancel() {
    epoch++;
    displayed.value = undefined;
    clearConsent();
  }
  watch(() => scope.value?.key, (_, previous) => {
    if (previous !== undefined) cancel();
  }, { flush: "sync" });
  onBeforeUnmount(() => { epoch++; });
  function review() {
    epoch++;
    displayed.value = scope.value?.key;
  }
  const reviewed = computed(() => !!scope.value && displayed.value === scope.value.key);
  const blocked = computed(() => !!scope.value && (!scope.value.ready || !reviewed.value));
  async function verify() {
    const owner = execution(), captured = epoch;
    if (!owner || checking.value || !reviewed.value || !scope.value?.ready) return false;
    const before = owner.materialMetadata;
    checking.value = true;
    try {
      // The server validates exact versions again during preparation. Refresh here
      // to catch changes by another member before creating even a pending run.
      await owner.reloadMaterials();
      if (captured !== epoch || owner !== execution()) return false;
      if (owner.materialMetadata === before) { cancel(); return false; } // Superseded read.
      return owner.visible && !owner.projectAccessLost && !owner.hasProjectUpdates && !blocked.value;
    } catch {
      if (captured === epoch) cancel();
      return false;
    } finally { checking.value = false; }
  }
  return { scope, reviewed, blocked, checking, review, cancel, verify };
}
