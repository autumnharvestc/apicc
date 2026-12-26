import {expect,it} from 'vitest';
import {preparePair} from './live-pair.js';

it('starts independent setup together and closes both sides once when teardown fails',async()=>{
  const closed:string[]=[];
  let ready!:()=>void;
  const started=new Promise<void>(resolve=>{ready=resolve;});
  const pair=preparePair(async()=>{
    await started;
    return {close:async()=>{closed.push('app');}};
  },async()=>{
    ready();
    return {close:async()=>{closed.push('source');throw new Error('stop');}};
  });
  await pair.ready;
  await expect(pair.close()).rejects.toThrow(/cleanup/);
  await expect(pair.close()).rejects.toThrow(/cleanup/);
  expect(closed.sort()).toEqual(['app','source']);
});

it.each([0,1])('releases the surviving fixture if setup %i fails',async index=>{
  const closed:number[]=[];
  const job=(id:number)=>async()=>{
    if(id===index)throw new Error('failed setup');
    await Promise.resolve();
    return {close:async()=>{closed.push(id);}};
  };
  await expect(preparePair(job(0),job(1)).ready).rejects.toThrow(/setup/);
  expect(closed).toEqual([1-index]);
});

it('releases a running service immediately and also collects a late installation after setup timed out',async()=>{
  let resume!:()=>void;
  const pending=new Promise<void>(ok=>{resume=ok;});
  const closed:string[]=[];
  let released!:()=>void;
  const stopped=new Promise<void>(ok=>{released=ok;});
  const pair=preparePair(async()=>{
    await pending;
    return {close:async()=>{closed.push('app');}};
  },async()=>({close:async()=>{closed.push('source');released();}}));
  const closing=pair.close();
  await stopped;
  expect(closed).toEqual(['source']);
  resume();
  await closing;
  expect(closed).toEqual(['source','app']);
});
