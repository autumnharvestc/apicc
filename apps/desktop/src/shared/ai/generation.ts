import { z } from "zod";
import type { ApiContract, ApiTestCase, DatasetAsset } from "@apitern/core";
import type { JsonValue, SchemaNode } from "@apitern/core/schema";

export const GenerationTaskSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("request") }).strict(),
  z.object({ kind: z.literal("extract") }).strict(),
  z.object({ kind: z.literal("dataset") }).strict(),
  z.object({ kind: z.literal("bind"), datasetId: z.string().uuid(),
    columns: z.array(z.string().min(1).max(64)).min(1).max(64).optional() }).strict(),
]);
export type GenerationTask = z.infer<typeof GenerationTaskSchema>;
export const GenerationWire = z.object({
  rows: z.array(z.object({
    kind: z.enum(["valid","boundary","negative"]),
    cells: z.array(z.object({field:z.string().min(1).max(256),value:z.string().max(512)}).strict()).min(1).max(48),
  }).strict()).min(1).max(12),
}).strict();
export type GenerationRow = z.infer<typeof GenerationWire>["rows"][number];
export type GenerationField = {responses?:string[];id:string; column:string; type: "number"|"integer"|"string"|"boolean";
  minimum?:number; maximum?:number; exclusiveMinimum?:number; exclusiveMaximum?:number; multipleOf?:number; minLength?:number; maxLength?:number};
export type GenerationCatalog = {task:GenerationTask;fields:GenerationField[];columns:string[];limit:number};
export type GenerationResult = GenerationCatalog & {rows:GenerationRow[]};
const blocked = /(?:secret|password|credential|passwd|token|cookie|auth|api[-_]?key|session|signature|private|bearer|proxy|forwarded|__proto__|prototype|constructor|密钥|密码|口令|凭据|令牌)/i;
function safe(name:string) {
  return /^[\p{L}_][\p{L}\d_-]{0,63}$/u.test(name) && !blocked.test(name);
}
// Runtime placeholders use a narrower alphabet than API parameter names.
// Derive a stable alias from the complete field path, independent of display order.
function columnFor(id:string,name:string) {
  if (/^[A-Za-z_][A-Za-z0-9_-]*$/.test(name))return name;
  let key=0;
  for(const c of id) key=(Math.imul(key,31)+c.codePointAt(0)!)>>>0;
  return "field_"+key.toString(36);
}
function fail(code="ai-generation-invalid-field"):never { throw new Error(code); }

