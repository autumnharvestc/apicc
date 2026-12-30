import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Validate shipped examples only. Never print configuration values or read a private .env.
const {parse} = createRequire(new URL('../../../packages/core/package.json', import.meta.url))('yaml');
const read = path => readFileSync(path, 'utf8');
const yaml = path => parse(read(path), {prettyErrors:false});
const key = 'APITERN_SERVER_ADMIN_ACTIVATION_CODE';
const administrator = name => /^API(?:CC|TERN)SERVERADMIN(?:PASSWORD|ACTIVATIONCODE)$/i.test(name.replace(/[._-]/g,''));
const credentialCount = (fields,prefix='') => Object.keys(fields??{}).filter(name=>administrator(prefix+name)).length;
function valid() {
  const credentials = read('deploy/.env.example').split(/\r?\n/).filter(line =>
    administrator(line.replace(/^\s*(?:export\s+)?/, '').split(/[=:]/,1)[0].trim()));
  const secret = yaml('deploy/k8s/secret.yaml');
  const config = yaml('server/src/main/resources/application.yml');
  const server = config?.apitern?.server;
  return credentials.length === 1 && credentials[0] === key + '=' &&
    secret?.kind === 'Secret' && secret.stringData?.[key] === '' &&
    credentialCount(secret.stringData) === 1 && credentialCount(secret.data) === 0 &&
    config?.apicc === undefined && config?.spring?.application?.name === 'apitern-server' &&
    credentialCount(config) === 0 && credentialCount(config.apitern,'apitern.') === 0 &&
    credentialCount(server,'apitern.server.') === 2 &&
    server?.['admin-activation-code'] === '' && server['admin-password'] === '' &&
    Number.isInteger(server['idle-timeout-minutes']) && server['idle-timeout-minutes'] > 0;
}

try {
  if (!valid()) throw Error();
} catch {
  // YAML parser diagnostics may include the offending credential.
  console.error('部署模板与服务端管理员引导或会话配置不一致');
  process.exitCode = 1;
}
