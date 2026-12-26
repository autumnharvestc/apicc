import {homedir} from 'node:os';
import {isUtf8} from 'node:buffer';
import {join,dirname} from 'node:path';
import {createRequire} from 'node:module';
import {existsSync,realpathSync,readdirSync,readFileSync} from 'node:fs';
import {hash} from './git.mjs';
import {digest,inventory,regular,deposit} from './candidate.mjs';
const require=createRequire(new URL('../../../packages/core/package.json',import.meta.url));
const suite='com.autumnharvestc.server.core.RoleEnumsTest';
const methods=['aclRoleRoundTripsAllValues','fromDbNullReturnsNull','fromDbUnknownValueFails','roleRoundTripsAllValues'];

export function checkOfflineXML(xml) {
  const fail=()=>{throw Error('离线 Surefire 用例证据不完整');};
  if(/<!DOCTYPE|<!ENTITY/i.test(xml))fail();
  const {DOMParser}=require('@xmldom/xmldom');
  const doc=new DOMParser({onError:fail}).parseFromString(xml,'application/xml');
  const root=doc.documentElement;
  if(root.tagName!=='testsuite'||root.getAttribute('name')!==suite||
    root.getAttribute('tests')!==String(methods.length)||
    ['failures','errors','skipped'].some(k=>root.getAttribute(k)!=='0'))fail();
  const seen=Array.from(root.getElementsByTagName('testcase')).map(test=>{
    if(test.parentNode!==root||test.getAttribute('classname')!==suite||
       test.getElementsByTagName('*').length||test.textContent.trim())fail();
    return test.getAttribute('name');
  }).sort();
  if(seen.length!==methods.length||methods.some((m,i)=>m!==seen[i]))fail();
  return seen;
}

// Explicitly reviewed, deterministic suites only. A new file, Spring
// integration test or process fixture always needs its own qualification.
export const closedVitest=f=>/^packages\/(?:plugin-sdk\/tests\/contracts|core\/tests\/(?:domain\/(?:envChain|executionSelection|model)|request\/address|protocol\/schema|assert\/schemaValue))\.test\.ts$/.test(f);
export const closedMaven=f=>f==='server/src/test/java/com/autumnharvestc/server/core/RoleEnumsTest.java';
export const javaStep=step=>step.tool==='mvn'&&step.args.at(-1)==='test'&&
  step.args.includes('-Dtest=com.autumnharvestc.server.core.RoleEnumsTest');

// Qualification is a review decision, distinct from the byte-exact cache
// key. A change in code, helper, test, dependency lock or setup revokes it.
const reviewedInputs={
  sdk:'dc672f951c836ae0838aeec4f9c6737094223578f05542161b193944510ab4ca',
  core:'48200f514f061da65437055408adaf50719d5d11112c2cbd2f0134a8c88f5fd3',
  java:'fc2d53da66f4c230f68f5a2d3ea06f90173f824f2b0dd90722aa0ac27d095655',
};
export function reviewStamp({root,files},scope) {
  return digest(files.filter(f=>{
    if(scope==='java')return f.startsWith('server/');
    // The reporter installs coverage.mjs in every worker. Include the whole
    // loader and its transitive helpers, except this stamp registry itself.
    if(f.startsWith('scripts/lib/affected/')&&f!=='scripts/lib/affected/adapters.mjs')return true;
    if(/^(package\.json|pnpm-.*\.yaml|\.npmrc|(?:vitest|vite|tsconfig)[^/]*)$/.test(f))return true;
    return f.startsWith('packages/plugin-sdk/')||scope==='core'&&f.startsWith('packages/core/');
  }).sort().map(f=>{
    const bytes=readFileSync(join(root,f));
    return [f,hash(!bytes.includes(0)&&isUtf8(bytes)?
      bytes.toString('utf8').replaceAll('\r\n','\n'):bytes)];
  }));
}
export function reviewed(current,selected,offline=process.env.APICC_AFFECTED_OFFLINE_MAVEN==='1') {
  const qualified=new Map();
  return selected.filter(f=>{
    const scope=closedVitest(f)?f.startsWith('packages/core/')?'core':'sdk':offline&&closedMaven(f)?'java':null;
    if(!scope)return false;
    if(!qualified.has(scope)){
      try {qualified.set(scope,reviewStamp(current,scope)===reviewedInputs[scope]);}
      catch {qualified.set(scope,false);}
    }
    return qualified.get(scope);
  });
}

export function javaInputs() {
  if(['MAVEN_OPTS','MAVEN_ARGS','JAVA_TOOL_OPTIONS','JDK_JAVA_OPTIONS','_JAVA_OPTIONS','CLASSPATH']
    .some(k=>process.env[k]))return;
  const java=process.env.JAVA_HOME,maven=process.env.MAVEN_HOME||process.env.M2_HOME;
  if(!java||!maven)return;
  const repository=join(homedir(),'.m2','repository');
  if(!existsSync(repository)||realpathSync.native(repository)!==repository)return;
  const tool=join(java,'bin',process.platform==='win32'?'java.exe':'java');
  const boot=readdirSync(join(maven,'boot')).filter(f=>/^plexus-classworlds-.*\.jar$/.test(f));
  if(boot.length!==1)return;
  const components=[inventory(dirname(realpathSync.native(require.resolve('@xmldom/xmldom')))),
    regular(tool),inventory(join(java,'bin')),inventory(join(java,'lib')),regular(join(java,'release')),
    inventory(join(maven,'lib')),inventory(join(maven,'boot')),inventory(join(java,'conf')),regular(join(maven,'bin','m2.conf'))];
  const entries=inventory(repository);
  return {repository,entries,tool,java,maven,boot:join(maven,'boot',boot[0]),version:digest([java,maven,components,entries])};
}

export function mountJava(frozen,cwd) {
  deposit(frozen.java.repository,join(cwd,'local/affected/offline'),frozen.java.entries);
}
export function offlineCommand(step,frozen,root) {
  const {tool,maven,java,boot}=frozen.java;
  const args=['-o','-gs','server/.mvn/settings.xml','-Dmaven.repo.local=local/affected/offline',...step.args];
  // Bind the actual JVM and Maven bootstrap. Do not load user startup
  // scripts, settings, toolchains or a second installation through PATH.
  return {tool,env:{JAVA_HOME:java,MAVEN_HOME:maven},logicalArgs:args,args:[
    '-classpath',boot,'-Dclassworlds.conf='+join(maven,'bin','m2.conf'),
    '-Duser.home='+root,'-Dmaven.home='+maven,'-Dmaven.multiModuleProjectDirectory='+root,
    'org.codehaus.plexus.classworlds.launcher.Launcher',...args]};
}
