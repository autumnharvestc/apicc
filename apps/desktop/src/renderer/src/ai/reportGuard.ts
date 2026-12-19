import { onBeforeUnmount, watch, type WatchSource } from "vue";

/** A report may be replaced and restored before a model replies. Reopening it starts a new review. */
export function useReportGuard(sources: WatchSource[]) {
  let revision = 0;
  let mounted = true;
  watch(sources, () => { revision++; }, { flush: "sync" });
  onBeforeUnmount(() => { mounted = false; });
  return (matches: () => boolean) => {
    const initial = revision;
    return () => mounted && initial === revision && matches();
  };
}
