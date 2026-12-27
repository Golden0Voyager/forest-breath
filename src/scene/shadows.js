// 地面树影烘焙：按太阳方向把树冠与主干投影到地面网格，生成一张 CPU DataTexture。
// 只在切场景时算一次（按包围盒累加，几毫秒量级），着色器只做一次纹理采样。

import * as THREE from 'three';

export const GROUND_SHADOW_SIZE = 256;
export const GROUND_SHADOW_RADIUS = 40;

export const SHADOW_MAP_SIZE = 2048;
export const SHADOW_RADIUS = 46;
export const SHADOW_CENTER = [0, 6, 0];

export const WHITE_RGBA = new THREE.DataTexture(new Uint8Array([255, 255, 255, 255]), 1, 1, THREE.RGBAFormat);
WHITE_RGBA.needsUpdate = true;

// 24 位深度打包：把 [0,1] 深度分散到 RGBA 四个 8 位通道，避免深度缓冲精度不足与兼容性限制
export const PACK_DEPTH_GLSL = /* glsl */ `
vec4 packDepth(float depth) {
  vec4 enc = fract(clamp(depth, 0.0, 0.999999) * vec4(1.0, 255.0, 65025.0, 16581375.0));
  enc -= enc.yzww * vec4(1.0 / 255.0, 1.0 / 255.0, 1.0 / 255.0, 0.0);
  return enc;
}
`;

export const UNPACK_DEPTH_GLSL = /* glsl */ `
float unpackDepth(vec4 c) {
  return dot(c, vec4(1.0, 1.0 / 255.0, 1.0 / 65025.0, 1.0 / 16581375.0));
}
`;

export function makeShadowCamera(sunDir, center = SHADOW_CENTER, radius = SHADOW_RADIUS) {
  const sd = new THREE.Vector3(
    Array.isArray(sunDir) ? sunDir[0] : sunDir.x,
    Array.isArray(sunDir) ? sunDir[1] : sunDir.y,
    Array.isArray(sunDir) ? sunDir[2] : sunDir.z,
  );
  if (sd.lengthSq() < 1e-6) sd.set(0, 1, 0);
  sd.normalize();
  const c = new THREE.Vector3(center[0], center[1], center[2]);
  const cam = new THREE.OrthographicCamera(-radius, radius, radius, -radius, 0.1, 140);
  cam.position.copy(c).addScaledVector(sd, 60);
  if (Math.abs(sd.y) > 0.95) cam.up.set(1, 0, 0);
  else cam.up.set(0, 1, 0);
  cam.lookAt(c);
  cam.updateMatrixWorld(true);
  cam.updateProjectionMatrix();
  return cam;
}

export function makeShadowMatrix(sunDir, center = SHADOW_CENTER, radius = SHADOW_RADIUS) {
  const cam = makeShadowCamera(sunDir, center, radius);
  const bias = new THREE.Matrix4().set(
    0.5, 0, 0, 0.5,
    0, 0.5, 0, 0.5,
    0, 0, 0.5, 0.5,
    0, 0, 0, 1,
  );
  return new THREE.Matrix4().multiply(bias).multiply(cam.projectionMatrix).multiply(cam.matrixWorldInverse);
}

export function createShadowTarget(size = SHADOW_MAP_SIZE) {
  const rt = new THREE.WebGLRenderTarget(size, size, {
    type: THREE.UnsignedByteType,
    format: THREE.RGBAFormat,
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    depthBuffer: true,
    stencilBuffer: false,
  });
  rt.texture.colorSpace = THREE.NoColorSpace;
  return rt;
}

