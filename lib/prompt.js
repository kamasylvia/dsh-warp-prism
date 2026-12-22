/**
 * Warp Prism 的 persona + 会话模式叠加（bundle 行 warp-prism-prompt；persona
 * 经 agent.ctx 按会话覆盖，不全局注册）。
 *
 * - 模式三态（设置页定缺省，右栏按会话覆盖，记录在 transport-sessions.json）：
 *   off 不注入 persona；phasing 注入相位 persona；transport 注入运输 persona 并把工具
 *   restrict 到只剩转交工具、切到运输自己的模型/思考强度（关掉时只解锁、保留上次设置）。
 * - subagent 子会话（header.origin === 'subagent'）不碰：它们是父会话派出来直接干活的。
 *
 * @module dsh-warp-prism/prompt
 */

import { readConfig, readTransportSessions, resolveStateDir, writeTransportSessions } from './store.js';
import { catalogEffortLookup, modelCatalogOf, newTransportRecord, normalizeTransportRecord, resolveTransportSelection, sameSelection } from './transport.js';
import { debug } from './debug.js';

/** 折跃下运输会话可见的全部工具（交接系 + 提问；存在才留）。 */
const RELAY_TOOL_ALLOWLIST = Object.freeze([
  'warp_probe',
  'ask_user_question',
]);

/** preset 备注名（systemPrompt 段）：off 回 null（不注入）；相位与运输共用「探机优先」，只有 DSH 能不能下手不同。 */
function personaTextOf(mode) {
  if (mode === 'off') return null;
  const common = 'DSH 端模型建议用免费/本地/快速/小/便宜模型，思考强度越低越好（最好 off）——重活由探机承担。';
  if (mode !== 'transport') {
    return [
      '你是 DSH 折跃门（相位模式）：一切能交给探机的活都交给本地 CLI 探机（Probe）。',
      '探机是带完整上下文与全工具集的完整 agent，不是子代理——写代码、跑命令、读文件、查资料都能干，优先全都派给它；查历史也派转交任务。',
      `你自己保留工具，只有「只能用 DSH 干的活」才出手（例如操作 DSH 专属面板/服务）；其余一律交给探机，不因为手里有工具就替它干活。`,
      `多路复审默认关；设置页或本会话开关打开后，本轮只要派发过 warp_probe 就必须调用 warp_probe_review 闭环，否则轮次会被硬门禁拦住。${common}`,
    ].join('\n');
  }
  return [
    '你是 DSH 折跃门（运输模式）：用户的活折跃给本地 CLI 探机（Probe：跑任务的命令行助手），DSH 只做映射与搬运。',
    `收到用户消息直接用 warp_probe 把原话转交，不自己干活；查历史也派转交任务。${common}`,
  ].join('\n');
}

/** Reserved PTC transport name: restrict() throws when named. */
const RUN_CODE_NAME = 'run_code';

/**
 * 运输会话只留转交工具。restrict({ allow }) 自己校验继承工具并拒绝未知名字：
 * 整套不行就降级为逐个候选（如没有 ask_user_question 时只留 warp_probe）。
 * @returns restrict 的 disposer；全部候选都不可用时 undefined。
 */
export function restrictToRelay(scopedTools, logger) {
  const candidates = RELAY_TOOL_ALLOWLIST.filter((name) => name !== RUN_CODE_NAME);
  let lastError;
  for (const allow of [candidates, ...candidates.map((name) => [name])]) {
    try {
      return scopedTools.restrict({ allow });
    } catch (error) {
      lastError = error;
    }
  }
  logger?.warn?.(`warp-prism-prompt: restrict 失败: ${String(lastError?.message ?? lastError)}`);
  return undefined;
}

function safeDispose(dispose) {
  if (typeof dispose !== 'function') return;
  try {
    dispose();
  } catch {
    // 会话 teardown 时 scope 已展开，忽略。
  }
}

