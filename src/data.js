// 数据配置模块：由原单文件按行机械抽取，内容保持原样
import { CROSS_Z } from './config.js';
// 角色台词配色表，L(角色, 文本) 快速生成一条对话
const AV = {
  nar:   { who: '旁白',            avatar: '🌅', bg: 'linear-gradient(135deg,#3a4a5e,#24303e)' },
  lin:   { who: '林小满（实习生）', avatar: '🙋‍♀️', bg: 'linear-gradient(135deg,#e88ab0,#c25a7a)' },
  li:    { who: '带教老师·李慧敏', avatar: '👩‍⚕️', bg: 'linear-gradient(135deg,#4ac0c0,#2a9a9a)' },
  doc:   { who: '值班医生·陈医生', avatar: '👨‍⚕️', bg: 'linear-gradient(135deg,#6a8aba,#3a5a8a)' },
  family:{ who: '患者家属',        avatar: '😠', bg: 'linear-gradient(135deg,#b07a5a,#8a4a2a)' },
  elder: { who: '李大爷（401床）',  avatar: '👴', bg: 'linear-gradient(135deg,#7a9a6a,#4a6a3a)' },
  aunt:  { who: '王阿姨（403床）',  avatar: '👵', bg: 'linear-gradient(135deg,#b08a9a,#8a5a6a)' },
  nurse: { who: '护工·张姐',       avatar: '👩', bg: 'linear-gradient(135deg,#9a8ab0,#6a5a8a)' },
  sms:   { who: '李老师（消息）',   avatar: '📱', bg: 'linear-gradient(135deg,#4aaa8a,#2a8a6a)' },
  pa:    { who: '病区广播',        avatar: '📢', bg: 'linear-gradient(135deg,#5a6a7a,#3a4a5a)' },
};
const L = (who, text) => Object.assign({}, AV[who], { text });

const STORY = {
  opening: [
    L('nar',   '清晨七点，市第一人民医院·内科病区。护理实习生林小满，实习第三周，今天第一次独立跟班。'),
    L('li',    '小满，交班了。今天病人不算多，你跟着我把常规护理一项项做完，别慌。'),
    L('lin',   '好的李老师！测生命体征、配药、输液、换药、写记录……我、我都背下来了。'),
    L('li',    '背下来是一回事，动手是另一回事。记住"三查七对"，遇到处理不了随时叫我。'),
    L('lin',   '（深呼吸）今天，也要当个靠谱的实习护士！'),
  ],
  victory: [
    L('nar',   '下午四点，交班时间。小满把一摞护理记录整理好，手心全是汗。'),
    L('li',    '小满，今天辛苦了。生命体征测全了，药也发对了，家属那边也处理得稳。'),
    L('lin',   '李老师……我扎针的时候手还是有点抖。'),
    L('li',    '谁第一次不抖？明天接着来。你今天写的护理记录，我给满分。（大概）'),
    L('nar',   '脱下护士帽，窗外夕阳正好。实习护士的一天，平安收工。'),
  ],
  defeat: [
    L('nar',   '小满靠在护士站边，扶了扶额头，眼前一阵发晕……'),
    L('li',    '累了就歇会儿，别硬撑。护理是细活，出错不可怕，学会复盘才最重要。'),
    L('nar',   '值班暂停。记住——照顾好病人之前，先照顾好自己。'),
  ],
};

