# 项目交接：医院自由活动沙盒（值班日记）

## 一、项目定位

一款发生在医院里的**虚构解压沙盒**：玩家自由探索、拿取物品、制造混乱；NPC 有自己的日程和脾气，会对玩家行为连续反应；突发事件从医院日常中不断冒出。GTA 感来自自由行动、NPC 自主活动和世界反馈，不追求城市规模。

核心游玩循环：自由走动 → 看到 NPC 与场景事件 → 交谈/跟随/捣乱/介入冲突 → NPC 逃跑/围观/追逐/求助/报复 → 事态平息后继续逛、接支线、挑战事件。

## 二、当前状态：健康，可运行

- **全量回归通过**：`node tools/check-all.mjs`（5 套检查全过，含物品战斗与触屏入口检查）
- **构建成功**：`dist/index.html`，608.08 kB，可双击运行，无需服务器
- **GitHub Pages 已上线**：公开仓库 `https://github.com/yyh2003-10/hospital-duty-diary`；站点 `https://yyh2003-10.github.io/hospital-duty-diary/`；自定义域名尚待用户手动绑定
- Git 分支为 `main`；推送到 `main` 后由 `.github/workflows/deploy.yml` 自动构建和发布
- 原始单文件保留未动；可回退基线存于 `backup/值班日记-基线-原始.html`（SHA-256 `315F5B6F...E99B`）

### 运行方式

| 命令 | 用途 |
|---|---|
| `npm install` | 首次安装依赖 |
| `npm run dev` | 开发服务器（热更新） |
| `npm run build` | 构建单文件产物到 `dist/index.html` |
| `node tools/check-all.mjs` | 一次性跑全部回归检查 |

## 三、目录结构与职责

| 文件 | 职责 |
|---|---|
| `值班日记-实习护士动作游戏.html` | 原始单文件，存档留底，未改动 |
| `index.html` | Vite 开发入口 + 手机/平板触屏物品按钮 |
| `package.json` / `vite.config.js` | three@0.160.0 + Vite + 单文件打包 |
| `.github/workflows/deploy.yml` | 推送 `main` 后自动构建并发布到 GitHub Pages |
| `README.md` | 本地运行与 Pages 首次启用说明 |
| `src/config.js` | 地图常量 + **房间单一数据源**（6 间房几何与辅助函数） |
| `src/data.js` | NPC/敌人/任务/对白/事件文案配置表 + **ITEM_DEFS 物品目录** |
| `src/nav.js` | 导航层：可行走判定、穿墙判定、A* 寻路、自动路点 |
| `src/npc.js` | NPC 大脑：日程/情绪/记忆/关系/行为决策/台词选择 |
| `src/events.js` | 事件状态机：触发/升级/安抚/结局日志 |
| `src/main.js` | 游戏主逻辑：Three.js 场景、战斗、UI、输入、主循环 + **物品拾取/装备/使用/丢下/投掷** |
| `src/style.css` | 界面样式 |
| `tools/check.mjs` | 基线/逻辑保留率/数据表/门洞碰撞回归 |
| `tools/check-nav.mjs` | 路点合法性与跨房间寻路 |
| `tools/check-npc.mjs` | NPC 大脑逻辑 |
| `tools/check-events.mjs` | 事件状态机逻辑 |
| `tools/check-items.mjs` | 物品目录/效果参数 + 战斗接入/触屏操作入口验证 |
| `tools/check-all.mjs` | 统一回归入口（已纳入 items） |

## 四、路线图进度

| 阶段 | 状态 | 说明 |
|---|---|---|
| 1. 项目底座 | ✅ 完成 | 基线备份、Three.js 外置、按系统拆模块、数据配置化、导航层 |
| 2. 可探索医院 | ✅ 完成 | 6 间可进入房间（401/403 + 治疗配药室/处置换药室/医生办公室/抢救室）、门洞、碰撞、寻路 |
| 3. 有生活的 NPC | ✅ 完成 | 3 关键人物 + 3 普通人群；日程/情绪/记忆/关系/行为；无任务时也活动 |
| 4. 故事与突发事件 | 🟡 核心完成 | 3 种事件、阶段升级、安抚化解、结局影响 NPC 态度与台词；**主线去线性化未做** |
| 5. 物品与战斗扩展 | 🟡 核心道具战斗循环完成 | **ITEM_DEFS 已落地并可实际游玩**：药品回血、灭火器短程压制、水桶抛物线投掷/命中/回收；通用闪避、倒地恢复、武器种类扩充待做 |
| 6. 人物/动画/声音 | 🟡 主角模型第一版完成 | 玩家护士拥有独立制服与护理配件；NPC 造型升级、丰富动作和空间音效待做 |
| 7. 长期可玩内容 | ⬜ 未开始 | 存档、支线、自由游玩、事件组合与随机细节 |

### 已完成功能要点

