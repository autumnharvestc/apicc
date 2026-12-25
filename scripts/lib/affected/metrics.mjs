// Pure arithmetic over already authorised, de-identified observations.
// No I/O, hooks, or ability to start a process or change account settings.
const count=v=>Number.isSafeInteger(v)&&v>=0;
const sum=(rows,field)=>rows.reduce((n,row)=>n+row[field],0);
const known=(rows,key)=>rows.every(r=>count(r[key]))?sum(rows,key):null;
const bins=(names,rows,key)=>Object.fromEntries(names.map(k=>[k,rows.filter(r=>r[key]===k).length]));
const interval=r=>count(r.start)&&count(r.end)&&r.end>=r.start;
const ratio=(n,d,scale=1)=>n!==null&&d>0?n*scale/d:null;
const diff=(a,b)=>count(a)&&count(b)&&b>=a?b-a:null;

function merged(rows) {
  let end=0,total=0;
  for(const r of [...rows].sort((a,b)=>a.start-b.start)) {
    if(!interval(r))return null;
    total+=Math.max(0,r.end-Math.max(end,r.start));
    end=Math.max(end,r.end);
  }
  return total;
}
// Half-open intervals. A repair embedded in the parent's task is still
// classified as a repair but must not create an additional worker.
function timeline({tasks,waits,commands},points) {
  if(!tasks?.length||!tasks.every(r=>interval(r)&&count(r.owner)))return null;
  const events=tasks.flatMap(r=>[[r.start,1,r.owner],[r.end,-1,r.owner]]).sort((a,b)=>a[0]-b[0]);
  const owners=new Map(),parallel={};
  const first=events[0][0], last=events.at(-1)[0];
  let t=first,active=0,cumulative=0,peak=0;
  const byTime=points?.filter(p=>p.at>=first&&p.at<last).sort((a,b)=>a.at-b.at);
  let i=0;
  for(const [at,delta,id] of events) {
    const n=owners.size,ms=at-t;
    if(ms) {
      const b=parallel[n]??={ms:0,units:byTime?0:null};
      b.ms+=ms;
      while(byTime&&byTime[i]?.at<at)b.units+=byTime[i++].units;
      if(n)active+=ms;
      cumulative+=n*ms;
      peak=Math.max(n,peak);
    }
    owners.set(id,(owners.get(id)??0)+delta);
    if(!owners.get(id))owners.delete(id);
    t=at;
  }
  for(const bucket of Object.values(parallel))bucket.perHour=ratio(bucket.units,bucket.ms,3600000);
  const phases={};
  for(const phase of ['review','dev','resource','push','ci','fix','diagnosis','author']) {
    const rows=tasks.filter(t=>t.phase===phase);
    phases[phase]=rows.length?merged(rows):null;
  }
  return {elapsed:last-first,active,idle:last-first-active,cumulative,peak,phases,parallel,
    wait:waits?merged(waits):null,commandMs:commands?.every(interval)?sum(commands,'end')-sum(commands,'start'):null};
}
function usage({responses,cumulative}) {
  const unique=new Map(),groups=new Map();
  const unknown={units:null,cached:null,reconciled:null,groups:[]};
  if(!responses?.length)return unknown;
  for(const r of responses) {
    if(r.inherited)continue;
    const fields=[r.input,r.cached,r.output,r.id,r.thread,r.root,r.at,r.model];
    if(!fields.every(count)||r.cached>r.input||(r.reasoning??0)>r.output)return unknown;
    const identity=JSON.stringify([...fields,r.kind,r.reasoning,r.effort]);
    if(unique.has(r.id)) {
      if(unique.get(r.id).identity!==identity)return unknown;
      continue;
    }
    const units=r.input-r.cached+r.output;
    unique.set(r.id,{...r,identity,units});
    const key=JSON.stringify([r.root,r.model,r.effort]);
    if(!groups.has(key))groups.set(key,{root:r.root,model:r.model,
      effort:['low','medium','high','xhigh'].includes(r.effort)?r.effort:null,units:0,cached:0});
    const group=groups.get(key);
    group.units+=units;group.cached+=r.cached;
  }
  if(!unique.size)return unknown;
  const events=[...unique.values()].sort((a,b)=>a.at-b.at);
  const reconciled=cumulative?['input','cached','output'].every(k=>sum(events,k)===cumulative[k]):null;
  return {units:sum(events,'units'),cached:sum(events,'cached'),output:sum(events,'output'),reasoning:known(events,'reasoning'),
    unique:events.length,reconciled,groups:[...groups.values()],events};
}
function context(events,units) {
  const pending=new Set(),seen=new Set();
  let compressed=0,restored=0,first=0,reentry=0,combined=0,recoveries=0;
  for(const r of events??[]) {
    const thread=r.root+'/'+r.thread;
    if(!seen.has(thread))first+=r.units;
    seen.add(thread);
    if(r.reentry)reentry+=r.units;
    const restore=pending.delete(thread);
    if(restore){restored+=r.units;recoveries++;}
    if(r.kind==='compact'){compressed+=r.units;pending.add(thread);}
    if(restore||r.kind==='compact')combined+=r.units;
  }
  const complete=events?.every(r=>['work','compact','coordination','tool','review'].includes(r.kind));
  const percent=pending.size||!complete?null:ratio(combined,units,100);
  return {percent,underTarget:percent===null?null:percent<8,...(events?{compressed,restored,first,reentry,recoveries}:{})};
}
function coordination(rows,units) {
  if(!rows)return null;
  const perMillion=ratio(rows.length,units,1e6);
  return {calls:rows.length,started:rows.filter(r=>r.kind==='spawn'&&r.started).length,
    byKind:bins(['message','spawn','followup','list','wait'],rows,'kind'),
    messages:bins(['in','out'],rows.filter(r=>r.kind==='message'),'direction'),
    perMillion,underTarget:perMillion===null?null:perMillion<45};
}
function practice({skills,tests}) {
  const fails=new Map(),intervals=[];
  let weak=0;
  for(const t of [...(tests??[])].sort((a,b)=>a.start-b.start)) {
    const key=[t.root,t.selection,t.condition,t.assertion];
    if(!interval(t)||!key.every(count)||!count(t.total)||!t.total||t.cleanup===false||t.interrupted){weak++;continue;}
    const id=JSON.stringify([...key,t.total]);
    if(t.code===1&&t.expectedFailure) {
      if(!fails.has(id))fails.set(id,t.end);
    } else if(t.code===0 && fails.has(id) && t.start>=fails.get(id)) {
      intervals.push(t.end-fails.get(id));fails.delete(id);
    } else weak++;
  }
  return {pairs:tests?intervals.length:null,intervals,weak:tests?weak+fails.size:null,
    processMs:tests?.every(interval)?sum(tests,'end')-sum(tests,'start'):null,
    reads:skills?.length??null,readMs:skills?merged(skills):null,mixed:skills?.filter(r=>r.mixed).length??null,
    adjacentUnits:skills?known(skills,'adjacentUnits'):null};
}
function classify({file,generated}) {
  if(generated||/(^|\/)(generated|dist)\/|(?:\.gen|boundary)\.json$/i.test(file))return 'generated';
  if(/(^|\/)(__tests__|tests?|fixtures)\/|[.](test|spec)\.[cm]?[jt]sx?$/.test(file))return 'test';
  if(/(^|\/)(docs?|archives)\/|\.md$/i.test(file))return 'doc';
  if(/(^|\/)(migrations?|migrate)\/|\.sql$/i.test(file))return 'migration';
  if(/(^|\/)(\.github|deploy)\/|(?:\.ya?ml|\.toml|\.config\.[^.]+|package\.json|pom\.xml)$/i.test(file))return 'config';
  return 'implementation';
}
function counters(rows) {
  if(!rows)return null;
  const totals=items=>({files:items.length,add:known(items,'add'),del:known(items,'del'),renamed:items.filter(i=>i.rename).length});
  return {...totals(rows),categories:Object.fromEntries(['test','doc','config','generated','migration','implementation']
    .map(k=>[k,totals(rows.filter(item=>classify(item)===k))]))};
}
export function volume({net,commits}) {
  return {net:counters(net),commits:commits?.map(counters)??null,churn:counters(commits?.flat())};
}
export function verification(runs) {
  if(!runs?.length)return null;
  const ordered=[...runs].sort((a,b)=>a.start-b.start);
  const full=ordered.filter(r=>r.full), first=full[0],covered=new Set();
  let extraCommands=0,extraRounds=0,forced=0,obsoleteMs=0;
  for(const r of full) {
    const k=JSON.stringify([r.base,r.candidate]);
    if(r.fresh)forced++;
    else if(covered.has(k)&&r.executed>0){extraCommands+=r.executed;extraRounds++;}
    if(r.complete)covered.add(k);else covered.delete(k);
  }
  for(const r of ordered)if(r.obsoleteAt!=null)obsoleteMs+=Math.max(0,r.end-Math.max(r.start,r.obsoleteAt));
  const heavy=ordered.filter(r=>r.heavy&&interval(r)).map((r,owner)=>({...r,owner}));
  const peakHeavy=ordered.every(r=>typeof r.heavy==='boolean')?(timeline({tasks:heavy})?.peak??0):null;
  const eligible=full.length?known(full,'eligible'):null,hits=full.length?known(full,'hits'):null;
  const byBase=new Map();
  for(const r of full) {
    if(!byBase.has(r.base))byBase.set(r.base,{rounds:0,toCoverage:null});
    const scope=byBase.get(r.base);
    scope.rounds++;
    if(r.complete&&scope.toCoverage===null)scope.toCoverage=scope.rounds;
  }
  return {first:first?{commands:first.failedCommands??null,cases:first.failedCases??null,notRun:first.notRun??null,at:first.firstFailure??null}:null,
    roundsToCoverage:byBase.get(first?.base)?.toCoverage??null,byBase:[...byBase.values()],extraCommands,extraRounds,
    forced,obsoleteMs,peakHeavy,waitMs:ordered.every(r=>Number.isFinite(r.queued)&&r.queued>=0)?sum(ordered,'queued'):null,eligible,hits,hitRate:ratio(hits,eligible),
    pending:known(full,'pending'),invalid:known(full,'invalid'),skipped:known(full,'skipped'),
    reasons:bins(['missing','changed','ci','fresh','unsupported','pending'],full.flatMap(r=>r.reasons??[]).map(kind=>({kind})),'kind')};
}
export function profile({windows,load,available,reserve,cost,task,authorized,availableTier,regressed}) {
  const points=windows?.map(w=>count(w.window)&&[w.first,w.last].every(x=>Number.isFinite(x)&&x>=0&&x<=100)&&w.first>=w.last?
    Number((w.first-w.last).toFixed(4)):null)??null;
  const tier=regressed?'restore':['review','process','design'].includes(task)?'high':
    task==='mechanical'&&authorized&&availableTier?'consider':'unchanged';
  const action=!Number.isFinite(available)||!Number.isFinite(reserve)?null:
    available>=reserve?'retain':load==='peak'?'compare':load==='ongoing'?'evaluate':'stagger';
  return {points,shared:windows?.some(w=>w.shared)??null,delayed:windows?.some(w=>w.delayed)??null,
    provider:['CNY','USD','EUR'].includes(cost?.currency)&&Number.isFinite(cost.amount)&&cost.amount>=0?
      {currency:cost.currency,amount:cost.amount}:null,reserve:Number.isFinite(reserve)?reserve:null,action,tier};
}
export function review(data) {
  const {events,...u}=usage(data);
  const units=u.reconciled===false?null:u.units;
  const d=data.delivery,ci=data.ci;
  const push=d?{localMs:diff(d.request,d.local),totalMs:diff(d.request,d.remote),transferMs:diff(d.local,d.transfer),
    confirmationMs:diff(d.transfer,d.remote),recheckMs:count(d.recheck)?d.recheck:null,
    ci:['failed','passed'].includes(d.ci)?d.ci:'unknown'}:null;
  const quality=ci?{byKind:bins(['omitted','executed','reused','pending','type','unknown','missing'],ci,'kind'),
    severity:bins([0,1,2,3],ci,'severity'),repairMs:known(ci,'repair'),
    waitMs:ci.some(c=>count(c.wait))?sum(ci.filter(c=>count(c.wait)),'wait'):null,review:ci.length>0}:null;
  return {time:timeline(data,events),usage:u,coordination:coordination(data.coordination,units),
    context:context(events,units),practice:practice(data),volume:volume(data),verification:verification(data.runs),
    capacity:profile(data),quality,push,cycles:cycles(data.cycles)};
}

