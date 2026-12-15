// B1 检查：限时清场挑战状态机、轻量存档、号贩子/号贩子事件/值班咖啡数据与接线，
// 外加一次无头浏览器实测：开始界面存档显示与清除、自由活动按 C 触发限时清场、敌人刷出、倒计时递减、无报错。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { CHALLENGE_DEFS, createChallenge, nextChallengeDef, startChallenge, registerKill, updateChallenge, challengeHudText } from '../src/challenge.js';
import { SAVE_KEY, createEmptyRecord, loadRecord, saveRecord, recordRun, recordChallenge, clearRecord, formatRecord } from '../src/save.js';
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
  rec = recordChallenge(rec);
  ok('清场次数累加', rec.challenges === 1);
  ok('写入存档', saveRecord(storage, rec) === true && mem.has(SAVE_KEY));
  const back = loadRecord(storage);
  ok('读回一致', back.bestScore === 420 && back.bestCombo === 8 && back.runs === 2 && back.challenges === 1);
  ok('格式化显示', formatRecord(back).includes('420') && formatRecord(back).includes('清场 1'));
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
  ["开始界面清除存档", mainSrc.includes("btnClearSave") && htmlSrc.includes('id="btnClearSave"')],
  ["开始界面纪录位", htmlSrc.includes('id="saveRecord"') && htmlSrc.includes('id="ctrlsDesktop"') && htmlSrc.includes('限时清场')],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 5. 无头浏览器实测 ---------- */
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
    const errors = [], consoleErrors = [];
    page.on('pageerror', e => errors.push(String(e && e.message || e)));
    page.on('console', m => { if (m.type() === 'error') consoleErrors.push(m.text().slice(0, 200)); });

    await page.goto(base + '?low', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });
    const recText = await page.textContent('#saveRecord');
    ok('开始界面显示本地最佳记录', /1234/.test(recText || '') && /×9/.test(recText || ''), recText);
    await page.click('#btnClearSave');
    await page.waitForTimeout(150);
    const clearedText = await page.textContent('#saveRecord');
    const storedAfterClear = await page.evaluate(k => { try { return window.localStorage.getItem(k); } catch (e) { return 'err'; } }, SAVE_KEY);
    ok('清除按钮清空记录', /暂无/.test(clearedText || '') && storedAfterClear === null, String(clearedText));

    await page.click('#btnSandbox');
    await page.waitForTimeout(600);
    ok('进入自由活动', (await page.evaluate(() => document.body.classList.contains('playing'))));
    await page.keyboard.press('KeyC');
    let title = '';
    for (let i = 0; i < 40; i++) {
      await page.waitForTimeout(250);
      title = await page.textContent('#taskTitle') || '';
      if (/限时清场|硬茬集中/.test(title)) break;
    }
    ok('按 C 触发限时清场并显示 HUD', /限时清场|硬茬集中/.test(title), title);
    const sub1 = await page.textContent('#taskSub') || '';

    let labels = 0;
    for (let i = 0; i < 30; i++) {
      await page.waitForTimeout(250);
      labels = await page.evaluate(() => document.querySelectorAll('.elabel').length);
      if (labels > 0) break;
    }
    ok('挑战刷出敌人', labels > 0, 'labels=' + labels);

    // 软件渲染下帧率很低，轮询等待倒计时文本变化（最多 20 秒）
    let sub3 = sub1;
    for (let i = 0; i < 50; i++) {
      await page.waitForTimeout(400);
      sub3 = await page.textContent('#taskSub') || '';
      if (sub1.length > 0 && sub3 !== sub1) break;
    }
    ok('倒计时在走', sub1.length > 0 && sub1 !== sub3, sub1 + ' -> ' + sub3);

    // 既有核心流程在新玩法开启时仍可用：移动 / 攻击 / 闪避
    const before = await page.evaluate(() => location.href);
    await page.keyboard.down('KeyW');
    await page.waitForTimeout(500);
    await page.keyboard.up('KeyW');
    await page.keyboard.press('KeyJ');
    await page.waitForTimeout(300);
    await page.keyboard.press('Space');
    await page.waitForTimeout(400);
    ok('挑战中移动攻击闪避无报错', errors.length === 0 && consoleErrors.length === 0, [...errors, ...consoleErrors].join(' | ').slice(0, 240));
    ok('页面未跳转', (await page.evaluate(() => location.href)) === before);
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
