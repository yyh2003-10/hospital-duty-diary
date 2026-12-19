import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkinnedModel } from 'three/addons/utils/SkeletonUtils.js';
import { AV, L, STORY, AMBIENT_DEFS, CROWD_DEFS, ENEMY_DEFS, FAMILY_NAMES, PLACES, TASKS, EVENT_TEXT, ITEM_DEFS } from './data.js';
import { createBrain, remember, tickBrain, decide, lineFor } from './npc.js';
import { createEventManager, triggerEvent, pacifyEvent, resolveEventHandling, eventHandlingOptions, updateEvents, eventAt, eventsLogOf, EVENT_DEFS } from './events.js';
import { CORRIDOR_HALF_W, CORRIDOR_HALF_L, WALL_H, CROSS_HALF_L, CROSS_HALF_W, CROSS_Z, CROSS_CORRIDORS, crossCorridorRects, crossCorridorAt, ROOMS, roomWalkRect, doorWall } from './config.js';
import { lineBlocked, routeTo, blockRoomWallCrossing } from './nav.js';
import { createPushableSystem } from './pushables.js';
import { createReaction, feedReactionEvent, updateReaction, forceDeescalate } from './npc_reactions.js';
import { identityForRole } from './npc_profiles.js';
import { createStoryRuntime, noteSharedEvent, selectEvent, startEvent, resolveChoice, availableChoices, effectSummary, storySummary } from './story_event_graph.js';
import { animateEnemyWalk, animateEnemyStagger, animateEnemyBlock } from './enemy_motion.js';
import { nextTaskOptions as nextTaskIndices } from './task_flow.js';
import { shiftForWins, nextShiftInfo, eventWeights, pickWeightedId, pickFocusTask, titleForRun, runSummary, focusOutcome } from './shift.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import { createPostFX, detectQualityTier } from './postfx.js';
import { createAtmosphere, zoneTintColor } from './atmosphere.js';
import { installTestHooks } from './testhooks.js';
import { LOADOUT_IDS, isCarryable, maxChargesFor, refillTimeFor, pickSlot, cycleSlot } from './loadout.js';
import { CHALLENGE_DEFS, createChallenge, nextChallengeDef, startChallenge, registerKill, updateChallenge , challengePoolFor} from './challenge.js';
import { loadRecord, saveRecord, recordRun, recordChallenge, clearRecord, formatRecord, createEmptyRecord } from './save.js';
import { nextMusicState, MUSIC_DEFS, ambientForZone } from './music.js';
import { loadSettings, saveSettings, resolveQuality, touchScaleVar, QUALITY_OPTIONS, TOUCH_SCALES } from './settings.js';

/* ============================================================
 * 《熬过值班》 V2 —— 夜班护士生存动作游戏（Web 3D）
 * 视觉升级：实时投影 / 程序化贴图 / 精细人物 / 打击特效
 * ============================================================ */
'use strict';

/* ---------------- 工具 ---------------- */
const rand = (a, b) => a + Math.random() * (b - a);
const randInt = (a, b) => Math.floor(rand(a, b + 1));
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;
const TAU = Math.PI * 2;

const nurseModelLoader = new GLTFLoader();
const nurseModelPromise = nurseModelLoader.loadAsync('/models/hospital/NurseWhiteTunic.glb');
const whiteTrouserTextureCache = new WeakMap();
const nurseModelRigs = new Set();

function setNurseMotion(rig, name) {
  if (!rig.modelActions) return false;
  const next = name ? rig.modelActions[name] : null;
  if (next === rig.modelAction) return !!next;
  if (!next) {
    rig.modelMixer.stopAllAction();
    rig.modelMixer.update(0);
    rig.modelAction = null;
    return false;
  }
  if (rig.modelAction) rig.modelAction.crossFadeTo(next, 0.16, true);
  else next.reset().fadeIn(0.16);
  next.play();
  rig.modelAction = next;
  return true;
}

function makeWhiteTrouserTexture(sourceTexture) {
  if (!sourceTexture?.image) return sourceTexture;
  const sourceImage = sourceTexture.image;
  if (whiteTrouserTextureCache.has(sourceImage)) return whiteTrouserTextureCache.get(sourceImage);
  const width = sourceImage.width || sourceImage.videoWidth || 1;
  const height = sourceImage.height || sourceImage.videoHeight || 1;
  const canvas = document.createElement('canvas');
  canvas.width = width; canvas.height = height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  context.drawImage(sourceImage, 0, 0, width, height);
  const pixels = context.getImageData(0, 0, width, height);
  for (let i = 0; i < pixels.data.length; i += 4) {
    const luminance = pixels.data[i] * 0.299 + pixels.data[i + 1] * 0.587 + pixels.data[i + 2] * 0.114;
    const white = Math.round(222 + 33 * luminance / 255);
    pixels.data[i] = white; pixels.data[i + 1] = white; pixels.data[i + 2] = white;
  }
  context.putImageData(pixels, 0, 0);
  const texture = sourceTexture.clone();
  texture.image = canvas;
  texture.needsUpdate = true;
  whiteTrouserTextureCache.set(sourceImage, texture);
  return texture;
}

function addNurseCap(headBone) {
  if (!headBone) return;
  const cap = new THREE.Group();
  const white = M(0xfafbf7, { roughness: 0.78 });
  const crown = new THREE.Mesh(new THREE.SphereGeometry(0.105, 16, 8, 0, TAU, 0, Math.PI * 0.56), white);
  crown.position.y = 0.105;
  crown.scale.y = 0.72;
  cap.add(crown);
  const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.018, 16), white);
  brim.position.y = 0.087;
  cap.add(brim);
  const crossMat = M(0xc23b2e, { roughness: 0.55 });
  const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.012, 0.008), crossMat);
  const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.045, 0.008), crossMat);
  crossH.position.set(0, 0.112, 0.102);
  crossV.position.copy(crossH.position);
  cap.add(crossH, crossV);
  cap.position.set(0, 0.105, 0.005);
  cap.rotation.x = -0.08;
  cap.traverse(object => { if (object.isMesh) object.castShadow = true; });
  headBone.add(cap);
}

function attachNurseModel(rig) {
  nurseModelPromise.then(gltf => {
    if (!rig.root.parent && rig !== player.rig) return;
    const model = cloneSkinnedModel(gltf.scene);
    model.scale.setScalar(1.1);
    model.traverse(object => {
      if (!object.isMesh) return;
      object.castShadow = true;
      object.receiveShadow = true;
      const sourceMaterials = Array.isArray(object.material) ? object.material : [object.material];
      const materials = sourceMaterials.map(source => {
        const material = source.clone();
        if (material.name === 'Trouser_Navy') {
          material.color.set(0xffffff);
          material.map = makeWhiteTrouserTexture(material.map);
          material.roughness = Math.max(material.roughness || 0, 0.84);
        } else if (material.name === 'Trim_Navy') {
          material.color.set(0x85aaa6);
          material.map = makeWhiteTrouserTexture(material.map);
          material.roughness = Math.max(material.roughness || 0, 0.78);
        }
        rig.mats.push(material);
        return material;
      });
      object.material = Array.isArray(object.material) ? materials : materials[0];
    });

    const bone = name => model.getObjectByName(name);
    const joints = {
      upper: bone('Chest'),
      armL: bone('UpperArm_L'), armR: bone('UpperArm_R'),
      elbowL: bone('LowerArm_L'), elbowR: bone('LowerArm_R'),
      legL: bone('UpperLeg_L'), legR: bone('UpperLeg_R'),
      kneeL: bone('LowerLeg_L'), kneeR: bone('LowerLeg_R'),
      itemHandR: bone('Hand_R'),
    };
    if (Object.values(joints).some(joint => !joint)) return;

    // Put the skinned model under the existing hip pivot so knockdowns still rotate the whole body.
    for (const child of rig.pose.children) {
      if (child !== rig.pose.children[0]) child.visible = false;
    }
    const proceduralBody = rig.pose.children[0];
    for (const child of proceduralBody.children) child.visible = false;
    const oldExtinguisher = rig.extinguisher;
    rig.pose.children[0].add(model);
    Object.assign(rig, joints, { model, modelReady: true });
    addNurseCap(bone('Head'));

    if (oldExtinguisher && rig.itemHandR) {
      oldExtinguisher.removeFromParent();
      oldExtinguisher.position.set(0, -0.045, 0.035);
      oldExtinguisher.scale.setScalar(0.72);
      rig.itemHandR.add(oldExtinguisher);
    }
    const heldItem = rig === player.rig ? player.equippedItem : null;
    if (heldItem) {
      heldItem.mesh.removeFromParent();
      rig.itemHandR.add(heldItem.mesh);
      heldItem.mesh.position.set(0, -0.04, 0.075);
      heldItem.mesh.rotation.set(Math.PI / 2, 0, 0);
      heldItem.mesh.scale.setScalar(1.7);
    }
    const modelMixer = new THREE.AnimationMixer(model);
    const modelActions = Object.fromEntries(gltf.animations.map(clip => [
      clip.name,
      modelMixer.clipAction(clip).setLoop(THREE.LoopRepeat, Infinity),
    ]));
    Object.assign(rig, { modelMixer, modelActions, modelAction: null });
    nurseModelRigs.add(rig);
    setNurseMotion(rig, 'Idle');
  }).catch(error => {
    console.warn('护士模型加载失败，继续使用备用角色外观。', error);
  });
}

function angleDiff(a, b) {
  let d = (b - a) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}

/* 几何体/材质缓存（省内存） */
const geoCache = new Map();
function G(key, make) { if (!geoCache.has(key)) geoCache.set(key, make()); return geoCache.get(key); }
// E4 材质分级：按用途给默认 roughness/metalness/envMapIntensity，GTA5 式微表面差异
//   glossy（瓷砖/玻璃/金属）低粗糙高反射；matte（布面/纸面）高粗糙无反射；skin 介于其间带轻微次表面感（仅调 env）。
const MAT_TIERS = {
  glossy: { roughness: 0.32, metalness: 0.08, envMapIntensity: 0.85 },
  metal: { roughness: 0.38, metalness: 0.78, envMapIntensity: 0.9 },
  matte: { roughness: 0.92, metalness: 0.0, envMapIntensity: 0.18 },
  skin: { roughness: 0.62, metalness: 0.0, envMapIntensity: 0.38 },
  plastic: { roughness: 0.55, metalness: 0.02, envMapIntensity: 0.5 },
};
const MAT_TIER_COUNT = { glossy: 0, metal: 0, matte: 0, skin: 0, plastic: 0 }; // E5 迁移计数（快照暴露）
function M(c, opt = {}) {
  const tier = opt.tier ? MAT_TIERS[opt.tier] : null;
  if (tier) MAT_TIER_COUNT[opt.tier] = (MAT_TIER_COUNT[opt.tier] || 0) + 1;
  if (opt.tier) delete opt.tier;
  return new THREE.MeshStandardMaterial(Object.assign({ color: c, roughness: 0.82, metalness: 0.04, envMapIntensity: 0.42 }, tier || {}, opt));
}

/* ---------------- 程序化纹理 ---------------- */
function cv(w, h) { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; }

function makeFloorTexture() {
  const c = cv(512, 512), x = c.getContext('2d');
  x.fillStyle = '#c9d3cc'; x.fillRect(0, 0, 512, 512);
  // 每块瓷砖轻微色差
  for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
    x.fillStyle = `rgba(${(200+randInt(-8,8))},${(212+randInt(-8,8))},${(205+randInt(-8,8))},0.55)`;
    x.fillRect(i * 64, j * 64, 64, 64);
  }
  // 灰缝
  x.strokeStyle = 'rgba(140,155,148,0.85)'; x.lineWidth = 2;
  for (let i = 0; i <= 8; i++) {
    x.beginPath(); x.moveTo(i * 64, 0); x.lineTo(i * 64, 512); x.stroke();
    x.beginPath(); x.moveTo(0, i * 64); x.lineTo(512, i * 64); x.stroke();
  }
  // 石粉斑点
  for (let i = 0; i < 900; i++) {
    x.fillStyle = Math.random() < 0.5 ? 'rgba(90,110,100,0.05)' : 'rgba(255,255,255,0.07)';
    x.fillRect(rand(0, 512), rand(0, 512), rand(1, 2.6), rand(1, 2.6));
  }
  // 淡淡的脚印污渍
  for (let i = 0; i < 7; i++) {
    const g = x.createRadialGradient(rand(0, 512), rand(0, 512), 2, rand(0, 512), rand(0, 512), rand(18, 42));
    g.addColorStop(0, 'rgba(110,125,115,0.05)'); g.addColorStop(1, 'rgba(110,125,115,0)');
    x.fillStyle = g; x.fillRect(0, 0, 512, 512);
  }
  return mkTex(c);
}
function makeWallTexture() {
  const c = cv(256, 256), x = c.getContext('2d');
  x.fillStyle = '#e9ece4'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 500; i++) {
    x.fillStyle = Math.random() < 0.5 ? 'rgba(120,130,120,0.025)' : 'rgba(255,255,255,0.035)';
    x.fillRect(rand(0, 256), rand(0, 256), rand(1, 3), rand(1, 3));
  }
  // 竖向接缝
  x.strokeStyle = 'rgba(150,160,150,0.28)'; x.lineWidth = 2;
  x.beginPath(); x.moveTo(128, 0); x.lineTo(128, 256); x.stroke();
  // 近地面有轻微清洁擦痕，让大块墙面在斜光下不再像纯色板
  for (let i = 0; i < 38; i++) {
    x.strokeStyle = i % 2 ? 'rgba(105,120,112,0.045)' : 'rgba(255,255,255,0.08)';
    x.lineWidth = rand(1, 2.5);
    x.beginPath();
    const sx = rand(0, 256), sy = rand(190, 254);
    x.moveTo(sx, sy); x.lineTo(sx + rand(4, 28), sy + rand(-2, 2)); x.stroke();
  }
  return mkTex(c);
}
function makeCeilTexture() {
  const c = cv(128, 128), x = c.getContext('2d');
  x.fillStyle = '#eef1ea'; x.fillRect(0, 0, 128, 128);
  for (let i = 0; i < 200; i++) { x.fillStyle = 'rgba(140,150,140,0.03)'; x.fillRect(rand(0, 128), rand(0, 128), 1, 2); }
  return mkTex(c);
}
function makePosterTexture(title, headColor, lineCount) {
  const c = cv(256, 340), x = c.getContext('2d');
  x.fillStyle = '#fafaf6'; x.fillRect(0, 0, 256, 340);
  x.strokeStyle = '#b8bcb4'; x.lineWidth = 6; x.strokeRect(3, 3, 250, 334);
  x.fillStyle = headColor; x.fillRect(10, 10, 236, 54);
  x.fillStyle = '#fff'; x.font = 'bold 30px "Microsoft YaHei", sans-serif';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(title, 128, 38);
  x.fillStyle = '#c8ccc4';
  for (let i = 0; i < lineCount; i++) {
    const w = rand(140, 210);
    x.fillRect((256 - w) / 2, 86 + i * 26, w, 10);
  }
  x.fillStyle = headColor; x.fillRect(96, 86 + lineCount * 26 + 14, 64, 26);
  return mkTex(c);
}
function makeEcgTexture() {
  const c = cv(256, 160), x = c.getContext('2d');
  x.fillStyle = '#0a1410'; x.fillRect(0, 0, 256, 160);
  x.strokeStyle = 'rgba(60,140,100,0.25)'; x.lineWidth = 1;
  for (let i = 0; i < 12; i++) { x.beginPath(); x.moveTo(i * 22, 0); x.lineTo(i * 22, 160); x.stroke(); }
  for (let i = 0; i < 8; i++) { x.beginPath(); x.moveTo(0, i * 22); x.lineTo(256, i * 22); x.stroke(); }
  x.strokeStyle = '#3ef08a'; x.lineWidth = 3; x.beginPath();
  let px = 0, py = 84;
  x.moveTo(px, py);
  while (px < 256) {
    px += rand(10, 22); py = 84 + rand(-6, 6);
    x.lineTo(px, py);
    x.lineTo(px + 4, py - 30); x.lineTo(px + 8, py + 44); x.lineTo(px + 12, py); // QRS波
    px += 14;
  }
  x.stroke();
  x.fillStyle = '#3ef08a'; x.font = 'bold 24px monospace';
  x.fillText('HR 78', 14, 28); x.fillText('SpO₂ 98%', 130, 28);
  return mkTex(c);
}
function makeDoorNumTexture(num) {
  const c = cv(160, 80), x = c.getContext('2d');
  x.fillStyle = '#f4f6f2'; x.fillRect(0, 0, 160, 80);
  x.strokeStyle = '#3a7fb0'; x.lineWidth = 5; x.strokeRect(3, 3, 154, 74);
  x.fillStyle = '#3a7fb0'; x.font = 'bold 40px "Microsoft YaHei"';
  x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillText(num + ' 病房', 80, 42);
  return mkTex(c);
}
function makeSoftTex() {
  const c = cv(64, 64), x = c.getContext('2d');
  const g = x.createRadialGradient(32, 32, 2, 32, 32, 30);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.55, 'rgba(255,255,255,0.5)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g; x.fillRect(0, 0, 64, 64);
  return mkTex(c);
}
function makeStarSpriteTex() {
  const c = cv(64, 64), x = c.getContext('2d');
  x.translate(32, 32);
  x.fillStyle = '#ffd94f'; x.strokeStyle = '#ffae1a'; x.lineWidth = 3;
  x.beginPath();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 === 0 ? 22 : 10;
    const a = -Math.PI / 2 + i * Math.PI / 5;
    x[i === 0 ? 'moveTo' : 'lineTo'](Math.cos(a) * r, Math.sin(a) * r);
  }
  x.closePath(); x.fill(); x.stroke();
  return mkTex(c);
}
function makeHeartTex() {
  const c = cv(64, 64), x = c.getContext('2d');
  x.translate(32, 32);
  x.shadowColor = 'rgba(255,40,80,.85)'; x.shadowBlur = 10;
  x.fillStyle = '#ff3b5c'; x.strokeStyle = '#ffffff'; x.lineWidth = 3.5;
  x.beginPath();
  x.moveTo(0, 20);
  x.bezierCurveTo(-34, -4, -20, -28, 0, -11);
  x.bezierCurveTo(20, -28, 34, -4, 0, 20);
  x.closePath(); x.fill(); x.stroke();
  x.shadowBlur = 0; x.fillStyle = 'rgba(255,255,255,.55)';
  x.beginPath(); x.ellipse(-10, -7, 3.6, 6, -0.5, 0, Math.PI * 2); x.fill();
  return mkTex(c);
}
function mkTex(c) {
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}
function makeReliefTexture(kind) {
  const c = cv(128, 128), x = c.getContext('2d');
  x.fillStyle = '#808080'; x.fillRect(0, 0, 128, 128);
  if (kind === 'tile') {
    // 浅色砖面与略低的灰缝，做很轻的表面起伏
    x.fillStyle = '#777777'; x.fillRect(0, 0, 128, 2); x.fillRect(0, 0, 2, 128);
    x.fillStyle = '#888888';
    for (let i = 0; i < 420; i++) x.fillRect(rand(3, 125), rand(3, 125), rand(1, 2), rand(1, 2));
  } else {
    // 细密的布纹，尺度很浅，只在近看和掠射光下出现
    for (let y = 0; y < 128; y += 4) {
      x.fillStyle = y % 8 ? '#858585' : '#7b7b7b'; x.fillRect(0, y, 128, 1);
    }
    for (let xx = 0; xx < 128; xx += 4) {
      x.fillStyle = xx % 8 ? '#858585' : '#7b7b7b'; x.fillRect(xx, 0, 1, 128);
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
function makeFloorRoughTexture() {
  // 地面粗糙度贴图：瓷砖之间光泽不同，拖痕/水渍处更光滑，让环境反射有变化
  const c = cv(256, 256), x = c.getContext('2d');
  x.fillStyle = '#9a9a9a'; x.fillRect(0, 0, 256, 256);
  for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
    const v = 120 + randInt(-22, 34);
    x.fillStyle = `rgb(${v},${v},${v})`;
    x.fillRect(i * 64, j * 64, 64, 64);
  }
  for (let i = 0; i < 7; i++) {
    const gx = rand(0, 256), gy = rand(0, 256), gr = rand(26, 70);
    const g = x.createRadialGradient(gx, gy, 2, gx, gy, gr);
    g.addColorStop(0, 'rgba(70,70,70,0.55)'); g.addColorStop(1, 'rgba(70,70,70,0)');
    x.fillStyle = g; x.fillRect(0, 0, 256, 256);
  }
  x.strokeStyle = '#d8d8d8'; x.lineWidth = 3;
  for (let i = 0; i <= 4; i++) {
    x.beginPath(); x.moveTo(i * 64, 0); x.lineTo(i * 64, 256); x.stroke();
    x.beginPath(); x.moveTo(0, i * 64); x.lineTo(256, i * 64); x.stroke();
  }
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  return t;
}
const TEX = {
  floor: makeFloorTexture(), wall: makeWallTexture(), ceil: makeCeilTexture(),
  floorRough: makeFloorRoughTexture(),
  floorRelief: makeReliefTexture('tile'), fabricRelief: makeReliefTexture('fabric'),
  soft: makeSoftTex(), star: makeStarSpriteTex(), heart: makeHeartTex(),
  ecg: makeEcgTexture(),
  posters: [
    makePosterTexture('住院须知', '#3a7fb0', 8),
    makePosterTexture('专家门诊时间表', '#2e7d54', 9),
    makePosterTexture('消防安全 一懂三会', '#c23b2e', 6),
    makePosterTexture('手卫生 五时刻', '#3a8a8a', 7),
  ],
};
TEX.floor.wrapS = TEX.floor.wrapT = THREE.RepeatWrapping; TEX.floor.repeat.set(3, 20);
TEX.wall.wrapS = TEX.wall.wrapT = THREE.RepeatWrapping; TEX.wall.repeat.set(14, 1);
TEX.ceil.wrapS = TEX.ceil.wrapT = THREE.RepeatWrapping; TEX.ceil.repeat.set(4, 22);
TEX.floorRelief.repeat.copy(TEX.floor.repeat);
TEX.floorRough.repeat.copy(TEX.floor.repeat);

function makeTextTexture(text, opt = {}) {
  const { w = 512, h = 128, bg = null, color = '#2e7d54', font = 'bold 64px "Microsoft YaHei", sans-serif', border = null } = opt;
  const c = cv(w, h); const x = c.getContext('2d');
  if (bg) { x.fillStyle = bg; x.fillRect(0, 0, w, h); }
  if (border) { x.strokeStyle = border; x.lineWidth = 8; x.strokeRect(4, 4, w - 8, h - 8); }
  x.font = font; x.textAlign = 'center'; x.textBaseline = 'middle';
  x.fillStyle = color; x.fillText(text, w / 2, h / 2 + 4);
  return mkTex(c);
}

/* ---------------- 音效 ---------------- */
const AudioSys = {
  ctx: null, master: null, noiseBuf: null, sprayNodes: null, alarmTimer: null, reverb: null, _stepT: 0,
  init() {
    if (this.ctx) { if (this.ctx.state === 'suspended') this.ctx.resume(); return; }
    try {
      this.ctx = new (window.AudioContext || window.webkitAudioContext)();
      // 总线：音量 → 压缩器（多段音效叠加时不削波）→ 输出
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -18; comp.knee.value = 20; comp.ratio.value = 5;
      comp.attack.value = 0.004; comp.release.value = 0.18;
      comp.connect(this.ctx.destination);
      this.master = this.ctx.createGain();
      this.master.gain.value = 0.42;
      this.master.connect(comp);
      // 走廊混响：短促噪声衰减，让打击和广播有一点空间感
      const conv = this.ctx.createConvolver();
      const ilen = Math.floor(this.ctx.sampleRate * 1.1);
      const ir = this.ctx.createBuffer(2, ilen, this.ctx.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < ilen; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / ilen, 3);
      }
      conv.buffer = ir;
      const wet = this.ctx.createGain(); wet.gain.value = 0.11;
      conv.connect(wet); wet.connect(this.master);
      this.reverb = conv;
      const len = this.ctx.sampleRate;
      this.noiseBuf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
      const d = this.noiseBuf.getChannelData(0);
      for (let i = 0; i < len; i++) d[i] = Math.random() * 2 - 1;
    } catch (e) {}
  },
  // 声音路由：可选左右声像，同时送一份到混响。pan 为 -1..1；dist 为距离衰减 0..1（1=贴身）。
  route(node, pan = 0, dist = 1) {
    if (!this.ctx) return;
    try {
      let tail = node;
      if (pan && this.ctx.createStereoPanner) {
        const p = this.ctx.createStereoPanner(); p.pan.value = clamp(pan, -1, 1);
        node.connect(p); tail = p;
      }
      if (dist < 1) {
        const g = this.ctx.createGain(); g.gain.value = Math.max(0.05, dist);
        tail.connect(g); tail = g;
      }
      tail.connect(this.master);
      if (this.reverb) tail.connect(this.reverb);
    } catch (e) {}
  },
  blip(freq, dur = 0.12, type = 'sine', vol = 0.25, slide = 0, pan = 0, dist = 1) {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      const o = this.ctx.createOscillator(), g = this.ctx.createGain();
      o.type = type; o.frequency.setValueAtTime(freq, t);
      if (slide) o.frequency.exponentialRampToValueAtTime(Math.max(30, freq + slide), t + dur);
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.006);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      o.connect(g); this.route(g, pan, dist);
      o.start(t); o.stop(t + dur + 0.02);
    } catch (e) {}
  },
  noise(dur = 0.1, vol = 0.2, freq = 900, q = 1, pan = 0, dist = 1) {
    if (!this.ctx) return;
    try {
      const t = this.ctx.currentTime;
      const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = freq; f.Q.value = q;
      const g = this.ctx.createGain();
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(vol, t + 0.005);
      g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
      s.connect(f); f.connect(g); this.route(g, pan, dist);
      s.start(t); s.stop(t + dur + 0.02);
    } catch (e) {}
  },
  // 打击：低频身体音 + 中频摩擦音；金属武器再叠一层高频回响
  hit(power = 1, kind = 'fist', pan = 0, dist = 1) {
    const p = clamp(power, 0.4, 2);
    this.blip(96 + p * 26, 0.1, 'sine', 0.26 * p, -46, pan, dist);
    this.noise(0.055, 0.2 * p, rand(680, 980), 0.9, pan, dist);
    if (kind === 'metal') { this.blip(rand(1150, 1480), 0.14, 'square', 0.07, -520, pan, dist); this.noise(0.16, 0.13 * p, 2600, 0.5, pan, dist); }
    if (kind === 'heavy') { this.blip(64, 0.24, 'sine', 0.34, -26, pan, dist); this.noise(0.14, 0.2, 260, 0.7, pan, dist); }
  },
  punch(power = 1) { this.hit(power * 0.9, 'fist'); },
  weaponSwing(kind = 'metal') {
    this.noise(0.2, 0.12, kind === 'metal' ? 1900 : 1100, 0.5);
    if (kind === 'metal') this.blip(rand(420, 520), 0.1, 'triangle', 0.05, -160);
  },
  finisher() { this.noise(0.3, 0.15, 700, 0.5); this.blip(70, 0.34, 'sine', 0.36, -22); },
  combo(n) {
    const step = Math.min(12, Math.max(0, n | 0));
    this.blip(560 * Math.pow(2, step / 12), 0.07, 'triangle', 0.065);
  },
  footstep(run = false) {
    if (!this.ctx) return;
    const now = this.ctx.currentTime;
    if (now - this._stepT < (run ? 0.26 : 0.36)) return;
    this._stepT = now;
    this.noise(0.045, run ? 0.05 : 0.032, rand(150, 220), 1.2);
    this.blip(run ? 92 : 74, 0.05, 'sine', 0.03, -18);
  },
  whoosh(pan = 0) { this.noise(0.16, 0.1, rand(1600, 2200), 0.5, pan); },
  dodge() { this.noise(0.16, 0.09, rand(900, 1300), 0.6); this.blip(300, 0.08, 'triangle', 0.045, 220); },
  thud(pan = 0, dist = 1) { this.blip(64, 0.24, 'sine', 0.42, -26, pan, dist); this.noise(0.16, 0.2, 280, 0.7, pan, dist); },
  block() { this.blip(1180, 0.09, 'square', 0.09); this.blip(1720, 0.07, 'triangle', 0.05); this.noise(0.08, 0.08, 2200, 0.7); },
  hurt(pan = 0, dist = 1) { this.blip(170, 0.16, 'sawtooth', 0.2, -70, pan, dist); this.noise(0.1, 0.12, 400, 1, pan, dist); this.blip(62, 0.18, 'sine', 0.22, -18, pan, dist); },
  pickup() { this.blip(620, 0.08, 'triangle', 0.12, 180); },
  refill() { this.blip(420, 0.09, 'triangle', 0.09, 220); this.blip(640, 0.12, 'sine', 0.07, 160); },
  empty() { this.noise(0.22, 0.12, 500, 0.8); this.blip(150, 0.24, 'sawtooth', 0.1, -60); },
  // 阶段 8：医疗武器专属命中音色
  stab() { this.blip(1900, 0.06, 'square', 0.075, -900); this.noise(0.05, 0.1, 3200, 0.7); },
  slice() { this.noise(0.12, 0.14, 4200, 0.35); this.blip(2400, 0.08, 'triangle', 0.05, -1400); },
  crackle() { this.noise(0.2, 0.14, 1400, 0.4); this.blip(180, 0.12, 'sawtooth', 0.08, -60); },
  zap() { this.blip(1400, 0.18, 'square', 0.13, -1100); this.noise(0.18, 0.14, 2800, 0.5); this.blip(90, 0.16, 'sine', 0.18, -30); },
  snap() { this.blip(900, 0.05, 'square', 0.06, -120); this.noise(0.05, 0.07, 1800, 0.8); },
  heal() { this.blip(540, 0.22, 'sine', 0.16, 360); this.ding(780); },
  throwItem() { this.noise(0.13, 0.14, 1200, 0.65); },
  itemImpact() { this.blip(95, 0.16, 'triangle', 0.3, -45); this.noise(0.09, 0.15, 240, 0.9); },
  sprayHit() { this.noise(0.22, 0.18, 1050, 0.6); this.blip(230, 0.16, 'sine', 0.14, -80); },
  ding(f = 880) { this.blip(f, 0.12, 'sine', 0.16); setTimeout(() => this.blip(f * 1.25, 0.1, 'sine', 0.12), 70); },
  roar() { this.blip(85, 0.7, 'square', 0.24, -30); this.blip(52, 0.85, 'sine', 0.3, -12); this.noise(0.5, 0.18, 250, 0.6); },
  sprayStart() {
    if (!this.ctx || this.sprayNodes) return;
    try {
      const s = this.ctx.createBufferSource(); s.buffer = this.noiseBuf; s.loop = true;
      const f = this.ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 1500; f.Q.value = 0.6;
      const g = this.ctx.createGain(); g.gain.value = 0.14;
      s.connect(f); f.connect(g); g.connect(this.master); s.start();
      this.sprayNodes = { s, g };
    } catch (e) {}
  },
  sprayStop() {
    if (!this.sprayNodes) return;
    try { this.sprayNodes.g.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.05); const n = this.sprayNodes; setTimeout(() => { try { n.s.stop(); } catch (e) {} }, 200); } catch (e) {}
    this.sprayNodes = null;
  },
  alarmStart() {
    if (this.alarmTimer) return;
    let hi = false;
    const tick = () => { this.blip(hi ? 740 : 520, 0.38, 'square', 0.06); hi = !hi; };
    tick();
    this.alarmTimer = setInterval(tick, 450);
  },
  alarmStop() { if (this.alarmTimer) { clearInterval(this.alarmTimer); this.alarmTimer = null; } },
  /* ---------------- B2 动态音乐与环境底噪（导演） ---------------- */
  muted: false,
  musicState: 'off',
  musicNodes: null,
  ambientNodes: null,
  _musicTimer: null,
  _musicStep: 0,
  _beatT: 0,
  setMuted(m) {
    this.muted = !!m;
    if (!this.ctx || !this.master) return;
    try { this.master.gain.setTargetAtTime(this.muted ? 0 : 0.42, this.ctx.currentTime, 0.08); } catch (e) {}
  },
  _ensureMusic() {
    if (!this.ctx || this.musicNodes) return;
    try {
      const c = this.ctx;
      const bus = c.createGain(); bus.gain.value = 0; bus.connect(this.master);
      const drumBus = c.createGain(), bassBus = c.createGain(), padBus = c.createGain();
      drumBus.connect(bus); bassBus.connect(bus); padBus.connect(bus);
      // 环境底噪：低频空调嗡声 + 循环噪声空气声，经分区增益
      const hum = c.createOscillator(); hum.type = 'sine'; hum.frequency.value = 120;
      const humG = c.createGain(); humG.gain.value = 0.012;
      hum.connect(humG); humG.connect(bus); hum.start();
      const airS = c.createBufferSource(); airS.buffer = this.noiseBuf; airS.loop = true;
      const airF = c.createBiquadFilter(); airF.type = 'lowpass'; airF.frequency.value = 420;
      const airG = c.createGain(); airG.gain.value = 0.02;
      airS.connect(airF); airF.connect(airG); airG.connect(bus); airS.start();
      this.musicNodes = { bus, drumBus, bassBus, padBus, hum, humG, airG, humFreq: 120 };
      this.ambientNodes = { humG, airG };
    } catch (e) {}
  },
  setMusicState(state) {
    if (!this.ctx) return;
    if (this.musicState === state && this._musicTimer) return;
    this.musicState = state;
    this._ensureMusic();
    if (!this.musicNodes) return;
    const def = MUSIC_DEFS[state] || MUSIC_DEFS.calm;
    const t = this.ctx.currentTime;
    try {
      this.musicNodes.bus.gain.setTargetAtTime(def.gain * 0.16, t, 0.6);
      this.musicNodes.drumBus.gain.setTargetAtTime(Math.min(1, def.drum / 3), t, 0.4);
      this.musicNodes.bassBus.gain.setTargetAtTime(Math.min(1, def.bass / 3), t, 0.4);
      this.musicNodes.padBus.gain.setTargetAtTime(Math.min(1, def.pad), t, 0.5);
    } catch (e) {}
    if (this._musicTimer) { clearInterval(this._musicTimer); this._musicTimer = null; }
    if (def.bpm > 0) {
      const beatMs = 60000 / def.bpm;
      this._musicTimer = setInterval(() => this._musicTick(def), beatMs);
    }
  },
  _musicTick(def) {
    if (!this.ctx || this.muted || !this.musicNodes) return;
    const step = this._musicStep++;
    const n = this.musicNodes;
    try {
      if (step % 2 === 0) { // 鼓点：底鼓 + 轻噪声帽
        this.blip(58, 0.14, 'sine', 0.5 * Math.min(1, def.drum / 2.5), -20);
        this.noise(0.05, 0.10 * Math.min(1, def.drum / 2.5), 5200, 0.7);
      }
      if (step % 4 === 2) this.noise(0.09, 0.12 * Math.min(1, def.drum / 2.5), 1800, 0.8); // 军鼓
      if (step % 2 === 1) { // 贝斯线：根音行走
        const roots = [55, 55, 65.4, 49];
        const f = roots[(step >> 1) % 4];
        this.blip(f, 0.3, 'triangle', 0.34 * Math.min(1, def.bass / 2), 0);
      }
      if (step % 16 === 0) { // 和声垫：两拍一换的柔和和弦（正弦叠加）
        const chords = [[220, 277.2, 329.6], [196, 246.9, 293.7], [174.6, 220, 261.6], [164.8, 207.7, 246.9]];
        const ch = chords[(step >> 4) % 4];
        for (const f of ch) this.blip(f, 1.6, 'sine', 0.05 * Math.min(1, def.pad), 0);
      }
    } catch (e) {}
  },
  setAmbientZone(zoneId) {
    if (!this.ctx || !this.ambientNodes) return;
    const a = ambientForZone(zoneId);
    try {
      const t = this.ctx.currentTime;
      this.ambientNodes.humG.gain.setTargetAtTime(0.008 + a.gain * 0.012, t, 0.8);
      this.ambientNodes.airG.gain.setTargetAtTime(0.008 + a.air * 0.02, t, 0.8);
      if (this.musicNodes && this.musicNodes.hum) this.musicNodes.hum.frequency.setTargetAtTime(a.hum, t, 0.8);
    } catch (e) {}
  },
  musicSnapshot() {
    return { state: this.musicState, muted: this.muted, hasCtx: !!this.ctx, hasMusic: !!this.musicNodes, hasAmbient: !!this.ambientNodes, beatStep: this._musicStep, directorCalls: _directorCalls };
  },
};

// B2 动态音乐导演：每 0.35 秒按玩法情况决定该放哪种音乐并设置环境底噪分区。
let _musicAudioT = 0, lastHitAt = -10, musicPaused = false;
let _directorCalls = 0;
function updateMusicDirector(dt) {
  _directorCalls++;
  _musicAudioT -= dt;
  if (_musicAudioT > 0) return;
  _musicAudioT = 0.35;
  let live = 0, boss = false;
  for (const e of enemies) if (!e.dead) { live++; if (e.def && e.def.boss) boss = true; }
  const recentHit = Number.isFinite(lastHitAt) ? Math.max(0, game.time - lastHitAt) : Infinity;
  const st = nextMusicState({
    gameState: game.state, mode: game.mode, challengeActive: challenge.active,
    liveEnemies: live, bossActive: boss,
    emergency: emergencyLight.intensity > 1,
    muted: AudioSys.muted || musicPaused,
    recentHit,
  });
  AudioSys.setMusicState(st);
  AudioSys.setAmbientZone(regionAt(player.pos.x, player.pos.z));
}

function setMusicMuted(m, saveIt = true) {
  AudioSys.setMuted(m);
  if (saveIt) { try { localStorage.setItem('hospital-duty-diary.muted', m ? '1' : '0'); } catch (e) {} }
  const b = document.getElementById('btnMute');
  if (b) { b.textContent = m ? '🔇 静音' : '🔊 声音'; b.classList.toggle('muted', m); }
}

/* ---------------- 渲染基础 ---------------- */
const FORCE_TOUCH = new URLSearchParams(location.search).has('touch'); // ?touch 强制触屏UI（调试）
const isTouch = FORCE_TOUCH || ('ontouchstart' in window) || navigator.maxTouchPoints > 0;
if (isTouch) document.body.classList.add('touch');
const LOW_SPEC = new URLSearchParams(location.search).has('low'); // ?low 低配测试模式
const QUALITY_PARAM = new URLSearchParams(location.search).get('quality'); // ?quality=high|medium|low 手动指定画质档
// B3：开始界面保存的画质设置（?quality 优先级最高，便于测试）
const savedSettings = loadSettings((() => { try { return window.localStorage; } catch (e) { return null; } })());
const APPLIED_QUALITY = QUALITY_PARAM || resolveQuality(savedSettings.quality, null);
const canvas = document.getElementById('gl');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: !LOW_SPEC, powerPreference: 'high-performance' });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.06;
// 画质档：low / medium / high（低档跳过环境反射、后处理与阴影，保住帧率与操作响应）
const QUALITY_TIER = QUALITY_PARAM || resolveQuality(savedSettings.quality, detectQualityTier(renderer, LOW_SPEC, isTouch));
// 像素比按画质档封顶：低档保持 1.0 清晰度，靠关阴影/省灯光省性能，不再靠糊画面换帧率
const TIER_PIXEL_CAP = QUALITY_TIER === 'low' ? (isTouch ? 1 : 1.25) : QUALITY_TIER === 'medium' ? (isTouch ? 1.25 : 1.5) : (isTouch ? 1.5 : 2);
renderer.setPixelRatio(LOW_SPEC ? 0.55 : Math.min(window.devicePixelRatio || 1, TIER_PIXEL_CAP));
renderer.shadowMap.enabled = !LOW_SPEC && QUALITY_TIER !== 'low';
renderer.shadowMap.type = QUALITY_TIER === 'high' ? THREE.PCFSoftShadowMap : THREE.PCFShadowMap;

const scene = new THREE.Scene();
// 医院白天/值班基调：干净的青灰背景 + 淡雾，分区靠导视色、灯箱和柔和补光区分
scene.background = new THREE.Color(0xcfd8d6);
scene.fog = new THREE.Fog(0xcfd8d6, 26, 78);

// 室内环境反射贴图（PMREM）：金属、玻璃和地面能反射环境高光；低画质档跳过以省性能
try {
  if (QUALITY_TIER !== 'low') {
    const pmrem = new THREE.PMREMGenerator(renderer);
    scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    pmrem.dispose();
  }
} catch (e) { console.warn('环境反射贴图不可用，继续使用普通光照。', e); }

const camera = new THREE.PerspectiveCamera(62, window.innerWidth / window.innerHeight, 0.1, 120);
camera.position.set(0, 2.2, 3);

let postfx = null;
window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  if (postfx) postfx.setSize(window.innerWidth, window.innerHeight);
});

/* 灯光 */
const hemi = new THREE.HemisphereLight(0xf2f7ff, 0xbfc7c1, 0.78);
scene.add(hemi);
const dirLight = new THREE.DirectionalLight(0xfff6e8, 1.22);
dirLight.castShadow = QUALITY_TIER !== 'low';
dirLight.shadow.mapSize.set(2048, 2048);
if (QUALITY_TIER !== 'high') dirLight.shadow.mapSize.set(1024, 1024);
dirLight.shadow.radius = 2.2;
dirLight.shadow.camera.left = -12; dirLight.shadow.camera.right = 12;
dirLight.shadow.camera.top = 12; dirLight.shadow.camera.bottom = -12;
dirLight.shadow.camera.near = 2; dirLight.shadow.camera.far = 45;
dirLight.shadow.bias = -0.0004;
scene.add(dirLight);
scene.add(dirLight.target);
const corridorLight = new THREE.PointLight(0xfff2df, 60, 52, 1.4); corridorLight.position.set(0, 2.85, 0); scene.add(corridorLight);
// 低画质档只留 1 盏走廊点光，少算每像素灯光
const corridorLight2 = new THREE.PointLight(0xfff2df, 42, 40, 1.4); corridorLight2.position.set(0, 2.85, -8);
if (QUALITY_TIER !== 'low') scene.add(corridorLight2);
// E4：二级窗光/辅助光——长廊三处低强度冷暖补光，拉开纵深、压平顶光死角；低画质关
const fillLights = [];
if (QUALITY_TIER !== 'low') {
  for (const [fx, fz, fc] of [[-2.2, 18, 0xdfeaf5], [2.2, -22, 0xffe9c9], [0, 38, 0xe8f0ff]]) {
    const fl = new THREE.PointLight(fc, 14, 26, 1.6); fl.position.set(fx, 2.6, fz); scene.add(fl); fillLights.push(fl);
  }
}
const emergencyLight = new THREE.PointLight(0xff2211, 0, 55, 1.5); emergencyLight.position.set(0, 2.9, 0); scene.add(emergencyLight);

/* 后处理管线：GTAO / 泛光 / 调色；低配或软件渲染直接跳过，降低延迟与耗电 */
try {
  postfx = QUALITY_TIER === 'low' ? null : createPostFX(renderer, scene, camera, { quality: QUALITY_TIER });
} catch (e) {
  console.warn('后处理不可用，使用基础渲染。', e);
  postfx = null;
}

/* ---------------- 医院环境 ---------------- */
const world = new THREE.Group();
scene.add(world);
// 房间与地图几何常量由 config.js 集中提供（ROOMS / roomWalkRect / doorWall）
const WORLD_COLLIDERS = [];
// 判断点是否落在十字走廊并集内（pad 为角色边距）
function insideWalkable(x, z, pad = 0) {
  const inMain = Math.abs(x) <= CORRIDOR_HALF_W - pad && Math.abs(z) <= CORRIDOR_HALF_L - pad;
  const inCross = crossCorridorRects(pad).some(([x0, x1, z0, z1]) => x >= x0 && x <= x1 && z >= z0 && z <= z1);
  const inRoom = ROOMS.some(r => {
    const [x0, x1, z0, z1] = roomWalkRect(r);
    return x >= x0 + pad && x <= x1 - pad && z >= z0 + pad && z <= z1 - pad;
  });
  return inMain || inCross || inRoom;
}
// 将越界点投影回最近的可行走矩形边缘（保证沿墙滑动）
function trimAt(x, z, pad = 0) {
  if (insideWalkable(x, z, pad)) return [x, z];
  const rects = [
    [-CORRIDOR_HALF_W + pad, CORRIDOR_HALF_W - pad, -CORRIDOR_HALF_L + pad, CORRIDOR_HALF_L - pad],
    ...crossCorridorRects(pad),
    ...ROOMS.map(r => { const [x0, x1, z0, z1] = roomWalkRect(r); return [x0 + pad, x1 - pad, z0 + pad, z1 - pad]; }),
  ];
  let best = [0, 0], bestD = Infinity;
  for (const [x0, x1, z0, z1] of rects) {
    const px = Math.max(x0, Math.min(x1, x)), pz = Math.max(z0, Math.min(z1, z));
    const d = (x - px) ** 2 + (z - pz) ** 2;
    if (d < bestD) { best = [px, pz]; bestD = d; }
  }
  return best;
}
// blockRoomWallCrossing 已移入 nav.js，便于回归测试（门墙跨度判定见 nav.js）
const lightFixtures = [];

function box(w, h, d, c, x, y, z, parent = world, opt = {}) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(c, opt));
  m.position.set(x, y, z);
  parent.add(m);
  return m;
}

/* ---------------- 物品系统（阶段 5） ---------------- */
// 世界中所有可拾取物品实例，以及玩家投出的物品。
const worldItems = [];
const thrownItems = [];

// 按 id 取物品定义
function itemDef(id) { return ITEM_DEFS.find(d => d.id === id); }

// 物品网格构造（场景生成与随身武器手持共用同一套夸大造型）
function buildItemMesh(def) {
  const [w, h, d] = def.size;
  let mesh;
  switch (def.shape) {
    case 'bottle':
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, h, 10), M(def.color, { roughness: 0.4 }));
      break;
    case 'box':
      mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(def.color, { roughness: 0.7 }));
      break;
    case 'extinguisher':
      mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(def.color, { roughness: 0.55, metalness: 0.2 }));
      break;
    case 'bucket':
      mesh = new THREE.Mesh(new THREE.CylinderGeometry(w / 2, w / 2, h, 12), M(def.color, { transparent: true, opacity: 0.75, roughness: 0.2 }));
      break;
    case 'coffee': {
      // B1：值班咖啡（一次性外带杯，套着棕色杯套）
      mesh = new THREE.Group();
      const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.042, 0.13, 12), M(0xf2efe6, { tier: 'plastic', roughness: 0.65 })); // E5
      cup.position.y = 0.065; cup.castShadow = true; mesh.add(cup);
      const sleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.058, 0.05, 0.055, 12), M(def.color, { roughness: 0.8 }));
      sleeve.position.y = 0.07; mesh.add(sleeve);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.018, 12), M(0x2c3238, { roughness: 0.5 }));
      lid.position.y = 0.14; mesh.add(lid);
      break;
    }
    case 'syringe': {
      mesh = new THREE.Group();
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.16, 10), M(def.color, { roughness: 0.25, metalness: 0.1 }));
      barrel.position.y = 0.02; mesh.add(barrel);
      const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.07, 8), M(0x7fc8e8, { roughness: 0.2 }));
      liquid.position.y = -0.01; mesh.add(liquid);
      const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.004, 0.0015, 0.1, 6), M(0xb9c4cc, { tier: 'metal', metalness: 0.85, roughness: 0.3 }));
      needle.position.y = -0.11; mesh.add(needle);
      const plunger = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.08, 6), M(0xd8dce2));
      plunger.position.y = 0.13; mesh.add(plunger);
      const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.028, 0.028, 0.012, 10), M(0xd8dce2));
      thumb.position.y = 0.17; mesh.add(thumb);
      break;
    }
    case 'scalpel': {
      mesh = new THREE.Group();
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.12, 0.012), M(0x9aabb8, { tier: 'metal', metalness: 0.7, roughness: 0.35 }));
      handle.position.y = -0.03; mesh.add(handle);
      const blade = new THREE.Mesh(new THREE.ConeGeometry(0.016, 0.09, 6), M(0xe4ecf2, { tier: 'metal', metalness: 0.9, roughness: 0.18 }));
      blade.scale.z = 0.35; blade.position.y = 0.075; mesh.add(blade);
      break;
    }
    case 'forceps': {
      mesh = new THREE.Group();
      for (const sx of [-0.012, 0.012]) {
        const arm = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.2, 0.006), M(0xb9c4cc, { tier: 'metal', metalness: 0.8, roughness: 0.3 }));
        arm.position.set(sx, 0, 0); arm.rotation.z = sx > 0 ? -0.06 : 0.06; mesh.add(arm);
      }
      break;
    }
    case 'moxa': {
      mesh = new THREE.Group();
      const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.22, 10), M(def.color, { roughness: 0.9 }));
      stick.position.y = -0.02; mesh.add(stick);
      const tip = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.026, 0.04, 10), M(0xff7a2e, { emissive: 0xff5a14, emissiveIntensity: 1.6 }));
      tip.position.y = 0.1; mesh.add(tip);
      const glow = new THREE.PointLight(0xff8a3a, 1.4, 2.2, 1.8); glow.position.y = 0.12; mesh.add(glow);
      break;
    }
    case 'pill': {
      mesh = new THREE.Group();
      for (const dx of [-0.045, 0.045]) {
        const cap = new THREE.Mesh(new THREE.CapsuleGeometry(0.03, 0.07, 3, 8), M(dx < 0 ? 0xe85a7a : 0xf5f0ea, { roughness: 0.35 }));
        cap.rotation.z = Math.PI / 2; cap.position.x = dx; mesh.add(cap);
      }
      break;
    }
    case 'defib': {
      mesh = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.16, 0.11), M(0xf2c230, { roughness: 0.45 }));
      body.position.y = 0.02; mesh.add(body);
      const plate = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.1, 0.02), M(0xd8dce2, { tier: 'metal', metalness: 0.85, roughness: 0.25 }));
      plate.position.set(0, 0.02, 0.065); mesh.add(plate);
      const handle = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.016, 8, 14, Math.PI), M(0x3a4a55));
      handle.position.y = 0.1; mesh.add(handle);
      const lamp = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 8), M(0x3ef08a, { emissive: 0x2ad96a, emissiveIntensity: 2 }));
      lamp.position.set(0.07, 0.08, 0.06); mesh.add(lamp);
      break;
    }
    case 'giant_syringe': {
      // C2：夸张的“超大针筒”——粗针筒 + 大推杆 + 长针头，手里一眼就能认出来
      mesh = new THREE.Group();
      const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.46, 14), M(def.color, { transparent: true, opacity: 0.82, roughness: 0.18, metalness: 0.1 }));
      barrel.position.y = 0.02; mesh.add(barrel);
      const liquid = new THREE.Mesh(new THREE.CylinderGeometry(0.078, 0.078, 0.28, 12), M(0x58d68d, { roughness: 0.25, emissive: 0x1e8f52, emissiveIntensity: 0.35 }));
      liquid.position.y = -0.02; mesh.add(liquid);
      for (const yy of [-0.2, 0.25]) {
        const ring = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.035, 14), M(0xdfeaf0, { roughness: 0.35, metalness: 0.2 }));
        ring.position.y = yy; mesh.add(ring);
      }
      const rod = new THREE.Mesh(new THREE.CylinderGeometry(0.032, 0.032, 0.36, 10), M(0xcdd8df, { roughness: 0.35 }));
      rod.position.y = 0.42; mesh.add(rod);
      const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.04, 14), M(0xff8a5a, { roughness: 0.4 }));
      thumb.position.y = 0.62; mesh.add(thumb);
      const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.03, 0.09, 10), M(0xc6d2da, { metalness: 0.5, roughness: 0.3 }));
      hub.position.y = -0.27; mesh.add(hub);
      const needle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.003, 0.42, 8), M(0xdbe4ea, { tier: 'metal', metalness: 0.95, roughness: 0.12 }));
      needle.position.y = -0.5; mesh.add(needle);
      break;
    }
    default:
      mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), M(def.color));
  }
  mesh.castShadow = false;
  return mesh;
}

// 在指定位置生成一件可拾取物品；返回实例
function spawnItem(defId, x, y, z, parent = world) {
  const def = itemDef(defId);
  if (!def) { console.warn('[spawnItem] 未知物品 id:', defId); return null; }
  const mesh = buildItemMesh(def);
  mesh.position.set(x, y, z);
  parent.add(mesh);
  const inst = { def, mesh, x, y, z, home: new THREE.Vector3(x, y, z), taken: false, inFlight: false, charges: null };
  worldItems.push(inst);
  return inst;
}

/* ---------------- C2：随身武器快捷栏（自带小件，大件仍需拾取） ---------------- */
const carriedItems = [];
let selectedCarrySlot = -1;
const TAB_WHEEL_HOLD_MS = 500;
let weaponWheelOpen = false;
let weaponWheelTimer = 0;
let tabHoldReady = false;
let tabPressCancelled = false;
let weaponWheelPreviewSlot = -1;
let weaponWheelCursorX = 0, weaponWheelCursorY = 0;

const WEAPON_ICONS = {
  med_bottle_blue: '🧴', med_box_white: '💊', med_syringe: '💉', med_syringe_giant: '💉',
  med_scalpel: '✂️', med_forceps: '🗜️', med_moxa: '♨️', med_pill: '💊', tool_coffee: '☕',
};
const WEAPON_SHORT_NAMES = {
  med_bottle_blue: '药瓶', med_box_white: '药盒', med_syringe: '针管', med_syringe_giant: '大针筒',
  med_scalpel: '手术刀', med_forceps: '镊子', med_moxa: '艾棒', med_pill: '药丸', tool_coffee: '咖啡',
};

function weaponSlotDetail(item) {
  const { swing, effect } = item.def;
  const style = swing?.moveName || (swing ? `近战 ${swing.damage}` : '辅助');
  const skill = effect.kind === 'special' ? effect.name
    : effect.kind === 'heal' ? `恢复 ${effect.amount} 体力`
      : effect.kind === 'energy' ? '恢复体力并提神'
        : effect.kind === 'stun' ? '扇形喷射压制'
          : effect.kind === 'throw' ? '投掷并击退' : '可使用';
  const charges = item.refillT > 0
    ? `充装 ${Math.ceil(item.refillT)} 秒`
    : `可用 ${Math.max(0, item.charges | 0)}/${item.maxCharges || 1}`;
  return `${style} · ${skill} · ${charges}`;
}

function setupWeaponSelectionUI() {
  const quickbar = $('weaponQuickbar');
  const wheelSlots = $('weaponWheelSlots');
  if (!quickbar || !wheelSlots) return;
  quickbar.replaceChildren();
  wheelSlots.replaceChildren();
  carriedItems.forEach((item, index) => {
    const color = `#${(item.def.color || 0xffd75e).toString(16).padStart(6, '0')}`;
    const icon = WEAPON_ICONS[item.def.id] || '✚';
    const name = WEAPON_SHORT_NAMES[item.def.id] || item.def.name;
    const quick = document.createElement('button');
    quick.type = 'button';
    quick.className = 'weaponQuickSlot';
    quick.style.setProperty('--slot-color', color);
    quick.setAttribute('aria-label', `${index + 1} ${item.def.name}`);
    quick.innerHTML = `<span class="weaponQuickNumber">${index + 1}</span><span class="weaponQuickIcon"></span><span class="weaponQuickName"></span><span class="weaponQuickCharges"></span>`;
    quick.querySelector('.weaponQuickIcon').textContent = icon;
    quick.querySelector('.weaponQuickName').textContent = name;
    quick.addEventListener('click', () => { if (game.state === 'playing') selectCarrySlot(index); });
    quickbar.append(quick);

    const angle = -Math.PI / 2 + index * Math.PI * 2 / carriedItems.length;
    const slot = document.createElement('button');
    slot.type = 'button';
    slot.className = 'weaponWheelSlot';
    slot.style.left = `${50 + Math.cos(angle) * 37}%`;
    slot.style.top = `${50 + Math.sin(angle) * 37}%`;
    slot.style.setProperty('--slot-color', color);
    slot.setAttribute('aria-label', `${index + 1} ${item.def.name}`);
    slot.innerHTML = `<span class="weaponWheelNumber">${index + 1}</span><span class="weaponWheelIcon"></span><b class="weaponWheelName"></b><small class="weaponWheelCharges"></small>`;
    slot.querySelector('.weaponWheelIcon').textContent = icon;
    slot.querySelector('.weaponWheelName').textContent = name;
    slot.addEventListener('pointerenter', () => { if (!weaponWheelOpen) return; weaponWheelPreviewSlot = index; renderWeaponWheel(); });
    slot.addEventListener('click', () => { if (weaponWheelOpen) closeWeaponWheel(true, index); });
    wheelSlots.append(slot);
  });
  renderWeaponQuickbar();
}

function renderWeaponQuickbar() {
  const quickbar = $('weaponQuickbar');
  if (!quickbar) return;
  [...quickbar.children].forEach((button, index) => {
    const item = carriedItems[index];
    if (!item) return;
    const empty = item.refillT > 0;
    button.disabled = empty;
    button.classList.toggle('selected', selectedCarrySlot === index && player.equippedItem === item);
    button.title = `${index + 1} · ${item.def.name} · ${weaponSlotDetail(item)}`;
    button.setAttribute('aria-pressed', String(selectedCarrySlot === index && player.equippedItem === item));
    button.querySelector('.weaponQuickCharges').textContent = empty ? '⟳' : item.maxCharges > 1 ? `${item.charges}/${item.maxCharges}` : '';
  });
}

function renderWeaponWheel() {
  const wheel = $('weaponWheel');
  const slots = $('weaponWheelSlots');
  if (!wheel || !slots) return;
  wheel.classList.toggle('open', weaponWheelOpen);
  wheel.setAttribute('aria-hidden', String(!weaponWheelOpen));
  [...slots.children].forEach((button, index) => {
    const item = carriedItems[index];
    if (!item) return;
    button.disabled = item.refillT > 0;
    button.classList.toggle('selected', weaponWheelPreviewSlot === index);
    button.querySelector('.weaponWheelCharges').textContent = item.refillT > 0
      ? `充装 ${Math.ceil(item.refillT)} 秒`
      : item.maxCharges > 1 ? `${item.charges}/${item.maxCharges} 次` : '随身装备';
  });
  const preview = weaponWheelPreviewSlot >= 0 ? carriedItems[weaponWheelPreviewSlot] : null;
  $('weaponWheelIcon').textContent = preview ? WEAPON_ICONS[preview.def.id] || '✚' : '✋';
  $('weaponWheelName').textContent = preview ? preview.def.name : '空手';
  $('weaponWheelDetail').textContent = preview ? weaponSlotDetail(preview) : '收起当前装备';
}

function openWeaponWheel() {
  if (game.state !== 'playing' || isTouch || weaponWheelOpen) return;
  weaponWheelOpen = true;
  weaponWheelPreviewSlot = player.equippedItem?.carried ? selectedCarrySlot : -1;
  weaponWheelCursorX = 0;
  weaponWheelCursorY = 0;
  renderWeaponWheel();
}

function closeWeaponWheel(commit, selected = weaponWheelPreviewSlot) {
  if (!weaponWheelOpen) return;
  weaponWheelOpen = false;
  renderWeaponWheel();
  if (!commit || game.state !== 'playing') return;
  if (selected < 0) {
    if (player.equippedItem?.carried) holsterCarriedItem(true);
    else if (player.equippedItem) dropEquippedItem();
    return;
  }
  const item = carriedItems[selected];
  if (item && item.refillT <= 0) equipCarriedSlot(selected, false);
}

function pointWeaponWheel(dx, dy) {
  weaponWheelCursorX = clamp(weaponWheelCursorX + dx, -240, 240);
  weaponWheelCursorY = clamp(weaponWheelCursorY + dy, -240, 240);
  const radius = Math.hypot(weaponWheelCursorX, weaponWheelCursorY);
  if (radius < 42) {
    weaponWheelPreviewSlot = -1;
  } else {
    const angle = Math.atan2(weaponWheelCursorY, weaponWheelCursorX);
    const turns = (angle + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
    weaponWheelPreviewSlot = Math.round(turns / (Math.PI * 2 / carriedItems.length)) % carriedItems.length;
  }
  renderWeaponWheel();
}

function aimWeaponWheelAt(x, y) {
  weaponWheelCursorX = clamp(x, -240, 240);
  weaponWheelCursorY = clamp(y, -240, 240);
  const radius = Math.hypot(weaponWheelCursorX, weaponWheelCursorY);
  if (radius < 42) weaponWheelPreviewSlot = -1;
  else {
    const angle = Math.atan2(weaponWheelCursorY, weaponWheelCursorX);
    const turns = (angle + Math.PI / 2 + Math.PI * 2) % (Math.PI * 2);
    weaponWheelPreviewSlot = Math.round(turns / (Math.PI * 2 / carriedItems.length)) % carriedItems.length;
  }
  renderWeaponWheel();
}

function initLoadout() {
  for (const id of LOADOUT_IDS) {
    const def = itemDef(id);
    if (!def || !isCarryable(def)) continue;
    const mesh = buildItemMesh(def);
    mesh.visible = false;
    world.add(mesh);
    const max = maxChargesFor(def);
    carriedItems.push({
      def, mesh, x: 0, y: 0, z: 0, home: new THREE.Vector3(0, 0, 0),
      taken: false, inFlight: false, carried: true,
      charges: max, maxCharges: max, refillT: 0,
    });
  }
  selectedCarrySlot = -1;
}

function stashCarriedMesh(item) {
  item.mesh.visible = false;
  if (item.mesh.parent) item.mesh.parent.remove(item.mesh);
  world.add(item.mesh);
  item.mesh.position.set(0, 0, 0);
  item.mesh.rotation.set(0, 0, 0);
  item.mesh.scale.setScalar(1);
}

function holsterCarriedItem(quiet = false) {
  const item = player.equippedItem;
  if (!item || !item.carried) return false;
  stashCarriedMesh(item);
  player.equippedItem = null;
  if (selectedCarrySlot >= 0 && carriedItems[selectedCarrySlot] === item) selectedCarrySlot = -1;
  updateItemControls(); updateGearHUD(); updateTouchButtons();
  if (!quiet) showBark({ name: item.def.name }, '已收回随身位');
  return true;
}

// 把随身物品放到角色手里（所选武器就出现在人物手中）
function attachCarriedToHand(item) {
  const itemHand = player.rig.itemHandR || player.rig.elbowR;
  itemHand.add(item.mesh);
  item.mesh.visible = true;
  item.mesh.position.set(0, player.rig.modelReady ? -0.04 : -0.27, player.rig.modelReady ? 0.075 : 0.16);
  item.mesh.rotation.set(Math.PI / 2, 0, 0);
  const base = player.rig.modelReady ? 1.7 : item.def.effect.kind === 'stun' || item.def.effect.kind === 'special' ? 1 : item.def.effect.kind === 'throw' ? 1.5 : 2.2;
  item.mesh.scale.setScalar(base * (item.def.holdScale || 1));
}

function equipCarriedSlot(slot, toggle = true) {
  if (game.state !== 'playing') return false;
  if (player.state !== 'normal' || player.stunT > 0) return false;
  if (pushables.grabbed) {
    showBark({ name: '提示' }, `先按 ${isTouch ? '情境键' : 'F'} 松开${pushables.grabbed.label}再拿武器。`);
    return false;
  }
  if (toggle && slot === selectedCarrySlot && player.equippedItem && player.equippedItem.carried) {
    holsterCarriedItem();
    return true;
  }
  if (slot < 0 || slot >= carriedItems.length) return false;
  const it = carriedItems[slot];
  if (!it) return false;
  if (it.refillT > 0) {
    showBark({ name: it.def.name }, `还在充装，${Math.ceil(it.refillT)} 秒后再用。`);
    return false;
  }
  if (player.equippedItem && player.equippedItem.carried) holsterCarriedItem(true);
  else if (player.equippedItem) dropEquippedItem();
  if (!(it.charges > 0)) it.charges = it.maxCharges;
  attachCarriedToHand(it);
  player.equippedItem = it;
  selectedCarrySlot = slot;
  AudioSys.pickup();
  showBark({ name: it.def.name }, `${itemControlLabel(it.def)} · ${slot + 1} 号随身位`);
  updateItemControls(); updateGearHUD(); updateTouchButtons();
  return true;
}

function selectCarrySlot(slot) {
  if (slot < 0) {
    if (player.equippedItem && player.equippedItem.carried) holsterCarriedItem(true);
    return true;
  }
  const next = pickSlot(selectedCarrySlot, slot, carriedItems.length);
  if (next < 0) {
    if (player.equippedItem && player.equippedItem.carried) holsterCarriedItem();
    return true;
  }
  return equipCarriedSlot(next);
}

function cycleCarriedWeapon(dir) {
  if (game.state !== 'playing') return false;
  if (pushables.grabbed) {
    showBark({ name: '提示' }, `先按 ${isTouch ? '情境键' : 'F'} 松开${pushables.grabbed.label}再拿武器。`);
    return false;
  }
  if (!carriedItems.length) return false;
  const idx = cycleSlot(selectedCarrySlot, dir, carriedItems.length, i => carriedItems[i].refillT <= 0);
  if (idx < 0) {
    showBark({ name: '提示' }, '随身武器都在充装中，稍等一下。');
    return false;
  }
  return equipCarriedSlot(idx, false);
}

function updateLoadout(dt) {
  for (const it of carriedItems) {
    if (!(it.refillT > 0)) continue;
    it.refillT = Math.max(0, it.refillT - dt);
    if (it.refillT === 0) {
      it.charges = it.maxCharges;
      if (game.state === 'playing') AudioSys.refill();
    }
  }
}

function resetLoadout() {
  for (const it of carriedItems) {
    if (player.equippedItem === it) stashCarriedMesh(it);
    else stashCarriedMesh(it);
    it.charges = it.maxCharges;
    it.refillT = 0;
    it.taken = false;
    it.inFlight = false;
  }
  selectedCarrySlot = -1;
}

// 找到距离内最近的、当前不在手上或飞行中的可拾取物品。
function nearestPickupable(px, pz, maxDist = 1.4) {
  let best = null, bestD = maxDist;
  for (const it of worldItems) {
    if (it.taken || it.inFlight || it.refillT > 0 || !it.def.pickupable) continue;
    const dx = it.x - px, dz = it.z - pz;
    const d = Math.hypot(dx, dz);
    if (d < bestD) { best = it; bestD = d; }
  }
  return best;
}

// 统一拾取入口：返回被拾取的实例，没有则返回 null
function tryPickupItem(px, pz, maxDist = 1.4) {
  const it = nearestPickupable(px, pz, maxDist);
  if (!it) return null;
  it.taken = true;
  it.mesh.visible = false;
  return it;
}

function dropEquippedItem() {
  const item = player.equippedItem;
  if (!item) return false;
  if (item.carried) {
    // 随身物品按 X 是收回快捷栏，不是丢到地上
    holsterCarriedItem();
    return true;
  }
  world.attach(item.mesh);
  const f = playerForward();
  item.mesh.position.set(player.pos.x + f.x * 0.9, item.def.size[1] / 2 + 0.04, player.pos.z + f.z * 0.9);
  item.mesh.rotation.set(0, player.yaw, 0);
  item.mesh.scale.setScalar(1);
  item.mesh.visible = true;
  item.x = item.mesh.position.x; item.y = item.mesh.position.y; item.z = item.mesh.position.z;
  item.taken = false; item.inFlight = false;
  player.equippedItem = null;
  AudioSys.itemImpact();
  updateItemControls();
  return true;
}

function pickupNearbyItem() {
  if (pushables.grabbed) {
    showBark({ name: '提示' }, `正抓着${pushables.grabbed.label}，先按 ${isTouch ? '情境键' : 'F'} 松开再拾取物品。`);
    return false;
  }
  const item = tryPickupItem(player.pos.x, player.pos.z, 1.8);
  if (!item) {
    showBark({ name: '提示' }, player.equippedItem ? '附近没有可替换的物品。' : '靠近场景物品后再拾取。');
    return false;
  }
  if (player.equippedItem) {
    if (player.equippedItem.carried) holsterCarriedItem(true);
    else dropEquippedItem();
  }
  item.charges = item.charges ?? item.def.effect.charges ?? null;
  item.refillT = 0;
  item.inFlight = false;
  item.mesh.visible = true;
  const itemHand = player.rig.itemHandR || player.rig.elbowR;
  itemHand.add(item.mesh);
  item.mesh.position.set(0, player.rig.modelReady ? -0.04 : -0.27, player.rig.modelReady ? 0.075 : 0.16);
  item.mesh.rotation.set(Math.PI / 2, 0, 0);
  item.mesh.scale.setScalar(player.rig.modelReady ? 1.7 : item.def.effect.kind === 'stun' || item.def.effect.kind === 'special' ? 1 : item.def.effect.kind === 'throw' ? 1.5 : 2.2);
  player.equippedItem = item;
  AudioSys.pickup();
  showBark({ name: '已拾取' }, `${item.def.name} · ${itemControlLabel(item.def)}`);
  updateItemControls();
  return true;
}

function consumeEquippedItem() {
  const item = player.equippedItem;
  if (!item) return;
  if (item.carried) {
    item.charges = Math.max(0, (item.charges ?? 1) - 1);
    stashCarriedMesh(item);
    player.equippedItem = null;
    if (selectedCarrySlot >= 0 && carriedItems[selectedCarrySlot] === item) selectedCarrySlot = -1;
    if (item.charges <= 0) {
      item.refillT = refillTimeFor(item.def);
      showBark({ name: item.def.name }, `已用完，${item.refillT} 秒后自动补充`);
    }
    updateItemControls(); updateGearHUD(); updateTouchButtons();
    return;
  }
  item.mesh.visible = false;
  item.mesh.scale.setScalar(1);
  item.taken = true; item.inFlight = false;
  player.equippedItem = null;
  updateItemControls();
}

// 次数用完：灭火器掉在脚边，12 秒后自动充装，可以再次拾取
function recycleEquippedItem(item) {
  if (item.carried) {
    // 随身武器用完：留在快捷栏里自动充装，不掉到地上
    item.charges = 0;
    item.refillT = refillTimeFor(item.def);
    stashCarriedMesh(item);
    player.equippedItem = null;
    if (selectedCarrySlot >= 0 && carriedItems[selectedCarrySlot] === item) selectedCarrySlot = -1;
    AudioSys.empty();
    showBark({ name: item.def.name }, `次数用完，${item.refillT} 秒后自动补满`);
    updateItemControls(); updateGearHUD(); updateTouchButtons();
    return;
  }
  const f = playerForward();
  world.attach(item.mesh);
  item.mesh.scale.setScalar(1);
  item.mesh.position.set(player.pos.x + f.x * 0.8, item.def.size[1] / 2 + 0.04, player.pos.z + f.z * 0.8);
  item.mesh.rotation.set(0, player.yaw, 0);
  item.mesh.visible = true;
  item.x = item.mesh.position.x; item.y = item.mesh.position.y; item.z = item.mesh.position.z;
  item.taken = false; item.inFlight = false; item.charges = 0;
  item.refillT = 12;
  player.equippedItem = null;
  AudioSys.empty();
  showBark({ name: item.def.name }, '次数用完了，掉在脚边 · 12 秒后自动充装');
  updateItemControls();
}

function useEquippedItem() {
  const item = player.equippedItem;
  if (!item || player.state !== 'normal' || player.stunT > 0) return false;
  const effect = item.def.effect;
  if (effect.kind === 'heal') {
    const healed = Math.min(effect.amount, player.maxHp - player.hp);
    if (healed <= 0) { showBark({ name: item.def.name }, '体力充足，暂时用不上。'); return false; }
    player.hp += healed;
    scorePopup(`+${healed} 体力`, player.pos.clone().setY(1.8), 'gold');
    centerPopup(`恢复 ${healed} 体力`, 'gold', 900);
    AudioSys.heal();
    consumeEquippedItem();
    return true;
  }
  if (effect.kind === 'energy') {
    // B1：值班咖啡——回体力并进入短暂提神状态（移动加速、体力消耗降低）
    player.stamina = Math.min(100, player.stamina + effect.stamina);
    player.energyT = Math.max(player.energyT || 0, effect.buff);
    scorePopup(`+${effect.stamina} 体力`, player.pos.clone().setY(1.8), 'gold');
    centerPopup(`提神醒脑 ${effect.buff} 秒`, 'gold', 900);
    AudioSys.heal();
    consumeEquippedItem();
    return true;
  }
  if (effect.kind === 'stun') {
    player.yaw = camYaw;
    player.rig.root.rotation.y = player.yaw;
    const f = playerForward();
    const targets = enemies.filter(e => {
      if (e.dead) return false;
      const d = e.pos.clone().sub(player.pos); d.y = 0;
      return d.length() <= effect.range && Math.abs(angleDiff(player.yaw, Math.atan2(d.x, d.z))) <= effect.angle;
    });
    if (!targets.length) { showBark({ name: item.def.name }, '前方没有目标，换个角度靠近一些。'); return false; }
    for (const e of targets) {
      hitEnemy(e, effect.damage, f, 1.8, true, true);
      if (!e.dead) e.stateT = Math.max(e.stateT, effect.duration);
    }
    item.charges = (item.charges ?? effect.charges) - 1;
    AudioSys.sprayHit();
    centerPopup(`压制 ×${targets.length} · 剩余 ${item.charges}`, 'small', 850);
    if (item.charges <= 0) recycleEquippedItem(item);
    return true;
  }
  if (effect.kind === 'special') return useSpecialWeapon(item, effect);
  if (effect.kind === 'throw') {
    player.yaw = camYaw;
    player.rig.root.rotation.y = player.yaw;
    const f = playerForward();
    world.attach(item.mesh);
    item.mesh.scale.setScalar(1);
    item.mesh.position.set(player.pos.x + f.x * 0.72, 1.22, player.pos.z + f.z * 0.72);
    item.mesh.rotation.set(0, player.yaw, Math.PI / 2);
    item.taken = true; item.inFlight = true;
    thrownItems.push({
      item,
      pos: item.mesh.position.clone(),
      velocity: f.multiplyScalar(effect.speed).add(new THREE.Vector3(0, effect.lift, 0)),
      life: 2.8,
    });
    player.equippedItem = null;
    AudioSys.throwItem();
    updateItemControls();
    return true;
  }
  return false;
}

// 把武器特性（减速/灼烧/眩晕）落到敌人身上：针管镇静、艾棒点燃、除颤麻痹都走这里
function applyWeaponOnHit(e, weapon, dir) {
  if (!weapon || e.dead) return;
  if (weapon.slow) e.slowT = Math.max(e.slowT || 0, weapon.slow);
  if (weapon.burn) { e.burnT = Math.max(e.burnT || 0, weapon.burn); e.burnTickT = 0; }
  if (weapon.stun && !e.dead && e.state !== 'down' && e.state !== 'getup') {
    e.state = 'stagger';
    e.stateT = Math.max(e.stateT || 0, weapon.stun);
  }
  // 状态提示：让不同医疗武器的效果一眼可辨（灼烧/眩晕/减速）
  if (!e.dead) {
    const tag = weapon.burn ? '灼烧' : weapon.stun ? '眩晕' : weapon.slow ? '减速' : '';
    if (tag) scorePopup(tag, e.pos.clone().setY(2.05 * (e.def?.scale || 1)), 'block');
  }
}

function useSpecialWeapon(item, effect) {
  player.yaw = camYaw;
  player.rig.root.rotation.y = player.yaw;
  const f = playerForward();
  let targets = [];
  for (const e of enemies) {
    if (e.dead) continue;
    const d = e.pos.clone().sub(player.pos); d.y = 0;
    if (d.length() > effect.range + (e.def.radius || 0.42)) continue;
    if (Math.abs(angleDiff(player.yaw, Math.atan2(d.x, d.z))) > effect.angle) continue;
    targets.push({ e, dist: d.length() });
  }
  if (!targets.length) { showBark({ name: item.def.name }, '前方没有目标，靠近一些再用。'); return false; }
  targets.sort((a, b) => a.dist - b.dist);
  if (effect.mode === 'single') targets = targets.slice(0, 1);
  for (const { e } of targets) {
    hitEnemy(e, effect.damage, f, effect.knockback, effect.mode === 'cone', false, Object.assign({}, effect, { shape: item.def.shape }));
    applyWeaponOnHit(e, effect, f);
    if (e.burnT > 0) {
      const hp2 = e.pos.clone().setY(1.3 * e.def.scale);
      for (let i = 0; i < 6; i++) emit(puffs, hp2, new THREE.Vector3(rand(-1, 1), rand(0.4, 1.4), rand(-1, 1)), rand(1, 2.4), 0.6, rand(0.25, 0.5));
    }
  }
  item.charges = (item.charges ?? effect.charges) - 1;
  weaponTrail(item.def.shape, player.yaw, effect.range);
  weaponHitSound(item.def.shape);
  // 音效只放 weaponHitSound 那一层（旧写法在这里又放一层，同一种声音出现两次，听着发闷）
  const left = Math.max(0, item.charges);
  centerPopup(`${effect.name} ×${targets.length} · 剩余 ${left}`, 'small', 850);
  shake(effect.mode === 'cone' ? 0.7 : 0.35);
  if (item.charges <= 0) recycleEquippedItem(item);
  updateItemControls();
  return true;
}

function landThrownItem(projectile) {
  const item = projectile.item;
  item.inFlight = false; item.taken = false;
  item.x = projectile.pos.x; item.y = item.def.size[1] / 2 + 0.04; item.z = projectile.pos.z;
  item.mesh.position.set(item.x, item.y, item.z);
  item.mesh.rotation.set(0, player.yaw, 0);
  item.mesh.visible = true;
}

function updateThrownItems(dt) {
  for (let i = thrownItems.length - 1; i >= 0; i--) {
    const projectile = thrownItems[i];
    projectile.life -= dt;
    projectile.velocity.y -= 14 * dt;
    const next = projectile.pos.clone().addScaledVector(projectile.velocity, dt);
    let hit = false;
    for (const e of enemies) {
      const bodyCenter = e.pos.clone().setY(1.05 * e.def.scale);
      if (e.dead || bodyCenter.distanceTo(next) > e.radius + projectile.item.def.effect.radius) continue;
      const dir = projectile.velocity.clone().setY(0).normalize();
      hitEnemy(e, projectile.item.def.effect.damage, dir, projectile.item.def.effect.knockback, true);
      AudioSys.itemImpact(); hit = true; break;
    }
    if (!hit) {
      for (const npc of ambientNpcs) {
        const bodyCenter = npc.pos.clone().setY(1.05);
        if (npc.downT > 0 || bodyCenter.distanceTo(next) > 0.65 + projectile.item.def.effect.radius) continue;
        const dir = projectile.velocity.clone().setY(0).normalize();
        hitAmbientNPC(npc, dir, Math.min(12, projectile.item.def.effect.damage), projectile.item.def.effect.knockback);
        AudioSys.itemImpact(); hit = true; break;
      }
    }
    const blocked = lineBlocked(projectile.pos, next) || !insideWalkable(next.x, next.z, 0.35);
    if (!hit && !blocked && next.y > projectile.item.def.size[1] / 2) {
      projectile.pos.copy(next);
      projectile.item.mesh.position.copy(next);
      projectile.item.mesh.rotation.x += dt * 8;
      projectile.item.mesh.rotation.z += dt * 10;
    } else {
      if (hit) projectile.pos.copy(next);
      else if (!blocked) projectile.pos.set(next.x, 0, next.z);
      if (!hit) AudioSys.itemImpact();
      landThrownItem(projectile);
      thrownItems.splice(i, 1);
      continue;
    }
    if (projectile.life <= 0) {
      landThrownItem(projectile);
      thrownItems.splice(i, 1);
    }
  }
}

// 充装中的武器回到可拾取状态
function updateWorldItems(dt) {
  for (const it of worldItems) {
    if (!it.refillT) continue;
    it.refillT = Math.max(0, it.refillT - dt);
    if (it.refillT === 0) {
      it.charges = null;
      AudioSys.refill();
    }
  }
}

function itemControlLabel(def) {
  const e = def.effect || {};
  if (e.kind === 'special') return `Q ${e.name}（${e.charges} 次）· 左键挥击${e.slow ? ' · 附带减速' : ''}${e.burn ? ' · 附带灼烧' : ''}${e.stun ? ' · 附带眩晕' : ''}`;
  return ({ heal: '使用后恢复体力', stun: '近战挥击 · 喷射压制 ×3', throw: '投掷并击退目标' })[e.kind] || '可使用';
}

function updateItemControls() {
  const action = $('btnInteract');
  if (!action || !player.rig) return;
  const held = player.equippedItem;
  const grabbed = pushables.grabbed;
  const nearby = !held && nearestPickupable(player.pos.x, player.pos.z, 1.8);
  const grabNear = !held && !nearby && (!!grabbed || !!nearestGrabbableProp(player.pos.x, player.pos.z));
  action.classList.toggle('ready', !!held || !!nearby || !!grabNear);
  action.querySelector('.em').textContent = held ? '🎒' : nearby ? '✋' : grabNear ? '🛒' : '💬';
  action.querySelector('.lbl').textContent = held
    ? ({ heal: '用药', stun: '压制', throw: '投掷', special: '技能', energy: '提神' })[held.def.effect.kind]
    : nearby ? '拾取' : grabbed ? '松开' : grabNear ? '抓住' : '互动';
}

function updateGearHUD() {
  const el = $('gearHud');
  if (!el) return;
  const item = player.equippedItem;
  const grabbed = pushables.grabbed;
  if (item && item.carried) {
    const max = item.maxCharges || 1;
    const c = Math.max(0, Math.min(max, item.charges | 0));
    const pips = max > 1 ? ' ' + '●'.repeat(c) + '○'.repeat(max - c) : '';
    const swing = item.def.swing;
    const hint = isTouch ? ' · 点快捷栏切换 / 情境键使用' : ' · 按住 Tab 选武器 · 1-9/Tab 切换 · Q 技能 · X 收起';
    el.textContent = `🎒 [${selectedCarrySlot + 1}] ${item.def.name}${pips}${swing ? ` · 近战 ${swing.damage}${swing.moveName ? ` · ${swing.moveName}` : ''}` : ''}${hint}`;
  } else if (!item && grabbed) {
    const pct = Math.round(((grabbed.def.rideSpeed || 1) - 1) * 100);
    el.textContent = `🛒 正在推 ${grabbed.label} · 移速 +${pct}% · ${isTouch ? '情境键' : 'F'} 松开 · 撞人更狠`;
  } else if (!item) {
    el.textContent = (isTouch ? '靠近物品后点 ✋ 拾取' : '靠近场景物品按 G 拾取') + (isTouch ? ' · 点快捷栏选武器' : ' · 按住 Tab 打开武器轮盘');
  } else {
    const swing = item.def.swing;
    const max = item.def.effect && item.def.effect.charges;
    const pips = max ? ' ' + '●'.repeat(Math.max(0, item.charges | 0)) + '○'.repeat(Math.max(0, max - (item.charges | 0))) : '';
    const hint = isTouch
      ? ' · 快捷栏切换 / 情境键使用 / 长按丢下'
      : (swing ? (item.def.effect.kind === 'special' ? ' · Tab 轮盘切换 / 左键挥击 / Q 技能 / X 丢下' : ' · Tab 轮盘切换 / 左键挥击 / Q 喷射 / X 丢下') : ' · Tab 轮盘切换 / Q 使用 / X 丢下');
    el.textContent = `🎒 ${item.def.name}${pips}${swing ? ` · 近战 ${swing.damage}${swing.moveName ? ` · ${swing.moveName}` : ''}` : ''}${hint}`;
  }
  el.classList.toggle('equipped', !!item);
  renderWeaponQuickbar();
  if (weaponWheelOpen) renderWeaponWheel();
}

function buildEnvironment() {
  const floorMat = M(0xffffff, { tier: 'glossy', map: TEX.floor, roughness: 0.62, metalness: 0.0, roughnessMap: TEX.floorRough, bumpMap: TEX.floorRelief, bumpScale: 0.014, envMapIntensity: 0.55 });
  const ceilMat  = M(0xffffff, { tier: 'matte', map: TEX.ceil }); // E5
  const wallMat  = M(0xffffff, { tier: 'matte', map: TEX.wall, roughness: 0.9, bumpMap: TEX.wall, bumpScale: 0.008 });
  const endMat   = M(0xe0e4dc, { tier: 'matte', roughness: 0.9 }); // E6
  const wallPanelMat = M(0xd2dfd8, { tier: 'matte', roughness: 0.82 }); // E6
  const wallRailMat = M(0x54877e, { tier: 'metal', roughness: 0.62, metalness: 0.08 }); // E6
  const wallRailEdgeMat = M(0xc0cbc7, { tier: 'metal', roughness: 0.42, metalness: 0.22 }); // E6

  // 小型场景组件：只补视觉信息，位置避开导航矩形和门洞碰撞。
  function addIVStand(parent, x, z, accent = 0x6fa9b4) {
    const g = new THREE.Group();
    const metal = M(0x9da9a6, { tier: 'metal', metalness: 0.68, roughness: 0.34 });
    const base = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 0.035, 12), metal);
    base.position.y = 0.04; g.add(base);
    for (const a of [0, Math.PI / 2, Math.PI, Math.PI * 1.5]) {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.045, 0.012, 6, 10), M(0x4c5960, { tier: 'metal', roughness: 0.76 })); // E6
      wheel.position.set(Math.cos(a) * 0.12, 0.035, Math.sin(a) * 0.12);
      wheel.rotation.x = Math.PI / 2; g.add(wheel);
    }
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.021, 1.46, 8), metal);
    pole.position.y = 0.78; g.add(pole);
    const crossbar = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.022, 0.022), metal);
    crossbar.position.y = 1.47; g.add(crossbar);
    for (const sx of [-0.13, 0.13]) {
      const hook = new THREE.Mesh(new THREE.TorusGeometry(0.025, 0.007, 5, 10, Math.PI), metal);
      hook.position.set(sx, 1.43, 0); hook.rotation.x = Math.PI / 2; g.add(hook);
      const bag = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.045, 0.16, 10), M(0xdcecf0, { tier: 'glossy', transparent: true, opacity: 0.8, roughness: 0.18 })); // E6
      bag.position.set(sx, 1.31, 0); g.add(bag);
      const fluid = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.038, 0.075, 10), M(accent, { tier: 'plastic', transparent: true, opacity: 0.72, roughness: 0.24 })); // E6
      fluid.position.set(sx, 1.265, 0); g.add(fluid);
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.48, 6), M(0x6b858b, { tier: 'plastic', roughness: 0.55 })); // E6
      tube.position.set(sx, 1.02, 0.02); tube.rotation.z = sx * 0.1; g.add(tube);
    }
    g.position.set(x, 0, z); g.traverse(o => { if (o.isMesh) o.castShadow = true; }); parent.add(g);
    return g;
  }

  function addCurtain(parent, x, z, width = 1.8, rotation = 0) {
    const g = new THREE.Group();
    const railMat = M(0x9da9a6, { tier: 'metal', metalness: 0.5, roughness: 0.42 }); // E6
    const curtainMat = M(0xbedbd6, { tier: 'matte', transparent: true, opacity: 0.78, roughness: 0.95, side: THREE.DoubleSide }); // E6
    box(width, 0.035, 0.035, railMat, 0, 2.28, 0, g);
    for (let i = 0; i < 4; i++) {
      const panel = new THREE.Mesh(new THREE.BoxGeometry(width / 4 - 0.018, 1.34, 0.018), curtainMat);
      panel.position.set(-width / 2 + width * (i + 0.5) / 4, 1.58, 0);
      panel.rotation.y = (i % 2 ? 0.045 : -0.045);
      g.add(panel);
      const seam = new THREE.Mesh(new THREE.BoxGeometry(0.012, 1.34, 0.024), M(0x9fcbc5, { tier: 'matte', roughness: 0.86 })); // E6
      seam.position.set(panel.position.x + width / 8, 1.58, 0.014); g.add(seam);
    }
    g.position.set(x, 0, z); g.rotation.y = rotation; parent.add(g);
    return g;
  }

  function addBench(parent, x, z, rotation = 0, color = 0x6f8d8b) {
    const g = new THREE.Group();
    const wood = M(color, { tier: 'matte', roughness: 0.82 }); // E6 木纹
    const metal = M(0x87938f, { tier: 'metal', metalness: 0.48, roughness: 0.48 }); // E6
    box(1.65, 0.12, 0.42, wood, 0, 0.55, 0, g);
    box(1.65, 0.48, 0.09, wood, 0, 0.86, -0.16, g);
    for (const sx of [-0.62, 0.62]) {
      box(0.07, 0.5, 0.07, metal, sx, 0.28, 0, g);
      box(0.08, 0.05, 0.46, metal, sx, 0.06, 0, g);
    }
    g.position.set(x, 0, z); g.rotation.y = rotation; g.traverse(o => { if (o.isMesh) o.castShadow = true; }); parent.add(g);
    return g;
  }

  function addSupplyShelf(parent, x, z, rotation = 0) {
    const g = new THREE.Group();
    const frame = M(0x82938f, { tier: 'metal', metalness: 0.38, roughness: 0.58 }); // E6
    const back = M(0xd4ded8, { tier: 'matte', roughness: 0.88 }); // E6
    for (const y of [0.42, 0.92, 1.42]) box(1.25, 0.06, 0.38, frame, 0, y, 0, g);
    for (const sx of [-0.62, 0.62]) box(0.05, 1.5, 0.38, frame, sx, 0.77, 0, g);
    box(1.18, 1.5, 0.025, back, 0, 0.77, -0.18, g);
    for (let row = 0; row < 3; row++) for (let col = 0; col < 3; col++) {
      const colors = [0xc8a45f, 0x7fa9b6, 0xc87e70, 0x8ea77a];
      const parcel = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.22, 0.24), M(colors[(row + col) % colors.length], { tier: 'matte', roughness: 0.78 })); // E6
      parcel.position.set(-0.42 + col * 0.42, 0.56 + row * 0.5, 0.02); g.add(parcel);
    }
    g.position.set(x, 0, z); g.rotation.y = rotation; g.traverse(o => { if (o.isMesh) o.castShadow = true; }); parent.add(g);
    return g;
  }

  // ---- 地板：主脊柱 + 门诊/住院/康复三条横廊 ----
  const fm = new THREE.Mesh(new THREE.PlaneGeometry(CORRIDOR_HALF_W * 2, CORRIDOR_HALF_L * 2), floorMat);
  fm.rotation.x = -Math.PI / 2; fm.receiveShadow = true; world.add(fm);
  for (const corridor of CROSS_CORRIDORS) {
    const fc = new THREE.Mesh(new THREE.PlaneGeometry(corridor.halfLength * 2, corridor.halfWidth * 2), floorMat);
    fc.rotation.x = -Math.PI / 2; fc.position.set(0, 0.002, corridor.z); fc.receiveShadow = true; world.add(fc);
  }
  // 中线导向带
  const sm = new THREE.Mesh(new THREE.PlaneGeometry(1.6, CORRIDOR_HALF_L * 2), M(0xb9c4be, { tier: 'matte', roughness: 0.5 })); // E6
  sm.rotation.x = -Math.PI / 2; sm.position.y = 0.014; sm.receiveShadow = true; world.add(sm);
  for (const corridor of CROSS_CORRIDORS) {
    const sc = new THREE.Mesh(new THREE.PlaneGeometry(corridor.halfLength * 2, 1.4), M(0xb9c4be, { tier: 'matte', roughness: 0.5 })); // E6
    sc.rotation.x = -Math.PI / 2; sc.position.set(0, 0.016, corridor.z); sc.receiveShadow = true; world.add(sc);
  }

  // ---- 天花板 ----
  const cm = new THREE.Mesh(new THREE.PlaneGeometry(CORRIDOR_HALF_W * 2, CORRIDOR_HALF_L * 2), ceilMat);
  cm.rotation.x = Math.PI / 2; cm.position.y = WALL_H; cm.receiveShadow = true; world.add(cm);
  for (const corridor of CROSS_CORRIDORS) {
    const cc = new THREE.Mesh(new THREE.PlaneGeometry(corridor.halfLength * 2, corridor.halfWidth * 2), ceilMat);
    cc.rotation.x = Math.PI / 2; cc.position.set(0, WALL_H, corridor.z); cc.receiveShadow = true; world.add(cc);
  }

  // ---- 墙体（十字交叉处开口） ----
  function mainWall(side, z0, z1) {
    const x = side * CORRIDOR_HALF_W;
    const openings = ROOMS.filter(r => r.corridor === 'main' && r.side === side && r.door > z0 && r.door < z1)
      .map(r => [r.door - 0.9, r.door + 0.9]).sort((a, b) => a[0] - b[0]);
    const spans = [];
    let cursor = z0;
    for (const [a, b] of openings) { if (a > cursor) spans.push([cursor, a]); cursor = b; }
    if (cursor < z1) spans.push([cursor, z1]);
    for (const [a, b] of spans) {
      const len = b - a, cz = (a + b) / 2;
      const wl = new THREE.Mesh(new THREE.BoxGeometry(0.3, WALL_H, len), wallMat);
      wl.position.set(x, WALL_H / 2, cz); wl.receiveShadow = true; world.add(wl);
      const ix = side * (CORRIDOR_HALF_W - 0.18);
      box(0.065, 0.56, len, wallPanelMat, ix, 0.48, cz);
      box(0.085, 0.045, len, wallRailMat, ix, 0.79, cz);
      box(0.10, 0.018, len, wallRailEdgeMat, ix, 0.817, cz);
    }
  }
  function crossWall(corridor, side, x0, x1) {
    const z = corridor.z + side * corridor.halfWidth;
    const openings = ROOMS.filter(r => r.corridor === 'cross' && Math.abs((r.corridorZ ?? CROSS_Z) - corridor.z) < 0.01 && r.side === side && r.door > x0 && r.door < x1)
      .map(r => [r.door - 0.9, r.door + 0.9]).sort((a, b) => a[0] - b[0]);
    const spans = [];
    let cursor = x0;
    for (const [a, b] of openings) { if (a > cursor) spans.push([cursor, a]); cursor = b; }
    if (cursor < x1) spans.push([cursor, x1]);
    for (const [a, b] of spans) {
      const len = b - a, cx = (a + b) / 2;
      const wl = new THREE.Mesh(new THREE.BoxGeometry(len, WALL_H, 0.3), wallMat);
      wl.position.set(cx, WALL_H / 2, z); wl.receiveShadow = true; world.add(wl);
      const iz = corridor.z + side * (corridor.halfWidth - 0.18);
      box(len, 0.56, 0.065, wallPanelMat, cx, 0.48, iz);
      box(len, 0.045, 0.085, wallRailMat, cx, 0.79, iz);
      box(len, 0.018, 0.10, wallRailEdgeMat, cx, 0.817, iz);
    }
  }
  const mainOpenings = CROSS_CORRIDORS.map(c => [c.z - c.halfWidth, c.z + c.halfWidth]);
  for (const side of [-1, 1]) {
    let cursor = -CORRIDOR_HALF_L;
    for (const [a, b] of mainOpenings) { mainWall(side, cursor, a); cursor = b; }
    mainWall(side, cursor, CORRIDOR_HALF_L);
  }
  for (const z of [-CORRIDOR_HALF_L, CORRIDOR_HALF_L]) {
    const e = new THREE.Mesh(new THREE.BoxGeometry(CORRIDOR_HALF_W * 2, WALL_H, 0.3), endMat);
    e.position.set(0, WALL_H / 2, z); e.receiveShadow = true; world.add(e);
  }
  for (const corridor of CROSS_CORRIDORS) {
    for (const side of [-1, 1]) { crossWall(corridor, side, -corridor.halfLength, -CORRIDOR_HALF_W); crossWall(corridor, side, CORRIDOR_HALF_W, corridor.halfLength); }
    for (const x of [-corridor.halfLength, corridor.halfLength]) {
      const e = new THREE.Mesh(new THREE.BoxGeometry(0.3, WALL_H, corridor.halfWidth * 2), endMat);
      e.position.set(x, WALL_H / 2, corridor.z); e.receiveShadow = true; world.add(e);
    }
  }

  // ---- 可进入的病房样板 ----
  for (const r of ROOMS) {
    const cx = (r.x0 + r.x1) / 2, cz = (r.z0 + r.z1) / 2;
    const w = r.x1 - r.x0, d = r.z1 - r.z0;
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(w, d), M(zoneTintColor(r.zoneId), { map: TEX.floor, roughness: 0.55 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(cx, 0.004, cz); floor.receiveShadow = true; world.add(floor);
    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(w, d), ceilMat);
    ceiling.rotation.x = Math.PI / 2; ceiling.position.set(cx, WALL_H, cz); world.add(ceiling);
    const plateMat = new THREE.MeshBasicMaterial({ map: makeTextTexture(r.label, { bg: '#edf4ef', border: '#3a7fb0', color: '#2e5a78', font: 'bold 42px "Microsoft YaHei"' }) });
    const plate = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 0.38), plateMat);
    const cross = r.corridor === 'cross' ? crossCorridorAt(r.corridorZ ?? CROSS_Z) : null;
    if (r.corridor === 'main') {
      const outerX = r.side * (r.side > 0 ? r.x1 : Math.abs(r.x0));
      box(0.3, WALL_H, d, wallMat, outerX, WALL_H / 2, cz);
      for (const edgeZ of [r.z0, r.z1]) box(w, WALL_H, 0.3, wallMat, cx, WALL_H / 2, edgeZ);
      const frameX = r.side * (CORRIDOR_HALF_W + 0.03);
      for (const dz of [-0.94, 0.94]) box(0.12, 2.2, 0.12, M(0xe7e9e2), frameX, 1.1, r.door + dz);
      box(0.12, 0.12, 2.0, 0x9aa5a0, frameX, 2.22, r.door);
      plate.position.set(r.side * (CORRIDOR_HALF_W - 0.14), 2.45, r.door - 1.45);
      plate.rotation.y = r.side > 0 ? -Math.PI / 2 : Math.PI / 2;
    } else {
      const outerZ = cross.z + r.side * (r.side > 0 ? r.z1 - cross.z : cross.z - r.z0);
      box(w, WALL_H, 0.3, wallMat, cx, WALL_H / 2, outerZ);
      for (const edgeX of [r.x0, r.x1]) box(0.3, WALL_H, d, wallMat, edgeX, WALL_H / 2, cz);
      const frameZ = cross.z + r.side * (cross.halfWidth + 0.03);
      for (const dx of [-0.94, 0.94]) box(0.12, 2.2, 0.12, M(0xe7e9e2), r.door + dx, 1.1, frameZ);
      box(2.0, 0.12, 0.12, 0x9aa5a0, r.door, 2.22, frameZ);
      plate.position.set(r.door + 1.45, 2.45, cross.z + r.side * (cross.halfWidth - 0.14));
      plate.rotation.y = r.side > 0 ? Math.PI : 0;
    }
    world.add(plate);

    if (r.bed) {
      const bed = new THREE.Group();
      box(1.55, 0.18, 2.6, 0xd9e0e0, 0, 0.55, 0, bed);
      box(1.5, 0.22, 2.25, 0xf7f6f0, 0, 0.72, 0.08, bed);
      // 床单、枕头和折叠毯分层铺设，轮廓贴着床垫而不悬空
      box(1.43, 0.035, 2.12, 0xfafbf7, 0, 0.842, 0.08, bed);
      const pillowMat = M(0xffffff, { tier: 'matte', roughness: 0.96, bumpMap: TEX.fabricRelief, bumpScale: 0.006 });
      const pillow = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 10), pillowMat);
      pillow.scale.set(0.36, 0.065, 0.235);
      pillow.position.set(0, 0.895, -0.76);
      pillow.castShadow = true;
      bed.add(pillow);
      box(1.34, 0.055, 0.72, 0xd9e9e5, 0, 0.865, 0.63, bed);
      box(1.28, 0.012, 0.055, 0xc6dbd6, 0, 0.899, 0.36, bed);
      box(1.28, 0.012, 0.055, 0xc6dbd6, 0, 0.899, 0.89, bed);
      box(0.19, 0.014, 0.42, 0xe8f1ed, -0.38, 0.899, 0.63, bed);
      box(1.55, 0.1, 0.14, 0xb7c4c2, 0, 0.91, -1.2, bed);
      box(1.55, 0.1, 0.14, 0xb7c4c2, 0, 0.91, 1.2, bed);
      for (const sx of [-0.62, 0.62]) for (const sz of [-1.05, 1.05]) box(0.07, 0.55, 0.07, 0x8c9997, sx, 0.28, sz, bed);
      // 呼叫器固定在床沿，提示这是可使用的病床而非空房模型
      box(0.16, 0.07, 0.05, 0x526e78, 0.63, 0.99, -0.48, bed);
      for (let i = 0; i < 3; i++) {
        const button = new THREE.Mesh(new THREE.SphereGeometry(0.018, 8, 6), M([0x62a78b, 0xc7a34c, 0xc94a42][i]));
        button.position.set(0.63, 1.035, -0.53 + i * 0.05);
        bed.add(button);
      }
      bed.position.set(r.bedX, 0, r.bedZ); world.add(bed);
      WORLD_COLLIDERS.push({ x: r.bedX, z: r.bedZ, radius: 1.2 });
      const bedside = new THREE.Group();
      box(0.65, 0.7, 0.55, 0xb9c5c0, 0, 0.35, 0, bedside);
      box(0.69, 0.05, 0.59, 0xdce3df, 0, 0.725, 0, bedside);
      const bedsideFaceX = r.side * 0.332;
      box(0.018, 0.55, 0.47, 0xaab8b3, bedsideFaceX, 0.37, 0, bedside);
      for (const drawerY of [0.22, 0.39, 0.56]) {
        box(0.024, 0.012, 0.43, 0x82938f, r.side * 0.345, drawerY, 0, bedside);
        box(0.026, 0.025, 0.12, 0xe2e6df, r.side * 0.354, drawerY + 0.055, 0, bedside);
      }
      const lampBase = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.11, 0.035, 12), M(0x71817d, { roughness: 0.62 }));
      lampBase.position.set(-0.16, 0.77, -0.1); bedside.add(lampBase);
      const lampStem = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.16, 8), M(0x9da9a6, { metalness: 0.22, roughness: 0.55 }));
      lampStem.position.set(-0.16, 0.86, -0.1); bedside.add(lampStem);
      const lampShade = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.11, 0.08, 10), M(0xe8ebdf, { roughness: 0.72 }));
      lampShade.position.set(-0.16, 0.98, -0.1); bedside.add(lampShade);
      bedside.position.set(r.bedX - r.side * 1.35, 0, r.bedZ + 1.7);
      world.add(bedside);
      WORLD_COLLIDERS.push({ x: r.bedX - r.side * 1.35, z: r.bedZ + 1.7, radius: 0.52 });
    } else {
      const cx2 = (r.x0 + r.x1) / 2;
      const counterW = r.x1 - r.x0 - 1.2;
      const counterZ = cz + r.side * (d / 2 - 0.9);
      const counter = new THREE.Group();
      box(counterW, 0.9, 0.6, 0xc9d2cb, 0, 0.45, 0, counter);
      box(counterW + 0.12, 0.07, 0.74, 0xe4e9e4, 0, 0.935, 0, counter);
      box(counterW - 0.26, 0.045, 0.62, 0x86a19b, 0, 0.88, 0, counter);
      // 柜台朝向房间通道的一面增加抽屉和把手，统一保留原碰撞范围
      const frontZ = -r.side * 0.307;
      for (const drawerX of [-counterW * 0.28, 0, counterW * 0.28]) {
        box(counterW * 0.22, 0.2, 0.018, 0xb6c3bd, drawerX, 0.58, frontZ, counter);
        box(0.12, 0.018, 0.018, 0x647b76, drawerX, 0.59, frontZ + Math.sign(frontZ) * 0.012, counter);
      }
      const deskTop = 0.973;
      const monitor = new THREE.Group();
      box(0.44, 0.29, 0.075, 0x303a40, 0, 0, 0, monitor);
      const monitorScreen = new THREE.Mesh(new THREE.PlaneGeometry(0.37, 0.22), new THREE.MeshBasicMaterial({ map: TEX.ecg }));
      monitorScreen.position.set(0, 0, r.side < 0 ? 0.039 : -0.039);
      if (r.side > 0) monitorScreen.rotation.y = Math.PI;
      monitor.add(monitorScreen);
      box(0.08, 0.1, 0.08, 0x899691, 0, -0.19, 0, monitor);
      box(0.24, 0.025, 0.15, 0xaab4ae, 0, -0.245, 0, monitor);
      monitor.position.set(0, deskTop + 0.245, -r.side * 0.13);
      counter.add(monitor);

      if (r.zoneId === 'pharmacy' || r.zoneId === 'treatment' || r.zoneId === 'emergency' || r.zoneId === 'imaging' || r.zoneId === 'outpatient') {
        const tray = box(0.78, 0.035, 0.34, 0xb6c7c2, -counterW * 0.28, deskTop + 0.02, r.side * 0.12, counter);
        tray.material.metalness = 0.28;
        for (let i = 0; i < 3; i++) {
          const vial = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.16, 8), M([0xf1f4eb, 0x92c7d0, 0xe6cc82][i], { tier: 'glossy', roughness: 0.45, transmission: 0.12 })); // E6 玻璃
          vial.position.set(-counterW * 0.4 + i * 0.14, deskTop + 0.115, r.side * 0.12);
          counter.add(vial);
          const cap = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.025, 8), M([0x3a7fb0, 0xc23b2e, 0x2e7d54][i]));
          cap.position.set(vial.position.x, deskTop + 0.205, r.side * 0.12);
          counter.add(cap);
        }
      } else if (r.zoneId === 'staff' || r.zoneId === 'lobby') {
        for (let i = 0; i < 3; i++) {
          box(0.42, 0.035, 0.32, [0xf4f0e5, 0xe4e9ee, 0xf5f4ec][i], counterW * 0.28, deskTop + 0.02 + i * 0.036, r.side * (0.14 - i * 0.025), counter);
        }
        for (let i = 0; i < 4; i++) {
          box(0.045, 0.22, 0.18, [0x3a7fb0, 0xc2563e, 0x2e7d54, 0xd1ac59][i], counterW * 0.42, deskTop + 0.13, r.side * 0.16, counter);
        }
      } else if (r.zoneId === 'cafeteria') {
        box(0.72, 0.11, 0.52, 0xe0d6bf, -counterW * 0.28, deskTop + 0.055, 0, counter);
        for (let i = 0; i < 2; i++) {
          const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.045, 0.13, 10), M(0xf8f4e9, { roughness: 0.82 }));
          cup.position.set(counterW * 0.28 + i * 0.16, deskTop + 0.085, 0);
          counter.add(cup);
        }
      } else if (r.zoneId === 'rehabilitation') {
        box(0.9, 0.12, 0.42, 0x8bb8ae, -counterW * 0.28, deskTop + 0.06, 0, counter);
        for (let i = 0; i < 2; i++) {
          const weight = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.07, 10), M(i ? 0x65899a : 0xc47b63, { roughness: 0.74 }));
          weight.position.set(counterW * 0.28 + i * 0.23, deskTop + 0.1, 0);
          counter.add(weight);
        }
      } else if (r.zoneId === 'logistics') {
        for (let i = 0; i < 3; i++) {
          box(0.34, 0.26, 0.32, [0xc8b493, 0xd5c3a3, 0xbca77f][i], (i - 1) * 0.39, deskTop + 0.13, 0, counter);
          box(0.36, 0.018, 0.03, 0xe9e1cf, (i - 1) * 0.39, deskTop + 0.13, 0.17, counter);
        }
      }
      counter.position.set(cx2, 0, counterZ);
      world.add(counter);
      WORLD_COLLIDERS.push({ x: cx2, z: counterZ, radius: 0.9 });
    }

    // 房间内部的识别物：病房给病床配输液架和床帘，功能房间按用途放候诊椅或物资架。
    if (r.bed) {
      addIVStand(world, r.bedX + r.side * 1.65, r.bedZ - 0.82, r.side > 0 ? 0x75aebc : 0x87b59a);
      addCurtain(world, r.bedX - r.side * 1.7, r.bedZ + 0.55, 1.7, 0);
    } else if (['outpatient', 'lobby', 'nursing_station'].includes(r.zoneId)) {
      const nearDoorZ = r.corridor === 'main'
        ? cz - r.side * 2.2
        : (r.corridor === 'cross' ? cz + r.side * 2.2 : cz);
      addBench(world, cx, nearDoorZ, r.corridor === 'cross' ? Math.PI / 2 : 0, r.zoneId === 'lobby' ? 0x738c9c : 0x6f8d8b);
    } else if (['pharmacy', 'treatment', 'staff', 'logistics', 'imaging', 'rehabilitation'].includes(r.zoneId)) {
      const shelfX = r.corridor === 'main' ? cx - r.side * 2.1 : cx - 0.9;
      const shelfZ = r.corridor === 'main' ? cz : cz + r.side * 1.1;
      addSupplyShelf(world, shelfX, shelfZ, r.corridor === 'cross' ? Math.PI / 2 : 0);
    }

    // 每间房都有自己的护理信息板，挂在入口对面的墙上
    const board = new THREE.Group();
    box(1.55, 0.9, 0.07, 0x81938e, 0, 0, 0, board);
    box(1.45, 0.8, 0.025, 0xf3f4ec, 0, 0, 0.047, board);
    const boardTitle = new THREE.Mesh(new THREE.PlaneGeometry(1.31, 0.27), new THREE.MeshBasicMaterial({
      map: makeTextTexture(r.label, { w: 512, h: 128, bg: '#e8f0eb', border: '#648b83', color: '#315e61', font: 'bold 42px "Microsoft YaHei"' }),
      side: THREE.DoubleSide,
    }));
    boardTitle.position.set(0, 0.22, 0.064);
    board.add(boardTitle);
    for (let i = 0; i < 3; i++) {
      box(0.76, 0.018, 0.012, [0x9baca5, 0xb2bcb6, 0xa4b6ae][i], -0.18, -0.02 - i * 0.16, 0.065, board);
      box(0.2, 0.065, 0.014, [0xe1bc68, 0xc98170, 0x79a5a0][i], 0.48, -0.025 - i * 0.16, 0.066, board);
    }
    if (r.bed) {
      const backX = r.side > 0 ? r.x1 - 0.18 : r.x0 + 0.18;
      board.position.set(backX, 2.05, cz);
      board.rotation.y = -r.side * Math.PI / 2;
    } else if (r.corridor === 'main') {
      const backZ = r.side > 0 ? r.z1 - 0.18 : r.z0 + 0.18;
      board.position.set(cx, 2.05, backZ);
      board.rotation.y = r.side > 0 ? Math.PI : 0;
    } else {
      const backZ = r.side > 0 ? r.z1 - 0.18 : r.z0 + 0.18;
      board.position.set(cx, 2.05, backZ);
      board.rotation.y = r.side > 0 ? Math.PI : 0;
    }
    world.add(board);
  }

  // ---- 主走廊病房门 + 门牌 ----
  const doorZs = [-38, -32, -26, -20, -2, 5, 12, 19, 26, 33, 39];
  let roomNum = 401;
  for (const z of doorZs) {
    for (const side of [-1, 1]) {
      const roomEntrance = ROOMS.some(r => r.corridor === 'main' && r.side === side && Math.abs(r.door - z) < 0.1);
      if (!roomEntrance) {
        box(0.14, 2.2, 1.2, 0xd7ddd4, side * (CORRIDOR_HALF_W - 0.17), 1.1, z);
        box(0.18, 0.5, 0.5, 0xbcd8d4, side * (CORRIDOR_HALF_W - 0.14), 1.5, z);
        const knob = new THREE.Mesh(new THREE.SphereGeometry(0.035, 8, 8), M(0x8a929a, { tier: 'metal', metalness: 0.6, roughness: 0.35 }));
        knob.position.set(side * (CORRIDOR_HALF_W - 0.28), 1.05, z + 0.42); world.add(knob);
      }
      const plate = new THREE.Mesh(new THREE.PlaneGeometry(0.62, 0.3), new THREE.MeshBasicMaterial({ map: makeDoorNumTexture(roomNum + (side > 0 ? 1 : 0)) }));
      plate.position.set(side * (CORRIDOR_HALF_W - 0.16), 2.55, z);
      plate.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2; world.add(plate);
    }
    roomNum += 2;
  }

  // ---- 横走廊功能区门 + 中文门牌 ----
  const crossRooms = [[-21, '治疗配药室'], [-13, '处置换药室'], [13, '医生办公室'], [21, '抢救室']];
  for (const [x, label] of crossRooms) {
    for (const side of [-1, 1]) {
      if (ROOMS.some(r => r.corridor === 'cross' && r.side === side && Math.abs(r.door - x) < 0.1)) continue;
      const z = CROSS_Z + side * CROSS_HALF_W;
      box(1.4, 2.2, 0.14, 0xd7ddd4, x, 1.1, z - side * 0.16);
      const p = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.46), new THREE.MeshBasicMaterial({ map: makeTextTexture(label, { bg: '#eef4f0', border: '#3a7fb0', color: '#2e5a78', font: 'bold 48px "Microsoft YaHei"' }) }));
      p.position.set(x, 2.5, z - side * 0.17); p.rotation.y = side > 0 ? Math.PI : 0; world.add(p);
    }
  }

  // ---- 墙面海报 ----
  const posterSpots = [[1,-34,0],[1,-24,1],[1,16,2],[1,30,3],[-1,-32,2],[-1,8,3],[-1,28,0]];
  for (const [side, z, pi] of posterSpots) {
    const p = new THREE.Mesh(new THREE.PlaneGeometry(0.75, 1.0), new THREE.MeshBasicMaterial({ map: TEX.posters[pi] }));
    p.position.set(side * (CORRIDOR_HALF_W - 0.17), 1.9, z);
    p.rotation.y = side > 0 ? -Math.PI / 2 : Math.PI / 2; world.add(p);
  }

  // ---- 绿植 / 饮水机 / 轮椅 / 垃圾桶 / 灭火器箱（主走廊） ----
  for (const [x, z] of [[-3.8, 36], [3.8, -36], [-3.8, 10], [3.8, 12]]) {
    const g = new THREE.Group();
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(0.26, 0.2, 0.42, 10), M(0x8a6a4a, { roughness: 0.95 }));
    pot.position.y = 0.21; pot.castShadow = false; g.add(pot);
    const soil = new THREE.Mesh(new THREE.CylinderGeometry(0.23, 0.23, 0.03, 10), M(0x4a3a2a)); soil.position.y = 0.42; g.add(soil);
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 0.5, 6), M(0x6a4a2a)); trunk.position.y = 0.65; g.add(trunk);
    for (let i = 0; i < 5; i++) {
      const leaf = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.5, 6), M(0x3e8e4f, { roughness: 0.7 }));
      const a = i / 5 * TAU; leaf.position.set(Math.cos(a) * 0.12, 1.0 + (i % 2) * 0.14, Math.sin(a) * 0.12);
      leaf.rotation.set(rand(-0.5, 0.5), a, rand(-0.4, 0.4)); leaf.castShadow = false; g.add(leaf);
    }
    g.position.set(x, 0, z); world.add(g);
  }
  box(0.5, 1.1, 0.5, 0xf4f4f0, 3.9, 0.55, -40);
  spawnItem('container_bucket', 3.9, 1.32, -40);

  const wc = new THREE.Group();
  const wheelMat = M(0x4a545c, { metalness: 0.5, roughness: 0.5 });
  for (const side of [-1, 1]) {
    const wheel = new THREE.Group();
    const tire = new THREE.Mesh(new THREE.TorusGeometry(0.32, 0.03, 8, 22), M(0x2c3036, { roughness: 0.9 })); wheel.add(tire);
    for (let i = 0; i < 6; i++) { const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.015, 0.6, 0.015), wheelMat); spoke.rotation.z = i / 6 * Math.PI; wheel.add(spoke); }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 8), M(0xc8ccd0, { tier: 'metal', metalness: 0.8, roughness: 0.3 })); hub.rotation.z = Math.PI / 2; wheel.add(hub);
    wheel.position.set(side * 0.3, 0.33, 0); wheel.rotation.y = Math.PI / 2; wheel.castShadow = false; wc.add(wheel);
  }
  box(0.55, 0.06, 0.5, 0x4a6a8a, 0, 0.5, 0, wc);
  box(0.55, 0.55, 0.06, 0x4a6a8a, 0, 0.8, -0.25, wc);
  box(0.05, 0.05, 0.35, wheelMat, -0.28, 0.85, -0.42, wc);
  box(0.05, 0.05, 0.35, wheelMat, 0.28, 0.85, -0.42, wc);
  wc.position.set(-3.7, 0, -30); wc.rotation.y = 0.5; world.add(wc);

  const bin = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.18, 0.6, 12), M(0x5c8a72));
  bin.position.set(3.9, 0.3, 24); bin.castShadow = false; world.add(bin);
  // 灭火器：箱体留作外壳，内部红色瓶体为可拾取
  box(0.05, 0.66, 0.46, 0xa82a1e, CORRIDOR_HALF_W - 0.22, 0.85, 16);
  spawnItem('tool_extinguisher', CORRIDOR_HALF_W - 0.12, 0.85, 16);
  // 墙边医疗武器架：艾棒（处置室门前）与镊子（护士站旁墙面）
  spawnItem('med_moxa', CORRIDOR_HALF_W - 0.12, 0.85, -2);
  spawnItem('med_forceps', -CORRIDOR_HALF_W + 0.85, 0.85, 14);
  // B1 补给：走廊边小凳上放一杯值班咖啡（靠近按 G 拾取，Q 喝下提神）
  box(0.42, 0.5, 0.42, 0xdfe6e2, CORRIDOR_HALF_W - 0.3, 0.25, 6);
  spawnItem('tool_coffee', CORRIDOR_HALF_W - 0.3, 0.5, 6);

  // ---- 治疗车（横走廊，配药室门口） ----
  function treatmentCart(x, z) {
    const g = new THREE.Group();
    box(0.9, 0.05, 0.5, 0xdfe6e2, 0, 0.85, 0, g);
    box(0.9, 0.05, 0.5, 0xdfe6e2, 0, 0.45, 0, g);
    for (const sx of [-0.4, 0.4]) for (const sz of [-0.2, 0.2]) box(0.05, 0.85, 0.05, 0x9aa5a0, sx, 0.43, sz, g);
    world.add(g);
    g.position.set(x, 0, z);
    // 车上物品：2×2 四个槽位，避免互相重叠（靠近哪件就拾哪件）
    spawnItem('med_bottle_blue', x - 0.2, 0.98, z + 0.14);
    spawnItem('med_box_white',   x - 0.2, 0.96, z - 0.14);
    // 左侧治疗车放针管+药丸，右侧抢救车放除颤电极板+手术刀
    if (x < 0) {
      spawnItem('med_syringe', x + 0.2, 0.97, z + 0.14);
      spawnItem('med_pill',    x + 0.2, 0.96, z - 0.14);
    } else {
      spawnItem('med_defib',   x + 0.2, 0.99, z + 0.14);
      spawnItem('med_scalpel', x + 0.2, 0.96, z - 0.14);
    }
  }
  treatmentCart(-17, CROSS_Z + 3.0);
  treatmentCart(17, CROSS_Z - 3.0);

  // ---- 天花板荧光灯 + 通风口 ----
  for (let z = -CORRIDOR_HALF_L + 5; z < CORRIDOR_HALF_L; z += 5.6) {
    box(0.72, 0.09, 2.48, 0x9da9a6, 0, WALL_H - 0.08, z, world, { roughness: 0.62, metalness: 0.12 });
    const fix = box(0.52, 0.025, 2.12, 0xffffff, 0, WALL_H - 0.145, z, world, { emissive: 0xfffbee, emissiveIntensity: 1.55 });
    lightFixtures.push(fix);
  }
  for (const corridor of CROSS_CORRIDORS) {
    for (let x = -corridor.halfLength + 4; x < corridor.halfLength; x += 5.6) {
      if (Math.abs(x) < CORRIDOR_HALF_W + 0.6) continue;
      box(2.48, 0.09, 0.72, 0x9da9a6, x, WALL_H - 0.08, corridor.z, world, { roughness: 0.62, metalness: 0.12 });
      const fix = box(2.12, 0.025, 0.52, 0xffffff, x, WALL_H - 0.145, corridor.z, world, { emissive: 0xfffbee, emissiveIntensity: 1.55 });
      lightFixtures.push(fix);
    }
  }
  for (const z of [-30, -18, 4, 20, 34]) {
    const vent = box(0.55, 0.06, 0.55, 0xb8beb8, 0, WALL_H - 0.03, z);
    for (let i = 0; i < 4; i++) box(0.45, 0.065, 0.03, 0x8a928a, 0, WALL_H - 0.028, z - 0.15 + i * 0.1);
    vent.castShadow = false;
  }

  // ---- 吊挂指示牌 ----
  function hangSign(tex, z) {
    const frame = box(2.5, 0.68, 0.06, 0x3a4a55, 0, 2.72, z); frame.castShadow = false;
    const sp = new THREE.Mesh(new THREE.PlaneGeometry(2.36, 0.56), new THREE.MeshBasicMaterial({ map: tex }));
    sp.position.set(0, 2.72, z + 0.04); world.add(sp);
    box(0.04, 0.42, 0.04, 0x666666, -0.9, 3.1, z); box(0.04, 0.42, 0.04, 0x666666, 0.9, 3.1, z);
  }
  hangSign(makeTextTexture('← 内科病区    外科病区 →', { bg: '#f4f6f2', border: '#2e7d54', color: '#2e7d54' }), -26);
  hangSign(makeTextTexture('护士站 NURSE STATION ↓', { bg: '#f4f6f2', border: '#3a7fb0', color: '#3a7fb0' }), 5);
  hangSign(makeTextTexture('← 治疗室    抢救室 →', { bg: '#f4f6f2', border: '#c2563e', color: '#c2563e' }), CROSS_Z + 0.1);
  hangSign(makeTextTexture('门诊大厅  ·  急诊  ·  影像检查', { bg: '#f4f6f2', border: '#3a7fb0', color: '#2e5a78' }), CROSS_CORRIDORS[0].z);
  hangSign(makeTextTexture('康复治疗  ·  职工食堂  ·  后勤区', { bg: '#f4f6f2', border: '#2e7d54', color: '#2e7d54' }), CROSS_CORRIDORS[2].z);

  // ---- 禁止吸烟标识 ----
  const noSmoke = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), new THREE.MeshBasicMaterial({
    map: makeTextTexture('禁止吸烟', { w: 256, h: 256, bg: '#f6f6f2', border: '#c23b2e', color: '#c23b2e', font: 'bold 56px "Microsoft YaHei"' }),
  }));
  noSmoke.position.set(CORRIDOR_HALF_W - 0.17, 2.05, 22); noSmoke.rotation.y = -Math.PI / 2; world.add(noSmoke);

  // ---- 主走廊尽头双开门（安全出口） ----
  for (const dx of [-0.85, 0.85]) {
    for (const zz of [CORRIDOR_HALF_L - 0.2, -CORRIDOR_HALF_L + 0.2]) {
      box(1.66, 2.15, 0.12, 0x7a8894, dx, 1.08, zz);
      box(1.2, 0.5, 0.14, 0xbcd8e8, dx, 1.7, zz);
      const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 1.3, 8), M(0xc8ccd0, { tier: 'metal', metalness: 0.8, roughness: 0.3 }));
      bar.rotation.z = Math.PI / 2; bar.position.set(dx, 1.0, zz + (zz > 0 ? -0.1 : 0.1)); bar.castShadow = false; world.add(bar);
    }
  }
  const exitSign = new THREE.Mesh(new THREE.PlaneGeometry(1.4, 0.5), new THREE.MeshBasicMaterial({ map: makeTextTexture('安全出口', { bg: '#1c8a4a', color: '#ffffff', font: 'bold 72px "Microsoft YaHei"' }) }));
  exitSign.position.set(0, 2.6, CORRIDOR_HALF_L - 0.35); exitSign.rotation.y = Math.PI; world.add(exitSign);

  // ---- 护士站（弧形柜台 + 物品） ----
  const station = new THREE.Group();
  const CX = -7.6, CZ = 2, R = 4.3, SEG = 7;
  const counterMat = M(0x4aa0a8, { roughness: 0.55 });
  const topMat = M(0xffffff, { roughness: 0.3 });
  for (let i = 0; i < SEG; i++) {
    const th = (-30 + 60 * (i / (SEG - 1))) * Math.PI / 180;
    const px = CX + Math.cos(th) * R, pz = CZ + Math.sin(th) * R;
    const ry = -th + Math.PI / 2;
    const body = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.02, 0.42), counterMat);
    body.position.set(px, 0.51, pz); body.rotation.y = ry; body.castShadow = true; body.receiveShadow = true; station.add(body);
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.09, 0.55), topMat);
    top.position.set(px, 1.07, pz); top.rotation.y = ry; top.castShadow = false; station.add(top);
    const trim = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.05, 0.58), M(0x35707e));
    trim.position.set(px, 0.99, pz); trim.rotation.y = ry; station.add(trim);
  }
  box(0.5, 0.16, 0.36, 0xf6f6f0, -3.75, 1.2, CZ - 1.5, station);
  box(0.42, 0.13, 0.32, 0xf0f0ea, -3.6, 1.19, CZ + 1.25, station);
  box(0.3, 0.16, 0.24, 0x3a7fb0, -3.55, 1.21, CZ + 0.1, station);
  const phone = box(0.24, 0.1, 0.18, 0x2c3036, -3.5, 1.17, CZ - 0.6, station);
  const handset = new THREE.Mesh(new THREE.TorusGeometry(0.08, 0.025, 6, 10, Math.PI), M(0x1f2429));
  handset.position.set(-3.5, 1.26, CZ - 0.6); handset.rotation.y = Math.PI / 2; station.add(handset);
  const cup = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.04, 0.11, 8), M(0xd8dce2));
  cup.position.set(-3.42, 1.23, CZ - 1.1); station.add(cup);
  for (let i = 0; i < 3; i++) {
    const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.13, 5), M([0xc23b2e, 0x3a7fb0, 0x2e7d54][i]));
    pen.position.set(-3.42 + (i - 1) * 0.02, 1.29, CZ - 1.1); pen.rotation.z = rand(-0.2, 0.2); station.add(pen);
  }
  const monStand = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.5, 6), M(0x555f66, { tier: 'metal', metalness: 0.6, roughness: 0.4 }));
  monStand.position.set(-3.35, 1.32, CZ + 0.6); station.add(monStand);
  const monBody = new THREE.Mesh(new THREE.BoxGeometry(0.52, 0.36, 0.16), M(0x22262c));
  monBody.position.set(-3.35, 1.75, CZ + 0.6); monBody.rotation.y = 0.5; monBody.castShadow = false; station.add(monBody);
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.44, 0.28), new THREE.MeshBasicMaterial({ map: TEX.ecg }));
  screen.position.set(-3.24, 1.75, CZ + 0.65); screen.rotation.y = 0.5 + Math.PI / 2 - 0.15; station.add(screen);
  world.add(station);

  // ---- 护士站红十字标识 ----
  const rcG = new THREE.Group();
  const rcBg = new THREE.Mesh(new THREE.BoxGeometry(0.72, 0.72, 0.05), M(0xf6f6f2)); rcG.add(rcBg);
  const rc1 = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.13, 0.06), M(0xc23b2e));
  const rc2 = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.4, 0.06), M(0xc23b2e));
  rcG.add(rc1, rc2); rcG.position.set(-4.3, 2.5, CZ); rcG.rotation.y = Math.PI / 2; rcG.castShadow = false; world.add(rcG);

  // ---- 应急指示灯（战斗点亮） ----
  for (const z of [-38, -20, 0, 20, 38]) {
    for (const side of [-1, 1]) {
      const l = box(0.26, 0.15, 0.15, 0x5a1512, side * (CORRIDOR_HALF_W - 0.16), 2.6, z, world, { emissive: 0x330000, emissiveIntensity: 0.4 });
      lightFixtures.push(l);
    }
  }
  for (const corridor of CROSS_CORRIDORS) for (const x of [-18, 18]) {
    for (const side of [-1, 1]) {
      const l = box(0.15, 0.15, 0.26, 0x5a1512, x, 2.6, corridor.z + side * (corridor.halfWidth - 0.16), world, { emissive: 0x330000, emissiveIntensity: 0.4 });
      lightFixtures.push(l);
    }
  }

  // ---- E6 场景细节第二轮：候诊椅、垃圾桶、湿滑提示 ----
  function addTrashBin(parent, x, z) {
    const g = new THREE.Group();
    const body = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.2, 0.5, 12), M(0x7a8a86, { tier: 'plastic', roughness: 0.6 }));
    body.position.y = 0.25; g.add(body);
    const top = new THREE.Mesh(new THREE.CylinderGeometry(0.21, 0.18, 0.06, 12), M(0x5a6a66, { tier: 'plastic', roughness: 0.5 }));
    top.position.y = 0.53; g.add(top);
    g.position.set(x, 0, z); g.traverse(o => { if (o.isMesh) o.castShadow = true; }); parent.add(g);
    WORLD_COLLIDERS.push({ x, z, radius: 0.25 });
    return g;
  }
  function addWetFloorSign(parent, x, z, rotation = 0) {
    const g = new THREE.Group();
    const stand = new THREE.Mesh(new THREE.BoxGeometry(0.35, 0.55, 0.04), M(0xf2c94c, { tier: 'plastic', roughness: 0.4 }));
    stand.position.y = 0.275; g.add(stand);
    g.position.set(x, 0, z); g.rotation.y = rotation; g.traverse(o => { if (o.isMesh) o.castShadow = true; }); parent.add(g);
    WORLD_COLLIDERS.push({ x, z, radius: 0.2 });
    return g;
  }
  // 沿主走廊靠墙放置垃圾桶与湿滑提示，避开装饰门、通道口、NPC 路线与导航路点；候诊椅 E7 改为可推设备，见 initPushables
  addTrashBin(world, 5.4, -12);
  addTrashBin(world, -3.9, 8);
  addWetFloorSign(world, 1.7, -15, Math.PI / 4);
}

buildEnvironment();

// 场景氛围：分区导视色灯箱、地面导视带/污渍/拖地水迹、柔和补光、少量尘埃与淡雾
const atmosphere = createAtmosphere({ world, camera, lightFixtures, quality: postfx ? postfx.tier : 'low' });

const STATION = { cx: -7.6, cz: 2, r: 4.3, pad: 0.42 };

/* ---------------- 粒子系统 ---------------- */
function makePointsSystem(count, size, color, opacity) {
  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(count * 3);
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mat = new THREE.PointsMaterial({ color, size, map: TEX.soft, transparent: true, opacity, depthWrite: false, sizeAttenuation: true });
  const pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.visible = false;
  scene.add(pts);
  return { pts, pos, geo, count, items: new Array(count).fill(null).map(() => ({ life: 0, maxLife: 1, vel: new THREE.Vector3(), pos: new THREE.Vector3() })) };
}
const spray = makePointsSystem(320, 0.3, 0xffffff, 0.8);
const puffs = makePointsSystem(100, 0.18, 0xf6f6f2, 0.9);
const downPuffs = makePointsSystem(140, 0.26, 0xd8d8d4, 0.7);

function emit(sys, origin, dir, speed, spread, life, gravity = 0) {
  for (const it of sys.items) {
    if (it.life > 0) continue;
    it.life = it.maxLife = life * rand(0.7, 1.15);
    it.pos.copy(origin);
    it.vel.set(dir.x + rand(-spread, spread), dir.y + rand(-spread, spread), dir.z + rand(-spread, spread)).normalize().multiplyScalar(speed * rand(0.55, 1.25));
    it.gravity = gravity;
    return;
  }
}
function updatePoints(sys, dt) {
  let any = false;
  for (let i = 0; i < sys.count; i++) {
    const it = sys.items[i];
    if (it.life <= 0) { sys.pos[i * 3 + 1] = -999; continue; }
    any = true;
    it.life -= dt;
    it.vel.y -= (it.gravity || 0) * dt;
    it.pos.addScaledVector(it.vel, dt);
    sys.pos[i * 3] = it.pos.x;
    sys.pos[i * 3 + 1] = it.pos.y;
    sys.pos[i * 3 + 2] = it.pos.z;
  }
  sys.pts.visible = any;
  if (any) sys.geo.attributes.position.needsUpdate = true;
}

/* 星星迸射（命中特效） */
const starPool = [];
for (let i = 0; i < 10; i++) {
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.star, transparent: true, depthWrite: false }));
  s.visible = false;
  scene.add(s);
  starPool.push({ spr: s, life: 0 });
}
function starFlash(pos, big = false) {
  for (const it of starPool) {
    if (it.life > 0) continue;
    it.life = 0.26;
    it.spr.visible = true;
    it.spr.position.copy(pos);
    it.big = big;
    it.spr.material.rotation = rand(0, TAU);
    return;
  }
}
function updateStarFx(dt) {
  for (const it of starPool) {
    if (it.life <= 0) continue;
    it.life -= dt;
    const k = 1 - it.life / 0.26;
    const sc = (it.big ? 0.7 : 0.42) * (0.3 + k * 0.7);
    it.spr.scale.set(sc, sc, 1);
    it.spr.material.opacity = 1 - k;
    it.spr.position.y += dt * 0.8;
    if (it.life <= 0) it.spr.visible = false;
  }
}

/* ---------------- 武器打击特效（阶段 8，精简版） ---------------- */
// 思路：一张配色表 + 四件现成工具，不另做粒子/环/电弧三套池子。
//   命中粒子  -> 已有的 puffs 点系统（emit，单色，武器色走 fxTint 染色敌人）
//   命中标记  -> 角色受击闪色、短停顿与武器材质反馈
//   挥击刀光  -> 8 个平面池 slashPool（唯一保留的新池，挥击方向感靠它）
//   强命中闪光 -> 3 盏点光池 flashPool（只给艾棒/除颤等强武器）
// 每件武器只差：配色、是否有短闪光和音效。
// 药丸是回血道具，挥击不走武器命中特效（shape=pill 不在表里，自然走通用星星）。
const WEAPON_FX = {
  syringe:      { color: 0x6fd2ff, big: false, light: null,      sfx: 'stab' },
  giant_syringe:{ color: 0x6dffb0, big: true,  light: 0x58ffb0, sfx: 'stab' },
  scalpel:      { color: 0xffffff, big: false, light: null,      sfx: 'slice' },
  forceps:      { color: 0xffe9a8, big: false, light: null,      sfx: 'block' },
  moxa:         { color: 0xff8a1e, big: true,  light: 0xff8a3a, sfx: 'crackle' },
  defib:        { color: 0x7fd0ff, big: true,  light: 0x66c2ff, sfx: 'zap' },
  extinguisher: { color: 0xdfefff, big: false, light: null,      sfx: 'hit' },
};
function weaponFx(shape) { return WEAPON_FX[shape] || null; }

// 挥击刀光：一条发光扁带沿朝向快速掠过（8 个就够，转得快也够用）
const slashPool = [];
for (let i = 0; i < 8; i++) {
  const m = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), m);
  mesh.rotation.x = -Math.PI / 2;
  mesh.visible = false; scene.add(mesh);
  slashPool.push({ mesh, life: 0, maxLife: 0.18 });
}
function slashTrail(pos, yaw, range, color, y = 1.08) {
  for (const sl of slashPool) {
    if (sl.life > 0) continue;
    sl.life = sl.maxLife = 0.26;
    sl.mesh.visible = true;
    sl.mesh.material.color.setHex(color);
    sl.mesh.material.opacity = 0.9;
    sl.mesh.position.set(pos.x + Math.sin(yaw) * range * 0.5, y, pos.z + Math.cos(yaw) * range * 0.5);
    sl.mesh.rotation.order = 'YXZ';
    sl.mesh.rotation.set(-Math.PI / 2, yaw, 0); // 先绕 Y 转向，再放平，保证刀光贴地水平展开
    sl.mesh.scale.set(0.32, range, 1);
    return;
  }
}

// 短闪光：让重击短暂照亮周围
const flashPool = [];
for (let i = 0; i < 3; i++) {
  const light = new THREE.PointLight(0xffffff, 0, 6, 2);
  scene.add(light);
  flashPool.push({ light, life: 0, maxLife: 0.18, base: 0 });
}
function fxLight(pos, color, base = 12) {
  for (const fl of flashPool) {
    if (fl.life > 0) continue;
    fl.life = fl.maxLife = 0.18; fl.base = base;
    fl.light.color.setHex(color); fl.light.intensity = base; fl.light.position.copy(pos);
    return;
  }
}

function updateWeaponFx(dt) {
  for (const sl of slashPool) {
    if (sl.life <= 0) continue;
    sl.life -= dt;
    const k = 1 - clamp(sl.life / sl.maxLife, 0, 1);
    sl.mesh.material.opacity = (1 - k) * 0.85;
    sl.mesh.scale.x = 0.32 + k * 0.55;
    if (sl.life <= 0) sl.mesh.visible = false;
  }
  for (const fl of flashPool) {
    if (fl.life <= 0) continue;
    fl.life -= dt;
    fl.light.intensity = Math.max(0, fl.base * (fl.life / fl.maxLife));
  }
}

// 武器命中用受击染色、少量粉尘和材质闪光，避免卡通星星遮住身体反应。
function spawnWeaponHitFx(shape, pos) {
  const conf = weaponFx(shape);
  if (!conf) return;
  if (conf.light) fxLight(pos, conf.light, conf.big ? 16 : 9);
}

// 武器音色：按配色表 sfx 放一个声音。forceps 用 block、灭火器用 hit 是表里现成的，都能播。
function weaponHitSound(shape) {
  const conf = weaponFx(shape);
  const sfx = conf && conf.sfx;
  if (sfx === 'stab') AudioSys.stab();
  else if (sfx === 'slice') AudioSys.slice();
  else if (sfx === 'crackle') AudioSys.crackle();
  else if (sfx === 'zap') AudioSys.zap();
  else if (sfx === 'snap') AudioSys.snap();
  else if (sfx === 'block') AudioSys.block();
  else if (sfx === 'hit') AudioSys.hit(1.2, 'metal');
}
function weaponTrail(shape, yaw, range) {
  const conf = weaponFx(shape);
  slashTrail(player.pos, yaw, range, conf ? conf.color : 0xffffff);
}

/* 掉落心心：击倒后掉落，靠近自动拾取回血并累计红十字 */
const hearts = [];
function spawnHeart(pos, n = 1) {
  for (let i = 0; i < n; i++) {
    const spr = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.heart, transparent: true, depthWrite: false }));
    const ang = (i / n) * TAU + rand(0, 1.2);
    const rr = n > 1 ? rand(0.4, 0.9) : 0;
    const base = pos.clone();
    base.x += Math.cos(ang) * rr; base.z += Math.sin(ang) * rr; base.y = 0.72;
    spr.position.copy(base);
    spr.scale.setScalar(0.55);
    spr.visible = true;
    scene.add(spr);
    hearts.push({ spr, base, t: rand(0, 6), life: 20 });
  }
}
function updateHearts(dt) {
  for (let i = hearts.length - 1; i >= 0; i--) {
    const h = hearts[i];
    h.t += dt; h.life -= dt;
    h.spr.position.y = h.base.y + Math.sin(h.t * 3) * 0.16;
    h.spr.material.rotation = Math.sin(h.t * 2) * 0.12;
    const fade = h.life < 3 ? Math.max(0.35, h.life / 3) : 1;
    h.spr.scale.setScalar(0.55 * fade + Math.sin(h.t * 4) * 0.03);
    const dx = player.pos.x - h.spr.position.x, dz = player.pos.z - h.spr.position.z;
    if (dx * dx + dz * dz < 1.7 * 1.7) {
      player.hp = Math.min(player.maxHp, player.hp + 18);
      game.crosses = (game.crosses | 0) + 1;
      updateCrossHUD();
      scorePopup('+18 生命 ✚', h.spr.position.clone().setY(1.5), 'gold');
      AudioSys.ding(920);
      scene.remove(h.spr); h.spr.material.dispose();
      hearts.splice(i, 1);
      continue;
    }
    if (h.life <= 0) { scene.remove(h.spr); h.spr.material.dispose(); hearts.splice(i, 1); }
  }
}

/* 飞舞的文件纸片 */
const papers = [];
for (let i = 0; i < 16; i++) {
  const p = new THREE.Mesh(new THREE.PlaneGeometry(0.3, 0.4), new THREE.MeshBasicMaterial({ color: 0xffffff, side: THREE.DoubleSide, transparent: true }));
  p.visible = false;
  scene.add(p);
  papers.push({ mesh: p, life: 0, vel: new THREE.Vector3(), spin: new THREE.Vector3() });
}
function emitPapers(origin, n) {
  let c = 0;
  for (const p of papers) {
    if (p.life > 0) continue;
    p.life = rand(1.0, 1.6);
    p.mesh.visible = true;
    p.mesh.position.copy(origin).add(new THREE.Vector3(rand(-0.3, 0.3), rand(0, 0.5), rand(-0.3, 0.3)));
    p.vel.set(rand(-2.4, 2.4), rand(2.5, 5), rand(-2.4, 2.4));
    p.spin.set(rand(-6, 6), rand(-6, 6), rand(-6, 6));
    p.mesh.material.opacity = 1;
    if (++c >= n) break;
  }
}
function updatePapers(dt) {
  for (const p of papers) {
    if (p.life <= 0) continue;
    p.life -= dt;
    p.vel.y -= 7 * dt;
    p.vel.multiplyScalar(1 - 1.2 * dt);
    p.mesh.position.addScaledVector(p.vel, dt);
    p.mesh.rotation.x += p.spin.x * dt;
    p.mesh.rotation.y += p.spin.y * dt;
    p.mesh.rotation.z += p.spin.z * dt;
    if (p.mesh.position.y < 0.05 || p.life <= 0) { p.life = 0; p.mesh.visible = false; }
    else p.mesh.material.opacity = Math.min(1, p.life);
  }
}

/* ---------------- 角色工厂 V2 ---------------- */
const HAIR_DARK = [0x241d18, 0x2c2620, 0x1a1512, 0x35291f];
const SKINS = [0xf5d0aa, 0xf0c8a2, 0xe8bc92, 0xfad8b8];

function makeFace(headG, opt) {
  if (opt.refined) return makeFaceRefined(headG, opt);
  const skin = M(opt.skin, { tier: 'skin' });
  const F = {};
  // 眼睛（眼白 + 虹膜 + 高光）
  for (const side of [-1, 1]) {
    const eye = new THREE.Group();
    eye.position.set(side * 0.062, 0.015, 0.148);
    const sclera = new THREE.Mesh(G('sclera', () => new THREE.SphereGeometry(0.042, 10, 10)), M(0xffffff, { roughness: 0.25 }));
    sclera.scale.set(1, 1, 0.55);
    eye.add(sclera);
    const iris = new THREE.Mesh(G('iris', () => new THREE.SphereGeometry(0.021, 8, 8)), M(opt.iris || 0x2c2420, { roughness: 0.3 }));
    iris.position.z = 0.03;
    eye.add(iris);
    const hl = new THREE.Mesh(G('hl', () => new THREE.SphereGeometry(0.007, 6, 6)), M(0xffffff));
    hl.position.set(0.009, 0.011, 0.045);
    eye.add(hl);
    if (opt.lashes) { // 上睫毛线（护士淡妆）
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.082, 0.009, 0.012), M(0x3a2b26));
      lid.position.set(0, 0.043, 0.02);
      lid.rotation.z = side * 0.07;
      eye.add(lid);
    }
    headG.add(eye);
    F[side < 0 ? 'eyeL' : 'eyeR'] = eye;
    // 眉毛
    const brow = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.014, 0.02), M(opt.hair));
    brow.position.set(side * 0.062, opt.worry ? 0.09 : 0.082, 0.14); // E3：忧虑眉位置略高
    brow.rotation.z = opt.worry ? side * 0.36 : opt.angry ? side * -0.32 : side * -0.06; // E3：worry 时内侧挑眉（忧虑）
    headG.add(brow);
  }
  // 鼻子
  const nose = new THREE.Mesh(G('nose', () => new THREE.SphereGeometry(0.02, 8, 8)), M(opt.noseColor || opt.skin, { roughness: 0.7 }));
  nose.position.set(0, -0.02, 0.158);
  nose.scale.set(1, 0.9, 0.9);
  headG.add(nose);
  F.nose = nose;
  // 嘴（微笑/皱眉弧线）
  const mouth = new THREE.Mesh(
    G('mouth', () => new THREE.TorusGeometry(0.032, 0.009, 6, 12, Math.PI * 0.85)),
    M(0x8a4438, { roughness: 0.6 })
  );
  mouth.position.set(0, -0.062, 0.138);
  mouth.rotation.x = opt.smile ? -0.5 : -0.5;
  if (!opt.smile) mouth.rotation.z = Math.PI; // 翻转成皱眉
  headG.add(mouth);
  F.mouth = mouth;
  // 耳朵
  for (const side of [-1, 1]) {
    const ear = new THREE.Mesh(G('ear', () => new THREE.SphereGeometry(0.032, 8, 8)), skin);
    ear.position.set(side * 0.158, 0, 0.01);
    ear.scale.set(0.6, 1, 0.8);
    headG.add(ear);
  }
  // E3：疲惫眼圈（家属 0x8a6f5f）/ 解酒茶渍（drunk 0xc9a24a）
  if (opt.underEye) {
    for (const side of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.SphereGeometry(0.045, 10, 8), M(opt.underEye, { roughness: 0.85 }));
      ring.position.set(side * 0.062, -0.008, 0.142); ring.scale.set(1.15, 0.55, 0.35); headG.add(ring);
    }
  }
  // 家属下垂疲惫眼睑
  if (opt.worry) {
    for (const side of [-1, 1]) {
      const lid = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.014, 0.012), M(opt.hair, { roughness: 0.9 }));
      lid.position.set(side * 0.062, -0.02, 0.148); lid.rotation.z = side * -0.12; headG.add(lid);
    }
  }
  // 腮红（醉汉/护士淡妆）
  if (opt.blush) {
    for (const side of [-1, 1]) {
      const b = new THREE.Mesh(new THREE.CircleGeometry(0.028, 10), M(0xf2a08a, { transparent: true, opacity: 0.5, roughness: 1 }));
      b.position.set(side * 0.095, -0.045, 0.128);
      b.rotation.y = side * 0.5;
      headG.add(b);
    }
  }
  return F;
}

/* 主角护士的精细脸部：更接近真人的五官比例与结构 */
function makeFaceRefined(headG, opt) {
  const skinMat = M(opt.skin, { tier: 'skin', roughness: 0.6 });
  const F = {};
  const irisMat = M(0x4a3a2e, { roughness: 0.35 });
  for (const side of [-1, 1]) {
    const eye = new THREE.Group();
    eye.position.set(side * 0.056, 0.018, 0.136);
    eye.rotation.y = side * 0.06;
    const sclera = new THREE.Mesh(new THREE.SphereGeometry(0.033, 14, 12), M(0xf7f4ee, { roughness: 0.22 }));
    sclera.scale.set(1.35, 1.0, 0.42);
    eye.add(sclera);
    const iris = new THREE.Mesh(new THREE.SphereGeometry(0.016, 12, 10), irisMat);
    iris.position.z = 0.0125;
    iris.scale.z = 0.3;
    eye.add(iris);
    const pupil = new THREE.Mesh(new THREE.SphereGeometry(0.0068, 10, 8), M(0x1b1412, { roughness: 0.3 }));
    pupil.position.z = 0.0148;
    pupil.scale.z = 0.3;
    eye.add(pupil);
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.0032, 6, 6), M(0xffffff));
    hl.position.set(0.0045, 0.0055, 0.0158);
    eye.add(hl);
    // 上睫毛线和下眼睑，让眼睛呈杏形
    const lash = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.0075, 0.008), M(0x2f2320, { roughness: 0.7 }));
    lash.position.set(0, 0.0295, 0.004);
    lash.rotation.z = side * -0.06;
    eye.add(lash);
    const lowerLid = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.0032, 0.006), M(0xb98d7c, { roughness: 0.7 }));
    lowerLid.position.set(0, -0.0255, 0.006);
    eye.add(lowerLid);
    headG.add(eye);
    F[side < 0 ? 'eyeL' : 'eyeR'] = eye;

    const brow = new THREE.Mesh(new THREE.CapsuleGeometry(0.0062, 0.052, 3, 6), M(opt.hair, { roughness: 0.8 }));
    brow.position.set(side * 0.057, 0.056, 0.133);
    brow.rotation.z = Math.PI / 2 + side * -0.1;
    brow.rotation.y = side * 0.12;
    headG.add(brow);

    const ear = new THREE.Mesh(new THREE.SphereGeometry(0.027, 10, 8), skinMat);
    ear.position.set(side * 0.144, 0.004, 0.006);
    ear.scale.set(0.55, 1.05, 0.8);
    headG.add(ear);
  }
  // 鼻梁、鼻头与鼻翼
  const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.021, 0.075, 0.02), skinMat);
  bridge.position.set(0, 0.012, 0.145);
  bridge.rotation.x = -0.1;
  headG.add(bridge);
  const tip = new THREE.Mesh(new THREE.SphereGeometry(0.0155, 10, 8), skinMat);
  tip.position.set(0, -0.025, 0.156);
  tip.scale.set(1, 0.85, 0.85);
  headG.add(tip);
  for (const side of [-1, 1]) {
    const wing = new THREE.Mesh(new THREE.SphereGeometry(0.0092, 8, 6), skinMat);
    wing.position.set(side * 0.0125, -0.031, 0.149);
    wing.scale.set(1, 0.8, 0.9);
    headG.add(wing);
  }
  // 上唇、下唇和唇线
  const upperLip = new THREE.Mesh(new THREE.SphereGeometry(0.029, 12, 10), M(0xb96f63, { roughness: 0.55 }));
  upperLip.position.set(0, -0.058, 0.145);
  upperLip.scale.set(1.3, 0.34, 0.4);
  headG.add(upperLip);
  const lowerLip = new THREE.Mesh(new THREE.SphereGeometry(0.027, 12, 10), M(0xc47f74, { roughness: 0.55 }));
  lowerLip.position.set(0, -0.0715, 0.146);
  lowerLip.scale.set(1.1, 0.42, 0.44);
  headG.add(lowerLip);
  const lipLine = new THREE.Mesh(new THREE.BoxGeometry(0.032, 0.0035, 0.006), M(0x8c5046, { roughness: 0.7 }));
  lipLine.position.set(0, -0.0668, 0.1522);
  headG.add(lipLine);
  // 嘴角微微上扬，避免面无表情
  for (const side of [-1, 1]) {
    const corner = new THREE.Mesh(new THREE.SphereGeometry(0.0042, 8, 6), M(0x8c5046, { roughness: 0.7 }));
    corner.position.set(side * 0.0205, -0.0634, 0.1522);
    headG.add(corner);
  }
  // 淡腮红
  for (const side of [-1, 1]) {
    const blush = new THREE.Mesh(new THREE.CircleGeometry(0.025, 12), M(0xe8a08c, { transparent: true, opacity: 0.24, roughness: 1 }));
    blush.position.set(side * 0.085, -0.032, 0.121);
    blush.rotation.y = side * 0.62;
    headG.add(blush);
  }
  return F;
}

function makeHair(headG, style, hairColor) {
  const hm = M(hairColor, { roughness: 0.85 });
  const H = {};
  if (style === 'nurseTied') { // 主角护士：侧分刘海 + 低马尾
    const cap = new THREE.Mesh(new THREE.SphereGeometry(0.163, 18, 14, 0, TAU, 0, Math.PI * 0.62), hm);
    cap.position.set(0, 0.016, -0.018);
    cap.scale.set(1.02, 1.06, 0.99);
    cap.castShadow = true;
    headG.add(cap);
    // 斜向一侧的刘海，露出眉毛和额头
    const fringe = new THREE.Mesh(new THREE.SphereGeometry(0.095, 14, 10), hm);
    fringe.position.set(0.024, 0.118, 0.088);
    fringe.scale.set(1.22, 0.4, 0.72);
    fringe.rotation.z = -0.16;
    headG.add(fringe);
    const fringeSide = new THREE.Mesh(new THREE.SphereGeometry(0.058, 12, 8), hm);
    fringeSide.position.set(-0.093, 0.092, 0.082);
    fringeSide.scale.set(0.8, 0.65, 0.66);
    headG.add(fringeSide);
    // 鬓角碎发：只到耳上，露出脸颊
    for (const side of [-1, 1]) {
      const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.017, 0.07, 4, 8), hm);
      lock.position.set(side * 0.139, -0.008, 0.028);
      lock.rotation.z = side * -0.06;
      lock.rotation.x = 0.08;
      headG.add(lock);
    }
    // 低马尾：从发带处向颈后垂下，可随走路摆动
    const ponyPivot = new THREE.Group();
    ponyPivot.position.set(0, -0.005, -0.13);
    headG.add(ponyPivot);
    const tail = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.13, 5, 10), hm);
    tail.position.set(0, -0.06, -0.018);
    tail.rotation.x = -0.35;
    ponyPivot.add(tail);
    const tail2 = new THREE.Mesh(new THREE.CapsuleGeometry(0.036, 0.11, 5, 9), hm);
    tail2.position.set(0, -0.155, -0.052);
    tail2.rotation.x = -0.18;
    ponyPivot.add(tail2);
    const tailTip = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.075, 8), hm);
    tailTip.position.set(0, -0.242, -0.07);
    tailTip.rotation.x = Math.PI;
    ponyPivot.add(tailTip);
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.012, 6, 14), M(0x2d8590));
    tie.position.set(0, 0.012, -0.128);
    tie.rotation.x = Math.PI / 2 - 0.18;
    headG.add(tie);
    H.pony = ponyPivot;
  } else if (style === 'slick') { // E3：大背头（醉酒者专属）
    const slickDome = new THREE.Mesh(new THREE.SphereGeometry(0.172, 14, 10, 0, TAU, 0, Math.PI * 0.56), hm);
    slickDome.position.set(0, 0.02, -0.014); slickDome.scale.set(0.9, 0.8, 1.02); slickDome.castShadow = true; headG.add(slickDome);
    const backSweep = new THREE.Mesh(new THREE.SphereGeometry(0.16, 14, 10, 0, TAU, 0, Math.PI * 0.4), hm);
    backSweep.position.set(0, 0.055, -0.052); backSweep.scale.set(0.9, 0.58, 1.06); headG.add(backSweep);
    const fringe = new THREE.Mesh(new THREE.SphereGeometry(0.15, 14, 10, 0, TAU, 0, Math.PI * 0.32), hm);
    fringe.position.set(0, 0.1, 0.02); fringe.scale.set(0.92, 0.48, 1.0); headG.add(fringe);
  } else if (style === 'cap') { // 号贩子鸭舌帽：短发顶 + 帽檐（E1）
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.17, 14, 10, 0, TAU, 0, Math.PI * 0.55), hm);
    dome.position.set(0, 0.02, -0.01);
    dome.castShadow = true;
    headG.add(dome);
    const brim = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.012, 16, 1, false, -Math.PI * 0.35, Math.PI * 0.7), hm);
    brim.position.set(0, 0.085, 0.1);
    brim.rotation.x = 0.22;
    headG.add(brim);
  } else if (style === 'bob') { // 护士黑色齐肩发+发髻
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.172, 14, 12, 0, TAU, 0, Math.PI * 0.62), hm);
    dome.position.set(0, 0.015, -0.015);
    headG.add(dome);
    for (const side of [-1, 1]) {
      const lock = new THREE.Mesh(new THREE.CapsuleGeometry(0.05, 0.1, 4, 8), hm);
      lock.position.set(side * 0.145, -0.02, -0.02);
      lock.rotation.z = side * 0.12;
      headG.add(lock);
    }
    const fringe = new THREE.Mesh(new THREE.TorusGeometry(0.13, 0.045, 6, 14, Math.PI), hm);
    fringe.position.set(0, 0.06, 0.03);
    fringe.rotation.x = -0.35;
    headG.add(fringe);
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.08, 10, 8), hm);
    bun.position.set(0, 0.06, -0.16);
    headG.add(bun);
    const tie = new THREE.Mesh(new THREE.TorusGeometry(0.055, 0.014, 6, 12), M(0x333333));
    tie.position.set(0, 0.06, -0.13);
    tie.rotation.x = Math.PI / 2 - 0.3;
    headG.add(tie);
    H.bun = bun;
  } else if (style === 'combover') { // 科长地中海
    const side = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10, 0, TAU, 0, Math.PI * 0.5), hm);
    side.position.set(0, -0.01, 0);
    side.scale.set(1, 0.55, 1);
    headG.add(side);
    for (let i = 0; i < 3; i++) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.16 - i * 0.03, 0.012, 0.09), hm);
      strip.position.set(0.04 - i * 0.05, 0.13 - i * 0.012, 0.02);
      strip.rotation.z = -0.15 + i * 0.05;
      headG.add(strip);
    }
  } else if (style === 'baldFringe') { // 大爷地中海光顶+周围一圈
    const fringe = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.05, 6, 16, Math.PI * 1.15), hm);
    fringe.position.set(0, -0.01, -0.02);
    fringe.rotation.x = Math.PI / 2 + 0.25;
    headG.add(fringe);
  } else if (style === 'messy') { // 醉汉乱发
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.17, 12, 10, 0, TAU, 0, Math.PI * 0.58), hm);
    dome.position.set(0, 0.01, -0.01);
    headG.add(dome);
    for (let i = 0; i < 5; i++) {
      const tuft = new THREE.Mesh(new THREE.ConeGeometry(0.028, 0.09, 5), hm);
      const a = rand(0, TAU);
      tuft.position.set(Math.cos(a) * 0.09, 0.13, Math.sin(a) * 0.09);
      tuft.rotation.set(rand(-0.7, 0.7), 0, rand(-0.7, 0.7));
      headG.add(tuft);
    }
  } else if (style === 'thinning') { // 副院长稀疏背头
    const back = new THREE.Mesh(new THREE.SphereGeometry(0.168, 12, 10, Math.PI * 0.62, Math.PI * 1.7, 0, Math.PI * 0.6), hm);
    back.position.set(0, 0.005, 0);
    headG.add(back);
    const top = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.01, 0.14), hm);
    top.position.set(0, 0.145, 0.015);
    headG.add(top);
  } else if (style === 'short') { // 普通短发
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.172, 14, 12, 0, TAU, 0, Math.PI * 0.55), hm);
    dome.position.set(0, 0.012, -0.01);
    headG.add(dome);
    const sideBurn = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.08, 0.08), hm);
    sideBurn.position.set(0.15, -0.03, 0);
    headG.add(sideBurn);
    const sideBurn2 = sideBurn.clone(); sideBurn2.position.x = -0.15;
    headG.add(sideBurn2);
  } else if (style === 'bunLady') { // 阿姨盘发
    const dome = new THREE.Mesh(new THREE.SphereGeometry(0.172, 14, 12, 0, TAU, 0, Math.PI * 0.6), hm);
    dome.position.set(0, 0.012, -0.015);
    headG.add(dome);
    const bun = new THREE.Mesh(new THREE.SphereGeometry(0.085, 10, 8), hm);
    bun.position.set(0, 0.08, -0.13);
    headG.add(bun);
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.02, 0.03), M(0xc23b2e));
    clip.position.set(0, 0.12, -0.06);
    headG.add(clip);
  }
  return H;
}

/* 完整角色 */
function buildCharacter(role) {
  // 保持旧函数签名，允许战斗家属通过 arguments[1] 注入外观参数。
  const appearance = arguments[1] || {};
  const root = new THREE.Group();
  const isFamilyBrawler = role === 'familyBrawler';
  const isFamily = role === 'family' || isFamilyBrawler;
  const isOrderly = role === 'orderly';
  const isSecurity = role === 'security';
  const familyVariant = isFamilyBrawler ? randInt(0, 2) : 0;
  const rig = { root, role: isFamilyBrawler ? 'family' : role, mats: [], baseY: 0 };
  // Keep the authored pose unchanged while giving combat falls a hip pivot.
  const pose = new THREE.Group();
  const body = new THREE.Group();
  pose.position.y = 0.96;
  body.position.y = -0.96;
  pose.add(body);
  root.add(pose);
  rig.pose = pose;
  const C = {}; // 配色

  const isNurse = role === 'nurse' || role === 'playerNurse';
  const isPlayerNurse = role === 'playerNurse';
  const skin = role === 'drunk' ? 0xe8b28e : isPlayerNurse ? 0xe9b78e : isFamilyBrawler ? [0xd2a07f, 0xc58f70, 0xb97d63][familyVariant] : SKINS[randInt(0, SKINS.length - 1)];
  const hairC = isNurse ? 0x241d18 : isFamilyBrawler ? [0x39332d, 0x51443a, 0x302b29][familyVariant] : HAIR_DARK[randInt(0, HAIR_DARK.length - 1)];
  const female = isNurse || (isFamilyBrawler ? !!appearance.female : role === 'family' && Math.random() < 0.45);

  /* ---- 腿（髋-膝-脚） ---- */
  const pantsC = isPlayerNurse ? 0xf4f5f1 : role === 'nurse' ? 0xf5f6f2 : role === 'chief' ? 0x2c3038 : role === 'boss' || isSecurity ? 0x33383f : role === 'scammer' ? 0x2e4a3e : role === 'drunk' ? 0x4a4038 : role === 'family' ? 0x54595f : isFamilyBrawler ? /* E3：family/drunk 专属裤色 */ [0x33383f, 0x4a4438, 0x393d40][familyVariant] : isOrderly ? 0x35434b : [0x3a4046, 0x4a4438, 0x2f3a44, 0x50524a][randInt(0, 3)];
  const shoeC = isNurse ? 0xf8f8f5 : isFamilyBrawler ? 0x29282a : [0x2c2c30, 0x4a3a2c, 0x333a40][randInt(0, 2)];
  for (const side of [-1, 1]) {
    const hip = new THREE.Group();
    hip.position.set(side * (isPlayerNurse ? 0.112 : 0.125), 0.92, 0);
    // 大腿
    const thighR = isPlayerNurse ? 0.06 : role === 'boss' ? 0.085 : 0.068;
    const thigh = new THREE.Mesh(new THREE.CapsuleGeometry(thighR, isPlayerNurse ? 0.34 : 0.3, 4, 10), M(pantsC));
    thigh.position.y = -0.2;
    thigh.castShadow = true;
    hip.add(thigh);
    // 膝关节组
    const knee = new THREE.Group();
    knee.position.y = -0.42;
    hip.add(knee);
    const shinR = isPlayerNurse ? 0.052 : role === 'boss' ? 0.075 : 0.06;
    const shin = new THREE.Mesh(new THREE.CapsuleGeometry(shinR, isPlayerNurse ? 0.32 : 0.3, 4, 10), M(pantsC));
    shin.position.y = -0.2;
    shin.castShadow = true;
    knee.add(shin);
    // 鞋
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.13, 0.08, 0.25), M(shoeC, { roughness: 0.6 }));
    foot.position.set(0, -0.44, 0.05);
    foot.castShadow = true;
    knee.add(foot);
    if (isPlayerNurse) {
      // 圆头护士鞋，避免方盒状的脚
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.064, 12, 10), M(shoeC, { roughness: 0.58 }));
      toe.position.set(0, -0.442, 0.155);
      toe.scale.set(1.0, 0.62, 0.72);
      toe.castShadow = true;
      knee.add(toe);
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.134, 0.025, 0.252), M(0x52646a, { roughness: 0.8 }));
      sole.position.set(0, -0.478, 0.05);
      knee.add(sole);
      for (let lace = 0; lace < 2; lace++) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.008, 0.012), M(0x78aeb2, { roughness: 0.55 }));
        stripe.position.set(0, -0.418, 0.105 + lace * 0.035);
        knee.add(stripe);
      }
    } else if (isFamilyBrawler) {
      // 圆头便鞋和薄鞋底，减少家属脚部的积木感。
      const toe = new THREE.Mesh(new THREE.SphereGeometry(0.068, 10, 8), M(shoeC, { roughness: 0.72 }));
      toe.position.set(0, -0.444, 0.145);
      toe.scale.set(1.0, 0.62, 0.82);
      toe.castShadow = true;
      knee.add(toe);
      const sole = new THREE.Mesh(new THREE.BoxGeometry(0.138, 0.022, 0.255), M(0x1f2023, { roughness: 0.86 }));
      sole.position.set(0, -0.478, 0.05);
      knee.add(sole);
    }
    body.add(hip);
    rig[side < 0 ? 'legL' : 'legR'] = hip;
    rig[side < 0 ? 'kneeL' : 'kneeR'] = knee;
  }

  /* ---- 骨盆 ---- */
  const pelvis = new THREE.Mesh(new THREE.SphereGeometry(0.2, 12, 10), M(pantsC));
  pelvis.position.y = 0.98;
  pelvis.scale.set(isPlayerNurse ? 1.04 : 1, isPlayerNurse ? 0.74 : 0.72, isPlayerNurse ? 0.8 : 0.75);
  pelvis.castShadow = true;
  body.add(pelvis);

  /* ---- 上半身（腰部枢轴，可扭转） ---- */
  const upper = new THREE.Group();
  upper.position.y = 1.02;
  body.add(upper);
  rig.upper = upper;

  if (isNurse) {
    if (isPlayerNurse) {
      const scrub = M(0xf3f5f1, { tier: 'matte', roughness: 0.86, bumpMap: TEX.fabricRelief, bumpScale: 0.012 });
      const scrubLight = M(0xffffff, { tier: 'matte', roughness: 0.8, bumpMap: TEX.fabricRelief, bumpScale: 0.008 });
      const piping = M(0x9bc8c8, { roughness: 0.62 });
      const darkTrim = M(0x3a8793, { roughness: 0.68 });
      rig.mats.push(scrub, scrubLight);

      // 一整片车削成型的刷手服：下摆、髋、收腰、胸廓、溜肩，接近真人比例
      const scrubProfile = [
        new THREE.Vector2(0.196, -0.31), new THREE.Vector2(0.213, -0.27),
        new THREE.Vector2(0.208, -0.19), new THREE.Vector2(0.190, -0.11),
        new THREE.Vector2(0.176, -0.03), new THREE.Vector2(0.180, 0.05),
        new THREE.Vector2(0.193, 0.13), new THREE.Vector2(0.206, 0.23),
        new THREE.Vector2(0.207, 0.29), new THREE.Vector2(0.196, 0.35),
        new THREE.Vector2(0.172, 0.395), new THREE.Vector2(0.130, 0.428),
        new THREE.Vector2(0.075, 0.448),
      ];
      const body = new THREE.Mesh(new THREE.LatheGeometry(scrubProfile, 24), scrub);
      body.scale.z = 0.74;
      body.castShadow = true;
      upper.add(body);
      const scrubRadiusAt = y => {
        const yy = clamp(y, scrubProfile[0].y, scrubProfile[scrubProfile.length - 1].y);
        for (let i = 1; i < scrubProfile.length; i++) {
          const a = scrubProfile[i - 1], b = scrubProfile[i];
          if (yy <= b.y) return lerp(a.x, b.x, (yy - a.y) / (b.y - a.y));
        }
        return scrubProfile[scrubProfile.length - 1].x;
      };
      const scrubFrontZ = (x, y, offset = 0.006) => {
        const r = scrubRadiusAt(y);
        const xx = clamp(x, -r * 0.995, r * 0.995);
        return Math.sqrt(Math.max(0, r * r - xx * xx)) * 0.74 + offset;
      };
      const scrubPatch = (x, y, w, h, material, offset = 0.006) => {
        const cols = 5, rows = 4, positions = [], uvs = [], indices = [];
        for (let row = 0; row <= rows; row++) for (let col = 0; col <= cols; col++) {
          const px = x - w / 2 + w * col / cols;
          const py = y - h / 2 + h * row / rows;
          positions.push(px, py, scrubFrontZ(px, py, offset));
          uvs.push(col / cols, row / rows);
        }
        for (let row = 0; row < rows; row++) for (let col = 0; col < cols; col++) {
          const a = row * (cols + 1) + col, b = a + 1, c = a + cols + 1, d = c + 1;
          indices.push(a, b, d, a, d, c);
        }
        const geo = new THREE.BufferGeometry();
        geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
        geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
        geo.setIndex(indices); geo.computeVertexNormals();
        const mesh = new THREE.Mesh(geo, material);
        mesh.castShadow = false;
        upper.add(mesh);
        return mesh;
      };
      const scrubPipe = (points, radius, material) => {
        const curve = new THREE.CatmullRomCurve3(points.map(([x, y]) => new THREE.Vector3(x, y, scrubFrontZ(x, y, 0.009))));
        const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 24, radius, 6, false), material);
        upper.add(mesh);
        return mesh;
      };
      const scrubRing = (y, radius, material) => {
        const major = scrubRadiusAt(y) + radius * 0.72;
        const points = Array.from({ length: 32 }, (_, i) => {
          const a = i / 32 * TAU;
          return new THREE.Vector3(Math.cos(a) * major, y, Math.sin(a) * major * 0.74);
        });
        const curve = new THREE.CatmullRomCurve3(points, true);
        const mesh = new THREE.Mesh(new THREE.TubeGeometry(curve, 64, radius, 6, true), material);
        upper.add(mesh);
        return mesh;
      };
      rig.scrubSurface = { frontZ: scrubFrontZ, patch: scrubPatch, pipe: scrubPipe, ring: scrubRing };
      // 下摆压线
      scrubRing(-0.305, 0.006, piping);
      // 收腰处的浅色滚边
      scrubRing(-0.03, 0.007, darkTrim);

      // 背部医疗十字
      const backPatch = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.012), piping);
      backPatch.position.set(0, 0.24, -0.148);
      upper.add(backPatch);
      const backCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.012, 0.009), darkTrim);
      const backCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.052, 0.009), darkTrim);
      backCrossH.position.set(0, 0.24, -0.156);
      backCrossV.position.copy(backCrossH.position);
      upper.add(backCrossH, backCrossV);

      // V 领、门襟和口袋按躯干曲面贴合，降低浮空与切进身体的概率
      scrubPipe([[-0.072, 0.43], [-0.042, 0.365], [0, 0.32], [0.042, 0.365], [0.072, 0.43]], 0.007, piping);
      scrubPatch(0, 0.16, 0.014, 0.23, darkTrim, 0.009);
      for (let i = 0; i < 3; i++) {
        const y = 0.265 - i * 0.075;
        const button = new THREE.Mesh(new THREE.SphereGeometry(0.009, 8, 6), M(0xd6e4e2, { metalness: 0.22, roughness: 0.38 }));
        button.position.set(0, y, scrubFrontZ(0, y, 0.014));
        upper.add(button);
      }
      for (const side of [-1, 1]) {
        scrubPatch(side * 0.116, 0.075, 0.102, 0.105, scrubLight, 0.006);
        scrubPatch(side * 0.116, 0.126, 0.104, 0.012, piping, 0.009);
        const seamPoints = [-0.23, -0.08, 0.11, 0.28].map(y => [side * scrubRadiusAt(y) * 0.79, y]);
        scrubPipe(seamPoints, 0.0035, scrubLight);
      }
      // 小红十字绣在左胸袋上，蓝绿滚边保留制服识别色
      const crossRed = M(0xc23b2e, { roughness: 0.52 });
      scrubPatch(-0.116, 0.082, 0.038, 0.009, crossRed, 0.015);
      scrubPatch(-0.116, 0.082, 0.009, 0.038, crossRed, 0.016);
    } else {
    // 护士连衣裙（车削成型裙摆）
    const dressMat = M(0xf2a0b5, { roughness: 0.75 });
    rig.mats.push(dressMat);
    const pts = [
      new THREE.Vector2(0.255, 0.0), new THREE.Vector2(0.24, 0.09),
      new THREE.Vector2(0.195, 0.24), new THREE.Vector2(0.165, 0.38),
      new THREE.Vector2(0.175, 0.54), new THREE.Vector2(0.135, 0.68),
      new THREE.Vector2(0.098, 0.76),
    ];
    const dress = new THREE.Mesh(new THREE.LatheGeometry(pts, 18), dressMat);
    dress.position.y = -0.42; // 使裙摆下沿位于世界 y≈0.60
    dress.scale.z = 0.82;
    dress.castShadow = true;
    upper.add(dress);
    // 白色衣领
    const collar = new THREE.Mesh(new THREE.TorusGeometry(0.095, 0.028, 8, 16), M(0xfafaf7, { roughness: 0.5 }));
    collar.position.y = 0.335; collar.rotation.x = Math.PI / 2;
    upper.add(collar);
    // 前襟纽扣
    for (let i = 0; i < 4; i++) {
      const btn = new THREE.Mesh(new THREE.SphereGeometry(0.012, 6, 6), M(0xf8f8f4));
      btn.position.set(0, 0.26 - i * 0.11, 0.145);
      upper.add(btn);
    }
    // 白围裙（带红十字口袋）
    const apron = new THREE.Mesh(new THREE.CylinderGeometry(0.145, 0.165, 0.3, 12, 1, false, -0.55, 1.1), M(0xfbfaf6, { roughness: 0.55 }));
    apron.position.set(0, 0.05, 0.055);
    apron.rotation.y = Math.PI / 2 - 0.55 / 2;
    apron.scale.z = 0.62;
    apron.castShadow = true;
    upper.add(apron);
    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.09, 0.012), M(0xf2f2ee));
    pocket.position.set(0, -0.02, 0.155);
    upper.add(pocket);
    const cr1 = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.016, 0.014), M(0xc23b2e));
    const cr2 = new THREE.Mesh(new THREE.BoxGeometry(0.016, 0.05, 0.014), M(0xc23b2e));
    cr1.position.set(0, -0.02, 0.163); cr2.position.set(0, -0.02, 0.163);
    upper.add(cr1, cr2);
    // 小黄鸭徽章
    const duck = new THREE.Group();
    const db = new THREE.Mesh(new THREE.SphereGeometry(0.03, 8, 8), M(0xf5c518, { roughness: 0.4 }));
    db.scale.set(1, 0.85, 0.7);
    const dh = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 8), M(0xf5c518, { roughness: 0.4 }));
    dh.position.set(0, 0.03, 0.015);
    const beak = new THREE.Mesh(new THREE.ConeGeometry(0.008, 0.02, 5), M(0xe88a2a));
    beak.position.set(0, 0.032, 0.038); beak.rotation.x = Math.PI / 2;
    const de1 = new THREE.Mesh(new THREE.SphereGeometry(0.004, 4, 4), M(0x222222));
    de1.position.set(0.008, 0.042, 0.026);
    const de2 = de1.clone(); de2.position.x = -0.008;
    duck.add(db, dh, beak, de1, de2);
    duck.position.set(0.12, 0.21, 0.15);
    duck.scale.setScalar(0.85);
    upper.add(duck);
    }
  } else {
    // 敌人躯干（椭球）
    let jacketC;
    if (role === 'chief') jacketC = 0xf2f2ec; // E3：科长白大褂
    else if (role === 'family') jacketC = 0x708090; // E3：普通家属探视蓝灰外套
    else if (role === 'boss') jacketC = 0xf5f3ea;
    else if (role === 'drunk') jacketC = 0x5c8a4e; // E3：醉酒者旧绿夹克
    else if (role === 'scammer') jacketC = 0xb8532f;
    else if (isFamilyBrawler) jacketC = [0x74604d, 0x526a78, 0x7b5148][familyVariant];
    else if (isOrderly) jacketC = 0x6caaa5;
    else if (isSecurity) jacketC = 0x2d4e63;
    else jacketC = [0x8a9aa5, 0x74624a, 0x5c6e46, 0x94553f, 0x4a5a6e, 0x6e4a5a, 0x50606e][randInt(0, 6)];
    const torsoMat = M(jacketC, isFamilyBrawler
      ? { roughness: 0.94, bumpMap: TEX.fabricRelief, bumpScale: 0.012 }
      : { roughness: 0.88 });
    rig.mats.push(torsoMat);
    const w = role === 'boss' ? 1.3 : isFamilyBrawler ? [1.08, 0.98, 1.02][familyVariant] : 1;
    const torsoGeometry = role === 'family' || isFamilyBrawler
      ? new THREE.LatheGeometry([
          new THREE.Vector2(0.16, -0.10), new THREE.Vector2(0.18, -0.06),
          new THREE.Vector2(0.19, 0.05), new THREE.Vector2(0.17, 0.16),
          new THREE.Vector2(0.175, 0.30), new THREE.Vector2(0.215, 0.42),
          new THREE.Vector2(0.22, 0.47), new THREE.Vector2(0.17, 0.52),
          new THREE.Vector2(0.075, 0.55),
        ], 20)
      : new THREE.SphereGeometry(0.245, 14, 12);
    const torso = new THREE.Mesh(torsoGeometry, torsoMat);
    torso.position.y = 0.22;
    torso.scale.set(0.85 * w, isFamily ? 1 : 1.28, 0.62 * (role === 'boss' ? 0.95 : 0.72));
    torso.castShadow = true;
    upper.add(torso);
    rig.torso = torso;
    // 衬衫门襟 + 纽扣
    const shirtMat = M(isFamilyBrawler ? [0xd8cbb8, 0xc9d3d4, 0xe2d4c7][familyVariant] : 0xf8f8f4, { roughness: 0.9 });
    const placket = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.34, 0.02), shirtMat);
    const chestZ = isFamilyBrawler ? 0.108 : 0.155 * (role === 'boss' ? 1.1 : 1);
    placket.position.set(0, 0.22, chestZ);
    upper.add(placket);
    for (let i = 0; i < 3; i++) {
      const btn = new THREE.Mesh(new THREE.SphereGeometry(0.011, 6, 6), M(isFamilyBrawler ? 0x8f7b61 : 0x2c3036, { metalness: isFamilyBrawler ? 0.25 : 0.04, roughness: 0.55 }));
      btn.position.set(0, 0.32 - i * 0.1, isFamilyBrawler ? 0.119 : 0.165 * (role === 'boss' ? 1.1 : 1));
      upper.add(btn);
    }
    // 领子
    for (const side of [-1, 1]) {
      const lapel = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.14, 0.018), shirtMat);
      lapel.position.set(side * 0.055, 0.36, isFamilyBrawler ? 0.105 : 0.145);
      lapel.rotation.z = side * 0.35;
      upper.add(lapel);
    }
    if (isFamilyBrawler) {
      const pocketMat = M(0x85725d, { roughness: 0.94, bumpMap: TEX.fabricRelief, bumpScale: 0.01 });
      for (const side of [-1, 1]) {
        const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.084, 0.092, 0.012), pocketMat);
        pocket.position.set(side * 0.115, 0.21, 0.083);
        upper.add(pocket);
        const flap = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.018, 0.016), shirtMat);
        flap.position.set(side * 0.115, 0.255, 0.091);
        upper.add(flap);
      }
      // 腰带和金属扣让上衣、裤子的连接更清楚，也帮助俯视镜头读出腰线。
      const belt = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.018, 7, 20), M(0x403329, { roughness: 0.72 }));
      belt.position.set(0, -0.055, 0.015);
      belt.rotation.x = Math.PI / 2;
      belt.scale.z = 0.76;
      upper.add(belt);
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.055, 0.045, 0.018), M(0xb18b4b, { tier: 'metal', metalness: 0.62, roughness: 0.38 }));
      buckle.position.set(0, -0.055, 0.155);
      upper.add(buckle);
    }
    // 领带（科长/副院长）
    if (role === 'chief' || role === 'boss') {
      const tieC = role === 'boss' ? 0xa82a3a : 0x2c4a7a;
      const knot = new THREE.Mesh(new THREE.BoxGeometry(0.045, 0.04, 0.025), M(tieC, { roughness: 0.5 }));
      knot.position.set(0, 0.365, 0.16 * (role === 'boss' ? 1.1 : 1));
      const tongue = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.22, 0.018), M(tieC, { roughness: 0.5 }));
      tongue.position.set(0, 0.24, 0.16 * (role === 'boss' ? 1.1 : 1));
      upper.add(knot, tongue);
    }
    // 副院长大肚 + 腰带
    if (role === 'boss') {
      const belly = new THREE.Mesh(new THREE.SphereGeometry(0.27, 14, 12), torsoMat);
      belly.position.set(0, 0.1, 0.1);
      belly.scale.set(1.05, 0.9, 0.82);
      belly.castShadow = true;
      upper.add(belly);
      const belt = new THREE.Mesh(new THREE.TorusGeometry(0.21, 0.035, 8, 18), M(0x3a3026, { roughness: 0.6 }));
      belt.position.set(0, -0.04, 0.02);
      belt.rotation.x = Math.PI / 2 + 0.15;
      belt.scale.set(1.05, 1, 0.8);
      upper.add(belt);
      const buckle = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.045, 0.02), M(0xd8b04a, { tier: 'metal', metalness: 0.7, roughness: 0.3 }));
      buckle.position.set(0, -0.04, 0.22);
      upper.add(buckle);
    }
    // 女性家属：裙子
    if (female) {
      const skirt = new THREE.Mesh(new THREE.ConeGeometry(0.26, 0.42, 14, 1, true), M(jacketC));
      skirt.position.y = -0.12;
      skirt.castShadow = true;
      upper.add(skirt);
    }
  }

  /* ---- 手臂（肩-肘-手） ---- */
  const sleeveC = isPlayerNurse ? 0xf3f5f1 : isFamilyBrawler ? [0x665340, 0x465c68, 0x6b443d][familyVariant] : role === 'nurse' ? 0xf5f6f2 : role === 'chief' || role === 'boss' ? 0xf2f2ec : role === 'drunk' ? 0x5c8a4e : role === 'scammer' ? 0xb8532f : role === 'family' ? 0x708090 : isOrderly /* E3：family 袖管贴合 */ ? 0x4f918d : isSecurity ? 0x2d4e63 : null;
  for (const side of [-1, 1]) {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * (isPlayerNurse ? 0.20 : role === 'boss' ? 0.3 : 0.245), isPlayerNurse ? 0.37 : 0.46, 0);
    // 肩球
    const shoulderBall = new THREE.Mesh(new THREE.SphereGeometry(isPlayerNurse ? 0.06 : 0.06, 12, 10), M(sleeveC || 0x8a9aa5));
    shoulderBall.castShadow = true;
    if (isPlayerNurse) shoulderBall.scale.set(1.1, 0.9, 1.0);
    shoulder.add(shoulderBall);
    const upperArm = new THREE.Mesh(new THREE.CapsuleGeometry(isPlayerNurse ? 0.043 : 0.048, 0.18, 4, 10), M(sleeveC || 0x8a9aa5));
    upperArm.position.y = -0.12;
    upperArm.castShadow = true;
    shoulder.add(upperArm);
    if (isPlayerNurse) {
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.047, 0.009, 6, 12), M(0xa9d5d5, { roughness: 0.65 }));
      cuff.position.y = -0.215;
      cuff.rotation.x = Math.PI / 2;
      shoulder.add(cuff);
    }
    // 肘关节组
    const elbow = new THREE.Group();
    elbow.position.y = -0.25;
    shoulder.add(elbow);
    const foreC = (role === 'chief' || role === 'boss' || isSecurity) ? (isSecurity ? 0x283642 : 0xf2f2ec) : (isNurse || isFamily || role === 'drunk' || isOrderly) ? skin : 0x8a9aa5;
    const forearm = new THREE.Mesh(new THREE.CapsuleGeometry(isPlayerNurse ? 0.036 : 0.042, isPlayerNurse ? 0.17 : 0.16, 4, 10), M(foreC));
    forearm.position.y = -0.11;
    forearm.castShadow = true;
    elbow.add(forearm);
    const hand = new THREE.Mesh(new THREE.SphereGeometry(0.055, 8, 8), M(skin, { tier: 'skin' }));
    hand.position.y = -0.23;
    hand.scale.set(isPlayerNurse ? 0.75 : 0.85, isPlayerNurse ? 1.0 : 1.1, isPlayerNurse ? 0.62 : 0.75);
    hand.castShadow = true;
    elbow.add(hand);
    if (isPlayerNurse) {
      // 手掌、四指与拇指，让手的轮廓更像真人
      const palm = new THREE.Mesh(new THREE.BoxGeometry(0.072, 0.075, 0.038), M(skin, { tier: 'skin', roughness: 0.66 }));
      palm.position.set(0, -0.278, 0.008);
      palm.rotation.x = -0.06;
      elbow.add(palm);
      for (let f = 0; f < 4; f++) {
        const long = f === 1 || f === 2;
        const finger = new THREE.Mesh(new THREE.CapsuleGeometry(0.0105, long ? 0.045 : 0.036, 3, 6), M(skin, { tier: 'skin', roughness: 0.66 }));
        finger.position.set((f - 1.5) * 0.019, long ? -0.324 : -0.318, 0.006);
        finger.rotation.x = -0.12;
        elbow.add(finger);
      }
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.013, 0.032, 3, 6), M(skin, { tier: 'skin', roughness: 0.66 }));
      thumb.position.set(side * -0.044, -0.262, 0.016);
      thumb.rotation.z = side * 0.7;
      elbow.add(thumb);
    }
    if (isFamilyBrawler) {
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.008, 6, 12), M(0x8c765f, { roughness: 0.82 }));
      cuff.position.y = -0.205;
      cuff.rotation.x = Math.PI / 2;
      shoulder.add(cuff);
    }
    elbow.rotation.x = -0.22;
    upper.add(shoulder);
    rig[side < 0 ? 'armL' : 'armR'] = shoulder;
    rig[side < 0 ? 'elbowL' : 'elbowR'] = elbow;
  }

  /* ---- 头 ---- */
  const headG = new THREE.Group();
  headG.position.y = isPlayerNurse ? 0.70 : 0.72;   // 主角头略小、脖子更短，接近真人比例
  upper.add(headG);
  rig.head = headG;
  const headMat = M(skin, { tier: 'skin', roughness: 0.62 });
  rig.mats.push(headMat);
  // 脖子：主角使用更细更短的颈部，避免卡通长颈
  const neck = new THREE.Mesh(new THREE.CylinderGeometry(isPlayerNurse ? 0.048 : 0.062, isPlayerNurse ? 0.068 : 0.08, isPlayerNurse ? 0.22 : 0.38, isPlayerNurse ? 16 : 12), M(skin, { tier: 'skin', roughness: 0.65 }));
  neck.position.y = isPlayerNurse ? -0.152 : -0.18;
  neck.castShadow = true;
  headG.add(neck);
  // 锁骨过渡：填补脖根与肩之间的断层
  const clavicle = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8), M(skin, { tier: 'skin', roughness: 0.66 }));
  clavicle.position.y = isPlayerNurse ? -0.245 : -0.31;
  clavicle.scale.set(isPlayerNurse ? 1.4 : 1.15, isPlayerNurse ? 0.32 : 0.5, isPlayerNurse ? 0.8 : 0.72);
  clavicle.castShadow = true;
  if (!isPlayerNurse) headG.add(clavicle);   // 主角的锁骨由衣服轮廓衔接，避免脖子下面出现白色圆环
  const head = new THREE.Mesh(new THREE.SphereGeometry(isPlayerNurse ? 0.155 : 0.165, isPlayerNurse ? 20 : 16, isPlayerNurse ? 18 : 14), headMat);
  head.castShadow = true;
  headG.add(head);
  rig.headMesh = head;
  if (isPlayerNurse) {
    // 拉长头型，补上下颌、下巴，摆脱正球形的头
    head.scale.set(0.94, 1.05, 0.99);
    const jaw = new THREE.Mesh(new THREE.SphereGeometry(0.112, 16, 12), headMat);
    jaw.position.set(0, -0.07, 0.012);
    jaw.scale.set(0.95, 0.75, 0.9);
    jaw.castShadow = true;
    headG.add(jaw);
    const chin = new THREE.Mesh(new THREE.SphereGeometry(0.04, 12, 10), headMat);
    chin.position.set(0, -0.128, 0.055);
    chin.scale.set(1.15, 0.72, 0.85);
    chin.castShadow = true;
    headG.add(chin);
  }

  // 脸
  const faceOpt = {
    skin, hair: hairC,
    refined: isPlayerNurse,
    angry: !isNurse && !isOrderly && !isSecurity,
    smile: isNurse || isOrderly,
    blush: isNurse || role === 'drunk',
    worry: role === 'family', // E3：普通家属忧虑眉 + 疲惫脸色
    underEye: role === 'family' ? 0x8a6f5f : role === 'drunk' ? 0xc9a24a : null, // E3：家属疲惫眼圈 / 醉者解酒茶渍眼
    noseColor: role === 'drunk' ? 0xd86a5a : null,
    iris: role === 'boss' ? 0x3a2c20 : undefined,
    lashes: isNurse,
  };
  rig.face = makeFace(headG, faceOpt);

  // 发型
  let hairStyle = 'short';
  if (isPlayerNurse) hairStyle = 'nurseTied';
  else if (role === 'nurse') hairStyle = 'bob';
  else if (isFamilyBrawler) hairStyle = 'messy';
  else if (role === 'chief') hairStyle = 'combover';
  else if (role === 'boss') hairStyle = 'thinning';
  else if (role === 'drunk') hairStyle = 'slick'; // E3：醉酒者大背头，与 familyBrawler messy 分开
  else if (role === 'scammer') hairStyle = 'cap';
  else if (female) hairStyle = 'bunLady';
  else hairStyle = ['short', 'baldFringe', 'short', 'short'][randInt(0, 3)];
  rig.hair = makeHair(headG, hairStyle, hairC);

  // 护士帽 + 听诊器 + 胸牌 + 袖口（精细护士造型）
  if (role === 'nurse') {
    const whiteM = M(0xfbfaf7, { roughness: 0.5 });
    // ---- 经典燕尾护士帽 ----
    const cap = new THREE.Group();
    const capBody = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.101, 0.088, 4, 1, false), whiteM);
    capBody.rotation.y = Math.PI / 4;
    capBody.castShadow = true;
    cap.add(capBody);
    const capTop = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.012, 0.118), whiteM);
    capTop.position.y = 0.046;
    cap.add(capTop);
    const brim = new THREE.Mesh(new THREE.BoxGeometry(0.168, 0.018, 0.014), M(0xf2a0b5, { roughness: 0.6 }));
    brim.position.set(0, 0.004, 0.094);
    cap.add(brim);
    const cMat = M(0xc23b2e);
    const c1 = new THREE.Mesh(new THREE.BoxGeometry(0.044, 0.014, 0.01), cMat);
    const c2 = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.044, 0.01), cMat);
    c1.position.set(0, 0.014, 0.1); c2.position.set(0, 0.014, 0.1);
    cap.add(c1, c2);
    for (const sg of [-1, 1]) { // 帽后燕尾翘角
      const tail = new THREE.Mesh(new THREE.ConeGeometry(0.05, 0.078, 3), whiteM);
      tail.position.set(sg * 0.06, 0.072, -0.052);
      tail.rotation.x = -0.45;
      cap.add(tail);
    }
    cap.position.set(0, 0.19, -0.02);
    cap.rotation.x = -0.16;
    headG.add(cap);
    // ---- 听诊器：V形软管 + 耳件 + 听诊头 ----
    const steth = new THREE.Group();
    const tubeM = M(0x2f3a42, { roughness: 0.6, metalness: 0.15 });
    for (const sg of [-1, 1]) {
      const tube = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.34, 6), tubeM);
      tube.position.set(sg * 0.052, 0.215, 0.088);
      tube.rotation.z = sg * 0.16;
      tube.rotation.x = -0.13;
      steth.add(tube);
      const ear = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 8), M(0xc8ccd0, { tier: 'metal', metalness: 0.6, roughness: 0.3 }));
      ear.position.set(sg * 0.03, 0.375, 0.062);
      steth.add(ear);
    }
    const chestPiece = new THREE.Mesh(new THREE.CylinderGeometry(0.034, 0.034, 0.012, 14), M(0xb8c0c6, { tier: 'metal', metalness: 0.7, roughness: 0.3 }));
    chestPiece.rotation.x = Math.PI / 2;
    chestPiece.position.set(0.065, 0.05, 0.168);
    steth.add(chestPiece);
    upper.add(steth);
    // ---- 工牌挂绳 + 胸牌 ----
    const badgeTex = makeTextTexture('实习护士', { w: 256, h: 128, bg: '#fbfaf7', color: '#2e6f9e', font: 'bold 54px "Microsoft YaHei", sans-serif', border: '#8fbcd8' });
    const badge = new THREE.Mesh(new THREE.PlaneGeometry(0.135, 0.068), new THREE.MeshBasicMaterial({ map: badgeTex, transparent: true, side: THREE.DoubleSide }));
    badge.position.set(-0.02, 0.14, 0.175);
    upper.add(badge);
    for (const sg of [-1, 1]) {
      const strap = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.27, 0.006), M(0x3a7fb0));
      strap.position.set(sg * 0.07, 0.3, 0.108);
      strap.rotation.z = sg * 0.05;
      upper.add(strap);
    }
    // ---- 白色袖口（双上臂） ----
    for (const sg of [-1, 1]) {
      const cuff = new THREE.Mesh(new THREE.TorusGeometry(0.051, 0.011, 6, 10), whiteM);
      cuff.position.y = -0.19;
      cuff.rotation.x = Math.PI / 2;
      rig[sg < 0 ? 'armL' : 'armR'].add(cuff);
    }
    // 手表
    const watch = new THREE.Mesh(new THREE.TorusGeometry(0.042, 0.012, 6, 12), M(0xe8e4da));
    watch.position.set(0, -0.17, 0);
    watch.rotation.x = Math.PI / 2;
    rig.elbowL.add(watch);
  }
  if (isPlayerNurse) {
    // 低调的发夹让玩家在俯视镜头下也有稳定的轮廓识别点
    const clipMat = M(0x60b8b4, { metalness: 0.28, roughness: 0.4 });
    const hairClip = new THREE.Group();
    const clipBar = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.012, 0.018), clipMat);
    const clipPin = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.006, 0.012), M(0xe6c989, { metalness: 0.55, roughness: 0.34 }));
    clipPin.position.y = -0.012;
    hairClip.add(clipBar, clipPin);
    hairClip.position.set(0.092, 0.088, 0.078);
    hairClip.rotation.z = -0.35;
    headG.add(hairClip);

    // 白色护士帽：贴在头顶，红十字和蓝绿色细边与刷手服配色呼应
    const cap = new THREE.Group();
    const capWhite = M(0xfafbf8, { roughness: 0.72, bumpMap: TEX.fabricRelief, bumpScale: 0.006 });
    const capCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.106, 0.12, 0.075, 12), capWhite);
    capCrown.position.y = 0.025;
    capCrown.castShadow = true;
    cap.add(capCrown);
    const capTop = new THREE.Mesh(new THREE.CircleGeometry(0.106, 12), capWhite);
    capTop.rotation.x = -Math.PI / 2;
    capTop.position.y = 0.064;
    cap.add(capTop);
    const capBand = new THREE.Mesh(new THREE.TorusGeometry(0.115, 0.006, 5, 16), M(0x9bc8c8, { roughness: 0.62 }));
    capBand.position.y = -0.01;
    capBand.rotation.x = Math.PI / 2;
    cap.add(capBand);
    const capCrossMat = M(0xc23b2e, { roughness: 0.52 });
    const capCrossH = new THREE.Mesh(new THREE.BoxGeometry(0.047, 0.014, 0.008), capCrossMat);
    const capCrossV = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.047, 0.008), capCrossMat);
    capCrossH.position.set(0, 0.026, 0.116);
    capCrossV.position.copy(capCrossH.position);
    cap.add(capCrossH, capCrossV);
    cap.position.set(0, 0.148, -0.018);
    cap.rotation.x = -0.08;
    headG.add(cap);

    // 胸牌、笔和连续软管听诊器
    const badgeTex = makeTextTexture('实习护士', { w: 256, h: 128, bg: '#f9fbf8', color: '#225c72', font: 'bold 48px "Microsoft YaHei", sans-serif', border: '#6ca5ae' });
    const badgeFrameMat = M(0xdde9e5, { roughness: 0.5 });
    rig.scrubSurface.patch(0.06, 0.20, 0.151, 0.088, badgeFrameMat, 0.009);
    rig.scrubSurface.patch(0.06, 0.20, 0.137, 0.071, new THREE.MeshBasicMaterial({ map: badgeTex, transparent: true, side: THREE.DoubleSide }), 0.015);
    const pen = new THREE.Mesh(new THREE.CylinderGeometry(0.009, 0.009, 0.12, 7), M(0x244b67, { roughness: 0.4, metalness: 0.16 }));
    pen.position.set(0.148, 0.14, rig.scrubSurface.frontZ(0.148, 0.14, 0.018));
    pen.rotation.z = -0.15;
    upper.add(pen);
    const tubeMat = M(0x263c46, { roughness: 0.58, metalness: 0.12 });
    rig.scrubSurface.pipe([
      [-0.082, 0.405], [-0.118, 0.30], [-0.137, 0.12], [-0.128, -0.055],
      [-0.07, -0.142], [0.035, -0.158], [0.119, -0.11], [0.12, 0.015], [0.09, 0.22],
    ], 0.008, tubeMat);
    for (const side of [-1, 1]) {
      const earTip = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), M(0xd3d9dc, { metalness: 0.55, roughness: 0.3 }));
      earTip.position.set(side * 0.082, 0.405, rig.scrubSurface.frontZ(side * 0.082, 0.405, 0.014));
      upper.add(earTip);
    }
    const diaphragm = new THREE.Mesh(new THREE.CylinderGeometry(0.033, 0.033, 0.014, 14), M(0xbac8c9, { tier: 'metal', metalness: 0.68, roughness: 0.28 }));
    diaphragm.rotation.x = Math.PI / 2;
    diaphragm.position.set(0.08, -0.12, rig.scrubSurface.frontZ(0.08, -0.12, 0.017));
    upper.add(diaphragm);

    // 运动手表与织物腰带
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.095, 0.06, 0.014), M(0x34545a, { roughness: 0.62 }));
    strap.position.set(0, -0.125, 0.038);
    rig.elbowL.add(strap);
    const watchFace = new THREE.Mesh(new THREE.BoxGeometry(0.057, 0.043, 0.012), M(0x27363b, { metalness: 0.35, roughness: 0.28 }));
    watchFace.position.set(0, -0.125, 0.05);
    rig.elbowL.add(watchFace);
    rig.scrubSurface.ring(-0.03, 0.008, M(0x2e6d78, { roughness: 0.65 }));
  }
  // 科长眼镜
  if (role === 'chief') {
    const gm = M(0x2c3036, { roughness: 0.3, metalness: 0.4 });
    for (const side of [-1, 1]) {
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.048, 0.007, 6, 14), gm);
      ring.position.set(side * 0.062, 0.015, 0.15);
      headG.add(ring);
      const temple = new THREE.Mesh(new THREE.BoxGeometry(0.012, 0.008, 0.11), gm);
      temple.position.set(side * 0.1, 0.02, 0.09);
      headG.add(temple);
    }
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.007, 0.008), gm);
    bridge.position.set(0, 0.018, 0.152);
    headG.add(bridge);
  }
  // 大爷胡子
  if (isFamily && !female && (isFamilyBrawler || Math.random() < 0.35)) {
    for (const side of [-1, 1]) {
      const m = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.014, 0.02), M(hairC));
      m.position.set(side * 0.022, -0.05, 0.148);
      m.rotation.z = side * 0.25;
      headG.add(m);
    }
    const chinStubble = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8, 0, TAU, 0.22, Math.PI * 0.42), M(hairC, { roughness: 0.96 }));
    chinStubble.position.set(0, -0.085, 0.112);
    chinStubble.scale.set(1.1, 0.55, 0.42);
    headG.add(chinStubble);
  }
  // 副院长双下巴
  if (role === 'boss') {
    const chin = new THREE.Mesh(new THREE.SphereGeometry(0.075, 8, 8), headMat);
    chin.position.set(0, -0.115, 0.06);
    chin.scale.set(1.15, 0.7, 0.9);
    headG.add(chin);
  }

  // 角色识别细节：都挂在现有骨骼下，走路、攻击和倒地时会一起跟随。
  if (role === 'nurse') {
    const patchWhite = M(0xf9faf5, { roughness: 0.74 });
    const patchRed = M(0xc23b2e, { roughness: 0.52 });
    for (const side of [-1, 1]) {
      const patch = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.07, 0.012), patchWhite);
      patch.position.set(0, -0.12, 0.052);
      rig[side < 0 ? 'armL' : 'armR'].add(patch);
      const crossH = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.009, 0.014), patchRed);
      const crossV = new THREE.Mesh(new THREE.BoxGeometry(0.009, 0.04, 0.014), patchRed);
      crossH.position.set(0, -0.12, 0.061); crossV.position.copy(crossH.position);
      rig[side < 0 ? 'armL' : 'armR'].add(crossH, crossV);
    }
    const waist = new THREE.Mesh(new THREE.TorusGeometry(0.205, 0.012, 6, 24), M(0xd9a0b0, { roughness: 0.72 }));
    waist.position.y = -0.08; waist.rotation.x = Math.PI / 2; waist.scale.z = 0.8;
    upper.add(waist);
  }

  if (role === 'family') {
    // 探视家属的斜挎包和肩带，让普通家属与敌人、医护角色快速分开。
    const strap = new THREE.Mesh(new THREE.BoxGeometry(0.024, 0.82, 0.018), M(0x5a4a3f, { roughness: 0.86 }));
    strap.position.set(-0.075, 0.04, 0.13); strap.rotation.z = -0.28; upper.add(strap);
    const bag = new THREE.Mesh(new THREE.BoxGeometry(0.19, 0.16, 0.09), M(0x8c604a, { roughness: 0.88 }));
    bag.position.set(0.14, -0.17, 0.13); bag.castShadow = true; upper.add(bag);
    const flap = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.035, 0.098), M(0xa47b5d, { roughness: 0.84 }));
    flap.position.set(0.14, -0.095, 0.132); upper.add(flap);
    const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.028, 0.028, 0.012), M(0xd0aa5b, { metalness: 0.58, roughness: 0.38 }));
    clasp.position.set(0.14, -0.115, 0.185); upper.add(clasp);
    const escortTag = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.05, 0.008), M(0xf4ecd6, { roughness: 0.6 })); // E3：斜挎包陪护证
    escortTag.position.set(0.14, -0.175, 0.178); escortTag.rotation.x = -0.06; upper.add(escortTag);
    const escortStripe = new THREE.Mesh(new THREE.BoxGeometry(0.075, 0.014, 0.009), M(0xc23b2e, { roughness: 0.55 }));
    escortStripe.position.set(0.14, -0.16, 0.179); upper.add(escortStripe);
  }

  if (role === 'drunk') {
    // 松垮外套下露出腹部，配合红鼻子和酒瓶形成清晰的醉酒体态。
    const belly = new THREE.Mesh(new THREE.SphereGeometry(0.245, 14, 10), M(0x5c8a4e, { roughness: 0.9 }));
    belly.position.set(0, 0.04, 0.095); belly.scale.set(1.03, 0.82, 0.78); belly.castShadow = true; upper.add(belly);
    const hem = new THREE.Mesh(new THREE.TorusGeometry(0.19, 0.014, 6, 20), M(0x3e6237, { roughness: 0.92 }));
    hem.position.set(0, -0.22, 0.02); hem.rotation.x = Math.PI / 2; hem.scale.z = 0.78; upper.add(hem);
    const stain = new THREE.Mesh(new THREE.SphereGeometry(0.034, 8, 6), M(0x3e6237, { roughness: 0.95 }));
    stain.position.set(0.105, 0.22, 0.17); stain.scale.set(1.5, 0.55, 0.25); upper.add(stain);
  }

  if (role === 'chief') {
    const gold = M(0xc8a24a, { metalness: 0.55, roughness: 0.36 });
    for (const side of [-1, 1]) {
      const epaulet = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.035, 0.12), gold);
      epaulet.position.set(0, -0.035, 0.015);
      rig[side < 0 ? 'armL' : 'armR'].add(epaulet);
      for (let i = 0; i < 2; i++) {
        const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.014, 0.012, 0.13), M(0x2c4a7a, { roughness: 0.46 }));
        stripe.position.set((i - 0.5) * 0.036, -0.06, 0.018);
        rig[side < 0 ? 'armL' : 'armR'].add(stripe);
      }
    }
    const badge = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.075, 0.014), M(0xe8e2c8, { metalness: 0.28, roughness: 0.54 }));
    badge.position.set(0.105, 0.17, 0.17); upper.add(badge);
    const badgeMark = new THREE.Mesh(new THREE.BoxGeometry(0.052, 0.012, 0.018), M(0x2c4a7a, { roughness: 0.45 }));
    badgeMark.position.set(0.105, 0.17, 0.18); upper.add(badgeMark);
  }

  if (role === 'boss') {
    const pocket = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.075, 0.018), M(0xa82a3a, { roughness: 0.58 }));
    pocket.position.set(0.13, 0.22, 0.19); pocket.rotation.z = -0.12; upper.add(pocket);
    const chain = new THREE.Mesh(new THREE.TorusGeometry(0.105, 0.007, 5, 18, Math.PI * 0.92), M(0xd8b04a, { tier: 'metal', metalness: 0.7, roughness: 0.28 }));
    chain.position.set(-0.08, 0.14, 0.19); chain.rotation.x = Math.PI / 2; upper.add(chain);
  }

  /* ---- 手持道具 ---- */
  const attachR = rig.elbowR, attachL = rig.elbowL;
  if (role === 'chief') { // 保温杯
    const th = new THREE.Group();
    const tBody = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.045, 0.26, 12), M(0xb8c2ca, { tier: 'metal', metalness: 0.75, roughness: 0.25 }));
    const tLid = new THREE.Mesh(new THREE.CylinderGeometry(0.052, 0.052, 0.05, 12), M(0x3a4a55, { metalness: 0.5, roughness: 0.4 }));
    tLid.position.y = 0.155;
    th.add(tBody, tLid);
    th.position.set(0, -0.28, 0.06);
    th.castShadow = true;
    attachR.add(th);
  }
  if (role === 'boss') { // 文件夹
    const cb = new THREE.Group();
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.32, 0.015), M(0xd8c8a8, { roughness: 0.7 }));
    const paper = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.27, 0.006), M(0xfafaf6));
    paper.position.z = 0.011;
    const clip = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.035, 0.02), M(0x8a929a, { tier: 'metal', metalness: 0.7, roughness: 0.3 }));
    clip.position.y = 0.15;
    cb.add(board, paper, clip);
    cb.position.set(0, -0.3, 0.08);
    cb.rotation.x = 0.35;
    cb.castShadow = true;
    attachL.add(cb);
  }
  if (role === 'drunk') { // 酒瓶
    const bt = new THREE.Group();
    const bBody = new THREE.Mesh(new THREE.CylinderGeometry(0.038, 0.038, 0.2, 10), M(0x4a7a3a, { transparent: true, opacity: 0.85, roughness: 0.15 }));
    const bNeck = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.02, 0.09, 8), M(0x4a7a3a, { transparent: true, opacity: 0.85, roughness: 0.15 }));
    bNeck.position.y = 0.14;
    bt.add(bBody, bNeck);
    bt.position.set(0, -0.3, 0.05);
    // E3 解酒茶杯在下方独立 if 块加入左手
    void 0;
    bt.castShadow = true;
    attachR.add(bt);
  }
  if (role === 'drunk') { // E3：左手解酒茶杯 + 旧夹克三纽扣开襟
    const teaCup = new THREE.Group();
    const cupBody = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.036, 0.09, 12), M(0xf2ede0, { roughness: 0.35 }));
    const teaTop = new THREE.Mesh(new THREE.CylinderGeometry(0.037, 0.037, 0.012, 12), M(0xb97a2e, { roughness: 0.25 }));
    teaTop.position.y = 0.042;
    teaCup.add(cupBody, teaTop);
    teaCup.position.set(0, -0.3, 0.06);
    teaCup.castShadow = true;
    attachL.add(teaCup);
    const btnM = M(0x2e2a24, { roughness: 0.5 });
    for (let bi = 0; bi < 3; bi++) {
      const btn = new THREE.Mesh(new THREE.SphereGeometry(0.014, 8, 6), btnM);
      btn.position.set(0.028, 0.3 - bi * 0.14, 0.175); upper.add(btn);
    }
  }
  if (role === 'scammer') { // 小喇叭（揽客）
    const horn = new THREE.Group();
    const cone = new THREE.Mesh(new THREE.ConeGeometry(0.075, 0.2, 12), M(0xd8b04a, { metalness: 0.55, roughness: 0.35 }));
    cone.rotation.x = Math.PI / 2;
    horn.add(cone);
    const mouth = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.06, 8), M(0x333333));
    mouth.rotation.x = Math.PI / 2; mouth.position.z = -0.13;
    horn.add(mouth);
    horn.position.set(0, -0.3, 0.1); horn.rotation.y = 0.3;
    horn.castShadow = true;
    attachR.add(horn);
    rig.screamHorn = horn;
  }
  // 护士灭火器（怒气满时出现）
  if (isNurse) {
    const ext = new THREE.Group();
    const tank = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.36, 12), M(0xc23b2e, { roughness: 0.45, metalness: 0.25 }));
    tank.castShadow = true;
    const band = new THREE.Mesh(new THREE.CylinderGeometry(0.077, 0.077, 0.05, 12), M(0x2c3036));
    band.position.y = 0.1;
    const topCap = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.035, 0.05, 8), M(0x2c3036));
    topCap.position.y = 0.22;
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.018, 0.02), M(0x444a50, { tier: 'metal', metalness: 0.6 }));
    handle.position.y = 0.26;
    const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.024, 0.14, 8), M(0x222222));
    nozzle.position.set(0.06, 0.22, 0.06);
    nozzle.rotation.set(0.6, 0, -0.4);
    ext.add(tank, band, topCap, handle, nozzle);
    ext.position.set(0, -0.34, 0.05);
    ext.visible = false;
    attachR.add(ext);
    rig.extinguisher = ext;
  }

  /* ---- KO 眩晕星星 ---- */
  const koG = new THREE.Group();
  for (let i = 0; i < 3; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: TEX.star, transparent: true, depthWrite: false }));
    s.scale.set(0.16, 0.16, 1);
    const a = i / 3 * TAU;
    s.position.set(Math.cos(a) * 0.32, Math.sin(a) * 0.08, Math.sin(a) * 0.32);
    koG.add(s);
  }
  koG.position.y = 2.15;
  koG.visible = false;
  root.add(koG);
  rig.koStars = koG;

  if (['family', 'familyBrawler', 'drunk', 'chief', 'boss', 'scammer'].includes(role)) {
    const warning = new THREE.Shape();
    warning.moveTo(0, 0);
    for (let i = 0; i <= 24; i++) {
      const a = -0.9 + (1.8 * i / 24);
      warning.lineTo(Math.sin(a) * 1.78, Math.cos(a) * 1.78);
    }
    warning.closePath();
    const warningGeo = new THREE.ShapeGeometry(warning);
    warningGeo.rotateX(Math.PI / 2);
    const warningMat = new THREE.MeshBasicMaterial({
      color: 0xd84434, transparent: true, opacity: 0.22,
      depthWrite: false, side: THREE.DoubleSide,
    });
    const attackTell = new THREE.Mesh(warningGeo, warningMat);
    attackTell.position.y = 0.025;
    attackTell.visible = false;
    attackTell.renderOrder = 2;
    root.add(attackTell);
    rig.attackTell = attackTell;
  }

  if (isNurse) attachNurseModel(rig);
  return rig;
}

/* ---------------- 动画 ---------------- */
function animWalk(rig, phase, amp = 1, armAmp = 1) {
  if (rig.modelActions && armAmp > 0) {
    const clip = amp > 1.1 ? 'Run' : 'Walk';
    if (setNurseMotion(rig, clip)) return;
  } else if (rig.modelActions) {
    setNurseMotion(rig, null);
  }
  const s = Math.sin(phase), c = Math.sin(phase + Math.PI);
  rig.legL.rotation.x = s * 0.52 * amp;
  rig.legR.rotation.x = c * 0.52 * amp;
  rig.kneeL.rotation.x = -Math.max(0.1, -s) * 0.75 * amp;
  rig.kneeR.rotation.x = -Math.max(0.1, -c) * 0.75 * amp;
  rig.armL.rotation.x = c * 0.38 * amp * armAmp;
  rig.armR.rotation.x = s * 0.38 * amp * armAmp;
  rig.armL.rotation.z = 0.1 * armAmp;
  rig.armR.rotation.z = -0.1 * armAmp;
  rig.elbowL.rotation.x = lerp(rig.elbowL.rotation.x, -0.22, 0.18);
  rig.elbowR.rotation.x = lerp(rig.elbowR.rotation.x, -0.22, 0.18);
  rig.root.position.y = rig.baseY + Math.abs(c) * 0.05 * amp;
  rig.upper.rotation.z = s * 0.05 * amp;
  rig.upper.rotation.y = lerp(rig.upper.rotation.y, 0, 0.15);
  if (rig.hair?.pony) rig.hair.pony.rotation.z = Math.sin(phase) * 0.11;
}
function animIdle(rig, t) {
  if (setNurseMotion(rig, 'Idle')) return;
  const b = Math.sin(t * 2.2) * 0.03;
  rig.legL.rotation.x = lerp(rig.legL.rotation.x, 0, 0.18);
  rig.legR.rotation.x = lerp(rig.legR.rotation.x, 0, 0.18);
  rig.kneeL.rotation.x = lerp(rig.kneeL.rotation.x, -0.08, 0.18);
  rig.kneeR.rotation.x = lerp(rig.kneeR.rotation.x, -0.08, 0.18);
  rig.armL.rotation.x = lerp(rig.armL.rotation.x, b, 0.18);
  rig.armR.rotation.x = lerp(rig.armR.rotation.x, -b, 0.18);
  rig.armL.rotation.z = lerp(rig.armL.rotation.z, 0.12, 0.15);
  rig.armR.rotation.z = lerp(rig.armR.rotation.z, -0.12, 0.15);
  rig.elbowL.rotation.x = lerp(rig.elbowL.rotation.x, -0.22, 0.16);
  rig.elbowR.rotation.x = lerp(rig.elbowR.rotation.x, -0.22, 0.16);
  rig.upper.rotation.z = lerp(rig.upper.rotation.z, b * 0.2, 0.15);
  rig.upper.rotation.y = lerp(rig.upper.rotation.y, 0, 0.15);
  rig.root.position.y = lerp(rig.root.position.y, rig.baseY, 0.2);
  if (rig.hair?.pony) rig.hair.pony.rotation.z = lerp(rig.hair.pony.rotation.z, Math.sin(t * 1.5) * 0.025, 0.12);
}

function animGuard(rig, t) {
  if (rig.modelActions) setNurseMotion(rig, null);
  const breath = Math.sin(t * 2.1) * 0.025;
  rig.armL.rotation.x = lerp(rig.armL.rotation.x, -0.52 + breath, 0.16);
  rig.armR.rotation.x = lerp(rig.armR.rotation.x, -0.72 - breath, 0.16);
  rig.armL.rotation.z = lerp(rig.armL.rotation.z, 0.2, 0.16);
  rig.armR.rotation.z = lerp(rig.armR.rotation.z, -0.24, 0.16);
  rig.elbowL.rotation.x = lerp(rig.elbowL.rotation.x, -0.62, 0.16);
  rig.elbowR.rotation.x = lerp(rig.elbowR.rotation.x, -0.72, 0.16);
  rig.legL.rotation.x = lerp(rig.legL.rotation.x, -0.06, 0.16);
  rig.legR.rotation.x = lerp(rig.legR.rotation.x, 0.1, 0.16);
  rig.kneeL.rotation.x = lerp(rig.kneeL.rotation.x, -0.12, 0.16);
  rig.kneeR.rotation.x = lerp(rig.kneeR.rotation.x, -0.18, 0.16);
  rig.upper.rotation.x = lerp(rig.upper.rotation.x, -0.035, 0.16);
  rig.upper.rotation.y = lerp(rig.upper.rotation.y, 0, 0.16);
  rig.upper.rotation.z = lerp(rig.upper.rotation.z, breath * 0.5, 0.16);
}

/* ---------------- UI ---------------- */
const $ = id => document.getElementById(id);
const ui = {
  hpfill: $('hpfill'), ragefill: $('ragefill'), stafill: $('stafill'),
  waveinfo: $('waveinfo'), stars: $('stars'), banner: $('banner'),
  popups: $('popups'), labels: $('labels'), combo: $('combo'),
  vignette: $('vignette'), minimap: $('minimap'),
  overlay: $('overlay'), rageHint: $('rageHint'),
  contextHint: $('contextHint'), barkBox: $('barkBox'), barkName: $('barkName'), barkText: $('barkText'),
};
let barkTimer = null;
function showBark(npc, text) {
  ui.barkName.textContent = npc.name;
  ui.barkText.textContent = text;
  ui.barkBox.classList.add('show');
  clearTimeout(barkTimer);
  barkTimer = setTimeout(() => ui.barkBox.classList.remove('show'), 2300);
  AudioSys.blip(rand(360, 520), 0.055, 'triangle', 0.045, rand(-80, 80));
}
function updateCrossHUD() {
  const n = Math.max(0, game.crosses | 0);
  if (n > 5) {
    ui.stars.innerHTML = '<span class="cross on">✚</span><span class="crossNum">x' + n + '</span>';
  } else {
    let h = '';
    for (let i = 0; i < n; i++) h += '<span class="cross on">✚</span>';
    ui.stars.innerHTML = h;
  }
  return n;
}
function scorePopup(text, worldPos, cls = '') {
  const v = worldPos.clone().project(camera);
  if (v.z > 1) return;
  const el = document.createElement('div');
  el.className = 'popup ' + cls;
  el.textContent = text;
  el.style.left = ((v.x * 0.5 + 0.5) * window.innerWidth) + 'px';
  el.style.top = ((-v.y * 0.5 + 0.5) * window.innerHeight) + 'px';
  ui.popups.appendChild(el);
  setTimeout(() => el.remove(), 1300);
}
function centerPopup(text, cls = '', dur = 1000) {
  const el = document.createElement('div');
  el.className = 'centerPopup ' + cls;
  el.textContent = text;
  ui.combo.appendChild(el);
  setTimeout(() => el.remove(), dur);
}
let bannerTimer = null;
function showBanner(main, sub = '', hold = 2000) {
  ui.banner.innerHTML = `<div class="bMain">${main}</div>${sub ? `<div class="bSub">${sub}</div>` : ''}`;
  ui.banner.classList.add('show');
  if (bannerTimer) clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => ui.banner.classList.remove('show'), hold);
}

/* ---------------- 剧情系统 ---------------- */
/* ---------------- 剧情系统：实习护士的一天 ---------------- */


const story = { active: false, queue: [], onDone: null, idx: 0, typing: false, fullText: '', shown: 0, prevState: 'playing' };
const dlg = {};

function showStory(lines, onDone) {
  if (!lines || !lines.length) { onDone && onDone(); return; }
  story.active = true;
  story.queue = lines;
  story.onDone = onDone;
  story.idx = 0;
  story.prevState = game.state === 'story' ? story.prevState : game.state;
  game.state = 'story';
  document.body.classList.add('story');
  dlg.root.classList.add('show');
  showStoryLine();
}

function showStoryLine() {
  const line = story.queue[story.idx];
  dlg.avatar.textContent = line.avatar;
  dlg.avatar.style.background = line.bg;
  dlg.name.textContent = line.who;
  story.fullText = line.text;
  story.shown = 0;
  story.typing = true;
  dlg.text.textContent = '';
  dlg.next.style.visibility = 'hidden';
}

function advanceStory() {
  if (!story.active) return;
  if (story.typing) {
    story.typing = false;
    story.shown = story.fullText.length;
    dlg.text.textContent = story.fullText;
    dlg.next.style.visibility = 'visible';
  } else {
    story.idx++;
    if (story.idx >= story.queue.length) endStory();
    else showStoryLine();
  }
}

function endStory() {
  story.active = false;
  dlg.root.classList.remove('show');
  document.body.classList.remove('story');
  game.state = story.prevState === 'story' ? 'playing' : story.prevState;
  const cb = story.onDone;
  story.onDone = null;
  if (cb) cb();
}

function storyTick(rawDt) {
  if (!story.active || !story.typing) return;
  story.shown = Math.min(story.fullText.length, story.shown + rawDt * 38);
  dlg.text.textContent = story.fullText.slice(0, Math.floor(story.shown));
  if (story.shown >= story.fullText.length) {
    story.typing = false;
    dlg.next.style.visibility = 'visible';
  }
}

/* ---------------- 输入 ---------------- */
const keys = {};
let camYaw = Math.PI, camPitch = 0.08;
window.addEventListener('keydown', e => {
  keys[e.code] = true;
  if (game.state === 'playing' && e.code === 'Tab') e.preventDefault();
  if (game.state === 'choice') {
    if (e.code === 'Digit1' || e.code === 'Numpad1') chooseStoryOption(0);
    if (e.code === 'Digit2' || e.code === 'Numpad2') chooseStoryOption(1);
    if (e.code === 'Digit3' || e.code === 'Numpad3') chooseStoryOption(2);
    return;
  }
  if (e.code === 'Escape' && (weaponWheelOpen || weaponWheelTimer)) {
    e.preventDefault();
    tabPressCancelled = true;
    tabHoldReady = false;
    if (weaponWheelTimer) { clearTimeout(weaponWheelTimer); weaponWheelTimer = 0; }
    closeWeaponWheel(false);
    return;
  }
  if (weaponWheelOpen) { e.preventDefault(); return; }
  if (e.code === 'KeyP' && game.state === 'playing') togglePause();
  if (e.code === 'KeyF' && !e.repeat && game.state === 'playing') interactNearby();
  if (e.code === 'KeyT' && !e.repeat && game.state === 'playing') startSandboxIncident();
  if (e.code === 'KeyC' && !e.repeat && game.state === 'playing') tryStartChallenge();
  if (e.code === 'KeyM' && !e.repeat) setMusicMuted(!AudioSys.muted);
  if (game.state === 'playing' && !e.repeat && e.code === 'KeyG') pickupNearbyItem();
  if (game.state === 'playing' && !e.repeat && e.code === 'KeyQ') useEquippedItem();
  if (game.state === 'playing' && !e.repeat && e.code === 'KeyX') dropEquippedItem();
  // C2：短按 Tab 顺序切换，按住打开轮盘并以鼠标方向预选。
  if (game.state === 'playing' && !e.repeat && e.code === 'Tab') {
    e.preventDefault();
    tabPressCancelled = false;
    tabHoldReady = false;
    if (weaponWheelTimer) clearTimeout(weaponWheelTimer);
    weaponWheelTimer = setTimeout(() => { weaponWheelTimer = 0; tabHoldReady = true; }, TAB_WHEEL_HOLD_MS);
  } else if (game.state === 'playing' && e.repeat && e.code === 'Tab' && tabHoldReady && !weaponWheelOpen) {
    e.preventDefault();
    tabHoldReady = false;
    openWeaponWheel();
  }
  if (game.state === 'playing' && !e.repeat && e.code === 'KeyR') cycleCarriedWeapon(1);
  if (game.state === 'playing' && !e.repeat && /^(Digit|Numpad)[0-9]$/.test(e.code)) {
    const n = Number(e.code.slice(-1));
    if (n === 0) selectCarrySlot(-1); else selectCarrySlot(n - 1);
  }
  // 攻击/喷射/闪避在按下瞬间就响应，不等下一帧，也不受命中停顿影响
  if (game.state === 'playing' && !e.repeat && e.code === 'KeyJ') tryAttack();
  if (game.state === 'playing' && !e.repeat && e.code === 'KeyK') tryExtinguisher();
  if (game.state === 'playing' && !e.repeat && e.code === 'Space') { e.preventDefault(); tryDodge(); }
  if (story.active && (e.code === 'Space' || e.code === 'Enter' || e.code === 'KeyJ')) { e.preventDefault(); advanceStory(); }
});
window.addEventListener('keyup', e => {
  keys[e.code] = false;
  if (e.code !== 'Tab') return;
  e.preventDefault();
  if (tabPressCancelled) { tabPressCancelled = false; tabHoldReady = false; return; }
  tabHoldReady = false;
  if (weaponWheelTimer) { clearTimeout(weaponWheelTimer); weaponWheelTimer = 0; }
  tabHoldReady = false;
  if (weaponWheelOpen) {
    closeWeaponWheel(true);
  } else if (game.state === 'playing') cycleCarriedWeapon(1);
});
window.addEventListener('blur', () => {
  for (const code of Object.keys(keys)) keys[code] = false;
  if (weaponWheelTimer) { clearTimeout(weaponWheelTimer); weaponWheelTimer = 0; }
  if (weaponWheelOpen) closeWeaponWheel(false);
  tabPressCancelled = true;
});
window.addEventListener('mousedown', e => {
  if (game.state !== 'playing' || weaponWheelOpen) return;
  if (document.pointerLockElement !== canvas) return;
  if (e.button === 0) tryAttack();
  if (e.button === 2) tryExtinguisher();
});
window.addEventListener('contextmenu', e => e.preventDefault());
window.addEventListener('wheel', e => {
  if (game.state !== 'playing') return;
  const dir = e.deltaY > 0 ? 1 : -1;
  if (weaponWheelOpen) {
    e.preventDefault();
    weaponWheelPreviewSlot = cycleSlot(weaponWheelPreviewSlot, dir, carriedItems.length, i => carriedItems[i].refillT <= 0);
    renderWeaponWheel();
  } else cycleCarriedWeapon(dir);
}, { passive: false });
window.addEventListener('mousemove', e => {
  if (game.state !== 'playing') return;
  if (weaponWheelOpen) {
    if (document.pointerLockElement === canvas) pointWeaponWheel(e.movementX, e.movementY);
    else aimWeaponWheelAt(e.clientX - window.innerWidth / 2, e.clientY - window.innerHeight / 2);
    return;
  }
  if (document.pointerLockElement !== canvas) return;
  // 限制单次事件的位移，防止指针锁定瞬间的异常 movementX 造成视角瞬间反转
  const dx = clamp(e.movementX, -110, 110);
  const dy = clamp(e.movementY, -110, 110);
  camYaw -= dx * 0.0024;
  camPitch = clamp(camPitch + dy * 0.0016, -0.25, 0.55);
});

/* ---------------- 触屏操作（虚拟摇杆 + 按钮 + 滑动视角） ---------------- */
const touchInput = { moveX: 0, moveY: 0, run: false, act: false, joyActive: false };
let camTouchId = null, camTouchX = 0, camTouchY = 0;

function setupTouchUI() {
  if (!isTouch) return;
  const joyZone = $('joyZone'), joyBase = $('joyBase'), joyKnob = $('joyKnob');
  let joyId = null, baseCX = 0, baseCY = 0;
  const JOY_R = 64;

  const setKnob = (dx, dy) => {
    joyKnob.style.transform = `translate(${dx}px, ${dy}px)`;
  };

  joyZone.addEventListener('touchstart', e => {
    e.preventDefault();
    if (joyId !== null) return;
    const t = e.changedTouches[0];
    joyId = t.identifier;
    const r = joyBase.getBoundingClientRect();
    baseCX = r.left + r.width / 2;
    baseCY = r.top + r.height / 2;
    joyZone.classList.add('active');
    touchInput.joyActive = true;
  }, { passive: false });

  joyZone.addEventListener('touchmove', e => {
    e.preventDefault();
    for (const t of e.changedTouches) {
      if (t.identifier !== joyId) continue;
      let dx = t.clientX - baseCX, dy = t.clientY - baseCY;
      const len = Math.hypot(dx, dy);
      if (len > JOY_R) { dx = dx / len * JOY_R; dy = dy / len * JOY_R; }
      setKnob(dx, dy);
      touchInput.moveX = dx / JOY_R;
      touchInput.moveY = dy / JOY_R;
      touchInput.run = len >= JOY_R * 0.84;
    }
  }, { passive: false });

  const joyEnd = e => {
    for (const t of e.changedTouches) {
      if (t.identifier !== joyId) continue;
      joyId = null;
      setKnob(0, 0);
      touchInput.moveX = 0; touchInput.moveY = 0;
      touchInput.run = false;
      touchInput.joyActive = false;
      joyZone.classList.remove('active');
    }
  };
  joyZone.addEventListener('touchend', joyEnd);
  joyZone.addEventListener('touchcancel', joyEnd);

  // 摄像机拖动（画布上除摇杆/按钮区域外）
  canvas.addEventListener('touchstart', e => {
    if (camTouchId !== null || game.state !== 'playing') return;
    const t = e.changedTouches[0];
    camTouchId = t.identifier; camTouchX = t.clientX; camTouchY = t.clientY;
  }, { passive: true });
  canvas.addEventListener('touchmove', e => {
    for (const t of e.changedTouches) {
      if (t.identifier !== camTouchId) continue;
      let dx = t.clientX - camTouchX, dy = t.clientY - camTouchY;
      // 丢弃异常大的单帧跳变（触点丢失/重新捕获），只同步基准点，避免视角瞬间反转
      if (Math.abs(dx) > 130 || Math.abs(dy) > 130) { camTouchX = t.clientX; camTouchY = t.clientY; continue; }
      camYaw -= clamp(dx, -110, 110) * 0.0038;
      camPitch = clamp(camPitch + clamp(dy, -110, 110) * 0.0024, -0.25, 0.55);
      camTouchX = t.clientX; camTouchY = t.clientY;
    }
  }, { passive: true });
  const camEnd = e => {
    for (const t of e.changedTouches) if (t.identifier === camTouchId) camTouchId = null;
  };
  canvas.addEventListener('touchend', camEnd);
  canvas.addEventListener('touchcancel', camEnd);

  // 按钮绑定
  function bindBtn(el, onTap, onHold) {
    el.addEventListener('touchstart', e => {
      e.preventDefault();
      el.classList.add('pressed');
      if (onHold) onHold(true);
      if (onTap) onTap();
    }, { passive: false });
    const up = e => { e.preventDefault(); el.classList.remove('pressed'); if (onHold) onHold(false); };
    el.addEventListener('touchend', up);
    el.addEventListener('touchcancel', up);
  }
  bindBtn($('btnAtk'), () => { if (game.state === 'playing') tryAttack(); });
  bindBtn($('btnSpray'), () => { if (game.state === 'playing') tryExtinguisher(); });
  bindBtn($('btnDodge'), () => { if (game.state === 'playing') tryDodge(); });
  // B2：触屏清场按钮（桌面 C 键不受影响）与静音按钮接线
  const chBtn = $('btnChallenge');
  if (chBtn) chBtn.addEventListener('click', () => { if (game.state === 'playing' && game.mode === 'sandbox') tryStartChallenge(); });
  const muteBtn = $('btnMute');
  if (muteBtn) muteBtn.addEventListener('click', () => { AudioSys.init(); setMusicMuted(!AudioSys.muted); });
  // B3：触屏暂停按钮（桌面用 P 键）
  const pauseBtn = $('btnPause');
  if (pauseBtn) pauseBtn.addEventListener('click', () => { if (game.state === 'playing' || game.state === 'paused') togglePause(); });

  // 一个情境动作键处理物品、交谈、护理和自由活动突发。
  const actionBtn = $('btnInteract');
  let actionTimer = null, incidentTimer = null, actionPressed = false;
  let actionHeld = false, incidentTriggered = false, actionMode = 'interact';
  const careTargetNearby = () => {
    const task = TASKS[taskMgr.idx];
    return taskMgr.phase === 'interact' && task?.target
      && Math.hypot(player.pos.x - task.target.x, player.pos.z - task.target.z) <= 2.6;
  };
  const endAction = (e, cancelled = false) => {
    e.preventDefault();
    if (!actionPressed) return;
    actionPressed = false;
    clearTimeout(actionTimer); clearTimeout(incidentTimer);
    touchInput.act = false;
    actionBtn.classList.remove('pressed');
    if (!cancelled && !actionHeld && !incidentTriggered && game.state === 'playing') {
      if (actionMode === 'item') useEquippedItem();
      else if (actionMode === 'pickup') pickupNearbyItem();
      else if (actionMode === 'grab') toggleGrabProp();
      else interactNearby();
    }
    actionHeld = false; incidentTriggered = false;
  };
  actionBtn.addEventListener('touchstart', e => {
    e.preventDefault();
    if (game.state !== 'playing') return;
    actionPressed = true; actionHeld = false; incidentTriggered = false;
    const heldItem = !!player.equippedItem;
    const nearbyItem = !heldItem && !!nearestPickupable(player.pos.x, player.pos.z, 1.8);
    const nearGrab = !heldItem && !nearbyItem && (!!pushables.grabbed || !!nearestGrabbableProp(player.pos.x, player.pos.z));
    const atCareTarget = careTargetNearby();
    actionMode = atCareTarget ? 'care' : heldItem ? 'item' : nearbyItem ? 'pickup' : nearGrab ? 'grab' : 'interact';
    actionBtn.classList.add('pressed');
    if (actionMode === 'care') {
      actionTimer = setTimeout(() => {
        actionTimer = null;
        if (actionPressed) { actionHeld = true; touchInput.act = true; }
      }, 240);
    } else if (actionMode === 'item') {
      actionTimer = setTimeout(() => {
        actionTimer = null;
        if (actionPressed) { actionHeld = true; dropEquippedItem(); }
      }, 430);
    } else if (actionMode === 'interact' && game.mode === 'sandbox') {
      incidentTimer = setTimeout(() => {
        incidentTimer = null;
        if (actionPressed && game.state === 'playing') {
          incidentTriggered = true;
          startSandboxIncident();
        }
      }, 540);
    }
  }, { passive: false });
  actionBtn.addEventListener('touchend', e => endAction(e));
  actionBtn.addEventListener('touchcancel', e => endAction(e, true));

  // 剧情对话点击推进（手机）
  dlg.root.addEventListener('touchstart', e => {
    e.preventDefault();
    if (e.target.closest('#dlgSkip')) return;
    advanceStory();
  }, { passive: false });
}

function updateTouchButtons() {
  if (!isTouch) return;
  const spray = $('btnSpray');
  if (!spray) return;
  spray.classList.toggle('ready', player.rage >= 100 && player.state !== 'spray');
  updateItemControls();
  const action = $('btnInteract');
  const task = TASKS[taskMgr.idx];
  const atCareTarget = taskMgr.phase === 'interact' && task?.target
    && Math.hypot(player.pos.x - task.target.x, player.pos.z - task.target.z) <= 2.6;
  const held = player.equippedItem;
  const nearby = !held && nearestPickupable(player.pos.x, player.pos.z, 1.8);
  const grabNear = !held && !nearby && (!!pushables.grabbed || !!nearestGrabbableProp(player.pos.x, player.pos.z));
  action.classList.toggle('ready', atCareTarget || !!held || !!nearby || !!grabNear);
  const dodge = $('btnDodge');
  if (dodge) {
    const canDodge = player.dodgeCd <= 0 && player.dodgeT <= 0 && player.stamina >= DODGE_COST && player.state !== 'spray' && player.stunT <= 0;
    dodge.classList.toggle('ready', canDodge);
  }
  if (atCareTarget) {
    action.querySelector('.em').textContent = '🩺';
    action.querySelector('.lbl').textContent = '按住护理';
  } else if (held) {
    action.querySelector('.em').textContent = '🎒';
    action.querySelector('.lbl').textContent = '使用';
  } else if (nearby) {
    action.querySelector('.em').textContent = '✋';
    action.querySelector('.lbl').textContent = '拾取';
  } else if (pushables.grabbed) {
    action.querySelector('.em').textContent = '🛒';
    action.querySelector('.lbl').textContent = '松开';
  } else if (grabNear) {
    action.querySelector('.em').textContent = '🛒';
    action.querySelector('.lbl').textContent = '抓住';
  } else {
    action.querySelector('.em').textContent = '💬';
    action.querySelector('.lbl').textContent = '互动';
  }
}

/* ---------------- 玩家（护士） ---------------- */
const player = {
  rig: null,
  pos: new THREE.Vector3(0, 0, -2),
  yaw: 0, hp: 100, maxHp: 100,
  rage: 0, stamina: 100,
  state: 'normal',
  attackStep: 0, attackT: 0, attackQueued: false, attackHitDone: false, attackBufferT: 0,
  dodgeT: 0, dodgeCd: 0, dodgeDir: null, dodgeReward: false,
  energyT: 0,
  sprayT: 0, sprayTick: 0,
  combo: 0, comboT: 0, maxCombo: 0,
  stunT: 0, walkPhase: 0, moving: false, invulnT: 0, stepT: 0,
  equippedItem: null,
};

function initPlayer() {
  const rig = buildCharacter('playerNurse');
  player.rig = rig;
  player.pos.set(0, 0, -2);
  rig.root.position.copy(player.pos);
  scene.add(rig.root);
}
function playerForward() { return new THREE.Vector3(Math.sin(player.yaw), 0, Math.cos(player.yaw)); }
function soundPanAt(pos) {
  const dx = pos.x - player.pos.x, dz = pos.z - player.pos.z;
  if (Math.abs(dx) + Math.abs(dz) < 0.001) return 0;
  return clamp(Math.sin(angleDiff(camYaw, Math.atan2(dx, dz))), -0.88, 0.88);
}
// B2 空间声：距离衰减 0..1（贴身=1），10 米外基本听不见，5 米内清晰。
function soundDistAt(pos) {
  const d = Math.hypot(pos.x - player.pos.x, pos.z - player.pos.z);
  return clamp(1 - d / 11, 0.06, 1);
}
function soundAt(pos) { return { pan: soundPanAt(pos), dist: soundDistAt(pos) }; }

function tryAttack() {
  // 闪避/喷射/硬直中按下的攻击记入短缓冲，状态结束立刻出手（手感不丢指令）
  if (player.state !== 'normal' && player.state !== 'attack') { player.attackBufferT = 0.2; return; }
  if (player.state === 'attack') {
    if (player.attackStep < 2) player.attackQueued = true;
    else player.attackBufferT = 0.2; // 第三击收招中按下，收招结束马上重新起手
    return;
  }
  if (player.stunT > 0) { player.attackBufferT = 0.2; return; }
  player.attackBufferT = 0;
  startAttackStep(player.attackStep || 0);
}

// 闪避：短距离冲刺 + 短暂无敌，消耗体力；命中后收招可取消后摇
const DODGE_DUR = 0.26, DODGE_CD = 0.85, DODGE_COST = 18, DODGE_SPEED = 12.5;
function tryDodge() {
  const p = player;
  if (game.state !== 'playing') return false;
  if (p.state === 'spray' || p.stunT > 0 || p.dodgeT > 0 || p.dodgeCd > 0 || p.stamina < DODGE_COST) return false;
  if (p.state === 'attack' && p.attackT < 0.24) return false; // 起手不可取消，避免无责任打断连招
  let ix = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  let iz = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  if (isTouch && touchInput.joyActive) { ix = touchInput.moveX; iz = -touchInput.moveY; }
  let dx, dz;
  if (Math.abs(ix) > 0.15 || Math.abs(iz) > 0.15) {
    const fx = Math.sin(camYaw), fz = Math.cos(camYaw);
    dx = fx * iz + (-Math.cos(camYaw)) * ix;
    dz = fz * iz + Math.sin(camYaw) * ix;
    const len = Math.hypot(dx, dz) || 1;
    dx /= len; dz /= len;
  } else {
    // 没有方向输入时向后闪避
    dx = -Math.sin(p.yaw); dz = -Math.cos(p.yaw);
  }
  p.state = 'dodge';
  p.dodgeT = DODGE_DUR;
  p.dodgeCd = DODGE_CD;
  p.dodgeDir = { x: dx, z: dz };
  p.dodgeReward = true;
  p.attackQueued = false;
  p.stamina = Math.max(0, p.stamina - DODGE_COST);
  p.invulnT = Math.max(p.invulnT, 0.34);
  p.yaw = Math.atan2(dx, dz);
  AudioSys.dodge();
  for (let i = 0; i < 4; i++) emit(puffs, new THREE.Vector3(p.pos.x, 0.12, p.pos.z), new THREE.Vector3(-dx, 0.25, -dz), rand(1.2, 2.2), 0.7, rand(0.18, 0.32));
  shake(0.22);
  return true;
}
function startAttackStep(step) {
  player.state = 'attack';
  player.attackStep = step;
  player.attackT = 0;
  player.attackHitDone = false;
  const swing = equippedSwing();
  player.attackMove = step === 2 && swing?.finisher ? { ...swing, ...swing.finisher } : swing;
  AudioSys.whoosh();
  const target = nearestEnemy(4.2);
  if (target) {
    const d = target.pos.clone().sub(player.pos);
    player.yaw = Math.atan2(d.x, d.z);
  } else {
    player.yaw = camYaw;
  }
}

function playerAttackUpdate(dt) {
  const p = player;
  p.attackT += dt;
  const step = p.attackStep;
  const swing = p.attackMove;
  const hitAt = swing?.windup ?? (swing?.style === 'heavy' ? 0.31 : 0.24);
  const hitWindow = swing?.active ?? 0.13;
  const end = hitAt + hitWindow + (swing?.recovery ?? 0.31);
  const t = p.attackT;
  const r = p.rig;
  const tunedForNurseModel = r.modelReady;
  // 蓄势 → 重心转移 → 挥击 → 收势；第三击使用双手重击。
  const smashHit = step === 2;
  const weaponStyle = swing?.style || 'punch';
  const side = step === 1 ? -1 : 1;
  const arm = step === 1 ? r.armL : r.armR;
  const supportArm = step === 1 ? r.armR : r.armL;
  const elbow = step === 1 ? r.elbowL : r.elbowR;
  const supportElbow = step === 1 ? r.elbowR : r.elbowL;
  if (t < hitAt) {
    const load = Math.min(1, t / hitAt);
    const windupAngle = weaponStyle === 'heavy'
      ? (tunedForNurseModel ? -1.08 : -2.8)
      : weaponStyle === 'thrust'
        ? (tunedForNurseModel ? -0.35 : -1.45)
        : tunedForNurseModel ? (smashHit ? -0.9 : -0.62) : (smashHit ? -2.7 : -2.35);
    arm.rotation.x = lerp(arm.rotation.x, windupAngle, 0.18 + load * 0.12);
    arm.rotation.z = lerp(arm.rotation.z, weaponStyle === 'ember' ? -side * 0.55 : side * (weaponStyle === 'thrust' ? 0.04 : 0.2), 0.14);
    elbow.rotation.x = lerp(elbow.rotation.x, tunedForNurseModel ? -0.48 : smashHit ? -0.95 : -0.78, 0.16);
    supportArm.rotation.x = lerp(supportArm.rotation.x, tunedForNurseModel ? -0.3 : smashHit ? -2.35 : -0.65, 0.16);
    supportElbow.rotation.x = lerp(supportElbow.rotation.x, tunedForNurseModel ? -0.42 : -0.72, 0.16);
    r.upper.rotation.y = lerp(r.upper.rotation.y, side * (smashHit ? 0.5 : 0.38), 0.16);
    r.upper.rotation.x = lerp(r.upper.rotation.x, -0.08, 0.16);
    r.legL.rotation.x = lerp(r.legL.rotation.x, -0.12, 0.14);
    r.legR.rotation.x = lerp(r.legR.rotation.x, 0.18, 0.14);
    r.kneeR.rotation.x = lerp(r.kneeR.rotation.x, -0.24, 0.14);
  } else if (t < hitAt + hitWindow) {
    const strike = Math.min(1, (t - hitAt) / hitWindow);
    const strikeAngle = weaponStyle === 'thrust'
      ? 1.28
      : weaponStyle === 'heavy' ? 1.22
        : weaponStyle === 'clamp' ? 0.55
          : weaponStyle === 'ember' ? 0.76
            : tunedForNurseModel ? (smashHit ? 1.05 : 0.9) : smashHit ? 0.95 : 0.82;
    arm.rotation.x = lerp(arm.rotation.x, strikeAngle, 0.55 + strike * 0.2);
    arm.rotation.z = lerp(arm.rotation.z, weaponStyle === 'ember' ? side * 0.38 : weaponStyle === 'thrust' ? -side * 0.02 : -side * 0.12, 0.42);
    elbow.rotation.x = lerp(elbow.rotation.x, weaponStyle === 'clamp' ? -0.78 : weaponStyle === 'thrust' ? -0.12 : -0.28, 0.4);
    supportArm.rotation.x = lerp(supportArm.rotation.x, tunedForNurseModel ? -0.42 : -0.82, 0.28);
    supportElbow.rotation.x = lerp(supportElbow.rotation.x, tunedForNurseModel ? -0.42 : -0.55, 0.28);
    r.upper.rotation.y = lerp(r.upper.rotation.y, -side * 0.4, 0.42);
    r.upper.rotation.x = lerp(r.upper.rotation.x, 0.06, 0.38);
  } else {
    const recover = Math.min(1, (t - hitAt - hitWindow) / (end - hitAt - hitWindow));
    arm.rotation.x = lerp(arm.rotation.x, tunedForNurseModel ? -0.04 : -0.16, 0.12 + recover * 0.12);
    arm.rotation.z = lerp(arm.rotation.z, side * 0.08, 0.16);
    elbow.rotation.x = lerp(elbow.rotation.x, -0.3, 0.16);
    supportArm.rotation.x = lerp(supportArm.rotation.x, tunedForNurseModel ? -0.18 : -0.48, 0.16);
    supportElbow.rotation.x = lerp(supportElbow.rotation.x, tunedForNurseModel ? -0.3 : -0.48, 0.16);
    r.upper.rotation.y = lerp(r.upper.rotation.y, 0, 0.16);
    r.upper.rotation.x = lerp(r.upper.rotation.x, 0, 0.16);
    r.legL.rotation.x = lerp(r.legL.rotation.x, 0, 0.14);
    r.legR.rotation.x = lerp(r.legR.rotation.x, 0, 0.14);
    r.kneeR.rotation.x = lerp(r.kneeR.rotation.x, -0.08, 0.14);
  }
  if (!p.attackHitDone && t >= hitAt) {
    p.attackHitDone = true;
    const f = playerForward();
    const from = p.pos.clone();
    p.pos.addScaledVector(f, smashHit ? 0.22 : 0.12);
    blockRoomWallCrossing(p.pos, from, p.pos);
    const held = p.equippedItem && p.equippedItem.def;
    if (held && held.swing) weaponTrail(held.shape, p.yaw, held.swing.range);
    doPlayerHit(step);
  }
  if (t >= end) {
    if (p.attackQueued && step < 2) {
      p.attackQueued = false;
      startAttackStep(step + 1);
    } else {
      p.state = 'normal';
      p.attackStep = 0;
      p.attackQueued = false;
    }
  }
}

const STEP_DMG = [22, 22, 40];
const STEP_KNOCK = [3.2, 3.2, 8.5];

// 手持场景武器（如灭火器）时，近战伤害与范围改用武器参数
function equippedSwing() {
  const it = player.equippedItem;
  return it && it.def && it.def.swing ? it.def.swing : null;
}

function doPlayerHit(step) {
  const f = playerForward();
  const baseWeapon = equippedSwing();
  const finisher = step === 2 && baseWeapon?.finisher ? baseWeapon.finisher : null;
  const w = baseWeapon ? { ...baseWeapon, ...(finisher || {}) } : null;
  const dirtyGrab = pushables.grabbed && !pushables.grabbed.removed ? pushables.grabbed : null;
  const heavy = step === 2;
  const rageSmash = heavy && !w && player.rage >= 100;
  const range = (baseWeapon ? baseWeapon.range + (finisher?.rangeBonus || 0) : 2.35) + (rageSmash ? 0.35 : 0) + (dirtyGrab ? dirtyGrab.def.hitRadius + 0.55 : 0);
  const arc = baseWeapon ? baseWeapon.arc + (finisher?.arcBonus || 0) : (rageSmash ? 1.4 : 1.15);
  const kind = (w || heavy) ? 'metal' : 'fist';
  // 连击越高伤害越高，鼓励不断手
  const comboScale = 1 + Math.min(0.4, Math.max(0, player.combo - 1) * 0.04);
  const baseDmg = baseWeapon ? baseWeapon.damage * (heavy ? (finisher?.damageScale || 1.25) : 1) : STEP_DMG[step];
  const ramMul = dirtyGrab ? dirtyGrab.def.ramDamage / 22 : 1;
  const dmg = Math.round((rageSmash ? 52 : baseDmg) * comboScale * ramMul);
  const knock = (baseWeapon ? baseWeapon.knockback * (heavy ? (finisher?.knockbackScale || 1) : 1) : STEP_KNOCK[step]) * (rageSmash ? 1.15 : 1) + (dirtyGrab ? dirtyGrab.def.ramKnock * 0.45 : 0);
  let hitAny = false;
  let soundTarget = null;
  for (const e of enemies) {
    if (e.dead) continue;
    const d = e.pos.clone().sub(player.pos);
    d.y = 0;
    const dist = d.length();
    if (dist > range + (e.def.radius || 0.42)) continue;
    const ang = Math.abs(angleDiff(player.yaw, Math.atan2(d.x, d.z)));
    if (ang > arc) continue;
    hitAny = true;
    if (!soundTarget) soundTarget = e;
    hitEnemy(e, dmg, f, knock, heavy || !!dirtyGrab, false, w ? Object.assign({}, w, { shape: (player.equippedItem && player.equippedItem.def.shape) || null }) : null);
    if (w) applyWeaponOnHit(e, w, f);
  }
  for (const npc of ambientNpcs) {
    if (npc.downT > 0) continue;
    const d = npc.pos.clone().sub(player.pos); d.y = 0;
    const dist = d.length();
    if (dist > range + 0.42 || Math.abs(angleDiff(player.yaw, Math.atan2(d.x, d.z))) > arc) continue;
    hitAny = true;
    if (!soundTarget) soundTarget = npc;
    hitAmbientNPC(npc, f, dmg, knock);
  }
  // 近战也能把设备撞开：推车/理疗仪留下位移反馈，但不凭空增加伤害。
  for (const prop of pushables.props) {
    if (prop.removed || prop === dirtyGrab) continue; // 手里抓着的设备不被拳风推走
    const d = new THREE.Vector3(prop.pos.x - player.pos.x, 0, prop.pos.z - player.pos.z);
    const dist = d.length();
    if (dist > range + prop.def.radius || Math.abs(angleDiff(player.yaw, Math.atan2(d.x, d.z))) > arc) continue;
    pushables.applyImpulse(prop, f, heavy ? 1 : 0.62);
    hitAny = true;
  }
  if (hitAny) {
    player.combo++;
    player.comboT = 3;
    player.maxCombo = Math.max(player.maxCombo, player.combo);
    AudioSys.hit((w || rageSmash) ? 1.4 : (heavy ? 1.2 : 1), kind, soundTarget ? soundPanAt(soundTarget.pos) : 0, soundTarget ? soundDistAt(soundTarget.pos) : 1);
    lastHitAt = game.time;
    AudioSys.combo(player.combo);
    if (heavy) AudioSys.finisher();
    addRage(w ? 12 : 8);
    shake(0.5 + step * 0.4 + ((w || rageSmash) ? 0.3 : 0));
    hitStop((w || rageSmash) ? 0.11 : (heavy ? 0.095 : 0.055));
    if (heavy) game.fovKick = (w || rageSmash) ? 7 : 5;
    if (rageSmash) {
      player.rage = Math.max(0, player.rage - 40);
      ui.rageHint.classList.remove('show');
      centerPopup('灭火器重击！', 'rage', 900);
    }
    if (finisher?.label) centerPopup(finisher.label, 'gold', 820);
    if (player.combo >= 2) centerPopup(`连击 × ${player.combo}`, 'small', 700);
  } else {
    AudioSys.noise(0.06, 0.05, 1200);
  }
}

function addRage(v) {
  const was = player.rage;
  player.rage = clamp(player.rage + v, 0, 100);
  if (was < 100 && player.rage >= 100) {
    centerPopup('怒气已满！', 'rage', 1400);
    AudioSys.ding(520);
    ui.rageHint.classList.add('show');
    player.rig.extinguisher.visible = true;
  }
}

function tryExtinguisher() {
  if (player.state !== 'normal' && player.state !== 'attack') return;
  if (player.rage < 100 || player.stunT > 0) return;
  player.state = 'spray';
  player.sprayT = 0;
  player.sprayTick = 0;
  player.rage = 0;
  ui.rageHint.classList.remove('show');
  player.rig.extinguisher.visible = true;
  player.yaw = camYaw;
  AudioSys.sprayStart();
}

function playerSprayUpdate(dt) {
  const p = player;
  p.sprayT += dt;
  p.sprayTick -= dt;
  p.rage = Math.max(0, 100 * (1 - p.sprayT / 2.8));
  const f = playerForward();
  const origin = p.pos.clone().add(new THREE.Vector3(0, 1.15, 0)).add(f.clone().multiplyScalar(0.55));
  for (let i = 0; i < 10; i++) emit(spray, origin, f, rand(5, 8), 0.26, rand(0.45, 0.85), -1.2);
  if (p.sprayTick <= 0) {
    p.sprayTick = 0.16;
    let hitAny = false;
    for (const e of enemies) {
      if (e.dead) continue;
      const d = e.pos.clone().sub(p.pos); d.y = 0;
      const dist = d.length();
      if (dist > 6.5) continue;
      if (Math.abs(angleDiff(p.yaw, Math.atan2(d.x, d.z))) > 0.5) continue;
      hitAny = true;
      hitEnemy(e, e.boss ? 5 : 9, f, 4.5, false, true);
    }
    if (hitAny) shake(0.5);
  }
  // 双手持喷姿势
  const r = p.rig;
  r.armR.rotation.x = -1.15 + Math.sin(p.sprayT * 14) * 0.25;
  r.armL.rotation.x = -0.95 + Math.sin(p.sprayT * 14 + 1) * 0.25;
  r.armR.rotation.z = -0.35; r.armL.rotation.z = 0.35;
  if (p.sprayT >= 2.8) {
    p.state = 'normal';
    r.extinguisher.visible = p.rage >= 100;
    r.armR.rotation.z = 0; r.armL.rotation.z = 0;
    AudioSys.sprayStop();
  }
}

function hurtPlayer(dmg, fromDir, pan = 0) {
  if (game.state !== 'playing') return;
  if (player.invulnT > 0) {
    // 闪避无敌期间躲开攻击：奖励少量怒气，鼓励看准敌人出手再闪
    if (player.dodgeReward) {
      player.dodgeReward = false;
      addRage(10);
      scorePopup('闪避成功', player.pos.clone().setY(1.9), 'block');
      AudioSys.block();
    }
    return;
  }
  player.hp -= dmg;
  player.invulnT = 0.35;
  player.dodgeReward = false;
  if (player.combo >= 3) centerPopup('连击中断', 'small', 600);
  player.combo = 0;
  AudioSys.hurt(pan);
  shake(1.4);
  ui.vignette.style.opacity = 0.65;
  if (fromDir) player.pos.addScaledVector(fromDir, 0.5);
  if (player.hp <= 0) {
    player.hp = 0;
    defeat();
  }
}

function updatePlayer(dt) {
  const p = player;
  p.invulnT = Math.max(0, p.invulnT - dt);
  p.stunT = Math.max(0, p.stunT - dt);
  p.dodgeCd = Math.max(0, (p.dodgeCd || 0) - dt);
  p.attackBufferT = Math.max(0, (p.attackBufferT || 0) - dt);
  p.energyT = Math.max(0, (p.energyT || 0) - dt);
  if (p.comboT > 0) { p.comboT -= dt; if (p.comboT <= 0) p.combo = 0; }

  if (p.state === 'attack') playerAttackUpdate(dt);
  else if (p.state === 'spray') playerSprayUpdate(dt);
  else if (p.state === 'dodge') {
    p.dodgeT -= dt;
    const from = p.pos.clone();
    const spd = DODGE_SPEED * (0.35 + 0.65 * Math.max(0, p.dodgeT / DODGE_DUR));
    p.pos.x += p.dodgeDir.x * spd * dt;
    p.pos.z += p.dodgeDir.z * spd * dt;
    blockRoomWallCrossing(p.pos, from, p.pos);
    p.walkPhase += dt * 14;
    animWalk(p.rig, p.walkPhase, 1.0, 0);
    if (p.dodgeT <= 0) { p.state = 'normal'; p.dodgeDir = null; }
  }

  if (keys.KeyJ) tryAttack();
  if (keys.KeyK) tryExtinguisher();
  // 输入缓冲：闪避/硬直/收招结束的瞬间自动接上缓存的攻击
  if (p.state === 'normal' && p.attackBufferT > 0 && p.stunT <= 0) {
    p.attackBufferT = 0;
    startAttackStep(0);
  }

  // 方向键备用转视角
  if (keys.ArrowLeft) camYaw += 2.4 * dt;
  if (keys.ArrowRight) camYaw -= 2.4 * dt;
  if (keys.ArrowUp) camPitch = clamp(camPitch - 1.2 * dt, -0.25, 0.55);
  if (keys.ArrowDown) camPitch = clamp(camPitch + 1.2 * dt, -0.25, 0.55);

  let ix = (keys.KeyD ? 1 : 0) - (keys.KeyA ? 1 : 0);
  let iz = (keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0);
  if (isTouch && touchInput.joyActive) { ix = touchInput.moveX; iz = -touchInput.moveY; }
  const wantRun = ((keys.ShiftLeft || keys.ShiftRight) || touchInput.run) && p.stamina > 1 && (Math.abs(ix) > 0.15 || Math.abs(iz) > 0.15);
  if (wantRun) p.stamina = Math.max(0, p.stamina - 22 * dt);
  else p.stamina = Math.min(100, p.stamina + 14 * dt);
  if (p.energyT > 0) p.stamina = Math.min(100, p.stamina + 12 * dt); // 咖啡提神：抵消部分体力消耗

  const F = new THREE.Vector3(Math.sin(camYaw), 0, Math.cos(camYaw));
  const R = new THREE.Vector3(-Math.cos(camYaw), 0, Math.sin(camYaw));
  const move = new THREE.Vector3().addScaledVector(F, iz).addScaledVector(R, ix);
  const moveLen = Math.min(1, move.length());
  p.moving = moveLen > 0.06 && p.state !== 'dodge';

  let speed = wantRun ? 6.6 : 4.3;
  if (p.energyT > 0) speed *= 1.15; // 咖啡提神：短暂加速
  const heldProp = pushables.grabbed && !pushables.grabbed.removed ? pushables.grabbed : null;
  if (heldProp) speed *= heldProp.def.rideSpeed || 1; // 抓住推车/理疗仪：像车一样带着跑，更快
  if (p.state === 'dodge') speed = 0; // 闪避位移由闪避分支单独驱动
  if (p.state === 'attack') speed *= (p.attackHitDone ? 0.45 : 0.3);
  if (p.state === 'spray') speed *= 0.4;
  if (p.stunT > 0) speed = 0;
  speed *= moveLen; // 摇杆模拟量控制步速

  const armAmp = p.state === 'normal' ? 1 : 0;
  if (p.moving) {
    move.normalize();
    if (p.state === 'normal') {
      const targetYaw = Math.atan2(move.x, move.z);
      p.yaw += angleDiff(p.yaw, targetYaw) * Math.min(1, dt * 12);
    }
    const moveFrom = p.pos.clone();
    p.pos.addScaledVector(move, speed * dt);
    blockRoomWallCrossing(p.pos, moveFrom, p.pos);
    p.walkPhase += dt * speed * 2.2;
    animWalk(p.rig, p.walkPhase, wantRun ? 1.15 : 0.9, armAmp);
  } else if (p.state === 'normal') {
    if (nearestEnemy(5)) animGuard(p.rig, performance.now() / 1000);
    else animIdle(p.rig, performance.now() / 1000);
  }

  // 脚步声：走路与奔跑节奏不同
  p.stepT = (p.stepT || 0) - dt;
  if (p.moving && p.stepT <= 0) {
    p.stepT = wantRun ? 0.28 : 0.4;
    AudioSys.footstep(wantRun);
  }

  if (p.rig.modelActions && p.state !== 'normal') setNurseMotion(p.rig, null);

  {
    const [tx, tz] = trimAt(p.pos.x, p.pos.z, 0.6);
    p.pos.x = tx; p.pos.z = tz;
  }
  for (const obstacle of WORLD_COLLIDERS) {
    const dx = p.pos.x - obstacle.x, dz = p.pos.z - obstacle.z;
    const dist = Math.hypot(dx, dz), minDist = obstacle.radius + 0.3;
    if (dist < minDist && dist > 0.001) {
      p.pos.x = obstacle.x + dx / dist * minDist;
      p.pos.z = obstacle.z + dz / dist * minDist;
    }
  }
  {
    const [tx, tz] = trimAt(p.pos.x, p.pos.z, 0.6);
    p.pos.x = tx; p.pos.z = tz;
  }
  // 护士站柜台碰撞（弧形近似圆）
  const dxs = p.pos.x - STATION.cx, dzs = p.pos.z - STATION.cz;
  const rs = Math.hypot(dxs, dzs);
  if (rs < STATION.r + STATION.pad && p.pos.x < -3.0 && Math.abs(p.pos.z - STATION.cz) < STATION.r * 0.92) {
    const k = (STATION.r + STATION.pad) / Math.max(rs, 0.001);
    p.pos.x = STATION.cx + dxs * k;
    p.pos.z = STATION.cz + dzs * k;
  }

  // 第三下重击与喷射时露出灭火器；怒气满时保持握在手里
  p.rig.extinguisher.visible = p.state === 'spray' || p.rage >= 100 || (p.state === 'attack' && p.attackStep === 2);
  p.rig.root.position.x = p.pos.x;
  p.rig.root.position.z = p.pos.z;
  p.rig.root.rotation.y = p.yaw;
  // 受击闪红
  const flash = p.invulnT > 0;
  for (const m of p.rig.mats) m.emissive.setHex(flash ? 0x661111 : 0x000000);
}

/* ---------------- 病区日常 NPC ---------------- */
const ambientNpcs = [];

// 关键人物的真实身份（data.js 里 role 只决定外观）：住院病人按患者反应，实习生按医护
const NPC_IDENTITY = { elderLi: 'patient', auntWang: 'patient', internZhou: 'staff' };

// 保卫科：南翼康复区巡逻。身份固定为 security，挑衅后先警告再追击。
const SECURITY_DEF = {
  id: 'guardLiu', name: '保卫科·刘队', role: 'security', identityKey: 'security', key: false, room: null,
  personality: { patience: 0.35, temper: 0.2 },
  route: [[-8, 40], [0, 41], [8, 40]],
  lines: { idle: ['康复区这边我看着，别闹事。', '走廊别堵着，让一让。'], hit: ['住手！', '闹事我可不客气。'] },
};

function spawnAmbientNPCs() {
  for (const def of [...AMBIENT_DEFS, ...CROWD_DEFS, SECURITY_DEF]) {
    const room = def.room && ROOMS.find(r => r.id === def.room);
    const first = def.route[0];
    const pos = room
      ? (room.corridor === 'main'
          ? new THREE.Vector3(room.side * 6.4, 0, room.door - 0.5)
          : new THREE.Vector3(room.door + (first ? first[0] - room.door : 0), 0, CROSS_Z + room.side * (CROSS_HALF_W + 1.5)))
      : new THREE.Vector3(first[0], 0, first[1]);
    const rig = buildCharacter(def.role);
    rig.root.position.copy(pos);
    scene.add(rig.root);
    const label = document.createElement('div');
    label.className = 'npcLabel'; label.textContent = def.name;
    if (!def.key) label.style.opacity = '0.78';
    ui.labels.appendChild(label);
    ambientNpcs.push({
      ...def, rig, label, pos, brain: createBrain(def),
      routeIndex: 0, yaw: 0, walkPhase: rand(0, TAU),
      talks: 0, hitCount: 0, hp: 80, fearT: 0, waitT: rand(0.5, 1.8), downT: 0,
      identityKey: def.identityKey || NPC_IDENTITY[def.id] || identityForRole(def.role),
      reaction: createReaction(def.id || def.name, def.identityKey || NPC_IDENTITY[def.id] || identityForRole(def.role), def.personality || {}),
      provokeAttack: false, provokeWitness: false,
    });
  }
}

function nearestAmbientNPC(maxDist = 3.2) {
  let best = null, bestDist = maxDist;
  for (const npc of ambientNpcs) {
    if (npc.downT > 0) continue;
    const d = npc.pos.distanceTo(player.pos);
    if (d < bestDist) { best = npc; bestDist = d; }
  }
  return best;
}

function interactNearby() {
  const ev = eventAt(eventMgr, player.pos, 4.5);
  if (pushables.grabbed) {
    releaseGrabProp();
    return;
  }
  const nearProp = nearestGrabbableProp(player.pos.x, player.pos.z);
  if (nearProp && !(ev && EVENT_DEFS[ev.defId].combat)) {
    tryGrabProp(nearProp);
    return;
  }
  if (ev && EVENT_DEFS[ev.defId].combat) {
    openEventHandling(ev);
    return;
  }
  const npc = nearestAmbientNPC();
  if (!npc) return;
  const text = lineFor(npc, npc.brain, 'talk', npc.talks);
  remember(npc.brain, 'talk', game.time);
  npc.talks++;
  npc.waitT = Math.max(npc.waitT, 1.1);
  npc.brain.talkCd = 1.2;
  npc.yaw = Math.atan2(player.pos.x - npc.pos.x, player.pos.z - npc.pos.z);
  showBark(npc, text);
}

function hitAmbientNPC(npc, dir, dmg, knock) {
  if (npc.downT > 0) return;
  npc.hp -= dmg;
  npc.hitCount++;
  npc.fearT = 3.2;
  npc.waitT = 0;
  npc.pos.addScaledVector(dir, Math.min(0.65, knock * 0.08));
  AudioSys.hurt(soundPanAt(npc.pos), soundDistAt(npc.pos));
  remember(npc.brain, 'hit', game.time, '被玩家攻击');
  npc.provokeAttack = true;
  // 目击传播：附近其他 NPC 记住此事并进入恐惧
  for (const other of ambientNpcs) {
    if (other === npc || other.downT > 0) continue;
    if (other.pos.distanceTo(npc.pos) < 7) { remember(other.brain, 'witness', game.time, npc.name + '被打'); other.provokeWitness = true; }
  }
  showBark(npc, lineFor(npc, npc.brain, 'hit', npc.hitCount));
  game.crosses++;
  updateCrossHUD();
  if (npc.hp <= 0) {
    npc.downT = 1.8;
    npc.rig.koStars.visible = true;
    npc.rig.root.rotation.x = -1.15;
    game.score += 30;
    scorePopup('+30 乱成一团', npc.pos.clone().setY(1.6));
  }
}

function updateAmbientNPCs(dt) {
  for (const npc of ambientNpcs) {
    const rig = npc.rig;
    if (npc.downT > 0) {
      setNurseMotion(rig, null);
      npc.downT = Math.max(0, npc.downT - dt);
      rig.koStars.rotation.y += dt * 4;
      if (!npc.downT) { npc.hp = 80; npc.fearT = 2; remember(npc.brain, 'witness', game.time, '刚被人打倒'); rig.koStars.visible = false; rig.root.rotation.x = 0; }
      continue;
    }
    tickBrain(npc.brain, dt);
    // 挑衅反应：推撞、被攻击、目击同伴被打、连续贴近。状态由 npc_reactions 决定
    const pdist = npc.pos.distanceTo(player.pos);
    const rx = updateReaction(npc.reaction, {
      distance: pdist,
      attacked: npc.provokeAttack,
      blockedNear: player.moving && pdist < 1.5,
      witnessed: npc.provokeWitness,
      playerLeft: pdist > 12,
    }, dt);
    npc.provokeAttack = false;
    npc.provokeWitness = false;
    for (const rev of rx.events) handleNpcReactionEvent(npc, rev);
    if (rx.feedback.bark) showBark(npc, rx.feedback.bark);
    const rxBehavior = rx.feedback.behavior;

    const decision = decide(npc.brain, npc, game.time);
    const away = npc.pos.clone().sub(player.pos); away.y = 0;
    const dist = away.length();
    if (rxBehavior === 'chase') {
      npc.waitT = 0;
      if (dist > 0.95) {
        const toward = away.clone().multiplyScalar(-1).normalize();
        npc.yaw = Math.atan2(toward.x, toward.z);
        npc.pos.addScaledVector(toward, dt * rx.feedback.speed);
        npc.walkPhase += dt * 4.2; animWalk(rig, npc.walkPhase, 1.05);
      } else {
        npc.yaw = Math.atan2(-away.x, -away.z);
        animIdle(rig, performance.now() / 1000);
      }
    } else if (rxBehavior === 'flee' || rxBehavior === 'recover') {
      if (dist > 0.01) {
        away.normalize(); npc.yaw = Math.atan2(away.x, away.z);
        npc.pos.addScaledVector(away, dt * rx.feedback.speed);
        npc.walkPhase += dt * 4.4; animWalk(rig, npc.walkPhase, 0.95);
      }
    } else if (rxBehavior === 'confront' || rxBehavior === 'callHelp') {
      npc.waitT = Math.max(npc.waitT, 0.4);
      npc.yaw = Math.atan2(-away.x, -away.z);
      animIdle(rig, performance.now() / 1000);
    } else if (decision.behavior === 'flee') {
      npc.fearT = Math.max(0, npc.fearT - dt);
      if (dist > 0.01) {
        away.normalize(); npc.yaw = Math.atan2(away.x, away.z);
        npc.pos.addScaledVector(away, dt * decision.speed);
        npc.walkPhase += dt * 5; animWalk(rig, npc.walkPhase, 1.15);
      }
    } else if (decision.behavior === 'help') {
      npc.waitT = Math.max(0, npc.waitT - dt);
      npc.yaw = Math.atan2(player.pos.x - npc.pos.x, player.pos.z - npc.pos.z);
      animIdle(rig, performance.now() / 1000);
      if (npc.brain.helpCd <= 0) {
        showBark(npc, lineFor(npc, npc.brain, 'help'));
        npc.brain.helpCd = 6;
        AudioSys.ding(660);
      }
    } else if (decision.behavior === 'wait' || npc.waitT > 0) {
      npc.waitT -= dt;
      animIdle(rig, performance.now() / 1000);
    } else {
      const route = decision.route && decision.route.length ? decision.route : npc.route;
      const [tx, tz] = route[npc.brain.routeIdx % route.length];
      const delta = new THREE.Vector3(tx - npc.pos.x, 0, tz - npc.pos.z);
      if (delta.length() < 0.42) {
        npc.brain.routeIdx = (npc.brain.routeIdx + 1) % route.length;
        npc.waitT = rand(0.8, 2.6);
      } else {
        npc.yaw = Math.atan2(delta.x, delta.z);
        delta.normalize(); npc.pos.addScaledVector(delta, dt * decision.speed);
        npc.walkPhase += dt * 3.2; animWalk(rig, npc.walkPhase, 0.62);
      }
    }
    const [x, z] = trimAt(npc.pos.x, npc.pos.z, 0.55);
    npc.pos.set(x, 0, z);
    rig.root.position.x = npc.pos.x; rig.root.position.z = npc.pos.z; rig.root.rotation.y = npc.yaw;
  }
}

function updateAmbientLabels() {
  for (const npc of ambientNpcs) {
    if (npc.downT > 0) { npc.label.style.display = 'none'; continue; }
    const v = npc.pos.clone().add(new THREE.Vector3(0, 2.15, 0)).project(camera);
    const onScreen = v.z > -1 && v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1;
    npc.label.style.display = onScreen ? 'block' : 'none';
    if (onScreen) {
      npc.label.style.left = ((v.x * 0.5 + 0.5) * window.innerWidth) + 'px';
      npc.label.style.top = ((-v.y * 0.5 + 0.5) * window.innerHeight) + 'px';
    }
  }
  const npc = nearestAmbientNPC();
  const ev = eventAt(eventMgr, player.pos, 4.5);
  const item = game.state === 'playing' && nearestPickupable(player.pos.x, player.pos.z, 1.8);
  const nearProp = game.state === 'playing' ? nearestPushableTo(player.pos.x, player.pos.z) : null;
  const grabbedProp = game.state === 'playing' ? pushables.grabbed : null;
  const grabTarget = game.state === 'playing' && !grabbedProp ? nearestGrabbableProp(player.pos.x, player.pos.z) : null;
  const talkKey = isTouch ? '💬' : 'F';
  const pickupKey = isTouch ? '✋' : 'G';
  if (item) {
    ui.contextHint.innerHTML = `<b>${pickupKey}</b> 拾取 ${item.def.name}`;
    ui.contextHint.classList.add('show');
  } else if (grabbedProp) {
    ui.contextHint.innerHTML = `<b>${talkKey}</b> 松开 ${grabbedProp.label}（绑定随行 · 撞击更强）`;
    ui.contextHint.classList.add('show');
  } else if (grabTarget && !(ev && EVENT_DEFS[ev.defId].combat)) {
    ui.contextHint.innerHTML = `<b>${talkKey}</b> 抓住 ${grabTarget.label}（移速提升 · 撞击更强）`;
    ui.contextHint.classList.add('show');
  } else if (ev && EVENT_DEFS[ev.defId].combat && game.state === 'playing') {
    ui.contextHint.innerHTML = `<b>${talkKey}</b> 处理 ${ev.detail.name}（${ev.title} · 安抚/递咖啡/离开）`;
    ui.contextHint.classList.add('show');
  } else if (npc && game.state === 'playing') {
    ui.contextHint.innerHTML = `<b>${talkKey}</b> 与 ${npc.name} 说话`;
    ui.contextHint.classList.add('show');
  } else if (nearProp) {
    ui.contextHint.textContent = nearProp;
    ui.contextHint.classList.add('show');
  } else {
    const room = ROOMS.find(r => {
      const w = doorWall(r);
      return Math.hypot(player.pos.x - (w.axis === 'x' ? w.wall : w.door),
                        player.pos.z - (w.axis === 'x' ? w.door : w.wall)) < 2.3;
    });
    if (room && game.state === 'playing') {
      ui.contextHint.textContent = `${room.label} · 走近即可进入`;
      ui.contextHint.classList.add('show');
    } else ui.contextHint.classList.remove('show');
  }
}

/* ---------------- 短事件剧情（条件触发 + 选择后果） ---------------- */
const storyRt = createStoryRuntime();
let storyTimer = 16;
let storyChoiceOpen = false;
let choiceDef = null;
let taskChoiceOptions = null;
let pendingFollowUp = null;
// C3：自由突发事件处理菜单（F 打开，安抚/递咖啡/离开）
let eventChoiceOpen = false;
let eventChoiceDef = null;
const choiceUI = { root: null, title: null, body: null, list: null };

// 玩家所在区域：优先用房间 zoneId，走廊按南北段兜底
function regionAt(x, z) {
  for (const r of ROOMS) {
    const [x0, x1, z0, z1] = roomWalkRect(r);
    if (x >= x0 && x <= x1 && z >= z0 && z <= z1) return r.zoneId || r.id;
  }
  if (z < -44) return 'outpatient';
  if (z < -30) return 'emergency';
  if (z > 36) return 'rehabilitation';
  if (z > 26) return 'cafeteria';
  if (z > 14) return 'inpatient';
  return 'nursing_station';
}

function storyActors() {
  const out = [];
  for (const npc of ambientNpcs) {
    if (npc.downT > 0) continue;
    if (npc.pos.distanceTo(player.pos) > 10) continue;
    out.push({ id: npc.id || npc.name, identity: npc.identityKey, role: npc.role });
  }
  return out;
}

// 可推设备在界面上的标记：名字、坐标点颜色与进入区域时的提示语
const PUSHABLE_MARK = {
  cart: { label: '护理小推车', color: '#ffd75e', hint: '附近有护理小推车 · 按 F 抓住可快速推行', grabHint: '推车已绑定 · 移速 +32% · 撞击更狠' },
  therapy_unit: { label: '理疗仪', color: '#64d0e8', hint: '附近有理疗仪 · 按 F 抓住可借力推行', grabHint: '理疗仪已绑定 · 移速 +16% · 撞击最猛' },
  screen: { label: '隔离屏风', color: '#9fe8c8', hint: '附近有隔离屏风 · 按 F 抓住可推过去挡路', grabHint: '屏风已绑定 · 移速 +20% · 躲在后面敌人难直线打到你' },
  chair: { label: '候诊椅', color: '#b7d8d4', hint: '附近有候诊椅 · 按 F 抓住可拖过来挡路', grabHint: '候诊椅已绑定 · 移速 +25% · 撞人较轻' },
};
const GRAB_RANGE = 2.2;
let lastPropRegion = '';
let lastBumpFxT = 0;

function pushableMarkColor(kind) { return (PUSHABLE_MARK[kind] || {}).color || '#ffd75e'; }

// 玩家在哪个横走廊里，就提示那条走廊上的可推设备；没设备就不提示
function propRegionHint(x, z) {
  const corridor = CROSS_CORRIDORS.find(c => Math.abs(z - c.z) <= c.halfWidth + 8);
  if (!corridor) return '';
  const found = pushables.props.filter(p => !p.removed && Math.abs(p.pos.z - corridor.z) <= corridor.halfWidth + 8);
  if (!found.length) return '';
  const names = [...new Set(found.map(p => PUSHABLE_MARK[p.kind]?.label || p.label))];
  return `${corridor.label} · 有可推设备：${names.join('、')}`;
}

// 玩家靠着哪台设备，就在区域提示里说明那台设备
function nearestPushableTo(x, z) {
  let best = null, bd = 4;
  for (const p of pushables.props) {
    if (p.removed) continue;
    const d = Math.hypot(p.pos.x - x, p.pos.z - z);
    if (d < bd) { bd = d; best = p; }
  }
  if (!best) return '';
  const mark = PUSHABLE_MARK[best.kind] || {};
  return `${mark.hint || (best.label + ' · 顶着走就能推开')}`;
}

// 抓住/松开：抓住后设备像车一样绑在玩家身前（逻辑在 pushables.grab），移速与撞人力度大幅提升
function nearestGrabbableProp(x, z, maxDist = GRAB_RANGE) {
  let best = null, bd = maxDist;
  for (const p of pushables.props) {
    if (p.removed) continue;
    const d = Math.hypot(p.pos.x - x, p.pos.z - z);
    if (d < bd) { bd = d; best = p; }
  }
  return best;
}
function tryGrabProp(prop) {
  if (!prop || player.state !== 'normal' || player.stunT > 0) return false;
  if (player.equippedItem) {
    showBark({ name: '提示' }, '手里拿着物品，先按 X 丢下再抓设备。');
    return false;
  }
  if (!pushables.grab(prop)) return false;
  const mark = PUSHABLE_MARK[prop.kind] || {};
  centerPopup(`抓住${prop.label}！`, 'gold', 1100);
  showBark({ name: prop.label }, `${mark.grabHint || '已绑定跟随'} · 再按 ${isTouch ? '情境键' : 'F'} 松开`);
  AudioSys.pickup();
  updateItemControls(); updateGearHUD(); updateTouchButtons();
  return true;
}
function releaseGrabProp(quiet = false) {
  const prop = pushables.release();
  if (!prop) return false;
  if (!quiet) {
    showBark({ name: prop.label }, '已松开设备');
    AudioSys.ding(520);
  }
  updateItemControls(); updateGearHUD(); updateTouchButtons();
  return true;
}
function toggleGrabProp() {
  if (pushables.grabbed) return releaseGrabProp();
  return tryGrabProp(nearestGrabbableProp(player.pos.x, player.pos.z));
}

// 进入新区域时提醒：区内的可推设备（走廊切换或首次进入才提示）
function notePropRegion() {
  const key = regionAt(player.pos.x, player.pos.z);
  if (key === lastPropRegion) return;
  const hint = propRegionHint(player.pos.x, player.pos.z);
  lastPropRegion = key;
  if (hint && game.state === 'playing') showBanner('可推设备', hint, 2200);
}

function buildChoiceUI() {
  const root = document.createElement('div');
  root.id = 'storyChoice';
  root.innerHTML = '<div class="scCard"><div class="scTitle"></div><div class="scBody"></div><div class="scList"></div><div class="scHint">按 1 / 2 / 3 选择，也可以直接点</div></div>';
  document.body.appendChild(root);
  choiceUI.root = root;
  choiceUI.title = root.querySelector('.scTitle');
  choiceUI.body = root.querySelector('.scBody');
  choiceUI.list = root.querySelector('.scList');
}

function openStoryChoice(def, intro) {
  choiceDef = def;
  storyChoiceOpen = true;
  game.state = 'choice';
  if (!choiceUI.root) buildChoiceUI();
  choiceUI.title.textContent = def.title;
  choiceUI.body.textContent = intro;
  choiceUI.list.innerHTML = '';
  availableChoices(storyRt, def, { region: regionAt(player.pos.x, player.pos.z), actors: storyActors(), now: game.time }).forEach((c, i) => {
    const btn = document.createElement('button');
    btn.className = 'scBtn';
    btn.disabled = c.locked;
    btn.classList.toggle('scLocked', c.locked);
    btn.innerHTML = `<span class="scKey">${i + 1}</span><span class="scLabel"></span>`;
    btn.querySelector('.scLabel').textContent = c.locked ? `${c.label}（${c.lockReason}）` : c.label;
    btn.onclick = () => { if (c.locked) { AudioSys.ding(240); return; } chooseStoryOption(i); };
    choiceUI.list.appendChild(btn);
  });
  choiceUI.root.classList.add('show');
  document.exitPointerLock && document.exitPointerLock();
  AudioSys.ding(620);
}

function closeStoryChoice() {
  storyChoiceOpen = false;
  if (choiceUI.root) choiceUI.root.classList.remove('show');
  if (game.state === 'choice') game.state = 'playing';
}

// 剧情后果落到世界：缓和时让附近 NPC 一起冷静，敌对时点着最近的一个
function handleStoryEvent(ev) {
  if (ev.type === 'npc.deescalated') {
    for (const npc of ambientNpcs) {
      if (npc.downT > 0) continue;
      if (npc.pos.distanceTo(player.pos) < 9) forceDeescalate(npc.reaction, 'story');
    }
  } else if (ev.type === 'npc.becameHostile') {
    let best = null, bd = 12;
    for (const npc of ambientNpcs) {
      if (npc.downT > 0) continue;
      const d = npc.pos.distanceTo(player.pos);
      if (d < bd) { bd = d; best = npc; }
    }
    if (best) best.reaction.threat = Math.max(best.reaction.threat, best.reaction.params.hostileThreshold + 0.4);
  } else if (ev.type === 'npc.calledHelp') {
    AudioSys.ding(760);
  }
}

function chooseStoryOption(index) {
  if (eventChoiceOpen) { chooseEventHandling(index); return; }
  if (!storyChoiceOpen) return;
  if (taskChoiceOptions) {
    const nextTask = taskChoiceOptions[index];
    if (nextTask == null) return;
    taskChoiceOptions = null;
    storyChoiceOpen = false;
    if (choiceUI.root) choiceUI.root.classList.remove('show');
    game.state = 'playing';
    if (!isTouch) canvas.requestPointerLock && canvas.requestPointerLock();
    startTask(nextTask);
    return;
  }
  if (!choiceDef) return;
  const choice = choiceDef.choices[index];
  if (!choice) return;
  const res = resolveChoice(storyRt, choice.id, { now: game.time });
  if (!res.ok) return;
  const def = choiceDef;
  closeStoryChoice();
  if (!isTouch) canvas.requestPointerLock && canvas.requestPointerLock();
  { const sum = effectSummary(res.effects); showBanner(def.title, res.text + (sum ? `（${sum}）` : ''), 3400); }
  if (res.effects.relation) {
    for (const npc of ambientNpcs) {
      if (npc.downT > 0 || npc.pos.distanceTo(player.pos) > 12) continue;
      npc.brain.relations.player = clamp((npc.brain.relations.player || 0) + res.effects.relation * 0.55, -1, 1);
      npc.reaction.threat = clamp(npc.reaction.threat - res.effects.relation * 1.5, 0, 12);
    }
  }
  // C3：选择后果进 NPC 本局记忆，关系变化立刻在后续台词/反应里看得见
  if (res.effects.relation) {
    for (const npc of ambientNpcs) {
      if (npc.downT > 0 || npc.pos.distanceTo(player.pos) > 12) continue;
      remember(npc.brain, res.effects.relation > 0 ? 'assist' : 'witness', game.time, def.title);
    }
  }
  for (const ev of res.events) {
    noteSharedEvent(storyRt, ev, game.time);
    handleStoryEvent(ev);
  }
  if (res.followUp) {
    // 后续事件不立即开始，等玩家回到可操作状态再尝试，避免卡住事件图
    pendingFollowUp = res.followUp;
    storyTimer = 2.4;
  }
}

/* C3：自由突发事件的三种处理 —— 安抚(耗体力)/递咖啡(耗补给)/离开(无奖励,冷却减半) */
function coffeeItemForHandling() {
  const c = carriedItems.find(it => it.def.id === 'tool_coffee');
  if (c && c.charges > 0 && c.refillT <= 0) return c;
  if (player.equippedItem && player.equippedItem.def.id === 'tool_coffee') return player.equippedItem;
  return c || null;
}
function eventHandlingContext() {
  const c = coffeeItemForHandling();
  return { stamina: player.stamina, hasCoffee: !!(c && c.charges > 0 && c.refillT <= 0) };
}
function spendCoffeeForHandling() {
  const c = coffeeItemForHandling();
  if (!c || c.charges <= 0) return false;
  if (player.equippedItem === c) consumeEquippedItem();
  else { c.charges = Math.max(0, c.charges - 1); if (c.charges <= 0) c.refillT = refillTimeFor(c.def); updateGearHUD(); }
  return true;
}
function openEventHandling(ev) {
  eventChoiceDef = ev;
  eventChoiceOpen = true;
  storyChoiceOpen = true;
  game.state = 'choice';
  if (!choiceUI.root) buildChoiceUI();
  choiceUI.title.textContent = ev.title + ' · 如何处理？';
  choiceUI.body.textContent = ev.detail.desc + ' ' + (ev.stage >= 1 ? ev.detail.escalate : ev.detail.line);
  choiceUI.list.innerHTML = '';
  eventHandlingOptions(ev, eventHandlingContext()).forEach((o, i) => {
    const btn = document.createElement('button');
    btn.className = 'scBtn';
    btn.disabled = o.locked;
    btn.classList.toggle('scLocked', o.locked);
    btn.innerHTML = `<span class="scKey">${i + 1}</span><span class="scLabel"></span>`;
    btn.querySelector('.scLabel').textContent = o.locked ? `${o.label}（${o.lockReason}）` : o.label;
    btn.onclick = () => chooseEventHandling(i);
    choiceUI.list.appendChild(btn);
  });
  choiceUI.root.classList.add('show');
  document.exitPointerLock && document.exitPointerLock();
  AudioSys.ding(620);
}
function closeEventHandling() {
  eventChoiceOpen = false;
  eventChoiceDef = null;
  storyChoiceOpen = false;
  if (choiceUI.root) choiceUI.root.classList.remove('show');
  if (game.state === 'choice') game.state = 'playing';
}
// 返回 true 表示已处理并关闭菜单；锁定项不处理（菜单保持打开）
function chooseEventHandling(index) {
  if (!eventChoiceOpen || !eventChoiceDef) return false;
  const ev = eventChoiceDef;
  const opts = eventHandlingOptions(ev, eventHandlingContext());
  const opt = opts[index];
  if (!opt || opt.locked) { AudioSys.ding(240); return false; }
  const ctx = eventHandlingContext();
  closeEventHandling();
  if (!isTouch) canvas.requestPointerLock && canvas.requestPointerLock();
  const res = resolveEventHandling(eventMgr, ev, opt.id, game.time, eventHooks(), ctx);
  if (!res.ok) return false;
  if (opt.id === 'pacify') {
    player.stamina = Math.max(0, player.stamina - 15);
    showBanner('安抚成功', ev.detail.name + ' 被劝住了 · 体力-15', 2000);
  } else if (opt.id === 'offer_drink') {
    spendCoffeeForHandling();
    showBanner('递上咖啡', ev.detail.name + ' 缓和下来 · 消耗值班咖啡 1 次', 2200);
  } else {
    showBanner('暂时离开', '你先离开了这片区域 · 无奖励，事件冷却减半', 2000);
  }
  return true;
}

function handleNpcReactionEvent(npc, ev) {
  noteSharedEvent(storyRt, ev, game.time);
  if (ev.type === 'npc.warned') {
    AudioSys.ding(520);
  } else if (ev.type === 'npc.becameHostile') {
    AudioSys.thud(soundPanAt(npc.pos), soundDistAt(npc.pos));
    showBanner('有人被惹火了', npc.name + ' 开始敌对', 1800);
  } else if (ev.type === 'npc.calledHelp') {
    AudioSys.ding(760);
    if (!storyRt.active && game.state === 'playing') storyTimer = Math.min(storyTimer, 3);
  }
}

function updateStoryFlow(dt) {
  if (storyChoiceOpen || storyRt.active) return;
  if (game.state !== 'playing') return;
  if (pendingFollowUp) {
    const id = pendingFollowUp;
    pendingFollowUp = null;
    const next = startEvent(storyRt, id, { region: regionAt(player.pos.x, player.pos.z), actors: storyActors(), now: game.time });
    if (next) { openStoryChoice(next.def, next.intro); return; }
  }
  if (enemies.some(e => !e.dead)) return;
  storyTimer -= dt;
  if (storyTimer > 0) return;
  storyTimer = 20 + rand(0, 14);
  const region = regionAt(player.pos.x, player.pos.z);
  const actors = storyActors();
  const def = selectEvent(storyRt, { region, actors, now: game.time });
  if (!def) return;
  const started = startEvent(storyRt, def.id, { region, actors, now: game.time });
  if (started) openStoryChoice(def, started.intro);
}

/* ---------------- 可推行设备（护理小推车 / 理疗仪） ---------------- */
const pushables = createPushableSystem({
  boundsAt: (x, z, pad) => insideWalkable(x, z, pad),
  colliders: WORLD_COLLIDERS,
  onEvent: handlePushableEvent,
});
const pushableMeshes = new Map();

function buildCartMesh() {
  const g = new THREE.Group();
  box(0.88, 0.06, 0.58, 0xd8e2e6, 0, 0.86, 0, g);      // 台面
  box(0.86, 0.04, 0.56, 0xc7d3d8, 0, 0.52, 0, g);      // 中层
  box(0.78, 0.26, 0.48, 0xeef3f5, 0, 0.7, 0, g);       // 抽屉
  box(0.3, 0.08, 0.18, 0x6aa8d8, 0.2, 0.93, 0.1, g);   // 药盘
  for (const sx of [-0.4, 0.4]) for (const sz of [-0.24, 0.24]) box(0.05, 0.42, 0.05, 0x8fa3ac, sx, 0.66, sz, g);
  box(0.06, 0.44, 0.06, 0x8fa3ac, 0.42, 1.0, 0.24, g);
  box(0.06, 0.44, 0.06, 0x8fa3ac, 0.42, 1.0, -0.24, g);
  box(0.05, 0.05, 0.5, 0x8fa3ac, 0.42, 1.2, 0, g);
  for (const sx of [-0.32, 0.32]) for (const sz of [-0.2, 0.2]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.05, 10), M(0x2b3238, { roughness: 0.9 }));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(sx, 0.1, sz);
    g.add(wheel);
  }
  return g;
}

function buildTherapyMesh() {
  const g = new THREE.Group();
  box(0.8, 0.1, 0.72, 0x39424c, 0, 0.08, 0, g);       // 底盘
  box(0.6, 0.95, 0.44, 0xe2e9ec, 0, 0.62, 0, g);       // 机身
  box(0.56, 0.3, 0.05, 0x2b333d, 0, 1.08, 0.23, g);    // 面板
  box(0.3, 0.14, 0.02, 0x64d0e8, 0, 1.1, 0.26, g, { emissive: 0x1a6a7a, emissiveIntensity: 0.6 });
  box(0.06, 0.06, 0.8, 0x8fa3ac, 0, 1.42, 0.26, g);    // 支臂
  box(0.26, 0.26, 0.26, 0xcfd8dc, 0, 1.42, 0.62, g);   // 治疗头
  box(0.06, 0.5, 0.06, 0x8fa3ac, -0.42, 1.05, 0, g);   // 推把
  box(0.05, 0.05, 0.5, 0x8fa3ac, -0.42, 1.28, 0, g);
  for (const sx of [-0.32, 0.32]) for (const sz of [-0.26, 0.26]) {
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 0.05, 10), M(0x2b3238, { roughness: 0.9 }));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(sx, 0.09, sz);
    g.add(wheel);
  }
  return g;
}

function buildScreenMesh() {
  const g = new THREE.Group();
  const frameM = M(0x9da9a6, { tier: 'metal', metalness: 0.6, roughness: 0.35 });
  const clothM = M(0xbedbd6, { transparent: true, opacity: 0.85, roughness: 0.95, side: THREE.DoubleSide });
  for (const px of [-0.55, 0, 0.55]) {
    const panel = new THREE.Mesh(new THREE.BoxGeometry(0.5, 1.5, 0.03), clothM);
    panel.position.set(px, 0.95, 0);
    panel.rotation.y = px === 0 ? 0.06 : (px < 0 ? -0.18 : 0.18);
    panel.castShadow = true;
    g.add(panel);
    box(0.54, 0.05, 0.06, frameM, px, 1.72, 0, g);
    box(0.54, 0.05, 0.06, frameM, px, 0.18, 0, g);
  }
  for (const sx of [-0.72, 0.72]) {
    box(0.06, 0.18, 0.3, frameM, sx, 0.09, 0, g);
    const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 0.04, 10), M(0x2b3238, { roughness: 0.9 }));
    wheel.rotation.z = Math.PI / 2;
    wheel.position.set(sx, 0.06, 0.1);
    g.add(wheel);
  }
  return g;
}

function buildChairMesh() {
  const g = new THREE.Group();
  box(0.55, 0.06, 0.45, 0x6f8d8b, 0, 0.45, 0, g, { tier: 'matte', roughness: 0.82 });
  box(0.55, 0.5, 0.06, 0x6f8d8b, 0, 0.7, -0.19, g, { tier: 'matte', roughness: 0.82 });
  for (const sx of [-0.22, 0.22]) {
    box(0.04, 0.45, 0.04, 0x87938f, sx, 0.22, 0.18, g, { tier: 'metal', metalness: 0.4, roughness: 0.5 });
    box(0.04, 0.45, 0.04, 0x87938f, sx, 0.22, -0.18, g, { tier: 'metal', metalness: 0.4, roughness: 0.5 });
  }
  g.traverse(o => { if (o.isMesh) o.castShadow = true; });
  return g;
}

function initPushables() {
  const spawns = [
    ['cart', { x: -26, z: 29.5 }],
    ['cart', { x: -31, z: 3 }],
    ['therapy_unit', { x: -36, z: 29.5 }],
    ['screen', { x: -30, z: 40 }],
    ['chair', { x: 3.75, z: -23.6, yaw: 0 }],
    ['chair', { x: 3.75, z: -22.4, yaw: 0 }],
    ['chair', { x: -3.75, z: 16.5, yaw: Math.PI }],
  ];
  for (const [kind, at] of spawns) {
    const prop = pushables.spawn(kind, { x: at.x, z: at.z }, { yaw: at.yaw || 0 });
    const mesh = kind === 'cart' ? buildCartMesh() : kind === 'screen' ? buildScreenMesh() : kind === 'chair' ? buildChairMesh() : buildTherapyMesh();
    mesh.position.set(prop.pos.x, 0, prop.pos.z);
    mesh.rotation.y = prop.spawn.yaw;
    world.add(mesh);
    pushableMeshes.set(prop.id, mesh);
  }
}

function syncPushableMeshes() {
  for (const prop of pushables.props) {
    const mesh = pushableMeshes.get(prop.id);
    if (!mesh) continue;
    mesh.position.set(prop.pos.x, 0, prop.pos.z);
    mesh.rotation.y = prop.yaw;
  }
}

function updatePushables(dt) {
  // 小推车和理疗仪也能撞到闹事者；倒地与已击败角色由模块跳过。
  pushables.update(dt, { pos: player.pos, yaw: player.yaw, radius: 0.34 }, [...ambientNpcs, ...enemies]);
  syncPushableMeshes();
}

// 玩家不能走进设备；设备被墙挡住时把玩家推回接触点，避免穿模
function resolvePlayerAgainstProps() {
  for (const b of pushables.playerBlockers()) {
    const dx = player.pos.x - b.x, dz = player.pos.z - b.z;
    const d = Math.hypot(dx, dz), min = b.radius + 0.3;
    if (d < min && d > 0.001) {
      player.pos.x = b.x + dx / d * min;
      player.pos.z = b.z + dz / d * min;
    }
  }
  const [tx, tz] = trimAt(player.pos.x, player.pos.z, 0.6);
  player.pos.x = tx; player.pos.z = tz;
}

function handlePushableEvent(ev) {
  if (ev.type === 'prop.blocked') {
    if (ev.strength > 0.4) AudioSys.noise(0.08, 0.06, 260, 0.8);
    return;
  }
  if (ev.type !== 'prop.bumpedNpc') return;
  // 抓住设备时的撞击：像车撞人一样，伤害、击退、震动都更强
  const grabbedProp = pushables.grabbed && pushables.grabbed.id === ev.propId ? pushables.grabbed : null;
  const ramDef = grabbedProp ? grabbedProp.def : null;
  const npc = ambientNpcs.find(n => (n.id || n.name) === ev.npcId);
  if (npc) {
    feedReactionEvent(npc.reaction, ev);
    const pushDist = grabbedProp ? 0.65 : 0.25;
    npc.pos.x += ev.dir.x * pushDist;
    npc.pos.z += ev.dir.z * pushDist;
    const [tx, tz] = trimAt(npc.pos.x, npc.pos.z, 0.55);
    npc.pos.set(tx, 0, tz);
    AudioSys.hurt(soundPanAt(npc.pos), soundDistAt(npc.pos));
    if (ramDef) {
      const dir = new THREE.Vector3(ev.dir.x, 0, ev.dir.z);
      hitAmbientNPC(npc, dir, Math.round(ramDef.ramDamage * 0.55), ramDef.ramKnock);
      centerPopup(`撞飞 ${npc.name}！`, 'crit', 1000);
    }
  } else {
    const enemy = enemies.find(e => e.id === ev.npcId && !e.dead);
    if (enemy) {
      const dir = new THREE.Vector3(ev.dir.x, 0, ev.dir.z);
      const strength = ev.strength || 0;
      const dmg = ramDef ? Math.round(ramDef.ramDamage * (0.75 + strength * 0.5)) : Math.round(10 + strength * 16);
      const knock = ramDef ? ramDef.ramKnock * (0.6 + strength * 0.5) : 2 + strength * 2;
      hitEnemy(enemy, dmg, dir, knock, !!ramDef, false);
      AudioSys.hit(0.8 + strength * 0.5, 'metal', soundPanAt(enemy.pos), soundDistAt(enemy.pos));
    }
  }
  // 撞到人给玩家一个直接反馈：轻震屏幕 + 撞击声 + 浮字；只在力度足够时给，避免连蹭刷屏
  const strength = ev.strength ?? 0;
  if (strength >= 0.35 && game.time - lastBumpFxT > 0.4) {
    lastBumpFxT = game.time;
    shake(0.25 + strength * 0.55 + (grabbedProp ? 0.35 : 0));
    AudioSys.hit(0.7 + strength * 0.8 + (grabbedProp ? 0.4 : 0), 'metal', soundPanAt(npc ? npc.pos : player.pos), soundDistAt(npc ? npc.pos : player.pos));
    const who = npc ? npc.name : '路人';
    centerPopup(grabbedProp ? `撞飞 ${who}！` : (strength > 0.65 ? `撞到 ${who}！` : `碰到 ${who}`), (strength > 0.65 || grabbedProp) ? 'crit' : 'small', 900);
    ui.vignette.style.opacity = Math.max(parseFloat(ui.vignette.style.opacity || 0), 0.18 + strength * 0.22);
  }
  noteSharedEvent(storyRt, ev, game.time);
  if (!storyRt.active) storyTimer = Math.min(storyTimer, 1.2);
}

initPushables();
// C2：随身武器实例在 initPlayer 之后建立（见文件末尾初始化顺序）

/* ---------------- 敌人 ---------------- */
const enemies = [];
let enemySequence = 0;

function spawnEnemy(type, pos) {
  const def = ENEMY_DEFS[type];
  const rig = buildCharacter(type === 'chief' ? 'chief' : type === 'boss' ? 'boss' : type === 'drunk' ? 'drunk' : type === 'scammer' ? 'scammer' : type === 'family' ? 'familyBrawler' : 'family');
  rig.root.scale.setScalar(def.scale);
  if (rig.attackTell) rig.attackTell.scale.setScalar((def.attackRange + 0.5) / (1.78 * def.scale));
  const name = type === 'family' ? FAMILY_NAMES[randInt(0, FAMILY_NAMES.length - 1)] : { chief: '难缠患者', boss: '医闹头目', drunk: '醉酒闹事者', scammer: '号贩子' }[type];
  const e = {
    id: `enemy_${++enemySequence}`,
    type, def, name, rig,
    pos: pos.clone(), yaw: 0,
    hp: Math.round(def.hp * ((taskMgr.shift && taskMgr.shift.enemyHpMul) || 1)), maxHp: Math.round(def.hp * ((taskMgr.shift && taskMgr.shift.enemyHpMul) || 1)),
    dead: false, state: 'walk',
    stateT: 0, cdT: rand(0.4, 1.2),
    knock: new THREE.Vector3(),
    walkPhase: rand(0, TAU),
    wobblePhase: rand(0, TAU),
    blockFlash: 0, flash: 0,
    slowT: 0, burnT: 0, burnTickT: 0,
    knockdownCd: 0,
    chargeCd: 5, chargeState: null, chargeDir: new THREE.Vector3(),
    radius: def.radius,
    label: null, barFill: null,
  };
  rig.root.position.copy(e.pos);
  scene.add(rig.root);
  enemies.push(e);
  makeEnemyLabel(e);
  return e;
}

function makeEnemyLabel(e) {
  const el = document.createElement('div');
  el.className = 'elabel' + (e.def.boss ? ' boss' : e.type === 'chief' ? ' elite' : '');
  el.innerHTML = `<div class="ename">${e.name}</div><div class="ebar"><div class="ebarFill"></div></div>`;
  ui.labels.appendChild(el);
  e.label = el;
  e.barFill = el.querySelector('.ebarFill');
}

/* ---------------- 突发事件 ---------------- */
const EVENT_SPOTS = [[0, 10], [0, -10], [2, -8], [-2, 2], [0, 16], [-2, -20]];
function eventPickSpot() {
  const [x, z] = EVENT_SPOTS[randInt(0, EVENT_SPOTS.length - 1)];
  return { x: x + rand(-1, 1), z: z + rand(-1, 1) };
}
function eventPickDetail(defId) {
  const t = EVENT_TEXT[defId];
  const pick = arr => arr[randInt(0, arr.length - 1)];
  return { name: pick(t.names), line: pick(t.argueLines), escalate: pick(t.escalateLines), calm: pick(t.calmLines), desc: pick(t.desc), hint: t.spawnHint };
}
function eventHooks() {
  return {
    pickSpot: eventPickSpot,
    pickDetail: eventPickDetail,
    autoSpawn: game.mode === 'sandbox' && game.state === 'playing',
    autoInterval: () => taskMgr.shift ? 26 * (taskMgr.shift.eventIntervalMul || 1) * (0.77 + Math.random() * 0.54) : 26,
    pickId: (ids) => pickWeightedId(ids, eventWeights(ids, taskMgr.shift), Math.random),
    onTrigger(ev) {
      if (ev.defId === 'powerFlicker') { setEmergencyLights(true); AudioSys.ding(300); }
      showBanner('病区突发 · ' + ev.title, ev.detail.desc, 2200);
    },
    onStage(ev) {
      if (EVENT_DEFS[ev.defId].combat) AudioSys.noise(0.14, 0.1, 280);
    },
    onEnd(ev) {
      if (ev.defId === 'powerFlicker') {
        setEmergencyLights(false);
        showBark({ name: '值班广播' }, '设备已恢复正常，虚惊一场。');
        return;
      }
      if (ev.result === 'peaceful') {
        showBark({ name: ev.detail.name }, ev.handling === 'offer_drink' ? '……谢谢，我喝一口，好点多了。' : ev.detail.calm);
        const pts = ev.scoreDelta || 50;
        game.score += pts;
        scorePopup(`+${pts} 化解冲突`, player.pos.clone().setY(1.8));
        for (const npc of ambientNpcs) {
          if (npc.downT > 0) continue;
          if (npc.pos.distanceTo(new THREE.Vector3(ev.pos.x, 0, ev.pos.z)) < 8) remember(npc.brain, 'assist', game.time, ev.title);
        }
      } else if (ev.result === 'violent') {
        const def = EVENT_DEFS[ev.defId];
        showBanner('病区突发 · ' + ev.title, ev.detail.hint, 2200);
        AudioSys.roar();
        for (const type of def.escalateSpawn || ['family']) spawnEnemy(type, new THREE.Vector3(ev.pos.x + rand(-1.5, 1.5), 0, ev.pos.z + rand(-1.5, 1.5)));
        for (const npc of ambientNpcs) {
          if (npc.downT > 0) continue;
          if (npc.pos.distanceTo(new THREE.Vector3(ev.pos.x, 0, ev.pos.z)) < 8) remember(npc.brain, 'witness', game.time, ev.title);
        }
      } else if (ev.result === 'departed') {
        showBark({ name: ev.detail.name }, '……你就这么走了？算了，我自己去说。');
        for (const npc of ambientNpcs) {
          if (npc.downT > 0) continue;
          if (npc.pos.distanceTo(new THREE.Vector3(ev.pos.x, 0, ev.pos.z)) < 8) {
            npc.brain.relations.player = clamp((npc.brain.relations.player || 0) - 0.12, -1, 1);
            remember(npc.brain, 'calm', game.time, '离开了「' + ev.title + '」现场');
          }
        }
      } else {
        showBark({ name: ev.detail.name }, ev.detail.calm);
      }
    },
  };
}
function updateWorldEvents(dt) {
  updateEvents(eventMgr, game.time, dt, eventHooks());
  for (const ev of eventMgr.events) {
    if (ev.state !== 'active') continue;
    ev.barkT = (ev.barkT || 0) - dt;
    if (ev.barkT <= 0) {
      ev.barkT = 4.5;
      const line = ev.stage >= 1 ? ev.detail.escalate : ev.detail.line;
      if (line) showBark({ name: ev.detail.name }, line);
    }
  }
}
function startSandboxIncident() {
  if (game.mode !== 'sandbox' || sandboxIncidentT > 0) return;
  const active = enemies.filter(e => !e.dead).length;
  if (active >= 8) {
    showBark({ name: '值班广播' }, '走廊里已经够热闹了，先处理一下眼前的状况吧。');
    return;
  }
  sandboxIncidentT = 14;
  const ids = Object.keys(EVENT_DEFS);
  const ev = triggerEvent(eventMgr, ids[randInt(0, ids.length - 1)], game.time, eventHooks());
  if (ev) return;
  // 事件冷却中：回退为直接刷怪，保留原有可玩性
  const count = Math.min(randInt(2, 3), 8 - active);
  const pool = ['family', 'family', 'drunk', 'chief', 'scammer'];
  for (let i = 0; i < count; i++) spawnEnemy(pool[randInt(0, pool.length - 1)], taskSpawnPoint());
  showBanner('病区突发事件', ['走廊突然吵成一团', '有人把治疗车推翻了', '一群人堵在护士站前'][randInt(0, 2)], 2200);
  AudioSys.roar();
}

function hitEnemy(e, dmg, dir, knock, heavy = false, fromSpray = false, weaponEffect = null) {
  if (e.dead) return;
  const wasDown = e.state === 'down' || e.state === 'getup';
  const vfxShape = weaponEffect && weaponEffect.shape;
  let blockedHit = false;
  if (vfxShape && weaponFx(vfxShape)) { e.fxTint = weaponFx(vfxShape).color; e.fxTintT = 0.16; }
  // 手术刀等穿透武器面对格挡时给出明确"破防"提示
  if (e.def.block && weaponEffect && weaponEffect.pierce && e.state !== 'stagger') scorePopup('破防！', e.pos.clone().setY(2.0 * e.def.scale), 'block');
  // 重击会破防：第三下与武器挥击无视难缠患者的格挡；手术刀突刺(pierce)也直接破防
  if (e.def.block && !fromSpray && !heavy && Math.random() < 0.22 && e.state !== 'stagger' && !(weaponEffect && weaponEffect.pierce)) {
    blockedHit = true;
    e.blockFlash = 0.2;
    AudioSys.block();
    scorePopup('格挡！', e.pos.clone().setY(1.9), 'block');
    dmg = Math.round(dmg * 0.15);
    knock = 0;
  }
  e.hp -= dmg;
  e.flash = 0.15;
  if (heavy) e.flash = 0.22;
  const knockScale = e.type === 'drunk' ? 1.28 : e.type === 'scammer' ? 1.35 : e.type === 'chief' ? 0.82 : e.type === 'boss' ? 0.5 : 1;
  if (knock > 0) e.knock.addScaledVector(dir, knock * knockScale);
  // B1：号贩子滑头——轻击会被它顺势后撤拉开距离；重击与灭火喷射照样打实
  if (e.def.evasive && !heavy && !fromSpray && !e.dead) e.knock.addScaledVector(dir, 2.8);
  // 受击侧倾 + 相机反推：让拳拳到肉的方向感更明确
  const side = dir.x * Math.cos(e.yaw) - dir.z * Math.sin(e.yaw);
  e.hitSide = side < 0 ? -1 : 1;
  e.lean = clamp((e.lean || 0) - side * (heavy ? 0.32 : 0.18), -0.42, 0.42);
  kickCam(dir, heavy ? 0.085 : 0.045);
  if (e.def.boss) emitPapers(e.pos.clone().setY(1.5), 2);
  // 粉尘 + 星星迸射
  const hp = e.pos.clone().setY(1.3 * e.def.scale).addScaledVector(dir, -0.3);
  for (let i = 0; i < 6; i++) emit(puffs, hp, dir.clone().multiplyScalar(-1), rand(1.5, 3), 0.9, rand(0.2, 0.4));
  if (vfxShape) spawnWeaponHitFx(vfxShape, hp);
  scorePopup('-' + dmg, hp.clone().add(new THREE.Vector3(0, 0.3, 0)), heavy ? 'crit' : 'dmg');
  if (e.hp <= 0) {
    killEnemy(e, dir);
  } else {
    e.state = blockedHit ? 'block' : 'stagger';
    e.stateT = blockedHit ? 0.3 : heavy ? 0.55 : e.type === 'drunk' ? 0.34 : e.type === 'chief' ? 0.26 : e.type === 'boss' ? 0.16 : 0.22;
    e.chargeState = null;
    if (wasDown) {
      e.state = 'down';
      e.stateT = 0.78;
    } else if (heavy && e.knockdownCd <= 0) {
      e.state = 'down';
      e.stateT = 0.92;
      e.knockdownCd = 3.8;
      e.rig.koStars.visible = false;
      AudioSys.thud(soundPanAt(e.pos), soundDistAt(e.pos));
    }
  }
}

let lastKillTime = -10;
function killEnemy(e, dir) {
  e.dead = true;
  registerKill(challenge);
  e.state = 'down';
  e.stateT = 0;
  e.knock.addScaledVector(dir, 5);
  AudioSys.thud(soundPanAt(e.pos), soundDistAt(e.pos));
  AudioSys.ding(rand(700, 900));
  for (let i = 0; i < 12; i++) emit(downPuffs, e.pos.clone().setY(0.5), new THREE.Vector3(rand(-1, 1), rand(0.5, 2), rand(-1, 1)), rand(1, 2.5), 0.5, rand(0.4, 0.8), 2);
  game.score += e.def.score;
  let pop = `+${e.def.score} ${e.def.boss ? '' : '击倒'}`;
  if (e.def.boss) { centerPopup('医闹平息 +500', 'gold', 1600); pop = '+500'; emitPapers(e.pos.clone().setY(1.6), 12); AudioSys.roar(); }
  else if (e.type === 'chief') pop = '+300 拿下科长';
  if (game.time - lastKillTime < 0.6) {
    game.score += 200;
    centerPopup('双杀 +200', 'gold', 1200);
  }
  lastKillTime = game.time;
  scorePopup(pop, e.pos.clone().setY(1.6), e.def.boss ? 'gold' : '');
        AudioSys.thud(soundPanAt(e.pos), soundDistAt(e.pos));
  kickCam(dir, e.def.boss ? 0.12 : 0.06);
  shake(e.def.boss ? 2.2 : 1);
  hitStop(e.def.boss ? 0.12 : 0.05);
  if (e.def.boss) game.fovKick = 6;
  spawnHeart(e.pos.clone(), e.def.boss ? 3 : 1);
}

function updateEnemies(dt) {
  for (const e of enemies) {
    const moveFrom = e.pos.clone();
    e.flash = Math.max(0, e.flash - dt);
    e.blockFlash = Math.max(0, e.blockFlash - dt);
    const r = e.rig;
    const toPlayer = player.pos.clone().sub(e.pos); toPlayer.y = 0;
    const dist = toPlayer.length();
    const dir = toPlayer.clone().normalize();
    // 导航：直线被墙挡时沿路点绕行（缓存路径，0.5s 刷新）
    e.navPathT = (e.navPathT || 0) - dt;
    if (lineBlocked(e.pos, player.pos)) {
      if (e.navPathT <= 0 || !e.navPath || !e.navPath.length) {
        e.navPath = routeTo(e.pos, player.pos);
        e.navIdx = 1;
        e.navPathT = 0.5;
      }
      if (e.navPath && e.navIdx < e.navPath.length) {
        const w = e.navPath[e.navIdx];
        const toW = new THREE.Vector3(w.x - e.pos.x, 0, w.z - e.pos.z);
        if (toW.length() < 0.7 && e.navIdx < e.navPath.length - 1) e.navIdx++;
        const w2 = e.navPath[e.navIdx];
        const steer = new THREE.Vector3(w2.x - e.pos.x, 0, w2.z - e.pos.z);
        if (steer.lengthSq() > 0.0001) dir.copy(steer.normalize());
      }
    } else {
      e.navPath = null; e.navPathT = 0;
    }

    if (e.knock.lengthSq() > 0.01) {
      e.pos.addScaledVector(e.knock, dt * 6);
      e.knock.multiplyScalar(1 - Math.min(1, 6 * dt));
    }

    if (e.dead) {
      e.stateT += dt;
      const k = Math.min(1, e.stateT / 0.32);
      const kk = 1 - Math.pow(1 - k, 3);
      r.pose.rotation.x = -1.28 * kk;
      r.root.position.y = 0.015 + Math.sin(Math.min(1, k * 1.3) * Math.PI) * 0.035;
      r.koStars.visible = false;
      if (r.attackTell) r.attackTell.visible = false;
      continue;
    }

    // 受击闪红 / 格挡闪黄
    e.fxTintT = Math.max(0, (e.fxTintT || 0) - dt);
    const emis = e.flash > 0 ? 0x882222 : (e.blockFlash > 0 ? 0x887722 : 0x000000);
    for (const m of r.mats) m.emissive.setHex(emis);
    if (e.fxTintT > 0) for (const m of r.mats) m.emissive.setHex(e.fxTint); // 武器命中色盖过受击红

    if (e.burnT > 0 && e.flash <= 0) for (const m of r.mats) m.emissive.setHex(0x884422); // 灼烧微光
    else if (e.slowT > 0 && e.flash <= 0) for (const m of r.mats) m.emissive.setHex(0x1d3f70); // 镇静/麻痹冷蓝
    // 灼烧（艾棒点燃）：每 0.5 秒跳一次伤害，不打断走位
    if (e.burnT > 0) {
      e.burnT -= dt;
      e.burnTickT -= dt;
      if (e.burnTickT <= 0) {
        e.burnTickT = 0.5;
        e.hp -= 4;
        scorePopup('-4 燃', e.pos.clone().setY(1.6 * e.def.scale), 'dmg');
        emit(puffs, e.pos.clone().setY(1.2 * e.def.scale), new THREE.Vector3(0, 1, 0), rand(0.8, 1.6), 0.5, 0.3);
        if (e.hp <= 0) { killEnemy(e, dir); }
      }
      // 身上持续冒火星（只要还在烧）
      e.burnFxT = (e.burnFxT || 0) - dt;
      if (e.burnFxT <= 0) {
        e.burnFxT = 0.12;
        emit(puffs, e.pos.clone().setY(rand(0.35, 1.7) * e.def.scale), new THREE.Vector3(0, 1, 0), rand(0.8, 1.4), 0.5, rand(0.25, 0.45));
      }
    }
    if (e.slowT > 0) e.slowT = Math.max(0, e.slowT - dt);
    if (e.slowT > 0) {
      e.slowFxT = (e.slowFxT || 0) - dt;
      if (e.slowFxT <= 0) { e.slowFxT = 0.25; emit(puffs, e.pos.clone().setY(rand(0.2, 0.9) * e.def.scale), new THREE.Vector3(rand(-0.4, 0.4), 0.6, rand(-0.4, 0.4)), rand(0.4, 0.8), 0.4, rand(0.25, 0.45)); }
    }

    e.cdT -= dt;
    e.stateT -= dt;
    e.knockdownCd = Math.max(0, e.knockdownCd - dt);
    // 受击侧倾：快速偏转后回正
    if (e.lean) {
      r.pose.rotation.z = e.lean;
      e.lean *= Math.max(0, 1 - dt * 9);
      if (Math.abs(e.lean) < 0.01) { e.lean = 0; r.pose.rotation.z = 0; }
    }
    if (r.attackTell) {
      const warn = e.state === 'windup';
      r.attackTell.visible = warn;
      if (warn) r.attackTell.material.opacity = 0.14 + (0.5 + 0.5 * Math.sin(game.time * 14)) * 0.2;
    }

    switch (e.state) {
      case 'walk': {
        e.yaw = Math.atan2(dir.x, dir.z);
        let spd = e.def.speed;
        if (e.slowT > 0) spd *= e.def.boss ? 0.72 : 0.52; // 镇静/麻痹减速
        if (e.def.wobble) {
          e.wobblePhase += dt * 3;
          const side = new THREE.Vector3(-dir.z, 0, dir.x).multiplyScalar(Math.sin(e.wobblePhase) * 0.8);
          e.pos.addScaledVector(side, dt);
        }
        e.pos.addScaledVector(dir, spd * dt);
        e.walkPhase += dt * spd * 2.4;
        r.pose.rotation.x = lerp(r.pose.rotation.x, 0, 0.14);
        r.upper.rotation.x = lerp(r.upper.rotation.x, 0, 0.2);
         animateEnemyWalk(r, e.walkPhase, e.type, e.type === 'scammer' ? 1.35 : e.def.wobble ? 1.25 : 1, animWalk);
        if (dist < e.def.attackRange + 0.2 && e.cdT <= 0) {
          e.state = 'windup'; e.stateT = e.def.windup;
          AudioSys.blip(320, 0.16, 'square', 0.055, 140, soundPanAt(e.pos)); // 出手前的方向提示音
        }
        if (e.def.charge) {
          e.chargeCd -= dt;
          if (e.chargeCd <= 0 && dist > 4 && dist < 16) {
            e.state = 'chargeTele'; e.stateT = 0.85; e.chargeState = 'tele';
            e.chargeDir.copy(dir);
            AudioSys.roar();
          }
        }
        break;
      }
      case 'windup': {
        e.yaw = Math.atan2(dir.x, dir.z);
        const windup = e.type === 'scammer'
          ? { armR: -1.15, elbowR: -0.45, armL: -0.85, elbowL: -0.75, yaw: 0.42, upperX: 0.24, leg: -0.14 }
          : e.type === 'drunk'
          ? { armR: -1.55, elbowR: -1.18, armL: -0.28, elbowL: -0.42, yaw: 0.18, upperX: 0.16, leg: -0.08 }
          : e.type === 'chief'
            ? { armR: -2.28, elbowR: -0.72, armL: -0.72, elbowL: -0.52, yaw: 0.2, upperX: 0.02, leg: -0.2 }
            : e.type === 'boss'
              ? { armR: -1.75, elbowR: -0.82, armL: -1.12, elbowL: -0.68, yaw: 0.36, upperX: 0.16, leg: -0.26 }
              : { armR: -2.05, elbowR: -0.9, armL: -0.55, elbowL: -0.58, yaw: 0.3, upperX: 0.08, leg: -0.16 };
        r.armR.rotation.x = lerp(r.armR.rotation.x, windup.armR, 0.2);
        r.elbowR.rotation.x = lerp(r.elbowR.rotation.x, windup.elbowR, 0.2);
        r.armL.rotation.x = lerp(r.armL.rotation.x, windup.armL, 0.16);
        r.elbowL.rotation.x = lerp(r.elbowL.rotation.x, windup.elbowL, 0.16);
        r.upper.rotation.y = lerp(r.upper.rotation.y, windup.yaw, 0.18);
        r.upper.rotation.x = lerp(r.upper.rotation.x, windup.upperX, 0.16);
        r.legR.rotation.x = lerp(r.legR.rotation.x, windup.leg, 0.16);
        if (e.stateT <= 0) {
          e.state = 'strike'; e.stateT = 0.18;
          const strike = e.type === 'scammer'
            ? { armR: 1.05, elbowR: -0.12, yaw: -0.5, upperX: 0.3 }
            : e.type === 'drunk'
            ? { armR: 0.42, elbowR: -0.72, yaw: -0.18, upperX: 0.22 }
            : e.type === 'chief'
              ? { armR: 0.72, elbowR: -0.18, yaw: -0.28, upperX: 0.04 }
              : e.type === 'boss'
                ? { armR: 0.55, elbowR: -0.38, yaw: -0.55, upperX: 0.28 }
                : { armR: 0.9, elbowR: -0.25, yaw: -0.4, upperX: 0.08 };
          r.armR.rotation.x = strike.armR;
          r.elbowR.rotation.x = strike.elbowR;
          r.upper.rotation.y = strike.yaw;
          r.upper.rotation.x = strike.upperX;
          const d2 = player.pos.clone().sub(e.pos); d2.y = 0;
          if (d2.length() < e.def.attackRange + 0.5 && Math.abs(angleDiff(e.yaw, Math.atan2(d2.x, d2.z))) < 0.9) {
            hurtPlayer(e.def.dmg, d2.normalize(), soundPanAt(e.pos));
          }
          AudioSys.noise(0.08, 0.1, 500, 1, soundPanAt(e.pos));
        }
        break;
      }
      case 'strike': {
        r.armR.rotation.x = lerp(r.armR.rotation.x, 0.1, 0.25);
        r.elbowR.rotation.x = lerp(r.elbowR.rotation.x, -0.22, 0.2);
        r.armL.rotation.x = lerp(r.armL.rotation.x, -0.35, 0.18);
        r.upper.rotation.y = lerp(r.upper.rotation.y, 0, 0.2);
        if (e.stateT <= 0) { e.state = 'walk'; e.cdT = e.def.cd; }
        break;
      }
      case 'stagger': {
        animateEnemyStagger(r, e.type, e.hitSide || 1, game.time);
        if (e.stateT <= 0) { e.state = 'walk'; r.upper.rotation.x = 0; }
        break;
      }
      case 'block': {
        animateEnemyBlock(r, game.time);
        if (e.stateT <= 0) { e.state = 'walk'; r.upper.rotation.x = 0; }
        break;
      }
      case 'down': {
        r.pose.rotation.x = lerp(r.pose.rotation.x, -1.16, 0.24);
        r.armR.rotation.x = lerp(r.armR.rotation.x, -1.0, 0.18);
        r.armL.rotation.x = lerp(r.armL.rotation.x, -0.72, 0.18);
        r.legL.rotation.x = lerp(r.legL.rotation.x, 0.34, 0.16);
        r.legR.rotation.x = lerp(r.legR.rotation.x, -0.22, 0.16);
        r.kneeL.rotation.x = lerp(r.kneeL.rotation.x, -0.52, 0.16);
        r.kneeR.rotation.x = lerp(r.kneeR.rotation.x, -0.22, 0.16);
        r.root.position.y = lerp(r.root.position.y, 0.02, 0.18);
        if (e.stateT <= 0) { e.state = 'getup'; e.stateT = 0.62; }
        break;
      }
      case 'getup': {
        const rise = 1 - clamp(e.stateT / 0.62, 0, 1);
        const ease = rise * rise * (3 - 2 * rise);
        r.pose.rotation.x = lerp(r.pose.rotation.x, 0, 0.12 + ease * 0.2);
        r.armR.rotation.x = lerp(r.armR.rotation.x, -0.22, 0.1 + ease * 0.12);
        r.armL.rotation.x = lerp(r.armL.rotation.x, -0.18, 0.1 + ease * 0.12);
        r.elbowR.rotation.x = lerp(r.elbowR.rotation.x, -0.22, 0.14);
        r.elbowL.rotation.x = lerp(r.elbowL.rotation.x, -0.22, 0.14);
        r.legL.rotation.x = lerp(r.legL.rotation.x, 0, 0.12 + ease * 0.1);
        r.legR.rotation.x = lerp(r.legR.rotation.x, 0, 0.12 + ease * 0.1);
        r.kneeL.rotation.x = lerp(r.kneeL.rotation.x, -0.08, 0.14);
        r.kneeR.rotation.x = lerp(r.kneeR.rotation.x, -0.08, 0.14);
        r.root.position.y = lerp(r.root.position.y, 0, 0.18);
        if (e.stateT <= 0) { e.state = 'stagger'; e.stateT = 0.35; r.pose.rotation.x = 0; }
        break;
      }
      case 'chargeTele': {
        const blink = Math.sin(game.time * 30) > 0 ? 0xaa2222 : 0x330000;
        for (const m of r.mats) m.emissive.setHex(blink);
        r.upper.rotation.x = lerp(r.upper.rotation.x, 0.25, 0.25);
        animIdle(r, 0);
        e.yaw = Math.atan2(e.chargeDir.x, e.chargeDir.z);
        if (e.stateT <= 0) { e.state = 'charge'; e.stateT = 0.8; }
        break;
      }
      case 'charge': {
        e.pos.addScaledVector(e.chargeDir, 10.5 * dt);
        e.walkPhase += dt * 14;
         animateEnemyWalk(r, e.walkPhase, e.type, 1.3, animWalk);
        r.upper.rotation.x = 0.3;
        const d2 = player.pos.clone().sub(e.pos); d2.y = 0;
        if (d2.length() < e.radius + 0.6) {
          hurtPlayer(30, d2.normalize(), soundPanAt(e.pos));
          e.state = 'chargeRest'; e.stateT = 1.1;
          shake(2.5);
        }
        if (e.stateT <= 0) { e.state = 'chargeRest'; e.stateT = 0.9; }
        break;
      }
      case 'chargeRest': {
        r.upper.rotation.x = lerp(r.upper.rotation.x, 0, 0.2);
        animIdle(r, performance.now() / 1000);
        if (e.stateT <= 0) { e.state = 'walk'; e.chargeCd = rand(5.5, 7.5); }
        break;
      }
    }

    if (r.modelActions) {
      const motion = e.state === 'walk' ? 'Walk' : e.state === 'charge' ? 'Run' : null;
      setNurseMotion(r, motion);
    }

    // 敌人间分离
    for (const o of enemies) {
      if (o === e || o.dead) continue;
      const d = e.pos.clone().sub(o.pos); d.y = 0;
      const dd = d.length();
      const minD = e.radius + o.radius + 0.15;
      if (dd < minD && dd > 0.001) e.pos.addScaledVector(d.normalize(), (minD - dd) * dt * 4);
    }
    blockRoomWallCrossing(e.pos, moveFrom, e.pos);
    {
      const [tx, tz] = trimAt(e.pos.x, e.pos.z, 0.55);
      e.pos.x = tx; e.pos.z = tz;
    }
    const dxs = e.pos.x - STATION.cx, dzs = e.pos.z - STATION.cz;
    const rs = Math.hypot(dxs, dzs);
    if (rs < STATION.r + STATION.pad && e.pos.x < -3.0 && Math.abs(e.pos.z - STATION.cz) < STATION.r * 0.92) {
      const k = (STATION.r + STATION.pad) / Math.max(rs, 0.001);
      e.pos.x = STATION.cx + dxs * k;
      e.pos.z = STATION.cz + dzs * k;
    }

    r.root.position.x = e.pos.x;
    r.root.position.z = e.pos.z;
    r.root.rotation.y = e.yaw;
  }
}

function nearestEnemy(maxDist) {
  let best = null, bd = maxDist;
  for (const e of enemies) {
    if (e.dead) continue;
    const d = e.pos.distanceTo(player.pos);
    if (d < bd) { bd = d; best = e; }
  }
  return best;
}

/* ---------------- 任务系统：实习护士的一天 ---------------- */
// 全病区地标坐标（均落在十字可行走区内）


function setEmergencyLights(on) {
  emergencyLight.intensity = on ? 55 : 0;
  corridorLight2.intensity = on ? 10 : 42;
  hemi.intensity = on ? 0.42 : 0.78;
  dirLight.intensity = on ? 0.5 : 1.22;
  hemi.color.setHex(on ? 0xff9a8a : 0xf2f7ff);
  dirLight.color.setHex(on ? 0xff8866 : 0xfff6e8);
  scene.background.setHex(on ? 0x2a1512 : 0xcfd8d6);
  scene.fog.color.setHex(on ? 0x2a1512 : 0xcfd8d6);
  scene.fog.near = on ? 10 : 26;
  scene.fog.far = on ? 48 : 78;
  if (atmosphere) atmosphere.setEmergency(on);
  for (const f of lightFixtures) {
    f.material = f.material.clone();
    f.material.emissive.setHex(on ? 0xff2211 : 0xfffbee);
    f.material.emissiveIntensity = on ? 1.3 : 1.55;
    f.material.color.setHex(on ? 0x552222 : 0xffffff);
  }
}

// 战斗任务：在可行走区内、距玩家适中的位置生成闹事者
function taskSpawnPoint() {
  const cands = [
    new THREE.Vector3(rand(-2.6, 2.6), 0, rand(16, 30)),
    new THREE.Vector3(rand(-2.6, 2.6), 0, rand(-30, -16)),
    new THREE.Vector3(rand(-25, -12), 0, CROSS_Z + rand(-2, 2)),
    new THREE.Vector3(rand(12, 25), 0, CROSS_Z + rand(-2, 2)),
    new THREE.Vector3(rand(-2.6, 2.6), 0, rand(-6, 6)),
  ];
  let best = null, bd = -1;
  for (const c of cands) {
    const d = c.distanceTo(player.pos);
    if (d > 8 && d < 26 && d > bd) { bd = d; best = c; }
  }
  return best ? best.clone().add(new THREE.Vector3(rand(-0.5, 0.5), 0, rand(-0.5, 0.5))) : new THREE.Vector3(0, 0, 20);
}

const taskMgr = {
  idx: -1, phase: 'idle',   // idle / goto / interact / fight / rest / choice
  progress: 0, spawnQueue: [], spawnT: 0, restT: 0, nextTask: null, completed: new Set(),
  // D1：本局轮换
  shift: null, focusTaskId: null, focusDone: false,
};
let shiftFocusPool = [];
function refreshShiftUI() {
  // 开始界面显示当前轮换班次与上次称号（D1）
  const el = $('shiftInfo');
  if (!el) return;
  const info = nextShiftInfo(record.wins || 0);
  const last = record.lastTitle || '';
  el.textContent = `本班：${info.current.label} · ${info.current.desc}` +
    (info.next ? ` · 再胜 ${info.need} 局解锁「${info.next.label}」` : ' · 已解锁全部班次') +
    (last ? ` · 上局称号：${last}` : '');
}

function taskNextOptions(index) {
  return nextTaskIndices(TASKS, index, taskMgr.completed);
}

function openTaskRouteChoice(options) {
  storyChoiceOpen = true;
  taskChoiceOptions = options;
  choiceDef = null;
  taskMgr.phase = 'choice';
  game.state = 'choice';
  if (!choiceUI.root) buildChoiceUI();
  choiceUI.title.textContent = '先处理哪项工作？';
  choiceUI.body.textContent = '两件事都要完成。根据病区情况，选择现在先处理的一件。';
  choiceUI.list.innerHTML = '';
  options.forEach((index, i) => {
    const task = TASKS[index];
    const btn = document.createElement('button');
    btn.className = 'scBtn';
    btn.innerHTML = `<span class="scKey">${i + 1}</span><span class="scLabel"></span>`;
    btn.querySelector('.scLabel').textContent = `${task.icon} ${task.title} · ${task.act || '处理突发事件'}`;
    btn.onclick = () => chooseStoryOption(i);
    choiceUI.list.appendChild(btn);
  });
  choiceUI.root.classList.add('show');
  if (!isTouch) document.exitPointerLock && document.exitPointerLock();
  AudioSys.ding(620);
}

function taskTarget() {
  const t = TASKS[taskMgr.idx];
  if (!t) return null;
  if (t.type === 'combat') {
    // 战斗中目标为最近的闹事者
    return nearestEnemy(999);
  }
  return t.target ? new THREE.Vector3(t.target.x, 0, t.target.z) : null;
}

function startTask(i) {
  if (i == null || !TASKS[i]) return;
  taskMgr.idx = i;
  taskMgr.phase = 'story';
  taskMgr.progress = 0;
  taskMgr.spawnQueue = [];
  taskMgr.nextTask = null;
  const t = TASKS[i];
  const isBoss = t.type === 'combat' && t.boss;
  const isFocus = taskMgr.focusTaskId && t.id === taskMgr.focusTaskId;
  showBanner(`任务 ${taskMgr.completed.size + 1}/${TASKS.length}${isFocus ? ' · ★本局重点' : ''}`, `${t.icon} ${t.title}`, 2100);
  if (isBoss) { setEmergencyLights(true); AudioSys.alarmStart(); AudioSys.roar(); }
  showStory(t.pre, () => {
    if (t.type === 'combat') {
      taskMgr.phase = 'fight';
      taskMgr.spawnQueue = t.spawn.slice();
      taskMgr.spawnT = 0.9;
    } else {
      taskMgr.phase = 'interact';
      taskMgr.progress = 0;
    }
  });
}

function completeTask() {
  const completedIndex = taskMgr.idx;
  const t = TASKS[completedIndex];
  if (!t || taskMgr.completed.has(completedIndex)) return;
  taskMgr.completed.add(completedIndex);
  if (taskMgr.focusTaskId && t.id === taskMgr.focusTaskId) taskMgr.focusDone = true;
  if (t.type === 'interact') game.score += t.score;
  if (t.type === 'combat' && t.boss) { setEmergencyLights(false); AudioSys.alarmStop(); }
  player.hp = Math.min(player.maxHp, player.hp + 22);
  AudioSys.ding(760);
  const go = () => {
    const options = taskNextOptions(completedIndex);
    if (!options.length) victory();
    else if (options.length > 1) openTaskRouteChoice(options);
    else {
      taskMgr.phase = 'rest';
      taskMgr.restT = 1.6;
      taskMgr.nextTask = options[0];
      showBanner('任务完成！', `生命 +22 · 下一项：${TASKS[options[0]].title}`, 1800);
    }
  };
  if (t.post && t.post.length) showStory(t.post, go); else go();
}

function updateTasks(dt) {
  const t = TASKS[taskMgr.idx];
  if (!t) return;
  const alive = enemies.filter(e => !e.dead).length;
  switch (taskMgr.phase) {
    case 'fight':
      taskMgr.spawnT -= dt;
      if (taskMgr.spawnT <= 0 && taskMgr.spawnQueue.length) {
        const type = taskMgr.spawnQueue.shift();
        spawnEnemy(type, taskSpawnPoint());
        taskMgr.spawnT = 0.8;
      }
      if (!taskMgr.spawnQueue.length && alive === 0) completeTask();
      break;
    case 'interact': {
      const tp = new THREE.Vector3(t.target.x, 0, t.target.z);
      const dist = player.pos.distanceTo(tp);
      if (dist <= 2.6) {
        const holding = !!keys.KeyE || !!(isTouch && touchInput.act);
        if (holding && player.state === 'normal') {
          taskMgr.progress = Math.min(t.duration, taskMgr.progress + dt);
          if (taskMgr.progress >= t.duration) { taskMgr.phase = 'done'; completeTask(); }
        } else {
          taskMgr.progress = Math.max(0, taskMgr.progress - dt * 1.4);
        }
      } else {
        taskMgr.progress = Math.max(0, taskMgr.progress - dt * 2);
      }
      break;
    }
    case 'rest':
      taskMgr.restT -= dt;
      if (taskMgr.restT <= 0) startTask(taskMgr.nextTask);
      break;
  }
}

/* ---------------- 任务 HUD ---------------- */
const TH = {
  icon: $('taskIcon'), title: $('taskTitle'), sub: $('taskSub'),
  navBox: $('navBox'), navArrow: $('navArrow'), navText: $('navText'),
  actBox: $('actBox'), actHint: $('actHint'), actBar: $('actBar'),
};
/* ---------------- B1：限时清场挑战（自由活动按 C 触发） ---------------- */
const challenge = createChallenge();
function tryStartChallenge() {
  if (game.state !== 'playing') return false;
  if (game.mode !== 'sandbox') {
    showBark({ name: '值班提示' }, '限时清场只在「自由活动」开放。');
    return false;
  }
  if (challenge.active) {
    showBark({ name: '限时清场' }, `进行中：${challenge.killed}/${challenge.def.pool.length} · 剩余 ${Math.ceil(challenge.timeLeft)} 秒`);
    return false;
  }
  const active = enemies.filter(e => !e.dead).length;
  if (active >= 8) {
    showBark({ name: '值班广播' }, '走廊里已经够热闹了，先处理一下眼前的状况吧。');
    return false;
  }
  const def = nextChallengeDef(challenge);
  const poolIds = challengePoolFor(def, taskMgr.shift ? taskMgr.shift.id : 'normal');
  if (!startChallenge(challenge, def, poolIds)) return false;
  showBanner('限时清场 · ' + def.title, def.desc + ' · 奖励 +' + def.reward + ' 分', 2200);
  AudioSys.ding(520);
  return true;
}
function updateChallengeTick(dt) {
  if (!challenge.active) return;
  const r = updateChallenge(challenge, dt);
  if (r.spawn) spawnEnemy(r.spawn, taskSpawnPoint());
  if (r.ended === 'win') {
    const def = challenge.def;
    game.score += def.reward;
    game.challengeWon = true;
    addRage(def.rage || 0);
    record = recordChallenge(record, game.score);
    saveRecord(saveStore, record);
    showBanner('清场完成！', `+${def.reward} 分 · 怒气 +${def.rage}`, 1800);
    centerPopup(`限时清场完成 +${def.reward}`, 'gold', 1400);
    AudioSys.ding(880);
  } else if (r.ended === 'fail') {
    showBanner('清场失败', '时间到了，还有闹事者没处理完', 1800);
    AudioSys.empty && AudioSys.empty();
  }
}

function updateTaskHUD() {
  if (!TH.title) return;
  const t = TASKS[taskMgr.idx];
  if (!t) {
    if (challenge.active && game.mode === 'sandbox') {
      TH.icon.textContent = '⏱';
      TH.title.textContent = `限时清场 · ${challenge.killed}/${challenge.def.pool.length}`;
      TH.sub.textContent = `剩余 ${Math.ceil(challenge.timeLeft)} 秒 · ${challenge.def.desc}`;
      TH.navBox.style.display = 'none'; TH.actBox.style.display = 'none';
      return;
    }
    TH.icon.textContent = '✦';
    TH.title.textContent = game.mode === 'sandbox' ? '自由活动' : '准备接班';
    TH.sub.textContent = game.mode === 'sandbox'
      ? (isTouch ? '外圈奔跑 · 情境键互动/拾取/使用 · 按住护理 · 长按丢下/触发突发' : '自由探索病区 · 交谈：F / 触发突发事件：T · 拾取：G')
      : '前往目标地点';
    TH.navBox.style.display = 'none'; TH.actBox.style.display = 'none';
    return;
  }
  TH.icon.textContent = t.icon || '📋';
  const isFocusTask = taskMgr.focusTaskId && t.id === taskMgr.focusTaskId;
  TH.title.textContent = `${taskMgr.completed.size + 1}/${TASKS.length}${isFocusTask ? ' ★' : ''} · ${t.title}`;
  const isTouchAct = isTouch && touchInput.act;

  if (taskMgr.phase === 'interact' && t.type === 'interact') {
    const tp = new THREE.Vector3(t.target.x, 0, t.target.z);
    const d = player.pos.distanceTo(tp);
    if (d <= 2.6) {
      TH.sub.textContent = '已到达 · 进行护理操作';
      TH.navBox.style.display = 'none';
      TH.actBox.style.display = 'block';
      const holding = keys.KeyE || isTouchAct;
      TH.actHint.innerHTML = holding ? '操作进行中…' : (isTouch ? '按住 <b>🩺 互动</b> 进行操作' : '按住 <b>E</b> 进行操作');
      TH.actBar.style.width = Math.min(100, taskMgr.progress / t.duration * 100) + '%';
    } else {
      TH.sub.textContent = `${t.act} · 距离 ${Math.round(d)} m`;
      TH.actBox.style.display = 'none';
      TH.navBox.style.display = 'flex';
      const ang = Math.atan2(tp.x - player.pos.x, tp.z - player.pos.z);
      // 屏幕正前方 = 相机朝向 camYaw；➤ 默认朝右，需 -90° 校正为朝上
      const rel = angleDiff(ang, camYaw); // = camYaw - ang，归一化到 (-π, π]
      TH.navArrow.style.transform = `rotate(${rel * 180 / Math.PI - 90}deg)`;
      TH.navText.textContent = `目标 ${Math.round(d)} m`;
    }
  } else if (taskMgr.phase === 'fight' && t.type === 'combat') {
    const left = enemies.filter(e => !e.dead).length + taskMgr.spawnQueue.length;
    TH.sub.textContent = `处理突发事件 · 剩余 ${left} 人`;
    TH.navBox.style.display = 'none';
    TH.actBox.style.display = 'none';
  } else if (taskMgr.phase === 'rest') {
    TH.sub.textContent = '任务完成 · 准备下一项';
    TH.navBox.style.display = 'none';
    TH.actBox.style.display = 'none';
  } else {
    TH.sub.textContent = t.act || t.title;
    TH.navBox.style.display = 'none';
    TH.actBox.style.display = 'none';
  }
}

/* ---------------- 小地图 ---------------- */
const mmCtx = ui.minimap.getContext('2d');
// 小地图坐标：X 范围 [-CROSS_HALF_L, CROSS_HALF_L]，Z 范围 [-CORRIDOR_HALF_L, CORRIDOR_HALF_L]
const MM_XMAX = CROSS_HALF_L + 2, MM_ZMAX = CORRIDOR_HALF_L + 2;
function drawMinimap() {
  const W = ui.minimap.width, H = ui.minimap.height;
  const sx = W / (MM_XMAX * 2), sz = H / (MM_ZMAX * 2);
  const mx = x => (x + MM_XMAX) * sx;
  const mz = z => (z + MM_ZMAX) * sz;
  mmCtx.clearRect(0, 0, W, H);
  mmCtx.fillStyle = 'rgba(10,16,12,0.82)';
  mmCtx.fillRect(0, 0, W, H);
  // 主脊柱与三条科室横廊
  mmCtx.fillStyle = 'rgba(112,150,132,0.55)';
  mmCtx.fillRect(mx(-CORRIDOR_HALF_W), mz(-CORRIDOR_HALF_L), CORRIDOR_HALF_W * 2 * sx, CORRIDOR_HALF_L * 2 * sz);
  for (const corridor of CROSS_CORRIDORS) mmCtx.fillRect(mx(-corridor.halfLength), mz(corridor.z - corridor.halfWidth), corridor.halfLength * 2 * sx, corridor.halfWidth * 2 * sz);
  mmCtx.fillStyle = 'rgba(187,205,191,0.72)';
  for (const r of ROOMS) mmCtx.fillRect(mx(r.x0), mz(r.z0), (r.x1 - r.x0) * sx, (r.z1 - r.z0) * sz);
  // 地标
  const marks = [
    ['station', STATION.cx, STATION.cz, '#4aa0a8'],
    ['401', PLACES.ward401.x, PLACES.ward401.z, '#e88ab0'],
    ['403', PLACES.ward403.x, PLACES.ward403.z, '#e88ab0'],
    ['Ⓟ', PLACES.pharmacy.x, PLACES.pharmacy.z, '#ffcf5e'],
    ['✚', PLACES.rescue.x, PLACES.rescue.z, '#ff6a5e'],
  ];
  mmCtx.font = '9px sans-serif';
  for (const [lbl, x, z, col] of marks) {
    mmCtx.fillStyle = col;
    mmCtx.beginPath(); mmCtx.arc(mx(x), mz(z), 2.6, 0, TAU); mmCtx.fill();
  }
  // 任务目标点（脉冲圈）
  const tp = taskTarget();
  if (tp) {
    const pulse = 3.5 + Math.sin(performance.now() / 220) * 1.6;
    mmCtx.strokeStyle = '#ffef8e'; mmCtx.lineWidth = 1.6;
    mmCtx.beginPath(); mmCtx.arc(mx(tp.x), mz(tp.z), Math.max(3, pulse), 0, TAU); mmCtx.stroke();
    mmCtx.fillStyle = '#ffef8e';
    mmCtx.beginPath(); mmCtx.arc(mx(tp.x), mz(tp.z), 2.2, 0, TAU); mmCtx.fill();
  }
  // 可推设备：推车（金黄）与理疗仪（青蓝）两种颜色，位置跟着设备走；带白边圈，图例在下方
  for (const p of pushables.props) {
    if (p.removed) continue;
    const px = mx(p.pos.x), pz = mz(p.pos.z);
    const moving = Math.hypot(p.vel.x, p.vel.z) > 0.15;
    mmCtx.fillStyle = pushableMarkColor(p.kind);
    mmCtx.save();
    mmCtx.translate(px, pz);
    if (moving) mmCtx.rotate(Math.atan2(p.vel.x, -p.vel.z));
    mmCtx.fillRect(-2.4, -3, 4.8, 6); // 设备轮廓：竖长方块
    if (moving) { mmCtx.beginPath(); mmCtx.moveTo(0, -5); mmCtx.lineTo(2.6, -2); mmCtx.lineTo(-2.6, -2); mmCtx.closePath(); mmCtx.fill(); }
    mmCtx.restore();
    mmCtx.strokeStyle = 'rgba(255,255,255,0.85)'; mmCtx.lineWidth = 1;
    mmCtx.beginPath(); mmCtx.arc(px, pz, 4.6, 0, TAU); mmCtx.stroke();
  }
  // 敌人
  for (const e of enemies) {
    if (e.dead) continue;
    mmCtx.fillStyle = e.def.boss ? '#ffdf4f' : e.type === 'chief' ? '#ff8844' : '#ff4f4f';
    mmCtx.beginPath();
    mmCtx.arc(mx(e.pos.x), mz(e.pos.z), e.def.boss ? 5 : 3.4, 0, TAU);
    mmCtx.fill();
  }
  mmCtx.fillStyle = '#77e0bd';
  for (const npc of ambientNpcs) {
    if (npc.downT > 0) continue;
    mmCtx.beginPath(); mmCtx.arc(mx(npc.pos.x), mz(npc.pos.z), 2.2, 0, TAU); mmCtx.fill();
  }
  // 玩家朝向三角
  const f = playerForward();
  mmCtx.fillStyle = '#4fd8ff';
  mmCtx.save();
  mmCtx.translate(mx(player.pos.x), mz(player.pos.z));
  mmCtx.rotate(Math.atan2(f.x, -f.z));
  mmCtx.beginPath();
  mmCtx.moveTo(0, -6); mmCtx.lineTo(4, 5); mmCtx.lineTo(-4, 5);
  mmCtx.closePath(); mmCtx.fill();
  mmCtx.restore();
  mmCtx.strokeStyle = 'rgba(255,255,255,0.35)';
  mmCtx.strokeRect(0.5, 0.5, W - 1, H - 1);
}

/* ---------------- 相机 ---------------- */
let shakeT = 0;
const camKick = new THREE.Vector3();
function shake(v) { shakeT = Math.min(2.4, shakeT + v); }
// 命中方向的反作用：相机沿反方向轻推一下，随后回弹
function kickCam(dir, amt) {
  camKick.x -= dir.x * amt;
  camKick.z -= dir.z * amt;
  camKick.y -= amt * 0.35;
}

function updateCamera(dt) {
  const dist = 4.6;
  // 将 camYaw 归一化到 [-π, π)，避免长时间游玩后角度累加过大造成精度下降/视角反转
  camYaw = ((camYaw + Math.PI) % TAU + TAU) % TAU - Math.PI;
  const F = new THREE.Vector3(Math.sin(camYaw), 0, Math.cos(camYaw));
  // 连续相机避障：沿「玩家 → 相机后方」射线步进，取仍在走廊内的最远相机距离。
  // 原先对相机目标做 trimAt「最近投影」，在十字病区的凹角墙区会在主/横走廊之间
  // 二选一跳变，导致相机瞬间绕到玩家另一侧（看起来人物旋转180°）并伴随视角抖动。
  const camPad = 0.35, minCam = 1.1, stepLen = 0.18;
  let want = dist;
  while (want > minCam && !insideWalkable(player.pos.x - F.x * want, player.pos.z - F.z * want, camPad)) want -= stepLen;
  want = Math.max(minCam, want);
  if (typeof updateCamera.smoothDist !== 'number') updateCamera.smoothDist = dist;
  updateCamera.smoothDist = lerp(updateCamera.smoothDist, want, Math.min(1, dt * 10));
  const cd = updateCamera.smoothDist;
  // 遮挡越严重（相机被拉得越近），越抬高相机并下移视点，形成俯视，避免贴墙只见一片墙
  const occl = clamp(1 - cd / dist, 0, 1);
  const camH = 2.0 + camPitch * 2.4 + occl * 0.95;
  const target = new THREE.Vector3(
    player.pos.x - F.x * cd,
    camH,
    player.pos.z - F.z * cd
  );
  camera.position.lerp(target, Math.min(1, dt * 9));
  shakeT = Math.max(0, shakeT - dt * 3.2);
  if (shakeT > 0) {
    camera.position.x += rand(-1, 1) * shakeT * 0.05;
    camera.position.y += rand(-1, 1) * shakeT * 0.04;
  }
  if (camKick.lengthSq() > 0.000001) {
    camera.position.add(camKick);
    camKick.multiplyScalar(Math.max(0, 1 - dt * 7));
    if (camKick.lengthSq() < 0.000001) camKick.set(0, 0, 0);
  }
  // 相机被拉近时同步缩小前视偏移、下移视点，保证角色始终在画面中
  const lookY = 1.35 - camPitch * 0.8 - occl * 0.9;
  const lookTarget = player.pos.clone().add(new THREE.Vector3(0, lookY, 0)).addScaledVector(F, 0.6 * (cd / dist));
  // 平滑视点：滑动视角时画面平滑旋转，不再瞬时反转；重开游戏时重置该状态
  if (!updateCamera.smoothLook) updateCamera.smoothLook = lookTarget.clone();
  updateCamera.smoothLook.lerp(lookTarget, Math.min(1, dt * 16));
  camera.lookAt(updateCamera.smoothLook);
  // 阴影相机跟随玩家（保证近处影子清晰锐利）
  dirLight.position.set(player.pos.x + 10, 16, player.pos.z + 8);
  dirLight.target.position.set(player.pos.x, 0, player.pos.z);
  // FOV 冲击
  if (game.fovKick > 0.01) {
    game.fovKick = Math.max(0, game.fovKick - dt * 26);
    camera.fov = 62 + game.fovKick;
    camera.updateProjectionMatrix();
  } else if (camera.fov !== 62) {
    camera.fov = 62;
    camera.updateProjectionMatrix();
  }
}

/* B3 自动画质降级：3 秒窗口测帧率，分两级降。
 * 1 级（<30fps）：关后处理特效 + 降像素比到 1 + 关阴影（先省最贵的两样）。
 * 2 级（仍 <22fps）：再关环境反射并压低像素比到 0.75。降级只在窗口结束时判定。
 * 切后台暂停计时（visibilitychange 时重置窗口），避免回来第一帧误降。 */
const perf = { frames: 0, t: 0, level: 0, degraded: false, fps: 0 };
let _perfPixelRatio = renderer.getPixelRatio();
function applyPerfLevel(level) {
  perf.level = level;
  perf.degraded = level > 0;
  if (level >= 1) {
    if (postfx) postfx.degrade();
    dirLight.castShadow = false;
    renderer.shadowMap.enabled = false;
    hemi.intensity = 0.95;
    // 再省灯光：关掉辅助点光（整盏灯从着色里去掉）
    for (const fl of fillLights) fl.visible = false;
    corridorLight2.visible = false;
    renderer.setPixelRatio(Math.min(_perfPixelRatio, 1));
    if (postfx) postfx.setSize(window.innerWidth, window.innerHeight);
    scene.traverse(o => { if (o.isMesh && o.material) o.material.needsUpdate = true; });
  }
  if (level >= 2) {
    scene.environment = null;
    renderer.setPixelRatio(0.85);
    if (postfx) postfx.setSize(window.innerWidth, window.innerHeight);
  }
}
function updatePerf(rawDt) {
  if (perf.level >= 2) return;
  perf.frames++;
  perf.t += rawDt;
  if (perf.t >= 3) {
    const fps = perf.frames / perf.t;
    perf.fps = Math.round(fps);
    if (perf.level === 0 && fps < 30) applyPerfLevel(1);
    else if (perf.level === 1 && fps < 22) applyPerfLevel(2);
    perf.frames = 0; perf.t = 0;
  }
}
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { perf.frames = 0; perf.t = 0; }
});

/* ---------------- 游戏状态 ---------------- */
const game = { state: 'menu', mode: 'story', score: 0, time: 0, hitStop: 0, result: null, fovKick: 0, crosses: 0, challengeWon: false };
/* ---------------- B1：轻量本地存档（只存最佳记录，开始界面可一键清除） ---------------- */
const saveStore = (() => { try { return window.localStorage; } catch (e) { return null; } })();
let record = loadRecord(saveStore);
function refreshSaveRecord() {
  const el = $('saveRecord');
  if (el) el.textContent = formatRecord(record);
  refreshShiftUI();
}
function focusTaskLine(summary, foc) {
  if (!summary.focusTaskId) return '';
  const t = TASKS.find(q => q.id === summary.focusTaskId);
  const name = t ? t.title : summary.focusTaskId;
  return ` · 重点「${name}」${summary.focusDone ? '完成 +150' : (foc && foc.delta < 0 ? `未完成 ${foc.delta}` : '未完成')}`;
}
let sandboxIncidentT = 0;
const eventMgr = createEventManager();
function hitStop(t) { game.hitStop = Math.max(game.hitStop, t); }

function resetGame() {
  for (const e of enemies) {
    scene.remove(e.rig.root);
    e.label && e.label.remove();
  }
  enemies.length = 0;
  for (const npc of ambientNpcs) {
    scene.remove(npc.rig.root); npc.label.remove();
    npc.rig.modelMixer?.stopAllAction();
    nurseModelRigs.delete(npc.rig);
  }
  ambientNpcs.length = 0;
  pushables.reset();
  syncPushableMeshes();
  Object.assign(storyRt, createStoryRuntime());
  storyTimer = 16;
  pendingFollowUp = null;
  if (eventChoiceOpen) closeEventHandling();
  if (storyChoiceOpen) closeStoryChoice();
  for (const p of papers) { p.life = 0; p.mesh.visible = false; }
  for (const it of starPool) { it.life = 0; it.spr.visible = false; }
  for (const h of hearts) { scene.remove(h.spr); h.spr.material.dispose(); }
  hearts.length = 0;
  thrownItems.length = 0;
  for (const item of worldItems) {
    world.attach(item.mesh);
    item.mesh.position.copy(item.home);
    item.mesh.rotation.set(0, 0, 0); item.mesh.scale.setScalar(1); item.mesh.visible = true;
    item.x = item.home.x; item.y = item.home.y; item.z = item.home.z;
    item.taken = false; item.inFlight = false; item.charges = null;
    item.refillT = 0;
  }
  resetLoadout();
  game.crosses = 0;
  Object.assign(player, {
    hp: 100, rage: 0, stamina: 100, state: 'normal', attackStep: 0, attackQueued: false,
    combo: 0, maxCombo: 0, stunT: 0, invulnT: 0, attackT: 0, stepT: 0,
    attackBufferT: 0, dodgeT: 0, dodgeCd: 0, dodgeDir: null, dodgeReward: false, energyT: 0,
    equippedItem: null,
  });
  player.pos.set(0, 0, -2);
  player.yaw = camYaw;
  updateCamera.smoothDist = undefined;
  updateCamera.smoothLook = undefined;
  player.rig.extinguisher.visible = false;
  player.rig.root.rotation.x = 0;
  setNurseMotion(player.rig, 'Idle');
  camKick.set(0, 0, 0);
  game.score = 0; game.time = 0; game.hitStop = 0; game.fovKick = 0;
  game.challengeWon = false;
  Object.assign(challenge, createChallenge());
  sandboxIncidentT = 0;
  Object.assign(eventMgr, createEventManager());
  taskMgr.idx = -1; taskMgr.phase = 'idle'; taskMgr.progress = 0; taskMgr.spawnQueue = [];
  taskMgr.nextTask = null; taskMgr.completed.clear(); taskChoiceOptions = null;
  taskMgr.shift = shiftForWins(record.wins || 0);
  taskMgr.focusTaskId = pickFocusTask(TASKS.map(q => q.id), (record.wins || 0) + (record.runs || 0) + 1);
  taskMgr.focusDone = false;
  shiftFocusPool = TASKS.map(q => q.id);
  lastKillTime = -10;
  ui.rageHint.classList.remove('show');
  updateItemControls(); updateGearHUD();
  ui.vignette.style.opacity = 0;
  updateCrossHUD();
  setEmergencyLights(false);
  AudioSys.alarmStop(); AudioSys.sprayStop();
}

function startGame(mode = 'story') {
  resetGame();
  game.mode = mode;
  spawnAmbientNPCs();
  game.state = 'playing';
  document.body.classList.add('playing');
  ui.overlay.style.display = 'none';
  if (isTouch) tryLockLandscape();
  else canvas.requestPointerLock && canvas.requestPointerLock();
  const shift = taskMgr.shift || shiftForWins(record.wins || 0);
  const focusT = TASKS.find(q => q.id === taskMgr.focusTaskId);
  const shiftLine = `【${shift.label}】${shift.desc}` + (focusT ? ` ★本局重点：${focusT.title}` : '');
  if (mode === 'sandbox') showBanner('自由活动 · ' + shift.label, shiftLine, 3200);
  else showStory(STORY.opening, () => { showBanner('本班轮换', shiftLine, 2400); startTask(0); });
}

/* 手机全屏并尝试锁定横屏 */
async function tryLockLandscape() {
  try {
    if (document.documentElement.requestFullscreen) await document.documentElement.requestFullscreen();
  } catch (e) {}
  try {
    if (screen.orientation && screen.orientation.lock) await screen.orientation.lock('landscape');
  } catch (e) {}
}

function victory() {
  game.state = 'victory';
  AudioSys.alarmStop(); AudioSys.sprayStop();
  setEmergencyLights(false);
  const comboBonus = player.maxCombo >= 8 ? 200 : 0;
  if (comboBonus) game.score += comboBonus;
  const crosses = game.crosses | 0;
  showBanner('全部完成', '平安交班', 3200);
  setTimeout(() => showStory(STORY.victory, () => showResult(true, crosses, comboBonus)), 2000);
}

function defeat() {
  game.state = 'defeat';
  AudioSys.alarmStop(); AudioSys.sprayStop();
  setEmergencyLights(false);
  const crosses = game.crosses | 0;
  showBanner('护士累倒了…', '值班失败', 3000);
  setTimeout(() => showStory(STORY.defeat, () => showResult(false, crosses, 0)), 1800);
}

function showResult(win, crosses, comboBonus) {
  document.body.classList.remove('playing');
  const prevBestScore = record.bestScore; record = recordRun(record, { score: game.score, combo: player.maxCombo, win }); saveRecord(saveStore, record);
  // D1：重点任务结算 + 本局称号
  const summary = runSummary({
    win, score: game.score, combo: player.maxCombo,
    challenges: record.challenges || 0,
    handled: (eventMgr.stats && (eventMgr.stats.handled || 0)) || 0,
    crosses, tasks: taskMgr.completed.size,
    shiftId: taskMgr.shift ? taskMgr.shift.id : 'normal',
    focusTaskId: taskMgr.focusTaskId, focusDone: taskMgr.focusDone,
  });
  const foc = focusOutcome(summary, taskMgr.shift);
  if (foc.delta) game.score = Math.max(0, game.score + foc.delta);
  const title = titleForRun(summary);
  summary.titleId = title.id; summary.titleLabel = title.label;
  // 记录已在开头写入；此处补称号与重点调整后的最佳分并再存一次（不重复计局数）
  record.lastTitle = title.label;
  record.bestScore = Math.max(prevBestScore, game.score);
  saveRecord(saveStore, record);
  const rows = `
    <div class="statRow"><span>最终得分</span><b>${game.score}</b></div>
    <div class="statRow"><span>最佳记录</span><b>${record.bestScore} / 连击 ×${record.bestCombo} / 清场 ${record.challenges}</b></div>
    <div class="statRow"><span>最高连击</span><b>× ${player.maxCombo}${comboBonus ? '（+200）' : ''}</b></div>
    <div class="statRow"><span>完成护理任务</span><b>${taskMgr.completed.size} / ${TASKS.length}</b></div>
    <div class="statRow"><span>本班</span><b>${taskMgr.shift ? taskMgr.shift.label : '普通班'}${focusTaskLine(summary, foc)}</b></div>
    <div class="statRow"><span>本局称号</span><b>${title.label}</b></div>
    <div class="statRow"><span>累计救治红十字</span><b>✚ ${crosses}</b></div>`;
  ui.overlay.innerHTML = `
    <div class="panel">
      <div class="rtTitle ${win ? '' : 'lose'}">${win ? '任务结束' : '值班失败'}</div>
      <div class="rtSub">${win ? '实习护士的一天 · 平安交班' : '实习辛苦了，休息好再来'}</div>
      <div class="rtStars">${crosses > 5 ? `<span class="cross big on">✚</span><span class="crossNum">x${crosses}</span>` : Array.from({length: crosses}, () => `<span class="cross big on">✚</span>`).join('')}</div>
      ${rows}
      <button class="btn" id="btnRestart">${win ? '再实习一天' : '重新开始'}</button>
    </div>`;
  ui.overlay.style.display = 'flex';
  $('btnRestart').onclick = () => { AudioSys.init(); startGame(); };
}

function togglePause() {
  if (game.state === 'playing') {
    game.state = 'paused';
    document.body.classList.remove('playing');
    document.body.classList.add('paused');
    musicPaused = true;
    AudioSys.setMusicState(musicPaused ? 'off' : AudioSys.musicState);
    const pb = document.getElementById('btnPause');
    if (pb) pb.textContent = '▶ 继续';
    showBanner('已暂停', '按 P 或点击画面继续', 999999);
    document.exitPointerLock && document.exitPointerLock();
  } else if (game.state === 'paused') {
    game.state = 'playing';
    document.body.classList.remove('paused');
    document.body.classList.add('playing');
    musicPaused = false;
    const pb = document.getElementById('btnPause');
    if (pb) pb.textContent = '⏸ 暂停';
    ui.banner.classList.remove('show');
    canvas.requestPointerLock && canvas.requestPointerLock();
  }
}
canvas.addEventListener('click', () => {
  if (game.state === 'playing' && document.pointerLockElement !== canvas) {
    canvas.requestPointerLock && canvas.requestPointerLock();
  }
});

/* ---------------- 主循环 ---------------- */
const clock = new THREE.Clock();
let uiTick = 0;

function loop() {
  requestAnimationFrame(loop);
  let dt = Math.min(clock.getDelta(), 0.05);
  const rawDt = dt;

  if (game.state === 'playing') {
    if (game.hitStop > 0) { game.hitStop -= rawDt; dt = 0; }
    if (weaponWheelOpen) dt = 0;
    game.time += dt;
    sandboxIncidentT = Math.max(0, sandboxIncidentT - dt);
    updateWorldEvents(dt);
    updatePerf(rawDt);
    if (dt > 0) {
      updatePlayer(dt);
      updateEnemies(dt);
      updateThrownItems(dt);
      updateWorldItems(dt);
      updateLoadout(dt);
      updateAmbientNPCs(dt);
      updatePushables(dt);
      resolvePlayerAgainstProps();
      notePropRegion();
      updateStoryFlow(dt);
      updateTasks(dt);
      updateChallengeTick(dt);
      updateMusicDirector(dt);
      updateTaskHUD();
      updatePoints(spray, dt);
      updatePoints(puffs, dt);
      updatePoints(downPuffs, dt);
      updatePapers(dt);
      updateStarFx(dt);
      updateWeaponFx(dt);
      updateHearts(dt);
    }
    updateCamera(rawDt);

    ui.hpfill.style.width = (player.hp / player.maxHp * 100) + '%';
    ui.ragefill.style.width = player.rage + '%';
    ui.stafill.style.width = player.stamina + '%';
    ui.ragefill.classList.toggle('full', player.rage >= 100);
    updateTouchButtons();

    uiTick -= rawDt;
    if (uiTick <= 0) {
      uiTick = 0.05;
      drawMinimap();
      updateTouchButtons();
      updateGearHUD();
      for (const e of enemies) {
        if (!e.label) continue;
        if (e.dead) { e.label.style.display = 'none'; continue; }
        const v = e.pos.clone().add(new THREE.Vector3(0, 2.3 * e.def.scale, 0)).project(camera);
        if (v.z > 1) { e.label.style.display = 'none'; continue; }
        e.label.style.display = 'block';
        e.label.style.left = ((v.x * 0.5 + 0.5) * window.innerWidth) + 'px';
        e.label.style.top = ((-v.y * 0.5 + 0.5) * window.innerHeight) + 'px';
        e.barFill.style.width = Math.max(0, e.hp / e.maxHp * 100) + '%';
        e.barFill.classList.toggle('low', e.hp / e.maxHp < 0.35);
      }
      updateAmbientLabels();
    }
  } else if (game.state === 'story') {
    // 剧情对话：世界暂停，打字机推进
    storyTick(rawDt);
  } else if (game.state === 'choice') {
    // 短事件选择：世界暂停，只推进镜头
    updateCamera(rawDt);
    updatePoints(spray, rawDt); updatePoints(puffs, rawDt); updatePoints(downPuffs, rawDt);
  } else if (game.state === 'victory' || game.state === 'defeat') {
    camYaw += rawDt * 0.25;
    updateCamera(rawDt);
    updatePoints(spray, rawDt); updatePoints(puffs, rawDt); updatePoints(downPuffs, rawDt);
    updatePapers(rawDt); updateStarFx(rawDt);
    updateWeaponFx(rawDt);
    for (const e of enemies) {
      if (e.dead) { e.rig.koStars.rotation.y += rawDt * 5; }
      else animIdle(e.rig, performance.now() / 1000);
    }
    for (const npc of ambientNpcs) if (npc.downT <= 0) animIdle(npc.rig, performance.now() / 1000);
  } else if (game.state === 'menu') {
    const t = performance.now() / 1000;
    camera.position.set(Math.sin(t * 0.1) * 2, 2.1, -7 + Math.sin(t * 0.07) * 4);
    camera.lookAt(0, 1.35, 8);
  }

  const cur = parseFloat(ui.vignette.style.opacity || 0);
  if (cur > 0) ui.vignette.style.opacity = Math.max(0, cur - rawDt * 1.4);

  for (const rig of nurseModelRigs) rig.modelMixer.update(rawDt);
  if (atmosphere) atmosphere.update(rawDt, camera);

  if (postfx) {
    // 受击红边 / 警报红氛围 / 怒气色散，由后处理调色管线统一叠加
    postfx.setMood({
      hurt: Math.min(1, parseFloat(ui.vignette.style.opacity || 0) / 0.65),
      emergency: emergencyLight.intensity > 1 ? 1 : 0,
      rage: player.rage / 100,
      music: AudioSys.musicState === 'boss' ? 0.6 : AudioSys.musicState === 'combat' ? 0.4 : AudioSys.musicState === 'alert' ? 0.2 : 0,
    });
    postfx.render(rawDt);
  } else {
    renderer.render(scene, camera);
  }
}

/* ---------------- 启动 ---------------- */
function setupStoryUI() {
  dlg.root = $('dialog');
  dlg.avatar = $('dlgAvatar');
  dlg.name = $('dlgName');
  dlg.text = $('dlgText');
  dlg.next = $('dlgNext');
  dlg.skip = $('dlgSkip');
  // 桌面：点击对话推进 / 跳过
  dlg.root.addEventListener('mousedown', e => {
    if (e.target.closest('#dlgSkip')) return;
    if (story.active) advanceStory();
  });
  $('dlgSkip').addEventListener('mousedown', e => { e.stopPropagation(); if (story.active) endStory(); });
  $('dlgSkip').addEventListener('touchstart', e => { e.preventDefault(); e.stopPropagation(); if (story.active) endStory(); }, { passive: false });
}

let currentSettings = savedSettings;
function applyTouchScale(scale) {
  document.documentElement.style.setProperty('--touch-scale', touchScaleVar(scale));
}
function refreshSettingsUI() {
  const qHost = $('setQuality'), tHost = $('setTouchScale');
  if (qHost) {
    qHost.innerHTML = '';
    for (const o of QUALITY_OPTIONS) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'setOpt' + (currentSettings.quality === o.id ? ' on' : '');
      b.textContent = o.label;
      b.onclick = (e) => { e.stopPropagation(); currentSettings = { ...currentSettings, quality: o.id }; saveSettings(saveStore, currentSettings); refreshSettingsUI(); };
      qHost.appendChild(b);
    }
  }
  if (tHost) {
    tHost.innerHTML = '';
    for (const o of TOUCH_SCALES) {
      const b = document.createElement('button');
      b.type = 'button'; b.className = 'setOpt' + (Math.abs(currentSettings.touchScale - o.id) < 0.001 ? ' on' : '');
      b.textContent = o.label;
      b.onclick = (e) => { e.stopPropagation(); currentSettings = { ...currentSettings, touchScale: o.id }; saveSettings(saveStore, currentSettings); applyTouchScale(o.id); refreshSettingsUI(); };
      tHost.appendChild(b);
    }
  }
}
function setupStartScreen() {
  applyTouchScale(currentSettings.touchScale);
  refreshSettingsUI();
  const dCtrl = $('ctrlsDesktop'), tCtrl = $('ctrlsTouch');
  if (dCtrl && tCtrl) {
    dCtrl.style.display = isTouch ? 'none' : 'grid';
    tCtrl.style.display = isTouch ? 'grid' : 'none';
  }
  const tip = $('ctrlTip');
  if (tip) tip.innerHTML = isTouch
    ? '横屏游玩 · 左侧摇杆移动，推至外圈奔跑 · 右侧滑动转视角 · 点底部装备栏切换随身武器 · 情境键互动/拾取/使用/抓住设备'
    : '自由活动：WASD 移动 · F 交谈 / 处理突发事件（安抚·递咖啡·离开）/ 抓住推车·理疗仪 · 1-9 / Tab 切换随身武器 · T 突发事件 · C 限时清场 · G 拾取 / Q 使用';
  // B1：开始界面显示本地最佳记录，并可一键清除
  const clearBtn = $('btnClearSave');
  if (clearBtn) clearBtn.onclick = (e) => {
    if (e) e.stopPropagation();
    record = clearRecord(saveStore);
    refreshSaveRecord();
    clearBtn.textContent = '已清除';
  };
  refreshSaveRecord();
}

/* ---------------- 测试辅助（仅 ?test=1 时安装，正常游玩不启用） ---------------- */
if (new URLSearchParams(window.location.search).get('test') === '1') {
  installTestHooks({
    snapshot() {
      return {
        state: game.state, mode: game.mode, score: game.score, time: game.time,
        player: {
          hp: player.hp, stamina: player.stamina, energyT: player.energyT, rage: player.rage,
          state: player.state, x: player.pos.x, z: player.pos.z, yaw: player.yaw,
          equipped: player.equippedItem ? player.equippedItem.def.id : null,
        },
        enemies: enemies.map(e => ({ id: e.id, type: e.type, name: e.name, role: e.rig.role, hp: e.hp, maxHp: e.maxHp, state: e.state, dead: e.dead, x: e.pos.x, z: e.pos.z })),
        activeEvents: eventMgr.events.filter(e => e.state === 'active').map(e => ({ defId: e.defId, stage: e.stage, stageT: e.stageT, x: e.pos.x, z: e.pos.z })),
        eventLog: eventMgr.log.map(l => ({ defId: l.defId, result: l.result, handling: l.handling || null })),
        eventStats: { ...eventMgr.stats },
        eventHandling: { open: eventChoiceOpen, defId: eventChoiceDef ? eventChoiceDef.defId : null },
        story: { ...storySummary(storyRt), active: storyRt.active ? storyRt.active.eventId : null },
        npcs: ambientNpcs.map(n => ({ name: n.name, relation: n.brain.relations.player || 0, emotion: n.brain.emotion, memory: n.brain.memory.slice(-3).map(m => m.type), reaction: n.reaction.state, threat: n.reaction.threat })),
        challenge: {
          active: challenge.active, defId: challenge.def ? challenge.def.id : null,
          killed: challenge.killed, spawned: challenge.spawned, timeLeft: challenge.timeLeft, result: challenge.result,
        },
        items: worldItems.map(it => ({ id: it.def.id, x: it.x, z: it.z, taken: it.taken, refillT: it.refillT })),
        props: pushables.list().map(p => ({ id: p.id, kind: p.kind, x: p.x, z: p.z, grabbed: !!pushables.grabbed && pushables.grabbed.id === p.id, rideSpeed: (pushables.props.find(q => q.id === p.id) || { def: {} }).def.rideSpeed || 1 })),
        screenCover: (() => { const c = pushables.screenCoverFor(player.pos, 0.34); return c ? { propId: c.propId, dist: c.dist } : null; })(),
        loadout: carriedItems.map((it, i) => ({ slot: i + 1, id: it.def.id, name: it.def.name, carryable: isCarryable(it.def), charges: it.charges, maxCharges: it.maxCharges, refillT: it.refillT })),
        selectedSlot: selectedCarrySlot,
        music: AudioSys.musicSnapshot(),
        perf: { level: perf.level, degraded: perf.degraded, fps: perf.fps, pixelRatio: renderer.getPixelRatio() },
        settings: { quality: currentSettings.quality, touchScale: currentSettings.touchScale, appliedQuality: APPLIED_QUALITY, tier: QUALITY_TIER },
        shiftRun: {
          shiftId: taskMgr.shift ? taskMgr.shift.id : null,
          focusTaskId: taskMgr.focusTaskId, focusDone: taskMgr.focusDone,
          completed: [...taskMgr.completed].map(i => TASKS[i] && TASKS[i].id),
          lastTitle: record.lastTitle || null,
        },
        grade: postfx && postfx.gradePass ? { lift: postfx.gradePass.uniforms.uLift.value } : null,
        fillLights: (typeof fillLights !== 'undefined' ? fillLights.length : 0),
        matTiers: { ...MAT_TIER_COUNT }, // E5
        handMesh: player.equippedItem ? {
          id: player.equippedItem.def.id, carried: !!player.equippedItem.carried, shape: player.equippedItem.def.shape,
          visible: !!player.equippedItem.mesh.visible,
          inHand: player.equippedItem.mesh.parent === (player.rig.itemHandR || player.rig.elbowR),
        } : null,
      };
    },
    spawnEnemyNear(type, dist = 2.4) {
      const def = ENEMY_DEFS[type];
      if (!def || game.state !== 'playing') return null;
      const p = player.pos.clone().addScaledVector(playerForward(), dist);
      return spawnEnemy(type, p).id;
    },
    triggerSandboxEvent(id) {
      if (game.state !== 'playing' || game.mode !== 'sandbox' || !EVENT_DEFS[id]) return false;
      eventMgr.autoT = 600; // 测试期间关闭随机自动事件，避免干扰断言
      sandboxIncidentT = 14;
      return !!triggerEvent(eventMgr, id, game.time, eventHooks());
    },
    triggerStoryEvent(id) {
      if (game.state !== 'playing' && game.state !== 'choice') return false;
      const started = startEvent(storyRt, id, { region: regionAt(player.pos.x, player.pos.z), actors: storyActors(), now: game.time });
      if (!started) return false;
      openStoryChoice(started.def, started.intro);
      return true;
    },
    setStoryAlert(v) { if (Number.isFinite(v)) storyRt.alert = Math.max(0, Math.min(1, v)); },
    noteStoryBump() { noteSharedEvent(storyRt, { type: 'prop.bumpedNpc', npcId: 'test' }, game.time); },
    advanceEvents(seconds) {
      for (let s = 0; s < seconds; s += 0.2) {
        game.time += 0.2;
        updateEvents(eventMgr, game.time, 0.2, eventHooks());
      }
    },
    advanceChallenge(seconds) {
      for (let s = 0; s < seconds; s += 0.2) updateChallengeTick(0.2);
    },
    clearTestEnemies() {
      let n = 0;
      for (const e of enemies) if (!e.dead) { e.dead = true; scene.remove(e.rig.root); e.label && e.label.remove(); n++; }
      return n;
    },
    setChallengeTime(seconds) {
      if (challenge.active && Number.isFinite(seconds)) challenge.timeLeft = Math.max(challenge.timeLeft, seconds);
    },
    setMusicMuted(m) { setMusicMuted(m); },
    setRecordWins(w) { if (Number.isFinite(w)) { record = { ...record, wins: Math.max(0, Math.floor(w)) }; saveRecord(saveStore, record); refreshSaveRecord(); } },
    forceShowResult(win) { showResult(!!win, game.crosses | 0, 0); },
    applyShiftForTest() { taskMgr.shift = shiftForWins(record.wins || 0); taskMgr.focusTaskId = pickFocusTask(TASKS.map(q => q.id), (record.wins || 0) + (record.runs || 0) + 1); taskMgr.focusDone = false; },
    setPerfLevel(level) { applyPerfLevel(level); },
    setSetting(key, value) {
      if (key === 'quality') { currentSettings = { ...currentSettings, quality: value }; saveSettings(saveStore, currentSettings); refreshSettingsUI(); }
      else if (key === 'touchScale') { currentSettings = { ...currentSettings, touchScale: Number(value) }; saveSettings(saveStore, currentSettings); applyTouchScale(Number(value)); refreshSettingsUI(); }
    },
    setPlayer(x, z, yaw) {
      player.pos.set(x, 0, z);
      if (Number.isFinite(yaw)) { player.yaw = yaw; camYaw = yaw; }
    },
        setPlayerStats(stats) {
      if (!stats) return;
      for (const k of ['hp', 'stamina', 'energyT', 'rage', 'stunT']) if (Number.isFinite(stats[k])) player[k] = stats[k];
    },
    placeNpcNear(x, z, dist = 1.5) { // E5修复：把最近的非倒地NPC放到指定点旁，供事件记忆断言
      let best = null, bd = Infinity;
      for (const n of ambientNpcs) { if (n.downT > 0) continue; const d = n.pos.distanceTo(new THREE.Vector3(x, 0, z)); if (d < bd) { bd = d; best = n; } }
      if (!best) return false;
      best.pos.set(x + dist, 0, z + dist * 0.5);
      return true;
    },
    placeStoryActorNear(x, z, identities = ['patient', 'family', 'visitor']) {
      const npc = ambientNpcs.find(n => n.downT <= 0 && identities.includes(n.identityKey));
      if (!npc) return false;
      npc.pos.set(x + 1, 0, z + 0.5);
      return true;
    },
    placeAtEnemy(id) {
      const e = enemies.find(en => en.id === id && !en.dead);
      if (!e) return false;
      player.pos.set(e.pos.x, 0, e.pos.z);
      return true;
    },
    setEnemyHp(hp) {
      if (!Number.isFinite(hp)) return;
      for (const e of enemies) if (!e.dead) e.hp = Math.min(e.hp, hp);
    },
  });
}

initPlayer();
initLoadout();
setupWeaponSelectionUI();
setupStoryUI();
setupTouchUI();
setupStartScreen();
// 点/摸底部装备栏也能切换随身武器（桌面与触屏都可用）
{
  const gearEl = $('gearHud');
  if (gearEl) {
    gearEl.addEventListener('click', () => { if (game.state === 'playing') cycleCarriedWeapon(1); });
    gearEl.addEventListener('touchstart', e => {
      if (game.state !== 'playing') return;
      e.preventDefault();
      cycleCarriedWeapon(1);
    }, { passive: false });
  }
}
ui.overlay.style.display = 'flex';
$('btnStart').onclick = () => {
  AudioSys.init();
  setMusicMuted(localStorage.getItem('hospital-duty-diary.muted') === '1', false);
  startGame();
};
$('btnSandbox').onclick = () => {
  AudioSys.init();
  setMusicMuted(localStorage.getItem('hospital-duty-diary.muted') === '1', false);
  startGame('sandbox');
};
{ try { setMusicMuted(localStorage.getItem('hospital-duty-diary.muted') === '1', false); } catch (e) {} }


loop();
