/**
 * 状态持久化：config.yml / sessions.json。
 * 全部落在 stateDir（缺省 $DSH_HOME/warp-prism）。
 *
 * sessions.json: {<dshSessionKey>::<workerId>: {probe, probeSession, updatedAt}}
 * config.yml: {enabled, khalaRelay, transport, ...}（设置页与本文件同源）
 *
 * @module dsh-warp-prism/store
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseSimpleYaml } from './workers.js';
import { normalizeModeValue, normalizeTransportChoice } from './transport.js';

/**
 * 默认配置。
 *
 * 模式三态（设置页定缺省，右栏按会话覆盖，记录在 transport-sessions.json）：
 * - off：普通会话，不注入折跃 persona。
 * - phasing（默认）：不限制工具，只有「只能用 DSH 干的活」才由 DSH 出手，其余交给探机
 *   （探机是带完整上下文的 CLI agent，不是子代理）。
 * - transport：工具 restrict 到只剩 warp_probe + ask_user_question，走独立模型/思考强度。
 */

export const DEFAULT_CONFIG = Object.freeze({
  mode: 'phasing', // 新会话缺省模式（设置页可改；右栏按会话覆盖）
  khalaRelay: 'joined', // 折跃卡拉：运输会话 joined = 同生共死（DSH 停则杀探机）；其余会话 joined = 探机互通进度；severed = 各过各的（默认 joined）
  enabled: ['pi', 'omp'], // 启用的探机 id（展示顺序见 order）；pi 内置走 SDK，是初始默认探机
  proxyUrl: '', // 统一代理（仅供本插件调用 CLI 子进程用不是 DSH 的代理）
  proxyWorkers: {}, // 每探机代理开关 {<id>: true|false}；缺省（无条目）一律关
  defaultProbe: '', // 折跃默认探机；空串 = 用 enabled 里第一个可用探机
  order: ['pi', 'omp'], // 探机展示顺序（#序号）；pi 内置常驻首位，其余按此序；新加的追加到末尾
  // 运输的独立模型/思考强度缺省（设置页）：新开启运输的会话拷贝一份；空 = 跟会话。
  transport: { provider: '', model: '', effort: '' },
  // 多路复审（默认关；运输会话里工具被锁，不可用）：lane = 已启用探机。
  review: { enabled: false, cleanStreakClose: 3, minVotes: 2, minValidLanes: 4, maxRounds: 5, staleRounds: 3 },
  // 探机专属 CUA 自动审批（默认关）：仅已登记 warp-prism-probe 来源的会话，
  // 其 cua_run_code 调用经 tools/pre-execute 自动批准并记审计；主会话人工审批不变。
  cuaAutoApproveProbes: false,
});

/**
 * 解析 stateDir（插件 config.stateDir 为空则用 $DSH_HOME/warp-prism）。
 * @param {string} [stateDir] - 插件配置值。
 * @param {object} [env] - 环境变量表。
 */
export function resolveStateDir(stateDir, env = process.env) {
  if (stateDir) return stateDir;
  const home = env.DSH_HOME || join(env.HOME || '~', '.dsh');
  const next = join(home, 'warp-prism');
  return next;
}

/**
 * （已删除迁移函数占位：个人用插件无历史兼容需求，旧目录不再自动搬运。）
 */

/** 确保目录存在。 */
export function ensureDir(dir) {
  mkdirSync(dir, { recursive: true });
  return dir;
}

/** 读 JSON 文件，缺失回 fallback（不抛）。 */
export function readJson(file, fallback) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

/** 原子写 JSON（写 tmp 后 rename，防重启丢映射）。 */
export function writeJson(file, value) {
  ensureDir(join(file, '..'));
  const tmp = `${file}.${process.pid}.tmp`;
  writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n');
  const { renameSync } = process.getBuiltinModule('node:fs');
  renameSync(tmp, file);
}

/**
 * 读 config.yml（简单扁平 schema），缺失回默认。
 * 支持的键：enabled[list] / khalaRelay / transport / proxyUrl / proxyWorkers / defaultProbe / order。
 * 留存的旧键（maxConcurrency / broadcast_*）读到即忽略，写回时自动清掉。
 * 错误必须可定位：解析失败抛 file:line。
 */
