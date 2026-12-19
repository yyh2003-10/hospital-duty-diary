// 推车 / 理疗仪「像车一样」玩法检查：
// 纯逻辑：抓住后绑定随行、跟随玩家移动与朝向、松手脱离、重开复位、速度/破坏力参数；
// 静态：主循环速度倍率、拳击/冲撞加成、F 与触屏情境键抓住/松开接线；
// 无头浏览器（?low&test=1，真实键盘 F/W/J）：靠近小推车按 F 抓住 → 按住 W 推行时绑定跟随并提速 → 冲撞与 J 攻击伤害增强 → 再按 F 松开。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createPushableSystem, PUSHABLE_KINDS } from '../src/pushables.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

/* ---------- 1. 参数与纯逻辑 ---------- */
for (const kind of ['cart', 'therapy_unit']) {
  const d = PUSHABLE_KINDS[kind];
  ok(`${d.label} 抓住后移速更快`, d.rideSpeed > 1 && d.grabReach >= 2, `rideSpeed=${d.rideSpeed}`);
  ok(`${d.label} 抓住后撞击更强`, d.ramDamage >= 26 && d.ramKnock >= 4, `ramDamage=${d.ramDamage} ramKnock=${d.ramKnock}`);
}
ok('理疗仪撞人比小推车更猛但提速更少', PUSHABLE_KINDS.therapy_unit.ramDamage > PUSHABLE_KINDS.cart.ramDamage && PUSHABLE_KINDS.therapy_unit.rideSpeed < PUSHABLE_KINDS.cart.rideSpeed);

{
  const always = () => true;
  const sys = createPushableSystem({ boundsAt: always });
  const cart = sys.spawn('cart', { x: 0, z: 0 });
  const therapy = sys.spawn('therapy_unit', { x: 10, z: 0 });
  ok('初始未抓住设备', sys.grabbed === null);
  ok('可以抓住设备', sys.grab(cart) === true && sys.grabbed === cart);
  ok('抓住另一台会切换绑定', sys.grab(therapy) === true && sys.grabbed === therapy);

  // 绑定跟随：玩家沿 +z 走，推车固定在玩家身前
  sys.grab(cart);
  const r = 0.34;
  sys.update(0.05, { pos: { x: 0, z: -2 }, yaw: 0, radius: r }, []);
  const off = PUSHABLE_KINDS.cart.radius + r + 0.05;
  ok('抓住后设备贴到玩家身前', Math.abs(cart.pos.x - 0) < 0.01 && Math.abs(cart.pos.z - (-2 + off)) < 0.02, `cart=(${cart.pos.x.toFixed(2)},${cart.pos.z.toFixed(2)})`);
  for (let i = 0; i < 10; i++) sys.update(0.05, { pos: { x: 0, z: -2 + (i + 1) * 0.3 }, yaw: 0, radius: r }, []);
  ok('玩家移动时设备绑定跟随', Math.abs(cart.pos.z - (1 + off)) < 0.05 && Math.abs(cart.pos.x) < 0.05, `cart=(${cart.pos.x.toFixed(2)},${cart.pos.z.toFixed(2)})`);
  // 玩家转向：设备仍在前方
  for (let i = 0; i < 6; i++) sys.update(0.05, { pos: { x: 1, z: 1 }, yaw: Math.PI / 2, radius: r }, []);
  ok('玩家转向时设备绕到身前', Math.abs(cart.pos.x - (1 + off)) < 0.05 && Math.abs(cart.pos.z - 1) < 0.05, `cart=(${cart.pos.x.toFixed(2)},${cart.pos.z.toFixed(2)})`);

  // 松手后不再绑定：玩家走开，设备留在原地
  const held = sys.release();
  const posAfterRelease = { x: cart.pos.x, z: cart.pos.z };
  ok('松手返回设备并解除绑定', held === cart && sys.grabbed === null);
  sys.update(0.05, { pos: { x: 5, z: 5 }, yaw: 0, radius: r }, []);
  ok('松手后设备不再跟随玩家', Math.abs(cart.pos.x - posAfterRelease.x) < 0.3 && Math.abs(cart.pos.z - posAfterRelease.z) < 0.3);

  // 抓住时顶着人冲：玩家速度换算成设备速度，触发更强的撞击事件
  const events = [];
  const ramSys = createPushableSystem({ boundsAt: always, onEvent: ev => events.push(ev) });
  const ramCart = ramSys.spawn('cart', { x: 0, z: 0 });
  ramSys.grab(ramCart);
  ramSys.update(0.05, { pos: { x: 0, z: -1 }, yaw: 0, radius: r }, []);
  ramSys.update(0.05, { pos: { x: 0, z: -0.6 }, yaw: 0, radius: r }, [{ id: 'victim', pos: { x: 0, z: ramCart.pos.z + 0.1 }, radius: 0.4, dead: false, downT: 0 }]);
  const bump = events.find(ev => ev.type === 'prop.bumpedNpc' && ev.propId === ramCart.id);
  ok('抓住设备移动可触发撞击事件', !!bump && bump.strength > 0, bump ? `speed=${bump.speed.toFixed(1)} strength=${bump.strength.toFixed(2)}` : '无事件');

  // 重开复位清空抓住状态
  sys.grab(cart);
  sys.reset();
  ok('重开复位清除抓住状态', sys.grabbed === null && cart.grabbed === false);
}

