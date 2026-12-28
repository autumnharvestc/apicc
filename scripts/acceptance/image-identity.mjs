import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { trustedInventory,approvedJson,getAnchor,requireKit,verifyKit } from './verify-files.mjs';

export const imageRoles=['server','agent','collaboration','fixture'];
const approvalName='approved-images.json';
const validId=value=>/^sha256:[a-f0-9]{64}$/.test(value);
function check(ok,reason){
  if(!ok)throw new Error('验收镜像未核准。'+reason);
}

function validate(approval){
  check(approval?.format===1&&/^[a-f0-9]{40}$/.test(approval.revision),'缺少完整的构建来源提交。');
  const entries=approval.images;
  check(entries&&Object.keys(entries).length===imageRoles.length,'镜像角色缺失或多余。');
  const seen=new Set();
  for(const role of imageRoles){
    const row=entries[role];
    check(row&&typeof row.tag==='string'&&/^[a-z0-9][a-z0-9./_:-]*:[a-zA-Z0-9_][a-zA-Z0-9_.-]*$/.test(row.tag)
      &&!seen.has(row.tag)&&validId(row.id)&&/^linux\/[a-z0-9_]+$/.test(row.platform)
      &&['label','build-record'].includes(row.source),role+' 的核准记录不完整或标签重复。');
    seen.add(row.tag);
  }
}

export function pinnedIds(root){
  const data=JSON.parse(readFileSync(join(root,approvalName),'utf8').replace(/^\uFEFF/,''));
  validate(data);
  return Object.fromEntries(imageRoles.map(role=>[role,data.images[role].id]));
}

function checkRecords(approval,records){
  for(const role of imageRoles){
    const approved=approval.images[role];
    if(approved.source!=='build-record')continue;
    const proof=records[role];
    check(proof?.role===role&&proof.revision===approval.revision&&proof.id===approved.id&&
      proof.tag===approved.tag&&proof.platform===approved.platform,role+' 缺少对应的独立构建回执。');
  }
}
export function checkImages(approval,inspect,records={}){
  validate(approval);
  checkRecords(approval,records);
  for(const role of imageRoles) checkImage(approval,role,inspect(approval.images[role].tag));
}

function checkImage(approval,role,actual){
  const approved=approval.images[role];
  check(actual?.id===approved.id,role+' 的标签未指向核准的镜像 ID。');
  check(actual.platform===approved.platform,role+' 的系统或架构不符。');
  if(approved.source==='label'||actual.revision){
    check(actual.revision===approval.revision,role+' 的镜像来源标签不符。');
  }
}

// Docker may already have every requested tag. Check the archive's own names and
// configurations, including the OCI index used by containerd, before importing.
export function checkArchive(approval,read,members){
  validate(approval);
  const chains=archiveIdentities(Object.values(approval.images),read,approval.revision,members);
  for(const item of Object.values(approval.images)){
    // The Docker image store reports a config ID. The containerd store can
    // report the registered OCI descriptor instead. Both must name this tag.
    check(Object.values(chains.get(item.tag)).includes(item.id),'核准的镜像标识与该角色的归档不符。');
  }
}

