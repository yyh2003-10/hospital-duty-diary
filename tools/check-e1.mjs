// E1 检查：对手差异化（号贩子专属外观/动作）+ 班次血量倍率真正注入。
// 纯逻辑（enemy_motion.js + data.js）：scammer 步态与其它类型不同、受击姿态不同、
//   步幅压得更小（baseWalk amp 记录）、scammer 数据仍为高速薄血。
// 静态接线：spawnEnemy 用 role 'scammer'、专属配色/帽子/小喇叭、攻击动作分支、
//   血量倍率注入、knockScale。
// 无头浏览器（?low&test=1）：
//   自由活动 spawnEnemyNear('scammer') → 快照 role==='scammer'、maxHp===ceil(65*1)；
//   setRecordWins(2)（忙碌夜班）+ applyShiftForTest → 再刷 scammer，maxHp 为 65*1.25=81（四舍五入 81）；
//   再刷 family 验证倍率对所有类型生效（90*1.25=113）。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { animateEnemyWalk, animateEnemyStagger } from '../src/enemy_motion.js';
import { ENEMY_DEFS } from '../src/data.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

/* ---------- 1. 纯逻辑：号贩子步态与受击 ---------- */
function rig() {
  return {
    upper: { rotation: { x: 0, z: 0 } },
    root: { position: { y: 0 } },
    baseY: 0,
    armR: { rotation: { x: 0 } }, armL: { rotation: { x: 0 } },
    elbowR: { rotation: { x: 0 } }, elbowL: { rotation: { x: 0 } },
  };
}
{
  const calls = [];
  const r = rig();
  animateEnemyWalk(r, 1.4, 'scammer', 1, (...args) => calls.push(args));
  ok('号贩子步态调用基础步态且步幅更小', calls.length === 1 && calls[0][2] < 1 && calls[0][3] < 1, JSON.stringify(calls[0]));
  ok('号贩子步态身体前倾（多次调用后）', (() => { for (let i = 0; i < 12; i++) animateEnemyWalk(r, 1.4, 'scammer', 1, () => {}); return r.upper.rotation.x > 0.1; })(), String(r.upper.rotation.x));
  ok('号贩子步态有左右晃', Math.abs(r.upper.rotation.z) > 0.01, String(r.upper.rotation.z));
}
{
  const fam = rig(); const sca = rig();
  animateEnemyWalk(fam, 1.4, 'family', 1, () => {});
  animateEnemyWalk(sca, 1.4, 'scammer', 1, () => {});
  ok('号贩子步态与家属不同', fam.upper.rotation.x !== sca.upper.rotation.x || fam.upper.rotation.z !== sca.upper.rotation.z);
}
{
  const a = rig(), b = rig();
  animateEnemyStagger(a, 'scammer', 1, 0.5);
  animateEnemyStagger(b, 'family', 1, 0.5);
  ok('号贩子受击姿态与家属不同', a.upper.rotation.x !== b.upper.rotation.x || a.armR.rotation.x !== b.armR.rotation.x);
  ok('号贩子受击低身后仰', a.root.position.y < 0, String(a.root.position.y));
}
ok('号贩子数据仍为高速薄血', ENEMY_DEFS.scammer.speed > ENEMY_DEFS.family.speed && ENEMY_DEFS.scammer.hp < ENEMY_DEFS.family.hp && ENEMY_DEFS.scammer.evasive === true);

/* ---------- 2. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const wiring = [
  ['spawnEnemy 用 scammer 专属 role', mainSrc.includes("type === 'scammer' ? 'scammer'")],
  ['不再用深色压暗冒充号贩子', !mainSrc.includes('(rig.mats || [])')],
  ['专属配色（橙红夹克+绿裤）', mainSrc.includes("role === 'scammer') jacketC = 0xb8532f") && mainSrc.includes("role === 'scammer' ? 0x2e4a3e")],
  ['鸭舌帽发型分支', mainSrc.includes("role === 'scammer') hairStyle = 'cap'") && mainSrc.includes("style === 'cap'")],
  ['小喇叭道具', mainSrc.includes('rig.screamHorn = horn')],
  ['攻击预警含 scammer', mainSrc.includes("'chief', 'boss', 'scammer'")],
  ['班次血量倍率注入', mainSrc.includes('taskMgr.shift.enemyHpMul')],
  ['快照含 role/maxHp', mainSrc.includes('role: e.rig.role') && mainSrc.includes('maxHp: e.maxHp')],
  ['号贩子攻击动作分支', mainSrc.includes('armR: -1.15') && mainSrc.includes("e.type === 'scammer'")],
  ['号贩子击退更远', mainSrc.includes("e.type === 'scammer' ? 1.35")],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 3. 无头浏览器实测 ---------- */
const port = 5336;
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
    // 等进入 playing
    for (let i = 0; i < 40; i++) {
      const st = await page.evaluate(() => window.__bddTest.snapshot());
      if (st.state === 'playing') break;
      await page.waitForTimeout(250);
    }
    // 普通班刷号贩子
    await page.evaluate(() => { window.__bddTest.spawnEnemyNear('scammer', 2.4); });
    await page.waitForTimeout(800);
    let st = await page.evaluate(() => window.__bddTest.snapshot());
    const sca = st.enemies.find(e => e.type === 'scammer');
    ok('普通班号贩子 role 专属', !!sca && sca.role === 'scammer', sca && sca.role);
    ok('普通班号贩子满血 65', !!sca && sca.maxHp === 65 && sca.hp === 65, sca && `${sca.hp}/${sca.maxHp}`);

    // 切到忙碌夜班（wins=2，倍率 1.25）再刷
    await page.evaluate(() => { window.__bddTest.setRecordWins(2); window.__bddTest.applyShiftForTest(); });
    await page.evaluate(() => { window.__bddTest.spawnEnemyNear('scammer', 2.4); window.__bddTest.spawnEnemyNear('family', 2.8); });
    await page.waitForTimeout(800);
    st = await page.evaluate(() => window.__bddTest.snapshot());
    const sca2 = st.enemies.filter(e => e.type === 'scammer').pop();
    const fam2 = st.enemies.find(e => e.type === 'family');
    ok('忙碌夜班号贩子血量×1.25', !!sca2 && sca2.maxHp === Math.round(65 * 1.25), sca2 && String(sca2.maxHp));
    ok('忙碌夜班家属血量同步×1.25', !!fam2 && fam2.maxHp === Math.round(90 * 1.25), fam2 && String(fam2.maxHp));

    // 截图取证（临时目录，检查后删除）
    const shot = '/tmp/e1-check.jpg';
    try { await page.screenshot({ path: shot, type: 'jpeg', quality: 65 }); } catch {}
    ok('截图已生成', fs.existsSync(shot), shot);

    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
  try { fs.unlinkSync('/tmp/e1-check.jpg'); } catch {}
}

console.log(fail === 0 ? '\n==== 对手差异化检查通过 ====' : `\n==== ${fail} 项失败 ====`);
process.exit(fail === 0 ? 0 : 1);
