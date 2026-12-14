// NPC 挑衅反应状态机：纯逻辑，不依赖 THREE / DOM / 寻路 / 输入。
// 主循环把挑衅事实喂进来，模块返回新状态、事件列表和可映射到动画的反馈。
//
// 状态图：
//   calm ──挑衅累积到阈值──> warn ──继续挑衅到阈值/警告次数用完──> hostile
//     ↑                        │                                      │
//     │                        └──道歉/离开/保安在场──> recover <──退避/呼救/追击
//     └──────────── recover 倒计时结束 ───────────────────────────────┘
//   hostile ──稳定期到──> pursue（保安/急躁访客）| help（医护/家属）| retreat（患者）
//
// 共享事件（带 npcId）：
//   发出 npc.warned / npc.becameHostile / npc.calledHelp / npc.deescalated
//   消费 prop.bumpedNpc（由 pushables.js 发出）

import { deriveReactionParams, pickBark } from './npc_profiles.js';

export const REACTION_STATE = Object.freeze({
  CALM: 'calm',
  WARN: 'warn',
  HOSTILE: 'hostile',
  PURSUE: 'pursue',
  HELP: 'help',
  RETREAT: 'retreat',
  RECOVER: 'recover',
});

const BARK_CD = 2.6;

export function createReaction(npcId, identity, personality = {}, overrides = {}) {
  const params = deriveReactionParams(identity, personality, overrides);
  return {
    npcId,
    identity: params.profile,
    params,
    state: REACTION_STATE.CALM,
    stateT: 0,
    time: 0,
    threat: 0,
    warnCount: 0,
    cd: { attacked: 0, witnessed: 0 },
    flags: { helpCalled: false },
    pending: [],
    lastBarkT: -999,
  };
}

// 消费其他模块的事件（目前是推撞模块的 prop.bumpedNpc）
export function feedReactionEvent(rs, event) {
  if (!rs || !event) return false;
  if (event.type === 'prop.bumpedNpc') {
    if (event.npcId !== rs.npcId) return false;
    addThreat(rs, 1.2 + (event.strength || 0) * 0.8);
    rs.pending.push({ kind: 'bump', strength: event.strength || 0, dir: event.dir || null });
    return true;
  }
  return false;
}

function addThreat(rs, amount) {
  if (!(amount > 0)) return;
  rs.threat = Math.min(12, rs.threat + amount);
  rs.lastProvokeT = rs.time;
}

function enter(rs, state) {
  rs.state = state;
  rs.stateT = 0;
}

function settle(rs, events, reason) {
  rs.warnCount = 0;
  enter(rs, REACTION_STATE.RECOVER);
  events.push({ type: 'npc.deescalated', npcId: rs.npcId, reason: reason || 'calmed', threat: rs.threat });
}

function enrage(rs, events) {
  enter(rs, REACTION_STATE.HOSTILE);
  events.push({
    type: 'npc.becameHostile',
    npcId: rs.npcId,
    identity: rs.identity,
    threat: rs.threat,
    aggression: rs.params.aggression,
  });
}

function warn(rs, events) {
  enter(rs, REACTION_STATE.WARN);
  rs.warnCount = 1;
  events.push({ type: 'npc.warned', npcId: rs.npcId, identity: rs.identity, level: 1, threat: rs.threat });
}

function callHelp(rs, events) {
  if (rs.flags.helpCalled) return;
  rs.flags.helpCalled = true;
  events.push({
    type: 'npc.calledHelp',
    npcId: rs.npcId,
    identity: rs.identity,
    callsSecurity: !!rs.params.callsSecurity,
  });
}

// 玩家软化局面的通用条件：道歉、走远、或保安到场
function eased(rs, facts, dist) {
  if (facts.apologized) return true;
  if (facts.securityNear && rs.identity !== 'security') return true;
  if (facts.playerLeft) return true;
  if (dist > rs.params.leaveDistance + 2) return true;
  return false;
}

