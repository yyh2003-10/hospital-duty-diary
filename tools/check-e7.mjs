// E7 检查：可推候诊椅（场景物件战斗互动补完）。
// 纯逻辑（pushables.js）：chair 参数、生成/抓取/松开/复位、边界阻挡、撞 NPC 事件、旧类型不回归。
// 静态接线：PUSHABLE_MARK 候诊椅、buildChairMesh、3 个生成点、mesh 选择、无静态椅子碰撞体。
// 无头浏览器（?low&test=1）：3 把椅子在出生点 → F 抓住 → W 推行 ≥0.6m → F 松开后留在原地 →
//   朝墙推被边界拦住 → 冲撞敌人掉血 → 结算重开后椅子回出生点；截图；无页面/控制台错误。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUSHABLE_KINDS, createPushableSystem } from '../src/pushables.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

/* ---------- 1. 纯逻辑 ---------- */
const chairDef = PUSHABLE_KINDS.chair;
ok('chair 类型存在', !!chairDef && chairDef.label === '候诊椅');
ok('旧设备类型不回归', ['cart', 'therapy_unit', 'screen'].every(k => !!PUSHABLE_KINDS[k]));
if (chairDef) {
  ok('候诊椅比小推车轻', chairDef.mass < PUSHABLE_KINDS.cart.mass, `mass=${chairDef.mass}`);
  ok('候诊椅撞伤低于屏风', chairDef.ramDamage < PUSHABLE_KINDS.screen.ramDamage, `ram=${chairDef.ramDamage}`);
  ok('候诊椅松手停得快（摩擦高于推车）', chairDef.friction > PUSHABLE_KINDS.cart.friction, `friction=${chairDef.friction}`);
  ok('候诊椅抓住后有移速加成', chairDef.rideSpeed > 1, `rideSpeed=${chairDef.rideSpeed}`);
}
{
  const s = createPushableSystem({ boundsAt: () => true });
  const p = s.spawn('chair', { x: 3.75, z: -23.6 }, { yaw: 0.5 });
  ok('候诊椅生成参数正确', p.kind === 'chair' && p.radius === chairDef.radius && p.pos.x === 3.75 && p.yaw === 0.5);
  ok('候诊椅可抓住', s.grab(p.id) === true && !!s.grabbed);
  ok('候诊椅可松开', !!s.release() && !s.grabbed);
  s.grab(p);
  s.reset();
  ok('复位回出生点并清空抓取', p.pos.x === 3.75 && p.pos.z === -23.6 && p.yaw === 0.5 && !s.grabbed);
  let threw = false;
  try { s.spawn('nope', { x: 0, z: 0 }); } catch { threw = true; }
  ok('未知设备类型仍抛错', threw);
}
{
  // 朝墙推：被边界拦住，不越出可行走范围；触发 blocked 事件
  const events = [];
  const bound = (x, z, pad) => Math.abs(x) <= 4.5 - pad && Math.abs(z) <= 72 - pad;
  const s = createPushableSystem({ boundsAt: bound, onEvent: ev => events.push(ev) });
  const p = s.spawn('chair', { x: 3.75, z: 0 });
  s.applyImpulse(p, { x: 1, z: 0 }, 1);
  for (let i = 0; i < 40; i++) s.update(0.05, null, []);
  ok('朝墙推被边界拦住', p.pos.x <= 4.5 - chairDef.boundsPad + 1e-6 && p.pos.x > 3.5, `x=${p.pos.x.toFixed(2)}`);
  ok('推墙触发 blocked 事件', events.some(ev => ev.type === 'prop.blocked' && ev.propId === p.id));
  ok('停住后速度归零', Math.hypot(p.vel.x, p.vel.z) < 0.05);
}
{
  // 抓住推行撞 NPC：触发 bumpedNpc 事件
  const events = [];
  const sys = createPushableSystem({ boundsAt: () => true, onEvent: ev => events.push(ev) });
  const p = sys.spawn('chair', { x: 0, z: 0 });
  sys.grab(p);
  const r = 0.34;
  sys.update(0.05, { pos: { x: 0, z: -1 }, yaw: 0, radius: r }, []);
  sys.update(0.05, { pos: { x: 0, z: -0.6 }, yaw: 0, radius: r }, [{ id: 'victim', pos: { x: 0, z: p.pos.z + 0.1 }, radius: 0.4, dead: false, downT: 0 }]);
  const bump = events.find(ev => ev.type === 'prop.bumpedNpc' && ev.propId === p.id);
  ok('候诊椅推行可撞到 NPC', !!bump && bump.strength > 0, bump ? `speed=${bump.speed.toFixed(1)}` : '无事件');
}