export function readConfig(stateDir) {
  const file = join(stateDir, 'config.yml');
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return { ...DEFAULT_CONFIG };
  }
  const parsed = parseSimpleYaml(text, file);
  const config = { ...DEFAULT_CONFIG };
  // 运输的独立模型/思考强度缺省：老 config.yml 里的 mode 等旧键读到即忽略，写回时自动清掉。
  // 模式缺省：老值 relay → transport、orchestrator/tower → phasing 自动迁移；非法值报文件行。
  if (parsed.mode !== undefined) {
    const mode = normalizeModeValue(parsed.mode);
    if (mode === undefined) {
      throw new Error(`${file}:${locateLine(text, 'mode')}: mode 非法 "${parsed.mode}"（仅 off | phasing | transport）`);
    }
    config.mode = mode;
  }
  if (parsed.transport !== undefined) {
    if (parsed.transport === null || typeof parsed.transport !== 'object' || Array.isArray(parsed.transport)) {
      throw new Error(`${file}:${locateLine(text, 'transport')}: transport 须为映射`);
    }
    try {
      config.transport = normalizeTransportChoice(parsed.transport, 'transport');
    } catch (error) {
      throw new Error(`${file}:${locateLine(text, 'transport')}: ${error.message}`);
    }
  }
  if (parsed.khalaRelay !== undefined) {
    if (parsed.khalaRelay !== 'joined' && parsed.khalaRelay !== 'severed') {
      throw new Error(`${file}:${locateLine(text, 'khalaRelay')}: khalaRelay 非法 "${parsed.khalaRelay}"（仅 joined | severed）`);
    }
    config.khalaRelay = parsed.khalaRelay;
  }
  if (parsed.enabled !== undefined) {
    if (!Array.isArray(parsed.enabled)) throw new Error(`${file}:${locateLine(text, 'enabled')}: enabled 须为列表`);
    config.enabled = parsed.enabled.map(String);
  }
  // 统一代理（仅供本插件调用 CLI 子进程用，不是 DSH 的代理）：空串 = 未配置。
  if (parsed.proxyUrl !== undefined) {
    if (typeof parsed.proxyUrl !== 'string') throw new Error(`${file}:${locateLine(text, 'proxyUrl')}: proxyUrl 须为字符串`);
    config.proxyUrl = parsed.proxyUrl.trim();
  }
  // 每探机代理开关：{<id>: true|false}；缺省（无条目）一律关。proxyUrl 为空时开关无意义。
  if (parsed.proxyWorkers !== undefined) {
    if (parsed.proxyWorkers === null || typeof parsed.proxyWorkers !== 'object' || Array.isArray(parsed.proxyWorkers)) {
      throw new Error(`${file}:${locateLine(text, 'proxyWorkers')}: proxyWorkers 须为映射`);
    }
    const switches = {};
    for (const [k, v] of Object.entries(parsed.proxyWorkers)) switches[String(k)] = v === true;
    config.proxyWorkers = switches;
  }
  // 探机展示顺序：只由添加/删除维护，测试/重扫都不动它。
  if (parsed.order !== undefined) {
    if (!Array.isArray(parsed.order)) throw new Error(`${file}:${locateLine(text, 'order')}: order 须为列表`);
    config.order = parsed.order.map(String);
  }
  // 多路复审阈值：只认 1-99 整数，非法即报文件行。
  if (parsed.review !== undefined) {
    if (parsed.review === null || typeof parsed.review !== 'object' || Array.isArray(parsed.review)) {
      throw new Error(`${file}:${locateLine(text, 'review')}: review 须为映射`);
    }
    const review = { ...DEFAULT_CONFIG.review };
    for (const key of Object.keys(DEFAULT_CONFIG.review)) {
      if (key === 'enabled') continue;
      if (parsed.review[key] === undefined) continue;
      const n = Number(parsed.review[key]);
      if (!Number.isInteger(n) || n < 1 || n > 99) {
        throw new Error(`${file}:${locateLine(text, key)}: review.${key} 须为 1-99 的整数`);
      }
      review[key] = n;
    }
    if (parsed.review.enabled !== undefined) {
      const b = String(parsed.review.enabled).trim();
      if (b !== 'true' && b !== 'false') {
        throw new Error(`${file}:${locateLine(text, 'enabled')}: review.enabled 须为 true/false`);
      }
      review.enabled = b === 'true';
    }
    config.review = review;
  }
  // 折跃默认探机：空串/缺省 = 用 enabled 第一个。
  if (parsed.defaultProbe !== undefined) {
    if (typeof parsed.defaultProbe !== 'string') throw new Error(`${file}:${locateLine(text, 'defaultProbe')}: defaultProbe 须为字符串`);
    config.defaultProbe = parsed.defaultProbe.trim();
  }
  // 探机 CUA 自动审批：缺省 false；写错值报错指明行（不静默放开）。
  if (parsed.cuaAutoApproveProbes !== undefined) {
    const b = String(parsed.cuaAutoApproveProbes).trim();
    if (b !== 'true' && b !== 'false') {
      throw new Error(`${file}:${locateLine(text, 'cuaAutoApproveProbes')}: cuaAutoApproveProbes 须为 true/false`);
    }
    config.cuaAutoApproveProbes = b === 'true';
  }
  return config;
}

function locateLine(text, key) {
  const lines = String(text).split('\n');
  for (let i = 0; i < lines.length; i++) {
    if (new RegExp(`^\\s*${key}\\s*:`).test(lines[i])) return i + 1;
  }
  return 1;
}

