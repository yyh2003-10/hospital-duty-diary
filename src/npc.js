// NPC 大脑：纯逻辑（日程 / 情绪 / 记忆 / 关系 / 行为决策），不依赖 THREE 或 DOM。
// 关键人物由数据配置驱动，普通人群使用轻量默认逻辑。

const FEAR_DECAY = 12;
const ANNOY_DECAY = 16;
const FRIEND_DECAY = 10;

export function createBrain(def) {
  return {
    id: def.id || def.name,
    key: def.key !== false,
    identity: def.identity || '',
    personality: def.personality || {},
    relations: Object.assign({ player: 0 }, def.relations || {}),
    emotion: def.emotion || 'calm',
    emotionT: 0,
    memory: [],
    schedKey: null,
    routeIdx: 0,
    helpCd: 0,
    talkCd: 0,
  };
}

// 当前时段配置；周期取最后一段的 until（默认 180 秒一圈）
export function scheduleAt(def, t) {
  const sc = def.schedule;
  if (!sc || !sc.length) return null;
  const cycle = sc[sc.length - 1].until || 180;
  const tt = ((t % cycle) + cycle) % cycle;
  for (const s of sc) if (tt >= s.from && tt < s.until) return s;
  return sc[0];
}

// 记忆事件：影响情绪与对玩家的关系，可改变后续台词与态度
export function remember(brain, type, t, detail) {
  brain.memory.push({ type, t, detail: detail || '' });
  if (brain.memory.length > 10) brain.memory.shift();
  switch (type) {
    case 'hit':
      brain.emotion = 'fearful'; brain.emotionT = FEAR_DECAY;
      brain.relations.player = Math.max(-1, brain.relations.player - 0.4);
      break;
    case 'witness':
      brain.emotion = 'fearful'; brain.emotionT = FEAR_DECAY * 0.6;
      brain.relations.player = Math.max(-1, brain.relations.player - 0.2);
      break;
    case 'talk':
      brain.emotion = 'friendly'; brain.emotionT = FRIEND_DECAY;
      brain.relations.player = Math.min(1, brain.relations.player + 0.12);
      break;
    case 'assist':
      brain.emotion = 'friendly'; brain.emotionT = FRIEND_DECAY * 1.6;
      brain.relations.player = Math.min(1, brain.relations.player + 0.3);
      break;
    case 'help':
      brain.emotion = 'annoyed'; brain.emotionT = ANNOY_DECAY;
      break;
    case 'calm':
      brain.emotion = 'calm'; brain.emotionT = 0;
      break;
  }
}

export function tickBrain(brain, dt) {
  if (brain.emotionT > 0) {
    brain.emotionT = Math.max(0, brain.emotionT - dt);
    if (brain.emotionT === 0) brain.emotion = 'calm';
  }
  if (brain.helpCd > 0) brain.helpCd = Math.max(0, brain.helpCd - dt);
  if (brain.talkCd > 0) brain.talkCd = Math.max(0, brain.talkCd - dt);
}

// 行为决策：情绪优先于日程；日程切换时重置巡逻点索引
export function decide(brain, def, t) {
  if (brain.emotion === 'fearful') return { behavior: 'flee', speed: 2.4, route: null };
  if (brain.emotion === 'annoyed') return { behavior: 'help', speed: 1.4, route: null };
  const s = scheduleAt(def, t);
  const route = s && s.route ? s.route : (def.route || []);
  const act = s && s.act ? s.act : 'patrol';
  if (s) {
    const key = s.from + ':' + act;
    if (brain.schedKey !== key) { brain.schedKey = key; brain.routeIdx = 0; }
  }
  return { behavior: act, speed: act === 'wait' ? 0 : 1.15, route };
}

// 按情绪/关系选台词，支持同义随机变化
export function lineFor(def, brain, kind, seq = 0) {
  const lines = def.lines || {};
  const pick = arr => (arr && arr.length) ? arr[Math.floor(Math.random() * arr.length)] : '';
  if (kind === 'hit') return pick(lines.hit) || pick(lines.fear) || '哎哟！';
  if (kind === 'help') return pick(lines.help) || '来人啊，这边需要帮忙！';
  if (kind === 'talk') {
    const rel = brain.relations.player || 0;
    if (rel <= -0.4) return pick(lines.hostile) || '你先别过来，我有点怕。';
    if (rel >= 0.3) return pick(lines.friendly) || pick(lines.idle);
    if (brain.emotion === 'fearful') return pick(lines.fear) || '刚才吓死我了……';
    return pick(lines.idle) || pick(lines.calm);
  }
  return pick(lines.idle);
}

export function memoryOf(brain, type) {
  return brain.memory.filter(m => m.type === type);
}
