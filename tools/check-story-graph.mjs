import { createStoryRuntime, isEventEligible, STORY_EVENT_MAP, selectEvent } from '../src/story_event_graph.js';

let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

const runtime = createStoryRuntime({ time: 10 });
runtime.recent['prop.bumpedNpc'] = { at: 10, event: { type: 'prop.bumpedNpc' } };
const cart = STORY_EVENT_MAP.cart_knock;
ok('推车事件需要附近身份', !isEventEligible(runtime, cart, { now: 10, region: 'rehabilitation', actors: [] }));
ok('有家属身份时推车事件可触发', isEventEligible(runtime, cart, { now: 10, region: 'rehabilitation', actors: [{ identity: 'family' }] }));
ok('有患者身份时推车事件可触发', isEventEligible(runtime, cart, { now: 10, region: 'inpatient', actors: [{ identity: 'patient' }] }));
ok('保安事件没有保安时不可触发', !isEventEligible(runtime, STORY_EVENT_MAP.security_patrol, { now: 10, region: 'nursing_station', actors: [] }));
runtime.alert = 0.4;
ok('保安事件有保安时可触发', !!selectEvent(runtime, { now: 10, region: 'nursing_station', actors: [{ identity: 'security' }], rng: () => 0.1 }));

console.log('\n==== ' + (fail === 0 ? '全部通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
