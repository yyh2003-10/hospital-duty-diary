// C3 检查：突发事件多处理方式（安抚/递咖啡/离开）与短事件后果可见。
// 纯逻辑（events.js 处理选项 + story_event_graph.js 锁定原因/后果预览）：
//   选项锁定（体力/咖啡）、resolveEventHandling 校验与冷却减半、旧 pacifyEvent 兼容、
//   choiceLockReason 逐项原因、effectSummary 后果短句。
// 静态接线：F 打开处理菜单、主循环 onEnd 分支、测试快照新增字段、CSS 锁定样式。
// 无头浏览器（?low&test=1，真实键盘）：
//   自由活动触发 familyArgument → 传送到事件旁按 F 打开菜单 → 按 1 安抚（体力-15、+50、和平日志、附近 NPC 记 assist）→
//   触发 drunkIntrusion → 按 F → 按 2 递咖啡（咖啡次数-1、+35）→
//   触发 touting → 按 F → 按 3 离开（departed 日志、无奖励、冷却减半、无刷怪）→
//   测试触发 cart_knock 短事件 → 选项显示 → 按 1 道歉（关系上升、NPC 记忆含 assist、历史记录）→ 全程无页面错误。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { EVENT_DEFS, EVENT_HANDLINGS, createEventManager, triggerEvent, pacifyEvent, resolveEventHandling, eventHandlingOptions, updateEvents } from '../src/events.js';
import { createStoryRuntime, noteSharedEvent, selectEvent, startEvent, resolveChoice, availableChoices, choiceLockReason, effectSummary, choicePreview, STORY_EVENT_MAP } from '../src/story_event_graph.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

/* ---------- 1. 纯逻辑：事件处理方式 ---------- */
const hooks = () => ({
  pickSpot: () => ({ x: 2, z: -8 }),
  pickDetail: () => ({ name: '张先生', line: '凭什么！', escalate: '叫领导来！', calm: '好吧。', desc: '走廊吵成一团', hint: '家属冲过来了！' }),
  onTrigger: () => {}, onStage: () => {}, onEnd: () => {},
});
ok('三种处理方式定义齐全', ['pacify', 'offer_drink', 'leave'].every(id => EVENT_HANDLINGS[id]));
ok('分数梯度 安抚>递咖啡>离开', EVENT_HANDLINGS.pacify.score > EVENT_HANDLINGS.offer_drink.score && EVENT_HANDLINGS.offer_drink.score > EVENT_HANDLINGS.leave.score);

{
  const mgr = createEventManager();
  const ev = triggerEvent(mgr, 'familyArgument', 0, hooks());
  const opts = eventHandlingOptions(ev, { stamina: 100, hasCoffee: true });
  ok('三项都可用（体力足+有咖啡）', opts.length === 3 && opts.every(o => !o.locked), opts.map(o => o.id).join(','));
  const lowStamina = eventHandlingOptions(ev, { stamina: 10, hasCoffee: true });
  ok('体力不足锁安抚并说明', lowStamina[0].locked && /体力不足/.test(lowStamina[0].lockReason), lowStamina[0].lockReason);
  const noCoffee = eventHandlingOptions(ev, { stamina: 100, hasCoffee: false });
  ok('无咖啡锁递咖啡并说明', noCoffee[1].locked && /没有可用/.test(noCoffee[1].lockReason), noCoffee[1].lockReason);
  const noStaminaNoCoffee = eventHandlingOptions(ev, { stamina: 0, hasCoffee: false });
  ok('离开永远可用', noStaminaNoCoffee[2].locked === false);
  // 锁定时不可处理
  const lockedRes = resolveEventHandling(mgr, ev, 'pacify', 1, hooks(), { stamina: 5, hasCoffee: false });
  ok('锁定时处理失败且事件仍活跃', lockedRes.ok === false && ev.state === 'active');
  // 离开：departed 结局、冷却减半
  const left = resolveEventHandling(mgr, ev, 'leave', 2, hooks(), { stamina: 0, hasCoffee: false });
  ok('离开成功 departed', left.ok === true && left.result === 'departed' && ev.result === 'departed');
  ok('离开后冷却减半（26→13）', mgr.cooldowns.familyArgument === 13, 'cd=' + mgr.cooldowns.familyArgument);
  ok('离开记入 left 统计与日志', mgr.stats.left === 1 && mgr.log.some(l => l.result === 'departed' && l.handling === 'leave'));
}
{
  const mgr = createEventManager();
  const ev = triggerEvent(mgr, 'drunkIntrusion', 0, hooks());
  const res = resolveEventHandling(mgr, ev, 'offer_drink', 1, hooks(), { stamina: 100, hasCoffee: true });
  ok('递咖啡和平化解 +35', res.ok && res.result === 'peaceful' && res.scoreDelta === 35 && mgr.stats.peaceful === 1 && mgr.stats.handled === 1);
}
{
  const mgr = createEventManager();
  const ev = triggerEvent(mgr, 'touting', 0, hooks());
  const res = resolveEventHandling(mgr, ev, 'pacify', 1, hooks(), { stamina: 20, hasCoffee: false });
  ok('安抚和平化解 +50', res.ok && res.scoreDelta === 50 && mgr.stats.peaceful === 1);
}
{
  // 氛围事件不可处理；未知处理方式拒绝；旧 pacifyEvent 仍兼容
  const mgr = createEventManager();
  const ev = triggerEvent(mgr, 'powerFlicker', 0, hooks());
  ok('氛围事件无处理选项', eventHandlingOptions(ev, { stamina: 100, hasCoffee: true }).length === 0);
  ok('氛围事件处理被拒', resolveEventHandling(mgr, ev, 'pacify', 1, hooks(), { stamina: 100, hasCoffee: true }).ok === false);
  const mgr2 = createEventManager();
  const ev2 = triggerEvent(mgr2, 'familyArgument', 0, hooks());
  ok('未知处理方式被拒', resolveEventHandling(mgr2, ev2, 'bribe', 1, hooks(), {}).ok === false && ev2.state === 'active');
  ok('旧 pacifyEvent 入口兼容', pacifyEvent(mgr2, ev2, 2, hooks()) === true && ev2.result === 'peaceful');
}

