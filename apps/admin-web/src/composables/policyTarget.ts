import {computed, inject, type ComputedRef, type InjectionKey} from 'vue';
import {useI18n} from 'vue-i18n';
import type {PolicyScope} from '../api/collaboration.js';

export const scopeNames:InjectionKey<ComputedRef<PolicyScope & {
  workspace?:string;group?:string;project?:string
}>>=Symbol('policy target');

export function usePolicyTarget(scope:()=>PolicyScope){
  const names=inject(scopeNames,null);
  const {t}=useI18n();
  return computed(()=>{
    const {workspaceId,projectId}=scope();
    if(!workspaceId)return t('paths.platform');
    const current=names?.value.workspaceId===workspaceId?names.value:null;
    const workspace=t('paths.workspace',{name:current?.workspace||workspaceId});
    if(!projectId)return workspace;
    const target=current?.projectId===projectId?current:null;
    return [workspace,target?.group,t('paths.project',{name:target?.project||projectId})].filter(Boolean).join(' / ');
  });
}
