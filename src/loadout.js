// C2：随身武器/补给快捷栏（纯逻辑，不依赖 THREE / DOM，可在 Node 测试）
// 可随身携带（carryable）的物品自带在身上，按槽位切换；不可携带的大件（灭火器/水桶/除颤电极板）必须去场景拾取。
export const LOADOUT_IDS = [
  'med_bottle_blue',   // 1 蓝色药瓶（回血）
  'med_box_white',     // 2 白色药盒（回血）
  'med_syringe',       // 3 针管（镇静）
  'med_syringe_giant', // 4 超大针筒（夸张武器）
  'med_scalpel',       // 5 手术刀
  'med_forceps',       // 6 镊子
  'med_moxa',          // 7 艾棒
  'med_pill',          // 8 止痛药丸
  'tool_coffee',       // 9 值班咖啡
];

export function isCarryable(def) {
  return !!(def && def.carryable === true);
}

// 随身物品的可用次数：Q 技能看 effect.charges，回复类看 carryUses，至少 1 次
export function maxChargesFor(def) {
  if (!def) return 1;
  if (Number.isFinite(def.carryUses) && def.carryUses > 0) return Math.floor(def.carryUses);
  const c = def.effect && def.effect.charges;
  return Number.isFinite(c) && c > 0 ? Math.floor(c) : 1;
}

// 次数用完后自动补满所需秒数
export function refillTimeFor(def) {
  const t = def && def.refillTime;
  return Number.isFinite(t) && t > 0 ? t : 10;
}

// 按数字键直接选槽：同一槽再按一次 = 收起（-1）；无效槽位保持原选择
export function pickSlot(currentSlot, slot, count) {
  if (!Number.isFinite(slot) || slot < 0 || slot >= count) return currentSlot;
  return slot === currentSlot ? -1 : slot;
}

// 循环切换：跳过正在充装（available 返回 false）的槽位；全部不可用返回 -1
export function cycleSlot(currentSlot, dir, count, available) {
  if (!count) return -1;
  let s = Number.isFinite(currentSlot) ? currentSlot : -1;
  const step = dir < 0 ? -1 : 1;
  for (let i = 0; i < count; i++) {
    s = (s + step + count) % count;
    if (!available || available(s)) return s;
  }
  return -1;
}
