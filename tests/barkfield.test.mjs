import test from 'node:test';
import assert from 'node:assert/strict';
import { barkHeightAt, barkFieldData, barkTileHeight, heightToNormalRGBA } from '../src/scene/barkfield.js';

const SPECIES = ['bamboo', 'pine', 'maple', 'birch', 'broadleaf'];

test('树皮高度场在 u 与 v 方向均严格周期 1', () => {
  const samples = [-0.3, -0.001, 0, 0.123456, 0.25, 0.4999, 0.5, 0.5001, 0.75, 0.999, 1.0, 1.3];
  for (const s of SPECIES) {
    for (let i = 0; i < samples.length; i++) {
      const u = samples[i];
      const v = samples[(i * 5 + 3) % samples.length];
      const h = barkHeightAt(s, u, v);
      assert.ok(Number.isFinite(h));
      assert.ok(Math.abs(h - barkHeightAt(s, u + 1, v)) < 1e-9, `${s} u 方向不周期 u=${u}`);
      assert.ok(Math.abs(h - barkHeightAt(s, u, v + 1)) < 1e-9, `${s} v 方向不周期 v=${v}`);
    }
  }
});

test('树皮纵向 tile 物理高度：竹恰含 2 节（1.1m）其余 1.4m', () => {
  assert.equal(barkTileHeight('bamboo'), 1.1);
  for (const s of ['pine', 'maple', 'birch', 'broadleaf']) assert.equal(barkTileHeight(s), 1.4);
});

test('竹节位置固定在 s=0.55m 整数倍对应纹理 v 的 0 或 0.5 处', () => {
  // 沿竹秆 uv.y = s（vBarkUv.y = s/1.1），节点在纹理 v = 0 与 0.5 → s = 0.55*k
  // 用高度场的节沟下凹验证：s = 0.55 与 s = 1.1 处高度应低于节间中点 s = 0.275、0.825 处
  for (const k of [2, 3, 4, 5]) {
    const sNode = 0.55 * k;
    const sMid = sNode + 0.275;
    const hNode = barkHeightAt('bamboo', 0.3, sNode / 1.1);
    const hMid = barkHeightAt('bamboo', 0.3, sMid / 1.1);
    assert.ok(hNode < hMid - 0.2, `竹节 s=${sNode} 应明显下凹 hNode=${hNode} hMid=${hMid}`);
  }
});

for (const s of SPECIES) {
  test(`${s}: barkFieldData 通道范围、确定性与速度`, () => {
    const t0 = performance.now();
    const a = barkFieldData(s, 128);
    const dt = performance.now() - t0;
    const b = barkFieldData(s, 128);
    assert.deepEqual(a, b, '两次生成必须确定一致');
    assert.equal(a.size, 128);
    assert.ok(a.data instanceof Uint8Array && a.data.length === 128 * 128 * 4);
    assert.ok(dt < 1500, `生成过慢 ${dt}ms`);

    let nonNeutralNormal = 0;
    for (let i = 0; i < a.data.length; i += 4) {
      assert.ok(a.data[i + 3] >= 130, `AO 通道过低 ${a.data[i + 3]}`);
      if (Math.abs(a.data[i] - 128) > 2 || Math.abs(a.data[i + 1] - 128) > 2) nonNeutralNormal++;
    }
    assert.ok(nonNeutralNormal > 128 * 128 * 0.3, '法线通道不应恒为中性 128');
  });
}

test('松皮有裂隙深色调与鳞心中色调，桦皮白底为主且有深色皮孔点', () => {
  const pine = barkFieldData('pine', 128).data;
  let hasCrack = false;
  let hasPlate = false;
  for (let i = 2; i < pine.length; i += 4) {
    if (pine[i] < 90) hasCrack = true;
    if (pine[i] > 60 && pine[i] < 160) hasPlate = true;
  }
  assert.ok(hasCrack && hasPlate, `松 tone 分布不对 crack=${hasCrack} plate=${hasPlate}`);

  const birch = barkFieldData('birch', 128).data;
  let whiteCount = 0;
  let hasLenticel = false;
  for (let i = 2; i < birch.length; i += 4) {
    if (birch[i] < 80) whiteCount++;
    if (birch[i] > 180) hasLenticel = true;
  }
  assert.ok(whiteCount > 128 * 128 * 0.65, `桦白底占比不足 ${whiteCount / (128 * 128)}`);
  assert.ok(hasLenticel, '桦应有横向深色皮孔');
});

test('法线打包环绕差分在任意循环平移下不变（平移半周期后法线逐像素一致）', () => {
  const S = 64;
  const T = new Float32Array(S * S).fill(0.5);
  const A = new Float32Array(S * S).fill(0.9);
  const H = new Float32Array(S * S);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      // 含 u/v 混合频率的非对称周期场（平移后边界位置完全不同，若用 clamp 而非 wrap 会立刻不一致）
      H[y * S + x] = Math.cos((2 * Math.PI * 3 * x) / S + 0.7 * Math.sin((2 * Math.PI * y) / S)) + 0.5 * Math.cos((2 * Math.PI * 5 * y) / S);
    }
  }
  const shift = (arr, dx, dy) => {
    const out = new Float32Array(S * S);
    for (let y = 0; y < S; y++) {
      for (let x = 0; x < S; x++) out[y * S + x] = arr[((y + dy) % S) * S + ((x + dx) % S)];
    }
    return out;
  };
  const base = heightToNormalRGBA(H, T, A, S, 3);
  const shifted = heightToNormalRGBA(shift(H, 17, 31), T, A, S, 3);
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const srcIdx = (((y + 31) % S) * S + ((x + 17) % S)) * 4;
      const dstIdx = (y * S + x) * 4;
      assert.equal(shifted[dstIdx], base[srcIdx], `平移后 R 通道在 (${x},${y}) 不一致，存在非环绕差分`);
      assert.equal(shifted[dstIdx + 1], base[srcIdx + 1], `平移后 G 通道在 (${x},${y}) 不一致`);
    }
  }
});

test('barkTwigFieldData 竹侧枝无粗竹节深沟且确定性缓存', async () => {
  const { barkTwigFieldData } = await import('../src/scene/barkfield.js');
  const a = barkTwigFieldData('bamboo', 128);
  const b = barkTwigFieldData('bamboo', 128);
  assert.equal(a.data.length, 128 * 128 * 4);
  assert.deepEqual(a, b);
  // 侧枝不含深节沟：tone B 通道最大值不应出现竹节深沟的极暗值（竹节 culm B 接近 0.9*255）
  let maxB = 0;
  for (let i = 2; i < a.data.length; i += 4) if (a.data[i] > maxB) maxB = a.data[i];
  assert.ok(maxB < 200, `竹侧枝纹理出现疑似竹节环暗色 tone B max=${maxB}`);

  const nonBamboo = barkTwigFieldData('maple', 128);
  const mapleMain = barkFieldData('maple', 128);
  assert.equal(nonBamboo, mapleMain, '非竹树种的侧枝纹理直接复用主树皮数据');
});
