// 事件化剧情图：条件触发、分支选择、可见后果。纯逻辑，不依赖 THREE / DOM / 主循环。
// 现有主线（data.js 的 TASKS / STORY / EVENT_TEXT）保持不动，逐步把短事件迁到这里。
//
// 事件 schema（STORY_EVENTS 中每一条）：
//   id           唯一小写点/下划线 ID
//   title        事件标题（横幅/日志）
//   priority     权重，越大越优先（仍带随机）
//   region       允许触发的区域 ID 数组；空 = 任意区域
//   actors       需要附近存在的身份（npc_profiles.js 的 identity key）
//   requires     触发条件（见 requiresMet）：flags / notFlags / minAlert / maxAlert /
//                minBumps / minRelation / maxRelation / after / event(近期事件 + eventWindow 秒)
//   cooldown     结束后的冷却秒数
//   maxTriggers  最多触发次数（默认 1，设 Infinity 可重复）
//   intro        开场文本，可为字符串 / {default, friendly, hostile} 变体
//   choices[]    处理选项：id、label、requires、effects、events、next、text
//   effects      关系 relation、警戒 alert、flags、counters、regionState、tags
//
// 共享事件：消费 prop.bumpedNpc / npc.warned / npc.becameHostile / npc.calledHelp /
//           npc.deescalated；每次结束发出 event.resolved。

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export const STORY_EVENTS = [
  // 1. 推车撞人：道歉 / 怪对方 / 先把车挪开，三种不同后果
  {
    id: 'cart_knock',
    title: '走廊里的小推车',
    priority: 3,
    region: ['rehabilitation', 'treatment', 'outpatient', 'emergency', 'nursing_station', 'inpatient'],
    requires: { event: 'prop.bumpedNpc', eventWindow: 8 },
    cooldown: 90,
    maxTriggers: Infinity,
    actors: ['patient', 'family', 'visitor'],
    intro: '小推车撞到了人，对方捂着胳膊看向你，走廊上的人都停了下来。',
    choices: [
      {
        id: 'apologize',
        label: '立刻道歉，把车扶稳',
        text: '你连声道歉，对方的气消了一半，还提醒你下次慢点推。',
        effects: { relation: 0.18, alert: -0.12, flags: { cart_apologized: true }, counters: { apologies: 1 } },
        events: [{ type: 'npc.deescalated', reason: 'apology' }],
      },
      {
        id: 'blame',
        label: '说对方自己挡了路',
        text: '对方的脸一下沉了下来，走廊有人去叫保安了。',
        effects: { relation: -0.28, alert: 0.22, flags: { cart_blamed: true }, counters: { provocations: 1 } },
        events: [{ type: 'npc.becameHostile' }],
        next: 'security_patrol',
      },
      {
        id: 'hand_cart',
        label: '先把推车推到墙边再解释',
        requires: { maxAlert: 0.55 },
        text: '你把车挪到墙边，走廊重新通畅，对方点了点头，嘟囔着走了。',
        effects: { relation: 0.08, alert: -0.2, flags: { cart_apologized: true }, regionState: { rehabilitation: 'clear' } },
        events: [{ type: 'npc.deescalated', reason: 'helped' }],
      },
    ],
  },

  // 2. 挑衅升级后保安到场：解释 / 沉默 / 硬顶
  {
    id: 'security_patrol',
    title: '保安到场',
    priority: 5,
    region: [],
    requires: { actors: ['security'], minAlert: 0.25 },
    cooldown: 120,
    maxTriggers: Infinity,
    intro: '保安快步走过来，站在你和人群之间，手按在对讲机上。',
    choices: [
      {
        id: 'explain',
        label: '配合说明刚才的情况',
        text: '你把经过讲清楚了。保安记录了两句，让围观的人散去。',
        effects: { relation: 0.12, alert: -0.28, flags: { security_cooperated: true }, counters: { apologies: 1 } },
        events: [{ type: 'npc.deescalated', reason: 'security' }],
      },
      {
        id: 'stay_silent',
        label: '什么都不说，先站着',
        text: '你沉默着，保安盯了一会儿，警告两句就离开了，警戒还在。',
        effects: { alert: 0.04, flags: { security_silent: true } },
      },
      {
        id: 'resist',
        label: '反问保安凭什么管',
        text: '保安的语气立刻硬了，对讲机里开始呼叫支援。',
        effects: { relation: -0.2, alert: 0.34, flags: { security_resisted: true } },
        events: [{ type: 'npc.becameHostile' }, { type: 'npc.calledHelp' }],
        next: 'security_patrol',
      },
    ],
  },

  // 3. 住院区抱怨：安抚 / 找医生 / 不管
  {
    id: 'ward_noise',
    title: '病房的抱怨',
    priority: 2,
    region: ['inpatient'],
    requires: { actors: ['patient'], minRelation: -0.6 },
    cooldown: 150,
    maxTriggers: 3,
    intro: '病房里传来抱怨：走廊的推车声吵得病人睡不着，家属探出头来看。',
    choices: [
      {
        id: 'soften',
        label: '低声解释，把设备推远',
        text: '你压低了声音，把推车推到走廊另一侧。病房重新安静下来。',
        effects: { relation: 0.22, alert: -0.15, flags: { noise_calmed: true }, regionState: { inpatient: 'quiet' } },
        events: [{ type: 'npc.deescalated', reason: 'comforted' }],
      },
      {
        id: 'fetch_doctor',
        label: '请值班医生来说明情况',
        text: '陈医生过来解释了两句，家属点头接受，但觉得你有点推事。',
        effects: { relation: 0.06, alert: -0.08, flags: { noise_doctor: true } },
        events: [{ type: 'npc.warned', reason: 'doctor' }],
      },
      {
        id: 'ignore',
        label: '装作没听见，继续手头的事',
        text: '抱怨声越来越大，隔壁病房也有人开门。',
        effects: { relation: -0.24, alert: 0.16, flags: { noise_ignored: true }, regionState: { inpatient: 'restless' } },
        events: [{ type: 'npc.becameHostile' }],
      },
    ],
  },

  // 4. 影像区断电：引导 / 报修 / 不管
  {
    id: 'blackout_imaging',
    title: '影像区断电',
    priority: 4,
    region: ['imaging'],
    requires: {},
    cooldown: 180,
    maxTriggers: 2,
    intro: '影像区的灯突然灭了，走廊尽头有人在喊「别动，扶一下墙」。',
    choices: [
      {
        id: 'guide',
        label: '打开手机灯，带人往出口走',
        text: '一束光划开黑暗，几个人跟着你走到亮着应急灯的走廊。',
        effects: { relation: 0.2, alert: -0.1, flags: { blackout_guided: true }, regionState: { imaging: 'guided' } },
        events: [{ type: 'npc.calledHelp', reason: 'guided' }],
      },
      {
        id: 'maintenance',
        label: '先联系维修班，再去门口稳住病人',
        text: '维修班说五分钟到。你守在门口，病人虽然紧张但没乱走。',
        effects: { relation: 0.1, alert: 0.05, flags: { blackout_reported: true }, regionState: { imaging: 'dark' } },
      },
      {
        id: 'leave',
        label: '这不是你负责的区域，先离开',
        text: '你退到明亮的走廊。身后传来碰撞声，有人被轮椅绊了一下。',
        effects: { relation: -0.2, alert: 0.2, flags: { blackout_abandoned: true }, regionState: { imaging: 'dark' } },
        events: [{ type: 'npc.calledHelp', reason: 'abandoned' }],
      },
    ],
  },

  // 5. 二次游玩差异：上次怪过对方，这次家属记得你的脸
  {
    id: 'cart_grudge',
    title: '记仇的家属',
    priority: 6,
    region: ['rehabilitation', 'inpatient', 'outpatient'],
    requires: { after: 'cart_knock', afterSeconds: 40, flags: { cart_blamed: true } },
    cooldown: 0,
    maxTriggers: 1,
    intro: '又是那位家属。他看见你推着车过来，抱起胳膊站在走廊中间。',
    choices: [
      {
        id: 'apologize_now',
        label: '这次先开口道歉',
        text: '对方愣了一下，语气软下来：「早这样不就完了。」',
        effects: { relation: 0.28, alert: -0.22, flags: { cart_grudge_settled: true } },
        events: [{ type: 'npc.deescalated', reason: 'apology' }],
      },
      {
        id: 'stand_ground',
        label: '坚持自己没错，让他让路',
        text: '围观的人多了起来，有人掏出手机，走廊堵住了。',
        effects: { relation: -0.22, alert: 0.3, flags: { cart_grudge_open: true }, regionState: { rehabilitation: 'crowded' } },
        events: [{ type: 'npc.becameHostile' }, { type: 'npc.calledHelp' }],
        next: 'security_patrol',
      },
    ],
  },
];

