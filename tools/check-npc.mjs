import { AMBIENT_DEFS, CROWD_DEFS } from '../src/data.js';
import { createBrain, scheduleAt, remember, tickBrain, decide, lineFor, memoryOf } from '../src/npc.js';

let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

const elder = AMBIENT_DEFS.find(d => d.id === 'elderLi');
const zhou = AMBIENT_DEFS.find(d => d.id === 'internZhou');
const crowd = CROWD_DEFS[0];

// 1. 数据完整性
ok('3 位关键 NPC', AMBIENT_DEFS.length === 3 && AMBIENT_DEFS.every(d => d.key === true));
ok('普通人群存在且轻量', CROWD_DEFS.length >= 3 && CROWD_DEFS.every(d => d.key === false && !d.schedule));
ok('关键人物有身份/性格/日程', AMBIENT_DEFS.every(d => d.identity && d.personality && d.schedule && d.relations));

// 2. 日程切换：不同时段处于不同行为/地点
const s0 = scheduleAt(elder, 10), s1 = scheduleAt(elder, 80), s2 = scheduleAt(elder, 150);
ok('日程时段0=巡逻', s0 && s0.act === 'patrol');
ok('日程时段1=等待', s1 && s1.act === 'wait');
ok('日程时段2=巡逻不同点', s2 && s2.act === 'patrol' && s2.route[0][0] !== s0.route[0][0]);
ok('日程循环', scheduleAt(elder, 190).act === scheduleAt(elder, 10).act);

// 3. 行为决策：平静时按日程
let brain = createBrain(elder);
ok('平静时按日程巡逻', decide(brain, elder, 10).behavior === 'patrol');
ok('等待时段行为=wait', decide(brain, elder, 80).behavior === 'wait');

// 4. 记忆与情绪：受击→恐惧躲避→随时间衰减恢复
remember(brain, 'hit', 10);
ok('受击情绪=fearful', brain.emotion === 'fearful');
ok('行为转为flee', decide(brain, elder, 10).behavior === 'flee');
ok('受击记入记忆', memoryOf(brain, 'hit').length === 1);
ok('受击降低关系', brain.relations.player < 0);
for (let i = 0; i < 130; i++) tickBrain(brain, 0.1);
ok('情绪衰减恢复calm', brain.emotion === 'calm', 'emotionT=' + brain.emotionT.toFixed(2));
ok('恢复后行为回日程', decide(brain, elder, 10).behavior === 'patrol');

// 5. 交谈提升关系、影响台词态度
let brain2 = createBrain(elder);
remember(brain2, 'talk', 5); remember(brain2, 'talk', 6); remember(brain2, 'talk', 7);
ok('交谈提升关系', brain2.relations.player > 0, 'rel=' + brain2.relations.player.toFixed(2));
let brain3 = createBrain(elder);
remember(brain3, 'hit', 1); remember(brain3, 'hit', 2); remember(brain3, 'hit', 3);
ok('敌对关系为负', brain3.relations.player < -0.4, 'rel=' + brain3.relations.player.toFixed(2));
const hostileLine = lineFor(elder, brain3, 'talk');
ok('敌对时选敌对台词', elder.lines.hostile.includes(hostileLine), hostileLine);

// 6. 普通人群无日程也能巡逻
let cb = createBrain(crowd);
ok('普通人群可巡逻', decide(cb, crowd, 10).behavior === 'patrol' && decide(cb, crowd, 10).route.length > 0);

// 7. 目击事件写入记忆
let wb = createBrain(zhou);
remember(wb, 'witness', 20, '李大爷被打');
ok('目击写入记忆', memoryOf(wb, 'witness').length === 1 && wb.emotion === 'fearful');

console.log('\n==== ' + (fail === 0 ? '全部通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
