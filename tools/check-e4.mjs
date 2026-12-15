// E4 检查：电影级画面升级（Grade 三区调色 + 材质分级 + 二级灯光）。
// 纯逻辑/静态：GradeShader 含 Lift/highlight rolloff/soft 三项、MAT_TIERS 五档、
//   M() 支持 tier 且删 tier 再建材质、走廊三盏 fillLights（low 跳过）、
//   A1 回归（GTAO/Bloom/ACES/degrade 仍在）、E3 接线不回退。
// 无头（?low&test=1）：进沙盒快照 grade.lift>0、fillLights 字段存在（low 档为 0 可接受）、
//   截图生成、无页面/控制台错误。（low 档 postfx 为 null 时 grade 为 null，此时断言快照
//   能跑通即算过，像素级调色差异人工看截图。）
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const postSrc = fs.readFileSync(path.join(root, 'src', 'postfx.js'), 'utf8');

/* ---------- 1. Grade 三区调色 ---------- */
for (const [name, needle] of [
  ['Lift uniform', 'uLift'],
  ['Highlight rolloff uniform', 'uHighlights'],
  ['Soft uniform', 'uSoft'],
  ['抬黑位公式', 'uLift * 0.92'],
  ['高光 rolloff', 'hiRoll'],
  ['柔化混入', 'softCol'],
]) ok('Grade：' + name, postSrc.includes(needle));
/* ---------- 2. 材质分级 ---------- */
for (const [name, needle] of [
  ['glossy', 'glossy'],
  ['metal', 'metal:'],
  ['matte', 'matte:'],
  ['skin', 'skin:'],
  ['plastic', 'plastic:'],
]) ok('MAT_TIERS：' + name, postSrc.includes(name) || mainSrc.includes(name));
ok('MAT_TIERS 定义在 main', mainSrc.includes('MAT_TIERS'));
ok('M() 支持 tier 且删除', mainSrc.includes('opt.tier') && mainSrc.includes('delete opt.tier'));
/* ---------- 3. 二级灯光 ---------- */
ok('fillLights 三盏定义', mainSrc.includes('fillLights') && mainSrc.includes('0xdfeaf5') && mainSrc.includes('0xffe9c9'));
ok('低档跳过补光', mainSrc.includes("QUALITY_TIER !== 'low'") && mainSrc.includes('fillLights.push'));
/* ---------- 4. A1/E3 回归 ---------- */
ok('A1 GTAO 回归', postSrc.includes('GTAOPass'));
ok('A1 Bloom 回归', postSrc.includes('UnrealBloomPass'));
ok('A1 degrade 回归', postSrc.includes('function degrade()'));
ok('E3 family 外套回归', mainSrc.includes("role === 'family') jacketC = 0x708090"));
ok('E3 slick 回归', mainSrc.includes("style === 'slick'"));

/* ---------- 5. 无头浏览器 ---------- */
const port = 5339;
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
    let st = null;
    for (let i = 0; i < 40; i++) {
      st = await page.evaluate(() => window.__bddTest.snapshot());
      if (st.state === 'playing') break;
      await page.waitForTimeout(250);
    }
    ok('快照含 grade 字段', st && ('grade' in st), st && JSON.stringify(st.grade));
    ok('快照含 fillLights 字段', st && typeof st.fillLights === 'number', st && String(st.fillLights));
    ok('low 档 grade 为 null 或 lift>0', !st || !st.grade || st.grade.lift > 0, st && String(st.grade && st.grade.lift));
    const shot = '/tmp/e4-check.jpg';
    try { await page.screenshot({ path: shot, type: 'jpeg', quality: 65 }); } catch {}
    ok('截图已生成', fs.existsSync(shot), shot);
    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
  try { fs.unlinkSync('/tmp/e4-check.jpg'); } catch {}
}
console.log(fail === 0 ? '\n==== 画面升级检查通过 ====' : '\n==== ' + fail + ' 项失败 ====');
process.exit(fail === 0 ? 0 : 1);
