import { expect, it } from 'vitest';
import { fixtureStartup } from './helpers/fixtureStartup.js';

it('owns late setup after a suite timeout and waits for actual cleanup',async()=>{
  let finish!:()=>void,release!:()=>void,closed=0,started=0;
  const create=new Promise<void>(resolve=>{finish=resolve;});
  const teardown=new Promise<void>(resolve=>{release=resolve;});
  const pending=fixtureStartup(async signal=>{
    await create;
    if(!signal.aborted)started++;
    return {close:async()=>{await teardown;closed++;}};
  });
  const launch=pending.start();
  const rejected=expect(launch).rejects.toThrow('fixture startup cancelled');
  let done=false;
  const collected=pending.closePending().then(()=>{done=true;});
  finish();
  await rejected;
  expect(done).toBe(false);
  expect(started).toBe(0);
  release();
  await collected;
  await pending.closePending();
  expect(closed).toBe(1);
});

it('reports an unconfirmed late cleanup instead of accepting the timeout',async()=>{
  const pending=fixtureStartup(async()=>({close:async()=>{throw Error('unconfirmed exit');}}));
  const launch=pending.start();
  const closed=pending.closePending();
  await expect(launch).rejects.toThrow('fixture startup cancelled');
  await expect(closed).rejects.toThrow('unconfirmed exit');
});

it('hands a ready fixture to the suite and never starts one after teardown',async()=>{
  const pending=fixtureStartup(async()=>({close:async()=>{}}));
  expect((await pending.start()).close).toBeTypeOf('function');
  await expect(pending.start()).rejects.toThrow();
  const stopped=fixtureStartup(async()=>({close:async()=>{}}));
  await stopped.closePending();
  await expect(stopped.start()).rejects.toThrow('fixture startup cancelled');
});
