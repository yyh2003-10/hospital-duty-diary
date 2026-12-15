// E3 检查：其余敌人外观统一（family/drunk/chief/boss 专属外观）。
// 背景：E1 做 scammer 专属；E2 做可推屏风。E3 补齐其余 4 类：
//   chief 白大褂+肩章+保温杯（已有作回归）、boss 大肚+腰带+金表链+文件夹（已有作回归）；
//   family 探视蓝灰外套 0x708090 + 陪护证 + 忧虑疲惫脸（worry/underEye）；
//   drunk 旧绿夹克 + 大背头 slick + 解酒茶杯 + 三纽扣 + 红鼻子（回归）。
// 纯逻辑：enemy_motion 四类步态/受击姿态互不相同。
// 静态接线：专属色/发型/脸参数/道具挂载。
// 无头：spawnEnemyNear 四类 -> 快照 role 正确、满血、无页面错误、截图。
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
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');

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
  const snap = (type, kind) => {
    const r = rig(); const calls = [];
    for (let i = 0; i < 14; i++) {
      if (kind === 'walk') animateEnemyWalk(r, 0.4 + i * 0.6, type, 1, (rg, ph, a, s) => calls.push([a, s]));
      else animateEnemyStagger(r, type, 1, 1 + i * 0.1);
    }
    return [r.upper.rotation.x, r.upper.rotation.z, r.armR.rotation.x, r.root.position.y].map(v => +v.toFixed(3)).join(',');
  };
  const types = ['family', 'drunk', 'chief', 'boss'];
  const walks = new Set(types.map(t => snap(t, 'walk')));
  const stags = new Set(types.map(t => snap(t, 'stag')));
  ok('四类步态姿态互不相同', walks.size === 4, [...walks].join(' | '));
  ok('四类受击姿态互不相同', stags.size === 4, [...stags].join(' | '));
  const drunk = rig(); const calls = [];
  animateEnemyWalk(drunk, 1.0, 'drunk', 1, (...a) => calls.push(a));
  ok('drunk 步态有专属步幅参数', calls.length === 1 && typeof calls[0][2] === 'number', JSON.stringify(calls[0] && calls[0].slice(2)));
  ok('敌人数据齐全', ['family', 'drunk', 'chief', 'boss'].every(t => ENEMY_DEFS[t] && ENEMY_DEFS[t].hp > 0));
}
const wire = (name, pass) => ok('接线：' + name, !!pass);
wire('family 探视蓝灰外套 0x708090', mainSrc.includes("role === 'family') jacketC = 0x708090"));
wire('drunk 旧绿夹克 0x5c8a4e', mainSrc.includes("role === 'drunk') jacketC = 0x5c8a4e"));
wire('chief 白大褂 0xf2f2ec', mainSrc.includes("role === 'chief') jacketC = 0xf2f2ec"));
wire('family 袖管 0x708090', mainSrc.includes("role === 'family' ? 0x708090 : isOrderly"));
wire('drunk 专属裤色', mainSrc.includes("role === 'drunk' ? 0x4a4038"));
wire('family 专属裤色', mainSrc.includes("role === 'family' ? 0x54595f"));
wire('faceOpt worry 仅 family', mainSrc.includes("worry: role === 'family'"));
wire('faceOpt underEye family/drunk', mainSrc.includes("underEye: role === 'family' ? 0x8a6f5f : role === 'drunk' ? 0xc9a24a : null"));
wire('忧虑眉代码', mainSrc.includes('opt.worry ? 0.09'));
wire('drunk 大背头 slick 发型', mainSrc.includes("hairStyle = 'slick'") && mainSrc.includes("style === 'slick'"));
wire('family 陪护证', mainSrc.includes('escortTag'));
wire('drunk 解酒茶杯', mainSrc.includes('teaCup'));
wire('drunk 酒瓶回归', mainSrc.includes('attachR.add(bt)'));
wire('chief 保温杯回归', mainSrc.includes("role === 'chief') { // 保温杯"));
wire('boss 文件夹回归', mainSrc.includes("role === 'boss') { // 文件夹"));
wire('boss 大肚+金表链回归', mainSrc.includes('const chain') && mainSrc.includes('副院长大肚'));

const port = 5338;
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
      const st = await page.evaluate(() => window.__bddTest.snapshot());
      if (st.state === 'playing') break;
      await page.waitForTimeout(250);
    }
    for (const t of ['family', 'drunk', 'chief', 'boss']) {
      await page.evaluate((type) => { window.__bddTest.spawnEnemyNear(type, 2.6); }, t);
      await page.waitForTimeout(400);
    }
    await page.waitForTimeout(800);
    const st = await page.evaluate(() => window.__bddTest.snapshot());
    for (const t of ['family', 'drunk', 'chief', 'boss']) {
      const e = st.enemies.find(x => x.type === t);
      ok(t + ' 刷怪 role 正确且满血', !!e && e.hp === e.maxHp && e.role === t, e && (e.role + ' ' + e.hp + '/' + e.maxHp));
    }
    const shot = '/tmp/e3-check.jpg';
    try { await page.screenshot({ path: shot, type: 'jpeg', quality: 65 }); } catch {}
    ok('截图已生成', fs.existsSync(shot), shot);
    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
  try { fs.unlinkSync('/tmp/e3-check.jpg'); } catch {}
}
console.log(fail === 0 ? '\n==== 外观统一检查通过 ====' : '\n==== ' + fail + ' 项失败 ====');
process.exit(fail === 0 ? 0 : 1);
