# 独立视觉呼吸引导 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用独立的屏幕层 SVG 呼吸圆替代旧的顶部文字 + 3D 光球，清晰展示吸气/屏息/呼气的节奏、相位进度与剩余秒数。

**Architecture:** 在 `index.html` 增加 `#breath` 圆环结构，`src/style.css` 负责圆形外观与相位样式，`src/ui/ui.js` 每帧把 `BreathGuide.update()` 的 `{ phase, k, value }` 映射为 CSS 变量 `--breath` 与 SVG 进度弧；旧的 3D 呼吸光球、视野/雾起伏与光球材质从 `main.js` / `world.js` / `materials.js` 中移除。

**Tech Stack:** 原生 HTML/CSS/SVG、Three.js（仅移除旧视觉）、Vite。

**Spec:** `docs/superpowers/specs/2026-12-27-breath-visual-guide-design.md`

## Global Constraints

- 引导层必须是 DOM/SVG，不进入 Three.js 渲染
- 不修改 `src/breath.js` 的相位计算与呼吸节奏配置
- 沿用 `--ink` / `--ink-dim` / `--accent` / `--serif` 等现有 CSS 变量
- 一文件一 commit（英文块在前，中文说明在后）
- 分支 `feat/breath-visual-guide`，worktree `.worktrees/feat-breath-guide`
- 每步完成后运行 `npm run check`（需要 `node_modules` 时在 worktree 内软链主 checkout 的 `node_modules`，验证后移除）

## Review Focus

- **hold=0 节奏（如「平衡 · 5-5」）**：不应卡在屏息相位，进度弧应在吸气结束后立即从 0 重新开始（Task 3 验证）
- **关闭后重新开启引导**：`--breath` / `data-phase` / 进度弧必须重置，不得残留上一轮形状（Task 3 验证）
- **暂停时**：圆环、文字与进度弧随音频时钟冻结（Task 3 验证）
- **隐藏界面模式**：`.breath` 作为 `.ui` 直接子元素随其他 UI 淡出，点击「显示界面」后恢复（Task 2/7 验证）
- **`prefers-reduced-motion` 与窄屏**：缩放固定、文字与进度仍更新；圆环不拦截点击且不遮挡底部工具栏（Task 2/7 验证）

---

### Task 1: 呼吸引导 DOM/SVG 结构

**Files:**
- Modify: `index.html` (`#breath` 区块)
- Commit: `index.html`

**Interfaces:**
- Produces: `#breath[data-phase]` 容器；子元素 `.breath-disc`、`svg.breath-ring > circle.breath-track + circle.breath-progress[pathLength="100"]`、`#breath-text`、`#breath-count`

- [ ] **Step 1: 替换 `#breath` 标记**

把 `index.html` 中：

```html
<div id="breath" class="breath" hidden>
  <span id="breath-text" class="breath-text"></span>
  <span id="breath-count" class="breath-count"></span>
</div>
```

替换为：

```html
<div id="breath" class="breath" role="status" aria-live="polite" hidden>
  <div class="breath-disc" aria-hidden="true"></div>
  <svg class="breath-ring" viewBox="0 0 200 200" aria-hidden="true" focusable="false">
    <circle class="breath-track" cx="100" cy="100" r="94" />
    <circle class="breath-progress" cx="100" cy="100" r="94" pathLength="100" />
  </svg>
  <span id="breath-text" class="breath-text"></span>
  <span id="breath-count" class="breath-count"></span>
</div>
```

要点：`breath-progress` 用 `pathLength="100"`，后续 JS 直接按 0–100 写 `stroke-dashoffset`，无需计算周长；`role="status"` 只播报相位文字变化。

- [ ] **Step 2: 验证结构**

Run: `npm run check`
Expected: 打印 `配置自检通过：5 个场景、7 个声部、3 种呼吸节奏`

用浏览器打开开发服务器（`npm run dev`）并在控制台确认：
`document.querySelectorAll('#breath .breath-progress').length === 1`、`document.querySelector('#breath').getAttribute('role') === 'status'`。

- [ ] **Step 3: Commit**

```bash
git add index.html
git commit -m "feat(ui): add breathing ring markup to index.html

feat(ui): 在页面中加入呼吸圆环结构"
```

---

### Task 2: 圆环视觉样式与响应式

**Files:**
- Modify: `src/style.css`（替换 `.breath` / `.breath-text` / `.breath-count` 规则；更新窄屏与 reduced-motion 规则）
- Commit: `src/style.css`

