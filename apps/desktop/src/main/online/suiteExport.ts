import { indexSuiteRows } from "../../shared/online/suiteIdentity.js";
import { randomUUID } from "node:crypto";
import { closeSync, lstatSync, mkdtempSync, openSync, readFileSync, realpathSync, renameSync, rmdirSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";
import { createBuiltinExecutionRegistry, type RunResult } from "@apitern/core";
import type { OnlineExecutionContext, SuiteExportSource } from "../../shared/online/execution.js";

interface ExportAccess {
  choose(): Promise<string>;
  check(): Promise<void>;
  assertCurrent(): void;
  read(): Promise<RunResult>;
}

const cancelled = { state: "cancelled" } as const;
const reject = (): never => { throw Error("suite-export-unavailable"); };
function destination(path: string) {
  if (!isAbsolute(path)) return reject();
  const resolved = realpathSync(path), stat = lstatSync(resolved, { bigint: true });
  if (!stat.isDirectory() || stat.isSymbolicLink()) return reject();
  return { path:resolved, identity:[stat.dev, stat.ino, stat.birthtimeNs].join("/") };
}

// Only the built-in offline writers see these already projected records. No plugin
// or user-controlled directory is involved in rendering.
async function render(result: RunResult) {
  const registry = createBuiltinExecutionRegistry({ profile:"no-script" });
  let temporary:string|undefined;
  try {
    temporary=mkdtempSync(join(tmpdir(),"apicc-suite-reports-"));
    const files = new Map<string,Buffer>([["report.json",Buffer.from(JSON.stringify(result))]]);
    for (const [format, file] of [["html","report.html"],["junit","junit.xml"]] as const) {
      const reporter = registry.getReporter(format) ?? reject();
      const output = await reporter.render(result,temporary,{alreadyProjected:true});
      if (!output || dirname(output)!==temporary || !lstatSync(output).isFile()) return reject();
      files.set(file,readFileSync(output));
    }
    return files;
  } finally {
    try { if (temporary) rmSync(temporary,{recursive:true,force:true}); } finally { await registry.close(); }
  }
}

function publish(target: ReturnType<typeof destination>, files: Map<string,Buffer>, id: string) {
  if (destination(target.path).identity !== target.identity) return reject();
  const folder = join(target.path,"suite-"+id+"-"+randomUUID().slice(0,8));
  const stage = mkdtempSync(join(target.path,".apicc-suite-"));
  const written:string[]=[];
  try {
    for (const [name, bytes] of files) {
      const file=openSync(join(stage,name),"wx",0o600);
      written.push(name);
      try { writeFileSync(file,bytes); } finally { closeSync(file); }
    }
    renameSync(stage,folder);
  } catch {
    for (const name of written) {
      try { unlinkSync(join(stage,name)); } catch { /* Only remove our generated files. */ }
    }
    try { rmdirSync(stage); } catch { /* Do not recursively remove an external directory. */ }
    throw Error("suite-export-write-failed");
  }
  return {state:"saved" as const,folder};
}

type Ticket = {
  id:string; scope:string; source:SuiteExportSource; access:ExportAccess;
  target:ReturnType<typeof destination>; timer: NodeJS.Timeout; saving:boolean;
};

/** The native picker and report read both cross asynchronous boundaries. A
 * window can invalidate an in-flight read, but cannot supply a path or payload. */
export function createSuiteExporter() {
  const pending = new WeakMap<object,Ticket>();
  const choosing = new WeakMap<object,string>();
  function discard(owner:object, ticket:Ticket) {
    if (pending.get(owner) === ticket) pending.delete(owner);
    clearTimeout(ticket.timer);
  }
  return {
    clearOwner(owner:object) {
      choosing.delete(owner);
      const ticket=pending.get(owner);
      if (ticket) discard(owner,ticket);
    },
    async prepare(owner:object, context:OnlineExecutionContext, source:SuiteExportSource, access:ExportAccess) {
      if (choosing.has(owner) || pending.has(owner)) return reject();
      const id=randomUUID();
      choosing.set(owner,id);
      try {
        await access.check();
        if (choosing.get(owner)!==id) return cancelled;
        access.assertCurrent();
        const path = await access.choose();
        if (!path || choosing.get(owner)!==id) return cancelled;
        access.assertCurrent();
        const target=destination(path);
        const timer=setTimeout(()=>{ if (pending.get(owner)?.id===id) pending.delete(owner); },60000);
        timer.unref();
        pending.set(owner,{id,scope:JSON.stringify(context),source,access,target,timer,saving:false});
        return {state:"ready" as const,ticket:id};
      } finally { if (choosing.get(owner)===id) choosing.delete(owner); }
    },
    async finish(owner:object,context:OnlineExecutionContext,id:string,save:boolean) {
      const ticket = pending.get(owner);
      if (!ticket || ticket.id!==id) return reject();
      if (!save) { discard(owner,ticket); return cancelled; }
      if (ticket.saving) return reject();
      ticket.saving=true;
      try {
        const {access, source}=ticket;
        const current=()=>{
          if (pending.get(owner)!==ticket || JSON.stringify(context)!==ticket.scope) reject();
          access.assertCurrent();
        };
        current();
        await access.check();
        current();
        const result=await access.read();
        current();
        if (result.suite?.suiteRunId!==source.suiteRunId || result.collectionId!==source.suiteId ||
            result.suite.projectId!==source.projectId || !indexSuiteRows(result).valid) return reject();
        const files=await render(result);
        current();
        await access.check();
        current();
        return publish(ticket.target,files,source.suiteRunId);
      } finally { discard(owner,ticket); }
    },
  };
}