/**
 * 写 config.yml（设置页与本文件同源，UI 读写同一份）。
 * @param {string} stateDir - 状态目录。
 * @param {object} config - {enabled, khalaRelay, ...}。
 */
export function writeConfig(stateDir, config) {
  const file = join(stateDir, 'config.yml');
  ensureDir(stateDir);
  ensureDir(join(stateDir, 'agents.d'));
  const lines = [
    '# dsh-warp-prism 配置（设置页读写同一份，改完即时生效）。',
    `mode: ${config.mode ?? 'phasing'}`,
    `khalaRelay: ${config.khalaRelay ?? 'joined'}`,
    'enabled:',
    ...((config.enabled ?? ['omp']).map((id) => `  - "${id}"`)),
    `# 统一代理（仅供本插件调用 CLI 子进程用不是 DSH 的代理）：${config.proxyUrl ? '已配' : '未配'}`,
    `defaultProbe: ${JSON.stringify(config.defaultProbe ?? '')}`,
    'order:',
    ...((config.order ?? ['omp']).map((id) => `  - "${id}"`)),
    'review:',
    ...Object.entries(config.review ?? DEFAULT_CONFIG.review).map(([k, v]) => `  ${k}: ${v}`),
    '# 运输的独立模型/思考强度缺省：空 = 跟会话。',
    'transport:',
    ...Object.entries(normalizeTransportChoice(config.transport ?? DEFAULT_CONFIG.transport)).map(([k, v]) => `  ${k}: ${JSON.stringify(v)}`),
    `proxyUrl: ${JSON.stringify(config.proxyUrl ?? '')}`,
    'proxyWorkers:',
    // 只有显式 true 有意义；false 与无条目等价，落盘时丢掉不留脏配置。
    ...Object.entries(config.proxyWorkers ?? {}).filter(([, on]) => on === true).map(([id]) => `  ${id}: true`),
    '# 探机专属 CUA 自动审批（默认 false；仅 warp-prism-probe 登记会话，审计落 cua-autoapprove.jsonl）：',
    `cuaAutoApproveProbes: ${config.cuaAutoApproveProbes === true ? 'true' : 'false'}`,
  ];
  writeFileSync(file, lines.join('\n') + '\n');
  return file;
}

/** 连通性实测结果表读写（绿点只认它，不认 --version 探针）。 */
export function readHealth(stateDir) {
  return readJson(join(stateDir, 'health.json'), {});
}

/**
 * 落盘一次连通性实测结果（设置页「测试」/「测试全部」调完即记）。
 * @param {string} stateDir - 状态目录。
 * @param {object[]} results - testConnectivity 结果（含 id/ok/ms/answer/error）。
 * @returns {object} 全量表。
 */
export function recordTestResults(stateDir, results) {
  const health = readHealth(stateDir);
  const at = new Date().toISOString();
  for (const r of results ?? []) {
    if (!r || typeof r.id !== 'string') continue;
    health[r.id] = {
      ok: r.ok === true,
      ms: Number(r.ms) || 0,
      answer: typeof r.answer === 'string' ? r.answer.slice(0, 200) : '',
      error: typeof r.error === 'string' ? r.error.slice(0, 400) : '',
      raw: typeof r.raw === 'string' ? r.raw.slice(0, 8192) : '',
      at,
    };
  }
  writeJson(join(stateDir, 'health.json'), health);
  return health;
}

/**
 * 删一条实测记录（增/删探机时清掉该 id 的旧账：重加回来不复活上次的红/绿）。
 * @param {string} stateDir - 状态目录。
 * @param {string} id - 探机 id。
 */
export function dropHealth(stateDir, id) {
  const health = readHealth(stateDir);
  if (health[id] === undefined) return health;
  delete health[id];
  writeJson(join(stateDir, 'health.json'), health);
  return health;
}
/**
 * 收割探机递话队列（warp_steer 落盘 steer.json）：
 * 读空文件并返回消息数组——只写不读的队列等于丢话，所以必须有人真正消费。
 * 每行 JSON `{at, message}`；非 JSON 行原样当文案（写入方升级/损坏都不吞话）。
 * 读后立即清空：清空失败也照常返回，下一轮重复读到可接受（重复优于丢话）。
 * @param {string} file - steer.json 绝对路径。
 * @returns {string[]} 递话文案（空数组 = 无递话）。
 */
