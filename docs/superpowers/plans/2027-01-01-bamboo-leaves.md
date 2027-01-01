# 竹林疏枝与滑翔滚叶 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 将用户选定的 B 疏枝树冠和 D 滑翔滚叶整理为竹林默认生产效果，并通过回归测试和单文件构建验收；完整浏览器验收按用户后续要求跳过。

**Architecture:** `leafspec.js` 继续用 `buildSprayGeneric()` 生成唯一竹簇布局；`materials.js` 在现有实例化落叶顶点着色器中增加竹种路径；`world.js` 只负责按场景设置 `uFallBamboo`。其他树种保留原公式，不引入原型 URL 分支、额外卖点对象或 CPU 逐叶更新。

**Tech Stack:** JavaScript ES modules、Three.js `0.188.x`、WebGL2 GLSL、Node `node:test`、Vite `8.4.x`。

## Global Constraints

- 设计契约：`docs/superpowers/specs/2027-01-01-bamboo-leaves-design.md`，已批准。
- 原型 primary source：`proto/bamboo-leaves@545badc`；正式代码只保留 B 与 D，不带回切换器、羽枝版或轻旋版。
- 工作区：`/Users/hainingyu/Code/forest_breath/.worktrees/feat-bamboo-leaves`，分支 `feat/bamboo-leaves`。
- 不新增依赖，不修改 `package.json` 或 `package-lock.json`，不提高实例硬预算。
- 高画质竹林实例计数保持 `leaves=12852`、`clusters=15586`、`litter=3639`。
- 先提交失败测试并保存红色输出，再提交实现；每个提交只包含一个文件，禁止 `git add .`。
- 未经用户另行要求，不 push、不合并、不创建 PR、不删除原型或正式 worktree。

---

### Task 1: B 疏枝树冠与派生规格

**Files:**
- Modify: `tests/leafspec.test.mjs:20-23`
- Modify: `tests/forest.test.mjs:15`
- Modify: `src/scene/leafspec.js:458-473`

**Interfaces:**
- Consumes: 现有 `buildSprayGeneric('bamboo', rng, { shoots })` 和 `clusterSpec('bamboo')`。
- Produces: `clusterSpec('bamboo').leaves.length === 40`、`twigs.length === 16`、`meanSpan === 0.024448628664995177`、`baseCardW === 0.8998459709725539`；其他树种接口和数值不变。

- [ ] **Step 1: 写竹簇布局的失败测试**

在 `tests/leafspec.test.mjs` 中把面积与尺寸相关常量改为：

```js
const LEAF_COUNT_RANGE = { maple: [80, 100], birch: [145, 180], bamboo: [40, 40], pine: [62, 80], broadleaf: [90, 120] };
const MIN_BOX_AREA_FILL = { maple: 0.8, birch: 0.5, bamboo: 0.15, pine: 0.9, broadleaf: 0.9 };
const TARGET_SPAN = { maple: 0.14, birch: 0.042, bamboo: 0.022, broadleaf: 0.08, pine: 0.088 };
const BASE_W_RANGE = { maple: [0.88, 1.1], birch: [0.55, 0.74], bamboo: [0.85, 0.95], broadleaf: [0.88, 1.15], pine: [0.85, 1.1] };
```

把面积断言前的旧注释替换为：

```js
// 单卡喷雾盒面积总填充率：竹叶按选定疏枝效果保留覆盖下限，其他树种维持原覆盖要求，防止退化成散点。
```

在文件末尾新增：

```js
test('竹林采用选定的 B 疏枝布局', () => {
  const spec = clusterSpec('bamboo');
  assert.equal(spec.leaves.length, 40, '四条主枝 ×（7 主叶 + 3 侧叶）');
  assert.equal(spec.twigs.length, 16, '四条主枝各 3 段 + 四条侧枝');
  assert.ok(Math.abs(spec.meanSpan - 0.024448628664995177) < 1e-12);
  assert.ok(Math.abs(spec.baseCardW - 0.8998459709725539) < 1e-12);
});
```

- [ ] **Step 2: 运行叶形测试，确认红色**

