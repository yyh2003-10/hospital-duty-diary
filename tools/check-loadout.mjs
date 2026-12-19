// C2 随身武器快捷栏检查：
// 纯逻辑：槽位表、可携带分类、次数/充装时间、选槽/收起/循环切换；
// 静态：数据字段、超大针筒造型与效果、主循环切换按键/装备栏点击/回收与重置接线；
// 无头浏览器（?low&test=1，真实键盘）：1-9 选择随身武器并确实出现在人物手上、Tab 循环、0 空手、
// 药丸使用消耗次数、 大件（灭火器）不在随身栏且必须靠近按 G 拾取再 X 丢下、超大针筒挥击无报错。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ITEM_DEFS } from '../src/data.js';
import { LOADOUT_IDS, isCarryable, maxChargesFor, refillTimeFor, pickSlot, cycleSlot } from '../src/loadout.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};
const defById = id => ITEM_DEFS.find(d => d.id === id);

/* ---------- 1. 纯逻辑 ---------- */
ok('随身栏有 9 个槽位', LOADOUT_IDS.length === 9 && new Set(LOADOUT_IDS).size === 9, LOADOUT_IDS.join(','));
ok('随身栏物品都存在且可携带', LOADOUT_IDS.every(id => { const d = defById(id); return !!d && isCarryable(d); }));
ok('大件不可随身携带', ['tool_extinguisher', 'container_bucket', 'med_defib'].every(id => defById(id) && defById(id).carryable === false && !LOADOUT_IDS.includes(id)));
ok('所有物品都有 carryable 标记', ITEM_DEFS.every(d => typeof d.carryable === 'boolean'));
ok('超大针筒在携带栏且为夸张大件', !!defById('med_syringe_giant') && defById('med_syringe_giant').shape === 'giant_syringe' && defById('med_syringe_giant').swing.damage > defById('med_syringe').swing.damage && defById('med_syringe_giant').swing.range > defById('med_syringe').swing.range);
ok('次数：技能看 charges、回复看 carryUses', maxChargesFor(defById('med_syringe')) === 4 && maxChargesFor(defById('med_syringe_giant')) === 3 && maxChargesFor(defById('med_bottle_blue')) === 2 && maxChargesFor(defById('med_pill')) === 2 && maxChargesFor(defById('tool_coffee')) === 1);
ok('次数用完后自动补满时间', refillTimeFor(defById('med_syringe')) === 10 && refillTimeFor({ refillTime: 6 }) === 6);
ok('数字键选槽：同一槽再按收起', pickSlot(-1, 3, 9) === 3 && pickSlot(3, 3, 9) === -1 && pickSlot(3, 99, 9) === 3);
ok('循环切换会跳过充装中的槽位', cycleSlot(0, 1, 3, i => i !== 1) === 2 && cycleSlot(2, 1, 3, i => i !== 0) === 1 && cycleSlot(1, -1, 3, () => true) === 0);
ok('全部充装中返回 -1', cycleSlot(0, 1, 3, () => false) === -1);

