# 树林建模与光影升级 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 升级五片森林的树木建模（弯曲多级枝干、叶簇、弯曲叶片、程序纹理）与光影（烘焙 AO、地面树影、高画质静态太阳阴影、透光与湿润高光），同时保留原有氛围、声音联动、画质降级与单文件构建。

**Architecture:** `forest.js` 生成纯数据（合并的弯曲枝干管、D0 弯曲叶片实例、D1/D2 叶簇卡片实例、落叶实例与烘焙 AO）；`tubes.js` 负责曲线采样与锥形管缓冲，`leafgeo.js` 提供弯曲叶片网格；`textures.js` 生成单片叶与叶簇卡片纹理；`shadows.js` 烘焙地面树影并生成静态太阳阴影矩阵；`glsl.js`/`materials.js` 提供统一着色与阴影采样；`world.js` 组装几何、每场景渲染一次静态太阳深度图并按画质档位组合阴影。

**Tech Stack:** 原生 JS + GLSL、Three.js 0.188、Vite、Node 内置测试（`node --test`）、Playwright CLI 浏览器验证。

**Spec:** `docs/superpowers/specs/2026-12-27-tree-lighting-upgrade-design.md`

## Global Constraints

- 全部程序生成；不得引入图片/模型资产或新依赖；保持单文件离线版 `forest-breath.html` 可用。
- 保持实例化/合并几何的低 draw call 架构；每帧不在 CPU 重建几何或更新顶点属性；风摆等动态留在着色器。
- 时间相关动效全部走共享 `uTime`（音频时钟），暂停时画面一起冻结；不改动音频、呼吸引导、界面与镜头控制。
- 画质档位：`QUALITY.high` = D0 近景弯曲叶片 + D1/D2 叶簇卡片 + 实时太阳阴影；`medium`/`low` = 全部 D1/D2 卡片 + 烘焙 AO/地面树影，无实时阴影与 D0 叶片；`autoQuality` 降级可关闭实时阴影采样并回退烘焙树影。
- 阴影组合：low/medium 地面与草用 `G_shadow × dapple`；high 实时阴影开启时地面/草/水/树干/枝叶只用实时阴影（`uGroundShadowAmt=0`），`dapple` 收敛为轻微起伏（`uDappleAmt=0.35`）；high 降级后回退 `G_shadow × dapple`。`G_shadow` 只作用于地面/草，不采样到竖直面。落叶/飘落叶片不接收实时阴影。
- 性能验收以用户的 Mac 桌面浏览器为准（1280×720）：高画质不低于升级前基线 80% 且 ≥45fps；移动端只做保守中档预算与 Playwright 390×844 视口/触摸仿真，不做真机帧率门禁。
- 场景生成保持同步（切换淡出峰值时调用 `_applyScene → _buildForest`），单场景目标 ≤300ms；超预算时按场景缓存生成数据/几何，不改为异步分块。
- 先在枫林完成完整效果并向用户展示同机位前后截图与帧率，确认后再推广/调优其余四种树。
- worktree：`/Users/hainingyu/Code/forest_breath/.worktrees/feat-forest-visual-upgrade`，分支 `feat/forest-visual-upgrade`。下文命令都先 `cd` 到该目录。
- 一文件一 commit，提交信息中英双语（英文在前，空行后中文）。禁止 `git add .`。
- 运行 npm/浏览器命令前在 worktree 软链依赖：`ln -sfn ../../node_modules node_modules`（已在 `.gitignore`，收尾时移除）。构建产物 `forest-breath.html` / `docs/index.html` 若被改写，验证后 `git checkout -- forest-breath.html docs/index.html` 还原。截图存 `shots/`（已在 `.gitignore`，不提交）。
- 命名约定：`aBark` 为 `vec2(seed, flare)`；`aFlow` 为 `vec2(vNorm, rootWeight)`；`aParams`（叶）= `vec4(size, phase, ao, flex)`；`aParams`（叶簇）= `vec4(size, aspect, phase, ao)`；`aKind`（叶簇）= `0` D1 中景 / `1` D2 远景 / `2` 松针近景交叉卡。

## Review Focus

1. **反复切场景后的 GPU 资源与 uniform 状态**：用户连续切换 5 个场景多轮后，旧的阴影 RenderTarget、森林几何与材质引用必须释放，新场景的阴影图/地面树影/湿润参数不能残留上一场景的值。
2. **高档帧率过低触发 autoQuality 降级**：降级后实时阴影采样必须立即关闭并回退到烘焙地面树影，不能出现树影消失或双重压暗，也不能重建叶片/枝干几何造成卡顿。
3. **画质档位与 LOD 边界**：`?q=low` / `?q=medium` 下不能出现 D0 叶片或实时阴影；近景英雄树（视角四周）在 low 档仍要有叶簇轮廓，远处树在减雾后不能变成光杆。
4. **材质初始化顺序与视口尺寸**：森林尚未构建或阴影贴图为 null 时首帧不能报着色器错误；窗口缩放、pixelRatio 变化不影响阴影矩阵与地面树影采样坐标。
5. **纹理缓存与暂停冻结**：同一树种不同分辨率（low 512 / high 1024）不能互相命中错误缓存；暂停时叶簇颤动与叶片高光随 `uTime` 一起冻结，点击树木落叶仍用当前树种的单片叶纹理与弯曲几何。

---

## 文件结构

- `src/scene/tubes.js`（新建）：二次贝塞尔采样与弯曲收细管缓冲生成（纯函数）。
- `src/scene/leafgeo.js`（新建）：D0 弯曲叶片网格数据（纯函数）。
- `src/scene/shadows.js`（新建）：地面树影 CPU 烘焙、静态太阳阴影矩阵/渲染目标、打包深度 GLSL 片段。
- `src/scene/forest.js`（改写）：五树种弯曲枝干骨架、叶簇、三级叶片 LOD、烘焙 AO、合并枝干数据。
- `src/scene/textures.js`（升级）：更高分辨率单片叶纹理、叶簇卡片纹理与按 key 缓存。
- `src/scene/glsl.js`（扩展）：阴影/地面树影共享 uniform 与 GLSL 采样函数、`sunVis`。
- `src/scene/materials.js`（扩展）：树干/叶片/叶簇/地面/草/水材质升级，新增阴影深度材质。
- `src/scene/world.js`（扩展）：tier、合并/实例化网格组装、静态阴影渲染与降级、构建耗时。
- `src/config/scenes.js`（微调）：雾密度。
- `tests/*.test.mjs`（新建）与 `package.json` 的 `test` 脚本。

---

### Task 1: 基线录制与测试脚手架

**Files:**
- Modify: `package.json`
- Create: `tests/forest.test.mjs`

**Interfaces:**
- Consumes: 现有 `buildForest(speciesId, q, water)`（`src/scene/forest.js`）。
- Produces: `npm test` 运行 `node --test tests/`；`shots/baseline/` 下 5 张升级前同机位截图与 FPS 记录。

- [ ] **Step 1: 录制升级前基线（在任何代码改动之前）**

```bash
ln -sfn ../../node_modules node_modules
npm run dev -- --port 5197 --strictPort   # 后台运行
mkdir -p shots/baseline
playwright-cli resize 1280 720
for s in bamboo pine maple birch broadleaf; do
  playwright-cli goto "http://127.0.0.1:5197/?scene=$s&q=high"
  playwright-cli eval "() => new Promise(r => setTimeout(r, 2500))"
  playwright-cli screenshot --filename="shots/baseline/$s.png"
  playwright-cli eval "() => new Promise(r => setTimeout(() => r(window.__forest.world.fps.toFixed(1)), 4000))"
done | tee shots/baseline/fps.txt
```

预期：保存 5 张 1280×720 截图与 5 个 FPS 数字（作为后续 80% 与 45fps 门槛的基线）。截图与 fps.txt 不提交。

- [ ] **Step 2: 添加测试脚本并写失败测试**

`package.json` 的 `scripts` 增加 `"test": "node --test tests/"`。

`tests/forest.test.mjs`：

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForest, SPECIES } from '../src/scene/forest.js';

for (const id of Object.keys(SPECIES)) {
  test(`${id}: 生成结果确定、数量非零且数值有限`, () => {
    const a = buildForest(id, 1, false);
    const b = buildForest(id, 1, false);
    assert.ok(a.trees.length > 0);
    assert.ok(a.trunk.count > 0);
    assert.ok(a.leaf.count > 0);
    assert.equal(a.trunk.matrix.length, a.trunk.count * 16);
    assert.deepEqual(a.leaf.center, b.leaf.center);
    for (const v of a.leaf.center) assert.ok(Number.isFinite(v));
  });
}
```

- [ ] **Step 3: 运行测试确认通过（锁定现有行为）**

Run: `npm test`
Expected: 5 个测试 PASS。

- [ ] **Step 4: 提交**

```bash
git add package.json
git commit -m "chore: add node test script