**Interfaces:**
- Consumes: Task 1 的 `.breath`, `.breath-disc`, `.breath-ring`, `.breath-track`, `.breath-progress`, `.breath-text`, `.breath-count`；`#breath[data-phase="in|hold|out"]`
- Produces: CSS 变量 `--breath`（0–1，驱动 `.breath-disc` 缩放与光晕）

- [ ] **Step 1: 替换呼吸样式**

把现有 `.breath` / `.breath-text` / `.breath-count` 三块规则替换为：

```css
.breath {
  --breath: 0;
  position: absolute;
  left: 50%;
  top: 42%;
  width: min(46vmin, 320px);
  aspect-ratio: 1;
  transform: translate(-50%, -50%);
  display: grid;
  place-items: center;
  pointer-events: none;
  text-align: center;
  text-shadow: 0 2px 20px rgba(0, 0, 0, 0.55);
}

.breath > * {
  grid-area: 1 / 1;
  width: 100%;
  height: 100%;
}

.breath-disc {
  width: 52%;
  height: 52%;
  border-radius: 50%;
  place-self: center;
  transform: scale(calc(0.55 + 0.45 * var(--breath)));
  background: radial-gradient(circle at 50% 45%, rgba(238, 244, 234, 0.18), rgba(212, 233, 191, 0.08) 56%, transparent 72%);
  box-shadow: 0 0 calc(18px + 26px * var(--breath)) rgba(212, 233, 191, 0.24), inset 0 0 24px rgba(255, 255, 255, 0.1);
  opacity: calc(0.6 + 0.4 * var(--breath));
}

.breath-ring {
  overflow: visible;
  transform: rotate(-90deg);
}

.breath-track {
  fill: none;
  stroke: rgba(255, 255, 255, 0.12);
  stroke-width: 1.5;
}

.breath-progress {
  fill: none;
  stroke: var(--accent);
  stroke-width: 2;
  stroke-linecap: round;
  stroke-dasharray: 100;
  stroke-dashoffset: 100;
  opacity: 0.7;
}

.breath[data-phase='hold'] .breath-progress {
  opacity: 1;
}

.breath[data-phase='out'] .breath-progress {
  opacity: 0.5;
}

.breath-text {
  font-family: var(--serif);
  font-size: clamp(26px, 4.8vmin, 36px);
  letter-spacing: 0.5em;
  margin-right: -0.5em;
  align-self: center;
  height: auto;
}

.breath-count {
  margin-top: 2.4em;
  font-size: 14px;
  color: var(--ink-dim);
  font-variant-numeric: tabular-nums;
  align-self: center;
  height: auto;
}
```

说明：`.breath > *` 用单格 grid 叠放；`.breath-disc` 因 `width: 52%` 覆盖为圆盘尺寸并居中；文字块用 `align-self: center; height: auto` 配合 `margin-top` 让「剩余秒数」落在相位文字下方。

- [ ] **Step 2: 更新窄屏与 reduced-motion 规则**

在窄屏 media query 中把 `.breath-text { font-size: 28px; }` 替换为：

```css
.breath {
  width: min(52vmin, 240px);
}
```

在 `@media (prefers-reduced-motion: reduce)` 中追加：

```css
.breath-disc {
  transform: scale(0.8) !important;
}
```

- [ ] **Step 3: 验证样式**

Run: `npm run dev`，浏览器打开页面并进入森林、选择「呼吸引导 → 放松」：
- 圆环位于屏幕中部偏上，不遮挡底部 dock；点击场景仍能拖动/点树（`pointer-events: none`）
- DevTools 中把 `#breath` 的 `style.setProperty('--breath', '1')` 与 `data-phase="hold"`：圆盘明显放大、进度弧更亮
- 模拟 `prefers-reduced-motion: reduce`：圆盘保持固定尺寸
- 隐藏界面（`.ui-hidden`）时圆环随 UI 淡出

- [ ] **Step 4: Commit**

```bash
git add src/style.css
git commit -m "feat(ui): style breathing ring with phase-aware visuals

feat(ui): 呼吸圆环样式与相位视觉"
```

---

### Task 3: UI 每帧驱动呼吸圆环

**Files:**
- Modify: `src/ui/ui.js`（`setBreath`、`setBreathState`）
- Commit: `src/ui/ui.js`

**Interfaces:**
- Consumes: `setBreathState(state: { phase: 'in'|'hold'|'out', k: number, dur: number, value: number })`（来自 `src/main.js` 每帧调用）；`#breath`, `#breath-text`, `#breath-count`, `.breath-progress`
- Produces: 每帧更新 `#breath` 的 `--breath`、`data-phase`，`.breath-progress` 的 `stroke-dashoffset`（`100 * (1 - k)`）

