import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { getAnchor,verifyKit } from './verify-files.mjs';
import { pinnedIds,verifyImages,approvedImages,checkArchive,loadApprovedArchive } from './image-identity.mjs';

function docker(args){
  const loading=args[0]==='load';
  const result=spawnSync('docker',args,{encoding:'utf8',windowsHide:true,timeout:loading?600000:45000});
  if(result.error||result.status!==0)throw new Error(loading?'镜像导入失败。':'镜像查询失败，请检查 Docker 服务和已导入镜像。');
  return result.stdout.trim();
}

if(import.meta.main){
  try{
    const root=import.meta.dirname,anchor=await getAnchor();
    if(process.argv.slice(2).some(arg=>arg!=='--after-use'))throw new Error('仅支持可选的 --after-use。');
    await verifyKit(root,{anchor,afterUse:process.argv.includes('--after-use')});
    const ids=pinnedIds(root);
    const file=join(root,'online-images.tar');
    const {approval,records}=await approvedImages(root,anchor);
    const listed=spawnSync('tar',['-tf',file],{encoding:'utf8',windowsHide:true,timeout:90000,maxBuffer:16*1024*1024});
    if(listed.error||listed.status!==0)throw new Error('无法读取镜像归档目录。');
    const members=listed.stdout.split(/\r?\n/).filter(line=>line&&!line.endsWith('/'));
    if(new Set(members).size!==members.length)throw new Error('镜像归档目录存在重复名称。');
    checkArchive(approval,name=>{
      const result=spawnSync('tar',['-xOf',file,name],{windowsHide:true,timeout:90000,maxBuffer:8*1024*1024});
      if(result.error||result.status!==0)throw new Error('读取归档中的镜像清单或配置失败。');
      return result.stdout;
    },new Set(members));
    const loaded=loadApprovedArchive(approval,records,file,docker);
    const revision=await verifyImages(root,docker,ids,anchor);
    console.log(loaded?'镜像已导入并核验，来源提交':'本机已有全部核准镜像，未执行导入，来源提交',revision);
  }catch(error){console.error(error.message);process.exitCode=1;}
}
