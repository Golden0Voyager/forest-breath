import test from 'node:test';
import assert from 'node:assert/strict';
import * as THREE from 'three';
import { groundShadowData, GROUND_SHADOW_RADIUS, makeShadowMatrix, SHADOW_RADIUS, SHADOW_CENTER, createShadowTarget, disposeShadowTarget } from '../src/scene/shadows.js';

test('groundShadowData：太阳过低或零向量时安全返回全亮', () => {
  for (const sun of [[1, 0.02, 0], [0, 0, 0], [0.5, -1, 0.2]]) {
    const data = groundShadowData([{ x: 0, y: 0, z: 0, h: 10, crown: { x: 0, y: 8, z: 0, r: 3 } }], sun);
    assert.ok(data.every((v) => v === 255));
  }
});

test('makeShadowMatrix 把观察中心映射到阴影裁剪空间内', () => {
  const m = makeShadowMatrix([0, 1, 0], [0, 6, 0], 46);
  const p = new THREE.Vector3(0, 6, 0).applyMatrix4(m);
  for (const c of [p.x, p.y, p.z]) assert.ok(c > 0 && c < 1);
  const far = new THREE.Vector3(100, 6, 0).applyMatrix4(m);
  assert.ok(far.x < 0 || far.x > 1 || far.y < 0 || far.y > 1);
});

test('makeShadowMatrix：更靠近太阳的点深度更小', () => {
  const sun = new THREE.Vector3(0.3, 0.8, -0.52).normalize();
  const m = makeShadowMatrix(sun, [0, 6, 0], 46);
  const a = new THREE.Vector3(0, 0, 0).applyMatrix4(m);
  const b = new THREE.Vector3(0, 12, 0).applyMatrix4(m);
  assert.ok(b.z < a.z);
});

test('groundShadowData：无树全亮，树冠投影中心变暗，远角保持全亮', () => {
  const sun = [0, 1, 0];
  const empty = groundShadowData([], sun);
  assert.equal(empty.length, 256 * 256);
  assert.ok(empty.every((v) => v === 255));

  const tree = { x: 0, y: 0, z: 0, h: 10, crown: { x: 0, y: 10, z: 0, r: 3 } };
  const data = groundShadowData([tree], sun);
  const at = (x, z) => {
    const size = 256;
    const ix = Math.min(size - 1, Math.max(0, Math.floor((x / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size)));
    const iz = Math.min(size - 1, Math.max(0, Math.floor((z / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size)));
    return data[iz * size + ix];
  };
  assert.ok(at(0, 0) < 160, '树冠正下方应被树影压暗');
  assert.equal(at(35, 35), 255, '远处角落应不受影响');
});

test('groundShadowData：斜射太阳把树影推离树根', () => {
  const sun = [0.6, 0.6, 0];
  const tree = { x: 0, y: 0, z: 0, h: 8, crown: { x: 0, y: 8, z: 0, r: 2.5 } };
  const data = groundShadowData([tree], sun);
  const size = 256;
  const at = (x, z) => {
    const ix = Math.floor((x / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size);
    const iz = Math.floor((z / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size);
    return data[iz * size + ix];
  };
  assert.ok(at(-8, 0) < 200);
  assert.ok(at(-8, 0) < at(8, 0));
});

test('静态实时阴影范围收紧到 34m 以提升叶隙影纹素精度', () => {
  assert.equal(SHADOW_RADIUS, 34);
  assert.deepEqual(Array.from(SHADOW_CENTER), [0, 4, 0]);
});

test('createShadowTarget 配置硬件 PCF 深度纹理（LessEqualCompare + LinearFilter、非 MSAA）', () => {
  const rt = createShadowTarget(64);
  assert.equal(rt.width, 64);
  assert.equal(rt.height, 64);
  assert.ok(rt.depthTexture && rt.depthTexture.isDepthTexture === true, '必须挂 depthTexture');
  assert.equal(rt.depthTexture.compareFunction, THREE.LessEqualCompare);
  assert.equal(rt.depthTexture.minFilter, THREE.LinearFilter);
  assert.equal(rt.depthTexture.magFilter, THREE.LinearFilter);
  assert.equal(rt.depthTexture.generateMipmaps, false);
  assert.ok(!rt.samples, '不应开启 MSAA');
  disposeShadowTarget(rt);
});

test('disposeShadowTarget：null 安全、先释放 depthTexture 再释放 rt、单步异常不阻断后续清理', () => {
  assert.doesNotThrow(() => disposeShadowTarget(null));
  assert.doesNotThrow(() => disposeShadowTarget(undefined));

  const calls = [];
  disposeShadowTarget({
    depthTexture: { dispose: () => calls.push('dt') },
    dispose: () => calls.push('rt'),
  });
  assert.deepEqual(calls, ['dt', 'rt']);

  const calls2 = [];
  assert.doesNotThrow(() => disposeShadowTarget({
    depthTexture: { dispose: () => { throw new Error('simulated dt dispose failure'); } },
    dispose: () => calls2.push('rt'),
  }));
  assert.deepEqual(calls2, ['rt']);
});

test('shadows.js 不再导出旧版 RGBA 白纹理与深度 pack/unpack GLSL 死代码', async () => {
  const mod = await import('../src/scene/shadows.js');
  assert.ok(!('WHITE_RGBA' in mod), '旧版 WHITE_RGBA 死代码应已移除（实时阴影统一用带 compareFunction 的 DepthTexture）');
  assert.ok(!('PACK_DEPTH_GLSL' in mod), '旧版 PACK_DEPTH_GLSL 死代码应已移除');
  assert.ok(!('UNPACK_DEPTH_GLSL' in mod), '旧版 UNPACK_DEPTH_GLSL 死代码应已移除');
  assert.equal(typeof mod.createShadowTarget, 'function');
  assert.equal(typeof mod.createShadowFallbackTarget, 'function');
  assert.equal(typeof mod.disposeShadowTarget, 'function');
});