/* ---------- 2. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const wiring = [
  ['随身栏初始化与手持', mainSrc.includes('function initLoadout()') && mainSrc.includes('function attachCarriedToHand(item)') && mainSrc.includes('item.mesh.scale.setScalar(base * (item.def.holdScale || 1))')],
  ['数字键选择随身武器', mainSrc.includes('/^(Digit|Numpad)[0-9]$/.test(e.code)') && mainSrc.includes('selectCarrySlot(n - 1)') && mainSrc.includes('if (n === 0) selectCarrySlot(-1)')],
  ['Tab / R / 滚轮循环切换', mainSrc.includes("e.code === 'Tab'") && mainSrc.includes("e.code === 'KeyR'") && mainSrc.includes("window.addEventListener('wheel'")],
  ['触屏/点击装备栏切换', mainSrc.includes("gearEl.addEventListener('click'") && mainSrc.includes("gearEl.addEventListener('touchstart'")],
  ['随身武器用完自动充装不掉地上', /function recycleEquippedItem[\s\S]{0,320}if \(item\.carried\)[\s\S]{0,320}item\.refillT = refillTimeFor/.test(mainSrc)],
  ['消耗品使用扣次数', /function consumeEquippedItem[\s\S]{0,260}if \(item\.carried\)[\s\S]{0,260}item\.charges = Math\.max\(0/.test(mainSrc)],
  ['X 收回随身武器', /function dropEquippedItem[\s\S]{0,200}if \(item\.carried\)[\s\S]{0,120}holsterCarriedItem\(\)/.test(mainSrc)],
  ['拾取场景物品前先收起随身武器', /function pickupNearbyItem[\s\S]{0,900}player\.equippedItem\.carried\) holsterCarriedItem\(true\)/.test(mainSrc)],
  ['充装计时接入主循环', mainSrc.includes('function updateLoadout(dt)') && mainSrc.includes('updateLoadout(dt);')],
  ['重开重置随身栏', mainSrc.includes('resetLoadout();')],
  ['装备栏 HUD 显示槽位/次数/切换提示', mainSrc.includes('`🎒 [${selectedCarrySlot + 1}] ${item.def.name}') && mainSrc.includes('1-9/Tab 切换')],
  ['超大针筒造型与武器特效', mainSrc.includes("case 'giant_syringe':") && mainSrc.includes('giant_syringe:{')],
  ['开始界面操作说明', htmlSrc.includes('按住 Tab') && htmlSrc.includes('滚轮') && htmlSrc.includes('超大针筒')],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 3. 无头浏览器实测 ---------- */
