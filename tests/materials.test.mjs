import test from 'node:test';
import assert from 'node:assert/strict';
import { createMaterials } from '../src/scene/materials.js';
import { makeShared, COMMON } from '../src/scene/glsl.js';

const sh = makeShared();
const m = createMaterials(sh);

function varyingsOf(src) {
  const out = new Set();
  const re = /varying\s+\w+\s+(\w+)\s*;/g;
  let mt;
  while ((mt = re.exec(src)) !== null) out.add(mt[1]);
  return [...out].sort();
}

test('叶片/簇卡/飘叶关闭 alphaToCoverage 且材质键集合完整', () => {
  for (const k of ['leaf', 'cluster', 'falling']) assert.equal(m[k].alphaToCoverage, false, `${k} 不应开启 alphaToCoverage`);
  for (const key of ['sky', 'ground', 'water', 'trunk', 'leaf', 'cluster', 'falling', 'grass', 'rain', 'shaft', 'mist', 'motes', 'fireflies', 'shadowSolid', 'shadowLeaf', 'shadowCluster']) {
    assert.ok(m[key], `缺少材质 ${key}`);
  }
});

test('uUvRect 仅簇卡与簇卡阴影持有且为 Vector4', () => {
  assert.ok(m.cluster.uniforms.uUvRect.value.isVector4);
  assert.ok(m.shadowCluster.uniforms.uUvRect.value.isVector4);
  assert.equal(m.leaf.uniforms.uUvRect, undefined);
  assert.equal(m.shadowLeaf.uniforms.uUvRect, undefined);
  assert.ok(m.cluster.vertexShader.includes('uUvRect.xy + uv * uUvRect.zw'));
  assert.ok(m.shadowCluster.vertexShader.includes('uUvRect.xy + uv * uUvRect.zw'));
});

test('LEAF_FRAG 的 9 个 varyings 与三个共用它的顶点着色器完全一致', () => {
  const f = varyingsOf(m.leaf.fragmentShader);
  assert.equal(f.length, 9, `LEAF_FRAG varyings 应为 9 个，实际 ${f.join(',')}`);
  for (const mat of [m.leaf, m.cluster, m.falling]) {
    assert.deepEqual(varyingsOf(mat.vertexShader), f);
    assert.equal(mat.fragmentShader, m.leaf.fragmentShader, '三者必须共用同一个 LEAF_FRAG');
  }
});

test('其它材质对（树干/地面/草）顶点与片元 varying 声明一致', () => {
  for (const k of ['trunk', 'ground', 'grass', 'water']) {
    assert.deepEqual(varyingsOf(m[k].vertexShader), varyingsOf(m[k].fragmentShader), `${k} varyings 不匹配`);
  }
});

test('所有含 COMMON 的材质都具备全部 COMMON uniform（含 uNoiseTex 与 uShadowMap）', () => {
  const commonUniforms = [];
  const re = /uniform\s+\w+\s+(\w+)\s*(?:\[\d+\])?\s*;/g;
  let mt;
  while ((mt = re.exec(COMMON)) !== null) commonUniforms.push(mt[1]);
  assert.ok(commonUniforms.includes('uNoiseTex'));
  assert.ok(commonUniforms.includes('uShadowMap'));
  for (const u of commonUniforms) assert.ok(u in sh, `makeShared 缺少 ${u}`);

  const withCommon = ['sky', 'ground', 'water', 'trunk', 'leaf', 'cluster', 'falling', 'grass', 'rain', 'shaft', 'mist', 'motes', 'fireflies'];
  for (const k of withCommon) {
    for (const u of commonUniforms) {
      assert.ok(u in m[k].uniforms, `${k} 材质 uniforms 缺少 COMMON uniform ${u}`);
    }
  }
});

test('uAspect 在叶顶点着色器中只声明一次，阴影不重复声明内置 attribute', () => {
  for (const key of ['leaf', 'shadowLeaf']) {
    const vs = m[key].vertexShader;
    assert.equal(vs.split('uniform float uAspect').length - 1, 1, `${key} uAspect 声明次数异常`);
  }
  for (const k of ['shadowSolid', 'shadowLeaf', 'shadowCluster']) {
    const vs = m[k].vertexShader;
    for (const builtin of ['position', 'normal', 'uv']) {
      assert.ok(!vs.includes(`attribute vec3 ${builtin};`) && !vs.includes(`attribute vec2 ${builtin};`), `${k} 不得重复声明内置 attribute ${builtin}`);
    }
  }
});

