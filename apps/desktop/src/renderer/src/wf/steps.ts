import type { Workflow, WorkflowNode } from "@apitern/core";
import { applyEdgeAdd, applyNodeAdd } from "./wfCanvas.js";

type Point = { x: number; y: number };
export type Placement = { source?: string; port?: "true" | "false"; edge?: string; point?: Point };
const position = (node: WorkflowNode): Point => node.position ?? { x: 0, y: 0 };
const dx = 296, dy = 182;

function free(nodes: WorkflowNode[], start: Point) {
  const point = { ...start };
  while (nodes.some(n => Math.abs(position(n).x-point.x)<dx && Math.abs(position(n).y-point.y)<dy-18)) point.x+=dx;
  return point;
}

/** Build a single immutable change for history, including both halves of an insertion. */
export function placeStep(flow: Workflow, step: WorkflowNode, where: Placement): Workflow {
  const edge = flow.edges.find(e=>e.id===where.edge);
  if (where.edge && !edge) return flow;
  const source = flow.nodes.find(n=>n.id===(edge?.from ?? where.source));
  if ((edge || where.source) && !source) return flow;
  const port = edge?.port ?? where.port;
  if (!edge && source && flow.edges.some(e=>e.from===source.id && e.port===port)) return flow;
  let before = flow;
  let at = where.point;
  if (source) {
    const {x,y} = position(source);
    at ??= {x:x+(port==="true"?-dx/2:port==="false"?dx/2:0),y:y+dy};
    if (edge) {
      const target=flow.nodes.find(n=>n.id===edge.to);
      if (!target) return flow;
      const end=position(target);
      const shift=Math.max(0,at.y + dy - end.y);
      const move=new Set([target.id]);
      const queue=[target.id];
      for (const id of queue) for (const e of flow.edges) if (e.from===id && e.to!==source.id && !move.has(e.to)) {
        move.add(e.to);queue.push(e.to);
      }
      before={...flow,edges:flow.edges.filter(e=>e.id!==edge.id),nodes:flow.nodes.map(n=>
        move.has(n.id)?{...n,position:{x:position(n).x,y:position(n).y+shift}}:n)};
    }
  }
  let result=applyNodeAdd(before,{...step,position:free(before.nodes,at ?? {x:72,y:76})});
  if (source) result=applyEdgeAdd(result,{source:source.id,target:step.id,port});
  if (edge) result=applyEdgeAdd(result,{source:step.id,target:edge.to,port:step.kind==="condition"?"true":undefined});
  return result;
}

export function removal(flow: Workflow, ids: string[]) {
  const chosen=new Set(ids);
  const nodes=flow.nodes.filter(n=>chosen.has(n.id));
  const incoming=flow.edges.filter(e=>chosen.has(e.to));
  const outgoing=flow.edges.filter(e=>chosen.has(e.from));
  const edges=flow.edges.filter(e=>!chosen.has(e.from) && !chosen.has(e.to));
  const left=incoming[0], right=outgoing[0];
  const complex=nodes.length>1 || nodes[0]?.kind==="condition" || incoming.length>1 || outgoing.length>1 ||
    !!(left && right && (chosen.has(left.from) || chosen.has(right.to) || left.from===right.to ||
      edges.some(e=>e.from===left.from && e.to===right.to && e.port===left.port)));
  const affected=flow.edges.length-edges.length;
  if (!complex && left && right) edges.push({...left,to:right.to});
  return {complex, affected, next:{...flow,nodes:flow.nodes.filter(n=>!chosen.has(n.id)),edges}};
}

export function layoutSteps(flow: Workflow): Workflow {
  const counts=new Map(flow.nodes.map(n=>[n.id,0]));
  for(const edge of flow.edges) counts.set(edge.to,(counts.get(edge.to)??0)+1);
  const queue=flow.nodes.filter(n=>!counts.get(n.id)).map(n=>n.id);
  const rank=new Map<string,number>();
  for(const id of queue) {
    for (const edge of flow.edges.filter(e=>e.from===id).sort((a,b)=>Number(a.port==="false")-Number(b.port==="false"))) {
      rank.set(edge.to,Math.max(rank.get(edge.to)??0,(rank.get(id)??0)+1));
      const left=(counts.get(edge.to)??0)-1;
      counts.set(edge.to,left);
      if(!left)queue.push(edge.to);
    }
  }
  const levels=new Map<number,string[]>();
  for(const id of new Set([...queue,...counts.keys()])) {
    const depth=rank.get(id)??0;
    if(!levels.has(depth))levels.set(depth,[]);
    levels.get(depth)!.push(id);
  }
  const width=Math.max(1,...Array.from(levels.values(),row=>row.length));
  return {...flow,nodes:flow.nodes.map(node=>{
    const depth=rank.get(node.id)??0;
    const row=levels.get(depth)!;
    return {...node,position:{x:60+((width-row.length)/2+row.indexOf(node.id))*dx,y:70+depth*dy}};
  })};
}