// 关键 NPC 档案：身份/性格/关系/日程/情绪记忆/分情绪台词。
// 日程 schedule 按游戏时间（秒）分时段，每 180 秒循环；route 为该时段的巡逻点。
const AMBIENT_DEFS = [
  {
    id: 'elderLi', name: '李大爷', role: 'family', room: 'ward401', key: true,
    identity: '401 床退休铁路职工，住院第三天', personality: { patience: 0.8, temper: 0.2, curiosity: 0.5 },
    relations: { nurse: 0.6 },
    route: [[6.5, 25.4], [7.6, 28.6]],
    schedule: [
      { from: 0,   until: 60,  act: 'patrol', route: [[6.5, 25.4], [7.6, 28.6]] },
      { from: 60,  until: 120, act: 'wait',   route: [[7.6, 28.6]] },
      { from: 120, until: 180, act: 'patrol', route: [[6.2, 26], [8.2, 29]] },
    ],
    lines: {
      idle: ['小护士，窗外今天天儿不错。', '我年轻时在铁路上干了三十年。'],
      friendly: ['我女儿说下班来看我，估计又要迟到了。', '你比刚才那位大夫耐心多了。'],
      hostile: ['你别过来，我这把老骨头经不起折腾。'],
      fear: ['哎哟，刚才可吓着我了。'],
      hit: ['哎哟！我这心脏可受不了。', '小伙子，别闹了行不行！'],
      help: ['来人呐，这儿有人闹事！'],
    },
  },
  {
    id: 'auntWang', name: '王阿姨', role: 'family', room: 'ward403', key: true,
    identity: '403 床术后患者，爱安静', personality: { patience: 0.5, temper: 0.35, curiosity: 0.7 },
    relations: { nurse: 0.4 },
    route: [[-6.5, -25.4], [-7.7, -28.6]],
    schedule: [
      { from: 0,   until: 45,  act: 'wait',   route: [[-7.7, -28.6]] },
      { from: 45,  until: 110, act: 'patrol', route: [[-6.5, -25.4], [-7.7, -28.6]] },
      { from: 110, until: 180, act: 'patrol', route: [[-6.2, -26], [-8.2, -29]] },
    ],
    lines: {
      idle: ['这病房安静下来，我就能睡个好觉。', '我把家里种的薄荷带来了，闻着挺提神。'],
      friendly: ['护士站今天是不是特别忙呀？', '小姑娘手挺轻的，谢谢你啊。'],
      hostile: ['你这孩子怎么毛手毛脚的。'],
      fear: ['哎，我这刚换的药哪儿去了……'],
      hit: ['哎哟！轻点儿呀！', '谁呀这是，太不像话了！'],
      help: ['护士！快来看看！'],
    },
  },
  {
    id: 'internZhou', name: '实习生小周', role: 'nurse', room: null, key: true,
    identity: '护理实习生，入职第一周', personality: { patience: 0.7, temper: 0.15, curiosity: 0.9 },
    relations: { elderLi: 0.5, auntWang: 0.5 },
    route: [[-1.6, -12], [1.8, -5], [2.2, 1]],
    schedule: [
      { from: 0,   until: 70,  act: 'patrol', route: [[-1.6, -12], [1.8, -5], [2.2, 1]] },
      { from: 70,  until: 130, act: 'patrol', route: [[-3, 2], [2.2, 1]] },
      { from: 130, until: 180, act: 'wait',   route: [[2.2, 1]] },
    ],
    lines: {
      idle: ['交班本我放护士站了，别忘了看。', '第一次值夜班的时候，我把广播声听成了闹钟。'],
      friendly: ['等忙完这阵，我要去休息室喝口水。', '今天也没出什么大乱子，真好。'],
      hostile: ['你、你别吓我，我胆子小……'],
      fear: ['刚才那一下，我手里的病历夹都掉了。'],
      hit: ['啊！我、我笔记全撒了！', '你别打我，我这就去叫老师！'],
      help: ['李老师！病区这边需要帮忙！'],
    },
  },
];

