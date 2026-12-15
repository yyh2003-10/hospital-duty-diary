// B1：轻量本地存档（只存最佳记录，不含进度；storage 由调用方注入，便于测试）
// 可一键清除：clearRecord 会删除存档并返回空记录

export const SAVE_KEY = 'hospital-duty-diary.best.v1';

export function createEmptyRecord() {
  return { bestScore: 0, bestCombo: 0, runs: 0, wins: 0, challenges: 0, lastTitle: '' };
}

function sanitize(raw) {
  const base = createEmptyRecord();
  if (!raw || typeof raw !== 'object') return base;
  for (const k of Object.keys(base)) {
    if (k === 'lastTitle') continue;
    const v = Number(raw[k]);
    if (Number.isFinite(v) && v >= 0) base[k] = Math.floor(v);
  }
  if (typeof raw.lastTitle === 'string') base.lastTitle = raw.lastTitle.slice(0, 40);
  return base;
}

export function loadRecord(storage) {
  if (!storage || typeof storage.getItem !== 'function') return createEmptyRecord();
  try {
    const text = storage.getItem(SAVE_KEY);
    if (!text) return createEmptyRecord();
    return sanitize(JSON.parse(text));
  } catch (e) {
    return createEmptyRecord();
  }
}

export function saveRecord(storage, record) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(SAVE_KEY, JSON.stringify(sanitize(record)));
    return true;
  } catch (e) {
    return false;
  }
}

// 一局结束后的记录更新（纯函数，返回新对象）
export function recordRun(record, run = {}) {
  const next = sanitize(record);
  next.runs += 1;
  if (run.win) next.wins += 1;
  if (typeof run.titleLabel === 'string' && run.titleLabel) next.lastTitle = run.titleLabel.slice(0, 40);
  const score = Number(run.score);
  const combo = Number(run.combo);
  if (Number.isFinite(score)) next.bestScore = Math.max(next.bestScore, Math.floor(score));
  if (Number.isFinite(combo)) next.bestCombo = Math.max(next.bestCombo, Math.floor(combo));
  return next;
}

// 限时清场成功时累加次数，并顺带刷新最佳得分（清场奖励也计入）
export function recordChallenge(record, score) {
  const next = sanitize(record);
  next.challenges += 1;
  const s = Number(score);
  if (Number.isFinite(s)) next.bestScore = Math.max(next.bestScore, Math.floor(s));
  return next;
}

export function clearRecord(storage) {
  if (storage && typeof storage.removeItem === 'function') {
    try { storage.removeItem(SAVE_KEY); } catch (e) {}
  }
  return createEmptyRecord();
}

export function formatRecord(record) {
  const r = sanitize(record);
  if (r.runs <= 0 && r.challenges <= 0) return '最佳记录：暂无';
  return `最佳记录：得分 ${r.bestScore} · 最高连击 ×${r.bestCombo} · 清场 ${r.challenges} 次${r.lastTitle ? ' · 称号：' + r.lastTitle : ''}`;
}
