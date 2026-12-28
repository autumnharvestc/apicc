/** Only accepted cancellation is terminal. Even then the host still owns the final report. */
export function evidenceStop(request:()=>Promise<boolean>) {
  let pending:Promise<boolean>|undefined;
  let accepted=false;
  return ():Promise<boolean>=>{
    if(accepted)return Promise.resolve(true);
    return pending ??= (async()=>{
      try { accepted=await request(); }
      catch { accepted=false; }
      return accepted;
    })().finally(()=>{pending=undefined;});
  };
}
