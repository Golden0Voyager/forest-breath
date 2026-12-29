# Clear Ethereal Forest Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将五种森林的树叶调整为清透空灵的视觉方向，并修复点击颂钵尾音被切断的问题、改善其起音与泛音听感。

**Architecture:** 保留 Three.js 实例化叶片/叶簇、共享风场和现有 FXAA/ACES 管线，只在叶片覆盖率、光照、风摆、实例密度与场景参数上精修。音频继续由 `bowlStrike()` 实时合成；先修复节点清理生命周期，再用纯函数生成可测试的泛音计划，事件接口和空间声像保持不变。

**Tech Stack:** Three.js 0.188、WebGL2 GLSL、Web Audio API、Vite 8、Node.js `node:test`、Playwright CLI。

## Global Constraints

- 所有叶片纹理与声音继续实时生成，无新增网络资源或第三方依赖。
- 保持现有实例化/合并几何架构，不在每帧重建几何、生成纹理或上传新实例属性。
- 音画同步继续使用音频时钟；颂钵事件保留 `t`、`pos`、`f0` 数据，画面事件接口保持兼容。
- 动效继续读取共享 `uTime`、`uGust`、`uWind`；暂停时冻结，现有 reduced-motion 行为与自动画质降级继续生效。
- 继续使用现有 ACES 色调映射、sRGB 输出、共享雾与 bloom/FXAA 管线。
- 沿用树木位置的 HRTF 声像、冥想音总线、压缩限幅和混响发送。
- 保持低 draw call、画质降级、暂停同步、点击落叶和光环联动。
- 最终听感由用户试听确认；自动化检查负责生命周期、有限采样值、峰值、衰减和频谱回归。

---

### Task 1: 清透叶片覆盖率、透光与风摆

**Files:**
- Modify: `src/scene/materials.js:14-148`
- Modify: `src/scene/materials.js:822-835`
- Modify: `src/scene/materials.js:894-933`
- Test: `tests/materials.test.mjs`

**Interfaces:**
- Consumes: `createMaterials(shared)`、`makeShared()`、现有 `uLeaf`/`uAlphaTest`/`uTexSize` uniforms。
- Produces: `leafCoverage(float a)` GLSL 辅助函数；`m.leaf` 与 `m.cluster` 使用半透明覆盖率且保留深度写入；`m.falling` 继续按不透明材质渲染。

- [ ] **Step 1: 写入覆盖率、透光和风摆回归测试**

在 `tests/materials.test.mjs` 末尾追加：

```js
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
```

- [ ] **Step 2: 运行测试并确认按预期失败**

Run: `node --test tests/materials.test.mjs`

Expected: FAIL；当前 `m.leaf.transparent` 为 `false`，着色器中不存在 `leafCoverage`、`back * 1.05`、`uTime * 11.3` 与 `0.016 * strength`。

- [ ] **Step 3: 实现共享覆盖率函数并接入主画面与阴影**

在 `LEAF_VARYINGS` 后新增：

```js
const LEAF_COVERAGE_GLSL = /* glsl */ `
float leafCoverage(float a) {
  float w = max(fwidth(a), 1e-4);
  return smoothstep(uAlphaTest - w, uAlphaTest + w, a);
}
`;
```

在 `LEAF_FRAG` 的 uniform 声明之后、`LEAF_VARYINGS` 之前插入 `${LEAF_COVERAGE_GLSL}`。把 alpha 裁切与最终输出改为：

```glsl
float a = tex.a * (1.0 + min(lod, 6.0) * uMipAlphaBoost);
float coverage = leafCoverage(a);
if (coverage < 0.01) discard;
```

```glsl
lit = applyFog(lit, vWorld);
gl_FragColor = vec4(lit, coverage);
```

在 `SHADOW_ALPHA_FRAG` 的 uniform 声明之后插入 `${LEAF_COVERAGE_GLSL}`，并使用：

```glsl
float a = texture2D(uLeaf, vUv).a * (1.0 + min(lod, 6.0) * uMipAlphaBoost);
float coverage = leafCoverage(a);
if (coverage < 0.5) discard;
gl_FragColor = vec4(1.0);
```

在 `m.leaf` 与 `m.cluster` 的 `ShaderMaterial` 配置中增加以下字段；`m.falling` 不增加 `transparent`：

```js
transparent: true,
depthWrite: true,
alphaToCoverage: false,
```

- [ ] **Step 4: 调整叶片透光、高光和风摆**

将 `LEAF_FRAG` 中透光与光照三段替换为：

