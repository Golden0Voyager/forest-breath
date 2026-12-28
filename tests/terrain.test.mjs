import test from 'node:test';
import assert from 'node:assert/strict';
import { buildGroundGeometry, groundY } from '../src/scene/terrain.js';

test('非均匀地面网格：高度贴合 groundY、法线朝上、面数远低于 8 万、近处更密', () => {
  const g = buildGroundGeometry();
  const count = g.position.length / 3;
  assert.equal(count, 113 * 113);
  assert.equal(g.index.length / 3, 112 * 112 * 2);
  assert.ok(g.index.length / 3 < 30000, `三角形数 ${g.index.length / 3} 应远小于原 80000`);

  for (let i = 0; i < count; i++) {
    const x = g.position[i * 3], y = g.position[i * 3 + 1], z = g.position[i * 3 + 2];
    assert.ok(Math.abs(y - groundY(x, z)) < 1e-6, '地面顶点高度须精确等于 groundY');
    const nx = g.normal[i * 3], ny = g.normal[i * 3 + 1], nz = g.normal[i * 3 + 2];
    assert.ok(ny > 0.5, `地面法线应朝上 ny=${ny}`);
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-3, '法线须单位化');
    assert.ok(g.uv[i * 2] >= 0 && g.uv[i * 2] <= 1 && g.uv[i * 2 + 1] >= 0 && g.uv[i * 2 + 1] <= 1);
  }

  let maxI = 0;
  for (const idx of g.index) {
    assert.ok(Number.isInteger(idx) && idx >= 0);
    if (idx > maxI) maxI = idx;
  }
  assert.ok(maxI < count);

  // 原点附近的 x 向相邻间距（row=56 的中心附近）应远小于外圈且 < 0.8m
  const xAt = (col) => g.position[(56 * 113 + col) * 3];
  const dxCenter = Math.abs(xAt(56) - xAt(57));
  assert.ok(dxCenter < 0.8, `中心网格间距 ${dxCenter} 应 < 0.8m`);
  const dxEdge = Math.abs(xAt(0) - xAt(1));
  assert.ok(dxEdge > dxCenter * 8, '外圈网格间距应明显大于中心间距（非均匀加密）');
});
