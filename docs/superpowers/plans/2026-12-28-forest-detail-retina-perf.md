# 五景细节精修与 Retina 原生稳 60fps 重构 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在不降低高画质 Retina `pixelRatio = 2`（2560×1440）的前提下，把 GPU 帧耗时压到五景 ≤11.5ms 中位（冲稳 60fps），同时彻底解决叶簇大纸片/棉球、枝干树皮粗糙、地面草丛落叶与整体光影糙三项痛点。

**Architecture:** 砍掉 MSAA HalfFloat / alphaToCoverage / 重型 UnrealBloom / 逐像素 fbm / 9 次手动解包 PCF 等隐形开销，换成非 MSAA HalfFloat + 1/4 分辨率起步轻泛光 + ACES/sRGB 合成 + FXAA、噪声查表与硬件 4-tap `sampler2DShadow` PCF；把省下的预算投入带局部法线与簇内 AO 的植物学叶簇喷雾、CPU 预烘四方连续树皮与林下地面细节、螺旋错位多层级骨架、CPU 冠层自遮蔽与树下落叶遮阴。

**Tech Stack:** Three.js `^0.188.0`（含 `EffectComposer` / `Pass` / `FullScreenQuad` / `ShaderPass` / `FXAAShader` 现有 addons，零新依赖）、原生 WebGL2 GLSL（Three 自动转 GLSL3）、Canvas 2D 程序纹理、Node `node --test`、Playwright（仅脚本内后台 headless Chrome）。

**Spec:** `docs/superpowers/specs/2026-12-28-forest-detail-retina-perf-design.md`（已批准并提交于 commit `008ba4e`，执行时与计划一并阅读；计划与 spec 冲突时先回看 spec §11 定案原则）

## Global Constraints

- **工作目录与分支**：只在 `/Users/hainingyu/Code/forest_breath/.worktrees/feat-forest-visual-upgrade`（分支 `feat/forest-visual-upgrade`）内修改与提交，禁止切到 `main` 开发，禁止 `git add .`、禁止 `git stash`。worktree 的 `node_modules` 软链保持不动。
- **一文件一 commit（覆盖任何技能的默认多文件 add 示例）**：每次 `git add` 只添加**一个**文件并立即单独 `git commit`；同一任务内多个文件改动在全部测试通过后，按“测试文件 → 各实现文件”顺序逐个单独提交，绝不把两个文件放进同一 commit。提交信息用 conventional commits，**英文块在前、空行、中文块在后**（如 `feat: ...\n\nfeat: ...`）。不主动 push、不开 PR、不合并 main。
- **绝对禁止弹出浏览器窗口或留孤儿进程**：
  - 禁止使用 `playwright-cli`（它连接常驻有界面浏览器），禁止 `headless: false`，禁止 `open` 命令打开图片或网页。
  - 所有浏览器验证统一用临时目录下的 `.mjs` 脚本（放 `/private/var/folders/nm/84gtrjw50mbgh3mmqfb64w5m0000gp/T/opencode/`，不进 git），通过 `createRequire('/Users/hainingyu/.local/lib/node_modules/@playwright/cli/package.json')` 取得 `playwright`，执行 `chromium.launch({ executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding'] })`。
  - **每个浏览器脚本必须 `try { ... } finally { await browser.close(); }`**，即使断言失败抛异常也必须关掉整个浏览器进程；脚本退出后用 `ps` 确认没有残留测试 Chrome 进程。
  - 脚本内同时最多打开 1 个 page（开新 page 前先关闭旧 page），禁止并行跑多个浏览器测量进程（避免 GPU 争抢污染数据）。
- **硬件 GPU 与真实 Retina 前提**：浏览器测量脚本必须读 `WEBGL_debug_renderer_info` 的 `UNMASKED_RENDERER_WEBGL` 并断言包含 `Apple` 或 `Metal`（不允许 SwiftShader 软件渲染冒充）；测量时视口 `{ width: 1280, height: 720 }`、`deviceScaleFactor: 2`，并断言 `gl.drawingBufferWidth === 2560 && gl.drawingBufferHeight === 1440`、`w.renderer.getPixelRatio() === 2` 与 `w.q.pixelRatio === 2`。测 GPU 耗时用 `gl.readPixels` 同步排空法（`gl.finish()` 在 Chrome 不等待 GPU 完成，`EXT_disjoint_timer_query_webgl2` 在 ANGLE Metal 会混入管线等待时间，二者均不可作验收指标）。
- **禁止手滑用 `page.waitForTimeout` 测性能**：性能采样在页面内同步渲染 N 帧 + `readPixels` 排空计时；页面预热等待只用固定 1–2s 保证纹理与阴影烘焙完成。
- **TDD**：标有 TDD 的任务先写测试并跑出预期失败（RED），再写最小实现使测试转绿（GREEN）。每个任务结束必须跑通 `npm test`（在任务 2 之后所有任务执行时点）与 `npm run check`。
- **中间态说明**：Task 4–9 按纯模块/生产端逐层构建，部分任务只要求 `npm test` 与 `npm run check` 绿（`world.js`/`materials.js` 接线未全部完成前，dev server 画面可能处于中间态，属预期；不要在这几个任务的中间态去截“验收图”）。Task 10 完成接线并做首轮后台冒烟，Task 11–12 做全面后台 E2E 与视觉/性能验收。
- **跟踪构建产物不提交**：需要验证构建时运行 `npm run build`，成功后立即 `git checkout -- forest-breath.html docs/index.html` 还原，确认 `git status --short` 无这两个文件的残留改动。
- **凭据与语言**：不读取任何 `.env`/secrets；面向用户回复用简体中文。Python 若必须用则通过 `uv run`（本计划全部用 `node` 即可）。
- 台账记录：关键实测数据、参数微调、裁决写入 `.superpowers/sdd/2026-12-27-tree-lighting-upgrade/progress.md`（该文件 gitignored，不提交）。

## Review Focus

以下 5 类输入/状态最容易在上线后咬人，且仅靠常规 happy-path 单测覆盖不到，已在对应任务的测试步骤里专门钉死：

1. **`uShadowOn = 0`（中低画质/降级）或阴影烘焙抛异常/FBO 不完整时，采样器校验报错或 `uShadowMap` 绑错附件导致树影全黑/全亮**：预期任何时刻 `uShadowMap.value` 都是 `compareFunction === LessEqualCompare` 的 `DepthTexture`，控制台零 `GL_INVALID_OPERATION`，且画面地面确有实时阴影暗斑（Task 10 Step 5 冒烟与 Task 12 Step 2–3 E2E）。
2. **`resize()`、降级关 bloom 后再开 bloom、或异常回退重建 composer 后，曝光/泛光强度不同步导致亮度跳变**：预期重建后 `compositePass` 的 `uExposure` 等于 `renderer.toneMappingExposure`、`uBloomStrength` 等于当前场景 `visual.bloom`，composer 与直渲路径亮度公式一致（Task 6 ACES 数值测试 + Task 12 Step 4 E2E）。
3. **极端方向退化导致 `normalize(0)` 产生 NaN（卡片 `axis` 与 `normal` 平行、阴影矩阵除零或近零太阳向量）与阴影映射 NaN 像素**：预期生成的所有卡片 `aAxis` 与 `aNormal` 非平行（`|dot| ≤ 0.9`），画面帧缓冲无 NaN 空洞（Task 9 单测断言卡片向量正交夹角，Task 12 Step 5 画面非均匀度与 NaN 检查）。
4. **场景已启动声音、暂停中、或快速连续切换场景时，后台空闲纹理预暖改了当前场景状态、污染 uniform 或叠加 GPU 上传卡顿**：预期预暖只写 `textures.js` 模块缓存（已缓存则跳过），不改 `sceneCfg/trees/uTime`，暂停与切场景时安全让位，切场景 30 次显存计数恒定（Task 10 实现保护 + Task 12 Step 6 E2E）。
5. **临时 `shadowScene` 共享主森林 geometry 与材质、以及 `leaves`/`litter` 共用 `m.leaf` 时，误 dispose 共享资源或改坏 `instanceCount`**：预期烘焙前后主森林 Mesh 的 `geometry` 与 `instanceCount` 不变，连续切场景后所有 program `runnable !== false`、画面正常渲染、GPU 显存计数稳定（Task 12 Step 3、Step 6 E2E）。

---

### Task 1: 采集当前 HEAD 的 2560×1440 基线并打通后台 Metal 测量通道

**Files:**
- Create（仅本地临时脚本，不进 git）: `/private/var/folders/nm/84gtrjw50mbgh3mmqfb64w5m0000gp/T/opencode/capture-r2-baseline.mjs`
- Create（本地截图与数据，gitignored）: `shots/round2-before/{bamboo,pine,maple,birch,broadleaf}-high-2560.png` 与 `shots/round2-before/metrics.json`
- Modify（gitignored 台账，不提交）: `.superpowers/sdd/2026-12-27-tree-lighting-upgrade/progress.md`

**Interfaces:**
- Consumes: 当前 worktree HEAD `35f6bb8`（动手前先 `git rev-parse HEAD` 核对；若 HEAD 已因文档提交变化，以**未改任何 `src/` 的当前 HEAD** 为准，此时 HEAD 为 `008ba4e`，其 `src/` 与 `35f6bb8` 完全一致，可用 `git diff 35f6bb8..HEAD --stat -- src/` 验证为空）。dev server 当前已在 `http://127.0.0.1:5197` 运行（先 `curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:5197/` 确认返回 200；若未运行，用 `npm run dev -- --port 5197 --strictPort` 后台启动）。
- Produces: 后续所有任务对比用的 Retina 基线 PNG、基线 GPU 帧耗时表、以及可复用的“单 headless Metal Chrome + `readPixels` 排水计时”模板脚本。

- [ ] **Step 1: 核对 `src/` 未变与 dev server 可用**

Run: `git rev-parse HEAD && git diff 35f6bb8..HEAD --stat -- src/ && curl -s -o /dev/null -w "%{http_code}\n" http://127.0.0.1:5197/`
Expected: `src/` diff 为空输出，HTTP 状态码 `200`。

- [ ] **Step 2: 编写基线采集脚本（`headless: true` + Metal 断言 + `try/finally` 关闭浏览器）**

脚本逻辑要求（无多余改动）：
1. 启动单个 Chrome（见 Global Constraints 参数）；`try` 内创建 `viewport: {width:1280, height:720}, deviceScaleFactor: 2` 的 context；每次只开一个 page（循环内测完 `await page.close()`）。
2. 依次访问 `http://127.0.0.1:5197/?scene=<id>&q=high`（5 景：`bamboo, pine, maple, birch, broadleaf`），等 2s。
3. 页内先断言：`window.devicePixelRatio === 2`，`gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)` 含 `Apple` 或 `Metal`（不含则抛错并写明实际 GPU 字符串）。
4. 固定机位：`w.autoQuality = false; w.reducedMotion = true; w.yawT = 0; w.yaw = 0; w.pitchT = 0.03; w.pitch = 0.03; w.fade = 0; w.fadeTarget = 0;`，隐藏 `#intro` 与 `#ui`，等 0.4s。
5. GPU 帧耗时测量（替换主循环干扰的方法：在页内临时把 `w.update` 替换为空函数 `() => {}` 暂停主循环的每帧更新渲染——注意 `main.js` 每帧调的是 `world.update(...)`，把 `w.update` 换成空函数后页面不再自动渲染，正好由测试代码独占调用 `composer.render()` / `renderer.render()`，无重复渲染无 RAF 争抢！）。预热渲染 8 次后 `gl.readPixels(0,0,1,1,...)` 排空，随后 6 组 × 每组 12 帧（每次递增 `w.time += 1/60` 与 `uTime`）渲染后 `readPixels` 排空，记录每组平均 ms，取 6 组中位数与最小值。同时记录 `w.forest.buildMs`、`w.forest.counts`、`drawingBuffer` 尺寸，断言 `drawingBuffer = [2560,1440]`。
6. 测完耗时后恢复 `w.update` 不需要（直接拍截图前把 `w.time` 设回原值并用 `w.update(1/60, null)` 原逻辑更新一次镜头或直接截图——简单做法：截图在测耗时**之前**固定机位拍，拍完再替换 `w.update` 测耗时，互不干扰！）。保存 PNG 到 `shots/round2-before/<id>-high-2560.png`（绝对路径）。
7. `finally { await browser.close(); }` 写进脚本最外层。

- [ ] **Step 3: 运行脚本并核验产物与零残留进程**

Run: `node /private/var/folders/nm/84gtrjw50mbgh3mmqfb64w5m0000gp/T/opencode/capture-r2-baseline.mjs && ps -Ao command | grep '[G]oogle Chrome' | grep -c 'playwright' || true`
Expected: 生成 5 张 PNG（用 `file shots/round2-before/*.png` 确认每张尺寸 `2560 x 1440`）与 `metrics.json`；无残留测试浏览器进程。用 `read` 工具看 2 张（如 maple、pine）确认画面干净无 UI、确实是当前版本画面。把 `metrics.json` 的各景 GPU 中位 ms 记入 `progress.md`（若基线某景本身在 2560×1440 已低于 11.5ms 也如实记录）。

- [ ] **Step 4: 确认工作区无 tracked 文件变化**

Run: `git status --short`
Expected: 空输出（本任务不改任何跟踪文件，无需 commit）。

---

### Task 2: 纯叶形与叶簇喷雾规格模块 `leafspec.js`

**Files:**
- Create: `src/scene/leafspec.js`
- Test: `tests/leafspec.test.mjs`

**Interfaces:**
- Consumes: `mulberry32` from `src/audio/buffers.js`（仅它一个 import，禁止 import `three` 或碰 `document`）。
- Produces（Task 5 `textures.js` 与 Task 9 `forest.js` 依赖的确切导出）:
  - `CARD_ASPECT` = `{ bamboo: 0.9, pine: 1.0, maple: 1.05, birch: 1.25, broadleaf: 1.1 }`。
  - `BLADE_RATIO` = `{ maple: 0.96, birch: 1.55, bamboo: 6.8, broadleaf: 1.75, pine: 1.0 }`。
  - `LEAF_PRIMITIVES(shape)` → `Array<prim>`（带模块级缓存数组或每次深拷贝？返回缓存对象但调用方只读；元素形如 `{ op: 'polyPath' | 'bezierPath', pts, closed, role: 'body'|'vein'|'stem', width? }`：`polyPath` 的 `pts` 是 `[[x,y], ...]`；`bezierPath` 的 `pts` 是命令数组 `[{ c: 'M', p: [x,y] }, { c: 'C', p: [x1,y1,x2,y2,x,y] }, ...]` 或统一折线化——**为简单无歧义定死**：原语统一用 **`polyPath`（已细分好的折线点列 `pts: [[x,y],...]`，`width` 单位为 `[0,1]` 单位宽比例）**，所有曲线（竹叶贝塞尔、枫叶裂片曲线）在 `leafspec.js` 内采样成 24–48 段折线！这样 `textures.js` 只需 `ctx.moveTo/lineTo/fill/stroke` 一种逻辑，bbox 计算与 Canvas 绘制遍历**同一串点**，`LEAF_BBOX` 与像素边界 100% 一致，没有任何贝塞尔命令格式歧义。）
  - `LEAF_BBOX` = `{ [shape]: { x0, y0, x1, y1, w, h, cx, cy } }`（由 `'body'` 原语点列直接取 min/max；若 `'body'` 含带 `width` 的针叶描边线，把 `width/2` 也计入外扩边界）。
  - `D0_QUAD` = `{ [shape]: { w: [w0, w1], aspect } }`：`pine` 为 `{ w: [0.42, 0.58], aspect: 1.0 }`；其余由 `w = [bw0/LEAF_BBOX[s].w, bw1/LEAF_BBOX[s].w]`（`[bw0,bw1]` 见 spec §5.1 表：`maple [0.115,0.155]`、`birch [0.036,0.05]`、`bamboo [0.018,0.025]`、`broadleaf [0.075,0.105]`）与 `aspect = (BLADE_RATIO[s] * LEAF_BBOX[s].w) / LEAF_BBOX[s].h` 计算。
  - `clusterSpec(shape)` → 缓存对象 `{ twigs, leaves, crop, meanSpan, targetSpan, baseCardW }`，结构见 spec §5.1；`leaves[i]` = `{ x, y, rot, span, bladeRatio, tiltX, tiltY, shade }`；`crop` = `[u0, v0, du, dv]` 满足 `u0=0.5-du/2`、`v0=0.5-dv/2`、`du=0.94/Math.max(1,aspect)`、`dv=du*aspect`（`aspect = CARD_ASPECT[shape]`）。
  - `baseCardWidth(shape)` → 返回 `clusterSpec(shape).baseCardW`（`targetSpan / meanSpan`）。

- [ ] **Step 1: 写失败测试 `tests/leafspec.test.mjs`**

至少包含以下断言（`import { CARD_ASPECT, BLADE_RATIO, LEAF_PRIMITIVES, LEAF_BBOX, D0_QUAD, clusterSpec, baseCardWidth } from '../src/scene/leafspec.js';`）：
```js
const TARGET_BW = { maple: [0.115, 0.155], birch: [0.036, 0.05], bamboo: [0.018, 0.025], broadleaf: [0.075, 0.105] };
const LEAF_COUNT_RANGE = { maple: [16, 20], birch: [22, 30], bamboo: [24, 30], pine: [20, 26], broadleaf: [18, 24] };
const TARGET_SPAN = { maple: 0.12, birch: 0.042, bamboo: 0.021, broadleaf: 0.085, pine: 0.042 };
const BASE_W_RANGE = { maple: [0.5, 0.8], birch: [0.33, 0.52], bamboo: [0.27, 0.43], broadleaf: [0.43, 0.68], pine: [0.32, 0.56] };
```
- 5 个 `shape` 循环：
  - `LEAF_BBOX[shape]`：`w > 0.2 && h > 0.5`，`cx ∈ [0.42, 0.58]`、`cy ∈ [0.42, 0.58]`，`LEAF_PRIMITIVES(shape)` 非空且 `'body'` 原语非空、全部点坐标有限且在 `[-0.05, 1.05]` 内；两次 `LEAF_PRIMITIVES` deepEqual（或同一引用内容不被外部改动）。
  - `D0_QUAD`（非 pine）：对 `i ∈ {0,1}`，`D0_QUAD[s].w[i] * LEAF_BBOX[s].w ≈ TARGET_BW[s][i]`（误差 `<1e-9`），`D0_QUAD[s].aspect * LEAF_BBOX[s].h / LEAF_BBOX[s].w ≈ BLADE_RATIO[s]`（误差 `<1e-9`）。
  - `clusterSpec(shape)`：与第二次调用 deepEqual；`twigs.length > 0`；`leaves.length` 在 `LEAF_COUNT_RANGE`；`targetSpan === TARGET_SPAN[shape]`；`Math.abs(spec.meanSpan - mean(leaves.map(l => l.span))) < 1e-9`；`Math.abs(spec.baseCardW - spec.targetSpan / spec.meanSpan) < 1e-12`；`baseCardW` 在 `BASE_W_RANGE`；`baseCardWidth(shape) === spec.baseCardW`。
  - `crop` 4 个数均在 `[0, 1]` 内，`u0 >= 0`、`v0 >= 0`、`u0 + du <= 1`、`v0 + dv <= 1`，`Math.abs(u0 - (0.5 - du/2)) < 1e-12`、`Math.abs(v0 - (0.5 - dv/2)) < 1e-12`、`Math.abs(dv/du - CARD_ASPECT[shape]) < 1e-12`。
  - 旋转不裁切：每片叶 `boxWFrac = l.span`、`boxHFrac = l.span * l.bladeRatio / CARD_ASPECT[shape]`（注意：`boxH` 像素除以 `H_win` 才是窗高分数：`boxH/(H_win) = (l.span*W_win*bladeRatio)/(W_win*aspect) = l.span*bladeRatio/aspect`！**测试与实现统一使用此精确窗高分数换算**）：
    `c = Math.abs(Math.cos(l.rot))`、`s = Math.abs(Math.sin(l.rot))`，旋转矩形在 x 方向投影半宽占窗宽比例 `hx = 0.5*(c*boxWFrac + s*(boxHFrac*CARD_ASPECT[shape]))`（推导：在卡片物理空间中，宽为 `l.span` 个卡宽单位、高为 `l.span*bladeRatio` 个卡宽单位，旋转后 x 投影半长 = `0.5*(c*l.span + s*l.span*bladeRatio)`（单位=卡宽）；而 `|x| ≤ 0.5` 的 `x` 也是窗宽即卡宽单位！因此 **x 向半长直接用卡宽单位** `hx = 0.5*(c*l.span + s*l.span*l.bladeRatio)`，y 方向投影半高占**窗高**比例 `hy = 0.5*(s*l.span + c*l.span*l.bladeRatio) / CARD_ASPECT[shape]`！断言 `Math.abs(l.x) + hx <= 0.5 + 0.002` 且 `Math.abs(l.y) + hy <= 0.5 + 0.002`。）
  - 方向与 shade：竹 `leaves.filter(l => Math.cos(l.rot) < -0.1).length / leaves.length >= 0.8`；桦 `Math.cos(l.rot) < 0` 占比 `>= 0.7`；每片 `shade ∈ [0.5, 1.0]`、`max(shade)-min(shade) >= 0.15`、`tiltX/tiltY ∈ [-0.5, 0.5]`。