const FAMILY_NAMES = ['王先生', '李大爷', '张阿姨', '赵大姐', '刘大叔', '孙女士', '周老爷子', '吴大妈'];
const ENEMY_DEFS = {
  family: { hp: 90, speed: 3.2, dmg: 7, score: 100, radius: 0.42, scale: 1, attackRange: 1.7, windup: 0.45, cd: 1.9 },
  drunk: { hp: 70, speed: 4.8, dmg: 6, score: 100, radius: 0.4, scale: 0.96, attackRange: 1.6, windup: 0.35, cd: 1.4, wobble: true },
  // 号贩子：血薄、出手快、被轻击会顺势后撤（evasive），重击/喷射才能打实
  scammer: { hp: 65, speed: 5.0, dmg: 8, score: 150, radius: 0.4, scale: 0.98, attackRange: 1.6, windup: 0.32, cd: 1.25, evasive: true },
  chief: { hp: 260, speed: 3.9, dmg: 14, score: 300, radius: 0.46, scale: 1.04, attackRange: 1.9, windup: 0.5, cd: 1.9, block: true },
  boss: { hp: 620, speed: 3.0, dmg: 20, score: 500, radius: 0.6, scale: 1.32, attackRange: 2.3, windup: 0.6, cd: 2.2, boss: true, charge: true },
};

const PLACES = {
  station:  { x: -3.0, z: 2 },
  ward401:  { x: 8.2, z: 26 },
  ward403:  { x: -8.2, z: -26 },
  pharmacy: { x: -19,  z: CROSS_Z },
  treat:    { x: -12,  z: CROSS_Z },
  office:   { x: 13,   z: CROSS_Z },
  rescue:   { x: 21,   z: CROSS_Z },
  corridor: { x: 0,    z: 16 },
};

// 任务链。type: interact(护理操作) / combat(突发事件) / story(过场)
const TASKS = [
  {
    id: 'sign_in', next: ['vitals'], type: 'interact', title: '接班签到', icon: '📋', score: 120, duration: 1.4,
    target: PLACES.station, act: '在护士站交接班、查看排班表',
    pre: [ L('li','先到护士站签个到，把今天的排班和重点病人看一遍。'), L('lin','明白！'), ],
    post: [ L('lin','交接完毕，今天要照顾 401 的李大爷和 403 的王阿姨。'), ],
  },
  {
    id: 'vitals', next: ['family_argument', 'pharmacy'], type: 'interact', title: '晨间护理 · 测生命体征', icon: '🩺', score: 200, duration: 2.4,
    target: PLACES.ward401, act: '为 401 床李大爷测血压、体温、脉搏、血氧',
    pre: [ L('li','第一位：去 401 给李大爷测生命体征，记得记录。'), L('lin','血压偏高要重点标记，记住了。'), ],
    post: [ L('elder','小护士，我这血压是不是又高了？'), L('lin','李大爷别担心，我如实记录，等陈医生来看。'), ],
  },
  {
    id: 'family_argument', next: ['pharmacy'], type: 'combat', title: '突发事件 · 家属情绪激动', icon: '😠', boss: false,
    spawn: ['family','family','drunk'],
    pre: [ L('family','凭什么我爸的床位被调了！你们说清楚！'), L('pa','请病区保持安静，请病区保持安静……'), L('lin','李老师，我过去安抚一下……（稳住，别慌）'), ],
    post: [ L('li','处理得不错。安抚家属靠的是耐心，不是嗓门。'), L('lin','（呼——）我知道啦。'), ],
  },
  {
    id: 'pharmacy', next: ['family_argument'], type: 'interact', title: '配药 · 三查七对', icon: '💊', score: 220, duration: 2.6,
    target: PLACES.pharmacy, act: '到治疗配药室核对医嘱、配制输液药液',
    pre: [ L('li','去配药室，按医嘱配李大爷的输液。三查七对，一步都不能省。'), L('lin','三查七对……床号、姓名、药名、剂量、时间、用法——核对无误！'), ],
    post: [ L('sms','配好了就赶紧送过去，别让病人等。'), ],
  },
  {
    id: 'wound_care', next: ['drunk_intrusion'], type: 'interact', title: '伤口换药 · 403 床', icon: '🩹', score: 200, duration: 2.4,
    target: PLACES.ward403, act: '为 403 床王阿姨更换术后伤口敷料',
    pre: [ L('aunt','小姑娘，我这伤口今天换药吗？'), L('lin','王阿姨，我这就给您换。请先躺好，有一点凉，忍一下哦。'), ],
    post: [ L('aunt','哎哟，手挺轻的嘛，谢谢你啊。'), L('lin','应该的，阿姨您好好休息。'), ],
  },
  {
    id: 'drunk_intrusion', next: ['doctor_orders'], type: 'combat', title: '突发事件 · 醉酒闯入', icon: '🍺', boss: false,
    spawn: ['drunk','drunk','family'],
    pre: [ L('drunk','我……我找我妈……她住这儿……'), L('pa','外来人员请勿随意进入病区！'), L('lin','李老师，我去把他劝到走廊……小心别让他摔倒。'), ],
    post: [ L('nurse','哎呀乖乖，可算劝走了。'), L('lin','张姐，帮我看着点，我去核对医嘱。'), ],
  },
  {
    id: 'doctor_orders', next: ['nursing_record'], type: 'interact', title: '核对医嘱 · 医生办公室', icon: '📋', score: 200, duration: 2.2,
    target: PLACES.office, act: '到医生办公室核对医嘱与检验报告',
    pre: [ L('doc','小满，李大爷的检验报告出来了，拿去核对一下医嘱。'), L('lin','好的陈医生，我核对完就写进护理记录。'), ],
    post: [ L('doc','有问题随时来问我。'), ],
  },
  {
    id: 'nursing_record', next: ['final_incident'], type: 'interact', title: '书写护理记录', icon: '✍️', score: 200, duration: 2.6,
    target: PLACES.station, act: '回护士站填写护理记录单、整理交班内容',
    pre: [ L('li','把刚才测的生命体征、配药、换药都写进记录单。'), L('lin','写清楚、写准确，一笔一划都不能马虎。'), ],
    post: [ L('li','嗯，写得规规矩矩。快到交班了，最后可能有场硬仗。'), ],
  },
  {
    id: 'final_incident', next: [], type: 'combat', title: '突发 · 医闹头目', icon: '🚨', boss: true,
    spawn: ['boss','chief','family','family'],
    pre: [ L('family','叫你们领导出来！今天不说清楚 we 不走！'), L('li','小满，别怕，按流程处理，我去叫保卫科。'), L('lin','（深呼吸）……保障病区安全，也是护士的职责。'), ],
    post: [ L('li','保卫科到了，干得漂亮！今天所有任务都完成了。'), L('lin','终于……可以好好交班了。'), ],
  },
];

