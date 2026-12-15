// 事件系统：可重复触发、细节随机的突发事件状态机。纯逻辑，不依赖 THREE / DOM。
// 生命周期：idle → active(stage0 酝酿 → stage1 升级) → done(result)
// result: 'peaceful'（玩家提前安抚化解）| 'violent'（放任升级，刷敌人）| 'expired'（无战斗类自然结束）
// 结局写入 mgr.log，供后续对白 / NPC 态度查询。

export const EVENT_DEFS = {
  familyArgument: {
    id: 'familyArgument',
    title: '家属争执',
    cooldown: 26,
    combat: true,
    stages: [
      { key: 'argue', duration: 26, hint: '可以上前安抚（F）' },
      { key: 'escalate', duration: 14, hint: '争执正在升级……' },
    ],
    escalateSpawn: ['family', 'family'],
  },
  drunkIntrusion: {
    id: 'drunkIntrusion',
    title: '醉酒闯入',
    cooldown: 34,
    combat: true,
    stages: [
      { key: 'wander', duration: 22, hint: '对方醉醺醺地拦住路人，可以上前安抚（F）' },
      { key: 'escalate', duration: 12, hint: '醉酒者情绪失控了！' },
    ],
    escalateSpawn: ['drunk', 'drunk'],
  },
  powerFlicker: {
    id: 'powerFlicker',
    title: '设备故障',
    cooldown: 50,
    combat: false,
    stages: [
      { key: 'flicker', duration: 10, hint: '灯光忽明忽暗，有人惊呼' },
    ],
  },
  touting: {
    id: 'touting',
    title: '号贩子揽客',
    cooldown: 30,
    combat: true,
    stages: [
      { key: 'tout', duration: 20, hint: '号贩子在走廊拉客，可以上前安抚（F）' },
      { key: 'escalate', duration: 12, hint: '号贩子开始纠缠病人！' },
    ],
    escalateSpawn: ['scammer', 'scammer', 'family'],
  },
};

export function createEventManager() {
  return {
    events: [],
    cooldowns: {},
    log: [],
    stats: { peaceful: 0, violent: 0, expired: 0 },
    autoT: 14,
  };
}

// 触发事件：地点与台词细节由 hooks.pick 随机提供，保证重复触发细节不同
export function triggerEvent(mgr, defId, t, hooks) {
  const def = EVENT_DEFS[defId];
  if (!def) return null;
  if (mgr.cooldowns[defId] > 0) return null;
  if (mgr.events.some(e => e.defId === defId)) return null;
  const ev = {
    defId, title: def.title,
    stage: 0, stageT: 0, t,
    state: 'active',
    result: null,
    pos: hooks.pickSpot(defId),
    detail: hooks.pickDetail(defId),   // { name, line, desc, ... }
  };
  mgr.events.push(ev);
  mgr.cooldowns[defId] = def.cooldown;
  if (hooks.onTrigger) hooks.onTrigger(ev);
  return ev;
}

// 玩家安抚：仅战斗类事件在升级前有效；结局同样走 hooks.onEnd 世界反馈
export function pacifyEvent(mgr, ev, t, hooks) {
  if (!ev || ev.state !== 'active') return false;
  const def = EVENT_DEFS[ev.defId];
  if (!def.combat) return false;
  finishEvent(mgr, ev, 'peaceful', t);
  if (hooks && hooks.onEnd) hooks.onEnd(ev);
  return true;
}

function finishEvent(mgr, ev, result, t) {
  ev.state = 'done';
  ev.result = result;
  ev.endT = t;
  mgr.log.push({ defId: ev.defId, result, t, detail: ev.detail });
  if (result === 'peaceful') mgr.stats.peaceful++;
  else if (result === 'violent') mgr.stats.violent++;
  else mgr.stats.expired++;
}

export function eventAt(mgr, pos, maxDist = 4) {
  let best = null, bd = maxDist * maxDist;
  for (const ev of mgr.events) {
    if (ev.state !== 'active') continue;
    const d = (ev.pos.x - pos.x) ** 2 + (ev.pos.z - pos.z) ** 2;
    if (d < bd) { bd = d; best = ev; }
  }
  return best;
}

export function eventsLogOf(mgr, defId, result) {
  return mgr.log.filter(e => (!defId || e.defId === defId) && (!result || e.result === result));
}

// 事件更新：冷却推进、自动触发、阶段推进、结局判定
export function updateEvents(mgr, t, dt, hooks) {
  for (const k in mgr.cooldowns) if (mgr.cooldowns[k] > 0) mgr.cooldowns[k] = Math.max(0, mgr.cooldowns[k] - dt);

  // 自动触发（由 hooks.autoSpawn 控制，sandbox 每 20~40 秒）
  if (hooks.autoSpawn) {
    mgr.autoT -= dt;
    if (mgr.autoT <= 0) {
      mgr.autoT = hooks.autoInterval ? hooks.autoInterval() : 26;
      const ids = Object.keys(EVENT_DEFS);
      const defId = ids[Math.floor(Math.random() * ids.length)];
      triggerEvent(mgr, defId, t, hooks);
    }
  }

  for (const ev of mgr.events) {
    if (ev.state !== 'active') continue;
    const def = EVENT_DEFS[ev.defId];
    const stage = def.stages[ev.stage];
    ev.stageT += dt;
    if (ev.stageT < stage.duration) continue;
    ev.stageT = 0;
    if (ev.stage < def.stages.length - 1) {
      ev.stage++;
      hooks.onStage(ev);
    } else {
      finishEvent(mgr, ev, def.combat ? 'violent' : 'expired', t);
      hooks.onEnd(ev);
    }
  }
  mgr.events = mgr.events.filter(e => e.state !== 'done' || t - e.endT < 4);
}