Run: `node --test tests/leafspec.test.mjs`

Expected: FAIL，至少包含 `叶数 110 不在 [40, 40]` 和新测试的 `40 !== 110`；这是实现前红证。

- [ ] **Step 3: 单独提交失败测试**

```bash
git add tests/leafspec.test.mjs
git commit -m "test(bamboo): specify sparse 40-leaf crown"
```

- [ ] **Step 4: 更新森林派生字面量并确认红色**

把 `tests/forest.test.mjs` 的常量改为：

```js
const LITERAL_MEAN_SPAN = { maple: 0.14184, birch: 0.06579, bamboo: 0.024448628664995177, broadleaf: 0.07975, pine: 0.09138 };
```

Run: `node --test tests/forest.test.mjs`

Expected: 当前生产代码会 FAIL：`bamboo meanSpan=0.03137 偏离 spec 字面量 0.024448628664995177`；其余既有预算断言继续执行。

```bash
git add tests/forest.test.mjs
git commit -m "test(bamboo): update sparse spray derived span"
```

- [ ] **Step 5: 用 B 参数替换唯一的竹簇构建器**

把 `src/scene/leafspec.js` 的整个 `buildBambooSpray()` 替换为：

```js
function buildBambooSpray(rng) {
  const shoots = [-0.72, -0.18, 0.32, 0.78].map((ang, i) => ({
    angle: ang,
    len: 1.02 - Math.abs(i - 1.5) * 0.06,
    curve: ang * 0.38,
    dx0: (i - 1.5) * 0.025,
    altMode: 'fan',
    mainLeaves: 7,
    subCount: 1,
    subLeaves: 3,
    subLen: 0.26,
    fanCenter: Math.PI + ang * 0.45,
    fanWidth: 1.25,
    tStart: 0.12,
  }));
  return buildSprayGeneric('bamboo', rng, { shoots });
}
```

不要复制原型函数、`bambooPrototypeVariant()` 或任何 URL 读取代码。

- [ ] **Step 6: 运行布局与实例预算回归**

Run: `node --test tests/leafspec.test.mjs tests/forest.test.mjs`

Expected: PASS，`# tests 45`、`# pass 45`、`# fail 0`；竹冠 40 叶、枝叶附着、叶尖方向、物理画叶宽和原实例硬预算同时通过。

- [ ] **Step 7: 单独提交生产布局**

```bash
git add src/scene/leafspec.js
git commit -m "feat(bamboo): use sparse 40-leaf crown"
```

---

### Task 2: D 滑翔滚叶材质

**Files:**
- Modify: `tests/materials.test.mjs`
- Modify: `src/scene/materials.js:203-263,959-983`

**Interfaces:**
- Consumes: 现有 `aSeed`、`aBurst`、`uTime`、风向 uniforms 和弯曲叶片局部坐标（`Y` 为长轴）。
- Produces: `m.falling.uniforms.uFallBamboo.value`，默认 `0`；值为 `1` 时启用唯一 D 路径。Task 3 只写这个 uniform，不改着色器接口。

- [ ] **Step 1: 写材质的失败测试**

在 `tests/materials.test.mjs` 末尾新增：

```js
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
```

- [ ] **Step 2: 运行材质测试，确认红色**

Run: `node --test tests/materials.test.mjs`

Expected: FAIL：`缺少 uFallBamboo uniform`；其余材质契约保持通过。

- [ ] **Step 3: 单独提交失败测试**

```bash
git add tests/materials.test.mjs
git commit -m "test(bamboo): specify rolling glide fall material"
```

- [ ] **Step 4: 将唯一 D 路径写入落叶着色器**

用下面完整常量替换 `src/scene/materials.js` 的 `FALL_VERT`：

