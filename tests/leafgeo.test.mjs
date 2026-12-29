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

test('簇卡 V 折几何：6 顶点 4 三角形、法线朝前单位长、外绕序与完整 UV', async () => {
  const { clusterCardGeometry } = await import('../src/scene/leafgeo.js');
  const g = clusterCardGeometry();
  assert.equal(g.count, 6);
  assert.equal(g.position.length, 18);
  assert.equal(g.normal.length, 18);
  assert.equal(g.uv.length, 12);
  assert.equal(g.index.length, 12);

  const uvs = g.uv;
  assert.ok(Math.min(...uvs) === 0 && Math.max(...uvs) === 1, 'UV 应覆盖 [0,1]');

  for (let i = 0; i < g.count; i++) {
    const nx = g.normal[i * 3], ny = g.normal[i * 3 + 1], nz = g.normal[i * 3 + 2];
    assert.ok(nz > 0.5, `法线 z 分量应朝前 ${nz}`);
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-4);
  }

  for (let t = 0; t < g.index.length; t += 3) {
    const i0 = g.index[t] * 3;
    const i1 = g.index[t + 1] * 3;
    const i2 = g.index[t + 2] * 3;
    const ax = g.position[i1] - g.position[i0], ay = g.position[i1 + 1] - g.position[i0 + 1], az = g.position[i1 + 2] - g.position[i0 + 2];
    const bx = g.position[i2] - g.position[i0], by = g.position[i2 + 1] - g.position[i0 + 1], bz = g.position[i2 + 2] - g.position[i0 + 2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    assert.ok(cx * g.normal[i0] + cy * g.normal[i0 + 1] + cz * g.normal[i0 + 2] > 0, '三角形应朝外绕序');
  }
});