- 另测 `D0_QUAD.pine.w` deepEqual `[0.42, 0.58]`。

- [ ] **Step 2: 运行确认失败（RED）**

Run: `node --test tests/leafspec.test.mjs`
Expected: FAIL（`Cannot find module '../src/scene/leafspec.js'`）。

- [ ] **Step 3: 实现 `src/scene/leafspec.js`**

实现要点（保证测试精确过）：
- 内部写 `sampleBezier(p0, p1, p2, p3, n)` 辅助函数把竹叶等三次贝塞尔折线化；`maple` 用裂片多边形（`pts` 直接给出 7 个裂片尖端、小齿与基部心形凹点的闭合折线，计算后整体平移使 `cx=0.5, cy=0.5` 并归一缩放到目标 `w≈0.88, h≈0.84`，用归一化函数统一处理所有 shape 的 `'body'` 外接盒对齐到画布中心并设定期望宽高——**推荐**：先在局部方便坐标写叶形，再写一个 `normalizeBody(shape, ptsBodies)` 纯函数按 `'body'` 实际包围盒平移缩放到指定目标框 `{cx:0.5, cy:0.5, w: targetW, h: targetH}`，`vein/stem` 点列用同一矩阵变换，这样 `LEAF_BBOX` 自动精确等于 `{x0:0.5-w/2, ...}` 且所有比例确定！）。
- `clusterSpec` 构造后**必须执行一次位置收拢 `fitPositions(spec, aspect)`**：保持 `span` 和 `bladeRatio` 不变，若任何叶片的 `hx`/`hy` 超界，则先把所有叶 `(x, y)` 乘统一收缩系数（或把超界叶位置朝中心内收），直到全部满足 `|x|+hx ≤ 0.495` 且 `|y|+hy ≤ 0.495`。竹 `rot` 在 `π + [-1.05, 1.05]` 采样（`cos(rot) < -0.5` 天然 >80%，轻松满足方向测试）；桦 `rot` 在 `π + [-1.2, 1.2]` 采样；`span` 与 `bladeRatio` 直接从 §5.1 表的区间内确定性采样（先采样原始值，再算 `meanSpan` 与 `baseCardW`，只要各 `span` 抽样区间中心符合表格，`baseCardW` 自然落在 `BASE_W_RANGE`；用确定性 LCG/mulberry32 种子固定到满足测试的具体数值）。

- [ ] **Step 4: 运行确认通过（GREEN）**

Run: `node --test tests/leafspec.test.mjs && npm test`
Expected: 全部 PASS（既有 37 个测试也不受影响）。

- [ ] **Step 5: 一文件一 commit**

```bash
git add tests/leafspec.test.mjs && git commit -q -m "test: cover leaf and cluster spray pure specifications

test: 覆盖叶形与叶簇喷雾纯规格契约" && git add src/scene/leafspec.js && git commit -q -m "feat: add deterministic botanical leaf and cluster spray specs

feat: 新增确定性的植物学叶形与叶簇喷雾纯规格模块"
```

---

### Task 3: 四方周期树皮高度场模块 `barkfield.js`

**Files:**
- Create: `src/scene/barkfield.js`
- Test: `tests/barkfield.test.mjs`

**Interfaces:**
- Consumes: 无外部依赖（可自写纯整数 hash 与周期 `vnoise`，禁止 import `three` 或 DOM）。
- Produces（Task 5 `textures.js` 与 Task 10 `world.js` 使用）:
  - `barkHeightAt(species, u, v)` → `number`（`u, v` 任意实数，对 `u` 和 `v` 都以周期 `1` 严格周期：`barkHeightAt(s,u+1,v) === barkHeightAt(s,u,v)`、差 `<1e-9`）。
  - `barkFieldData(species, size = 1024)` → `{ size, data: Uint8Array }`（RGBA：`R,G` 法线 xy、`B` tone、`A` AO；纯 CPU TypedArray，Node 直接可跑）。法线差分必须对数组索引做 `% size` 环绕。
  - `barkTileHeight(species)` → `species === 'bamboo' ? 1.1 : 1.4`（供 `world.js` 设置 `uBarkTileH`）。

- [ ] **Step 1: 写失败测试 `tests/barkfield.test.mjs`**

断言：
- 5 树种（`bamboo, pine, maple, birch, broadleaf`）各抽 40 个 `(u,v)`（含 `u = -0.3, 0, 0.999` 等边界值），`Math.abs(barkHeightAt(s,u,v) - barkHeightAt(s,u+1,v)) < 1e-9` 且 `Math.abs(barkHeightAt(s,u,v) - barkHeightAt(s,u,v+1)) < 1e-9`。
- `barkTileHeight('bamboo') === 1.1`，其余为 `1.4`。
- `barkFieldData(s, 128)`：`data` 为 `Uint8Array` 且长度 `128*128*4`；两次生成 `deepEqual`（确定性）；`A` 通道值全在 `[130, 255]`；`B` 通道在松 `pine` 上同时存在 `<90` 的裂隙值与 `>60 && <160` 的鳞心值（用 `some` 统计而非仅平均），桦 `B` 大部分 `<80`（白底）且有少量 `>180` 皮孔黑点；`R,G` 不恒为 128（确实有凹凸法线变化）。全数组遍历耗时在测试内 `< 1500ms`（保证生成效率无退化）。
- 周期差分无接缝突跳：比较第 `0` 列与第 `127` 列之间的高度差（可由法线反映，直接测 `barkHeightAt` 在 `u = 1 - 1/128` 与 `u = 0` 的差绝对值，与内部相邻步差 `u = 0.5` 与 `u = 0.5 + 1/128` 的差绝对值同量级，断言接缝步差 `< 5 * (内部步差 + 0.01)`）。

- [ ] **Step 2: 运行确认失败（RED）**

Run: `node --test tests/barkfield.test.mjs`
Expected: FAIL（模块不存在）。

- [ ] **Step 3: 实现 `src/scene/barkfield.js`**

实现要点：
- 写 `hash2i(ix, iy)` 纯整数 hash；`pnoise(x, y, px, py)` 对格点 `ix = Math.floor(x)`、`iy = Math.floor(y)` 分别 `(ix % px + px) % px` 取模后哈希，`x` 调用处用 `u * px`（`px` 为整数）→ `u+1` 时 `x+px` 格点模 `px` 不变，严格周期 1。fbm 叠加的各 octave 频率取整数倍（`px*2, py*2` 仍整数）以保持严格周期 1。
- 竹节 `sp = ((v*2) % 1 + 1) % 1; const phase = sp < 0.5 ? sp : sp - 1;`（`phase ∈ [-0.5, 0.5)`，节在 `phase = 0` 即 `v` 整数或半整数处）：
  - 节沟 `groove = Math.exp(-(phase*phase) / 0.00008)`（或平滑阈值，必须在 `phase = ±0.5` 即 `phase = -0.5` 边界处值趋近 0 连续）；
  - 节上粉环 `powder` 取 `phase ∈ (0.012, 0.11)` 平滑带，节下箨环取 `phase ∈ (-0.08, -0.015)` 平滑带，跨 `v=0`（`phase` 从 `-0.001` 跳到 `+0.499`? 注意 `v` 接近 `1` 时 `sp` 接近 `0`（因为 `v*2` 接近 2 → `%1` 接近 0！），`phase` 在 `v → 0.5⁻` 时趋近 `0⁻`、在 `v = 0.5` 处跳到 `-0.5 + 0 = ...`：用 `sp = fract(v*2)`（`[0,1)`），`d = Math.min(sp, 1-sp)` 为到最近节点的距离，`side = sp < 0.5 ? 1 : -1`（或判断 `sp` 离 `0` 近还是在 `0.5` 附近需细区分）：**最清晰写法**：直接算到两个节位置 `0` 和 `0.5` 的有符号距离中绝对值最小者——`d0 = v - Math.round(v)`（到整数 `0` 的有符号距离，`∈ [-0.5, 0.5]`）、`dHalf = (v - 0.5) - Math.round(v - 0.5)`（到 `0.5` 节的有符号距离），取 `|d0| < |dHalf| ? d0 : dHalf` 作为 `signedPhase`！它在每个节两侧连续变化（节上方微正、下方微负），且对 `v+1` 严格周期，绝无跳变歧义。）
- 松 Voronoi：整数胞元 `cellsX = 7, cellsY = 11`（奇质数避免图案感），`u*cellsX`、`v*cellsY` 算胞元坐标并 3×3 邻域模 `(cellsX, cellsY)` 回绕 + 整数格偏移补回距离，内层只用平方距离比较，最后对 `d1, d2` 各开方一次。
- 高度转法线打包：在 `barkFieldData` 中先算完整 `Float32Array(size*size)` 高度 `H` 与 `tone` 数组、`ao` 数组，再做第二遍环绕中心差分算 `nx, ny`，与 `(nx, ny, 1)` 归一化后写 `R = round((nx*0.5+0.5)*255)`、`G` 同理（`ny` 取高度差分的屏幕/纹理 y 方向一致即可，在 `TRUNK_FRAG` 实测核对凹凸方向，若沟显得凸出可在材质把 `uBarkNormalStr` 或 `bt.rg` 符号调整，先保证模长合理）。

- [ ] **Step 4: 运行确认通过（GREEN）并测 1024 性能**

Run: `node --test tests/barkfield.test.mjs && node --input-type=module -e "import {barkFieldData} from './src/scene/barkfield.js'; for (const s of ['bamboo','pine','maple','birch','broadleaf']) { const t=performance.now(); barkFieldData(s,1024); console.log(s, (performance.now()-t).toFixed(1)+'ms'); }"`
Expected: 测试 PASS；各树种 1024² 冷生成耗时打印（目标 pine `< 60ms`、其余 `< 60ms`；若 pine 超 60ms 优化内层循环至达标）。

- [ ] **Step 5: 一文件一 commit**

```bash
git add tests/barkfield.test.mjs && git commit -q -m "test: cover seamless bark height fields and packed channels

test: 覆盖四方连续树皮高度场与打包通道契约" && git add src/scene/barkfield.js && git commit -q -m "feat: add periodic procedural bark height, normal and tone fields

feat: 新增四方连续树皮高度、法线与色调高度场生成模块"
```

---

### Task 4: 几何原语升级（管体 `aBark` vec4、簇卡 V 折网格、非均匀地面网格）

**Files:**
- Modify: `src/scene/tubes.js`（`emitTube` 写 4 分量 `bark`）
- Modify: `src/scene/leafgeo.js`（新增 `clusterCardGeometry()`）
- Modify: `src/scene/terrain.js`（新增 `buildGroundGeometry()`）
- Test: `tests/tubes.test.mjs`、`tests/leafgeo.test.mjs`、Create `tests/terrain.test.mjs`

**Interfaces:**
- Consumes: `groundY` from `src/scene/terrain.js`（本文件内部直接用）。
- Produces:
  - `tubes.js`：`createTubeBuffers()` / `emitTube(out, points, r0, r1, meta, opts = {})`（`meta.culm` 可选，默认 `1`）/ `finishTubeBuffers(out)` 签名不变；返回 `bark` 为 `Float32Array(count * 4)`，排布 `[seed, flare, radius, culm]`（`radius` 为该环含 `rootFlare` 的实际半径）。
  - `leafgeo.js`：`clusterCardGeometry()` → `{ position: Float32Array(18), normal: Float32Array(18), uv: Float32Array(12), index: Uint16Array(12), count: 6 }`。
  - `terrain.js`：`buildGroundGeometry(segments = 112, halfSize = 120)` → `{ position: Float32Array, normal: Float32Array, uv: Float32Array, index: Uint32Array }`（纯 JS 算顶点与法线，不 import `three`）。

- [ ] **Step 1: 更新/新增失败测试**

1. `tests/tubes.test.mjs`：把原有对 `bark` 的隐式长度依赖补齐，新增断言：`assert.equal(buf.bark.length, buf.count * 4)`；调用时 `meta` 传 `{ tree:[0,0,0,2], seed:0.25, flare:0.5, culm:0 }` 验证 `buf.bark[3] === 0`；不传 `culm` 时 `buf.bark[3] === 1`；对第 `r` 环（`r* (radial+1)` 起）前 `radial` 个顶点，算顶点到 `pts[r]` 的平均距离 `avgR`，断言它与 `buf.bark[(r*stride+i)*4 + 2]` 误差 `< 1e-4`（注意顶点在 `k=0..radial-1` 环上距离精确等于 `radius`）。保留原有接缝、UV 不回绕、外绕序测试不动（`uv` 与 `flow` 索引不变）。
2. `tests/leafgeo.test.mjs`：新增 `clusterCardGeometry` 测试：`count === 6`、`position.length === 18`、`index.length === 12`；所有 `normal[3*i+2] > 0.5` 且法线长度约 `1`；遍历 `index` 每 3 个索引算几何三角形叉积，与第 1 个顶点法线点积 `> 0`（外绕序）；`uv` 覆盖 `(0,0)` 与 `(1,1)`（`uv` 含 `0` 和 `1`）。
3. `tests/terrain.test.mjs`（新建）：
   - 默认 `buildGroundGeometry()`：`position.length/3 === 113*113`，`index.length/3 === 112*112*2`（`< 30000`）；
   - 每个顶点 `(x,y,z)` 满足 `Math.abs(y - groundY(x,z)) < 1e-6`；`normal` 每顶点长度在 `[0.999,1.001]` 且 `normal.y > 0.5`；
   - `uv` 值在 `[0,1]` 内；索引最大值 `< position.length/3`；
   - 原点附近间距：找出 `|x|<2 && |z+6|<2` 内相邻行的最小间距，或直接验证中心相邻 `x` 差 `Math.abs(xAt(56) - xAt(57)) < 0.8`（中心列间距约 `0.14*120/56 ≈ 0.3m`）。

- [ ] **Step 2: 运行确认失败（RED）**

Run: `node --test tests/tubes.test.mjs tests/leafgeo.test.mjs tests/terrain.test.mjs`
Expected: 新增断言失败（`bark.length` 为旧 `count*2`、函数未导出）。

- [ ] **Step 3: 实现三处几何改动**

- `tubes.js` `emitTube`：把 `out.bark.push(meta.seed ?? 0, flare)` 改为 `out.bark.push(meta.seed ?? 0, flare, radius, meta.culm ?? 1)`。
- `leafgeo.js` 新增 `clusterCardGeometry()`：`cols=3, rows=2`（`x ∈ {-0.5,0,0.5}`，`y ∈ {-0.5,0.5}`），`zAt(x) = 0.12 * (1 - 2*Math.abs(x))`（`x=0` 中脊 `z=0.12`，边缘 `z=0`；法线 `dz/dx` 用分段导数：左半 `x<0` 斜率 `+0.24`，右半 `x>0` 斜率 `-0.24`，中脊 `x=0` 法线取 `(0,0,1)`），索引外绕序与现有 `leafGeometryData` 相同（其 `(a,b,d, a,d,c)` 已验证朝 `+z` 外绕）。
- `terrain.js` 新增 `buildGroundGeometry`：
  - 纯 JS 映射：对 `i = 0..segments`，`t = (i/segments)*2 - 1`；`f(t, span) = Math.sign(t)*(0.14*Math.abs(t) + 0.86*Math.pow(Math.abs(t), 2.2))*span`；`x = f(t, halfSize)`，`z = -6 + f(t, t < 0 ? halfSize + 6 : halfSize - 6)`（检查：`t = -1` 时 `z = -6 - 126 = -132`；`t = +1` 时 `z = -6 + 114 = +108`，范围覆盖 `[-132, 108]`，中心行 `z = -6`）。
  - `position` 按行优先 `row * (segments+1) + col` 存 `(x, groundY(x,z), z)`；`uv` 存 `(col/segments, row/segments)`。
  - 三角形绕序使法线朝 `+y`：顶点 `a = r*cols+c`（左/前行，`z` 较小）、`b = a+1`（`x` 大）、`c = a+cols`（`z` 大）——叉积 `(b-a)×(c-a)`：`b-a` 沿 `+x`，`c-a` 沿 `+z`，`(+x) × (+z) = -y`（朝下了！）所以**朝上外绕应取 `(a, c, b)` 与 `(b, c, d)`**（其中 `d = c+1`：检查 `(a,c,b)`：`(c-a)` 沿 `+z`，`(b-a)` 沿 `+x`，`(+z)×(+x) = +y` 正确！）——索引 push `(a, c, b, b, c, d)`（用 `d` 时第二个三角形 `(b, c, d)` 叉积 `(c-b)×(d-b)` 也是 `+y`，在代码注释写清推导，Node 测试会严格验证 `normal.y > 0.5`）。
  - 法线用 JS 累加每个三角形 `(p1-p0)×(p2-p0)` 加到三顶点 `normal` 数组，最后逐顶点归一化。

- [ ] **Step 4: 运行确认通过（GREEN）**

Run: `node --test tests/tubes.test.mjs tests/leafgeo.test.mjs tests/terrain.test.mjs tests/forest.test.mjs && npm test`
Expected: 全绿（`forest.test.mjs` 测 `trunks` 的 `position/normal/uv/index`，若断言了 `bark.length` 旧值同步改为 `count*4`）。

- [ ] **Step 5: 一文件一 commit**

三个测试文件与三个实现文件分 6 个独立 commit（按文件逐个 `git add <file> && git commit`），提交信息示例：`test: update tube bark attribute and add cluster card and ground grid tests` / `feat: store radius and culm flag in four-component tube bark attribute` / `feat: add folded cluster card geometry` / `feat: add non-uniform camera-centered ground grid geometry`（每个都附对应中文行）。

---

### Task 5: 纹理系统升级 `textures.js`（法线/AO 打包、喷雾细枝、树皮与地面细节、噪声图）

