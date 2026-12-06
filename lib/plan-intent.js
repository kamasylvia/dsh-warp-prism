/**
 * 「本次要方案、别动代码」的确定性判定（不让低配模型猜）。
 *
 * 两种显式声明：
 * 1. `/plan` 前缀（可带空格/冒号，全角斜杠也算）：任务文本里去掉前缀再转交。
 * 2. 保守词表：只在出现「先出方案 / 只出方案 / 先别改代码…」这类明确措辞时命中。
 *
 * @module dsh-warp-prism/plan-intent
 */

/** `/plan` 前缀（半角/全角斜杠、可带冒号或空白）。 */
const PLAN_PREFIX = /^[\/／]plan\b[:：\s]*/i;

/** 明确要求「先方案、别动手」的措辞；宁可漏判也不误判（误判会让探机只读干不了活）。 */
const PLAN_PHRASES = [
  /先(?:出|给|写|做)(?:个|一个|下)?(?:方案|计划|规划)/,
  /只(?:出|给|写)(?:个|一个)?(?:方案|计划)/,
  /(?:出|给|写|做)(?:个|一个)?(?:方案|计划)(?:就行|即可|先|别)/,
  /先别(?:改|动|写)(?:代码|文件)?/,
  /不要(?:改|动|写)(?:代码|文件)/,
  /只(?:做|出)?方案(?:不改|别改|先行)/,
  /方案先行/,
  /plan\s*(?:first|only)/i,
  /^方案[:：]/,
];

/**
 * 判定一条用户消息是不是「显式要求计划模式」。
 * @param {string} text - 用户原文。
 * @returns {{intent: boolean, task: string}} intent=是否要只读计划；task=去掉 `/plan` 前缀后要转交的文本。
 */
export function detectPlanIntent(text) {
  const raw = String(text ?? '').trim();
  if (!raw) return { intent: false, task: '' };
  const prefixed = raw.match(PLAN_PREFIX);
  if (prefixed) {
    const rest = raw.slice(prefixed[0].length).trim();
    return { intent: true, task: rest || raw };
  }
  return { intent: PLAN_PHRASES.some((re) => re.test(raw)), task: raw };
}

/** 从工具入参里去掉可能残留的 `/plan` 前缀（模型可能把用户原文整段传进来）。 */
export function stripPlanPrefix(text) {
  const raw = String(text ?? '');
  const m = raw.match(PLAN_PREFIX);
  return m ? (raw.slice(m[0].length).trim() || raw) : raw;
}
