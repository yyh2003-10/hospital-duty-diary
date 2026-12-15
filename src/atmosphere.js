import * as THREE from 'three';
import { ROOMS, CROSS_CORRIDORS, CORRIDOR_HALF_W, CORRIDOR_HALF_L, WALL_H, crossCorridorAt, doorWall } from './config.js';

/* ============================================================
 * 阶段 A2：医院分区识别与场景细节（以可读、不累眼为前提）
 *   - 分区色：门诊蓝 / 急诊红 / 影像青 / 食堂橙 / 康复绿 / 病房暖米色，
 *     用医院导视系统的方式做区分，不做夸张的都市夜店风
 *   - 彩色灯箱门牌：每个房间门头一块柔和发光的分区色标识 + 轻微光晕
 *   - 材质细节：地面导视色带、污渍、少量湿拖水迹反光、房间地面分区染色
 *   - 氛围：少量漂浮尘埃、地面淡雾、个别灯管轻微闪烁（不影响角色可读性）
 * 低画质档：只保留廉价元素（灯箱、色带、房间染色、光晕），不加重灯光/粒子
 * ============================================================ */

export const ZONE_PALETTE = {
  outpatient: 0x5f9ee8,
  emergency: 0xe8574a,
  imaging: 0x42b9de,
  cafeteria: 0xe09a4e,
  rehabilitation: 0x4fb878,
  inpatient: 0xe6c08a,
  pharmacy: 0x53c496,
  treatment: 0x9cbde0,
  staff: 0xdcb866,
  logistics: 0xde945a,
  lobby: 0xe0b45c,
  nursing_station: 0x4fb8b0,
};

export const ZONE_CSS = {
  outpatient: '#3f86d8',
  emergency: '#d94a3a',
  imaging: '#2fb6d9',
  cafeteria: '#e39a45',
  rehabilitation: '#3fa86a',
  inpatient: '#d9b070',
  pharmacy: '#3fb58c',
  treatment: '#7fa8cf',
  staff: '#d9b35a',
  logistics: '#d98a4a',
  lobby: '#d9b04a',
  nursing_station: '#2fa8a0',
};

const NEON_LABEL = {
  ward401: '401', ward403: '403', ward405: '405', ward407: '407',
  ward409: '409', ward411: '411', ward413: '413', ward415: '415',
  pharmacy: '药房', treat: '处置室', office: '医生办', rescue: '抢救室',
  clinicNorth: '门诊', triage: '急诊', imaging: '影像', labNorth: '检验',
  consultNorth: '专科', waitingNorth: '候诊', therapy: '康复', physio: '理疗',
  cafeteria: '食堂', staffLounge: '休息', records: '档案', logistics: '后勤',
  reception: '服务台', rehabGym: '康复区', waitingCentral: '候诊',
};

// 房间地面按分区轻微染色，让每个区域一眼可辨
export function zoneTintColor(zoneId) {
  const base = new THREE.Color(0xe4e8df);
  const pal = ZONE_PALETTE[zoneId];
  if (pal === undefined) return 0xe4e8df;
  return base.lerp(new THREE.Color(pal), 0.3).getHex();
}

function makeSoftTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(64, 64, 2, 64, 64, 62);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.45, 'rgba(255,255,255,0.42)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeStainTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const x = c.getContext('2d');
  for (let i = 0; i < 9; i++) {
    const gx = 34 + Math.random() * 60, gy = 34 + Math.random() * 60, gr = 12 + Math.random() * 34;
    const g = x.createRadialGradient(gx, gy, 1, gx, gy, gr);
    g.addColorStop(0, 'rgba(0,0,0,0.55)'); g.addColorStop(1, 'rgba(0,0,0,0)');
    x.fillStyle = g; x.fillRect(0, 0, 128, 128);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function makeNeonTexture(text, css) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 144;
  const x = c.getContext('2d');
  x.textAlign = 'center'; x.textBaseline = 'middle';
  const font = `bold ${text.length > 3 ? 72 : 92}px "Microsoft YaHei", "PingFang SC", sans-serif`;
  x.font = font;
  // 柔和灯箱字：分区色外发光 + 米白亮芯
  x.shadowColor = css; x.shadowBlur = 22; x.fillStyle = css;
  x.fillText(text, 256, 76); x.fillText(text, 256, 76);
  x.shadowBlur = 6; x.shadowColor = '#ffffff';
  x.fillStyle = '#f6f3ea';
  x.globalAlpha = 0.9; x.fillText(text, 256, 76); x.globalAlpha = 1;
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// 灰尘/雾气用的圆点贴图（带透明通道）
function makeDustTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 32;
  const x = c.getContext('2d');
  const g = x.createRadialGradient(16, 16, 0, 16, 16, 15);
  g.addColorStop(0, 'rgba(255,255,255,0.9)');
  g.addColorStop(0.5, 'rgba(255,255,255,0.35)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 32, 32);
  return new THREE.CanvasTexture(c);
}

export function createAtmosphere(options = {}) {
  const world = options.world;
  const camera = options.camera;
  const lightFixtures = options.lightFixtures || [];
  const quality = options.quality || 'high';
  const heavy = quality !== 'low';
  const extraLights = quality === 'high';
  const softTex = makeSoftTexture();
  const stainTex = makeStainTexture();
  const dustTex = makeDustTexture();
  const rand = (a, b) => a + Math.random() * (b - a);

  const signs = [];
  const pools = [];
  const zoneLights = [];
  const flickerFixtures = [];
  const mistPlanes = [];
  let dust = null;
  let emergencyOn = false;
  let emergencyMix = 0;
  let time = 0;

  /* ---------------- 1. 分区灯光 ---------------- */
  // 控制点光源总数（前向渲染每个光源都会增加片元开销，影响操作响应）：
  // 高端档仅加 4 盏分区补光，中档 2 盏，低档不加
  const LIGHT_SPECS = [
    [-26, -48, 0x8fb8ff, 26, 34],   // 北翼：门诊蓝
    [26, -48, 0x66c8e8, 22, 32],    // 北翼：影像青
    [26, CROSS_CORRIDORS[1].z, 0xffb49a, 24, 34], // 中翼：抢救/治疗暖红
    [-26, 40, 0xffb86a, 24, 34],    // 南翼：食堂/康复暖橙
  ];
  if (heavy) {
    const specs = extraLights ? LIGHT_SPECS : [
      [-26, -48, 0x8fb8ff, 24, 32],
      [-26, 40, 0xffb86a, 22, 32],
    ];
    for (const [x, z, color, intensity, dist] of specs) {
      const l = new THREE.PointLight(color, intensity, dist, 1.5);
      l.position.set(x, 2.78, z);
      world.add(l);
      zoneLights.push({ light: l, base: intensity });
    }
  }

  /* ---------------- 2. 霓虹门牌 + 光晕 + 地面反光 ---------------- */
  const glowGeo = new THREE.PlaneGeometry(1, 1);
  function addPool(x, z, hex, radius, opacity, scaleX = 1, scaleZ = 1) {
    const mat = new THREE.MeshBasicMaterial({
      map: softTex, color: hex, transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const m = new THREE.Mesh(glowGeo, mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.022, z);
    m.scale.set(radius * 2 * scaleX, radius * 2 * scaleZ, 1);
    m.renderOrder = 2;
    world.add(m);
    pools.push({ mesh: m, base: opacity });
    return m;
  }
  function addHalo(x, y, z, hex, scale, opacity) {
    const mat = new THREE.SpriteMaterial({
      map: softTex, color: hex, transparent: true, opacity,
      blending: THREE.AdditiveBlending, depthWrite: false,
    });
    const s = new THREE.Sprite(mat);
    s.position.set(x, y, z);
    s.scale.setScalar(scale);
    world.add(s);
    return s;
  }

  // 每个可进入房间的门头：霓虹字牌（按分区配色）
  let signIndex = 0;
  for (const r of ROOMS) {
    const label = NEON_LABEL[r.id] || r.label;
    const css = ZONE_CSS[r.zoneId] || '#9fd0ff';
    const hex = ZONE_PALETTE[r.zoneId] || 0x9fd0ff;
    const dw = doorWall(r);
    const tex = makeNeonTexture(label, css);
    const group = new THREE.Group();
    const width = label.length > 3 ? 1.85 : 1.55;
    const board = new THREE.Mesh(
      new THREE.BoxGeometry(width + 0.16, 0.56, 0.05),
      new THREE.MeshStandardMaterial({ color: 0x1c2a33, roughness: 0.6, metalness: 0.25, envMapIntensity: 0.5 })
    );
    const planeMat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    planeMat.color.setScalar(1.35); // 略高于普通材质的亮度，柔和自发光但不过曝
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(width, 0.44), planeMat);
    plane.position.z = 0.032;
    group.add(board, plane);
    group.position.set(0, 2.74, 0);

    let fx, fz, faceYaw;
    if (dw.axis === 'x') {
      fx = r.side * (CORRIDOR_HALF_W - 0.165);
      fz = r.door;
      faceYaw = r.side > 0 ? -Math.PI / 2 : Math.PI / 2;
    } else {
      const corridor = crossCorridorAt(r.corridorZ ?? CROSS_CORRIDORS[1].z);
      fx = r.door;
      fz = corridor.z + r.side * (corridor.halfWidth - 0.165);
      faceYaw = r.side > 0 ? Math.PI : 0;
    }
    group.position.set(fx, 2.74, fz);
    group.rotation.y = faceYaw;
    world.add(group);

    // 朝向走廊的轻微光晕与门口地面反光（克制强度，不抢角色和敌人的可读性）
    const nx = Math.sin(faceYaw) * 0.22, nz = Math.cos(faceYaw) * 0.22;
    const halo = addHalo(fx + nx, 2.74, fz + nz, hex, 1.6, 0.2);
    const px = fx + Math.sin(faceYaw) * 0.75, pz = fz + Math.cos(faceYaw) * 0.75;
    const pool = addPool(px, pz, hex, 1.35, 0.16, dw.axis === 'x' ? 0.85 : 1.15, dw.axis === 'x' ? 1.15 : 0.85);

    signs.push({
      planeMat, halo, pool, board,
      phase: rand(0, 10), speed: rand(0.8, 1.8),
      broken: false, // 医院灯箱保持稳定：不做接触不良闪烁
      baseHalo: 0.2, basePool: 0.16,
      baseColor: 1.35,
    });
    signIndex++;
  }

  // 主走廊两端与护士站的大字导视灯箱，作为远景锚点
  function addBigNeon(text, css, hex, x, y, z, ry, scale = 1.35) {
    const tex = makeNeonTexture(text, css);
    const mat = new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false });
    mat.color.setScalar(1.45);
    const m = new THREE.Mesh(new THREE.PlaneGeometry(2.4, 0.68), mat);
    m.position.set(x, y, z);
    m.rotation.y = ry;
    world.add(m);
    const nx = Math.sin(ry), nz = Math.cos(ry);
    const halo = addHalo(x + nx * 0.25, y, z + nz * 0.25, hex, 2.3 * scale, 0.18);
    const pool = addPool(x + nx * 1.0, z + nz * 1.0, hex, 2.0, 0.12);
    signs.push({
      planeMat: mat, halo, pool, board: null,
      phase: rand(0, 10), speed: rand(0.8, 1.6), broken: false,
      baseHalo: 0.18, basePool: 0.12, baseColor: 1.45,
    });
  }
  addBigNeon('门诊 · 急诊', ZONE_CSS.outpatient, ZONE_PALETTE.outpatient, 0, 2.72, -CORRIDOR_HALF_L + 0.24, 0);
  addBigNeon('康复 · 食堂', ZONE_CSS.cafeteria, ZONE_PALETTE.cafeteria, 0, 2.72, CORRIDOR_HALF_L - 0.24, Math.PI);
  addBigNeon('护士站', ZONE_CSS.nursing_station, ZONE_PALETTE.nursing_station, -CORRIDOR_HALF_W + 0.22, 2.86, 2, Math.PI / 2, 1.1);

  // 天花板灯管柔和光晕（所有画质档，Sprite 很便宜）
  for (let z = -CORRIDOR_HALF_L + 5; z < CORRIDOR_HALF_L; z += 5.6) {
    addHalo(0, WALL_H - 0.2, z, 0xfff0d8, 1.3, 0.13);
  }
  for (const corridor of CROSS_CORRIDORS) {
    for (let x = -corridor.halfLength + 4; x < corridor.halfLength; x += 5.6) {
      if (Math.abs(x) < CORRIDOR_HALF_W + 0.6) continue;
      addHalo(x, WALL_H - 0.2, corridor.z, 0xfff0d8, 1.3, 0.12);
    }
  }

  /* ---------------- 3. 地面细节：导向色带、污渍、积水 ---------------- */
  // 分区导向色带：主走廊三段 + 三条横廊，颜色对应分区
  function addStripe(x, z, w, d, hex, opacity = 0.78) {
    const mat = new THREE.MeshStandardMaterial({
      color: hex, roughness: 0.55, metalness: 0.0, transparent: true, opacity,
      envMapIntensity: 0.4, depthWrite: false,
    });
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x, 0.019, z);
    world.add(m);
    return m;
  }
  // 主走廊两侧边线（避开中间导向带）
  const edge = 1.35;
  // 北段导视蓝（-72 ~ -12）
  addStripe(edge, -42, 0.22, 60, 0x5f9ee8, 0.82); addStripe(-edge, -42, 0.22, 60, 0x5f9ee8, 0.82);
  // 中段暖米色（-12 ~ 20）
  addStripe(edge, 4, 0.22, 32, 0xe6c08a, 0.8); addStripe(-edge, 4, 0.22, 32, 0xe6c08a, 0.8);
  // 南段导视橙（20 ~ 72）
  addStripe(edge, 46, 0.22, 52, 0xe09a4e, 0.82); addStripe(-edge, 46, 0.22, 52, 0xe09a4e, 0.82);
  // 横廊边线：北翼蓝 / 中翼暖红 / 南翼绿
  const wingColors = [0x5f9ee8, 0xe0745c, 0x4fb878];
  CROSS_CORRIDORS.forEach((corridor, i) => {
    const z0 = corridor.z - 2.9, z1 = corridor.z + 2.9;
    for (const z of [z0, z1]) {
      for (const dir of [-1, 1]) {
        const start = dir * (CORRIDOR_HALF_W + 0.6);
        const len = corridor.halfLength - CORRIDOR_HALF_W - 1.0;
        addStripe(start + dir * len / 2, z, len, 0.2, wingColors[i], 0.78);
      }
    }
  });

  // 地面污渍与鞋印（沿走廊随机分布）
  const stainSpots = [];
  for (let i = 0; i < 26; i++) {
    const onMain = i % 2 === 0;
    let x, z;
    if (onMain) { x = rand(-CORRIDOR_HALF_W + 0.8, CORRIDOR_HALF_W - 0.8); z = rand(-CORRIDOR_HALF_L + 4, CORRIDOR_HALF_L - 4); }
    else { const c = CROSS_CORRIDORS[i % CROSS_CORRIDORS.length]; x = rand(-c.halfLength + 4, c.halfLength - 4); z = c.z + rand(-c.halfWidth + 0.8, c.halfWidth - 0.8); }
    if (Math.abs(x) < 3.6 && z > 18 && z < 28) continue; // 避开护士站附近主要活动区
    stainSpots.push([x, z]);
  }
  if (heavy) {
    for (const [x, z] of stainSpots) {
      const mat = new THREE.MeshBasicMaterial({ map: stainTex, transparent: true, opacity: rand(0.14, 0.3), depthWrite: false });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(rand(1.1, 2.4), rand(0.9, 2.0)), mat);
      m.rotation.x = -Math.PI / 2; m.rotation.z = rand(0, Math.PI * 2);
      m.position.set(x, 0.013, z);
      world.add(m);
    }
    // 湿地面水渍：低粗糙度反射环境光 + 附近霓虹色
    let puddles = 0;
    for (const [x, z] of stainSpots) {
      if (puddles >= 9) break;
      if (puddles % 2 === 0 && Math.abs(x) > CORRIDOR_HALF_W) {
        // 主走廊水渍需要离灯近一点，随机跳过一部分
        if (Math.random() < 0.45) continue;
      }
      // 拖地后的薄水迹：低粗糙度反射环境光，形状柔和，不像黑坑
      const mat = new THREE.MeshStandardMaterial({
        map: softTex, color: 0x3a4650, roughness: 0.12, metalness: 0.15,
        transparent: true, opacity: 0.34, envMapIntensity: 1.5, depthWrite: false,
      });
      const m = new THREE.Mesh(new THREE.PlaneGeometry(rand(1.4, 2.8), rand(1.0, 1.9)), mat);
      m.rotation.x = -Math.PI / 2;
      m.position.set(x + rand(-1.2, 1.2), 0.021, z + rand(-1.4, 1.4));
      world.add(m);
      puddles++;
    }
  }

  // 每个房间天花板分区色灯板（所有档位）
  for (const r of ROOMS) {
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const w = Math.min(r.x1 - r.x0, r.z1 - r.z0) * 0.42;
    const hex = ZONE_PALETTE[r.zoneId] || 0xdfe8ff;
    const mat = new THREE.MeshBasicMaterial({ color: new THREE.Color(hex).multiplyScalar(0.82) });
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(w, w * 0.55), mat);
    panel.rotation.x = Math.PI / 2;
    panel.position.set(cx, WALL_H - 0.03, cz);
    world.add(panel);
  }

  /* ---------------- 4. 氛围粒子：尘埃 + 地面薄雾 ---------------- */
  if (heavy) {
    const COUNT = 80;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(COUNT * 3);
    const vel = new Float32Array(COUNT * 3);
    const rangeX = 14, rangeY = 2.9, rangeZ = 14;
    for (let i = 0; i < COUNT; i++) {
      pos[i * 3] = rand(-rangeX / 2, rangeX / 2);
      pos[i * 3 + 1] = rand(0.15, rangeY);
      pos[i * 3 + 2] = rand(-rangeZ / 2, rangeZ / 2);
      vel[i * 3] = rand(-0.06, 0.06);
      vel[i * 3 + 1] = rand(0.01, 0.05);
      vel[i * 3 + 2] = rand(-0.06, 0.06);
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    const mat = new THREE.PointsMaterial({
      color: 0xe8f1ff, size: 0.032, map: dustTex, transparent: true, opacity: 0.34,
      depthWrite: false, blending: THREE.AdditiveBlending, sizeAttenuation: true,
    });
    dust = new THREE.Points(geo, mat);
    dust.frustumCulled = false;
    world.add(dust);

    // 地面淡雾：贴近地面缓缓漂移的极薄一层（只加空气感，不遮挡角色）
    const mistMat = new THREE.MeshBasicMaterial({
      map: softTex, color: 0xd6e2ee, transparent: true, opacity: 0.028,
      depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const mistSpots = [
      [0, -40, 9, 5], [0, -18, 9, 5], [2, 4, 8, 4], [0, 30, 9, 5], [0, 58, 9, 5],
      [-28, -48, 10, 5], [28, -48, 10, 5], [-26, CROSS_CORRIDORS[1].z, 10, 5], [28, CROSS_CORRIDORS[1].z, 10, 5],
      [-26, 40, 10, 5], [22, 40, 10, 5],
    ];
    for (let i = 0; i < mistSpots.length; i++) {
      const [x, z, w, d] = mistSpots[i];
      const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mistMat.clone());
      m.rotation.x = -Math.PI / 2;
      m.position.set(x, 0.32, z);
      m.renderOrder = 1;
      world.add(m);
      mistPlanes.push({ mesh: m, baseX: x, baseOpacity: 0.022 + (i % 3) * 0.008, phase: i * 1.7 });
    }
  }

  // 选两盏主走廊灯管做极轻微的亮度呼吸（不闪烁熄灭，避免分散战斗注意力）
  for (let i = 3; i < lightFixtures.length; i += 14) {
    if (flickerFixtures.length < 2) flickerFixtures.push({ mesh: lightFixtures[i], phase: i * 0.7 });
  }

  /* ---------------- 更新 ---------------- */
  const tmp = new THREE.Vector3();
  function update(dt, cam) {
    time += dt;
    emergencyMix += ((emergencyOn ? 1 : 0) - emergencyMix) * Math.min(1, dt * 5);

    // 灯箱标识：只有非常轻微的亮度呼吸，保持稳定易读
    for (const s of signs) {
      const level = 0.96 + 0.04 * Math.sin(time * s.speed + s.phase);
      s.planeMat.color.setScalar(s.baseColor * level);
      s.halo.material.opacity = s.baseHalo * level * (1 - emergencyMix * 0.35);
      s.pool.material.opacity = s.basePool * (0.8 + 0.2 * level) * (1 - emergencyMix * 0.5);
    }
    // 分区补光：警报时压暗
    for (const z of zoneLights) {
      z.light.intensity = z.base * (1 - emergencyMix * 0.55);
    }
    // 个别灯管轻微亮度呼吸
    for (const f of flickerFixtures) {
      if (!f.mesh || !f.mesh.material || !f.mesh.material.emissiveIntensity) continue;
      if (!emergencyOn) f.mesh.material.emissiveIntensity = 1.55 * (0.9 + 0.1 * Math.sin(time * 1.6 + f.phase));
    }
    // 地面薄雾缓缓漂移
    for (const m of mistPlanes) {
      m.mesh.position.x = m.baseX + Math.sin(time * 0.22 + m.phase) * 1.3;
      m.mesh.material.opacity = m.baseOpacity * (0.75 + 0.25 * Math.sin(time * 0.5 + m.phase));
    }
    // 尘埃：围绕相机缓飘并循环
    if (dust && cam) {
      const arr = dust.geometry.attributes.position.array;
      const cx = cam.position.x, cz = cam.position.z;
      const rx = 14, rz = 14, ry = 2.9;
      for (let i = 0; i < arr.length; i += 3) {
        arr[i] += (Math.sin(time * 0.4 + i) * 0.02 + 0.02) * dt;
        arr[i + 1] += 0.03 * dt;
        arr[i + 2] += (Math.cos(time * 0.33 + i * 0.7) * 0.02) * dt;
        if (arr[i + 1] > ry) arr[i + 1] = 0.15;
        // 保持在相机附近范围内（环绕）
        if (arr[i] < cx - rx / 2) arr[i] += rx;
        else if (arr[i] > cx + rx / 2) arr[i] -= rx;
        if (arr[i + 2] < cz - rz / 2) arr[i + 2] += rz;
        else if (arr[i + 2] > cz + rz / 2) arr[i + 2] -= rz;
      }
      dust.geometry.attributes.position.needsUpdate = true;
    }
  }

  function setEmergency(on) {
    emergencyOn = !!on;
  }

  return { update, setEmergency, zoneLights, signs, pools, heavy, updateCameraTarget: tmp };
}