**Files:**
- Modify: `src/scene/textures.js`
- Test: `tests/textures.test.mjs`

**Interfaces:**
- Consumes: `clusterSpec`, `LEAF_PRIMITIVES`, `LEAF_BBOX`, `CARD_ASPECT` from `./leafspec.js`；`barkFieldData` from `./barkfield.js`；`mulberry32` from `../audio/buffers.js`；`three`。
- Produces:
  - 保留 `TEXTURE_SIZES = { high: 1024, medium: 1024, low: 512 }`、`glowTexture(size = 128)` 原实现不变。
  - `clusterLayout(shape)` 保留导出，返回 `clusterSpec(shape).leaves`。
  - 新增纯函数（Node 可测，不碰 DOM）：
    - `textureCacheKey(family, shape = '', size = 0)` → `string`（规则：有 `shape` 为 `` `${family}:${shape}:${size}` ``，`family === 'noise'` 时 `` `noise:${size || 256}` ``，`family === 'groundDetail'` 时 `` `groundDetail:${size}` ``——统一写成 `` `${family}:${shape ? shape + ':' : ''}${size || ''}`.replace(/:$/, '')` 容易出边界错，**直接明确分支拼接**：`family` 为 `'noise'` 返回 `` `noise:${size || 256}` ``，否则有 `shape` 返回 `` `${family}:${shape}:${size}` ``，否则返回 `` `${family}:${size}` ``）。
    - `packNormalShadeBuffer(cnData, caData, size)` → `Uint8Array`：输入两个 `Uint8ClampedArray | Uint8Array`（长度 `size*size*4`，标准 Canvas `getImageData` 顺序：行 `0` 是画布顶部），输出行翻转后的 RGBA 字节（输出行 `y = 0` 对应画布最底行 `size-1`，与现有 `packCanvasPair` 一致）：`dst[i] = cn[src+i]`（`i` 模 4 为 0,1,2 时取 R,G,B），alpha `dst[+3] = ca[src + x偏移]`（取 `ca` 对应像素的 **R** 字节 `ca[src + 0]`，注意原代码取 `ad[src + x]` 其中 `x` 步长为 4 所以正是 `ca` 的 R 通道）。写清楚循环：`for (let y=0;y<size;y++) { const srcRow=(size-1-y)*size*4; const dstRow=y*size*4; for (let x=0;x<size;x++) { const s=srcRow+x*4, d=dstRow+x*4; data[d]=cnData[s]; data[d+1]=cnData[s+1]; data[d+2]=cnData[s+2]; data[d+3]=caData[s]; } }`。
  - 浏览器纹理函数（全部缓存于 `cache` Map，key 用 `textureCacheKey`，全部 `colorSpace = THREE.NoColorSpace`）：
    - `leafTexture(shape, size = 512)` → `DataTexture`（key `textureCacheKey('leaf', shape, size)`）；
    - `clusterTexture(shape, size = 512)` → `DataTexture`（key `cluster`，`tex.userData.crop = clusterSpec(shape).crop`）；
    - `barkTexture(species, size = 1024)` → `DataTexture`（key `bark`；用 `barkFieldData(species, size).data` 构造，`wrapS = wrapT = RepeatWrapping`）；
    - `barkTwigTexture(species, size = 1024)` → `DataTexture`（key `barkTwig`；`bamboo` 用无竹节的侧枝树皮高度场生成——在 `barkfield.js` 已有 `barkHeightAt` 基础上去节：为简单起见在 `textures.js` 的 `barkTwigTexture` 对 `bamboo` 调用一个 `barkTwigFieldData`？**别临时发明跨模块函数**：在 Task 3 `barkfield.js` 顺带导出 `barkTwigFieldData(species, size)` 更清晰——为避免回头改 Task 3，**本任务在 `barkfield.js` 补导出 `barkTwigFieldData`（并在本任务测试里加一条 `barkTwigFieldData('bamboo', 128)` 无节沟周期测试）**，在本任务 Step 5 单独为 `src/scene/barkfield.js` 提一个 commit，完全符合一文件一 commit。竹侧枝场用 `barkHeightAt` 去掉节点项后的纤维高度生成。非 `bamboo` 的 `barkTwigTexture` 直接返回 `barkTexture(species, size)` 同一缓存对象。）；
    - `groundDetailTexture(size = 1024)` → `DataTexture`（key `groundDetail`，`RepeatWrapping`）；
    - `noiseTexture()` → `256×256` `DataTexture`（key `noise`，`RepeatWrapping`）。

- [ ] **Step 1: 更新/新增失败测试**

`tests/textures.test.mjs`：
- 保留 `TEXTURE_SIZES` 测试；`clusterLayout` 测试改为：`a = clusterLayout(shape)` deepEqual `clusterSpec(shape).leaves`，长度等于 `clusterSpec(shape).leaves.length`。
- 新增 `textureCacheKey` 唯一性测试：收集 `[['leaf', s, z], ['bark', s, z], ['barkTwig', s, z], ['cluster', s, z]]`（`s` 遍历 5 树种，`z ∈ [512, 1024]`）加上 `['groundDetail', '', 1024]`、`['noise', '', 256]` 的全部 key 到 `Set`，断言 `Set.size` 等于总数（无碰撞）。
- 新增 `packNormalShadeBuffer` 测试：造 `size = 2` 的 `cnData`（4 像素分别 `R=10,20,30,40`，G=各自+100，B=各自+50）与 `caData`（R 分别为 `1,2,3,4`）：
  - 输出行 `y=0` 是画布底行（原 index `2, 3`）：`out[0] === 30`、`out[4] === 40`；`out[3] === 3`、`out[7] === 4`；`out[1] === cn[2*4+1]`；`out.length === 16`。
- `barkfield` 增补测试（加到 `tests/barkfield.test.mjs`）：`barkTwigFieldData('bamboo', 128).data.length === 128*128*4`，且其高度场跨 `u=0` 连续。

- [ ] **Step 2: 运行确认失败（RED）**

Run: `node --test tests/textures.test.mjs tests/barkfield.test.mjs`
Expected: FAIL（`textureCacheKey` 等未导出）。

- [ ] **Step 3: 实现 `barkTwigFieldData` 与 `textures.js`**

`barkfield.js` 增补（重构 `barkFieldData` 内部让 `bamboo` 高度场函数接受 `withNodes` 布尔参数，`barkFieldData` 传 `true`，`barkTwigFieldData` 传 `false` 且复用同一套法线/tone/AO 打包与缓存）：
- `barkTwigFieldData(species, size)`：`species !== 'bamboo'` 时直接返回 `barkFieldData(species, size)`；`bamboo` 返回无节嫩枝高度场打包结果（`barkfield.js` 内模块级 Map 缓存 `(size)` 即可）。

`textures.js` 实现要点：
- **辅助 Canvas 画原语函数 `tracePath(ctx, prim)`**：`ctx.beginPath()`，`prim.pts.forEach(([x,y], i) => i ? ctx.lineTo(x*S, y*S) : ctx.moveTo(x*S, y*S))`（在原语处于单位 `[0,1]` 坐标时，`S` 由当前变换矩阵缩放：采用与布局相同的 `ctx.translate(px,py); ctx.rotate(rot); ctx.scale(scaleX, scaleY); ctx.translate(-bb.cx, -bb.cy)` 方式，因此 `tracePath` 直接按坐标 `x, y` 乘 `S_local`？**统一约定**：`LEAF_PRIMITIVES` 的坐标在 `[0,1]`，调用 `tracePath(ctx, prim, unitPx)` 时把坐标乘 `unitPx`；在局部叶形变换里 `ctx.translate(px, py); ctx.rotate(rot); ctx.scale(boxW / bb.w, boxH / bb.h); ctx.translate(-bb.cx, -bb.cy)` 后，单位坐标直接传 `unitPx = 1`（因为 `scale` 已经把 1 单位放大成像素了！而 `ctx.lineWidth` 在缩放变换下也会被缩放——所以对 `'body'` 闭合多边形 `fill()` 完全不需要关心 `lineWidth`；对 `'vein'/'stem'` 描边线条，希望最终线宽为固定像素 `veinPx`（如竹脉 1.5px、枫脉 2px），可在描边前 `ctx.save(); ctx.setTransform(...)` 复杂，简单做法：`ctx.lineWidth = desiredPx / avgScale` 其中 `avgScale = (boxW/bb.w + boxH/bb.h)/2`（局部坐标单位→像素平均缩放），这样变换后线宽恰约 `desiredPx` 像素！清晰准确）。）
- `drawPrimSet(cn, ca, shape, transformInfo)` 同时画法线画布 `cn` 与 alpha 画布 `ca`：
  - `'body'` 原语（`role === 'body'`）：
    - 若是 `pine` 针束针条（`closed === false` 的折线针）：`cn` 用纯色（每根针沿针宽圆柱法线差异已由针束局部横向渐变或单针略变 `nx` 给出：单针粗 2px 时用渐变不现实，直接给每根针根据其在针束内横向位置 `off ∈ [-0.4,0.4]` 设 `nx = off*0.9` 的颜色 `rgb` 描边，`lineCap = 'round'`，`lineWidth` 对应像素 `1.8–2.4px`），`ca` 用白色同宽圆头描边。
    - 普通闭合叶肉多边形：`cn` 用**局部横向线性渐变 `createLinearGradient(-bb.w*0.45, 0, bb.w*0.45, 0)`**（注意渐变坐标在 `leafspec` 单位空间里，左右中位置即 `bb.cx - bb.w*0.5` 到 `bb.cx + bb.w*0.5`，直接写 `createLinearGradient(bb.cx - bb.w*0.5, 0, bb.cx + bb.w*0.5, 0)` 最简单准确！）：三 stop `0`：`rgb(lerp(tiltX-0.34), lerp(tiltY), shadeB)`、`0.5`：`rgb(lerp(tiltX), lerp(tiltY), min(255, shadeB*1.04))`、`1`：`rgb(lerp(tiltX+0.34), lerp(tiltY), shadeB)`（其中 `lerp(v) = Math.round((clamp(v,-0.9,0.9)*0.5+0.5)*255)`）；`ctx.fillStyle = grad; ctx.fill()`。`ca` 用 `ctx.fillStyle = '#fff'; ctx.globalAlpha = 1; ctx.fill()` 填充白色形状。
  - `'vein'/'stem'` 原语：`ca` 对 `stem`（叶柄/针束鞘）用白描边让叶柄不被裁掉，`vein` 不画进 alpha（避免叶脉线条把裁切外扩成毛刺）；`cn` 以 `globalAlpha = 0.22` 画色 `rgb(128, 128, shadeB_vein)`（`shadeB_vein = Math.round(shadeB*0.9)`）细线，画完恢复 `globalAlpha = 1`。
- `leafTexture(shape, size)`：`cn` 清成透明，`ca` 清成透明；单位画布 `[0,1]` 直接以 `unitPx = size` 描绘（不额外缩放，叶形按 `LEAF_PRIMITIVES` 原位置绘制，外接盒即 `LEAF_BBOX`），`tiltX = 0, tiltY = 0.05, shadeB = 242`（B 通道叶肉明暗主值 `~0.88–1.0`，横向渐变 `±0.28` 法线偏移），`packNormalShadeTexture` 返回 `NoColorSpace` DataTexture。
- `clusterTexture(shape, size)`：读 `spec = clusterSpec(shape)`，`W_win = spec.crop[2]*size`、`H_win = spec.crop[3]*size`、`cx_mid = size/2`、`cy_mid = size/2`；
  - `cn` 先画 `twigs`：每段 `tw` 在 `cn` 画色 `rgb(118, 140, 135)`（偏绿褐细枝暗色，`B≈0.53` 明暗）、`ca` 画白线，像素坐标 `px = cx_mid + x*W_win`、`py = cy_mid - y*H_win`，线宽 `Math.max(2, tw.w*W_win)` 像素；
  - 按 `spec.leaves` 顺序（已是从后到前）逐片调用 `drawPrimSet`（`px = cx_mid + l.x*W_win`、`py = cy_mid - l.y*H_win`、`boxW = l.span*W_win`、`boxH = boxW*l.bladeRatio`、`shadeB = Math.round(l.shade*245)`，旋转 `l.rot`）；
  - `packNormalShadeTexture` 生成纹理后设 `tex.userData.crop = spec.crop` 并存入 `cache`。
- `groundDetailTexture(size)`：在 `Float32Array(size*size)` 高度场和遮罩场上叠加（或用 Canvas 灰度画高度再读回——用 Canvas 画灰度高度更快且能直接用 `LEAF_PRIMITIVES` 画落叶形状！做法：`hCanvas` 填中灰 `#404040` 底，画苔藓团簇（随机灰色圆斑多层叠加模糊？Canvas `filter = 'blur(2px)'` 在 Chrome 支持——为跨环境稳妥不用 `ctx.filter`，直接画多层半透明小圆点做苔藓绒感）、画椭圆鹅卵石（径向渐变从中心亮灰 `#d0d0d0` 到边缘 `#505050`）、画枯枝（浅灰圆头线）、画碎落叶（调用 `LEAF_PRIMITIVES` 小叶形缩放到 20–50px 填中浅灰），所有元素若在边缘跨界则在 `±size` 偏移重复画保证四方连续；再用 `getImageData` 取灰度作高度 `H`，算环绕差分得法线 `R,G`，`B` 取高度明暗映射，`A` 取单独遮罩 canvas（枯枝落叶画白、卵石画半灰、苔藓画黑底）读取的灰度值。）。
- `noiseTexture()`：纯 JS 生成 `256×256` 四方周期噪声（用整数频率格点 hash 插值，频率分别为 `4`/`8`（R fbm 4 频整数倍叠加）、`8`/`16`（G）、`12`（B 单频）、`32`（A 细颗粒）），`RepeatWrapping`、mipmap `LinearMipmapLinearFilter`、`NoColorSpace`。
- 所有 DataTexture 构造助手复用 `finishDataTexture(data, size, { srgb = false, repeat = false, mips = true } = {})`（内部统一 `colorSpace = srgb ? SRGBColorSpace : NoColorSpace`——本轮纹理全部 `NoColorSpace`），设置 `needsUpdate = true`。

- [ ] **Step 4: 运行 Node 测试确认通过（GREEN）**

Run: `node --test tests/textures.test.mjs tests/barkfield.test.mjs tests/leafspec.test.mjs && npm test && npm run check`
Expected: 全部通过。

- [ ] **Step 5: 一文件一 commit**

逐个文件单独 `git add <file> && git commit`：`tests/textures.test.mjs`、`tests/barkfield.test.mjs`、`src/barkfield`（`src/scene/barkfield.js`）、`src/scene/textures.js`（4 个 commit，中英双语 conventional 信息）。

---

### Task 6: GLSL 基础设施 `glsl.js` 与轻量后处理 `post.js`

**Files:**
- Modify: `src/scene/glsl.js`
- Create: `src/scene/post.js`
- Test: Create `tests/post.test.mjs`

**Interfaces:**
- Consumes: `three`；`shadows.js` 的 `WHITE_SHADOW`、`GROUND_SHADOW_RADIUS`（`glsl.js` 不再 import `WHITE_RGBA`、`UNPACK_DEPTH_GLSL`、`SHADOW_MAP_SIZE` 若仍用 `uShadowTexel` 初值可保留 `1/SHADOW_MAP_SIZE` 数值或 `SHADOW_MAP_SIZE` 导入——保留 `SHADOW_MAP_SIZE` 用于 `uShadowTexel` 默认值即可）。
- Produces:
  - `glsl.js`：
    - `makeShared()`：`uShadowMap` 初值改为 `null`，新增 `uNoiseTex: { value: null }`（其余字段不变，保持纯 JS 可在 Node 调用）。
    - `WIND_GLSL`（字符串导出）：声明 `uniform float uTime, uWind, uGust, uFlex;`（一行声明多个 uniform 在 GLSL ES 3.00 合法，也可分行写清楚）与 `uniform vec2 uWindDir;`，含 `hash12(vec2)`、`windStrength()`、`swayOffset(vec3 base, float y, float treeH)`（其中 `k = amp * osc * windStrength() * treeFlex * uFlex * 0.55;`）。**注意**：`COMMON` 里原来还有 `hash12` 被 `fbm`/`vnoise` 使用——`COMMON` 保留 `vnoise/fbm` 仅给仍需要它的材质（若材质全改噪声纹理，`COMMON` 里的 `vnoise/fbm` 可删除，但 `WATER_FRAG`/`SKY_FRAG` 等若仍在 Task 7 改造，先保留 `hash22` 与 `ripple` 与 `vnoise/fbm` 中不重复 `hash12` 的部分：**`hash12` 只在 `WIND_GLSL` 定义一次，`COMMON` 内嵌 `${WIND_GLSL}` 不再重复声明 `uTime/uWind/uGust/uWindDir/uFlex/hash12/windStrength/swayOffset`，`hash22` 保留在 `COMMON` 内且放在 `WIND_GLSL` 之后、`ripple` 之前，`vnoise` 直接调用已有 `hash12` 不重复定义**）。
    - `COMMON`：内嵌 `${WIND_GLSL}` + `uSunDir` 等其余 shared uniform 声明 + `uniform sampler2D uNoiseTex;` + `uniform sampler2DShadow uShadowMap;`（移除 `UNPACK_DEPTH_GLSL` 和 `unpackDepth` 调用）+ `dapple(vec2)` 改为 2 次 `texture2D(uNoiseTex, ...)` 采样 + `fogTint` 的 `pow` 改 `x*x*x*x*x` + `sunShadow` 用 4 次 `texture(uShadowMap, vec3(...))` 硬件 PCF（公式见 spec §6.1，`r = uShadowTexel * 2.2`，边界检查 `sc.x/y ∈ [0.002, 0.998]`、`sc.z <= 1.0`，`refZ = sc.z - uShadowBias`，`lit*0.25` 映射 `mix(1.0 - uShadowAmount, 1.0, lit*0.25)`）。
  - `post.js` 导出：
    - `ACES_GLSL_SNIPPET`（含 `vec3 acesFilmicExact(vec3 color, float exposure)` 和 `vec3 linearToSrgbExact(vec3 c)`）；
    - `acesFilmicJS(rgb, exposure)` → `[r, g, b]`（纯 JS，与 GLSL 公式逐项一致）；
    - `createForestComposer(renderer, scene, camera, width, height)` → `{ composer, bloomPass, compositePass, fxaaPass }`；
    - `disposeForestComposer(bundle)`（`bundle` 为 null/undefined 时安全无操作）。

- [ ] **Step 1: 写失败测试 `tests/post.test.mjs`（纯 Node，不碰 DOM）**

断言：
- 独立参考实现 `refAces(color, exposure)`（按 Three r188 `tonemapping_pars_fragment.glsl.js` 的 `ACESInputMat`、`RRTAndODTFit`（`v*(v+0.0245786)-0.000090537` / `(v*(0.983729*v+0.4329510)+0.238081)`）、`ACESOutputMat`、`color *= exposure/0.6` 手写矩阵点积）与 `acesFilmicJS` 对比：10 组颜色（含 `[0,0,0]`、`[0.5,0.8,1.2]`、`[4,2,1]`）与 `exposure ∈ [0.94, 1.0, 1.1]`，每通道误差 `< 1e-6`（注意 JS `mat3` 在 GLSL 是列主序：`mat3(col0, col1, col2)`，乘法 `M*v` 要用列向量线性组合——参考实现按列向量 `c0*x + c1*y + c2*z` 写，避免行列转置错误！测试也用这个标准 GLSL 语义写参考）。
- `ACES_GLSL_SNIPPET` 字符串包含 `acesFilmicExact`、`/ 0.6`、`linearToSrgbExact`、`0.0031308` 且包含 `ACESInputMat` 的数值 `0.59719` 与 `ACESOutputMat` 的 `1.60475`（防止 shader 字符串与 JS 版跑偏）。
- `glsl.js` 的 `makeShared()` 在 Node 可调用且 `shared.uNoiseTex.value === null`、`shared.uShadowMap.value === null`；`COMMON` 字符串包含 `sampler2DShadow uShadowMap`、`texture(uShadowMap, vec3(`，且不包含 `unpackDepth`；`COMMON` 中 `uniform float uTime;` 只出现一次（用 `COMMON.split('uniform float uTime').length - 1 === 1` 断言无重复声明！同时测 `hash12(` 函数定义 `float hash12(` 只出现 1 次、`swayOffset(` 定义 `vec3 swayOffset(` 只出现 1 次）。