- **房间**：`ROOMS` 支持 `corridor: main/cross` 两种朝向，门洞穿墙判定通用化（`doorWall`/`roomWalkRect`），导航路点从 `ROOMS` 自动生成
- **NPC**：关键人物有身份/性格/关系/日程/分情绪台词；受击记忆会向 7 米内旁人传播（目击）；恐惧躲避、愤怒呼救、倒地恢复
- **事件**：家属争执/醉酒闯入（战斗类，可安抚化解）/设备故障（氛围类）；T 键手动触发，自由活动下也会自动随机触发；安抚 +50 分并提升附近 NPC 好感，放任则升级刷怪并降低好感
- **物品与战斗**：`ITEM_DEFS` 目录 4 种物品（蓝色药瓶/白色药盒回血，灭火器三次短程压制，水桶抛物线投掷并造成击退）；`spawnItem` 统一生成；G/触屏按钮拾取、Q/触屏按钮使用、X/触屏按钮丢下；投出的水桶命中后留在场景中，可再次拾取；重开恢复物品和投掷状态 |
- **主角护士模型**：玩家使用独立 `playerNurse` 外观，包括蓝绿色刷手服、医疗十字背章、胸牌、听诊器、手表、盘发和护士鞋；NPC 原护士造型不变，玩家继续共用现有走路、攻击和灭火器骨架接口 |
- **触屏适配**：手机横屏和平板有独立拾取/使用/丢下按钮和装备状态提示；窄屏横屏缩小按钮；触控区分散在摇杆侧与战斗侧，实测手机和平板布局无屏外按钮、无按钮重叠；竖屏显示旋转提示，转横屏后菜单可继续 |

## 五、扩展指引（新增内容只需改数据）

| 需求 | 改动位置 |
|---|---|
| 新增房间 | `src/config.js` 的 `ROOMS` 加一条；导航路点与门洞自动适配 |
| 新增关键 NPC | `src/data.js` 的 `AMBIENT_DEFS` 加一条（身份/性格/关系/日程/台词） |
| 新增普通人群 | `src/data.js` 的 `CROWD_DEFS` 加一条（轻量字段即可） |
| 新增事件 | `src/events.js` 的 `EVENT_DEFS` 加定义 + `src/data.js` 的 `EVENT_TEXT` 加文案 |
| 新增敌人类型 | `src/data.js` 的 `ENEMY_DEFS` 加数值；外观在 `src/main.js` 的 `buildCharacter` 内 |
| **新增可拾取物品** | `src/data.js` 的 `ITEM_DEFS` 加一条（id/name/category/shape/size/color/effect），再在 `buildEnvironment` 里 `spawnItem(id, x, y, z)`；效果执行入口在 `useEquippedItem`，飞行物效果在 `updateThrownItems`；shape 可选 `bottle/box/extinguisher/bucket`，新增 shape 需在 `spawnItem` 加几何分支 |

## 六、验证资产

- `tools/check.mjs`：基线完整性、逻辑保留率、数据表符号、config 单一数据源、门洞碰撞 6 项定向检查
- `tools/check-nav.mjs`：路点/边合法性、穿墙判定、跨房间寻路、4 间功能区可达
- `tools/check-npc.mjs`：日程切换与循环、受击→恐惧→衰减恢复、交谈/敌对关系与台词、目击记忆
- `tools/check-events.mjs`：事件触发与冷却、阶段升级、安抚打断、三种结局、结局日志、自动触发
- `tools/check-items.mjs`：覆盖 ITEM_DEFS 字段和效果参数 / id 唯一 / shape 合法 / 场景生成 / 手机横屏控件入口 / 治疗、压制、投掷、回收和重置接线
- 浏览器实测：playwright-cli，已覆盖自由活动、6 NPC 生成与移动、事件触发与横幅
- 本轮浏览器实测：Chrome 触屏仿真覆盖 640×360、844×390、1024×768、1366×1024 和手机竖屏转横屏；检查 10 个触控区边界/间距、摇杆移动、药品/灭火器/水桶全流程和无页面异常

**改动后务必重跑** `node tools/check-all.mjs`，新增系统建议同时新增对应检查脚本。

## 七、已知遗留与风险

