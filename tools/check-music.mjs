// B2 声音与音乐检查：
// 纯逻辑（src/music.js）：状态机优先级、强度与分区底噪预设；
// 静态接线：导演/空间声/静音持久化/暂停停乐/后处理 music uniform/HTML 控件与说明；
// 无头浏览器（?low&test=1，真实键盘）：进入自由活动后音乐节点存在且状态=calm；
//   按 C 挑战后状态进 combat 且 beatStep 增长；按 M 静音状态为 off；刷 Boss 后状态为 boss。
import { spawn, execSync } from 'node:child_process';
import { chromium } from 'playwright-core';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MUSIC_STATES, MUSIC_DEFS, nextMusicState, musicIntensity, AMBIENT_DEFS, ambientForZone } from '../src/music.js';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

/* ---------- 1. 纯逻辑 ---------- */
ok('音乐状态全集', JSON.stringify(MUSIC_STATES) === JSON.stringify(['off', 'calm', 'alert', 'combat', 'boss', 'menu']));
ok('每个状态都有参数', MUSIC_STATES.every(s => MUSIC_DEFS[s] && typeof MUSIC_DEFS[s].bpm === 'number' && typeof MUSIC_DEFS[s].gain === 'number'));
ok('Boss 节拍比平静更快', MUSIC_DEFS.boss.bpm > MUSIC_DEFS.calm.bpm && MUSIC_DEFS.combat.bpm > MUSIC_DEFS.calm.bpm);
ok('静音优先于一切', nextMusicState({ gameState: 'playing', muted: true, bossActive: true }) === 'off');
ok('菜单用 menu', nextMusicState({ gameState: 'menu' }) === 'menu');
ok('非 playing 回到 calm', nextMusicState({ gameState: 'paused' }) === 'calm' && nextMusicState({ gameState: 'story' }) === 'calm');
ok('Boss 优先于普通敌人', nextMusicState({ gameState: 'playing', bossActive: true, liveEnemies: 3, challengeActive: true }) === 'boss');
ok('挑战/有敌/刚命中 -> combat', nextMusicState({ gameState: 'playing', challengeActive: true }) === 'combat'
  && nextMusicState({ gameState: 'playing', liveEnemies: 1 }) === 'combat'
  && nextMusicState({ gameState: 'playing', recentHit: 1.2 }) === 'combat');
ok('警报 -> alert', nextMusicState({ gameState: 'playing', emergency: true }) === 'alert');
ok('无事 -> calm', nextMusicState({ gameState: 'playing' }) === 'calm');
ok('强度映射', musicIntensity('off') === 0 && musicIntensity('boss') >= musicIntensity('combat') && musicIntensity('combat') > musicIntensity('calm'));
ok('分区底噪齐全且未知区兜底', ['inpatient', 'nursing_station', 'outpatient', 'emergency', 'pharmacy', 'treatment', 'staff', 'rehabilitation', 'cafeteria', 'imaging', 'lobby', 'logistics'].every(z => AMBIENT_DEFS[z] && ambientForZone(z).gain > 0) && ambientForZone('不存在的区').gain > 0);
ok('急诊区底噪比药房响', ambientForZone('emergency').gain > ambientForZone('pharmacy').gain);

