import type { ApiAsset, ContractProject } from '@apitern/core';
import { createReadonlyProjectAssetContext } from '@apitern/core/assets/context';
import { findProjectSaveApi, sameProjectSaveValue, type ProjectApiTarget } from '@apitern/core/collaboration/project-save';

const clone=<T>(value:T):T=>JSON.parse(JSON.stringify(value));

/** A newly selected asset can be newer than an open API. Existing definitions retain their captured baseline. */
export function extendOnlineAssetBaseline(baseline:ContractProject,current:ContractProject,draft?:ApiAsset):ContractProject {
  if(baseline.id!==current.id)throw new Error('online-project-unavailable');
  let candidates: Pick<ContractProject, 'models'|'components'|'datasets'> = current;
  if (draft) {
    // In-progress editors can contain temporarily incomplete schemas. Fail closed
    // by retaining the visible definitions if the graph cannot be read yet.
    try {
      candidates = createReadonlyProjectAssetContext({
        projectId: current.id, assets: [draft], models: current.models, components: current.components,
        datasets: current.datasets ?? [],
      }).dependencyClosure(draft.contract.id);
    } catch { /* Keep the previously visible definitions. */ }
  }
  const missing=<T extends {id:string}>(old:T[],fresh:T[])=>{
    const ids = new Set(old.map(asset=>asset.id));
    return fresh.filter(asset=>!ids.has(asset.id));
  };
  const datasets=missing(baseline.datasets ?? [],candidates.datasets ?? []);
  const models=missing(baseline.models,candidates.models);
  const components=missing(baseline.components,candidates.components);
  if (!datasets.length && !models.length && !components.length) return baseline;
  return {...baseline,
    datasets:[...(baseline.datasets ?? []),...clone(datasets)],
    models:[...baseline.models,...clone(models)],
    components:[...baseline.components,...clone(components)]};
}

export function acceptOnlineApiBaseline(baseline:ContractProject,target:ProjectApiTarget,actual:ApiAsset):ContractProject {
  const next=clone(baseline),destination=findProjectSaveApi(next,target);
  if(!destination||actual.contract.id!==target.apiId)throw new Error('online-project-unavailable');
  Object.assign(destination,clone(actual));
  return next;
}

const record=(value:unknown):value is Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value);
const copyValue=(value:unknown)=>value===undefined?undefined:clone(value);
const schemaKinds=new Set(['scalar','object','array','allOf','oneOf','anyOf','modelRef']);
function businessJsonField(parent:Record<string,unknown>,key:string):boolean {
  return typeof parent.kind==='string'&&schemaKinds.has(parent.kind)&&['default','enum','examples'].includes(key)
    || parent.kind==='inline'&&key==='value';
}
function rowKeys(rows:unknown[],physicalCase:boolean):string[]|null {
  const keys:string[]=[];
  for(const row of rows){
    if(!record(row)||typeof row.id!=='string'||physicalCase&&typeof row.scope!=='string')return null;
    keys.push(physicalCase?JSON.stringify([row.id,row.scope]):row.id);
  }
  return new Set(keys).size===keys.length?keys:null;
}
function replayDraftValue(before:unknown,draft:unknown,saved:unknown,path:string[]):unknown {
  if(sameProjectSaveValue(before,draft))return copyValue(saved);
  if(Array.isArray(before)&&Array.isArray(draft)&&Array.isArray(saved)){
    const physicalCase=path.length===1&&path[0]==='cases';
    const originalKeys=rowKeys(before,physicalCase),draftKeys=rowKeys(draft,physicalCase),savedKeys=rowKeys(saved,physicalCase);
    if(originalKeys&&draftKeys&&savedKeys){
      const original=new Map(originalKeys.map((key,index)=>[key,before[index]]));
      const edited=new Map(draftKeys.map((key,index)=>[key,draft[index]]));
      const acknowledged=new Map(savedKeys.map((key,index)=>[key,saved[index]]));
      const result=new Map<string,unknown>();
      for(const key of savedKeys){
        if(original.has(key)&&!edited.has(key))continue;
        result.set(key,edited.has(key)?replayDraftValue(original.get(key),edited.get(key),acknowledged.get(key),[...path,key]):copyValue(acknowledged.get(key)));
      }
      for(const key of draftKeys){
        if(!acknowledged.has(key)&&(!original.has(key)||!sameProjectSaveValue(original.get(key),edited.get(key))))result.set(key,copyValue(edited.get(key)));
      }
      const localOrderChanged=!sameProjectSaveValue(originalKeys.filter(key=>edited.has(key)),draftKeys.filter(key=>original.has(key)));
      const order=localOrderChanged||draftKeys.some(key=>!original.has(key))?[...draftKeys,...savedKeys]:[...savedKeys,...draftKeys];
      return [...new Set(order)].filter(key=>result.has(key)).map(key=>result.get(key));
    }
  }
  if(record(before)&&record(draft)&&record(saved)
      &&['kind','protocol'].every(key=>before[key]===draft[key]&&before[key]===saved[key])){
    const keys=new Set([...Object.keys(saved),...Object.keys(before),...Object.keys(draft)]);
    return Object.fromEntries([...keys].filter(key=>!(Object.hasOwn(before,key)&&!Object.hasOwn(draft,key))).map(key=>[
      key,businessJsonField(before,key)?copyValue(sameProjectSaveValue(before[key],draft[key])?saved[key]:draft[key])
        :replayDraftValue(before[key],draft[key],saved[key],[...path,key]),
    ]));
  }
  // Scalars, discriminant changes and arrays without stable identities remain one local editing unit.
  return copyValue(draft);
}

/** Rebase only unsaved edits. Incomplete editor values are retained without schema validation. */
export function rebaseDraftFields<T>(submitted:T, draft:T, actual:T):T {
  return replayDraftValue(submitted,draft,actual,[]) as T;
}

export function rebaseOnlineApiDraft(receipt:ContractProject,target:ProjectApiTarget,submitted:ApiAsset,draft:ApiAsset):ApiAsset {
  const actual=findProjectSaveApi(receipt,target);
  if(!actual)throw new Error('online-project-unavailable');
  return rebaseDraftFields(submitted,draft,actual);
}