- [ ] **Step 1: 在构造函数缓存进度弧元素**

在 `this.el` 对象中 `breathCount: $('breath-count'),` 后追加：

```js
breathProgress: document.querySelector('#breath .breath-progress'),
```

- [ ] **Step 2: 更新 `setBreath(id)` 的重置逻辑**

把 `setBreath(id)` 中现有的这一行：

```js
if (!id) this.el.breathText.textContent = '';
```

替换为：

```js
if (!id) {
  this.el.breathText.textContent = '';
  this.el.breath.removeAttribute('data-phase');
  this.el.breath.style.setProperty('--breath', '0');
  this.el.breathProgress.style.strokeDashoffset = '100';
}
```

- [ ] **Step 3: 更新 `setBreathState(state)`**

替换为：

```js
setBreathState(state) {
  if (!state) return;
  if (this.el.breathText.textContent !== PHASE_NAMES[state.phase]) this.el.breathText.textContent = PHASE_NAMES[state.phase];
  this.el.breath.dataset.phase = state.phase;
  this.el.breathCount.textContent = String(Math.max(1, Math.ceil(state.dur * (1 - state.k))));
  this.el.breath.style.setProperty('--breath', state.value.toFixed(3));
  this.el.breathProgress.style.strokeDashoffset = (100 * (1 - state.k)).toFixed(2);
}
```

- [ ] **Step 4: 验证驱动逻辑（浏览器控制台/DevTools）**

Run: `npm run dev`，进入森林后依次验证：

1. 选择「放松 · 4-4-6」：`#breath-text` 在 吸气→屏息→呼气 间循环；`#breath` 的 `--breath` 在 0–1 间连续变化；`.breath-progress` 的 `stroke-dashoffset` 随相位从 100→0 再重置；`#breath-count` 递减
2. 选择「平衡 · 5-5」（`hold: 0`）：不出现「屏息」，吸气结束后直接进入「呼气」，进度弧重置从 0 开始
3. 点击「关闭」再重新选择任意节奏：`data-phase` 先被移除、`--breath` 为 0、进度弧回到 100，重新开启后从吸气重新开始，无残留
4. 点击「暂停」：相位文字、倒计时、圆环缩放与进度弧全部冻结；点击「继续」后从原处恢复

- [ ] **Step 5: Commit**

```bash
git add src/ui/ui.js
git commit -m "feat(ui): drive breathing ring scale and progress from breath state

feat(ui): 根据呼吸状态驱动圆环缩放与进度弧"
```

---

### Task 4: main.js 不再驱动 3D 呼吸视觉

**Files:**
- Modify: `src/main.js:217-218` 附近
- Commit: `src/main.js`

**Interfaces:**
- Consumes: Task 3 的 `ui.setBreathState(b)`
- Produces: 删除 `world.setBreath(...)` 调用

- [ ] **Step 1: 删除旧调用**

删除这一行：

```js
world.setBreath(b ? b.value : 0, !!b);
```

保留 `const b = breath.update(clock()); if (b) ui.setBreathState(b);` 不变。

- [ ] **Step 2: 验证**

Run: `npm run check`
Expected: 通过。浏览器进入森林开启呼吸引导，新圆环正常，控制台无 `world.setBreath is not a function` 之类错误（此时 `world.setBreath` 仍存在但不再被调用）。

- [ ] **Step 3: Commit**

```bash
git add src/main.js
git commit -m "refactor(main): stop feeding breath state to 3D world

refactor(main): 不再向 3D 世界传递呼吸状态"
```

---

### Task 5: 移除 world.js 的旧 3D 呼吸视觉

**Files:**
- Modify: `src/scene/world.js`（构造函数字段、光球创建、`setBreath`、`update` 中 orb/breathVis/FOV/雾逻辑、颜色赋值）
- Commit: `src/scene/world.js`

**Interfaces:**
- Consumes: 无（旧方法移除）
- Produces: `World` 不再有 `setBreath` 与 `this.orb`；颂钵 `this.rings` 保留

- [ ] **Step 1: 删除构造函数的呼吸字段**

删除：

```js
this.breath = 0;
this.breathOn = false;
this.orbAmt = 0;
```

- [ ] **Step 2: 删除呼吸光球网格创建**

把「`// 呼吸光球与颂钵光环`」注释改为「`// 颂钵光环`」，并删除以下 6 行（保留 `const plane = new THREE.PlaneGeometry(1, 1);` 与 `this.rings = [];` 及循环）：

