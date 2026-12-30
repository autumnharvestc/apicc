import {z} from 'zod';
import {EntityIdSchema,ScheduleHistoryPageSchema,SchedulePageSchema} from '@apitern/execution/contract';
import {createAgentsApi} from './agents.js';
import {AdminApiError,AdminProtocolError,type AdminClient} from './client.js';
import {accessPath,createCollaborationApi} from './collaboration.js';
import {grantDownloadFacts} from '@apitern/execution/client/collaboration';
import {createSynchronizationApi} from './synchronization.js';

const DeliverySchema=z.object({
  id:EntityIdSchema,eventId:EntityIdSchema,channelId:EntityIdSchema,version:EntityIdSchema,attempts:z.number().int().nonnegative(),
  state:z.enum(['failed','stopped','expired','rejected']),status:z.number().int().nullable(),deadline:z.string(),retryable:z.boolean(),
}).strict();
export type Delivery=z.infer<typeof DeliverySchema>;
const Deliveries=z.object({items:z.array(DeliverySchema),nextCursor:EntityIdSchema.nullable()}).strict();
export async function retryDelivery(client:AdminClient,workspace:string,project:string,row:Delivery){
  const schema=z.object({id:z.literal(row.id),eventId:z.literal(row.eventId),state:z.literal('pending')}).strict();
  const path=accessPath({workspaceId:workspace,projectId:project})+'/notification-deliveries/'+row.id+'/retry';
  const {eventId,channelId,version,attempts}=row;
  return schema.parse(await client.request({method:'POST',path,schema,body:{eventId,channelId,version,attempts,confirmed:true}}));
}

// Follow each server cursor independently. A truncated or cyclic scan is never a clean result.
export async function collectPages<T>(current:()=>boolean, read:(cursor?:string)=>Promise<{items:T[];nextCursor?:string|null}>,key:(row:T)=>string){
  const rows=new Map<string,T>();
  const seen=new Set<string>();
  let cursor:string|undefined;
  do{
    if(!current())throw Error('stale-operations-scope');
    const page=await read(cursor);
    for(const row of page.items)rows.set(key(row),row);
    cursor=page.nextCursor||undefined;
    if(cursor&&seen.has(cursor))throw Error('repeated-cursor');
    if(cursor)seen.add(cursor);
  }while(cursor);
  return [...rows.values()];
}