```glsl
float trans = (max(-ndl, 0.0) * 0.48 + back * 1.05) * vTrans;
float ao = mix(0.5, 1.0, vAO);
float sh = vShadowRecv > 0.5 ? sunShadow(vWorld + N * 0.1) : 1.0;

vec3 base = vColor * tex.b;
base *= 1.0 - 0.18 * uWet * uWet;
vec3 lit = base * (hemi(N) * ao + uSunColor * (max(ndl, 0.0) * 0.58 + wrap * 0.42) * mix(0.76, 1.0, vAO) * sh);
lit += base * uSunColor * trans * vec3(1.05, 1.12, 0.82) * 0.72 * ao * mix(0.5, 1.0, sh);
```

把高光末端的 `* 0.45 * ao * sh` 改为 `* 0.32 * ao * sh`。

把 `leafWorldPos()` 非地面落叶分支中的运动参数替换为：

```glsl
float a1 = (sin(uTime * (4.2 + 2.2 * ph) + ph * 40.0) * 0.62 + sin(uTime * 11.3 + ph * 17.0) * 0.24) * strength;
float a2 = sin(uTime * (2.1 + ph) + ph * 23.0) * 0.42 * strength;
```

```glsl
world += vec3(sin(uTime * 6.1 + ph * 31.0), cos(uTime * 4.7 + ph * 13.0), sin(uTime * 5.3 + ph * 7.0)) * 0.016 * strength;
```

把 `clusterWorldPos()` 的角度计算替换为：

```glsl
float gust = windStrength();
float a1 = (sin(uTime * (1.6 + ph) + ph * 30.0) * 0.085 + sin(uTime * 4.6 + ph * 47.0) * 0.025) * gust;
vec3 t1 = t * cos(a1) + n * sin(a1);
vec3 n2 = n * cos(a1) - t * sin(a1);
vec3 b2 = normalize(b + t1 * (sin(uTime * 1.3 + ph * 19.0) * 0.055 + sin(uTime * 3.8 + ph * 29.0) * 0.018) * gust);
```

- [ ] **Step 5: 运行材质测试与完整单测**

Run: `node --test tests/materials.test.mjs && npm test`

Expected: PASS；9 个 leaf varyings 仍一致，主/影仍共用 `leafWorldPos` 与 `clusterWorldPos`，现有阴影规则不变。

- [ ] **Step 6: 提交材质改进**

```bash
git add src/scene/materials.js tests/materials.test.mjs
git commit -m "feat: refine translucent foliage shading"
```

### Task 2: 轻盈树冠密度、叶色与场景光色

**Files:**
- Modify: `src/scene/forest.js:14-50`
- Modify: `src/scene/forest.js:361-385`
- Modify: `src/scene/forest.js:1077-1080`
- Modify: `src/config/scenes.js:31-162`
- Test: `tests/forest.test.mjs`

**Interfaces:**
- Consumes: `SPECIES`、`makeColorFn()`、`SPRAY_COUNT_SCALE`、`NON_HIGH_SCALE`、`SCENES`。
- Produces: 更低的叶簇实例预算；五种树种的新叶色范围；五个场景的新雾密度、曝光与 bloom 参数。函数签名保持 `makeColorFn(speciesId, S, hue)`。

- [ ] **Step 1: 收紧叶簇预算并写入光色回归测试**

在 `tests/forest.test.mjs` 中替换预算常量：

```js
const CLUSTER_BUDGET = { maple: 11200, pine: 17000, bamboo: 16000, birch: 21500, broadleaf: 12500 };
const MEDIUM_CLUSTER_CAP = { maple: 6800, pine: 7000, bamboo: 10800, birch: 9500, broadleaf: 9100 };
```

增加导入：

```js
import { SCENES } from '../src/config/scenes.js';
```

在文件末尾追加：

