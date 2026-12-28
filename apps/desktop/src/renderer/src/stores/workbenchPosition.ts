import { computed, inject, reactive, ref, type Ref, type ComputedRef, type InjectionKey } from "vue";
import type { SwitchView, ApiSubView } from "../viewSwitch.js";
import type { NotificationPosition } from "./onlineSchedules.js";
import type { LaunchKind } from "../execution/launch.js";

export type RecordPosition = { jobId: string; executionId: string; agentId: string } | { runId: string };

export type PendingLocalLaunch = { kind: LaunchKind; id: string; token: string; name:string; environment?:string; started:number; stopping:boolean };

export function newWorkbenchPosition(pendingLocalLaunch: Ref<PendingLocalLaunch | null> = ref(null)) {
  return reactive({
    view: "api" as SwitchView,
    apiSubView: "debug" as ApiSubView,
    contractFocus: null as { owner:string; response:string } | null,
    responseSelection: new Map<string,string>(),
    requestSection: "params" as "params" | "headers" | "body" | "auth" | "effective",
    containerPath: "",
    localStressOpen: false,
    localStressDraft: "",
    stressSection:"configuration" as "configuration"|"settings"|"report",
    onlineStressPlanId: "",
    onlineTestPane: "cases" as "cases" | "scenario" | "datasets" | "suites" | "stress",
    workflowSearch: "",
    workflowUsages: "",
    workflowListScroll: 0,
    workflowReport: "",
    revisionCandidate: null as null | {
      version: string; head: string; mode: "draft" | "copy"; target: string; library: boolean;
      name: string; apiFields?: {version: string; description: string};
    },
    reportJump: false,
    environmentPane: "",
    environmentHeader: null as { index: number; key: string } | null,
    environmentTitle: "",
    testReveal: 0,
    testSearch: { "api-cases": "", scenario: "", datasets: "", suites: "" },
    evidenceRows: {} as Record<string, import("../execution/evidenceRows.js").CaseRowSelection>,
    onlineCaseApi: "",
    onlineCase: null as { api: string; caseId: string; scope: string } | null,
    runPane: "launch" as "launch" | "records" | "schedules" | "notifications",
    localRecord: null as { file: string; digest?: string; legacy: boolean } | null,
    onlineRecord: null as RecordPosition | null,
    revealingRecord: false,
    recordListOnly: false,
    recordRestore: 0,
    recordScrollTop: 0,
    scheduleId: "",
    scheduleRestore: 0,
    scheduleHistory: null as null | { scheduleId: string; top: number; left: number; last?: string; occurrenceId?: string;
      jobId?: string | null; executionId?: string | null },
    scheduleSearch: "",
    scheduleFilter: "all",
    scheduleListScroll: 0,
    scheduleDetailScroll: 0,
    notification: null as NotificationPosition | null,
    launchSearch: "",
    pendingLocalLaunch,
    sessionCases: [] as import("../../../shared/types.js").CaseRunRecord[],
    recordQuery: "", recordFilter: "", recordKind: "", recordLocation: "", recordFrom:"", recordTo:"",
    launchTarget: null as { kind: LaunchKind; id: string } | null,
    apiPath: "",
    apiExplicitlyEmpty: false,
    responseByApi: {} as Record<string, boolean>,
    apiRequestId: "",
  });
}
export type WorkbenchPosition = ReturnType<typeof newWorkbenchPosition>;
export const workbenchPositionKey: InjectionKey<ComputedRef<WorkbenchPosition>> = Symbol("workbenchPosition");

/** Standalone panels own a position for their component lifetime. The workbench provides one per open project. */
export function useWorkbenchPosition(scope?: () => string) {
  return inject(workbenchPositionKey, () => {
    const positions = new Map<string, WorkbenchPosition>();
    return computed(() => {
      const key = scope?.() ?? "";
      if (!positions.has(key)) positions.set(key, newWorkbenchPosition());
      return positions.get(key)!;
    });
  }, true);
}