chore: 增加 node 测试脚本"
git add tests/forest.test.mjs
git commit -m "test: add forest generation smoke tests

test: 增加森林生成冒烟测试"
```

---

### Task 2: 叶片与叶簇卡片程序纹理

**Files:**
- Modify: `src/scene/textures.js`
- Test: `tests/textures.test.mjs`

**Interfaces:**
- Consumes: `mulberry32`（`src/audio/buffers.js`）。
- Produces:
  - `export const TEXTURE_SIZES = { high: 1024, medium: 1024, low: 512 }`
  - `export function leafTexture(shape: string, size = 512): THREE.DataTexture`（缓存 key 为 `${shape}:${size}`）
  - `export function clusterLayout(shape: string): Array<{ x: number; y: number; rot: number; scale: number; shade: number }>`（纯函数，确定性；坐标在 [-0.5, 0.5] 卡片空间内）
  - `export function clusterTexture(shape: string, size = 512): THREE.DataTexture`（缓存 key 同上；RGBA：RGB=明暗/叶脉，A=整簇形状）

- [ ] **Step 1: 写失败测试**

`tests/textures.test.mjs`：

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { clusterLayout, TEXTURE_SIZES } from '../src/scene/textures.js';

const COUNTS = { bamboo: 5, maple: 6, pine: 7, birch: 7, broadleaf: 6 };

for (const [shape, n] of Object.entries(COUNTS)) {
  test(`${shape}: 叶簇卡片布局确定、数量正确且不越界`, () => {
    const a = clusterLayout(shape);
    const b = clusterLayout(shape);
    assert.equal(a.length, n);
    assert.deepEqual(a, b);
    for (const leaf of a) {
      assert.ok(Math.abs(leaf.x) <= 0.5 && Math.abs(leaf.y) <= 0.5);
      assert.ok(leaf.scale > 0.2 && leaf.scale <= 0.62);
      assert.ok(leaf.shade >= 0.7 && leaf.shade <= 1.0);
    }
  });
}

test('纹理分辨率档位齐全', () => {
  assert.deepEqual(TEXTURE_SIZES, { high: 1024, medium: 1024, low: 512 });
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `npm test`
Expected: FAIL，`clusterLayout` 未导出 / `SyntaxError`。

- [ ] **Step 3: 实现纹理升级**

`src/scene/textures.js`：

- 保留现有 `paint`、`SHAPES[shape](canvas2d, size, mode)` 接口；升级五种绘制：枫叶裂片尖端加小齿、主侧脉更清晰；竹叶加 5–7 条平行脉与更尖叶尖；桦/阔叶叶缘锯齿与侧脉加密；松针重画为成束针叶；明暗通道保留 0.62–1.0 区间白底渐变。
- `leafTexture` 缓存 key 改为 `${shape}:${size}`；其余 DataTexture 设置（sRGB、mipmap、LinearMipmapLinear、anisotropy 4、行翻转）保持不变。
- 新增 `clusterLayout(shape)`：用 `mulberry32(0x9e37 + shape.length * 131 + shape.charCodeAt(0))`，在半径 0.34 的圆盘内按黄金角分布 n 片叶，`x/y` clamp 到 ±0.48，`rot` ∈ [-0.9, 0.9]，`scale` ∈ [0.32, 0.52]，`shade` ∈ [0.72, 1.0]；`pine` 的布局用 7 个沿主轴两侧交替的针叶束位置（仍满足同一字段范围）。
- 新增 `clusterTexture(shape, size = 512)`：画两张 canvas（alpha 形状 + 明暗），对 `clusterLayout(shape)` 每片叶执行 `ctx.save(); translate(cx, cy); rotate(rot); scale(scale); translate(-0.5, -0.5)` 后调用对应 `SHAPES[shape]` 绘制；明暗 canvas 再乘 `shade`（`globalAlpha` 或 `source-atop` 填充）；合成方式与 `leafTexture` 相同的 RGBA 打包与 DataTexture 设置。

- [ ] **Step 4: 运行单测与配置自检**

Run: `npm test && npm run check`
Expected: 全部 PASS，`配置自检通过：5 个场景、7 个声部、3 种呼吸节奏`。

- [ ] **Step 5: 提交**

```bash
git add tests/textures.test.mjs
git commit -m "test: add cluster card layout tests

test: 增加叶簇卡片布局测试"
git add src/scene/textures.js
git commit -m "feat: upgrade leaf textures and add cluster card textures

feat: 升级叶片纹理并新增叶簇卡片纹理"
```

---

### Task 3: 弯曲枝干管生成模块

**Files:**
- Create: `src/scene/tubes.js`
- Test: `tests/tubes.test.mjs`

**Interfaces:**
- Produces:
  - `export function createTubeBuffers(): { position: number[], normal: number[], uv: number[], tree: number[], bark: number[], flow: number[], index: number[] }`
  - `export function bezier3(a: [number, number, number], c: [number, number, number], b: [number, number, number], n: number): number[][]`（返回 n+1 个点，含起终点）
  - `export function emitTube(out, points: number[][], r0: number, r1: number, meta: { tree: [number, number, number, number], seed: number, flare?: number }, opts?: { radial?: number, rootFlare?: number }): void`
    - 沿折线做平行输运标架；半径沿弧长从 `r0` 线性收到 `r1`，起始 15% 弧长额外乘以 `1 + rootFlare * (1 - smoothstep(0, 1, t/0.15))`；`rootFlare` 默认 0.35。
    - 顶点属性：`uv = (绕周 0..1, 弧长米数)`；`tree` = meta.tree 每顶点重复；`bark = (seed, flare ?? 0)`；`flow = (vNorm 0..1 沿枝, rootWeight = 1 - smoothstep(0, 0.15, vNorm))`。
    - 法线为径向单位向量；`index` 为外向绕序三角形。
  - `export function finishTubeBuffers(out): { position: Float32Array, normal: Float32Array, uv: Float32Array, tree: Float32Array, bark: Float32Array, flow: Float32Array, index: Uint32Array, count: number, indexCount: number }`（`count` 为顶点数）

- [ ] **Step 1: 写失败测试**

`tests/tubes.test.mjs`：

```js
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
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/tubes.test.mjs`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `src/scene/tubes.js`**

要点：标架初始化取与首段切线最不平行的世界轴叉乘；后续环用上一环法线/副法线绕当前切线旋转（平行输运）；每环按 `radial` 等角生成顶点后做三角形（相邻环同角度 `a,b` 构成两个三角，绕序保证外法线朝外）；收尾用 `Float32Array`/`Uint32Array` 包装并把 `count` 设为顶点数。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/tubes.test.mjs`
Expected: 3 个测试 PASS。

- [ ] **Step 5: 提交**

```bash
git add tests/tubes.test.mjs
git commit -m "test: add curved branch tube tests

test: 增加弯曲枝干管测试"
git add src/scene/tubes.js
git commit -m "feat: add curved tapered tube generator

feat: 新增弯曲收细枝干管生成模块"
```

---

### Task 4: 树种枝干骨架、叶簇 LOD 与烘焙 AO（`forest.js` 改写）

**Files:**
- Modify: `src/scene/forest.js`
- Modify: `tests/forest.test.mjs`

**Interfaces:**
- Consumes: `createTubeBuffers`, `bezier3`, `emitTube`, `finishTubeBuffers`（Task 3）；`mulberry32`、`groundY`、`creekX`、`lerp`、`clamp`。
- Produces:
  - `export function buildForest(speciesId: string, q = 1, water = false, tier: 'high'|'medium'|'low' = 'high'): ForestData`
  - `export function crownAO(crown: { x: number, y: number, z: number, r: number }, x: number, y: number, z: number): number`
  - `export function lodTier(d: number): 0 | 1 | 2`
  - `ForestData = { trunks, leaves, clusters, litter, trees, stats }`：
    - `trunks` = `finishTubeBuffers` 结果（合并网格：`position/normal/uv/tree/bark/flow/index/count`）
    - `leaves` = `{ count, center(3), normal(3), axis(3), params(4: size, phase, ao, flex), color(3), tree(4) }`（仅 high 档近景 D0 弯曲叶片；其他情况 `count = 0`）
    - `clusters` = `{ count, center(3), normal(3), axis(3), params(4: size, aspect, phase, ao), color(3), tree(4), kind(1: 0=D1, 1=D2, 2=松针近景交叉卡) }`
    - `litter` = 与 `leaves` 同结构（平躺落叶，`params.w = 0`）
    - `trees` = `[{ x, y, z, h, crown: { x, y, z, r } }]`（保持 `pickTree` / `leafBurst` 可用）
    - `stats` = `{ leaves, clusters, tubeVerts, tubeTris }`
  - `SPECIES` 保留现有全部字段；每项新增 `leavesPerCluster: number` 与 `clusterAspect: number`。

