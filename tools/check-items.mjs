// 物品/战斗回归：目录字段、真实效果、触屏操作、场景生成与重置。
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ITEM_DEFS } from '../src/data.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const mainSrc = readFileSync(path.join(here, '../src/main.js'), 'utf8');
const indexSrc = readFileSync(path.join(here, '../index.html'), 'utf8');
const styleSrc = readFileSync(path.join(here, '../src/style.css'), 'utf8');

let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

// ---- 1. ITEM_DEFS 数据完整性 ----
ok('ITEM_DEFS 存在且非空', Array.isArray(ITEM_DEFS) && ITEM_DEFS.length > 0, 'count=' + ITEM_DEFS.length);

const ids = ITEM_DEFS.map(d => d.id);
ok('物品 id 唯一', new Set(ids).size === ids.length, ids.join(','));

const legalShapes = new Set(['bottle', 'box', 'extinguisher', 'bucket', 'syringe', 'giant_syringe', 'scalpel', 'forceps', 'moxa', 'pill', 'defib', 'coffee']);
const legalCategories = new Set(['medical', 'tool', 'container']);
let badShape = [], badCat = [], badSize = [], badField = [], badEffect = [];
for (const d of ITEM_DEFS) {
  if (!d.id || !d.name || !d.shape || !d.category) badField.push(d.id || '(无id)');
  if (!legalShapes.has(d.shape)) badShape.push(d.id);
  if (!legalCategories.has(d.category)) badCat.push(d.id);
  if (!Array.isArray(d.size) || d.size.length !== 3 || d.size.some(v => !(v > 0))) badSize.push(d.id);
  if (typeof d.pickupable !== 'boolean') badField.push(d.id + ':pickupable');
  if (typeof d.carryable !== 'boolean') badField.push(d.id + ':carryable');
  const e = d.effect || {};
  const positive = values => values.every(v => Number.isFinite(v) && v > 0);
  const optPositive = v => v === undefined || (Number.isFinite(v) && v > 0);
  const validEffect = e.kind === 'heal' ? positive([e.amount])
    : e.kind === 'energy' ? positive([e.stamina, e.buff])
    : e.kind === 'stun' ? positive([e.duration, e.charges, e.damage, e.range, e.angle])
    : e.kind === 'throw' ? positive([e.damage, e.knockback, e.speed, e.lift, e.radius])
    : e.kind === 'special' ? (e.mode === 'single' || e.mode === 'cone') && positive([e.damage, e.knockback, e.range, e.angle, e.charges]) && optPositive(e.slow) && optPositive(e.burn) && optPositive(e.stun) && (e.pierce === undefined || typeof e.pierce === 'boolean') && !!e.name
    : false;
  if (!validEffect) badEffect.push(d.id + ':' + e.kind);
}
ok('物品字段齐全', badField.length === 0, badField.join(','));
ok('shape 全部合法', badShape.length === 0, badShape.join(','));
ok('category 全部合法', badCat.length === 0, badCat.join(','));
ok('size 均为三元正数', badSize.length === 0, badSize.join(','));
ok('每种物品都有可执行效果参数', badEffect.length === 0, badEffect.join(','));

// 关键物品必须存在
for (const mustId of ['med_bottle_blue', 'med_box_white', 'tool_extinguisher', 'container_bucket', 'med_syringe', 'med_syringe_giant', 'med_scalpel', 'med_forceps', 'med_moxa', 'med_pill', 'med_defib', 'tool_coffee']) {
  ok('存在物品 ' + mustId, ids.includes(mustId));
}

