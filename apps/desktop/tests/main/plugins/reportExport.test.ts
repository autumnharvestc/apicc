import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it, vi } from "vitest";
import { computeReport } from "@apitern/core";
import { createSession } from "../../../src/main/session.js";
import { createIpcDeps } from "../../../src/main/ipc.js";
import { listRuns, writeRunScope, writeStressRunScope } from "../../../src/main/runs.js";
import { IDS, makeTempRoot, makeWorkspace, persistWorkspace } from "../helpers/contract-assets.js";
import { parseIpcArgs } from "../../../src/shared/ipc-contract.js";

it("F02-7 exports a selected verified archive once, refusing stale, missing, incompatible and escaped files",async()=>{
  const temp=await makeTempRoot();
  const root=join(temp.path,"workspace"),pkg=join(temp.path,"pkg"),dir=join(root,".apicc","runs");
  try {
    mkdirSync(root);
    const session=createSession();
    await persistWorkspace(root,makeWorkspace());
    await session.open(root);
    const scope={workspaceId:IDS.workspace,groupId:IDS.groupOne,projectId:IDS.projectOne};
    const file="saved.json";
    const source={collectionId:IDS.projectOne,collectionName:"Saved orders",startedAt:"2026-09-02T00:00:00.000Z",
      finishedAt:"2026-09-02T00:00:01.000Z",total:2,passed:1,failed:1,cases:[],projectId:scope.projectId};
    mkdirSync(dir,{recursive:true});
    writeFileSync(join(dir,file),JSON.stringify(source));
    expect(writeRunScope(root,file,scope)).toBe(true);
    const input={root:session.root!,file,scope,digest:listRuns(dir)[0]!.archiveDigest!};
    mkdirSync(pkg);
    mkdirSync(join(temp.path,".apicc"));
    const id="example.reports/reporter.";
    const names=["text","suite","outside","broken","stress"];
    const manifest={manifestVersion:1,id:"example.reports",name:"demo-reports",version:"0.1.0",apiVersion:1,
      engines:{apicc:"^0.1.0 || 0.1.1-alpha"},entry:"./index.js",capabilities:["reporter"],contributions:names.map(name=>({kind:"reporter",id:id+name}))};
    writeFileSync(join(pkg,"package.json"),JSON.stringify({name:manifest.name,version:manifest.version,type:"module"}));
    writeFileSync(join(pkg,"apicc-plugin.json"),JSON.stringify(manifest));
    writeFileSync(join(pkg,"index.js"),"import {join} from 'node:path';import {writeFileSync} from 'node:fs';"+
      "export default {manifest:"+JSON.stringify(manifest)+",setup(ctx){for(const c of this.manifest.contributions)"+
      "ctx.register({...c,supports:[c.id.endsWith('suite')||c.id.endsWith('stress')?'suite':'collection'],"+
      "stress:c.id.endsWith('stress')?{versions:[1],evidence:'none',async render(view,dir){const path=join(dir,'stress.txt');"+
      "writeFileSync(path,'Stress V'+view.sourceVersion+' '+view.caseRows.total);return path;}}:undefined,async render(report,dir){"+
      "if(c.id.endsWith('outside'))return "+JSON.stringify(join(pkg,"apicc-plugin.json"))+";"+
      "if(c.id.endsWith('broken'))throw Error('PRIVATE');const file=join(dir,'orders.txt');"+
      "writeFileSync(file,report.title+' '+report.rows.passed+'/'+report.rows.total);return file;}})}};");
    writeFileSync(join(temp.path,".apicc","plugins.json"),JSON.stringify({plugins:[pkg]}));
    const target=join(temp.path,"result.txt");
    const pickReportFile=vi.fn(async()=>"");
    const deps=createIpcDeps({session,plugins:{homeDir:temp.path},pickDirectory:async()=>"",saveFile:async()=>"",pickReportFile});
    const call=(extra:Record<string,unknown>={})=>deps.handle("runs:reporter",{}, {...input,...extra});
    expect(()=>parseIpcArgs("runs:reporter",[{...input,file:"../foreign.json"}])).toThrow();
    expect(await call()).toMatchObject({status:"ready",items:[{id:id+"broken"},{id:id+"outside"},{id:id+"text"}]});
    for(const reporter of ["outside","broken","suite","absent"]) await expect(call({reporterId:id+reporter})).rejects.toThrow("report-plugin-unavailable");
    expect(pickReportFile).not.toHaveBeenCalled();
    expect(await call({reporterId:id+"text"})).toMatchObject({status:"cancelled"});
    expect(existsSync(target)).toBe(false);
    pickReportFile.mockResolvedValue(target);
    expect(await call({reporterId:id+"text"})).toMatchObject({status:"saved"});
    expect(readFileSync(target,"utf8")).toBe("Saved orders 1/2");
    expect(listRuns(dir)).toHaveLength(1);
    await expect(call({scope:{...scope,projectId:IDS.projectTwo}})).rejects.toThrow();
    writeFileSync(join(dir,file),JSON.stringify({...source,collectionName:"changed"}));
    await expect(call({reporterId:id+"text"})).rejects.toThrow();
    expect(pickReportFile).toHaveBeenCalledTimes(2);
    const stressFile="stress.json";
    writeFileSync(join(dir,stressFile),JSON.stringify({...computeReport([],{concurrency:1,startedAt:0,finishedAt:0}),projectId:scope.projectId}));
    writeStressRunScope(root,stressFile,scope);
    const stress={file:stressFile,digest:listRuns(dir).find(row=>row.file===stressFile)!.archiveDigest};
    expect(await call(stress)).toMatchObject({status:"ready",items:[{id:id+"stress"}]});
    await expect(call({...stress,reporterId:id+"text"})).rejects.toThrow("report-plugin-unavailable");
    expect(await call({...stress,reporterId:id+"stress"})).toMatchObject({status:"saved"});
    expect(readFileSync(target,"utf8")).toBe("Stress V1 0");
  } finally {await temp.dispose();}
});
