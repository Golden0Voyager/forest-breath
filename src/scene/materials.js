// 全部材质（自定义着色器）。光照、雾与风都在这里统一处理。
// 关键约定：
// - LEAF_FRAG 被 LEAF_VERT / CLUSTER_VERT / FALL_VERT 共用，9 个 varyings 严格一致；
// - 叶片/簇卡纹理为 NoColorSpace 数据纹理：R,G 局部法线 xy、B 明暗/簇内 AO、A 覆盖率 alpha；
// - 主叶片/簇卡与阴影投射顶点着色器共用 leafWorldPos / clusterWorldPos，保证静态阴影烘焙瞬间几何姿态一致；
// - 阴影投射写硬件深度缓冲（depthTexture），颜色附件恒写 vec4(1.0)。

import * as THREE from 'three';
import { COMMON, OUTPUT, WIND_GLSL } from './glsl.js';

const V = (value) => ({ value });
const col = (hex) => new THREE.Color(hex);

// 叶片形变（含地面落叶 flex<0.005 零风摆分支）：主 LEAF_VERT 与 SHADOW_LEAF_VERT 共用
const LEAF_DEFORM_GLSL = /* glsl */ `
attribute vec3 aCenter;
attribute vec3 aNormal;
attribute vec3 aAxis;
attribute vec4 aParams;
attribute vec4 aTree;
uniform float uAspect;

vec3 leafWorldPos(vec3 localPos, vec3 localNormal, out vec3 outNormal, out mat3 basis) {
  float size = aParams.x;
  float ph = aParams.y;
  float flex = aParams.w;
  vec3 n = normalize(aNormal);
  vec3 b = normalize(aAxis - n * dot(n, aAxis) + vec3(1e-4));
  vec3 t = cross(b, n);
  vec3 t1;
  vec3 b2;
  vec3 n2;
  vec3 world;
  if (flex < 0.005) {
    // 地面落叶：平躺不随风摆动，省去全部风摆三角函数与 swayOffset
    t1 = t;
    b2 = b;
    n2 = n;
    world = aCenter + t * (localPos.x * size) + b * (localPos.y * size * uAspect);
  } else {
    float strength = windStrength() * flex;
    float a1 = (sin(uTime * (4.2 + 2.2 * ph) + ph * 40.0) * 0.62 + sin(uTime * 11.3 + ph * 17.0) * 0.24) * strength;
    float a2 = sin(uTime * (2.1 + ph) + ph * 23.0) * 0.42 * strength;
    vec3 tA = t * cos(a1) + n * sin(a1);
    vec3 n1 = -t * sin(a1) + n * cos(a1);
    b2 = b * cos(a2) + n1 * sin(a2);
    n2 = -b * sin(a2) + n1 * cos(a2);
    t1 = tA;
    world = aCenter + t1 * (localPos.x * size) + b2 * (localPos.y * size * uAspect) + n2 * (localPos.z * size);
    world += swayOffset(aTree.xyz, aCenter.y, aTree.w);
    world += vec3(sin(uTime * 6.1 + ph * 31.0), cos(uTime * 4.7 + ph * 13.0), sin(uTime * 5.3 + ph * 7.0)) * 0.016 * strength;
  }
  basis = mat3(t1, b2, n2);
  outNormal = normalize(t1 * localNormal.x + b2 * localNormal.y + n2 * localNormal.z);
  return world;
}
`;

// 叶簇喷雾卡形变：主 CLUSTER_VERT 与 SHADOW_CLUSTER_VERT 共用
const CLUSTER_DEFORM_GLSL = /* glsl */ `
attribute vec3 aCenter;
attribute vec3 aNormal;
attribute vec3 aAxis;
attribute vec4 aParams;
attribute vec4 aTree;

vec3 clusterWorldPos(vec3 localPos, vec3 localNormal, out vec3 outNormal, out mat3 basis) {
  float size = aParams.x;
  float aspect = aParams.y;
  float ph = aParams.z;
  vec3 n = normalize(aNormal);
  vec3 b = normalize(aAxis - n * dot(n, aAxis) + vec3(1e-4));
  vec3 t = cross(b, n);
  float gust = windStrength();
  float a1 = (sin(uTime * (1.6 + ph) + ph * 30.0) * 0.085 + sin(uTime * 4.6 + ph * 47.0) * 0.025) * gust;
  vec3 t1 = t * cos(a1) + n * sin(a1);
  vec3 n2 = n * cos(a1) - t * sin(a1);
  vec3 b2 = normalize(b + t1 * (sin(uTime * 1.3 + ph * 19.0) * 0.055 + sin(uTime * 3.8 + ph * 29.0) * 0.018) * gust);
  vec3 world = aCenter + t1 * (localPos.x * size) + b2 * (localPos.y * size * aspect) + n2 * (localPos.z * size);
  world += swayOffset(aTree.xyz, aCenter.y, aTree.w);
  basis = mat3(t1, b2, n2);
  outNormal = normalize(t1 * localNormal.x + b2 * localNormal.y + n2 * localNormal.z);
  return world;
}
`;

const LEAF_COVERAGE_GLSL = /* glsl */ `
float leafCoverage(float a) {
  float w = max(fwidth(a), 1e-4);
  return smoothstep(uAlphaTest - w, uAlphaTest + w, a);
}
`;

const LEAF_VARYINGS = /* glsl */ `
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec3 vT;
varying vec3 vB;
varying float vAO;
varying float vTrans;
varying float vShadowRecv;
`;

