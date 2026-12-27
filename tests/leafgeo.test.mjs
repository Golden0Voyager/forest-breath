import test from 'node:test';
import assert from 'node:assert/strict';
import { leafGeometryData } from '../src/scene/leafgeo.js';

test('弯曲叶片网格：顶点/索引数量、范围、弯曲与单位法线', () => {
  const g = leafGeometryData();
  assert.equal(g.count, 12);
  assert.equal(g.position.length, 36);
  assert.equal(g.normal.length, 36);
  assert.equal(g.uv.length, 24);
  assert.equal(g.index.length, 6 * 6);
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (let i = 0; i < g.count; i++) {
    const x = g.position[i * 3];
    const y = g.position[i * 3 + 1];
    const z = g.position[i * 3 + 2];
    assert.ok(x >= -0.5 && x <= 0.5 && y >= -0.5 && y <= 0.5);
    assert.ok(g.uv[i * 2] >= 0 && g.uv[i * 2] <= 1);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
    const nl = Math.hypot(g.normal[i * 3], g.normal[i * 3 + 1], g.normal[i * 3 + 2]);
    assert.ok(Math.abs(nl - 1) < 1e-3);
  }
  assert.ok(Math.abs(maxZ - minZ) > 0.03, '叶片应有可见弯曲');
  for (const i of g.index) assert.ok(i < g.count);
});
