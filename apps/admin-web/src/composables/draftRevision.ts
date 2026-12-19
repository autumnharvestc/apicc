import { computed, ref, watch, type Ref } from "vue";

/** Hold the displayed revision until the final local edit is cleared or explicitly rebased. */
export function useDraftRevision(draft:Ref<Record<string,unknown>>, current:()=>number|null|undefined) {
 const base=ref<number|null>();
 watch(draft, data=>{
   if(!Object.keys(data).length)base.value=undefined;
   else if(base.value===undefined)base.value=current();
 },{deep:true,flush:'sync'});
 const outdated=computed(()=>base.value!==undefined && current()!==base.value);
 return {outdated,rebase:()=>{base.value=current()}};
}