- [ ] **Step 2: 运行确认失败（RED）**

Run: `node --test tests/post.test.mjs`
Expected: FAIL（`post.js` 不存在或 `COMMON` 含 `unpackDepth`）。

- [ ] **Step 3: 实现 `glsl.js` 修改与 `src/scene/post.js`**

`post.js` 实现细节（严格按 spec §4.2）：
- ACES 矩阵常量从 `node_modules/three/src/renderers/shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js` 抄录精确值（`ACESInputMat` 3 个列向量：`[0.59719, 0.07600, 0.02840]`、`[0.35458, 0.90834, 0.13383]`、`[0.04823, 0.01566, 0.83777]`；`ACESOutputMat` 列向量 `[1.60475, -0.10208, -0.00327]`、`[-0.53108, 1.10813, -0.07276]`、`[-0.07367, -0.00605, 1.07602]`；`RRTAndODTFit(v)` = `saturate` 前的 `a = v*(v+0.0245786)-0.000090537`、`b = v*(0.983729*v+0.4329510)+0.238081`、`a/b`；`acesFilmicExact` 内 `color *= exposure / 0.6;`）。`linearToSrgbExact(c)`：`vec3 lo = c * 12.92; vec3 hi = 1.055 * pow(c, vec3(1.0/2.4)) - 0.055; return mix(lo, hi, step(vec3(0.0031308), c));`（`pow` 作用于 `c` 传入前已 `clamp(ldr,0.0,1.0)` 或函数内先 `c = clamp(c, vec3(0.0), vec3(1.0))` 保证 `pow` 底数非负）。
- `LightBloomPass` 在 `post.js` 内不导出（内部类），`extends Pass`（`import { Pass, FullScreenQuad } from 'three/addons/postprocessing/Pass.js';`）：
  - `this.needsSwap = false`；`this.threshold = 0.85`；
  - 内部 4 级 RT（`mip0..mip3`）与 1 个 bright 提取不需要单独 RT（首趟直接画入 `mip0`）：首趟材质采样 `tInput` 用 4 个半像素偏移点（`±texel*0.5`）读取并做 Karis 平均/或简单平均后做软阈值高通（`brightness = max(r,g,b)`，`soft = clamp(brightness - uThreshold + 0.1, 0, 0.2); soft = soft*soft/0.4; contrib = max(soft, brightness - uThreshold) / max(brightness, 1e-4)`，`color * contrib`——标准 UnrealBloom 软阈值公式）；下采样 3 趟各 4 点读取平均；上采样 3 趟用 `AdditiveBlending` 把下级模糊结果（材质 `blending: THREE.AdditiveBlending, transparent: true, depthTest: false, depthWrite: false`）叠加进上级 RT（渲染上级前**不要 clear**，直接画全屏 quad 叠加；注意 Three 的 `renderer.autoClear` 在 `Pass.render` 里若手动调用 `renderer.setRenderTarget(rt)` 后需确保不自动清屏：显式 `renderer.autoClear = false` 并在 `try/finally` 恢复 `autoClear` 和原 render target，上采样叠加以防残留旧帧数据——首趟预滤波画 `mip0` 时会覆盖全屏不透明像素（`blending: NoBlending` 覆盖），而 `mip1..mip3` 在下采样趟也用 `NoBlending` 覆盖重写，只有上采样最后一步叠进 `mip0/mip1/mip2` 前这些 RT 刚被下采样趟覆盖写过新值，因此每帧都是全新的值 + 叠加，不会累积上一帧残影！写注释说明这个顺序：先跑完所有下采样覆盖写 `mip0..mip3`，再跑 3 趟叠加 `mip3→mip2`、`mip2→mip1`、`mip1→mip0`，保证每帧结果完全由当前帧决定、无历史累积！）。
  - `setSize(width, height)` 重设 `mip0..mip3` 尺寸（`width`/`height` 为实际像素尺寸，最小钳到 `1`）；`render(renderer, writeBuffer, readBuffer)` 把 `this.bloomRT` 渲染为 `mip0` 并令 `this.bloomTexture = this.mipRTs[0].texture`（构造时直接绑定 getter 或属性引用）。
  - `dispose()` 释放内部 RT、材质、`fsQuad.dispose()`。
- `CompositePass` 在 `post.js` 内实现（`extends Pass`，`needsSwap = true`）：`this.uniforms = { tScene: {value:null}, tBloom: {value:null}, uBloomStrength: {value:0.3}, uExposure: {value:1} }`，`ShaderMaterial` 设 `toneMapped: false, depthTest: false, depthWrite: false`；`render(renderer, writeBuffer, readBuffer)` 设 `tScene.value = readBuffer.texture`、`tBloom.value = this.bloomTexture`（在 `createForestComposer` 组装时把 `compositePass.bloomTextureSource = bloomPass` 或直接每帧 `compositePass.uniforms.tBloom.value = bloomPass.bloomTexture`），`renderer.setRenderTarget(this.renderToScreen ? null : writeBuffer)`（`renderer.render` 不需要调——用 `FullScreenQuad` 画：`this.fsQuad.material = this.mat; this.fsQuad.render(renderer)`，无需清屏因为是全屏覆盖 `NoBlending`）。
- `createForestComposer`：
  ```js
  const rt = new THREE.WebGLRenderTarget(width, height, { type: THREE.HalfFloatType, samples: 0 });
  const composer = new EffectComposer(renderer, rt);
  composer.setPixelRatio(renderer.getPixelRatio());
  composer.setSize(width, height);
  const renderPass = new RenderPass(scene, camera);
  const bloomPass = new LightBloomPass();
  const compositePass = new CompositePass();
  const fxaaPass = new ShaderPass(FXAAShader);
  composer.addPass(renderPass);
  composer.addPass(bloomPass);
  composer.addPass(compositePass);
  composer.addPass(fxaaPass);
  // 初始同步一次实际尺寸给 bloom 与 fxaa
  const pr = renderer.getPixelRatio();
  bloomPass.setSize(width * pr, height * pr);
  fxaaPass.uniforms.resolution.value.set(1 / (width * pr), 1 / (height * pr));
  ```
  返回 `{ composer, bloomPass, compositePass, fxaaPass }`。
- `disposeForestComposer(bundle)`：`if (!bundle) return;` 调 `bundle.bloomPass?.dispose?.()`、`bundle.compositePass?.dispose?.()`、`bundle.composer?.dispose?.()`（`EffectComposer.dispose` 只 dispose 两个主 RT 和 copyPass，自定义 pass 内部资源由前两句释放，`fxaaPass.dispose?.()` 也一并调用；包在 `try {} catch {}` 中保证清理不抛错）。
- 注意：不需要在 `post.js` 里调用 `composer.setPixelRatio` 干扰外层——`world.js` 的 `resize()` 每次都会对 `this.composer` 调 `setPixelRatio` 和 `setSize`；在 `post.js` 中确保 `bloomPass.setSize` 能被 `composer.setSize` 自动以实际像素宽高调用（`EffectComposer.setSize` 源码 `for pass of passes: pass.setSize(effectiveWidth, effectiveHeight)`——已确认会调用，所以 `bloomPass.setSize` 和 `CompositePass`/`ShaderPass` 默认 `setSize` 即可；`ShaderPass` 的默认 `setSize` 是空函数不更新 `resolution`，所以给 `fxaaPass` 包一层或重写其 `setSize`：`const baseSet = fxaaPass.setSize.bind(fxaaPass); fxaaPass.setSize = (w, h) => { baseSet(w, h); fxaaPass.uniforms.resolution.value.set(1 / w, 1 / h); };`——这样无论 `composer.setSize` 还是外层手动调用都会同步好 FXAA 的像素分辨率！加上这个 override，`world.js` 直接调 `composer.setSize` 就绝不会漏更 `resolution`）。

- [ ] **Step 4: 运行 Node 测试与检查（GREEN）**

Run: `npm test && npm run check`
Expected: 全绿（`post.test.mjs` 通过，`materials.js` 尚未改，`npm test` 不 import `materials.js` 所以 Node 测试不受中间态影响）。

- [ ] **Step 5: 一文件一 commit**

3 个文件分 3 个 commit：`tests/post.test.mjs`（`test:`）、`src/scene/glsl.js`（`perf: replace manual RGBA depth unpack with 4-tap hardware shadow PCF and texture-based dapple`）、`src/scene/post.js`（`feat: add lightweight bloom, exact ACES composite and FXAA post pipeline`），均附中文说明。

---

### Task 7: 全部材质与同源阴影着色器升级 `materials.js`（含 Node 材质结构测试）

**Files:**
- Modify: `src/scene/materials.js`
- Test: Create `tests/materials.test.mjs`

**Interfaces:**
- Consumes: `COMMON`, `OUTPUT`, `WIND_GLSL` from `./glsl.js`（`LEAF_DEFORM_GLSL` / `CLUSTER_DEFORM_GLSL` 在 `materials.js` 内部定义并用于主/影顶点着色器）；`THREE`。
- Produces（Task 10 `world.js` 按此读写 uniform 与材质字段）:
  - `m.sky`, `m.ground`, `m.water`, `m.trunk`, `m.leaf`, `m.cluster`, `m.falling`, `m.grass`, `m.rain`, `m.shaft`, `m.mist`, `m.motes`, `m.fireflies`, `m.shadowSolid`, `m.shadowLeaf`, `m.shadowCluster`（材质 key 集合与当前完全一致，另外确认当前 `materials.js` 末尾 `m.shaft/m.mist/m.motes/m.fireflies` 的 key 名——先读文件确认，保持原名不改！）。
  - 材质 uniform 契约：
    - `m.leaf`：`uLeaf, uAspect, uAlphaTest, uMipAlphaBoost, uTexSize, uSheen, uWet, uNormalStrength`（无 `uUvRect`；`alphaToCoverage === false`；`vertexShader` = `LEAF_VERT` 基于 `leafWorldPos`）。
    - `m.cluster`：同 `m.leaf` 字段外**另有 `uUvRect`（初值 `new THREE.Vector4(0,0,1,1)`）**；`m.shadowCluster` 也含 `uUvRect`（`Vector4`）及 `uAlphaTest, uMipAlphaBoost, uTexSize, uLeaf`。
    - `m.shadowLeaf`：`uLeaf, uAspect, uAlphaTest, uMipAlphaBoost, uTexSize`。
    - `m.shadowSolid / m.shadowLeaf / m.shadowCluster` 的 `uniforms` 均含 `...shared` 展开（测试 `m.shadowLeaf.uniforms.uTime === shared.uTime` 验证引用共享）与 `uLeaf`（solid 无 `uLeaf`）等自有 uniform；三者的 `fragmentShader` 均输出 `gl_FragColor = vec4(1.0)` 或裁切后 `vec4(1.0)`，不写 `packDepth`。
    - `m.trunk`：新增 `uBarkTex, uBarkTwigTex, uBarkTileW (0.55), uBarkTileH (1.4), uBarkNormalStr, uMossColor (THREE.Color)`，保留 `uBarkType, uBarkA, uBarkB, uBarkC, uWet`。
    - `m.ground`：新增 `uGroundDetail`；保留 `uMoss, uSoil, uPath, uLitterCol, uWet, uLitter, uRain`。
    - `m.leaf / m.cluster / m.falling` 的 `alphaToCoverage` 均为 `false`（或 `undefined`，统一显式设 `false`）。

- [ ] **Step 1: 写失败测试 `tests/materials.test.mjs`（Node 直接实例化 ShaderMaterial 检查结构，无需 WebGL/DOM）**

测试内容：
```js
import * as THREE from 'three';
import { createMaterials } from '../src/scene/materials.js';
import { makeShared, COMMON } from '../src/scene/glsl.js';
```
- `const sh = makeShared(); const m = createMaterials(sh);`（确认 `materials.js` 模块顶层没有 `document` 调用——目前只定义 GLSL 字符串和 `createMaterials` 函数，`col(hex)` 用 `new THREE.Color` 纯 JS，Node 安全）。
- `alphaToCoverage`：`[m.leaf, m.cluster, m.falling].every(x => x.alphaToCoverage === false)`。
- `uUvRect` 边界：`m.cluster.uniforms.uUvRect.value.isVector4 === true`、`m.shadowCluster.uniforms.uUvRect.value.isVector4 === true`，且 `m.leaf.uniforms.uUvRect === undefined`、`m.shadowLeaf.uniforms.uUvRect === undefined`。
- `varying` 一致性：定义辅助函数 `varyingsOf(src)` 用正则匹配 `/varying\s+\w+\s+(\w+)\s*;/g` 取名字集合：
  - `LEAF_FRAG`（即 `m.leaf.fragmentShader`）的 varyings 集合与 `m.leaf.vertexShader`、`m.cluster.vertexShader`、`m.falling.vertexShader` 的 varyings 集合**两两相等**（`assert.deepEqual([...a].sort(), [...b].sort())`，必须恰好 9 个）；
  - `m.cluster.vertexShader` 与 `m.shadowCluster.vertexShader` 包含相同的 `uUvRect.xy + uv * uUvRect.zw` 表达式；三者叶顶点着色器都不含 `aKind`（如果移除）或无妨。
- `COMMON` uniform 覆盖自检：提取 `COMMON` 与 `WIND_GLSL` 中声明的 `uniform` 名字，对每个使用 `${COMMON}` 的材质（遍历 `Object.values(m)`，凡 `vertexShader.includes('uniform float uFogDensity')` 或 `fragmentShader` 含特定 `COMMON` 标记的，通过直接检查一个已知列表 `['sky','ground','water','trunk','leaf','cluster','falling','grass','rain','shaft','mist']`），断言该材质的 `vertexShader + fragmentShader` 里用到的 `COMMON` uniform 在其 `material.uniforms` 中都存在 key（特别是 `uNoiseTex` 和 `uShadowMap` 在 `m.sky, m.ground, m.water, m.trunk, m.leaf, m.cluster, m.falling, m.grass, m.rain, m.shaft, m.mist` 的 uniforms 里全部存在）——这一条 Node 测试能在开浏览器前抓住一切漏绑 `uNoiseTex`/`uShadowMap` 的错误！
- 阴影组合与规则静态检查：`m.ground.fragmentShader` 与 `m.grass.fragmentShader` 包含 `sunVis(`，其他材质（`trunk/leaf/cluster/water/falling`）的 `fragmentShader` **不包含** `sunVis(`；`m.falling.vertexShader` 含 `vShadowRecv = 0.0`；三个阴影片元着色器不含 `packDepth`。
- 树皮与细节 uniform：`m.trunk.uniforms.uBarkTex` 与 `uBarkTwigTex` key 存在、`m.ground.uniforms.uGroundDetail` key 存在；`m.shadowLeaf.uniforms.uTime === sh.uTime`。
- 主/影顶点公式同源检查：`m.leaf.vertexShader` 与 `m.shadowLeaf.vertexShader` 都包含 `leafWorldPos(`；`m.cluster.vertexShader` 与 `m.shadowCluster.vertexShader` 都包含 `clusterWorldPos(`；`m.shadowSolid.vertexShader` 包含 `swayOffset(`。

- [ ] **Step 2: 运行确认失败（RED）**

Run: `node --test tests/materials.test.mjs`
Expected: FAIL（`alphaToCoverage` 仍为 true、`uUvRect` 不存在、`varyings` 数量不符等）。

- [ ] **Step 3: 实现 `src/scene/materials.js` 改造**

先读当前 `materials.js` 末尾（`851` 行之后未读部分）确认 `m.shaft / m.mist / m.motes / m.fireflies / shadow*` 的现有键名，原样保留。按 spec §6.2–6.5 逐项改：

