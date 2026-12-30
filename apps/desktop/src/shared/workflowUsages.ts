import { workflowCalls, workflowConsumers } from "@apitern/core/workflow/references";

export function suiteUsageIndex(entries:readonly {id:string; kind:string; workflowId?:string}[], entryId:string, source:string) {
  return entries.findIndex(row=>row.id===entryId && row.kind==="workflow" && row.workflowId===source);
}

type Site = {
  entryId?: string; node?: string; label?: string; index?: number; phase?: string;
  branch?: string; branchIndex?: number; handler?: "onError" | "finally";
};
/** Keep all direct locations. Indirect dependencies only have an owning asset. */
export function workflowUsages(project: Parameters<typeof workflowConsumers>[0], id:string) {
  return workflowConsumers(project,id).map(owner => {
    const sites:Site[] = [];
    if (owner.kind==="workflow") {
      const flow = project.workflows.find(item=>item.id===owner.id);
      for (const node of flow?.nodes ?? []) for (const call of workflowCalls(node)) {
        if (call.workflowId !== id) continue;
        const site: Site = { node: node.id, label: node.label };
        if (call.kind === "branch" && node.kind === "parallel") {
          site.branch = call.branchId;
          site.branchIndex = node.branches.findIndex(branch => branch.id === call.branchId);
        }
        if (call.kind === "onError" || call.kind === "finally") site.handler = call.kind;
        sites.push(site);
      }
    } else if (owner.kind==="suite") {
      const selection = project.suites?.find(item=>item.id===owner.id)?.selection;
      if (selection?.kind==="explicit") selection.entries.forEach((item,index)=>{
        if (item.kind==="workflow" && item.workflowId===id) sites.push({index,entryId:item.id});
      });
    } else {
      const plan = project.stressPlans?.find(item=>item.id===owner.id)?.plan;
      if (plan) {
        (plan.scenarios ?? [plan]).forEach(({target},index)=>{
          if (target.kind==="workflow" && target.workflowId===id) sites.push({index});
        });
        for (const [phase,ref] of Object.entries(plan.lifecycle ?? {})) if (ref?.workflowId===id) sites.push({phase});
      }
    }
    return {...owner,sites};
  });
}
