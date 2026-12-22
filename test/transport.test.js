/**
 * 会话级运输的纯逻辑：独立模型/思考强度解析、记录规整、模型目录构建。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  catalogEffortLookup,
  modelCatalogOf,
  newTransportRecord,
  normalizeTransportChoice,
  normalizeTransportRecord,
  resolveTransportSelection,
  sameSelection,
} from '../lib/transport.js';
import { readTransportSessions, writeTransportSessions } from '../lib/store.js';

const own = { provider: 'deepseek', model: 'v4', reasoningEffort: 'high' };
const defaultEffortOf = catalogEffortLookup({
  groups: [{ id: 'local', name: 'Local', models: [{ id: 'q4', reasoning: { efforts: [{ id: 'off', name: 'Off' }, { id: 'low', name: 'Low' }], defaultEffort: 'low' } }] }],
});

describe('resolveTransportSelection', () => {
  it('全部跟会话 → 不切换', () => {
    assert.equal(resolveTransportSelection(newTransportRecord({}), own, defaultEffortOf), null);
  });
  it('指定模型、没指定档位 → 用目录里该模型的默认档', () => {
    assert.deepEqual(
      resolveTransportSelection(newTransportRecord({ provider: 'local', model: 'q4' }), own, defaultEffortOf),
      { provider: 'local', model: 'q4', reasoningEffort: 'low' },
    );
  });
  it('指定模型和档位 → 原样', () => {
    assert.deepEqual(
      resolveTransportSelection(newTransportRecord({ provider: 'local', model: 'q4', effort: 'off' }), own, defaultEffortOf),
      { provider: 'local', model: 'q4', reasoningEffort: 'off' },
    );
  });
  it('模型跟会话、只改档位 → 沿用会话模型', () => {
    assert.deepEqual(
      resolveTransportSelection(newTransportRecord({ effort: 'off' }), own, defaultEffortOf),
      { provider: 'deepseek', model: 'v4', reasoningEffort: 'off' },
    );
  });
  it('会话自己也没有模型选择 → 不切换', () => {
    assert.equal(resolveTransportSelection(newTransportRecord({}), null, defaultEffortOf), null);
  });
});

describe('运输记录', () => {
  it('新开启的会话从设置页缺省拷贝一份（各会话之后独立）', () => {
    assert.deepEqual(
      newTransportRecord({ provider: 'local', model: 'q4', effort: ' low ' }),
      { mode: 'transport', provider: 'local', model: 'q4', effort: 'low', previous: null },
    );
    assert.equal(newTransportRecord({}, 'off').mode, 'off');
    assert.equal(newTransportRecord({}, 'bogus').mode, 'transport', '非法模式回默认 transport');
  });
  it('读盘记录只留可信字段；previous 形状不对即丢；老 on 记录派生模式', () => {
    assert.deepEqual(
      normalizeTransportRecord({ on: true, provider: 'p', model: 'm', junk: 1, previous: { provider: 'a' } }),
      { mode: 'transport', provider: 'p', model: 'm', effort: '', previous: null },
    );
    assert.equal(normalizeTransportRecord({ on: 'yes' }).mode, 'phasing');
    assert.equal(normalizeTransportRecord({ mode: 'off' }).mode, 'off');
    assert.equal(normalizeTransportRecord({ mode: 'bogus', on: true }).mode, 'transport');
  });
  it('非法三元组报错', () => {
    assert.throws(() => normalizeTransportChoice({ provider: 1 }), /provider 须为字符串/);
  });
  it('sameSelection 比 provider + model + 档位', () => {
    assert.equal(sameSelection(own, { ...own }), true);
    assert.equal(sameSelection(own, { ...own, reasoningEffort: 'low' }), false);
    assert.equal(sameSelection(own, null), false);
  });
  it('transport-sessions.json 往返一致', () => {
    const dir = mkdtempSync(join(tmpdir(), 'warp-transport-'));
    assert.deepEqual(readTransportSessions(dir), {});
    writeTransportSessions(dir, { 'session:s1': newTransportRecord({}) });
    assert.deepEqual(readTransportSessions(dir), { 'session:s1': { mode: 'transport', provider: '', model: '', effort: '', previous: null } });
  });
});

describe('模型目录', () => {
  it('provider → models → 思考强度档位，按 provider 原序；单个模型解析失败只是没有档位', async () => {
    const llm = {
      listProviders: () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      listModels: async (id) => (id === 'a' ? [{ id: 'm1', name: 'M1' }, { id: 'm2', name: 'M2' }] : [{ id: 'm3', name: 'M3' }]),
      resolveModelInfo: async (_id, model) => {
        if (model === 'm2') throw new Error('boom');
        return { reasoning: { efforts: [{ id: 'low', name: 'Low', description: 'x' }], defaultEffort: 'low' } };
      },
    };
    const catalog = await modelCatalogOf(llm);
    assert.deepEqual(catalog.groups, [
      {
        id: 'a', name: 'A', models: [
          { id: 'm1', name: 'M1', reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' } },
          { id: 'm2', name: 'M2' },
        ],
      },
      { id: 'b', name: 'B', models: [{ id: 'm3', name: 'M3', reasoning: { efforts: [{ id: 'low', name: 'Low' }], defaultEffort: 'low' } }] },
    ]);
    assert.deepEqual(catalog.failures, []);
    assert.equal(catalogEffortLookup(catalog)('a', 'm1'), 'low');
    assert.equal(catalogEffortLookup(catalog)('a', 'm2'), undefined);
    assert.equal(catalogEffortLookup(catalog)('zzz', 'm1'), undefined);
  });
  it('provider 拉模型失败单列 failures，不影响其余', async () => {
    const llm = {
      listProviders: () => [{ id: 'a', name: 'A' }, { id: 'b', name: 'B' }],
      listModels: async (id) => { if (id === 'a') throw new Error('down'); return []; },
      resolveModelInfo: async () => ({}),
    };
    const catalog = await modelCatalogOf(llm);
    assert.deepEqual(catalog.groups, []);
    assert.equal(catalog.failures.length, 1);
    assert.equal(catalog.failures[0].message, 'down');
    await assert.rejects(modelCatalogOf(undefined), /llm 服务不可用/);
  });
});