1. **共享形变 GLSL 片段**（放在文件顶部 `${COMMON}` 之后复用）：
   - `WIND_GLSL` 已从 `glsl.js` 导出并内嵌于 `COMMON`；`LEAF_DEFORM_GLSL` 与 `CLUSTER_DEFORM_GLSL` **只依赖 `windStrength()`、`swayOffset()` 与 `uniform float uAspect`**（`COMMON` 里已有 `windStrength/swayOffset`；阴影顶点着色器只 include `${WIND_GLSL}` + 对应 deform 片段，并在 deform 片段顶部声明 `uniform float uAspect;`（`CLUSTER_DEFORM` 不需要 `uAspect`，因为簇卡宽高比用 `aParams.y`，所以 `CLUSTER_DEFORM_GLSL` 内不声明 `uAspect`；`LEAF_DEFORM_GLSL` 内声明 `uniform float uAspect;` 且 `LEAF_VERT` 不要在同一 shader 重复声明 `uAspect`——若 `LEAF_VERT` 拼 `${COMMON}${LEAF_DEFORM_GLSL}`，`uAspect` 只在 `LEAF_DEFORM_GLSL` 声明一次！用 Node 测试可加一条 `vertexShader.split('uniform float uAspect').length - 1 === 1` 防重复））。
   - `LEAF_DEFORM_GLSL` 声明 `attribute vec3 aCenter, aNormal, aAxis; attribute vec4 aParams, aTree;`（多行分开声明避免某些解析器问题）并提供：
     ```glsl
     vec3 leafWorldPos(vec3 localPos, out vec3 outNormal, out mat3 basis) {
       float size = aParams.x;
       float ph = aParams.y;
       float flex = aParams.w;
       vec3 n = normalize(aNormal);
       vec3 b = normalize(aAxis - n * dot(n, aAxis) + vec3(1e-5));
       vec3 t = cross(b, n);
       vec3 t1, b2, n2;
       vec3 world;
       if (flex < 0.005) {
         t1 = t; b2 = b; n2 = n;
         world = aCenter + t * (localPos.x * size) + b * (localPos.y * size * uAspect);
       } else {
         float strength = windStrength() * flex;
         float a1 = (sin(uTime * (3.3 + 2.6 * ph) + ph * 40.0) * 0.7 + sin(uTime * 9.7 + ph * 17.0) * 0.3) * strength;
         float a2 = sin(uTime * (1.9 + ph) + ph * 23.0) * 0.6 * strength;
         t1 = t * cos(a1) + n * sin(a1);
         n2 = -t * sin(a1) + n * cos(a1);
         b2 = b * cos(a2) + n2 * sin(a2); // 注意原 LEAF_VERT 是 b*cos(a2)+n1*sin(a2)，保持原公式变量名 n1 完全一致
         n2 = -b * sin(a2) + n1 * cos(a2); // 实现时按原 LEAF_VERT 逐行复制 a1/a2 旋转，勿改写向量更新顺序
         world = aCenter + t1 * (localPos.x * size) + b2 * (localPos.y * size * uAspect) + n2 * (localPos.z * size);
         world += swayOffset(aTree.xyz, aCenter.y, aTree.w);
         world += vec3(sin(uTime * 6.1 + ph * 31.0), cos(uTime * 4.7 + ph * 13.0), sin(uTime * 5.3 + ph * 7.0)) * 0.025 * strength;
       }
       basis = mat3(t1, b2, n2);
       outNormal = normalize(t1 * normal.x + b2 * normal.y + n2 * normal.z); // 注意函数参数是 localPos，法线属性名 normal 在 deform 片段需声明 attribute vec3 normal？主 Mesh 内置 attribute normal 由 Three 自动声明（ShaderMaterial 的 prefix 已声明 attribute vec3 normal），所以不要重复声明 attribute vec3 normal！若函数参数叫 localNormal 则调用处传 normal 属性更干净
       return world;
     }
     ```
     **明确防坑**：Three 的 `ShaderMaterial` 顶点前缀已自动声明 `attribute vec3 position; attribute vec3 normal; attribute vec2 uv;`，所以自定义 GLSL 片段里**绝不能再声明 `attribute vec3 normal;` / `position` / `uv`**（会重复声明报错）！把签名定为 `vec3 leafWorldPos(vec3 localPos, vec3 localNormal, out vec3 outNormal, out mat3 basis)`，调用处传 `(position, normal, vN, basis)`，`outNormal` 用 `localNormal` 计算；`position.z` 用于弯曲偏移 `localPos.z`。且注意上面草稿里 `b2`/`n2` 的顺序：**严格按现有 `LEAF_VERT` 第 84–85 行原顺序**：`vec3 n1 = -t*sin(a1) + n*cos(a1); b2 = b*cos(a2) + n1*sin(a2); n2 = -b*sin(a2) + n1*cos(a2);`（用局部变量 `n1` 不覆盖 `n`！照抄原 4 行确保零行为漂移）。`FALL_VERT` 不调用 `leafWorldPos`（它没有 `aCenter/aAxis` 等属性，是 `aSeed/aBurst`），它自己保留原公式并写 `vT/vB`。
   - `CLUSTER_DEFORM_GLSL` 同理声明自定义 attributes（`aCenter/aNormal/aAxis/aParams/aTree`），函数签名 `vec3 clusterWorldPos(vec3 localPos, vec3 localNormal, out vec3 outNormal, out mat3 basis)`：按现有 `CLUSTER_VERT` 公式计算 `a1` 簇颤动旋转得 `t1, n2`，`b2 = normalize(b + t1*sin(uTime*1.3 + ph*19.0)*0.08*windStrength())`（照抄原第 128 行），`world = aCenter + t1*(localPos.x*size) + b2*(localPos.y*size*aspect) + n2*(localPos.z*size)`（用 `size` 不是 `size*0.4`——主与影都走这个函数故一致；如需折叠弯曲幅度柔和可把 `localPos.z` 在 `clusterCardGeometry` 里定为 `0.08` 而非 `0.12`，实现时固定一处数值即可，主影共用所以永远一致），加 `swayOffset(aTree.xyz, aCenter.y, aTree.w)`，`basis = mat3(t1, b2, normalize(cross(t1, b2)))` 或 `normalize(t1*localNormal.x + b2*localNormal.y + n2*localNormal.z)` 用 `cross(t1, b2)` 归一化作面法线基准（`t1, b2` 近似正交，`cross(t1, b2)` 指向 `+n2` 侧——验证 `LEAF_VERT` 中 `t = cross(b, n)` ⇒ `t × b = ?`：前面推过 `(t,b,n)` 右手系 `t×b = n`，而 `t1 = t cos + n sin`、`b2 ≈ b`，`t1 × b2 ≈ (t×b)cos + (n×b)sin = n cos + (-t) sin`，原 `CLUSTER_VERT` `n2 = n*cos(a1) - t*sin(a1)` **正好等于 `t1 × b`！** 所以用 `normalize(cross(t1, b2))` 作主法线与 V 折几何法线变换一致且不会翻转）。

2. **阴影顶点着色器**（不含 `${COMMON}`，只拼 `${WIND_GLSL}` + 对应 deform 片段 + `vUv`）：
   - `SHADOW_SOLID_VERT`：拼 `${WIND_GLSL}`（`WIND_GLSL` 只含 wind uniforms 与 `hash12/windStrength/swayOffset`，检查 `WIND_GLSL` 内 `swayOffset` 不引用 `COMMON` 的其他 uniform——`hash12` 自含，`windStrength` 用 `uWind/uGust`，`swayOffset` 用 `uTime/uWindDir/uFlex`，完全自包含！）+ `attribute vec4 aTree;` + `vec3 wp = position + swayOffset(aTree.xyz, position.y, aTree.w); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wp, 1.0);`（主 `TRUNK_VERT` 是 `projectionMatrix * viewMatrix * vec4(wp,1)` 而模型矩阵为单位阵，写 `modelMatrix` 与单位阵等价且更通用，保持一致也可：主 `TRUNK_VERT` 改为 `projectionMatrix * viewMatrix * modelMatrix * vec4(wp,1)` 两边统一带 `modelMatrix` 最稳，阴影也是 `modelMatrix` → 任意模型变换下都一致！）。
   - `SHADOW_LEAF_VERT`：`vUv = uv; vec3 wp = leafWorldPos(position, normal, vn, bs); gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(wp, 1.0);`（主 `LEAF_VERT` 也写 `gl_Position = projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0);` 保持两边矩阵链相同）。
   - `SHADOW_CLUSTER_VERT`：同上带 `uniform vec4 uUvRect;` 与 `vUv = uUvRect.xy + uv * uUvRect.zw;`。
   - 三个主顶点着色器 `LEAF_VERT / CLUSTER_VERT / FALL_VERT` 与 `TRUNK_VERT` 的 `gl_Position` 也统一写成 `projectionMatrix * viewMatrix * modelMatrix * vec4(world, 1.0)`（`modelMatrix` 为单位阵，行为与之前一致且与阴影视锥变换完全对齐）。

3. `LEAF_VERT` / `CLUSTER_VERT` / `FALL_VERT` 写齐 9 个 varyings（`vUv, vColor, vWorld, vNormal, vT, vB, vAO, vTrans, vShadowRecv`）；`CLUSTER_VERT` 的 `vT = basis[0]; vB = basis[1];`，`LEAF_VERT` 同样从 `basis` 取 `vT = basis[0]; vB = basis[1];`，`FALL_VERT` 用原 `t, b`。不声明 `attribute float aKind`。
4. `LEAF_FRAG`、`TRUNK_VERT/FRAG`、`GROUND_VERT/FRAG`、`GRASS_VERT/FRAG`、`WATER_FRAG` 按 spec §6.3–6.5 写：
   - `TRUNK_FRAG` 的切线空间法线扰动使用 `vNormal` 与 `vBarkUv` 的标准 cotangent frame（直接内联 Three `getTangentFrame` 逻辑：`q0=dFdx(vWorld), q1=dFdy(vWorld), st0=dFdx(vBarkUv), st1=dFdy(vBarkUv)`，`det = st0.x*st1.y - st1.x*st0.y`，`invDet = 1.0 / (abs(det) < 1e-8 ? 1e-8 : det)`，`T = normalize(q0*st1.y - q1*st0.y)`，`B = normalize(-q0*st1.x + q1*st0.x)`，然后 `N = normalize(bumpN)` 其中 `n = normalize(vNormal)`，`tVec = T - n*dot(n,T)` 正交化归一化，`bVec = cross(n, tVec)` 带手性校正 `sign(dot(cross(n, T), B))`，最后 `bump = normalize(tVec * (nx * uBarkNormalStr) + bVec * (ny * uBarkNormalStr) + n)`——`nx = bt.r*2-1, ny = bt.g*2-1`，如果实测树皮沟纹凹凸视觉反相（沟看起来凸出），把 `uBarkNormalStr` 调正负号或交换 `nx/ny` 符号即可，浏览器截图会核对）。
   - 凡引用 `uNoiseTex` 的材质（所有含 `${COMMON}` 的），其 `createMaterials` 中 `uniforms` 都展开 `...shared`（检查 `sky/ground/water/trunk/leaf/cluster/falling/grass/rain/shaft/mist` 均已含 `...shared`——现有代码本来都展开了，保持不删即可）。
   - `GRASS_VERT` 使用 `attribute vec4 aParams;` 并按 spec §6.5 公式计算 `world` 与 `vNormal`，`GRASS_FRAG` 声明 `varying vec3 vNormal;` 并保持 `sunVis` / `sunShadow` / `ambOcc` 组合公式不变。
   - `createMaterials` 中 `m.leaf`、`m.cluster`、`m.falling` 去掉 `alphaToCoverage: true`（设 `alphaToCoverage: false`），新增 `uNormalStrength` 与 `uMipAlphaBoost` 初值，`m.cluster` 与 `m.shadowCluster` 加 `uUvRect: V(new THREE.Vector4(0, 0, 1, 1))`。
   - 阴影材质 `m.shadowSolid / m.shadowLeaf / m.shadowCluster` 的 `uniforms` 写成 `{ ...shared, uLeaf: V(null), ... }`（`shadowSolid` 不需 `uLeaf`），保持 `side: THREE.DoubleSide`，`fragmentShader` 用更新后的 `SHADOW_ALPHA_FRAG` 或 `SHADOW_SOLID_FRAG`。

- [ ] **Step 4: 运行测试确认通过（GREEN）**

Run: `npm test && npm run check`
Expected: `tests/materials.test.mjs` 全过（9 varyings 匹配、`uNoiseTex/uShadowMap` 在 uniforms 里、`alphaToCoverage` false、无 `sunVis` 越界使用、`uAspect` 声明次数为 1 等），其余测试也全过。

- [ ] **Step 5: 一文件一 commit**

2 个文件分 2 个 commit：`tests/materials.test.mjs`（`test: ...`）和 `src/scene/materials.js`（`feat: ...`），均中英双语。

---

### Task 8: 硬件 PCF 阴影目标与常驻全亮回退目标 `shadows.js`

**Files:**
- Modify: `src/scene/shadows.js`
- Test: `tests/shadows.test.mjs`

**Interfaces:**
- Consumes: `three`。
- Produces:
  - 常量：`SHADOW_MAP_SIZE = 2048`（不变）、`SHADOW_RADIUS = 34`、`SHADOW_CENTER = [0, 4, 0]`；`GROUND_SHADOW_SIZE`、`GROUND_SHADOW_RADIUS`、`WHITE_SHADOW` 保持不变（`uGroundShadow` 中低画质仍用）。
  - 保留 `PACK_DEPTH_GLSL` / `UNPACK_DEPTH_GLSL` / `WHITE_RGBA` 导出暂不删（Task 10 清理 `world.js` 引用后可留着不碍事，或本任务不删以免 Task 7 之前引用断——Task 7 已移除 `materials.js` 对 `PACK_DEPTH_GLSL` 的 import，`world.js` 还在 import `WHITE_RGBA` 直到 Task 10，所以**本任务必须保留 `WHITE_RGBA` 导出**，`PACK_DEPTH_GLSL`/`UNPACK_DEPTH_GLSL` 可留可删，保留最稳）。
  - `createShadowTarget(size = SHADOW_MAP_SIZE)` → `WebGLRenderTarget`（带已配置 `depthTexture`）。
  - `createShadowFallbackTarget(renderer)` → `WebGLRenderTarget`（4×4，`depthTexture` 同样配置，已用 `renderer.clear` 清到 depth = 1.0 并恢复渲染器状态）。
  - `disposeShadowTarget(rt)` → `void`（null 安全，先 `rt.depthTexture?.dispose()` 再 `rt.dispose()`，不抛异常）。

- [ ] **Step 1: 写失败测试（Node 测常量、`makeShadowMatrix` 默认参数与 `disposeShadowTarget` mock 调用）**

`tests/shadows.test.mjs` 新增/修改：
- `import { SHADOW_RADIUS, SHADOW_CENTER, disposeShadowTarget, createShadowTarget } from '../src/scene/shadows.js';`（`createShadowTarget` 构造 `WebGLRenderTarget` 与 `DepthTexture` 是纯 JS 对象创建，**不触碰 WebGL 上下文**，Node 可以直接调用验证属性！）：
  - `SHADOW_RADIUS === 34`、`Array.from(SHADOW_CENTER)` deepEqual `[0, 4, 0]`；
  - `const rt = createShadowTarget(64);`：`rt.width === 64 && rt.height === 64`；`rt.depthTexture` 存在且 `rt.depthTexture.isDepthTexture === true`；`rt.depthTexture.compareFunction === THREE.LessEqualCompare`；`rt.depthTexture.minFilter === THREE.LinearFilter && rt.depthTexture.magFilter === THREE.LinearFilter`；`rt.samples` 为 `0` 或 `undefined`（非 MSAA）；`rt.dispose()` 可安全调用；
  - `disposeShadowTarget` 用 mock 对象测试调用顺序与 null 安全：`disposeShadowTarget(null)` 不抛错；`const calls = []; disposeShadowTarget({ depthTexture: { dispose: () => calls.push('dt') }, dispose: () => calls.push('rt') })` → `assert.deepEqual(calls, ['dt', 'rt'])`；即使 `depthTexture.dispose` 抛异常（可选包 try/catch 保 `rt.dispose` 仍执行——测试传一个 `depthTexture.dispose` 抛错的 mock，断言 `rt.dispose` 仍被调用且不向外抛出，提高清理健壮性）。

- [ ] **Step 2: 运行确认失败（RED）**

Run: `node --test tests/shadows.test.mjs`
Expected: FAIL（`SHADOW_RADIUS` 为 46、`createShadowTarget` 尚无 `depthTexture`、`disposeShadowTarget` 未导出）。

- [ ] **Step 3: 实现 `src/scene/shadows.js` 修改**

- 抽内部辅助 `makeDepthTexture(size)`：`const dt = new THREE.DepthTexture(size, size, THREE.UnsignedIntType); dt.format = THREE.DepthFormat; dt.compareFunction = THREE.LessEqualCompare; dt.minFilter = THREE.LinearFilter; dt.magFilter = THREE.LinearFilter; dt.generateMipmaps = false; return dt;`（`DepthTexture` 构造参数已含 type `UnsignedIntType`，确认 `THREE.DepthFormat` 默认即正确）。
- `createShadowTarget`：`new THREE.WebGLRenderTarget(size, size, { type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, generateMipmaps: false, depthBuffer: true, stencilBuffer: false, samples: 0 })`，设 `rt.texture.colorSpace = THREE.NoColorSpace`，`rt.depthTexture = makeDepthTexture(size)`，返回 `rt`。
- `createShadowFallbackTarget(renderer)`：`const rt = createShadowTarget(4);` 保存 `renderer` 的 render target、clearColor（`.clone()`）、clearAlpha；`try { renderer.setRenderTarget(rt); renderer.setClearColor(0xffffff, 1); renderer.clear(true, true, false); } finally { renderer.setRenderTarget(prevTarget); renderer.setClearColor(prevColor, prevAlpha); }` 返回 `rt`。
- `disposeShadowTarget(rt)`：`if (!rt) return; try { rt.depthTexture?.dispose(); } catch {} try { rt.dispose(); } catch {}`（用 `try {} catch {}` 空 catch 带简短注释——工作区规则禁裸 `except: pass` 指 Python，JS 在系统清理边界允许捕获清理异常但需注释说明“确保后续 dispose 继续执行”）。

- [ ] **Step 4: 运行测试确认通过（GREEN）**

Run: `npm test && npm run check`
Expected: 全绿（`world.js` 浏览器中间态留待 Task 10 更新）。

- [ ] **Step 5: 一文件一 commit**

`tests/shadows.test.mjs` 与 `src/scene/shadows.js` 各 1 个 commit。

---

### Task 9: 森林生成 `forest.js` 重构（骨架、LOD、喷雾叶簇、自遮蔽与落叶遮阴）

**Files:**
- Modify: `src/scene/forest.js`
- Test: `tests/forest.test.mjs`

**Interfaces:**
- Consumes: `leafspec.js` 的 `CARD_ASPECT, D0_QUAD, baseCardWidth, clusterSpec`；`tubes.js` 现有函数（`meta.culm`）；`terrain.js` 的 `groundY, creekX`；`buffers.js` 的 `mulberry32`；`util/math.js` 的 `lerp, clamp`。**禁止 import `three`**。
- Produces（Task 10 `world.js` 与 Node 测试依赖）:
  - `SPECIES`：保留 5 个 key 及原有字段（`count, minDist, clearR, creekGap, radius, flex, barkType, bark, leavesPerCluster, leafFlex, litter, litterHue, litterS?, litterL?`），**移除 `clusterAspect`**；每个 `leaf` 改为 `{ w: D0_QUAD[id].w, aspect: D0_QUAD[id].aspect, hue, sat, lit }`（hue/sat/lit 保持原值，`w/aspect` 用 `D0_QUAD`）；`leavesPerCluster` 按 spec §5.1（枫 10、桦 14、竹 10、阔叶 10、松保持原 7 或不使用）；`pine` 额外 `fallQuadW: 0.26`。
  - `crownAO(crown, x, y, z)`、`lodTier(d)` 导出保留（`lodTier` 阈值 `<16 → 0`、`<32 → 1`、否则 `2` 不变）。
  - 新增导出纯函数：
    - `pointAtArcLength(pts, arcS, s)` → `[x, y, z]`（`s` 钳在 `[0, arcS[last]]` 内线性插值）；
    - `bambooBranchBases(pts, arcS, groundYVal, H, internode = 0.55)` → `Array<{ x, y, z, s }>`（返回所有满足 `(y - groundYVal)/H ∈ [0.40, 0.97]` 的节点中心点，`s = internode * k` 为 `0.55` 的整数倍，按 `s` 升序排列）。
  - `buildForest(speciesId, q = 1, water = false, tier = 'high', sunDir = null)` → `{ trunks, leaves, clusters, litter, trees, stats }`（返回对象字段名与当前完全一致，`stats` 保留 `leaves, clusters, tubeVerts, tubeTris` 并可加 `buildMs` 由 world 计时——`buildMs` 仍由 `world.js` 测量 `buildForest` 墙钟时间）。

- [ ] **Step 1: 更新 `tests/forest.test.mjs` 写失败测试（RED）**

先读现有 `tests/forest.test.mjs` 保留有效测试并替换冲突项。完整测试清单：
1. 保留：5 树种 `high` 确定性（`center`/`cluster.center` deepEqual）、`params` 全有限（`leaves.params`, `clusters.params`）、`litter.count > 0` 且溪沟排除（`|x - creekX(z)| >= 2.4`）、`tree.crown` 存在且 `{x,y,z,r}` 有限 `r>0`、`q=0` 时 `clusters.count > 0`（不秃）、`litter.params` 的 `flex`（`params[4*i+3]`）全部为 `0`。
2. 更新 `ao` 断言：所有 `leaves` 与 `clusters` 的 `ao` 满足 `ao >= 0.15 - 1e-6 && ao <= 1`；且 5 树种 `high` 下 `ao` 最大值 `> 0.85`、最小值 `< 0.6`（自遮蔽拉开了层次）。
3. 管体与实例数量硬预算（`buildForest(id, 1, false, 'high', [0.3,0.8,-0.5])`）：
   - `trunks.count`：`pine <= 95000`、`bamboo <= 62000`、`maple <= 34000`、`birch <= 36000`、`broadleaf <= 38000`；
   - `trunks.bark.length === trunks.count * 4`，且 `bark` 全有限；
   - `clusters.count`：`maple <= 12000`、`pine <= 14000`、`bamboo <= 24000`、`birch <= 9000`、`broadleaf <= 11000`；
   - `leaves.count`：`maple <= 8000`、`pine === 0`（契约）、`bamboo <= 15000`、`birch <= 12000`、`broadleaf <= 8000`。
