import {inject,onBeforeUnmount,onMounted,ref} from 'vue';
import {matchedRouteKey,onBeforeRouteLeave,onBeforeRouteUpdate} from 'vue-router';

/** A form must not disappear while a write is unresolved, or silently drop edits. */
export function useAdminFormNavigation(options:{dirty:()=>boolean;busy:()=>boolean;uncertain?:()=>boolean;retainOnRouteLeave?:boolean;message:(key:string)=>string}){
  const blocked=ref(false);
  function mayLeave(){
    if(options.retainOnRouteLeave)return true;
    if(options.busy()){blocked.value=true;return false;}
    blocked.value=false;
    if(options.uncertain?.())return window.confirm(options.message('common.leaveUnconfirmed'));
    return !options.dirty()||window.confirm(options.message('common.leaveUnsaved'));
  }
  // Standalone component mounts are also used in previews/tests without RouterView.
  if(inject(matchedRouteKey,undefined)?.value){
    onBeforeRouteLeave(to=>to.name==='login'||mayLeave());
    onBeforeRouteUpdate((to,from)=>JSON.stringify([to.params.id,to.params.projectId,to.query.projectId])===JSON.stringify([from.params.id,from.params.projectId,from.query.projectId])||mayLeave());
  }
  const unload=(event:BeforeUnloadEvent)=>{if(options.busy()||options.dirty()||options.uncertain?.()){event.preventDefault();event.returnValue='';}};
  onMounted(()=>window.addEventListener('beforeunload',unload));
  onBeforeUnmount(()=>window.removeEventListener('beforeunload',unload));
  return {blocked,mayLeave};
}
