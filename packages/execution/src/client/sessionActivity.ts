/** Per-device deadlines are calculated relative to the server response, never the workstation timezone. */
export type DeviceClock = {
  current:boolean; active:boolean; idleMinutes?:number; serverTime?:string; lastUsedAt:string; expiresAt:string;
};
export type SessionNotice = "idle" | "absolute" | "unavailable" | null;

export function trackDeviceActivity(
  request:(active:boolean)=>Promise<DeviceClock | undefined>,
  show:(notice:SessionNotice)=>void,
  foreground:()=>boolean,
) {
  let disposed=false, notice:SessionNotice=null, timer:ReturnType<typeof setTimeout>|undefined;
  let nextActivity=Infinity, expires=Infinity, warningAt=Infinity;
  let pending:Promise<void>|undefined;
  let readingActivity = false;
  let inputWhileReading = false;
  function display(value:SessionNotice) {
    if (disposed || value===notice) return;
    notice=value;
    show(value);
  }
  function schedule() {
    clearTimeout(timer);
    if (disposed || !Number.isFinite(expires)) return;
    const when=notice ? expires : warningAt;
    timer=setTimeout(()=>{ if (foreground()) void wake(); },Math.max(0,when-Date.now()));
  }
  async function read(active:boolean) {
    const device=await request(active);
    if (disposed || !device?.current || !device.idleMinutes || !device.serverTime) return;
    const now=Date.now();
    const server=Date.parse(device.serverTime);
    const idleMs=device.idleMinutes*60000;
    const last=Date.parse(device.lastUsedAt);
    const limit=Math.min(last+idleMs,Date.parse(device.expiresAt));
    if (!Number.isFinite(limit-server) || !device.active || limit<=server) throw Error("session-unavailable");
    expires=now+(limit-server);
    warningAt=expires-Math.min(300000,idleMs/4);
    nextActivity=now+(last-server)+Math.min(300000,idleMs/3);
    display(now>=warningAt ? (limit===last+idleMs ? "idle" : "absolute") : null);
    schedule();
  }
  function check(active=false):Promise<void> {
    if (disposed) return Promise.resolve();
    // Do not lose a real edit that arrived while a passive deadline read was in flight.
    if (pending && active && !readingActivity) inputWhileReading = true;
    if (!pending) {
      readingActivity = active;
      pending=read(active).catch(()=>{
        if (!disposed) {
          clearTimeout(timer);
          nextActivity=Date.now()+15000;
          display("unavailable");
        }
      }).finally(()=>{
        pending=undefined;
        const retry = inputWhileReading;
        inputWhileReading=false;
        if (retry && !disposed && foreground() && !noticeExpired() && nextActivity<=Date.now()) return check(true);
      });
    }
    return pending;
  }
  function wake() {
    if (disposed || !foreground()) return;
    // Sleep may have crossed a deadline. A passive read can never revive an expired session.
    if (Date.now()>=warningAt || notice==="unavailable") return check();
    schedule();
  }
  function noticeExpired() {
    return notice==="absolute" || notice==="unavailable" || Date.now()>=expires;
  }
  function interact() {
    if (disposed || !foreground() || notice==="absolute" || nextActivity>Date.now()) return;
    void check(!noticeExpired());
  }
  return {
    check, wake, interact,
    continueSession:()=>{ if (!disposed && foreground() && notice && notice!=="absolute") return check(notice==="idle" && Date.now()<expires); },
    dispose(){disposed=true; clearTimeout(timer);},
  };
}

/** A timer can check policy, but only a trusted foreground input can post activity. */
export function observeDeviceActivity(
  request:(active:boolean)=>Promise<DeviceClock | undefined>, show:(notice:SessionNotice)=>void,
  acceptInput:(event:Event)=>boolean = () => true,
) {
  const tracker=trackDeviceActivity(request,show,()=>document.visibilityState==="visible" && document.hasFocus());
  const input=(event:Event)=>{if(event.isTrusted && acceptInput(event))tracker.interact();};
  const events=["pointerdown","keydown","input","wheel"];
  for (const event of events) window.addEventListener(event,input,{capture:true,passive:true});
  document.addEventListener("visibilitychange",tracker.wake);
  window.addEventListener("focus",tracker.wake);
  window.addEventListener("online",tracker.wake);
  void tracker.check();
  return {
    continueSession:tracker.continueSession,
    dispose(){
      tracker.dispose();
      for (const event of events) window.removeEventListener(event,input,true);
      document.removeEventListener("visibilitychange",tracker.wake);
      window.removeEventListener("focus",tracker.wake);
      window.removeEventListener("online",tracker.wake);
    },
  };
}