4. `kind` 与卡片物理叶宽：
   - 所有 `clusters.kind[i]` 只能是 `0, 1, 2, 3`；`pine` 的 `kind` 含 `2`（近景交叉卡），非 pine 不含 `2`；所有 `clusters.params[4*i+1]`（`aspect`）等于 `CARD_ASPECT[id]`。
   - 对非 pine 且含对应 `kind` 分组的树种，用 `spec = clusterSpec(id)` 的 `meanSpan` 与 `targetSpan` 计算每组平均画叶宽 `avg = mean(size_i) * spec.meanSpan`，断言比值 `avg / spec.targetSpan` 满足：
     `kind === 0` → `[0.9, 1.12]`；`kind === 1` → `[1.1, 1.4]`；`kind === 3`（若该树种 `kind=3` 数量 > 0）→ `[0.78, 1.0]`。
     （若某树种在某个分组数量极少导致均值抖动超区间，在实现里确保 `size` 抖动均值无偏——用确定性均匀分布 `(0.88 + rng()*0.28)` 均值 `1.02` 会偏 +2%，在测试区间 `[0.9,1.12]` 内没问题，但实现里最好让 `size` 基准已除均值或直接用 `(0.9 + rng()*0.2)` 使均值恰为 `1.0`！**实现规定 `emitCardsDense` 的 size 抖动改为 `size * (0.9 + rng()*0.2)`（均值恰 1.0）**，测试直接过。）
5. 竹节与侧枝标记：
   - `bambooBranchBases(pts, arcS, gy, H)` 单测：用一根已知竖直管折线（如 `pts` 从 `y = -0.5` 到 `10.5` 均匀 11 点，`arcS = [0,1,2,...,10]`，`gy = 0, H = 11`）测试返回的每个 `b` 的 `s` 满足 `Math.abs(b.s / 0.55 - Math.round(b.s / 0.55)) < 1e-9`，`b.y` 等于 `b.s - 0.5`（直线插值精确），且 `(b.y - gy)/H` 全在 `[0.40, 0.97]` 内；
   - `bamboo` `high` 返回的 `trunks.bark` 中同时存在 `culmFlag === 1` 与 `culmFlag === 0`（说明竹秆与侧枝标记不同）；非竹树种 `bark` 的 `culmFlag` 全为 `1`。
6. 卡片朝向不退化：对 5 树种 `clusters` 每个实例 `i`，取 `axis = (axis[3i..3i+2])` 与 `normal = (normal[3i..3i+2])` 归一化后点积绝对值 `< 0.92`（防 `aAxis` 与 `aNormal` 平行退化）。
7. `kind` 生成规则锁死：`level === 0` 普通卡 `kind = 3`（松 D0 针束交叉卡 `kind = 2`）、`level === 1` 一律 `kind = 0`、`level === 2` 一律 `kind = 1`。由于 `tier !== 'high'` 时 `level` 只会取 `1` 或 `2`，medium/low 生成的 `clusters.kind` 天然只含 `0/1`；加单测：`for (const id of 5树种) for (const tier of ['medium','low']) { const d = buildForest(id, 0.75, false, tier); assert.ok([...d.clusters.kind].every(k => k === 0 || k === 1)); assert.equal(d.leaves.count, 0); }`（直接满足 Task 12 E2E 对中低画质的断言）。

- [ ] **Step 2: 运行确认失败（RED）**

Run: `node --test tests/forest.test.mjs`
Expected: 多个新断言失败（预算、kind、aspect、culmFlag 等）。

- [ ] **Step 3: 实现 `src/scene/forest.js`**

按 spec §7 与 §5.1 实现，关键结构建议（方便不破坏类型契约）：

1. `Builder` 与 `tube` 包装：
   - `Builder.tube(points, r0, r1, tree, seed, flare = 0, radial = 5, culm = 1)` → `emitTube(this.tubes, points, r0, r1, { tree: [...], seed, flare, culm }, { radial, rootFlare: flare })`；
   - `tubeBezier(a, c, b, r0, r1, tree, seed, flare = 0, n = 3, radial = 5, culm = 1)`；`tubeChain(segs, rStart, rMid, rEnd, tree, seed, flare = 0, n = 3, radial = 7, culm = 1)`。
2. `trunkCurve(B, rng, tree, p, y, H, r0, r1, bend = 0.6, nSeg = 3, radial = 10)`：
   - 生成控制点 `a, m, top, c1, c2` 与之前相同，两段合成采样点 `pts`（`bezier3(a, c1, m, nSeg)` 拼接 `bezier3(m, c2, top, nSeg).slice(1)`，共 `2*nSeg + 1` 点）；
   - 调 `emitTube`（或 `B.tube`）时**直接传同一个 `pts` 数组**（`B.tube(pts, r0, r1, ...)` 但 `B.tube` 半径 profile 要 `rStart → rMid → rEnd` 非线性收细：保留 `tubeChain` 或让 `B.tube` 支持可选 `radiusAt`——简单做法：在 `trunkCurve` 里直接调 `emitTube` 用与 `tubeChain` 相同的 `profile` 逻辑，或让 `tubeChain` 内部把拼好的 `pts` 通过回调/返回值暴露：`tubeChain` 返回 `pts`，`trunkCurve` 调 `const pts = B.tubeChainRaw(...)`——**最干净：让 `Builder.tubeChain` 返回拼好的 `pts` 数组**（原返回 undefined，改为返回 `pts` 对旧调用零破坏），`trunkCurve` 用 `const pts = B.tubeChain(...)` 拿到与管体**同一数组引用**的 `pts`，再算 `arcS`（同 `emitTube` 循环）返回 `{ top, pts, arcS }`！）
   - 根外扩 `flare = 0.6` 保持（竹 `0.6` 也行，竹基部略膨大）。
3. `pointAtArcLength` 与 `bambooBranchBases`：按 Interfaces 的精确语义实现（`pointAtArcLength` 二分或线性扫描 `arcS` 找区间线性插值；`bambooBranchBases` 枚举 `k` 从 `1` 到 `Math.ceil(arcS[last]/0.55)`，算 `s = 0.55*k`，`pt = pointAtArcLength(pts, arcS, s)`，筛 `(pt[1]-groundYVal)/H ∈ [0.40, 0.97]` 并返回 `{ x:pt[0], y:pt[1], z:pt[2], s }`）。
4. LOD 辅助纯函数：在 `forest.js` 内部按距离 `d` 返回 LOD 配置：
   - `lodTier` 保留（`<16` 0、`<32` 1、否则 2），但管体 LOD 距离档位用 spec §7.1 表：主干 `radial = d<16 ? 10 : d<32 ? 6 : 5`、`nSeg = d<16 ? 3 : d<32 ? 2 : 2`（注意竹近景 `radial=10`、其他主干近景也是 `10` 与 §7.1 一致，可枫/阔叶近景主干 `radial=10` 圆顺；中景 `6`、远景 `5`）；一级主枝枫/阔叶 `radial = d<16 ? 7 : d<32 ? 5 : 4`、`n = d<32 ? 3 : 2`；竹侧枝只在 `d < 22` 画管（`radial = d<16 ? 4 : 3, n = 2, culm = 0`），`d<16` 竹侧枝约 60% 概率加 1 根外半段细分叉（`radial=3, n=2, culm=0`）。
5. 锚点与 `emitCard` / `emitLeafCluster` 改造：
   - `Builder.cluster(cx,cy,cz, nx,ny,nz, ax,ay,az, size, aspect, phase, ao, col, tree, kind)` 参数与数组布局不变（`aParams = [size, aspect, phase, ao]`，`kind` 写 `this.kind`）。**卡片法线与长轴在 `emitCard` 里计算并保证正交**：`axDir` 归一化后，若生成法线 `n` 满足 `|dot(n, axDir)| > 0.85`，把 `n` 投影到垂直 `axDir` 平面并重归一化（确保最终 `|dot| ≤ 0.86`，测试要求 `< 0.92` 稳过）；`aspect` 参数由调用方传 `CARD_ASPECT[speciesId]`（把 `speciesId` 或 `cardAspect` 存在 `Builder` 实例上：`new Builder(speciesId)`，`B.cardAspect = CARD_ASPECT[speciesId]`，`B.cardBaseW = baseCardWidth(speciesId)`，`B.cardMeanSpan` 等，方便内部函数直接用而不必层层传 `S`）。
   - `emitCard` 改为接收 `size`（已算好的米制卡宽）与 `kind`：`emitCard(B, rng, S, crown, site, size, aspect, kind, col, tree)`——`site.d` 用于 `axDir`：`axDir = norm(d[0] + (rng()-0.5)*0.4, d[1]*0.9 + (style birch/bamboo ? -0.12 : 0.22), d[2] + (rng()-0.5)*0.4)`（`emitCard` 加参数 `droopBias = 0.22` 由树种传：`maple 0.22, broadleaf 0.1, birch -0.12, bamboo -0.12, pine 0.15`）；位置直接放在 `site.x, site.y, site.z`（或沿 `d` 稍偏移一点）。
   - `emitCardsDense(B, rng, S, crown, sites, targetCount, baseSize, aspect, kind, colorFn, tree, droopBias)`：保留锚点选取和错位环逻辑，`size` 抖动改 `size * (0.9 + rng()*0.2)`（均值 1.0），保证 `kind=0/1/3` 尺寸均值比值落进测试区间。
6. CPU `siteSunOcc` 与上色：
   - 每棵树生成 `sites` 后调用 `computeSunOcc(sites, sunDirNorm, crownR)`：水平 `cell = max(0.6, crownR * 0.4)` 建 `Map<string, number[]>`（键 `gx + ',' + gz` 存 `sites` 下标）；对每个 `i` 沿太阳方向 5 步 `t = (j+0.5)*crownR*0.36`，采样点 `P + L*t`，查周围 3×3 水平格的锚点 `sites[k]`（`k !== i`），算 `sites[k]` 到**射线起点 `P` 沿 `L` 的相对位置 `V = Q - P`** 的投影 `along = V·L`，若 `along ∈ [0.2, crownR*2.2]` 且垂直距离 `sqrt(|V|² - along²) < 0.28` 则 `hits++`（用“锚点距整条射线的垂距”一次算清，比在 5 个离散点查格更快且无遗漏！每个 `site` 只遍历周围半径 `crownR*2` 内的近邻锚点（用空间桶只查邻近格一次）→ `sunOcc[i] = Math.exp(-hits * 0.09)`（`hits` 按射线穿过近邻次数累计：为控制计算量与效果稳定，直接对 `sites` 周围 3×3 或 5×5 格内的所有 `k !== i` 算一次垂距与 `along ∈ [0.15, crownR*2.5]`，每遇到一个遮挡 `hits += 1`，`sunOcc = exp(-hits*0.12)`，每 `site` 平均查几十个邻居一次算完比 5 步格查询还快！保证内膛 `hits` 多（`sunOcc` 小 `0.15–0.4`）、外缘 `hits` 少（`sunOcc ≈ 0.9–1`）——测试要求 `ao` 最大 `>0.85` 最小 `<0.6` 很容易满足，若最小值偏高把 `sunOcc` 对 `ao` 权重或衰减调强使最小 `ao` 达 `<0.55`）。返回 `sunOcc` 数组挂到 `site.sunOcc` 字段上（`sites` 是普通 JS 对象，直接赋 `s.sunOcc = ...` 最方便，`emitLeafCluster`/`emitCard` 直接读 `site.sunOcc ?? 0.7`！）。
   - 在 `emitLeafCluster` 与 `emitCard` 中：`ao = clamp(crownAO(crown, px, py, pz) * 0.55 + sunOcc * 0.45, 0.15, 1)`；`colorFn` 调用时把 `sunOcc` 传给颜色函数（`colorFn(rng, sunOcc)`），各树种颜色函数按 §7.5 的 `lerp` hue/brightness 公式生成。D0 落叶 `ao` 由 litter 自己的树下遮阴逻辑算。
