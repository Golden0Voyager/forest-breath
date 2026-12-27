import test from 'node:test';
import assert from 'node:assert/strict';
import { createTubeBuffers, bezier3, emitTube, finishTubeBuffers } from '../src/scene/tubes.js';

test('bezier3 返回 n+1 个点并命中起终点', () => {
  const pts = bezier3([0, 0, 0], [1, 2, 0], [2, 0, 0], 6);
  assert.equal(pts.length, 7);
  assert.deepEqual(pts[0], [0, 0, 0]);
  assert.deepEqual(pts[6], [2, 0, 0]);
  assert.ok(pts[3][1] > 0.8);
});

test('emitTube 生成收细、带根部外扩与流量属性的管', () => {
  const out = createTubeBuffers();
  const pts = bezier3([0, 0, 0], [0.3, 1, 0], [0.6, 2, 0], 5);
  emitTube(out, pts, 0.2, 0.02, { tree: [1, 0, 2, 8], seed: 0.4 }, { radial: 7 });
  const buf = finishTubeBuffers(out);
  assert.equal(buf.count, 6 * 7);
  assert.equal(buf.index.length, 5 * 7 * 6);
  assert.equal(buf.tree.length, buf.count * 4);
  assert.equal(buf.bark.length, buf.count * 2);
  assert.equal(buf.flow.length, buf.count * 2);
  let maxI = 0;
  for (const i of buf.index) { assert.ok(i < buf.count); maxI = Math.max(maxI, i); }
  assert.equal(maxI, buf.count - 1);
  for (let i = 0; i < buf.count; i++) {
    const nx = buf.normal[i * 3], ny = buf.normal[i * 3 + 1], nz = buf.normal[i * 3 + 2];
    assert.ok(Math.abs(Math.hypot(nx, ny, nz) - 1) < 1e-3);
    assert.ok(Number.isFinite(buf.position[i * 3 + 1]));
  }
  // 环半径相对各环中心：第一环因根部外扩大于 r0，最后一环接近 r1
  const rAt = (ring, i) => Math.hypot(
    buf.position[(ring * 7 + i) * 3] - pts[ring][0],
    buf.position[(ring * 7 + i) * 3 + 1] - pts[ring][1],
    buf.position[(ring * 7 + i) * 3 + 2] - pts[ring][2],
  );
  assert.ok(rAt(0, 0) > 0.2);
  assert.ok(rAt(5, 0) < 0.04);
  assert.equal(buf.flow[0 * 2], 0);
  assert.ok(buf.flow[(buf.count - 1) * 2] > 0.99);
});

test('finishTubeBuffers 在空缓冲上返回空数组', () => {
  const buf = finishTubeBuffers(createTubeBuffers());
  assert.equal(buf.count, 0);
  assert.equal(buf.indexCount, 0);
});
