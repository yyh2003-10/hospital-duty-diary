import { readFileSync } from 'node:fs';
import { createPushableSystem } from '../src/pushables.js';

let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

const alwaysWalkable = () => true;

// 玩家接触设备并朝设备移动时，设备应真的产生位移。
const pushed = createPushableSystem({ boundsAt: alwaysWalkable });
const cart = pushed.spawn('cart', { x: 0, z: 0 });
pushed.update(0.016, { pos: { x: -2, z: 0 }, yaw: Math.PI / 2 }, []);
pushed.update(0.1, { pos: { x: -0.6, z: 0 }, yaw: Math.PI / 2 }, []);
ok('玩家移动可以推开护理小推车', cart.pos.x > 0.02, `x=${cart.pos.x.toFixed(3)}`);

// 外力推动设备撞到站立 NPC 时，模块要发出一次带方向和力度的事件。
const events = [];
const impact = createPushableSystem({ boundsAt: alwaysWalkable, onEvent: ev => events.push(ev) });
const impactCart = impact.spawn('cart', { x: 0, z: 0 }, { id: 'impact-cart' });
impact.applyImpulse(impactCart, { x: 1, z: 0 }, 1);
impact.update(0.05, null, [{ id: 'target', pos: { x: 1.05, z: 0 }, radius: 0.4, downT: 0 }]);
const bump = events.find(ev => ev.type === 'prop.bumpedNpc');
ok('推车撞击站立 NPC 会发出碰撞事件', !!bump, bump ? `speed=${bump.speed.toFixed(2)}` : '未发现事件');
ok('碰撞事件包含方向和力度', !!bump && bump.strength > 0 && Number.isFinite(bump.dir.x) && Number.isFinite(bump.dir.z));

// 倒地/已击败对象不能被设备重复触发碰撞。
const downEvents = [];
const down = createPushableSystem({ boundsAt: alwaysWalkable, onEvent: ev => downEvents.push(ev) });
const downCart = down.spawn('cart', { x: 0, z: 0 });
down.applyImpulse(downCart, { x: 1, z: 0 }, 1);
down.update(0.05, null, [{ id: 'down', pos: { x: 1.1, z: 0 }, radius: 0.4, downT: 1.2 }]);
ok('倒地 NPC 会被推行设备跳过', !downEvents.some(ev => ev.type === 'prop.bumpedNpc'));

// 重开时设备位置、速度和碰撞冷却都应恢复。
impact.reset();
const resetCart = impact.list().find(p => p.id === 'impact-cart');
ok('重开恢复设备位置与速度', !!resetCart && resetCart.x === 0 && resetCart.z === 0 && resetCart.vx === 0 && resetCart.vz === 0);

const mainSrc = readFileSync(new URL('../src/main.js', import.meta.url), 'utf8');
ok('主循环把设备撞人接入敌人轻度伤害', /function\s+handlePushableEvent\s*\([\s\S]*?hitEnemy\(/.test(mainSrc));
ok('主循环把设备撞人接入 NPC 反应', /function\s+handlePushableEvent\s*\([\s\S]*?feedReactionEvent\(/.test(mainSrc));

console.log('\n==== ' + (fail === 0 ? '推行设备检查通过' : fail + ' 项推行设备检查失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
