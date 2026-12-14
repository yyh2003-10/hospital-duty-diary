// 地图导航层：路点图 + A* 寻路。供 NPC / 敌人跨房间、穿门洞、过十字路口使用。
// 纯数据与算法，不依赖 THREE，便于独立测试。
import { CORRIDOR_HALF_W, CORRIDOR_HALF_L, CROSS_HALF_L, CROSS_HALF_W, CROSS_Z, CROSS_CORRIDORS, crossCorridorAt, crossCorridorRects, ROOMS, roomWalkRect, doorWall } from './config.js';

const PAD = 0.55;
const DOOR_HALF = 0.58;

export function isWalkable(x, z, pad = PAD) {
  const inMain = Math.abs(x) <= CORRIDOR_HALF_W - pad && Math.abs(z) <= CORRIDOR_HALF_L - pad;
  const inCross = crossCorridorRects(pad).some(([x0, x1, z0, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
  const inRoom = ROOMS.some(r => {
    const [x0, x1, z0, z1] = roomWalkRect(r);
    return x >= x0 + pad && x <= x1 - pad && z >= z0 + pad && z <= z1 - pad;
  });
  return inMain || inCross || inRoom;
}

// 判断线段是否穿墙（含门洞校验）：用于决定实体是否需要寻路而非直线移动
export function lineBlocked(a, b) {
  const len = Math.hypot(b.x - a.x, b.z - a.z);
  const steps = Math.max(1, Math.ceil(len / 0.2));
  let prev = { x: a.x, z: a.z };
  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    const p = { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
    if (!isWalkable(p.x, p.z)) return true;
    for (const r of ROOMS) {
      const w = doorWall(r);
      const coord = w.axis === 'x' ? 'x' : 'z';
      const d = p[coord] - prev[coord];
      if (Math.abs(d) < 1e-6) continue;
      const s = w.side;
      const enter = s * (prev[coord] - w.wall) <= 0 && s * (p[coord] - w.wall) > 0;
      const exit = s * (prev[coord] - w.wall) >= 0 && s * (p[coord] - w.wall) < 0;
      if (!enter && !exit) continue;
      const tt = (w.wall - prev[coord]) / d;
      const other = w.axis === 'x' ? prev.z + (p.z - prev.z) * tt : prev.x + (p.x - prev.x) * tt;
      const lo = w.axis === 'x' ? r.z0 : r.x0;
      const hi = w.axis === 'x' ? r.z1 : r.x1;
      if (other < lo || other > hi) continue;
      if (Math.abs(other - w.door) > DOOR_HALF) return true;
    }
    prev = p;
  }
  return false;
}

// 阻止实体从非门洞位置穿过房间门墙；直接修改 pos（就地推回墙外）
// from / to 为移动前后的坐标对象（{x,z} 或 THREE.Vector3）
export function blockRoomWallCrossing(pos, from, to) {
  for (const room of ROOMS) {
    const w = doorWall(room);
    const coord = w.axis === 'x' ? 'x' : 'z';
    const d = to[coord] - from[coord];
    if (Math.abs(d) < 0.0001) continue;
    const s = w.side;
    const wasCorridor = s * (from[coord] - w.wall) <= 0;
    const nowRoom = s * (to[coord] - w.wall) > 0;
    const wasRoom = s * (from[coord] - w.wall) >= 0;
    const nowCorridor = s * (to[coord] - w.wall) < 0;
    const entering = wasCorridor && nowRoom;
    const exiting = wasRoom && nowCorridor;
    if (!entering && !exiting) continue;
    const t = (w.wall - from[coord]) / d;
    const other = w.axis === 'x' ? from.z + (to.z - from.z) * t : from.x + (to.x - from.x) * t;
    // 门墙平面只在房间跨度内存在。若穿过点落在房间范围外，说明是在走廊里经过该平面
    // （例如主走廊 x=0 处经过医生办公室的 z=-3.5 墙平面），不能当作进出房间，
    // 否则会在走廊里形成一道隐形墙，玩家被困住。
    const lo = w.axis === 'x' ? room.z0 : room.x0;
    const hi = w.axis === 'x' ? room.z1 : room.x1;
    if (other < lo || other > hi) continue;
    if (Math.abs(other - w.door) <= 0.58) continue;
    pos[coord] = w.wall + (entering ? -s * 0.6 : s * 0.6);
  }
}

// ---- 路点图 ----
const nodes = [];
const byId = new Map();
function add(id, x, z) {
  const n = { i: nodes.length, id, x, z };
  nodes.push(n); byId.set(id, n); return n;
}
const linkPairs = [];
function link(a, b) { linkPairs.push([a, b]); }

const mainZ = [-71,-66,-60,-54,-48,-43,-40,-36,-32,-28,-26,-24,-20,-16,-12,-8,-4,0,4,8,12,16,20,24,28,32,36,40,43,48,54,60,66,71];
for (const z of mainZ) add('m' + z, 0, z);
for (let i = 0; i < mainZ.length - 1; i++) link('m' + mainZ[i], 'm' + mainZ[i + 1]);

const crossX = [-45,-40,-36,-32,-28,-24,-20,-16,-12,-8,-4,0,4,8,12,16,20,24,28,32,36,40,45];
for (const corridor of CROSS_CORRIDORS) {
  for (const x of crossX) add(`${corridor.id}:c${x}`, x, corridor.z);
  for (let i = 0; i < crossX.length - 1; i++) link(`${corridor.id}:c${crossX[i]}`, `${corridor.id}:c${crossX[i + 1]}`);
  link(`m${Math.round(corridor.z)}`, `${corridor.id}:c0`);
}

// 房间路点由 ROOMS 自动生成：门外 → 门内 → 房内
for (const r of ROOMS) {
  const w = doorWall(r);
  const ido = r.id + '_o', idi = r.id + '_i', ic = r.id + '_c';
  const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
  if (w.axis === 'x') {
    add(ido, w.wall - w.side * 0.8, w.door);
    add(idi, w.wall + w.side * 1.2, w.door);
    add(ic, cx, cz);
    const nearestMain = mainZ.reduce((a, b) => Math.abs(b - w.door) < Math.abs(a - w.door) ? b : a, mainZ[0]);
    link('m' + nearestMain, ido);
  } else {
    add(ido, w.door, w.wall - w.side * 0.8);
    add(idi, w.door, w.wall + w.side * 1.2);
    add(ic, cx, cz);
    const corridor = crossCorridorAt(w.wall - w.side * CROSS_HALF_W);
    const nearestCross = crossX.reduce((a, b) => Math.abs(b - w.door) < Math.abs(a - w.door) ? b : a, crossX[0]);
    link(`${corridor.id}:c${nearestCross}`, ido);
  }
  link(ido, idi);
  link(idi, ic);
}

const adj = nodes.map(() => []);
for (const [a, b] of linkPairs) {
  const ia = byId.get(a).i, ib = byId.get(b).i;
  adj[ia].push(ib); adj[ib].push(ia);
}

export const NAV_NODES = nodes.map(n => ({ id: n.id, x: n.x, z: n.z }));
export const NAV_EDGES = linkPairs.slice();

export function nearestNode(pos) {
  let best = nodes[0], bd = Infinity;
  for (const n of nodes) {
    const d = (n.x - pos.x) ** 2 + (n.z - pos.z) ** 2;
    if (d < bd) { bd = d; best = n; }
  }
  return best;
}

const h = (a, b) => Math.hypot(a.x - b.x, a.z - b.z);
const dist = h;

// A* 寻路，返回路点坐标序列（含起止节点，不含 from/to 本身）
export function findPath(from, to) {
  const s = nearestNode(from), t = nearestNode(to);
  const open = [s.i], closed = new Set();
  const came = new Map(), g = new Map([[s.i, 0]]), f = new Map([[s.i, h(s, t)]]);
  while (open.length) {
    let bi = 0;
    for (let i = 1; i < open.length; i++) if (f.get(open[i]) < f.get(open[bi])) bi = i;
    const cur = open.splice(bi, 1)[0];
    if (cur === t.i) {
      const path = [];
      let k = cur;
      while (k !== undefined) { path.unshift({ x: nodes[k].x, z: nodes[k].z }); k = came.get(k); }
      return path;
    }
    closed.add(cur);
    for (const nb of adj[cur]) {
      if (closed.has(nb)) continue;
      const ng = g.get(cur) + dist(nodes[cur], nodes[nb]);
      if (ng < (g.get(nb) ?? Infinity)) {
        g.set(nb, ng); came.set(nb, cur);
        f.set(nb, ng + h(nodes[nb], t));
        if (!open.includes(nb)) open.push(nb);
      }
    }
  }
  return [];
}

// 完整行进序列：起点 → 路点 → 终点，去除重复点
export function routeTo(from, to) {
  const path = [{ x: from.x, z: from.z }, ...findPath(from, to), { x: to.x, z: to.z }];
  return path.filter((p, i) => i === 0 || Math.hypot(p.x - path[i-1].x, p.z - path[i-1].z) > 0.05);
}
