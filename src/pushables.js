// 可推行设备（护理小推车 / 理疗仪 / 隔离屏风）：纯逻辑模块，不依赖 THREE、DOM 或物理引擎。
// 坐标约定：与 src/config.js / main.js 一致，y 向上，地面为 xz 平面，单位米。
// 设备用「圆形水平碰撞体」近似；尺寸 size = [宽, 高, 深]，radius 为水平半径。
// 主循环负责：创建 Mesh、每帧 update(dt, player, npcs)、把发生的事件交给 NPC / 剧情模块。
//
// 接入方式（主循环只需一行级别接线）：
//   const push = createPushableSystem({
//     boundsAt: (x, z, pad) => insideWalkable(x, z, pad),   // 现有可走区域判定
//     colliders: WORLD_COLLIDERS,                            // 病床/柜台等圆形障碍
//     getNpcs: () => ambientNpcs.map(n => ({ id: n.id || n.name, pos: n.pos, radius: 0.4 })),
//     onEvent: ev => { ... },                                // prop.bumpedNpc / prop.blocked
//   });
//   push.spawn('cart', { x: -13.5, z: -8 });
//   push.update(dt, { pos: player.pos, yaw: player.yaw, radius: 0.34 }, ambientNpcs);
//
// 事件：
//   prop.bumpedNpc { propId, npcId, speed, strength(0~1), dir:{x,z} }
//   prop.blocked   { propId, speed, strength, axis:'x'|'z'|'both' }  // 推行/阻挡反馈

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const hyp = (x, z) => Math.hypot(x, z);

export const PUSHABLE_KINDS = {
  // 轻便小车：一推就走、加速快、松手滑一小段，转向灵活。
  cart: {
    id: 'cart',
    label: '护理小推车',
    size: [0.9, 0.95, 0.6],
    radius: 0.5,
    hitRadius: 0.55,
    boundsPad: 0.45,
    mass: 25,
    maxSpeed: 3.4,
    accel: 12,
    pushRatio: 1,
    friction: 2.8,
    stopSpeed: 0.12,
    turnRate: 12,
    bumpSpeed: 1.1,
    bumpCooldown: 0.8,
    bumpSlow: 0.6,
    // 抓住后像车一样绑定：移速更快、撞击伤害与击退更强
    grabReach: 2.0,
    rideSpeed: 1.32,
    ramDamage: 26,
    ramKnock: 4.2,
  },
  // 笨重理疗仪：启动慢、极速低、松手很快停住；转向迟滞，撞人力度更大。
  therapy_unit: {
    id: 'therapy_unit',
    label: '理疗仪',
    size: [0.8, 1.6, 0.8],
    radius: 0.62,
    hitRadius: 0.68,
    boundsPad: 0.6,
    mass: 95,
    maxSpeed: 1.9,
    accel: 3.4,
    pushRatio: 0.62,
    friction: 3.6,
    stopSpeed: 0.1,
    turnRate: 2.4,
    bumpSpeed: 0.8,
    bumpCooldown: 1,
    bumpSlow: 0.82,
    // 重车：提速少一些，但撞击破坏力最强
    grabReach: 2.1,
    rideSpeed: 1.16,
    ramDamage: 38,
    ramKnock: 5.4,
  },
  // E2 隔离屏风：折叠门板，推起来慢但能挡路；在它后面时敌人需要绕行（掩体判定见 isBehindScreen）
  screen: {
    id: 'screen',
    label: '隔离屏风',
    size: [1.7, 1.75, 0.12],
    radius: 0.85,
    hitRadius: 0.9,
    boundsPad: 0.7,
    mass: 45,
    maxSpeed: 2.3,
    accel: 6,
    pushRatio: 0.85,
    friction: 3.2,
    stopSpeed: 0.1,
    turnRate: 5,
    bumpSpeed: 1.0,
    bumpCooldown: 0.9,
    bumpSlow: 0.75,
    grabReach: 2.2,
    rideSpeed: 1.2,
    ramDamage: 20,
    ramKnock: 3.2,
    isScreen: true,
  },
  // E7 候诊椅：很轻的椅子，推起来容易、松手很快停住；撞人伤害最低，主要用来拖过来挡路或缓一下敌人
  chair: {
    id: 'chair',
    label: '候诊椅',
    size: [0.55, 0.95, 0.45],
    radius: 0.36,
    hitRadius: 0.4,
    boundsPad: 0.35,
    mass: 8,
    maxSpeed: 3.2,
    accel: 14,
    pushRatio: 1,
    friction: 3.6,
    stopSpeed: 0.12,
    turnRate: 14,
    bumpSpeed: 0.9,
    bumpCooldown: 0.8,
    bumpSlow: 0.7,
    grabReach: 1.8,
    rideSpeed: 1.25,
    ramDamage: 14,
    ramKnock: 2.6,
  },
};

