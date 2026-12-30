/** Untrusted OS input. This is a locator only. Never fetch the supplied URL. */
export interface MemberTarget {
  destination:"copy"|"current"; server:string; ownerId:string; workspaceId:string;
  projectId:string; publicationId:string; digest:string;
}
const format=/^(?:apitern|apicc):\/\/member\/(copy|current)\/([1-9][0-9]{0,18})\/([1-9][0-9]{0,18})\/([1-9][0-9]{0,18})\/([1-9][0-9]{0,18})\/([a-f0-9]{64})\?server=([^&#\s]+)$/;
export function parseMemberTarget(arg:string):MemberTarget|undefined {
  const match=typeof arg==="string"&&arg.length<=1024&&format.exec(arg);
  if(!match)return;
  try {
    const server=decodeURIComponent(match[7]!);
    const url=new URL(server);
    if(url.origin!==server||!["https:","http:"].includes(url.protocol))return;
    return {server,destination:match[1] as MemberTarget["destination"],workspaceId:match[2]!,projectId:match[3]!,
      publicationId:match[4]!,ownerId:match[5]!,digest:match[6]!};
  } catch {return;}
}
export function matchesMemberTarget(target:MemberTarget,context:{
  serverId:string;ownerId:string;scope:{workspaceId:string;projectId:string}
}){
  return target.server+"/api/v1"===context.serverId && target.ownerId===context.ownerId &&
    target.workspaceId===context.scope.workspaceId && target.projectId===context.scope.projectId;
}
