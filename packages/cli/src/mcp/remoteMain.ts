import {createServer} from "node:http";
import {once} from "node:events";
import {lstat, mkdir, realpath} from "node:fs/promises";
import {isAbsolute, resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {createRemoteMcp} from "./remote.js";

/** The operator's HTTPS proxy forwards only /mcp and preserves the public Host and Origin. */
export async function startRemoteMcp(env:Record<string,string|undefined>){
  const {APICC_MCP_SERVER:server,APICC_MCP_PUBLIC_ORIGIN:publicOrigin,APICC_AUTOMATION_GATEWAY:gateway,
    APICC_MCP_PRIVATE_ROOT:privateRoot,APICC_MCP_PORT:port="3901"}=env;
  if(!server||!publicOrigin||!gateway||!privateRoot||!isAbsolute(privateRoot)||!/^\d{1,5}$/.test(port)||Number(port)>65535)
    throw new Error("远程服务配置不完整");
  await mkdir(privateRoot,{recursive:true,mode:0o700});
  const stat=await lstat(privateRoot);
  if(!stat.isDirectory()||stat.isSymbolicLink()||await realpath(privateRoot)!==resolve(privateRoot)||
     process.platform!=="win32"&&(stat.mode&0o077)!==0) throw new Error("请使用独立、权限受控的私有目录");
  const broker=createRemoteMcp({server,publicOrigin,gateway,privateRoot});
  const http=createServer({requestTimeout:30000,headersTimeout:15000},broker.handle);
  try {
    http.listen(Number(port),"127.0.0.1");
    await once(http,"listening");
    const address=http.address();
    if(!address||typeof address==="string"||address.address!=="127.0.0.1") throw new Error("未监听回环地址");
    let closing:Promise<void>|undefined;
    return {address,close(){
      return closing??=(async()=>{
        const stopped=new Promise<void>(done=>http.close(()=>done()));
        await broker.close();
        http.closeAllConnections();
        await stopped;
      })();
    }};
  }catch(error){
    http.close();
    await broker.close();
    throw error;
  }
}

export async function runRemoteMcp(){
  const service=await startRemoteMcp(process.env).catch(()=>{
    throw new Error("远程 MCP 无法启动，请核对服务地址、公开源、网关配置、私有目录和监听端口。");
  });
  process.stderr.write("远程 MCP 已监听回环端口 "+service.address.port+"，请通过指定的 HTTPS 入口访问。\n");
  const close=()=>{void service.close().catch(()=>{process.exitCode=1;});};
  process.once("SIGINT",close);
  process.once("SIGTERM",close);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
  runRemoteMcp().catch(error=>{process.stderr.write(error.message+"\n");process.exitCode=1;});
}
