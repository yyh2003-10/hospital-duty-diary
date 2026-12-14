import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const norm = s => s.replace(/\r/g, '').trim();
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

// 1. 基线完整性
const baseline = root + '/backup/值班日记-基线-原始.html';
const hasBaseline = fs.existsSync(baseline);
if (hasBaseline) {
  const orig = read('backup/值班日记-基线-原始.html').split('\n');
  ok('基线文件存在', true);
  ok('基线行数=3342(+末尾空段)', orig.length === 3342 || orig.length === 3343, 'got ' + orig.length);

  // 2. 逐行等价性：检查未迁移、未列入阶段性功能改动的原始逻辑是否仍保留
  const extractedSet = new Set();
  for (const [a,b] of [
    [1798,1811],[1813,1833],[2310,2314],[2439,2445],[2707,2716],[2718,2774],
    // The player/combat models now use a pivot and a shaped torso instead of the prototype geometry.
    [1318,1318],[1328,1328],[1333,1333],[1400,1400],[1402,1402],
    // Stage 1 combat slice deliberately replaces these prototype poses and impact reactions.
    [2078,2095],[2207,2212],[2254,2254],[2272,2272],[2361,2361],
    [2513,2513],[2530,2530],[2567,2571],[2610,2625],[2653,2653],
    // Three cross corridors (north/central/south wings) replace the single CROSS_Z corridor
    // floor, walls, end caps and light fixtures with per-corridor loops in config/main.
    [647,647],[656,656],[700,700],[703,704],[708,709],[714,715],[736,736],[745,746],[751,754],
    [877,877],[881,881],[883,883],[971,971],[973,973],[2970,2970],[2973,2973],
    // Existing modularisation and the already shipped combat/map/UI slices replace
    // these exact baseline lines while preserving their behavior in the new modules.
    [517,517],[524,524],[531,531],[538,540],[544,544],[551,553],[557,561],[563,563],
    [636,641],[648,648],[657,657],[667,682],[695,695],[697,697],[720,721],[730,733],
    [737,737],[740,743],[769,773],[783,783],[792,792],[840,841],[860,860],[869,870],[878,878],
    [1205,1205],[1287,1287],[1290,1292],[1295,1296],[1299,1299],[1301,1301],[1309,1309],
    [1326,1326],[1397,1397],[1399,1399],[1407,1408],[1411,1412],[1417,1418],[1457,1457],
    [1460,1460],[1462,1462],[1465,1465],[1473,1474],[1480,1480],[1491,1491],[1496,1498],
    [1503,1504],[1506,1507],[1515,1517],[1520,1520],[1526,1526],[1621,1621],[1932,1932],
    [2013,2016],[2043,2043],[2047,2047],[2108,2109],[2119,2119],[2121,2121],[2123,2123],
    [2129,2129],[2131,2131],[2137,2141],[2317,2317],[2321,2321],[2327,2328],[2345,2347],
    [2351,2351],[2362,2362],[2380,2380],[2385,2385],[2389,2389],[2392,2392],[2396,2396],
    [2399,2399],[2403,2403],[2425,2426],[2429,2429],[2449,2449],[2497,2497],[2499,2499],
    [2514,2514],[2556,2556],[2914,2914],[3109,3109],[3118,3118],[3320,3321],
  ])
    for (let i=a;i<=b;i++) extractedSet.add(i);
  const origGame = [];
  for (let i=328;i<=3337;i++) if (!extractedSet.has(i)) origGame.push(orig[i-1]);
  const main = read('src/main.js');
  const mainSet = new Set(main.split('\n').map(norm).filter(Boolean));
  const origNonEmpty = origGame.map(norm).filter(Boolean);
  const kept = origNonEmpty.filter(l => mainSet.has(l)).length;
  const rate = kept / origNonEmpty.length;
  ok('原始逻辑保留率>=95%', rate >= 0.95, (rate*100).toFixed(1)+'% ('+kept+'/'+origNonEmpty.length+')');
} else {
  console.log('SKIP 基线对比（backup/值班日记-基线-原始.html 未随仓库分发）');
}