// ---- 2. main.js 已接入物品系统 ----
ok('main.js 导入 ITEM_DEFS', /import\s*\{[^}]*\bITEM_DEFS\b[^}]*\}\s*from\s*'\.\/data\.js'/.test(mainSrc));
ok('定义 worldItems 数组', /const\s+worldItems\s*=\s*\[\]/.test(mainSrc));
ok('定义 spawnItem 函数', /function\s+spawnItem\s*\(\s*defId\s*,\s*x\s*,\s*y\s*,\s*z/.test(mainSrc));
ok('定义 nearestPickupable 函数', /function\s+nearestPickupable\s*\(/.test(mainSrc));
ok('定义 tryPickupItem 函数', /function\s+tryPickupItem\s*\(/.test(mainSrc));
ok('触屏情境键按场景互动、拾取/使用、护理或丢下', indexSrc.includes('id="btnInteract"')
   && /actionMode === 'item'\) useEquippedItem\(\);[\s\S]*?actionMode === 'pickup'\) pickupNearbyItem\(\);[\s\S]*?interactNearby\(\)/.test(mainSrc)
   && /actionMode === 'item'[\s\S]*?dropEquippedItem\(\)/.test(mainSrc)
   && !indexSrc.includes('id="btnItemUse"'));
ok('奔跑并入摇杆外圈，不再显示独立奔跑键', /touchInput\.run = len >= JOY_R \* 0\.84/.test(mainSrc)
   && !indexSrc.includes('id="btnRun"'));
ok('触屏按钮有手机横屏尺寸规则', /@media\s*\(max-width:\s*700px\)\s*and\s*\(orientation:\s*landscape\)/.test(styleSrc));
ok('场景物品可装备并可丢下', /function\s+pickupNearbyItem\s*\(/.test(mainSrc) && /function\s+dropEquippedItem\s*\(/.test(mainSrc) && /player\.equippedItem\s*=\s*item/.test(mainSrc));
ok('药品实际恢复生命值并消耗', /effect\.kind\s*===\s*'heal'[\s\S]*?player\.hp\s*\+=\s*healed[\s\S]*?consumeEquippedItem\(\)/.test(mainSrc));
ok('灭火器实际造成伤害、眩晕并消耗次数', /effect\.kind\s*===\s*'stun'[\s\S]*?hitEnemy\([\s\S]*?item\.charges\s*=/.test(mainSrc));
ok('灭火器与投掷方向跟随相机准星', (mainSrc.match(/player\.yaw\s*=\s*camYaw;/g) || []).length >= 2);
ok('投掷物实际命中目标并可回收', /effect\.kind\s*===\s*'throw'[\s\S]*?thrownItems\.push\(/.test(mainSrc) && /function\s+updateThrownItems\s*\([\s\S]*?hitEnemy\([\s\S]*?landThrownItem\(/.test(mainSrc));
ok('医疗武器技能实际命中有减速/灼烧/眩晕', /function\s+useSpecialWeapon\s*\([\s\S]*?applyWeaponOnHit\([\s\S]*?hitEnemy\(/.test(mainSrc) && /e\.slowT/.test(mainSrc) && /e\.burnT/.test(mainSrc));
const defById = id => ITEM_DEFS.find(d => d.id === id);
ok('针管/艾棒/除颤在挥击与技能上带特性', (defById('med_syringe').swing.slow > 0 && defById('med_syringe').effect.slow > 0)
   && (defById('med_moxa').swing.burn > 0 && defById('med_moxa').effect.burn > 0)
   && defById('med_defib').effect.stun > 0 && defById('med_scalpel').effect.pierce === true);
ok('重开会恢复物品初始位置和可拾取状态', /for\s*\(const item of worldItems\)[\s\S]*?item\.mesh\.position\.copy\(item\.home\)[\s\S]*?item\.taken\s*=\s*false/.test(mainSrc));
ok('手机和平板状态提示使用触屏文案', /isTouch\s*\?\s*'靠近物品后点 ✋ 拾取'/.test(mainSrc));

// ---- 3. buildEnvironment 中的物品已替换为 spawnItem 调用 ----
// 饮水机水桶
ok('水桶通过 spawnItem 生成', /spawnItem\(\s*'container_bucket'\s*,\s*3\.9\s*,\s*1\.32\s*,\s*-40\s*\)/.test(mainSrc));
// 灭火器
ok('灭火器通过 spawnItem 生成', /spawnItem\(\s*'tool_extinguisher'\s*,\s*CORRIDOR_HALF_W\s*-\s*0\.12\s*,\s*0\.85\s*,\s*16\s*\)/.test(mainSrc));
// 治疗车药瓶 + 药盒
ok('治疗车蓝色药瓶通过 spawnItem 生成', /spawnItem\(\s*'med_bottle_blue'\s*,\s*x\s*-\s*0\.2\s*,\s*0\.98\s*,\s*z\s*\+\s*0\.14\s*\)/.test(mainSrc));
ok('治疗车白色药盒通过 spawnItem 生成', /spawnItem\(\s*'med_box_white'\s*,\s*x\s*-\s*0\.2\s*,\s*0\.96\s*,\s*z\s*-\s*0\.14\s*\)/.test(mainSrc));
ok('治疗车针管通过 spawnItem 生成', /spawnItem\(\s*'med_syringe'/.test(mainSrc));
ok('治疗车止痛药丸通过 spawnItem 生成', /spawnItem\(\s*'med_pill'/.test(mainSrc));
ok('抢救车除颤电极板通过 spawnItem 生成', /spawnItem\(\s*'med_defib'/.test(mainSrc));
ok('抢救车手术刀通过 spawnItem 生成', /spawnItem\(\s*'med_scalpel'/.test(mainSrc));
ok('墙边艾棒通过 spawnItem 生成', /spawnItem\(\s*'med_moxa'/.test(mainSrc));
ok('墙边镊子通过 spawnItem 生成', /spawnItem\(\s*'med_forceps'/.test(mainSrc));

// 旧硬编码网格不应再存在（防止遗漏）
ok('旧水桶 CylinderGeometry 硬编码已移除',
   !/bottle\s*=\s*new\s+THREE\.Mesh\(\s*new\s+THREE\.CylinderGeometry\(\s*0\.16\s*,\s*0\.16\s*,\s*0\.4/.test(mainSrc));

console.log('\n物品总数=' + ITEM_DEFS.length + '  worldItems 实例由 spawnItem 在 buildEnvironment 中注册');
process.exit(fail === 0 ? 0 : 1);
