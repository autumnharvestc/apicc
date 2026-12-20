import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

// Validate shipped examples only. Never print configuration values or read a private .env.
const {parse} = createRequire(new URL('../../../packages/core/package.json', import.meta.url))('yaml');
const read = path => readFileSync(path, 'utf8');
const yaml = path => parse(read(path), {prettyErrors:false});
const key = 'APICC_SERVER_ADMIN_ACTIVATION_CODE';
const example = read('deploy/.env.example').split(/\r?\n/);
const secret = yaml('deploy/k8s/secret.yaml');
const server = yaml('server/src/main/resources/application.yml')?.apicc?.server;
if (example.filter(line => line.startsWith(key + '=')).length !== 1 || !example.includes(key + '=') ||
    example.some(line => /^\s*(?:export\s+)?APICC_SERVER_ADMIN_PASSWORD\s*=/.test(line)) ||
    secret?.kind !== 'Secret' || secret.stringData?.[key] !== '' || 'APICC_SERVER_ADMIN_PASSWORD' in secret.stringData ||
    server?.['admin-activation-code'] !== '' || server['admin-password'] !== '' ||
    !Number.isInteger(server['idle-timeout-minutes']) || server['idle-timeout-minutes'] <= 0) {
  throw Error('部署模板与服务端管理员引导或会话配置不一致');
}
