// B1：限时清场挑战（纯逻辑，不依赖 THREE / DOM，可在 Node 中直接测试）
// 流程：startChallenge → updateChallenge 每帧推进计时与刷怪队列 → registerKill 记录击退
// 结束：击退全部敌人 → win；倒计时归零 → fail

export const CHALLENGE_DEFS = [
  {
    id: 'swiftClear', title: '限时清场', desc: '60 秒内击退 6 名闹事者',
    time: 60, reward: 500, rage: 35, spawnGap: 0.85,
    pool: ['family', 'drunk', 'scammer', 'family', 'drunk', 'chief'],
  },
  {
    id: 'toughCrowd', title: '硬茬集中', desc: '50 秒内拿下 4 名难缠角色',
    time: 50, reward: 650, rage: 40, spawnGap: 1.0,
    pool: ['chief', 'scammer', 'scammer', 'family'],
  },
  {
    id: 'toutingSweep', title: '号贩子大清查', desc: '45 秒内击退 5 名号贩子与纠缠者',
    time: 45, reward: 600, rage: 40, spawnGap: 0.9,
    pool: ['scammer', 'scammer', 'family', 'scammer', 'scammer'],
  },
];

export function createChallenge() {
  return {
    active: false, def: null, timeLeft: 0,
    killed: 0, spawned: 0, spawnT: 0, result: null, turn: 0,
  };
}

// 轮换下一次挑战（两次不连续重复同一类型）
export function nextChallengeDef(ch) {
  return CHALLENGE_DEFS[(ch.turn || 0) % CHALLENGE_DEFS.length];
}

// 号贩子大清查池：touting_day 班次时号贩子更多（纯函数，返回词表副本）
export function challengePoolFor(def, shiftId) {
  if (!def) return [];
  if (def.id === 'toutingSweep' && shiftId === 'touting_day') {
    return ['scammer', 'scammer', 'scammer', 'family', 'scammer', 'scammer'];
  }
  return def.pool.slice();
}

export function startChallenge(ch, def, pool) {
  if (!ch || ch.active || !def) return false;
  ch.active = true;
  ch.def = pool ? { ...def, pool: pool.slice() } : def;
  ch.timeLeft = def.time;
  ch.killed = 0;
  ch.spawned = 0;
  ch.spawnT = 0.2;
  ch.result = null;
  ch.turn = (ch.turn || 0) + 1;
  return true;
}

// 每击退一名敌人调用一次（只统计挑战期间）
export function registerKill(ch) {
  if (!ch || !ch.active || !ch.def) return;
  if (ch.killed < ch.def.pool.length) ch.killed++;
}

// 推进挑战：返回 { spawn: 敌人类型|null, ended: 'win'|'fail'|null }
export function updateChallenge(ch, dt) {
  const out = { spawn: null, ended: null };
  if (!ch || !ch.active || !ch.def) return out;
  if (ch.spawned < ch.def.pool.length) {
    ch.spawnT -= dt;
    if (ch.spawnT <= 0) {
      out.spawn = ch.def.pool[ch.spawned++];
      ch.spawnT = ch.def.spawnGap;
    }
  }
  ch.timeLeft = Math.max(0, ch.timeLeft - dt);
  if (ch.killed >= ch.def.pool.length) {
    ch.active = false;
    ch.result = 'win';
    out.ended = 'win';
  } else if (ch.timeLeft <= 0) {
    ch.active = false;
    ch.result = 'fail';
    out.ended = 'fail';
  }
  return out;
}

export function challengeHudText(ch) {
  if (!ch || !ch.active || !ch.def) return '';
  const total = ch.def.pool.length;
  return `${ch.def.title} · ${ch.killed}/${total} · 剩余 ${Math.ceil(ch.timeLeft)} 秒`;
}
