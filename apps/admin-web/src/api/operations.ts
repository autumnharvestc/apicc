import {EntityIdSchema,ScheduleHistoryPageSchema,SchedulePageSchema} from '@apicc/execution/contract';
import {createAgentsApi} from './agents.js';
import type {AdminClient} from './client.js';
import {accessPath,createCollaborationApi} from './collaboration.js';
import {createSynchronizationApi} from './synchronization.js';

// Load only the selected scope. Limit fan-out and keep source URLs, run inputs and grant links out of the view.
const limit=5;
export function createOperations(client:AdminClient,workspaceId:string,projectId:string|undefined,current:()=>boolean){
  const agents=createAgentsApi(client);
  const sharing=createCollaborationApi(client);
  const sync=createSynchronizationApi(client);
  function project(){
    if(!current())throw Error('stale-operations-scope');
    return {workspaceId:EntityIdSchema.parse(workspaceId),projectId:EntityIdSchema.parse(projectId)};
  }
  async function sample<T,R>(items:T[],read:(item:T)=>Promise<R>){
    // Per-row failures leave other rows available. Never continue expanding a superseded scope.
    const result:R[]=[];
    let missing=0;
    for(const item of items.slice(0,limit)){
      project();
      try{result.push(await read(item));}catch{missing++;}
    }
    return {rows:result,missing,more:items.length>limit};
  }
  return {
    projects:()=>client.orgListProjects(EntityIdSchema.parse(workspaceId)),
    available:()=>agents.available(EntityIdSchema.parse(workspaceId)),
    agents:()=>agents.project(project().workspaceId,project().projectId),
    async schedules(){
      const scope=project();
      const path=accessPath(scope)+'/schedules';
      const page=SchedulePageSchema.parse(await client.request({method:'GET',path,query:{limit:String(limit)},schema:SchedulePageSchema}));
      if(page.items.some(s=>s.workspaceId!==workspaceId||s.projectId!==projectId))throw Error('invalid-plan-scope');
      const summary=await sample(page.items,async s=>{
        const data=ScheduleHistoryPageSchema.parse(await client.request({method:'GET',path:path+'/'+s.id+'/history',query:{limit:String(limit)},schema:ScheduleHistoryPageSchema}));
        if(data.scheduleId!==s.id||data.projectId!==projectId||data.workspaceId!==workspaceId)throw Error('invalid-history-scope');
        const failures=data.items.filter(item=>['skipped','expired','rejected'].includes(item.state)
          ||item.execution.verdict && item.execution.verdict!=='passed');
        return {id:s.id,failures,windows:data.missedWindows,paused:data.pausedReasonCode,status:data.evaluationStatus,
          more:!!(data.nextBeforeId||data.nextMissedBeforeId)};
      });
      return {more:!!page.nextBeforeId||summary.more,rows:page.items.slice(0,limit).map(s=>({
        id:s.id,name:s.name,owner:s.subjectUserId,agent:s.execution.agentId,paused:s.pausedReasonCode,enabled:s.enabled,
        history:summary.rows.find(r=>r.id===s.id)
      }))};
    },
    async synchronization(){
      const scope=project();
      const sources=await sync.sources(scope);
      return sample(sources,async s=>{
        const checks=await sync.checks(scope,s.id);
        if(checks.sourceId!==s.id||[checks.current,checks.latestAttempt].some(a=>a&&a.sourceId!==s.id))throw Error('invalid-source-scope');
        return {id:s.id,kind:s.kind,current:checks.current,attempt:checks.latestAttempt};
      });
    },
    async external(){
      const scope=project();
      const page=await sharing.publications(scope,{limit});
      const summary=await sample(page.items,async pub=>{
        const data=await sharing.grants(scope,pub.id,{limit});
        if(data.items.some(g=>g.publicationId!==pub.id))throw Error('invalid-grant-scope');
        const grants=data.items.filter(g=>g.audience==='external'&&g.state==='active').map(g=>({
          id:g.id,expiry:g.expiresAt,owner:g.responsibleId,download:g.downloadAllowed,purpose:g.purpose
        }));
        return {id:pub.id,enabled:pub.enabled,grants,more:!!data.nextCursor};
      });
      return {...summary,more:summary.more||!!page.nextCursor||summary.rows.some(s=>s.more)};
    },
    async changes(){
      const page=await sharing.audit(project(),{limit});
      return [...page.access,...page.execution,...page.collaboration].filter(row=>/grant|role|access|acl|permission|member|authorization|revoke/i.test(row.action))
        .sort((a,b)=>b.time.localeCompare(a.time)).slice(0,limit).map(({id,actorId,action,time,objectId})=>({id,actorId,action,time,objectId}));
    }
  };
}
export type Operations={ [K in keyof ReturnType<typeof createOperations>]:Awaited<ReturnType<ReturnType<typeof createOperations>[K]>> };
