// 世界几何共享常量：地图模块与数据模块共同引用，单一数据源
export const CORRIDOR_HALF_W = 4.5;
export const CORRIDOR_HALF_L = 44;
export const WALL_H = 3.2;
export const CROSS_HALF_L = 28;
export const CROSS_HALF_W = 4.5;
export const CROSS_Z = -8;

// 房间定义（单一数据源）。corridor: 房间开在哪条走廊
//   main  — 沿 x 进深，门在 x 墙，door 为门洞的 z 坐标
//   cross — 沿 z 进深，门在 z 墙，door 为门洞的 x 坐标
// side: 相对走廊中心的朝向（main 时为 x 正负；cross 时为 z 正负）
// walk* 为门洞通道在进深方向的可行走延伸，用于连接走廊与房间矩形
export const ROOMS = [
  {
    id: 'ward401', label: '401 病房', corridor: 'main', side: 1, door: 26,
    x0: 3.8, x1: 15, z0: 20.5, z1: 31.5, walk0: 2.4,
    bedX: 10.7, bedZ: 27, bed: true,
  },
  {
    id: 'ward403', label: '403 病房', corridor: 'main', side: -1, door: -26,
    x0: -15, x1: -3.8, z0: -31.5, z1: -20.5, walk0: -2.4,
    bedX: -10.7, bedZ: -27, bed: true,
  },
  {
    id: 'pharmacy', label: '治疗配药室', corridor: 'cross', side: -1, door: -21,
    x0: -24, x1: -18, z0: -19.5, z1: -12.5, walk0: -11.5, bed: false,
  },
  {
    id: 'treat', label: '处置换药室', corridor: 'cross', side: -1, door: -13,
    x0: -16, x1: -10, z0: -19.5, z1: -12.5, walk0: -11.5, bed: false,
  },
  {
    id: 'office', label: '医生办公室', corridor: 'cross', side: 1, door: 13,
    x0: 10, x1: 16, z0: -3.5, z1: 3.5, walk0: -4.5, bed: false,
  },
  {
    id: 'rescue', label: '抢救室', corridor: 'cross', side: 1, door: 21,
    x0: 18, x1: 24, z0: -3.5, z1: 3.5, walk0: -4.5, bed: false,
  },
];

// 房间可行走矩形 [x0, x1, z0, z1]（含门洞通道延伸）
export function roomWalkRect(r) {
  if (r.corridor === 'main') {
    return [Math.min(r.walk0, r.x0, r.x1), Math.max(r.walk0, r.x0, r.x1), r.z0, r.z1];
  }
  return [r.x0, r.x1, Math.min(r.walk0, r.z0, r.z1), Math.max(r.walk0, r.z0, r.z1)];
}

// 门所在墙的轴向信息与穿墙推回方向
// 返回 { axis:'x'|'z', wall, door, side, enteringSign }
export function doorWall(r) {
  if (r.corridor === 'main') {
    return { axis: 'x', wall: r.side * CORRIDOR_HALF_W, door: r.door, side: r.side };
  }
  return { axis: 'z', wall: CROSS_Z + r.side * CROSS_HALF_W, door: r.door, side: r.side };
}