// Compare only observations supplied explicitly. No collection, experiments,
// assignment changes or automatic tier selection follow from this result.
export function cycles(rows) {
  if(!rows?.length)return {action:'wait',samples:0};
  if(rows.some(r=>r.natural&&(r.review===false||r.verified===false||r.missing>0||r.incorrect>0||r.peak>1||
      r.ci==='failed')))return {action:'pause',samples:new Set(rows.filter(r=>r.natural&&count(r.id)).map(r=>r.id)).size};
  const ids=new Set();
  const data=rows.filter(r=>{
    if(ids.has(r.id)||!r.natural||r.ci!=='passed'||!r.verified||!r.review||
        ![r.id,r.field,r.size,r.mode,r.risk,r.regression,r.workers,r.ms,r.units,r.repair,r.peak,r.missing,r.incorrect].every(count)||
        !['before','after'].includes(r.order)||!['high','xhigh','medium','low'].includes(r.effort)||
        !['dev','review','fix','resource','push'].includes(r.phase))return false;
    ids.add(r.id);
    return true;
  });
  if(data.length<2)return {action:'wait',samples:data.length};
  const matches={workers:0,order:0,effort:0},pairs=[];
  for(const [index,a] of data.entries())for(const b of data.slice(index+1)){
    if(['phase','field','risk','size','mode','regression','mechanical'].some(k=>a[k]!==b[k]))continue;
    const diff=Object.keys(matches).filter(k=>a[k]!==b[k]);
    if(diff.length!==1)continue;
    const [kind]=diff;
    if(kind==='workers' && !(Math.min(a.workers,b.workers)===1&&Math.max(a.workers,b.workers)===2))continue;
    if(kind!=='workers' && (a.phase!=='dev'||a.risk!==1||!a.mechanical||!a.authorized||!b.authorized))continue;
    matches[kind]++;
    pairs.push({kind,from:a.id,to:b.id,elapsedDelta:b.ms-a.ms,unitsDelta:b.units-a.units,repairDelta:b.repair-a.repair});
  }
  return {action:pairs.length?'review':data.length<3?'seek-match':'inconclusive',samples:data.length,matches,pairs};
}
