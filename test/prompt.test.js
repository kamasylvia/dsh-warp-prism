/**
 * 运输模式工具收紧：DSH 0.3 的 tools.restrict({ allow }) 自行校验继承工具，
 * 整套候选不行时逐个降级（不能调用已移除的 tools.definitions）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { apply as applyPrompt, restrictToRelay, syncTransportNow } from '../lib/prompt.js';
import { readTransportSessions, writeTransportSessions } from '../lib/store.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

function fakeTools(known) {
  const calls = [];
  return {
    calls,
    restrict(filter) {
      calls.push(filter.allow);
      const unknown = filter.allow.filter((name) => !known.includes(name));
      if (unknown.length > 0) throw new Error(`unknown inherited tools: ${unknown.join(', ')}`);
      return () => {};
    },
  };
}

describe('restrictToRelay', () => {
  it('两个转交工具都存在时一次收紧到 warp_probe + ask_user_question', () => {
    const tools = fakeTools(['warp_probe', 'ask_user_question', 'bash']);
    const dispose = restrictToRelay(tools, { warn() {} });
    assert.equal(typeof dispose, 'function');
    assert.deepEqual(tools.calls, [['warp_probe', 'ask_user_question']]);
  });

  it('没有 ask_user_question 时降级为只留 warp_probe', () => {
    const tools = fakeTools(['warp_probe', 'bash']);
    const warnings = [];
    const dispose = restrictToRelay(tools, { warn: (m) => warnings.push(m) });
    assert.equal(typeof dispose, 'function');
    assert.deepEqual(tools.calls, [
      ['warp_probe', 'ask_user_question'],
      ['warp_probe'],
    ]);
    assert.deepEqual(warnings, []);
  });

  it('只有 ask_user_question 没有 warp_probe 时只留 ask_user_question', () => {
    const tools = fakeTools(['ask_user_question']);
    const dispose = restrictToRelay(tools, { warn() {} });
    assert.equal(typeof dispose, 'function');
    assert.deepEqual(tools.calls, [
      ['warp_probe', 'ask_user_question'],
      ['warp_probe'],
      ['ask_user_question'],
    ]);
  });

  it('全部候选都不可用时返回 undefined 并告警一次', () => {
    const tools = fakeTools(['bash']);
    const warnings = [];
    const dispose = restrictToRelay(tools, { warn: (m) => warnings.push(m) });
    assert.equal(dispose, undefined);
    assert.equal(warnings.length, 1);
    assert.match(warnings[0], /restrict 失败/);
  });
});

/** 假宿主：inject 立即给作用域，agent 的 tools/systemPrompt/model 全部记账。 */
function fakeHost() {
  const handlers = new Map();
  const agents = [];
  const calls = { restrict: [], selects: [], resolved: [], sections: [] };
  const makeAgent = (id, current, origin) => {
    const agent = {
      session: { id, header: origin ? { origin } : {} },
      model: {
        state: current,
        current() { return this.state; },
        select(selection) { this.state = selection; calls.selects.push({ id, selection }); },
      },
      ctx: {
        tools: {
          restrict(filter) {
            const entry = { id, filter, disposed: false };
            calls.restrict.push(entry);
            return () => { entry.disposed = true; };
          },
        },
        systemPrompt: {
          getSectionOrder: () => 1,
          section(spec) {
            const entry = { id, name: spec.name, text: spec.text, disposed: false };
            calls.sections.push(entry);
            return () => { entry.disposed = true; };
          },
        },
        effect(fn) { return fn(); },
      },
    };
    agents.push(agent);
    return agent;
  };
  const scope = {
    logger: { warn() {} },
    llm: {
      async resolveCallConfig(selection) {
        calls.resolved.push(selection);
        if (selection.provider === 'bad') throw new Error('unknown provider');
        return selection;
      },
      listProviders: () => [],
      listModels: async () => [],
      resolveModelInfo: async () => ({}),
    },
    agents: { list: () => agents, get: (id) => agents.find((a) => a.session.id === id) },
    on(event, handler) { handlers.set(event, handler); },
    effect(fn) { return fn(); },
  };
  const ctx = { logger: scope.logger, inject(_deps, fn) { fn(scope); return () => {}; } };
  return { ctx, handlers, calls, makeAgent };
}

