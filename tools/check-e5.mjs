// E5 检查：材质五档实际迁移（E4 只建了表，本阶段把现有材质按用途打 tier 标签）。
// 静态：计数 skin/metal/matte/glossy/plastic 的 tier 出现次数达标；
//   M() 带 tier 计数器；显式 roughness/metalness 仍保留（可覆盖 tier 默认值）。
// 无头：快照 matTiers 存在且 skin>0、matte>0（场景已生成时计数应 >0）；截图；无页面错误。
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

const count = (re) => (mainSrc.match(re) || []).length;
const cSkin = count(/tier:\s*'skin'/g);
const cMetal = count(/tier:\s*'metal'/g);
const cMatte = count(/tier:\s*'matte'/g);
const cGlossy = count(/tier:\s*'glossy'/g);
const cPlastic = count(/tier:\s*'plastic'/g);
ok('skin tier 已迁移 >=8 处', cSkin >= 8, 'skin=' + cSkin);
ok('metal tier 已迁移 >=15 处', cMetal >= 15, 'metal=' + cMetal);
ok('matte tier 已迁移 >=4 处', cMatte >= 4, 'matte=' + cMatte);
ok('glossy tier 至少地面 1 处', cGlossy >= 1, 'glossy=' + cGlossy);
ok('plastic tier 至少 1 处', cPlastic >= 1, 'plastic=' + cPlastic);
ok('计数器 MAT_TIER_COUNT 存在', mainSrc.includes('MAT_TIER_COUNT'));
ok('M() 记录计数', mainSrc.includes('MAT_TIER_COUNT[opt.tier]'));
ok('快照暴露 matTiers', mainSrc.includes('matTiers'));
ok('floorMat 走 glossy', mainSrc.includes("tier: 'glossy', map: TEX.floor"));
ok('wallMat 走 matte', mainSrc.includes("tier: 'matte', map: TEX.wall"));
ok('scrub 走 matte', mainSrc.includes("tier: 'matte', roughness: 0.86"));
ok('MAT_TIERS 表仍在（E4 回归）', mainSrc.includes('MAT_TIERS'));
const postSrc = fs.readFileSync(path.join(root, 'src', 'postfx.js'), 'utf8');
ok('E4 Grade 回归', postSrc.includes('uLift') && postSrc.includes('uHighlights'));

const port = 5340;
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
    ok('快照含 matTiers', st && !!st.matTiers, st && JSON.stringify(st.matTiers));
    ok('运行时 skin 计数 >0', st && st.matTiers && st.matTiers.skin > 0, st && String(st.matTiers && st.matTiers.skin));
    ok('运行时 matte 计数 >0', st && st.matTiers && st.matTiers.matte > 0, st && String(st.matTiers && st.matTiers.matte));
    ok('运行时 metal 计数 >0', st && st.matTiers && st.matTiers.metal > 0, st && String(st.matTiers && st.matTiers.metal));
    const shot = '/tmp/e5-check.jpg';
    try { await page.screenshot({ path: shot, type: 'jpeg', quality: 65 }); } catch {}
    ok('截图已生成', fs.existsSync(shot), shot);
    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
  try { fs.unlinkSync('/tmp/e5-check.jpg'); } catch {}
}
console.log(fail === 0 ? '\n==== 材质迁移检查通过 ====' : '\n==== ' + fail + ' 项失败 ====');
process.exit(fail === 0 ? 0 : 1);
