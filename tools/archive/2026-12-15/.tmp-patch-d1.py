import pathlib
root = pathlib.Path('.')

def patch(path, pairs, allow_missing=False):
    p = root / path
    s = p.read_text(encoding='utf-8')
    for old, new in pairs:
        n = s.count(old)
        if n == 0 and allow_missing:
            print(f'SKIP (missing) {path}: {old[:60]!r}')
            continue
        assert n == 1, f'{path}: count {n} for {old[:80]!r}'
        s = s.replace(old, new)
    p.write_text(s, encoding='utf-8')
    print('patched', path)

# ---------- src/challenge.js ----------
patch('src/challenge.js', [
    ("""export const CHALLENGE_DEFS = [
  {
    id: 'swiftClear', title: '限时清场', desc: '60 秒内击退 6 名闹事者',
    time: 60, reward: 500, rage: 35, spawnGap: 0.85,
    pool: ['family', 'drunk', 'scammer', 'family', 'drunk', 'chief'],
  },
  {
    id: 'toughCrowd', title: '硬茬集中', desc: '50 秒内拿下 4 名难缠角色',
    time: 50, reward: 650, rage: 40, spawnGap: 1.0,
    pool: ['chief', 'scammer', 'scammer', 'family'],
  },
];""",
     """export const CHALLENGE_DEFS = [
  {
    id: 'swiftClear', title: '限时清场', desc: '60 秒内击退 6 名闹事者',
    time: 60, reward: 500, rage: 35, spawnGap: 0.85,
    pool: ['family', 'drunk', 'scammer', 'family', 'drunk', 'chief'],
  },
  {
    id: 'toughCrowd', title: '硬茬集中', desc: '50 秒内拿下 4 名难缠角色',
    time: 50, reward: 650, rage: 40, spawnGap: 1.0,
    pool: ['chief', 'scammer', 'scammer', 'family'],
  },
  {
    id: 'toutingSweep', title: '号贩子大清查', desc: '45 秒内击退 5 名号贩子与纠缠者',
    time: 45, reward: 600, rage: 40, spawnGap: 0.9,
    pool: ['scammer', 'scammer', 'family', 'scammer', 'scammer'],
  },
];"""),
    ("""// 轮换下一次挑战（两次不连续重复同一类型）
export function nextChallengeDef(ch) {
  return CHALLENGE_DEFS[(ch.turn || 0) % CHALLENGE_DEFS.length];
}""",
     """// 轮换下一次挑战（两次不连续重复同一类型）
export function nextChallengeDef(ch) {
  return CHALLENGE_DEFS[(ch.turn || 0) % CHALLENGE_DEFS.length];
}

// 号贩子大清查池：touting_day 班次时号贩子更多（纯函数，返回词表副本）
export function challengePoolFor(def, shiftId) {
  if (!def) return [];
  if (def.id === 'toutingSweep' && shiftId === 'touting_day') {
    return ['scammer', 'scammer', 'scammer', 'family', 'scammer', 'scammer'];
  }
  return def.pool.slice();
}"""),
])

# ---------- src/challenge.js: startChallenge 支持整表池 ----------
patch('src/challenge.js', [
    ("""export function startChallenge(ch, def) {
  if (!ch || ch.active || !def) return false;
  ch.active = true;
  ch.def = def;""",
     """export function startChallenge(ch, def, pool) {
  if (!ch || ch.active || !def) return false;
  ch.active = true;
  ch.def = pool ? { ...def, pool: pool.slice() } : def;"""),
])

