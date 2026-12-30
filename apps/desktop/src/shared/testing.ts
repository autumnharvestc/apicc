import { displayCollections } from "./directoryOrder.js";
import { z } from "zod";
import { DatasetAssetSchema, SuiteAssetSchema } from "@apitern/core/schema";
import type { ContractProject, ContractCollection, ContractFolder, AssertOperatorDescriptor, DatasetAsset, SuiteAsset, SuitePreview, SuiteRunOverrides, RunResult } from "@apitern/core";
import { DatasetLocatorSchema, ProjectLocatorSchema, SuiteLocatorSchema } from "./locations.js";
import type { ApiLocator } from "./locations.js";
import { resolveExecutionEnvironment } from "@apitern/core/domain/execution-selection";

export type TestingPane = "api-cases" | "scenario" | "datasets" | "suites";
export const TestingReadInputSchema = z.object({ root: z.string().min(1), project: ProjectLocatorSchema }).strict();
export const TestingContextSchema = TestingReadInputSchema.extend({ revision: z.string().min(1) }).strict();
export type TestingContext = z.infer<typeof TestingContextSchema>;
export const DatasetSaveInputSchema = z.object({ context: TestingContextSchema, locator: DatasetLocatorSchema, asset: DatasetAssetSchema, create: z.boolean().optional() }).strict();
export const SuiteSaveInputSchema = z.object({ context: TestingContextSchema, locator: SuiteLocatorSchema, asset: SuiteAssetSchema, create: z.boolean().optional() }).strict();
export type DatasetSaveInput = z.infer<typeof DatasetSaveInputSchema>;
export type SuiteSaveInput = z.infer<typeof SuiteSaveInputSchema>;
export const TestingDeleteInputSchema = z.object({ context: TestingContextSchema, target: z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("dataset"), locator: DatasetLocatorSchema }).strict(),
  z.object({ kind: z.literal("suite"), locator: SuiteLocatorSchema }).strict(),
]) }).strict();
export type TestingDeleteInput = z.infer<typeof TestingDeleteInputSchema>;
const OverridesSchema = z.object({ environmentId: z.string().optional(), datasetId: z.string().uuid().optional(), failFast: z.boolean().optional(), allowDraft: z.boolean().optional(), reporters: z.array(z.enum(["json", "html", "junit"])).optional() }).strict();
export const SuiteInvocationSchema = z.object({ context: TestingContextSchema, locator: SuiteLocatorSchema, overrides: OverridesSchema.optional(), expectedDataDigest: z.string().min(1).optional(), expectedPreviewDigest: z.string().min(1).optional(), evidenceMode: z.enum(["none", "failures", "all"]).optional(), invocationId: z.string().uuid() }).strict();
export type SuiteInvocation = z.infer<typeof SuiteInvocationSchema>;
export type LocalSuitePreview = SuitePreview & { dataDigest: string; previewDigest: string };
export const EvidenceIdentitySchema = z.object({ projectId: z.string(), definitionRevision: z.string(), locator: z.object({ collectionId: z.string().uuid(), folderIds: z.array(z.string().uuid()), apiId: z.string().uuid(), caseId: z.string(), scope: z.string() }).strict().optional(),
  invocationId: z.string().optional(), parentInvocationId: z.string().optional(), nodeVisitId: z.string().optional(), attempt: z.number().int().min(1).max(5).optional(),
  invocationPath: z.array(z.object({ workflowId: z.string(), nodeId: z.string().optional(), branchId: z.string().optional(), iteration: z.number().int().nonnegative().optional(), handler: z.enum(["onError", "finally"]).optional() }).strict()).optional(),
  suiteRunId: z.string().optional(), entryId: z.string().optional(), suiteRow: z.number().int().nonnegative().optional(), rowIndex: z.number().int().nonnegative().optional(), nodeId: z.string().optional(), workflowId: z.string().optional(), environmentId: z.string().optional(), dataDigest: z.string().optional(), datasetId: z.string().uuid().optional() }).strict();
