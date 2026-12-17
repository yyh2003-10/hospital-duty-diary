// E6 检查：场景细节第二轮 + 剩余材质（木纹/纸面/玻璃/塑料/金属/织物）迁移到材质分级。
// 静态：tier 标签数量达标；场景细节锚点存在；E5/E4 回归。
// 无头：快照 matTiers 存在且各档计数 >0；截图；无页面错误。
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
ok('skin tier >=8', cSkin >= 8, 'skin=' + cSkin);
ok('metal tier >=22', cMetal >= 22, 'metal=' + cMetal);
ok('matte tier >=8', cMatte >= 8, 'matte=' + cMatte);
ok('glossy tier >=2', cGlossy >= 2, 'glossy=' + cGlossy);
ok('plastic tier >=4', cPlastic >= 4, 'plastic=' + cPlastic);
ok('计数器 MAT_TIER_COUNT 存在', mainSrc.includes('MAT_TIER_COUNT'));
ok('M() 记录计数', mainSrc.includes('MAT_TIER_COUNT[opt.tier]'));
ok('快照暴露 matTiers', mainSrc.includes('matTiers'));
ok('floorMat 走 glossy', mainSrc.includes("tier: 'glossy', map: TEX.floor"));
ok('wallMat 走 matte', mainSrc.includes("tier: 'matte', map: TEX.wall"));
ok('scrub 走 matte', mainSrc.includes("tier: 'matte', roughness: 0.86"));
// E6 剩余材质锚点
ok('木纹 addBench 走 matte', mainSrc.includes("const wood = M(color, { tier: 'matte', roughness: 0.82 })")); // E6 木纹
ok('玻璃 vial 走 glossy', mainSrc.includes("tier: 'glossy', roughness: 0.45, transmission: 0.12"));
ok('窗帘织物 matte', mainSrc.includes("tier: 'matte', transparent: true, opacity: 0.78, roughness: 0.95"));
ok('候诊椅已改为可推设备（E7）', mainSrc.includes('function buildChairMesh') && !mainSrc.includes('function addWaitingChair'));
ok('垃圾桶函数存在', mainSrc.includes('function addTrashBin'));
ok('湿滑提示函数存在', mainSrc.includes('function addWetFloorSign'));
ok('E6 候诊椅位置保留（E7 生成）', mainSrc.includes("['chair', { x: 3.75, z: -23.6, yaw: 0 }]"));
ok('E6 垃圾桶不在墙外', !mainSrc.includes('addTrashBin(world, -5.4, 8)') && mainSrc.includes('addTrashBin(world, -3.9, 8)'));
ok('E6 湿滑提示避开 NPC 路线', !mainSrc.includes('addWetFloorSign(world, 1.6, -4') && mainSrc.includes('addWetFloorSign(world, 1.7, -15'));
ok('E6 候诊椅不再用静态碰撞体', !/WORLD_COLLIDERS\.push\(\{ x, z, radius: 0\.34 \}\)/.test(mainSrc));
ok('E6 垃圾桶有碰撞体', /WORLD_COLLIDERS\.push\(\{ x, z, radius: 0\.25 \}\)/.test(mainSrc));
ok('E6 湿滑提示有碰撞体', /WORLD_COLLIDERS\.push\(\{ x, z, radius: 0\.2 \}\)/.test(mainSrc));
// E4 回归
ok('MAT_TIERS 表仍在', mainSrc.includes('MAT_TIERS'));
const postSrc = fs.readFileSync(path.join(root, 'src', 'postfx.js'), 'utf8');
ok('E4 Grade 回归', postSrc.includes('uLift') && postSrc.includes('uHighlights'));

const port = 5341;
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
    ok('运行时 glossy 计数 >0', st && st.matTiers && st.matTiers.glossy > 0, st && String(st.matTiers && st.matTiers.glossy));
    ok('运行时 plastic 计数 >0', st && st.matTiers && st.matTiers.plastic > 0, st && String(st.matTiers && st.matTiers.plastic));
    const shot = '/tmp/e6-check.jpg';
    try { await page.screenshot({ path: shot, type: 'jpeg', quality: 65 }); } catch {}
    ok('截图已生成', fs.existsSync(shot), shot);
    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
  try { fs.unlinkSync('/tmp/e6-check.jpg'); } catch {}
}
console.log(fail === 0 ? '\n==== E6 检查通过 ====' : '\n==== ' + fail + ' 项失败 ====');
process.exit(fail === 0 ? 0 : 1);