export function createOperations(client:AdminClient,workspaceId:string,projectId:string|undefined,current:()=>boolean){
  const agents=createAgentsApi(client);
  const sharing=createCollaborationApi(client);
  const sync=createSynchronizationApi(client);
  function project(){
    if(!current())throw Error('stale-operations-scope');
    return {workspaceId:EntityIdSchema.parse(workspaceId),projectId:EntityIdSchema.parse(projectId)};
  }
  async function inspect<T,R>(items:T[],read:(item:T)=>Promise<R>){
    // Sequential child scans bound fan-out. On authorization loss drop the entire section.
    const rows:R[]=[];
    let missing=0;
    for(const item of items){
      project();
      try{ rows.push(await read(item)); }
      catch(e){
        if((e instanceof AdminApiError || e instanceof AdminProtocolError) && [401,403].includes(e.status))throw e;
        missing++;
      }
    }
    return {rows,missing};
  }
  return {
    projects:()=>client.orgListProjects(EntityIdSchema.parse(workspaceId)),
    available:()=>agents.available(EntityIdSchema.parse(workspaceId)),
    agents:()=>agents.project(project().workspaceId,project().projectId),
    async schedules(){
      const path=accessPath(project())+'/schedules';
      const plans=await collectPages(current,async beforeId=>{
        const query:Record<string,string>={limit:'100'};
        if(beforeId)query.beforeId=beforeId;
        const page=SchedulePageSchema.parse(await client.request({method:'GET',path,query,schema:SchedulePageSchema}));
        if(page.items.some(s=>s.workspaceId!==workspaceId||s.projectId!==projectId))throw Error('invalid-plan-scope');
        return {items:page.items,nextCursor:page.nextBeforeId};
      },s=>s.id);
      const summary=await inspect(plans,async s=>{
        type Page=ReturnType<typeof ScheduleHistoryPageSchema.parse>;
        const failures=new Map<string,Page['items'][number]>(),windows=new Map<string,Page['missedWindows'][number]>();
        const seen=new Set<string>();
        let data:Page,beforeId:string|null|undefined,missedBeforeId:string|null|undefined;
        do{
          project();
          const query:Record<string,string>={limit:'100'};
          if(beforeId)query.beforeId=beforeId;
          if(missedBeforeId)query.missedBeforeId=missedBeforeId;
          data=ScheduleHistoryPageSchema.parse(await client.request({method:'GET',path:path+'/'+s.id+'/history',query,schema:ScheduleHistoryPageSchema}));
          if(data.scheduleId!==s.id||data.projectId!==projectId||data.workspaceId!==workspaceId)throw Error('invalid-history-scope');
          // Omitting an exhausted cursor returns that stream's first page again.
          if(beforeId!==null){
            for(const item of data.items)if(['skipped','expired','rejected'].includes(item.state)
              ||item.execution.verdict&&item.execution.verdict!=='passed')failures.set(item.id,item);
            beforeId=data.nextBeforeId;
          }
          if(missedBeforeId!==null){
            for(const item of data.missedWindows)windows.set(item.id,item);
            missedBeforeId=data.nextMissedBeforeId;
          }
          const pair=beforeId+'/'+missedBeforeId;
          if(seen.has(pair))throw Error('repeated-history-page');
          seen.add(pair);
        }while(beforeId||missedBeforeId);
        return {id:s.id,failures:[...failures.values()],windows:[...windows.values()],paused:data.pausedReasonCode,status:data.evaluationStatus};
      });
      const history=new Map(summary.rows.map(r=>[r.id,r]));
      return {missing:summary.missing,rows:plans.map(s=>({
        id:s.id,version:s.version,name:s.name,owner:s.subjectUserId,agent:s.execution.agentId,paused:s.pausedReasonCode,enabled:s.enabled,history:history.get(s.id)
      }))};
    },
    async synchronization(){
      const scope=project();
      const sources=await sync.sources(scope);
      return inspect(sources,async s=>{
        const checks=await sync.checks(scope,s.id);
        if(checks.sourceId!==s.id||[checks.current,checks.latestAttempt].some(a=>a&&a.sourceId!==s.id))throw Error('invalid-source-scope');
        const faults=await collectPages(current,async before=>{
          const page=await sync.failures(scope,s.id,before);
          if(page.sourceId!==s.id)throw Error('invalid-source-scope');
          return page;
        },row=>row.id);
        return {id:s.id,revision:s.revision,kind:s.kind,current:checks.current,attempt:checks.latestAttempt,
          faults:faults.sort((a,b)=>b.createdAtMs-a.createdAtMs)};
      });
    },
    async external(){
      const scope=project();
      const allowed=async()=>{
        project();
        const access=await sharing.access(scope);
        const kinds=new Set(access.capabilities.filter(code=>code==='publication.manage'||code==='mock.manage'));
        if(!access.accountEnabled||!access.member||!access.effectiveRole||!kinds.size)
          throw new AdminApiError(403,'sharing_access_denied','sharing-access-unavailable');
        return {kinds,epoch:access.membershipEpoch};
      };
      const before=await allowed();
      const publications=await collectPages(current,cursor=>sharing.publications(scope,cursor?{cursor}:{}),pub=>pub.id);
      const capability=(pub:typeof publications[number])=>pub.kind==='mock'?'mock.manage' as const:'publication.manage' as const;
      const denied=new Set<ReturnType<typeof capability>>();
      const visible=publications.filter(pub=>before.kinds.has(capability(pub)));
      const scan=await inspect(visible,async pub=>{
        const kind=capability(pub);
        if(denied.has(kind))return;
        type Page=Awaited<ReturnType<typeof sharing.grants>>;
        let constraints:Page['constraints']|undefined;
        const data=await collectPages<Page['items'][number]>(current,async cursor=>{
          try{
            const page=await sharing.grants(scope,pub.id,cursor?{cursor}:{});
            if(constraints&&JSON.stringify(constraints)!==JSON.stringify(page.constraints))throw Error('sharing-policy-changed');
            constraints=page.constraints;
            return page;
          }
          catch(error){
            if(!(error instanceof AdminApiError)||error.status!==403)throw error;
            // Management rights may differ between documents and Mock. Drop all earlier pages for this kind.
            denied.add(kind);
            return {items:[],nextCursor:null};
          }
        },g=>g.id);
        if(denied.has(kind))return;
        if(data.some(g=>g.publicationId!==pub.id))throw Error('invalid-grant-scope');
        const grants=data.filter(g=>g.audience==='external'&&g.state==='active').map(g=>({
          id:g.id,expiry:g.expiresAt,owner:g.responsibleId,download:grantDownloadFacts(g,pub.enabled,constraints),purpose:g.purpose
        }));
        return {id:pub.id,enabled:pub.enabled,grants,kind};
      });
      const after=await allowed();
      project();
      if(before.epoch!==after.epoch)throw Error('sharing-membership-changed');
      const rows=scan.rows.filter(row=>row!==undefined).filter(row=>after.kinds.has(row.kind)&&!denied.has(row.kind));
      if(denied.size && !rows.length)throw new AdminApiError(403,'sharing_access_denied','sharing-access-unavailable');
      return {rows,missing:scan.missing,limited:before.kinds.size<2||after.kinds.size<2||denied.size>0};
    },
    async deliveries(){
      const path=accessPath(project())+'/notification-deliveries';
      return collectPages(current,async before=>Deliveries.parse(await client.request({
        method:'GET',path,schema:Deliveries,...(before?{query:{before}}:{})
      })),row=>row.id);
    },
    async changes(){
      const events=await collectPages(current,async cursor=>{
        const page=await sharing.audit(project(),cursor?{cursor}:{});
        const items=(['access','execution','collaboration'] as const).flatMap(domain=>page[domain]
          .filter(row=>/grant|role|access|acl|permission|member|authorization|revoke/i.test(row.action))
          .map(({id,actorId,action,time,objectId,objectKind})=>({id,domain,actorId,action,time,objectId,objectKind})));
        return {items,nextCursor:page.nextCursor};
      },row=>row.domain+row.id);
      return events.sort((a,b)=>Date.parse(b.time)-Date.parse(a.time) || a.domain.localeCompare(b.domain) || b.id.localeCompare(a.id,'en',{numeric:true}));
    }
  };
}
export type Operations={ [K in keyof ReturnType<typeof createOperations>]:Awaited<ReturnType<ReturnType<typeof createOperations>[K]>> };
