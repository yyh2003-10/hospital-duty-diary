// NPC 身份档案 + 性格参数映射（纯数据，不依赖 THREE / DOM / 主循环）。
// 身份决定职责倾向与最终反应，性格（patience / temper）决定阈值和升级速度。
// npc_reactions.js 把这些档案映射成可运行的状态机参数。

const clamp01 = v => Math.max(0, Math.min(1, v));

export const IDENTITY_PROFILES = {
  // 患者：耐心一般，先警告；被持续挑衅时更容易退避、呼救，不会追打玩家。
  patient: {
    key: 'patient',
    label: '患者',
    archetype: 'patient',
    base: {
      patience: 0.7, temper: 0.15,
      aggression: 0.1, warnCount: 2, chaseRange: 0,
      helpChance: 0.85, retreatChance: 0.9,
      hostileHold: 2.4, callHelpDelay: 0.8, deescalateDelay: 9, recoverDelay: 5,
      retreatSpeed: 2.2, pursueSpeed: 2.4, leaveDistance: 7,
      safeZone: 'ward', callsSecurity: true,
    },
    escalation: 'retreat',
    barks: {
      warned: ['哎，小伙子，别这么莽撞。', '轻点儿，我这儿还打着点滴呢。'],
      hostile: ['你这孩子怎么回事！', '护士！护士在哪儿！'],
      help: ['来人啊，这边有人闹事！', '护士！麻烦叫一下保安！'],
      deescalated: ['算了算了，年轻人火气大。', '没事了，谢谢你。'],
      flee: ['我先回病房了……', '别跟着我！'],
      calm: ['走廊里安静点好。'],
    },
  },
  // 家属：先讲理再发火；可能叫来更多人，也可能自己冲上来（脾气急时）。
  family: {
    key: 'family',
    label: '患者家属',
    archetype: 'family',
    base: {
      patience: 0.5, temper: 0.35,
      aggression: 0.28, warnCount: 2, chaseRange: 2.5,
      helpChance: 0.6, retreatChance: 0.4,
      hostileHold: 3, callHelpDelay: 1.1, deescalateDelay: 11, recoverDelay: 6,
      retreatSpeed: 2.6, pursueSpeed: 3, leaveDistance: 8,
      safeZone: null, callsSecurity: true,
    },
    escalation: 'help',
    barks: {
      warned: ['你走路看着点！这推车差点撞到人。', '这里是医院，注意点！'],
      hostile: ['你什么态度！', '把你们领导叫来！'],
      help: ['护士！保安呢！这边有人闹事！', '家属们，快来看这人！'],
      deescalated: ['……行吧，下次注意点。', '算了，都消消气。'],
      flee: ['我先走了，回头再说！'],
      calm: ['等检查结果呢。'],
    },
  },
  // 医护：职责是处理局面而不是打架；警告后叫保卫科，基本不追人。
  staff: {
    key: 'staff',
    label: '医护',
    archetype: 'staff',
    base: {
      patience: 0.8, temper: 0.1,
      aggression: 0.15, warnCount: 2, chaseRange: 0.8,
      helpChance: 0.95, retreatChance: 0.3,
      hostileHold: 2.2, callHelpDelay: 0.6, deescalateDelay: 7, recoverDelay: 4,
      retreatSpeed: 2, pursueSpeed: 2.2, leaveDistance: 6,
      safeZone: 'nursing_station', callsSecurity: true,
    },
    escalation: 'help',
    barks: {
      warned: ['这里是病区，请你小声一点。', '别推车进治疗室，容易碰翻药盘。'],
      hostile: ['你再这样我就叫保卫科了。', '这里是医院，请你立刻停下。'],
      help: ['保卫科，请到康复区来一下。', '李老师，这边需要支援！'],
      deescalated: ['好，说清楚就行。', '继续手头的工作吧。'],
      flee: ['我先去叫保安。'],
      calm: ['三查七对，一个都不能省。'],
    },
  },
  // 保安：先一次警告，随后直接追击；不吃退避这一套，但会因玩家离开而收队。
  security: {
    key: 'security',
    label: '保安',
    archetype: 'security',
    base: {
      patience: 0.35, temper: 0.25,
      aggression: 0.62, warnCount: 1, chaseRange: 7,
      helpChance: 0.2, retreatChance: 0.1,
      hostileHold: 1.4, callHelpDelay: 1, deescalateDelay: 14, recoverDelay: 8,
      retreatSpeed: 1.8, pursueSpeed: 3.9, leaveDistance: 12,
      safeZone: null, callsSecurity: false,
    },
    escalation: 'pursue',
    barks: {
      warned: ['站住，别在这里闹事。', '这里是医院，请你配合。'],
      hostile: ['再说一遍，立刻停下！', '你已经被警告过了。'],
      help: ['监控室，康复区需要支援。'],
      deescalated: ['都散了吧，回去工作。', '这次先记下，别再犯。'],
      flee: [''],
      calm: ['巡逻中。'],
    },
  },
  // 访客：脾气差异最大；被挑衅容易上头，但也会见势撤退。
  visitor: {
    key: 'visitor',
    label: '访客',
    archetype: 'visitor',
    base: {
      patience: 0.45, temper: 0.5,
      aggression: 0.42, warnCount: 1, chaseRange: 3.2,
      helpChance: 0.35, retreatChance: 0.45,
      hostileHold: 2.6, callHelpDelay: 1.2, deescalateDelay: 10, recoverDelay: 6,
      retreatSpeed: 2.8, pursueSpeed: 3.1, leaveDistance: 9,
      safeZone: null, callsSecurity: true,
    },
    escalation: 'pursue',
    barks: {
      warned: ['哎，小心点！差点撞到我。', '你这是什么意思？'],
      hostile: ['你再来一下试试？', '别以为在医院我就不敢动手。'],
      help: ['有人闹事！叫保安！'],
      deescalated: ['……行，我不跟你一般见识。', '算了，我走了。'],
      flee: ['我还有事，先走了。'],
      calm: ['我来看病人。'],
    },
  },
};