/* ---------- 2. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const wiring = [
  ['界面标记含候诊椅', mainSrc.includes("chair: { label: '候诊椅'")],
  ['候诊椅 mesh 构建', mainSrc.includes('function buildChairMesh()')],
  ['生成点 1', mainSrc.includes("['chair', { x: 3.75, z: -23.6, yaw: 0 }]")],
  ['生成点 2', mainSrc.includes("['chair', { x: 3.75, z: -22.4, yaw: 0 }]")],
  ['生成点 3', mainSrc.includes("['chair', { x: -3.75, z: 16.5, yaw: Math.PI }]")],
  ['生成传 yaw', mainSrc.includes('pushables.spawn(kind, { x: at.x, z: at.z }, { yaw: at.yaw || 0 })')],
  ['mesh 选择含 chair', mainSrc.includes("kind === 'chair' ? buildChairMesh()")],
  ['旧静态椅子函数已移除', !mainSrc.includes('function addWaitingChair')],
  ['椅子不再用静态碰撞体', !/WORLD_COLLIDERS\.push\(\{ x, z, radius: 0\.34 \}\)/.test(mainSrc)],
  ['垃圾桶碰撞体保留', /WORLD_COLLIDERS\.push\(\{ x, z, radius: 0\.25 \}\)/.test(mainSrc)],
  ['湿滑牌碰撞体保留', /WORLD_COLLIDERS\.push\(\{ x, z, radius: 0\.2 \}\)/.test(mainSrc)],
  ['重开复位设备', /function resetGame\(\)[\s\S]{0,900}pushables\.reset\(\);[\s\S]{0,120}syncPushableMeshes\(\);/.test(mainSrc)],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 3. 无头浏览器实测 ---------- */