```js
test('清透空灵叶色范围覆盖五种树种', () => {
  const expected = {
    bamboo: { hue: [78, 110], sat: [0.36, 0.56], lit: [0.34, 0.5] },
    pine: { hue: [128, 154], sat: [0.28, 0.44], lit: [0.26, 0.38] },
    maple: { hue: [8, 50], sat: [0.68, 0.84], lit: [0.46, 0.6] },
    birch: { hue: [56, 84], sat: [0.52, 0.72], lit: [0.48, 0.62] },
    broadleaf: { hue: [104, 142], sat: [0.36, 0.54], lit: [0.24, 0.38] },
  };
  for (const [id, leaf] of Object.entries(expected)) {
    assert.deepEqual(SPECIES[id].leaf.hue, leaf.hue, `${id} hue`);
    assert.deepEqual(SPECIES[id].leaf.sat, leaf.sat, `${id} sat`);
    assert.deepEqual(SPECIES[id].leaf.lit, leaf.lit, `${id} lit`);
  }
});

test('五场景使用清透雾密度、曝光与 bloom 参数', () => {
  const expected = {
    bamboo: [0.0175, 0.98, 0.28],
    pine: [0.024, 1.02, 0.22],
    maple: [0.0145, 1.02, 0.3],
    birch: [0.0105, 1.02, 0.24],
    broadleaf: [0.025, 1.1, 0.5],
  };
  for (const sc of SCENES) {
    const [density, exposure, bloom] = expected[sc.id];
    assert.equal(sc.visual.fog.density, density, `${sc.id} fog density`);
    assert.equal(sc.visual.exposure, exposure, `${sc.id} exposure`);
    assert.equal(sc.visual.bloom, bloom, `${sc.id} bloom`);
  }
});
```

- [ ] **Step 2: 运行测试并确认旧密度与光色失败**

Run: `node --test tests/forest.test.mjs`

Expected: FAIL；旧 high/medium 叶簇数超过新预算，五种 `SPECIES.leaf` 与场景光色断言不匹配。

- [ ] **Step 3: 更新五种叶色配置**

把 `SPECIES` 中五个 `leaf` 字段替换为：

```js
leaf: { w: D0_QUAD.bamboo.w, aspect: D0_QUAD.bamboo.aspect, hue: [78, 110], sat: [0.36, 0.56], lit: [0.34, 0.5] },
```

```js
leaf: { w: D0_QUAD.pine.w, aspect: D0_QUAD.pine.aspect, hue: [128, 154], sat: [0.28, 0.44], lit: [0.26, 0.38] },
```

```js
leaf: { w: D0_QUAD.maple.w, aspect: D0_QUAD.maple.aspect, hue: [8, 50], sat: [0.68, 0.84], lit: [0.46, 0.6] },
```

```js
leaf: { w: D0_QUAD.birch.w, aspect: D0_QUAD.birch.aspect, hue: [56, 84], sat: [0.52, 0.72], lit: [0.48, 0.62] },
```

```js
leaf: { w: D0_QUAD.broadleaf.w, aspect: D0_QUAD.broadleaf.aspect, hue: [104, 142], sat: [0.36, 0.54], lit: [0.24, 0.38] },
```

- [ ] **Step 4: 让颜色函数统一使用树种配置**

完整替换 `makeColorFn()`，保持每个分支三次 `rng()` 调用，避免额外扰动森林生成序列：

```js
function makeColorFn(speciesId, S, hue) {
  return (rng, sunOcc = 0.7) => {
    const so = clamp(sunOcc, 0, 1);
    let h;
    let jitter;
    if (speciesId === 'maple') {
      h = lerp(43, 14, smooth01((so - 0.25) / 0.63));
      jitter = 8;
    } else if (speciesId === 'birch') {
      h = lerp(80, 58, so);
      jitter = 8;
    } else if (speciesId === 'bamboo') {
      h = lerp(108, 82, so);
      jitter = 8;
    } else if (speciesId === 'broadleaf') {
      h = lerp(136, 112, so);
      jitter = 10;
    } else {
      h = hue;
      jitter = 12;
    }
    h += (rng() - 0.5) * jitter;
    const sat = lerp(S.leaf.sat[0], S.leaf.sat[1], rng());
    const lit = lerp(S.leaf.lit[0], S.leaf.lit[1], rng());
    const base = hslToLinear(h, sat, lit);
    const gain = speciesId === 'broadleaf'
      ? lerp(0.86, 1.16, so)
      : speciesId === 'pine'
        ? lerp(0.82, 1.16, so)
        : lerp(0.9, 1.1, so);
    return [base[0] * gain, base[1] * gain, base[2] * gain];
  };
}
```

- [ ] **Step 5: 降低叶簇实例密度**

替换两个缩放表，保持几何尺寸、LOD 距离和叶形规格不变：

```js
const SPRAY_COUNT_SCALE = { maple: 1.02, pine: 0.96, birch: 2.48, bamboo: 0.78, broadleaf: 1.24 };
const NON_HIGH_SCALE = { maple: 0.8, pine: 0.72, bamboo: 0.55, birch: 1.36, broadleaf: 1.16 };
```

- [ ] **Step 6: 更新五场景雾、曝光与 bloom**

在 `src/config/scenes.js` 中分别设置：

```js
// bamboo
fog: { color: '#c3d6c4', sun: '#f2eccb', density: 0.0175, falloff: 0.075 },
exposure: 0.98, bloom: 0.28, orb: '#fff3c4',
```

