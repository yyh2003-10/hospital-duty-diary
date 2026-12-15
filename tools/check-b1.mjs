// B1 检查：限时清场挑战状态机、轻量存档、号贩子/号贩子事件/值班咖啡数据与接线，
// 外加一次无头浏览器端到端实测（?low&test=1，测试辅助只在 ?test=1 启用，按键全部走真实键盘）：
//   0. 开始界面显示/清除本地最佳记录
//   1. 号贩子事件（touting）两阶段推进 → 实际刷出 scammer 与 family → 真实 J 键击杀一只号贩子
//   2. 场景刷出的值班咖啡 → 真实 G 键拾取 → 真实 Q 键使用 → 体力恢复并获得提神状态
//   3. 自由活动按 C 触发限时清场 → 刷满 6 人 → 真实 J 键逐个击退 → 胜利加分/加怒并写入 localStorage
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHALLENGE_DEFS, createChallenge, nextChallengeDef, startChallenge, registerKill, updateChallenge, challengeHudText } from '../src/challenge.js';
import { SAVE_KEY, loadRecord, saveRecord, recordRun, recordChallenge, clearRecord, formatRecord } from '../src/save.js';
import { ENEMY_DEFS, ITEM_DEFS, EVENT_TEXT } from '../src/data.js';
import { EVENT_DEFS } from '../src/events.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

/* ---------- 1. 纯逻辑：限时清场 ---------- */
ok('存在至少两种挑战目标', CHALLENGE_DEFS.length >= 2);
ok('挑战定义合法', CHALLENGE_DEFS.every(d => d.id && d.title && d.time > 0 && d.reward > 0 && Array.isArray(d.pool) && d.pool.length > 0 && d.pool.every(t => ENEMY_DEFS[t])));
{
  const ch = createChallenge();
  ok('初始未激活', ch.active === false && ch.result === null);
  const d0 = nextChallengeDef(ch);
  ok('启动挑战', startChallenge(ch, d0) === true && ch.active === true && ch.timeLeft === d0.time);
  ok('进行中不可重复启动', startChallenge(ch, d0) === false);
  const spawned = [];
  let ended = null;
  for (let i = 0; i < 400 && !ended; i++) {
    const r = updateChallenge(ch, 0.2);
    if (r.spawn) spawned.push(r.spawn);
    if (r.ended) ended = r.ended;
  }
  ok('按队列刷出全部敌人', spawned.length === d0.pool.length && spawned.every(t => ENEMY_DEFS[t]), spawned.join(','));
  ok('超时判负', ended === 'fail' && ch.result === 'fail' && ch.active === false);
}
{
  const ch = createChallenge();
  const d1 = nextChallengeDef(ch);
  startChallenge(ch, d1);
  updateChallenge(ch, 0.1);
  for (let i = 0; i < d1.pool.length; i++) registerKill(ch);
  const r = updateChallenge(ch, 0.2);
  ok('全部击退判胜', r.ended === 'win' && ch.result === 'win' && ch.active === false && ch.killed === d1.pool.length);
  ok('轮换到第二种挑战', nextChallengeDef(ch).id !== d1.id);
  ok('HUD 文本含进度', (() => { const c2 = createChallenge(); startChallenge(c2, d1); return challengeHudText(c2).includes('0/' + d1.pool.length); })());
}

/* ---------- 2. 纯逻辑：轻量存档 ---------- */
{
  const mem = new Map();
  const storage = { getItem: k => mem.has(k) ? mem.get(k) : null, setItem: (k, v) => mem.set(k, String(v)), removeItem: k => mem.delete(k) };
  let rec = loadRecord(storage);
  ok('空存储返回空记录', rec.bestScore === 0 && rec.runs === 0 && formatRecord(rec).includes('暂无'));
  rec = recordRun(rec, { score: 420, combo: 5, win: false });
  rec = recordRun(rec, { score: 310, combo: 8, win: true });
  ok('记录保留最高分与最高连击', rec.bestScore === 420 && rec.bestCombo === 8 && rec.runs === 2 && rec.wins === 1);
  rec = recordChallenge(rec, 800);
  ok('清场次数累加并刷新最佳分', rec.challenges === 1 && rec.bestScore === 800);
  ok('写入存档', saveRecord(storage, rec) === true && mem.has(SAVE_KEY));
  const back = loadRecord(storage);
  ok('读回一致', back.bestScore === 800 && back.bestCombo === 8 && back.runs === 2 && back.challenges === 1);
  ok('格式化显示', formatRecord(back).includes('800') && formatRecord(back).includes('清场 1'));
  storage.setItem(SAVE_KEY, '{broken');
  ok('坏数据回退空记录', loadRecord(storage).bestScore === 0);
  const cleared = clearRecord(storage);
  ok('清除后存储删除', cleared.bestScore === 0 && storage.getItem(SAVE_KEY) === null && loadRecord(storage).runs === 0);
  ok('无存储时不报错', loadRecord(null).runs === 0 && saveRecord(null, rec) === false && clearRecord(null).bestScore === 0);
}