// Only a field catalogue crosses the model boundary. IDs, names and value ranges are
// reconstructed from the captured source. Existing field values never enter it.
export function generationCatalog(contract:ApiContract,task:GenerationTask,exclude:readonly string[],dataset?:DatasetAsset,limit=12):GenerationCatalog {
  const fields:GenerationField[]=[];
  const ambiguous = new Set<string>();
  const success:string[]=[];
  let responseSource:string|undefined;
  const add = (id:string,name:string,schema?:SchemaNode) => {
    if(schema?.enum || schema?.pattern!==undefined || schema?.unsupported?.length)return;
    if (!safe(name) || id.length>256 || (schema && (schema.kind!=="scalar" || schema.type==="null"))) return;
    const prior=fields.find(f=>f.id===id);
    if (prior) {
      if(task.kind!=="extract"||schema?.kind!=="scalar"||prior.type!==schema.type)ambiguous.add(id);
      else if(responseSource)prior.responses?.push(responseSource);
      return;
    }
    if (fields.length>=48) return;
    const type = schema?.kind==="scalar" && schema.type!=="null" ? schema.type : "string";
    const preferred=columnFor(id,name);
    const column = fields.some(f=>f.column===preferred)?columnFor(id,id.replace(/[.$]/g,"_")):preferred;
    if(!safe(column)||fields.some(f=>f.column===column))return;
    const field:GenerationField = {id,type,column,...(responseSource?{responses:[responseSource]}:{})};
    for(const key of ["minimum","maximum","exclusiveMinimum","exclusiveMaximum","multipleOf","minLength","maxLength"] as const) {
      if(schema?.[key]!==undefined)field[key]=schema[key];
    }
    fields.push(field);
  };
  function walk(node:SchemaNode|undefined,prefix:string,depth=0) {
    if(node?.kind!=="object"||depth>8)return;
    for(const [key,child] of Object.entries(node.properties)){
      if(!safe(key) || (prefix.startsWith("$") && !/^[a-zA-Z_]\w*$/.test(key)))continue;
      if(child.kind==="object")walk(child,prefix+"."+key,depth+1);
      else add(prefix+"."+key,key,child);
    }
  }
  if(task.kind==="extract"){
    for(const response of contract.responses) if(response.kind==="inline" && /^2(\d\d|XX)$/i.test(response.status)){
      for(const [media,content] of Object.entries(response.content)) if(/[/+]json\b/i.test(media)){
        responseSource=response.status+" · "+media;
        success.push(responseSource);
        walk(content.schema,"$");
      }
    }
  }else{
    const req=contract.request;
    if(req.protocol!=="http")fail("ai-generation-http-only");
    for(const section of ["pathParams","query","headers"] as const){
      const prefix=section==="pathParams"?"path":section;
      if(exclude.includes(prefix))continue;
      for(const p of req[section]){
        if(p.kind!=="inline"||!p.enabled)continue;
        if(section==="headers" && /^(?:host|origin|referer|content-.+|transfer-encoding|connection|upgrade|expect|te|trailer|via|range|sec-.+)$/i.test(p.name))continue;
        add(prefix+"."+p.name,p.name,p.schema);
      }
    }
    const body=req.body;
    if(body.kind==="json")walk(body.schema,"json");
    if(body.kind==="urlencoded"||body.kind==="multipart"){
      for(const p of body.kind==="urlencoded"?body.fields:body.entries){
        if(!p.enabled || ("kind" in p && p.kind==="file"))continue;
        add("form."+p.name,p.name,body.schema?.kind==="object"?body.schema.properties[p.name]:undefined);
      }
    }
  }
  const columns = task.kind==="bind" && dataset?.id===task.datasetId ? bindingColumns(dataset).filter(name=>!task.columns || task.columns.includes(name)) : [];
  if (task.kind==="bind" && task.columns && columns.length!==task.columns.length) fail("ai-generation-dataset-unavailable");
  if(task.kind==="bind" && (!columns.length||!dataset?.rows.length))fail("ai-generation-dataset-unavailable");
  const available=fields.filter(f=>!ambiguous.has(f.id)&&(!success.length||success.every(item=>f.responses?.includes(item))));
  if(!available.length)fail("ai-generation-no-fields");
  return {task,fields:available,columns,limit:task.kind==="dataset"?Math.min(limit,12):1};
}

export function bindingColumns(dataset: Pick<DatasetAsset,"columns">) {
  return dataset.columns.filter(name=>safe(name)&&/^[A-Za-z0-9_-]+$/.test(name)).slice(0,64);
}