const smoothstep = (a, b, x) => {
  const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

/** 生成地面树影亮度数据：255=全亮，越小越暗。行 iz 对应 z（v=0 → z=-radius）。 */
export function groundShadowData(trees, sunDir, opts = {}) {
  const size = opts.size ?? GROUND_SHADOW_SIZE;
  const radius = opts.radius ?? GROUND_SHADOW_RADIUS;
  const out = new Uint8Array(size * size).fill(255);

  const sx0 = Array.isArray(sunDir) ? sunDir[0] : sunDir.x;
  const sy0 = Array.isArray(sunDir) ? sunDir[1] : sunDir.y;
  const sz0 = Array.isArray(sunDir) ? sunDir[2] : sunDir.z;
  const sl = Math.hypot(sx0, sy0, sz0) || 1;
  const sx = sx0 / sl;
  const sy = sy0 / sl;
  const sz = sz0 / sl;
  if (sy <= 0.05) return out;

  const occ = new Float32Array(size * size);
  const toPix = (w) => ((w / (2 * radius) + 0.5) * size);
  const span = 2 * radius;

  const stampBox = (minX, maxX, minZ, maxZ, fn) => {
    const x0 = Math.max(0, Math.floor(toPix(minX)));
    const x1 = Math.min(size - 1, Math.ceil(toPix(maxX)));
    const z0 = Math.max(0, Math.floor(toPix(minZ)));
    const z1 = Math.min(size - 1, Math.ceil(toPix(maxZ)));
    for (let iz = z0; iz <= z1; iz++) {
      const wz = ((iz + 0.5) / size - 0.5) * span;
      const row = iz * size;
      for (let ix = x0; ix <= x1; ix++) {
        const wx = ((ix + 0.5) / size - 0.5) * span;
        const v = fn(wx, wz);
        if (v > occ[row + ix]) occ[row + ix] = v;
      }
    }
  };

  for (const t of trees) {
    if (!t.crown) continue;
    // 树冠投影（取树冠中心沿太阳反方向落到 y=0 平面）
    const dx = t.crown.x - t.x;
    const dy = t.crown.y - (t.y || 0);
    const dz = t.crown.z - t.z;
    const cpx = t.crown.x - sx * (dy / sy);
    const cpz = t.crown.z - sz * (dy / sy);
    const cr = Math.max(0.3, t.crown.r * 0.95);
    stampBox(cpx - cr * 1.1, cpx + cr * 1.1, cpz - cr * 1.1, cpz + cr * 1.1, (wx, wz) => {
      const d = Math.hypot(wx - cpx, wz - cpz) / cr;
      return 1 - smoothstep(0.55, 1.05, d);
    });

    // 主干投影：从树根到 45% 树高的投影线段
    const rx = t.x;
    const rz = t.z;
    const h45 = t.h * 0.45;
    const tx2 = t.x - sx * (h45 / sy) + dx * 0.45 * 0;
    const tz2 = t.z - sz * (h45 / sy);
    const segX = tx2 - rx;
    const segZ = tz2 - rz;
    const len2 = segX * segX + segZ * segZ || 1e-6;
    const rr = 0.26;
    stampBox(Math.min(rx, tx2) - rr, Math.max(rx, tx2) + rr, Math.min(rz, tz2) - rr, Math.max(rz, tz2) + rr, (wx, wz) => {
      const s = Math.min(1, Math.max(0, ((wx - rx) * segX + (wz - rz) * segZ) / len2));
      const px = rx + segX * s;
      const pz = rz + segZ * s;
      const d = Math.hypot(wx - px, wz - pz) / 0.22;
      return 0.55 * (1 - smoothstep(0.4, 1.0, d));
    });
  }

  for (let i = 0; i < occ.length; i++) {
    out[i] = Math.round(255 * (1 - Math.min(1, occ[i] * 0.85)));
  }
  return out;
}

export const WHITE_SHADOW = new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat);
WHITE_SHADOW.needsUpdate = true;

export function groundShadowTexture(trees, sunDir, opts = {}) {
  const size = opts.size ?? GROUND_SHADOW_SIZE;
  const data = groundShadowData(trees, sunDir, opts);
  const tex = new THREE.DataTexture(data, size, size, THREE.RedFormat, THREE.UnsignedByteType);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.generateMipmaps = false;
  tex.unpackAlignment = 1;
  tex.needsUpdate = true;
  return tex;
}