/* ---------- 3. 新玩法数据 ---------- */
ok('号贩子敌人定义含闪避特性', !!ENEMY_DEFS.scammer && ENEMY_DEFS.scammer.evasive === true && ENEMY_DEFS.scammer.speed > ENEMY_DEFS.family.speed && ENEMY_DEFS.scammer.hp < ENEMY_DEFS.family.hp);
ok('号贩子事件已注册', !!EVENT_DEFS.touting && EVENT_DEFS.touting.combat === true && EVENT_DEFS.touting.escalateSpawn.includes('scammer'));
ok('号贩子事件有文案', !!EVENT_TEXT.touting && EVENT_TEXT.touting.names.length > 0 && EVENT_TEXT.touting.desc.length > 0 && EVENT_TEXT.touting.argueLines.length > 0 && EVENT_TEXT.touting.calmLines.length > 0 && !!EVENT_TEXT.touting.spawnHint);
{
  const coffee = ITEM_DEFS.find(d => d.id === 'tool_coffee');
  ok('值班咖啡物品定义', !!coffee && coffee.shape === 'coffee' && coffee.effect.kind === 'energy' && coffee.effect.stamina > 0 && coffee.effect.buff > 0);
}

/* ---------- 4. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const wiring = [
  ["按 C 触发挑战", /KeyC[\s\S]{0,80}tryStartChallenge\(\)/.test(mainSrc)],
  ["挑战刷新在循环内", mainSrc.includes('updateChallengeTick(dt);')],
  ["击杀计数", /function killEnemy[\s\S]{0,120}registerKill\(challenge\)/.test(mainSrc)],
  ["挑战 HUD 显示", mainSrc.includes('限时清场 · ${challenge.killed}')],
  ["号贩子刷怪名称", mainSrc.includes("scammer: '号贩子'")],
  ["号贩子受击后撤", /e\.def\.evasive && !heavy && !fromSpray[\s\S]{0,80}e\.knock\.addScaledVector/.test(mainSrc)],
  ["咖啡刷到场景", mainSrc.includes("spawnItem('tool_coffee'")],
  ["咖啡效果分支", /effect\.kind === 'energy'[\s\S]{0,160}player\.energyT/.test(mainSrc)],
  ["咖啡提神加速", mainSrc.includes('if (p.energyT > 0) speed *= 1.15')],
  ["结算写入存档", /function showResult[\s\S]{0,200}recordRun\(record,[\s\S]{0,100}saveRecord\(saveStore, record\)/.test(mainSrc)],
  ["挑战胜利写入存档", /recordChallenge\(record, game\.score\)[\s\S]{0,80}saveRecord\(saveStore, record\)/.test(mainSrc)],
  ["开始界面清除存档", mainSrc.includes("btnClearSave") && htmlSrc.includes('id="btnClearSave"')],
  ["开始界面纪录位", htmlSrc.includes('id="saveRecord"') && htmlSrc.includes('id="ctrlsDesktop"') && htmlSrc.includes('限时清场')],
  ["测试辅助仅 ?test=1 启用", mainSrc.includes("get('test') === '1'") && mainSrc.includes('installTestHooks({')],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 5. 无头浏览器端到端实测 ---------- */
