# 独立视觉呼吸引导设计

日期：2026-12-27
状态：待确认

## 意图与原因

当前呼吸引导只有顶部一行文字（吸气/屏息/呼气 + 秒数倒计时）和画面中心一个很淡的 3D 光球（尺寸、视野与雾有微小起伏）。用户反馈容易看不出节奏。新增一个**独立于 3D 场景的视觉呼吸引导**，让节奏、相位与剩余时间在任何画质和场景下都清晰可读。

## 目标

- 明确的呼吸形状：圆随吸气放大、屏息保持、呼气收缩
- 清晰的相位与剩余秒数：圆内显示「吸气/屏息/呼气」+ 秒数，外圈细弧显示当前相位进度
- 与声音时钟同步：暂停/继续、定时结束淡出时一致
- 移动端可用，不遮挡底部工具栏，不拦截场景点击
- `prefers-reduced-motion` 下弱化缩放，仍保留文字、倒计时与进度弧

## 非目标 / 反目标

- 不做全屏呼吸遮罩（缺少节奏边界，仅作氛围）
- 不继续叠加新的 3D 呼吸环（受雾、遮挡、画质影响，且与旧光球重叠）
- 不改变呼吸节奏配置与音频提示逻辑
- 不改动 `breath.js` 的相位计算

## 约束

- 引导层用 DOM/SVG，不进入 Three.js 渲染
- 每帧只更新 CSS 变量与 SVG 进度属性，避免布局抖动
- 沿用现有 CSS 变量与字体（`--ink`, `--accent`, `--serif`）
- 一文件一 commit；worktree 分支 `feat/breath-visual-guide`

## 方案选择

候选：

- A. **屏幕层 SVG 呼吸圆（已选）**：独立 DOM/SVG，清晰、跨画质、移动端自适应、实现轻
- B. 全屏呼吸遮罩：沉浸但无明确形状与倒计时边界，弃用
- C. 3D 场景内呼吸环：与场景融合但受雾/遮挡/画质影响，且与旧光球职责重叠，弃用

## 设计

### 页面结构（`index.html`）

把现有 `#breath` 从顶部文字块改为屏幕居中的呼吸引导容器，保留 `breath-text` / `breath-count` 两个 id，新增 SVG 结构：

```text
#breath (fixed overlay, pointer-events: none)
  ├── svg.breath-ring (圆环 + 外圈进度弧)
  │     ├── circle.breath-progress  ← stroke-dashoffset 由相位进度 k 驱动
  │     └── circle.breath-glow      ← 随 --breath 缩放的柔和圆
  └── .breath-label
        ├── #breath-text   （吸气 / 屏息 / 呼气）
        └── #breath-count  （剩余秒数）
```

`#breath` 增加 `role="status"`，装饰性 SVG `aria-hidden="true"`；只播报相位文字变化，不逐秒播报倒计时。

### 视觉与交互（`src/style.css`）

- 居中定位：水平 50%，垂直约 42%，尺寸 `min(46vmin, 320px)`；移动端适当缩小
- 圆底色：半透明径向渐变 + 细描边；用柔和光晕表达呼吸，不遮挡中心视野
- 呼吸缩放：圆（glow）用 `transform: scale(calc(0.55 + 0.45 * var(--breath)))`，由 JS 每帧写 `--breath`（0–1）
- 相位视觉：吸气微亮、屏息保持并稍增强、呼气渐暗；如做相位配色只做细微色相/透明度变化
- 外圈进度弧：`stroke-dasharray` 固定周长，`stroke-dashoffset = 周长 * (1 - k)`，每帧更新
- 不可拖动/不拦截指针：`pointer-events: none`
- `prefers-reduced-motion: reduce`：固定缩放（如 0.8），保留文字、倒计时与进度弧
- `[hidden]` 沿用全局规则隐藏

### 逻辑（`src/ui/ui.js`）

- `setBreath(id)`：显示/隐藏引导，重置 `--breath` 与进度弧；仍负责下拉菜单选中态与按钮状态
- `setBreathState(state)`：每帧接收 `{ phase, k, dur, value }`
  - 更新 `#breath-text` 与 `#breath-count`（沿用现有逻辑）
  - 写 `this.el.breath.style.setProperty('--breath', value.toFixed(3))`
  - 更新 `.breath-progress` 的 `stroke-dashoffset`
  - 相位变化时更新 `data-phase`（驱动相位样式）
- 缓存进度弧周长，避免每帧读取布局

### 收尾：停用旧引导

新圆环成为唯一视觉引导：

- 顶部旧文字位置不再使用（文字移入圆内）
- 停用并移除现有 3D 呼吸光球与视野/雾的呼吸起伏：
  - `src/main.js`：不再调用 `world.setBreath(...)`
  - `src/scene/world.js`：移除 `setBreath`、`orbAmt`/`breathVis`/`orb` 更新逻辑与光球网格
  - `src/scene/materials.js`：移除只服务光球的 `m.orb` 材质（颂钵光环用独立材质，不受影响）
- 声音层的呼吸提示（`engine.breath`）与场景其他动态保持不变

## 涉及文件

- `index.html` — 呼吸引导 DOM/SVG
- `src/style.css` — 圆形引导样式、相位状态、reduced-motion
- `src/ui/ui.js` — 每帧驱动 `--breath`、进度弧与相位
- `src/main.js` — 移除 `world.setBreath` 调用
- `src/scene/world.js` — 移除旧 3D 呼吸视觉
- `src/scene/materials.js` — 移除 `m.orb`

## 验证

- `npm run check` 通过
- `npm run build` 通过
- 浏览器手动验证：三种节奏切换、暂停/继续、定时结束淡出、隐藏界面、reduced-motion、移动端窄屏
- 若环境允许，用 Playwright 截图确认引导层在画面中可见且不拦截点击
