/**
 * 运输模式工具收紧：DSH 0.3 的 tools.restrict({ allow }) 自行校验继承工具，
 * 整套候选不行时逐个降级（不能调用已移除的 tools.definitions）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { restrictToRelay } from '../lib/prompt.js';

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
