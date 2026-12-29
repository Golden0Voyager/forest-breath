// 所有材质共用的 GLSL 片段与 uniform。
// 风与雾由同一组 uniform 驱动，声音引擎给出的阵风值直接写进这里，"听到一阵风"和"看到树冠起伏"是同一个量。
// WIND_GLSL 独立导出供静态阴影投射材质与主材质同源使用（swayOffset 峰值乘 0.55 保持静态阴影附着）。

import * as THREE from 'three';
import { WHITE_SHADOW, GROUND_SHADOW_RADIUS, SHADOW_MAP_SIZE } from './shadows.js';

export function makeShared() {
  return {
    uTime: { value: 0 },
    uWind: { value: 0.5 },
    uGust: { value: 0.3 },
    uWindDir: { value: new THREE.Vector2(0.86, 0.5) },
    uFlex: { value: 1 },
    uSunDir: { value: new THREE.Vector3(0.4, 0.6, -0.7).normalize() },
    uSunColor: { value: new THREE.Color(1, 1, 1) },
    uSkyColor: { value: new THREE.Color(0.6, 0.7, 0.7) },
    uGroundColor: { value: new THREE.Color(0.3, 0.35, 0.25) },
    uAmbient: { value: 0.8 },
    uFogColor: { value: new THREE.Color(0.8, 0.85, 0.8) },
    uFogSun: { value: new THREE.Color(1, 0.95, 0.8) },
    uFogDensity: { value: 0.02 },
    uFogFalloff: { value: 0.06 },
    uFade: { value: 1 },
    uFadeColor: { value: new THREE.Color(0.85, 0.9, 0.85) },
    uFlash: { value: 0 },
    uCanopy: { value: 0.7 },
    uZenith: { value: new THREE.Color(0.4, 0.6, 0.7) },
    uHorizon: { value: new THREE.Color(0.8, 0.9, 0.9) },
    uGroundShadow: { value: WHITE_SHADOW },
    uGroundShadowAmt: { value: 1 },
    uGroundShadowSize: { value: 2 * GROUND_SHADOW_RADIUS },
    uDappleAmt: { value: 1 },
    uShadowMap: { value: null },
    uShadowMatrix: { value: new THREE.Matrix4() },
    uShadowTexel: { value: 1 / SHADOW_MAP_SIZE },
    uShadowOn: { value: 0 },
    uShadowAmount: { value: 0.72 },
    uShadowBias: { value: 0.0015 },
    uNoiseTex: { value: null },
  };
}

// 风摆与风强度共享片段：只用风相关 uniform，可单独拼进阴影投射顶点着色器
export const WIND_GLSL = /* glsl */ `
uniform float uTime;
uniform float uWind;
uniform float uGust;
uniform float uFlex;
uniform vec2 uWindDir;

float hash12(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

float windStrength() {
  return (0.3 + 0.7 * uWind) * (0.22 + 0.9 * uGust);
}

// 树干与枝叶共用的悬臂弯曲位移（高度平方剖面）；峰值系数 0.55 使静态烘焙树影在风摆下不脱节
vec3 swayOffset(vec3 base, float y, float treeH) {
  float h = clamp((y - base.y) / max(treeH, 0.1), 0.0, 1.3);
  float amp = h * h;
  float phase = hash12(base.xz * 0.61 + 1.7) * 6.2832;
  float osc = 0.65 + 0.35 * sin(uTime * 0.9 + phase + y * 0.1) + 0.18 * sin(uTime * 2.3 + phase * 1.7);
  float treeFlex = 0.55 + 0.45 * hash12(base.xz * 0.37 + 3.1);
  vec2 dir = uWindDir + 0.3 * vec2(sin(uTime * 0.37 + phase), cos(uTime * 0.29 + phase));
  float k = amp * osc * windStrength() * treeFlex * uFlex * 0.55;
  return vec3(dir.x * k, -0.06 * k, dir.y * k);
}
`;

