// B2 动态音乐/环境声状态机（纯逻辑，无 DOM/WebAudio 依赖，便于 Node 检查）。
// main.js 只把当前玩法情况喂给 nextMusicState，由音频导演按状态切换节点与音量。

export const MUSIC_STATES = ['off', 'calm', 'alert', 'combat', 'boss', 'menu'];

// 每个音乐状态的建议参数：节拍速度、鼓/贝斯/和声层音量、整体增益。
// 音频导演据此建节点并在状态切换时渐变；low 画质档音量再下调。
export const MUSIC_DEFS = {
  off:    { bpm: 0,   drum: 0,    bass: 0,    pad: 0,    gain: 0 },
  menu:   { bpm: 84,  drum: 0.35, bass: 0.8,  pad: 1.0,  gain: 0.5 },
  calm:   { bpm: 92,  drum: 0.6,  bass: 1.0,  pad: 1.0,  gain: 0.55 },
  alert:  { bpm: 112, drum: 1.2,  bass: 1.4,  pad: 0.9,  gain: 0.72 },
  combat: { bpm: 132, drum: 2.2,  bass: 2.0,  pad: 0.7,  gain: 0.9 },
  boss:   { bpm: 146, drum: 2.8,  bass: 2.8,  pad: 0.5,  gain: 1.0 },
};

const clamp01 = v => Math.max(0, Math.min(1, v));

// 决定此刻该放哪种音乐。
// 输入: gameState('playing'|'paused'|'story'|'choice'|'menu'|'victory'|'defeat'),
//        mode('sandbox'|'story'), challengeActive, liveEnemies(在场活敌数),
//        bossActive, emergency(警报灯亮), muted, recentHit(最近命中距今秒数, 无则 Infinity)。
// 优先级: 静音 > 菜单 > Boss > 挑战/战斗 > 警报 > 平静。
export function nextMusicState(input = {}) {
  if (input.muted) return 'off';
  const gs = input.gameState || 'menu';
  if (gs === 'menu') return 'menu';
  if (gs !== 'playing') return 'calm';
  if (input.bossActive) return 'boss';
  const recent = Number.isFinite(input.recentHit) ? input.recentHit : Infinity;
  if (input.challengeActive || (input.liveEnemies || 0) > 0 || recent < 4) return 'combat';
  if (input.emergency || (input.liveEnemies || 0) > 0) return 'alert';
  return 'calm';
}

// 音乐强度 0..1：供后处理须知/警报脉冲与 UI 反馈平滑使用（不是硬切换）。
export function musicIntensity(state) {
  const def = MUSIC_DEFS[state];
  if (!def) return 0;
  return clamp01(def.gain);
}

// 环境底噪预设：每个分区有底噪音量与主频提示，main 的 director 按玩家所在区域切换。
export const AMBIENT_DEFS = {
  inpatient:       { gain: 0.5,  hum: 120, air: 0.5 },
  nursing_station: { gain: 0.65, hum: 120, air: 0.7 },
  outpatient:      { gain: 0.8,  hum: 160, air: 0.9 },
  emergency:       { gain: 0.95, hum: 180, air: 1.0 },
  pharmacy:        { gain: 0.35, hum: 100, air: 0.35 },
  treatment:       { gain: 0.5,  hum: 140, air: 0.5 },
  staff:           { gain: 0.4,  hum: 110, air: 0.4 },
  rehabilitation:  { gain: 0.6,  hum: 130, air: 0.6 },
  cafeteria:       { gain: 0.9,  hum: 150, air: 1.0 },
  imaging:         { gain: 0.45, hum: 220, air: 0.4 },
  lobby:           { gain: 0.75, hum: 140, air: 0.8 },
  logistics:       { gain: 0.55, hum: 90,  air: 0.55 },
};

export function ambientForZone(zoneId) {
  return AMBIENT_DEFS[zoneId] || AMBIENT_DEFS.inpatient;
}