7. 五树种骨架与铺叶实现要点：
   - `crownTree`（枫/阔叶共用，`o` 参数含 `style, targetKind` 等）：
     - `trunkCurve` 延伸到全高 `H`（`r0 = o.r` 范围，`rTop = r*0.2`），`B.trees.push(tree)`；
     - 一级主枝 `nb` 枫 `5 + floor(rng*3)`（5–7）、阔叶 `6 + floor(rng*3)`（6–8），`tAttach = 0.30 + 0.36*((i + 0.3 + rng*0.4)/nb)`，`F = polyAt(pts, tAttach)`，方位 `a = az0 + i*2.399963 + (rng-0.5)*0.5`，仰角随 `i/nb` 从 `el0` 升到 `el1`，枝长 `L` 按冠幅 `o.rx` 和高度位置包络；
     - 二级小枝：每条主枝 3 个位置（近景画 3 根管或 `d>=26` 画 2 根代表管，`sites` 锚点保留全部位置），三级细枝：`d < 22` 画管（`radial=3, n=2`），每条二级小枝共 `2` 或 `3` 条细枝（在 `t` 为 `[0.38, 0.64, 0.88]` 中随机抽 2 或全 3 个位置各 1 条），`twigSites` 收集细枝中末点（`tt` 取 `0.65, 1` 或只 `1` 控制 `outerSites` 总数）；
     - 划分 `outerSites`（D0 外圈细枝梢，`level===0` 时截取最多 `90` 个确定性抽样用于 D0 叶片，枫 `nLeaf = round(S.leavesPerCluster * k)` 上限约 `90*10 = 900` 叶/树 × 近景约 6–8 棵 ≈ `5.4k–7.2k` ≤ `8000` 上限；桦 `outerSites` 上限控制为 `75` 且 `nLeaf = round(14*k)`（`k = lodOf(d)*q` 近景 `1.15` → `16` 叶/簇 × 75 × 近景桦棵数（`d<16` 仅 8 棵！8 × 75 × 16 = 9600` ≤ `12000` 上限——完美，直接受控！枫 `d<16` 只有 5 棵！`5 × 90 × 12 = 5400` 远低于 8000；阔叶 `d<16` 6 棵 → 约 5000 ≤ 8000。因为 `d<16` 树很少，D0 单片叶预算自然达标，甚至可以把 `outerSites` 上限放宽到枫 `110`、桦 `110`（`8×110×16 = 14,080` 超了 → 桦 `outerSites` 上限设 `85` 得 `8×85×15 ≈ 10,200` ≤ 12000，很安全）。））；
     - `kind` 与尺寸统一映射：`level === 1` 卡 `kind = 0`、`size = baseCardW * 1.0`；`level === 2` 卡 `kind = 1`、`size = baseCardW * 1.25`；`level === 0` 树（仅 high）的填充卡 `kind = 3`、`size = baseCardW * 0.85`（松 `level === 0` 交叉卡 `kind = 2`），`size` 抖动一律 `* (0.9 + rng()*0.2)` 使均值恰为 `1.0`。
   - 卡片预算：D0 树内层 `kind=3`、`size = baseCardW * 0.85`（`o.cardBudget` 枫 `280` 起调、阔叶 `260` 起调）；D1 `kind=0`、`size = baseCardW * 1.0`、`count = o.cardBudget`（枫 D1 约 `360`、阔叶 `330`）；D2 `kind=1`、`size = baseCardW * 1.25`、`count = o.cardBudget * 0.7`（再乘 `k = lodOf(d)*q` 缩放保持远近细节层级，注意测试 `kind` 的 `size` 均值不受 `k` 影响因为 `k` 只影响 count 不影响 size！）。`d` 影响 `level` 进而影响 `kind`，同一 `kind` 下所有实例的 `size` 都是 `baseCardW * 固定 sizeMul * (0.9+0.2rng)`，与 `d/q` 无关 → `kind` 尺寸均值测试严格成立！
   - `birch`：
     - 主干 `trunkCurve` + 约 30% `d<24` 树加伴生次干（用 `trunkCurve` 在一个略微偏移基点 `(p.x+0.25, y, p.z+0.2)` 画稍细次干，把伴生干的顶端与枝接入同一 `tree` 或只主干挂枝——简单起见伴生干仅画管体增加多干视觉，枝叶仍挂主冠避免过度复杂，伴生干顶端挂少量锚点更佳）；
     - 一级枝 `nb = 12..16` 沿 `t ∈ [0.3, 0.94]` 错位，拱形下垂贝塞尔，LOD 按 §7.1；
     - 下垂细枝：每条一级枝 3 个节点各垂下 1 条细枝（长 `0.4–0.85m`），`d < 20` 画管（`n=2, radial=3`），`sites` 锚点挂在垂枝中下段且 `d` 用垂枝方向（`[-0.12, -0.9, 0.1]` 归一化方向数组）使卡片下垂；D0 外圈 `outerSites` 从垂枝梢选最多 `85` 个放 `nLeaf` 片 `'birch'` 互生叶，内层 `kind=3` 卡 `size = baseCardW*0.85`；D1 `kind=0` 卡数约 `110*k` 左右按画面调（受 `clusters.count ≤ 9000` 约束：`birch` 总 78 棵，若 D1/D2 每棵铺 ~70–100 张则总卡片约 `78×80 ≈ 6200 ≤ 9000`！注意 `birch` 之前 `110*k*countMul` 在 `level=1` `k≈0.85` → `~95`/棵 × 约 60 棵中远树 ≈ `5700` 卡，完全在 9000 内！所以 `birch` 卡数按 `~90*k*countMul` 给就自然在预算内，且卡变小了画面刚好变细腻。枫 `cardBudget 380`：D1 树数量？`maple` bins `d<16:5, 16–32:17, ≥32:40` → D1（16–32）17 棵 × `380*0.85(k)` ≈ `380*0.85*17 ≈ 5,490` 加 D2 40 棵 × `380*0.7*0.5` ≈ `5,300` 加 D0 内层 `5×380` ≈ `1,900` → 总卡片约 `12,700` 会超 `12,000` 上限！**用 Node 实测微调**：D1 枫 `cardBudget` 初定 `280`、D2 `countMul` `0.55` → D1 约 `280*0.85*17 ≈ 4,040`、D2 约 `280*0.55*0.5*40 ≈ 3,080`、D0 内层约 `280*1.15*0.85*5 ≈ 1,370` → 总 ≈ `8,500` ≤ `12,000`！先把初值设保守并在 Node 打印实测 `clusters.count` 调到画面饱满且在预算内）。
   - `pine`：
     - 轮生枝距 `1.0 + rng*0.4`、`nb = 3..5`、枝长塔形包络，LOD 按 §7.1（近两段链 `n=3` → 7 环，中单贝塞尔 `n=3` → 4 环，远单贝塞尔 `n=2` → 3 环）；
     - 二级短侧枝 `d < 24`（每主枝 2–3 根，`radial=3, n=2`）；`sites` 挂侧枝与主枝外段；D0 `emitPineNeedles` 用 `size = baseCardW`（`kind=2` 交叉卡 `size` 也带 `0.9+0.2rng` 或直接固定尺寸加抖动，注意 `kind=2` 不在尺寸比值测试里，自由）；D1 `kind=0` `size = baseCardW`、D2 `kind=1` `size = baseCardW*1.25`；按 Node 打印 `clusters.count` 确保 `≤ 14000`（当前 12,972，尺寸变小后卡数保持 ~1.1–1.3 万即可）。
   - `bamboo`：
     - `H = 8 + rng*6`，`trunkCurve` 近 `nSeg=3, radial=10`（中 `radial=6` 远 `5`），`bend = 0.85`；`pts, arcS` 精确同源；
     - `bases = bambooBranchBases(pts, arcS, y, H)`；对每个节 `base` 按 `nb = rng()<0.55 ? 2 : 1` 生侧枝：侧枝方向角 `a`、长 `bl`，`culm = 0` 画侧枝管（仅在 `d < 22`），`sites` 推入侧枝中末点（每个侧枝 2 个 site `{ x, y, z, d, outer: s>0.9 }`，与之前一致）；
     - D0 `level === 0` 外圈 `s.outer` 放 `'bamboo'` 下垂扇叶 `nLeaf`（`S.leavesPerCluster = 10` 乘 `k`），内层放 `kind=3` 卡 `size = baseCardW*0.85`；D1 `kind=0` 卡数 `95*k`（原 105，稍调测画面）、D2 `kind=1` `size = baseCardW*1.25`、`count` 乘 `0.7`，总量确保 `≤ 24000`（当前 23,197，检查 `trunks.count ≤ 62000`）。
8. `litter` 树下遮阴：传入 `trees`（此时 `B.trees` 已含全部树）与 `sunDir` 向量，在 `litter` 里用 `cell=8m` 的投影中心网格桶加速查找附近投影树冠，计算 `occ`，按 spec §6.5 写 `ao` 和 `color`。`buildForest` 入口把 `sunDir` 解析归一化为 `[sx, sy, sz]`（兼容 `null` / 数组 / `{x,y,z}`）。

- [ ] **Step 4: 运行测试、打印实测预算并迭代参数到全绿**

Run: `npm test && npm run check` 并用一行 `node --input-type=module -e "..."` 打印五树种 `trunks.count / leaves.count / clusters.count / 各 kind 尺寸比值` 检查裕量。
Expected: 所有测试 PASS，预算均有正裕量（未贴线），把实测数量记到 `progress.md`（gitignored）。

- [ ] **Step 5: 一文件一 commit**

`tests/forest.test.mjs` 与 `src/scene/forest.js` 各 1 个 commit（先 test 后 feat，测试已 PASS 时提交符合顺序要求）。

---

### Task 10: `world.js` 全面接线与浏览器静默冒烟（15 组合编译运行 + 阴影像素存在性）

**Files:**
- Modify: `src/scene/world.js`
- Test（仅本地临时脚本，不进 git）: `/private/var/folders/nm/84gtrjw50mbgh3mmqfb64w5m0000gp/T/opencode/smoke-r2.mjs`

**Interfaces:**
- Consumes:
  - `post.js`：`createForestComposer(renderer, scene, camera, width, height)` → `{ composer, bloomPass, compositePass, fxaaPass }`；`disposeForestComposer(bundle)`。
  - `shadows.js`：`createShadowTarget(SHADOW_MAP_SIZE)`、`createShadowFallbackTarget(renderer)`、`disposeShadowTarget(rt)`；`groundShadowTexture`、`GROUND_SHADOW_SIZE`、`GROUND_SHADOW_RADIUS`、`SHADOW_MAP_SIZE`、`SHADOW_RADIUS`、`SHADOW_CENTER`、`makeShadowCamera`、`makeShadowMatrix`（不再 import `WHITE_RGBA`）。
  - `textures.js`：`leafTexture, clusterTexture, barkTexture, barkTwigTexture, groundDetailTexture, noiseTexture, TEXTURE_SIZES`。
  - `leafgeo.js`：`leafGeometryData, clusterCardGeometry`；`barkfield.js`：`barkTileHeight`；`terrain.js`：`buildGroundGeometry, groundY, creekX, WATER_LEVEL`。
- Produces（供 Task 12 E2E 与调试 HUD 使用）:
  - `world.composer`（`EffectComposer` 或 `null`）、`world.composerBundle`（bundle 或 `null`）、`world.shadowFallbackRT`（常驻 `WebGLRenderTarget`）、`world.shadowRT`（当前实时阴影 RT 或 `null`）、`world.lastApplyMs`（最近一次 `_applyScene` 同步墙钟 ms 数）、`world.preheatState`（可选状态对象 `{ scheduled: false, running: false }` 或布尔字段 `_preheatScheduled`）。

- [ ] **Step 1: 修改 `world.js` 的静态构建与辅助几何函数**

- 顶部 import 更新：去掉 `UnrealBloomPass`、`OutputPass`、`WHITE_RGBA`，加入上述新模块导入。
- `quad()` 加 `g.setAttribute('normal', new THREE.Float32BufferAttribute([0,0,1, 0,0,1, 0,0,1, 0,0,1], 3));`。
- 新增内部辅助 `clusterCardBufferGeometry()`（仿 `leafGeometry()`）：把 `clusterCardGeometry()` 的 `position/normal/uv/index` 装进 `THREE.InstancedBufferGeometry`。
- 地面：`_buildStatic` 中删掉 `PlaneGeometry(240,240,200,200)` 循环，改：
  `const gd = buildGroundGeometry(); const gg = new THREE.BufferGeometry(); gg.setAttribute('position', new THREE.BufferAttribute(gd.position,3)); gg.setAttribute('normal', new THREE.BufferAttribute(gd.normal,3)); gg.setAttribute('uv', new THREE.BufferAttribute(gd.uv,2)); gg.setIndex(new THREE.BufferAttribute(gd.index,1));`。
- 草：`_buildStatic` 的 `blade` 几何改 5 顶点 3 三角形（`position` 数组 `[-0.5,0,0, 0.5,0,0, -0.35,0.45,0, 0.35,0.45,0, 0,1,0]`，`index = [0,1,2, 1,3,2, 2,3,4]`），`gpr = new Float32Array(GN*4)`；生成循环改为丛生（`tussocks` 最多 `4200` 个中心，外层遍历草丛直到 `gi >= GN` 或草丛耗尽，每丛 `6 + Math.floor(rng()*3)` 根，根位置微偏移、方向角为相对丛心方向 `Math.atan2(dz, dx) + (rng()-0.5)*0.7`、`leanAmount = 0.25 + rng()*0.5`、`heightMul = 0.55 + rng()*0.65`、`phase` 随机，`gpr` 按 4 分量写入）；`instAttr(blade, 'aParams', gpr, 4)`。
- 构造器顺序：
  - `this.shared = makeShared();` 之后创建 `this.shadowFallbackRT = createShadowFallbackTarget(renderer)`（需 `renderer` 已建好——是的 `renderer` 在 89 行创建，`makeShared` 在 99 行），设 `this.shared.uShadowMap.value = this.shadowFallbackRT.depthTexture;`；`this.shared.uNoiseTex.value = noiseTexture();`；
  - `this.mats = createMaterials(this.shared);` 之后设 `this.mats.ground.uniforms.uGroundDetail.value = groundDetailTexture(1024);`（一次性共享纹理；`barkTexture` 等按树种懒加载缓存）；
  - 字段初始化加 `this.composerBundle = null; this.lastApplyMs = 0; this._preheatScheduled = false;`。

- [ ] **Step 2: 修改 `_buildForest`、`_buildSunShadow` 与阴影状态**

- `_buildForest`：
  - 释放旧森林 4 个 mesh 的 geometry 逻辑不变（`litter` 的 geometry 现在是每次新建的 `quad()` 不共享，可安全 dispose；确认 `quad()` 每次返回新 geometry——是函数每次 new）。
  - `const data = buildForest(vis.species, this.q.leaf, vis.water, this.tier, this.shared.uSunDir.value);`
  - `tg` 的 `aBark` 改 `new THREE.BufferAttribute(data.trunks.bark, 4)`。
  - `cg` 改用 `clusterCardBufferGeometry()`（不再用 `quad()`），照旧 `attachLeafInstances` 并 `instAttr(cg, 'aKind', data.clusters.kind, 1)`。
  - `litG` 改用 `quad()`（带 normal，4 顶点 2 三角形），`attachLeafInstances(litG, data.litter)`。
- `_buildSunShadow`：
  - 开头 `sh.uShadowMap.value = this.shadowFallbackRT.depthTexture;`；然后 `const oldRT = this.shadowRT; this.shadowRT = null; disposeShadowTarget(oldRT);`。
  - 非 high 或 `!q.shadows` 直接 return。
  - `try/catch/finally` 结构保留并沿用 `checkFramebufferStatus`；成功 `ok` 分支末尾改为：
    `sh.uShadowMap.value = rt.depthTexture;`（不是 `rt.texture`）+ 设置 `uShadowMatrix`/`uShadowTexel` + `this.shadowRT = rt`；失败分支 `disposeShadowTarget(rt); this.shadowRT = null; sh.uShadowMap.value = this.shadowFallbackRT.depthTexture;`。
  - 投射者 `casters` 仍只含 `[f.trunks, M.shadowSolid]`、`[f.leaves, M.shadowLeaf]`、`[f.clusters, M.shadowCluster]`（不含 `litter`），临时 Mesh 只共享 `geometry` 绝不 dispose 它们，`ss.clear()` 安全清理。
- `_applyShadowState()` 原逻辑与数值完全不动。

- [ ] **Step 3: 修改 `_applyScene` 纹理/uniform 同步、`lastApplyMs` 与 `resize`/`update` 的 composer 生命周期**

- `_applyScene(sc)` 第一行记录 `const _t0 = performance.now();` 并重置 `this._composerFailed = false;`（允许后续切场景在上下文恢复后重试 composer 创建，失败仍由 try/catch 安全回退直渲），在函数末尾（`_applyShadowState()` 和 `this._scheduleTexturePreheat()` 之后）设 `this.lastApplyMs = performance.now() - _t0;`。
- 树皮 uniform 设置：
  - `const bark = barkTexture(vis.species, size); const twigBark = barkTwigTexture(vis.species, size);`
  - `t.uBarkTex.value = bark; t.uBarkTwigTex.value = twigBark; t.uBarkTileW.value = 0.55; t.uBarkTileH.value = barkTileHeight(vis.species); t.uBarkNormalStr.value = { bamboo: 0.55, pine: 1.0, maple: 0.85, birch: 0.45, broadleaf: 0.85 }[vis.species] ?? 0.8; t.uMossColor.value.set(vis.ground.moss);`（竹侧枝也用 `barkTexture('bamboo')`? `uBarkNormalStr` 对竹侧枝同用 0.55 合适）。
- 叶片与阴影裁切 uniform 同源：
  - `const alphaTest = 0.4;`（叶和卡统一初值 `0.38`–`0.4`，叶 `0.36`、卡 `0.4` 也行——为简单可预测，设 `leafAlpha = 0.36`、`clusterAlpha = 0.38`，`mipBoost = vis.species === 'pine' ? 0.16 : 0.12`）：
    - `M.leaf` 设 `uLeaf = tex, uAspect = S.leaf.aspect, uTexSize = size, uAlphaTest = leafAlpha, uMipAlphaBoost = mipBoost`；
    - `M.cluster` 设 `uLeaf = ctex, uTexSize = size, uAlphaTest = clusterAlpha, uMipAlphaBoost = mipBoost`，并从 `ctex.userData.crop` 更新 `M.cluster.uniforms.uUvRect.value.set(crop[0], crop[1], crop[2], crop[3])`；
    - `M.shadowLeaf` 设 `uLeaf = tex, uAspect = S.leaf.aspect, uTexSize = size` 并直接 `M.shadowLeaf.uniforms.uAlphaTest.value = M.leaf.uniforms.uAlphaTest.value; M.shadowLeaf.uniforms.uMipAlphaBoost.value = M.leaf.uniforms.uMipAlphaBoost.value;`；
    - `M.shadowCluster` 设 `uLeaf = ctex, uTexSize = size` 且 `uAlphaTest / uMipAlphaBoost` 从 `M.cluster` 拷贝，`uUvRect` 从 `M.cluster.uniforms.uUvRect.value` 拷贝四个分量（`.copy(M.cluster.uniforms.uUvRect.value)`）。
  - `uFallSize`：`f.uFallSize.value = S.fallQuadW ?? ((S.leaf.w[0] + S.leaf.w[1]) / 2);`。
  - 曝光/泛光：`this.renderer.toneMappingExposure = vis.exposure;`；若 `this.composer` 存在，调 `this.compositePassRef.uniforms.uExposure.value = vis.exposure; this.compositePassRef.uniforms.uBloomStrength.value = vis.bloom;`（在 `_applyScene` 用安全访问 `this.composerBundle?.compositePass` 同步）。

- `resize()` 与 `update()`：
  - `resize()` 中 composer 创建分支改为：
    ```js
    if (this.q.bloom && !this.composer && !this._composerFailed) {
      try {
        const bundle = createForestComposer(this.renderer, this.scene, this.camera, w, h);
        this.composerBundle = bundle;
        this.composer = bundle.composer;
        this.composer.setPixelRatio(pr);
        this.composer.setSize(w, h);
        bundle.compositePass.uniforms.uExposure.value = this.renderer.toneMappingExposure;
        bundle.compositePass.uniforms.uBloomStrength.value = this.sceneCfg ? this.sceneCfg.visual.bloom : 0.3;
      } catch {
        this._composerFailed = true;
        if (this.composerBundle) disposeForestComposer(this.composerBundle);
        this.composerBundle = null;
        this.composer = null;
        this.q.bloom = false;
      }
    }
    ```
    若 `this.composer` 已存在，照旧 `this.composer.setPixelRatio(pr); this.composer.setSize(w, h);`（`post.js` 已 override `fxaaPass.setSize` 和 `bloomPass.setSize` 自动同步像素尺寸；在 `resize` 末尾再显式设一次 `this.composerBundle.fxaaPass.uniforms.resolution.value.set(1/(w*pr), 1/(h*pr))` 双保险）。删掉原 `this.bloom.strength = ...` 写法。
  - `update(dt, eng)` 末尾渲染分支：
    ```js
    if (this.q.bloom && this.composer) {
      this.composerBundle.compositePass.uniforms.uExposure.value = this.renderer.toneMappingExposure;
      this.composerBundle.compositePass.uniforms.uBloomStrength.value = this.sceneCfg ? this.sceneCfg.visual.bloom : 0.3;
      try {
        this.composer.render();
      } catch {
        const bundle = this.composerBundle;
        this.composer = null;
        this.composerBundle = null;
        disposeForestComposer(bundle);
        this.q.bloom = false;
        this.renderer.render(this.scene, this.camera);
      }
    } else {
      this.renderer.render(this.scene, this.camera);
    }
    ```
  - 清理 `_measure` 里或切场景中其他引用 `this.bloom` 的残留（grep `this.bloom` 确认全部替换干净，防止 `undefined.strength` 报错）。

- [ ] **Step 4: 实现 `_scheduleTexturePreheat` 空闲纹理预暖**

- 方法 `_scheduleTexturePreheat()`：
  - 若 `this._preheatScheduled || typeof window === 'undefined'` 直接 return；
  - 选一个尚未缓存的目标树种（从 `['bamboo','pine','maple','birch','broadleaf']` 中挑第一个其 `barkTexture` key 尚未在 `textures.js` 缓存里的——为避免 `textures.js` 内部 `cache` 不可见，**给 `textures.js` 增导出纯查询函数 `hasCachedTexture(family, shape, size)`**？改 `textures.js` 需额外 commit，简单替代：`textures.js` 自带缓存幂等，预暖无需知道是否缓存，直接按固定轮询序列每次取下一个树种生成并依赖缓存命中，但若已全部缓存会无限循环！更好：给 `textures.js` 加 `hasTexture(family, shape = '', size = 0)` 导出（3 行：`return cache.has(textureCacheKey(family, shape, size));`）——在本任务单独为 `textures.js` 提一个小 commit，干净明确！）。
  - 调度函数内部：设 `this._preheatScheduled = true`，用 `const scheduleIdle = window.requestIdleCallback ? (cb) => window.requestIdleCallback(cb, { timeout: 2000 }) : (cb) => setTimeout(() => cb({ timeRemaining: () => 10 }), 1200);` 触发回调；
  - 回调执行时先 `this._preheatScheduled = false;`；若 `document.hidden || this.fade > 0.05`（淡雾切场景中让路，场景稳定后下一次 `_applyScene` 会再触发，或在 `update` 里 `fade < 0.05` 且未调度时再调度一次更稳）→ 若 `!document.hidden` 重新调用 `this._scheduleTexturePreheat()` 延后并 return；若 `document.hidden` 直接 return 等下次 `_applyScene`。
  - 正常执行一个未缓存树种：找列表中第一个 `!hasTexture('bark', id, size)` 的 `id`（`size = TEXTURE_SIZES[this.tier]`，注意 `low` 512 与 `high` 1024 key 不同），若找到就调用 `leafTexture(id, size); clusterTexture(id, size); barkTexture(id, size); barkTwigTexture(id, size);` 并用 `try { for (const t of [..]) this.renderer.initTexture(t); } catch {}` 预热上传 GPU（`try/catch` 注释说明预暖上传失败不影响使用，首次绑定会再传）；然后如果还有未缓存树种就再 `this._scheduleTexturePreheat()` 排下一轮（每轮 idle 只处理 1 个树种，不卡帧）。
  - **铁律**：预暖只调 `textures.js` 生成并写模块缓存，**绝不**修改 `this.mats` 任何 uniform、不改 `sceneCfg/trees`、不改 `uTime`。

- [ ] **Step 5: 后台静默冒烟脚本测试（Shader 编译 + 15 组合规则 + 阴影像素与绑定对象）**

先在 Node 跑 `npm test && npm run check && npm run build`，成功后 `git checkout -- forest-breath.html docs/index.html`。
然后编写并运行临时 `smoke-r2.mjs`（遵守 Global Constraints：单进程、`headless: true`、Metal 断言、`try/finally` 关闭浏览器、`browser.close` 后确认零残留进程）：
1. 开 1 个 context（`1280×720, deviceScaleFactor: 2`）1 个 page，`?scene=maple`（不带 `q`，测自动画质路径不报错）等 2s，收集所有 `console` error/warning 与 `pageerror`（favicon 404 此刻还没加 `<link rel="icon">`，允许出现 `/favicon.ico` 404 字符串，其他 error/warning 一律视为失败；WebGL `INVALID_OPERATION` 一个都不允许）。
2. 遍历 5 景 × 3 画质（共 15 组）：在页内调用 `w.setScene(sceneObj, {instant: true})` 后强制设档位（或直接 `w.level = tier; w.tier = tier; w.q = {...QUALITY[tier]}; w._applyScene(sceneObj); w.q.bloom = tier !== 'low' ? w.q.bloom : false; w._applyShadowState(); w.resize();` 确保材质编译与 composer 重建路径都跑到，渲染 3 帧 `w.update(1/60, null)` 让 shader 编译发生），断言：
   - `renderer.info.programs.every(p => p.runnable !== false)`；
   - 阴影 uniform 规则与 `leaves` 可见性、`leaves.count` LOD 规则符合 §2.3；
   - `w.shared.uShadowMap.value?.isDepthTexture === true` 且 `w.shared.uShadowMap.value.compareFunction === THREE.LessEqualCompare`（在浏览器里通过对象属性检查 `uShadowMap.value.compareFunction === 204`? 别写死数字！在页内从 `w.mats.shadowSolid` 或其他途径拿常量不方便——直接检查 `w.shared.uShadowMap.value.compareFunction != null && w.shared.uShadowMap.value.isDepthTexture === true`，并在 high 且实时阴影开启时断言 `w.shared.uShadowMap.value === w.shadowRT.depthTexture`，非实时阴影时断言 `=== w.shadowFallbackRT.depthTexture`）。
3. 在 `maple high` 固定机位检查真实阴影像素：先测 `uShadowAmount = 0.85`（当前值）渲染后用 `readPixels` 读画面下半部一块区域（如 `x ∈ [200,1080], y ∈ [40,260]` GL 坐标靠下为地面区域）计算像素亮度分布与暗像素比例；再把 `w.shared.uShadowAmount.value = 0` 渲染读同一区域，比较平均亮度上升、暗像素比例下降；恢复 `0.85`。记录地面亮度直方图数据存结果 JSON。
4. 检查 `buildMs` 和 `lastApplyMs` 记录值（第一次暖缓存检查：同一景 `_applyScene` 连续两次，第二次 `lastApplyMs ≤ 300` 的实测数据先打印出来供 Task 12 正式验收）。
5. 打印所有结果并 `assert` 零非 favicon 报错/警告。

若发现 GLSL 编译错误或 WebGL 警告：用控制台报错定位到具体材质/行号，在本任务修复（哪个文件出错就修哪个文件并单独提该文件 commit），直到冒烟全绿。

- [ ] **Step 6: 一文件一 commit**

本任务改动的跟踪文件每个独立 commit：`src/scene/textures.js`（`feat: expose hasTexture helper for cache prewarming`）与 `src/scene/world.js`（`feat: wire Retina post pipeline, depth-texture shadows, detailed ground and forest geometry`）分开单独提交（若 `materials.js` 因冒烟小修也单独 1 个 commit）。提交前确认 `git status --short` 只剩无残留改动。

---

### Task 11: favicon 消除 404 与 `?fps=1` 实时帧率角标

**Files:**
- Modify: `index.html`
- Modify: `src/main.js`
- Test（仅本地临时脚本）: 在 `/private/var/folders/nm/84gtrjw50mbgh3mmqfb64w5m0000gp/T/opencode/test-hud.mjs`

**Interfaces:**
- Consumes: `src/main.js` 顶部现有 `params`（URLSearchParams 实例，先读前 45 行确认确切变量名）、`world` 实例与 `frame(now)` 主循环（211–227 行附近）。
- Produces: URL 带 `fps=1` 时 DOM 中出现 `#fps-hud` 元素，每 500ms 显示当前帧率、`world.tier`、实际 `pixelRatio` 与物理像素尺寸；`?fps=1` 不影响 `qParam` 和 `autoQuality`。

