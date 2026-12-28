import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const electronRoot = resolve(import.meta.dirname, '../node_modules/electron');
const enabled = value => /^(true|1|yes)$/i.test(value || '');

export function prepareElectron({root=electronRoot,platform=process.platform,arch=process.arch,env=process.env,run=spawnSync}={}) {
  const read = file => readFileSync(join(root,file),'utf8').trim();
  let version;
  try { version = JSON.parse(read('package.json')).version; } catch { /* report the missing package below */ }
  if (!version) throw new Error('未找到 Electron 依赖。请在仓库根目录执行 pnpm install --frozen-lockfile。');
  const targetPlatform = env.ELECTRON_INSTALL_PLATFORM || env.npm_config_platform || platform;
  const targetArch = env.ELECTRON_INSTALL_ARCH || env.npm_config_arch || arch;
  if (targetPlatform !== platform || targetArch !== arch || env.ELECTRON_OVERRIDE_DIST_PATH) {
    throw new Error('目录版需要当前 Node.js 平台与架构的 Electron。请检查目标平台、架构或自定义运行时目录设置。');
  }
  const executable = platform === 'win32' ? 'electron.exe' : platform === 'darwin' ? 'Electron.app/Contents/MacOS/Electron' : 'electron';
  const binary = join(root,'dist',executable);
  function installed() {
    try {
      return read('dist/version').replace(/^v/,'') === version && read('path.txt') === executable && statSync(binary).isFile();
    } catch { return false; }
  }
  if (!installed()) {
    if (enabled(env.npm_config_offline) || enabled(env.ELECTRON_SKIP_BINARY_DOWNLOAD)) {
      throw new Error('当前环境禁用下载且 Electron 运行时缺失。请先联网执行 pnpm -C apps/desktop prepare:electron，再离线打包。');
    }
    const installation = run(process.execPath,[join(root,'install.js')],{cwd:root,env,stdio:'inherit',windowsHide:true});
    if (installation.error || installation.status !== 0) {
      throw new Error('Electron 安装失败。请核对镜像、网络和本机缓存，再执行 pnpm -C apps/desktop prepare:electron。');
    }
    if (!installed()) throw new Error('Electron 安装后运行时或版本文件仍缺失，请核对安装缓存。');
  }
  const probe = run(binary, ['-e', 'process.stdout.write(JSON.stringify({ version:process.versions.electron, platform:process.platform, arch:process.arch }))'], {
    env:{ ...env, ELECTRON_RUN_AS_NODE:'1' }, timeout:30000, encoding:'utf8', windowsHide:true,
  });
  if (probe.error || probe.status !== 0) throw new Error('Electron 运行时无法启动，请检查本机架构、文件完整性和系统依赖。');
  let actual;
  try { actual = JSON.parse(probe.stdout); } catch { /* unmatched probe is handled below */ }
  if (actual?.version !== version || actual.platform !== platform || actual.arch !== arch) {
    throw new Error('Electron 运行时版本或架构不匹配，应为 '+version+' '+platform+'/'+arch+'。请使用本机架构重新安装依赖。');
  }
  return actual;
}

if (import.meta.main ?? (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url))) {
  try {
    const runtime = prepareElectron();
    console.log('Electron',runtime.version,runtime.platform+'/'+runtime.arch);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
