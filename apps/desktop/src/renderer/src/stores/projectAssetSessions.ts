import { shallowReactive } from "vue";
import type { DraftLink, Place } from "./navigation.js";
import {
  assetDraftText, createProjectAssetDrafts, discardProjectAssetDrafts, hasAssetControlDrafts, hasProjectAssetDrafts,
  type ProjectAssetDrafts,
} from "./assetDrafts.js";

// The asset cache follows the active project. Editing sessions live until their
// owning project tab is closed, even while its modal or editor is unmounted.
export function createAssetSessions() {
  const sessions = shallowReactive(new Map<string, ProjectAssetDrafts>());
  return {
    forKey(key: string) {
      let drafts = sessions.get(key);
      if (!drafts) {
        drafts = createProjectAssetDrafts();
        sessions.set(key, drafts);
      }
      return drafts;
    },
    hasDrafts: (key: string) => hasProjectAssetDrafts(sessions.get(key)),
    saving: (key: string) => !!sessions.get(key)?.pending.size,
    evict(key: string) {
      const drafts = sessions.get(key);
      if (drafts) discardProjectAssetDrafts(drafts);
      sessions.delete(key);
    },
  };
}

export const modelScope = (id: string) => `model.${id}.schema`;
export const componentScope = (key: string) => `component.${key}`;
export function modelDirty(owner: ProjectAssetDrafts, id: string) {
  const draft = owner.models.get(id);
  return !!draft && (assetDraftText(draft.value) !== draft.baseline || hasAssetControlDrafts(owner, modelScope(id)));
}
export function componentDirty(owner: ProjectAssetDrafts, key: string) {
  const draft = owner.components.get(key);
  return !!draft && (draft.text !== draft.baseline || hasAssetControlDrafts(owner, componentScope(key)));
}

export function projectAssetLinks(owner: ProjectAssetDrafts, t: (key: string) => string): DraftLink[] {
  const items: DraftLink[] = [];
  function append(id: string, title: string, scope: string) {
    const busy = owner.pending.has(id);
    items.push({
      key: "asset:" + id, place: { view: "api", pane: "assets", id, title }, blocked: busy,
      status: busy ? t("nav.saving") : hasAssetControlDrafts(owner, scope, true) ? t("nav.invalidDraft") : t("contract.projectAssets"),
    });
  }
  for (const [id, draft] of owner.models) {
    if (modelDirty(owner, id)) append("model:" + id, t("contract.models") + " · " + (draft.value.name || t("contract.newModel")), modelScope(id));
  }
  for (const [key, draft] of owner.components) {
    if (componentDirty(owner, key)) append(key, t("contract.componentKind." + key.split(":")[0]) + " · " + (draft.value?.name || t("contract.newComponent")), componentScope(key));
  }
  return items;
}

// Ordinary history visits can return to clean assets. Unsaved links must
// resolve to the same still-dirty identity or be treated as unavailable.
export function projectAssetPlace(owner: ProjectAssetDrafts, t: (key: string) => string): Place {
  const component = owner.activeSection === "components";
  const key = component ? owner.selectedComponentKey : "model:" + owner.selectedModelId;
  const asset = component ? owner.components.get(key)?.value : owner.models.get(owner.selectedModelId)?.value;
  return { view: "api", pane: "assets", id: "visit:" + key, title: asset?.name || t("contract.projectAssets") };
}

export function selectAssetLink(owner: ProjectAssetDrafts, id?: string): boolean {
  if (!id) return false;
  const history = id.startsWith("visit:");
  if (history) id = id.slice(6);
  if (id.startsWith("model:")) {
    const modelId = id.slice(6);
    if (history ? !owner.models.has(modelId) : !modelDirty(owner, modelId)) return false;
    owner.selectedModelId = modelId;
    owner.activeSection = "models";
  } else {
    if (history ? !owner.components.has(id) : !componentDirty(owner, id)) return false;
    owner.selectedComponentKey = id;
    owner.activeSection = "components";
  }
  return true;
}
