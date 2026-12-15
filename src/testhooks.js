// 测试辅助接口：只在页面带 ?test=1 时由 main.js 安装，正常游玩完全不启用。
// 只做状态读取与测试条件布置（传送、调体力、推进事件/挑战计时）；
// 真正的攻击/拾取/使用/触发挑战仍由浏览器按键与游戏原有逻辑完成。
export function installTestHooks(api) {
  if (typeof window === 'undefined') return;
  window.__bddTest = api;
}