/* ---------- 2. 纯逻辑：短事件锁定原因与后果预览 ---------- */
{
  const rt = createStoryRuntime({ time: 100 });
  rt.alert = 0.6;
  const cart = STORY_EVENT_MAP.cart_knock;
  const locked = availableChoices(rt, cart, { region: 'rehabilitation', actors: [{ identity: 'patient' }], now: 100 });
  const handCart = locked.find(c => c.id === 'hand_cart');
  ok('高警戒时 hand_cart 锁定并说明原因', handCart.locked && /警戒过高/.test(handCart.lockReason), handCart && handCart.lockReason);
  rt.alert = 0.3;
  const open = availableChoices(rt, cart, { region: 'rehabilitation', actors: [{ identity: 'patient' }], now: 100 });
  ok('低警戒时 hand_cart 可选', open.find(c => c.id === 'hand_cart').locked === false);
  ok('choiceLockReason 无 requires 返回空', choiceLockReason(rt, { id: 'x' }, {}) === '');
  ok('后果预览含关系与警戒', /关系 \+18/.test(effectSummary({ relation: 0.18 })) && /警戒 -12/.test(effectSummary({ alert: -0.12 })), effectSummary({ relation: 0.18, alert: -0.12 }));
  ok('后果预览含区域状态', /住院区：quiet/.test(effectSummary({ regionState: { inpatient: 'quiet' } })));
  ok('空后果预览为空串', effectSummary({}) === '' && effectSummary() === '');
  ok('choicePreview 取 effects', /关系 -28/.test(choicePreview(cart.choices.find(c => c.id === 'blame'))));
  // 真实流程：撞人 → 触发 → 选道歉 → 后果落到 runtime
  noteSharedEvent(rt, { type: 'prop.bumpedNpc' }, 100);
  const started = startEvent(rt, 'cart_knock', { region: 'rehabilitation', actors: [{ identity: 'patient' }], now: 100 });
  ok('短事件可触发', !!started);
  const res = resolveChoice(rt, 'apologize', { now: 101 });
  ok('选道歉结算关系上升', res.ok === true && rt.relations.player > 0 && rt.history.some(h => h.choiceId === 'apologize'), 'rel=' + rt.relations.player.toFixed(2));
}

