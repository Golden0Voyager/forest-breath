import test from 'node:test';
import assert from 'node:assert/strict';
import { ACES_GLSL_SNIPPET, acesFilmicJS } from '../src/scene/post.js';
import { makeShared, COMMON, WIND_GLSL } from '../src/scene/glsl.js';

// 独立参考实现：直接按 Three r188 tonemapping_pars_fragment.glsl.js 的矩阵列向量手写计算（不调用 post.js 的任何函数）
function refMulMat3Cols(c0, c1, c2, v) {
  return [
    c0[0] * v[0] + c1[0] * v[1] + c2[0] * v[2],
    c0[1] * v[0] + c1[1] * v[1] + c2[1] * v[2],
    c0[2] * v[0] + c1[2] * v[1] + c2[2] * v[2],
  ];
}

function refAces(color, exposure) {
  const scaled = color.map((x) => (x * exposure) / 0.6);
  const v1 = refMulMat3Cols(
    [0.59719, 0.076, 0.0284],
    [0.35458, 0.90834, 0.13383],
    [0.04823, 0.01566, 0.83777],
    scaled,
  );
  const fit = v1.map((x) => {
    const a = x * (x + 0.0245786) - 0.000090537;
    const b = x * (0.983729 * x + 0.432951) + 0.238081;
    return a / b;
  });
  const out = refMulMat3Cols(
    [1.60475, -0.10208, -0.00327],
    [-0.53108, 1.10813, -0.07276],
    [-0.07367, -0.00605, 1.07602],
    fit,
  );
  return out.map((x) => Math.min(1, Math.max(0, x)));
}

test('acesFilmicJS 与 Three r188 内置 ACES 公式参考逐项一致（含仅一次 exposure/0.6）', () => {
  const cases = [
    [0, 0, 0],
    [0.18, 0.18, 0.18],
    [0.5, 0.8, 1.2],
    [1, 0.4, 0.2],
    [4, 2, 1],
    [12, 10, 8],
    [0.02, 0.3, 0.05],
    [2.5, 0.1, 3.3],
    [0.9, 0.9, 0.9],
    [0.001, 0.002, 0.003],
  ];
  const exposures = [0.94, 1.0, 1.1];
  for (const col of cases) {
    for (const exp of exposures) {
      const a = acesFilmicJS(col, exp);
      const r = refAces(col, exp);
      for (let i = 0; i < 3; i++) {
        assert.ok(Math.abs(a[i] - r[i]) < 1e-6, `ACES 不一致 col=${col} exp=${exp} 通道 ${i}: ${a[i]} vs ${r[i]}`);
      }
    }
  }
});

test('ACES_GLSL_SNIPPET 包含完整 ACES 矩阵与单次曝光及 sRGB 转换常量', () => {
  assert.ok(ACES_GLSL_SNIPPET.includes('vec3 acesFilmicExact('));
  assert.ok(ACES_GLSL_SNIPPET.includes('/ 0.6'));
  assert.ok(ACES_GLSL_SNIPPET.includes('vec3 linearToSrgbExact('));
  assert.ok(ACES_GLSL_SNIPPET.includes('0.0031308'));
  assert.ok(ACES_GLSL_SNIPPET.includes('0.59719'));
  assert.ok(ACES_GLSL_SNIPPET.includes('1.60475'));
  assert.ok(ACES_GLSL_SNIPPET.includes('0.0245786'));
});

test('makeShared 纯 Node 可调用且阴影/噪声纹理初始为 null', () => {
  const sh = makeShared();
  assert.equal(sh.uShadowMap.value, null);
  assert.equal(sh.uNoiseTex.value, null);
  assert.equal(sh.uShadowTexel.value, 1 / 2048);
});

test('COMMON 与 WIND_GLSL 统一声明无重复、使用硬件 PCF 且无手动 unpack', () => {
  assert.equal(COMMON.split('uniform float uTime').length - 1, 1, 'uTime 不得重复声明');
  assert.equal(COMMON.split('float hash12(').length - 1, 1, 'hash12 定义只能一次');
  assert.equal(COMMON.split('vec3 swayOffset(').length - 1, 1, 'swayOffset 定义只能一次');
  assert.equal(COMMON.split('uniform float uWind').length - 1, 1, 'uWind 不得重复声明');
  assert.ok(COMMON.includes('uniform sampler2DShadow uShadowMap'));
  assert.ok(COMMON.includes('uniform sampler2D uNoiseTex'));
  assert.ok(COMMON.includes('texture(uShadowMap, vec3('));
  assert.ok(!COMMON.includes('unpackDepth'), '不得残留 unpackDepth');
  assert.ok(!COMMON.includes('UNPACK_DEPTH'), '不得残留 UNPACK_DEPTH');
  assert.ok(WIND_GLSL.includes('* 0.55'), 'swayOffset 幅度应收敛到 0.55 保持静态阴影附着');
});
