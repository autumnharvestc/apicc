import { afterEach, describe, expect, it, vi } from "vitest";
import { trackDeviceActivity } from "../../src/client/sessionActivity.js";

describe("foreground session activity", () => {
  afterEach(() => { vi.useRealTimers(); });
  function setup(absolute=3600000) {
    vi.useFakeTimers();
    const start=Date.now();
    const server=Date.parse("2027-01-01T02:00:00Z");
    const time=(ms:number)=>new Date(server+ms).toISOString();
    let focused=true, last=0;
    const send=vi.fn(async(active:boolean)=>{
      const now=Date.now()-start;
      if(active) last=now;
      return {current:true,active:true,serverTime:time(now),lastUsedAt:time(last),expiresAt:time(absolute),idleMinutes:1};
    });
    const show=vi.fn();
    const tracker=trackDeviceActivity(send,show,()=>focused);
    return {tracker,send,show,hide:()=>{focused=false;},reveal:()=>{focused=true;}};
  }
  it("deduplicates ongoing edits and never posts in the background",async()=>{
    const {tracker,send,hide,reveal,show}=setup();
    await tracker.check();
    for(let i=0;i<70;i++) {
      tracker.interact();
      await vi.advanceTimersByTimeAsync(1000);
    }
    expect(send.mock.calls.filter(([write])=>write).length).toBeGreaterThanOrEqual(2);
    expect(send.mock.calls.length).toBeLessThanOrEqual(5);
    expect(show).not.toHaveBeenCalledWith("idle");
    hide();
    send.mockClear();
    tracker.interact();
    await vi.advanceTimersByTimeAsync(70000);
    expect(send).not.toHaveBeenCalled();
    reveal();
    await tracker.wake();
    expect(send.mock.calls).toEqual([[false]]);
    tracker.dispose();
  });
  it("warns once, accepts resumed input and respects absolute expiry despite clock offset",async()=>{
    const {tracker,show,send}=setup(90000);
    await tracker.check();
    await vi.advanceTimersByTimeAsync(55000);
    expect(show.mock.calls.filter(row=>row[0]==="idle")).toHaveLength(1);
    tracker.interact();
    await vi.advanceTimersByTimeAsync(0);
    expect(send.mock.calls).toEqual([[false],[false],[true]]);
    expect(show).toHaveBeenLastCalledWith(null);
    await tracker.continueSession();
    expect(send).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(31000);
    expect(show).toHaveBeenLastCalledWith("absolute");
    await tracker.continueSession();
    expect(send.mock.calls.filter(([write])=>write)).toHaveLength(1);
    tracker.dispose();
  });
  it("renews on an actual edit in minute 56 after one idle reminder in minute 55", async()=>{
    vi.useFakeTimers();
    const start=Date.now(), minute=60000;
    let last=start;
    const calls:boolean[]=[];
    const show=vi.fn();
    const tracker=trackDeviceActivity(async active=>{
      calls.push(active);
      if(active) last=Date.now();
      return {current:true,active:true,idleMinutes:60,serverTime:new Date().toISOString(),lastUsedAt:new Date(last).toISOString(),expiresAt:new Date(start+12*60*minute).toISOString()};
    },show,()=>true);
    await tracker.check();
    await vi.advanceTimersByTimeAsync(55*minute);
    expect(show.mock.calls).toEqual([["idle"]]);
    await vi.advanceTimersByTimeAsync(minute);
    tracker.interact(); tracker.interact();
    await vi.advanceTimersByTimeAsync(4*minute);
    expect(calls).toEqual([false,false,true]);
    expect(show.mock.calls).toEqual([["idle"],[null]]);
    tracker.dispose();
  });
  it("explicit continuation refreshes idle warnings once and never extends hard expiry",async()=>{
    const {tracker,send,show}=setup(90000);
    await tracker.check();
    await vi.advanceTimersByTimeAsync(55000);
    expect(show).toHaveBeenLastCalledWith("idle");
    await Promise.all([tracker.continueSession(),tracker.continueSession()]);
    expect(send.mock.calls.filter(([active])=>active)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(31000);
    await tracker.continueSession();
    expect(show).toHaveBeenLastCalledWith("absolute");
    expect(send.mock.calls.filter(([active])=>active)).toHaveLength(1);
    tracker.dispose();
  });
  it("old identity results cannot reschedule timers or update the next account",async()=>{
    const {tracker,send,show}=setup();
    const pending=tracker.check();
    tracker.dispose();
    await pending;
    await vi.advanceTimersByTimeAsync(120000);
    expect(show).not.toHaveBeenCalled();
    expect(send).toHaveBeenCalledTimes(1);
  });
});