```js
// pine
fog: { color: '#8fa1a8', sun: '#b9c6ca', density: 0.024, falloff: 0.05 },
exposure: 1.02, bloom: 0.22, orb: '#dff1ff',
```

```js
// maple
fog: { color: '#d8ad88', sun: '#ffd08c', density: 0.0145, falloff: 0.06 },
exposure: 1.02, bloom: 0.3, orb: '#ffd9a0',
```

```js
// birch
fog: { color: '#c2dbe6', sun: '#f0f4dc', density: 0.0105, falloff: 0.06 },
exposure: 1.02, bloom: 0.24, orb: '#f4ffd0',
```

```js
// broadleaf
fog: { color: '#1b2945', sun: '#3c4f7a', density: 0.025, falloff: 0.06 },
exposure: 1.1, bloom: 0.5, orb: '#d6ffd0',
```

- [ ] **Step 7: 运行森林、配置与完整测试**

Run: `node --test tests/forest.test.mjs && npm run check && npm test`

Expected: PASS；新叶簇数低于预算，q=0 仍有树冠，medium/low 仍只有 kind 0/1，配置自检通过。

- [ ] **Step 8: 提交树冠与光色调整**

```bash
git add src/scene/forest.js src/config/scenes.js tests/forest.test.mjs
git commit -m "feat: lighten forest canopies and atmosphere"
```

### Task 3: 修复颂钵 80ms 后尾音被切断

**Files:**
- Modify: `src/audio/voices.js:189-228`
- Test: `tests/voices.test.mjs`（新建）

**Interfaces:**
- Consumes: 现有 `bowlStrike(eng, t, pos, f0, amp = 1)`、`cleanup(src, nodes)`。
- Produces: 相同函数签名；最长基频振荡器触发节点清理，噪声起音结束只结束自身。

- [ ] **Step 1: 建立可重复的生命周期测试**

创建 `tests/voices.test.mjs`：

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { bowlStrike } from '../src/audio/voices.js';

function mockAudio() {
  const sources = [];
  const oscillators = [];
  const gains = [];
  const param = () => ({
    value: 0,
    setValueAtTime() {},
    linearRampToValueAtTime() {},
    exponentialRampToValueAtTime() {},
    setTargetAtTime() {},
  });
  const node = () => ({
    disconnected: false,
    connect(target) { return target; },
    disconnect() { this.disconnected = true; },
  });
  const ctx = {
    createGain() {
      const g = { ...node(), gain: param() };
      gains.push(g);
      return g;
    },
    createBiquadFilter() { return { ...node(), frequency: param(), Q: param() }; },
    createOscillator() {
      const o = { ...node(), frequency: param(), start() {}, stop() {} };
      oscillators.push(o);
      return o;
    },
    createBufferSource() {
      const s = { ...node(), start() {}, stop() {} };
      sources.push(s);
      return s;
    },
  };
  const eng = {
    ctx,
    bus: { bowl: node() },
    buffers: { whiteA: {} },
    panner: () => node(),
    emit() {},
  };
  return { eng, gains, sources, oscillators };
}

test('噪声起音结束不得断开颂钵总线，最长泛音结束后才清理', () => {
  const { eng, gains, sources, oscillators } = mockAudio();
  bowlStrike(eng, 0, { x: 0, y: 1, z: -1 }, 220, 1);
  const bus = gains[0];
  assert.equal(sources.length, 1);
  assert.equal(oscillators.length, 8);
  sources[0].onended?.();
  assert.equal(bus.disconnected, false, '80ms 噪声结束不得切断泛音');
  oscillators[0].onended?.();
  assert.equal(bus.disconnected, true, '最长基频结束后释放共享节点');
});
```

- [ ] **Step 2: 运行测试并复现提前断连**

Run: `node --test tests/voices.test.mjs`

Expected: FAIL，`80ms 噪声结束不得切断泛音`；当前 `cleanup(src, nodes)` 在噪声源结束时把 `bus.disconnected` 设为 `true`。

- [ ] **Step 3: 只修改清理触发器**

在 `bowlStrike()` 的 `nodes` 后跟踪最长振荡器：

```js
const nodes = [bus, pan];
let longest = null;
```

在振荡器 `stop()` 之后更新它：

```js
if (!longest || decays[i] > longest.decay) longest = { node: o, decay: decays[i] };
```

把函数末尾的清理调用改为：

```js
bus.connect(pan).connect(eng.bus.bowl);
cleanup(longest.node, nodes);
eng.emit('bowl', { t, pos, f0 });
```

本任务保留原 `ratios`、`amps`、`decays`、2200 Hz 起音和所有包络数值，隔离验证生命周期修复。

- [ ] **Step 4: 验证生命周期测试与完整单测**

Run: `node --test tests/voices.test.mjs && npm test`

Expected: PASS；噪声结束后总线仍连接，基频结束后总线释放。

- [ ] **Step 5: 用真实 OfflineAudioContext 验证尾音**

在已打开 `http://127.0.0.1:5197/` 的 `forest-review` 浏览器会话执行：