const own = { provider: 'deepseek', model: 'v4', reasoningEffort: 'high' };
const transportRecord = { provider: 'local', model: 'q4', effort: 'low' };
const transportSelection = { provider: 'local', model: 'q4', reasoningEffort: 'low' };

describe('会话级运输（prompt 层）', () => {
  it('任何会话默认只注入相位 persona；开运输后锁工具并切模型，切回相位保留模型并解锁、记录留三态', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'warp-prompt-'));
    const previousHome = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    const stateDir = join(dir, 'warp-prism'); // 插件状态目录 = $DSH_HOME/warp-prism
    try {
      const host = fakeHost();
      applyPrompt(host.ctx, {});
      await Promise.resolve();
      const agent = host.makeAgent('s1', own);
      await host.handlers.get('agent/created')({ agent });
      assert.equal(host.calls.sections.at(-1).name, 'deployment:persona-prefix');
      assert.match(host.calls.sections.at(-1).text, /相位模式/);
      assert.equal(host.calls.restrict.length, 0, '没开运输不锁工具');
      assert.equal(host.calls.selects.length, 0);

      // 开运输：记录落盘后由路由调 syncTransportNow。
      writeTransportSessions(stateDir, { 'session:s1': { mode: 'transport', ...transportRecord, previous: null } });
      const on = await syncTransportNow('s1');
      assert.equal(on.live, true);
      assert.equal(on.transport, true);
      assert.equal(on.locked, true);
      assert.deepEqual(on.model, { switched: true, selection: transportSelection });
      assert.deepEqual(host.calls.restrict.at(-1).filter, { allow: ['warp_probe', 'ask_user_question'] });
      assert.deepEqual(host.calls.resolved.at(-1), transportSelection, '切换前先过 llm 校验');
      assert.deepEqual(agent.model.current(), transportSelection);
      assert.deepEqual(readTransportSessions(stateDir)['session:s1'].previous, own, '开启前的会话自有选择落盘');
      assert.match(host.calls.sections.at(-1).text, /运输模式/, 'persona 换成运输版');

      // 再同步一次不重复切换。
      await syncTransportNow('s1');
      assert.equal(host.calls.selects.length, 1);

      // 切回相位：保留运输期间设置的模型/思考强度、解锁（记录留三态，不再删）。
      const map = readTransportSessions(stateDir);
      map['session:s1'].mode = 'phasing';
      writeTransportSessions(stateDir, map);
      const off = await syncTransportNow('s1');
      assert.equal(off.transport, false);
      assert.deepEqual(off.model, { kept: false });
      assert.deepEqual(agent.model.current(), transportSelection);
      assert.equal(host.calls.selects.length, 1, '关运输不再把模型改回开启前的选择');
      assert.equal(host.calls.restrict.at(-1).disposed, true);
      assert.equal(readTransportSessions(stateDir)['session:s1'].mode, 'phasing', '记录保留三态模式，不再删除');
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    }
  });

  it('从运输切走时若会话模型已偏离上次运输设置，会把模型切回那次设置并解锁', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'warp-prompt-'));
    const previousHome = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    try {
      const stateDir = join(dir, 'warp-prism'); // 插件状态目录 = $DSH_HOME/warp-prism
      const host = fakeHost();
      applyPrompt(host.ctx, {});
      await Promise.resolve();
      const agent = host.makeAgent('s1', own);
      await host.handlers.get('agent/created')({ agent });
      // 先以运输同步一次（prevMode=transport），再模拟会话模型偏离上次运输设置，最后由面板切到相位。
      await (async () => { writeTransportSessions(stateDir, { 'session:s1': { mode: 'transport', ...transportRecord, previous: own } }); await syncTransportNow('s1'); })();
      agent.model.state = own;
      writeTransportSessions(stateDir, { 'session:s1': { mode: 'phasing', ...transportRecord, previous: own } });
      const off = await syncTransportNow('s1');
      assert.deepEqual(off.model, { kept: true, selection: transportSelection });
      assert.deepEqual(agent.model.current(), transportSelection);
      assert.equal(readTransportSessions(stateDir)['session:s1'].mode, 'phasing', '记录保留三态模式，不再删除');
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    }
  });

  it('会话还没有记录过模型选择时，开运输照样切、切走照样保留', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'warp-prompt-'));
    const previousHome = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    try {
      const stateDir = join(dir, 'warp-prism'); // 插件状态目录 = $DSH_HOME/warp-prism
      const host = fakeHost();
      applyPrompt(host.ctx, {});
      await Promise.resolve();
      const agent = host.makeAgent('s1', null);
      await host.handlers.get('agent/created')({ agent });
      writeTransportSessions(stateDir, { 'session:s1': { mode: 'transport', ...transportRecord, previous: null } });
      const on = await syncTransportNow('s1');
      assert.deepEqual(on.model, { switched: true, selection: transportSelection });
      assert.deepEqual(agent.model.current(), transportSelection);
      const map = readTransportSessions(stateDir);
      map['session:s1'].mode = 'phasing';
      writeTransportSessions(stateDir, map);
      const off = await syncTransportNow('s1');
      assert.deepEqual(off.model, { kept: false });
      assert.deepEqual(agent.model.current(), transportSelection, '关运输后仍是上次设置的运输模型');
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    }
  });

  it('切到关闭模式：撤掉 persona、不锁工具；切回相位再注入', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'warp-prompt-'));
    const previousHome = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    try {
      const stateDir = join(dir, 'warp-prism'); // 插件状态目录 = $DSH_HOME/warp-prism
      const host = fakeHost();
      applyPrompt(host.ctx, {});
      await Promise.resolve();
      const agent = host.makeAgent('s1', own);
      await host.handlers.get('agent/created')({ agent });
      assert.match(host.calls.sections.at(-1).text, /相位模式/);
      const map = readTransportSessions(stateDir);
      map['session:s1'].mode = 'off';
      writeTransportSessions(stateDir, map);
      const off = await syncTransportNow('s1');
      assert.equal(off.mode, 'off');
      assert.equal(off.transport, false);
      assert.equal(host.calls.sections.at(-1).disposed, true, 'off 时撤掉已注入 persona');
      assert.equal(host.calls.restrict.length, 0);
      map['session:s1'].mode = 'phasing';
      writeTransportSessions(stateDir, map);
      await syncTransportNow('s1');
      assert.equal(host.calls.sections.at(-1).disposed, false);
      assert.match(host.calls.sections.at(-1).text, /相位模式/);
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    }
  });

  it('运输模型不可用：如实回报错误，不切换，锁照样生效', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'warp-prompt-'));
    const previousHome = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    const stateDir = join(dir, 'warp-prism'); // 插件状态目录 = $DSH_HOME/warp-prism
    try {
      const host = fakeHost();
      applyPrompt(host.ctx, {});
      await Promise.resolve();
      const agent = host.makeAgent('s1', own);
      await host.handlers.get('agent/created')({ agent });
      writeTransportSessions(stateDir, { 'session:s1': { mode: 'transport', provider: 'bad', model: 'x', effort: '', previous: null } });
      const result = await syncTransportNow('s1');
      assert.equal(result.locked, true);
      assert.match(result.model.error, /运输模型不可用/);
      assert.equal(host.calls.selects.length, 0);
      assert.deepEqual(agent.model.current(), own);
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    }
  });

  it('subagent 子会话不套 persona 也不锁；会话没在跑时如实回报 live:false', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'warp-prompt-'));
    const previousHome = process.env.DSH_HOME;
    process.env.DSH_HOME = dir;
    const stateDir = join(dir, 'warp-prism'); // 插件状态目录 = $DSH_HOME/warp-prism
    try {
      const host = fakeHost();
      applyPrompt(host.ctx, {});
      await Promise.resolve();
      writeTransportSessions(stateDir, { 'session:c1': { mode: 'transport', ...transportRecord, previous: null } });
      const child = host.makeAgent('c1', own, 'subagent');
      await host.handlers.get('agent/created')({ agent: child });
      assert.equal(host.calls.sections.length, 0);
      assert.equal(host.calls.restrict.length, 0);
      assert.equal((await syncTransportNow('c1')).transport, false);
      assert.equal((await syncTransportNow('nope')).live, false);
    } finally {
      if (previousHome === undefined) delete process.env.DSH_HOME; else process.env.DSH_HOME = previousHome;
    }
  });
});