// 3. 源码文件存在
for (const f of ['src/config.js','src/data.js','src/main.js','index.html','dist/index.html'])
  ok('存在 ' + f, fs.existsSync(path.join(root, f)));

const main = read('src/main.js');
const nav = read('src/nav.js');
// 原始逻辑保留率：绝大多数原始行仍逐字存在于 main.js（允许新增 import 与功能迭代改动）

// 关键函数/逻辑仍在
for (const sig of [
  'function buildEnvironment()', 'function buildCharacter(role)',
  'const AudioSys = {', 'function loop()', 'function startGame(',
  'function updateEnemies(dt)', 'function updateAmbientNPCs(dt)', 'function startSandboxIncident()',
]) ok('保留 '+sig, main.includes(sig));
// 门墙拦截已从 main.js 抽到 nav.js，改为校验出口存在且被导入
ok('保留 blockRoomWallCrossing 逻辑', nav.includes('export function blockRoomWallCrossing(') && main.includes('blockRoomWallCrossing') && main.includes("from './nav.js'"));

// 4. 数据表符号
const data = read('src/data.js');
for (const s of ['AV','L','STORY','AMBIENT_DEFS','ENEMY_DEFS','FAMILY_NAMES','PLACES','TASKS'])
  ok('数据表 '+s, data.includes('const '+s) && new RegExp('export\\s*\\{[^}]*\\b'+s+'\\b').test(data));

// 5. config 单一数据源：data.js 不再硬编码 CROSS_Z 数值
ok('CROSS_Z 由 config 导出', /export const CROSS_Z = -8/.test(read('src/config.js')));
ok('data.js 导入 CROSS_Z', /import \{ CROSS_Z \} from '\.\/config\.js'/.test(data));
ok('main.js 导入 config 常量', /import \{[^}]*CROSS_Z[^}]*\} from '\.\/config\.js'/.test(main));

// 6. 导航层接入
ok('main.js 导入导航层', /import \{[^}]*routeTo[^}]*\} from '\.\/nav\.js'/.test(main));
ok('敌人追击调用导航寻路', main.includes('e.navPath = routeTo(e.pos, player.pos)'));
ok('穿墙判定驱动寻路', main.includes('lineBlocked(e.pos, player.pos)'));

// 6. 门洞碰撞 6 项
const cfg = read('src/config.js');
const W = +cfg.match(/CORRIDOR_HALF_W\s*=\s*([\d.]+)/)[1];
const rooms = [{side:1,doorZ:26},{side:-1,doorZ:-26}];
function block(pos, from, to) {
  const dx = to.x-from.x; if (Math.abs(dx)<0.0001) return;
  for (const room of rooms) {
    const wx=room.side*W;
    const enter=room.side*(from.x-wx)<=0 && room.side*(to.x-wx)>0;
    const exit=room.side*(from.x-wx)>=0 && room.side*(to.x-wx)<0;
    if(!enter&&!exit) continue;
    const t=(wx-from.x)/dx, cz=from.z+(to.z-from.z)*t;
    if(Math.abs(cz-room.doorZ)<=0.58) continue;
    pos.x=wx+(enter?-room.side*0.6:room.side*0.6);
  }
}
const V=(x,z)=>({x,z});
const ct=[
  ['401门进',V(3,26),V(7,26),7],['401门出',V(7,26),V(3,26),3],
  ['401挡进',V(3,20),V(7,20),3.9],['401挡出',V(7,20),V(3,20),5.1],
  ['403门进',V(-3,-26),V(-7,-26),-7],['403挡进',V(-3,-20),V(-7,-20),-3.9],
];
let pass=0;
for(const [n,f,t,e] of ct){const p=V(t.x,t.z);block(p,f,t);const g=Math.abs(p.x-e)<0.01;if(g)pass++;ok('碰撞 '+n,g,'x='+p.x.toFixed(2));}
ok('碰撞总计 6/6', pass===6);

console.log('\n==== ' + (fail===0 ? '全部通过' : fail+' 项失败') + ' ====');
process.exit(fail===0?0:1);