1. **主线仍线性**：`TASKS` 固定依次推进，阶段 4 的去线性化未做；事件分支已完成，可在此基础上扩展。
2. **战斗扩展仍在早期**：现有四类物品已实现基本效果；药品是拾取即用的单件装备，没有背包堆叠；更多医院器材、使用动作与环境交互仍待增加。
3. **战斗表现**：物品战斗共用现有命中特效和基础合成音效，尚无空间化音频、材质区分反馈和更丰富的闪避/摔倒动画。
4. **主逻辑集中**：`main.js` 约 2960 行，是最重的技术债；后续系统宜继续拆成独立模块（物品系统目前虽集中在 main.js，但接口已收敛在 spawnItem/tryPickupItem，可随时抽出为 items.js）。
5. **测试缓存**：`.playwright-cli` 目录是浏览器测试产物，可手动删除。
6. **无害报错**：浏览器控制台仅 `favicon.ico 404`，非脚本错误。
7. **攻防判定**：敌人隔墙且直线距离近时理论上可能触发攻击，但 `blockRoomWallCrossing`/`trimAt` 会限制位置，实测未见异常。
8. **公开仓库**：游戏源码和存档的原始 HTML 现对公众可见；Pages 自动发布已启用，自定义域名尚未设置。
9. **模型资产边界**：主角护士仍由 Three.js 程序化几何组成，沿用现有关节动画；高精度外部模型、NPC 外观统一和更丰富的人体动作尚未完成。

## 八、下一步建议

优先继续阶段 6：先完善主角走路、攻击、受击等动作与模型细节，再提升 NPC 造型和语言动作、空间音效；之后推进主线去线性化和医院物品的独立动作。稳定后可把物品交互拆到 `src/items.js`。

建议沿用本轮工作流：

1. `node tools/check-all.mjs` 确认基线（当前 5 套全过）
2. 小步改动，每步可回退（基线在 `backup/`）
3. 为新系统新增 `tools/check-*.mjs` 并纳入 `check-all.mjs`
4. `npm run build` + 浏览器实测

## 九、本轮改动清单（阶段 5 · 物品目录化）

| 文件 | 变更 |
|---|---|
| `src/data.js` | 新增 `ITEM_DEFS`（4 种物品）并加入导出 |
| `src/main.js` | 导入 `ITEM_DEFS`；新增 `worldItems` / `itemDef` / `spawnItem` / `nearestPickupable` / `tryPickupItem`；`buildEnvironment` 中水桶 / 灭火器 / 治疗车药瓶 / 治疗车药盒改为 `spawnItem` 调用 |
| `tools/check-items.mjs` | 新增（20 项校验） |
| `tools/check-all.mjs` | 纳入 `check-items.mjs` |

**验证**：5/5 检查通过；首次物品目录化构建 `dist/index.html` 为 594.80 kB。

## 十、本轮改动清单（阶段 5 · 物品战斗核心与触屏适配）

| 文件 | 变更 |
|---|---|
| `src/data.js` | 药品保留回血效果；灭火器与水桶补充伤害、次数、眩晕、击退、投掷等可执行参数 |
| `src/main.js` | 增加场景拾取/装备/丢下；药品回血并消耗；灭火器短程范围压制并扣次数；水桶抛物线投掷、碰撞伤害/击退、落地回收；重开复位；拾取/治疗/投掷/碰撞合成音效 |
| `index.html` | 增加触屏拾取、物品使用和丢下按钮；更新手机操作说明 |
| `src/style.css` | 增加物品 HUD、手机横屏按钮组与交互状态样式 |
| `tools/check-items.mjs` | 扩展物品效果参数、触屏按钮、使用效果和状态复位检查 |

**验证**：`npm run build` 成功（`dist/index.html` 594.80 → 602.79 kB，+7.99 kB），`node tools/check-all.mjs` 全过；Chrome 触屏仿真验证 4 组手机/平板尺寸、竖屏旋转提示、摇杆移动、治疗、灭火器压制、水桶命中与回收，全程无页面异常。

## 十一、本轮改动清单（阶段 6 · 主角护士模型第一版）

| 文件 | 变更 |
|---|---|
| `src/main.js` | 增加仅供玩家使用的 `playerNurse` 角色外观；替换粉色连衣裙为蓝绿色刷手服，添加制服口袋/压线、背部医疗标识、胸牌、笔、曲线听诊器、运动手表、盘发、鞋底与鞋带；增加轻微马尾摆动；保留 `rig` 动画和灭火器字段接口 |
| `HANDOFF.md` | 更新阶段 6 进度、模型资产边界、构建大小和后续路线 |

**验证**：`npm run build` 成功，`dist/index.html` 608.08 kB；`node tools/check-all.mjs` 的 5 套检查全部通过。

## 十二、本轮改动清单（GitHub Pages 发布）

| 文件/服务 | 变更 |
|---|---|
| `.gitignore` | 忽略 `node_modules/`、`dist/`、`.playwright-cli/` 和日志 |
| `.github/workflows/deploy.yml` | 新增 GitHub Actions Pages 自动构建与发布流程 |
| `README.md` | 增加本地启动与 Pages 配置说明 |
| GitHub 仓库 | 创建公开仓库并推送 `main` 初始提交；Pages 源设为 GitHub Actions |

**验证**：Actions 运行成功（构建、上传产物、部署全部通过）；Pages 地址返回 HTTP 200，标题为“值班日记 —— 实习护士动作模拟”。自定义域名需在仓库 **Settings → Pages → Custom domain** 手动设置，并按域名服务商与 GitHub 提示配置 DNS。
