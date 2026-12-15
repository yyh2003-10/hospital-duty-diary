// B3：轻量设置存档（画质档位 + 触屏按钮大小）
// 纯逻辑模块，storage 由调用方注入；保存失败或数据坏掉一律回默认。
// 画质与触屏按钮改动在开始界面点选，立即写入本地存储；重开游戏后生效。

export const SETTINGS_KEY = 'hospital-duty-diary.settings.v1';

export const QUALITY_OPTIONS = [
  { id: 'auto', label: '自动' },
  { id: 'high', label: '高' },
  { id: 'medium', label: '中' },
  { id: 'low', label: '低' },
];

const QUALITY_IDS = QUALITY_OPTIONS.map(o => o.id);

export function createDefaultSettings() {
  return { quality: 'auto', touchScale: 1 };
}

// 触屏按钮缩放档：小 / 标准 / 大
export const TOUCH_SCALES = [
  { id: 0.85, label: '小按钮' },
  { id: 1, label: '标准' },
  { id: 1.15, label: '大按钮' },
];

function sanitize(raw) {
  const base = createDefaultSettings();
  if (!raw || typeof raw !== 'object') return base;
  if (QUALITY_IDS.includes(raw.quality)) base.quality = raw.quality;
  const s = Number(raw.touchScale);
  if (TOUCH_SCALES.some(o => Math.abs(o.id - s) < 0.001)) base.touchScale = s;
  return base;
}

export function loadSettings(storage) {
  if (!storage || typeof storage.getItem !== 'function') return createDefaultSettings();
  try {
    const text = storage.getItem(SETTINGS_KEY);
    if (!text) return createDefaultSettings();
    return sanitize(JSON.parse(text));
  } catch (e) {
    return createDefaultSettings();
  }
}

export function saveSettings(storage, settings) {
  if (!storage || typeof storage.setItem !== 'function') return false;
  try {
    storage.setItem(SETTINGS_KEY, JSON.stringify(sanitize(settings)));
    return true;
  } catch (e) {
    return false;
  }
}

// 画质选项 -> 实际渲染档：auto 走自动探测，其余直用。
export function resolveQuality(setting, autoTier) {
  const s = sanitize({ quality: setting });
  if (s.quality === 'auto') {
    return ['high', 'medium', 'low'].includes(autoTier) ? autoTier : 'medium';
  }
  return s.quality;
}

// 触屏按钮缩放 -> CSS 变量值（字符串），失败回默认 1。
export function touchScaleVar(scale) {
  const s = Number(scale);
  const hit = TOUCH_SCALES.find(o => Math.abs(o.id - s) < 0.001);
  return String(hit ? hit.id : 1);
}
