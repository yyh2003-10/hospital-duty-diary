// D1：重玩内容纯逻辑（轮换班次 + 本局重点任务 + 结算称号）
// 不依赖 THREE / DOM / 主循环，可在 Node 直接测试。
// 班次按已完成胜场数轮换（runs 字段来自 save.js 的累计记录，胜过一局就换一个班）：
//   0 普通班（原样）→ 1 号贩子日（号贩子事件更容易来、挑战池多号贩子）→
//   2 忙碌夜班（事件来得更快、敌人血量略高）→ 3 考核班（重点任务未完成有扣分，胜场 3+）

export const SHIFT_DEFS = [
  {
    id: 'normal', label: '普通班', desc: '一切照常，熟门熟路。',
    winsRequired: 0,
    eventIntervalMul: 1, enemyHpMul: 1, toutingBonus: 0,
    focusPenalty: 0,
  },
  {
    id: 'touting_day', label: '号贩子日', desc: '号贩子扎堆，最近走廊里全是拉客的。',
    winsRequired: 1,
    eventIntervalMul: 1, enemyHpMul: 1, toutingBonus: 3,
    focusPenalty: 0,
  },
  {
    id: 'busy_night', label: '忙碌夜班', desc: '夜班人手少，突发事件来得更快，闹事者更耐打。',
    winsRequired: 2,
    eventIntervalMul: 0.65, enemyHpMul: 1.25, toutingBonus: 0,
    focusPenalty: 0,
  },
  {
    id: 'exam_shift', label: '考核班', desc: '带教重点抽查：每局有一个重点任务必须完成，漏掉要扣分。',
    winsRequired: 3,
    eventIntervalMul: 0.8, enemyHpMul: 1.15, toutingBonus: 1,
    focusPenalty: 200,
  },
];

export function shiftForWins(wins) {
  const w = Number.isFinite(Number(wins)) ? Math.max(0, Math.floor(Number(wins))) : 0;
  let pick = SHIFT_DEFS[0];
  for (const def of SHIFT_DEFS) if (w >= def.winsRequired) pick = def;
  return pick;
}

export function nextShiftInfo(wins) {
  const cur = shiftForWins(wins);
  const w = Number.isFinite(Number(wins)) ? Math.max(0, Math.floor(Number(wins))) : 0;
  const next = SHIFT_DEFS.find(d => d.winsRequired > w) || null;
  if (!next) return { current: cur, next: null, need: 0 };
  return { current: cur, next, need: next.winsRequired - w };
}

// 事件抽选权重：toutingBonus 让号贩子事件更容易被抽中（autoSpawn 用）
export function eventWeights(defIds, shift) {
  const bonus = (shift && shift.toutingBonus) || 0;
  const w = {};
  for (const id of defIds) w[id] = id === 'touting' ? 1 + bonus : 1;
  return w;
}

export function pickWeightedId(ids, weights, rng = Math.random) {
  if (!ids || !ids.length) return null;
  let total = 0;
  for (const id of ids) total += Math.max(0.01, (weights && weights[id]) || 1);
  let roll = rng() * total;
  for (const id of ids) {
    roll -= Math.max(0.01, (weights && weights[id]) || 1);
    if (roll <= 0) return id;
  }
  return ids[ids.length - 1];
}

// 本局重点任务：从任务表里抽 1 个非开场任务（可选池由调用方按 id 传入），带随机种子可复现
export function pickFocusTask(taskIds, seed = 1) {
  const pool = (taskIds || []).filter(id => id && id !== 'sign_in');
  if (!pool.length) return null;
  let s = (Math.floor(Math.abs(Number(seed) || 1)) % 2147483646) + 1;
  s = (s * 16807) % 2147483647;
  const r = s / 2147483647;
  return pool[Math.min(pool.length - 1, Math.floor(r * pool.length))];
}

// 结算称号：按本局表现（胜负、得分、连击、清场、安抚数、红十字）从高到低取第一个命中的
export function titleForRun(run = {}) {
  const win = !!run.win;
  const score = Number(run.score) || 0;
  const combo = Number(run.combo) || 0;
  const challenges = Number(run.challenges) || 0;
  const handled = Number(run.handled) || 0;
  const crosses = Number(run.crosses) || 0;
  const tasks = Number(run.tasks) || 0;
  const shiftId = run.shiftId || 'normal';
  if (win && score >= 2200 && combo >= 12) return { id: 'ace', label: '全能ACE · 无人能挡' };
  if (win && challenges >= 1) return { id: 'sweeper', label: '清场能手' };
  if (handled >= 2) return { id: 'calmer', label: '安抚高手 · 以静制动' };
  if (crosses > 5) return { id: 'chaos', label: '病区搅局者 · 红十字收集者' };
  if (win && shiftId === 'exam_shift') return { id: 'exam_pass', label: '考核班优等生' };
  if (win && tasks >= 6) return { id: 'reliable', label: '靠谱护士 · 平安交班' };
  if (win) return { id: 'finisher', label: '称职实习生 · 顺利下班' };
  if (tasks >= 3) return { id: 'halfway', label: '半程值班生' };
  return { id: 'rookie', label: '新手护士 · 明天再来' };
}

// 本局汇总 → 称号判定用的纯对象（main.js 结算/自由活动结束时组装）
export function runSummary(input = {}) {
  return {
    win: !!input.win,
    score: Math.max(0, Math.floor(Number(input.score) || 0)),
    combo: Math.max(0, Math.floor(Number(input.combo) || 0)),
    challenges: Math.max(0, Math.floor(Number(input.challenges) || 0)),
    handled: Math.max(0, Math.floor(Number(input.handled) || 0)),
    crosses: Math.max(0, Math.floor(Number(input.crosses) || 0)),
    tasks: Math.max(0, Math.floor(Number(input.tasks) || 0)),
    shiftId: input.shiftId || 'normal',
    focusTaskId: input.focusTaskId || null,
    focusDone: !!input.focusDone,
  };
}

// 重点任务结算：完成 +奖励分，漏掉按班次扣分（不扣到负分以下由主循环再夹一次也可以，这里直接算delta）
export function focusOutcome(summary, shift) {
  if (!summary || !summary.focusTaskId) return { delta: 0, done: false, text: '' };
  if (summary.focusDone) return { delta: 150, done: true, text: `重点任务「${summary.focusTaskId}」已完成 +150` };
  const pen = (shift && shift.focusPenalty) || 0;
  return { delta: -pen, done: false, text: pen > 0 ? `重点任务「${summary.focusTaskId}」未完成 ${pen}` : `重点任务「${summary.focusTaskId}」未完成` };
}
