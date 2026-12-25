// Only tests are independent. Failed builds, fixtures and interrupted processes
// cannot provide a valid basis for continuing the remaining commands.
export function isTestBatch({tool, args}) {
  return (tool === 'node' && ['--test', 'scripts/lib/affected/vitest.mjs'].includes(args[0])) ||
    (tool === 'mvn' && args.at(-1) === 'test' && args.some(a => a.startsWith('-Dtest=')));
}

export function runChecks(checks, execute) {
  let failed = false;
  for (const step of checks) {
    const result = execute(step);
    if (result.error || result.signal || result.status === null) return true;
    if (result.status === 0) continue;
    failed = true;
    if (!isTestBatch(step) || result.status !== 1) break;
  }
  return failed;
}

export {acquire} from './coordinator.mjs';
const processRisk=/runner-agent|privateServer|f7[defg]-acceptance|e2e-server|gitSsh|stress(Process|Child|Worker|\.test)|online\/execution|singleInstance|process.test|sharedMock|coldStart|serviceRestart/i;
const diskRisk=/create-plugin|cli-package|platform-artifact|workspace|asset|export|import|report|admin-web|online\/local|syncCheck|fileSystem|directory/i;
export function heavy(report) {
  if(report.checks.length===report.reusedChecks.length) return false;
  const files=Object.keys({...report.tests,...report.pending});
  return report.allAffected || files.length>40 || files.filter(f=>f.endsWith('.java')).length>12 ||
    files.some(f=>processRisk.test(f)) || report.checks.some(s=>s.tool==='docker'||s.args.includes('scripts/prepare-git-fixture.mjs'));
}
export function orderChecks(checks,plan) {
  const files=step=>step.args.find(a=>a.startsWith('-Dtest='))?.slice(7).split(',').map(
    n=>'server/src/test/java/'+n.replaceAll('.','/')+'.java')??step.args;
  const priority=step=>{
    if(!isTestBatch(step)) return -1;
    const names=files(step);
    if(names.some(f=>plan.ciFailures?.includes(f))) return 0;
    if(names.some(f=>plan.tests[f]?.some(reason=>reason.startsWith('历史CI')))) return 1;
    if(names.some(f=>processRisk.test(f))) return 2;
    return names.some(f=>diskRisk.test(f))?3:4;
  };
  return [...checks].sort((a,b)=>priority(a)-priority(b));
}

// Keep the main thread free for lease heartbeats. Cancellation does not
// detach a live command: it drains that command and suppresses successors.
export async function supervisedChecks(steps,execute,lease) {
  let failed=false;
  for(const step of steps) {
    if(lease.cancelled()) break;
    lease.update({starting:true});
    const result=await execute(step);
    if(result.error&&result.started===false) {
      lease.update({starting:false,child:null});
      return true;
    }
    if(result.signal||result.status===null||result.status<0||result.status>=128) return true;
    lease.update({starting:false,child:null});
    if(result.error) return true;
    if(result.status!==0) {
      failed=true;
      if(!isTestBatch(step)||result.status!==1) break;
    }
  }
  return failed;
}
