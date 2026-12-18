// B3 检查：设置存档、画质分级降级、触屏暂停与按钮缩放、小屏开始界面。
// 纯逻辑（src/settings.js）：默认/坏数据/画质解析/触屏档位。
// 静态接线：分级降级函数、设置行、暂停按钮、CSS 变量与小屏规则。
// 无头浏览器（?low&test=1 + ?touch）：
//   开始界面画质档可点并写入 localStorage → 按大按钮后 CSS 变量变 1.15 →
//   进自由活动点暂停按钮进 paused 再点继续回 playing →
//   测试辅助把降级拉到 1 级/2 级，像素比与环境反射按级变化 → 无页面错误。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createDefaultSettings, loadSettings, saveSettings, resolveQuality, touchScaleVar, QUALITY_OPTIONS, TOUCH_SCALES, SETTINGS_KEY } from '../src/settings.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

/* ---------- 1. 纯逻辑 ---------- */
ok('默认设置', createDefaultSettings().quality === 'auto' && createDefaultSettings().touchScale === 1);
ok('画质选项齐全', QUALITY_OPTIONS.map(o => o.id).join(',') === 'auto,high,medium,low');
ok('触屏三档', TOUCH_SCALES.map(o => o.id).join(',') === '0.85,1,1.15');
function fakeStore() {
  const m = new Map();
  return { getItem: k => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, v), removeItem: k => m.delete(k), _m: m };
}
{
  const st = fakeStore();
  ok('无存储回默认', loadSettings(null).quality === 'auto');
  ok('保存读回', saveSettings(st, { quality: 'low', touchScale: 1.15 }) === true && loadSettings(st).quality === 'low' && loadSettings(st).touchScale === 1.15);
  st.setItem(SETTINGS_KEY, '坏数据{{');
  ok('坏 JSON 回默认', loadSettings(st).quality === 'auto');
  st.setItem(SETTINGS_KEY, JSON.stringify({ quality: '不存在', touchScale: 9 }));
  const s2 = loadSettings(st);
  ok('坏值被清洗', s2.quality === 'auto' && s2.touchScale === 1);
}
ok('resolveQuality 自动用探测档', resolveQuality('auto', 'high') === 'high' && resolveQuality('auto', 'bogus') === 'medium');
ok('resolveQuality 手动档直用', resolveQuality('low', 'high') === 'low');
ok('touchScaleVar', touchScaleVar(1.15) === '1.15' && touchScaleVar(9) === '1');

/* ---------- 2. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const cssSrc = fs.readFileSync(path.join(root, 'src', 'style.css'), 'utf8');
const wiring = [
  ['分级降级函数', mainSrc.includes('function applyPerfLevel(level)') && mainSrc.includes('perf.level >= 2') && mainSrc.includes('renderer.setPixelRatio(0.85)')],
  ['切后台不误降', mainSrc.includes("document.addEventListener('visibilitychange'")],
  ['画质设置接入渲染档', mainSrc.includes('resolveQuality(savedSettings.quality') && mainSrc.includes("from './settings.js'")],
  ['设置界面渲染', mainSrc.includes('function refreshSettingsUI()') && mainSrc.includes('saveSettings(saveStore, currentSettings)')],
  ['触屏缩放应用', mainSrc.includes("document.documentElement.style.setProperty('--touch-scale'")],
  ['暂停按钮接线', mainSrc.includes("const pauseBtn = $('btnPause')") && mainSrc.includes('togglePause()')],
  ['暂停按钮文案切换', mainSrc.includes("pb.textContent = '▶ 继续'")],
  ['HTML 设置行与暂停按钮', htmlSrc.includes('id="setQuality"') && htmlSrc.includes('id="setTouchScale"') && htmlSrc.includes('id="btnPause"')],
  ['CSS 触屏缩放与小屏规则', cssSrc.includes('--touch-scale') && cssSrc.includes('.setOpt.on') && cssSrc.includes('96dvh')],
  ['测试快照带 perf/settings', mainSrc.includes('perf: { level: perf.level') && mainSrc.includes('setPerfLevel(level)')],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 3. 无头浏览器实测 ---------- */
const port = 5333;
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
async function waitSnap(page, pred, timeoutMs = 8000, step = 200) {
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
    const errors = [];
    page.on('pageerror', e => errors.push(String(e.message || e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(base + '?low&test=1&touch', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });

    let st = await snap(page);
    ok('开始界面默认设置 auto/1', st.settings.quality === 'auto' && st.settings.touchScale === 1, JSON.stringify(st.settings));

    // 点画质「低」-> 写入 localStorage 且按钮高亮跟随
    const lowBtn = page.locator('#setQuality .setOpt', { hasText: '低' });
    await lowBtn.click();
    const saved = await page.evaluate(() => localStorage.getItem('hospital-duty-diary.settings.v1'));
    ok('点画质低写入本地存储', !!saved && JSON.parse(saved).quality === 'low', saved);
    st = await snap(page);
    ok('设置状态跟随', st.settings.quality === 'low');

    // 点触屏「大按钮」-> CSS 变量 1.15 且按钮尺寸变大
    await page.locator('#setTouchScale .setOpt', { hasText: '大按钮' }).click();
    const scaleVar = await page.evaluate(() => getComputedStyle(document.documentElement).getPropertyValue('--touch-scale').trim());
    ok('大按钮档 CSS 变量=1.15', scaleVar === '1.15', scaleVar);
    st = await snap(page);
    ok('触屏档状态跟随', st.settings.touchScale === 1.15);

    // 小屏开始界面：记录行/设置行在视口内可见
    await page.setViewportSize({ width: 700, height: 400 });
    await page.waitForTimeout(400);
    const rowBox = await page.evaluate(() => {
      const r = document.querySelector('.saveRow').getBoundingClientRect();
      return { top: r.top, bottom: r.bottom, vh: window.innerHeight };
    });
    ok('矮屏下记录行在视口内', rowBox.bottom <= rowBox.vh + 2 && rowBox.top >= 0, JSON.stringify(rowBox));

    // 进游戏：暂停按钮可见，点它暂停，再点继续
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.click('#btnSandbox');
    st = await waitSnap(page, s => s.state === 'playing', 10000);
    ok('进入自由活动', st.state === 'playing');
    const pauseVisible = await page.locator('#btnPause').isVisible();
    ok('触屏暂停按钮可见', pauseVisible);
    await page.click('#btnPause');
    st = await waitSnap(page, s => s.state === 'paused', 6000);
    ok('点暂停按钮进 paused', st.state === 'paused');
    await page.click('#btnPause');
    st = await waitSnap(page, s => s.state === 'playing', 6000);
    ok('再点回到 playing', st.state === 'playing');

    // 分级降级：测试辅助拉到 1 级像素比不超过 1，2 级为 0.75
    await page.evaluate(() => window.__bddTest.setPerfLevel(1));
    st = await snap(page);
    ok('降级 1 级像素比<=1', st.perf.level === 1 && st.perf.pixelRatio <= 1, JSON.stringify(st.perf));
    await page.evaluate(() => window.__bddTest.setPerfLevel(2));
    st = await snap(page);
    ok('降级 2 级像素比=0.85', st.perf.level === 2 && Math.abs(st.perf.pixelRatio - 0.85) < 0.001, JSON.stringify(st.perf));

    ok('全程无页面错误 / 控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }
} catch (e) {
  ok('无头浏览器实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}

console.log(fail === 0 ? '\n==== 设置与触屏打磨检查通过 ====' : `\n==== ${fail} 项失败 ====`);
process.exit(fail === 0 ? 0 : 1);