const port = 5342;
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
const SPAWNS = [[3.75, -23.6], [3.75, -22.4], [-3.75, 16.5]];
let browser;
try {
  if (!(await waitServer(base))) {
    ok('dev server 启动', false, serverOut.slice(-600));
  } else {
    ok('dev server 启动', true, base);
    const args = ['--no-sandbox', '--disable-gpu-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    if (process.env.CI_PLAYWRIGHT_PW_BIN || process.env.PW_BROWSER_BIN) {
      browser = await chromium.launch({ headless: true, args, executablePath: process.env.CI_PLAYWRIGHT_PW_BIN || process.env.PW_BROWSER_BIN });
    } else {
      try { browser = await chromium.launch({ headless: true, args }); }
      catch { browser = await chromium.launch({ headless: true, args, executablePath: sysChrome }); }
    }
    const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    const errors = [];
    page.on('pageerror', e => errors.push(String(e.message || e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text().slice(0, 200)); });
    const snap = () => page.evaluate(() => window.__bddTest.snapshot());
    const waitSnap = async (pred, timeoutMs = 6000, step = 150) => {
      let st = await snap();
      for (let waited = 0; waited < timeoutMs && !pred(st); waited += step) {
        await page.waitForTimeout(step);
        st = await snap();
      }
      return st;
    };
    await page.goto(base + '?low&test=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });
    await page.click('#btnSandbox');
    let st = await waitSnap(s => s.state === 'playing', 10000);
    ok('进入自由活动', st.state === 'playing');
    // 触发一次非战斗事件以关闭随机自动事件，避免干扰抓取
    await page.evaluate(() => window.__bddTest.triggerSandboxEvent('powerFlicker'));

    const chairs0 = st.props.filter(p => p.kind === 'chair');
    ok('场景中有 3 把可推候诊椅', chairs0.length === 3, `count=${chairs0.length}`);
    const atSpawn = SPAWNS.every(([sx, sz]) => chairs0.some(p => Math.hypot(p.x - sx, p.z - sz) < 0.05));
    ok('候诊椅出生点与 E6 安全位置一致', atSpawn, chairs0.map(p => `(${p.x.toFixed(2)},${p.z.toFixed(2)})`).join(' '));
    const chairA = chairs0.find(p => Math.hypot(p.x - 3.75, p.z + 23.6) < 0.05);
    ok('找到主走廊候诊椅', !!chairA, chairA ? chairA.id : 'missing');

    if (chairA) {
      // 抓住
      await page.evaluate(() => { window.__bddTest.setPlayer(2.9, -23.6, 0); window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 }); });
      await page.waitForTimeout(400);
      await page.keyboard.press('KeyF');
      st = await waitSnap(s => s.props.some(p => p.id === chairA.id && p.grabbed), 4000);
      const g0 = st.props.find(p => p.id === chairA.id);
      ok('按 F 抓住候诊椅', !!g0 && g0.grabbed === true, g0 ? String(g0.grabbed) : 'missing');

      // 推行：面向 -z 沿走廊走
      await page.evaluate(() => window.__bddTest.setPlayer(2.8, -23.6, Math.PI));
      await page.waitForTimeout(400);
      const before = await snap();
      const cBefore = before.props.find(p => p.id === chairA.id);
      await page.keyboard.down('KeyW');
      let during = before;
      for (let i = 0; i < 40; i++) {
        await page.waitForTimeout(150);
        during = await snap();
        const c = during.props.find(p => p.id === chairA.id);
        if (c && Math.hypot(c.x - cBefore.x, c.z - cBefore.z) > 0.6) break;
      }
      await page.keyboard.up('KeyW');
      await page.waitForTimeout(200);
      during = await snap();
      const cMoved = during.props.find(p => p.id === chairA.id);
      const moved = Math.hypot(cMoved.x - cBefore.x, cMoved.z - cBefore.z);
      ok('推行时候诊椅跟随移动 >=0.6m', moved >= 0.6 && cMoved.grabbed === true, `moved=${moved.toFixed(2)}`);
      ok('推行后椅子仍在走廊可行走范围内', Math.abs(cMoved.x) <= 4.16 && Math.abs(cMoved.z) <= 72, `(${cMoved.x.toFixed(2)},${cMoved.z.toFixed(2)})`);

      // 截图（推行后的椅子与玩家）
      const shot = '/tmp/e7-check.jpg';
      try { await page.screenshot({ path: shot, type: 'jpeg', quality: 65 }); } catch {}
      ok('截图已生成', fs.existsSync(shot), shot);

      // 松开 F 后留在原地
      await page.keyboard.press('KeyF');
      st = await waitSnap(s => s.props.some(p => p.id === chairA.id && !p.grabbed), 3000);
      const cRel = st.props.find(p => p.id === chairA.id);
      ok('按 F 松开候诊椅', !!cRel && cRel.grabbed === false);
      await page.evaluate(() => window.__bddTest.setPlayer(0, -20, 0));
      await page.waitForTimeout(500);
      st = await snap();
      const cRel2 = st.props.find(p => p.id === chairA.id);
      const drift = Math.hypot(cRel2.x - cRel.x, cRel2.z - cRel.z);
      ok('松开后椅子留在原地', drift < 0.3, `drift=${drift.toFixed(2)}`);

      // 朝墙推：抓住后一直朝 +x 走，椅子被边界拦住
      await page.evaluate(({ x, z }) => window.__bddTest.setPlayer(x - 0.85, z, Math.PI / 2), { x: cRel2.x, z: cRel2.z });
      await page.waitForTimeout(400);
      await page.keyboard.press('KeyF');
      st = await waitSnap(s => s.props.some(p => p.id === chairA.id && p.grabbed), 3000);
      const grabbedWall = st.props.find(p => p.id === chairA.id);
      ok('再次抓住候诊椅（推墙测试）', !!grabbedWall && grabbedWall.grabbed === true);
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(2200);
      await page.keyboard.up('KeyW');
      await page.waitForTimeout(300);
      st = await snap();
      const cWall = st.props.find(p => p.id === chairA.id);
      ok('朝墙推椅子被边界拦住不穿墙', cWall.x <= 4.5 - chairDef.boundsPad + 0.03 && cWall.x > 3.0, `x=${cWall.x.toFixed(2)} playerX=${st.player.x.toFixed(2)}`);
      ok('推墙后椅子仍在走廊内', Math.abs(cWall.x) <= 4.16 && Math.abs(cWall.z) <= 72, `(${cWall.x.toFixed(2)},${cWall.z.toFixed(2)})`);

      // 冲撞敌人：抓住椅子撞向前方敌人，敌人掉血或倒地
      await page.evaluate(() => { window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 }); });
      const victimId = await page.evaluate(() => window.__bddTest.spawnEnemyNear('family', 2.3));
      st = await waitSnap(s => s.enemies.some(e => e.id === victimId), 2000);
      const v0 = st.enemies.find(e => e.id === victimId);
      let rammed = null;
      await page.keyboard.down('KeyW');
      for (let i = 0; i < 30; i++) {
        await page.waitForTimeout(150);
        st = await snap();
        rammed = st.enemies.find(e => e.id === victimId);
        if (!rammed || rammed.dead || rammed.hp < v0.hp) break;
      }
      await page.keyboard.up('KeyW');
      ok('抓住候诊椅冲撞敌人造成伤害', !!rammed && (rammed.dead || v0.hp - rammed.hp >= 1), rammed ? `hp ${v0.hp}->${rammed.dead ? 'dead' : rammed.hp}` : 'missing');

      // 结算重开：椅子回到出生点且解除抓取
      // forceShowResult 同步插入结算按钮；同一页面任务里直接点击真实按钮，
      // 避免 CI 渲染负载下额外的可见性等待超时。
      await page.evaluate(() => {
        window.__bddTest.forceShowResult(true);
        const restart = document.querySelector('#btnRestart');
        if (!(restart instanceof HTMLButtonElement)) throw new Error('结算重开按钮未生成');
        restart.click();
      });
      st = await waitSnap(s => {
        const props = s.props.filter(p => p.kind === 'chair');
        return props.length === 3 && SPAWNS.every(([sx, sz]) => props.some(p => Math.hypot(p.x - sx, p.z - sz) < 0.05)) && props.every(p => !p.grabbed);
      }, 12000);
      const chairsAfter = st.props.filter(p => p.kind === 'chair');
      const back = chairsAfter.length === 3 && SPAWNS.every(([sx, sz]) => chairsAfter.some(p => Math.hypot(p.x - sx, p.z - sz) < 0.05));
      ok('重开后 3 把椅子回到出生点', back, chairsAfter.map(p => `(${p.x.toFixed(2)},${p.z.toFixed(2)})`).join(' '));
      ok('重开后无抓取状态', chairsAfter.every(p => !p.grabbed));
    }
    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
    try { fs.unlinkSync('/tmp/e7-check.jpg'); } catch {}
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}
console.log(fail === 0 ? '\n==== E7 检查通过 ====' : '\n==== ' + fail + ' 项失败 ====');
process.exit(fail === 0 ? 0 : 1);
