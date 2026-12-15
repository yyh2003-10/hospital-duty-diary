// 页面冒烟：开页面 → 点“开始实习”进游戏 → 走几步（W/A/S/D）→ 挥几下（J 三连）→
// 检查控制台无报错、加载失败数限值内、无未捕获异常。
//
// 只用真实键盘与 DOM 状态判定，不在游戏里加测试接口。
// 浏览器：优先 playwright-core 自带 Chromium（CI 装），没有则回退系统 Chrome。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const smokePort = 5319;
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};
const sysChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';

function freePort() {
  if (process.platform !== 'win32') return;
  try {
    execSync(`powershell.exe -NoProfile -Command "Get-NetTCPConnection -LocalPort ${smokePort} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"`, { stdio: 'ignore' });
  } catch {}
}
freePort();

const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const server = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(smokePort), '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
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

const base = `http://127.0.0.1:${smokePort}/`;
let browser;
try {
  if (!(await waitServer(base))) {
    ok('dev server 启动', false, serverOut.slice(-600));
    process.exit(1);
  }
  ok('dev server 启动', true, base);

  const args = ['--no-sandbox', '--disable-gpu-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
  if (process.env.CI_PLAYWRIGHT_PW_BIN || process.env.PW_BROWSER_BIN) {
    const exe = process.env.CI_PLAYWRIGHT_PW_BIN || process.env.PW_BROWSER_BIN;
    browser = await chromium.launch({ headless: true, args, executablePath: exe });
    ok('浏览器启动（playwright 安装版）', true, exe);
  } else {
    try {
      browser = await chromium.launch({ headless: true, args });
      ok('浏览器启动（playwright 自带 chromium）', true);
    } catch (e1) {
      try {
        browser = await chromium.launch({ headless: true, args, executablePath: sysChrome });
        ok('浏览器启动（系统 Chrome）', true, sysChrome);
      } catch (e2) {
        ok('浏览器启动', false, String(e1 && e1.message || e1).slice(0, 250) + ' | ' + String(e2 && e2.message || e2).slice(0, 250));
        process.exit(1);
      }
    }
  }

  const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
  const page = await ctx.newPage();
  const errors = [], badResponses = [], consoleErrors = [];
  page.on('pageerror', e => errors.push(String(e && e.message || e)));
  page.on('response', r => { if (r.status() >= 400) badResponses.push(r.url() + ' ' + r.status()); });
  page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });

  // 冒烟固定强制低画质档：软件渲染下跳过后期管线，保证 CI 能稳定截到画面
  await page.goto(base + '?low', { waitUntil: 'domcontentloaded', timeout: 60000 });
  ok('页面打开', true);

  const panel = page.locator('#overlay .panel');
  const titleVisible = await panel.locator('.title').isVisible().catch(() => false);
  ok('标题页显示游戏名', titleVisible, await panel.locator('.title').textContent().catch(() => ''));
  const startVisible = await page.locator('#btnStart').isVisible().catch(() => false);
  ok('“开始实习”按钮可见', startVisible);
  const overlayBefore = await page.evaluate(() => getComputedStyle(document.getElementById('overlay')).display);
  ok('进入前 overlay 可见', overlayBefore === 'flex', overlayBefore);

  await page.click('#btnStart');
  let entered = false;
  try {
    await page.waitForFunction(() => {
      const ov = document.getElementById('overlay');
      const hidden = ov && getComputedStyle(ov).display === 'none';
      const bodyPlaying = document.body.classList.contains('playing');
      const dlg = document.getElementById('dialog');
      const dlgVisible = dlg && getComputedStyle(dlg).display !== 'none' && dlg.offsetParent !== null;
      return hidden && (bodyPlaying || dlgVisible);
    }, { timeout: 10000 });
    entered = true;
    ok('点开始后进游戏（overlay 隐藏 + playing/对话）', true);
  } catch {
    ok('点开始后进游戏（overlay 隐藏 + playing/对话）', false);
    const diag = await page.evaluate(() => ({
      overlay: getComputedStyle(document.getElementById('overlay')).display,
      bodyClass: document.body.className,
      dialogDisplay: getComputedStyle(document.getElementById('dialog')).display,
    })).catch(() => ({}));
    console.log('  DIAG', JSON.stringify(diag));
  }

  // 剧情模式先播对话：点跳过/推进到可操作
  const deadline = Date.now() + 6000;
  while (Date.now() < deadline) {
    const vis = await page.evaluate(() => {
      const d = document.getElementById('dialog');
      return !!(d && getComputedStyle(d).display !== 'none' && d.offsetParent !== null);
    }).catch(() => false);
    if (!vis) break;
    try { await page.locator('#dlgSkip').click({ timeout: 500 }); } catch {}
    try { await page.locator('#dlgBox').click({ timeout: 500 }); } catch {}
    await page.waitForTimeout(250);
  }
  const playingNow = await page.evaluate(() => document.body.classList.contains('playing')).catch(() => false);
  ok('可操作状态 body.playing', playingNow && entered);

  async function shotKey() {
    // CI 的软件渲染较慢，截图超时放宽到 90 秒
    const buf = await page.screenshot({ type: 'png', timeout: 90000 });
    return { len: buf.length, mid: buf.subarray(buf.length >> 1, (buf.length >> 1) + 64).toString('base64') };
  }
  const before = await shotKey();
  await page.keyboard.down('KeyW'); await page.waitForTimeout(500); await page.keyboard.up('KeyW');
  await page.keyboard.down('KeyA'); await page.waitForTimeout(350); await page.keyboard.up('KeyA');
  await page.keyboard.down('KeyD'); await page.waitForTimeout(350); await page.keyboard.up('KeyD');
  await page.keyboard.down('KeyS'); await page.waitForTimeout(350); await page.keyboard.up('KeyS');
  const afterWalk = await shotKey();
  ok('按 WASD 移动后画面变化', before.len !== afterWalk.len || before.mid !== afterWalk.mid, `len ${before.len}->${afterWalk.len}`);

  const beforeAtk = await shotKey();
  for (let i = 0; i < 3; i++) { await page.keyboard.press('KeyJ'); await page.waitForTimeout(320); }
  await page.waitForTimeout(400);
  const afterAtk = await shotKey();
  ok('按 J 攻击三下画面变化', beforeAtk.len !== afterAtk.len || beforeAtk.mid !== afterAtk.mid, `len ${beforeAtk.len}->${afterAtk.len}`);

  // 闪避（空格）：按下后应产生位移+残影，画面发生变化
  const beforeDodge = await shotKey();
  await page.keyboard.down('KeyD');
  await page.keyboard.press('Space');
  await page.waitForTimeout(260);
  await page.keyboard.up('KeyD');
  await page.waitForTimeout(420);
  const afterDodge = await shotKey();
  ok('按空格闪避画面变化', beforeDodge.len !== afterDodge.len || beforeDodge.mid !== afterDodge.mid, `len ${beforeDodge.len}->${afterDodge.len}`);

  await page.keyboard.down('KeyW'); await page.waitForTimeout(400); await page.keyboard.up('KeyW');

  const realBad = badResponses.filter(u => !/favicon/i.test(u));
  ok('无页面错误（pageerror）', errors.length === 0, errors.join(' | ').slice(0, 500));
  ok('控制台无 error', consoleErrors.length === 0, consoleErrors.join(' | ').slice(0, 500));
  ok('坏响应 <=2（忽略 favicon）', realBad.length <= 2, realBad.slice(0, 5).join(' ; '));

  await ctx.close();
} catch (e) {
  ok('冒烟流程无异常', false, String(e && e.message || e).slice(0, 500));
} finally {
  try { if (browser) await browser.close(); } catch {}
  try { server.kill('SIGKILL'); } catch {}
  freePort();
}

console.log('\n==== ' + (fail === 0 ? '冒烟全部通过' : fail + ' 项冒烟失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