```bash
playwright-cli -s=forest-review run-code "async page => await page.evaluate(async () => { const [{ bowlStrike }, { noiseBuffer }] = await Promise.all([import('/src/audio/voices.js'), import('/src/audio/buffers.js')]); const sampleRate = 44100; const ctx = new OfflineAudioContext(2, sampleRate * 2, sampleRate); const bus = ctx.createGain(); bus.connect(ctx.destination); const eng = { ctx, buffers: { whiteA: noiseBuffer(ctx, 4, 'white', 1) }, bus: { bowl: bus }, panner() { const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.positionZ.value = -1; return p; }, emit() {} }; bowlStrike(eng, 0.01, { x: 0, y: 0, z: -1 }, 220, 1); const buffer = await ctx.startRendering(); const L = buffer.getChannelData(0); const R = buffer.getChannelData(1); return [[0.25, 0.5], [0.5, 1], [1, 2]].map(([a, b]) => { let sum = 0; let n = 0; for (let i = Math.floor(a * sampleRate); i < Math.floor(b * sampleRate); i++) { sum += L[i] * L[i] + R[i] * R[i]; n += 2; } const rms = Math.sqrt(sum / n); if (!(rms > 0.00001) || !Number.isFinite(rms)) throw new Error('tail RMS regression: ' + a + '-' + b + '=' + rms); return { window: [a, b], rms }; }); })"
```

Expected: 三个窗口均返回有限且大于 `0.00001` 的 RMS；修复前这些窗口均为 0。

- [ ] **Step 6: 提交独立生命周期修复**

```bash
git add src/audio/voices.js tests/voices.test.mjs
git commit -m "fix: preserve singing bowl release tail"
```

### Task 4: 柔和木质起音与清透泛音计划

**Files:**
- Modify: `src/audio/voices.js:189-228`
- Test: `tests/voices.test.mjs`

**Interfaces:**
- Consumes: Task 3 修复后的 `bowlStrike()` 与 `longest` 清理触发器。
- Produces: `BOWL_VOICE` 常量、`bowlFrequencyPlan(f0)` 纯函数；`bowlStrike()` 签名和 `bowl` 事件数据不变。

- [ ] **Step 1: 写入泛音计划与起音参数测试**

更新导入并追加测试：

```js
import { BOWL_VOICE, bowlFrequencyPlan, bowlStrike } from '../src/audio/voices.js';
```

```js
test('清透颂钵使用柔和起音、低电平高阶泛音与长基频衰减', () => {
  assert.deepEqual(BOWL_VOICE.ratios, [1, 2.01, 3.9, 5.8]);
  assert.deepEqual(BOWL_VOICE.amps, [1, 0.38, 0.16, 0.055]);
  assert.equal(BOWL_VOICE.attack, 0.026);
  assert.equal(BOWL_VOICE.strikeFrequency, 1250);
  assert.equal(BOWL_VOICE.strikeLevel, 0.025);
  assert.ok(BOWL_VOICE.decays[0] >= 16);
  assert.ok(BOWL_VOICE.strikeFrequency < 2200);
  assert.ok(BOWL_VOICE.strikeLevel < 0.06);
});

test('bowlFrequencyPlan 对全部场景音高返回有限、递减的泛音计划', () => {
  for (const f0 of [60, 164.81, 220, 293.66, 800]) {
    const plan = bowlFrequencyPlan(f0);
    assert.equal(plan.length, 4);
    for (const part of plan) {
      assert.equal(part.frequencies.length, 2);
      for (const f of part.frequencies) assert.ok(Number.isFinite(f) && f > 0);
      assert.ok(Number.isFinite(part.gain) && part.gain > 0);
      assert.ok(Number.isFinite(part.decay) && part.decay > 0);
    }
    assert.ok(plan[0].gain > plan[3].gain);
    assert.ok(plan[0].decay > plan[3].decay);
  }
});
```

- [ ] **Step 2: 确认新接口测试失败**

Run: `node --test tests/voices.test.mjs`

