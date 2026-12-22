/**
 * Warp Prism preset 的 persona + 工具 restrict 叠加（preset 行 workers-prompt；persona
 * 经 agent.ctx 按会话覆盖，不全局注册）。
 *
 * - 双模式：transport（运输）restrict 到只剩转交工具；phasing（相位）不限工具，
 *   但 persona 仍要求「能交给探机的活都交给探机」（探机是带完整上下文的 agent，不是子代理）。
 * - 每次同步实时读 config.yml 的 mode：设置页切模式后已开会话下一轮即换。
 * - 折跃棱镜会话双模式全管；PHASING_PERSONA_PRESETS 名单内 preset 仅相位模式管 persona；dsh-omp-mode 子仓不动。
 *
 * @module dsh-warp-prism/prompt
 */

import { DEFAULT_CONFIG, readConfig, resolveStateDir } from './store.js';
import { debug } from './debug.js';

/** preset id（与 cordis.patch.yml 的 preset-warp-prism.config.id 必须一致）。 */
const PRESET_ID = 'warp-prism';

/** 原生 preset 与本机插件 preset：相位模式下也注入相位 persona（运输锁不套用，仍只限折跃棱镜会话）。 */
export const PHASING_PERSONA_PRESETS = Object.freeze(['standard', 'chat', 'cordis', 'ptc', 'claude-code', 'deep-ptc']);

/** 本会话是否吃本插件的人格/锁：折跃棱镜双模式照旧；名单内 preset 仅相位模式（persona）。 */
export function appliesToPreset(composedId, mode) {
  if (composedId === PRESET_ID) return true;
  return mode === 'phasing' && PHASING_PERSONA_PRESETS.includes(composedId);
}

/** 折跃下模型可见的全部工具（交接系 + 提问；存在才留）。 */
const RELAY_TOOL_ALLOWLIST = Object.freeze([
  'warp_probe',
  'ask_user_question',
]);

