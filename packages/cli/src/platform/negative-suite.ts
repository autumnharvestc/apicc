/** Runnable example for an isolated test project. Review and execution are distinct approvals. */
import { randomUUID } from "node:crypto";
import { PlatformError, type Asset, type Location, type ProjectClient, type Run } from "./index.js";

type Options = {
  apiRef: string;
  request: Record<string, unknown>;
  expectedStatus: number;
  location: Location;
  environmentId?: string;
  intentId: string;
  approveChange: (preview: {proposalId:string; changes:unknown[]}) => Promise<boolean>;
  approveRun: (plan: Awaited<ReturnType<ProjectClient["previewPlan"]>>) => Promise<boolean>;
};

async function find(project: ProjectClient, kind: string, test: (item: Asset)=>boolean, name?: string) {
  let cursor: string | undefined;
  do {
    const page=await project.list({kind,name,cursor});
    const found=page.items.find(test);
    if(found) return found;
    cursor=page.nextCursor;
  } while(cursor);
  throw new Error("No matching asset in this project");
}

export async function regression(project: ProjectClient, options: Options) {
  const {apiRef,expectedStatus,request,intentId,location,environmentId}=options;
  if(!Number.isInteger(expectedStatus)||expectedStatus<400||expectedStatus>599||!intentId.trim())
    throw new Error("Supply a negative HTTP status and a new intent ID");
  const api=await find(project,"api",item=>item.assetRef===apiRef);
  if(!api.collectionId || !api.folderIds) throw new Error("Missing API directory");
  const {revision}=await project.asset(apiRef);
  if(!revision) throw new Error("Missing project revision");
  const id=randomUUID(), suiteId=randomUUID();
  const name="HTTP "+expectedStatus+" · "+id.slice(0,8);
  const draft=await project.preview(revision,[
    {kind:"case",action:"create",apiId:api.id,id,scope:"base",fields:{
      name,tags:["negative"],requestOverride:request,
      assertions:[{id:randomUUID(),target:"status",op:"eq",expected:String(expectedStatus)}]
    }},
    {kind:"suite",action:"create",id:suiteId,fields:{
      name,selection:{kind:"explicit",entries:[{kind:"case",id:randomUUID(),collectionId:api.collectionId,
        folderIds:api.folderIds,apiId:api.id,caseId:id}]}
    }}
  ]);
  const {proposalId,changes}=draft;
  if(!await options.approveChange({proposalId,changes})) return {state:"draft",proposalId} as const;
  const result=await project.apply(proposalId,draft.confirmation);
  if(result.status!=="applied") return {state:"review",proposalId,status:result.status} as const;
  const saved=await find(project,"suites",item=>item.id===suiteId,name);
  if(!saved.targetRef) throw new Error("The saved suite is unavailable");
  const target={targetRef:saved.targetRef,location,environmentId,expectedRevision:result.revision};
  const plan=await project.previewPlan("suite",target);
  if(plan.revision!==result.revision || plan.requiresApproval || !await options.approveRun(plan))
    return {state:"saved",proposalId,suiteId} as const;
  const ticket=await project.prepare(target);
  let run: Run;
  try {
    run=await project.start(ticket.ticketId,intentId);
  } catch(error) {
    // A failed assertion still has a real report. Never resubmit on an ambiguous receipt.
    if(!(error instanceof PlatformError) || error.code!=="failed") throw error;
    run=await project.reconcile(intentId);
  }
  const ended=await project.wait(run.runId);
  if(ended.state!=="ended")return {state:"pending",proposalId,suiteId,intentId,runId:run.runId} as const;
  return {state:"ended",proposalId,suiteId,intentId,runId:run.runId,report:await project.report(run.runId)} as const;
}
