import { computed, nextTick, onBeforeUnmount, ref, watch, type Ref } from "vue";

type Reading = { expanded:boolean; rows:number[]; scroll:number; focus?:number };
/** Only UI state, scoped to an open project. Never retain reports, DOM nodes or raw payloads. */
const readings = new WeakMap<object, Map<string,Reading>>();
export function useReportReading(owner:Ref<object>, record:Ref<string>, expanded:Ref<boolean>, active?:Ref<boolean>) {
  // A hidden online record stays mounted. Leaving it must save the same state as an unmount.
  const key = computed(()=> active?.value === false ? "" : record.value);
  const container = ref<HTMLElement>();
  let focus:number | undefined;
  function rememberFocus(event:Event) {
    const root = container.value;
    const button = (event.target as Element)?.closest?.("button[data-testid=evidence-locate]");
    if (root && button) focus = Array.from(root.querySelectorAll("button[data-testid=evidence-locate]")).indexOf(button);
  }
  function scroller(el:HTMLElement) { return el.closest<HTMLElement>(".record-detail") ?? el; }
  let waiting:MutationObserver|undefined;
  let rendered:{scope:object;id:string}|undefined;
  function save(scope:object, id:string) {
    const el = container.value;
    if (!el || !id) return;
    const positions = readings.get(scope) ?? new Map<string, Reading>();
    const rows = Array.from(el.querySelectorAll<HTMLDetailsElement>("details.case-entry")).flatMap((row,i) => row.open ? [i] : []);
    positions.delete(id);
    positions.set(id,{expanded:expanded.value,rows,scroll:scroller(el).scrollTop,focus});
    if (positions.size > 12) positions.delete(positions.keys().next().value!);
    readings.set(scope,positions);
  }
  watch([owner,key], ([scope,id], previous) => {
    waiting?.disconnect();
    if (previous?.[0] && previous[1]) save(previous[0],previous[1]);
    rendered={scope,id};
    const state = readings.get(scope)?.get(id);
    focus = state?.focus;
    expanded.value = !!state?.expanded;
    void nextTick(() => {
      const el = container.value;
      if (!el || key.value!==id || owner.value!==scope) return;
      el.querySelectorAll<HTMLDetailsElement>("details.case-entry").forEach((row,i)=>row.open=!!state?.rows.includes(i));
      scroller(el).scrollTop = state?.scroll ?? 0;
      if (!state?.expanded || state.focus===undefined) return;
      const button=el.querySelectorAll<HTMLButtonElement>("button[data-testid=evidence-locate]")[state.focus];
      if (!button) return;
      if (!button.disabled) button.focus({preventScroll:true});
      else {
        const active=document.activeElement;
        waiting=new MutationObserver(()=>{
          waiting?.disconnect();
          if (document.activeElement===active && !button.disabled && expanded.value && owner.value===scope && key.value===id)
            button.focus({preventScroll:true});
        });
        waiting.observe(button,{attributes:true,attributeFilter:["disabled"]});
      }
    });
  },{immediate:true});
  onBeforeUnmount(()=>{waiting?.disconnect();if (rendered) save(rendered.scope,rendered.id);});
  return {container,rememberFocus};
}
