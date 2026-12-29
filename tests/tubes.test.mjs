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
  assert.equal(buf.count, 6 * (7 + 1));
  assert.equal(buf.index.length, 5 * 7 * 6);
  assert.equal(buf.tree.length, buf.count * 4);
  assert.equal(buf.bark.length, buf.count * 4);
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
    buf.position[(ring * 8 + i) * 3] - pts[ring][0],
    buf.position[(ring * 8 + i) * 3 + 1] - pts[ring][1],
    buf.position[(ring * 8 + i) * 3 + 2] - pts[ring][2],
  );
  assert.ok(rAt(0, 0) > 0.2);
  assert.ok(rAt(5, 0) < 0.04);
  assert.equal(buf.flow[0 * 2], 0);
  assert.ok(buf.flow[(buf.count - 1) * 2] > 0.99);

  // 接缝两端顶点（k=0 与 k=7）位置/法线重合，u 分别为 0 与 1
  for (let r = 0; r < 6; r++) {
    const a = r * 8;
    const b = r * 8 + 7;
    assert.equal(buf.uv[a * 2], 0);
    assert.ok(Math.abs(buf.uv[b * 2] - 1) < 1e-6);
    for (let c = 0; c < 3; c++) {
      assert.ok(Math.abs(buf.position[a * 3 + c] - buf.position[b * 3 + c]) < 1e-6);
      assert.ok(Math.abs(buf.normal[a * 3 + c] - buf.normal[b * 3 + c]) < 1e-6);
    }
  }

  // 接缝四边形 u 不回折，且三角形绕序朝外
  for (let t = 0; t < buf.index.length; t += 6) {
    const ua = buf.uv[buf.index[t] * 2];
    const ub = buf.uv[buf.index[t + 1] * 2];
    assert.ok(ub >= ua - 1e-6, `接缝 u 不得回绕：ua=${ua}, ub=${ub}`);
    assert.ok(ub - ua <= 1 / 7 + 1e-6);
  }
  for (let t = 0; t < buf.index.length; t += 3) {
    const i0 = buf.index[t] * 3;
    const i1 = buf.index[t + 1] * 3;
    const i2 = buf.index[t + 2] * 3;
    const ax = buf.position[i1] - buf.position[i0];
    const ay = buf.position[i1 + 1] - buf.position[i0 + 1];
    const az = buf.position[i1 + 2] - buf.position[i0 + 2];
    const bx = buf.position[i2] - buf.position[i0];
    const by = buf.position[i2 + 1] - buf.position[i0 + 1];
    const bz = buf.position[i2 + 2] - buf.position[i0 + 2];
    const cx = ay * bz - az * by;
    const cy = az * bx - ax * bz;
    const cz = ax * by - ay * bx;
    assert.ok(cx * buf.normal[i0] + cy * buf.normal[i0 + 1] + cz * buf.normal[i0 + 2] > 0);
  }
});

test('finishTubeBuffers 在空缓冲上返回空数组', () => {
  const buf = finishTubeBuffers(createTubeBuffers());
  assert.equal(buf.count, 0);
  assert.equal(buf.indexCount, 0);
});

test('bark 属性为 [seed, flare, radius, culm] 四分量且 radius 等于含外扩的实际环半径', () => {
  const out = createTubeBuffers();
  const pts = bezier3([0, 0, 0], [0.2, 1, 0], [0.4, 2, 0], 3);
  emitTube(out, pts, 0.2, 0.05, { tree: [0, 0, 0, 2], seed: 0.25, culm: 0 }, { radial: 7, rootFlare: 0.5 });
  emitTube(out, pts, 0.2, 0.05, { tree: [0, 0, 0, 2], seed: 0.6 }, { radial: 5 });
  const buf = finishTubeBuffers(out);
  assert.equal(buf.bark.length, buf.count * 4);

  // 第一根管：6 环 × 8 顶点，culm=0，radius 分量与顶点实际到环中心距离一致
  for (let r = 0; r < 4; r++) {
    for (let k = 0; k < 7; k++) {
      const vi = r * 8 + k;
      assert.ok(Math.abs(buf.bark[vi * 4] - 0.25) < 1e-6, 'seed 分量');
      assert.equal(buf.bark[vi * 4 + 3], 0, '显式 culm=0 应写出 0');
      const dist = Math.hypot(
        buf.position[vi * 3] - pts[r][0],
        buf.position[vi * 3 + 1] - pts[r][1],
        buf.position[vi * 3 + 2] - pts[r][2],
      );
      assert.ok(Math.abs(buf.bark[vi * 4 + 2] - dist) < 1e-4, `radius 分量 ${buf.bark[vi * 4 + 2]} 与实际环半径 ${dist} 不符`);
    }
  }
  // 第二根管紧接其后：默认 culm=1
  const base2 = 4 * 8;
  for (let k = 0; k < 5; k++) assert.equal(buf.bark[(base2 + k) * 4 + 3], 1, '默认 culm 应为 1');
});

test('树皮环周重复数 barkRep 每根管固定整数，与管间/环间半径变化无关（防环间非整数 UV 接缝）', () => {
  const out = createTubeBuffers();
  const n1 = 9, radial = 5;
  const pts1 = [];
  for (let i = 0; i < n1; i++) pts1.push([0, i * 0.5, 0]);
  emitTube(out, pts1, 0.32, 0.06, { tree: [0, 0, 0, 10], seed: 0.2, culm: 1 }, { radial, rootFlare: 0.9 });
  const firstTubeVerts = n1 * (radial + 1);
  const pts2 = [];
  for (let i = 0; i < 6; i++) pts2.push([2, i * 0.4, 0]);
  emitTube(out, pts2, 0.11, 0.03, { tree: [2, 0, 0, 6], seed: 0.7, culm: 0 }, { radial: 4, rootFlare: 0.5 });
  const f = finishTubeBuffers(out);

  assert.ok(f.barkRep instanceof Float32Array, 'finishTubeBuffers 须导出 barkRep Float32Array');
  assert.equal(f.barkRep.length, f.position.length / 3, 'barkRep 每顶点一个值');
  for (const v of f.barkRep) assert.ok(Number.isInteger(v) && v >= 1, `barkRep 须为 >=1 整数，实测 ${v}`);

  // 第一根管所有环（含接缝列）共享同一 reps，即使环半径从 0.32*(1+0.9) 收到 0.06 变化巨大
  const rep1 = f.barkRep[0];
  for (let i = 0; i < firstTubeVerts; i++) assert.equal(f.barkRep[i], rep1, `第 ${i} 个顶点 barkRep 与本管不一致（环间会插出非整数 UV）`);
  assert.equal(rep1, Math.max(1, Math.floor((2 * Math.PI * 0.32) / 0.55 + 0.5)));

  const rep2 = f.barkRep[firstTubeVerts];
  for (let i = firstTubeVerts; i < f.barkRep.length; i++) assert.equal(f.barkRep[i], rep2, '第二根管内部 barkRep 应恒定');
  assert.equal(rep2, Math.max(1, Math.floor((2 * Math.PI * 0.11) / 0.55 + 0.5)));
});