- [ ] **Step 1: 改写测试（先失败）**

`tests/forest.test.mjs` 替换为：

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildForest, SPECIES, crownAO, lodTier } from '../src/scene/forest.js';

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
}
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/forest.test.mjs`
Expected: FAIL（`crownAO`/`lodTier` 未导出、`buildForest` 返回旧结构）。

- [ ] **Step 3: 实现 `forest.js`**

**SPECIES 新增字段**：`leavesPerCluster` / `clusterAspect` 取值：bamboo 6 / 0.75、maple 6 / 1.1、pine 7 / 1.0、birch 7 / 1.0、broadleaf 6 / 1.1。

**Builder 改写**：
- 删除 `this.m/this.t/this.b` 与 `seg`，改为 `this.tubes = createTubeBuffers()` 和 `tube(points, r0, r1, tree, seed, flare)` → 调 `emitTube`；`tubeBezier(a, c, b, r0, r1, tree, seed, flare, n = 4, radial = 5)` 便捷方法（内部 `bezier3` + `emitTube`）。
- `leaf(...)` 增加 `ao` 参数写入 `params = [size, phase, ao, flex]`（原 `depth` 位改为 `ao`）。
- 新增 `cluster(cx, cy, cz, nx, ny, nz, ax, ay, az, size, aspect, phase, ao, col, tree, kind)` 写入 `clusters` 数组。
- `litter` 写入独立的 `litter` 数组而不是 `leaf`。
- `finish()` 返回上述 `ForestData`（`trunks: finishTubeBuffers(this.tubes)`，`trees` 原样）。

**AO**：`crownAO(crown, x, y, z)` 按归一化椭球坐标 `r` 与相对高度 `dy` 计算：
`shell = clamp((r - 0.25) / 0.65, 0, 1)`，`top = clamp(dy * 0.5 + 0.5, 0, 1)`，返回 `0.35 + 0.65 * (0.55 * shell + 0.45 * top)`。所有叶片/叶簇的 `ao` 都通过它计算（树冠外的细枝可传 `min(1, crownAO + 0.05)`）。

**LOD 规则**（`lodTier(d)` 返回 0/1/2；`tier` 为 `high` 时按距离使用 D0/D1/D2；`medium`/`low` 恒用 D1（d<32）/D2（d≥32））。密度 `k = lodOf(d) * q` 沿用；D0 单片叶数 = 簇叶数 × k（至少 1），卡片数 = 簇数 × k（至少 1）；远景 D2 卡片尺寸 ×1.35、数量再 ×0.7 并计入 `k`。**每种树生成叶簇锚点而不是随机散片**：锚点来自枝梢和细枝节点，每簇按树种布局（竹：下垂扇状；枫：围绕枝梢掌状；松：沿横枝成束；桦：沿下垂小枝互生；阔叶：枝端外展）生成 `leavesPerCluster` 片叶/卡，朝向 = 簇主轴 + 向外/向上 + 少量随机抖动，`color` 实例色沿用 `leafColor`/枫的 `MAPLE_HUES`。

**五种树枝干骨架**（弧度、长度允许实现时以截图微调，但结构必须实现）：
- 共享：主干用 2 段 `tubeBezier`（带轻微 S 弯或倾斜），根点在地面下 0.5m，`flare = 0.6`；主干径向 7，主要枝 5，细枝 4；环数：主干每段 5，主枝 4，细枝 3。细枝仅当 `d < 32` 时生成。
- **bamboo**：微弯竹竿（2 段，高 8–14m，底半径 0.035–0.065 收到梢部 0.004）；上部 60% 每节生 1–2 根下垂细侧枝（长 0.45–1.15m，`d<32` 才生成管体，否则只保留叶簇锚点）；叶簇沿侧枝成串（每侧枝 2–3 簇，`d<18` 时每簇 D0 叶或 D1 卡）。
- **pine**：通直或微倾主干（高 13–22m，半径 0.17–0.34 收到 0.03）；从 `h0 = H*(0.36..0.48)` 到梢部按 0.7–1.05m 层距轮生 3–5 根横枝，横枝先微垂后上扬（2 段贝塞尔，长随高度递减）；每根横枝沿长度生针叶簇（D0：2 张交叉卡 `kind=2`，方向互相垂直；D1/D2：1 张卡），树顶额外 7 张；针叶簇尺寸 0.55–0.9m。
- **maple**（`crownTree`）：主干到 40–48% 高度分叉；3–5 根上扬曲枝（`el` 0.5–1.05，长 `rx*(0.8..1.15)`）；每根大枝再分 2 根弯曲小枝，`d<32` 时每小枝再分 2 根细枝；叶簇集中在细枝/小枝梢（每锚点一簇，D0/D1），外加少量（约 25%）沿小枝中段的簇；冠层椭球参数保持 `rx/ry`，`tree.crown` 不变。
- **birch**：纤细微弯主干（高 9–15m，半径 0.09–0.17 收到 0.02）；8–12 根拱形下垂枝（贝塞尔中点上扬、末端下垂，长 `(1.3..2.8)*(1-0.55t)`）；叶簇沿枝条 0.3–1.0 段互生（每枝 3–4 簇）。
- **broadleaf**（`crownTree`）：外展大枝 4–6 根（比枫更平展、更长），二级枝 + `d<32` 的细枝；圆润浓密叶簇集中在枝端与二级枝中段。

**叶簇卡片尺寸**：单片叶 `size` 沿用 `S.leaf.w` 范围；D1 卡片尺寸 ≈ `叶宽均值 × 3.2`，D2 ≈ `× 4.4`；叶簇比例 `aspect = S.clusterAspect`；`phase` 用 `rng()`；`flex` 沿用原树种值（竹 1.25、枫 1、桦 1.2、阔叶 1、松 0.8）。`litter` 数量与颜色沿用现有逻辑。

- [ ] **Step 4: 运行测试与配置自检**

Run: `npm test && npm run check`
Expected: 全部 PASS，配置自检通过；顺带确认 Node 下单场景生成耗时（可临时 `node -e` 打印 `buildForest('maple',1,false,'high')` 耗时）目标 ≤300ms，超了先记录，Task 10 处理。

- [ ] **Step 5: 提交**

```bash
git add tests/forest.test.mjs
git commit -m "test: cover forest skeleton, LOD tiers and baked AO

test: 覆盖森林枝干骨架、LOD 档位与烘焙 AO"
git add src/scene/forest.js
git commit -m "feat: rebuild forest with curved branches, leaf clusters and baked AO

feat: 用弯曲枝干、叶簇与烘焙 AO 重写森林生成"
```

---

### Task 5: 弯曲叶片网格数据

**Files:**
- Create: `src/scene/leafgeo.js`
- Test: `tests/leafgeo.test.mjs`

**Interfaces:**
- Produces: `export function leafGeometryData(cols = 3, rows = 4): { position: Float32Array, normal: Float32Array, uv: Float32Array, index: Uint16Array, count: number }`
  - 局部坐标 `x ∈ [-0.5, 0.5]`（宽）、`y ∈ [-0.5, 0.5]`（长）、`z` 为弯曲量；`uv = (x+0.5, y+0.5)`；法线由相邻三角面/中心差分计算并归一化。

- [ ] **Step 1: 写失败测试**

`tests/leafgeo.test.mjs`：

```js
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
  let minZ = Infinity, maxZ = -Infinity;
  for (let i = 0; i < g.count; i++) {
    const x = g.position[i * 3], y = g.position[i * 3 + 1], z = g.position[i * 3 + 2];
    assert.ok(x >= -0.5 && x <= 0.5 && y >= -0.5 && y <= 0.5);
    assert.ok(g.uv[i * 2] >= 0 && g.uv[i * 2] <= 1);
    minZ = Math.min(minZ, z); maxZ = Math.max(maxZ, z);
    const nl = Math.hypot(g.normal[i * 3], g.normal[i * 3 + 1], g.normal[i * 3 + 2]);
    assert.ok(Math.abs(nl - 1) < 1e-3);
  }
  assert.ok(Math.abs(maxZ - minZ) > 0.03, '叶片应有可见弯曲');
  for (const i of g.index) assert.ok(i < g.count);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/leafgeo.test.mjs`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `src/scene/leafgeo.js`**

网格：`cols=3` 列 `x = -0.5 + i/(cols-1)`，`rows=4` 行 `y = -0.5 + j/(rows-1)`；弯曲公式：沿宽度 V 折 `z += -0.10 * (1 - 4*x*x)`（两侧略向后），沿长度拱起 `z += 0.14 * (1 - 4*y*y)`（中点鼓起、叶尖叶基回落），得到 maxZ-minZ ≈ 0.14；法线用网格中心差分（`dz/dx`、`dz/dy`，`normalize([-dzdx, -dzdy, 1])`）；索引为每格两个三角、CCW 朝 +Z。

- [ ] **Step 4: 运行测试确认通过**

Run: `node --test tests/leafgeo.test.mjs`
Expected: PASS。

- [ ] **Step 5: 提交**

```bash
git add tests/leafgeo.test.mjs
git commit -m "test: add curved leaf geometry tests