export function archiveIdentities(items,read,revision,members){
  const parse=bytes=>JSON.parse(bytes.toString('utf8'));
  const readBlob=(id,path)=>{
    check(validId(id),'镜像内容标识格式错误。');
    const bytes=read(path??'blobs/sha256/'+id.slice(7));
    check('sha256:'+createHash('sha256').update(bytes).digest('hex')===id,'镜像配置摘要不符。');
    return parse(bytes);
  };
  const expected=new Map(items.map(item=>[item.tag,item]));
  const chains=new Map();
  const layers=new Map();
  check(members?.has('manifest.json'),'归档中缺少镜像清单。');
  const legacy=parse(read('manifest.json'));
  check(Array.isArray(legacy)&&legacy.length===expected.size,'镜像包角色数量不符。');
  const seen=new Set();
  for(const row of legacy){
    const tag=row.RepoTags?.[0],item=expected.get(tag);
    check(item&&!seen.has(tag)&&Array.isArray(row.RepoTags)&&row.RepoTags.length===1,'镜像包标签缺失、重复或多余。');
    seen.add(tag);
    const hash=/^blobs\/sha256\/([a-f0-9]{64})$/.exec(row.Config)?.[1]??/^([a-f0-9]{64})\.json$/.exec(row.Config)?.[1];
    check(hash,'镜像包配置路径不正确。');
    const configId='sha256:'+hash;
    const cfg=readBlob(configId,row.Config);
    chains.set(tag,{configId});
    const diffIds=cfg.rootfs?.diff_ids;
    check(Array.isArray(row.Layers)&&row.Layers.length>0&&Array.isArray(diffIds)&&
      diffIds.every(validId)&&row.Layers.length===diffIds.length&&row.Layers.every(layer=>
        /^(?:blobs\/sha256\/[0-9a-f]{64}|[0-9a-f]{64}\/layer\.tar)$/.test(layer)&&members.has(layer)),
      '镜像归档缺少层或层次记录不一致。');
    layers.set(tag,row.Layers);
    check(cfg.os+'/'+cfg.architecture===item.platform,'镜像包平台不符。');
    const label=cfg.config?.Labels?.['org.opencontainers.image.revision'];
    if(item.source==='label'||label)check(label===revision,'镜像包来源提交不符。');
  }
  const oci=legacy.every(row=>row.Config.startsWith('blobs/'));
  check(legacy.every(row=>row.Config.startsWith('blobs/')===oci)&&members.has('index.json')===oci,
    '归档索引与镜像存储格式不一致。');
  if(!oci)return chains;
  const index=parse(read('index.json'));
  seen.clear();
  for(const row of index.manifests){
    const labels=row.annotations??{},name=labels['io.containerd.image.name'];
    if(!name&&labels['io.containerd.manifest.subject']&&!labels['org.opencontainers.image.ref.name'])continue;
    const tag=expected.has(name)?name:name?.replace(/^docker\.io\/(?:library\/)?/,'');
    const item=expected.get(tag);
    check(item&&!seen.has(tag),'镜像索引标签缺失、重复或多余。');
    if(row.platform)check(row.platform.os+'/'+row.platform.architecture===item.platform,'镜像索引声明的平台不符。');
    const ref=labels['org.opencontainers.image.ref.name'];
    check(!ref||ref===tag.split(':').at(-1),'镜像索引引用与标签不一致。');
    seen.add(tag);
    const config=readBlob(row.digest),chain=chains.get(tag);
    chain.descriptorId=row.digest;
    let manifest=config;
    if(config.manifests){
      const entries=config.manifests.filter(entry=>entry.platform?.os!=='unknown'||entry.platform?.architecture!=='unknown');
      check(entries.length===1&&entries[0].platform?.os+'/'+entries[0].platform?.architecture===item.platform,
        '镜像索引的平台不符。');
      chain.manifestId=entries[0].digest;
      manifest=readBlob(chain.manifestId);
    }
    check(manifest.config?.digest===chain.configId,'镜像索引配置不符。');
    const paths=layers.get(tag);
    check(manifest.layers?.length===paths.length&&manifest.layers.every((layer,i)=>
      validId(layer.digest)&&'blobs/sha256/'+layer.digest.slice(7)===paths[i]),'镜像分层目录与索引不一致。');
  }
  check(seen.size===expected.size,'镜像索引缺少指定角色。');
  return chains;
}

export async function approvedImages(root,anchor){
  const files=requireKit(await trustedInventory(root,anchor));
  const approval=await approvedJson(root,files,approvalName);
  validate(approval);
  const records={};
  for(const role of imageRoles){
    if(approval.images[role].source==='build-record')
      records[role]=await approvedJson(root,files,'build-receipts/'+role+'.json');
  }
  checkRecords(approval,records);
  return {approval,records};
}

function inspectImage(docker,tag){
  const format='{{.Id}}|{{.Os}}/{{.Architecture}}|{{if .Config.Labels}}{{index .Config.Labels "org.opencontainers.image.revision"}}{{end}}';
  const fields=docker(['image','inspect','--format',format,tag]).trim().split('|');
  check(fields.length===3,'镜像信息无效。');
  return {id:fields[0],platform:fields[1],revision:fields[2]};
}

// All four references travel in one tar. A missing reference must never
// authorize replacing a different image under any of the other three.
export function loadApprovedArchive(approval,records,file,docker){
  validate(approval);
  checkRecords(approval,records);
  let missing=false;
  for(const role of imageRoles){
    const {tag,id}=approval.images[role];
    const present=docker(['image','ls','--no-trunc','--quiet',tag]).trim();
    if(!present){
      missing=true;
      continue;
    }
    check(present===id,role+' 的本机标签已指向其他镜像或结果不唯一，未导入。');
    checkImage(approval,role,inspectImage(docker,tag));
  }
  if(missing)docker(['load','--input',file]);
  return missing;
}

export async function verifyImages(root,docker,ids,anchor){
  const trusted=anchor??await getAnchor();
  await verifyKit(root,{anchor:trusted,afterUse:true});
  const {approval,records}=await approvedImages(root,trusted);
  for(const role of imageRoles){
    check(ids[role]===approval.images[role].id,role+' 的运行引用已变化。');
  }
  checkImages(approval,tag=>inspectImage(docker,tag),records);
  return approval.revision;
}