Expected: FAIL；当前没有导出 `BOWL_VOICE` 与 `bowlFrequencyPlan`。

- [ ] **Step 3: 添加纯泛音计划**

在 `bowlStrike()` 前添加：

```js
export const BOWL_VOICE = Object.freeze({
  ratios: Object.freeze([1, 2.01, 3.9, 5.8]),
  amps: Object.freeze([1, 0.38, 0.16, 0.055]),
  decays: Object.freeze([16, 11, 6.5, 3.2]),
  level: 0.085,
  attack: 0.026,
  beat: 0.18,
  strikeFrequency: 1250,
  strikeQ: 0.75,
  strikeLevel: 0.025,
  strikeAttack: 0.006,
  strikeDecay: 0.075,
});

export function bowlFrequencyPlan(f0) {
  const base = clamp(f0, 60, 800);
  return BOWL_VOICE.ratios.map((ratio, i) => ({
    frequencies: [-1, 1].map((det) => base * ratio + det * BOWL_VOICE.beat * (1 + i * 0.5)),
    gain: BOWL_VOICE.amps[i] * BOWL_VOICE.level,
    decay: BOWL_VOICE.decays[i],
  }));
}
```

- [ ] **Step 4: 让合成器消费泛音计划**

保留 Task 3 的 `longest` 清理逻辑，用以下结构替换原局部 `ratios`/`amps`/`decays` 与循环：

```js
const plan = bowlFrequencyPlan(f0);
const nodes = [bus, pan];
let longest = null;
plan.forEach((part, i) => {
  for (const frequency of part.frequencies) {
    const o = ctx.createOscillator();
    o.type = 'sine';
    o.frequency.value = frequency;
    const g = gain(ctx, 0);
    const a = part.gain * amp;
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(a, t + BOWL_VOICE.attack + i * 0.006);
    g.gain.setTargetAtTime(0, t + 0.08, part.decay / 6.9);
    o.connect(g).connect(bus);
    o.start(t);
    o.stop(t + part.decay * 1.2 + 0.5);
    if (!longest || part.decay > longest.decay) longest = { node: o, decay: part.decay };
    nodes.push(g);
  }
});
```

把敲击段替换为：

```js
const src = ctx.createBufferSource();
src.buffer = eng.buffers.whiteA;
const bp = biquad(ctx, 'bandpass', BOWL_VOICE.strikeFrequency, BOWL_VOICE.strikeQ);
const sg = gain(ctx, 0);
sg.gain.setValueAtTime(0, t);
sg.gain.linearRampToValueAtTime(BOWL_VOICE.strikeLevel * amp, t + BOWL_VOICE.strikeAttack);
sg.gain.exponentialRampToValueAtTime(0.0001, t + BOWL_VOICE.strikeDecay);
src.connect(bp).connect(sg).connect(bus);
src.start(t, 0.5, BOWL_VOICE.strikeDecay + 0.02);
nodes.push(bp, sg);
bus.connect(pan).connect(eng.bus.bowl);
cleanup(longest.node, nodes);
```

- [ ] **Step 5: 运行音频测试和完整回归**

Run: `node --test tests/voices.test.mjs && npm test && npm run check`

Expected: PASS；生命周期测试继续通过，五个场景音高都生成有限频率，配置检查识别新增导出且无错误。

- [ ] **Step 6: 提交颂钵音色调整**

```bash
git add src/audio/voices.js tests/voices.test.mjs
git commit -m "feat: soften singing bowl timbre"
```

### Task 5: 五场景与真实点击端到端验收

**Files:**
- Verify: `src/scene/materials.js`
- Verify: `src/scene/forest.js`
- Verify: `src/config/scenes.js`
- Verify: `src/audio/voices.js`
- Verify: `tests/materials.test.mjs`
- Verify: `tests/forest.test.mjs`
- Verify: `tests/voices.test.mjs`
- Generated: `forest-breath.html`
- Generated: `dist/`（gitignored）

**Interfaces:**
- Consumes: 前四个任务全部交付物。
- Produces: 五场景同机位截图、真实画布点击事件记录、离线音频指标、帧率记录、完整测试与构建结果。

- [ ] **Step 1: 运行标准静态检查、全部单测和构建**

```bash
npm run check
npm test
npm run build
```

Expected: 三条命令均以 exit code 0 结束；`vite build` 成功，`scripts/standalone.mjs` 更新 `forest-breath.html`。

- [ ] **Step 2: 截取五种森林的同机位高画质画面**

使用本地服务 `http://127.0.0.1:5197/`；若服务未运行，先以后台任务执行 `npm run dev -- --host 127.0.0.1` 并使用输出中的实际地址。

