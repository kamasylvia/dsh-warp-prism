/**
 * 会话模式（纯逻辑）：运输纯逻辑 + 三态模式。
 * 模式三态：off（普通会话，不注入折跃 persona）| phasing（默认：保留工具，把能交给探机的活交给探机）|
 * transport（锁工具到只剩转交，并走独立模型/思考强度）。
 *
 * @module dsh-warp-prism/transport
 */

/** 合法会话模式。 */
export const MODES = Object.freeze(['off', 'phasing', 'transport']);

/** 模式值归一：老值 relay → transport、orchestrator/tower → phasing；非法回 undefined。 */
export function normalizeModeValue(value) {
  const text = String(value ?? '');
  if (MODES.includes(text)) return text;
  if (text === 'relay') return 'transport';
  if (text === 'orchestrator' || text === 'tower') return 'phasing';
  return undefined;
}

const CHOICE_FIELDS = Object.freeze(['provider', 'model', 'effort']);

/**
 * 把运输模型三元组规整为字符串（缺项 = 空串 = 跟会话）。
 * @param {object} [input] - 目录/入参/配置里的 transport 对象。
 * @param {string} [where] - 报错前缀。
 * @returns {{provider: string, model: string, effort: string}}
 */
export function normalizeTransportChoice(input, where = 'transport') {
  const source = input === null || typeof input !== 'object' || Array.isArray(input) ? {} : input;
  const out = {};
  for (const field of CHOICE_FIELDS) {
    const value = source[field];
    if (value === undefined || value === null) {
      out[field] = '';
      continue;
    }
    if (typeof value !== 'string') throw new Error(`${where}.${field} 须为字符串`);
    out[field] = value.trim();
  }
  return out;
}

/** 新建会话记录：模式缺省由调用方传入（设置页缺省或用户刚选的），模型三元组拷贝设置页缺省。 */
export function newTransportRecord(defaults, mode = 'transport') {
  return { mode: normalizeModeValue(mode) ?? 'transport', ...normalizeTransportChoice(defaults), previous: null };
}

/** 只保留记录的可信字段（读盘/入参都可能缺项或带脏字段）。老记录的 on:true → transport、on:false → phasing。 */
export function normalizeTransportRecord(input) {
  const source = input === null || typeof input !== 'object' || Array.isArray(input) ? {} : input;
  const previous = source.previous;
  const own = previous !== null && typeof previous === 'object'
    && typeof previous.provider === 'string' && typeof previous.model === 'string' ? previous : null;
  return {
    mode: normalizeModeValue(source.mode) ?? (source.on === true ? 'transport' : 'phasing'),
    ...normalizeTransportChoice(source),
    previous: own === null ? null : { provider: own.provider, model: own.model, ...(own.reasoningEffort ? { reasoningEffort: String(own.reasoningEffort) } : {}) },
  };
}

/** 两个模型选择是否同一档（provider + model + 思考强度）。 */
export function sameSelection(a, b) {
  if (!a || !b) return false;
  return a.provider === b.provider && a.model === b.model && (a.reasoningEffort ?? '') === (b.reasoningEffort ?? '');
}

/**
 * 运输会话应使用的模型选择。
 * 模型跟会话时沿用 base 的 provider/model；思考强度未指定时，指定了模型就用目录里该模型的默认档，
 * 否则沿用 base 的档位。
 * @param {object} record - 会话运输记录（on 时）。
 * @param {object|null} base - 会话自有的模型选择（previous，没有则取当前）。
 * @param {(provider: string, model: string) => string|undefined} [defaultEffortOf] - 目录里的默认思考强度。
 * @returns {{provider: string, model: string, reasoningEffort?: string}|null} null = 无需切换。
 */
export function resolveTransportSelection(record, base, defaultEffortOf) {
  // 全部跟会话 = 没有任何覆盖，无需切换。
  if (record.provider === '' && record.model === '' && record.effort === '') return null;
  const ownModel = record.provider !== '' && record.model !== '';
  const provider = ownModel ? record.provider : base?.provider;
  const model = ownModel ? record.model : base?.model;
  if (!provider || !model) return null;
  const effort = record.effort || (ownModel ? defaultEffortOf?.(provider, model) : base?.reasoningEffort);
  return { provider, model, ...(effort ? { reasoningEffort: effort } : {}) };
}

/**
 * DSH 模型目录，与官方模型选择器同源（provider → models → 思考强度档位）。
 * @param {object} llm - ctx.llm（listProviders / listModels / resolveModelInfo）。
 * @returns {Promise<{groups: Array, failures: Array}>} 加载失败的 provider 单列，不影响其余。
 */
export async function modelCatalogOf(llm) {
  if (llm === undefined || llm === null) throw new Error('llm 服务不可用');
  const groups = [];
  const failures = [];
  // 结果按 provider 原序落位（Promise.all 完成顺序不定，目录顺序要稳定）。
  const settled = await Promise.all(llm.listProviders().map(async (provider) => {
    try {
      const models = [];
      for (const model of await llm.listModels(provider.id)) {
        let reasoning;
        try {
          reasoning = (await llm.resolveModelInfo(provider.id, model.id)).reasoning;
        } catch {
          reasoning = undefined;
        }
        models.push({
          id: model.id,
          name: model.name,
          ...(reasoning === undefined ? {} : {
            reasoning: {
              efforts: (reasoning.efforts ?? []).map((effort) => ({ id: effort.id, name: effort.name })),
              ...(reasoning.defaultEffort ? { defaultEffort: reasoning.defaultEffort } : {}),
            },
          }),
        });
      }
      return { kind: 'group', group: models.length > 0 ? { id: provider.id, name: provider.name, models } : undefined };
    } catch (error) {
      return { kind: 'failure', failure: { id: provider.id, name: provider.name, message: String(error?.message ?? error) } };
    }
  }));
  for (const item of settled) {
    if (item.kind === 'group') { if (item.group !== undefined) groups.push(item.group); } else failures.push(item.failure);
  }
  return { groups, failures };
}

/** 目录里某模型的默认思考强度；找不到回 undefined。 */
export function catalogEffortLookup(catalog) {
  return (provider, model) => catalog?.groups?.find((group) => group.id === provider)
    ?.models?.find((row) => row.id === model)?.reasoning?.defaultEffort;
}
