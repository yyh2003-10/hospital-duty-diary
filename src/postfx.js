import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/addons/postprocessing/GTAOPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { OutputPass } from 'three/addons/postprocessing/OutputPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';

/* ============================================================
 * 画面质感后处理管线
 *   RenderPass → GTAO（环境光遮蔽）→ Bloom（灯具/发光泛光）
 *   → OutputPass（ACES 色调映射 + sRGB）→ Grade（调色/暗角/颗粒/色散）
 * 画质档：high = AO + Bloom + MSAA4；medium = Bloom；low = 仅调色
 * ============================================================ */

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uResolution: { value: new THREE.Vector2(1, 1) },
    uTime: { value: 0 },
    uVignette: { value: 0.46 },
    uGrain: { value: 0.042 },
    uSaturation: { value: 1.08 },
    uContrast: { value: 1.07 },
    uAberration: { value: 0.0011 },
    uHurt: { value: 0 },
    uEmergency: { value: 0 },
    uRage: { value: 0 },
    uMusic: { value: 0 },
    uMusicBeat: { value: 0 },
    // E4：电影级三区调色（Lift 抬黑位 / 高光保护 rolloff / 柔化），常量级、全程启用
    uLift: { value: 0.022 },
    uHighlights: { value: 0.88 },
    uSoft: { value: 0.35 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uTime;
    uniform float uVignette;
    uniform float uGrain;
    uniform float uSaturation;
    uniform float uContrast;
    uniform float uAberration;
    uniform float uHurt;
    uniform float uEmergency;
    uniform float uRage;
    uniform float uMusic;
    uniform float uMusicBeat;
    uniform float uLift;
    uniform float uHighlights;
    uniform float uSoft;
    varying vec2 vUv;

    float hash(vec2 p) {
      return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
    }

    void main() {
      vec2 uv = vUv;
      vec2 c = uv - 0.5;
      float asp = uResolution.x / max(uResolution.y, 1.0);
      vec2 ca = c * vec2(min(asp, 1.6), 1.0);
      float r = length(ca);

      // 径向色散：常态轻微，怒气/受击/战斗音乐强度时加强（边缘更明显）
      float ab = uAberration + uRage * 0.0022 + uHurt * 0.004 + uMusic * 0.0018;
      vec2 off = c * r * ab * 4.0;
      vec3 col;
      col.r = texture2D(tDiffuse, uv + off).r;
      col.g = texture2D(tDiffuse, uv).g;
      col.b = texture2D(tDiffuse, uv - off).b;

      vec2 px = 1.0 / uResolution;
      vec3 nb = (
        texture2D(tDiffuse, uv + vec2(px.x, 0.0)).rgb +
        texture2D(tDiffuse, uv - vec2(px.x, 0.0)).rgb +
        texture2D(tDiffuse, uv + vec2(0.0, px.y)).rgb +
        texture2D(tDiffuse, uv - vec2(0.0, px.y)).rgb
      ) * 0.25;

      float l = dot(col, vec3(0.2126, 0.7152, 0.0722));
      // 轻微锐化（只作用于中间调以上，避免噪点放大）
      col += (col - nb) * 0.18 * smoothstep(0.02, 0.3, l);
      // 饱和度与对比：战斗音乐强度时略微提升节奏感
      col = mix(vec3(l), col, uSaturation + uMusic * 0.06 + uMusicBeat * 0.03);
      col = (col - 0.5) * (uContrast + uMusicBeat * 0.04) + 0.5;
      // E4 三区调色：Lift 抬黑位避免死黑，中间调 S 曲线保护，Gain 压高光（rolloff 0.88 附近渐近）
      col = col * (1.0 - uLift) + vec3(uLift * 0.92, uLift * 0.98, uLift * 1.05);
      float mid = smoothstep(0.06, 0.94, l);
      col = mix(col, col * 1.02 + vec3(0.004), mid * 0.35);
      float hiRoll = smoothstep(0.72, 1.0, l);
      col = mix(col, col * (0.82 + 0.18 * (1.0 - hiRoll)) + vec3(0.02, 0.018, 0.012) * hiRoll, hiRoll * uHighlights * 0.5);
      // E4 柔化：高对比区轻微晕开（用 5 邻域邻居的柔和版混入），压塑料锐边与锯齿闪烁
      vec3 softCol = mix(col, nb, uSoft * 0.35);
      col = mix(col, softCol, smoothstep(0.35, 0.95, l) * uSoft * 0.6 + (1.0 - smoothstep(0.0, 0.35, l)) * uSoft * 0.25);
      // 电影式分离色调：冷阴影 + 暖高光
      float sh = 1.0 - smoothstep(0.0, 0.45, l);
      float hi = smoothstep(0.55, 1.0, l);
      col += vec3(-0.016, 0.004, 0.022) * sh;
      col += vec3(0.030, 0.015, -0.012) * hi;
      // 警报状态红色氛围
      col = mix(col, col * vec3(1.10, 0.80, 0.78) + vec3(0.03, 0.0, 0.0), uEmergency);
      // 受击红色边缘
      float edge = smoothstep(0.22, 0.62, r);
      col = mix(col, vec3(0.55, 0.03, 0.03) + col * 0.35, uHurt * edge * 0.85);
      // 暗角
      float vig = smoothstep(0.85, 0.28, r);
      col *= mix(1.0, vig, uVignette);
      // 胶片颗粒（战斗时颗粒略强）
      float n = hash(uv * uResolution + fract(uTime) * 61.0);
      col += (n - 0.5) * (uGrain + uMusic * 0.012);

      gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);
    }
  `,
};

// 根据设备与渲染器判断画质档
// 触屏设备按硬件线索判断：内存小/核心少/入门 GPU 直接走低档，避免一进游戏就卡
// 只有中高端触屏设备才用中档；桌面仍为高档。玩家可在开始界面手动改档。
export function detectQualityTier(renderer, lowSpec = false, touch = false) {
  if (lowSpec) return 'low';
  let software = false;
  let gpu = '';
  try {
    const gl = renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const name = dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : '';
    gpu = name;
    software = /swiftshader|llvmpipe|software/i.test(name);
  } catch (e) {}
  if (software) return 'low';
  if (!touch) return 'high';
  const nav = typeof navigator !== 'undefined' ? navigator : {};
  const mem = Number(nav.deviceMemory || 0);
  const cores = Number(nav.hardwareConcurrency || 0);
  if (mem && mem <= 4) return 'low';
  if (cores && cores <= 6) return 'low';
  if (/Adreno.*\b([2-5]\d\d)\b|Mali-[GT](3\d|[1-6]\d)|PowerVR|Vivante|WebGL 1/i.test(gpu)) return 'low';
  return 'medium';
}

export function createPostFX(renderer, scene, camera, options = {}) {
  const width = window.innerWidth;
  const height = window.innerHeight;
  const tier = options.quality || 'high';

  let target;
  try {
    const size = renderer.getDrawingBufferSize(new THREE.Vector2());
    target = new THREE.WebGLRenderTarget(size.x || width, size.y || height, {
      type: THREE.HalfFloatType,
      samples: tier === 'high' ? 4 : 0,
      depthBuffer: true,
    });
  } catch (e) {
    target = undefined;
  }

  const composer = new EffectComposer(renderer, target);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(width, height);

  const renderPass = new RenderPass(scene, camera);
  composer.addPass(renderPass);

  // 环境光遮蔽：墙角、家具与角色脚底接触阴影
  let aoPass = null;
  if (tier !== 'low') {
    try {
      aoPass = new GTAOPass(scene, camera, width, height);
      aoPass.output = GTAOPass.OUTPUT.Default;
      aoPass.blendIntensity = 0.5;
      aoPass.updateGtaoMaterial({
        radius: 0.42,
        distanceExponent: 1.4,
        thickness: 1.2,
        scale: 1.15,
        samples: tier === 'high' ? 16 : 8,
        distanceFallOff: 1.0,
        screenSpaceRadius: false,
      });
      aoPass.updatePdMaterial({
        lumaPhi: 10,
        depthPhi: 2,
        normalPhi: 3,
        radius: 6,
        radiusExponent: 1.6,
        rings: 2,
        samples: tier === 'high' ? 12 : 8,
      });
      aoPass.enabled = tier === 'high';
      composer.addPass(aoPass);
    } catch (e) {
      console.warn('[postfx] GTAO 不可用，已跳过。', e);
      aoPass = null;
    }
  }

  const outputPass = new OutputPass();
  composer.addPass(outputPass);

  // 泛光放在色调映射之后：只让已映射到显示空间的纯亮灯管/屏幕轻微发光，
  // 避免线性 HDR 场景整体超过阈值导致整屏发白。
  let bloomPass = null;
  if (tier !== 'low') {
    try {
      bloomPass = new UnrealBloomPass(new THREE.Vector2(width, height), 0.075, 0.3, 0.965);
      bloomPass.enabled = tier === 'high' || tier === 'medium';
      composer.addPass(bloomPass);
    } catch (e) {
      console.warn('[postfx] Bloom 不可用，已跳过。', e);
      bloomPass = null;
    }
  }

  const gradePass = new ShaderPass(GradeShader);
  gradePass.uniforms.uResolution.value.set(width, height);
  composer.addPass(gradePass);

  const mood = { hurt: 0, emergency: 0, rage: 0, music: 0 };
  const current = { hurt: 0, emergency: 0, rage: 0, music: 0, beat: 0 };
  let beatPhase = 0;

  function setMood(next = {}) {
    if (typeof next.hurt === 'number') mood.hurt = Math.max(0, Math.min(1, next.hurt));
    if (typeof next.emergency === 'number') mood.emergency = Math.max(0, Math.min(1, next.emergency));
    if (typeof next.rage === 'number') mood.rage = Math.max(0, Math.min(1, next.rage));
    if (typeof next.music === 'number') mood.music = Math.max(0, Math.min(1, next.music));
  }

  function setSize(w, h) {
    composer.setSize(w, h);
    gradePass.uniforms.uResolution.value.set(w * renderer.getPixelRatio(), h * renderer.getPixelRatio());
  }

  function render(dt = 0.016) {
    const k = 1 - Math.exp(-dt * 9);
    current.hurt += (mood.hurt - current.hurt) * (mood.hurt > current.hurt ? Math.min(1, k * 2.2) : k);
    current.emergency += (mood.emergency - current.emergency) * k;
    current.rage += (mood.rage - current.rage) * k;
    const u = gradePass.uniforms;
    u.uTime.value += dt;
    // B2 音乐节拍脉冲：音乐强度越高，节拍（约 132 BPM）的对比度/色散脉冲越明显；无战斗时衰减到 0。
    beatPhase += dt * (mood.music > 0.05 ? 2.2 : 0.4);
    const beatTarget = mood.music * Math.max(0, Math.sin(beatPhase * Math.PI * 2));
    current.beat += (beatTarget - current.beat) * Math.min(1, dt * 8);
    current.music += (mood.music - current.music) * k;
    u.uHurt.value = current.hurt;
    u.uEmergency.value = current.emergency;
    u.uRage.value = current.rage;
    u.uMusic.value = current.music;
    u.uMusicBeat.value = current.beat;
    composer.render(dt);
  }

  // 低帧率降级：关闭 AO/Bloom，保留调色与色调映射
  function degrade() {
    if (aoPass) aoPass.enabled = false;
    if (bloomPass) bloomPass.enabled = false;
  }

  return {
    composer, renderPass, aoPass, bloomPass, outputPass, gradePass,
    tier, render, setSize, setMood, degrade,
  };
}
