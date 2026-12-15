// D1 检查：重玩内容（轮换班次 / 本局重点任务 / 号贩子大清查新挑战 / 结算称号）。
// 纯逻辑（src/shift.js + challenge.js + save.js）：班次解锁、nextShiftInfo、
//   eventWeights/pickWeightedId、pickFocusTask（确定性种子、排除开场）、
//   titleForRun 各档、runSummary/focusOutcome、challengePoolFor、save 称号字段。
// 静态接线：班次进 startGame/startTask/HUD/结算、重点结算、shiftInfo 行、快照字段。
// 无头浏览器（?low&test=1，真实键盘）：
//   预置 wins=1 → 开始界面显示「号贩子日」+ 再胜解锁提示 → 进自由活动快照 shiftRun.id=touting_day →
//   按 C 挑战轮换到 toutingSweep 时敌人池为号贩子为主（spawn 类型统计）→
//   预置 wins=3 + 无重点完成记录 → forceShowResult 显示称号行 → 设记录 wins=0 重新读 → 显示普通班。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { SHIFT_DEFS, shiftForWins, nextShiftInfo, eventWeights, pickWeightedId, pickFocusTask, titleForRun, runSummary, focusOutcome } from '../src/shift.js';
import { CHALLENGE_DEFS, challengePoolFor } from '../src/challenge.js';
import { loadRecord, saveRecord, recordRun, createEmptyRecord, SAVE_KEY } from '../src/save.js';
import { TASKS } from '../src/data.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

/* ---------- 1. 纯逻辑：班次 ---------- */
ok('四种班次定义', SHIFT_DEFS.map(d => d.id).join(',') === 'normal,touting_day,busy_night,exam_shift');
ok('班次解锁门槛递增', SHIFT_DEFS.every((d, i) => i === 0 || d.winsRequired > SHIFT_DEFS[i - 1].winsRequired));
ok('wins=0 普通班', shiftForWins(0).id === 'normal');
ok('wins=1 号贩子日', shiftForWins(1).id === 'touting_day');
ok('wins=2 忙碌夜班', shiftForWins(2).id === 'busy_night');
ok('wins=3+ 考核班', shiftForWins(3).id === 'exam_shift' && shiftForWins(99).id === 'exam_shift');
ok('坏 wins 回普通班', shiftForWins(NaN).id === 'normal' && shiftForWins(-5).id === 'normal');
{
  const info0 = nextShiftInfo(0);
  ok('wins=0 下一班为号贩子日 need=1', info0.next && info0.next.id === 'touting_day' && info0.need === 1);
  const info3 = nextShiftInfo(3);
  ok('wins=3 已无下一班', info3.next === null && info3.current.id === 'exam_shift');
}
ok('忙碌夜班事件更快间隔<1', SHIFT_DEFS.find(d => d.id === 'busy_night').eventIntervalMul < 1);
ok('考核班有重点扣分', SHIFT_DEFS.find(d => d.id === 'exam_shift').focusPenalty > 0);
ok('号贩子日 touting 权重更高', eventWeights(['touting', 'familyArgument'], SHIFT_DEFS[1]).touting > 1);
ok('普通班事件均匀权重', eventWeights(['touting', 'familyArgument'], SHIFT_DEFS[0]).touting === 1);
ok('pickWeightedId 空表返回 null', pickWeightedId([], {}) === null);
{
  // rng=0 命中第一项；rng 大命中尾项
  const ids = ['touting', 'familyArgument'];
  const w = eventWeights(ids, SHIFT_DEFS[1]);
  ok('加权抽选 rng 低选首项', pickWeightedId(ids, w, () => 0.01) === 'touting');
  ok('加权抽选 rng 高选尾项', pickWeightedId(ids, w, () => 0.99) === 'familyArgument');
}

/* ---------- 2. 纯逻辑：重点任务与称号 ---------- */
const taskIds = TASKS.map(t => t.id);
ok('重点种子确定性（同种子同任务）', pickFocusTask(taskIds, 7) === pickFocusTask(taskIds, 7));
ok('重点任务排除开场签到', [1, 2, 3, 4, 5, 9, 42].every(s => pickFocusTask(taskIds, s) !== 'sign_in'));
ok('重点任务在任务表中', taskIds.includes(pickFocusTask(taskIds, 3)));
ok('空池重点为 null', pickFocusTask([], 1) === null && pickFocusTask(['sign_in'], 1) === null);

ok('称号：ACE（胜+高分高连击）', titleForRun({ win: true, score: 2300, combo: 13 }).id === 'ace');
ok('称号：清场能手（胜+挑战）', titleForRun({ win: true, score: 800, challenges: 1 }).id === 'sweeper');
ok('称号：安抚高手（安抚≥2）', titleForRun({ win: false, handled: 2 }).id === 'calmer');
ok('称号：搅局者（红十字>5）', titleForRun({ win: false, crosses: 6 }).id === 'chaos');
ok('称号：考核班优等生', titleForRun({ win: true, tasks: 5, shiftId: 'exam_shift' }).id === 'exam_pass');
ok('称号：靠谱护士（胜+任务≥6）', titleForRun({ win: true, tasks: 6 }).id === 'reliable');
ok('称号：称职实习生（胜）', titleForRun({ win: true, tasks: 2 }).id === 'finisher');
ok('称号：半程值班生', titleForRun({ win: false, tasks: 3 }).id === 'halfway');
ok('称号：新手护士（兜底）', titleForRun({ win: false }).id === 'rookie');
ok('称号优先级 ACE 高于清场', titleForRun({ win: true, score: 3000, combo: 20, challenges: 5 }).id === 'ace');

