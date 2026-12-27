import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForest, SPECIES } from '../src/scene/forest.js';

for (const id of Object.keys(SPECIES)) {
  test(`${id}: 生成结果确定、数量非零且数值有限`, () => {
    const a = buildForest(id, 1, false);
    const b = buildForest(id, 1, false);
    assert.ok(a.trees.length > 0);
    assert.ok(a.trunk.count > 0);
    assert.ok(a.leaf.count > 0);
    assert.equal(a.trunk.matrix.length, a.trunk.count * 16);
    assert.deepEqual(a.leaf.center, b.leaf.center);
    for (const v of a.leaf.center) assert.ok(Number.isFinite(v));
  });
}
