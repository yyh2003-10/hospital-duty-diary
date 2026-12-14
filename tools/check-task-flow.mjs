import { TASKS } from '../src/data.js';
import { nextTaskOptions } from '../src/task_flow.js';

let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

const ids = TASKS.map(task => task.id);
ok('主线任务 id 唯一', ids.every(Boolean) && new Set(ids).size === ids.length);
const idx = id => TASKS.findIndex(task => task.id === id);
const vitals = idx('vitals'), family = idx('family_argument'), pharmacy = idx('pharmacy'), wound = idx('wound_care');
ok('签到后进入生命体征护理', nextTaskOptions(TASKS, idx('sign_in'), new Set()).join() === String(vitals));
ok('生命体征后可选择冲突或配药', nextTaskOptions(TASKS, vitals, new Set([idx('sign_in')])).join() === [family, pharmacy].join());

function finishRoute(firstBranch) {
  const completed = new Set();
  let current = idx('sign_in');
  const visited = [];
  while (current >= 0 && visited.length <= TASKS.length) {
    if (completed.has(current)) return null;
    visited.push(current);
    completed.add(current);
    const options = nextTaskOptions(TASKS, current, completed);
    if (current === vitals) current = firstBranch === 'family' ? options[0] : options[1];
    else current = options[0] ?? -1;
  }
  return visited;
}

const familyFirst = finishRoute('family');
const pharmacyFirst = finishRoute('pharmacy');
const all = TASKS.map((_, i) => i).join();
ok('冲突优先路线完整且无重复', familyFirst?.length === TASKS.length && new Set(familyFirst).size === TASKS.length && [...familyFirst].sort((a,b)=>a-b).join() === all);
ok('配药优先路线完整且无重复', pharmacyFirst?.length === TASKS.length && new Set(pharmacyFirst).size === TASKS.length && [...pharmacyFirst].sort((a,b)=>a-b).join() === all);
ok('两种选择产生不同任务顺序', familyFirst?.join() !== pharmacyFirst?.join());

const fallback = nextTaskOptions(TASKS, pharmacy, new Set([idx('sign_in'), vitals, family, pharmacy]));
ok('分支任务已完成时不会卡住', fallback[0] === wound, String(fallback));

console.log('\n==== ' + (fail === 0 ? '全部通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
