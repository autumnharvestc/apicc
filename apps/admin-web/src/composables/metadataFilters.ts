import {reactive, ref} from 'vue';
import {useI18n} from 'vue-i18n';
import type {MetadataQuery} from '../api/collaboration.js';
import {pathsZh} from '../i18n/paths.js';

export const objectKinds=Object.keys(pathsZh.kinds);
export const localZone=Intl.DateTimeFormat().resolvedOptions().timeZone;
export function localTime(value:string|number, locale:string) {
  const date=new Date(value);
  if (!Number.isFinite(date.getTime())) return String(value);
  const offset=-date.getTimezoneOffset(), abs=Math.abs(offset);
  const pad=(n:number)=>String(n).padStart(2,'0');
  const text=date.toLocaleString(locale,{year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',second:'2-digit',fractionalSecondDigits:3,hourCycle:'h23'});
  return text+' UTC'+(offset>=0?'+':'-')+pad(Math.floor(abs/60))+':'+pad(abs%60);
}

function defaults(){
  return {actor:'',object:'',kind:'MEMBER',otherActor:'',otherObject:'',from:'',to:'',limit:null as number|null};
}
export type MetadataFilters = ReturnType<typeof defaults>;

/** The service binds cursors to the last successful query. A failed query or a draft edit must not replace that binding. */
export function useMetadataFilters(pageSize:()=>number, logs=false) {
  const filters=reactive(defaults()), problem=ref('');
  let applied:MetadataQuery={};
  function reset(){Object.assign(filters,defaults());problem.value='';}
  function query(cursor?:string): MetadataQuery | null {
    problem.value='';
    if(cursor)return {...applied,cursor};
    const {from,to,kind,otherActor,otherObject}=filters;
    const actor=!logs&&filters.actor==='other'?otherActor.trim():filters.actor;
    const object=!logs&&filters.object==='other'?kind+':'+otherObject.trim():filters.object;
    const validId=(id:string)=>/^[1-9]\d{0,18}$/.test(id)&&BigInt(id)<=9223372036854775807n;
    if(!logs && ((filters.actor&&!validId(actor))||(filters.object==='other'&&!validId(otherObject.trim())))){
      problem.value='invalidId';return null;
    }
    const limit=filters.limit??pageSize();
    if(!Number.isInteger(limit)||limit<1||limit>200){problem.value='invalidLimit';return null;}
    const params:MetadataQuery={limit,...(actor?{actor}:{}),...(object?{object}:{})};
    if(from||to){
      const a=new Date(from), b=new Date(to);
      if(!(a.getTime()>=0 && b.getTime()>=a.getTime())){problem.value='invalidTime';return null;}
      params.time=a.toISOString()+'/'+b.toISOString();
    }
    return params;
  }
  return {filters,problem,query,reset,accept(value:MetadataQuery){applied=value;}};
}

export function useAuditLabels(){
  const {t,te}=useI18n();
  const objectLabel=(kind:string)=>te('paths.kinds.'+kind)?t('paths.kinds.'+kind):kind;
  function classification(value:string|null) {
    if(value===null)return t('collaboration.notCollected');
    const key='collaboration.classifications.'+value, alternate='paths.events.'+value.replaceAll('.','_');
    return te(key)?t(key):te(alternate)?t(alternate):t('collaboration.unknown')+' ('+value+')';
  }
  return {classification,objectLabel};
}
