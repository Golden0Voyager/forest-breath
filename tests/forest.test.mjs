import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForest, SPECIES, crownAO, lodTier } from '../src/scene/forest.js';
import { creekX } from '../src/scene/terrain.js';

const ALL = Object.keys(SPECIES);
const finite = (arr) => { for (const v of arr) assert.ok(Number.isFinite(v)); };

test('lodTier 按距离分三档', () => {
  assert.equal(lodTier(5), 0);
  assert.equal(lodTier(16), 1);
  assert.equal(lodTier(40), 2);
});

test('crownAO 范围正确且外层顶部比中心亮', () => {
  const c = { x: 0, y: 10, z: 0, r: 3 };
  const inner = crownAO(c, 0, 10, 0);
  const outer = crownAO(c, 0, 13, 0);
  assert.ok(inner >= 0.35 && inner <= 1);
  assert.ok(outer >= 0.35 && outer <= 1);
  assert.ok(outer > inner);
});

for (const id of ALL) {
  test(`${id}: high 档近景有 D0/松针交叉卡，中远景有叶簇卡片`, () => {
    const d = buildForest(id, 1, false, 'high');
    assert.ok(d.trees.length > 0);
    assert.ok(d.trunks.count > 0 && d.trunks.index.length > 0);
    assert.equal(d.trunks.position.length, d.trunks.count * 3);
    finite(d.trunks.position); finite(d.trunks.normal);
    let maxI = 0;
    for (const i of d.trunks.index) maxI = Math.max(maxI, i);
    assert.ok(maxI < d.trunks.count);
    assert.ok(d.clusters.count > 0);
    if (id === 'pine') {
      assert.equal(d.leaves.count, 0);
      let crossed = 0;
      for (const k of d.clusters.kind) if (k === 2) crossed++;
      assert.ok(crossed > 0);
    } else {
      assert.ok(d.leaves.count > 0);
    }
    for (let i = 0; i < d.leaves.count; i++) {
      const ao = d.leaves.params[i * 4 + 2];
      assert.ok(ao >= 0.3 && ao <= 1);
    }
    for (let i = 0; i < d.clusters.count; i++) {
      const ao = d.clusters.params[i * 4 + 3];
      assert.ok(ao >= 0.3 && ao <= 1);
    }
    assert.ok(d.stats.tubeVerts === d.trunks.count);
  });

  test(`${id}: medium/low 档无 D0 叶片与实时交叉卡，仍有叶簇卡片`, () => {
    for (const tier of ['medium', 'low']) {
      const d = buildForest(id, tier === 'low' ? 0.45 : 0.75, false, tier);
      assert.equal(d.leaves.count, 0);
      assert.ok(d.clusters.count > 0);
      for (const k of d.clusters.kind) assert.ok(k === 0 || k === 1);
    }
  });

  test(`${id}: 确定性生成且落叶非空`, () => {
    const a = buildForest(id, 1, false, 'high');
    const b = buildForest(id, 1, false, 'high');
    assert.deepEqual(a.leaves.center, b.leaves.center);
    assert.deepEqual(a.clusters.center, b.clusters.center);
    assert.ok(a.litter.count > 0);
    finite(a.litter.center);
  });

  test(`${id}: tree.crown 契约、参数有限性与 q=0 保底`, () => {
    const d = buildForest(id, 1, true, 'high');
    finite(d.leaves.params);
    finite(d.clusters.params);
    for (const t of d.trees) {
      assert.ok(t.crown && t.crown.r > 0);
      for (const k of ['x', 'y', 'z', 'r']) assert.ok(Number.isFinite(t.crown[k]));
    }
    for (let i = 0; i < d.litter.count; i++) {
      const x = d.litter.center[i * 3];
      const z = d.litter.center[i * 3 + 2];
      assert.ok(Math.abs(x - creekX(z)) >= 2.4, '溪沟内不应摆落叶');
    }
    const z = buildForest(id, 0, true, 'low');
    assert.ok(z.clusters.count > 0, 'q=0 时树冠也不能完全光秃');
  });
}
