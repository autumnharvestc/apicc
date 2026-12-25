import {existsSync} from 'node:fs';
import {join} from 'node:path';

// Shared by independent clones on one machine, outside the checkout.
export function hostRoot() {
  if (process.platform==='win32') {
    if (!process.env.ProgramData || !/^[a-z]:[\\/]/i.test(process.env.ProgramData)) throw Error('未识别机器协调目录');
    return join(process.env.ProgramData,'apicc','affected-v1');
  }
  if ((existsSync('/.dockerenv') || existsSync('/run/.containerenv')) &&
      !existsSync('/var/tmp/apicc-affected-v1/host-mounted'))
    throw Error('请从宿主排队，或绑定已登记的宿主协调目录与 host-mounted 标记');
  return '/var/tmp/apicc-affected-v1';
}