- [ ] **Step 1: 修改 `index.html` 加空 favicon**

在 `<head>` 内 `<meta charset>` 后加一行 `<link rel="icon" href="data:,">`。

- [ ] **Step 2: 修改 `src/main.js` 实现 `?fps=1` HUD**

- 在现有 URL 参数解析附近加 `const showFpsHud = params.get('fps') === '1';`（若 `params` 变量名不同用现有那个）；确认 `world = new World(..., { quality, reducedMotion, autoQuality: !qParam })` 一行完全不变。
- 在 `world` 创建成功后（`try { world = ... } catch {...}` 之后或 `if (world)` 初始化段落）：
  - `let hudEl = null; let hudFrames = 0;`
  - 若 `showFpsHud`：创建 `hudEl = document.createElement('div')`，`hudEl.id = 'fps-hud'`，按 spec §8 内联样式（fixed 左上、z-index 9999、pointer-events none），`document.body.appendChild(hudEl)`；并 `setInterval(() => { ... }, 500)` 中计算：维护 `hudLastTime` 与 `hudLastFrames`，`const now = performance.now(); const dt = (now - hudLastTime)/1000; const fps = dt > 0 ? (hudFrames - hudLastFrames)/dt : 0; hudLastTime = now; hudLastFrames = hudFrames;` 写入 `hudEl.textContent`（模板 `` `${fps.toFixed(0)} fps · ${world.tier} · PR ${world.renderer.getPixelRatio().toFixed(2)} · ${world.renderer.domElement.width}×${world.renderer.domElement.height}` ``）。
  - 在主 `frame(now)` 函数体最开头（`requestAnimationFrame(frame);` 之后）加一行 `if (showFpsHud) hudFrames++;`（无参数开销为零；`hudFrames` 声明提升到 `let` 模块级并在未开启 HUD 时恒 0 或不自增均可）。

- [ ] **Step 3: 后台静默验证 HUD 行为**

写临时 `test-hud.mjs`（单 headless Metal 进程、`try/finally` 关浏览器）：
- 同 1 个 page 依次测：
  1. `http://127.0.0.1:5197/?scene=maple&fps=1`：等 1.5s → `#fps-hud` 存在，文本匹配 `/\d+ fps · \w+ · PR \d\.\d\d · \d+×\d+/`；断言 `window.__forest.world.autoQuality === true`（关键：不受 URL 参数影响）与 `autoQuality` 未被关掉；响应状态码全部非 404（favicon 已不再 404）。
  2. `http://127.0.0.1:5197/?scene=maple&fps=1&q=high`：断言 `autoQuality === false`（证明 `?q=` 原有行为未变），HUD 文本含 `PR 2.00`（在 `deviceScaleFactor: 2` 下）。
  3. `http://127.0.0.1:5197/?scene=maple`（无 `fps`）：断言 `document.getElementById('fps-hud') === null`。
  4. 全程收集 console error/warning（应为 **0 条**）与所有 HTTP 4xx 响应（应为 **空数组**）。
Expected: 脚本退出码 0 打印 `HUD PASS`，`npm run check && npm test` 通过。

- [ ] **Step 4: 一文件一 commit**

`index.html` 与 `src/main.js` 分 2 个 commit（`chore: add inline empty favicon to eliminate 404 console noise` 与 `feat: add optional fps HUD via fps query param without affecting auto quality`，各附中文行）。

---

### Task 12: 全量后台 E2E、Retina 性能与视觉达标迭代、独立审查与收尾验证

**Files:**
- Modify（按需迭代调优，每个文件单独 commit）: `src/scene/forest.js`、`src/scene/textures.js`、`src/scene/materials.js`、`src/scene/glsl.js`、`src/scene/post.js`、`src/scene/world.js`、`src/config/scenes.js`（如需微调雾/曝光等 visual 参数）
- Test（临时脚本，不进 git）: `/private/var/folders/nm/84gtrjw50mbgh3mmqfb64w5m0000gp/T/opencode/e2e-r2.mjs`、`perf-r2.mjs`
- Create（本地 gitignored 产物）: `shots/round2-after/*.png` 与 `.superpowers/sdd/2026-12-27-tree-lighting-upgrade/progress.md` 记录

**Interfaces:**
- Consumes: Tasks 1–11 完成的全部功能；`shots/round2-before/` 基线。
- Produces: 全绿测试/检查/构建、五景 2560×1440 GPU 中位 ≤11.5ms 报告、全部 E2E 通过证据、前后对比与特写 PNG、独立审查通过、干净的分支提交历史（一文件一 commit）。

- [ ] **Step 1: 全量静态与单元检查**

Run: `npm test && npm run check && npm run build && git checkout -- forest-breath.html docs/index.html && git status --short`
Expected: 测试与检查全过、构建成功、还原产物后 `git status --short` 为空。

- [ ] **Step 2: 编写并运行后台 E2E 脚本 `e2e-r2.mjs`（覆盖 spec §10.4 全部条目）**

在单个后台 headless Metal Chrome 进程内顺序执行（每段开新 context 时用完关闭，同时最多 1–2 个 page 且不并行渲染测量；脚本全程 `try/finally { await browser.close(); }`）：
1. **15 组场景×画质矩阵**：核对 `uShadowOn/uGroundShadowAmt/uDappleAmt` 组合规则（§2.3）、`medium/low` 的 `leaves=0` 且 `kind=2` 交叉卡数为 0（medium/low 松也无交叉卡——确认 medium/low `clusters` 中 `kind` 只有 `0` 和 `1`，没有 `2` 和 `3`！D0 内层卡 `kind=3` 只出现在 `high` 的 `level===0` 树——核对 `forest.js` 实现是否如此：`level = tier === 'high' ? lodTier(d) : d < 32 ? 1 : 2`，medium/low `level` 只会是 `1` 或 `2`，所以 `kind` 确实只产生 `0` 或 `1`！把这个断言写进 E2E：`medium/low` 时 `clusters.kind` 无 `2` 和 `3`、`leaves.count === 0`）。同时核对 `uShadowMap.value.isDepthTexture === true` 且 `compareFunction != null`；非实时阴影时 `uShadowMap.value === world.shadowFallbackRT.depthTexture`。
2. **真实阴影像素存在性与回退**（Task 10 的加强版）：
   - `maple high` 固定机位下扫地面区域像素，统计实时阴影开启（`uShadowAmount=0.85`）与设为 `0` 两种状态的地面亮度分布，断言阴影开启时暗像素比例落在 `8%–65%` 且比 `uShadowAmount=0` 时显著更多；测试后恢复 uniform。
   - 模拟 `renderer.render` 抛异常一次后调 `_applyScene`：不外抛异常、`shadowRT === null`、`uShadowOn=0`、`uGroundShadowAmt=1`、`uDappleAmt=1`、`uShadowMap.value === shadowFallbackRT.depthTexture`，恢复 `renderer.render` 后再切场景实时阴影恢复且 `uShadowMap.value === shadowRT.depthTexture`。
   - 模拟 `gl.checkFramebufferStatus` 返回 `0`：同样回退成功、`uShadowMap.value === shadowFallbackRT.depthTexture`、无纹理泄漏，恢复后正常重建。
3. **composer 重建与降级亮度 uniform 同步（Review Focus #2）**：
   - 设置 `w.renderer.toneMappingExposure = 1.17`，手动 `w.composer.dispose(); w.composer = null; w.composerBundle = null;`（先用 `disposeForestComposer` 或仅置空触发 `resize` 重建，页内直接 `w.composer = null` 让 `w.resize()` 走重建分支）后调 `w.resize()`，断言新 `w.composerBundle.compositePass.uniforms.uExposure.value` 等于 `w.renderer.toneMappingExposure`（`1.17`）且 `uBloomStrength` 等于 `w.sceneCfg.visual.bloom`。
   - 模拟 `autoQuality` 降级（设 `w.autoQuality = true; w.time = 10;` 触发 `_measure` 低帧率条件或直接调 `_measure` 多次喂大 `dt`），断言降级后 `q.shadows === false`、`uShadowOn === 0`、回退 `uGroundShadowAmt=1`，且画面继续正常渲染无报错。
4. **程序与 NaN / 资源泄漏检查（Review Focus #3、#5）**：
   - 连续切场景 30 次（循环 5 景 × 6 轮 `instant` 切），记录第 5 次与第 30 次后的 `renderer.info.memory.geometries` 和 `textures`，断言两者完全相等（纹理缓存命中后零增长；若 `textures` 仍有增加，检查 `depthTexture` 是否释放并修复后重测）；
   - 切完后 `renderer.info.programs.every(p => p.runnable !== false)`；各场景森林 Mesh 的 `geometry` 可正常渲染、实例数等于 `counts`；
   - 暂停/继续测试（Review Focus #4）：点击开始 → 暂停 → 记录 `world.time` 等 1s 后再读确认基本冻结 → 继续恢复走动；预暖触发期间 `sceneCfg` 与 `trees` 引用不变。
5. **交互回归**：真实点击 `#btn-start` 启动音频、点场景按钮薄雾切场景、暂停/继续、点击树冠（`onTap` / 鼠标点击画面中心附近触发 `leafBurst` 44 片激活）、隐藏/显示 UI 按钮、`reduced-motion`。
6. **移动端触摸上下文**：新建 `browser.newContext({ viewport:{width:390,height:844}, hasTouch:true, isMobile:true, deviceScaleFactor:2 })`（用完全独立的这个 context，测完 `ctx.close()`）打开 `?scene=birch`（默认无 `q`）→ 断言 `tier === 'medium'`、`leaves.count === 0`、`uShadowOn === 0`、无横向溢出（`document.documentElement.scrollWidth <= window.innerWidth + 1`）、UI 按钮在视口内。
7. **控制台与网络清洁**：全程（除临时模拟 FBO 抛异常测试内部捕获的异常外）断言 `pageerror` 数组为空、`console` 的 `error` 和 `warning` 数组为空、HTTP 状态 `>= 400` 的响应数为 `0`（含 favicon 不再 404）。

- [ ] **Step 3: 编写并运行 Retina 性能验收脚本 `perf-r2.mjs`**

在后台静默 headless Metal Chrome（单进程、一次只开 1 个 page）执行：
1. 对 5 景 `?scene=<id>&q=high`（固定 high 档并断言 `w.q.pixelRatio === 2`、`drawingBuffer === [2560,1440]`）测 GPU 稳态帧耗时（同 Task 1 基线方法：固定机位后把 `w.update` 临时换成空函数避免主循环重复渲染，自己递增 `w.time` 同步 `uTime` 渲染 + `readPixels` 排空，6 组 × 12 帧取中位数）。
2. 同时测：每景 `buildMs`、暖缓存 `_applyScene`（`w._applyScene(w.sceneCfg)` 连续第 2 次墙钟 `lastApplyMs`）、以及首次冷 `_applyScene` 耗时（新开 page 第一次进入该景时记录 `w.lastApplyMs`，由于预暖可能在后台已预生成部分纹理，如实记录冷/暖数值；预暖触发本身做一次稳定性测试：在场景稳定后等预暖跑完所有树种缓存再测暖切换）。
3. **门槛判定**：五景 `2560×1440` GPU 6 组中位耗时全部 **`≤ 11.5ms`**；`buildMs ≤ 300ms`；暖 `lastApplyMs ≤ 300ms`；冷 `lastApplyMs ≤ 350ms`。
4. **若不达标的后台迭代优化闭环（不找用户要浏览器）**：若某景超过 11.5ms，在同一后台进程做消融对比（临时关 `clusters`、关 `leaves`、关 `grass`、关 `sunShadow` 采样（`uShadowOn=0`）、关 `bloom`、关 `shafts/mist`、单独看 `GROUND_FRAG` 等）定位最大耗时项，针对性优化（如减少近景 D0 卡重叠、调 `LightBloomPass` mip 级数或采样数、简化 `GROUND_FRAG` 纹理采样、调整 `leafTexture/clusterTexture` `uAlphaTest` 减少半透明像素无效计算但防止露洞），每改一处先在 Node 跑 `npm test` 保证预算与契约不破，再在后台重测 GPU 耗时与截图，直到五景全部稳定 ≤11.5ms（并把每次参数定值和最终 GPU 数据记入 `progress.md`）。
5. 穿插重测一次 `maple` 参考值检查系统负载漂移（漂移 >15% 则说明系统繁忙、休息或等系统空闲时重测并在报告中写明两轮数据，绝不挑好看的单次数值冒充中位数）。

- [ ] **Step 4: 后台生成升级后高清对比图与特写图并逐张自检**

编写截图脚本（后台 headless Metal，单进程，`shots/round2-after/`）：
1. **同机位全景对比**：5 景 `high` 在 `2560×1440` 下用与 Task 1 完全相同的相机参数（`yaw=0, pitch=0.03, reducedMotion=true`、隐藏 `#intro` 和 `#ui`）输出 `<id>-high-2560.png`。
2. **近景特写**：5 景各输出 1–2 张对准最近 `HEROES` 树（`[-5.6,-7.6]`、`[6.6,-10.8]` 等）的特写：在页内计算从相机 `(0, eyeY, 0)` 看向目标树冠/中干/枝梢簇的 yaw 与 pitch（`yaw = atan2(-(tx - cx), -(tz - cz))`？按 `PerspectiveCamera` `rotation.order='YXZ'` 默认朝 `-z` 看：朝目标方向 `(dx, dz)` 时 `yaw = Math.atan2(-dx, -dz)`、`pitch = Math.atan2(dy, Math.hypot(dx,dz))`，设置 `w.yaw = w.yawT = yaw; w.pitch = w.pitchT = pitch; w.reducedMotion = true` 并调 `w.update(0.016, null)` 使相机旋转生效），分别拍“枝叶特写（看叶形/针束/喷雾/叶脉）”与“树干树皮特写（pitch 略低对准 3–8m 处近景主干，看皮孔/裂片/竹节与侧枝对齐）”，`1280×720` 或 `2560×1440` 落盘。
3. **中档检查**：5 景 `medium`（强制 `tier='medium'`）同机位截图，确认不秃、无实时阴影、烘焙树影和 dapple 正常。
4. **移动端实拍**：移动触摸 context 拍 1 张 `shots/round2-after/mobile-bamboo-medium.png`。
5. 用 `read` 工具**逐张查看**全部全景与特写 PNG（和 `shots/round2-before/` 一一对照），按以下清单苛刻自检：
   - 枫/桦/竹/阔叶卡上是否还能看出“一张大纸片上印几片大叶”？桦是否还像棉球？松针是否还像成串小铲子？
   - 叶宽在 D0 与 D1 间是否协调，树冠是否饱满不秃、内层不过度透亮穿帮看到空树干？
   - 竹节是否清晰且侧枝长在节附近、侧枝上有没有错误的粗竹节环？树皮是否有清晰裂片/沟纹/皮孔，近看有没有明显多边形棱柱？
   - 地面是否有苔藓/落叶/碎石细节而非纯色噪声团？草是否呈自然丛状？树下落叶是否融进阴影？
   - 实时阴影方向是否正确、叶隙影子是否比之前清楚、树干底部有没有漂浮感或影子错开太远？雾是否保留原有氛围又不过度糊住中景？曝光/泛光与之前相比有没有整体偏暗或发白？
   发现任何一项明显不达标，回到相应文件精修参数或算法（一文件一 commit，`npm test` 保预算不破），重出截图再自检，直到五景都满意。

- [ ] **Step 5: 整分支独立只读代码审查**

派一个全新上下文的 `general` 子代理做只读审查（明确禁止改文件、禁止 `npm run build`、禁止打开任何浏览器、只准读代码跑 `npm test` / `npm run check`）：对照已批准 spec `docs/superpowers/specs/2026-12-28-forest-detail-retina-perf-design.md` 审查 `git diff 008ba4e...HEAD`（或本轮实现起点 merge-base）的全部改动：
- 重点核对：阴影组合与 `sampler2DShadow` 绑定合法性（Review Focus #1）、composer 生命周期与曝光同步（#2）、NaN 退化保护（#3）、预暖不污染状态（#4）、共享 geometry/缓存纹理不被误 dispose（#5）、GLSL 主/影 varying 与 uniform 匹配、`leaves/litter/clusters` 属性布局与 itemSize、一文件一 commit 历史整洁、无 `src/` 之外误改跟踪产物。
- 审查提出的 Critical / Important 与合理的 Minor 逐项修复（每个文件单独 commit），修完重跑 `npm test`、`npm run check` 和相关后台验证。

- [ ] **Step 6: 最终验证与向用户汇报真机验收入口**

Run: `npm test && npm run check && npm run build && git checkout -- forest-breath.html docs/index.html && git status --short && git log --oneline -20`
Expected: 全绿、产物已还原、`git status` 干净、提交历史每 commit 只含 1 个文件（可用 `git log --format='%h' 008ba4e..HEAD | xargs -I{} sh -c 'echo {} $(git show --pretty=format: --name-only {} | grep -c .)'` 验证每个 commit 文件数均为 `1`）。
确认 worktree dev server `http://127.0.0.1:5197` 仍在后台运行（`curl` 返回 200；若不在则后台启动）。
向用户汇报：基线 vs 升级后 `2560×1440` GPU 耗时与 `buildMs`/`lastApplyMs` 实测表、前后同机位图路径与特写图路径、E2E 与测试结论，请用户在自己日常 Chrome 打开 `http://127.0.0.1:5197/?scene=maple&fps=1` 亲验真实帧率与效果（不代用户合并 main 或开 PR）。