# ---------- src/main.js ----------
main_pairs = [
    # imports
    ("import { nextTaskOptions as nextTaskIndices } from './task_flow.js';",
     "import { nextTaskOptions as nextTaskIndices } from './task_flow.js';\nimport { shiftForWins, nextShiftInfo, eventWeights, pickWeightedId, pickFocusTask, titleForRun, runSummary, focusOutcome } from './shift.js';"),
    # challenge import check later; find its line dynamically below via assert-free
    # taskMgr 加班次字段 + curShift
    ("""const taskMgr = {
  idx: -1, phase: 'idle',   // idle / goto / interact / fight / rest / choice
  progress: 0, spawnQueue: [], spawnT: 0, restT: 0, nextTask: null, completed: new Set(),
};""",
     """const taskMgr = {
  idx: -1, phase: 'idle',   // idle / goto / interact / fight / rest / choice
  progress: 0, spawnQueue: [], spawnT: 0, restT: 0, nextTask: null, completed: new Set(),
  // D1：本局轮换
  shift: null, focusTaskId: null, focusDone: false,
};
let shiftFocusPool = [];
function refreshShiftUI() {
  // 开始界面显示当前轮换班次与上次称号（D1）
  const el = $('shiftInfo');
  if (!el) return;
  const info = nextShiftInfo(record.wins || 0);
  const last = record.lastTitle || '';
  el.textContent = `本班：${info.current.label} · ${info.current.desc}` +
    (info.next ? ` · 再胜 ${info.need} 局解锁「${info.next.label}」` : ' · 已解锁全部班次') +
    (last ? ` · 上局称号：${last}` : '');
}"""),
    # startTask 里刷重点任务提示
    ("""  const t = TASKS[i];
  const isBoss = t.type === 'combat' && t.boss;
  showBanner(`任务 ${taskMgr.completed.size + 1}/${TASKS.length}`, `${t.icon} ${t.title}`, 2100);""",
     """  const t = TASKS[i];
  const isBoss = t.type === 'combat' && t.boss;
  const isFocus = taskMgr.focusTaskId && t.id === taskMgr.focusTaskId;
  showBanner(`任务 ${taskMgr.completed.size + 1}/${TASKS.length}${isFocus ? ' · ★本局重点' : ''}`, `${t.icon} ${t.title}`, 2100);"""),
    # completeTask 记重点完成
    ("""  taskMgr.completed.add(completedIndex);""",
     """  taskMgr.completed.add(completedIndex);
  if (taskMgr.focusTaskId && t.id === taskMgr.focusTaskId) taskMgr.focusDone = true;"""),
    # tryStartChallenge 用班次池
    ("""  const def = nextChallengeDef(challenge);
  if (!startChallenge(challenge, def)) return false;
  showBanner('限时清场 · ' + def.title, def.desc + ' · 奖励 +' + def.reward + ' 分', 2200);""",
     """  const def = nextChallengeDef(challenge);
  const poolIds = challengePoolFor(def, taskMgr.shift ? taskMgr.shift.id : 'normal');
  if (!startChallenge(challenge, def, poolIds)) return false;
  showBanner('限时清场 · ' + def.title, def.desc + ' · 奖励 +' + def.reward + ' 分', 2200);"""),
    # HUD 重点标记
    ("""  TH.icon.textContent = t.icon || '📋';
  TH.title.textContent = `${taskMgr.completed.size + 1}/${TASKS.length} · ${t.title}`;""",
     """  TH.icon.textContent = t.icon || '📋';
  const isFocusTask = taskMgr.focusTaskId && t.id === taskMgr.focusTaskId;
  TH.title.textContent = `${taskMgr.completed.size + 1}/${TASKS.length}${isFocusTask ? ' ★' : ''} · ${t.title}`;"""),
    # resetGame 初始化 shift/focus
    ("""  taskMgr.nextTask = null; taskMgr.completed.clear(); taskChoiceOptions = null;""",
     """  taskMgr.nextTask = null; taskMgr.completed.clear(); taskChoiceOptions = null;
  taskMgr.shift = shiftForWins(record.wins || 0);
  taskMgr.focusTaskId = pickFocusTask(TASKS.map(q => q.id), (record.wins || 0) + (record.runs || 0) + 1);
  taskMgr.focusDone = false;
  shiftFocusPool = TASKS.map(q => q.id);"""),
    # startGame 提示班次
    ("""  if (mode === 'sandbox') showBanner('自由活动', '随时逛逛、交谈，或制造一点混乱', 3000);
  else showStory(STORY.opening, () => startTask(0));""",
     """  const shift = taskMgr.shift || shiftForWins(record.wins || 0);
  const focusT = TASKS.find(q => q.id === taskMgr.focusTaskId);
  const shiftLine = `【${shift.label}】${shift.desc}` + (focusT ? ` ★本局重点：${focusT.title}` : '');
  if (mode === 'sandbox') showBanner('自由活动 · ' + shift.label, shiftLine, 3200);
  else showStory(STORY.opening, () => { showBanner('本班轮换', shiftLine, 2400); startTask(0); });"""),
    # showResult：重点结算、称号、记录 lastTitle
    ("""function showResult(win, crosses, comboBonus) {
  document.body.classList.remove('playing');
  // B1：结算时写入本地最佳记录
  record = recordRun(record, { score: game.score, combo: player.maxCombo, win });""",
     """function showResult(win, crosses, comboBonus) {
  document.body.classList.remove('playing');
  // D1：重点任务结算 + 本局称号
  const summary = runSummary({
    win, score: game.score, combo: player.maxCombo,
    challenges: record.challenges || 0,
    handled: (eventMgr.stats && (eventMgr.stats.handled || 0)) || 0,
    crosses, tasks: taskMgr.completed.size,
    shiftId: taskMgr.shift ? taskMgr.shift.id : 'normal',
    focusTaskId: taskMgr.focusTaskId, focusDone: taskMgr.focusDone,
  });
  const foc = focusOutcome(summary, taskMgr.shift);
  if (foc.delta) game.score = Math.max(0, game.score + foc.delta);
  const title = titleForRun(summary);
  summary.titleId = title.id; summary.titleLabel = title.label;
  // B1：结算时写入本地最佳记录（D1 附带称号）
  record = recordRun(record, { score: game.score, combo: player.maxCombo, win, titleLabel: title.label });"""),
    ("""    <div class="statRow"><span>完成护理任务</span><b>${taskMgr.completed.size} / ${TASKS.length}</b></div>
    <div class="statRow"><span>累计救治红十字</span><b>✚ ${crosses}</b></div>`;""",
     """    <div class="statRow"><span>完成护理任务</span><b>${taskMgr.completed.size} / ${TASKS.length}</b></div>
    <div class="statRow"><span>本班</span><b>${taskMgr.shift ? taskMgr.shift.label : '普通班'}${focusTaskLine(summary, foc)}</b></div>
    <div class="statRow"><span>本局称号</span><b>${title.label}</b></div>
    <div class="statRow"><span>累计救治红十字</span><b>✚ ${crosses}</b></div>`;"""),
    # refreshSaveRecord 后刷 shiftInfo
    ("""function refreshSaveRecord() {
  const el = $('saveRecord');
  if (el) el.textContent = formatRecord(record);
}""",
     """function refreshSaveRecord() {
  const el = $('saveRecord');
  if (el) el.textContent = formatRecord(record);
  refreshShiftUI();
}
function focusTaskLine(summary, foc) {
  if (!summary.focusTaskId) return '';
  const t = TASKS.find(q => q.id === summary.focusTaskId);
  const name = t ? t.title : summary.focusTaskId;
  return ` · 重点「${name}」${summary.focusDone ? '完成 +150' : (foc && foc.delta < 0 ? `未完成 ${foc.delta}` : '未完成')}`;
}"""),
    # 快照加 shift/focus/title
    ("""        settings: { quality: currentSettings.quality, touchScale: currentSettings.touchScale, appliedQuality: APPLIED_QUALITY, tier: QUALITY_TIER },""",
     """        settings: { quality: currentSettings.quality, touchScale: currentSettings.touchScale, appliedQuality: APPLIED_QUALITY, tier: QUALITY_TIER },
        shiftRun: {
          shiftId: taskMgr.shift ? taskMgr.shift.id : null,
          focusTaskId: taskMgr.focusTaskId, focusDone: taskMgr.focusDone,
          completed: [...taskMgr.completed].map(i => TASKS[i] && TASKS[i].id),
          lastTitle: record.lastTitle || null,
        },"""),
    # 测试辅助加 setWins / forceResult
    ("""    setMusicMuted(m) { setMusicMuted(m); },""",
     """    setMusicMuted(m) { setMusicMuted(m); },
    setRecordWins(w) { if (Number.isFinite(w)) { record = { ...record, wins: Math.max(0, Math.floor(w)) }; saveRecord(saveStore, record); refreshSaveRecord(); } },
    forceShowResult(win) { showResult(!!win, game.crosses | 0, 0); },
    applyShiftForTest() { taskMgr.shift = shiftForWins(record.wins || 0); taskMgr.focusTaskId = pickFocusTask(TASKS.map(q => q.id), (record.wins || 0) + (record.runs || 0) + 1); taskMgr.focusDone = false; },"""),
]
patch('src/main.js', main_pairs)