```js
const FALL_VERT = /* glsl */ `
${COMMON}
attribute vec4 aSeed;
attribute vec4 aBurst;
attribute vec3 aColor;
uniform float uFallTop;
uniform float uFallRange;
uniform float uFallSpeed;
uniform float uFallRadius;
uniform float uFallActive;
uniform float uFallCount;
uniform float uFallSize;
uniform float uFallBamboo;
uniform float uAspect;
${LEAF_VARYINGS}
void main() {
  float speed = uFallSpeed * (0.7 + 0.6 * aSeed.w);
  if (uFallBamboo > 0.5) speed *= 0.78;
  vec3 center;
  float visible = 1.0;
  float spin;
  if (aBurst.w < 0.0) {
    float cyc = uTime * speed + aSeed.z * 37.0;
    float life = fract(cyc / uFallRange);
    vec2 xz = vec2(aSeed.x, aSeed.y) * 2.0 - 1.0;
    if (uFallBamboo > 0.5) {
      float drift = life * uFallRange * (0.08 + 0.35 * uGust) * (0.3 + 0.7 * uWind);
      float swayA = sin(cyc * 0.55 + aSeed.x * 20.0) * 0.55 + sin(cyc * 1.35 + aSeed.z * 9.0) * 0.14;
      float swayB = sin(cyc * 0.37 + aSeed.y * 17.0) * 0.25;
      spin = aSeed.z * 6.2832 + sin(cyc * 0.42 + aSeed.x * 11.0) * 0.4;
      vec2 forward = normalize(uWindDir + vec2(1e-4));
      vec2 side = vec2(-forward.y, forward.x);
      vec2 move = forward * (drift + swayB) + side * swayA;
      center = vec3(xz.x * uFallRadius + move.x, uFallTop - life * uFallRange, xz.y * uFallRadius + move.y);
    } else {
      float swayA = sin(cyc * 0.9 + aSeed.x * 20.0) * 0.7 + sin(cyc * 2.3 + aSeed.z * 9.0) * 0.25;
      float drift = life * uFallRange * (0.1 + 0.55 * uGust) * (0.3 + 0.7 * uWind);
      center = vec3(
        xz.x * uFallRadius + uWindDir.x * drift + swayA * uWindDir.y * 0.6,
        uFallTop - life * uFallRange,
        xz.y * uFallRadius + uWindDir.y * drift - swayA * uWindDir.x * 0.6);
      spin = cyc * 1.7 + aSeed.z * 6.2832;
    }
    visible = step(fract(aSeed.z * 91.7), uFallActive) * step(float(gl_InstanceID), uFallCount - 0.5);
  } else {
    float tau = uTime - aBurst.w;
    float fall = speed * 1.9 * tau;
    float ang = aSeed.x * 6.2832;
    float rad = (0.3 + aSeed.y * 1.7) * (0.4 + min(tau, 3.0) * 0.5);
    float swayA = sin(tau * (uFallBamboo > 0.5 ? 1.2 : 2.2) + aSeed.z * 20.0) * (uFallBamboo > 0.5 ? 0.22 : 0.35);
    center = aBurst.xyz + vec3(
      cos(ang) * rad + uWindDir.x * tau * 0.5 * windStrength() + swayA,
      -fall,
      sin(ang) * rad + uWindDir.y * tau * 0.5 * windStrength());
    visible = step(0.0, tau) * step(0.15, center.y);
    spin = uFallBamboo > 0.5 ? aSeed.z * 6.2832 + tau * (0.45 + 0.65 * aSeed.w) : tau * (2.0 + 3.0 * aSeed.w) + aSeed.z * 6.2832;
  }
  vec3 n;
  if (uFallBamboo > 0.5) {
    n = normalize(vec3(sin(spin) * 0.42, 1.0, cos(spin) * 0.42));
  } else {
    n = normalize(vec3(sin(spin), 0.4 * cos(spin * 0.7), cos(spin)));
  }
  vec3 b = normalize(cross(n, vec3(0.3, 1.0, 0.2)) + vec3(1e-4));
  vec3 t = cross(b, n);
  if (uFallBamboo > 0.5) {
    float age = aBurst.w < 0.0 ? uTime * speed : max(uTime - aBurst.w, 0.0);
    float phase = age * (0.9 + 0.35 * aSeed.w) + aSeed.z * 6.2832;
    float roll = sin(phase) * 0.9 + sin(phase * 0.43 + aSeed.x * 11.0) * 0.35;
    float flip = pow(0.5 + 0.5 * sin(age * 0.72 + aSeed.y * 17.0), 8.0);
    roll += flip * (aSeed.x < 0.5 ? -1.15 : 1.15);
    float pitch = sin(age * 0.84 + aSeed.y * 13.0) * 0.22;
    vec3 rolledT = t * cos(roll) - n * sin(roll);
    vec3 rolledN = n * cos(roll) + t * sin(roll);
    vec3 pitchedB = b * cos(pitch) + rolledN * sin(pitch);
    n = rolledN * cos(pitch) - b * sin(pitch);
    b = pitchedB;
    t = rolledT;
  }
  vec3 world = center + (t * position.x + b * position.y * uAspect + n * position.z) * uFallSize;
  if (uFallBamboo < 0.5) world = center + (world - center) * smoothstep(0.7, 1.9, length(center - cameraPosition));
  if (visible < 0.5) world = vec3(0.0, -1000.0, 0.0);
  vUv = uv;
  vColor = aColor;
  vWorld = world;
  vNormal = normalize(t * normal.x + b * normal.y + n * normal.z);
  vT = t;
  vB = b;
  vAO = 0.85;
  vTrans = 0.6;
  vShadowRecv = 0.0;
  gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);
}`;
```

