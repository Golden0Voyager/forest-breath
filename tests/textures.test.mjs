import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterLayout, TEXTURE_SIZES } from '../src/scene/textures.js';

const COUNTS = { bamboo: 5, maple: 6, pine: 7, birch: 7, broadleaf: 6 };

for (const [shape, n] of Object.entries(COUNTS)) {
  test(`${shape}: 叶簇卡片布局确定、数量正确且不越界`, () => {
    const a = clusterLayout(shape);
    const b = clusterLayout(shape);
    assert.equal(a.length, n);
    assert.deepEqual(a, b);
    for (const leaf of a) {
      assert.ok(Math.abs(leaf.x) <= 0.5 && Math.abs(leaf.y) <= 0.5);
      assert.ok(leaf.scale > 0.2 && leaf.scale <= 0.62);
      assert.ok(leaf.shade >= 0.7 && leaf.shade <= 1.0);
    }
  });
}

test('纹理分辨率档位齐全', () => {
  assert.deepEqual(TEXTURE_SIZES, { high: 1024, medium: 1024, low: 512 });
});