export const COMMON = /* glsl */ `
${WIND_GLSL}
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSkyColor;
uniform vec3 uGroundColor;
uniform float uAmbient;
uniform vec3 uFogColor;
uniform vec3 uFogSun;
uniform float uFogDensity;
uniform float uFogFalloff;
uniform float uFade;
uniform vec3 uFadeColor;
uniform float uFlash;
uniform float uCanopy;
uniform vec3 uZenith;
uniform vec3 uHorizon;
uniform sampler2D uGroundShadow;
uniform float uGroundShadowAmt;
uniform float uGroundShadowSize;
uniform float uDappleAmt;
uniform sampler2DShadow uShadowMap;
uniform mat4 uShadowMatrix;
uniform float uShadowTexel;
uniform float uShadowOn;
uniform float uShadowAmount;
uniform float uShadowBias;
uniform sampler2D uNoiseTex;

vec2 hash22(vec2 p) {
  vec3 p3 = fract(vec3(p.xyx) * vec3(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

float vnoise(vec2 p) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1.0, 0.0)), u.x),
             mix(hash12(i + vec2(0.0, 1.0)), hash12(i + vec2(1.0, 1.0)), u.x), u.y);
}
float fbm(vec2 p) {
  float a = 0.5;
  float s = 0.0;
  for (int i = 0; i < 4; i++) {
    s += a * vnoise(p);
    p = p * 2.03 + vec2(17.3, 9.1);
    a *= 0.5;
  }
  return s;
}

vec3 fogTint(vec3 dir) {
  float s = max(dot(dir, uSunDir), 0.0);
  float s2 = s * s;
  float sunAmt = s2 * s2 * s;
  return mix(uFogColor, uFogSun, sunAmt) + vec3(0.55, 0.6, 0.7) * uFlash;
}

// 指数高度雾（解析积分），朝太阳方向染上暖色；uFade 用于场景切换时的"薄雾"
vec3 applyFog(vec3 col, vec3 worldPos) {
  vec3 v = worldPos - cameraPosition;
  float d = length(v);
  vec3 dir = v / max(d, 1e-4);
  float dy = worldPos.y - cameraPosition.y;
  float k = uFogFalloff;
  float t = abs(dy) > 1e-3 ? (1.0 - exp(-k * dy)) / (k * dy) : 1.0;
  float tau = uFogDensity * d * exp(-k * max(cameraPosition.y, 0.0)) * t;
  float f = 1.0 - exp(-tau);
  return mix(mix(col, fogTint(dir), f), uFadeColor, uFade);
}

vec3 hemi(vec3 n) {
  return mix(uGroundColor, uSkyColor, n.y * 0.5 + 0.5) * uAmbient;
}

// 林下斑驳的光斑：两次缓存噪声纹理读取替代逐像素 fbm 循环，随风缓慢游移
float dapple(vec2 p) {
  vec2 dp = p * 0.035 + uWindDir * (uTime * 0.0025 + uGust * 0.008);
  float spots = texture2D(uNoiseTex, dp).r;
  float fine = texture2D(uNoiseTex, p * 0.11 + uWindDir * (uTime * 0.006) + vec2(0.37, 0.71)).g;
  float light = smoothstep(0.46, 0.64, spots * 0.7 + fine * 0.3);
  return mix(1.0, 0.3 + 1.15 * light, uCanopy);
}

float groundShadowAt(vec2 p) {
  vec2 uv = p / uGroundShadowSize + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  return texture2D(uGroundShadow, uv).r;
}

// 地面与草看到的太阳可见度：烘焙树影与风动光斑按档位组合
float sunVis(vec2 p) {
  return mix(1.0, groundShadowAt(p), uGroundShadowAmt) * mix(1.0, dapple(p), uDappleAmt);
}

// 雨点涟漪：仅在雨天材质通过 uRain > 0.01 分支调用
float ripple(vec2 p, float t) {
  vec2 cell = floor(p);
  vec2 f = fract(p);
  float acc = 0.0;
  for (int j = -1; j <= 1; j++) {
    for (int i = -1; i <= 1; i++) {
      vec2 o = vec2(float(i), float(j));
      vec2 h = hash22(cell + o);
      float ph = t * (0.7 + 0.6 * h.x) + h.y * 7.0;
      float life = fract(ph);
      vec2 c = o + 0.15 + 0.7 * hash22(cell + o + floor(ph) * 1.37);
      float d = length(f - c);
      float r = life * 0.42;
      acc += smoothstep(0.045, 0.0, abs(d - r)) * (1.0 - life) * (1.0 - life);
    }
  }
  return acc;
}

// 静态太阳阴影：硬件 PCF（sampler2DShadow + LinearFilter），4 个固定偏移点 = 16 个硬件过滤比较样本。
// uShadowMap 在任何时刻绑定都是带 LessEqualCompare 的深度纹理（非激活时为常驻预清深度 1.0 的回退深度图）。
float sunShadow(vec3 worldPos) {
  if (uShadowOn < 0.5) return 1.0;
  vec4 sc4 = uShadowMatrix * vec4(worldPos, 1.0);
  vec3 sc = sc4.xyz / sc4.w;
  if (sc.x < 0.002 || sc.x > 0.998 || sc.y < 0.002 || sc.y > 0.998 || sc.z > 1.0) return 1.0;
  float refZ = sc.z - uShadowBias;
  float r = uShadowTexel * 2.2;
  float lit = texture(uShadowMap, vec3(sc.xy + vec2(-0.65, -0.55) * r, refZ)) +
              texture(uShadowMap, vec3(sc.xy + vec2( 0.68, -0.45) * r, refZ)) +
              texture(uShadowMap, vec3(sc.xy + vec2(-0.45,  0.68) * r, refZ)) +
              texture(uShadowMap, vec3(sc.xy + vec2( 0.55,  0.65) * r, refZ));
  return mix(1.0 - uShadowAmount, 1.0, lit * 0.25);
}

float creekX(float z) {
  return 3.0 * sin((z + 10.0) * 0.16);
}
`;

export const OUTPUT = /* glsl */ `
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
`;