function convert(field:GenerationField,text:string) {
  if(/[\x00-\x1f\x7f]|\{\{|\}\}/.test(text)) fail();
  if(field.id.startsWith("path.") && (!text || /[?#/\\%]|^\.{1,2}$/.test(text)))fail();
  if(field.type==="string")return text;
  if(field.type==="boolean"){
    if(text!=="true"&&text!=="false")fail();
    return text==="true";
  }
  if(!/^-?(?:0|[1-9]\d*)(?:\.\d+)?(?:e[+-]?\d+)?$/i.test(text))fail();
  const number=Number(text);
  if(!Number.isFinite(number)||(field.type==="integer"&&!Number.isSafeInteger(number)))fail();
  return number;
}
function status(f:GenerationField,value:JsonValue){
  const n=typeof value==="string"?[...value].length:value;
  const min=typeof value==="string"?f.minLength:f.minimum, max=typeof value==="string"?f.maxLength:f.maximum;
  if(typeof n!=="number")return "valid";
  if((min!==undefined && n<min)||(max!==undefined && n>max)||(f.exclusiveMinimum!==undefined&&n<=f.exclusiveMinimum)
    ||(f.exclusiveMaximum!==undefined&&n>=f.exclusiveMaximum)||(f.multipleOf!==undefined&&Math.abs(n/f.multipleOf-Math.round(n/f.multipleOf))>1e-8))return "negative";
  return (min===n||max===n||n===0||n===1||n===-1)?"boundary":"valid";
}
export function checkRows(info:GenerationCatalog,rows:GenerationRow[], decisions:GenerationEdits={}) {
  GenerationWire.parse({rows});
  if(rows.length>info.limit||new TextEncoder().encode(JSON.stringify(rows)).length>32768)fail();
  const {kind}=info.task, seen=new Set<string>();
  for(const row of rows){
    const signature=JSON.stringify([...row.cells].sort((a,b)=>a.field.localeCompare(b.field)));
    if(seen.has(signature)||new Set(row.cells.map(c=>c.field)).size!==row.cells.length)fail();
    seen.add(signature);
    let negative=false,boundary=false;
    for(const {field,value} of row.cells){
      const f=info.fields.find(f=>f.id===field);
      if(!f)fail();
      if(kind==="bind"){
        if(!info.columns.includes(value))fail();
      }else if(kind==="extract"){
        if(!safe(value)||/^(?:true|false|null|undefined)$/i.test(value)||!/^[a-zA-Z_]\w*$/.test(value))fail();
      }else if (kind==="request" && (decisions[field]==="omit" || decisions[field]==="null")) {
        continue; // The hidden editor value is not part of this change.
      }else{
        const rule=status(f,convert(f,value));
        negative ||= rule==="negative";boundary ||= rule==="boundary";
      }
    }
    if((kind!=="dataset"&&row.kind!=="valid")||negative!==(row.kind==="negative")||(row.kind==="boundary"&&!boundary))fail("ai-generation-range");
    if(kind==="dataset" && (row.cells.length!==rows[0]!.cells.length || row.cells.some(c=>!rows[0]!.cells.some(k=>k.field===c.field))))fail();
  }
}
export function materialize(info:GenerationCatalog,rows:GenerationRow[]) {
  if(info.task.kind!=="dataset")fail();
  checkRows(info,rows);
  const data=rows.map(row=>Object.fromEntries(row.cells.map(({field,value})=>{
    const f=info.fields.find(f=>f.id===field)!;
    return [f.column,convert(f,value)];
  })) as Record<string,JsonValue>);
  return {columns:Object.keys(data[0]!),rows:data};
}

// Preserve unquoted typed substitutions while editing adjacent JSON fields.
// Ignore quoted JSON strings and reject embedded expressions of other kinds.
function jsonDraft(content:string,typed:Map<string,string>){
  const raw=(content.trim()||"{}").replace(/"(?:\\.|[^"\\])*"|\{\{[\p{L}_][\p{L}\d_-]{0,63}\}\}/gu, part=>{
    if(part.startsWith('"'))return part;
    const marker=crypto.randomUUID();typed.set(marker,part);return JSON.stringify(marker);
  });
  const root=JSON.parse(raw);
  // JSON.parse silently keeps the last key. Reject an ambiguous edit before
  // rewriting a body, including collisions hidden by Unicode escapes.
  const stack:Set<string>[]=[];
  for (const token of raw.matchAll(/"(?:\\.|[^"\\])*"(\s*:)?|[{}]/g)) {
    if (token[0]==="{") stack.push(new Set());
    else if (token[0]==="}") stack.pop();
    else if (token[1]) {
      const key=JSON.parse(token[0].slice(0,-token[1].length)), keys=stack.at(-1)!;
      if (keys.has(key)) fail("ai-generation-duplicate-key");
      keys.add(key);
    }
  }
  return root;
}