// 普通人群：轻量逻辑，无个人剧情，仅让病区日常有人来往。
const CROWD_DEFS = [
  { id: 'visitor1', name: '探视家属', role: 'family', key: false, room: null,
    route: [[-2.2, -8], [-2.2, -3], [2.2, -3]], lines: { idle: ['麻烦让一让。', '我在等检查结果。'], hit: ['哎！你走路不看人呀？'] } },
  { id: 'orderly1', name: '护工老陈', role: 'orderly', key: false, room: null,
    route: [[3.2, 8], [3.2, -4], [-3.2, -4]], lines: { idle: ['我推车过去，借过啊。', '今天走廊真干净。'], hit: ['哎哟，小心我的车！'] } },
  { id: 'visitor2', name: '实习学生', role: 'family', key: false, room: null,
    route: [[2.4, -12], [-2.4, -12], [-2.4, -6]], lines: { idle: ['老师在办公室，我过去一下。', '这层楼好大啊。'], hit: ['啊！对不起对不起！'] } },
];

// 突发事件文案：重复触发时随机挑选，细节各不相同
const EVENT_TEXT = {
  familyArgument: {
    names: ['张先生', '赵大姐', '刘大哥', '钱女士'],
    desc: ['走廊突然吵成一团', '一对家属在护士站前大声争执', '有人拍着治疗柜喊叫'],
    argueLines: ['凭什么我爸的床位被调了！你们说清楚！', '等了一上午了，轮到我们就是没有？', '你们医院就是这么办事的吗！'],
    escalateLines: ['叫你们领导出来！今天不说清楚不走！', '你们再这样，我就投诉到底！'],
    calmLines: ['……好吧，是我太激动了，谢谢你听我说完。', '算了算了，我这就去办手续。'],
    spawnHint: '争执的家属冲了过来！',
  },
  drunkIntrusion: {
    names: ['醉汉老吴', '醉酒访客', '喝多的中年人'],
    desc: ['一个醉醺醺的男人摇摇晃晃闯进病区', '有人在走廊里胡言乱语挡着路', '醉酒者把水杯碰翻在地'],
    argueLines: ['我……我找我妈……她住这儿……', '别拦我！我认识路！', '这、这就是我家……'],
    escalateLines: ['你们都别管我！！', '谁拦我跟谁急！'],
    calmLines: ['唉……我坐会儿就走，别叫保安。', '行行行，我这就出去……'],
    spawnHint: '醉酒者发作了！',
  },
  powerFlicker: {
    names: ['值班电工'],
    desc: ['灯光忽明忽暗，广播里传来杂音', '走廊的灯闪了两下熄了又亮', '监护仪发出一阵刺耳的报警'],
    argueLines: ['灯怎么一闪一闪的？', '别慌，可能是保险丝的事。'],
    escalateLines: ['这灯不对劲啊……'],
    calmLines: ['好了好了，来电了。'],
    spawnHint: '',
  },
  touting: {
    names: ['号贩子老六', '黄牛阿强', '插队的号贩子'],
    desc: ['几个号贩子在走廊里拉客', '有人在候诊区兜售“专家号”', '号贩子拦着病人问要不要插队'],
    argueLines: ['专家号要不要？加钱马上看！', '排队多慢啊，我这有现成的号。'],
    escalateLines: ['不买就别挡道！兄弟们上！', '敬酒不吃吃罚酒是吧！'],
    calmLines: ['行行行，我不在这儿拉了……', '得，我走还不行吗。'],
    spawnHint: '号贩子围了上来！',
  },
};

