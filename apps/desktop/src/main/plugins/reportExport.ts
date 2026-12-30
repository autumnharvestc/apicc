import { randomUUID } from "node:crypto";
import { constants, lstatSync, realpathSync } from "node:fs";
import { copyFile, mkdtemp, rename, rm, unlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, extname, isAbsolute, join, resolve } from "node:path";
import { isStressReportV2, parseStressReport } from "@apitern/core";
import type { ArchiveReporterInput, ArchiveReporterResult } from "../../shared/types.js";
import { readRun } from "../runs.js";
import { workspaceRunsDir } from "../executionContext.js";
import type { createSession } from "../session.js";
import type { PluginsRuntime } from "./runtime.js";

const refuse=():never=>{throw new Error("report-plugin-unavailable");};
function regularFile(file:string){
  const stat=lstatSync(file);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1||realpathSync(file)!==file) refuse();
}

/** Read only a previously scoped, projected archive. Never accept a report object or a destination from IPC. */
export async function exportPluginReport(session:ReturnType<typeof createSession>,runtime:PluginsRuntime,
  input:ArchiveReporterInput,pickFile?:(file:string)=>Promise<string>):Promise<ArchiveReporterResult>{
  const context=session.captureDraftWriteContext();
  const assertCurrent=()=>{
    session.assertDraftWriteContext(context);
    if(session.root!==input.root||!session.locateProject(input.scope)) return refuse();
  };
  const current=()=>{
    assertCurrent();
    const directory=workspaceRunsDir(realpathSync(input.root));
    regularFile(join(directory,input.file));
    regularFile(join(directory,input.file+".scope"));
    const result=readRun(directory,input.file,{scope:input.scope,digest:input.digest});
    if(!result) return refuse();
    const owner=result.kind==="stress"?result.report.projectId:result.projectId??result.suite?.projectId;
    if(owner!==input.scope.projectId) return refuse();
    return result.kind==="stress"?{kind:"stress" as const,report:parseStressReport(result.report)}:result;
  };
  try {
    assertCurrent();
    const [summary,registry]=await Promise.all([runtime.summary(),runtime.registry()]);
    const report=current();
    const items=summary.plugins.flatMap(plugin=>plugin.kind!=="loaded"?[]:(plugin.contributions?.reporters??[]).flatMap(id=>{
      const reporter=registry.getReporter(id);
      if(!reporter) return [];
      const compatible=report.kind==="stress"?reporter.stress?.versions.includes(isStressReportV2(report.report)?2:1):
        reporter.supports?.includes(report.kind??(report.suite?"suite":report.workflow||report.workflowId?"workflow":"collection"));
      return compatible?[{id,name:plugin.name,version:plugin.version??""}]:[];
    }));
    if(!input.reporterId) return {status:"ready",items};
    if(!pickFile||!items.some(row=>row.id===input.reporterId)) return refuse();
    const reporter=registry.getReporter(input.reporterId)??refuse();
    const dir=await mkdtemp(join(realpathSync(tmpdir()),"apicc-report-"));
    try {
      assertCurrent();
      const path=report.kind==="stress"?await reporter.stress!.render(report.report,dir,{alreadyProjected:true}):
        await reporter.render(report,dir,{alreadyProjected:true});
      if(!isAbsolute(path)||dirname(resolve(path))!==dir) return refuse();
      regularFile(path);
      assertCurrent();
      const extension=extname(path).toLowerCase();
      const suggested=/^\.(txt|csv|tsv|html|md|xml|json|pdf|xlsx|zip)$/.test(extension)?extension:".txt";
      const output=await pickFile("report-"+input.digest.slice(0,10)+suggested);
      if(!output) return {status:"cancelled",items};
      const folder=realpathSync(dirname(output));
      if(!isAbsolute(output)||/[\\/]\.apicc[\\/]runs(?:[\\/]|$)/i.test(folder)) return refuse();
      const temp=join(folder,".report-"+randomUUID()+".tmp");
      regularFile(path);
      await copyFile(path,temp,constants.COPYFILE_EXCL);
      try {
        current();
        await rename(temp,output);
      } catch(error) {
        await unlink(temp).catch(()=>undefined);
        throw error;
      }
      return {status:"saved",items};
    } finally { await rm(dir,{recursive:true,force:true}); }
  } catch {return refuse();}
}
