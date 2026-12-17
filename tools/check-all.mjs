import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const scripts = ['check.mjs', 'check-nav.mjs', 'check-npc.mjs', 'check-events.mjs', 'check-items.mjs', 'check-task-flow.mjs', 'check-story-graph.mjs', 'check-pushables.mjs', 'check-enemy-motion.mjs', 'check-visual.mjs', 'check-controls.mjs', 'check-smoke.mjs', 'check-b1.mjs', 'check-vehicle-props.mjs', 'check-loadout.mjs', 'check-music.mjs', 'check-settings.mjs', 'check-c3.mjs', 'check-d1.mjs', 'check-e1.mjs', 'check-e2.mjs', 'check-e3.mjs', 'check-e4.mjs', 'check-e5.mjs', 'check-e6.mjs', 'check-e7.mjs'];
let failed = 0;
for (const s of scripts) {
  console.log('\n========== ' + s + ' ==========');
  const r = spawnSync(process.execPath, [path.join(here, s)], { stdio: 'inherit' });
  if (r.status !== 0) failed++;
}
console.log('\n########## ' + (failed === 0 ? '全部检查通过' : failed + ' 个检查失败') + ' ##########');
process.exit(failed === 0 ? 0 : 1);