const LEAF_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uLeaf;
uniform float uAlphaTest;
uniform float uMipAlphaBoost;
uniform float uTexSize;
uniform float uNormalStrength;
uniform float uSheen;
uniform float uWet;
${LEAF_COVERAGE_GLSL}
${LEAF_VARYINGS}
void main() {
  vec4 tex = texture2D(uLeaf, vUv);
  // 远处 mipmap 覆盖率补偿：所有导数计算都放在 discard 之前
  vec2 dx = dFdx(vUv * uTexSize);
  vec2 dy = dFdy(vUv * uTexSize);
  float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  float a = tex.a * (1.0 + min(lod, 6.0) * uMipAlphaBoost);
  float coverage = leafCoverage(a);
  if (coverage < 0.01) discard;

  vec3 V = normalize(cameraPosition - vWorld);
  vec3 Ng = normalize(vNormal);
  float faceSign = dot(Ng, V) < 0.0 ? -1.0 : 1.0;
  vec3 N0 = Ng * faceSign;
  // 切向量不随 N0 翻转改变（dot 同号相消），法线与 xy 同时乘 faceSign 保证背面法线为正面法线精确反向
  vec3 T = normalize(vT - N0 * dot(vT, N0));
  vec3 B = normalize(vB - N0 * dot(vB, N0) - T * dot(vB, T));
  vec2 txy = (tex.rg * 2.0 - 1.0) * uNormalStrength * faceSign;
  vec3 N = normalize(T * txy.x + B * txy.y + N0 * sqrt(max(0.05, 1.0 - min(0.98, dot(txy, txy)))));

  float ndl = dot(N, uSunDir);
  float wrap = ndl * 0.5 + 0.5;
  float bd = max(dot(-V, uSunDir), 0.0);
  float back = bd * bd * bd;
  float trans = (max(-ndl, 0.0) * 0.48 + back * 1.05) * vTrans;
  float ao = mix(0.5, 1.0, vAO);
  float sh = vShadowRecv > 0.5 ? sunShadow(vWorld + N * 0.1) : 1.0;

  vec3 base = vColor * tex.b;
  base *= 1.0 - 0.18 * uWet * uWet;
  vec3 lit = base * (hemi(N) * ao + uSunColor * (max(ndl, 0.0) * 0.58 + wrap * 0.42) * mix(0.76, 1.0, vAO) * sh);
  lit += base * uSunColor * trans * vec3(1.05, 1.12, 0.82) * 0.72 * ao * mix(0.5, 1.0, sh);
  float hd = max(dot(N, normalize(uSunDir + V)), 0.0);
  float h2 = hd * hd;
  float h4 = h2 * h2;
  float h8 = h4 * h4;
  float spec = h8 * h4 * h4;
  lit += uSunColor * spec * uSheen * (0.35 + uWet * 1.1) * 0.32 * ao * sh;
  lit = applyFog(lit, vWorld);
  gl_FragColor = vec4(lit, coverage);
  ${OUTPUT}
}`;

const LEAF_VERT = /* glsl */ `
${COMMON}
${LEAF_DEFORM_GLSL}
attribute vec3 aColor;
${LEAF_VARYINGS}
void main() {
  vec3 vn;
  mat3 basis;
  vec3 world = leafWorldPos(position, normal, vn, basis);
  vUv = uv;
  vColor = aColor;
  vWorld = world;
  vNormal = vn;
  vT = basis[0];
  vB = basis[1];
  vAO = aParams.z;
  vTrans = step(0.01, aParams.w);
  vShadowRecv = step(0.01, aParams.w);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const CLUSTER_VERT = /* glsl */ `
${COMMON}
${CLUSTER_DEFORM_GLSL}
attribute vec3 aColor;
uniform vec4 uUvRect;
${LEAF_VARYINGS}
void main() {
  vec3 vn;
  mat3 basis;
  vec3 world = clusterWorldPos(position, normal, vn, basis);
  vUv = uUvRect.xy + uv * uUvRect.zw;
  vColor = aColor;
  vWorld = world;
  vNormal = vn;
  vT = basis[0];
  vB = basis[1];
  vAO = aParams.w;
  vTrans = 1.0;
  vShadowRecv = 1.0;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const FALL_VERT = /* glsl */ `
${COMMON}
attribute vec4 aSeed;
attribute vec4 aBurst;
attribute vec3 aColor;
uniform float uFallTop;
uniform float uFallRange;
uniform float uFallSpeed;
uniform float uFallRadius;
uniform float uFallActive;
uniform float uFallCount;
uniform float uFallSize;
uniform float uFallBamboo;
uniform float uAspect;
${LEAF_VARYINGS}
void main() {
  float speed = uFallSpeed * (0.7 + 0.6 * aSeed.w);
  if (uFallBamboo > 0.5) speed *= 0.78;
  vec3 center;
  float visible = 1.0;
  float spin;
  if (aBurst.w < 0.0) {
    float cyc = uTime * speed + aSeed.z * 37.0;
    float life = fract(cyc / uFallRange);
    vec2 xz = vec2(aSeed.x, aSeed.y) * 2.0 - 1.0;
    if (uFallBamboo > 0.5) {
      float drift = life * uFallRange * (0.08 + 0.35 * uGust) * (0.3 + 0.7 * uWind);
      float swayA = sin(cyc * 0.55 + aSeed.x * 20.0) * 0.55 + sin(cyc * 1.35 + aSeed.z * 9.0) * 0.14;
      float swayB = sin(cyc * 0.37 + aSeed.y * 17.0) * 0.25;
      spin = aSeed.z * 6.2832 + sin(cyc * 0.42 + aSeed.x * 11.0) * 0.4;
      vec2 forward = normalize(uWindDir + vec2(1e-4));
      vec2 side = vec2(-forward.y, forward.x);
      vec2 move = forward * (drift + swayB) + side * swayA;
      center = vec3(xz.x * uFallRadius + move.x, uFallTop - life * uFallRange, xz.y * uFallRadius + move.y);
    } else {
      float swayA = sin(cyc * 0.9 + aSeed.x * 20.0) * 0.7 + sin(cyc * 2.3 + aSeed.z * 9.0) * 0.25;
      float drift = life * uFallRange * (0.1 + 0.55 * uGust) * (0.3 + 0.7 * uWind);
      center = vec3(
        xz.x * uFallRadius + uWindDir.x * drift + swayA * uWindDir.y * 0.6,
        uFallTop - life * uFallRange,
        xz.y * uFallRadius + uWindDir.y * drift - swayA * uWindDir.x * 0.6);
      spin = cyc * 1.7 + aSeed.z * 6.2832;
    }
    visible = step(fract(aSeed.z * 91.7), uFallActive) * step(float(gl_InstanceID), uFallCount - 0.5);
  } else {
    float tau = uTime - aBurst.w;
    float fall = speed * 1.9 * tau;
    float ang = aSeed.x * 6.2832;
    float rad = (0.3 + aSeed.y * 1.7) * (0.4 + min(tau, 3.0) * 0.5);
    float swayA = sin(tau * (uFallBamboo > 0.5 ? 1.2 : 2.2) + aSeed.z * 20.0) * (uFallBamboo > 0.5 ? 0.22 : 0.35);
    center = aBurst.xyz + vec3(
      cos(ang) * rad + uWindDir.x * tau * 0.5 * windStrength() + swayA,
      -fall,
      sin(ang) * rad + uWindDir.y * tau * 0.5 * windStrength());
    visible = step(0.0, tau) * step(0.15, center.y);
    spin = uFallBamboo > 0.5 ? aSeed.z * 6.2832 + tau * (0.45 + 0.65 * aSeed.w) : tau * (2.0 + 3.0 * aSeed.w) + aSeed.z * 6.2832;
  }
  vec3 n;
  if (uFallBamboo > 0.5) {
    n = normalize(vec3(sin(spin) * 0.42, 1.0, cos(spin) * 0.42));
  } else {
    n = normalize(vec3(sin(spin), 0.4 * cos(spin * 0.7), cos(spin)));
  }
  vec3 b = normalize(cross(n, vec3(0.3, 1.0, 0.2)) + vec3(1e-4));
  vec3 t = cross(b, n);
  if (uFallBamboo > 0.5) {
    float age = aBurst.w < 0.0 ? uTime * speed : max(uTime - aBurst.w, 0.0);
    float phase = age * (0.9 + 0.35 * aSeed.w) + aSeed.z * 6.2832;
    float roll = sin(phase) * 0.9 + sin(phase * 0.43 + aSeed.x * 11.0) * 0.35;
    float flip = pow(0.5 + 0.5 * sin(age * 0.72 + aSeed.y * 17.0), 8.0);
    roll += flip * (aSeed.x < 0.5 ? -1.15 : 1.15);
    float pitch = sin(age * 0.84 + aSeed.y * 13.0) * 0.22;
    vec3 rolledT = t * cos(roll) - n * sin(roll);
    vec3 rolledN = n * cos(roll) + t * sin(roll);
    vec3 pitchedB = b * cos(pitch) + rolledN * sin(pitch);
    n = rolledN * cos(pitch) - b * sin(pitch);
    b = pitchedB;
    t = rolledT;
  }
  vec3 world = center + (t * position.x + b * position.y * uAspect + n * position.z) * uFallSize;
  if (uFallBamboo < 0.5) world = center + (world - center) * smoothstep(0.7, 1.9, length(center - cameraPosition));
  if (visible < 0.5) world = vec3(0.0, -1000.0, 0.0);
  vUv = uv;
  vColor = aColor;
  vWorld = world;
  vNormal = normalize(t * normal.x + b * normal.y + n * normal.z);
  vT = t;
  vB = b;
  vAO = 0.85;
  vTrans = 0.6;
  vShadowRecv = 0.0;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const TRUNK_VARYINGS = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec2 vBarkUv;
varying vec2 vFlow;
varying float vRadius;
varying float vCulm;
varying float vRootH;
varying float vSeed;
`;

const TRUNK_VERT = /* glsl */ `
${COMMON}
attribute vec4 aTree;
attribute vec4 aBark;
attribute float aBarkRep;
attribute vec2 aFlow;
uniform float uBarkType;
uniform float uBarkTileW;
uniform float uBarkTileH;
${TRUNK_VARYINGS}
void main() {
  vec3 wp = position + swayOffset(aTree.xyz, position.y, aTree.w);
  float seed = aBark.x;
  // 管级固定整数环周重复（CPU 按基准半径 r0 算一次存 aBarkRep），任意环间插值均保证接缝 u 差为整数
  float reps = aBarkRep;
  // 竹节位于纹理固定高度相位，竖向不加 seed 偏移以便侧枝按弧长精确对齐竹节
  float vy = uv.y / uBarkTileH + (uBarkType < 0.5 ? 0.0 : seed * 3.1);
  vBarkUv = vec2(uv.x * reps + seed * 0.37, vy);
  vUv = uv;
  vFlow = aFlow;
  vSeed = seed;
  vRadius = aBark.z;
  vCulm = aBark.w;
  vRootH = position.y - aTree.y;
  vNormal = normalize(normal);
  vWorld = wp;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wp, 1.0);
}`;

const TRUNK_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uBarkTex;
uniform sampler2D uBarkTwigTex;
uniform float uBarkTileW;
uniform float uBarkTileH;
uniform float uBarkNormalStr;
uniform vec3 uMossColor;
uniform float uBarkType;
uniform vec3 uBarkA;
uniform vec3 uBarkB;
uniform vec3 uBarkC;
uniform float uWet;
${TRUNK_VARYINGS}

// 由切线空间法线 (nx, ny) 在表面法线 N 上重建世界空间凹凸法线（cotangent frame 沿 vBarkUv 方向）
vec3 barkBumpNormal(vec3 worldPos, vec3 nWorld, vec2 uv, vec2 nxy, float strength) {
  vec3 N = normalize(nWorld);
  vec3 q0 = dFdx(worldPos);
  vec3 q1 = dFdy(worldPos);
  vec2 st0 = dFdx(uv);
  vec2 st1 = dFdy(uv);
  vec3 q1perp = cross(q1, N);
  vec3 q0perp = cross(N, q0);
  vec3 T = q1perp * st0.x + q0perp * st1.x;
  vec3 B = q1perp * st0.y + q0perp * st1.y;
  if (dot(T, T) < 1e-12) return N;
  float hand = dot(cross(N, T), B) < 0.0 ? -1.0 : 1.0;
  vec3 Tn = normalize(T - N * dot(T, N));
  vec3 Bn = cross(N, Tn) * hand;
  return normalize(Tn * (nxy.x * strength) + Bn * (nxy.y * strength) + N);
}

void main() {
  vec3 N0 = normalize(vNormal);
  vec4 bt = (uBarkType < 0.5 && vCulm < 0.5) ? texture2D(uBarkTwigTex, vBarkUv) : texture2D(uBarkTex, vBarkUv);
  vec2 nxy = bt.rg * 2.0 - 1.0;
  vec3 bump = barkBumpNormal(vWorld, N0, vBarkUv, nxy, uBarkNormalStr);

  float tone = bt.b;
  vec3 base = tone < 0.5 ? mix(uBarkA, uBarkB, tone * 2.0) : mix(uBarkB, uBarkC, (tone - 0.5) * 2.0);

  float mossW = 0.0;
  if (uBarkType > 0.5 && uBarkType < 1.5) {
    // 松：湿润雨水环境下树皮鳞片间附生薄苔（竹 0 与桦非基部保持无苔藓）
    float mossN = texture2D(uNoiseTex, vBarkUv * vec2(0.48, 0.3)).r;
    mossW = smoothstep(0.6, 0.78, mossN + 0.14 * N0.y + 0.12 * (1.0 - smoothstep(0.0, 4.5, vRootH)));
  } else if (uBarkType > 1.5 && uBarkType < 2.5) {
    // 枫：沟纹基础上有少量湿润苔斑
    float mossN = texture2D(uNoiseTex, vBarkUv * vec2(0.45, 0.22)).r;
    mossW = smoothstep(0.62, 0.8, mossN + 0.15 * N0.y + 0.18 * (1.0 - smoothstep(0.0, 4.0, vRootH)));
  } else if (uBarkType > 3.5) {
    // 阔叶：苔藓与地衣较多
    float mossN = texture2D(uNoiseTex, vBarkUv * vec2(0.5, 0.28)).r;
    mossW = smoothstep(0.5, 0.72, mossN + 0.22 * N0.y + 0.25 * (1.0 - smoothstep(0.0, 5.0, vRootH)));
  } else if (uBarkType > 2.5 && uBarkType < 3.5) {
    // 桦：树干基部 0.5–2.8m 自然黑褐粗糙裂皮，往上渐变乳白
    float rootBand = 1.0 - smoothstep(0.5, 2.8, vRootH + (texture2D(uNoiseTex, vBarkUv * vec2(1.2, 2.0)).r - 0.5) * 1.1);
    float darkPatch = smoothstep(0.36, 0.68, texture2D(uNoiseTex, vBarkUv * vec2(1.5, 3.0)).g);
    base = mix(base, uBarkC * 0.95, rootBand * darkPatch * 0.88);
    mossW = 0.0;
  }
  base = mix(base, uMossColor, mossW * 0.55);

  float wet = clamp(uWet, 0.0, 1.0);
  base *= 1.0 - 0.2 * wet * wet;
  float ao = bt.a * (1.0 - 0.28 * vFlow.y) * mix(0.88, 1.0, smoothstep(0.0, 0.2, vFlow.x));

  vec3 V = normalize(cameraPosition - vWorld);
  float sh = sunShadow(vWorld + bump * 0.12);
  vec3 lit = base * (hemi(bump) * ao + uSunColor * max(dot(bump, uSunDir), 0.0) * mix(1.0, 0.5, uCanopy) * sh);
  lit += uSkyColor * pow(max(1.0 - max(dot(bump, V), 0.0), 0.0), 3.0) * 0.16 * ao;
  float hd = max(dot(bump, normalize(uSunDir + V)), 0.0);
  float h2 = hd * hd;
  float h4 = h2 * h2;
  float h8 = h4 * h4;
  float h16 = h8 * h8;
  lit += uSunColor * h16 * h8 * wet * 0.55 * sh * (1.0 - mossW * 0.6);
  lit = applyFog(lit, vWorld);
  gl_FragColor = vec4(lit, 1.0);
  ${OUTPUT}
}`;

const GROUND_VERT = /* glsl */ `
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  vNormal = normalize(mat3(modelMatrix) * normal);
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const GROUND_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uGroundDetail;
uniform vec3 uMoss;
uniform vec3 uSoil;
uniform vec3 uPath;
uniform vec3 uLitterCol;
uniform float uWet;
uniform float uLitter;
uniform float uRain;
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  vec2 p = vWorld.xz;
  float macro = texture2D(uNoiseTex, p * 0.028).r;
  float mid = texture2D(uNoiseTex, p * 0.11 + vec2(3.1, 7.7)).g;

  vec4 dA = texture2D(uGroundDetail, p * 0.42);
  vec4 dB = texture2D(uGroundDetail, mat2(0.8, -0.6, 0.6, 0.8) * p * 0.93 + vec2(0.37, 0.61));
  vec2 dn = (dA.rg * 2.0 - 1.0) * 0.65 + (dB.rg * 2.0 - 1.0) * 0.45;
  float detailShade = dA.b * 0.6 + dB.b * 0.4;
  float litterMask = dA.a * 0.6 + dB.a * 0.4;

  vec3 N = normalize(vec3(vNormal.x + dn.x * 0.55, vNormal.y, vNormal.z + dn.y * 0.55));
  vec3 base = mix(uSoil, uMoss, smoothstep(0.34, 0.62, macro + (mid - 0.5) * 0.35)) * (0.78 + 0.38 * detailShade);
  base = mix(base, uLitterCol * (0.72 + 0.5 * detailShade), smoothstep(0.35, 0.75, litterMask) * uLitter * 0.85);

  float nSmall = texture2D(uNoiseTex, p * 0.9 + vec2(1.3, 9.2)).b;
  float d = abs(p.x - creekX(p.y));
  float pw = 1.05 + 0.5 * nSmall;
  float path = 1.0 - smoothstep(pw * 0.55, pw * 1.3, d + (mid - 0.5) * 0.7);
  vec3 bed = uPath * (0.75 + 0.5 * detailShade);
  bed = mix(bed, bed * 1.3, smoothstep(0.6, 0.85, nSmall) * 0.5);
  base = mix(base, bed, path * 0.85);

  float shade = sunVis(p);
  shade = mix(shade, min(shade * 1.15 + 0.1, 1.3), path * 0.4);
  float wet = clamp(uWet + uRain * 0.45, 0.0, 1.0);
  base *= mix(1.0, 0.62, wet * (0.45 + 0.55 * path));

  float sh = sunShadow(vWorld + vec3(0.0, 0.06, 0.0));
  float ambOcc = mix(mix(1.0, shade, 0.3), mix(1.0, mix(0.62, 1.0, sh), 0.8), uShadowOn);
  vec3 col = base * (hemi(N) * ambOcc + uSunColor * max(dot(N, uSunDir), 0.0) * shade * sh * 1.08);

  if (uRain > 0.01) {
    float rp = (ripple(p * 1.6, uTime) + ripple(p * 2.9 + 3.7, uTime * 1.13)) * uRain * (0.3 + 0.7 * path);
    col += uSkyColor * rp * 0.55;
  }
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  ${OUTPUT}
}`;

const WATER_FRAG = /* glsl */ `
${COMMON}
uniform vec3 uWaterDeep;
uniform float uRain;
varying vec3 vWorld;
varying vec3 vNormal;
void main() {
  vec2 p = vWorld.xz;
  float t = uTime;
  // 各向异性顺流细波纹：横向频率高于顺流方向并顺流推进，波面坡度克制（避免大倾角噪声面翻出团状亮地平线斑）
  vec2 q1 = vec2(p.x * 3.4, p.y * 1.15 + t * 0.85);
  vec2 q2 = vec2(p.x * 6.2 + t * 0.15, p.y * 2.4 + t * 1.5);
  float n1 = texture2D(uNoiseTex, q1 * 0.22).r;
  float n2 = texture2D(uNoiseTex, q2 * 0.19 + vec2(0.37, -t * 0.04)).g;
  float n3 = texture2D(uNoiseTex, vec2(p.x * 0.6, p.y * 0.35 + t * 0.12)).b;
  vec3 N = normalize(vec3((n1 - 0.5) * 0.34 + (n2 - 0.5) * 0.16, 1.0, (n2 - 0.5) * 0.24));
  vec3 V = normalize(cameraPosition - vWorld);
  float ndv = clamp(dot(N, V), 0.0, 1.0);
  float om = 1.0 - ndv;
  float om2 = om * om;
  float fres = 0.03 + 0.72 * om2 * om2 * om;
  vec3 R = reflect(-V, N);
  float rup = max(R.y, 0.0);
  vec3 skyRef = mix(uHorizon, uZenith, pow(rup, 0.75));
  // 林间溪流反射：低仰角主要映两岸树荫，高仰角经枝叶缝隙见到天光
  float canopyBreak = (n3 - 0.5) * 0.22 + (n1 - 0.5) * 0.1;
  float skyOpen = smoothstep(0.26, 0.68, rup + canopyBreak);
  vec3 canopyRef = mix(uWaterDeep * 1.65, uSunColor * 0.12 + uWaterDeep * 1.8, n1 * 0.5);
  vec3 envRef = mix(canopyRef, skyRef, skyOpen);
  vec3 waterBase = mix(uWaterDeep * 0.85, uWaterDeep * 1.35, n3);
  vec3 col = mix(waterBase, envRef, clamp(fres * 1.35, 0.0, 0.95));
  // 太阳高光：集中到波面对准半角的细碎闪点（^256 主闪 + 少量 ^64 柔光），不产生白色浮斑
  float rs = max(dot(R, uSunDir), 0.0);
  float rs2 = rs * rs;
  float rs16 = rs2 * rs2 * rs2 * rs2 * rs2 * rs2 * rs2 * rs2;
  float rs32 = rs16 * rs16;
  float rs64 = rs32 * rs32;
  float rs256 = rs64 * rs64 * rs64 * rs64;
  col += uSunColor * (rs256 * 1.8 + rs64 * 0.18) * sunShadow(vWorld);
  if (uRain > 0.01) {
    float rp = (ripple(p * 2.2, t) + ripple(p * 3.7 + 5.1, t * 1.2)) * uRain;
    col += uSkyColor * rp * 0.32;
  }
  float d = abs(p.x - creekX(p.y));
  float alpha = 1.0 - smoothstep(1.45, 2.2, d + (n1 - 0.5) * 0.35);
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, alpha);
  ${OUTPUT}
}`;

const GRASS_VERT = /* glsl */ `
${COMMON}
attribute vec3 aPos;
attribute vec4 aParams;
attribute vec3 aColor;
uniform float uBladeW;
uniform float uGrassH;
uniform vec3 uGrassA;
uniform vec3 uGrassB;
varying vec3 vColor;
varying vec3 vWorld;
varying float vH;
varying vec3 vNormal;
void main() {
  float h = position.y;
  float height = aParams.x * uGrassH;
  // aParams.y 为披散方向角：dir 为披散水平方向，side 垂直于 dir 作叶片宽度轴
  vec2 dir = vec2(cos(aParams.y), sin(aParams.y));
  vec2 side = vec2(-dir.y, dir.x);
  float lean = aParams.w;
  float ws = windStrength();
  float bend = (0.2 + 0.8 * ws) * (0.7 + 0.3 * sin(uTime * 2.1 + aParams.z + aPos.x * 0.7 + aPos.z * 0.5));
  vec2 off = uWindDir * bend * h * h * height * 0.9
    + vec2(sin(uTime * 1.3 + aParams.z * 3.0), cos(uTime * 1.1 + aParams.z * 2.0)) * 0.05 * h * h;
  vec2 leanOff = dir * (lean * h * h * height * 0.85);
  vec3 world = aPos + vec3(side.x * position.x * uBladeW, h * height, side.y * position.x * uBladeW);
  world += vec3(leanOff.x + off.x, -length(off) * 0.4 * h - lean * h * h * height * 0.18, leanOff.y + off.y);
  vH = h;
  vColor = mix(uGrassA, uGrassB, aColor.x) * (0.75 + 0.5 * aColor.y);
  vWorld = world;
  vNormal = normalize(vec3(-dir.x * lean * 0.9, 1.0, -dir.y * lean * 0.9));
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const GRASS_FRAG = /* glsl */ `
${COMMON}
varying vec3 vColor;
varying vec3 vWorld;
varying float vH;
varying vec3 vNormal;
void main() {
  vec3 col = vColor * mix(0.45, 1.18, vH);
  float sh = sunShadow(vWorld + vec3(0.0, 0.06, 0.0));
  float sv = sunVis(vWorld.xz);
  float ambOcc = mix(mix(1.0, sv, 0.25), mix(1.0, mix(0.62, 1.0, sh), 0.8), uShadowOn);
  vec3 N = normalize(vNormal);
  col *= hemi(N) * ambOcc + uSunColor * max(dot(N, uSunDir), 0.0) * sv * sh;
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  ${OUTPUT}
}`;

const RAIN_VERT = /* glsl */ `
${COMMON}
attribute vec4 aSeed;
uniform float uRain;
uniform float uBox;
uniform float uHeight;
varying float vAlpha;
varying vec3 vWorld;
void main() {
  float speed = 11.0 + 5.0 * aSeed.w;
  float t = uTime * speed + aSeed.z * 100.0;
  vec2 xz = vec2(aSeed.x, aSeed.y) * 2.0 - 1.0;
  float y = uHeight - mod(t, uHeight);
  vec2 slant = uWindDir * windStrength() * 0.45;
  vec3 dir = normalize(vec3(slant.x, -1.0, slant.y));
  vec3 p = vec3(xz.x * uBox, y, xz.y * uBox) + vec3(cameraPosition.x, 0.0, cameraPosition.z);
  vec3 side = normalize(cross(dir, normalize(cameraPosition - p)));
  float len = 0.45 + 0.5 * aSeed.w;
  vec3 world = p + dir * (position.y * len) + side * (position.x * 0.009);
  vAlpha = uRain * (0.18 + 0.27 * fract(aSeed.z * 7.3));
  vWorld = world;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const RAIN_FRAG = /* glsl */ `
${COMMON}
uniform float uBox;
varying float vAlpha;
varying vec3 vWorld;
void main() {
  float d = length(vWorld - cameraPosition);
  float a = vAlpha * (1.0 - smoothstep(uBox * 0.6, uBox, d)) * smoothstep(0.3, 1.5, d) * (1.0 - uFade);
  gl_FragColor = vec4(mix(uFogSun, vec3(1.0), 0.4), a);
  ${OUTPUT}
}`;

const SHAFT_VERT = /* glsl */ `
${COMMON}
attribute vec3 aCenter;
attribute vec3 aParams;
varying vec2 vUv;
varying float vSeed;
varying float vFacing;
varying vec3 vWorld;
void main() {
  vec3 toCam = normalize(cameraPosition - aCenter);
  vec3 side = normalize(cross(uSunDir, toCam));
  vec3 world = aCenter + uSunDir * (position.y * aParams.y) + side * (position.x * aParams.x);
  vUv = uv;
  vSeed = aParams.z;
  vFacing = abs(dot(toCam, cross(uSunDir, side)));
  vWorld = world;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const SHAFT_FRAG = /* glsl */ `
${COMMON}
uniform float uShafts;
varying vec2 vUv;
varying float vSeed;
varying float vFacing;
varying vec3 vWorld;
void main() {
  float across = 1.0 - abs(vUv.x * 2.0 - 1.0);
  float along = smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.6, 1.0, vUv.y));
  float streak = 0.5 + 0.5 * texture2D(uNoiseTex, vec2(vUv.x * 0.6 + vSeed, vUv.y * 0.35 + uTime * 0.008)).r;
  float shimmer = 0.75 + 0.25 * sin(uTime * 0.9 + vSeed * 30.0) * (0.3 + uGust);
  float dist = length(vWorld - cameraPosition);
  float a = across * across * along * streak * shimmer * uShafts * smoothstep(0.0, 0.35, vFacing);
  a *= smoothstep(2.0, 7.0, dist) * (1.0 - smoothstep(30.0, 45.0, dist)) * (1.0 - uFade);
  gl_FragColor = vec4(uSunColor, a * 0.17);
  ${OUTPUT}
}`;

const MIST_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec3 aParams;
varying vec2 vUv;
varying float vSeed;
varying vec3 vWorld;
void main() {
  vec3 toCam = cameraPosition - aCenter;
  toCam.y = 0.0;
  vec3 side = normalize(cross(vec3(0.0, 1.0, 0.0), toCam));
  vec3 world = aCenter + side * (position.x * aParams.x) + vec3(0.0, position.y * aParams.y, 0.0);
  vUv = uv;
  vSeed = aParams.z;
  vWorld = world;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(world, 1.0);
}`;