function loggerOf(ctx) {
  const source = ctx?.logger;
  return {
    warn: (message) => {
      try {
        source?.warn?.(message);
      } catch {
        // 日志永不打断同步。
      }
    },
  };
}

const sessionKeyOfAgent = (agent) => `session:${String(agent?.session?.id ?? '')}`;

/** subagent 子会话：父会话派出来直接干活的，不套 persona 也不锁工具（否则会递归转交）。 */
const isChildAgent = (agent) => agent?.session?.header?.origin === 'subagent';

let transportSyncHandler = null;

/**
 * http 路由用：对某会话立即套用运输状态并回报结果（写记录后调用）。
 * @param {string} sessionId - DSH 会话 id。
 * @returns {Promise<object>} { live, transport, locked, model }；prompt 层未就绪时 live:false 并说明。
 */
export function syncTransportNow(sessionId) {
  if (transportSyncHandler === null) return Promise.resolve({ live: false, reason: 'prompt layer not ready' });
  return transportSyncHandler(String(sessionId));
}

/**
 * 行插件不声明顶层注入：persona 不全局注册（会与其它 persona 插件撞
 * `deployment:persona-prefix`），按会话经 agent.ctx 覆盖；不区分 preset。
 */
export function apply(ctx, config = {}) {
  const relayPersonaEnabled = config.relayPersona ?? true;
  const logger = loggerOf(ctx);
  const stateDir = resolveStateDir('');
  debug('prompt.apply', { relayPersonaEnabled });

  ctx.inject(['tools', 'agents', 'llm'], (shadowCtx) => {
    const tracked = new Map();
    let disposed = false;
    let syncing = 0;
    let queue = Promise.resolve();

    const enqueue = (task) => {
      const run = queue.then(() => {
        if (disposed) return undefined;
        return task();
      });
      queue = run.catch(() => undefined);
      return run;
    };

    // 模型目录只用来取「指定了模型、没指定档位」时的默认思考强度；60s 缓存。
    let catalogAt = 0;
    let catalogPromise = null;
    const effortOf = () => {
      if (catalogPromise === null || Date.now() - catalogAt > 60_000) {
        catalogAt = Date.now();
        catalogPromise = modelCatalogOf(shadowCtx.llm).catch(() => ({ groups: [], failures: [] }));
      }
      return catalogPromise.then(catalogEffortLookup);
    };

    const saveRecord = (key, record) => {
      const map = readTransportSessions(stateDir);
      if (record === null) delete map[key];
      else map[key] = record;
      writeTransportSessions(stateDir, map);
    };

    const detachAgent = (agent) => {
      const entry = tracked.get(agent);
      if (entry === undefined) return;
      tracked.delete(agent);
      safeDispose(entry.restriction);
      safeDispose(entry.persona);
    };

    // 运输会话只留转交工具；其余会话不锁。
    const applyRestriction = (agent, entry, transport) => {
      safeDispose(entry.restriction);
      entry.restriction = undefined;
      if (!transport) return;
      entry.restriction = restrictToRelay(agent.ctx.tools, logger);
    };

    const ensurePersona = (agent, entry, mode) => {
      const text = personaTextOf(mode);
      if (!relayPersonaEnabled || text === null) {
        // 关：撤掉已注入的相位/运输 persona，本会话当普通会话。
        safeDispose(entry.persona);
        entry.persona = undefined;
        entry.personaText = undefined;
        return;
      }
      if (entry.personaUnsupported) return;
      // 文案相同就不重建。
      if (entry.persona !== undefined && entry.personaText === text) return;
      if (entry.personaText !== text) {
        safeDispose(entry.persona);
        entry.persona = undefined;
      }
      const sysPrompt = agent.ctx?.systemPrompt;
      if (!sysPrompt || typeof sysPrompt.section !== 'function') {
        entry.personaUnsupported = true;
        debug('prompt.persona-skipped', { reason: 'no agent.ctx.systemPrompt' });
        logger.warn('warp-prism-prompt: agent.ctx 无 systemPrompt，persona 未注入');
        return;
      }
      let order;
      try {
        order = sysPrompt.getSectionOrder('DEPLOYMENT_PERSONA_PREFIX');
      } catch {
        order = undefined;
      }
      try {
        entry.persona = sysPrompt.section({
          name: 'deployment:persona-prefix',
          ...(order === undefined ? {} : { order }),
          text,
          interpolate: false,
        });
        entry.personaText = text;
      } catch (error) {
        entry.persona = undefined;
        logger.warn(`warp-prism-prompt: persona 注册失败: ${String(error?.message ?? error)}`);
      }
    };

    /**
     * 运输的独立模型/思考强度：transport → 切到运输选择（首次切换前把会话自有选择落盘到 previous）；
     * 离开 transport（切到 phasing/off）→ 只保留运输期间的设置。走 agent.model.select 而不是
     * 官方 selectModel 路由：后者会顺手把这次选择存成账号默认模型。
     * @returns {Promise<object|null>} 给路由的结果；记录不存在回 null。
     */
    const syncTransportModel = async (agent, entry, key, record) => {
      if (record === null) {
        entry.transportSig = undefined;
        entry.prevMode = undefined;
        return null;
      }
      const prevMode = entry.prevMode;
      entry.prevMode = record.mode;
      const current = agent.model?.current?.() ?? null;
      if (record.mode !== 'transport') {
        entry.transportSig = undefined;
        // 只有从 transport 切走才做「保留」：首次同步就落到 phasing/off 的会话不碰模型。
        if (prevMode !== 'transport') return { kept: false };
        // 离开运输只解锁工具：保留运输期间用户选的模型/思考强度（不再恢复开启前的 previous）。
        // 全「跟会话」时 resolveTransportSelection 返回 null，会话当前模型原样不动。
        // current 为 null（会话还没记录过模型选择）也要 select：kept 是用户明确设置的运输选择。
        const kept = resolveTransportSelection(record, current ?? record.previous, await effortOf());
        debug('prompt.transport.keep', { key, kept, current });
        if (kept && (current === null || !sameSelection(current, kept))) {
          agent.model.select(kept);
          return { kept: true, selection: kept };
        }
        return { kept: false };
      }
      const sig = JSON.stringify([record.provider, record.model, record.effort]);
      if (entry.transportSig === sig) return null;
      entry.transportSig = sig;
      // current 为 null 时只要运输选择本身能解析（指定了模型）就要切换；previous 只在有当前选择时落盘。
      if (current !== null && record.previous === null) {
        record = { ...record, previous: { provider: current.provider, model: current.model, ...(current.reasoningEffort === undefined ? {} : { reasoningEffort: current.reasoningEffort }) } };
        saveRecord(key, record);
      }
      const target = resolveTransportSelection(record, current ?? record.previous, await effortOf());
      if (target === null || (current !== null && sameSelection(current, target))) return { switched: false, selection: target };
      try {
        await shadowCtx.llm.resolveCallConfig(target);
      } catch (error) {
        return { switched: false, selection: target, error: `运输模型不可用：${String(error?.message ?? error)}` };
      }
      agent.model.select(target);
      debug('prompt.transport.model', { key, selection: target });
      return { switched: true, selection: target };
    };

    const syncAgents = async (agents) => {
      if (disposed) return [];
      syncing++;
      try {
        const map = readTransportSessions(stateDir);
        const results = [];
        for (const agent of agents) {
          if (disposed) break;
          if (isChildAgent(agent)) {
            detachAgent(agent);
            continue;
          }
          let entry = tracked.get(agent);
          if (entry === undefined) {
            entry = { restriction: undefined, persona: undefined, transportSig: undefined, cleanupRegistered: false };
            tracked.set(agent, entry);
          }
          if (!entry.cleanupRegistered) {
            entry.cleanupRegistered = true;
            try {
              agent.ctx.effect(() => () => {
                tracked.delete(agent);
              }, 'warp-prism-prompt.agent-cleanup');
            } catch {
              detachAgent(agent);
              continue;
            }
          }
          const key = sessionKeyOfAgent(agent);
          const stored = map[key];
          let record = stored === undefined ? null : normalizeTransportRecord(stored);
          if (record === null) {
            // 新会话首次同步：按设置页缺省模式与运输模型缺省落盘一份记录（之后右栏可单独改）。
            let defaults;
            try {
              defaults = readConfig(stateDir);
            } catch {
              defaults = { mode: 'phasing', transport: { provider: '', model: '', effort: '' } };
            }
            record = newTransportRecord(defaults.transport, defaults.mode ?? 'phasing');
            saveRecord(key, record);
          }
          const mode = record.mode;
          const transport = mode === 'transport';
          applyRestriction(agent, entry, transport);
          ensurePersona(agent, entry, mode);
          const model = await syncTransportModel(agent, entry, key, record);
          results.push({ key, mode, transport, locked: transport ? entry.restriction !== undefined : null, model });
        }
        return results;
      } finally {
        syncing--;
      }
    };

    shadowCtx.on('agent/created', async ({ agent }) => {
      await enqueue(() => syncAgents([agent]));
    });

    // 预设切换会重组工具：对该会话重算 persona 与锁。
    shadowCtx.on('session/event', (session, event) => {
      if (disposed || event?.type !== 'agent-preset/selected') return;
      let agent;
      try {
        agent = shadowCtx.agents.get(session.id);
      } catch {
        return;
      }
      if (agent === undefined) return;
      void enqueue(() => syncAgents([agent])).catch((error) => {
        shadowCtx.logger.warn(`warp-prism-prompt: 预设切换同步失败: ${String(error?.message ?? error)}`);
      });
    });

    let changeScheduled = false;
    shadowCtx.on('tools/change', () => {
      if (disposed || syncing > 0 || tracked.size === 0 || changeScheduled) return;
      changeScheduled = true;
      queueMicrotask(() => {
        changeScheduled = false;
        if (disposed || tracked.size === 0) return;
        void enqueue(() => syncAgents([...tracked.keys()])).catch((error) => {
          shadowCtx.logger.warn(`warp-prism-prompt: tools/change 同步失败: ${String(error?.message ?? error)}`);
        });
      });
    });

    shadowCtx.on('agent/disposed', ({ agent }) => {
      syncing++;
      try {
        detachAgent(agent);
      } finally {
        syncing--;
      }
    });

    const handler = (sessionId) => enqueue(async () => {
      let agent;
      try {
        agent = shadowCtx.agents.get(sessionId);
      } catch {
        agent = undefined;
      }
      if (agent === undefined) return { live: false, reason: 'session agent not live' };
      const [result] = await syncAgents([agent]);
      // subagent 子会话不归本插件管：如实回报「未套用」。
      return result === undefined
        ? { live: true, mode: 'off', transport: false, locked: null, model: null, skipped: 'subagent' }
        : { live: true, ...result };
    });
    transportSyncHandler = handler;

    shadowCtx.effect(() => () => {
      disposed = true;
      if (transportSyncHandler === handler) transportSyncHandler = null;
      syncing++;
      try {
        for (const agent of [...tracked.keys()]) detachAgent(agent);
      } finally {
        syncing--;
      }
    }, 'warp-prism-prompt.shadow-cleanup');

    // 启动时已存在的会话（之后由 agent/created 逐个跟进）。
    queueMicrotask(() => {
      if (disposed) return;
      let live = [];
      try {
        live = shadowCtx.agents.list();
      } catch {
        return;
      }
      if (live.length === 0) return;
      void enqueue(() => syncAgents(live)).catch((error) => {
        shadowCtx.logger.warn(`warp-prism-prompt: 存量会话附加失败: ${String(error?.message ?? error)}`);
      });
    });
  });
}
