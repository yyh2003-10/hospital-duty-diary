// 画面质感（后处理渲染管线）定向检查：
// 校验 postfx.js 管线组成、画质分档、main.js 接线与场景材质/灯光升级。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
let fail = 0;
const ok = (name, pass, detail = '') => {
  console.log((pass ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : ''));
  if (!pass) fail++;
};

const postfx = read('src/postfx.js');
const main = read('src/main.js');

// 1. 管线模块组成
for (const s of [
  'EffectComposer', 'RenderPass', 'GTAOPass', 'UnrealBloomPass', 'OutputPass', 'ShaderPass',
  'export function createPostFX(', 'export function detectQualityTier(',
]) ok('postfx 包含 ' + s, postfx.includes(s));
ok('GTAO 环境光遮蔽接入', /new GTAOPass\(scene, camera/.test(postfx) && postfx.includes('GTAOPass.OUTPUT.Default'));
ok('泛光参数（阈值/强度）', /new UnrealBloomPass\(new THREE\.Vector2\(width, height\),\s*[\d.]+,\s*[\d.]+,\s*[\d.]+\)/.test(postfx));
ok('调色着色器：暗角/颗粒/分离色调/色散/受击/警报', ['uVignette', 'uGrain', 'uAberration', 'uHurt', 'uEmergency', 'uRage'].every(k => postfx.includes(k)));
ok('HalfFloat HDR 渲染目标', postfx.includes('THREE.HalfFloatType'));
ok('高端档 MSAA 4x', postfx.includes("tier === 'high' ? 4 : 0"));
ok('三档画质（high/medium/low）', postfx.includes("'high'") && postfx.includes("'medium'") && postfx.includes("'low'"));
ok('低配/软件渲染降档', postfx.includes('swiftshader') && postfx.includes('lowSpec'));
ok('帧率降级关闭 AO/Bloom', /function degrade\(\)[\s\S]*?aoPass\.enabled = false[\s\S]*?bloomPass\.enabled = false/.test(postfx));
ok('mood 平滑更新', postfx.includes('function setMood(') && postfx.includes('function render(') && postfx.includes('function setSize('));

// 2. main.js 接线
ok('main 导入 postfx 模块', /import \{[^}]*createPostFX[^}]*detectQualityTier[^}]*\} from '\.\/postfx\.js'/.test(main));
ok('main 创建后处理管线', main.includes('createPostFX(renderer, scene, camera, { quality: QUALITY_PARAM || detectQualityTier(renderer, LOW_SPEC, isTouch) })'));
ok('支持 ?quality= 手动指定画质', main.includes("get('quality')"));
ok('主循环走后处理渲染', main.includes('postfx.render(rawDt)') && main.includes('renderer.render(scene, camera)'));
ok('resize 同步后处理尺寸', main.includes('if (postfx) postfx.setSize(window.innerWidth, window.innerHeight)'));
ok('受击/警报/怒气传入调色', main.includes('postfx.setMood({') && main.includes('emergency: emergencyLight.intensity > 1 ? 1 : 0') && main.includes('rage: player.rage / 100'));
ok('低帧率降级调用 degrade', main.includes('if (postfx) postfx.degrade()'));

// 3. 场景渲染质量
ok('导入 RoomEnvironment 环境反射', main.includes("from 'three/addons/environments/RoomEnvironment.js'") && main.includes('scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture'));
ok('材质默认环境反射强度', main.includes('envMapIntensity: 0.42'));
ok('柔和阴影 + 2048 阴影贴图', main.includes('THREE.PCFSoftShadowMap') && main.includes('dirLight.shadow.mapSize.set(2048, 2048)'));
ok('地面粗糙度贴图（光泽变化）', main.includes('makeFloorRoughTexture()') && main.includes('roughnessMap: TEX.floorRough') && main.includes('TEX.floorRough.repeat.copy(TEX.floor.repeat)'));
ok('灯管自发光提升到泛光阈值', main.includes("emissive: 0xfffbee, emissiveIntensity: 1.55"));

// 4. 不破坏现有功能：renderer.render 回退仍在
ok('无 postfx 时回退基础渲染', /else \{\s*renderer\.render\(scene, camera\);\s*\}/.test(main));

console.log('\n==== ' + (fail === 0 ? '画面管线检查全部通过' : fail + ' 项失败') + ' ====');
process.exit(fail === 0 ? 0 : 1);