// 物品目录：可拾取/可交互物品的统一数据源（医疗武器库：每件医疗用品自带可用武器/效果）
// shape：'bottle'瓶 | 'box'盒 | 'extinguisher'灭火器 | 'bucket'水桶 | 'syringe'针管 | 'scalpel'手术刀
//        'forceps'镊子 | 'moxa'艾棒 | 'pill'药丸 | 'defib'除颤电极板
// category：'medical' 医疗 | 'tool' 工具 | 'container' 容器
// effect.kind：'heal' 回复 | 'stun' 喷射压制 | 'throw' 投掷 | 'special' 医疗技能（锥形/单体，mode 区分）
// swing：手持时的近战参数（左键挥击）；special 另可带 slow(减速秒) / burn(灼烧秒)，由主循环落到敌人状态上。
// effect 由主战斗循环执行；治疗、压制和投掷均为非血腥的街机反馈。
const ITEM_DEFS = [
  {
    id: 'med_bottle_blue',
    name: '蓝色药瓶',
    category: 'medical',
    shape: 'bottle',
    size: [0.12, 0.18, 0.1],
    color: 0x7fb8e8,
    pickupable: true,
    carryable: true,
    carryUses: 2,
    effect: { kind: 'heal', amount: 20 },
  },
  {
    id: 'med_box_white',
    name: '白色药盒',
    category: 'medical',
    shape: 'box',
    size: [0.1, 0.14, 0.1],
    color: 0xf0f0ea,
    pickupable: true,
    carryable: true,
    carryUses: 2,
    effect: { kind: 'heal', amount: 35 },
  },
  {
    id: 'tool_extinguisher',
    name: '灭火器',
    category: 'tool',
    shape: 'extinguisher',
    size: [0.16, 0.7, 0.5],
    color: 0xc23b2e,
    pickupable: true,
    carryable: false,
    effect: { kind: 'stun', duration: 2.5, charges: 3, damage: 12, range: 4.6, angle: 1.05 },
    // 手持时的近战参数：普通挥击用它，第三下重击再额外加成
    swing: { damage: 34, knockback: 5.2, range: 2.8, arc: 1.35 },
  },
  {
    id: 'container_bucket',
    name: '饮水机水桶',
    category: 'container',
    shape: 'bucket',
    size: [0.16, 0.4, 0.16],
    color: 0x7fb8e8,
    pickupable: true,
    carryable: false,
    effect: { kind: 'throw', damage: 34, knockback: 5.5, speed: 9, lift: 5.2, radius: 0.72 },
  },
  // ---- 医疗用品武器库（针管/手术刀/镊子/艾棒/药丸/除颤电极板）----
  {
    id: 'med_syringe',
    name: '针管（镇静剂）',
    category: 'medical',
    shape: 'syringe',
    size: [0.05, 0.24, 0.05],
    color: 0xdcecf5,
    pickupable: true,
    carryable: true,
    // 快而轻的连刺，命中使敌人减速（镇静）
    swing: { damage: 16, knockback: 1.4, range: 2.0, arc: 0.85, slow: 1.6, style: 'thrust', moveName: '镇静快刺', windup: 0.14, active: 0.09, recovery: 0.42,
      finisher: { label: '镇静连刺', damageScale: 1.2, rangeBonus: 0.15, slow: 3.2, stun: 0.45 } },
    // Q：向前扎一针（单体），高额减速 + 短眩晕，可用 4 次后掉落充装
    effect: { kind: 'special', mode: 'single', name: '扎针镇静', damage: 14, knockback: 1.2, range: 2.2, angle: 0.7, charges: 4, slow: 3, stun: 0.7 },
  },
  // ---- C2：夸张武器——超大针筒（随身携带，挥/扎都狠）----
  {
    id: 'med_syringe_giant',
    name: '超大针筒',
    category: 'medical',
    shape: 'giant_syringe',
    size: [0.2, 0.9, 0.2],
    color: 0xe8f5fb,
    pickupable: true,
    carryable: true,
    holdScale: 1.15,
    // 夸张的大针筒：挥动慢但范围大、伤害高，命中减速
    swing: { damage: 36, knockback: 4.0, range: 2.9, arc: 1.25, slow: 2.2, stun: 0.32, style: 'heavy', moveName: '重型镇静扫', windup: 0.34, active: 0.16, recovery: 0.88,
      finisher: { label: '巨型针筒重扫', damageScale: 1.35, knockbackScale: 1.55, rangeBonus: 0.45, arcBonus: 0.22, slow: 3.2, stun: 0.7 } },
    // Q：巨型针筒猛扎（单体），高伤 + 长减速 + 眩晕，可用 3 次后充装
    effect: { kind: 'special', mode: 'single', name: '超大针筒猛扎', damage: 42, knockback: 4.2, range: 3.0, angle: 0.8, charges: 3, slow: 4, stun: 1.4 },
  },
  {
    id: 'med_scalpel',
    name: '手术刀',
    category: 'medical',
    shape: 'scalpel',
    size: [0.04, 0.2, 0.03],
    color: 0xc8d2d8,
    pickupable: true,
    carryable: true,
    // 极快的小刀，伤害不高但连击不断手
    swing: { damage: 18, knockback: 1.6, range: 2.05, arc: 0.9, pierce: true, style: 'slash', moveName: '快速破防', windup: 0.13, active: 0.08, recovery: 0.39,
      finisher: { label: '破防三连刺', damageScale: 1.55, knockbackScale: 0.85, rangeBonus: 0.12, pierce: true } },
    // Q：手术刀突刺（单体），破格挡直取要害
    effect: { kind: 'special', mode: 'single', name: '手术刀突刺', damage: 30, knockback: 2.2, range: 2.4, angle: 0.6, charges: 3, stun: 0.5, pierce: true },
  },
  {
    id: 'med_forceps',
    name: '镊子',
    category: 'medical',
    shape: 'forceps',
    size: [0.05, 0.2, 0.03],
    color: 0xb9c4cc,
    pickupable: true,
    carryable: true,
    swing: { damage: 15, knockback: 3.4, range: 2.1, arc: 1.0, stun: 0.48, style: 'clamp', moveName: '夹制控场', windup: 0.21, active: 0.11, recovery: 0.55,
      finisher: { label: '关节锁定', damageScale: 1.2, knockbackScale: 0.6, stun: 1.1 } },
    // Q：夹住要害（单体），中伤 + 眩晕
    effect: { kind: 'special', mode: 'single', name: '夹制要害', damage: 20, knockback: 3.0, range: 2.2, angle: 0.7, charges: 3, stun: 1.0 },
  },
  {
    id: 'med_moxa',
    name: '艾棒',
    category: 'medical',
    shape: 'moxa',
    size: [0.06, 0.26, 0.06],
    color: 0x8a6a42,
    pickupable: true,
    carryable: true,
    // 挥击带火星，命中点燃敌人（持续灼烧）
    swing: { damage: 24, knockback: 2.6, range: 2.3, arc: 1.1, burn: 2.5, style: 'ember', moveName: '灼烧横扫', windup: 0.27, active: 0.13, recovery: 0.66,
      finisher: { label: '艾火燎原', damageScale: 1.15, knockbackScale: 1.2, rangeBonus: 0.35, arcBonus: 0.3, burn: 4.4 } },
    // Q：扇出火星锥，范围灼烧 + 减速
    effect: { kind: 'special', mode: 'cone', name: '艾火燎原', damage: 16, knockback: 2.4, range: 3.4, angle: 1.05, charges: 3, burn: 3.5, slow: 2 },
  },
  {
    id: 'med_pill',
    name: '止痛药丸',
    category: 'medical',
    shape: 'pill',
    size: [0.09, 0.09, 0.16],
    color: 0xe85a7a,
    pickupable: true,
    carryable: true,
    carryUses: 2,
    // 含在手里当硬物敲击；主要用途是 Q 立即回血
    swing: { damage: 10, knockback: 1.6, range: 1.9, arc: 0.9, style: 'tap', moveName: '轻敲补给', windup: 0.17, active: 0.1, recovery: 0.48 },
    effect: { kind: 'heal', amount: 32 },
  },
  // ---- B1 补给：值班咖啡（恢复体力并短暂提神加速） ----
  {
    id: 'tool_coffee',
    name: '值班咖啡',
    category: 'tool',
    shape: 'coffee',
    size: [0.08, 0.16, 0.08],
    color: 0x6b4a32,
    pickupable: true,
    carryable: true,
    carryUses: 1,
    // Q：喝掉后恢复 60 体力，8 秒内移动加速、体力消耗降低
    effect: { kind: 'energy', stamina: 60, buff: 8 },
  },
  {
    id: 'med_defib',
    name: '除颤电极板',
    category: 'medical',
    shape: 'defib',
    size: [0.22, 0.24, 0.13],
    color: 0xf2c230,
    pickupable: true,
    carryable: false,
    // 电极板本身沉重，挥击带电弧麻痹感
    swing: { damage: 28, knockback: 4.2, range: 2.5, arc: 1.2 },
    // Q：放电（锥形），范围麻痹眩晕 + 伤害，仅 2 次后充装
    effect: { kind: 'special', mode: 'cone', name: '除颤放电', damage: 22, knockback: 3.2, range: 3.6, angle: 1.1, charges: 2, stun: 1.4, slow: 1.5 },
  },
];

export { AV, L, STORY, AMBIENT_DEFS, CROWD_DEFS, ENEMY_DEFS, FAMILY_NAMES, PLACES, TASKS, EVENT_TEXT, ITEM_DEFS };