```bash
playwright-cli -s=forest-review open "http://127.0.0.1:5197/?q=high" --browser=chrome
playwright-cli -s=forest-review resize 1440 900
playwright-cli -s=forest-review click "#btn-start"
playwright-cli -s=forest-review run-code "async page => { await page.waitForFunction(() => window.__forest?.world?.forest); for (const id of ['bamboo', 'pine', 'maple', 'birch', 'broadleaf']) { await page.evaluate(id => window.__forest.switchScene(id), id); await page.waitForTimeout(3200); await page.screenshot({ path: '.playwright-cli/after-' + id + '.png' }); } }"
```

逐张读取 `.playwright-cli/after-{bamboo,pine,maple,birch,broadleaf}.png`，与同目录 `baseline-*.png` 对比。验收标准：叶缘不出现明显透明排序破洞；近景叶形更清楚；竹林、白桦和枫林中景不再整片洗白；松针保持细针轮廓；夏夜萤火与深色树冠仍有分离度。

- [ ] **Step 3: 在真实画布上点击可拾取树木并检查联动**

```bash
playwright-cli -s=forest-review run-code "async page => { const point = await page.evaluate(() => { const w = window.__forest.world; window.__tapReview = { bowl: 0, burst: 0 }; window.__forest.engine.on('bowl', () => window.__tapReview.bowl++); const original = w.leafBurst.bind(w); w.leafBurst = tree => { window.__tapReview.burst++; original(tree); }; const r = w.canvas.getBoundingClientRect(); for (const tree of w.trees) { const c = tree.crown; const v = w.camera.position.clone().set(c.x, c.y, c.z).project(w.camera); const x = r.left + (v.x + 1) * 0.5 * r.width; const y = r.top + (1 - v.y) * 0.5 * r.height; if (v.z > -1 && v.z < 1 && x > 20 && x < r.width - 20 && y > 20 && y < r.height - 120 && w.pickTree(x, y)) return { x, y }; } return null; }); if (!point) throw new Error('no clickable crown'); await page.mouse.click(point.x, point.y); await page.waitForTimeout(250); const result = await page.evaluate(() => ({ ...window.__tapReview, audioState: window.__forest.engine.ctx.state, rings: window.__forest.world.rings.filter(r => r.active).length })); if (result.bowl !== 1 || result.burst !== 1 || result.rings < 1 || result.audioState !== 'running') throw new Error(JSON.stringify(result)); return result; }"
```

Expected: 返回 `{ bowl: 1, burst: 1, audioState: 'running', rings: >=1 }`，确认实际指针事件走通拾取、颂钵、落叶与光环链路。

- [ ] **Step 4: 验证中低画质、暂停和 reduced-motion**

```bash
playwright-cli -s=forest-review run-code "async page => { const results = []; for (const quality of ['medium', 'low']) { await page.goto('http://127.0.0.1:5197/?q=' + quality); await page.locator('#btn-start').click(); await page.waitForFunction(() => window.__forest?.world?.forest); await page.waitForTimeout(1500); results.push(await page.evaluate(() => ({ tier: window.__forest.world.tier, clusters: window.__forest.world.forest.clusters.geometry.instanceCount, leaves: window.__forest.world.forest.leaves.geometry.instanceCount }))); } await page.emulateMedia({ reducedMotion: 'reduce' }); await page.goto('http://127.0.0.1:5197/?q=high'); await page.locator('#btn-start').click(); await page.waitForFunction(() => window.__forest?.world?.forest); const reduced = await page.evaluate(() => window.__forest.world.reducedMotion); if (!reduced) throw new Error('reduced motion not applied'); await page.locator('#btn-play').click(); const paused = await page.evaluate(() => window.__forest.world.paused && window.__forest.engine.paused); if (!paused) throw new Error('pause state mismatch'); return { results, reduced, paused }; }"
playwright-cli -s=forest-review console error
```

Expected: medium/low 正常创建叶簇且 high 的 D0 叶片不在中低档出现；`reduced=true`、`paused=true`；控制台无新增着色器或音频错误。

- [ ] **Step 5: 记录性能并执行离线颂钵指标检查**

高画质恢复后采样 120 帧：