在 `m.falling.uniforms` 中，把 `uFallSize` 后的一行明确写为：

```js
      uFallSize: V(0.25),
      uFallBamboo: V(0),
```

`src/scene/materials.js` 不应出现 `fallPrototypeStyle`、`uFallStyle`、`fallproto`、E 轻旋轨道或原型 URL 读取。

- [ ] **Step 5: 运行材质回归**

Run: `node --test tests/materials.test.mjs`

Expected: PASS，`# tests 16`、`# pass 16`、`# fail 0`。

- [ ] **Step 6: 单独提交材质实现**

```bash
git add src/scene/materials.js
git commit -m "feat(bamboo): add rolling glide fall motion"
```

---

### Task 3: 竹种场景路由

**Files:**
- Modify: `tests/world-render.test.mjs`
- Modify: `src/scene/world.js:675-682`

**Interfaces:**
- Consumes: Task 2 的 `M.falling.uniforms.uFallBamboo.value` 和当前 `sc.visual.species`。
- Produces: `_applyScene()` 对 `bamboo` 写 `1`，对 `pine`、`maple`、`birch`、`broadleaf` 写 `0`。

- [ ] **Step 1: 写场景路由的失败测试**

在 `tests/world-render.test.mjs` 末尾新增：

```js
test('_applyScene 仅对竹林启用滑翔滚叶', () => {
  const src = World.prototype._applyScene.toString();
  const assignment = "f.uFallBamboo.value = vis.species === 'bamboo' ? 1 : 0;";
  const at = src.indexOf(assignment);
  assert.ok(at >= 0, '_applyScene 必须按 vis.species 设置 uFallBamboo');
  const uniformsAt = src.indexOf('const f = M.falling.uniforms;');
  const speedAt = src.indexOf('f.uFallSpeed.value = vis.fall.speed;');
  assert.ok(at > uniformsAt && at < speedAt, '竹种开关必须与落叶 uniforms 一起更新');
});
```

- [ ] **Step 2: 运行世界测试，确认红色**

Run: `node --test tests/world-render.test.mjs`

Expected: FAIL：`_applyScene 必须按 vis.species 设置 uFallBamboo`。

- [ ] **Step 3: 单独提交失败测试**

```bash
git add tests/world-render.test.mjs
git commit -m "test(bamboo): specify falling motion scene routing"
```

- [ ] **Step 4: 在应用场景时写入竹种开关**

在 `src/scene/world.js` 的落叶 uniform 块中写成：