test: 增加弯曲叶片几何测试"
git add src/scene/leafgeo.js
git commit -m "feat: add curved leaf mesh data

feat: 新增弯曲叶片网格数据"
```

---

### Task 6: 叶片/叶簇材质升级与森林网格组装

**Files:**
- Modify: `src/scene/materials.js`
- Modify: `src/scene/world.js`

**Interfaces:**
- Consumes: `ForestData`（Task 4）、`leafGeometryData`（Task 5）、`TEXTURE_SIZES` / `leafTexture` / `clusterTexture`（Task 2）。
- Produces:
  - `createMaterials(shared)` 新增 `m.cluster`（uniforms：`uLeaf`、`uAspect`、`uAlphaTest`、`uTexSize`、`uSheen`、`uWet`），`m.leaf` 增加 `uTexSize`、`uSheen`、`uWet`，`m.falling` 增加 `uTexSize`、`uSheen`、`uWet`。
  - `World.tier: 'low'|'medium'|'high'`（构造时取 `this.level`，降级不变）。
  - `World.forest = { trunks, leaves, clusters, litter, counts: { trunks, leaves, clusters, litter }, buildMs }`（`trunks` 为 `THREE.Mesh`，其余为 `THREE.Mesh` + InstancedBufferGeometry）。
  - `World.baseWet: number`（`_applyScene` 设置，供 `update` 求湿润度）。

- [ ] **Step 1: 更新 `materials.js` 的叶片/叶簇着色器**

- `LEAF_VERT`：`parameters` 第 3 位改为 `vAO = aParams.z`（0..1）；保留风摆/两次旋转；world = `aCenter + t1*(position.x*size) + b2*(position.y*size*uAspect) + n2*(position.z*size)`；`vNormal = normalize(t1*normal.x + b2*normal.y + n2*normal.z)`；`vTrans = step(0.01, flex)`；新增 `varying float vShadowRecv; vShadowRecv = step(0.01, flex);`（落叶 `flex=0` 不接收实时阴影）。
- `LEAF_FRAG`（叶片与叶簇共用，`m.leaf` 与 `m.cluster` 共用）：varying 由 `vDepth` 改为 `vAO` 并新增 `vShadowRecv`（声明 `varying float vAO; varying float vShadowRecv;`，Task 8 用它决定是否采样实时阴影）；新增 `uniform float uTexSize; uniform float uSheen; uniform float uWet;`；mip 补偿用 `dFdx(vUv * uTexSize)`；光照：
  - `base *= 1.0 - 0.18 * uWet * uWet;`
  - `ao = mix(0.35, 1.0, vAO);`
  - `float ndl = dot(N, uSunDir); float wrap = ndl * 0.5 + 0.5;`
  - `lit = base * (hemi(N) * ao + uSunColor * (max(ndl, 0.0) * 0.65 + wrap * 0.35) * mix(0.4, 1.0, vAO));`
  - 透射：`back = pow(max(dot(-V, uSunDir), 0.0), 3.0); trans = (max(-ndl, 0.0) * 0.55 + back * 0.85) * vTrans; lit += base * uSunColor * trans * vec3(1.15, 1.08, 0.6) * 0.55 * ao;`
  - 高光：`H = normalize(uSunDir + V); spec = pow(max(dot(N, H), 0.0), 28.0) * uSheen * (0.35 + uWet * 1.1); lit += uSunColor * spec * 0.35 * ao;`
  - 之后仍 `applyFog` + `OUTPUT`，输出 `vec4(lit, edge)`。
- 新 `CLUSTER_VERT`：attributes `aCenter/aNormal/aAxis/aParams(4: size, aspect, phase, ao)/aColor/aTree/aKind`；标架构造同 `LEAF_VERT`；簇颤动：绕 `b` 轴附加 `sin(uTime*(1.6+phase)+phase*30.0)*0.12*windStrength()` 的旋转；`world = aCenter + t1*(position.x*size) + b2*(position.y*size*aspect) + n2*(position.z*size*0.4)`（quad 顶点 z=0）；`+ swayOffset(aTree.xyz, aCenter.y, aTree.w)`；`vUv = uv; vColor = aColor; vWorld = world; vNormal = n2; vAO = aParams.w; vTrans = 1.0; vShadowRecv = 1.0;`（叶簇卡片整体透光、接收实时阴影）。
- `FALL_VERT`：`world = center + (t * position.x + b * position.y * uAspect + n * position.z) * uFallSize;`（兼容弯曲叶片几何）；`vShadowRecv = 0.0;`（飘落叶片不接收实时阴影）；其余不变。
- `createMaterials`：`m.leaf.uniforms` 增 `uTexSize: V(512), uSheen: V(0.22), uWet: V(0)`；`m.falling.uniforms` 同样增；新增 `m.cluster`（`vertexShader: CLUSTER_VERT`，`fragmentShader: LEAF_FRAG`，`side: THREE.DoubleSide`，`alphaToCoverage: true`，`uniforms: { ...shared, uLeaf: V(null), uAspect: V(1), uAlphaTest: V(0.4), uTexSize: V(512), uSheen: V(0.2), uWet: V(0) }`）。

- [ ] **Step 2: 更新 `world.js` 的几何组装与材质绑定**

- `leafGeometry()`：用 `leafGeometryData()` 建 `THREE.InstancedBufferGeometry`（`position`、`normal`、`uv`、`index`），返回供实例化网格附加 instance 属性；`_buildStatic` 里 `falling` 的几何也改用 `leafGeometry()`。
- `_buildForest(sc)`：
  - 释放旧森林：移除 `this.forest` 中全部 mesh（`trunks/leaves/clusters/litter`），逐个 `geometry.dispose()`（材质共享不 dispose）。
  - `const t0 = performance.now(); const data = buildForest(vis.species, this.q.leaf, vis.water, this.tier); const buildMs = performance.now() - t0;`
  - `trunks`：`BufferGeometry` + `setAttribute('position'|'normal'|'uv', BufferAttribute)`、`aTree`(4)、`aBark`(2)、`aFlow`(2)、`setIndex(new THREE.BufferAttribute(data.trunks.index, 1))`；`Mesh(tg, this.mats.trunk)`，`frustumCulled = false`。
  - `leaves`：`leafGeometry()` + 实例属性 `aCenter/aNormal/aAxis/aParams/aColor/aTree`（`instAttr` 已存在）；`instanceCount = data.leaves.count`；`Mesh(lg, this.mats.leaf)`。
  - `clusters`：`quad()` + 实例属性 `aCenter/aNormal/aAxis/aParams/aColor/aTree/aKind`；`instanceCount = data.clusters.count`；`Mesh(cg, this.mats.cluster)`。
  - `litter`：`leafGeometry()` + 实例属性同 leaves；`instanceCount = data.litter.count`；`Mesh(litterG, this.mats.leaf)`。
  - 全部 `frustumCulled = false`；`this.scene.add(trunks, leaves, clusters, litter)`；保存 `this.forest = { trunks, leaves, clusters, litter, counts: {...}, buildMs }`。
- `_applyScene(sc)`：`this.baseWet = S ... vis.ground.wet`；`const size = TEXTURE_SIZES[this.tier]`；`tex = leafTexture(vis.species, size)`、`ctex = clusterTexture(vis.species, size)`；设置 `M.leaf.uniforms.uLeaf/uAspect/uTexSize`、`M.cluster.uniforms.uLeaf/uTexSize`、`M.falling.uniforms.uLeaf/uTexSize/uAspect`。
- `update(dt, eng)`：在雨量更新后计算 `const wet = Math.min(1, this.baseWet + this.rainAmt * 0.45);` 并写入 `M.leaf/M.cluster/M.falling.uniforms.uWet.value = wet`。
- 注意材质共享 uniform 引用：`m.leaf` 与 `m.falling` 的 `uLeaf` 是各自独立 uniform 对象（因为 `{ ...shared, uLeaf: V(null) }`），两处都要设置。

- [ ] **Step 3: 自检与浏览器冒烟验证**

Run: `npm test && npm run check`
预期全部通过；`npm run dev -- --port 5197 --strictPort`（后台）后：

```bash
playwright-cli goto "http://127.0.0.1:5197/?scene=maple&q=high"
playwright-cli eval "() => new Promise(r => setTimeout(() => r(JSON.stringify(window.__forest.world.forest.counts)), 2500))"
playwright-cli screenshot --filename=shots/maple-after-task6-high.png
playwright-cli goto "http://127.0.0.1:5197/?scene=maple&q=medium"
playwright-cli eval "() => new Promise(r => setTimeout(() => r(JSON.stringify(window.__forest.world.forest.counts)), 2500))"
playwright-cli screenshot --filename=shots/maple-after-task6-medium.png
```

预期：high 的 `leaves > 0 && clusters > 0 && trunks > 0`，medium 的 `leaves === 0 && clusters > 0`；截图能看到弯曲树干与成簇叶片；控制台无报错（`playwright-cli console` 若有输出应无 error）。

- [ ] **Step 4: 提交**

```bash
git add src/scene/materials.js
git commit -m "feat: add curved leaf and cluster card materials with baked AO lighting