/* ---------- 3. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const cssSrc = fs.readFileSync(path.join(root, 'src', 'style.css'), 'utf8');
const wiring = [
  ['F 打开处理菜单', mainSrc.includes('openEventHandling(ev)')],
  ['处理菜单函数齐全', mainSrc.includes('function openEventHandling(ev)') && mainSrc.includes('function chooseEventHandling(index)') && mainSrc.includes('function closeEventHandling()')],
  ['安抚菜单项成本文案', fs.readFileSync(path.join(root, 'src', 'events.js'), 'utf8').includes('上前安抚 · 体力-15 · +50 分')],
  ['递咖啡消耗随身咖啡', mainSrc.includes('spendCoffeeForHandling()') && mainSrc.includes("it.def.id === 'tool_coffee'")],
  ['onEnd 按 handling 给分', mainSrc.includes('ev.scoreDelta') && mainSrc.includes('scorePopup(`+${pts} 化解冲突`')],
  ['onEnd 离开分支', mainSrc.includes("ev.result === 'departed'")],
  ['短事件锁定渲染', mainSrc.includes('availableChoices(storyRt, def') && mainSrc.includes('scLocked') && mainSrc.includes('c.lockReason')],
  ['短事件后果进记忆', mainSrc.includes("remember(npc.brain, res.effects.relation > 0 ? 'assist' : 'witness'")],
  ['横幅带后果摘要', mainSrc.includes('effectSummary(res.effects)')],
  ['快照带事件/短事件/NPC', mainSrc.includes('eventLog: eventMgr.log.map') && mainSrc.includes('handling: l.handling') && mainSrc.includes('story: { ...storySummary(storyRt)') && mainSrc.includes('npcs: ambientNpcs.map')],
  ['CSS 锁定按钮样式', cssSrc.includes('.scBtn.scLocked')],
  ['旧安抚横幅已替换', !mainSrc.includes("showBanner('安抚成功', ev.detail.name + ' 被劝住了', 2000);")],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 4. 无头浏览器端到端实测 ---------- */
