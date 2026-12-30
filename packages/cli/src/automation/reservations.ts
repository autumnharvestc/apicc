import {createHash,randomUUID} from "node:crypto";
import {mkdirSync,lstatSync,realpathSync,openSync,closeSync} from "node:fs";
import {join,resolve} from "node:path";
import {createRequire} from "node:module";
import type {DatabaseSync} from "node:sqlite";
import {z} from "zod";
import {ExecutionLocationSchema} from "@apitern/execution/contract";
import type {McpPreparedSummary} from "../mcp/execution.js";
import {assertMcpIntentId} from "../mcp/intents.js";
import {CliInputError} from "../machineOutput.js";

const reference=z.string().min(1).max(512);
const record=z.object({
  plan:z.object({inputHash:reference.optional(),maxConcurrency:z.number().int().optional(),timeoutMs:z.number().int().optional(),datasetId:reference.optional(),draftApproval:reference.optional()}).strict().optional(),
  targets:z.array(z.object({targetRef:reference,binding:reference}).strict()).min(1).max(500).optional(),
  targetRef:reference,location:ExecutionLocationSchema,environmentId:reference.optional(),
  revision:reference,expires:z.number().int(),binding:reference,
}).strict();
const hash=(value:unknown)=>createHash("sha256").update(JSON.stringify(value)).digest("hex");
const unavailable=()=>new CliInputError("ticket_unavailable","本项目没有可用的准备票据，请重新预览。");
export function fixedBinding(s:McpPreparedSummary) {
  // A subsequent CLI process must acquire its own live material handles. Bind the repeat
  // to the same business inputs rather than time-based host handles and snapshot IDs.
  return hash([s.targetKind,s.environmentId,s.location,s.definitionRevision,s.assetVersion,
    s.manifestHash,s.executionProfile,s.policyVersion,Object.entries(s.materialVersions??{}).sort(),
    s.dataDigest,s.networkRevision,s.networkSelection,s.scriptPlanDigest,s.budgets,...(s.attachmentDigest?[s.attachmentDigest]:[])]);
}
export function reservations(root:string,owner:string) {
  const canonical=(name:string)=>process.platform==="win32"?name.toLowerCase():name;
  const dir=resolve(root,"cli-confirmations");
  mkdirSync(dir,{recursive:true,mode:0o700});
  if(canonical(realpathSync(dir))!==canonical(dir)) throw unavailable();
  const path=join(dir,hash(owner)+".sqlite");
  try {closeSync(openSync(path,"wx",0o600));}
  catch(e){if((e as NodeJS.ErrnoException).code!=="EEXIST") throw unavailable();}
  const stat=lstatSync(path);
  if(!stat.isFile()||stat.isSymbolicLink()||stat.nlink!==1) throw unavailable();
  const sqlite=createRequire(import.meta.url)("node:sqlite") as typeof import("node:sqlite");
  function transaction<T>(action:(db:DatabaseSync)=>T) {
    const db=new sqlite.DatabaseSync(path);
    try {
      db.exec("PRAGMA busy_timeout=4000; BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS tickets (id TEXT PRIMARY KEY, cfg TEXT, expires INTEGER, intent TEXT UNIQUE, cancel INTEGER NOT NULL DEFAULT 0, run TEXT)");
      db.exec("CREATE TABLE IF NOT EXISTS active (id TEXT PRIMARY KEY, pid INTEGER NOT NULL, beat INTEGER NOT NULL)");
      db.exec("CREATE TABLE IF NOT EXISTS children (id TEXT NOT NULL, ordinal INTEGER NOT NULL, run TEXT NOT NULL, PRIMARY KEY(id,ordinal))");
      const result=action(db);
      db.exec("COMMIT");return result;
    } finally {db.close();}
  }
  const lookup=(db:DatabaseSync,id:string)=>{
    if(!z.string().uuid().safeParse(id).success) throw unavailable();
    const row=db.prepare("SELECT cfg,intent,cancel,run FROM tickets WHERE id=?").get(id);
    if(!row || typeof row.cfg!=="string") throw unavailable();
    return {cfg:record.parse(JSON.parse(row.cfg)),intent:row.intent as string|null,runId:row.run as string|null,cancel:Boolean(row.cancel)};
  };
  return {
    issue(input:z.input<typeof record>){
      const cfg=record.parse(input);
      return transaction(db=>{
        db.prepare("DELETE FROM tickets WHERE intent IS NULL AND expires<=?").run(Date.now());
        if(Number(db.prepare("SELECT count(*) AS n FROM tickets WHERE intent IS NULL").get()?.n)>=32) throw new CliInputError("ticket_limit","准备票据已到上限，请先放弃未使用的票据。");
        // A consumed intent is a replay guard even when the final report was not retained.
        if(Number(db.prepare("SELECT count(*) AS n FROM tickets").get()?.n)>=10000)
          throw new CliInputError("archive_limit","本项目回执已达保留上限，请先核对未收束的运行。");
        const id=randomUUID();
        db.prepare("INSERT INTO tickets(id,cfg,expires) VALUES (?,?,?)").run(id,JSON.stringify(cfg),cfg.expires);
        return id;
      });
    },
    discard(id:string) {
      transaction(db=>{
        if(lookup(db,id).intent) throw unavailable();
        db.prepare("DELETE FROM tickets WHERE id=? AND intent IS NULL").run(id);
      });
    },
    read(id:string,intent:string) {
      assertMcpIntentId(intent);
      return transaction(db=>{
        const row=lookup(db,id);
        if(row.intent && row.intent!==hash(intent)) throw unavailable();
        if(!row.intent && row.cfg.expires<=Date.now()) throw unavailable();
        return row;
      });
    },
    claim(id:string,intent:string,runId:string) {
      return transaction(db=>{
        const item=lookup(db,id);
        if(item.intent || item.cfg.expires<=Date.now() || db.prepare("SELECT id FROM tickets WHERE intent=?").get(hash(intent)))
          throw new CliInputError("intent_used","提交意图已使用或票据失效，请查询原运行。");
        db.prepare("UPDATE tickets SET intent=?,run=? WHERE id=?").run(hash(intent),runId,id);
      });
    },
    child(id:string,ordinal:number,runId:string) {
      return transaction(db=>{
        const item=lookup(db,id);
        if(!item.intent || !item.cfg.targets?.[ordinal]) throw unavailable();
        if(item.cancel&&runId.startsWith("intent:"))return true;
        db.prepare("INSERT INTO children VALUES (?,?,?) ON CONFLICT(id,ordinal) DO UPDATE SET run=excluded.run")
          .run(id,ordinal,runId);
        return item.cancel;
      });
    },
    batch(id:string) {
      return transaction(db=>{
        const state=lookup(db,id);
        if(!state.cfg.targets) throw unavailable();
        const rows=db.prepare("SELECT ordinal,run FROM children WHERE id=? ORDER BY ordinal").all(id);
        const active=!!db.prepare("SELECT id FROM active WHERE id=? AND beat>=?").get(id,Date.now()-10000);
        return {...state,active,children:rows.map(x=>({index:Number(x.ordinal),runId:String(x.run)}))};
      });
    },
    attach(id:string,runId:string) {
      transaction(db=>{
        if(db.prepare("UPDATE tickets SET run=? WHERE id=? AND intent IS NOT NULL").run(runId,id).changes!==1)throw unavailable();
        db.prepare("INSERT INTO active VALUES(?,?,?)").run(id,process.pid,Date.now());
      });
    },
    detach(id:string){
      transaction(db=>db.prepare("DELETE FROM active WHERE id=? AND pid=?").run(id,process.pid));
    },
    recordAgentStop(id:string) {
      transaction(db=>{
        const {cfg,intent}=lookup(db,id);
        if(!intent||!cfg.targets||cfg.location.kind!=="agent")throw unavailable();
        db.prepare("UPDATE tickets SET cancel=1 WHERE id=?").run(id);
      });
    },
    cancel(runId:string) {
      return transaction(db=>{
        const live=db.prepare("SELECT t.id,a.pid FROM active a INNER JOIN tickets t ON t.id=a.id WHERE t.run=? AND a.beat>=?")
          .get(runId.replace(/^result:/,""),Date.now()-10000);
        if(!live||typeof live.pid!=="number"||typeof live.id!=="string"||live.pid<=0)return false;
        try{process.kill(live.pid,0);}catch{return false;}
        return db.prepare("UPDATE tickets SET cancel=1 WHERE id=? AND intent IS NOT NULL").run(live.id).changes===1;
      });
    },
    stopped(id:string) {return transaction(db=>{
      if(db.prepare("UPDATE active SET beat=? WHERE id=? AND pid=?").run(Date.now(),id,process.pid).changes!==1)throw unavailable();
      return lookup(db,id).cancel;
    });},
  };
}