export function previousGenerationValue(contract:ApiContract,item:ApiTestCase,field:string):string|undefined{
  const req=item.requestOverride??contract.request;
  if(req.protocol!=="http")return;
  const [section,name,...rest]=field.split(".");
  if(!name||![name,...rest].every(safe))return;
  const body=req.body;
  let value:unknown;
  if(section==="json" && body.kind==="json"){
    const typed=new Map<string,string>();
    try {
      value=jsonDraft(body.content,typed);
      for(const key of [name,...rest]){
        if(!value||typeof value!=="object"||!Object.hasOwn(value,key))return;
        value=(value as Record<string,unknown>)[key];
      }
      if(typed.has(String(value)))return;
    }catch{return}
  }else if(section==="form"){
    const entries=body.kind==="urlencoded"?body.fields:body.kind==="multipart"?body.entries:[];
    const entry=entries.find(e=>e.name===name&&e.enabled);
    if(entry&&"value" in entry)value=entry.value;
  }else if(["path","headers","query"].includes(section!)){
    const params=section==="path"?req.pathParams:section==="headers"?req.headers:req.query;
    const param=params.find(p=>p.kind==="inline"&&p.name===name&&p.enabled);
    if(param?.kind==="inline")value=param.value;
  }
  if(value===null)return "null";
  if(value==="")return '""';
  if(typeof value==="string"&&value.length>0&&!/^(?:true|false|-?\d{1,8}(?:\.\d+)?)$/.test(value))return "•••";
  // Existing free-form text may contain arbitrary private content.
  if(typeof value==="boolean"||typeof value==="number"||
    typeof value==="string"&&/^(?:true|false|-?\d{1,8}(?:\.\d+)?)$/.test(value))return String(value);
}

// Keep the failure code stable and carry only a catalogue column and its one-based row.
// Never attach the rejected cell, the request or the conversion error to a UI diagnostic.
export class GenerationBindingError extends Error {
  constructor(readonly reason:"column"|"missing"|"type"|"unsafe"|"constraint", readonly column:string, readonly row?:number) {
    super("ai-generation-incompatible-column");
  }
}