export function drainSteerQueue(file) {
  const { readFileSync, writeFileSync } = process.getBuiltinModule('node:fs');
  let text = '';
  try {
    text = readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  if (!text.trim()) return [];
  try {
    writeFileSync(file, '', 'utf8');
  } catch {
    // 清空失败继续递；下一轮会重复读到。
  }
  const out = [];
  for (const line of text.split('\n')) {
    const t = line.trim();
    if (!t) continue;
    try {
      const msg = String(JSON.parse(t)?.message ?? '').trim();
      if (msg) out.push(msg);
    } catch {
      out.push(t);
    }
  }
  return out;
}

/**
 * 某探机的代理 env（仅供本插件调用 CLI 子进程用不是 DSH 的代理）。
 * - 未配 proxyUrl → {}（不动跟随进程继承）。
 * - 该探机开关 === true → 注入 proxyUrl 六件套。
 * - 其余（false / 无条目）→ 主动剥掉继承来的六件套（显式直连）：只有手动打开才走代理。
 * @param {object} config - 合并后配置 {proxyUrl, proxyWorkers}。
 * @param {string} workerId - 探机 id。
 * @returns {object} 要合并进子进程 env 的键值。
 */
export function proxyEnvForConfig(config, workerId) {
  const url = String(config?.proxyUrl ?? '').trim();
  if (!url) return {};
  if ((config?.proxyWorkers ?? {})[workerId] !== true) {
    return {
      http_proxy: '', https_proxy: '', all_proxy: '', no_proxy: '',
      HTTP_PROXY: '', HTTPS_PROXY: '', ALL_PROXY: '', NO_PROXY: '',
    };
  }
  return {
    http_proxy: url, https_proxy: url, all_proxy: url, no_proxy: 'localhost,127.0.0.1',
    HTTP_PROXY: url, HTTPS_PROXY: url, ALL_PROXY: url, NO_PROXY: 'localhost,127.0.0.1',
  };
}

/** 会话映射表读写。 */
export function readSessions(stateDir) {
  return readJson(join(stateDir, 'sessions.json'), {});
}

export function writeSessions(stateDir, sessions) {
  writeJson(join(stateDir, 'sessions.json'), sessions);
}

/** 会话级多路复审开关：{ "session:<id>": true|false }；缺省 = 跟随设置项。 */
export function readReviewSessions(stateDir) {
  return readJson(join(stateDir, 'review-sessions.json'), {});
}

export function setReviewSession(stateDir, key, enabled) {
  const map = readReviewSessions(stateDir);
  map[key] = enabled === true;
  writeJson(join(stateDir, 'review-sessions.json'), map);
  return map;
}

/** 会话级运输开关：{ "<sessionKey>": { on, provider, model, effort, previous } }（右栏手动开关）。 */
export function readTransportSessions(stateDir) {
  return readJson(join(stateDir, 'transport-sessions.json'), {});
}

export function writeTransportSessions(stateDir, map) {
  writeJson(join(stateDir, 'transport-sessions.json'), map);
}

/** 卡拉·保留（相位模式）的探机共享进度：{ "<sessionKey>": [{probe, at, text}] }。 */
const PROGRESS_CAP = 12;
const PROGRESS_TEXT_CAP = 400;

export function readProgress(stateDir) {
  return readJson(join(stateDir, 'progress.json'), {});
}

/**
 * 追加一条探机进度（相位模式 · 卡拉保留）。
 * @param {string} stateDir - 状态目录。
 * @param {string} key - 会话键（sessionKeyOf）。
 * @param {{probe: string, text: string}} entry - 探机与产出摘要。
 * @returns {object[]} 该会话当前的进度列表（截断后）。
 */
export function appendProgress(stateDir, key, entry) {
  const map = readProgress(stateDir);
  const list = Array.isArray(map[key]) ? map[key] : [];
  list.push({
    probe: String(entry?.probe ?? ''),
    at: new Date().toISOString(),
    text: String(entry?.text ?? '').replace(/\s+/g, ' ').trim().slice(0, PROGRESS_TEXT_CAP),
  });
  map[key] = list.slice(-PROGRESS_CAP);
  writeJson(join(stateDir, 'progress.json'), map);
  return map[key];
}

/**
 * 给探机的共享进度前言（相位模式 · 卡拉保留）：只列其它探机的进展，不重复自己的记忆。
 * @param {string} stateDir - 状态目录。
 * @param {string} key - 会话键。
 * @param {string} selfProbe - 本次要派的探机 id（排除它自己的旧条目）。
 * @param {number} [max] - 最多列几条（缺省 6，取最近的）。
 * @returns {string} 空串 = 没有可共享的进度。
 */
export function progressPreamble(stateDir, key, selfProbe, max = 6) {
  const list = readProgress(stateDir)[key];
  if (!Array.isArray(list) || list.length === 0) return '';
  const others = list.filter((e) => e && e.probe && e.probe !== selfProbe).slice(-max);
  if (others.length === 0) return '';
  return [
    '【卡拉·保留】同会话其它探机的进度（供参考，别重复劳动）：',
    ...others.map((e) => `- ${e.probe}: ${e.text}`),
    '',
  ].join('\n');
}
