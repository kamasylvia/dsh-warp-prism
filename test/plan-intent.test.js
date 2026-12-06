/**
 * 计划意图判定：显式 `/plan` 前缀与保守词表；默认不命中（全功能）。
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

import { detectPlanIntent, stripPlanPrefix } from '../lib/plan-intent.js';

describe('detectPlanIntent', () => {
  it('/plan 前缀命中并去掉前缀', () => {
    assert.deepEqual(detectPlanIntent('/plan 重构支付模块'), { intent: true, task: '重构支付模块' });
    assert.deepEqual(detectPlanIntent('/PLAN: 加个缓存'), { intent: true, task: '加个缓存' });
    assert.deepEqual(detectPlanIntent('／plan 改配置'), { intent: true, task: '改配置' });
    assert.equal(detectPlanIntent('/plan').task, '/plan', '只有前缀时保留原文');
  });

  it('明确措辞命中', () => {
    const hit = [
      '先出个方案，别改代码',
      '只给一个计划',
      '先别改代码，看看怎么做',
      '不要动代码，先说说思路',
      '写个方案就行',
      'Plan only please',
      '方案：给登录加限流',
    ];
    for (const text of hit) assert.equal(detectPlanIntent(text).intent, true, text);
  });

  it('普通任务不命中（默认全功能）', () => {
    const miss = [
      '修复登录报错',
      '把这个函数改成异步',
      '跑一下测试',
      '',
      '计划一下这个季度的工作量', // 没有「先/只/别」限定，不抢模式
    ];
    for (const text of miss) assert.equal(detectPlanIntent(text).intent, false, text);
  });
});

describe('stripPlanPrefix', () => {
  it('去掉前缀，其余原样', () => {
    assert.equal(stripPlanPrefix('/plan 加缓存'), '加缓存');
    assert.equal(stripPlanPrefix('加缓存'), '加缓存');
    assert.equal(stripPlanPrefix('/plan'), '/plan');
  });
});