test('阴影组合规则与主/影同源形变函数契约', () => {
  // 剥掉共享 COMMON 片段（其中含函数定义），只检查各材质自身代码中的调用点
  const bodyOnly = (src) => src.split(COMMON).join('');
  assert.ok(bodyOnly(m.ground.fragmentShader).includes('sunVis('));
  assert.ok(bodyOnly(m.grass.fragmentShader).includes('sunVis('));
  for (const k of ['trunk', 'leaf', 'cluster', 'water', 'falling']) {
    assert.ok(!bodyOnly(m[k].fragmentShader).includes('sunVis('), `${k} 不得调用 sunVis/G_shadow`);
    assert.ok(!bodyOnly(m[k].fragmentShader).includes('groundShadowAt('), `${k} 不得调用 groundShadowAt`);
  }
  assert.ok(m.falling.vertexShader.includes('vShadowRecv = 0.0'));

  assert.ok(m.leaf.vertexShader.includes('leafWorldPos('));
  assert.ok(m.shadowLeaf.vertexShader.includes('leafWorldPos('));
  assert.ok(m.cluster.vertexShader.includes('clusterWorldPos('));
  assert.ok(m.shadowCluster.vertexShader.includes('clusterWorldPos('));
  assert.ok(m.shadowSolid.vertexShader.includes('swayOffset('));
  assert.ok(m.trunk.vertexShader.includes('swayOffset('));

  for (const k of ['shadowSolid', 'shadowLeaf', 'shadowCluster']) {
    assert.ok(!m[k].fragmentShader.includes('packDepth'), `${k} 不应写 packDepth`);
    assert.ok(m[k].fragmentShader.includes('gl_FragColor = vec4(1.0)'), `${k} 颜色附件写常数，深度写 depthTexture`);
  }
  assert.ok(m.shadowLeaf.uniforms.uTime === sh.uTime, '阴影材质与主材质须共享 uTime 引用');
  assert.ok(m.shadowCluster.uniforms.uGust === sh.uGust, '阴影材质与主材质须共享 uGust 引用');
});

test('所有使用 aColor 的顶点着色器都声明了 attribute vec3 aColor（防 GLSL 编译失败）', () => {
  for (const [name, mat] of [['leaf', m.leaf], ['cluster', m.cluster], ['falling', m.falling]]) {
    assert.ok(mat.vertexShader.includes('attribute vec3 aColor;'), `${name} 顶点着色器缺少 attribute vec3 aColor;`);
    assert.ok(mat.vertexShader.includes('vColor = aColor'), `${name} 应给 vColor 赋 aColor`);
  }
  for (const k of ['grass']) assert.ok(m[k].vertexShader.includes('attribute vec3 aColor;'));
});

test('树皮、地面细节与叶法线强度 uniform 齐全', () => {
  for (const u of ['uBarkTex', 'uBarkTwigTex', 'uBarkTileW', 'uBarkTileH', 'uBarkNormalStr', 'uMossColor', 'uBarkType', 'uBarkA', 'uBarkB', 'uBarkC', 'uWet']) {
    assert.ok(u in m.trunk.uniforms, `trunk 缺 uniform ${u}`);
  }
  assert.equal(m.trunk.uniforms.uBarkTileW.value, 0.55);
  assert.ok(m.trunk.uniforms.uMossColor.value.isColor);
  assert.ok('uGroundDetail' in m.ground.uniforms);
  for (const k of ['leaf', 'cluster', 'falling']) {
    for (const u of ['uNormalStrength', 'uMipAlphaBoost', 'uAlphaTest', 'uTexSize', 'uSheen', 'uWet']) assert.ok(u in m[k].uniforms, `${k} 缺 ${u}`);
  }
  for (const k of ['shadowLeaf', 'shadowCluster']) {
    for (const u of ['uAlphaTest', 'uMipAlphaBoost', 'uTexSize', 'uLeaf']) assert.ok(u in m[k].uniforms, `${k} 缺 ${u}`);
  }
  assert.ok(m.grass.vertexShader.includes('attribute vec4 aParams;'));
});

test('主视图叶/簇卡/飘叶采用导数先行 mip 补偿 alpha-test 且与阴影材质公式一致（保针尖细毛刺）', () => {
  for (const k of ['leaf', 'cluster', 'falling']) {
    const fs = m[k].fragmentShader;
    assert.ok(fs.includes('uMipAlphaBoost') && fs.includes('uAlphaTest'), `${k} 缺少 mip 补偿 alpha 参数`);
    assert.ok(!fs.includes('gl_FragCoord'), `${k} 主视图不使用屏幕哈希颗粒`);
    const iDx = fs.indexOf('dFdx('), iDiscard = fs.indexOf('discard;');
    assert.ok(iDx >= 0 && iDiscard > iDx, `${k} dFdx/dFdy 导数必须在 discard 之前计算`);
  }
  assert.ok(m.shadowLeaf.fragmentShader.includes('uMipAlphaBoost') && m.shadowLeaf.fragmentShader.includes('uAlphaTest'));
});