```js
this.orb = new THREE.Mesh(plane, M.orb);
this.orb.frustumCulled = false;
this.orb.renderOrder = 6;
this.orb.visible = false;
s.add(this.orb);
```

- [ ] **Step 3: 删除 `setBreath` 方法**

删除：

```js
setBreath(value, on) {
  this.breath = value;
  this.breathOn = on;
}
```

- [ ] **Step 4: 删除 `update` 中的呼吸视觉与 FOV/雾调制**

删除从 `// 呼吸：光球大小、视野与雾的浓淡一起起伏` 到 `this.camera.updateMatrixWorld();` 之前的整块呼吸逻辑，替换为：

```js
this.camera.updateMatrixWorld();
```

同时把该块前面相机位置/旋转代码完整保留（`this.camera.position.set(...)`、`this.camera.rotation.set(...)`）；确保 `fov` 固定不再被改写。

- [ ] **Step 5: 删除 orb 颜色赋值**

删除：

```js
M.orb.uniforms.uColor.value.set(vis.orb);
```

保留下一行 `for (const r of this.rings) r.mesh.material.uniforms.uColor.value.set(vis.orb);`。

- [ ] **Step 6: 验证**

Run: `grep -n "orb\|breathVis\|breathOn\|setBreath" src/scene/world.js`
Expected: 无匹配（或仅注释/无关名称）。
Run: `npm run check` → 通过；浏览器进入森林并与场景交互，画面正常、颂钵光环仍出现、无控制台错误。

- [ ] **Step 7: Commit**

```bash
git add src/scene/world.js
git commit -m "refactor(scene): remove legacy 3D breathing orb and camera modulation

refactor(scene): 移除旧 3D 呼吸光球与镜头呼吸起伏"
```

---

### Task 6: 移除只服务旧光球的材质

**Files:**
- Modify: `src/scene/materials.js`（删除 `m.orb` 定义）
- Commit: `src/scene/materials.js`

**Interfaces:**
- Consumes: 无
- Produces: `createMaterials` 不再返回 `orb` 键；`createRingMaterial` 保持不变

- [ ] **Step 1: 删除 `m.orb` 定义**

删除 `m.orb = new THREE.ShaderMaterial({ ... });` 整块（uniforms: `uCenter`, `uScale`, `uColor`, `uOpacity`, `uRing`；`vertexShader: GLOW_VERT`；`fragmentShader: GLOW_FRAG`）。保留其后的 `return m;` 与 `createBirdMaterial` / `createRingMaterial`。

- [ ] **Step 2: 验证**

Run: `grep -n "orb\|uRing" src/scene/materials.js`
Expected: 无匹配。
Run: `npm run check`，并执行构建验证（见 Task 7 的命令）。

- [ ] **Step 3: Commit**

```bash
git add src/scene/materials.js
git commit -m "refactor(scene): drop unused breathing orb material

refactor(scene): 删除不再使用的呼吸光球材质"
```

---

### Task 7: 整体验证

**Files:**
- 不新增提交（构建产物 `forest-breath.html` / `docs/index.html` 若被改动需还原）
- 运行命令与浏览器检查

- [ ] **Step 1: 静态检查与构建**

在 worktree 内：

```bash
ln -s ../../node_modules node_modules
npm run check
npm run build
git checkout -- forest-breath.html docs/index.html
rm node_modules
```

Expected：`配置自检通过：5 个场景、7 个声部、3 种呼吸节奏`；`✓ built`；`git status --porcelain` 为空。

- [ ] **Step 2: 浏览器端到端验证**

用 `npm run dev` 起服务，在浏览器（桌面 + 窄屏 ~390×844）逐项确认：
1. 进入森林 → 呼吸引导 → 放松：圆环可见、节奏与文字/进度弧一致
2. 平衡 · 5-5：无屏息相位，吸气后直接呼气
3. 关闭引导再打开：状态干净重置
4. 暂停/继续：视觉与音频同步冻结/恢复
5. 隐藏界面/显示界面：圆环随 UI 淡出淡入
6. 点击/拖动场景、点树：圆环不拦截操作
7. 窄屏：圆环与底部 dock 不重叠
8. 模拟 `prefers-reduced-motion: reduce`：圆盘固定大小，文字与进度仍更新

截图记录（可保存到 `/private/var/.../T/opencode/` 临时目录，不提交进仓库）。

- [ ] **Step 3: 推送与 PR**

```bash
git push -u origin feat/breath-visual-guide
gh pr create --base main --head feat/breath-visual-guide --title "feat: add independent visual breath guide" --body-file <pr-body>
```

PR 合并并清理 worktree / 分支后，主 checkout `git pull --ff-only origin main`。