const port = 5325;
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
    ok('进入自由活动并读取随身栏', st.state === 'playing' && Array.isArray(st.loadout) && st.loadout.length === 9, `loadout=${st.loadout ? st.loadout.length : 0}`);
    ok('初始空手且未选槽', st.selectedSlot === -1 && st.player.equipped === null && st.handMesh === null);
    const loadoutIds = st.loadout.map(i => i.id);
    ok('随身栏为可携带小件，不含大件', loadoutIds.includes('med_syringe_giant') && loadoutIds.includes('med_syringe') && !loadoutIds.includes('tool_extinguisher') && !loadoutIds.includes('container_bucket') && !loadoutIds.includes('med_defib'));

    // 1. 按 4 选择超大针筒：角色手上出现武器
    await page.keyboard.press('Digit4');
    st = await waitSnap(page, s => s.player.equipped === 'med_syringe_giant', 3000);
    ok('按 4 选中超大针筒并拿在手里', st.player.equipped === 'med_syringe_giant' && st.selectedSlot === 3 && !!st.handMesh && st.handMesh.id === 'med_syringe_giant' && st.handMesh.carried === true && st.handMesh.visible === true && st.handMesh.inHand === true && st.handMesh.shape === 'giant_syringe', JSON.stringify(st.handMesh));
    let gearText = '';
    for (let i = 0; i < 30; i++) {
      gearText = await page.textContent('#gearHud') || '';
      if (/超大针筒/.test(gearText)) break;
      await page.waitForTimeout(150);
    }
    ok('装备栏显示当前武器与槽位', /\[4\] 超大针筒/.test(gearText) && /切换/.test(gearText) && /近战 36/.test(gearText), gearText.slice(0, 60));

    // 2. 按 3 切到普通针管：手里换成针管（同一时间只拿一件）
    await page.keyboard.press('Digit3');
    st = await waitSnap(page, s => s.player.equipped === 'med_syringe', 3000);
    ok('按 3 手动切换到针管', st.player.equipped === 'med_syringe' && st.selectedSlot === 2 && st.handMesh.id === 'med_syringe' && st.handMesh.inHand === true && st.handMesh.visible === true);

    // 3. Tab 循环到下一槽（槽 4 超大针筒）
    await page.keyboard.press('Tab', { delay: 50 });
    st = await waitSnap(page, s => s.player.equipped === 'med_syringe_giant', 3000);
    ok('Tab 循环切换到下一件随身武器', st.player.equipped === 'med_syringe_giant' && st.selectedSlot === 3 && st.handMesh.inHand === true, `equipped=${st.player.equipped} slot=${st.selectedSlot}`);
    // 再按一次 Tab 到手术刀（槽 5）
    await page.keyboard.press('Tab', { delay: 50 });
    st = await waitSnap(page, s => s.player.equipped === 'med_scalpel', 3000);
    ok('Tab 继续切换到手术刀', st.player.equipped === 'med_scalpel' && st.selectedSlot === 4 && st.handMesh.inHand === true, `equipped=${st.player.equipped} slot=${st.selectedSlot}`);

    // 4. 按 0 空手
    await page.keyboard.press('Digit0');
    st = await waitSnap(page, s => s.player.equipped === null, 2500);
    ok('按 0 收起为空手', st.player.equipped === null && st.selectedSlot === -1 && st.handMesh === null);

    // 5. 药丸：Q 回血并消耗次数（带 2 次）
    await page.evaluate(() => window.__bddTest.setPlayerStats({ hp: 40, stunT: 0 }));
    await page.keyboard.press('Digit8');
    st = await waitSnap(page, s => s.player.equipped === 'med_pill', 3000);
    const pillBefore = st.loadout.find(i => i.id === 'med_pill');
    await page.keyboard.press('KeyQ');
    st = await waitSnap(page, s => s.player.hp > 40 && s.player.equipped === null, 4000);
    const pillAfter = st.loadout.find(i => i.id === 'med_pill');
    ok('随身药丸按 Q 回血并扣次数', st.player.hp > 40 && pillAfter.charges === pillBefore.charges - 1 && pillAfter.refillT === 0, `hp=${st.player.hp} charges ${pillBefore.charges}->${pillAfter.charges}`);

    // 6. 大件不在随身栏：场景里的灭火器必须靠近按 G 拾取，再按 X 丢回场景
    const ext = st.items.find(it => it.id === 'tool_extinguisher' && !it.taken);
    ok('场景里有需拾取的大件灭火器', !!ext, ext ? `x=${ext.x.toFixed(2)} z=${ext.z.toFixed(2)}` : 'missing');
    await page.evaluate(({ x, z }) => { window.__bddTest.setPlayer(x - 0.8, z, 0); window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 }); }, ext);
    await page.waitForTimeout(300);
    await page.keyboard.press('KeyG');
    st = await waitSnap(page, s => s.player.equipped === 'tool_extinguisher', 4000);
    ok('按 G 拾取大件灭火器（占用双手）', st.player.equipped === 'tool_extinguisher' && st.handMesh && st.handMesh.id === 'tool_extinguisher' && st.handMesh.carried === false && st.selectedSlot === -1);
    await page.keyboard.press('KeyX');
    st = await waitSnap(page, s => s.player.equipped === null, 3000);
    const extAfter = st.items.find(it => it.id === 'tool_extinguisher');
    ok('灭火器按 X 丢回场景等待再次拾取', st.player.equipped === null && !!extAfter && extAfter.taken === false);

    // 7. 夸张武器实战输入：切回超大针筒，真实 J 键挥击无报错
    await page.keyboard.press('Digit4');
    st = await waitSnap(page, s => s.player.equipped === 'med_syringe_giant' && s.handMesh && s.handMesh.inHand, 3000);
    ok('空手后再次按 4 拿回超大针筒', st.player.equipped === 'med_syringe_giant' && st.selectedSlot === 3);
    await page.keyboard.press('KeyJ');
    await page.waitForTimeout(900);

    ok('全程无页面错误 / 控制台错误', errors.length === 0 && consoleErrors.length === 0, [...errors, ...consoleErrors].join(' | ').slice(0, 240));
    await browser.close();
  }
} catch (e) {
  ok('无头浏览器实测异常', false, String(e && e.message || e).slice(0, 300));
} finally {
  try { server.kill(); } catch {}
  if (browser) { try { await browser.close(); } catch {} }
}

console.log('\n==== ' + (fail === 0 ? '随身武器检查通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