/** preset 备注名（systemPrompt 段）：两种模式共用「探机优先」，只有 DSH 能不能下手不同。 */
function personaTextOf(mode) {
  const common = 'DSH 端模型建议用免费/本地/快速/小/便宜模型，思考强度越低越好（最好 off）——重活由探机承担。';
  if (mode === 'phasing') {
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

function readConfigSafe() {
  try {
    return readConfig(resolveStateDir(''));
  } catch {
    return { ...DEFAULT_CONFIG };
  }
}

/** Reserved PTC transport name: restrict() throws when named. */
const RUN_CODE_NAME = 'run_code';

/**
 * 运输模式只留转交工具。DSH 0.3 起 tools.definitions() 已移除，restrict({ allow })
 * 自己校验继承工具并拒绝未知名字：整套不行就降级为逐个候选（如没有 ask_user_question 时只留 warp_probe）。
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

function safePreset(shadowCtx, agent) {
  try {
    return shadowCtx.agentPresets.composedPreset(agent.ctx);
  } catch {
    return null;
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

/**
 * 行插件不声明顶层注入：persona 不再全局注册（会与其它 persona 插件撞
 * `deployment:persona-prefix`，且会泄漏到所有 preset），改为 warp-prism preset
 * 会话经 agent.ctx 覆盖（壳报错信息指明的正路；名单内原生/插件 preset 同理仅相位模式）。
 */
export function apply(ctx, config = {}) {
  const relayPersonaEnabled = config.relayPersona ?? true;
  const logger = loggerOf(ctx);
  debug('prompt.apply', { relayPersonaEnabled });

  ctx.inject(['tools', 'agents', 'agentPresets'], (shadowCtx) => {
    try {
      const presetApi = shadowCtx.agentPresets;
      debug('prompt.presets.default', { defaultId: presetApi?.defaultId ?? null });
      const pending = presetApi?.list?.();
      if (pending && typeof pending.then === 'function') {
        pending
          .then((rows) => debug('prompt.presets.list', { rows: rows.map((r) => ({ id: r.id, name: r.name, broken: r.broken ?? null })) }))
          .catch((error) => debug('prompt.presets.error', { error: String(error?.message ?? error) }));
      }
    } catch (error) {
      debug('prompt.presets.error', { error: String(error?.message ?? error) });
    }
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

    const withPresetKey = async (fn) => {
      const lease = await shadowCtx.agentPresets.acquireScope(PRESET_ID);
      try {
        if (disposed) return undefined;
        return await fn(lease.key);
      } finally {
        await lease[Symbol.asyncDispose]();
      }
    };

    const detachAgent = (agent) => {
      const entry = tracked.get(agent);
      if (entry === undefined) return;
      tracked.delete(agent);
      safeDispose(entry.restriction);
      entry.restriction = undefined;
      safeDispose(entry.persona);
      entry.persona = undefined;
    };

    // 思考强度不碰：用户自己选（2026-12-02 删锁 low 逻辑）。

    const readMode = () => readConfigSafe().mode ?? 'transport';

    const applyRestriction = (agent, entry) => {
      safeDispose(entry.restriction);
      entry.restriction = undefined;
      // 相位模式解锁工具；运输模式只留转交工具。
      if (readMode() !== 'transport') return;
      entry.restriction = restrictToRelay(agent.ctx.tools, logger);
    };

    const ensurePersona = (agent, entry) => {
      if (!relayPersonaEnabled || entry.personaUnsupported) return;
      const text = personaTextOf(readMode());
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

    const syncAgentsWithKey = (agents, presetKey) => {
      if (disposed || presetKey === undefined) return;
      syncing++;
      try {
        for (const agent of agents) {
          if (disposed) return;
          if (!appliesToPreset(shadowCtx.agentPresets.composedPreset(agent.ctx), readMode())) {
            detachAgent(agent);
            continue;
          }
          let entry = tracked.get(agent);
          if (entry === undefined) {
            entry = { restriction: undefined, persona: undefined, cleanupRegistered: false };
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
          applyRestriction(agent, entry);
          ensurePersona(agent, entry);
        }
      } finally {
        syncing--;
      }
    };

    shadowCtx.on('agent/created', async ({ agent }) => {
      debug('prompt.agent/created', { preset: safePreset(shadowCtx, agent) });
      await enqueue(() => withPresetKey((key) => syncAgentsWithKey([agent], key)));
    });

    shadowCtx.on('session/event', (session, event) => {
      if (disposed || event?.type !== 'agent-preset/selected') return;
      let agent;
      try {
        agent = shadowCtx.agents.get(session.id);
      } catch {
        return;
      }
      if (agent === undefined) return;
      if (!appliesToPreset(shadowCtx.agentPresets.composedPreset(agent.ctx), readMode())) {
        syncing++;
        try {
          detachAgent(agent);
        } finally {
          syncing--;
        }
        return;
      }
      void enqueue(() => withPresetKey((key) => syncAgentsWithKey([agent], key))).catch((error) => {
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
        syncing++;
        let remaining = [];
        try {
          for (const agent of [...tracked.keys()]) {
            if (!appliesToPreset(shadowCtx.agentPresets.composedPreset(agent.ctx), readMode())) detachAgent(agent);
            else remaining.push(agent);
          }
        } finally {
          syncing--;
        }
        if (remaining.length === 0) return;
        void enqueue(() => withPresetKey((key) => syncAgentsWithKey(remaining, key))).catch((error) => {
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

    shadowCtx.effect(() => () => {
      disposed = true;
      syncing++;
      try {
        for (const agent of [...tracked.keys()]) detachAgent(agent);
      } finally {
        syncing--;
      }
    }, 'warp-prism-prompt.shadow-cleanup');

    // 模式热切：watch config.yml，切 transport/phasing 后就地对活跃会话重算 restrict + persona。
    let reloadTimer;
    try {
      const { watch } = process.getBuiltinModule('node:fs');
      const { join } = process.getBuiltinModule('node:path');
      const file = join(resolveStateDir(''), 'config.yml');
      const watcher = watch(file, { persistent: false }, () => {
        clearTimeout(reloadTimer);
        reloadTimer = setTimeout(() => {
          if (disposed) return;
          // 补扫：运输下未跟踪的原生 preset 会话切到相位时也要纳入（只同步 tracked 会漏）。
          let live = [];
          try {
            live = shadowCtx.agents.list().filter(
              (agent) => appliesToPreset(shadowCtx.agentPresets.composedPreset(agent.ctx), readMode()),
            );
          } catch { /* 扫描失败退化为只同步已跟踪的。 */ }
          const remaining = [...new Set([...tracked.keys(), ...live])];
          if (remaining.length === 0) return;
          void enqueue(() => withPresetKey((key) => syncAgentsWithKey(remaining, key))).catch((error) => {
            shadowCtx.logger.warn(`warp-prism-prompt: 模式热切同步失败: ${String(error?.message ?? error)}`);
          });
        }, 120);
      });
      watcher.unref?.();
      shadowCtx.effect(() => () => {
        clearTimeout(reloadTimer);
        try {
          watcher.close();
        } catch {
          // 已关闭。
        }
      }, 'warp-prism-prompt.config-watch');
    } catch {
      // 无 fs.watch 或文件不存在：模式切换退化为下次会话生效。
    }

    // 启动时已存在的会话（apply 内永不同步 acquireScope）。
    queueMicrotask(() => {
      if (disposed) return;
      let live = [];
      try {
        live = shadowCtx.agents.list().filter(
          (agent) => appliesToPreset(shadowCtx.agentPresets.composedPreset(agent.ctx), readMode()),
        );
      } catch {
        return;
      }
      if (live.length === 0) return;
      void enqueue(() => withPresetKey((key) => syncAgentsWithKey(live, key))).catch((error) => {
        shadowCtx.logger.warn(`warp-prism-prompt: 存量会话附加失败: ${String(error?.message ?? error)}`);
      });
    });
  });
}