const port = 5334;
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
async function goToEvent(page, defId) {
  const trig = await page.evaluate(id => window.__bddTest.triggerSandboxEvent(id), defId);
  let st = await snap(page);
  const ev = st.activeEvents.find(e => e.defId === defId);
  if (!ev) return { st, ev: null, trig };
  await page.evaluate(({ x, z }) => window.__bddTest.setPlayer(x, z, 0), ev);
  await page.waitForTimeout(300);
  return { st: await snap(page), ev, trig };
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
    const page = await ctx.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(String(e.message || e)));
    page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(base + '?low&test=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });
    await page.click('#btnSandbox');
    let st = await waitSnap(page, s => s.state === 'playing' && s.mode === 'sandbox', 8000);
    ok('进入自由活动', st.state === 'playing' && st.mode === 'sandbox');

    // --- 路径 1：安抚（体力-15、+50、和平、记忆 assist） ---
    {
      const { ev, trig } = await goToEvent(page, 'familyArgument');
      ok('触发家属争执', trig === true && !!ev, ev ? `x=${ev.x.toFixed(1)} z=${ev.z.toFixed(1)}` : 'no ev');
      // assist 只在安抚那一刻写给 8 米内 NPC；事后等走近补不上。安抚前先把任意 NPC 放到事件旁。
      if (ev) await page.evaluate(({ x, z }) => window.__bddTest.placeNpcNear(x, z, 1.5), ev);
      const before = await snap(page);
      const scoreBefore = before.score, staminaBefore = before.player.stamina;
      const relBefore = Math.max(0, ...before.npcs.map(n => n.relation || 0));
      await page.keyboard.press('KeyF');
      st = await waitSnap(page, s => s.eventHandling.open === true, 6000);
      ok('按 F 打开处理菜单', st.eventHandling.open === true && st.state === 'choice', JSON.stringify(st.eventHandling));
      const menuText = await page.textContent('#storyChoice .scList');
      ok('菜单含三种处理', /安抚/.test(menuText || '') && /咖啡/.test(menuText || '') && /离开/.test(menuText || ''), (menuText || '').replace(/\s+/g, ' ').slice(0, 160));
      await page.keyboard.press('Digit1');
      st = await waitSnap(page, s => s.eventHandling.open === false && s.eventLog.some(l => l.defId === 'familyArgument'), 6000);
      const log1 = st.eventLog.find(l => l.defId === 'familyArgument');
      ok('选安抚：和平结局+50分+体力-15', !!log1 && log1.result === 'peaceful' && log1.handling === 'pacify' && st.score === scoreBefore + 50 && st.player.stamina <= staminaBefore - 10,
        `score ${scoreBefore}->${st.score} stamina ${staminaBefore.toFixed(0)}->${st.player.stamina.toFixed(0)} log=${JSON.stringify(log1)}`);
      // 安抚前已把 NPC 放到事件旁，assist 应在安抚瞬间写入；保留短等容错即可。
      st = await waitSnap(page, s => s.npcs.some(n => n.memory.includes('assist')), 3000);
      ok('安抚后附近 NPC 记 assist', st.npcs.some(n => n.memory.includes('assist')), st.npcs.map(n => n.name + ':' + n.memory.join('/')).join(' '));
    }

    // --- 路径 2：递咖啡（消耗 1 次、+35） ---
    {
      const { ev, trig } = await goToEvent(page, 'drunkIntrusion');
      ok('触发醉酒闯入', trig === true && !!ev);
      const before = await snap(page);
      const coffeeSlot = before.loadout.find(l => l.id === 'tool_coffee');
      const scoreBefore = before.score;
      await page.keyboard.press('KeyF');
      st = await waitSnap(page, s => s.eventHandling.open === true, 6000);
      await page.keyboard.press('Digit2');
      st = await waitSnap(page, s => s.eventHandling.open === false && s.eventLog.some(l => l.defId === 'drunkIntrusion'), 6000);
      const after = await snap(page);
      const coffeeAfter = after.loadout.find(l => l.id === 'tool_coffee');
      const log2 = after.eventLog.find(l => l.defId === 'drunkIntrusion');
      ok('选递咖啡：和平+35且咖啡-1', !!log2 && log2.result === 'peaceful' && log2.handling === 'offer_drink' && after.score === scoreBefore + 35 && coffeeAfter.charges === coffeeSlot.charges - 1,
        `score ${scoreBefore}->${after.score} coffee ${coffeeSlot.charges}->${coffeeAfter.charges} log=${JSON.stringify(log2)}`);
    }

    // --- 路径 3：暂时离开（departed、无奖励、无刷怪、冷却减半） ---
    {
      const { ev, trig } = await goToEvent(page, 'touting');
      ok('触发号贩子揽客', trig === true && !!ev);
      const before = await snap(page);
      const scoreBefore = before.score, enemiesBefore = before.enemies.length;
      await page.keyboard.press('KeyF');
      st = await waitSnap(page, s => s.eventHandling.open === true, 6000);
      await page.keyboard.press('Digit3');
      st = await waitSnap(page, s => s.eventHandling.open === false && s.eventLog.some(l => l.defId === 'touting'), 6000);
      const log3 = st.eventLog.find(l => l.defId === 'touting');
      ok('选离开：departed 无奖励不刷怪', !!log3 && log3.result === 'departed' && log3.handling === 'leave' && st.score === scoreBefore && st.enemies.length === enemiesBefore,
        `score ${scoreBefore}->${st.score} enemies ${enemiesBefore}->${st.enemies.length} log=${JSON.stringify(log3)}`);
      ok('离开后事件不再活跃', !st.activeEvents.some(e => e.defId === 'touting'));
    }

    // --- 路径 4：短事件 cart_knock 道歉（锁定项可见、后果进记忆） ---
    {
      const actorPlaced = await page.evaluate(() => {
        window.__bddTest.setPlayer(0, 40, 0);
        const placed = window.__bddTest.placeStoryActorNear(0, 40);
        window.__bddTest.setStoryAlert(0.6);
        window.__bddTest.noteStoryBump();
        return placed;
      });
      ok('康复走廊附近有短事件参与者', actorPlaced);
      const trig = await page.evaluate(() => window.__bddTest.triggerStoryEvent('cart_knock'));
      st = await waitSnap(page, s => s.state === 'choice' && s.story.active === 'cart_knock', 6000);
      ok('触发短事件 cart_knock 打开选择', trig === true && st.story.active === 'cart_knock' && st.state === 'choice', JSON.stringify(st.story));
      const listText = await page.textContent('#storyChoice .scList');
      ok('高警戒时「先把推车推到墙边」锁定并说明', /先把推车推到墙边再解释（警戒过高/.test(listText || ''), (listText || '').replace(/\s+/g, ' ').slice(0, 200));
      const relBefore = st.story.relation;
      const npcAssistBefore = st.npcs.some(n => n.memory.includes('assist'));
      await page.keyboard.press('Digit1');
      st = await waitSnap(page, s => s.state === 'playing' && s.story.history.includes('cart_knock:apologize'), 6000);
      ok('选道歉：短事件结算且关系上升', st.story.history.includes('cart_knock:apologize') && st.story.relation > relBefore,
        `rel ${relBefore.toFixed(2)}->${st.story.relation.toFixed(2)} history=${st.story.history.join(',')}`);
      ok('短事件选择进 NPC 记忆', st.npcs.some(n => n.memory.includes('assist')));
    }

    ok('全程无页面/控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
  }
} catch (e) {
  ok('无头实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}

console.log(fail === 0 ? '\n==== 事件多处理方式与短事件后果检查通过 ====' : `\n==== ${fail} 项失败 ====`);
process.exit(fail === 0 ? 0 : 1);
