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
  it("warns once, requires an explicit continuation and respects absolute expiry despite clock offset",async()=>{
    const {tracker,show,send}=setup(90000);
    await tracker.check();
    await vi.advanceTimersByTimeAsync(55000);
    expect(show.mock.calls.filter(row=>row[0]==="idle")).toHaveLength(1);
    tracker.interact();
    expect(send.mock.calls).toEqual([[false],[false]]);
    await tracker.continueSession();
    expect(send).toHaveBeenLastCalledWith(true);
    await vi.advanceTimersByTimeAsync(31000);
    expect(show).toHaveBeenLastCalledWith("absolute");
    await tracker.continueSession();
    expect(send.mock.calls.filter(([write])=>write)).toHaveLength(1);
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