feat: 新增弯曲叶片与叶簇卡片材质及烘焙 AO 光照"
git add src/scene/world.js
git commit -m "feat: assemble merged branch mesh and instanced leaf/cluster meshes

feat: 组装合并枝干网格与实例化叶片/叶簇网格"
```

---

### Task 7: 地面树影烘焙与 `sunVis` 采样

**Files:**
- Create: `src/scene/shadows.js`
- Modify: `src/scene/glsl.js`
- Modify: `src/scene/materials.js`
- Modify: `src/scene/world.js`
- Test: `tests/shadows.test.mjs`

**Interfaces:**
- Consumes: `ForestData.trees`（Task 4）；`COMMON` 与 `dapple`（`glsl.js`）。
- Produces:
  - `export const GROUND_SHADOW_SIZE = 256`, `export const GROUND_SHADOW_RADIUS = 40`
  - `export function groundShadowData(trees, sunDir: [number, number, number] | THREE.Vector3, opts?: { size?: number, radius?: number }): Uint8Array`（纯 CPU；255=全亮，越小越暗；像素映射 `uv = p.xz / (2*radius) + 0.5`，与 GLSL 一致，`data[iz*size+ix]` 中 `iz` 对应 `v=0` → `z=-radius`）
  - `export function groundShadowTexture(trees, sunDir, opts): THREE.DataTexture`（`RedFormat`、`UnsignedByteType`、`LinearFilter`、`ClampToEdgeWrapping`、`unpackAlignment = 1`、`generateMipmaps = false`；默认 1×1 白色纹理 `WHITE_SHADOW` 同时导出）
  - `glsl.js` `makeShared()` 新增共享 uniform：`uGroundShadow`（默认 `WHITE_SHADOW`）、`uGroundShadowAmt`（默认 1）、`uGroundShadowSize`（默认 `2 * GROUND_SHADOW_RADIUS`）、`uDappleAmt`（默认 1）；`COMMON` 新增同名声明与 `float groundShadowAt(vec2 p)`、`float sunVis(vec2 p)`。
  - `_buildForest(sc)` 返回 `data`（`_applyScene` 用来烘焙地面树影）。

- [ ] **Step 1: 写失败测试**

`tests/shadows.test.mjs`：

```js
import test from 'node:test';
import assert from 'node:assert/strict';
import { groundShadowData, GROUND_SHADOW_RADIUS } from '../src/scene/shadows.js';