const MIST_FRAG = /* glsl */ `
${COMMON}
uniform float uMist;
varying vec2 vUv;
varying float vSeed;
varying vec3 vWorld;
void main() {
  float n = texture2D(uNoiseTex, vec2(vUv.x * 0.7 + vSeed * 0.3 + uTime * 0.002, vUv.y * 0.4 + vSeed)).r * 0.7
          + texture2D(uNoiseTex, vec2(vUv.x * 1.6 - uTime * 0.0015, vUv.y * 0.8 + vSeed)).g * 0.3;
  float edge = smoothstep(0.0, 0.25, vUv.x) * (1.0 - smoothstep(0.75, 1.0, vUv.x))
             * smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  float dist = length(vWorld - cameraPosition);
  float a = smoothstep(0.38, 0.78, n) * edge * uMist * 0.4 * smoothstep(4.0, 10.0, dist) * (1.0 - uFade);
  gl_FragColor = vec4(fogTint(normalize(vWorld - cameraPosition)), a);
  ${OUTPUT}
}`;

const POINTS_VERT = /* glsl */ `
${COMMON}
attribute vec4 aSeed;
uniform float uSize;
uniform float uScale;
uniform float uAmount;
uniform float uBox;
uniform float uPulse[5];
varying float vAlpha;
void main() {
  vec3 p = position;
  float t = uTime;
  p += vec3(sin(t * 0.11 + aSeed.x * 6.28), sin(t * 0.13 + aSeed.y * 6.28) * 0.6, cos(t * 0.09 + aSeed.z * 6.28)) * 0.7;
  p.xz += uWindDir * (t * 0.04 + windStrength() * 0.6 * sin(t * 0.5 + aSeed.w * 6.28));
  p.xz = mod(p.xz + uBox, 2.0 * uBox) - uBox;
  vec4 mv = viewMatrix * vec4(p, 1.0);
  gl_Position = projectionMatrix * mv;
  float depth = max(-mv.z, 0.1);
  float glow = 0.5 + 0.5 * sin(t * (0.6 + aSeed.w) + aSeed.x * 20.0);
  float flash = 0.0;
  #ifdef FIREFLY
    int gi = int(min(4.0, floor(aSeed.w * 5.0)));
    float pt = uPulse[gi];
    flash = exp(-max(t - pt, 0.0) * 2.6) * step(0.0, pt) * step(pt, t);
    glow = 0.22 + 0.2 * sin(t * (0.5 + aSeed.x) + aSeed.y * 30.0) + flash * 1.5;
  #endif
  vAlpha = clamp(glow, 0.0, 2.0) * uAmount * smoothstep(0.3, 2.0, depth) * (1.0 - smoothstep(uBox * 0.7, uBox, depth)) * (1.0 - uFade);
  gl_PointSize = uSize * (0.6 + aSeed.y + flash * 0.7) * uScale / depth;
}`;