export const STORY_EVENT_MAP = Object.fromEntries(STORY_EVENTS.map(e => [e.id, e]));

export function createStoryRuntime(initial = {}) {
  return {
    time: initial.time || 0,
    flags: { ...(initial.flags || {}) },
    counters: { bumps: 0, apologies: 0, provocations: 0, helpCalls: 0, resolved: 0, ...(initial.counters || {}) },
    relations: { player: 0, ...(initial.relations || {}) },
    alert: initial.alert != null ? initial.alert : 0,
    regionState: { ...(initial.regionState || {}) },
    tags: [...(initial.tags || [])],
    cooldowns: {},
    history: [],
    recent: {},
    active: null,
    lastBumpedNpc: null,
  };
}

// 消费共享事件：推撞、NPC 状态变化都会改变世界状态与事件触发条件
export function noteSharedEvent(runtime, event, now = runtime.time) {
  if (!event || !event.type) return false;
  runtime.recent[event.type] = { at: now, event };
  switch (event.type) {
    case 'prop.bumpedNpc':
      runtime.counters.bumps++;
      runtime.lastBumpedNpc = event.npcId != null ? event.npcId : null;
      break;
    case 'npc.becameHostile':
      runtime.counters.provocations++;
      runtime.alert = clamp(runtime.alert + 0.2, 0, 1);
      break;
    case 'npc.calledHelp':
      runtime.counters.helpCalls++;
      runtime.alert = clamp(runtime.alert + 0.1, 0, 1);
      break;
    case 'npc.deescalated':
      runtime.alert = clamp(runtime.alert - 0.06, 0, 1);
      break;
    default:
      break;
  }
  return true;
}