/* ---------- 2. 静态接线 ---------- */
const mainSrc = fs.readFileSync(path.join(root, 'src', 'main.js'), 'utf8');
const htmlSrc = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const cssSrc = fs.readFileSync(path.join(root, 'src', 'style.css'), 'utf8');
const postSrc = fs.readFileSync(path.join(root, 'src', 'postfx.js'), 'utf8');
const wiring = [
  ['导演按玩法切音乐+分区底噪', mainSrc.includes('function updateMusicDirector(dt)') && mainSrc.includes("from './music.js'") && mainSrc.includes('AudioSys.setMusicState(st)') && mainSrc.includes('AudioSys.setAmbientZone(regionAt(player.pos.x, player.pos.z))')],
  ['导演接入主循环', mainSrc.includes('updateMusicDirector(dt);')],
  ['空间声：声像+距离衰减', mainSrc.includes('function soundDistAt(pos)') && mainSrc.includes('soundDistAt(soundTarget.pos)') && mainSrc.includes('route(node, pan = 0, dist = 1)')],
  ['命中/击杀记录最近命中时间', mainSrc.includes('lastHitAt = game.time')],
  ['静音持久化 + M 键', mainSrc.includes("localStorage.setItem('hospital-duty-diary.muted'") && mainSrc.includes("e.code === 'KeyM'") && mainSrc.includes('function setMusicMuted(m, saveIt = true)')],
  ['暂停停乐', mainSrc.includes("musicPaused = true") && mainSrc.includes("AudioSys.setMusicState(musicPaused ? 'off' : AudioSys.musicState)")],
  ['触屏清场按钮接线', mainSrc.includes("const chBtn = $('btnChallenge')") && mainSrc.includes('tryStartChallenge()')],
  ['HTML 控件/说明', htmlSrc.includes('id="btnMute"') && htmlSrc.includes('id="btnChallenge"') && htmlSrc.includes('静音开关在右上角')],
  ['触屏常显清场按钮', cssSrc.includes('body.touch.playing #btnChallenge')],
  ['后处理音乐 uniform', postSrc.includes('uMusic: { value: 0 }') && postSrc.includes('u.uMusicBeat.value = current.beat') && mainSrc.includes("music: AudioSys.musicState === 'boss'")],
  ['测试快照带音乐状态', mainSrc.includes('music: AudioSys.musicSnapshot()') && mainSrc.includes('setMusicMuted(m) { setMusicMuted(m); }')],
];
for (const [name, pass] of wiring) ok('接线：' + name, pass);

/* ---------- 3. 无头浏览器实测 ---------- */
const port = 5327;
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
    await page.goto(base + '?low&test=1', { waitUntil: 'domcontentloaded', timeout: 60000 });
    await page.waitForSelector('#btnSandbox', { state: 'visible', timeout: 60000 });
    await page.click('#btnSandbox');
    // 无头音频上下文通常 suspended，director 仍会建节点并切状态
    let st = await waitSnap(page, s => s.state === 'playing' && s.music && s.music.hasMusic, 10000);
    ok('进入自由活动后音乐节点就绪且为 calm', st.state === 'playing' && st.music.state === 'calm' && st.music.hasMusic === true && st.music.hasAmbient === true, JSON.stringify(st.music));
    const beat0 = st.music.beatStep;

    // 按 C 开挑战：状态进 combat，节拍计数增长
    await page.keyboard.press('KeyC');
    st = await waitSnap(page, s => s.music.state === 'combat' && s.challenge.active, 8000);
    ok('按 C 开挑战后音乐进 combat', st.music.state === 'combat' && st.challenge.active === true, `music=${st.music.state} beat=${st.music.beatStep}`);
    await page.waitForTimeout(2000);
    st = await snap(page);
    ok('combat 时节拍在推进', st.music.beatStep > beat0, `beat ${beat0} -> ${st.music.beatStep}`);

    // 按 M 静音：状态 off，按钮显示静音
    await page.keyboard.press('KeyM');
    st = await waitSnap(page, s => s.music.muted === true && s.music.state === 'off', 6000);
    ok('按 M 静音且音乐状态 off', st.music.muted === true && st.music.state === 'off');
    const muteText = await page.textContent('#btnMute');
    ok('静音按钮显示已静音', /静音/.test(muteText || ''), muteText);
    // 再按 M 恢复
    await page.keyboard.press('KeyM');
    st = await waitSnap(page, s => s.music.muted === false, 6000);
    ok('再按 M 恢复声音', st.music.muted === false);

    // 刷 Boss：音乐进 boss
    await page.evaluate(() => window.__bddTest.spawnEnemyNear('boss', 2.4));
    st = await waitSnap(page, s => s.music.state === 'boss', 8000);
    ok('Boss 在场时音乐进 boss', st.music.state === 'boss', `state=${st.music.state}`);

    ok('全程无页面错误 / 控制台错误', errors.length === 0, errors.slice(0, 3).join(' | '));
    await ctx.close();
  }
} catch (e) {
  ok('无头浏览器实测异常', false, String(e && e.message || e).slice(0, 400));
} finally {
  if (browser) await browser.close().catch(() => {});
  server.kill();
}

console.log(fail === 0 ? '\n==== 声音与音乐检查通过 ====' : `\n==== ${fail} 项失败 ====`);
process.exit(fail === 0 ? 0 : 1);
