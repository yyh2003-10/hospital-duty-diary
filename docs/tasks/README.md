# 医院沙盒并行开发任务包

目标：把当前单病区原型逐步扩成可探索整座医院的动作沙盒，支持推撞设备、可被挑衅的多类 NPC，以及有分支后果的事件剧情。

## 分派方式

每个 `TASK-*.md` 都包含一段可直接复制给独立 agent 的任务书。建议每个 agent 使用独立 worktree/分支，只负责自己列出的文件。地图任务独占 `src/main.js`；其他三项不得修改它，这样后续可由主 agent 集中接线，降低冲突。

| 任务 | 交付 | 文件边界 |
|---|---|---|
| [TASK-01 全院地图](TASK-01-hospital-map.md) | 多区域医院灰盒、连通关系、碰撞和导航 | `src/main.js`、`src/config.js`、`src/nav.js` |
| [TASK-02 推行物件](TASK-02-pushable-props.md) | 小推车与理疗仪的推行、撞击和反馈模块 | 新建 `src/pushables.js` |
| [TASK-03 NPC 敌对反应](TASK-03-npc-reactions.md) | NPC 身份参数和挑衅升级状态机 | 新建 `src/npc_profiles.js`、`src/npc_reactions.js` |
| [TASK-04 事件与剧情变化](TASK-04-story-events.md) | 条件触发、分支处理、可见后果的事件图 | 新建 `src/story_event_graph.js` |

## 完整质量审核

| 任务 | 交付 | 文件边界 |
|---|---|---|
| [TASK-05 完整游戏审核](TASK-05-full-game-audit.md) | 全流程审核矩阵、可复现缺陷清单、修复优先级与证据 | 游戏源码只读；报告写入 `docs/audits/`，不修代码、不部署 |

该审核任务应固定一个 commit 和测试环境执行。与开发变更同时进行会影响复现和归因；审核者只汇总发现，修复另开任务。

## 共享接线约定

- 模块不要直接读取 DOM、全局 `scene` 或输入设备；由主循环传入数据和回调。
- 事件使用稳定的小写点分隔 ID：`prop.bumpedNpc`、`npc.warned`、`npc.becameHostile`、`npc.calledHelp`、`npc.deescalated`、`event.resolved`。
- 推行模块把撞击作为事件交给 NPC/剧情模块；NPC 模块返回状态变化和事件；剧情模块只消费事件与当前世界状态并返回后果。主循环负责连接它们。
- 全院区域 ID 统一使用小写英文：`lobby`、`outpatient`、`emergency`、`inpatient`、`treatment`、`rehabilitation`、`imaging`、`pharmacy`、`nursing_station`、`staff`、`cafeteria`、`logistics`。灰盒可先不铺满所有房间，但 ID 不要在不同模块各自命名。
- 新增内容优先数据驱动，避免继续把各子系统塞进 `src/main.js`。
- 现有产品方向、研究依据与建议顺序见 [医院沙盒扩展调研](../research/医院沙盒扩展调研.md)。

## 集成顺序

地图先合入并完成全院灰盒；其余三项可并行实现，再由集成者接入主循环。地图完成后，优先在康复区串起“推车撞人 → NPC 警告/敌对 → 事件分支和后果”的试玩闭环，再铺开 NPC 数量和全院事件。