function requiresMet(req, runtime, ctx, now) {
  if (!req) return true;
  if (req.region && req.region.length) {
    if (!ctx.region || !req.region.includes(ctx.region)) return false;
  }
  if (req.actors && req.actors.length) {
    const present = (ctx.actors || []).map(a => a.identity || a.role || '');
    if (!req.actors.some(k => present.includes(k))) return false;
  }
  if (req.flags) {
    for (const k in req.flags) if (runtime.flags[k] !== req.flags[k]) return false;
  }
  if (req.notFlags) {
    for (const k of req.notFlags) if (runtime.flags[k]) return false;
  }
  if (req.minAlert != null && runtime.alert < req.minAlert) return false;
  if (req.maxAlert != null && runtime.alert > req.maxAlert) return false;
  if (req.minBumps != null && runtime.counters.bumps < req.minBumps) return false;
  const rel = runtime.relations.player || 0;
  if (req.minRelation != null && rel < req.minRelation) return false;
  if (req.maxRelation != null && rel > req.maxRelation) return false;
  if (req.after) {
    const last = [...runtime.history].reverse().find(h => h.eventId === req.after);
    if (!last) return false;
    // 后续事件需要距上一次结局至少 afterSeconds 秒，避免刚结束就原地重复
    if (req.afterSeconds != null && now - last.at < req.afterSeconds) return false;
  }
  if (req.event) {
    const rec = runtime.recent[req.event];
    const window = req.eventWindow != null ? req.eventWindow : 8;
    if (!rec || now - rec.at > window) return false;
  }
  return true;
}

function triggersUsed(runtime, id) {
  return runtime.counters['event:' + id] || 0;
}

export function isEventEligible(runtime, def, ctx = {}) {
  if (!def || runtime.active) return false;
  const now = ctx.now != null ? ctx.now : runtime.time;
  // 事件自带的 region 是区域限制的简写，地和 requires.region 等价
  if (def.region && def.region.length) {
    if (!ctx.region || !def.region.includes(ctx.region)) return false;
  }
  if (def.actors && def.actors.length) {
    const present = (ctx.actors || []).map(actor => actor.identity || actor.role || '');
    if (!def.actors.some(identity => present.includes(identity))) return false;
  }
  if ((runtime.cooldowns[def.id] || -Infinity) > now) return false;
  const max = def.maxTriggers != null ? def.maxTriggers : 1;
  if (triggersUsed(runtime, def.id) >= max) return false;
  return requiresMet(def.requires, runtime, ctx, now);
}