export const EvidenceInvocationSchema = z.object({ context: TestingContextSchema, identity: EvidenceIdentitySchema, invocationId: z.string().uuid(), expectedPreviewDigest:z.string().regex(/^[a-f0-9]{64}$/).optional() }).strict();
export type EvidenceInvocation = Omit<z.infer<typeof EvidenceInvocationSchema>, "identity"> & { identity: import("@apitern/core").EvidenceIdentity };
export interface EvidenceTarget {
  available: boolean; rowUnavailable?: boolean; changed: boolean; definitionRevision: string; reason?: string;
  previewDigest?:string; dataChanged?:boolean;
  workflowIds?: readonly string[];
  caseTargets?: ReadonlyArray<NonNullable<EvidenceInvocation["identity"]["locator"]>>;
}
export type EvidenceDraftGuard = (input: EvidenceInvocation, target: EvidenceTarget) => void;
export const DatasetExchangeInputSchema = z.object({ context: TestingContextSchema, format: z.enum(["csv", "json"]), content: z.string().max(10 * 1024 * 1024) }).strict();
export const DatasetExportInputSchema = z.object({ context: TestingContextSchema, locator: DatasetLocatorSchema, format: z.enum(["csv", "json"]) }).strict();
export interface TestingEnvironment { id: string; name: string; chain?: readonly string[] | null }
export function caseRoute(request: ContractCollection["apis"][number]["contract"]["request"]) {
  // A picker needs a route, never the authority, query string or payload.
  let path = request.path.trim().split(/[?#]/, 1)[0]!;
  if (/^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(path)) {
    try {
      const url = new URL(path, "https://local.invalid");
      path = /^https?:$|^wss?:$/.test(url.protocol) ? url.pathname : "";
    } catch { path = ""; }
  }
  if (/[@\\]|%40/i.test(path)) path = "";
  return { method: request.protocol === "websocket" ? "WS" : request.method, path };
}
export interface TestingCaseVariant { scope: string; name: string; method?: string; path?: string; dataRows?: number | "file"; datasetId?:string; tags?:string[]; http?: boolean }
export interface TestingAssets {
  context: TestingContext;
  /** Local evidence uses the saved project definition, not the workspace write revision. */
  definitionRevision?: string;
  readOnly: boolean;
  datasets: DatasetAsset[];
  suites: SuiteAsset[];
  environments: TestingEnvironment[];
  collections: Array<{ id: string; name: string }>;
  cases: Array<{ locator: ApiLocator; caseId: string; name: string; apiName?: string; caseName?: string; modulePath?: string; scopes: string[]; variants?: TestingCaseVariant[]; tags: string[]; dataRows?: number | "file" }>;
  stressLinks?: Array<{id:string; name:string; apiId:string; caseId:string;collectionId:string}>;
  workflows: Array<{ id: string; name: string; status: string; calls?:string[]; requests?:Array<{apiId:string;caseId?:string}> }>;
}
// Only the inheritance order is needed for case selection. Never send environment values to the picker.
export function testingEnvironments(project: ContractProject): TestingEnvironment[] {
  return project.environments.map(({ id, name }) => {
    try { return { id, name, chain: resolveExecutionEnvironment(project, "", id).chain }; }
    catch { return { id, name, chain: null }; }
  });
}
export function caseDataRows(project: ContractProject, item: ContractCollection["apis"][number]["cases"][number]) {
  const driver = item.dataDriver;
  if (!driver) return 0;
  if (!("kind" in driver)) return "file" as const;
  return project.datasets?.find(d => d.id === driver.datasetId)?.rows.length ?? 0;
}
export function suiteCaseChoices(project: ContractProject, owner: TestingContext["project"]): TestingAssets["cases"] {
  const cases: TestingAssets["cases"] = [];
  for (const collection of displayCollections(project)) {
    function visit(container: ContractCollection | ContractFolder, folderIds: string[], names: string[]) {
      for (const folder of container.folders) visit(folder, [...folderIds, folder.id], [...names, folder.name]);
      for (const asset of container.apis) {
        const byId = new Map<string, TestingAssets["cases"][number] & { variants: TestingCaseVariant[] }>();
        for (const item of asset.cases) {
          const variant = { ...caseRoute(item.requestOverride ?? asset.contract.request), scope: item.scope, name: item.name, tags:item.tags??[], dataRows: caseDataRows(project, item), ...(item.dataDriver && "kind" in item.dataDriver ? {datasetId:item.dataDriver.datasetId} : {}),
            http: (item.requestOverride ?? asset.contract.request).protocol === "http" };
          const previous = byId.get(item.id);
          if (previous) {
            if (previous.dataRows !== variant.dataRows) delete previous.dataRows;
            previous.tags=[...new Set([...previous.tags,...(item.tags??[])])];
            previous.scopes.push(item.scope);
            previous.variants.push(variant);
            continue;
          }
          const apiName = asset.contract.metadata.name;
          const choice = { locator: { ...owner, collectionId: collection.id, folderIds, apiId: asset.contract.id }, caseId: item.id, dataRows: variant.dataRows,
            name: `${apiName} / ${item.name}`, apiName, caseName: item.name, modulePath: names.join(" / "), scopes: [item.scope], variants: [variant], tags: item.tags ?? [] };
          byId.set(item.id, choice); cases.push(choice);
        }
      }
    }
    visit(collection, [], [collection.name]);
  }
  return cases;
}
export interface AssertionOperatorDTO { op: string; descriptor?: AssertOperatorDescriptor }
export interface SuiteOutput { archiveFile?: string; invocationId: string; context: TestingContext; result: RunResult }
export interface TestingApi {
  inspectEvidence(input: EvidenceInvocation): Promise<EvidenceTarget>;
  rerunEvidence(input: EvidenceInvocation): Promise<RunResult & { archiveFile?: string }>;
  cancelEvidence(input: EvidenceInvocation): Promise<boolean>;
  listTestingAssets(input: z.infer<typeof TestingReadInputSchema>): Promise<TestingAssets>;
  assertionOperators(): Promise<AssertionOperatorDTO[]>;
  saveDataset(input: DatasetSaveInput): Promise<TestingAssets>;
  saveSuite(input: SuiteSaveInput): Promise<TestingAssets>;
  deleteTestingAsset(input: TestingDeleteInput): Promise<TestingAssets>;
  importDataset(input: z.infer<typeof DatasetExchangeInputSchema>): Promise<Pick<DatasetAsset, "columns" | "rows">>;
  exportDataset(input: z.infer<typeof DatasetExportInputSchema>): Promise<string>;
  previewSuite(input: SuiteInvocation): Promise<LocalSuitePreview>;
  runSuite(input: SuiteInvocation): Promise<SuiteOutput>;
  cancelSuite(input: SuiteInvocation): Promise<boolean>;
}
export type { SuiteRunOverrides };

export function stressLinks(project:ContractProject):TestingAssets["stressLinks"]{
  return (project.stressPlans??[]).flatMap(({id,name,plan})=>(plan.scenarios??[plan]).flatMap(({target})=>
    target.kind==="workflow"?[]:[{id,name,apiId:target.apiId,collectionId:target.collectionId,caseId:target.caseId}]));
}
export type OpenTestUsage=(kind:"suite"|"stress"|"case",id:string,item?:{locator:ApiLocator;caseId:string;scope:string})=>Promise<void>;

/** Only carry selection identities, never executable steps or variable values, into the suite picker. */
export function testingWorkflows(project:ContractProject):TestingAssets["workflows"]{
  return project.workflows.map(flow=>{
    const calls=new Set<string>(), requests:Array<{apiId:string;caseId?:string}>=[];
    for(const node of flow.nodes){
      if(node.kind==="request"&&node.apiId)requests.push({apiId:node.apiId,caseId:node.caseId});
      if("workflowId" in node)calls.add(node.workflowId);
      if(node.kind==="parallel")for(const branch of node.branches)calls.add(branch.workflowId);
      if(node.policy?.onError)calls.add(node.policy.onError.workflowId);
      if(node.policy?.finally)calls.add(node.policy.finally.workflowId);
    }
    return {id:flow.id,name:flow.name,status:flow.status,calls:[...calls],requests};
  });
}