const b1Port = 5321;
const sysChrome = 'C:/Program Files/Google/Chrome/Application/chrome.exe';
function freePort() {
  if (process.platform !== 'win32') return;
  try {
    execSync(`powershell.exe -NoProfile -Command "Get-NetTCPConnection -LocalPort ${b1Port} -State Listen -ErrorAction SilentlyContinue | Select-Object -ExpandProperty OwningProcess | ForEach-Object { Stop-Process -Id $_ -Force -ErrorAction SilentlyContinue }"`, { stdio: 'ignore' });
  } catch {}
}
freePort();
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const server = spawn(process.execPath, [viteBin, '--host', '127.0.0.1', '--port', String(b1Port), '--strictPort'], { cwd: root, stdio: ['ignore', 'pipe', 'pipe'] });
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
const base = `http://127.0.0.1:${b1Port}/`;
const snap = page => page.evaluate(() => window.__bddTest.snapshot());
async function waitSnap(page, pred, timeoutMs = 8000, step = 150) {
  let st = await snap(page);
  for (let waited = 0; waited < timeoutMs && !pred(st); waited += step) {
    await page.waitForTimeout(step);
    st = await snap(page);
  }
  return st;
}
// 真实 J 键击杀指定敌人：每次先把玩家放到敌人身边（测试条件布置），按 J 后等命中
// 攻击动画中再按 J 会进入原有输入缓冲/连段队列，因此不必等整段收招结束
async function killEnemyByKeys(page, id, maxSwings = 7) {
  for (let swing = 0; swing < maxSwings; swing++) {
    let st = await snap(page);
    let target = st.enemies.find(e => e.id === id);
    if (!target || target.dead) return true;
    await page.evaluate(eid => {
      window.__bddTest.setPlayerStats({ hp: 100, stunT: 0 });
      window.__bddTest.placeAtEnemy(eid);
    }, id);
    await page.keyboard.press('KeyJ');
    const hp0 = target.hp;
    for (let k = 0; k < 32; k++) {
      await page.waitForTimeout(150);
      st = await snap(page);
      target = st.enemies.find(e => e.id === id);
      if (!target || target.dead || target.hp < hp0) break;
    }
  }
  const end = await snap(page);
  const t = end.enemies.find(e => e.id === id);
  return !t || t.dead;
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
      try { window.localStorage.setItem('hospital-duty-diary.best.v1', JSON.stringify({ bestScore: 1234, bestCombo: 9, runs: 2, wins: 1, challenges: 3 })); } catch (e) {}
    });
    const page = await ctx.newPage();
    const errors = [], consoleErrors = [], badResponses = [];
    page.on('pageerror', e => errors.push(String(e && e.message || e)));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });
    page.on('response', r => { if (r.status() >= 400) badResponses.push(r.url() + ' ' + r.status()); });

    await page.goto(base + '?low&test=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });

    /* --- 0. 开始界面记录显示与清除 --- */
    const recText = await page.textContent('#saveRecord');
    ok('开始界面显示本地最佳记录', /1234/.test(recText || '') && /×9/.test(recText || ''), recText);
    await page.click('#btnClearSave');
    await page.waitForTimeout(150);
    const clearedText = await page.textContent('#saveRecord');
    const storedAfterClear = await page.evaluate(k => { try { return window.localStorage.getItem(k); } catch (e) { return 'err'; } }, SAVE_KEY);
    ok('清除按钮清空记录', /暂无/.test(clearedText || '') && storedAfterClear === null, String(clearedText));

    await page.click('#btnSandbox');
    let st = await waitSnap(page, s => s.state === 'playing' && s.mode === 'sandbox', 8000);
    ok('进入自由活动', st.state === 'playing' && st.mode === 'sandbox');

    /* --- 1. 号贩子事件 → 两阶段 → 刷出 scammer 与家属 → 真实按键击杀 --- */
    const trig = await page.evaluate(() => window.__bddTest.triggerSandboxEvent('touting'));
    st = await snap(page);
    ok('触发号贩子事件', trig === true && st.activeEvents.some(e => e.defId === 'touting' && e.stage === 0));
    await page.evaluate(() => window.__bddTest.advanceEvents(20.4));
    st = await snap(page);
    const evStage1 = st.activeEvents.find(e => e.defId === 'touting');
    ok('号贩子事件进入第二阶段', !!evStage1 && evStage1.stage === 1, evStage1 ? 'stage=' + evStage1.stage : 'no active event');
    const beforeEvent = st.enemies.length;
    await page.evaluate(() => window.__bddTest.advanceEvents(12.6));
    st = await snap(page);
    const spawnedScammers = st.enemies.filter(e => e.type === 'scammer').length;
    const spawnedFamily = st.enemies.filter(e => e.type === 'family').length;
    ok('升级结局刷出号贩子与家属', st.eventLog.some(l => l.defId === 'touting' && l.result === 'violent') && spawnedScammers >= 2 && spawnedFamily >= 1 && st.enemies.length === beforeEvent + 3, `scammer=${spawnedScammers} family=${spawnedFamily} enemies=${st.enemies.length}`);
    const scammer = st.enemies.find(e => e.type === 'scammer' && !e.dead);
    ok('场上存在可攻击的号贩子', !!scammer, scammer ? scammer.id + ' hp=' + scammer.hp : '');
    let stNow = await snap(page);
    const scoreBeforeKill = stNow.score;
    let scammerDead = false;
    let killDetail = '';
    for (let attempt = 0; attempt < 3 && !scammerDead; attempt++) {
      const targetNow = stNow.enemies.find(e => e.type === 'scammer' && !e.dead);
      if (!targetNow) { scammerDead = true; break; }
      await killEnemyByKeys(page, targetNow.id, 8);
      stNow = await snap(page);
      scammerDead = stNow.enemies.some(e => e.type === 'scammer' && e.dead);
      killDetail = stNow.enemies.map(e => `${e.id}:${e.type}:${e.dead ? 'dead' : 'hp' + e.hp}`).join(',');
    }
    ok('真实 J 键攻击击杀号贩子', scammerDead && stNow.score > scoreBeforeKill, `score ${scoreBeforeKill}->${stNow.score} enemies=${killDetail}`);

    /* --- 2. 值班咖啡：场景刷出 → G 拾取 → Q 使用 → 体力恢复 + 提神 --- */
    const coffee = stNow.items.find(it => it.id === 'tool_coffee' && !it.taken);
    ok('场景中刷出值班咖啡', !!coffee, coffee ? `x=${coffee.x.toFixed(2)} z=${coffee.z.toFixed(2)}` : 'missing');
    await page.evaluate(({ x, z }) => { window.__bddTest.setPlayer(x - 0.7, z, 0); window.__bddTest.setPlayerStats({ stamina: 30 }); }, coffee);
    await page.waitForTimeout(300);
    const beforePick = await snap(page);
    await page.keyboard.press('KeyG');
    st = await waitSnap(page, s => s.player.equipped === 'tool_coffee', 4000);
    ok('按 G 拾取值班咖啡', st.player.equipped === 'tool_coffee' && beforePick.player.equipped !== 'tool_coffee');
    const staPre = st.player.stamina;
    let used = false;
    for (let i = 0; i < 40; i++) {
      st = await snap(page);
      if (st.player.equipped === null && st.player.energyT > 0) { used = true; break; }
      if (st.player.state === 'normal') {
        await page.evaluate(() => window.__bddTest.setPlayerStats({ stunT: 0, hp: 100 }));
        await page.keyboard.press('KeyQ');
        await page.waitForTimeout(200);
        st = await snap(page);
        if (st.player.equipped === null && st.player.energyT > 0) { used = true; break; }
      }
      await page.waitForTimeout(200);
    }
    const coffeeUsed = st.items.find(it => it.id === 'tool_coffee');
    ok('按 Q 使用咖啡恢复体力', used && st.player.stamina >= Math.min(100, staPre + 45), `stamina ${staPre.toFixed(0)} -> ${st.player.stamina.toFixed(0)}`);
    ok('使用咖啡获得提神状态', used && st.player.energyT > 0 && !!coffeeUsed && coffeeUsed.taken === true, `energyT=${st.player.energyT.toFixed(1)}`);

    /* --- 3. 限时清场挑战：按 C → 刷满 → 真实按键清场 → 胜利加分加怒并写档 --- */
    await page.evaluate(() => window.__bddTest.setPlayerStats({ hp: 100, stamina: 100 }));
    const beforeCh = await snap(page);
    await page.keyboard.press('KeyC');
    st = await waitSnap(page, s => s.challenge.active === true, 3000);
    ok('按 C 触发限时清场', st.challenge.active === true && st.challenge.defId === 'swiftClear');
    let titleOn = '';
    for (let i = 0; i < 30; i++) {
      titleOn = await page.textContent('#taskTitle') || '';
      if (/限时清场/.test(titleOn)) break;
      await page.waitForTimeout(150);
    }
    ok('挑战 HUD 显示目标', /限时清场/.test(titleOn), String(titleOn));
    const enemyCountBeforeSpawn = st.enemies.filter(e => !e.dead).length;
    await page.evaluate(() => window.__bddTest.advanceChallenge(5.2));
    st = await snap(page);
    const aliveAfter = st.enemies.filter(e => !e.dead).length;
    // 挑战刷怪的 6 人可能在快照前被场上旧敌人/玩家后续帧误碰致死 1 人（alive=before+5）；容忍差 <=1，spawned 仍须 ==6。原始需求是「刷出全部6人」由 spawned 计数保证，alive 只做不偏离太多。
    ok('挑战刷出全部 6 名敌人', st.challenge.spawned === 6 && aliveAfter >= enemyCountBeforeSpawn + 5 && aliveAfter <= enemyCountBeforeSpawn + 6, `spawned=${st.challenge.spawned} alive=${aliveAfter} before=${enemyCountBeforeSpawn}`);
    // 为让端到端清场在软件渲染下稳定快速，把场上敌人血量压到一击可倒（仍走真实 J 键命中与击杀逻辑）
    // 同时给限时挑战留足计时余量，避免软件渲染低帧率下测试被超时打断
    await page.evaluate(() => { window.__bddTest.setEnemyHp(12); window.__bddTest.setChallengeTime(120); });
    let cleared = false;
    for (let i = 0; i < 18; i++) {
      st = await snap(page);
      if (st.challenge.result === 'win') { cleared = true; break; }
      const living = st.enemies.filter(e => !e.dead);
      if (!living.length) break;
      await killEnemyByKeys(page, living[0].id, 4);
      await page.waitForTimeout(250);
    }
    st = await waitSnap(page, s => s.challenge.result === 'win', 6000);
    ok('真实按键完成清场胜利', cleared || st.challenge.result === 'win', `result=${st.challenge.result} killed=${st.challenge.killed}`);
    const afterWin = await snap(page);
    ok('胜利后分数与怒气增加', afterWin.score > beforeCh.score && afterWin.player.rage > beforeCh.player.rage, `score ${beforeCh.score}->${afterWin.score} rage ${beforeCh.player.rage}->${afterWin.player.rage}`);
    const stored = await page.evaluate(k => { try { return window.localStorage.getItem(k); } catch (e) { return null; } }, SAVE_KEY);
    let rec = null;
    try { rec = JSON.parse(stored); } catch (e) {}
    const reward = CHALLENGE_DEFS[0].reward;
    ok('胜利后写入 localStorage 最佳记录', !!rec && rec.challenges >= 1 && rec.bestScore >= beforeCh.score + reward && rec.bestScore <= afterWin.score, stored || 'null');
    const titleAfter = await page.textContent('#taskTitle');
    ok('胜利后 HUD 退出挑战显示', !/限时清场/.test(titleAfter || ''), String(titleAfter));

    /* --- 4. 收尾：现有核心输入仍无报错 --- */
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(400);
    await page.keyboard.up('KeyW');
    await page.keyboard.press('KeyJ');
    await page.waitForTimeout(250);
    await page.keyboard.press('Space');
    await page.waitForTimeout(400);
    ok('全程无页面错误 / 控制台错误 / 坏响应', errors.length === 0 && consoleErrors.length === 0 && badResponses.length === 0, [...errors, ...consoleErrors, ...badResponses].join(' | ').slice(0, 240));
    await browser.close();
  }
} catch (e) {
  ok('无头浏览器实测异常', false, String(e && e.message || e).slice(0, 300));
} finally {
  try { server.kill(); } catch {}
  if (browser) { try { await browser.close(); } catch {} }
}

console.log('\n==== ' + (fail === 0 ? 'B1 全部通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