// 没有明确身份时，用现有 data.js 的 role 兜底
export function identityForRole(role) {
  if (role === 'family') return 'family';
  if (role === 'nurse') return 'staff';
  if (role === 'security') return 'security';
  if (role === 'doctor') return 'staff';
  if (role === 'visitor') return 'visitor';
  return 'patient';
}

export function getIdentityProfile(identity) {
  if (typeof identity === 'object' && identity) return identity;
  return IDENTITY_PROFILES[identity] || IDENTITY_PROFILES.patient;
}

// 性格 → 可运行参数。patience/temper 为 0~1，缺省时用档案默认值。
export function deriveReactionParams(identity, personality = {}, overrides = {}) {
  const profile = getIdentityProfile(identity);
  const b = profile.base;
  const patience = clamp01(personality.patience != null ? personality.patience : b.patience);
  const temper = clamp01(personality.temper != null ? personality.temper : b.temper);

  const warnThreshold = 0.9 + patience * 1.9;          // 需要累积多少挑衅才出言警告
  const warnDuration = 2.6 + patience * 0.8 - temper * 1.2;
  return {
    profile: profile.key,
    label: profile.label,
    escalation: profile.escalation,
    patience,
    temper,
    aggression: clamp01(b.aggression + temper * 0.5 - patience * 0.15),
    warnThreshold,
    hostileThreshold: warnThreshold + 0.9,
    warnCount: Math.max(1, b.warnCount + (temper > 0.7 ? -1 : 0) + (patience > 0.85 ? 1 : 0)),
    warnDuration: Math.max(1, warnDuration),
    hostileHold: b.hostileHold + patience * 0.6,
    callHelpDelay: b.callHelpDelay,
    deescalateDelay: b.deescalateDelay + patience * 4,
    recoverDelay: b.recoverDelay + patience * 2,
    forgiveRate: 0.35 + patience * 0.7,
    // 追击阈值：患者/医护几乎不追，保安和急躁访客会追
    chaseRange: b.chaseRange + (profile.escalation === 'pursue' ? temper * 3 : 0),
    helpChance: clamp01(b.helpChance + temper * 0.2 - patience * 0.1),
    retreatChance: clamp01(b.retreatChance - temper * 0.3),
    retreatSpeed: b.retreatSpeed,
    pursueSpeed: b.pursueSpeed,
    leaveDistance: b.leaveDistance,
    safeZone: b.safeZone,
    callsSecurity: b.callsSecurity,
    ...overrides,
  };
}

// 按状态取台词；同义随机，缺省为空串（调用方可回退到 data.js 现有台词）
export function barksFor(identity, kind) {
  const profile = getIdentityProfile(identity);
  const arr = profile.barks && profile.barks[kind];
  return Array.isArray(arr) ? arr.filter(Boolean) : [];
}

export function pickBark(identity, kind, rng = Math.random) {
  const arr = barksFor(identity, kind);
  if (!arr.length) return '';
  return arr[Math.floor(rng() * arr.length) % arr.length];
}

// 所有身份 key，供数据驱动配置（生成 NPC、校验档案）使用
export const IDENTITY_KEYS = Object.keys(IDENTITY_PROFILES);
