// 轻量后处理管线：非 MSAA HalfFloat 主目标 + 1/4 分辨率起步双线性泛光 + 精确 ACES/sRGB 合成 + FXAA。
// 替代旧 MSAA4 HalfFloat + alphaToCoverage + UnrealBloomPass + OutputPass，降低 Retina 2560×1440 带宽与显存占用。
// ACES 公式逐项复制自 Three r188 tonemapping_pars_fragment.glsl.js，保证与直渲回退路径（renderer.toneMapping = ACESFilmic）亮度一致。

import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { FXAAShader } from 'three/addons/shaders/FXAAShader.js';

export const ACES_GLSL_SNIPPET = /* glsl */ `
vec3 rrtAndOdtFitLocal(vec3 v) {
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

vec3 acesFilmicExact(vec3 color, float exposure) {
  const mat3 ACESInputMat = mat3(
    vec3(0.59719, 0.07600, 0.02840),
    vec3(0.35458, 0.90834, 0.13383),
    vec3(0.04823, 0.01566, 0.83777)
  );
  const mat3 ACESOutputMat = mat3(
    vec3( 1.60475, -0.10208, -0.00327),
    vec3(-0.53108,  1.10813, -0.07276),
    vec3(-0.07367, -0.00605,  1.07602)
  );
  color *= exposure / 0.6;
  color = ACESInputMat * color;
  color = rrtAndOdtFitLocal(color);
  color = ACESOutputMat * color;
  return clamp(color, vec3(0.0), vec3(1.0));
}

vec3 linearToSrgbExact(vec3 c) {
  c = clamp(c, vec3(0.0), vec3(1.0));
  vec3 lo = c * 12.92;
  vec3 hi = 1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055;
  return mix(lo, hi, step(vec3(0.0031308), c));
}
`;

// 纯 JS 参考版（供 Node 单测与 Three 公式交叉验证）
export function acesFilmicJS(rgb, exposure) {
  const mulCols = (c0, c1, c2, v) => [
    c0[0] * v[0] + c1[0] * v[1] + c2[0] * v[2],
    c0[1] * v[0] + c1[1] * v[1] + c2[1] * v[2],
    c0[2] * v[0] + c1[2] * v[1] + c2[2] * v[2],
  ];
  const k = exposure / 0.6;
  const s = [rgb[0] * k, rgb[1] * k, rgb[2] * k];
  const v1 = mulCols(
    [0.59719, 0.076, 0.0284],
    [0.35458, 0.90834, 0.13383],
    [0.04823, 0.01566, 0.83777],
    s,
  );
  const fit = v1.map((x) => (x * (x + 0.0245786) - 0.000090537) / (x * (0.983729 * x + 0.432951) + 0.238081));
  const out = mulCols(
    [1.60475, -0.10208, -0.00327],
    [-0.53108, 1.10813, -0.07276],
    [-0.07367, -0.00605, 1.07602],
    fit,
  );
  return out.map((x) => Math.min(1, Math.max(0, x)));
}

const FS_VERT = /* glsl */ `
varying vec2 vUv;
void main() {
  vUv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const PREFILTER_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uThreshold;
varying vec2 vUv;

vec3 softThreshold(vec3 c) {
  float br = max(c.r, max(c.g, c.b));
  float knee = 0.12;
  float soft = clamp(br - uThreshold + knee, 0.0, 2.0 * knee);
  soft = (soft * soft) / (4.0 * knee + 1e-4);
  float contrib = max(soft, br - uThreshold) / max(br, 1e-4);
  return c * max(contrib, 0.0);
}

void main() {
  vec2 o = uTexel * 1.5;
  vec3 c0 = softThreshold(texture2D(tInput, vUv + vec2(-o.x, -o.y)).rgb);
  vec3 c1 = softThreshold(texture2D(tInput, vUv + vec2( o.x, -o.y)).rgb);
  vec3 c2 = softThreshold(texture2D(tInput, vUv + vec2(-o.x,  o.y)).rgb);
  vec3 c3 = softThreshold(texture2D(tInput, vUv + vec2( o.x,  o.y)).rgb);
  gl_FragColor = vec4((c0 + c1 + c2 + c3) * 0.25, 1.0);
}
`;