/* ---------- 2. 主循环静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const wiring = [
  ['移动速度接入 rideSpeed', mainSrc.includes('if (heldProp) speed *= heldProp.def.rideSpeed || 1')],
  ['拳击接入抓住设备范围/伤害加成', /const dirtyGrab = pushables\.grabbed/.test(mainSrc) && mainSrc.includes('dirtyGrab.def.ramDamage / 22') && mainSrc.includes('dirtyGrab.def.hitRadius + 0.55')],
  ['抓住的设备不被拳风推走', mainSrc.includes('prop.removed || prop === dirtyGrab')],
  ['设备撞敌人接入 ramDamage/ramKnock', /ramDef \? Math\.round\(ramDef\.ramDamage/.test(mainSrc) && mainSrc.includes('ramDef.ramKnock * (0.6 + strength * 0.5)')],
  ['设备撞 NPC 抓住时撞飞', mainSrc.includes('hitAmbientNPC(npc, dir, Math.round(ramDef.ramDamage * 0.55)')],
  ['F/交互键抓住与松开', /function interactNearby\(\)[\s\S]{0,260}releaseGrabProp\(\)[\s\S]{0,260}tryGrabProp\(nearProp\)/.test(mainSrc)],
  ['触屏情境键抓住模式', mainSrc.includes("nearGrab ? 'grab' : 'interact'") && mainSrc.includes('else if (actionMode === \'grab\') toggleGrabProp();')],
  ['界面提示抓住/松开', mainSrc.includes('抓住 ${grabTarget.label}') && mainSrc.includes('松开 ${grabbedProp.label}')],
  ['装备栏显示推行状态', mainSrc.includes('正在推 ${grabbed.label}')],
  ['拿着设备时拾取提示先松开', mainSrc.includes('正抓着${pushables.grabbed.label}')],
  ['测试辅助含设备与刷怪', mainSrc.includes('props: pushables.list().map') && mainSrc.includes('spawnEnemyNear(type, dist = 2.4)')],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 3. 无头浏览器实测 ---------- */
const port = 5323;
const sysChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
function freePort() {
  if (process.platform !== 'win32') return;
  try {
    execSync(`powershell.exe -NoProfile -Command "Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"`, { stdio: 'ignore' });
  } catch {}
}
freePort();
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const server = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
let serverOut = '';
server.stdout.on('data', d => { serverOut += d; });
server.stderr.on('data', d => { serverOut += d; });
async function waitServer(url) {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(url); if (r.ok) return true; } catch {}
    await new Promise(r => setTimeout(r, 300));
  }
  return false;
}
const base = `http://127.0.0.1:${port}/`;
const snap = page => page.evaluate(() => window.__bddTest.snapshot());
async function waitSnap(page, pred, timeoutMs = 6000, step = 150) {
  let st = await snap(page);
  for (let waited = 0; waited < timeoutMs && !pred(st); waited += step) {
    await page.waitForTimeout(step);
    st = await snap(page);
  }
  return st;
}