```js
    const f = M.falling.uniforms;
    f.uLeaf.value = tex;
    f.uAspect.value = S.leaf.aspect;
    f.uTexSize.value = size;
    f.uAlphaTest.value = leafAlpha;
    f.uMipAlphaBoost.value = mipBoost;
    f.uFallBamboo.value = vis.species === 'bamboo' ? 1 : 0;
    f.uFallSpeed.value = vis.fall.speed;
    f.uFallSize.value = S.fallQuadW ?? ((S.leaf.w[0] + S.leaf.w[1]) / 2);
```

- [ ] **Step 5: 运行世界与完整单元回归**

Run: `node --test tests/world-render.test.mjs && npm test`

Expected: 世界测试 7/7 PASS；完整测试 `# tests 156`、`# pass 156`、`# fail 0`。

- [ ] **Step 6: 单独提交场景路由**

```bash
git add src/scene/world.js
git commit -m "feat(bamboo): route rolling glide by species"
```

---

### Task 4: 浏览器验收、构建与交接

范围调整（2027-01-01）：用户明确要求跳过完整浏览器验收并直接提交 PR。Step 2–4 中的浏览器运动、真实点击、暂停恢复、落地观察、帧时间和 `file://` 复验不再执行；静态门禁、实例预算、构建、原型残留检查与交接仍为必需项，文档不得宣称完整浏览器验收通过。

**Files:**
- Modify: `HANDOFF.md`
- Modify: `TASKS.md`
- Regenerate: `forest-breath.html`

**Interfaces:**
- Consumes: Task 1–3 的默认生产路径；调试入口 `window.__forest.world`。
- Produces: 可审阅的正式分支、重建单文件和实际验证记录。

- [ ] **Step 1: 运行完整静态门禁**

Run:

```bash
npm run check
npm test
git diff --check main..HEAD
```

Expected: 配置自检 exit 0；测试 156/156；diff hygiene exit 0。

- [ ] **Step 2: 用无原型参数的真实页面验收**

Run: `npm run dev -- --host 127.0.0.1 --port 5198 --strictPort`（后台任务；若被占用，换空闲端口并记录，不能停止既有 5197/5199 服务）。

打开 `http://127.0.0.1:5198/?scene=bamboo&q=high`，在浏览器执行：

```js
(() => {
  const world = window.__forest.world;
  return {
    species: world.sceneCfg.visual.species,
    fallBamboo: world.mats.falling.uniforms.uFallBamboo.value,
    counts: world.forest.counts,
    glError: world.renderer.getContext().getError(),
    prototypeBar: Boolean(document.querySelector('#leaf-prototype')),
    url: location.href,
  };
})()
```

Expected: `species='bamboo'`、`fallBamboo=1`、计数严格为 `{leaves:12852, clusters:15586, litter:3639}`、`glError=0`、`prototypeBar=false`，URL 不含 `leafproto` 或 `fallproto`。

逐一打开 `pine`、`maple`、`birch`、`broadleaf` 的同类 URL，Expected: `uFallBamboo.value === 0` 且 `gl.getError() === 0`。竹林再检查 `q=medium` 和 `q=low`，近景与远景均无 shader 错误或空洞画面。

- [ ] **Step 3: 验证运动、点击与暂停恢复**

在竹林页面用真实画布点击一棵可见树，确认颂钵、落叶和光环仍联动。随后读取时间、触发暂停、等待、恢复：

```js
(async () => {
  const world = window.__forest.world;
  const before = world.shared.uTime.value;
  world.leafBurst(world.trees[0]);
  await new Promise((resolve) => setTimeout(resolve, 1200));
  return { before, after: world.shared.uTime.value, glError: world.renderer.getContext().getError() };
})()
```

Expected: `after > before`、burst 可见、`glError=0`。点击 UI「暂停」后 `world.paused === true` 且共享时间冻结；点击继续后 `world.paused === false` 且时间继续。观察落叶离开画面和循环重生，确认没有新增跳变；控制台 errors/warnings 均为 0。

- [ ] **Step 4: 记录帧时间并构建单文件**

在同一竹林高画质页面用 `requestAnimationFrame` 采集至少 120 帧，记录平均与第 95 百分位帧时间，作为后续对比数据；不得修改实例预算来换取结果。