const DOWN_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
varying vec2 vUv;
void main() {
  vec2 o = uTexel * 1.0;
  vec3 a = texture2D(tInput, vUv + vec2(-o.x, -o.y)).rgb;
  vec3 b = texture2D(tInput, vUv + vec2( o.x, -o.y)).rgb;
  vec3 c = texture2D(tInput, vUv + vec2(-o.x,  o.y)).rgb;
  vec3 d = texture2D(tInput, vUv + vec2( o.x,  o.y)).rgb;
  gl_FragColor = vec4((a + b + c + d) * 0.25, 1.0);
}
`;

const UP_FRAG = /* glsl */ `
uniform sampler2D tInput;
uniform vec2 uTexel;
uniform float uWeight;
varying vec2 vUv;
void main() {
  vec2 o = uTexel * 1.2;
  // 9 点 tent 核（四角 1、边中 2、中心 4 归一化为 16）
  vec3 acc = texture2D(tInput, vUv).rgb * 4.0;
  acc += texture2D(tInput, vUv + vec2(-o.x, 0.0)).rgb * 2.0;
  acc += texture2D(tInput, vUv + vec2( o.x, 0.0)).rgb * 2.0;
  acc += texture2D(tInput, vUv + vec2(0.0, -o.y)).rgb * 2.0;
  acc += texture2D(tInput, vUv + vec2(0.0,  o.y)).rgb * 2.0;
  acc += texture2D(tInput, vUv + vec2(-o.x, -o.y)).rgb;
  acc += texture2D(tInput, vUv + vec2( o.x, -o.y)).rgb;
  acc += texture2D(tInput, vUv + vec2(-o.x,  o.y)).rgb;
  acc += texture2D(tInput, vUv + vec2( o.x,  o.y)).rgb;
  gl_FragColor = vec4(acc * (1.0 / 16.0) * uWeight, 1.0);
}
`;

class LightBloomPass extends Pass {
  constructor() {
    super();
    this.needsSwap = false;
    this.threshold = 0.85;
    const rtOpts = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, depthBuffer: false, stencilBuffer: false, generateMipmaps: false };
    this.mipRTs = [0, 1, 2, 3].map(() => {
      const rt = new THREE.WebGLRenderTarget(4, 4, rtOpts);
      rt.texture.colorSpace = THREE.NoColorSpace;
      return rt;
    });

    this.prefilterMat = new THREE.ShaderMaterial({
      uniforms: { tInput: { value: null }, uTexel: { value: new THREE.Vector2() }, uThreshold: { value: this.threshold } },
      vertexShader: FS_VERT,
      fragmentShader: PREFILTER_FRAG,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    });
    this.downMat = new THREE.ShaderMaterial({
      uniforms: { tInput: { value: null }, uTexel: { value: new THREE.Vector2() } },
      vertexShader: FS_VERT,
      fragmentShader: DOWN_FRAG,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    });
    this.upMat = new THREE.ShaderMaterial({
      uniforms: { tInput: { value: null }, uTexel: { value: new THREE.Vector2() }, uWeight: { value: 0.62 } },
      vertexShader: FS_VERT,
      fragmentShader: UP_FRAG,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    });
    this.fsQuad = new FullScreenQuad(this.prefilterMat);
    this.bloomTexture = this.mipRTs[0].texture;
  }

  get bloomRT() {
    return this.mipRTs[0];
  }

  setSize(width, height) {
    // EffectComposer.setSize 传入的是实际像素宽高；内部从 1/4 分辨率起步
    let w = Math.max(1, Math.floor(width / 4));
    let h = Math.max(1, Math.floor(height / 4));
    for (const rt of this.mipRTs) {
      rt.setSize(Math.max(1, w), Math.max(1, h));
      w = Math.max(1, Math.floor(w / 2));
      h = Math.max(1, Math.floor(h / 2));
    }
  }

  render(renderer, writeBuffer, readBuffer) {
    const prevTarget = renderer.getRenderTarget();
    const prevAutoClear = renderer.autoClear;
    renderer.autoClear = false;
    try {
      // 1) 预滤波覆盖写 mip0（NoBlending 全屏覆盖，不依赖清屏）
      this.prefilterMat.uniforms.tInput.value = readBuffer.texture;
      this.prefilterMat.uniforms.uTexel.value.set(1 / readBuffer.width, 1 / readBuffer.height);
      this.prefilterMat.uniforms.uThreshold.value = this.threshold;
      this.fsQuad.material = this.prefilterMat;
      renderer.setRenderTarget(this.mipRTs[0]);
      this.fsQuad.render(renderer);

      // 2) 依次下采样覆盖写 mip1..mip3（覆盖后各级均为当前帧新鲜数据）
      this.fsQuad.material = this.downMat;
      for (let i = 1; i < this.mipRTs.length; i++) {
        const src = this.mipRTs[i - 1];
        this.downMat.uniforms.tInput.value = src.texture;
        this.downMat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        renderer.setRenderTarget(this.mipRTs[i]);
        this.fsQuad.render(renderer);
      }

      // 3) 从最小级逐级向上做加法 tent 叠加（target 已在步骤 2 被当前帧覆盖写过，绝无跨帧累积）
      this.fsQuad.material = this.upMat;
      for (let i = this.mipRTs.length - 1; i >= 1; i--) {
        const src = this.mipRTs[i];
        this.upMat.uniforms.tInput.value = src.texture;
        this.upMat.uniforms.uTexel.value.set(1 / src.width, 1 / src.height);
        renderer.setRenderTarget(this.mipRTs[i - 1]);
        this.fsQuad.render(renderer);
      }
      this.bloomTexture = this.mipRTs[0].texture;
    } finally {
      renderer.setRenderTarget(prevTarget);
      renderer.autoClear = prevAutoClear;
    }
  }

  dispose() {
    for (const rt of this.mipRTs) rt.dispose();
    this.prefilterMat.dispose();
    this.downMat.dispose();
    this.upMat.dispose();
    this.fsQuad.dispose();
  }
}

class CompositePass extends Pass {
  constructor() {
    super();
    this.needsSwap = true;
    this.bloomTextureSource = null;
    this.uniforms = {
      tScene: { value: null },
      tBloom: { value: null },
      uBloomStrength: { value: 0.3 },
      uExposure: { value: 1 },
    };
    this.mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: FS_VERT,
      fragmentShader: /* glsl */ `
        uniform sampler2D tScene;
        uniform sampler2D tBloom;
        uniform float uBloomStrength;
        uniform float uExposure;
        varying vec2 vUv;
        ${ACES_GLSL_SNIPPET}
        void main() {
          vec3 sceneCol = texture2D(tScene, vUv).rgb;
          vec3 bloom = texture2D(tBloom, vUv).rgb;
          vec3 ldr = acesFilmicExact(sceneCol + bloom * uBloomStrength, uExposure);
          gl_FragColor = vec4(linearToSrgbExact(ldr), 1.0);
        }
      `,
      depthTest: false,
      depthWrite: false,
      blending: THREE.NoBlending,
      toneMapped: false,
    });
    this.fsQuad = new FullScreenQuad(this.mat);
  }

  render(renderer, writeBuffer, readBuffer) {
    this.uniforms.tScene.value = readBuffer.texture;
    if (this.bloomTextureSource) this.uniforms.tBloom.value = this.bloomTextureSource.bloomTexture;
    renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer);
    this.fsQuad.render(renderer);
  }

  dispose() {
    this.mat.dispose();
    this.fsQuad.dispose();
  }
}

export function createForestComposer(renderer, scene, camera, width, height) {
  const rt = new THREE.WebGLRenderTarget(width, height, {
    type: THREE.HalfFloatType,
    format: THREE.RGBAFormat,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples: 0,
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  const composer = new EffectComposer(renderer, rt);

  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new LightBloomPass();
  const compositePass = new CompositePass();
  compositePass.bloomTextureSource = bloomPass;
  const fxaaPass = new ShaderPass(FXAAShader);
  fxaaPass.material.toneMapped = false;

  // 重写 setSize 使 FXAA 的 resolution 始终与实际像素宽高同步
  const baseSetSize = fxaaPass.setSize.bind(fxaaPass);
  fxaaPass.setSize = (w, h) => {
    baseSetSize(w, h);
    fxaaPass.uniforms.resolution.value.set(1 / Math.max(1, w), 1 / Math.max(1, h));
  };

  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(compositePass);
  composer.addPass(fxaaPass);

  const pr = renderer.getPixelRatio();
  composer.setPixelRatio(pr);
  composer.setSize(width, height);
  fxaaPass.uniforms.resolution.value.set(1 / (width * pr), 1 / (height * pr));

  return { composer, bloomPass, compositePass, fxaaPass };
}

export function disposeForestComposer(bundle) {
  if (!bundle) return;
  try {
    bundle.bloomPass?.dispose?.();
  } catch {
    /* 清理失败不阻断其余资源释放 */
  }
  try {
    bundle.compositePass?.dispose?.();
  } catch {
    /* 同上 */
  }
  try {
    bundle.fxaaPass?.dispose?.();
  } catch {
    /* 同上 */
  }
  try {
    bundle.composer?.dispose?.();
  } catch {
    /* 同上 */
  }
}
