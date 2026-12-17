import { onBeforeUnmount, onMounted, watch } from "vue";

/** Fill gaps left by portals which unmount their focus trap. Never steal focus from the destination. */
export function useLayerFocus(owner:()=>unknown) {
  const stack=new Map<HTMLElement,{trigger:HTMLElement;scope:unknown}>();
  let last:HTMLElement|undefined;
  const observer=new MutationObserver(()=>{
    for (const [layer,{trigger,scope}] of [...stack].reverse()) {
      if (layer.isConnected && !layer.closest('[hidden],[aria-hidden="true"],[style*="display: none"]')) continue;
      stack.delete(layer);
      if (owner()!==scope || !trigger.isConnected || trigger.closest('[hidden],[inert],[style*="display: none"]')) continue;
      if (document.activeElement===document.body || layer.contains(document.activeElement))
        trigger.focus({preventScroll:true});
    }
    if (!stack.size) observer.disconnect();
  });
  function capture(event:FocusEvent) {
    if (!(event.target instanceof HTMLElement)) return;
    const layer=event.target.closest<HTMLElement>('.ant-modal-wrap,.ant-drawer,[role="dialog"],dialog');
    const trigger=event.relatedTarget instanceof HTMLElement && event.relatedTarget!==document.body ? event.relatedTarget : last;
    if (layer && trigger && !layer.contains(trigger) && !stack.has(layer)) {
      stack.set(layer,{trigger,scope:owner()});
      for(let parent:HTMLElement|null=layer;parent && parent!==document.documentElement;parent=parent.parentElement)
        observer.observe(parent,{childList:true,attributes:true,attributeFilter:["style","hidden","aria-hidden"]});
    }
    last=event.target;
  }
  function clear(){stack.clear();observer.disconnect();last=undefined;}
  watch(owner,clear,{flush:"sync"});
  onMounted(()=>document.addEventListener("focusin",capture));
  onBeforeUnmount(()=>{clear();document.removeEventListener("focusin",capture);});
}