const POINTS_FRAG = /* glsl */ `
uniform vec3 uColor;
varying float vAlpha;
void main() {
  float a = smoothstep(0.5, 0.0, length(gl_PointCoord - 0.5)) * vAlpha;
  gl_FragColor = vec4(uColor, a);
  ${OUTPUT}
}`;

const SKY_VERT = /* glsl */ `
varying vec3 vDir;
void main() {
  vDir = position;
  gl_Position = projectionMatrix * viewMatrix * vec4(position * 300.0 + cameraPosition, 1.0);
}`;

const SKY_FRAG = /* glsl */ `
${COMMON}
uniform vec3 uSunDisc;
uniform float uSunGlow;
uniform float uStars;
uniform float uCloud;
varying vec3 vDir;
void main() {
  vec3 d = normalize(vDir);
  float h = clamp(d.y, 0.0, 1.0);
  vec3 col = mix(uHorizon, uZenith, pow(h, 0.55));
  float sd = max(dot(d, uSunDir), 0.0);
  col += uSunDisc * (smoothstep(0.9993, 0.9997, sd) * 6.0 + pow(sd, 90.0) * 0.9 + pow(sd, 9.0) * 0.28) * uSunGlow;
  if (uCloud > 0.0) {
    vec2 cp = d.xz / (d.y + 0.25) * 1.3 + vec2(uTime * 0.004, 0.0);
    float c = texture2D(uNoiseTex, cp * 0.09).r * 0.65 + texture2D(uNoiseTex, cp * 0.23 + 0.31).g * 0.35;
    c = smoothstep(0.44, 0.78, c);
    col = mix(col, mix(uHorizon, vec3(1.0), 0.5), c * uCloud * smoothstep(0.0, 0.3, d.y));
  }
  if (uStars > 0.0) {
    vec2 sp = d.xz / (abs(d.y) + 0.35) * 60.0;
    vec2 id = floor(sp);
    vec2 f = fract(sp) - 0.5;
    float rnd = hash12(id);
    float star = step(0.93, rnd) * smoothstep(0.12, 0.0, length(f + (hash22(id) - 0.5) * 0.6));
    float tw = 0.6 + 0.4 * sin(uTime * (1.0 + rnd * 2.0) + rnd * 40.0);
    col += vec3(0.85, 0.9, 1.0) * star * tw * uStars * smoothstep(0.02, 0.3, d.y) * 1.4;
  }
  col = mix(fogTint(d), col, smoothstep(-0.02, 0.32, d.y));
  col = mix(col, uFadeColor, uFade);
  gl_FragColor = vec4(col, 1.0);
  ${OUTPUT}
}`;

