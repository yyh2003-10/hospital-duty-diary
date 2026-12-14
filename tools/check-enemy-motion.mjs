import { animateEnemyBlock, animateEnemyStagger, animateEnemyWalk } from '../src/enemy_motion.js';

let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

const rotation = () => ({ x: 0, y: 0, z: 0 });
const rig = () => ({
  baseY: 1,
  root: { position: { y: 1 } },
  upper: { rotation: rotation() },
  armR: { rotation: rotation() },
  armL: { rotation: rotation() },
  elbowR: { rotation: rotation() },
  elbowL: { rotation: rotation() },
});

const calls = [];
const drunk = rig();
animateEnemyWalk(drunk, 1.4, 'drunk', 1, (...args) => calls.push(args));
ok('醉酒者步态调用基础行走动画', calls.length === 1);
ok('醉酒者步态包含摇摆重心', Math.abs(drunk.upper.rotation.z) > 0.01 && drunk.upper.rotation.x !== 0);

const chief = rig();
animateEnemyWalk(chief, 1.4, 'chief', 1, () => {});
const boss = rig();
animateEnemyWalk(boss, 1.4, 'boss', 1, () => {});
ok('科长和头目步态都有独立姿态', chief.upper.rotation.x !== boss.upper.rotation.x || chief.upper.rotation.z !== boss.upper.rotation.z);

const staggerDrunk = rig();
animateEnemyStagger(staggerDrunk, 'drunk', 1, 0.1);
const staggerChief = rig();
animateEnemyStagger(staggerChief, 'chief', 1, 0.3);
ok('醉酒者受击会摆臂失衡', Math.abs(staggerDrunk.upper.rotation.z) > 0.02 && staggerDrunk.elbowR.rotation.x < 0);
ok('科长受击会收臂并侧转', staggerChief.upper.rotation.y < 0 && staggerChief.armL.rotation.x < 0);

const blocking = rig();
animateEnemyBlock(blocking, 0.6);
ok('格挡动作同时抬起双臂', blocking.armR.rotation.x < -0.3 && blocking.armL.rotation.x < -0.3);

console.log('\n==== ' + (fail === 0 ? '敌人动作检查通过' : fail + ' 项敌人动作检查失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
