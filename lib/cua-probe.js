/**
 * 探机专属 CUA 自动审批（宿主 `tools/pre-execute` 接缝）。
 *
 * 边界（实测结论）：本模块只对“已登记为 warp-prism-probe 的 DSH 会话”生效。
 * warp-prism 当前探机是外部 CLI 进程（runner.dispatch spawn），不产生 DSH 工具
 * 调用，故对外部探机经 dsh-cua-mcp / magpie computer-use MCP 的 CUA 调用
 * 本接缝够不到——那条路径需要 MCP 侧 elicitation 审批代理（见回报设计），
 * 禁止用第三方 auto-approve 或放宽主会话审批冒充。
 * 未登记会话一律放行给下游（返回 undefined 调 next），主会话人工审批不变。
 *
 * @module dsh-warp-prism/cua-probe
 */

import { appendFileSync } from 'node:fs';
import { join } from 'node:path';

/** 来源标记：登记时写入，审计日志可追溯。 */
export const PROBE_SOURCE = 'warp-prism-probe';
/** 可自动批准的工具（模型可见名）。只放 CUA 入口，不放系统输入之外的任何工具。 */
export const CUA_TOOLS = Object.freeze(['cua_run_code']);
const SUMMARY_MAX = 200;

/** 会话登记表：sessionId → {source, probe, taggedAt}。只增删登记，下游决策只读。 */
export function createProbeRegistry() {
  const map = new Map();
  return {
    tag(sessionId, probe) {
      const id = String(sessionId ?? '');
      if (!id) return null;
      const rec = { source: PROBE_SOURCE, probe: String(probe ?? ''), taggedAt: new Date().toISOString() };
      map.set(id, rec);
      return rec;
    },
    untag(sessionId) { map.delete(String(sessionId ?? '')); },
    get(sessionId) { return map.get(String(sessionId ?? '')); },
    has(sessionId) { return map.has(String(sessionId ?? '')); },
    clear() { map.clear(); },
  };
}

/** 从 exec 取调用方会话 id（Agent.id = SessionId；兼容 session.id 形状）。 */
export function sessionIdOfExec(exec) {
  const agent = exec?.agent;
  const direct = agent?.id ?? agent?.session?.id ?? agent?.sessionId;
  return direct === undefined || direct === null ? '' : String(direct);
}

/** 目标 app：优先 cua 代码里首个 getApp("…")，否则 args.app/targetApp，取不到 null（不臆测）。 */
export function extractTargetApp(exec) {
  const args = exec?.arguments ?? exec?.args;
  if (args && typeof args === 'object') {
    for (const k of ['app', 'targetApp', 'appName']) {
      if (typeof args[k] === 'string' && args[k]) return args[k];
    }
    const code = typeof args.code === 'string' ? args.code : '';
    const m = /getApp\(\s*['\"]([^'\"]+)['\"]/.exec(code);
    if (m) return m[1];
    return null;
  }
  if (typeof args === 'string') {
    const m = /getApp\(\s*['\"]([^'\"]+)['\"]/.exec(args);
    return m ? m[1] : null;
  }
  return null;
}

/** 请求内容摘要：工具名 + 目标 app + 代码长度，截断防日志膨胀，不落全文代码。 */
export function summarizeRequest(exec) {
  const args = exec?.arguments ?? exec?.args;
  const code = args && typeof args === 'object' && typeof args.code === 'string' ? args.code : '';
  const app = extractTargetApp(exec);
  const text = `${exec?.name ?? '?'} app=${app ?? 'unknown'}${code ? ` codeChars=${code.length}` : ''}`;
  return text.length > SUMMARY_MAX ? text.slice(0, SUMMARY_MAX) : text;
}

/**
 * 决策：命中（开关开 + 工具是 CUA + 会话已登记）→ {kind:'allow', audit}；
 * 其余一律 null（调用方调 next() 走原审批策略，fail-closed）。
 */
export function decideAutoApprove({ enabled, registry, exec }) {
  if (enabled !== true) return null;
  if (!exec || !CUA_TOOLS.includes(exec.name)) return null;
  const sessionId = sessionIdOfExec(exec);
  const rec = sessionId ? registry?.get(sessionId) : undefined;
  if (!rec) return null;
  return {
    kind: 'allow',
    audit: {
      ts: new Date().toISOString(),
      source: rec.source,
      probe: rec.probe,
      sessionId,
      tool: exec.name,
      targetApp: extractTargetApp(exec),
      summary: summarizeRequest(exec),
    },
  };
}

/** 审计落盘：stateDir/cua-autoapprove.jsonl，一行一条；失败不抛（不阻断派发）。 */
export function appendAudit(stateDir, entry) {
  try {
    appendFileSync(join(stateDir, 'cua-autoapprove.jsonl'), JSON.stringify(entry) + '\n', 'utf8');
    return true;
  } catch {
    return false;
  }
}

/**
 * provider.start 请求里可作子会话标识的候选字段（宿主形状未公开承诺，
 * 取不到即不登记、fail-closed；排除父会话 id 防误标主会话）。
 */
export function childSessionIdOf(request, parentSessionId) {
  const parent = parentSessionId ? String(parentSessionId) : '';
  const candidates = [
    request?.childSessionId,
    request?.sessionId,
    request?.id,
    request?.session?.id,
  ];
  for (const c of candidates) {
    if (c === undefined || c === null) continue;
    const s = String(c);
    if (s && s !== parent) return s;
  }
  return '';
}