# challengePoolFor 需要在 main.js 里导入；单独补
import re
p = pathlib.Path('src/main.js')
s = p.read_text(encoding='utf-8')
m = re.search(r"from './challenge\.js'", s)
assert m, 'challenge import not found'
line_start = s.rfind('\n', 0, m.start()) + 1
line = s[line_start:s.index('\n', m.start())]
if 'challengePoolFor' not in line:
    # 在 import 行内加入
    old_line = line
    # 只在 from './challenge.js' 前的最后一个 } 后插入
    idx = line.rfind('}')
    assert idx > 0, line
    new_line = line[:idx] + ', challengePoolFor' + line[idx:]
    s = s.replace(old_line, new_line, 1)
    p.write_text(s, encoding='utf-8')
    print('patched challenge import')
else:
    print('challenge import already has challengePoolFor')

# ---------- src/save.js ----------
patch('src/save.js', [
    ("""export function createEmptyRecord() {
  return { bestScore: 0, bestCombo: 0, runs: 0, wins: 0, challenges: 0 };
}""",
     """export function createEmptyRecord() {
  return { bestScore: 0, bestCombo: 0, runs: 0, wins: 0, challenges: 0, lastTitle: '' };
}"""),
    ("""function sanitize(raw) {
  const base = createEmptyRecord();
  if (!raw || typeof raw !== 'object') return base;
  for (const k of Object.keys(base)) {
    const v = Number(raw[k]);
    if (Number.isFinite(v) && v >= 0) base[k] = Math.floor(v);
  }
  return base;
}""",
     """function sanitize(raw) {
  const base = createEmptyRecord();
  if (!raw || typeof raw !== 'object') return base;
  for (const k of Object.keys(base)) {
    if (k === 'lastTitle') continue;
    const v = Number(raw[k]);
    if (Number.isFinite(v) && v >= 0) base[k] = Math.floor(v);
  }
  if (typeof raw.lastTitle === 'string') base.lastTitle = raw.lastTitle.slice(0, 40);
  return base;
}"""),
    ("""  next.runs += 1;
  if (run.win) next.wins += 1;""",
     """  next.runs += 1;
  if (run.win) next.wins += 1;
  if (typeof run.titleLabel === 'string' && run.titleLabel) next.lastTitle = run.titleLabel.slice(0, 40);"""),
    ("""export function formatRecord(record) {
  const r = sanitize(record);
  if (r.runs <= 0 && r.challenges <= 0) return '最佳记录：暂无';
  return `最佳记录：得分 ${r.bestScore} · 最高连击 ×${r.bestCombo} · 清场 ${r.challenges} 次`;
}""",
     """export function formatRecord(record) {
  const r = sanitize(record);
  if (r.runs <= 0 && r.challenges <= 0) return '最佳记录：暂无';
  return `最佳记录：得分 ${r.bestScore} · 最高连击 ×${r.bestCombo} · 清场 ${r.challenges} 次${r.lastTitle ? ' · 称号：' + r.lastTitle : ''}`;
}"""),
])

