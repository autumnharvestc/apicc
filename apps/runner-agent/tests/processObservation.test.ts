import {expect,it,vi} from 'vitest';
// Route only the native coordinator entry to a controlled private-wire peer; all processes and OS identities remain real.
vi.mock('node:child_process',async original=>{const actual=await original<typeof import('node:child_process')>();return {...actual,fork:(entry:Parameters<typeof actual.fork>[0],...args:unknown[])=>actual.fork(String(entry).endsWith('/dist/taskChild.js')?new URL('./fixtures/observed-coordinator.mjs',import.meta.url):entry,...args as [string[],import('node:child_process').ForkOptions])};});
import {TaskWorker} from '../src/debugWorker.js';
import {ExecutionLedger} from '../src/ledger.js';
import {stressFixture} from './helpers/stressFixture.js';
import {readProcessIdentity} from '../src/processIdentity.js';
import * as processIdentity from '../src/processIdentity.js';
import {alive} from './helpers/processEvidence.js';
it('final I2 confirms a real worker exit while its coordinator remains alive and excludes it from the next live peak',async()=>{
  const item=await stressFixture('http://127.0.0.1:1',984),ledger=new ExecutionLedger(undefined,'https://control.test/api/v1','7',item.config);ledger.accept(item.delivery);ledger.observeProcesses('984',3);
  const worker=new TaskWorker(item.config,false,item.identity,undefined,{task:item.delivery.task,record:value=>ledger.recordProcess('984',value),recordIntent:value=>ledger.recordProcessIntent('984',value)});
  const seen:Array<{kind:string;workerId?:string;pid?:number}>=[];worker.child.on('message',value=>seen.push(value as typeof seen[number]));
  let running:Promise<unknown>|undefined;const pids:number[]=[];
  try{await worker.ready;running=worker.run({task:item.delivery.task,inputs:item.inputs,materials:item.materials,serverId:'https://control.test/api/v1',minFreeDiskBytes:1,runtimeCompatibilityId:item.compatibility,appliedAgentConfig:item.config},{} as never);
    await vi.waitFor(()=>expect(seen.some(value=>value.kind==='fixture-invoked')).toBe(true));
    worker.send({kind:'fixture-spawn',workerId:'worker-1'});await vi.waitFor(()=>expect(seen.some(value=>value.kind==='fixture-registered'&&value.workerId==='worker-1')).toBe(true),{timeout:5000});
    const first=ledger.intents[0]!.processes!.find(value=>value.role==='worker')!;pids.push(first.pid);expect(await readProcessIdentity(first.pid)).toMatchObject({birth:first.birth,parentPid:worker.child.pid});
    worker.send({kind:'fixture-exit',workerId:'worker-1'});await vi.waitFor(()=>expect(seen.some(value=>value.kind==='fixture-exited')).toBe(true),{timeout:5000});expect(alive(first.pid)).toBe(false);expect(alive(worker.child.pid!)).toBe(true);
    await vi.waitFor(()=>expect(ledger.intents[0]!.processes!.find(value=>value.id===first.id)!.exited).toBe(true),{timeout:3000}).catch(()=>expect.soft(ledger.intents[0]!.processes!.find(value=>value.id===first.id)!.exited).toBe(true));
    worker.send({kind:'fixture-spawn',workerId:'worker-2'});await vi.waitFor(()=>expect(seen.some(value=>value.kind==='fixture-registered'&&value.workerId==='worker-2')).toBe(true),{timeout:5000});
    const second=ledger.intents[0]!.processes!.find(value=>value.role==='worker'&&value.id!==first.id)!;pids.push(second.pid);expect(await readProcessIdentity(second.pid)).toMatchObject({birth:second.birth,parentPid:worker.child.pid});
    console.log('actual-owned-live-peak',JSON.stringify({coordinator:worker.child.pid,first,second,firstAbsent:!alive(first.pid),observation:ledger.processObservation('984')}));
    expect.soft(ledger.processObservation('984')).toEqual({completeness:'complete',started:3,exited:1,peak:2});
  }finally{await worker.retire();await running;expect(pids.some(alive)).toBe(false);ledger.close();}
});

it.each(["subtree check", "repeated notification"])("compacts after a failed exit observation is verified by %s", async route => {
  const id = "985", serverId = "https://control.test/api/v1";
  const item = await stressFixture("http://127.0.0.1:1", Number(id), 1);
  const ledger = new ExecutionLedger(undefined, serverId, "7", item.config);
  ledger.accept(item.delivery);
  ledger.observeProcesses(id, 2);
  const worker = new TaskWorker(item.config, false, item.identity, undefined, {
    task: item.delivery.task,
    record: value => ledger.recordProcess(id, value),
    recordIntent: value => ledger.recordProcessIntent(id, value),
  });
  const seen: Array<{ kind: string }> = [];
  worker.child.on("message", value => seen.push(value as typeof seen[number]));
  const descendant = () => ledger.intents[0]!.processes?.find(row => row.role === "worker");
  const inspect = vi.spyOn(processIdentity, "readProcessIdentity");
  let running: Promise<unknown> | undefined;
  try {
    await worker.ready;
    running = worker.run({ task: item.delivery.task, inputs: item.inputs, materials: item.materials, serverId,
      minFreeDiskBytes: 1, runtimeCompatibilityId: item.compatibility, appliedAgentConfig: item.config }, {} as never);
    await vi.waitFor(() => expect(seen.some(row => row.kind === "fixture-invoked")).toBe(true));
    worker.send({ kind: "fixture-spawn", workerId: "worker-1" });
    await vi.waitFor(() => expect(seen.some(row => row.kind === "fixture-registered")).toBe(true), { timeout: 5000 });
    const pid = descendant()!.pid;
    inspect.mockRejectedValueOnce(new Error("Transient OS identity read failure"));
    worker.send({ kind: "fixture-exit", workerId: "worker-1" });
    await vi.waitFor(() => expect(descendant()).toMatchObject({ exited: false, observationUncertain: true }));
    expect(ledger.processObservation(id)?.exited).toBe(0);
    expect(alive(pid)).toBe(false);
    if (route === "repeated notification") {
      worker.child.emit("message", seen.find(row => row.kind === "stress-process-exit")!);
      await vi.waitFor(() => expect(descendant()?.exited).toBe(true), { timeout: 5000 });
    }
    await worker.retire();
    expect(descendant()).toMatchObject({ exited: true, observationUncertain: false });
    expect(ledger.processObservation(id)).toEqual({ completeness: "complete", started: 2, exited: 2, peak: 2 });
    const { message } = ledger.settle(id, { executionId: id, verdict: "cancelled" });
    const report = ledger.reports[0]!;
    expect(ledger.archive(id, { archived: true, reportHash: report.hash, reportBytes: report.bytes })).toBe(true);
    expect(ledger.intents[0]!.processes).toHaveLength(2);
    ledger.acknowledge([message.messageId]);
    expect(ledger.intents[0]!.processes).toBeUndefined();
    expect(ledger.intents[0]!.processIntents).toBeUndefined();
  } finally {
    inspect.mockRestore();
    await worker.retire();
    await running;
    ledger.close();
  }
});
