import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterLayout, TEXTURE_SIZES, textureCacheKey, packNormalShadeBuffer } from '../src/scene/textures.js';
import { clusterSpec } from '../src/scene/leafspec.js';

const SHAPES = ['bamboo', 'pine', 'maple', 'birch', 'broadleaf'];

for (const shape of SHAPES) {
  test(`${shape}: clusterLayout 直接对应喷雾规格 leaves`, () => {
    const spec = clusterSpec(shape);
    const a = clusterLayout(shape);
    assert.deepEqual(a, spec.leaves);
    assert.equal(a.length, spec.leaves.length);
    assert.ok(a.length >= 16 && a.length <= 30);
  });
}

test('纹理分辨率档位齐全', () => {
  assert.deepEqual(TEXTURE_SIZES, { high: 1024, medium: 1024, low: 512 });
});

test('textureCacheKey 所有纹理族与树种尺寸组合两两不撞键', () => {
  const keys = [];
  for (const s of SHAPES) {
    for (const z of [512, 1024]) {
      for (const family of ['leaf', 'bark', 'barkTwig', 'cluster']) keys.push(textureCacheKey(family, s, z));
    }
  }
  keys.push(textureCacheKey('groundDetail', '', 1024));
  keys.push(textureCacheKey('groundDetail', '', 512));
  keys.push(textureCacheKey('noise', '', 256));
  assert.equal(new Set(keys).size, keys.length, '存在纹理缓存键冲突');
  assert.equal(textureCacheKey('leaf', 'maple', 1024), 'leaf:maple:1024');
  assert.equal(textureCacheKey('noise', '', 0), 'noise:256');
});

test('packNormalShadeBuffer 行翻转正确且 alpha 取覆盖率画布 R 通道', () => {
  const cn = new Uint8Array([
    10, 110, 60, 255,   20, 120, 70, 255,
    30, 130, 80, 255,   40, 140, 90, 255,
  ]);
  const ca = new Uint8Array([
    1, 0, 0, 1,   2, 0, 0, 2,
    3, 0, 0, 3,   4, 0, 0, 4,
  ]);
  const out = packNormalShadeBuffer(cn, ca, 2);
  assert.ok(out instanceof Uint8Array);
  assert.equal(out.length, 16);
  // 输出行 0 应对应画布底行（像素 30 与 40）
  assert.equal(out[0], 30);
  assert.equal(out[4], 40);
  assert.equal(out[3], 3);
  assert.equal(out[7], 4);
  assert.equal(out[1], 130);
  // 输出行 1 对应画布顶行（像素 10 与 20）
  assert.equal(out[8], 10);
  assert.equal(out[12], 20);
  assert.equal(out[11], 1);
  assert.equal(out[15], 2);
});