function validateBinding(dataset:DatasetAsset, column:string, field:GenerationField) {
  if(!safe(column))fail();
  if(!dataset.columns.includes(column))throw new GenerationBindingError("column",column);
  for(const [index,row] of dataset.rows.entries()){
    const line=index+1;
    if(!Object.hasOwn(row,column))throw new GenerationBindingError("missing",column,line);
    const value=row[column]!;
    if(typeof value!==(field.type==="integer"?"number":field.type))
      throw new GenerationBindingError("type",column,line);
    if(field.id.startsWith("json.")&&typeof value==="string"&&/["\\]/.test(value))
      throw new GenerationBindingError("unsafe",column,line);
    let converted;
    try { converted=convert(field,String(value)); }
    catch { throw new GenerationBindingError(field.type==="string"?"unsafe":"type",column,line); }
    if(converted!==value)throw new GenerationBindingError("type",column,line);
    if(status(field,value)==="negative")throw new GenerationBindingError("constraint",column,line);
  }
}

/** Explicit local review decisions. The provider schema cannot activate any of these options. */
export type GenerationEdits = Partial<Record<string, "omit"|"optional"|"null">>;
export function applyGeneration(contract:ApiContract,item:ApiTestCase,info:GenerationCatalog,rows:GenerationRow[],dataset?:DatasetAsset,decisions:GenerationEdits={}):ApiTestCase {
  checkRows(info,rows,decisions);
  const result:ApiTestCase=JSON.parse(JSON.stringify(item));
  const cells=rows[0]!.cells,task=info.task;
  if(task.kind==="dataset")fail();
  for(const [id,decision] of Object.entries(decisions)) {
    if (!cells.some(cell=>cell.field===id)) fail();
    if(decision==="optional" ? task.kind!=="extract"
        : task.kind!=="request" || (decision==="null" ? !id.startsWith("json.")
        : decision!=="omit" || !/^(json|headers|form|query)\./.test(id)))fail();
  }
  if(task.kind==="extract"){
    result.extractors??=[];
    for(const {field,value} of cells){
      if(result.extractors.some(x=>x.name===value)||Object.hasOwn(result.parameters??{},value)||result.extractors.length>=64)fail("ai-generation-duplicate");
      result.extractors.push({id:crypto.randomUUID(),name:value,method:"value",expectedType:info.fields.find(f=>f.id===field)!.type,required:decisions[field]!=="optional",sensitive:false,selector:{target:"bodyJson",path:field,match:"first"}});
    }
    return result;
  }
  const req=result.requestOverride??JSON.parse(JSON.stringify(contract.request)) as ApiContract["request"];
  if(req.protocol!=="http")fail();
  if(task.kind==="bind"){
    if(!dataset?.rows.length||dataset.id!==task.datasetId)fail("ai-generation-dataset-unavailable");
    if(result.dataDriver&&(!("kind" in result.dataDriver)||result.dataDriver.datasetId!==dataset.id))fail("ai-generation-replace-driver");
    const prior=result.dataDriver?.bindings??[];
    const bindings=prior.filter(b=>!cells.some(c=>c.field===b.field));
    for(const cell of cells){
      const field=info.fields.find(f=>f.id===cell.field)!;
      validateBinding(dataset,cell.value,field);
      bindings.push({column:cell.value,field:cell.field,type:field.type});
    }
    if(bindings.length>48)fail();
    result.dataDriver={kind:"dataset",datasetId:task.datasetId,bindings};
  }
  if(task.kind==="request"&&result.dataDriver&&"kind" in result.dataDriver&&result.dataDriver.bindings?.length){
    if(result.dataDriver.bindings.some(b=>cells.some(cell=>b.field===cell.field)))fail("ai-generation-bound-field");
  }
  const typed=new Map<string,string>();
  for(const {field,value} of cells){
    const f=info.fields.find(f=>f.id===field)!;
    const text=task.kind==="bind"?"{{"+value+"}}":value;
    const [part,key,...path]=field.split(".");
    if(!key)fail();
    const body=req.body;
    if(part==="json"){
      if(body.kind!=="json")fail();
      const root=jsonDraft(body.content,typed);
      let current=root;
      for(const segment of [key,...path].slice(0,-1)){
        if(!safe(segment)||!current||typeof current!=="object"||Array.isArray(current))fail();
        if(!Object.hasOwn(current,segment))current[segment]={};
        current=current[segment];
      }
      const last=path.at(-1)??key;
      if(!safe(last)||!current||typeof current!=="object"||Array.isArray(current)||typeof current[last]==="object"&&current[last]!==null)fail();
      if(decisions[field]==="omit"){
        if (!Object.hasOwn(current,last)) fail();
        delete current[last];
      }else if(decisions[field]==="null"){
        current[last]=null;
      }else if(task.kind==="bind"&&f.type!=="string"){
        // An unquoted numeric/boolean template is resolved by the existing request runtime.
        const marker=crypto.randomUUID();typed.set(marker,text);current[last]=marker;
      }else current[last]=task.kind==="bind"?text:convert(f,text);
      body.content=JSON.stringify(root,null,2);
    }else if(part==="form"){
      const buttons=body.kind==="urlencoded"?body.fields:body.kind==="multipart"?body.entries:[];
      const matches=buttons.filter(r=>r.name===key&&r.enabled);
      const p=matches[0];
      if(matches.length!==1||!p||!("value" in p))fail();
      if(decisions[field]==="omit")p.enabled=false; else p.value=text;
    }else{
      const params=part==="path"?req.pathParams:part==="headers"?req.headers:req.query;
      const found=params.filter(p=>p.kind==="inline" && (part==="headers"
        ? p.name.toLowerCase()===key.toLowerCase() : p.name===key && (part!=="query" || p.enabled)));
      if(found.length!==1)fail();
      const entry=found[0]!;
      if (!entry.enabled || entry.kind!=="inline" || entry.name!==key) fail();
      if(part==="path" && typeof req.path==="string" &&
        !req.path.split(/\{\{\s*[\w.$-]+\s*\}\}/).some(segment=>segment.includes("{"+key+"}")))fail();
      if(decisions[field]==="omit")entry.enabled=false; else entry.value=text;
    }
  }
  if(req.body.kind==="json")for(const [marker,text] of typed)req.body.content=req.body.content.replace(JSON.stringify(marker),()=>text);
  result.requestOverride=req;
  return result;
}
