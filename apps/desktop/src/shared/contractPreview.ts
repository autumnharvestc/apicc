import { createProjectAssetContext } from "@apitern/core/assets/context";
import { sameProjectSaveValue } from "@apitern/core/collaboration/project-save";
import type { ApiAsset, ContractProject } from "@apitern/core";

type Definitions = Pick<ContractProject, "models" | "components">;
export interface ContractPreview extends Definitions { kind: "append-contract-cases" }
export type ApiSavePreview = ContractPreview | { kind: "update-contract-boundaries"; ids: string[] };

// Only the saved contract informs generation. Unrelated models and existing case
// overrides must not invalidate the preview.
export function contractPreview(projectId: string, api: ApiAsset, definitions: Definitions): ContractPreview {
  const { models, components } = createProjectAssetContext({
    projectId, assets: [{ ...api, cases: [] }], models: definitions.models, components: definitions.components,
  }).dependencyClosure(api.contract.id);
  return { kind: "append-contract-cases", models, components };
}

export function assertContractPreview(preview: ContractPreview, current: ContractPreview) {
  if (!sameProjectSaveValue(preview, current)) throw Error("contract-stale");
}
