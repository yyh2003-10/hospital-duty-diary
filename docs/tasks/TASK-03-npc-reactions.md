# TASK-03：多类 NPC 与挑衅敌对反应

## 可直接分派的任务书

```text
目标：让玩家能主动挑衅 NPC，并让 NPC 按身份和性格作出不同、可读的反应；同时为后续扩充角色类型留出数据驱动接口。

先检查 README.md、HANDOFF.md、docs/research/医院沙盒扩展调研.md，以及 src/npc.js、src/data.js、src/events.js。现有项目已有少量关键 NPC、人群角色和敌人参数，不要重复造一套与现有概念冲突的架构。

允许新建：src/npc_profiles.js、src/npc_reactions.js。不要修改 src/main.js、src/npc.js、src/data.js、src/events.js 或 package.json；由主 agent 后续适配现有 NPC 主循环。

身份至少覆盖：患者、家属、护士/医生、保安、访客。身份决定职责倾向；性格参数决定阈值和反应，不要只靠换皮或换台词制造“种类”。

行为状态至少包括：calm、warn、hostile、pursue/help/retreat 中按需选用、recover。状态迁移要有原因和可观察反馈。挑衅输入至少支持被撞、连续贴近/阻挡、被攻击、看到同伴受攻击；对道歉/离开、保安介入或一段冷却时间要有恢复路径。

请定义纯数据接口：配置表描述耐心、攻击倾向、警告次数、追击距离、呼救/逃离倾向等；更新函数接收 NPC 状态、挑衅事实和 dt，返回新状态及事件列表。至少发出/消费这些共享事件 ID：prop.bumpedNpc、npc.warned、npc.becameHostile、npc.calledHelp、npc.deescalated。模块不直接操作 Three.js scene、DOM、输入或寻路。

不同角色必须行为不同：例如患者更可能退避/呼救，保安先警告再追击，脾气急的访客更容易升级。避免所有 NPC 最终都成为同一个攻击单位；保留安全区/职务相关限制的配置口。

交付时说明状态图、参数含义、如何接入当前 ambient/enemy 实体、手动验证步骤及已知限制。不要提交或推送远端。
```

## 验收重点

- 撞人、连续挑衅和攻击能触发不同升级路径，玩家能看懂因果。
- 至少三类身份的升级阈值或最终反应明显不同。
- 脱离冲突后能恢复、逃离或呼救，不会永久卡在敌对状态。
- 模块只返回状态和事件，不直接绑定游戏主循环。