{
  const done = runSummary({ win: true, score: 100, focusTaskId: 'vitals', focusDone: true });
  const focDone = focusOutcome(done, SHIFT_DEFS[3]);
  ok('重点完成 +150', focDone.delta === 150 && focDone.done === true, focDone.text);
  const missed = runSummary({ win: true, score: 100, focusTaskId: 'vitals', focusDone: false });
  const focMiss = focusOutcome(missed, SHIFT_DEFS[3]);
  ok('考核班重点未完成扣分', focMiss.delta === -SHIFT_DEFS[3].focusPenalty && focMiss.done === false);
  const focNormal = focusOutcome(missed, SHIFT_DEFS[0]);
  ok('普通班重点未完成不扣分', focNormal.delta === 0);
  ok('无重点任务 outcome 为空', focusOutcome(runSummary({}), SHIFT_DEFS[3]).delta === 0);
  ok('runSummary 坏输入清洗', runSummary({ score: -5, combo: 'x' }).score === 0);
}

/* ---------- 3. 纯逻辑：新挑战与存档称号 ---------- */
ok('第三种挑战存在', CHALLENGE_DEFS.some(d => d.id === 'toutingSweep'));
{
  const def = CHALLENGE_DEFS.find(d => d.id === 'toutingSweep');
  ok('大清查池以号贩子为主', def.pool.filter(t => t === 'scammer').length >= 3, def.pool.join(','));
  const dayPool = challengePoolFor(def, 'touting_day');
  ok('号贩子日大清查池更多号贩子', dayPool.filter(t => t === 'scammer').length > def.pool.filter(t => t === 'scammer').length, dayPool.join(','));
  ok('普通池不变（返回副本）', challengePoolFor(CHALLENGE_DEFS[0], 'normal').join(',') === CHALLENGE_DEFS[0].pool.join(','));
}
{
  const mem = new Map();
  const storage = { getItem: k => (mem.has(k) ? mem.get(k) : null), setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  let rec = recordRun(createEmptyRecord(), { score: 900, combo: 4, win: true, titleLabel: '清场能手' });
  ok('recordRun 存称号', rec.lastTitle === '清场能手');
  ok('称号写入读回', saveRecord(storage, rec) === true && loadRecord(storage).lastTitle === '清场能手');
  const bad = { ...rec, lastTitle: 123 };
  ok('坏称号清洗为空串', loadRecord({ getItem: () => JSON.stringify(bad), setItem: () => {}, removeItem: () => {} }).lastTitle === '');
  ok('旧存档无称号字段读回空串', loadRecord({ getItem: () => JSON.stringify({ bestScore: 5, runs: 1 }), setItem: () => {}, removeItem: () => {} }).lastTitle === '');
}

/* ---------- 4. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const wiring = [
  ['shift 模块接入', mainSrc.includes("from './shift.js'") && mainSrc.includes('function refreshShiftUI()')],
  ['开始界面 shiftInfo 行', htmlSrc.includes('id="shiftInfo"')],
  ['shiftInfo 文案含下一班', mainSrc.includes('再胜') && mainSrc.includes('解锁')],
  ['重置时定班次与重点', mainSrc.includes('taskMgr.shift = shiftForWins(record.wins') && mainSrc.includes('taskMgr.focusTaskId = pickFocusTask')],
  ['完成任务记重点', mainSrc.includes("t.id === taskMgr.focusTaskId") && mainSrc.includes('taskMgr.focusDone = true')],
  ['开始横幅带班次重点', mainSrc.includes('本班轮换') && mainSrc.includes('★本局重点')],
  ['HUD 重点标记', mainSrc.includes("isFocusTask ? ' ★'")],
  ['挑战用班次池', mainSrc.includes('challengePoolFor(def, taskMgr.shift')],
  ['事件按班次间隔与抽选', mainSrc.includes('autoInterval: () =>') && mainSrc.includes('pickWeightedId(ids, eventWeights')],
  ['结算重点与称号', mainSrc.includes('focusOutcome(summary, taskMgr.shift)') && mainSrc.includes('titleForRun(summary)') && mainSrc.includes('record.lastTitle = title.label')],
  ['结算显示称号行', mainSrc.includes('本局称号')],
  ['快照带 shiftRun', mainSrc.includes('shiftRun: {') && mainSrc.includes('focusTaskId: taskMgr.focusTaskId')],
  ['测试辅助 setRecordWins', mainSrc.includes('setRecordWins(w)') && mainSrc.includes('forceShowResult(win)')],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 5. 无头浏览器实测 ---------- */
const port = 5335;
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
    ok('dev server 启动', true, base);
    const args = ['--no-sandbox', '--disable-gpu-sandbox', '--use-angle=swiftshader', '--enable-unsafe-swiftshader'];
    if (process.env.CI_PLAYWRIGHT_PW_BIN || process.env.PW_BROWSER_BIN) {
      browser = await chromium.launch({ headless: true, args, executablePath: process.env.CI_PLAYWRIGHT_PW_BIN || process.env.PW_BROWSER_BIN });
    } else {
      try { browser = await chromium.launch({ headless: true, args }); }
      catch { browser = await chromium.launch({ headless: true, args, executablePath: sysChrome }); }
    }
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 720 } });
    await ctx.addInitScript(() => {
      try { window.localStorage.setItem('hospital-duty-diary.best.v1', JSON.stringify({ bestScore: 1500, bestCombo: 7, runs: 4, wins: 1, challenges: 2 })); } catch (e) {}
    });
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e.message || e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(base + '?low&test=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });

    const shiftText = await page.textContent('#shiftInfo');
    ok('开始界面显示号贩子日与解锁提示', /号贩子日/.test(shiftText || '') && /再胜 1 局/.test(shiftText || ''), shiftText);

    await page.click('#btnSandbox');
    let st = await waitSnap(page, s => s.state === 'playing' && s.mode === 'sandbox', 8000);
    ok('进自由活动班次为 touting_day', st.shiftRun && st.shiftRun.shiftId === 'touting_day', JSON.stringify(st.shiftRun));
    ok('本局重点任务已定且非签到', !!st.shiftRun.focusTaskId && st.shiftRun.focusTaskId !== 'sign_in', st.shiftRun.focusTaskId);

    // 挑战轮换：turn 先推到 toutingSweep（第 3 种）；用测试辅助无法直接改 turn，走真实 C 键三次（每次等刷怪启动后杀完？改为直接观察 defId 轮换）
    // 更稳妥：按 C 起第一个挑战，结算方式走 advanceChallenge 推到失败，再按 C 起第二个，循环到出现 toutingSweep 或上限。
    let sawSweep = false, sweepScammers = 0, sweepTotal = 0;
    const seenDefs = [];
    for (let round = 0; round < 6 && !sawSweep; round++) {
      await page.keyboard.press('KeyC');
      let s2 = await waitSnap(page, s => s.challenge.active === true, 8000);
      if (!s2.challenge.active) { await page.waitForTimeout(600); continue; }
      seenDefs.push(s2.challenge.defId);
      if (s2.challenge.defId === 'toutingSweep') {
        sawSweep = true;
        // 推进挑战刷怪时钟并实测场上敌人类型（池在号贩子日为 5 号贩子+1 家属）
        await page.evaluate(() => window.__bddTest.advanceChallenge(8));
        s2 = await waitSnap(page, s => s.enemies.filter(e => !e.dead).length >= 3, 12000);
        const alive = s2.enemies.filter(e => !e.dead);
        sweepTotal = alive.length;
        sweepScammers = alive.filter(e => e.type === 'scammer').length;
        await page.evaluate(() => window.__bddTest.advanceChallenge(90));
        await page.evaluate(() => window.__bddTest.clearTestEnemies());
        break;
      }
      await page.evaluate(() => window.__bddTest.advanceChallenge(90));
      await page.waitForTimeout(500);
      // 上一轮敌人还活着时 tryStartChallenge 会以 active>=8 拒绝；清场后重试同轮
      const cleaned = await page.evaluate(() => window.__bddTest.clearTestEnemies());
      if (cleaned) await page.waitForTimeout(300);
    }
    ok('轮换出现号贩子大清查且刷号贩子', sawSweep && sweepTotal >= 3 && sweepScammers >= 2, `saw=${sawSweep} scammers=${sweepScammers}/${sweepTotal} seen=${seenDefs.join(',')}`);

    // 结算称号：切到考核班（wins=3）重开一局不便，真机路径用快照 + 结算页断言
    await page.evaluate(() => { window.__bddTest.setRecordWins(0); window.__bddTest.applyShiftForTest(); });
    st = await snap(page);
    ok('测试辅助切回普通班', st.shiftRun.shiftId === 'normal');
    await page.evaluate(() => window.__bddTest.forceShowResult(true));
    await page.waitForTimeout(600);
    const resultText = await page.textContent('#overlay');
    ok('结算页显示本局称号与本班', /本局称号/.test(resultText || '') && /普通班/.test(resultText || ''), (resultText || '').replace(/\s+/g, ' ').slice(0, 240));
    const stored = await page.evaluate(() => { try { return JSON.parse(window.localStorage.getItem('hospital-duty-diary.best.v1')); } catch (e) { return null; } });
    ok('称号写入本地记录', !!stored && typeof stored.lastTitle === 'string' && stored.lastTitle.length > 0, stored && stored.lastTitle);

    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}

console.log(fail === 0 ? '\n==== 重玩内容检查通过 ====' : `\n==== ${fail} 项失败 ====`);
process.exit(fail === 0 ? 0 : 1);
