// E2 检查：关键房间交互（可推隔离屏风：能推、能挡路、能进快照）。
// 纯逻辑（pushables.js）：screen 类型参数、生成/抓住/松开、掩体判定 screenCoverFor、
//   未知类型仍抛错、旧 cart/therapy 不回归。
// 静态接线：PUSHABLE_MARK 屏风条、buildScreenMesh、initPushables 生成点、快照 screenCover。
// 无头浏览器（?low&test=1）：进自由活动 → 快照 props 含 kind=screen → 传送到屏风旁按 F 抓住 →
//   移动时屏风跟随（距离变化）→ 松开 → 走到屏风掩体半径内快照 screenCover 非空；无页面错误。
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
ok('三种设备类型齐全', ['cart', 'therapy_unit', 'screen'].every(k => !!PUSHABLE_KINDS[k]));
ok('屏风标 isScreen', PUSHABLE_KINDS.screen.isScreen === true);
ok('屏风比小车重、比理疗仪轻', PUSHABLE_KINDS.screen.mass > PUSHABLE_KINDS.cart.mass && PUSHABLE_KINDS.screen.mass < PUSHABLE_KINDS.therapy_unit.mass);
ok('屏风撞击弱于理疗仪', PUSHABLE_KINDS.screen.ramDamage < PUSHABLE_KINDS.therapy_unit.ramDamage);
{
  const s = createPushableSystem({ boundsAt: () => true });
  const p = s.spawn('screen', { x: 0, z: 0 });
  ok('屏风生成参数', p.kind === 'screen' && p.radius === PUSHABLE_KINDS.screen.radius && p.pos.x === 0);
  ok('掩体判定：近处命中', !!s.screenCoverFor({ x: 1, z: 0 }, 0.34));
  ok('掩体判定：远处为 null', s.screenCoverFor({ x: 9, z: 9 }, 0.34) === null);
  ok('屏风可抓住', s.grab(p.id) === true && !!s.grabbed);
  ok('屏风可松开', !!s.release() && !s.grabbed);
}
{
  const s = createPushableSystem({ boundsAt: () => true });
  let threw = false;
  try { s.spawn('nope', { x: 0, z: 0 }); } catch { threw = true; }
  ok('未知设备类型仍抛错', threw);
  const c = s.spawn('cart', { x: 0, z: 0 });
  ok('小车掩体判定不误判（非屏风）', s.screenCoverFor({ x: c.pos.x + 0.5, z: c.pos.z }, 0.34) === null);
}

/* ---------- 2. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const wiring = [
  ['界面标记含屏风', mainSrc.includes("screen: { label: '隔离屏风'")],
  ['屏风 mesh 构建', mainSrc.includes('function buildScreenMesh()')],
  ['生成点含屏风', mainSrc.includes("['screen', { x: -30, z: 40 }]")],
  ['mesh 选择含 screen', mainSrc.includes("kind === 'screen' ? buildScreenMesh()")],
  ['快照带 screenCover', mainSrc.includes('screenCover: (() =>')],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 3. 无头浏览器实测 ---------- */
const port = 5337;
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
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(base + '?low&test=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });
    await page.click('#btnSandbox');
    for (let i = 0; i < 40; i++) {
      const st0 = await page.evaluate(() => window.__bddTest.snapshot());
      if (st0.state === 'playing') break;
      await page.waitForTimeout(250);
    }
    const snap = () => page.evaluate(() => window.__bddTest.snapshot());
    let st = await snap();
    const scr = st.props.find(p => p.kind === 'screen');
    ok('场景中生成隔离屏风', !!scr, scr && `${scr.x},${scr.z}`);
    ok('快照含 screenCover 字段', 'screenCover' in st);

    if (scr) {
      // 传送到屏风旁并按 F 抓住
      await page.evaluate(([x, z]) => window.__bddTest.setPlayer(x + 1.2, z, 0), [scr.x, scr.z]);
      await page.waitForTimeout(500);
      await page.keyboard.press('KeyF');
      await page.waitForTimeout(800);
      st = await snap();
      const scr2 = st.props.find(p => p.kind === 'screen');
      ok('按 F 抓住屏风', !!scr2 && scr2.grabbed === true, scr2 && String(scr2.grabbed));
      // 抓住状态下把玩家挪到屏风另一侧一段距离，屏风应跟随过去（update 的绑定逻辑）
      const bx = scr2.x, bz = scr2.z;
      // 朝走廊里走一段：先面向 +z（yaw=0 正前），按 W 推行 2.5 秒
      await page.evaluate(([x, z]) => window.__bddTest.setPlayer(x, z, 0), [bx, bz]);
      await page.keyboard.down('KeyW');
      await page.waitForTimeout(2500);
      await page.keyboard.up('KeyW');
      st = await snap();
      const scr3 = st.props.find(p => p.kind === 'screen');
      const moved = Math.hypot(scr3.x - bx, scr3.z - bz);
      ok('推行时屏风跟随移动', moved > 0.15 && scr3.grabbed === true, `moved=${moved.toFixed(2)} grabbed=${scr3.grabbed}`);
      // 松开
      await page.keyboard.press('KeyF');
      await page.waitForTimeout(500);
      st = await snap();
      const scr4 = st.props.find(p => p.kind === 'screen');
      ok('按 F 松开屏风', !!scr4 && scr4.grabbed === false);
      // 走到屏风旁掩体半径内
      await page.evaluate(([x, z]) => window.__bddTest.setPlayer(x + 1.0, z, 0), [scr4.x, scr4.z]);
      await page.waitForTimeout(600);
      st = await snap();
      ok('屏风掩体判定在快照中命中', !!st.screenCover && st.screenCover.propId === scr4.id, JSON.stringify(st.screenCover));
      const shot = '/tmp/e2-check.jpg';
      try { await page.screenshot({ path: shot, type: 'jpeg', quality: 65 }); } catch {}
      ok('截图已生成', fs.existsSync(shot));
      try { fs.unlinkSync(shot); } catch {}
    }
    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}

console.log(fail === 0 ? '\n==== 房间交互检查通过 ====' : `\n==== ${fail} 项失败 ====`);
process.exit(fail === 0 ? 0 : 1);
