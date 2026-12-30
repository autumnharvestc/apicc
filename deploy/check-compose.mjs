// Read-only preflight. Let Compose resolve the operator's actual files, profiles and shell precedence.
import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';

const conflict = new Error('APITERN_CONFIGURATION_CONFLICT');
const absent = new Error('APITERN_REQUIRED_CONFIGURATION_MISSING');

function checkCompose(options) {
  const variables = new Set();
  const required = new Set();
  const flags = new Set(['-f', '--file', '-p', '--project-name', '--env-file', '--profile', '--project-directory']);
  for (let index = 0; index < options.length; index += 2) {
    const flag = options[index], value = options[index + 1];
    if (!flags.has(flag) || !value || value.startsWith('-')) throw new Error();
    if (flag !== '-f' && flag !== '--file') continue;
    const text = readFileSync(value, 'utf8');
    // Compose 2.39 eagerly evaluates a nested :? even when the primary value exists.
    // An alias pair without a real default is mandatory. Validate resolved values below.
    for (const match of text.matchAll(/\$\{APITERN_([A-Z0-9_]+):-\$\{APICC_\1:-\}\}/g)) required.add(match[1]);
    for (const match of text.matchAll(/\$\{(?:APITERN|APICC)_([A-Z0-9_]+)/g)) variables.add(match[1]);
  }
  if (!variables.size) throw new Error();

  // A temporary Compose extension supplies both values, including explicitly empty settings.
  // The model and diagnostics may contain secrets. Neither is printed or written to disk.
  const probe = {};
  for (const name of variables) {
    probe[name] = ['APITERN_', 'APICC_'].flatMap(prefix => [
      '${' + prefix + name + '+1}', '${' + prefix + name + '-}',
    ]);
  }
  const result = spawnSync('docker', ['compose', ...options, '-f', '-', 'config', '--format', 'json'], {
    input: JSON.stringify({ 'x-apitern-aliases': probe }), encoding: 'utf8',
    stdio: 'pipe', windowsHide: true, timeout: 60000, maxBuffer: 8 * 1024 * 1024,
  });
  if (result.status !== 0 || result.error || result.signal) throw new Error();
  const model = JSON.parse(result.stdout);
  for (const name of variables) {
    const pair = model['x-apitern-aliases'][name];
    if (!Array.isArray(pair) || pair.length !== 4 || !pair.every(item => typeof item === 'string')
        || !['', '1'].includes(pair[0]) || !['', '1'].includes(pair[2])) throw new Error();
    if (pair[0] && pair[2] && pair[1] !== pair[3]) throw conflict;
    if (required.has(name) && !(pair[1] || pair[3]).trim()) throw absent;
  }
  for (const service of Object.values(model.services)) {
    const settings = service.environment ?? {};
    for (const [key, value] of Object.entries(settings)) {
      if (!key.startsWith('APITERN_')) continue;
      const old = 'APICC_' + key.slice('APITERN_'.length);
      if (Object.hasOwn(settings, old) && settings[old] !== value) throw conflict;
    }
  }
}

try {
  checkCompose(process.argv.slice(2));
  console.log('ApiTern 部署配置预检通过');
} catch (error) {
  console.error(error === absent ? 'APITERN_REQUIRED_CONFIGURATION_MISSING 请补齐部署必填变量'
    : error === conflict ? 'APITERN_CONFIGURATION_CONFLICT 请统一同一设置的新旧值'
    : 'ApiTern 部署配置预检失败，请核对 Compose 文件、参数和必填变量');
  process.exitCode = 1;
}
