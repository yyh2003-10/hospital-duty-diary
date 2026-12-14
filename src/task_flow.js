// 任务路线选择：用 TASKS.id / TASKS.next 表达可完成任务图，不依赖 UI 或游戏状态。
export function nextTaskOptions(tasks, currentIndex, completed = new Set()) {
  const current = tasks[currentIndex];
  if (!current) return [];
  const ids = current.next || (tasks[currentIndex + 1] ? [tasks[currentIndex + 1].id] : []);
  const listed = ids
    .map(id => tasks.findIndex(task => task.id === id))
    .filter(index => index >= 0 && !completed.has(index));
  if (listed.length) return listed;

  // 如果存档/条件导致显式后继都已完成，继续找后方未完成任务，避免卡死。
  for (let index = currentIndex + 1; index < tasks.length; index++) {
    if (!completed.has(index)) return [index];
  }
  return [];
}
