// 全部材质（自定义着色器）。光照、雾与风都在这里统一处理。

import * as THREE from 'three';
import { COMMON, OUTPUT } from './glsl.js';
import { PACK_DEPTH_GLSL } from './shadows.js';

const V = (value) => ({ value });
const col = (hex) => new THREE.Color(hex);

const LEAF_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D uLeaf;
uniform float uAlphaTest;
uniform float uTexSize;
uniform float uSheen;
uniform float uWet;
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vAO;
varying float vTrans;
varying float vShadowRecv;
void main() {
  vec4 tex = texture2D(uLeaf, vUv);
  // 远处的 mipmap 会把细叶"吃掉"，按 mip 级别补偿覆盖率
  vec2 dx = dFdx(vUv * uTexSize);
  vec2 dy = dFdy(vUv * uTexSize);
  float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  float a = tex.a * (1.0 + min(lod, 6.0) * 0.12);
  float edge = clamp((a - uAlphaTest) / max(fwidth(a), 1e-4) + 0.5, 0.0, 1.0);
  if (edge < 0.02) discard;
  vec3 N = normalize(vNormal);
  vec3 V = normalize(cameraPosition - vWorld);
  if (dot(N, V) < 0.0) N = -N;
  float ndl = dot(N, uSunDir);
  float wrap = ndl * 0.5 + 0.5;
  // 逆光时叶片透亮
  float back = pow(max(dot(-V, uSunDir), 0.0), 3.0);
  float trans = (max(-ndl, 0.0) * 0.55 + back * 0.85) * vTrans;
  float ao = mix(0.5, 1.0, vAO);
  float sh = vShadowRecv > 0.5 ? sunShadow(vWorld + N * 0.1) : 1.0;
  vec3 base = vColor * tex.rgb;
  base *= 1.0 - 0.18 * uWet * uWet;
  vec3 lit = base * (hemi(N) * ao + uSunColor * (max(ndl, 0.0) * 0.65 + wrap * 0.35) * mix(0.7, 1.0, vAO) * sh);
  lit += base * uSunColor * trans * vec3(1.15, 1.08, 0.6) * 0.55 * ao * mix(0.4, 1.0, sh);
  vec3 H = normalize(uSunDir + V);
  float spec = pow(max(dot(N, H), 0.0), 28.0) * uSheen * (0.35 + uWet * 1.1);
  lit += uSunColor * spec * 0.35 * ao * sh;
  lit = applyFog(lit, vWorld);
  gl_FragColor = vec4(lit, edge);
  ${OUTPUT}
}`;

const LEAF_VERT = /* glsl */ `
${COMMON}
attribute vec3 aCenter;
attribute vec3 aNormal;
attribute vec3 aAxis;
attribute vec4 aParams;
attribute vec3 aColor;
attribute vec4 aTree;
uniform float uAspect;
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vAO;
varying float vTrans;
varying float vShadowRecv;
void main() {
  float size = aParams.x;
  float ph = aParams.y;
  float flex = aParams.w;
  vec3 n = normalize(aNormal);
  vec3 b = normalize(aAxis - n * dot(n, aAxis) + vec3(1e-4));
  vec3 t = cross(b, n);
  // 叶片自身的抖动：绕长轴扭转 + 绕宽轴翻转
  float strength = windStrength() * flex;
  float a1 = (sin(uTime * (3.3 + 2.6 * ph) + ph * 40.0) * 0.7 + sin(uTime * 9.7 + ph * 17.0) * 0.3) * strength;
  float a2 = sin(uTime * (1.9 + ph) + ph * 23.0) * 0.6 * strength;
  vec3 t1 = t * cos(a1) + n * sin(a1);
  vec3 n1 = -t * sin(a1) + n * cos(a1);
  vec3 b2 = b * cos(a2) + n1 * sin(a2);
  vec3 n2 = -b * sin(a2) + n1 * cos(a2);
  vec3 world = aCenter + t1 * (position.x * size) + b2 * (position.y * size * uAspect) + n2 * (position.z * size);
  world += swayOffset(aTree.xyz, aCenter.y, aTree.w);
  world += vec3(sin(uTime * 6.1 + ph * 31.0), cos(uTime * 4.7 + ph * 13.0), sin(uTime * 5.3 + ph * 7.0)) * 0.025 * strength;
  vUv = uv;
  vColor = aColor;
  vWorld = world;
  vNormal = normalize(t1 * normal.x + b2 * normal.y + n2 * normal.z);
  vAO = aParams.z;
  // 平躺在地上的落叶（柔韧度为 0）不该有逆光透亮，也不接收实时阴影
  vTrans = step(0.01, flex);
  vShadowRecv = step(0.01, flex);
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

// 叶簇卡片：整张卡片贴一整簇叶子的纹理，带轻微簇颤动与树摆
const CLUSTER_VERT = /* glsl */ `
${COMMON}
attribute vec3 aCenter;
attribute vec3 aNormal;
attribute vec3 aAxis;
attribute vec4 aParams;
attribute vec3 aColor;
attribute vec4 aTree;
attribute float aKind;
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vAO;
varying float vTrans;
varying float vShadowRecv;
void main() {
  float size = aParams.x;
  float aspect = aParams.y;
  float ph = aParams.z;
  vec3 n = normalize(aNormal);
  vec3 b = normalize(aAxis - n * dot(n, aAxis) + vec3(1e-4));
  vec3 t = cross(b, n);
  // 绕簇主轴的簇颤动
  float a1 = sin(uTime * (1.6 + ph) + ph * 30.0) * 0.12 * windStrength();
  vec3 t1 = t * cos(a1) + n * sin(a1);
  vec3 n2 = n * cos(a1) - t * sin(a1);
  vec3 b2 = normalize(b + t1 * sin(uTime * 1.3 + ph * 19.0) * 0.08 * windStrength());
  vec3 world = aCenter + t1 * (position.x * size) + b2 * (position.y * size * aspect) + n2 * (position.z * size * 0.4);
  world += swayOffset(aTree.xyz, aCenter.y, aTree.w);
  vUv = uv;
  vColor = aColor;
  vWorld = world;
  vNormal = normalize(n2);
  vAO = aParams.w;
  vTrans = 1.0;
  vShadowRecv = 1.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

// 飘落的叶子：循环下落的"环境落叶" + 轻点树木时从树冠落下的"一阵落叶"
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
uniform float uAspect;
varying vec2 vUv;
varying vec3 vColor;
varying vec3 vWorld;
varying vec3 vNormal;
varying float vAO;
varying float vTrans;
varying float vShadowRecv;
void main() {
  float speed = uFallSpeed * (0.7 + 0.6 * aSeed.w);
  vec3 center;
  float visible = 1.0;
  float spin;
  if (aBurst.w < 0.0) {
    float cyc = uTime * speed + aSeed.z * 37.0;
    float life = fract(cyc / uFallRange);
    float swayA = sin(cyc * 0.9 + aSeed.x * 20.0) * 0.7 + sin(cyc * 2.3 + aSeed.z * 9.0) * 0.25;
    float drift = life * uFallRange * (0.1 + 0.55 * uGust) * (0.3 + 0.7 * uWind);
    vec2 xz = vec2(aSeed.x, aSeed.y) * 2.0 - 1.0;
    center = vec3(
      xz.x * uFallRadius + uWindDir.x * drift + swayA * uWindDir.y * 0.6,
      uFallTop - life * uFallRange,
      xz.y * uFallRadius + uWindDir.y * drift - swayA * uWindDir.x * 0.6);
    // 编号超出当前场景数量的环境落叶不显示（点击落叶占用的实例编号在后面）
    visible = step(fract(aSeed.z * 91.7), uFallActive) * step(float(gl_InstanceID), uFallCount - 0.5);
    spin = cyc * 1.7 + aSeed.z * 6.2832;
  } else {
    float tau = uTime - aBurst.w;
    float fall = speed * 1.9 * tau;
    float ang = aSeed.x * 6.2832;
    float rad = (0.3 + aSeed.y * 1.7) * (0.4 + min(tau, 3.0) * 0.5);
    float swayA = sin(tau * 2.2 + aSeed.z * 20.0) * 0.35;
    center = aBurst.xyz + vec3(
      cos(ang) * rad + uWindDir.x * tau * 0.5 * windStrength() + swayA,
      -fall,
      sin(ang) * rad + uWindDir.y * tau * 0.5 * windStrength());
    visible = step(0.0, tau) * step(0.15, center.y);
    spin = tau * (2.0 + 3.0 * aSeed.w) + aSeed.z * 6.2832;
  }
  vec3 n = normalize(vec3(sin(spin), 0.4 * cos(spin * 0.7), cos(spin)));
  vec3 b = normalize(cross(n, vec3(0.3, 1.0, 0.2)) + vec3(1e-4));
  vec3 t = cross(b, n);
  vec3 world = center + (t * position.x + b * position.y * uAspect + n * position.z) * uFallSize;
  // 飘到镜头跟前时缩小消失，避免一片叶子糊住画面
  world = center + (world - center) * smoothstep(0.7, 1.9, length(center - cameraPosition));
  if (visible < 0.5) world = vec3(0.0, -1000.0, 0.0);
  vUv = uv;
  vColor = aColor;
  vWorld = world;
  vNormal = normalize(t * normal.x + b * normal.y + n * normal.z);
  vAO = 0.85;
  vTrans = 0.6;
  vShadowRecv = 0.0;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const TRUNK_VERT = /* glsl */ `
${COMMON}
attribute vec4 aTree;
attribute vec2 aBark;
attribute vec2 aFlow;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec2 vFlow;
varying float vSeed;
void main() {
  vec3 wp = position + swayOffset(aTree.xyz, position.y, aTree.w);
  vWorld = wp;
  vNormal = normalize(normal);
  vUv = uv;
  vFlow = aFlow;
  vSeed = aBark.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}`;

const TRUNK_FRAG = /* glsl */ `
${COMMON}
uniform float uBarkType;
uniform vec3 uBarkA;
uniform vec3 uBarkB;
uniform vec3 uBarkC;
uniform float uWet;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec2 vFlow;
varying float vSeed;
// 沿圆周无缝的噪声：u 绕周 [0,1]，v 沿枝弧长（米）
float ring(float u, float k, float v, float seed) {
  vec2 c = vec2(cos(u * 6.2831853), sin(u * 6.2831853));
  return 0.5 * vnoise(vec2(c.x * k + seed * 7.0, v)) + 0.5 * vnoise(vec2(c.y * k + seed * 13.0 + 40.0, v));
}
void main() {
  vec3 N = normalize(vNormal);
  float u = vUv.x;
  float y = vUv.y;
  float seed = vSeed;
  vec3 base;
  float h = 0.5;
  float bumpScale = 0.02;
  if (uBarkType < 0.5) {
    // 竹：翠绿，竹节处一道深色环与浅色粉环，粉环隆起、节沟下凹
    float node = fract(y * 1.8 + seed * 5.0);
    float d = min(node, 1.0 - node);
    float groove = 1.0 - smoothstep(0.0, 0.032, d);
    float powder = smoothstep(0.025, 0.05, d) * (1.0 - smoothstep(0.065, 0.16, d));
    float stria = ring(u, 18.0, y * 0.6, seed);
    base = mix(uBarkA, uBarkB, seed) * (0.9 + 0.2 * stria);
    base = mix(base, uBarkC, groove * 0.85);
    base = mix(base, uBarkB * 1.25, powder * 0.65);
    h = 0.5 + 0.14 * stria + 0.5 * powder - 0.45 * groove;
    bumpScale = 0.012;
  } else if (uBarkType < 1.5) {
    // 松：红褐色鳞片状树皮，片心高、裂隙低
    float p1 = ring(u, 9.0, y * 2.2, seed);
    float p2 = ring(u, 23.0, y * 5.0, seed + 0.4);
    float plate = p1 * 0.75 + p2 * 0.25;
    float crack = smoothstep(0.32, 0.5, plate);
    base = mix(uBarkC, mix(uBarkA, uBarkB, smoothstep(0.45, 0.82, plate)), crack);
    base *= 0.85 + 0.3 * ring(u, 40.0, y * 5.0, seed);
    h = smoothstep(0.3, 0.62, plate);
  } else if (uBarkType < 2.5) {
    // 枫：灰褐色纵向沟纹，沟底暗、棱上亮
    float f = ring(u, 16.0, y * 0.4, seed);
    float f2 = ring(u, 34.0, y * 1.1, seed + 0.7);
    float fur = f * 0.7 + f2 * 0.3;
    base = mix(uBarkC, mix(uBarkA, uBarkB, smoothstep(0.38, 0.68, fur)), smoothstep(0.25, 0.45, fur));
    base *= 0.88 + 0.24 * ring(u, 55.0, y * 6.0, seed);
    h = smoothstep(0.25, 0.7, fur);
    bumpScale = 0.018;
  } else if (uBarkType < 3.5) {
    // 桦：白树皮 + 横向黑色皮孔 + 黑色斑痕
    float marks = smoothstep(0.66, 0.74, ring(u, 4.0, y * 14.0, seed));
    float scar = smoothstep(0.66, 0.76, ring(u, 2.2, y * 1.1, seed));
    base = mix(uBarkA, uBarkB, ring(u, 3.0, y * 0.8, seed));
    base = mix(base, uBarkC, max(marks * 0.85, scar * 0.9));
    h = 0.6 - marks * 0.3 - scar * 0.35 + 0.08 * ring(u, 20.0, y * 8.0, seed);
    bumpScale = 0.006;
  } else {
    // 阔叶：深褐 + 苔藓（偏上方与根区）+ 细纹
    float b1 = ring(u, 10.0, y * 0.5, seed);
    base = mix(uBarkA, uBarkB, smoothstep(0.3, 0.75, b1));
    float moss = smoothstep(0.5, 0.72, ring(u, 5.0, y * 0.9, seed + 0.3) + 0.25 * N.y + 0.15 * vFlow.y);
    base = mix(base, uBarkC, moss * 0.75);
    base *= 0.85 + 0.3 * ring(u, 50.0, y * 6.0, seed);
    h = 0.35 + 0.65 * b1;
  }

  // Mikkelsen 表面梯度凹凸：与像素尺度无关，不随分辨率漂移
  vec3 dpdx = dFdx(vWorld);
  vec3 dpdy = dFdy(vWorld);
  vec3 R1 = cross(dpdy, N);
  vec3 R2 = cross(N, dpdx);
  float det = dot(dpdx, R1);
  vec3 grad = sign(det) * (dFdx(h) * R1 + dFdy(h) * R2);
  vec3 bump = normalize(abs(det) * N - bumpScale * grad);

  float wet = clamp(uWet, 0.0, 1.0);
  base *= 1.0 - 0.2 * wet * wet;
  float ao = 1.0 - 0.28 * vFlow.y;
  ao *= mix(0.88, 1.0, smoothstep(0.0, 0.2, vFlow.x));

  vec3 V = normalize(cameraPosition - vWorld);
  float sh = sunShadow(vWorld + bump * 0.12);
  vec3 lit = base * (hemi(bump) * ao + uSunColor * max(dot(bump, uSunDir), 0.0) * mix(1.0, 0.5, uCanopy) * sh);
  lit += uSkyColor * pow(1.0 - max(dot(bump, V), 0.0), 3.0) * 0.16 * ao;
  vec3 H = normalize(uSunDir + V);
  lit += uSunColor * pow(max(dot(bump, H), 0.0), 32.0) * wet * 0.55 * sh;
  lit = applyFog(lit, vWorld);
  gl_FragColor = vec4(lit, 1.0);
  ${OUTPUT}
}`;

const GROUND_VERT = /* glsl */ `
varying vec3 vWorld;
void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}`;

const GROUND_FRAG = /* glsl */ `
${COMMON}
uniform vec3 uMoss;
uniform vec3 uSoil;
uniform vec3 uPath;
uniform vec3 uLitterCol;
uniform float uWet;
uniform float uLitter;
uniform float uRain;
varying vec3 vWorld;
void main() {
  vec2 p = vWorld.xz;
  float n1 = fbm(p * 0.21 + 7.3);
  float n2 = fbm(p * 1.7 + 3.1);
  float n3 = vnoise(p * 9.0);
  vec3 base = mix(uSoil, uMoss, smoothstep(0.36, 0.6, n1 + (n2 - 0.5) * 0.4));
  base *= 0.8 + 0.35 * n2 + 0.1 * n3;
  // 落叶斑驳
  float lit = smoothstep(0.5, 0.72, vnoise(p * 5.5 + 20.0)) * smoothstep(0.35, 0.6, vnoise(p * 1.3 + 4.0));
  base = mix(base, uLitterCol * (0.7 + 0.5 * n3), lit * uLitter * 0.7);
  // 小径 / 溪床
  float d = abs(p.x - creekX(p.y));
  float pw = 1.05 + 0.5 * vnoise(vec2(p.y * 0.3, 1.7));
  float path = 1.0 - smoothstep(pw * 0.55, pw * 1.3, d + (n2 - 0.5) * 0.7);
  vec3 bed = uPath * (0.8 + 0.4 * n3);
  bed = mix(bed, bed * 1.35, smoothstep(0.6, 0.8, vnoise(p * 6.5)) * 0.6);
  base = mix(base, bed, path * 0.88);
  float shade = sunVis(p);
  shade = mix(shade, min(shade * 1.15 + 0.1, 1.3), path * 0.5);
  float wet = clamp(uWet + uRain * 0.45, 0.0, 1.0);
  base *= mix(1.0, 0.6, wet * (0.45 + 0.55 * path));
  float sh = sunShadow(vWorld + vec3(0.0, 0.06, 0.0));
  // 林冠同时挡住部分天空光：实时阴影下阴影带的天空漫射也略降，中低画质由烘焙树影承担
  float ambOcc = mix(mix(1.0, shade, 0.3), mix(1.0, mix(0.62, 1.0, sh), 0.8), uShadowOn);
  vec3 col = base * (hemi(vec3(0.0, 1.0, 0.0)) * ambOcc + uSunColor * max(uSunDir.y, 0.0) * shade * sh);
  float rp = (ripple(p * 1.6, uTime) + ripple(p * 2.9 + 3.7, uTime * 1.13)) * uRain * (0.3 + 0.7 * path);
  col += uSkyColor * rp * 0.55;
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, 1.0);
  ${OUTPUT}
}`;

const WATER_FRAG = /* glsl */ `
${COMMON}
uniform vec3 uWaterDeep;
uniform float uRain;
varying vec3 vWorld;
void main() {
  vec2 p = vWorld.xz;
  float t = uTime;
  vec2 q = vec2(p.x * 1.3, p.y * 0.9 + t * 0.55);
  float n1 = fbm(q * 1.6);
  float n2 = fbm(q * 3.7 + vec2(t * 0.2, -t * 0.35));
  vec3 N = normalize(vec3((n1 - 0.5) * 0.7, 1.0, (n2 - 0.5) * 0.7));
  vec3 V = normalize(cameraPosition - vWorld);
  float fres = 0.04 + 0.96 * pow(1.0 - max(dot(N, V), 0.0), 4.0);
  vec3 R = reflect(-V, N);
  vec3 skyRef = mix(uHorizon, uZenith, pow(max(R.y, 0.0), 0.6));
  // 仰角低的反射方向映出的是两岸的树（暗），仰角高的才是天空
  skyRef = mix(uFogColor * 0.42, skyRef, smoothstep(0.12, 0.5, R.y));
  vec3 col = mix(uWaterDeep, skyRef, fres);
  col += uSunColor * pow(max(dot(R, uSunDir), 0.0), 180.0) * 3.0 * sunShadow(vWorld);
  float spark = smoothstep(0.76, 0.86, n2) * (0.5 + 0.5 * sin(t * 6.0 + p.x * 20.0 + p.y * 13.0));
  col += uSkyColor * spark * 0.25;
  float rp = (ripple(p * 2.2, t) + ripple(p * 3.7 + 5.1, t * 1.2)) * uRain;
  col += uSkyColor * rp * 0.5;
  // 越靠岸越透明，边缘融进地面，不留硬边
  float d = abs(p.x - creekX(p.y));
  float alpha = 1.0 - smoothstep(1.4, 2.15, d + (n1 - 0.5) * 0.5);
  col = applyFog(col, vWorld);
  gl_FragColor = vec4(col, alpha);
  ${OUTPUT}
}`;

const GRASS_VERT = /* glsl */ `
${COMMON}
attribute vec3 aPos;
attribute vec3 aParams;
attribute vec3 aColor;
uniform float uBladeW;
uniform float uGrassH;
uniform vec3 uGrassA;
uniform vec3 uGrassB;
varying vec3 vColor;
varying vec3 vWorld;
varying float vH;
void main() {
  float h = position.y;
  float height = aParams.x * uGrassH;
  float c = cos(aParams.y);
  float s = sin(aParams.y);
  vec3 world = aPos + vec3(position.x * uBladeW * c, h * height, position.x * uBladeW * s);
  float ws = windStrength();
  float bend = (0.2 + 0.8 * ws) * (0.7 + 0.3 * sin(uTime * 2.1 + aParams.z + aPos.x * 0.7 + aPos.z * 0.5));
  vec2 off = uWindDir * bend * h * h * height * 0.9
    + vec2(sin(uTime * 1.3 + aParams.z * 3.0), cos(uTime * 1.1 + aParams.z * 2.0)) * 0.05 * h * h;
  world += vec3(off.x, -length(off) * 0.4 * h, off.y);
  vH = h;
  vColor = mix(uGrassA, uGrassB, aColor.x) * (0.75 + 0.5 * aColor.y);
  vWorld = world;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const GRASS_FRAG = /* glsl */ `
${COMMON}
varying vec3 vColor;
varying vec3 vWorld;
varying float vH;
void main() {
  vec3 col = vColor * mix(0.45, 1.15, vH);
  float sh = sunShadow(vWorld + vec3(0.0, 0.06, 0.0));
  float ambOcc = mix(mix(1.0, sunVis(vWorld.xz), 0.25), mix(1.0, mix(0.62, 1.0, sh), 0.8), uShadowOn);
  col *= hemi(vec3(0.0, 1.0, 0.0)) * ambOcc + uSunColor * max(uSunDir.y, 0.0) * sunVis(vWorld.xz) * sh;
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
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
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
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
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
  float streak = 0.5 + 0.5 * fbm(vec2(vUv.x * 6.0 + vSeed * 10.0, vUv.y * 1.3 + uTime * 0.02));
  // 树冠摇动时光柱随之明灭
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
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const MIST_FRAG = /* glsl */ `
${COMMON}
uniform float uMist;
varying vec2 vUv;
varying float vSeed;
varying vec3 vWorld;
void main() {
  float n = fbm(vec2(vUv.x * 3.0 + vSeed * 9.0 + uTime * 0.012, vUv.y * 1.6 + vSeed * 3.0));
  float edge = smoothstep(0.0, 0.25, vUv.x) * (1.0 - smoothstep(0.75, 1.0, vUv.x))
             * smoothstep(0.0, 0.3, vUv.y) * (1.0 - smoothstep(0.55, 1.0, vUv.y));
  float dist = length(vWorld - cameraPosition);
  float a = smoothstep(0.3, 0.75, n) * edge * uMist * 0.4 * smoothstep(4.0, 10.0, dist) * (1.0 - uFade);
  gl_FragColor = vec4(fogTint(normalize(vWorld - cameraPosition)), a);
  ${OUTPUT}
}`;

// 光尘与萤火：同样的点精灵，萤火多一组"随蟋蟀鸣叫闪烁"的脉冲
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
    float c = smoothstep(0.48, 0.8, fbm(cp * 1.4));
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

// 颂钵的声波环：始终朝向镜头的发光片
const GLOW_VERT = /* glsl */ `
uniform vec3 uCenter;
uniform float uScale;
varying vec2 vUv;
void main() {
  vec3 right = vec3(viewMatrix[0][0], viewMatrix[1][0], viewMatrix[2][0]);
  vec3 up = vec3(viewMatrix[0][1], viewMatrix[1][1], viewMatrix[2][1]);
  vec3 world = uCenter + (right * position.x + up * position.y) * uScale;
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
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

// 静态阴影投射材质：枝干写深度，叶片与叶簇按纹理 alpha 裁切后写深度
const SHADOW_SOLID_VERT = /* glsl */ `
void main() {
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(position, 1.0);
}`;

const SHADOW_SOLID_FRAG = /* glsl */ `
${PACK_DEPTH_GLSL}
void main() {
  gl_FragColor = packDepth(gl_FragCoord.z);
}`;

const SHADOW_LEAF_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec3 aNormal;
attribute vec3 aAxis;
attribute vec4 aParams;
uniform float uAspect;
varying vec2 vUv;
void main() {
  float size = aParams.x;
  vec3 n = normalize(aNormal);
  vec3 b = normalize(aAxis - n * dot(n, aAxis) + vec3(1e-4));
  vec3 t = cross(b, n);
  vec3 world = aCenter + t * (position.x * size) + b * (position.y * size * uAspect) + n * (position.z * size);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const SHADOW_CLUSTER_VERT = /* glsl */ `
attribute vec3 aCenter;
attribute vec3 aNormal;
attribute vec3 aAxis;
attribute vec4 aParams;
varying vec2 vUv;
void main() {
  float size = aParams.x;
  float aspect = aParams.y;
  vec3 n = normalize(aNormal);
  vec3 b = normalize(aAxis - n * dot(n, aAxis) + vec3(1e-4));
  vec3 t = cross(b, n);
  vec3 world = aCenter + t * (position.x * size) + b * (position.y * size * aspect) + n * (position.z * size * 0.4);
  vUv = uv;
  gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);
}`;

const SHADOW_ALPHA_FRAG = /* glsl */ `
${PACK_DEPTH_GLSL}
uniform sampler2D uLeaf;
uniform float uAlphaTest;
uniform float uTexSize;
varying vec2 vUv;
void main() {
  // 与主叶片一致的 mip 覆盖率补偿：细竹叶/叶脉在阴影图里也能正常投影
  vec2 dx = dFdx(vUv * uTexSize);
  vec2 dy = dFdy(vUv * uTexSize);
  float lod = max(0.0, 0.5 * log2(max(dot(dx, dx), dot(dy, dy))));
  float a = texture2D(uLeaf, vUv).a * (1.0 + min(lod, 6.0) * 0.12);
  if (a < uAlphaTest) discard;
  gl_FragColor = packDepth(gl_FragCoord.z);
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
    uniforms: { ...shared, uBarkType: V(0), uBarkA: V(col('#6d8c3a')), uBarkB: V(col('#9aa84c')), uBarkC: V(col('#3b4a22')), uWet: V(0) },
    vertexShader: TRUNK_VERT,
    fragmentShader: TRUNK_FRAG,
  });

  m.leaf = new THREE.ShaderMaterial({
    uniforms: { ...shared, uLeaf: V(null), uAspect: V(1), uAlphaTest: V(0.36), uTexSize: V(512), uSheen: V(0.22), uWet: V(0) },
    vertexShader: LEAF_VERT,
    fragmentShader: LEAF_FRAG,
    side: THREE.DoubleSide,
    alphaToCoverage: true,
  });

  m.cluster = new THREE.ShaderMaterial({
    uniforms: { ...shared, uLeaf: V(null), uAspect: V(1), uAlphaTest: V(0.4), uTexSize: V(512), uSheen: V(0.2), uWet: V(0) },
    vertexShader: CLUSTER_VERT,
    fragmentShader: LEAF_FRAG,
    side: THREE.DoubleSide,
    alphaToCoverage: true,
  });

  m.falling = new THREE.ShaderMaterial({
    uniforms: {
      ...shared,
      uLeaf: V(null),
      uAspect: V(1),
      uAlphaTest: V(0.36),
      uTexSize: V(512),
      uSheen: V(0.22),
      uWet: V(0),
      uFallTop: V(11),
      uFallRange: V(11),
      uFallSpeed: V(0.6),
      uFallRadius: V(16),
      uFallActive: V(1),
      uFallCount: V(180),
      uFallSize: V(0.25),
    },
    vertexShader: FALL_VERT,
    fragmentShader: LEAF_FRAG,
    side: THREE.DoubleSide,
    alphaToCoverage: true,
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
    uniforms: {},
    vertexShader: SHADOW_SOLID_VERT,
    fragmentShader: SHADOW_SOLID_FRAG,
    side: THREE.DoubleSide,
  });

  m.shadowLeaf = new THREE.ShaderMaterial({
    uniforms: { uLeaf: V(null), uAspect: V(1), uAlphaTest: V(0.36), uTexSize: V(512) },
    vertexShader: SHADOW_LEAF_VERT,
    fragmentShader: SHADOW_ALPHA_FRAG,
    side: THREE.DoubleSide,
  });

  m.shadowCluster = new THREE.ShaderMaterial({
    uniforms: { uLeaf: V(null), uAlphaTest: V(0.4), uTexSize: V(512) },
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
