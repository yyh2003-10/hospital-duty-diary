// 世界几何共享常量：地图模块与数据模块共同引用，单一数据源
export const CORRIDOR_HALF_W = 4.5;
export const CORRIDOR_HALF_L = 72;
export const WALL_H = 3.2;
export const CROSS_HALF_L = 46;
export const CROSS_HALF_W = 4.5;
export const CROSS_Z = -8;

// 医院主脊柱连接三个科室横廊。CROSS_Z 保留为中央横廊兼容别名。
export const CROSS_CORRIDORS = [
  { id: 'northWing', label: '门诊与检查区', z: -48, halfLength: CROSS_HALF_L, halfWidth: CROSS_HALF_W },
  { id: 'centralWing', label: '治疗与住院区', z: CROSS_Z, halfLength: CROSS_HALF_L, halfWidth: CROSS_HALF_W },
  { id: 'southWing', label: '康复与后勤区', z: 40, halfLength: CROSS_HALF_L, halfWidth: CROSS_HALF_W },
];

export function crossCorridorAt(z) {
  return CROSS_CORRIDORS.find(c => Math.abs(c.z - z) < 0.01) || CROSS_CORRIDORS[0];
}

export function crossCorridorRects(pad = 0) {
  return CROSS_CORRIDORS.map(c => [
    -c.halfLength + pad,
    c.halfLength - pad,
    c.z - c.halfWidth + pad,
    c.z + c.halfWidth - pad,
  ]);
}

