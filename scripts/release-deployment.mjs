// The delivery copy runs from deploy/ with Node built-ins only.
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {lstatSync,readFileSync,createReadStream,readdirSync} from 'node:fs';
import {dirname,join,resolve} from 'node:path';

const roles=['apitern-server','apitern-collaboration','apitern-runner-agent'];
const validId=s=>typeof s==='string' && /^sha256:[0-9a-f]{64}$/.test(s);
function check(ok,message){if(!ok)throw Error(message);}

const docker=(...args)=>execFileSync('docker',args,{encoding:'utf8',windowsHide:true,stdio:['ignore','pipe','ignore']}).trim();
const engine={
  inspect(tag){
    if(!docker('image','ls','--quiet','--no-trunc',tag))return undefined;
    const format='{{.Id}} {{.Os}}/{{.Architecture}} {{index .Config.Labels "org.opencontainers.image.revision"}} {{index .Config.Labels "org.opencontainers.image.version"}}';
    const [id,platform,revision,version]=docker('image','inspect','--format',format,tag).split(' ');
    return {id,platform,revision,version};
  },
  load(archive){docker('image','load','--input',archive);},
};

async function verifyFile(root,name,expected){
  const path=join(root,name);
  const info=lstatSync(path);
  check(info.isFile()&&info.size===expected?.bytes,'Unexpected file length or type in archive set: '+name);
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(path))hash.update(chunk);
  check(hash.digest('hex')===expected.sha256,'Different archive or deployment file: '+name);
}

// Compare only the two delivery subtrees with their trusted inventory. Do
// not recurse into unexpected directories or open unlisted operator files.
export function verifyDeliveryLayout(root,names){
  check(lstatSync(root).isDirectory(),'Invalid release root');
  const folders=new Map();
  for(const name of names){
    const parts=name.split('/');
    check(parts.every(x=>/^[a-zA-Z0-9][a-zA-Z0-9._-]*$/.test(x)),'Invalid delivery template path');
    for(let i=1;i<parts.length;i++){
      const parent=parts.slice(0,i).join('/');
      if(!folders.has(parent))folders.set(parent,new Set());
      folders.get(parent).add(parts[i]);
    }
  }
  for(const [parent,expected] of folders){
    const dir=join(root,parent);
    check(lstatSync(dir).isDirectory(),'Invalid delivery directory');
    const actual=readdirSync(dir);
    check(actual.length===expected.size&&actual.every(name=>expected.has(name)),'Unexpected deployment entry or missing file');
  }
  for(const name of names)check(lstatSync(join(root,name)).isFile(),'Invalid delivery file');
}

export function checkDeliveryEntry(){
  check(lstatSync(process.argv[1]).isFile()&&lstatSync(dirname(process.argv[1])).isDirectory(),
    'Refusing linked entry. Run the release script directly.');
}

export async function deployImages(root,mode,anchor,args=[],client=engine){
  check(['--files','--load','--check','--id','--descriptor'].includes(mode)&&args.length===(mode==='--id'?2:mode==='--descriptor'?1:0),
    'Usage: node deploy/images.mjs --files|--load|--check|--descriptor|--id <trusted-RELEASE-sha256> [role [runtime-ID]]');
  const receipt=join(root,'RELEASE.json');
  check(lstatSync(receipt).isFile(),'Missing release inventory');
  const bytes=readFileSync(receipt);
  check(/^[a-f0-9]{64}$/i.test(anchor)&&createHash('sha256').update(bytes).digest('hex')===anchor.toLowerCase(),'Check the independent RELEASE.json SHA-256');
  const {format,product,version,revision,docker:images,files}=JSON.parse(bytes);
  check(format===1&&product==='apitern'&&/^\d+\.\d+\.\d+-alpha$/.test(version)&&/^[a-f0-9]{40}$/.test(revision)&&
    Array.isArray(images)&&images.length===roles.length,'Invalid release metadata');
  const expected=roles.map(role=>{
    const tag=role+':'+version, row=images.find(item=>item.tag===tag);
    check(row?.platform==='linux/amd64'&&validId(row.configId)&&row.id===(row.descriptorId??row.configId),'Invalid release tag or platform: '+tag);
    const ids=[row.configId,row.descriptorId,row.manifestId].filter(value=>value!==undefined);
    check(ids.every(validId),'Invalid image ID: '+tag);
    return {role,tag,ids,descriptorId:row.descriptorId,archive:'images/'+role+'.tar'};
  });
  if(mode==='--descriptor'){
    const id=expected.find(x=>x.role===args[0])?.descriptorId;
    check(validId(id),'Missing OCI descriptor for this role. Do not import with ctr.');
    return [id];
  }
  if(mode==='--id'){
    const [role,actual]=args;
    const id=/^(?:(?:docker(?:-pullable)?|containerd|cri-o):\/\/)?(?:[A-Za-z0-9._/:-]+@)?(sha256:[a-f0-9]{64})$/.exec(actual)?.[1];
    check(id&&expected.find(x=>x.role===role)?.ids.includes(id),'Unverified runtime image identity');
    return [role+' '+id];
  }
  if(mode==='--files'||mode==='--load'){
    for(const name of ['images.mjs','docker-compose.yml','docker-compose.collaboration.yml','runner-agent/compose.yml',
      'runner-agent/bootstrap.yml','k8s/deployment.yaml'])check(files['deploy/'+name]?.bytes>0,'Incomplete deployment inventory');
    const names=[...expected.map(x=>x.archive),...Object.keys(files).filter(name=>name.startsWith('deploy/'))];
    verifyDeliveryLayout(root,names);
    for(const name of names)await verifyFile(root,name,files[name]);
    if(mode==='--files')return expected.map(({tag,ids})=>tag+' '+ids.join(' '));
  }
  const verify=({tag,ids},required)=>{
    const row=client.inspect(tag);
    if(!row){check(!required,'Image missing: '+tag);return;}
    check(ids.includes(row.id)&&row.platform==='linux/amd64'&&row.version===version&&row.revision===revision,
      'Image identity mismatch, refusing to overwrite: '+tag);
    return row.id;
  };
  // Verify every existing tag before the first import. Repeat the check immediately
  // before each load. A matching image is reused and never retagged.
  if(mode==='--load'){
    for(const image of expected)verify(image,false);
    for(const image of expected){
      if(!verify(image,false)){
        client.load(join(root,image.archive));
        verify(image,true);
      }
    }
  }
  return expected.map(image=>image.tag+' '+verify(image,true));
}

if(import.meta.main){
  const [mode,anchor,...args]=process.argv.slice(2);
  try {
    checkDeliveryEntry();
    const lines=await deployImages(resolve(import.meta.dirname,'..'),mode,anchor,args);
    console.log(lines.join('\n'));
  }catch(error){
    console.error(error.code||error.status?'Cannot verify delivery files or local Docker images':error.message);
    process.exitCode=1;
  }
}