// 选出当前可触发的短事件；rng 可注入以便测试，返回事件定义或 null
export function selectEvent(runtime, ctx = {}) {
  const now = ctx.now != null ? ctx.now : runtime.time;
  runtime.time = now;
  const rng = ctx.rng || Math.random;
  const pool = STORY_EVENTS.filter(def => isEventEligible(runtime, def, ctx));
  if (!pool.length) return null;
  let total = 0;
  const weights = pool.map(def => {
    const w = Math.max(0.01, (def.priority || 1) * (1 + rng() * 0.35));
    total += w;
    return w;
  });
  let roll = rng() * total;
  for (let i = 0; i < pool.length; i++) {
    roll -= weights[i];
    if (roll <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

export function startEvent(runtime, eventId, ctx = {}) {
  const def = STORY_EVENT_MAP[eventId];
  if (!def) return null;
  const now = ctx.now != null ? ctx.now : runtime.time;
  runtime.time = now;
  if (!isEventEligible(runtime, def, { ...ctx, now })) return null;
  runtime.counters['event:' + def.id] = triggersUsed(runtime, def.id) + 1;
  runtime.cooldowns[def.id] = now + (def.cooldown || 0);
  runtime.active = {
    eventId: def.id,
    startedAt: now,
    region: ctx.region || null,
    actors: (ctx.actors || []).map(a => a.id != null ? a.id : a.name),
    intro: pickText(def.intro, runtime),
  };
  return { def, instance: runtime.active, intro: runtime.active.intro };
}

export function applyEffects(runtime, effects = {}) {
  const applied = { relation: 0, alert: 0, flags: {}, counters: {}, regionState: {} };
  if (effects.relation) {
    runtime.relations.player = clamp((runtime.relations.player || 0) + effects.relation, -1, 1);
    applied.relation = effects.relation;
  }
  if (effects.alert) {
    runtime.alert = clamp(runtime.alert + effects.alert, 0, 1);
    applied.alert = effects.alert;
  }
  if (effects.flags) {
    for (const k in effects.flags) { runtime.flags[k] = effects.flags[k]; applied.flags[k] = effects.flags[k]; }
  }
  if (effects.counters) {
    for (const k in effects.counters) {
      runtime.counters[k] = (runtime.counters[k] || 0) + effects.counters[k];
      applied.counters[k] = effects.counters[k];
    }
  }
  if (effects.regionState) {
    for (const k in effects.regionState) { runtime.regionState[k] = effects.regionState[k]; applied.regionState[k] = effects.regionState[k]; }
  }
  if (effects.tags) for (const t of effects.tags) if (!runtime.tags.includes(t)) runtime.tags.push(t);
  return applied;
}

// 文本可变体：关系差用 hostile，关系好用 friendly
export function pickText(text, runtime) {
  if (!text) return '';
  if (typeof text === 'string') return text;
  if (typeof text === 'function') return text(runtime);
  const rel = (runtime && runtime.relations && runtime.relations.player) || 0;
  if (rel <= -0.4 && text.hostile) return text.hostile;
  if (rel >= 0.3 && text.friendly) return text.friendly;
  return text.default || text.friendly || text.hostile || '';
}

// 处理选项：返回可见后果、需要发出的事件和后续事件 ID
export function resolveChoice(runtime, choiceId, ctx = {}) {
  const now = ctx.now != null ? ctx.now : runtime.time;
  runtime.time = now;
  const instance = runtime.active;
  if (!instance) return { ok: false, reason: 'no-active-event' };
  const def = STORY_EVENT_MAP[instance.eventId];
  if (!def) return { ok: false, reason: 'unknown-event' };
  const choice = (def.choices || []).find(c => c.id === choiceId);
  if (!choice) return { ok: false, reason: 'unknown-choice', eventId: def.id };
  if (choice.requires && !requiresMet(choice.requires, runtime, { ...ctx, region: instance.region }, now)) {
    return { ok: false, reason: 'choice-locked', eventId: def.id };
  }

  const effects = applyEffects(runtime, choice.effects);
  const events = [];
  for (const ev of (choice.events || [])) {
    events.push({ region: instance.region, ...ev });
  }
  events.push({
    type: 'event.resolved',
    eventId: def.id,
    choiceId: choice.id,
    outcome: choice.id,
    region: instance.region,
  });

  runtime.counters.resolved++;
  runtime.history.push({ eventId: def.id, choiceId: choice.id, at: now, region: instance.region });
  runtime.cooldowns[def.id] = now + (def.cooldown || 0);
  runtime.active = null;

  return {
    ok: true,
    eventId: def.id,
    choiceId: choice.id,
    outcome: choice.id,
    text: pickText(choice.text, runtime),
    effects,
    events,
    followUp: choice.next || null,
  };
}

// 中途放弃（离开区域 / 冲突被其他系统解决）不结算后果，但仍记冷却与历史
export function abortEvent(runtime, reason = 'aborted') {
  const instance = runtime.active;
  if (!instance) return null;
  runtime.active = null;
  runtime.history.push({ eventId: instance.eventId, choiceId: null, at: runtime.time, reason });
  return { eventId: instance.eventId, reason };
}

const REGION_LABELS = {
  inpatient: '住院区', rehabilitation: '康复区', outpatient: '门诊区', emergency: '急诊区',
  nursing_station: '护士站', treatment: '处置区', imaging: '影像区', cafeteria: '食堂',
};

// 选项为何不可选：复刻 requiresMet 的每一项检查并给出玩家看得懂的原因
export function choiceLockReason(runtime, choice, ctx = {}) {
  const req = choice && choice.requires;
  if (!req) return '';
  const now = ctx.now != null ? ctx.now : runtime.time;
  const region = ctx.region || (runtime.active && runtime.active.region) || null;
  if (req.region && req.region.length && (!region || !req.region.includes(region))) return '不在对应区域';
  if (req.actors && req.actors.length) {
    const present = (ctx.actors || []).map(a => a.identity || a.role || '');
    if (!req.actors.some(k => present.includes(k))) return '附近没有对应的人';
  }
  if (req.flags) for (const k in req.flags) if (runtime.flags[k] !== req.flags[k]) return '前置条件不满足';
  if (req.notFlags) for (const k of req.notFlags) if (runtime.flags[k]) return '前置条件不满足';
  if (req.minAlert != null && runtime.alert < req.minAlert) return `警戒过低（需 ≥${Math.round(req.minAlert * 100)}%）`;
  if (req.maxAlert != null && runtime.alert > req.maxAlert) return `警戒过高（需 ≤${Math.round(req.maxAlert * 100)}%）`;
  if (req.minBumps != null && runtime.counters.bumps < req.minBumps) return '还没发生过推撞';
  const rel = runtime.relations.player || 0;
  if (req.minRelation != null && rel < req.minRelation) return '关系太差，对方不接受';
  if (req.maxRelation != null && rel > req.maxRelation) return '关系太好，不需要这样';
  if (req.after) {
    const last = [...runtime.history].reverse().find(h => h.eventId === req.after);
    if (!last) return '前置事件还没发生过';
    if (req.afterSeconds != null && now - last.at < req.afterSeconds) return '前置事件刚结束，稍等';
  }
  if (req.event) {
    const rec = runtime.recent[req.event];
    const window = req.eventWindow != null ? req.eventWindow : 8;
    if (!rec || now - rec.at > window) return '时机已过';
  }
  return '';
}

// 给界面用：每个选项标上锁定状态与原因
export function availableChoices(runtime, def, ctx = {}) {
  const effCtx = { ...ctx, region: ctx.region || (runtime.active && runtime.active.region) || null };
  return (def.choices || []).map(c => {
    const lockReason = choiceLockReason(runtime, c, effCtx);
    return { ...c, locked: !!lockReason, lockReason };
  });
}

const pct = v => (v > 0 ? '+' : '') + Math.round(v * 100);

// 后果预览短句：关系 / 警戒 / 区域状态；空后果返回空串
export function effectSummary(effects = {}) {
  const parts = [];
  if (effects.relation) parts.push(`关系 ${pct(effects.relation)}`);
  if (effects.alert) parts.push(`警戒 ${pct(effects.alert)}`);
  if (effects.regionState) {
    for (const rid in effects.regionState) {
      const label = REGION_LABELS[rid] || rid;
      const st = effects.regionState[rid];
      parts.push(`${label}：${st == null ? '恢复正常' : st}`);
    }
  }
  return parts.join(' · ');
}

export function choicePreview(choice) {
  return effectSummary((choice && choice.effects) || {});
}

export function storySummary(runtime) {
  return {
    alert: runtime.alert,
    relation: runtime.relations.player || 0,
    flags: Object.keys(runtime.flags).filter(k => runtime.flags[k]),
    resolved: runtime.counters.resolved,
    history: runtime.history.map(h => h.eventId + ':' + (h.choiceId || 'aborted')),
  };
}
