import { isWalkable, lineBlocked, findPath, routeTo, blockRoomWallCrossing, NAV_NODES, NAV_EDGES } from '../src/nav.js';

let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};
const V = (x, z) => ({ x, z });

// 1. 路点全部落在可行走区域
let badNodes = NAV_NODES.filter(n => !isWalkable(n.x, n.z));
ok('路点全部可行走', badNodes.length === 0, badNodes.map(n=>n.id).join(','));

// 2. 每条边的两端都不穿墙
let badEdges = NAV_EDGES.filter(([a,b]) => {
  const na = NAV_NODES.find(n=>n.id===a), nb = NAV_NODES.find(n=>n.id===b);
  return lineBlocked(na, nb);
});
ok('边均不穿墙', badEdges.length === 0, badEdges.map(e=>e.join('-')).join(','));

// 3. 直线穿墙判定：主走廊直线畅通
ok('主走廊直线畅通', !lineBlocked(V(0,30), V(0,10)));
// 4. 直线穿墙判定：走廊直插病房（非门洞 z）应被挡
ok('非门洞直插病房被挡', lineBlocked(V(0,20), V(10,20)));
// 5. 门洞处直线可通行（z=26，从走廊到房间）
ok('门洞直线可通行', !lineBlocked(V(3,26), V(7,26)));

// 6. 跨房间寻路：走廊 → 401 床边
let p1 = routeTo(V(0,10), V(10.7,27));
ok('走廊→401床 有路径', p1.length > 2, '点数=' + p1.length);
ok('走廊→401床 每段不穿墙', p1.every((n,i)=> i===0 || !lineBlocked(p1[i-1], n)));

// 7. 跨房间寻路：401 床 → 403 床（需穿过门洞与主走廊）
let p2 = routeTo(V(10.7,27), V(-10.7,-27));
ok('401床→403床 有路径', p2.length > 3, '点数=' + p2.length);
ok('401床→403床 每段不穿墙', p2.every((n,i)=> i===0 || !lineBlocked(p2[i-1], n)));

// 8. 十字路口寻路：401 床 → 十字走廊东端
let p3 = routeTo(V(10.7,27), V(24,-8));
ok('401床→十字东端 有路径', p3.length > 3, '点数=' + p3.length);
const p3bad = p3.map((n,i)=> i>0 && lineBlocked(p3[i-1],n) ? {i, a:p3[i-1], b:n} : null).filter(Boolean);
ok('401床→十字东端 每段不穿墙', p3bad.length === 0, JSON.stringify(p3bad));

// 9. 新增横走廊房间：走廊 → 治疗配药室（门 x=-21，房内 z≈-16）
let p4 = routeTo(V(-20,-8), V(-21,-16));
ok('走廊→治疗室 有路径', p4.length >= 3, '点数=' + p4.length);
const p4bad = p4.map((n,i)=> i>0 && lineBlocked(p4[i-1],n) ? {i,a:p4[i-1],b:n} : null).filter(Boolean);
ok('走廊→治疗室 每段不穿墙', p4bad.length === 0, JSON.stringify(p4bad));
ok('治疗室房内可行走', isWalkable(-21,-16));

// 10. 其余横走廊房间可达
for (const [name, from, to] of [
  ['处置换药室', V(-12,-8), V(-13,-16)],
  ['医生办公室', V(12,-8), V(13,0)],
  ['抢救室', V(20,-8), V(21,0)],
]) {
  const p = routeTo(from, to);
  const bad = p.map((n,i)=> i>0 && lineBlocked(p[i-1],n) ? {i,a:p[i-1],b:n} : null).filter(Boolean);
  ok('走廊→'+name, p.length>=3 && bad.length===0, '点数='+p.length+(bad.length?' 穿墙:'+JSON.stringify(bad):''));
  ok(name+'房内可行走', isWalkable(to.x,to.z));
}

// 11. 走廊内不能出现隐形墙：角色一步一步跨过房间门墙平面时应保持通行
function stepBlocked(from, to) {
  const pos = { x: to.x, z: to.z };
  blockRoomWallCrossing(pos, { x: from.x, z: from.z }, { x: to.x, z: to.z });
  return Math.hypot(pos.x - to.x, pos.z - to.z) > 1e-6;
}
for (const [name, from, to] of [
  ['主走廊跨医生办公室墙平面', V(0, -3.45), V(0, -3.55)],
  ['主走廊跨配药室/换药室墙平面', V(0, -12.45), V(0, -12.55)],
  ['主走廊跨 401 门墙平面', V(0, 20.4), V(0, 20.6)],
  ['横走廊跨 401 门墙平面', V(4.45, -8), V(4.55, -8)],
  ['横走廊跨 403 门墙平面', V(-4.45, -8), V(-4.55, -8)],
]) ok(name + ' 不挡人', !stepBlocked(from, to));

// 12. 房间墙的拦截仍然有效：非门洞处进房应被推回，门洞处可进
ok('非门洞进 401 被挡', stepBlocked(V(3, 24), V(5, 24)));
ok('非门洞进医生办公室被挡', stepBlocked(V(11, -3.4), V(11, -3.6)));
ok('门洞进 401 可通行', !stepBlocked(V(3, 26), V(5, 26)));

console.log('\n路点数=' + NAV_NODES.length + ' 边数=' + NAV_EDGES.length);
console.log('==== ' + (fail===0 ? '全部通过' : fail+' 项失败') + ' ====');
process.exit(fail===0?0:1);
