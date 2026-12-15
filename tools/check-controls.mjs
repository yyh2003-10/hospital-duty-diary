// 阶段 A3：操作手感与战斗体验定向检查
// 校验：按键即时响应、攻击输入缓冲、闪避（空格/触屏）及无敌奖励、武器状态提示、低画质直接渲染、冒烟测试稳定性。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

const main = read('src/main.js');
const index = read('index.html');
const css = read('src/style.css');
const smoke = read('tools/check-smoke.mjs');
const all = read('tools/check-all.mjs');

// 1. 输入即时响应
ok('J/K/空格 在 keydown 立即响应（不等下一帧）', main.includes("e.code === 'KeyJ') tryAttack()") && main.includes("e.code === 'KeyK') tryExtinguisher()") && main.includes("e.code === 'Space') { e.preventDefault(); tryDodge(); }"));
ok('按住 J 连击逻辑保留', main.includes('if (keys.KeyJ) tryAttack();'));

// 2. 攻击输入缓冲
ok('玩家状态包含攻击缓冲与闪避字段', ['attackBufferT: 0', 'dodgeT: 0', 'dodgeCd: 0', 'dodgeDir: null', 'dodgeReward: false'].every(k => main.includes(k)));
ok('闪避/喷射/硬直中按下攻击进入缓冲', /player\.state !== 'normal' && player\.state !== 'attack'\) \{ player\.attackBufferT = 0\.2; return; \}/.test(main) && /player\.stunT > 0\) \{ player\.attackBufferT = 0\.2; return; \}/.test(main));
ok('第三击收招中按下攻击进入缓冲', /player\.attackStep < 2\) player\.attackQueued = true;\s*else player\.attackBufferT = 0\.2;/.test(main));
ok('缓冲到期自动接上攻击', main.includes('p.attackBufferT = Math.max(0, (p.attackBufferT || 0) - dt)') && /if \(p\.state === 'normal' && p\.attackBufferT > 0 && p\.stunT <= 0\) \{\s*p\.attackBufferT = 0;\s*startAttackStep\(0\);/.test(main));

// 3. 闪避系统
ok('定义闪避参数（时长/冷却/耗体力/速度）', main.includes('const DODGE_DUR = 0.26, DODGE_CD = 0.85, DODGE_COST = 18, DODGE_SPEED = 12.5;'));
ok('tryDodge：按移动方向或后退、耗体力、短暂无敌、冷却', /function tryDodge\(\)[\s\S]*?p\.state = 'dodge'[\s\S]*?p\.dodgeT = DODGE_DUR[\s\S]*?p\.dodgeCd = DODGE_CD[\s\S]*?p\.stamina = Math\.max\(0, p\.stamina - DODGE_COST\)[\s\S]*?p\.invulnT = Math\.max\(p\.invulnT, 0\.34\)/.test(main));
ok('闪避位移走墙体拦截', /else if \(p\.state === 'dodge'\) \{[\s\S]*?blockRoomWallCrossing\(p\.pos, from, p\.pos\)/.test(main));
ok('闪避时普通移动/动画不覆盖', main.includes("p.moving = moveLen > 0.06 && p.state !== 'dodge'") && main.includes("if (p.state === 'dodge') speed = 0;"));
ok('闪避起手不可取消攻击前摇', main.includes("if (p.state === 'attack' && p.attackT < 0.24) return false;"));
ok('闪避成功奖励怒气并有提示', /闪避成功/.test(main) && /player\.dodgeReward[\s\S]*?addRage\(10\)/.test(main));
ok('闪避音效独立', main.includes('dodge() {') && main.includes('AudioSys.dodge();'));
ok('重开清零闪避与缓冲状态', /attackBufferT: 0, dodgeT: 0, dodgeCd: 0, dodgeDir: null, dodgeReward: false/.test(main));

// 4. 触屏闪避按钮与反馈
ok('触屏新增闪避按钮', index.includes('id="btnDodge"') && index.includes('💨'));
ok('触屏闪避按钮绑定 tryDodge', main.includes("bindBtn($('btnDodge'), () => { if (game.state === 'playing') tryDodge(); })"));
ok('触屏闪避按钮就绪/冷却态反馈', main.includes("dodge.classList.toggle('ready', canDodge)") && css.includes('#btnDodge.ready') && css.includes('#btnDodge {'));
ok('触屏按钮有按下缩放滤波反馈', css.includes('.tbtn.pressed { transform: scale(.88); filter: brightness(1.6); }'));
ok('开始界面说明包含空格闪避', index.includes('<b>空格</b> 闪避'));

// 5. 战斗与玩法体验：武器状态可见
ok('武器命中显示灼烧/眩晕/减速提示', /function applyWeaponOnHit[\s\S]*?weapon\.burn \? '灼烧' : weapon\.stun \? '眩晕' : weapon\.slow \? '减速'/.test(main));
ok('手术刀穿透显示破防提示', main.includes("weaponEffect && weaponEffect.pierce && e.state !== 'stagger') scorePopup('破防！'"));

// 6. 性能/稳定性（CI Pages 部署）
ok('低画质档跳过后期直接渲染', main.includes("postfx = QUALITY_TIER === 'low' ? null : createPostFX(renderer, scene, camera, { quality: QUALITY_TIER })"));
ok('低画质档跳过环境反射', main.includes("if (QUALITY_TIER !== 'low') {"));
ok('冒烟测试固定低画质并放宽截图超时', smoke.includes("page.goto(base + '?low'") && smoke.includes('timeout: 90000'));
ok('冒烟测试覆盖空格闪避', smoke.includes("page.keyboard.press('Space')") && smoke.includes('按空格闪避画面变化'));
ok('check-all 纳入本检查', all.includes("'check-controls.mjs'"));

console.log('\n==== ' + (fail === 0 ? '操作手感检查全部通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
