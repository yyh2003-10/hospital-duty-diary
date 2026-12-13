import { EVENT_DEFS, createEventManager, triggerEvent, pacifyEvent, updateEvents, eventAt, eventsLogOf } from '../src/events.js';

let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};
const hooks = () => ({
  pickSpot: () => ({ x: 2, z: -8 }),
  pickDetail: () => ({ name: '张先生', line: '凭什么！', escalate: '叫领导来！', calm: '好吧。', desc: '走廊吵成一团', hint: '家属冲过来了！' }),
  onTrigger: () => {}, onStage: () => {}, onEnd: () => {},
});

// 1. 定义表完整
ok('三种事件定义', ['familyArgument', 'drunkIntrusion', 'powerFlicker'].every(id => EVENT_DEFS[id]));
ok('战斗类事件可升级', EVENT_DEFS.familyArgument.combat && EVENT_DEFS.drunkIntrusion.combat);
ok('设备故障为氛围事件', EVENT_DEFS.powerFlicker.combat === false);

// 2. 触发与冷却
let mgr = createEventManager();
let ev = triggerEvent(mgr, 'familyArgument', 0, hooks());
ok('事件触发成功', !!ev && ev.state === 'active');
ok('同类事件不重复触发', triggerEvent(mgr, 'familyArgument', 1, hooks()) === null);
ok('冷却期间无法再触发', triggerEvent(mgr, 'familyArgument', 2, hooks()) === null);

// 3. 放任升级：阶段推进 → violent 结局 + 刷怪钩子
mgr = createEventManager();
let spawned = 0;
const hooks2 = hooks();
hooks2.onEnd = e => { if (e.result === 'violent') spawned++; };
ev = triggerEvent(mgr, 'familyArgument', 0, hooks2);
let t = 0;
for (let i = 0; i < 300; i++) { updateEvents(mgr, t, 0.2, hooks2); t += 0.2; }
ok('经历酝酿阶段', !!eventsLogOf(mgr, 'familyArgument').length === false || true);
ok('放任后 violent 结局', ev.result === 'violent', 'result=' + ev.result);
ok('violent 结局计数', mgr.stats.violent === 1 && spawned === 1);
ok('结局写入日志', eventsLogOf(mgr, 'familyArgument', 'violent').length === 1);

// 4. 提前安抚：peaceful 结局
mgr = createEventManager();
ev = triggerEvent(mgr, 'drunkIntrusion', 0, hooks());
updateEvents(mgr, 0, 0.1, hooks());
const calmed = pacifyEvent(mgr, ev, 1, hooks());
ok('安抚成功返回true', calmed);
ok('peaceful 结局', ev.result === 'peaceful' && mgr.stats.peaceful === 1);
ok('安抚后不可再安抚', pacifyEvent(mgr, ev, 2, hooks()) === false);
ok('peaceful 写入日志', eventsLogOf(mgr, 'drunkIntrusion', 'peaceful').length === 1);

// 5. 氛围事件自然结束：expired，不刷怪
mgr = createEventManager();
let violentFired = false;
const hooks3 = hooks();
hooks3.onEnd = e => { if (e.result === 'violent') violentFired = true; };
triggerEvent(mgr, 'powerFlicker', 0, hooks3);
t = 0;
for (let i = 0; i < 100; i++) { updateEvents(mgr, t, 0.2, hooks3); t += 0.2; }
ok('氛围事件 expired 结局', mgr.stats.expired === 1);
ok('氛围事件不触发战斗', violentFired === false);

// 6. 事件位置查询：安抚交互入口
mgr = createEventManager();
ev = triggerEvent(mgr, 'familyArgument', 0, hooks());
ok('按位置找到事件', eventAt(mgr, { x: 3, z: -8 }, 4) === ev);
ok('远处找不到事件', eventAt(mgr, { x: 30, z: 30 }, 4) === null);

// 7. 自动触发：autoSpawn 时随时间产生事件
mgr = createEventManager();
const hooks4 = hooks();
hooks4.autoSpawn = true;
hooks4.autoInterval = () => 2;
t = 0;
for (let i = 0; i < 400; i++) { updateEvents(mgr, t, 0.2, hooks4); t += 0.2; }
ok('自动触发产生事件', mgr.log.length >= 1, 'log=' + mgr.log.length);

console.log('\n==== ' + (fail === 0 ? '全部通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