const DEFAULT_PLAYER_RADIUS = 0.34;

// 设备互撞：按质量分摊位移，沿法线消除相向速度，避免抖动和弹飞
function separateProps(a, b) {
  const ra = a.def.radius, rb = b.def.radius;
  let dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
  let dist = hyp(dx, dz);
  const min = ra + rb;
  if (dist >= min) return false;
  if (dist < 1e-4) { dx = 1; dz = 0; dist = 1; }
  const nx = dx / dist, nz = dz / dist;
  const overlap = min - dist;
  const ma = a.def.mass, mb = b.def.mass, total = ma + mb;
  a.pos.x -= nx * overlap * (mb / total);
  a.pos.z -= nz * overlap * (mb / total);
  b.pos.x += nx * overlap * (ma / total);
  b.pos.z += nz * overlap * (ma / total);
  const rel = (b.vel.x - a.vel.x) * nx + (b.vel.z - a.vel.z) * nz;
  if (rel < 0) {
    const j = -rel;
    a.vel.x -= nx * j * (mb / total);
    a.vel.z -= nz * j * (mb / total);
    b.vel.x += nx * j * (ma / total);
    b.vel.z += nz * j * (ma / total);
  }
  return true;
}

export function createPushableSystem(options = {}) {
  const boundsAt = options.boundsAt || (() => true);
  const getNpcs = options.getNpcs || null;
  const onEvent = options.onEvent || (() => {});
  const colliders = options.colliders ? options.colliders.slice() : [];

  const state = {
    props: [],
    colliders,
    nextId: 1,
    time: 0,
    playerRadius: options.playerRadius || DEFAULT_PLAYER_RADIUS,
    grabbed: null,
  };
  const lastPlayer = { x: 0, z: 0, valid: false };

  function emit(ev) { onEvent(ev); }

  // 位置是否可停放：可走区域 + 静态圆形障碍 + 其他设备
  function canStand(prop, x, z) {
    if (!boundsAt(x, z, prop.def.boundsPad)) return false;
    for (const c of state.colliders) {
      const min = prop.def.radius + (c.radius || 0.4);
      if (hyp(x - c.x, z - c.z) < min) return false;
    }
    for (const other of state.props) {
      if (other === prop || other.removed) continue;
      const min = prop.def.radius + other.def.radius;
      if (hyp(x - other.pos.x, z - other.pos.z) < min) return false;
    }
    return true;
  }

  function makeProp(kind, position, extra = {}) {
    const def = PUSHABLE_KINDS[kind];
    if (!def) throw new Error('[pushables] 未知设备类型: ' + kind);
    const id = extra.id || (kind + '_' + state.nextId++);
    return {
      id,
      kind,
      def,
      pos: { x: position.x, z: position.z },
      spawn: { x: position.x, z: position.z, yaw: extra.yaw || 0 },
      vel: { x: 0, z: 0 },
      yaw: extra.yaw || 0,
      pushed: false,
      bumpCd: new Map(),
      blockCd: 0,
      removed: false,
      label: def.label,
      size: def.size.slice(),
      radius: def.radius,
    };
  }

  function spawn(kind, position, extra = {}) {
    const prop = makeProp(kind, position, extra);
    state.props.push(prop);
    return prop;
  }

  function remove(propOrId) {
    const prop = typeof propOrId === 'string' ? byId(propOrId) : propOrId;
    if (!prop) return false;
    prop.removed = true;
    if (state.grabbed === prop) state.grabbed = null;
    state.props = state.props.filter(p => p !== prop);
    return true;
  }

  // 抓住设备：之后每帧固定在玩家身前，随玩家移动/转向（类似上车）
  function grab(propOrId) {
    const prop = typeof propOrId === 'string' ? byId(propOrId) : propOrId;
    if (!prop || prop.removed || !state.props.includes(prop)) return false;
    state.grabbed = prop;
    prop.grabbed = true;
    return true;
  }

  // 松开设备：保留当前位置与残余速度
  function release() {
    const prop = state.grabbed;
    if (!prop) return null;
    state.grabbed = null;
    prop.grabbed = false;
    prop.pushed = false;
    return prop;
  }

  function byId(id) {
    return state.props.find(p => p.id === id) || null;
  }

  function reset() {
    for (const prop of state.props) {
      prop.pos.x = prop.spawn.x;
      prop.pos.z = prop.spawn.z;
      prop.vel.x = 0; prop.vel.z = 0;
      prop.yaw = prop.spawn.yaw;
      prop.pushed = false;
      prop.grabbed = false;
      prop.bumpCd.clear();
      prop.blockCd = 0;
    }
    state.grabbed = null;
    lastPlayer.valid = false;
  }

  // 外部施力（NPC 推车、剧情事件、玩家被设备撞到时使用）
  function applyImpulse(propOrId, dir, strength = 1) {
    const prop = typeof propOrId === 'string' ? byId(propOrId) : propOrId;
    if (!prop) return false;
    const len = hyp(dir.x || 0, dir.z || 0) || 1;
    const s = clamp(strength, 0, 1) * prop.def.maxSpeed;
    prop.vel.x += (dir.x / len) * s;
    prop.vel.z += (dir.z / len) * s;
    const sp = hyp(prop.vel.x, prop.vel.z);
    if (sp > prop.def.maxSpeed * 1.2) {
      prop.vel.x *= (prop.def.maxSpeed * 1.2) / sp;
      prop.vel.z *= (prop.def.maxSpeed * 1.2) / sp;
    }
    return true;
  }

  // 玩家接触并朝设备移动时，把设备沿「玩家 → 设备」方向推出去。
  // 用玩家位移换算速度，兼容现有自定义移动（没有刚体速度）。
  function pushFromPlayer(prop, player, pvx, pvz, dt) {
    const dx = prop.pos.x - player.pos.x;
    const dz = prop.pos.z - player.pos.z;
    const dist = hyp(dx, dz);
    const reach = prop.def.radius + (player.radius || state.playerRadius) + 0.05;
    if (dist > reach) return false;
    let nx, nz;
    if (dist > 1e-4) { nx = dx / dist; nz = dz / dist; }
    else { nx = Math.sin(player.yaw || 0); nz = Math.cos(player.yaw || 0); }
    const towards = pvx * nx + pvz * nz;
    if (towards <= 0.06) return false;

    const target = Math.min(prop.def.maxSpeed, towards * prop.def.pushRatio + 0.25);
    const dvx = nx * target - prop.vel.x;
    const dvz = nz * target - prop.vel.z;
    const dlen = hyp(dvx, dvz);
    if (dlen > 1e-6) {
      const k = Math.min(1, (prop.def.accel * dt) / dlen);
      prop.vel.x += dvx * k;
      prop.vel.z += dvz * k;
    }
    prop.pushed = true;
    return true;
  }

  // 分轴移动：一轴受阻时另一轴照常前进，形成贴墙滑动，不会抖动或弹飞
  function moveProp(prop, dt) {
    const def = prop.def;
    const impact = hyp(prop.vel.x, prop.vel.z);
    let blocked = 0;
    const nx = prop.pos.x + prop.vel.x * dt;
    if (canStand(prop, nx, prop.pos.z)) prop.pos.x = nx;
    else { prop.vel.x = 0; blocked |= 1; }
    const nz = prop.pos.z + prop.vel.z * dt;
    if (canStand(prop, prop.pos.x, nz)) prop.pos.z = nz;
    else { prop.vel.z = 0; blocked |= 2; }

    prop.blockCd = Math.max(0, prop.blockCd - dt);
    if (blocked && impact > 0.6 && prop.blockCd <= 0) {
      prop.blockCd = 0.35;
      emit({
        type: 'prop.blocked',
        propId: prop.id,
        speed: impact,
        strength: clamp(impact / def.maxSpeed, 0, 1),
        axis: blocked === 3 ? 'both' : (blocked === 1 ? 'x' : 'z'),
      });
    }
  }

  // 撞到 NPC：达到有效速度才发事件，同一 NPC 有冷却，避免连帧刷事件
  function bumpNpcs(prop, npcs) {
    if (!npcs || !npcs.length) return;
    const def = prop.def;
    for (const npc of npcs) {
      const npcPos = npc.pos || npc;
      const npcId = npc.id != null ? npc.id : (npc.name != null ? npc.name : null);
      if (npcId == null || npcPos == null || npc.dead || npc.downT > 0) continue;
      const r = (npc.radius != null ? npc.radius : 0.4) + def.hitRadius;
      const dx = npcPos.x - prop.pos.x;
      const dz = npcPos.z - prop.pos.z;
      const dist = hyp(dx, dz);
      if (dist > r) continue;
      const speed = hyp(prop.vel.x, prop.vel.z);
      const cd = prop.bumpCd.get(npcId) || 0;
      if (speed >= def.bumpSpeed && cd <= 0) {
        prop.bumpCd.set(npcId, def.bumpCooldown);
        const inv = dist > 1e-4 ? 1 / dist : 0;
        emit({
          type: 'prop.bumpedNpc',
          propId: prop.id,
          npcId,
          speed,
          strength: clamp(speed / def.maxSpeed, 0, 1),
          dir: { x: (inv ? dx * inv : 0), z: (inv ? dz * inv : 1) },
        });
        prop.vel.x *= def.bumpSlow;
        prop.vel.z *= def.bumpSlow;
        // 把设备退回接触点外侧，避免视觉上穿人
        if (dist > 1e-4) {
          const bx = prop.pos.x + (dx / dist) * (dist - r);
          const bz = prop.pos.z + (dz / dist) * (dist - r);
          if (canStand(prop, bx, bz)) { prop.pos.x = bx; prop.pos.z = bz; }
        }
      } else if (dist > 1e-4 && dist < r) {
        // 未达撞击速度也先把设备挡在人外，保持贴住而不穿透
        const bx = prop.pos.x + (dx / dist) * (dist - r);
        const bz = prop.pos.z + (dz / dist) * (dist - r);
        if (canStand(prop, bx, bz)) { prop.pos.x = bx; prop.pos.z = bz; }
        prop.vel.x *= 0.4; prop.vel.z *= 0.4;
      }
    }
  }

  function tickCooldowns(prop, dt) {
    for (const [id, t] of prop.bumpCd) {
      const nt = t - dt;
      if (nt <= 0) prop.bumpCd.delete(id);
      else prop.bumpCd.set(id, nt);
    }
  }

  // dt：秒；player：{ pos:{x,z}, yaw, radius? }；npcs 可省略（改用 options.getNpcs）
  function update(dt, player, npcs) {
    if (!(dt > 0)) return;
    dt = Math.min(dt, 0.1);
    state.time += dt;

    // 玩家速度：由位置差换算，兼容自定义移动
    let pvx = 0, pvz = 0;
    if (player && player.pos) {
      if (lastPlayer.valid) {
        pvx = (player.pos.x - lastPlayer.x) / dt;
        pvz = (player.pos.z - lastPlayer.z) / dt;
        const pl = hyp(pvx, pvz);
        if (pl > 8) { pvx *= 8 / pl; pvz *= 8 / pl; }
      }
      lastPlayer.x = player.pos.x;
      lastPlayer.z = player.pos.z;
      lastPlayer.valid = true;
    } else {
      lastPlayer.valid = false;
    }

    const npcList = npcs || (getNpcs ? getNpcs() : null);

    const grabbed = state.grabbed;
    for (const prop of state.props) {
      prop.pushed = false;
      // 被抓住的设备与玩家绑定：移到玩家身前，速度/朝向跟随玩家
      if (prop === grabbed && player && player.pos) {
        const off = prop.def.radius + (player.radius || state.playerRadius) + 0.05;
        const fx = Math.sin(player.yaw || 0), fz = Math.cos(player.yaw || 0);
        const gx = player.pos.x + fx * off, gz = player.pos.z + fz * off;
        if (canStand(prop, gx, gz)) { prop.pos.x = gx; prop.pos.z = gz; }
        else {
          if (canStand(prop, gx, prop.pos.z)) prop.pos.x = gx;
          if (canStand(prop, prop.pos.x, gz)) prop.pos.z = gz;
        }
        prop.vel.x = pvx;
        prop.vel.z = pvz;
        prop.yaw = player.yaw || 0;
        prop.pushed = true;
        bumpNpcs(prop, npcList);
        tickCooldowns(prop, dt);
        continue;
      }
      if (player && player.pos) pushFromPlayer(prop, player, pvx, pvz, dt);

      if (!prop.pushed) {
        const f = Math.exp(-prop.def.friction * dt);
        prop.vel.x *= f;
        prop.vel.z *= f;
        if (hyp(prop.vel.x, prop.vel.z) < prop.def.stopSpeed) {
          prop.vel.x = 0;
          prop.vel.z = 0;
        }
      }

      // 限速（外力叠加时防止越推越快）
      const sp = hyp(prop.vel.x, prop.vel.z);
      const cap = prop.def.maxSpeed * 1.2;
      if (sp > cap) { prop.vel.x *= cap / sp; prop.vel.z *= cap / sp; }

      moveProp(prop, dt);

      // 朝向跟随速度：小车灵活，理疗仪迟缓
      if (sp > 0.15) {
        const target = Math.atan2(prop.vel.x, prop.vel.z);
        let d = target - prop.yaw;
        while (d > Math.PI) d -= Math.PI * 2;
        while (d < -Math.PI) d += Math.PI * 2;
        prop.yaw += d * Math.min(1, prop.def.turnRate * dt);
      }

      bumpNpcs(prop, npcList);
      tickCooldowns(prop, dt);
    }

    // 设备互相分离（轻的让重）
    for (let i = 0; i < state.props.length; i++) {
      for (let j = i + 1; j < state.props.length; j++) {
        separateProps(state.props[i], state.props[j]);
      }
    }
  }

  // 给玩家碰撞循环用的圆形障碍快照（设备当动态障碍，玩家不能走进设备）
  // E2：玩家是否在屏风的掩体半径内（主循环/敌人绕行判定用）
  function screenCoverFor(pos, radius = 0.34) {
    for (const prop of state.props) {
      if (prop.removed || !prop.def.isScreen) continue;
      const dx = pos.x - prop.pos.x, dz = pos.z - prop.pos.z;
      const d = hyp(dx, dz);
      const min = prop.def.radius + radius;
      if (d < min * 2.2) return { propId: prop.id, dist: d, min };
    }
    return null;
  }

  function playerBlockers() {
    return state.props.filter(p => !p.removed).map(p => ({
      x: p.pos.x, z: p.pos.z, radius: p.def.radius,
    }));
  }

  function setColliders(list) {
    state.colliders = list ? list.slice() : [];
  }

  function list() {
    return state.props.filter(p => !p.removed).map(p => ({
      id: p.id, kind: p.kind, label: p.label,
      x: p.pos.x, z: p.pos.z, yaw: p.yaw,
      vx: p.vel.x, vz: p.vel.z, speed: hyp(p.vel.x, p.vel.z),
      radius: p.def.radius, size: p.def.size.slice(),
    }));
  }

  return {
    spawn, remove, reset, update, applyImpulse, grab, release,
    playerBlockers, screenCoverFor, setColliders, list,
    get props() { return state.props; },
    get grabbed() { return state.grabbed; },
    state,
  };
}
