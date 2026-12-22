// pi SDK API 面检查：lib/pi-sdk.js 依赖的导出与静态方法必须在当前 SDK 版本里存在。
// 只查静态面（不建真实会话，那需要 pi 凭据）；跟踪工作流在升级 SDK 后、跑测试前调用。
// 用法：node scripts/pi-surface-check.mjs
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { join, dirname } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const sdkPkg = JSON.parse(readFileSync(join(root, 'node_modules/@earendil-works/pi-coding-agent/package.json'), 'utf8'));

const sdk = await import('@earendil-works/pi-coding-agent');

const missing = [];
const expectExport = (name) => {
  if (sdk[name] === undefined) missing.push(`export ${name}`);
};
const expectFn = (obj, label, name) => {
  if (typeof obj?.[name] !== 'function') missing.push(`${label}.${name} 不是函数`);
};

for (const name of ['createAgentSession', 'SessionManager', 'DefaultResourceLoader', 'SettingsManager', 'getAgentDir', 'createCodemodeExtension', 'createToolSearchExtension', 'createMcpExtension']) {
  expectExport(name);
}
expectFn(sdk, 'sdk', 'createAgentSession');
expectFn(sdk, 'sdk', 'getAgentDir');
for (const m of ['findById', 'open', 'create']) expectFn(sdk.SessionManager, 'SessionManager', m);
expectFn(sdk.SettingsManager, 'SettingsManager', 'create');
for (const m of ['createCodemodeExtension', 'createToolSearchExtension', 'createMcpExtension']) expectFn(sdk, 'sdk', m);

if (missing.length > 0) {
  console.error(`pi SDK ${sdkPkg.version} API 面缺失（lib/pi-sdk.js 会挂）:\n- ${missing.join('\n- ')}`);
  process.exit(1);
}
console.log(`pi SDK ${sdkPkg.version} API 面完整（${8 + 3 + 3} 项检查通过）`);
