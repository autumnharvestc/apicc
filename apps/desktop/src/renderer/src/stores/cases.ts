import { createPinia, defineStore } from "pinia";
import type { ApiRequest, ApiTestCase, DebugFieldState } from "@apitern/core";
import type { ApiccApi } from "../../../shared/types.js";
import type { CaseDraftDeletion } from "../../../shared/types.js";
import type { useEditorStore } from "./editor.js";
import { readSessionRestoreField } from "./debug.js";
import { caseUnit, type EditorUnit } from "./editorDiskRefresh.js";

type Editor = ReturnType<typeof useEditorStore>;
import { duplicateCase } from "../../../shared/directoryChange.js";

export interface CaseIdentity { caseId: string; scope: string }
type PendingCaseDelete = CaseDraftDeletion & { kind: "explicit" | "scope-migration"; replacementScope?: string; generation: number };
type PendingCaseFields = CaseIdentity & { generation: number; fields: DebugFieldState[]; originalValues: Record<string, string> };
type OverrideDraft = { text: string; error: string; parked?: unknown };

function* sessionOverrides(drafts: Map<string, OverrideDraft>, sessionKey: string, generation: number) {
  const context = JSON.stringify([sessionKey, generation]);
  for (const [key, draft] of drafts) {
    const [owner, caseId, scope] = JSON.parse(key) as [string, string, string];
    if (owner === context) yield [caseUnit({ caseId, scope }), draft] as const;
  }
}

function unresolvedFields(record: PendingCaseFields, row: ApiTestCase, request: ApiRequest): DebugFieldState[] {
  return record.fields.filter(field => {
    if (!field.needsInput || ((field.path === "request" || field.path.startsWith("request.")) && !row.requestOverride)) return false;
    return readSessionRestoreField(row.requestOverride ?? request, row.parameters, field.path) === record.originalValues[field.path];
  });
}

function removePendingCaseFields(pendingBySession: Record<string, PendingCaseFields[]>, sessionKey: string | null, identity: CaseIdentity, generation?: number): void {
  if (!sessionKey) return;
  const remaining = (pendingBySession[sessionKey] ?? []).filter((item) =>
    item.caseId !== identity.caseId || item.scope !== identity.scope || (generation !== undefined && item.generation !== generation));
  if (remaining.length > 0) pendingBySession[sessionKey] = remaining;
  else delete pendingBySession[sessionKey];
}

function reconcilePendingDeletes(
  pendingDeletes: Record<string, PendingCaseDelete[]>,
  sessionKey: string,
  generation: number,
  snapshot: string,
): PendingCaseDelete[] {
  const persistedCases = (JSON.parse(snapshot) as { cases: ApiTestCase[] }).cases;
  const valid = (pendingDeletes[sessionKey] ?? []).filter((item) => item.generation === generation
    && persistedCases.some((testCase) => testCase.id === item.caseId && testCase.scope === item.scope));
  if (valid.length > 0) pendingDeletes[sessionKey] = valid;
  else delete pendingDeletes[sessionKey];
  return valid;
}

