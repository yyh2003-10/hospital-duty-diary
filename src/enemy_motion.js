// 敌人动作辅助：只操作角色 rig 的关节，不依赖 Three.js、DOM 或游戏状态。
// 基础步态由调用方注入，保留护士模型和程序化角色各自的动画实现。

const lerp = (a, b, t) => a + (b - a) * t;

export function animateEnemyWalk(rig, phase, type, amp, animateBaseWalk) {
  if (type === 'boss') {
    animateBaseWalk(rig, phase, amp * 0.68, 0.52);
    rig.upper.rotation.x = lerp(rig.upper.rotation.x, 0.035, 0.16);
    rig.upper.rotation.z = lerp(rig.upper.rotation.z, Math.sin(phase) * 0.025, 0.16);
    rig.root.position.y = lerp(rig.root.position.y, rig.baseY + Math.abs(Math.sin(phase + 0.4)) * 0.025 * amp, 0.16);
    return;
  }
  if (type === 'chief') {
    animateBaseWalk(rig, phase, amp * 0.88, 0.68);
    rig.upper.rotation.x = lerp(rig.upper.rotation.x, -0.025, 0.16);
    rig.upper.rotation.z = lerp(rig.upper.rotation.z, Math.sin(phase) * 0.035, 0.16);
    return;
  }
  if (type === 'drunk') {
    animateBaseWalk(rig, phase, amp * 1.08, 0.82);
    rig.upper.rotation.z = lerp(rig.upper.rotation.z, Math.sin(phase * 0.72) * 0.14, 0.2);
    rig.upper.rotation.x = lerp(rig.upper.rotation.x, Math.sin(phase * 0.55) * 0.06, 0.18);
    rig.root.position.y = lerp(rig.root.position.y, rig.baseY + Math.abs(Math.sin(phase)) * 0.035 * amp, 0.16);
    return;
  }
  if (type === 'scammer') {
    // E1：号贩子小步快挪：步幅小、频率由相位承担，身体前倾贴低，肩膀左右晃（揽客的凑近感）
    animateBaseWalk(rig, phase, amp * 0.72, 0.55);
    rig.upper.rotation.x = lerp(rig.upper.rotation.x, 0.16, 0.18);
    rig.upper.rotation.z = lerp(rig.upper.rotation.z, Math.sin(phase) * 0.09, 0.18);
    rig.root.position.y = lerp(rig.root.position.y, rig.baseY + Math.abs(Math.sin(phase * 1.6)) * 0.02 * amp, 0.18);
    return;
  }
  animateBaseWalk(rig, phase, amp, 1);
}

export function animateEnemyStagger(rig, type, side, time) {
  if (type === 'scammer') {
    // E1：号贩子受轻击是顺势滑步后撤（与 evasive 位移配合），重击才站不稳
    rig.upper.rotation.x = lerp(rig.upper.rotation.x, -0.2, 0.24);
    rig.upper.rotation.z = lerp(rig.upper.rotation.z, side * 0.12, 0.2);
    rig.armR.rotation.x = lerp(rig.armR.rotation.x, -0.75, 0.28);
    rig.armL.rotation.x = lerp(rig.armL.rotation.x, -0.7, 0.26);
    rig.elbowR.rotation.x = lerp(rig.elbowR.rotation.x, -0.95, 0.22);
    rig.elbowL.rotation.x = lerp(rig.elbowL.rotation.x, -0.9, 0.22);
    rig.root.position.y = lerp(rig.root.position.y, rig.baseY - 0.05, 0.2);
    return;
  }
  if (type === 'drunk') {
    const wobble = Math.sin(time * 13) * 0.18;
    rig.armR.rotation.x = lerp(rig.armR.rotation.x, -0.34 + wobble, 0.26);
    rig.armL.rotation.x = lerp(rig.armL.rotation.x, -0.42 - wobble, 0.24);
    rig.elbowR.rotation.x = lerp(rig.elbowR.rotation.x, -0.62, 0.2);
    rig.elbowL.rotation.x = lerp(rig.elbowL.rotation.x, -0.54, 0.2);
    rig.upper.rotation.z = lerp(rig.upper.rotation.z, side * 0.2 + wobble * 0.35, 0.22);
    rig.upper.rotation.x = lerp(rig.upper.rotation.x, -0.14, 0.22);
    return;
  }
  if (type === 'chief') {
    rig.armR.rotation.x = lerp(rig.armR.rotation.x, -0.48, 0.3);
    rig.armL.rotation.x = lerp(rig.armL.rotation.x, -0.64, 0.28);
    rig.elbowR.rotation.x = lerp(rig.elbowR.rotation.x, -0.42, 0.24);
    rig.elbowL.rotation.x = lerp(rig.elbowL.rotation.x, -0.46, 0.24);
    rig.upper.rotation.x = lerp(rig.upper.rotation.x, -0.12, 0.26);
    rig.upper.rotation.y = lerp(rig.upper.rotation.y, -side * 0.12, 0.22);
    return;
  }
  if (type === 'boss') {
    rig.armR.rotation.x = lerp(rig.armR.rotation.x, -0.35, 0.18);
    rig.armL.rotation.x = lerp(rig.armL.rotation.x, -0.3, 0.18);
    rig.upper.rotation.x = lerp(rig.upper.rotation.x, -0.1, 0.16);
    rig.upper.rotation.y = lerp(rig.upper.rotation.y, -side * 0.08, 0.14);
    return;
  }
  rig.armR.rotation.x = lerp(rig.armR.rotation.x, -0.6, 0.3);
  rig.armL.rotation.x = lerp(rig.armL.rotation.x, -0.5, 0.3);
  rig.upper.rotation.x = lerp(rig.upper.rotation.x, -0.18, 0.3);
}

export function animateEnemyBlock(rig, time) {
  const breath = Math.sin(time * 7) * 0.025;
  rig.armR.rotation.x = lerp(rig.armR.rotation.x, -1.3 + breath, 0.3);
  rig.armL.rotation.x = lerp(rig.armL.rotation.x, -1.18 - breath, 0.3);
  rig.elbowR.rotation.x = lerp(rig.elbowR.rotation.x, -0.85, 0.26);
  rig.elbowL.rotation.x = lerp(rig.elbowL.rotation.x, -0.78, 0.26);
  rig.upper.rotation.x = lerp(rig.upper.rotation.x, -0.1, 0.22);
  rig.upper.rotation.y = lerp(rig.upper.rotation.y, 0, 0.2);
}