let browser;
try {
  if (!(await waitServer(base))) {
    ok('dev server 启动', false, serverOut.slice(-600));
  } else {
    const args = ['--no-sandbox', '--disable-gpu-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    if (process.env.CI_PLAYWRIGHT_PW_BIN || process.env.PW_BROWSER_BIN) {
      browser = await chromium.launch({ headless: true, args, executablePath: process.env.CI_PLAYWRIGHT_PW_BIN || process.env.PW_BROWSER_BIN });
    } else {
      try { browser = await chromium.launch({ headless: true, args }); }
      catch { browser = await chromium.launch({ headless: true, args, executablePath: sysChrome }); }
    }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    const page = await ctx.newPage();
    const errors = [], consoleErrors = [];
    page.on('pageerror', e => errors.push(String(e && e.message || e)));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });

    await page.goto(base + '?low&test=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });
    await page.click('#btnSandbox');
    let st = await waitSnap(page, s => s.state === 'playing' && s.mode === 'sandbox', 8000);
    ok('进入自由活动并读取设备', st.state === 'playing' && Array.isArray(st.props) && st.props.length >= 3, `props=${st.props ? st.props.length : 0}`);
    const cart = st.props.find(p => p.kind === 'cart');
    ok('场景中有护理小推车', !!cart, cart ? cart.id : 'missing');

    // 靠近并面向小推车（站在它南侧朝 +z，前方是理疗室门口通道），按真实 F 键抓住
    await page.evaluate(({ x, z }) => { window.__bddTest.setPlayer(x, z - 0.9, 0); window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 }); }, cart);
    await page.waitForTimeout(250);
    const hintGrab = await page.textContent('#contextHint');
    await page.keyboard.press('KeyF');
    st = await waitSnap(page, s => s.props.some(p => p.id === cart.id && p.grabbed), 3000);
    const grabbedNow = st.props.find(p => p.id === cart.id);
    ok('按 F 抓住小推车并绑定', !!grabbedNow && grabbedNow.grabbed === true, 'hint=' + String(hintGrab || '').slice(0, 40));

    // 按住 W 跑一段：玩家提速前进，小推车绑定跟随在身前
    const beforeWalk = await snap(page);
    await page.keyboard.down('KeyW');
    // 软件渲染帧率很低，按住 W 并轮询等待玩家真正前进
    let stMove = beforeWalk;
    for (let i = 0; i < 50; i++) {
      await page.waitForTimeout(200);
      stMove = await snap(page);
      if (Math.hypot(stMove.player.x - beforeWalk.player.x, stMove.player.z - beforeWalk.player.z) > 0.6) break;
    }
    await page.keyboard.up('KeyW');
    await page.waitForTimeout(250);
    st = await snap(page);
    const cartAfter = st.props.find(p => p.id === cart.id);
    const boundDist = Math.hypot(cartAfter.x - st.player.x, cartAfter.z - st.player.z);
    const dzPlayer = st.player.z - beforeWalk.player.z;
    const cartDz = cartAfter.z - cart.z;
    ok('推行时玩家与推车一起前进', dzPlayer > 0.6 && cartDz > 0.4, `player dz=${dzPlayer.toFixed(2)} cart dz=${cartDz.toFixed(2)}`);
    ok('移动中仍与人物绑定跟随', cartAfter.grabbed === true && st.player.equipped === null && boundDist < 1.6, `dist=${boundDist.toFixed(2)}`);
    const gearText = await page.textContent('#gearHud');
    ok('界面显示推行状态与移速加成', /正在推/.test(gearText || '') && /移速 \+32%/.test(gearText || ''), String(gearText || '').slice(0, 30));

    // 冲撞：在前方刷一个家属，按住 W 撞上去，伤害应明显高于旧版推撞（旧版 10~26）
    await page.evaluate(() => { window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 }); });
    const victimId = await page.evaluate(() => window.__bddTest.spawnEnemyNear('family', 2.3));
    st = await waitSnap(page, s => s.enemies.some(e => e.id === victimId), 2000);
    const victim0 = st.enemies.find(e => e.id === victimId);
    let rammed = null;
    await page.keyboard.down('KeyW');
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(150);
      st = await snap(page);
      rammed = st.enemies.find(e => e.id === victimId);
      if (!rammed || rammed.dead || rammed.hp < victim0.hp) break;
    }
    await page.keyboard.up('KeyW');
    ok('抓住推车冲撞造成强化伤害', !!rammed && (rammed.dead || victim0.hp - rammed.hp >= 28), rammed ? `hp ${victim0.hp}->${rammed.dead ? 'dead' : rammed.hp}` : 'missing');

    // 抓住时真实 J 键攻击：向正前方刷一个满血家属，单次攻击伤害应高于空手 22（推车倍率 26/22）
    await page.evaluate(() => window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 }));
    let st2 = await snap(page);
    const stillGrabbed = st2.props.find(p => p.kind === 'cart' && p.id === cart.id);
    ok('冲撞后仍保持抓住', !!stillGrabbed && stillGrabbed.grabbed === true);
    const targetId = await page.evaluate(() => window.__bddTest.spawnEnemyNear('family', 2.0));
    st2 = await waitSnap(page, s => s.enemies.some(e => e.id === targetId), 2000);
    const target0 = st2.enemies.find(e => e.id === targetId);
    // 等玩家可出手后把玩家放到目标身边，按真实 J 键
    for (let k = 0; k < 40; k++) { st2 = await snap(page); if (st2.player.state === 'normal') break; await page.waitForTimeout(150); }
    await page.evaluate(eid => { window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 }); window.__bddTest.placeAtEnemy(eid); }, targetId);
    await page.keyboard.press('KeyJ');
    let hitTarget = null;
    for (let k = 0; k < 40; k++) {
      await page.waitForTimeout(150);
      st2 = await snap(page);
      hitTarget = st2.enemies.find(e => e.id === targetId);
      if (!hitTarget || hitTarget.dead || hitTarget.hp < target0.hp) break;
    }
    ok('抓住工程设备时 J 攻击伤害更高', !!hitTarget && (hitTarget.dead || target0.hp - hitTarget.hp >= 24), hitTarget ? `hp ${target0.hp}->${hitTarget.dead ? 'dead' : hitTarget.hp}` : 'missing');

    // 再按 F 松开：解除绑定，设备留在原地
    await page.evaluate(() => window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 }));
    await page.keyboard.press('KeyF');
    st = await waitSnap(page, s => s.props.every(p => !p.grabbed), 2500);
    ok('再按 F 松开设备', st.props.every(p => !p.grabbed));
    // 等待残余惯性滑行结束：滑动是松手设计的一部分，不能当成“跟随玩家”
    let releasedPos = st.props.find(p => p.id === cart.id);
    for (let i = 0; i < 30; i++) {
      st = await snap(page);
      releasedPos = st.props.find(p => p.id === cart.id);
      if (!releasedPos || (releasedPos.speed || 0) < 0.06) break;
      await page.waitForTimeout(120);
    }
    // 用测试钩子把玩家移开，再看设备是否留在原位：
    // 之前用「按 S 后退」依赖相机朝向与敌人刷新位置，在慢帧率环境下可能正好倒退
    // 撞上设备把它推走，使跟随距离判定偶发失败。
    await page.evaluate(({ x, z }) => { window.__bddTest.setPlayer(x, z, 0); }, { x: releasedPos.x + 4, z: releasedPos.z + 4 });
    await page.waitForTimeout(400);
    st = await snap(page);
    const afterRelease = st.props.find(p => p.id === cart.id);
    const distAfterRelease = Math.hypot(afterRelease.x - st.player.x, afterRelease.z - st.player.z);
    const slid = Math.hypot(afterRelease.x - releasedPos.x, afterRelease.z - releasedPos.z);
    ok('松开后设备不再跟随玩家', afterRelease.grabbed === false && distAfterRelease > 1.4 && slid < 1.2 && (afterRelease.speed || 0) < 0.2 && st.player.equipped === null, `dist=${distAfterRelease.toFixed(2)} slid=${slid.toFixed(2)}`);
    ok('全程无页面错误 / 控制台错误', errors.length === 0 && consoleErrors.length === 0, [...errors, ...consoleErrors].join(' | ').slice(0, 240));
    await browser.close();
  }
} catch (e) {
  ok('无头浏览器实测异常', false, String(e && e.message || e).slice(0, 300));
} finally {
  try { server.kill(); } catch {}
  if (browser) { try { await browser.close(); } catch {} }
}

console.log('\n==== ' + (fail === 0 ? '推车/理疗仪车玩法检查通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