/** Cases are edited as part of the active ApiAsset; selection/deletion use the physical id+scope pair. */
export function useCasesStore(_api: ApiccApi, editor: Editor) {
  const store = defineStore("cases", {
    state: () => ({
      selectedCase: null as CaseIdentity | null,
      savingKeys: [] as string[],
      pendingDeletes: {} as Record<string, PendingCaseDelete[]>,
      pendingRestoreFields: {} as Record<string, PendingCaseFields[]>,
      overrideDrafts: new Map<string, OverrideDraft>(),
    }),
    getters: {
      selectedCaseId(): string | null { return this.selectedCase?.caseId ?? null; },
      selectedCaseScope(): string | null { return this.selectedCase?.scope ?? null; },
    },
    actions: {
      preserveEditsAfterCaseConfirmation(sessionKey: string, generation: number, submitted: CaseIdentity,
        previousScopes: readonly string[]): void {
        const session = editor.sessions[sessionKey];
        if (!session || session.generation !== generation) return;
        if (session.api.cases.some(item => item.id === submitted.caseId && item.scope === submitted.scope)) return;
        const replacements = session.api.cases.filter(item => item.id === submitted.caseId && !previousScopes.includes(item.scope));
        const pending = reconcilePendingDeletes(this.pendingDeletes, sessionKey, generation, session.snapshot);
        if (pending.some(item => item.caseId === submitted.caseId && item.scope === submitted.scope)) return;
        const replacementScope = replacements.length === 1 ? replacements[0]!.scope : undefined;
        pending.push({ ...submitted, generation, kind: replacementScope === undefined ? "explicit" : "scope-migration",
          ...(replacementScope === undefined ? {} : { replacementScope }) });
        this.pendingDeletes[sessionKey] = pending;
      },
      diskDraftUnits(sessionKey: string, generation: number): EditorUnit[] {
        const session = editor.sessions[sessionKey];
        const units = new Set(session?.generation === generation ? session.caseJsonDrafts?.keys() : []);
        for (const [unit] of sessionOverrides(this.overrideDrafts, sessionKey, generation)) units.add(unit);
        return [...units];
      },
      sessionDraftInputs(key: string) {
        const session = editor.sessions[key];
        if (!session) return;
        const { generation } = session;
        return {
          json: Array.from(session.caseJsonDrafts ?? [], ([unit, fields]) => [unit, [...fields]]),
          overrides: [...sessionOverrides(this.overrideDrafts, key, generation)],
          deletions: this.pendingDeletes[key]?.filter(item => item.generation === generation),
          restore: this.pendingRestoreFields[key]?.filter(item => item.generation === generation),
        };
      },
      hasUnresolvedRestoreInput(sessionKey: string, generation: number, target?: CaseIdentity): boolean {
        const session = editor.sessions[sessionKey];
        if (!session || session.generation !== generation) return false;
        return (this.pendingRestoreFields[sessionKey] ?? []).some((item) => {
          if (item.generation !== generation || (target && (target.caseId!==item.caseId || target.scope!==item.scope))) return false;
          const selected = session.api.cases.find((testCase) => testCase.id === item.caseId && testCase.scope === item.scope);
          return !!selected && unresolvedFields(item, selected, session.api.contract.request).length > 0;
        });
      },
      copyCase(identity: CaseIdentity, version:"saved"|"draft", suffix:string): ApiTestCase {
        if (version === "draft" && editor.activeKey && editor.sessions[editor.activeKey]?.caseJsonDrafts?.has(caseUnit(identity)))
          throw new Error("invalid-case-input");
        if (!editor.api || editor.readOnly) throw Error("case-copy-unavailable");
        const match=(item:ApiTestCase)=>item.id===identity.caseId&&item.scope===identity.scope;
        const draft=editor.api.cases.find(match);
        const source=version==="draft" ? draft : (JSON.parse(editor.snapshot) as {cases:ApiTestCase[]}).cases.find(match);
        if(!draft||!source)throw Error("case-copy-source-changed");
        const result=duplicateCase(source);
        const names=new Set(editor.api.cases.map(c=>c.name));
        const base=result.name+suffix;
        result.name=base;
        for(let n=2;names.has(result.name);n++)result.name=base+" "+n;
        editor.api.cases.push(result);
        this.selectedCase={caseId:result.id,scope:result.scope};
        const key = editor.activeKey;
        const pending = version === "draft" && key && this.pendingRestoreFields[key]?.find(item =>
          item.generation === editor.sessions[key]?.generation && item.caseId === identity.caseId && item.scope === identity.scope);
        if (pending) {
          const request = editor.api.contract.request;
          const fields = unresolvedFields(pending, source, request);
          // Renewed parameter IDs change the request snapshot even while its redacted inputs are unchanged.
          const values = Object.fromEntries(fields.map(({ path }) =>
            [path, readSessionRestoreField(result.requestOverride ?? request, result.parameters, path)]));
          this.setPendingRestoreFields(this.selectedCase, fields, values);
        }
        return result;
      },
      addCase(input: { name: string; scope: string }): ApiTestCase {
        if (!editor.api) throw new Error("未加载接口");
        if (editor.readOnly) throw new Error("工作区处于只读模式，不能修改用例");
        const created: ApiTestCase = {
          id: crypto.randomUUID(),
          name: input.name,
          scope: input.scope,
          parameters: {},
          preOperations: [],
          postOperations: [],
          assertions: [],
          tags: [],
          extractors: [],
        };
        editor.api.cases.push(created);
        this.selectedCase = { caseId: created.id, scope: created.scope };
        return created;
      },

      changeScope(caseId: string, currentScope: string, nextScope: string): boolean {
        if (!editor.api) return false;
        if (editor.readOnly) throw new Error("工作区处于只读模式，不能修改用例");
        if (currentScope === nextScope) return true;
        const target = editor.api.cases.find((testCase) => testCase.id === caseId && testCase.scope === currentScope);
        if (!target) return false;
        if (editor.api.cases.some((testCase) => testCase.id === caseId && testCase.scope === nextScope)) {
          throw new Error(`用例 ${caseId} 已存在 scope ${nextScope}`);
        }
        const sessionKey = editor.activeKey;
        const session = sessionKey ? editor.sessions[sessionKey] : undefined;
        if (sessionKey && session) {
          this.pendingRestoreFields[sessionKey] = (this.pendingRestoreFields[sessionKey] ?? [])
            .filter((item) => item.generation === session.generation)
            .map((item) => item.caseId === caseId && item.scope === currentScope
              ? { ...item, scope: nextScope }
              : item);
          if (this.pendingRestoreFields[sessionKey]!.length === 0) delete this.pendingRestoreFields[sessionKey];
          const originalCases = (JSON.parse(session.snapshot) as { cases: ApiTestCase[] }).cases;
          const pending = reconcilePendingDeletes(this.pendingDeletes, sessionKey, session.generation, session.snapshot);
          const migration = pending.find((item) => item.kind === "scope-migration"
            && item.caseId === caseId && item.replacementScope === currentScope);
          if (migration) {
            if (migration.scope === nextScope) {
              this.pendingDeletes[sessionKey] = pending.filter((item) => item !== migration);
              if (this.pendingDeletes[sessionKey]!.length === 0) delete this.pendingDeletes[sessionKey];
            } else migration.replacementScope = nextScope;
          } else if (originalCases.some((item) => item.id === caseId && item.scope === currentScope)
            && !pending.some((item) => item.kind === "explicit" && item.caseId === caseId && item.scope === currentScope)) {
            pending.push({ kind: "scope-migration", caseId, scope: currentScope, replacementScope: nextScope, generation: session.generation });
          }
          if (pending.length > 0) this.pendingDeletes[sessionKey] = pending;
        }
        const previousUnit = caseUnit({ caseId, scope: currentScope });
        const inputs = session?.caseJsonDrafts?.get(previousUnit);
        if (inputs && session?.caseJsonDrafts) {
          session.caseJsonDrafts.delete(previousUnit);
          session.caseJsonDrafts.set(caseUnit({ caseId, scope: nextScope }), inputs);
        }
        target.scope = nextScope;
        this.selectedCase = { caseId, scope: nextScope };
        return true;
      },

      removeCase(caseId: string, scope: string): boolean {
        if (!editor.api || editor.api.cases.length <= 1) return false;
        if (editor.readOnly) throw new Error("工作区处于只读模式，不能修改用例");
        const index = editor.api.cases.findIndex((testCase) => testCase.id === caseId && testCase.scope === scope);
        if (index < 0) return false;
        const sessionKey = editor.activeKey;
        const session = sessionKey ? editor.sessions[sessionKey] : undefined;
        removePendingCaseFields(this.pendingRestoreFields, sessionKey, { caseId, scope });
        session?.caseJsonDrafts?.delete(caseUnit({ caseId, scope }));
        if (sessionKey && session) {
          const persistedCases = (JSON.parse(session.snapshot) as { cases: ApiTestCase[] }).cases;
          const pending = reconcilePendingDeletes(this.pendingDeletes, sessionKey, session.generation, session.snapshot);
          const migration = pending.find((item) => item.kind === "scope-migration"
            && item.caseId === caseId && item.replacementScope === scope);
          if (migration) {
            migration.kind = "explicit";
            delete migration.replacementScope;
          } else if (persistedCases.some((item) => item.id === caseId && item.scope === scope)
            && !pending.some((item) => item.kind === "explicit" && item.caseId === caseId && item.scope === scope)) {
            pending.push({ kind: "explicit", caseId, scope, generation: session.generation });
          }
          if (pending.length > 0) this.pendingDeletes[sessionKey] = pending;
        }
        editor.api.cases.splice(index, 1);
        if (this.selectedCase?.caseId === caseId && this.selectedCase.scope === scope) {
          const next = editor.api.cases[0]!;
          this.selectedCase = { caseId: next.id, scope: next.scope };
        }
        return true;
      },

      select(caseId: string, scope: string): void {
        if (!editor.api?.cases.some((testCase) => testCase.id === caseId && testCase.scope === scope)) return;
        this.selectedCase = { caseId, scope };
      },

      setPendingRestoreFields(identity: CaseIdentity, fields: DebugFieldState[], originalValues: Record<string, string>): void {
        const sessionKey = editor.activeKey;
        const session = sessionKey ? editor.sessions[sessionKey] : undefined;
        removePendingCaseFields(this.pendingRestoreFields, sessionKey, identity);
        if (!sessionKey || !session || !fields.some((field) => field.needsInput)) return;
        this.pendingRestoreFields[sessionKey] ??= [];
        this.pendingRestoreFields[sessionKey]!.push({
          ...identity,
          generation: session.generation,
          fields: fields.filter((field) => field.needsInput).map((field) => ({ ...field })),
          originalValues: { ...originalValues },
        });
      },

      clearRequestRestoreFields(identity: CaseIdentity): void {
        const sessionKey = editor.activeKey;
        if (!sessionKey) return;
        const pending = this.pendingRestoreFields[sessionKey] ?? [];
        const target = pending.find((item) => item.caseId === identity.caseId && item.scope === identity.scope);
        if (!target) return;
        target.fields = target.fields.filter((field) => field.path !== "request" && !field.path.startsWith("request."));
        for (const field of Object.keys(target.originalValues)) {
          if (field === "request" || field.startsWith("request.")) delete target.originalValues[field];
        }
        if (target.fields.length === 0) removePendingCaseFields(this.pendingRestoreFields, sessionKey, identity);
      },

      resolveDiskDraft(key: string, unit: EditorUnit): void {
        const inputs = editor.sessions[key]?.caseJsonDrafts;
        if (unit === "asset") inputs?.clear(); else inputs?.delete(unit);
        const matches = (item: CaseIdentity) => unit === "asset" || caseUnit(item) === unit;
        this.pendingDeletes[key] = (this.pendingDeletes[key] ?? []).filter((item) => !matches(item));
        this.pendingRestoreFields[key] = (this.pendingRestoreFields[key] ?? []).filter((item) => !matches(item));
        if (!this.pendingDeletes[key]!.length) delete this.pendingDeletes[key];
        if (!this.pendingRestoreFields[key]!.length) delete this.pendingRestoreFields[key];
        for (const entry of this.overrideDrafts.keys()) {
          const [owner, caseId, scope] = JSON.parse(entry) as [string, string, string];
          if ((JSON.parse(owner) as [string])[0] === key && matches({ caseId, scope })) this.overrideDrafts.delete(entry);
        }
      },
      pendingNames(): string[] {
        const key = editor.activeKey, session = key && editor.sessions[key];
        if (!key || !session) return [];
        const original = (JSON.parse(session.snapshot) as { cases: ApiTestCase[] }).cases;
        return (this.pendingDeletes[key] ?? []).flatMap(item => {
          if (item.kind !== "explicit" || item.generation !== session.generation) return [];
          const row = original.find(c => c.id === item.caseId && c.scope === item.scope);
          return row ? [row.name + " (" + row.scope + ")"] : [];
        });
      },
      async save(includeDeletions = false): Promise<void> {
        const selectedIdentity = this.selectedCase ?? (editor.api?.cases[0] ? { caseId: editor.api.cases[0]!.id, scope: editor.api.cases[0]!.scope } : null);
        const identity = selectedIdentity ? { ...selectedIdentity } : null;
        if (!identity) return;
        const sessionKey = editor.activeKey;
        const session = sessionKey ? editor.sessions[sessionKey] : undefined;
        const pending = sessionKey && session
          ? reconcilePendingDeletes(this.pendingDeletes, sessionKey, session.generation, session.snapshot)
          : [];
        const submitted = pending.filter((item) => (includeDeletions && item.kind === "explicit" && !session?.diskConflicts?.[caseUnit(item)])
          || (item.kind === "scope-migration" && item.caseId === identity.caseId && item.replacementScope === identity.scope));
        const deletedCases = submitted.map(({ caseId, scope }) => ({ caseId, scope }));
        const selected = editor.api?.cases.find((testCase) => testCase.id === identity.caseId && testCase.scope === identity.scope);
        const generation = session?.generation;
        const diskEpoch = session?.diskEpoch;
        const submittedRestoreFields = sessionKey && session && selected
          ? (this.pendingRestoreFields[sessionKey] ?? []).filter((item) => item.generation === generation
            && item.caseId === identity.caseId && item.scope === identity.scope)
          : [];
        const pendingFields = sessionKey && session && selected
          ? submittedRestoreFields
            .flatMap((item) => {
              const current = unresolvedFields(item, selected, session.api.contract.request);
              item.fields = current;
              return current.map((field) => ({ ...field }));
            })
          : [];
        if (!sessionKey || this.savingKeys.includes(sessionKey)) return;
        this.savingKeys.push(sessionKey);
        try { await editor.saveCaseDraft(identity, deletedCases, pendingFields); }
        finally { this.savingKeys = this.savingKeys.filter(k => k !== sessionKey); }
        if (sessionKey && (editor.sessions[sessionKey]?.generation !== generation || editor.sessions[sessionKey]?.diskEpoch !== diskEpoch)) return;
        if (sessionKey) {
          // An application during the await replaces its record, even within the same generation.
          const remaining = (this.pendingRestoreFields[sessionKey] ?? []).filter((item) =>
            item.generation !== generation || !submittedRestoreFields.includes(item));
          if (remaining.length > 0) this.pendingRestoreFields[sessionKey] = remaining;
          else delete this.pendingRestoreFields[sessionKey];
        }
        if (sessionKey && this.pendingDeletes[sessionKey]) {
          const savedKeys = new Set(submitted.map((item) => `${item.kind}\0${item.caseId}\0${item.scope}\0${item.generation}`));
          this.pendingDeletes[sessionKey] = this.pendingDeletes[sessionKey]!.filter((item) =>
            !savedKeys.has(`${item.kind}\0${item.caseId}\0${item.scope}\0${item.generation}`));
          if (this.pendingDeletes[sessionKey]!.length === 0) delete this.pendingDeletes[sessionKey];
        }
      },
    },
  })(createPinia());
  editor.registerFullAssetSaveGuard(() => {
    const sessionKey = editor.activeKey;
    const session = sessionKey ? editor.sessions[sessionKey] : undefined;
    if (sessionKey && session && store.hasUnresolvedRestoreInput(sessionKey, session.generation)) {
      throw new Error("请先补齐调试恢复字段，再保存接口。");
    }
  });
  return store;
}