const BIRD_VERT = /* glsl */ `
uniform float uTime;
uniform float uPhase;
uniform float uFlap;
attribute float aWing;
varying vec3 vWorld;
void main() {
  vec3 p = position;
  float f = sin(uTime * uFlap + uPhase);
  p.y += abs(aWing) * (f * 0.3 + 0.05);
  vec4 wp = modelMatrix * vec4(p, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const BIRD_FRAG = /* glsl */ `
${COMMON}
uniform vec3 uBirdColor;
uniform float uOpacity;
varying vec3 vWorld;
void main() {
  gl_FragColor = vec4(applyFog(uBirdColor, vWorld), uOpacity);
  ${OUTPUT}
}`;

const GLOW_VERT = /* glsl */ `
uniform vec3 uCenter;
uniform float uScale;
varying vec2 vUv;
void main() {
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 world = uCenter + (right * position.x + up * position.y) * uScale;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const RING_FRAG = /* glsl */ `
uniform vec3 uColor;
uniform float uOpacity;
uniform float uProgress;
varying vec2 vUv;
void main() {
  float r = length(vUv - 0.5) * 2.0;
  float rr = 0.12 + uProgress * 0.82;
  float ring = smoothstep(0.04, 0.0, abs(r - rr)) * (1.0 - uProgress) * (1.0 - uProgress);
  gl_FragColor = vec4(uColor, ring * uOpacity * 0.6);
  ${OUTPUT}
}`;

// ---------- 静态阴影投射着色器（只拼风摆与共享形变，不写 packDepth，颜色写常数） ----------

const SHADOW_SOLID_VERT = /* glsl */ `
${WIND_GLSL}
attribute vec4 aTree;
void main() {
  vec3 wp = position + swayOffset(aTree.xyz, position.y, aTree.w);
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wp, 1.0);
}`;

const SHADOW_SOLID_FRAG = /* glsl */ `
void main() {
  gl_FragColor = vec4(1.0);
}`;

const SHADOW_LEAF_VERT = /* glsl */ `
${WIND_GLSL}
${LEAF_DEFORM_GLSL}
varying vec2 vUv;
void main() {
  vec3 vn;
  mat3 bs;
  vec3 world = leafWorldPos(position, normal, vn, bs);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const SHADOW_CLUSTER_VERT = /* glsl */ `
${WIND_GLSL}
${CLUSTER_DEFORM_GLSL}
uniform vec4 uUvRect;
varying vec2 vUv;
void main() {
  vec3 vn;
  mat3 bs;
  vec3 world = clusterWorldPos(position, normal, vn, bs);
  vUv = uUvRect.xy + uv * uUvRect.zw;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;

const SHADOW_ALPHA_FRAG = /* glsl */ `
uniform sampler2D uLeaf;
uniform float uAlphaTest;
uniform float uMipAlphaBoost;
uniform float uTexSize;
${LEAF_COVERAGE_GLSL}
varying vec2 vUv;
void main() {
  vec2 dx = dFdx(vUv * uTexSize);
  vec2 dy = dFdy(vUv * uTexSize);
  float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  float a = texture2D(uLeaf, vUv).a * (1.0 + min(lod, 6.0) * uMipAlphaBoost);
  float coverage = leafCoverage(a);
  if (coverage < 0.5) discard;
  gl_FragColor = vec4(1.0);
}`;

export function createMaterials(shared) {
  const additive = { transparent: true, depthWrite: false, blending: THREE.AdditiveBlending };
  const m = {};

  m.sky = new THREE.ShaderMaterial({
    uniforms: { ...shared, uSunDisc: V(col('#ffffff')), uSunGlow: V(1), uStars: V(0), uCloud: V(0.3) },
    vertexShader: SKY_VERT,
    fragmentShader: SKY_FRAG,
    side: THREE.BackSide,
    depthWrite: false,
    depthTest: false,
  });

  m.ground = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uGroundDetail: V(null),
      uMoss: V(col('#58773f')),
      uSoil: V(col('#76664a')),
      uPath: V(col('#9b8c68')),
      uLitterCol: V(col('#8a6a3a')),
      uWet: V(0.1),
      uLitter: V(0.5),
      uRain: V(0),
    },
    vertexShader: GROUND_VERT,
    fragmentShader: GROUND_FRAG,
  });

  m.water = new THREE.ShaderMaterial({
    uniforms: { ...shared, uWaterDeep: V(col('#1f3a36')), uRain: V(0) },
    vertexShader: GROUND_VERT,
    fragmentShader: WATER_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  });

  m.trunk = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uBarkTex: V(null),
      uBarkTwigTex: V(null),
      uBarkType: V(0),
      uBarkA: V(col('#6d8c3a')),
      uBarkB: V(col('#9aa84c')),
      uBarkC: V(col('#3b4a22')),
      uBarkTileW: V(0.55),
      uBarkTileH: V(1.4),
      uBarkNormalStr: V(0.8),
      uMossColor: V(col('#4e6b34')),
      uWet: V(0),
    },
    vertexShader: TRUNK_VERT,
    fragmentShader: TRUNK_FRAG,
  });

  m.leaf = new THREE.ShaderMaterial({
    uniforms: { ...shared, uLeaf: V(null), uAspect: V(1), uAlphaTest: V(0.36), uMipAlphaBoost: V(0.12), uTexSize: V(512), uNormalStrength: V(0.65), uSheen: V(0.22), uWet: V(0) },
    vertexShader: LEAF_VERT,
    fragmentShader: LEAF_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    alphaToCoverage: false,
  });

  m.cluster = new THREE.ShaderMaterial({
    uniforms: { ...shared, uLeaf: V(null), uUvRect: V(new THREE.Vector4(0, 0, 1, 1)), uAlphaTest: V(0.38), uMipAlphaBoost: V(0.12), uTexSize: V(1024), uNormalStrength: V(0.85), uSheen: V(0.2), uWet: V(0) },
    vertexShader: CLUSTER_VERT,
    fragmentShader: LEAF_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: true,
    alphaToCoverage: false,
  });

  m.falling = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uLeaf: V(null),
      uAspect: V(1),
      uAlphaTest: V(0.36),
      uMipAlphaBoost: V(0.12),
      uTexSize: V(512),
      uNormalStrength: V(0.6),
      uSheen: V(0.22),
      uWet: V(0),
      uFallTop: V(11),
      uFallRange: V(11),
      uFallSpeed: V(0.6),
      uFallRadius: V(16),
      uFallActive: V(1),
      uFallCount: V(180),
      uFallSize: V(0.25),
      uFallBamboo: V(0),
    },
    vertexShader: FALL_VERT,
    fragmentShader: LEAF_FRAG,
    side: THREE.DoubleSide,
    alphaToCoverage: false,
  });

  m.grass = new THREE.ShaderMaterial({
    uniforms: { ...shared, uBladeW: V(0.045), uGrassH: V(0.4), uGrassA: V(col('#6f8f45')), uGrassB: V(col('#93a85a')) },
    vertexShader: GRASS_VERT,
    fragmentShader: GRASS_FRAG,
    side: THREE.DoubleSide,
  });

  m.rain = new THREE.ShaderMaterial({
    uniforms: { ...shared, uRain: V(0), uBox: V(13), uHeight: V(13) },
    vertexShader: RAIN_VERT,
    fragmentShader: RAIN_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  });

  m.shaft = new THREE.ShaderMaterial({
    uniforms: { ...shared, uShafts: V(1) },
    vertexShader: SHAFT_VERT,
    fragmentShader: SHAFT_FRAG,
    side: THREE.DoubleSide,
    ...additive,
  });

  m.mist = new THREE.ShaderMaterial({
    uniforms: { ...shared, uMist: V(1) },
    vertexShader: MIST_VERT,
    fragmentShader: MIST_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
  });

  m.motes = new THREE.ShaderMaterial({
    uniforms: { ...shared, uSize: V(0.026), uScale: V(600), uAmount: V(0), uBox: V(9), uPulse: V([0, 0, 0, 0, 0]), uColor: V(col('#fff6d8')) },
    vertexShader: POINTS_VERT,
    fragmentShader: POINTS_FRAG,
    ...additive,
  });

  m.fireflies = new THREE.ShaderMaterial({
    uniforms: { ...shared, uSize: V(0.2), uScale: V(600), uAmount: V(0), uBox: V(24), uPulse: V([-1, -1, -1, -1, -1]), uColor: V(col('#d8ff7a')) },
    defines: { FIREFLY: '' },
    vertexShader: POINTS_VERT,
    fragmentShader: POINTS_FRAG,
    ...additive,
  });

  m.shadowSolid = new THREE.ShaderMaterial({
    uniforms: { ...shared },
    vertexShader: SHADOW_SOLID_VERT,
    fragmentShader: SHADOW_SOLID_FRAG,
    side: THREE.DoubleSide,
  });

  m.shadowLeaf = new THREE.ShaderMaterial({
    uniforms: { ...shared, uLeaf: V(null), uAspect: V(1), uAlphaTest: V(0.36), uMipAlphaBoost: V(0.12), uTexSize: V(1024) },
    vertexShader: SHADOW_LEAF_VERT,
    fragmentShader: SHADOW_ALPHA_FRAG,
    side: THREE.DoubleSide,
  });

  m.shadowCluster = new THREE.ShaderMaterial({
    uniforms: { ...shared, uLeaf: V(null), uUvRect: V(new THREE.Vector4(0, 0, 1, 1)), uAlphaTest: V(0.38), uMipAlphaBoost: V(0.12), uTexSize: V(1024) },
    vertexShader: SHADOW_CLUSTER_VERT,
    fragmentShader: SHADOW_ALPHA_FRAG,
    side: THREE.DoubleSide,
  });

  return m;
}

/** 每只鸟一份材质（各自的扇翅相位与不透明度），其余 uniform 与主场景共享。 */
export function createBirdMaterial(shared) {
  return new THREE.ShaderMaterial({
    uniforms: { ...shared, uPhase: V(0), uFlap: V(11), uBirdColor: V(col('#2a2622')), uOpacity: V(1) },
    vertexShader: BIRD_VERT,
    fragmentShader: BIRD_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
  });
}

/** 颂钵响起时在声源处扩散的光环。 */
export function createRingMaterial() {
  return new THREE.ShaderMaterial({
    uniforms: { uCenter: V(new THREE.Vector3()), uScale: V(3), uColor: V(col('#fff3c4')), uOpacity: V(0), uProgress: V(0) },
    vertexShader: GLOW_VERT,
    fragmentShader: RING_FRAG,
    side: THREE.DoubleSide,
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
  });
}