// 房间定义（单一数据源）。corridor: 房间开在哪条走廊
//   main  — 沿 x 进深，门在 x 墙，door 为门洞的 z 坐标
//   cross — 沿 z 进深，门在 z 墙，door 为门洞的 x 坐标
// side: 相对走廊中心的朝向（main 时为 x 正负；cross 时为 z 正负）
// walk* 为门洞通道在进深方向的可行走延伸，用于连接走廊与房间矩形
export const ROOMS = [
  {
    id: 'ward401', label: '401 病房', zoneId: 'inpatient', corridor: 'main', side: 1, door: 26,
    x0: 3.8, x1: 15, z0: 20.5, z1: 31.5, walk0: 2.4,
    bedX: 10.7, bedZ: 27, bed: true,
  },
  {
    id: 'ward403', label: '403 病房', zoneId: 'inpatient', corridor: 'main', side: -1, door: -26,
    x0: -15, x1: -3.8, z0: -31.5, z1: -20.5, walk0: -2.4,
    bedX: -10.7, bedZ: -27, bed: true,
  },
  {
    id: 'pharmacy', label: '治疗配药室', zoneId: 'pharmacy', corridor: 'cross', side: -1, door: -21,
    x0: -24, x1: -18, z0: -19.5, z1: -12.5, walk0: -11.5, bed: false,
  },
  {
    id: 'treat', label: '处置换药室', zoneId: 'treatment', corridor: 'cross', side: -1, door: -13,
    x0: -16, x1: -10, z0: -19.5, z1: -12.5, walk0: -11.5, bed: false,
  },
  {
    id: 'office', label: '医生办公室', zoneId: 'staff', corridor: 'cross', side: 1, door: 13,
    x0: 10, x1: 16, z0: -3.5, z1: 3.5, walk0: -4.5, bed: false,
  },
  {
    id: 'rescue', label: '抢救室', zoneId: 'emergency', corridor: 'cross', side: 1, door: 21,
    corridorZ: CROSS_Z, x0: 18, x1: 24, z0: -3.5, z1: 3.5, walk0: -4.5, bed: false,
  },
  {
    id: 'clinicNorth', label: '门诊诊室', zoneId: 'outpatient', corridor: 'cross', side: -1, door: -36,
    corridorZ: -48, x0: -40, x1: -32, z0: -64, z1: -53.5, walk0: -51.5, bed: false,
  },
  {
    id: 'triage', label: '急诊分诊', zoneId: 'emergency', corridor: 'cross', side: -1, door: -26,
    corridorZ: -48, x0: -30, x1: -22, z0: -64, z1: -53.5, walk0: -51.5, bed: false,
  },
  {
    id: 'imaging', label: '影像检查', zoneId: 'imaging', corridor: 'cross', side: -1, door: -16,
    corridorZ: -48, x0: -20, x1: -12, z0: -64, z1: -53.5, walk0: -51.5, bed: false,
  },
  {
    id: 'labNorth', label: '检验科', zoneId: 'outpatient', corridor: 'cross', side: 1, door: 16,
    corridorZ: -48, x0: 12, x1: 20, z0: -42.5, z1: -32, walk0: -44.5, bed: false,
  },
  {
    id: 'consultNorth', label: '专科门诊', zoneId: 'outpatient', corridor: 'cross', side: 1, door: 26,
    corridorZ: -48, x0: 22, x1: 30, z0: -42.5, z1: -32, walk0: -44.5, bed: false,
  },
  {
    id: 'waitingNorth', label: '门诊候诊区', zoneId: 'outpatient', corridor: 'cross', side: 1, door: 36,
    corridorZ: -48, x0: 32, x1: 40, z0: -42.5, z1: -32, walk0: -44.5, bed: false,
  },
  {
    id: 'ward405', label: '405 病房', zoneId: 'inpatient', corridor: 'main', side: 1, door: -66,
    x0: 3.8, x1: 15, z0: -71.5, z1: -60.5, walk0: 2.4, bed: true, bedX: 10.7, bedZ: -66,
  },
  {
    id: 'ward407', label: '407 病房', zoneId: 'inpatient', corridor: 'main', side: -1, door: -37,
    x0: -15, x1: -3.8, z0: -42.5, z1: -31.5, walk0: -2.4, bed: true, bedX: -10.7, bedZ: -37,
  },
  {
    id: 'ward409', label: '409 病房', zoneId: 'inpatient', corridor: 'main', side: 1, door: 12,
    x0: 3.8, x1: 15, z0: 6.5, z1: 17.5, walk0: 2.4, bed: true, bedX: 10.7, bedZ: 12,
  },
  {
    id: 'ward411', label: '411 病房', zoneId: 'inpatient', corridor: 'main', side: -1, door: 50,
    x0: -15, x1: -3.8, z0: 44.5, z1: 55.5, walk0: -2.4, bed: true, bedX: -10.7, bedZ: 50,
  },
  {
    id: 'ward413', label: '413 病房', zoneId: 'inpatient', corridor: 'main', side: 1, door: 64,
    x0: 3.8, x1: 15, z0: 58.5, z1: 69.5, walk0: 2.4, bed: true, bedX: 10.7, bedZ: 64,
  },
  {
    id: 'therapy', label: '康复治疗室', zoneId: 'rehabilitation', corridor: 'cross', side: -1, door: -36,
    corridorZ: 40, x0: -40, x1: -32, z0: 24, z1: 34.5, walk0: 36.5, bed: false,
  },
  {
    id: 'physio', label: '理疗室', zoneId: 'rehabilitation', corridor: 'cross', side: -1, door: -26,
    corridorZ: 40, x0: -30, x1: -22, z0: 24, z1: 34.5, walk0: 36.5, bed: false,
  },
  {
    id: 'cafeteria', label: '职工食堂', zoneId: 'cafeteria', corridor: 'cross', side: -1, door: -16,
    corridorZ: 40, x0: -20, x1: -12, z0: 24, z1: 34.5, walk0: 36.5, bed: false,
  },
  {
    id: 'staffLounge', label: '员工休息室', zoneId: 'staff', corridor: 'cross', side: 1, door: 16,
    corridorZ: 40, x0: 12, x1: 20, z0: 45.5, z1: 56, walk0: 43.5, bed: false,
  },
  {
    id: 'records', label: '病案档案室', zoneId: 'staff', corridor: 'cross', side: 1, door: 26,
    corridorZ: 40, x0: 22, x1: 30, z0: 45.5, z1: 56, walk0: 43.5, bed: false,
  },
  {
    id: 'logistics', label: '后勤器材室', zoneId: 'logistics', corridor: 'cross', side: 1, door: 36,
    corridorZ: 40, x0: 32, x1: 40, z0: 45.5, z1: 56, walk0: 43.5, bed: false,
  },
  {
    id: 'reception', label: '门诊服务台', zoneId: 'lobby', corridor: 'main', side: -1, door: -58,
    x0: -15, x1: -3.8, z0: -63.5, z1: -52.5, walk0: -2.4, bed: false,
  },
  {
    id: 'ward415', label: '415 病房', zoneId: 'inpatient', corridor: 'main', side: -1, door: 20,
    x0: -15, x1: -3.8, z0: 14.5, z1: 25.5, walk0: -2.4, bed: true, bedX: -10.7, bedZ: 20,
  },
  {
    id: 'rehabGym', label: '康复活动区', zoneId: 'rehabilitation', corridor: 'cross', side: 1, door: -32,
    corridorZ: CROSS_Z, x0: -36, x1: -28, z0: -2.5, z1: 8, walk0: -4.5, bed: false,
  },
  {
    id: 'waitingCentral', label: '住院候诊区', zoneId: 'nursing_station', corridor: 'cross', side: -1, door: 32,
    corridorZ: CROSS_Z, x0: 28, x1: 36, z0: -24, z1: -12.5, walk0: -11.5, bed: false,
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
  const cross = crossCorridorAt(r.corridorZ ?? CROSS_Z);
  return { axis: 'z', wall: cross.z + r.side * cross.halfWidth, door: r.door, side: r.side };
}