test('TRUNK_VERT 使用管级固定 aBarkRep 计算环周重复而非逐环半径', () => {
  const vs = m.trunk.vertexShader;
  assert.ok(vs.includes('attribute float aBarkRep;'), 'TRUNK_VERT 须声明 attribute float aBarkRep');
  assert.ok(vs.includes('float reps = aBarkRep;'), 'TRUNK_VERT reps 应直接取管级固定 aBarkRep');
  assert.ok(!vs.includes('6.2831853 * aBark.z'), '不得再用逐环 aBark.z 算 reps（环间插值非整数）');
});

test('GRASS_FRAG 每次片元只采样一次 sunVis 并复用结果', () => {
  const fs = m.grass.fragmentShader;
  const calls = fs.match(/sunVis\(vWorld\.xz\)/g) || [];
  assert.equal(calls.length, 1, `GRASS_FRAG 应只调用一次 sunVis(vWorld.xz)，实测 ${calls.length} 次`);
  assert.ok(fs.includes('float sv = sunVis(vWorld.xz);'), '应将 sunVis 结果存入局部变量 sv 复用');
});

test('清透叶缘使用导数覆盖率平滑，主材质混合且保留深度写入，阴影使用同一函数', () => {
  for (const k of ['leaf', 'cluster']) {
    assert.equal(m[k].transparent, true, `${k} 应混合覆盖率边缘`);
    assert.equal(m[k].depthWrite, true, `${k} 应保留深度写入`);
    assert.equal(m[k].alphaToCoverage, false, `${k} 不依赖 MSAA alphaToCoverage`);
  }
  assert.equal(m.falling.transparent, false, '飘叶维持原渲染路径');
  assert.ok(m.leaf.fragmentShader.includes('float leafCoverage(float a)'));
  assert.ok(m.leaf.fragmentShader.includes('float coverage = leafCoverage(a);'));
  assert.ok(m.leaf.fragmentShader.includes('gl_FragColor = vec4(lit, coverage);'));
  for (const k of ['shadowLeaf', 'shadowCluster']) {
    assert.ok(m[k].fragmentShader.includes('float leafCoverage(float a)'));
    assert.ok(m[k].fragmentShader.includes('float coverage = leafCoverage(a);'));
    assert.ok(m[k].fragmentShader.includes('if (coverage < 0.5) discard;'));
  }
});

test('清透叶片透光与细碎风摆使用共享形变源码', () => {
  assert.ok(m.leaf.fragmentShader.includes('back * 1.05'));
  assert.ok(m.leaf.fragmentShader.includes('* 0.72 * ao'));
  assert.ok(m.leaf.vertexShader.includes('uTime * 11.3'));
  assert.ok(m.leaf.vertexShader.includes('0.016 * strength'));
  assert.ok(m.cluster.vertexShader.includes('uTime * 4.6'));
  assert.ok(m.shadowLeaf.vertexShader.includes('uTime * 11.3'));
  assert.ok(m.shadowCluster.vertexShader.includes('uTime * 4.6'));
});

test('BARK_FRAG 松树（uBarkType=1）具有苔藓分支且竹（0）与桦非基部不进苔藓', () => {
  const fs = m.trunk.fragmentShader;
  const pineMatch = fs.match(/uBarkType\s*>\s*0\.5\s*&&\s*uBarkType\s*<\s*1\.5/);
  assert.ok(pineMatch, 'BARK_FRAG 须包含松 (0.5 < uBarkType < 1.5) 的苔藓分支');
  const start = fs.indexOf(pineMatch[0]);
  const brace = fs.indexOf('{', start);
  const end = fs.indexOf('}', brace);
  const body = fs.slice(brace, end);
  assert.ok(body.includes('smoothstep') && body.includes('mossW ='), '松苔藓分支须用 smoothstep 计算非零 mossW');
  assert.ok(!body.includes('mossW = 0.0'), '松苔藓分支不得把 mossW 清零');
});

test('竹叶使用 D 滑翔滚叶且默认不启用', () => {
  const mat = m.falling;
  assert.ok(mat.uniforms.uFallBamboo, '缺少 uFallBamboo uniform');
  assert.equal(mat.uniforms.uFallBamboo.value, 0, '默认必须保持其他树种的原路径');
  assert.equal(mat.uniforms.uFallStyle, undefined, '不得保留原型风格切换 uniform');
  const vs = mat.vertexShader;
  for (const snippet of [
    'uniform float uFallBamboo;',
    'if (uFallBamboo > 0.5) speed *= 0.78;',
    'float roll = sin(phase) * 0.9',
    'roll += flip * (aSeed.x < 0.5 ? -1.15 : 1.15);',
    'float pitch = sin(age * 0.84 + aSeed.y * 13.0) * 0.22;',
    'vec3 rolledT = t * cos(roll) - n * sin(roll);',
    'if (uFallBamboo < 0.5) world =',
  ]) assert.ok(vs.includes(snippet), `落叶着色器缺少：${snippet}`);
  assert.ok(!vs.includes('uFallStyle'), '不得保留原型多风格分支');
});