export function updateReaction(rs, facts = {}, dt = 0) {
  const p = rs.params;
  const events = [];
  if (dt < 0) dt = 0;
  rs.time += dt;
  rs.stateT += dt;
  for (const k in rs.cd) rs.cd[k] = Math.max(0, rs.cd[k] - dt);

  const dist = facts.distance != null ? facts.distance : Infinity;
  let provoked = false;

  if (rs.pending.length) {
    provoked = true;
    rs.pending.length = 0;
  }
  if (facts.attacked && rs.cd.attacked <= 0) {
    addThreat(rs, 2.6); rs.cd.attacked = 0.8; provoked = true;
  }
  if (facts.blockedNear && dist < 1.7) {
    addThreat(rs, 1.0 * dt); provoked = true;
  }
  if (facts.witnessed && rs.cd.witnessed <= 0) {
    addThreat(rs, 1.1); rs.cd.witnessed = 8; provoked = true;
  }

  let forgive = p.forgiveRate;
  // 道歉会立刻压低敌意，保证能真的走回恢复路径（而不是只加速衰减）
  if (facts.apologized) {
    forgive *= 4;
    rs.threat = Math.min(rs.threat, p.warnThreshold * 0.8);
  }
  if (facts.securityNear && rs.identity !== 'security') forgive *= 2.2;
  if (facts.playerLeft) forgive *= 2;
  if (!provoked) rs.threat = Math.max(0, rs.threat - forgive * dt);

  switch (rs.state) {
    case REACTION_STATE.CALM:
      if (rs.threat >= p.warnThreshold) warn(rs, events);
      break;

    case REACTION_STATE.WARN:
      if (eased(rs, facts, dist)) {
        settle(rs, events, facts.apologized ? 'apology' : 'left');
      } else if (rs.threat >= p.hostileThreshold && p.aggression >= 0.45) {
        enrage(rs, events);
      } else if (rs.stateT >= p.warnDuration) {
        if (rs.warnCount < p.warnCount) {
          rs.warnCount++;
          rs.stateT = 0;
          events.push({ type: 'npc.warned', npcId: rs.npcId, identity: rs.identity, level: rs.warnCount, threat: rs.threat });
        } else if (rs.threat >= p.warnThreshold * 0.7) {
          enrage(rs, events);
        } else {
          settle(rs, events, 'ignored');
        }
      }
      break;

    case REACTION_STATE.HOSTILE:
      if (facts.apologized && rs.threat <= p.warnThreshold) settle(rs, events, 'apology');
      else if (facts.securityNear && rs.identity !== 'security') settle(rs, events, 'security');
      else if (rs.threat <= p.warnThreshold * 0.5 && rs.stateT > p.hostileHold) settle(rs, events, 'calmed');
      else if (rs.stateT >= p.hostileHold) {
        if (p.escalation === 'pursue' && p.chaseRange > 0) enter(rs, REACTION_STATE.PURSUE);
        else if (p.escalation === 'help' && p.helpChance >= 0.4) {
          enter(rs, REACTION_STATE.HELP); callHelp(rs, events);
        } else {
          enter(rs, REACTION_STATE.RETREAT); callHelp(rs, events);
        }
      }
      break;

    case REACTION_STATE.PURSUE:
      if (facts.apologized && rs.threat < p.warnThreshold) settle(rs, events, 'apology');
      else if (dist > p.chaseRange + 1.5) settle(rs, events, 'lost');
      else if (rs.threat < p.warnThreshold * 0.35) settle(rs, events, 'calmed');
      break;

    case REACTION_STATE.HELP:
      if (!rs.flags.helpCalled) callHelp(rs, events);
      if (rs.stateT > p.callHelpDelay + 1.2) {
        rs.flags.helpCalled = false;
        if (p.retreatChance >= 0.5) enter(rs, REACTION_STATE.RETREAT);
        else settle(rs, events, 'helpSent');
      }
      break;

    case REACTION_STATE.RETREAT:
      if (facts.apologized && rs.threat < p.warnThreshold) settle(rs, events, 'apology');
      else if (facts.securityNear && rs.identity !== 'security') settle(rs, events, 'security');
      else if (rs.stateT > p.deescalateDelay && dist > p.leaveDistance) settle(rs, events, 'left');
      else if (rs.stateT > p.deescalateDelay * 1.6) settle(rs, events, 'calmed');
      break;

    case REACTION_STATE.RECOVER:
      if (rs.threat >= p.warnThreshold) warn(rs, events);
      else if (rs.stateT >= p.recoverDelay) {
        enter(rs, REACTION_STATE.CALM);
        rs.flags.helpCalled = false;
      }
      break;
  }

  const feedback = feedbackFor(rs, dist);
  if (feedback.barkKind && rs.time - rs.lastBarkT >= BARK_CD) {
    const text = pickBark(rs.identity, feedback.barkKind);
    rs.lastBarkT = rs.time;
    feedback.bark = text || null;
  }

  return { state: rs.state, threat: rs.threat, events, feedback };
}

// 主循环可直接映射：confront=站定对峙、chase=追玩家、callHelp=原地呼救、flee=远离玩家
function feedbackFor(rs, dist) {
  switch (rs.state) {
    case REACTION_STATE.WARN:
      return { behavior: 'confront', speed: 0, facePlayer: true, barkKind: 'warned' };
    case REACTION_STATE.HOSTILE:
      return { behavior: 'confront', speed: 0, facePlayer: true, barkKind: 'hostile' };
    case REACTION_STATE.PURSUE:
      return { behavior: 'chase', speed: rs.params.pursueSpeed, facePlayer: true, barkKind: 'hostile' };
    case REACTION_STATE.HELP:
      return { behavior: 'callHelp', speed: 0, facePlayer: true, barkKind: 'help' };
    case REACTION_STATE.RETREAT:
      return { behavior: 'flee', speed: rs.params.retreatSpeed, facePlayer: false, barkKind: 'flee', distance: dist };
    case REACTION_STATE.RECOVER:
      return { behavior: 'recover', speed: rs.params.retreatSpeed * 0.5, facePlayer: false, barkKind: 'deescalated' };
    default:
      return { behavior: 'idle', speed: 0, facePlayer: false, barkKind: null };
  }
}

// 保安介入 / 剧情后果调用：强制恢复，并发出一次性缓和事件
export function forceDeescalate(rs, reason = 'forced') {
  const events = [];
  if (rs.state === REACTION_STATE.CALM) return { state: rs.state, events };
  rs.threat = 0;
  settle(rs, events, reason);
  return { state: rs.state, events };
}

// 供 HUD / 小地图使用的简短标签
export function reactionLabel(rs) {
  return {
    calm: '平静',
    warn: '警告',
    hostile: '敌对',
    pursue: '追击',
    help: '呼救',
    retreat: '退避',
    recover: '缓和',
  }[rs.state] || rs.state;
}
