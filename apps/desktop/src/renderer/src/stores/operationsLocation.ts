import type { OnlineExecutionContext } from '../../../shared/online/execution.js';

export type ScheduleLocation={kind:'schedule';id:string;version:string;occurrence:string;revision:string;user:string};
export type SyncLocation={kind:'sync';id:string;revision:string;check:string};
const numeric=(s:string)=>/^[1-9][0-9]{0,18}$/.test(s)&&BigInt(s)<=9223372036854775807n;
const uuid=(s:string)=>/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(s);

// Treat pasted locations as untrusted identifiers. No navigation to a URL and no implicit mutation.
export function parseLocation(value:string,context:OnlineExecutionContext): ScheduleLocation|SyncLocation|null {
  if(value.length>2048||/[\s\\]/.test(value))return null;
  try{
    const url=new URL(value), base=new URL(context.serverId);
    if(!['http:','https:'].includes(url.protocol)||url.username||url.password||url.search)return null;
    const parts=url.hash.slice(1).split('/');
    url.hash='';
    if(url.href.replace(/\/$/,'')!==base.href.replace(/\/$/,'')||!/^(?:apitern|apicc)-recovery$/.test(parts[0]??'')||parts[1]!=='1'
        ||parts[2]!==context.scope.workspaceId||parts[3]!==context.scope.projectId)return null;
    const tail=parts.slice(5);
    if(parts[4]==='schedule'&&tail.length===5&&tail.every(numeric))
      return {kind:'schedule',id:tail[0]!,version:tail[1]!,occurrence:tail[2]!,revision:tail[3]!,user:tail[4]!};
    if(parts[4]==='sync'&&tail.length===3&&uuid(tail[0]!)&&numeric(tail[1]!)&&uuid(tail[2]!))
      return {kind:'sync',id:tail[0]!,revision:tail[1]!,check:tail[2]!};
  }catch{/* Never echo a pasted URL or pass it to the transport. */}
  return null;
}