```bash
playwright-cli -s=forest-review run-code "async page => { await page.goto('http://127.0.0.1:5197/?q=high'); await page.locator('#btn-start').click(); await page.waitForFunction(() => window.__forest?.world?.forest); return await page.evaluate(async () => { const w = window.__forest.world; const values = []; for (let i = 0; i < 120; i++) { await new Promise(requestAnimationFrame); values.push(w.fps); } const average = values.reduce((a, b) => a + b, 0) / values.length; if (average < 48) throw new Error('fps below 80% baseline: ' + average); return { averageFps: average, tier: w.tier, pixelRatio: w.renderer.getPixelRatio(), clusters: w.forest.clusters.geometry.instanceCount, leaves: w.forest.leaves.geometry.instanceCount }; }); }"
```

Expected: 开发机平均帧率至少 48 fps（60 fps 基线的 80%），实例数符合 Task 2 预算。

执行完整 OfflineAudioContext 尾音、有限采样值与峰值检查：

```bash
playwright-cli -s=forest-review run-code "async page => await page.evaluate(async () => { const [{ bowlStrike }, { noiseBuffer }] = await Promise.all([import('/src/audio/voices.js'), import('/src/audio/buffers.js')]); const sampleRate = 44100; const ctx = new OfflineAudioContext(2, sampleRate * 2, sampleRate); const bus = ctx.createGain(); bus.connect(ctx.destination); const eng = { ctx, buffers: { whiteA: noiseBuffer(ctx, 4, 'white', 1) }, bus: { bowl: bus }, panner() { const p = ctx.createPanner(); p.panningModel = 'HRTF'; p.positionZ.value = -1; return p; }, emit() {} }; bowlStrike(eng, 0.01, { x: 0, y: 0, z: -1 }, 220, 1); const buffer = await ctx.startRendering(); const L = buffer.getChannelData(0); const R = buffer.getChannelData(1); let peak = 0; for (let i = 0; i < L.length; i++) { if (!Number.isFinite(L[i]) || !Number.isFinite(R[i])) throw new Error('non-finite sample'); peak = Math.max(peak, Math.abs(L[i]), Math.abs(R[i])); } if (peak > 1) throw new Error('clipped sample: ' + peak); const windows = [[0.25, 0.5], [0.5, 1], [1, 2]].map(([a, b]) => { let sum = 0; let n = 0; for (let i = Math.floor(a * sampleRate); i < Math.floor(b * sampleRate); i++) { sum += L[i] * L[i] + R[i] * R[i]; n += 2; } const rms = Math.sqrt(sum / n); if (!(rms > 0.00001) || !Number.isFinite(rms)) throw new Error('tail RMS regression: ' + a + '-' + b + '=' + rms); return { window: [a, b], rms }; }); if (!(windows[0].rms > windows[1].rms && windows[1].rms > windows[2].rms)) throw new Error('tail is not decaying: ' + JSON.stringify(windows)); return { peak, windows }; })"
```

Expected: `peak <= 1`，三个窗口 RMS 均大于 `0.00001`，且严格按时间顺序递减。

打开 `http://127.0.0.1:5197/tools/audio-test.html?seconds=14`，等待 `document.title === 'done'`，读取 `window.__result`。确认 `errors=[]`，五个场景 mix 的 `nan=0`，并记录 `peakDb`、`centroidHz`、`high`；0.25–0.5s、0.5–1s、1–2s 的单独颂钵 RMS 必须大于 `0.00001`，后段能量总体衰减。将最终页面交给用户试听，确认清透泛音与柔和起音的主观效果。

- [ ] **Step 6: 检查构建产物和工作区**

```bash
git status --short
```

Expected: 仅出现本任务设计/计划文档、明确修改的源码与测试，以及更新后的 `forest-breath.html`；`dist/` 与 `.playwright-cli/` 不应成为未跟踪交付文件。删除本次运行产生且不需要保留的临时日志或测试输出，保留用于用户审阅的五张对比截图到验证结束。

- [ ] **Step 7: 提交单文件构建产物**

```bash
git add forest-breath.html
git commit -m "build: update standalone forest experience"
```

## Plan Self-Review

- Spec coverage: Task 1 处理叶缘、透光和风摆；Task 2 处理叶色、叶簇密度、雾与曝光；Task 3 处理已实测确认的尾音切断根因；Task 4 处理柔和敲击、基频、泛音与拍频；Task 5 覆盖五场景、真实点击、画质、暂停、reduced-motion、音频指标、性能和构建。
- Interface consistency: `bowlStrike(eng, t, pos, f0, amp)` 与 `bowl` 事件保持不变；Task 4 延续 Task 3 的 `longest.node` 清理方式；`makeColorFn` 签名不变；叶簇 kind/LOD 契约不变。
- Placeholder scan: 所有代码任务均给出具体测试、实现片段、命令和预期结果，范围与接口均已展开。
