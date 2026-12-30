import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

import {
  appendAudit,
  childSessionIdOf,
  createProbeRegistry,
  decideAutoApprove,
  extractTargetApp,
  PROBE_SOURCE,
} from '../lib/cua-probe.js';
import { DEFAULT_CONFIG, readConfig, writeConfig } from '../lib/store.js';

const cuaExec = (sessionId, code = 'await cua.getApp("Calculator")') => ({
  name: 'cua_run_code',
  arguments: { code },
  agent: { id: sessionId },
});

test('默认关：未开启时不放行', () => {
  const reg = createProbeRegistry();
  reg.tag('probe-1', 'pi');
  assert.equal(decideAutoApprove({ enabled: false, registry: reg, exec: cuaExec('probe-1') }), null);
});

test('主会话未登记：不放行（保持人工审批）', () => {
  const reg = createProbeRegistry();
  reg.tag('probe-1', 'pi');
  assert.equal(decideAutoApprove({ enabled: true, registry: reg, exec: cuaExec('lead-1') }), null);
});

test('登记探机会话 + cua_run_code：放行并产出审计条目', () => {
  const reg = createProbeRegistry();
  const rec = reg.tag('probe-1', 'omp');
  assert.equal(rec.source, PROBE_SOURCE);
  const hit = decideAutoApprove({ enabled: true, registry: reg, exec: cuaExec('probe-1') });
  assert.equal(hit.kind, 'allow');
  assert.equal(hit.audit.source, 'warp-prism-probe');
  assert.equal(hit.audit.probe, 'omp');
  assert.equal(hit.audit.sessionId, 'probe-1');
  assert.equal(hit.audit.targetApp, 'Calculator');
  assert.match(hit.audit.summary, /cua_run_code/);
  assert.ok(hit.audit.ts);
});

test('非 CUA 工具不放行', () => {
  const reg = createProbeRegistry();
  reg.tag('probe-1', 'pi');
  const exec = { ...cuaExec('probe-1'), name: 'bash' };
  assert.equal(decideAutoApprove({ enabled: true, registry: reg, exec }), null);
});

test('extractTargetApp: getApp 代码 / 显式字段 / 取不到为 null', () => {
  assert.equal(extractTargetApp(cuaExec('s', "const a=await cua.getApp('TextEdit');")), 'TextEdit');
  assert.equal(extractTargetApp({ arguments: { app: 'Finder' } }), 'Finder');
  assert.equal(extractTargetApp({ arguments: { code: 'inspect(1)' } }), null);
  assert.equal(extractTargetApp({}), null);
});

test('childSessionIdOf: 排除父会话标识，取不到为空', () => {
  assert.equal(childSessionIdOf({ childSessionId: 'c1' }, 'p1'), 'c1');
  assert.equal(childSessionIdOf({ id: 'p1' }, 'p1'), '');
  assert.equal(childSessionIdOf({}, 'p1'), '');
  assert.equal(childSessionIdOf({ session: { id: 'c2' } }, 'p1'), 'c2');
});

test('appendAudit 落盘 jsonl', () => {
  const dir = mkdtempSync(join(tmpdir(), 'warp-cua-'));
  assert.equal(appendAudit(dir, { ts: '2026-01-01T00:00:00Z', tool: 'cua_run_code' }), true);
  const lines = readFileSync(join(dir, 'cua-autoapprove.jsonl'), 'utf8').trim().split('\n');
  assert.equal(JSON.parse(lines[0]).tool, 'cua_run_code');
});

test('config: cuaAutoApproveProbes 缺省 false，写盘回读一致，非法值报错', () => {
  assert.equal(DEFAULT_CONFIG.cuaAutoApproveProbes, false);
  const dir = mkdtempSync(join(tmpdir(), 'warp-cfg-'));
  writeConfig(dir, { ...DEFAULT_CONFIG, cuaAutoApproveProbes: true });
  assert.equal(readConfig(dir).cuaAutoApproveProbes, true);
  writeConfig(dir, { ...DEFAULT_CONFIG });
  assert.equal(readConfig(dir).cuaAutoApproveProbes, false);
});
