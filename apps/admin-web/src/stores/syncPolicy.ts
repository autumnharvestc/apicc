import {ref,computed,reactive,toRaw} from 'vue';
import {SyncPolicySchema,SyncPolicySaveInputSchema,type SyncPolicySaveInput} from '@apitern/execution/contract';
import type {AdminClient} from '../api/client.js';
import {createCollaborationApi,type AccessScope} from '../api/collaboration.js';
import {createSynchronizationApi,type SyncPolicyView,type SyncPolicyField} from '../api/synchronization.js';

const owners=new WeakMap<AdminClient,()=>string|undefined>();
const sessions=new WeakMap<AdminClient,Map<string,Map<string,SyncPolicyEditor>>>();
/** The owner is the authenticated account ID, never a bearer token or a UI label. */
export function bindAdminPolicyOwner(client:AdminClient,owner:()=>string|undefined){owners.set(toRaw(client),owner);}
function account(client:AdminClient){return owners.get(toRaw(client))?.();}
/** Retained editors outlive routes. Their browser-exit guard must do so as well.
 * Unknown writes from signed-out owners trigger only the generic native prompt;
 * their identity/content stays invisible until the original owner reauthenticates.
 */
export function installAdminPolicyUnloadGuard(client:AdminClient,target:Window=window){
  client=toRaw(client);
  const unload=(event:BeforeUnloadEvent)=>{
    const current=account(client);
    for(const [owner,scopes] of sessions.get(client)??[]){
      for(const editor of scopes.values())if(editor.pending||(owner===current&&!!client.token&&editor.dirty)){
        event.preventDefault();event.returnValue='';return;
      }
    }
  };
  target.addEventListener('beforeunload',unload);
  return ()=>target.removeEventListener('beforeunload',unload);
}
export function suspendAdminPolicyEditors(client:AdminClient){
  client=toRaw(client);
  // Numeric drafts are disposable on logout; unresolved non-secret intent identities
  // remain account-bound in memory so the same owner can reauthenticate and reconcile.
  for(const scopes of sessions.get(client)?.values()??[])for(const editor of scopes.values())editor.suspend();
}
export function getSyncPolicyEditor(client:AdminClient,workspaceId:string,projectId?:string):SyncPolicyEditor{
  client=toRaw(client);
  const owner=account(client),key=`${workspaceId}/${projectId??''}`;
  if(!owner)return createSyncPolicyEditor(client,workspaceId,projectId,undefined);
  let cache=sessions.get(client);if(!cache){cache=new Map();sessions.set(client,cache);}
  let scopes=cache.get(owner);if(!scopes){scopes=new Map();cache.set(owner,scopes);}
  let editor=scopes.get(key);if(!editor){editor=createSyncPolicyEditor(client,workspaceId,projectId,owner);scopes.set(key,editor);}return editor;
}
function createSyncPolicyEditor(client:AdminClient,workspaceId:string,projectId:string|undefined,owner:string|undefined){
const api=createSynchronizationApi(client),accessApi=createCollaborationApi(client);
const ownerCurrent=()=>!!owner&&account(client)===owner&&!!client.token;
const view=ref<SyncPolicyView|null>(null),editable=ref(false),busy=ref(false),loading=ref(false),conflict=ref(false),error=ref('');
const draft=ref<Partial<Record<SyncPolicyField,string>>>({}),reset=ref<SyncPolicyField[]>([]);
type PolicyAttempt=object;
type PolicyOperation={input:SyncPolicySaveInput;latest:PolicyAttempt;active:Set<PolicyAttempt>;uncertain:boolean;confirmation:SyncPolicyView|null};
const pending=ref<SyncPolicySaveInput|null>(null),pendingByScope=new Map<string,PolicyOperation>(),reloadRequired=ref(false),pendingConfirmed=ref(false),confirmedReload=ref(false);let generation=0,authorityEpoch=0,loadSequence=0;
const key=()=>`${workspaceId}/${projectId??''}`;
const scope=():AccessScope=>({workspaceId:workspaceId,...(projectId?{projectId:projectId}:{})});
const locked=computed(()=>busy.value||loading.value||conflict.value||reloadRequired.value||pending.value!==null);
function invalidateAuthority(){authorityEpoch++;view.value=null;editable.value=false;reloadRequired.value=true;}
function fail(e:unknown){const code=typeof e==='object'&&e!==null&&'code'in e?String(e.code):'other';error.value=code;if(code==='SYNC_POLICY_REVISION_CHANGED')conflict.value=true;if(['forbidden','project_forbidden','unauthorized'].includes(code))invalidateAuthority();}
async function load(keepDraft=false){
  if(!ownerCurrent()){view.value=null;editable.value=false;error.value='unauthorized';return;}
  invalidateAuthority();const g=generation,s=scope(),epoch=authorityEpoch,sequence=++loadSequence;loading.value=true;error.value='';
  const current=()=>ownerCurrent()&&g===generation&&epoch===authorityEpoch&&sequence===loadSequence;
  try{
    let canEdit=false;
    if(s.projectId){const access=await accessApi.access(s);if(!current())return;if(!access.accountEnabled||!access.member||access.effectiveRole===null){error.value='contentUnreadable';return;}canEdit=access.capabilities.includes('sync.manage');}
    else {try{const access=await accessApi.accessPolicy(s);if(!current())return;canEdit=access.capabilities.some(row=>row.code==='sync.manage'&&row.effective);}catch{if(!current())return;}}
    const value=await api.policy(s);if(!current())return;view.value=value;editable.value=canEdit;conflict.value=false;reloadRequired.value=false;confirmedReload.value=false;if(!keepDraft){draft.value={};reset.value=[];}
  }catch(e){if(current())fail(e);}finally{if(g===generation&&sequence===loadSequence)loading.value=false;}
}
function edit(field:SyncPolicyField,value:string){if(locked.value)return;draft.value[field]=value;reset.value=reset.value.filter(k=>k!==field);}
function inherit(field:SyncPolicyField){if(locked.value)return;delete draft.value[field];if(!reset.value.includes(field))reset.value.push(field);}
async function send(input:SyncPolicySaveInput){
  if(!ownerCurrent()||busy.value||loading.value||!editable.value)return;const g=generation,s=scope(),k=key(),epoch=authorityEpoch,attempt:PolicyAttempt={};
  const operation=pendingByScope.get(k)??{input,latest:attempt,active:new Set<PolicyAttempt>(),uncertain:false,confirmation:null};operation.latest=attempt;operation.active.add(attempt);pendingByScope.set(k,operation);busy.value=true;error.value='';pending.value=operation.input;pendingConfirmed.value=operation.confirmation!==null;
  // Operation truth survives display scopes. A rejection proves only that one
  // attempt did not commit; all outstanding and unknown attempts still matter.
  const currentDisplay=()=>ownerCurrent()&&g===generation&&epoch===authorityEpoch&&operation.latest===attempt;
  const settle=(result:'success'|'rejected'|'unknown',value?:SyncPolicyView)=>{
    if(pendingByScope.get(k)!==operation||!operation.active.delete(attempt))return false;
    if(result==='unknown')operation.uncertain=true;if(value)operation.confirmation=value;
    const complete=operation.active.size===0&&(operation.confirmation!==null||!operation.uncertain);
    if(complete)pendingByScope.delete(k);
    if(key()===k){pending.value=pendingByScope.get(k)?.input??null;pendingConfirmed.value=!complete&&operation.confirmation!==null;if(operation.confirmation&&error.value==='unknown')error.value='';if(operation.latest===attempt||operation.active.size===0)busy.value=false;}
    return complete;
  };
  const confirmForReload=(complete:boolean)=>{if(complete&&operation.confirmation&&key()===k){confirmedReload.value=true;reloadRequired.value=true;if(error.value==='unknown')error.value='';}};
  try{const value=await api.savePolicy(s,operation.input);const complete=settle('success',value);if(!currentDisplay()){confirmForReload(complete);return;}view.value=value;draft.value={};reset.value=[];}
  catch(e){
    const code=typeof e==='object'&&e!==null&&'code'in e?String(e.code):'other';
    // Only a finite server rejection establishes that this policy was not committed.
    const rejected=['SYNC_POLICY_INVALID','SYNC_POLICY_REVISION_CHANGED','forbidden','project_forbidden','unauthorized','validation_failed'].includes(code);
    const complete=settle(rejected?'rejected':'unknown');
    if(currentDisplay()){if(rejected)fail(e);else if(!operation.confirmation)error.value='unknown';}
    confirmForReload(complete);
  }
}
async function save(){
  if(!view.value||!editable.value||locked.value)return;
  const saved={...view.value.saved,revision:(BigInt(view.value.saved.revision)+1n).toString()};
  for(const field of reset.value)delete saved[field];
  for(const [field,text] of Object.entries(draft.value) as [SyncPolicyField,string][]){if(text.trim()==='')continue;const scale=view.value.units[field]==='milliseconds'?1000:view.value.units[field]==='bytes'?1048576:1;const n=Number(text)*scale;if(!Number.isSafeInteger(n)){error.value='number';return;}saved[field]=n;}
  const valid=SyncPolicySchema.safeParse(saved);if(!valid.success){error.value='number';return;}
  const input=SyncPolicySaveInputSchema.parse({formatVersion:1,intentId:crypto.randomUUID(),expectedRevision:view.value.saved.revision,policy:valid.data});await send(input);
}

function leave(){generation++;authorityEpoch++;busy.value=false;editable.value=false;view.value=null;loading.value=false;}
function suspend(){leave();draft.value={};reset.value=[];}
function activate(){leave();pending.value=pendingByScope.get(key())?.input??null;pendingConfirmed.value=pendingByScope.get(key())?.confirmation!=null;return load(true);}
function discard(){if(!pending.value&&!busy.value){draft.value={};reset.value=[];error.value='';}}
const dirty=computed(()=>Object.values(draft.value).some(value=>value?.trim())||reset.value.length>0);
return reactive({view,editable,busy,loading,conflict,error,draft,reset,pending,reloadRequired,pendingConfirmed,confirmedReload,locked,dirty,load,save,send,edit,inherit,activate,leave,suspend,discard});
}
export type SyncPolicyEditor=ReturnType<typeof createSyncPolicyEditor>;