Run: `npm run build`

Expected: Vite 与 standalone 均 exit 0。用 `file://` 打开生成的 `forest-breath.html?scene=bamboo&q=high`，重复 `fallBamboo=1`、`glError=0`、无原型栏和控制台 0/0 检查。

Run:

```bash
node --input-type=module -e "import fs from 'node:fs'; const s=fs.readFileSync('forest-breath.html','utf8'); for (const token of ['leafproto','fallproto','leaf-prototype','uFallStyle']) if (s.includes(token)) throw new Error('prototype residue: '+token); console.log('standalone prototype hygiene OK');"
```

Expected: `standalone prototype hygiene OK`。

- [ ] **Step 5: 更新 HANDOFF.md**

在全部验证通过后，将 `HANDOFF.md` 写成以下事实结构；只保留已经实际执行成功的条目，真机门槛原样保留：

```markdown
# HANDOFF · 竹林疏枝与滑翔滚叶

更新：2027-01-01
状态：`feat/bamboo-leaves` 已完成，等待协调者审阅；未 push、未合并、未创建 PR。

## Current State

- 原型：`proto/bamboo-leaves@545badc` 保存完整对比与用户选择；生产分支只含 B + D。
- `src/scene/leafspec.js`：竹簇为 4 主枝 ×（7 主叶 + 3 侧叶）= 40 叶、16 段细枝。
- `src/scene/materials.js`：默认关闭的 `uFallBamboo`，启用后为慢速滑翔、长轴滚动、偶发侧翻和轻微俯仰。
- `src/scene/world.js`：竹林写 `uFallBamboo=1`，其他树种写 0；环境与 burst 共用竹种姿态。
- 高画质竹林计数：`leaves=12852`、`clusters=15586`、`litter=3639`。

## 验证结果（最后编辑后）

- `npm run check`：exit 0。
- `npm test`：156/156，`# fail 0`。
- `npm run build`：Vite 与 standalone exit 0。
- 红证：40 叶、派生 meanSpan、材质 uniform、场景路由均在实现前失败，实现后通过。
- 完整浏览器验收按用户要求跳过；真实点击、运动周期、暂停恢复、帧时间和 `file://` 复验未纳入交付。
- 单文件：无原型参数/切换器残留；浏览器复验按范围调整跳过。

## 真机门槛

- iPhone Safari：**未验证**（无设备）。
- Android Chrome：**未验证**（无设备）。
- 模拟视口不等于真机；由协调者保留真机验收任务。

## Exact Next Step

1. 协调者审阅 `main..feat/bamboo-leaves`，用户决定是否合并与发布。
2. 有设备时补验 iPhone Safari / Android Chrome。
```

```bash
git add HANDOFF.md
git commit -m "docs: add bamboo leaf implementation handoff"
```

- [ ] **Step 6: 更新 TASKS.md**

保留现有真机待验收项和 v1.1 历史，在文件末尾追加：

```markdown

## 已完成（竹林疏枝与滑翔滚叶）

- [x] Task 1：B 疏枝树冠 40 叶、派生规格与实例预算回归。
- [x] Task 2：D 滑翔滚叶材质，含长轴滚动、偶发侧翻和轻微俯仰。
- [x] Task 3：竹种场景路由，其他树种保持原路径；`npm test` 156/156。
- [x] Task 4：静态门禁、实例计数、单文件构建与原型残留检查；完整浏览器验收按用户要求跳过。
- [x] 更新 HANDOFF.md 与 TASKS.md。
```

```bash
git add TASKS.md
git commit -m "docs: record bamboo leaf review tasks"
```

- [ ] **Step 7: 提交构建产物并做最终检查**

```bash
git add forest-breath.html
git commit -m "build: regenerate standalone bamboo experience"
npm run check
npm test
git diff --check main..HEAD
git status --short
git worktree list
```

Expected: check/test/diff 全部 exit 0，测试 156/156；`git status --short` 为空。最终报告列出文件、逐文件提交、红绿证据、浏览器结果和 worktree 状态；不 push、不合并。