test('groundShadowData：无树全亮，树冠投影中心变暗，远角保持全亮', () => {
  const sun = [0, 1, 0];
  const empty = groundShadowData([], sun);
  assert.equal(empty.length, 256 * 256);
  assert.ok(empty.every((v) => v === 255));

  const tree = { x: 0, y: 0, z: 0, h: 10, crown: { x: 0, y: 10, z: 0, r: 3 } };
  const data = groundShadowData([tree], sun);
  const at = (x, z) => {
    const size = 256;
    const ix = Math.min(size - 1, Math.max(0, Math.floor((x / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size)));
    const iz = Math.min(size - 1, Math.max(0, Math.floor((z / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size)));
    return data[iz * size + ix];
  };
  assert.ok(at(0, 0) < 160, '树冠正下方应被树影压暗');
  assert.equal(at(35, 35), 255, '远处角落应不受影响');
});

test('groundShadowData：斜射太阳把树影推离树根', () => {
  const sun = [0.6, 0.6, 0];
  const tree = { x: 0, y: 0, z: 0, h: 8, crown: { x: 0, y: 8, z: 0, r: 2.5 } };
  const data = groundShadowData([tree], sun);
  const size = 256;
  const at = (x, z) => {
    const ix = Math.floor((x / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size);
    const iz = Math.floor((z / (2 * GROUND_SHADOW_RADIUS) + 0.5) * size);
    return data[iz * size + ix];
  };
  // 太阳在 +x 方向，树影落在 -x 一侧约 8m 处
  assert.ok(at(-8, 0) < 200);
  assert.ok(at(-8, 0) < at(8, 0));
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/shadows.test.mjs`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `shadows.js` 与 `glsl.js`**

`shadows.js`：
- `groundShadowData`：太阳方向归一化（`y <= 0.05` 时全部 255）；对每棵有 `crown` 的树：
  - 树冠投影中心 `(cx - sx * cy / sy, cz - sz * cy / sy)`，半径 `crown.r * 0.95`，在包围盒内按距离 `d/r` 用 `1 - smoothstep(0.55, 1.05, d/r)` 算遮蔽；
  - 主干投影：从树根 `(x, z)` 到 45% 树高的投影点，半径 0.22，遮蔽 `0.55 * (1 - smoothstep(0.4, 1.0, d/0.22))` 沿线段按最近距离计算；
  - 每像素取所有遮蔽最大值 `occ`，输出 `Math.round(255 * (1 - Math.min(1, occ * 0.85)))`。
- `WHITE_SHADOW`：`new THREE.DataTexture(new Uint8Array([255]), 1, 1, THREE.RedFormat)`，`needsUpdate = true`。
- `groundShadowTexture`：把 `groundShadowData` 包装为 `THREE.DataTexture(data, size, size, THREE.RedFormat)`，设置上述参数并 `needsUpdate = true`。

`glsl.js`：
- `makeShared()` 增 4 个 uniform（`uGroundShadow` 默认 `WHITE_SHADOW`）。
- `COMMON` 增声明与：
```glsl
float groundShadowAt(vec2 p) {
  vec2 uv = p / uGroundShadowSize + 0.5;
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  return texture2D(uGroundShadow, uv).r;
}
float sunVis(vec2 p) {
  return mix(1.0, groundShadowAt(p), uGroundShadowAmt) * mix(1.0, dapple(p), uDappleAmt);
}
```
（`sunVis` 放在 `dapple` 定义之后。）

`materials.js`：`GROUND_FRAG` 中 `float shade = dapple(p);` → `float shade = sunVis(p);`；`GRASS_FRAG` 中 `dapple(vWorld.xz)` → `sunVis(vWorld.xz)`。

- [ ] **Step 4: `world.js` 接入地面树影**

- `_buildForest(sc)` 末尾 `return data;`。
- `_applyScene(sc)` 中 `const data = this._buildForest(sc);` 之后：
  - 生成 `groundShadowTexture(data.trees, sh.uSunDir.value, { size: GROUND_SHADOW_SIZE, radius: GROUND_SHADOW_RADIUS })`，释放旧的 `this.groundShadowTex`，保存并赋给 `sh.uGroundShadow.value`、`sh.uGroundShadowSize.value = GROUND_SHADOW_RADIUS * 2`、`sh.uGroundShadowAmt.value = 1`、`sh.uDappleAmt.value = 1`（Task 8 会按档位覆盖）。
- 导入 `groundShadowTexture, groundShadowData?, GROUND_SHADOW_SIZE, GROUND_SHADOW_RADIUS`。

- [ ] **Step 5: 运行测试与浏览器验证**

Run: `npm test && npm run check`
Expected: 全部 PASS。Playwright：打开 `?scene=maple&q=medium` 截图 `shots/maple-groundshadow-medium.png`，地面能看到与太阳方向一致的成片树影、且没有 WebGL 编译错误。

- [ ] **Step 6: 提交**

```bash
git add tests/shadows.test.mjs
git commit -m "test: add baked ground shadow tests

test: 增加烘焙地面树影测试"
git add src/scene/shadows.js
git commit -m "feat: add ground shadow bake and texture helper

feat: 新增地面树影烘焙与纹理辅助"
git add src/scene/glsl.js
git commit -m "feat: add ground shadow uniform and sunVis helper to shared GLSL

feat: 共享 GLSL 新增地面树影 uniform 与 sunVis 辅助函数"
git add src/scene/materials.js
git commit -m "feat: shade ground and grass with baked tree shadows

feat: 地面与草使用烘焙树影与风动光斑组合着色"
git add src/scene/world.js
git commit -m "feat: bake per-scene ground shadow texture on scene apply

feat: 切换场景时烘焙并绑定地面树影纹理"
```

---

### Task 8: 高画质静态太阳阴影图

**Files:**
- Modify: `src/scene/shadows.js`
- Modify: `src/scene/glsl.js`
- Modify: `src/scene/materials.js`
- Modify: `src/scene/world.js`
- Modify: `tests/shadows.test.mjs`

**Interfaces:**
- Consumes: `ForestData` 网格、`COMMON`/`OUTPUT`、`mats.leaf`/`mats.cluster` 纹理。
- Produces:
  - `export const SHADOW_MAP_SIZE = 2048`、`SHADOW_RADIUS = 46`、`SHADOW_CENTER = [0, 6, 0]`
  - `export function makeShadowMatrix(sunDir: THREE.Vector3 | [number, number, number], center = SHADOW_CENTER, radius = SHADOW_RADIUS): THREE.Matrix4`（正交相机：位置 = center + normalize(sunDir) * 60，看向 center，`[-r,r]`，near 0.1，far 140；返回 `bias * projection * viewMatrix`，bias 把 NDC [-1,1] 映射到 [0,1]）
  - `export function createShadowTarget(size = SHADOW_MAP_SIZE): THREE.WebGLRenderTarget`（RGBA8、Nearest 过滤、无 mipmap、depthBuffer true）
  - `export const PACK_DEPTH_GLSL`（`vec4 packDepth(float d)` 24 位打包）与 `export const UNPACK_DEPTH_GLSL`（`float unpackDepth(vec4 c)`；`@glsl` 字符串）
  - `glsl.js` 共享 uniform 新增：`uShadowMap`（默认 1×1 白色 RGBA DataTexture）、`uShadowMatrix`（`new THREE.Matrix4()`）、`uShadowTexel`（`1 / SHADOW_MAP_SIZE`）、`uShadowOn`（0）、`uShadowAmount`（0.72）、`uShadowBias`（0.0015）；`COMMON` 新增声明、`unpackDepth` 与 `float sunShadow(vec3 worldPos)`（`uShadowOn < 0.5` 直接返回 1；裁剪空间越界返回 1；3×3 PCF 比较 `sc.z - uShadowBias` 与解包深度；返回 `mix(1.0 - uShadowAmount, 1.0, lit)`）。
  - `createMaterials` 新增 `m.shadowSolid` / `m.shadowLeaf` / `m.shadowCluster` 三个深度材质。
  - `World._applyShadowState()` 与 `World.shadowRT`。
  - `QUALITY` 每档新增 `shadows` 字段：low false / medium false / high true。

- [ ] **Step 1: 扩展测试（先失败）**

在 `tests/shadows.test.mjs` 追加：

```js
import * as THREE from 'three';
import { makeShadowMatrix } from '../src/scene/shadows.js';

test('makeShadowMatrix 把观察中心映射到阴影裁剪空间内', () => {
  const m = makeShadowMatrix([0, 1, 0], [0, 6, 0], 46);
  const p = new THREE.Vector3(0, 6, 0).applyMatrix4(m);
  for (const c of [p.x, p.y, p.z]) assert.ok(c > 0 && c < 1);
  const far = new THREE.Vector3(100, 6, 0).applyMatrix4(m);
  assert.ok(far.x < 0 || far.x > 1);
});

test('makeShadowMatrix：更靠近太阳的点深度更小', () => {
  const sun = new THREE.Vector3(0.3, 0.8, -0.52).normalize();
  const m = makeShadowMatrix(sun, [0, 6, 0], 46);
  const a = new THREE.Vector3(0, 0, 0).applyMatrix4(m);
  const b = new THREE.Vector3(0, 12, 0).applyMatrix4(m);
  assert.ok(b.z < a.z);
});
```

- [ ] **Step 2: 运行测试确认失败**

Run: `node --test tests/shadows.test.mjs`
Expected: FAIL（`makeShadowMatrix` 未导出）。

- [ ] **Step 3: 实现 `shadows.js` 与 `glsl.js` 的阴影部分**

- `shadows.js` 按 Interfaces 实现 `makeShadowMatrix`（用 `THREE.Matrix4`/`OrthographicCamera` 或直接 `lookAt` 矩阵，注意相机看向 center 且 up 不共线于 sunDir，例如 `up = [0,1,0]` 在 sunDir 接近竖直时换 `[1,0,0]`）、`createShadowTarget`、`PACK_DEPTH_GLSL`、`UNPACK_DEPTH_GLSL`。打包/解包用标准 24 位 RGBA 编码（`pack: fract(d * vec4(1, 255, 65025, 16581375))` 并减进位；`unpack: dot(c, vec4(1, 1/255, 1/65025, 1/16581375))`）。
- `glsl.js`：导入 `UNPACK_DEPTH_GLSL`；`makeShared()` 与 `COMMON` 增加上述 uniform 和 `sunShadow` 函数（声明放在 `applyFog` 之前即可，供所有片元着色器使用）。
- `GROUND_FRAG`、`GRASS_FRAG`、`WATER_FRAG`、`LEAF_FRAG`、`TRUNK_FRAG`：太阳直射项乘 `sunShadow(vWorld)`：地面/草为 `shade * sunShadow(vWorld)` / `sunVis(...) * sunShadow(vWorld)`；水面的太阳高光/闪烁直射项乘 `sunShadow(vWorld)`；叶片 `float sh = vShadowRecv > 0.5 ? sunShadow(vWorld) : 1.0;`（落叶与飘落叶片因此跳过阴影采样），直射漫反射与高光 `* sh`，透射 `* mix(0.4, 1.0, sh)`；树干直射 `* sunShadow(vWorld)`。

- [ ] **Step 4: 添加阴影深度材质（`materials.js`）**

- `SHADOW_SOLID_VERT/FRAG`：合并枝干网格（`position` + `modelMatrix` + `viewMatrix`/`projectionMatrix`），片元 `gl_FragColor = packDepth(gl_FragCoord.z);`。
- `SHADOW_LEAF_VERT`：`attribute vec3 aCenter; attribute vec3 aNormal; attribute vec3 aAxis; attribute vec4 aParams;`（aColor/aTree 未用可不声明）`uniform float uAspect;`；用与 `LEAF_VERT` 相同的基向量（无风、无抖动、无 sway）计算 `world = aCenter + t*(position.x*size) + b*(position.y*size*uAspect) + n*(position.z*size);`，`vUv = uv;`。
- `SHADOW_CLUSTER_VERT`：`attributes aCenter/aNormal/aAxis/aParams`；`size = aParams.x, aspect = aParams.y`；`world = aCenter + t*(position.x*size) + b*(position.y*size*aspect) + n*(position.z*size*0.4);`，`vUv = uv;`。
- `SHADOW_ALPHA_FRAG`：`uniform sampler2D uLeaf; uniform float uAlphaTest; varying vec2 vUv;` + `PACK_DEPTH_GLSL`；`if (texture2D(uLeaf, vUv).a < uAlphaTest) discard; gl_FragColor = packDepth(gl_FragCoord.z);`。
- `createMaterials`：`m.shadowSolid`（solid vert/frag）、`m.shadowLeaf`（`uAspect: V(1), uLeaf: V(null), uAlphaTest: V(0.36)`，`side: DoubleSide`）、`m.shadowCluster`（`uLeaf: V(null), uAlphaTest: V(0.4)`，`side: DoubleSide`）。

- [ ] **Step 5: `world.js` 静态阴影渲染与降级**

- `QUALITY` 增加 `shadows` 字段（如上）；构造时 `this.shadowRT = null`；导入 `shadows.js` 的 `SHADOW_MAP_SIZE, SHADOW_RADIUS, SHADOW_CENTER, makeShadowMatrix, createShadowTarget`。
- `_buildForest(sc)` 创建四个网格后调用 `this._buildSunShadow(sc)`：
  - 释放旧 `this.shadowRT`（`dispose()`），置 `this.shadowRT = null`。
  - 仅当 `this.tier === 'high' && this.q.shadows` 时渲染：`rt = createShadowTarget(SHADOW_MAP_SIZE)`；临时 `shadowScene` 放入三个共享几何的 `Mesh`（`trunks.geometry` + `mats.shadowSolid`；`leaves.geometry` + `mats.shadowLeaf`；`clusters.geometry` + `mats.shadowCluster`），`frustumCulled = false`；正交相机按 `SHADOW_CENTER`/`SHADOW_RADIUS`/太阳方向构建（位置 `center + sunDir * 60`，`lookAt(center)`，`up` 竖直避免共线）；保存当前 `renderer.getRenderTarget()`、`getClearColor`/`getClearAlpha`，`setRenderTarget(rt)`、清屏为白色（不透明），`renderer.render(shadowScene, cam)`，恢复 render target 与清屏颜色。
  - 成功后设置 `sh.uShadowMap.value = rt.texture`、`sh.uShadowMatrix.value.copy(makeShadowMatrix(sh.uSunDir.value, SHADOW_CENTER, SHADOW_RADIUS))`、`sh.uShadowTexel.value = 1 / SHADOW_MAP_SIZE`，保存 `this.shadowRT = rt`。未启用实时阴影时 `uShadowMap` 保持默认白色纹理。
- `_applyScene`：在 `const data = this._buildForest(sc);` **之前**设置 `M.shadowLeaf.uniforms.uLeaf.value = tex; M.shadowCluster.uniforms.uLeaf.value = ctex; M.shadowLeaf.uniforms.uAspect.value = S.leaf.aspect;`（`_buildForest` 内会立刻渲染阴影图）；地面树影与 `_buildSunShadow` 完成之后调用 `this._applyShadowState()`：
  ```js
  _applyShadowState() {
    const sh = this.shared;
    const real = this.tier === 'high' && this.q.shadows && !!this.shadowRT;
    sh.uShadowOn.value = real ? 1 : 0;
    sh.uGroundShadowAmt.value = real ? 0 : 1;
    sh.uDappleAmt.value = real ? 0.35 : 1;
  }
  ```
- `_measure` 降级分支：`this.q = { ...this.q, pixelRatio: pr, bloom: pr >= 1.5, shadows: false }; this._applyShadowState(); this.resize();`（不重建几何、不重烘地面树影）。
- 切场景重建森林时旧 `shadowRT` 已释放；`new Scene()` 临时对象不加入主场景。

- [ ] **Step 6: 运行测试 + 浏览器验证**

Run: `npm test && npm run check`
Expected: 全部 PASS。

```bash
playwright-cli goto "http://127.0.0.1:5197/?scene=maple&q=high"
playwright-cli eval "() => new Promise(r => setTimeout(() => r(JSON.stringify({ on: window.__forest.world.shared.uShadowOn.value, ground: window.__forest.world.shared.uGroundShadowAmt.value, dapple: window.__forest.world.shared.uDappleAmt.value, counts: window.__forest.world.forest.counts })), 2500))"
playwright-cli screenshot --filename=shots/maple-shadow-high.png
playwright-cli eval "() => { const w = window.__forest.world; w.time = 10; for (let k = 0; k < 4; k++) for (let i = 0; i < 90; i++) w._measure(0.05); return JSON.stringify({ on: w.shared.uShadowOn.value, ground: w.shared.uGroundShadowAmt.value, dapple: w.shared.uDappleAmt.value, q: w.q }); }"
```

预期：high 初始 `on=1, ground=0, dapple=0.35`；强制降级后 `on=0, ground=1, dapple=1`；截图中树影方向与太阳一致（枫林太阳在 -x/-z 方向，影子朝 +x/+z），无控制台错误。强制降级后用 `playwright-cli goto` 重新加载恢复。

- [ ] **Step 7: 提交**

```bash
git add tests/shadows.test.mjs
git commit -m "test: add static sun shadow matrix tests

test: 增加静态太阳阴影矩阵测试"
git add src/scene/shadows.js
git commit -m "feat: add static sun shadow matrix, target and depth pack GLSL

feat: 新增静态太阳阴影矩阵、渲染目标与深度打包 GLSL"
git add src/scene/glsl.js
git commit -m "feat: add sun shadow sampling PCF to shared GLSL

feat: 共享 GLSL 新增太阳阴影 PCF 采样"
git add src/scene/materials.js
git commit -m "feat: add shadow depth casters and apply realtime sun shadow in materials

feat: 新增阴影深度投射材质并在主材质中应用实时太阳阴影"
git add src/scene/world.js
git commit -m "feat: render one-shot sun shadow map per scene and degrade to baked shadows

feat: 每场景渲染一次静态太阳阴影图，降级时回退烘焙树影"
```

---

### Task 9: 树皮材质升级（沿枝 UV、程序凹凸、湿润高光、边缘光）

**Files:**
- Modify: `src/scene/materials.js`
- Modify: `src/scene/world.js`

**Interfaces:**
- Consumes: 合并枝干几何属性 `position/normal/uv/aTree/aBark/aFlow`（Task 4/6）、`sunShadow`（Task 8）。
- Produces: `mats.trunk` 新增 `uWet` uniform；`TRUNK_VERT/FRAG` 不再使用 `instanceMatrix` 与 `vCircle`。

- [ ] **Step 1: 改写 `TRUNK_VERT`**

```glsl
${COMMON}
attribute vec4 aTree;
attribute vec2 aBark;
attribute vec2 aFlow;
varying vec3 vWorld;
varying vec3 vNormal;
varying vec2 vUv;
varying vec2 vFlow;
varying float vSeed;
void main() {
  vec3 wp = position + swayOffset(aTree.xyz, position.y, aTree.w);
  vWorld = wp;
  vNormal = normalize(normal);
  vUv = uv;
  vFlow = aFlow;
  vSeed = aBark.x;
  gl_Position = projectionMatrix * viewMatrix * vec4(wp, 1.0);
}
```

- [ ] **Step 2: 改写 `TRUNK_FRAG`**

- `uniform float uWet;` 新增（`createMaterials` 的 `m.trunk.uniforms` 加 `uWet: V(0)`）。
- 以 `vUv.x`（绕周 0..1）与 `vUv.y`（沿枝弧长米数）取代 `vCircle` 与 `vWorld.y`；保留现有 5 种树皮识别（`uBarkType < 0.5` 竹、`< 1.5` 松、`< 2.5` 枫、`< 3.5` 桦、其余阔叶），每种同时输出 `base` 颜色与 `h`（0..1 的程序高度）：
  - **竹**：竹节间隔 `fract(vUv.y * 1.8 + seed * 5.0)`，节点深色环 + 浅色粉环，纵向细纹 `ring(vUv.x, 18.0, vUv.y, seed)`，`h` 在节点处隆起；**松**：红褐鳞片（沿 v 拉长的噪声块），板片边缘 `h` 低、片心高；**枫**：纵向沟纹（绕周 16、沿枝 0.4 频率），沟底暗、棱上亮；**桦**：白树皮 + 横向黑色皮孔（沿 v 高频、绕周低频）+ 黑色斑痕；**阔叶**：深褐 + 苔藓（受 `N.y` 影响，更偏上方与根区）+ 细纹。
- 凹凸法线：用屏幕空间导数扰动：
  ```glsl
  vec3 N = normalize(vNormal);
  vec3 dpdx = dFdx(vWorld);
  vec3 dpdy = dFdy(vWorld);
  float dhx = dFdx(h);
  float dhy = dFdy(h);
  vec3 bump = normalize(N - (cross(dpdx, N) * dhx + cross(N, dpdy) * dhy) * (uBarkType < 0.5 ? 1.1 : 1.5));
  ```
- 湿润与 AO：`float wet = clamp(uWet, 0.0, 1.0); base *= 1.0 - 0.2 * wet * wet;` `float ao = 1.0 - 0.28 * vFlow.y;`（根区 `rootWeight` 压暗）`ao *= mix(0.78, 1.0, smoothstep(0.0, 0.35, vFlow.x));`
- 光照：
  - `vec3 V = normalize(cameraPosition - vWorld); float sh = sunShadow(vWorld);`
  - `vec3 lit = base * (hemi(bump) * ao + uSunColor * max(dot(bump, uSunDir), 0.0) * mix(1.0, 0.5, uCanopy) * sh);`
  - 边缘光：`lit += uSkyColor * pow(1.0 - max(dot(bump, V), 0.0), 3.0) * 0.16 * ao;`
  - 湿高光：`vec3 H = normalize(uSunDir + V); lit += uSunColor * pow(max(dot(bump, H), 0.0), 32.0) * wet * 0.55 * sh;`
  - 之后 `applyFog` 与 `OUTPUT`，输出 `vec4(lit, 1.0)`。

- [ ] **Step 3: `world.js` 写入树干湿润度**

在 `update` 的湿润度计算处增加 `M.trunk.uniforms.uWet.value = wet;`。

- [ ] **Step 4: 自检与浏览器验证**

Run: `npm test && npm run check`
预期通过；Playwright 打开 `?scene=pine&q=high`（雨天，wet 高）与 `?scene=maple&q=high` 各截一张 `shots/trunk-pine.png` / `shots/trunk-maple.png`，确认树皮有沟纹/鳞片起伏、竹/桦特征仍可辨、竹竿有竹节且无控制台着色器错误。

- [ ] **Step 5: 提交**

```bash
git add src/scene/materials.js
git commit -m "feat: upgrade bark shader with uv mapping, procedural bump, wet sheen and rim light

feat: 升级树皮着色器（沿枝 UV、程序凹凸、湿润高光与边缘光）"
git add src/scene/world.js
git commit -m "feat: drive tree bark wetness from scene wetness and rain

feat: 依据场景湿度与雨量驱动树皮湿润度"
```

---

### Task 10: 雾密度微调、枫林对比与整体验证

**Files:**
- Modify: `src/config/scenes.js`
- Modify: `src/scene/world.js`（仅当 `buildMs > 300` 需要按场景缓存时）

**Interfaces:**
- Consumes: 全部前序任务。
- Produces: 五场景新雾密度；枫林升级后对比截图与 FPS；构建耗时记录。

- [ ] **Step 1: 微调雾密度**

`src/config/scenes.js` 仅改 `visual.fog.density`：
- bamboo `0.03 → 0.024`
- pine `0.034 → 0.0265`
- birch `0.016 → 0.013`
- maple `0.024 → 0.022`
- broadleaf `0.03 → 0.028`

其余雾色、`sun`、`falloff` 与全部其他配置不变。

- [ ] **Step 2: 运行全部静态检查**

Run: `npm test && npm run check && npm run build`
Expected: 测试与配置自检通过；构建成功；随后还原构建产物：
```bash
git checkout -- forest-breath.html docs/index.html
```
（如 `docs/index.html` 或 `forest-breath.html` 无变化则无需还原。）

- [ ] **Step 3: 枫林升级前后对比与性能验收**

```bash
# 确保 dev server 在 5197 运行（worktree 内）
playwright-cli resize 1280 720
playwright-cli goto "http://127.0.0.1:5197/?scene=maple&q=high"
playwright-cli eval "() => new Promise(r => setTimeout(r, 2500))"
playwright-cli screenshot --filename=shots/maple-after.png
for i in 1 2 3; do
  playwright-cli eval "() => new Promise(r => setTimeout(() => r(window.__forest.world.fps.toFixed(1)), 4000))"
done
playwright-cli eval "() => JSON.stringify({ buildMs: +window.__forest.world.forest.buildMs.toFixed(1), counts: window.__forest.world.forest.counts, uShadowOn: window.__forest.world.shared.uShadowOn.value })"
```

- 对比 `shots/baseline/maple.png` 与 `shots/maple-after.png`：近景应是弯曲枝干 + 成簇弯曲叶片，中远景是叶簇卡片维持树冠密度，地面有与太阳方向一致的树影、冠层层次清楚，雾不再抹平中景。
- 性能门槛：三次 FPS 平均值 ≥ `max(45, 0.8 × 基线 maple FPS)`；`buildMs ≤ 300`。若未达标，优先按顺序调低：D0 近景阈值（`lodOf`/`lodTier` 的 16 → 12）、D1/D2 卡片数量系数（`k` 乘 0.85）、实时阴影图 `SHADOW_MAP_SIZE`（2048 → 1536）；调整后重跑本步。
- 若 `buildMs > 300`：在 `world.js` 按 `species + tier` 缓存 `ForestData` 的纯数据与生成几何（切换时复用，场景废弃时释放），保持同步调用。

- [ ] **Step 4: 端到端状态检查**

- 桌面 1280×720，高画质：依次打开五场景（`?scene=bamboo|pine|maple|birch|broadleaf&q=high`）截图检查近/中/远景树形、叶簇、阴影方向；每个场景也检查 `?q=medium` 和 `?q=low`：无 D0 叶片（`world.forest.counts.leaves === 0`）、`uShadowOn === 0`、树冠不秃。
- 状态：点击开始进入场景 → 切换场景（淡出峰值时重建无卡顿、无报错）→ 暂停/继续（画面冻结/恢复，包括叶簇颤动）→ 点击树木触发落叶（使用弯曲叶片与当前树种纹理）→ 隐藏/显示界面 → 连续切换场景 5 轮后检查 `renderer.info.memory.geometries/textures` 不持续增长。
- 移动视口：`playwright-cli resize 390 844`，打开 `?scene=maple&q=medium`，检查布局/触摸交互正常、控制台无错误；完成后恢复 `1280 720`。
- 确认无控制台 error/warning（除 Three.js 已知提示外）。

- [ ] **Step 5: 提交并暂停向用户确认**

```bash
git add src/config/scenes.js
git commit -m "feat: tune fog density to reveal mid-ground tree structure

feat: 微调雾密度以显出中景树形层次"
```

把枫林升级前后同机位截图路径、实测 FPS、`buildMs` 与各场景检查结果汇报给用户，等待确认后再推广/调优其余四种树（若用户要求继续，按同套参数检查并微调竹、松、桦、阔叶的分枝/叶簇密度后重复 Step 4）。

---

### Task 11: 推广与精修其余四种树（等用户确认枫林效果后再做）

**Files:**
- Modify: `src/scene/forest.js`（仅树种参数与骨架细节；必要时按 Task 10 Step 3 的降级顺序微调该树种参数）

**Interfaces:**
- Consumes: Task 1–10 的全部系统。
- Produces: 竹、松、桦、阔叶的枝干/叶簇形态与密度调优；与枫林同标准的截图/FPS/构建耗时结果。

- [ ] **Step 1: 逐场景验证并记录**

对 `bamboo`、`pine`、`birch`、`broadleaf` 依次用 `?q=high`（1280×720）截图、测 3 次 FPS 与 `forest.buildMs`（命令同 Task 10 Step 3），对照 `shots/baseline/<scene>.png` 与该场景基线 FPS；同时检查 `?q=medium` 与 `?q=low` 的树冠轮廓。

- [ ] **Step 2: 按截图调优（只改 `forest.js` 的树种参数/骨架）**

针对各场景检查并修正：
- **bamboo**：竹竿有可见微弯与竹节高光；侧枝下垂、叶簇成串，不再像稀疏纸片；中景雾下仍能读出竹竿层次。
- **pine**：轮生横枝层次与针叶束体积可辨；雨天 wet 高光不过曝；减雾后中景松树不再白茫茫一片。
- **birch**：细白树干弯曲自然、拱形下垂枝与互生叶簇清楚；白树皮在逆光下仍有皮孔与斑痕。
- **broadleaf**：外展大枝 + 多级细枝撑起圆润浓密树冠；夏夜场景的叶簇轮廓与烘焙 AO 层次清楚。
- 若某场景 FPS 低于 `max(45, 0.8×基线)` 或 `buildMs > 300`，按 Task 10 Step 3 的降级顺序调低该树种的 D0 距离/卡片密度/细枝数量，不改全局架构。

- [ ] **Step 3: 重跑完整验证**

Run: `npm test && npm run check && npm run build`（构建后还原 `forest-breath.html` / `docs/index.html`），并按 Task 10 Step 4 重做五场景桌面 + 移动视口 + 状态检查。

- [ ] **Step 4: 提交**

```bash
git add src/scene/forest.js
git commit -m "feat: refine bamboo, pine, birch and broadleaf tree shapes and cluster density

feat: 精修竹、松、桦与阔叶的树形与叶簇密度"
```