# ---------- src/events.js：自动事件按班次抽选 ----------
patch('src/events.js', [
    ("""      mgr.autoT = hooks.autoInterval ? hooks.autoInterval() : 26;
      const ids = Object.keys(EVENT_DEFS);
      const defId = ids[Math.floor(Math.random() * ids.length)];
      triggerEvent(mgr, defId, t, hooks);""",
     """      mgr.autoT = hooks.autoInterval ? hooks.autoInterval() : 26;
      const ids = Object.keys(EVENT_DEFS);
      // D1：班次权重（如号贩子日 touting 更容易被抽中）；无 pick 钩子时均匀随机保持旧行为
      let defId;
      if (hooks.pickId) defId = hooks.pickId(ids);
      else defId = ids[Math.floor(Math.random() * ids.length)];
      triggerEvent(mgr, defId, t, hooks);"""),
])

# ---------- src/main.js：eventHooks 接班次 ----------
patch('src/main.js', [
    ("""    autoSpawn: game.mode === 'sandbox' && game.state === 'playing',""",
     """    autoSpawn: game.mode === 'sandbox' && game.state === 'playing',
    autoInterval: () => taskMgr.shift ? 26 * (taskMgr.shift.eventIntervalMul || 1) * (0.77 + Math.random() * 0.54) : 26,
    pickId: (ids) => pickWeightedId(ids, eventWeights(ids, taskMgr.shift), Math.random),"""),
])

# ---------- index.html：shiftInfo 行 ----------
# 先看现有结构
html = pathlib.Path('index.html').read_text(encoding='utf-8')
if 'shiftInfo' not in html:
    # 在 saveRecord 行后面插入
    import re as _re
    m = _re.search(r'id="saveRecord"[^>]*>.*?</[^>]+>', html, _re.S)
    assert m, 'saveRecord element not found in index.html'
    insert = '\n      <div id="shiftInfo" class="saveRecord"></div>'
    html = html[:m.end()] + insert + html[m.end():]
    pathlib.Path('index.html').write_text(html, encoding='utf-8')
    print('patched index.html shiftInfo')
else:
    print('index.html already has shiftInfo')

print('ALL PATCHED')
