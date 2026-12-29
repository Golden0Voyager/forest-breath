# 五景细节精修与 Retina 原生稳 60fps 性能重构 — 设计文档

日期：2026-12-28（经 builder-check 子代理审读后修订定稿）  
状态：待用户审批  
分支 / Worktree：`feat/forest-visual-upgrade`（`/Users/hainingyu/Code/forest_breath/.worktrees/feat-forest-visual-upgrade`），在当前 HEAD `35f6bb8` 上继续开发。原实现计划 Task 11（其余四景推广精修）并入本轮，五景一次做齐。

---

## 1. 背景、目标与基线事实

用户实看上一轮升级（Tasks 1–10）后反馈：性能还有优化空间、效果不够细致。确认的三项核心痛点：

1. **叶簇像大纸片 / 棉球**；
2. **枝干与树皮粗糙**；
3. **地面 / 落叶 / 草与整体光影糙**。

性能目标（用户选定）：**保留高画质 Retina 原生渲染分辨率（`pixelRatio = 2` 不偷降），冲稳 60fps**。范围（用户选定）：**方案 A + 五景一起精修**。

### 1.1 基线澄清（必须写入验收报告）

- 此前汇报的枫林 `~60fps` 测自 `playwright-cli` 的浏览器，其 `window.devicePixelRatio = 1`，`Math.min(devicePixelRatio, q.pixelRatio)` 将像素比钳为 `1`，实际绘制缓冲仅 `1280×720`。
- 用户真实 Retina Mac Chrome 的 `devicePixelRatio = 2`，`high` 档 `pixelRatio = 2`，绘制缓冲为 **`2560×1440`（像素数 ×4）**。
- 因此本轮**在任何 `src/` 改动之前**，先测并截图保存**当前 HEAD `35f6bb8` 在 2560×1440 下的基线**（GPU 帧耗时、`buildMs`、5 景干净机位 PNG）。所有加速比与前后对比均以这一轮同分辨率基线为准，旧 `shots/baseline/*.png`（1280×720 且为 Tasks 1–10 之前的版本）只作历史参考，不作本轮“升级前”对比图。

### 1.2 当前浪费与粗糙的根因（已核实代码）

- **后处理带宽爆炸**：`world.js` composer 自定义 RT 为 `HalfFloatType, samples: 4`（2560×1440 下仅颜色多重采样缓冲约 118MB），叶片/簇卡/飘叶 `alphaToCoverage: true`（4 样本仅 5 档覆盖 → 叶缘颗粒感），再叠加 `UnrealBloomPass`（约 12 趟半浮点模糊，从 1280×720 起步）与 `OutputPass`。
- **逐像素噪声循环**：`glsl.js` `dapple`（2 次 `fbm`）与 `GROUND_FRAG`（3 次 `fbm` + 多次 `vnoise`）、`TRUNK_FRAG`（`ring()` 每次含 `cos/sin` + 2 次 `vnoise`，单像素调用 2–6 次）在 Retina 大面积像素上极贵且视觉软糊；晴天 `uRain = 0` 时地面与水面仍每次执行 2 组 `ripple`（每组 3×3 邻格循环）。
- **阴影贵且糊**：`sunShadow()` 每像素 9 次 `texture2D` RGBA + 9 次 `unpackDepth` 点积，3×3 采样间距 `3.5` 纹素欠采样呈重影；`SHADOW_RADIUS = 46` 在 2048 图下纹素 `4.5cm`。
- **叶簇是“大叶贴纸”**：`clusterLayout` 每卡仅 5–7 片叶、随机朝向；卡宽 `wMean*4.2~5.6` 达 0.8–1.5m，卡上单片画叶宽达 **25–40cm**；卡片用 `quad()` 纯平面（`position.z = 0` 使弯曲项无效，`vNormal` 写死 `n2`）；`emitCard` 的 `aAxis` 的 `y` 分量 `0.7–1.2` 使卡片几乎全朝上竖插，不沿小枝生长方向。
- **D0 单片叶过大且纹理留白浪费**：枫 `w=[0.22,0.34]` 而 `maple()` 画布图案只占宽 ~0.56，画出的叶身宽达 `0.22~0.34 × 0.56 ≈ 12–19cm`（部分角度更大）、桦 D0 画叶宽 `0.8 × (0.14~0.21) ≈ 11–17cm`（真实桦叶仅 3–6cm），松针用铲子状叶片函数缩放。
- **骨架与管体 LOD 不合理**：枫/阔叶所有主枝从同一分叉点 `F` 圆周均分射出（扫帚/伞骨），主干只到分叉点 `F` 不延伸成顶枝；细枝 `radial=4`（方截面）、主干 `radial=7`；竹侧枝与竹秆共用带竹节的 `barkType=0` 公式；松树管体顶点 `171,714`、竹 `126,975`（Node 实测当前 HEAD `high` `trunks.count`：松 `171,714`、竹 `126,975`、枫 `29,460`、桦 `33,141`、阔叶 `34,542`）。
- **地面/草/落叶**：地面 `200×200` = 80,000 三角形且 `GROUND_VERT` 不传 `normal`（光照写死朝上 `(0,1,0)`）；草 28,000 根单根均撒、无静态披散倾角（像插在绿布上的汗毛）；落叶用 18 三角形弯曲叶片（约 9.4 万三角形）、`flex=0` 仍逐顶点算 `sin/cos` 风摆，且树下落叶与阳光下的落叶一样亮显假。
- **阴影与风摆/折叠姿态**：静态阴影图每场景只渲一次（不做每帧动态重渲——保留此约束），但当前 `SHADOW_*_VERT` 与主材质连 V 折几何、簇颤动基向量、风摆 `swayOffset` 都不一致，烘焙瞬间姿态就不重合；同时 `swayOffset` 峰值偏大使后续帧树摆偏移量超出阴影半影。

---

## 2. 目标、非目标、反目标与硬约束

### 2.1 目标

- 五景 `high` 在**实测绘制缓冲 `2560×1440`（`pixelRatio = 2`）**下，GPU 稳态帧耗时（`readPixels` 同步排空法）**6 组中位数 ≤ 11.5ms**（理想 ≤ 10.5ms），为用户 Mac Chrome 60Hz 合成留出 ≥5ms 余量。
- 三项细节痛点在五景全部获得肉眼可见的质变；近景树不秃、叶片物理尺寸真实且 D0 与 D1 叶宽连续。
- 阴影烘焙姿态与主几何在烘焙帧一致；风摆幅收敛后静态阴影与树干保持视觉附着。

### 2.2 非目标

- 不引入外部模型/贴图资产或新 npm 依赖（纯 Three.js + Canvas 2D + GLSL）。
- 不做延迟渲染 G-buffer、不做全屏 Z-prepass、**不做每帧动态全量阴影图重渲**（静态阴影图仍每场景烘焙一次；本轮明确接受风摆的残余动态分量不逐帧更新到阴影图，通过降低摆幅 + 烘焙帧姿态一致 + PCF 半影 + 动态 `dapple` 弥补）。
- 不改变移动端默认中档策略（无 D0、无实时阴影、烘焙树影 + dapple）。

### 2.3 反目标（不可违反）

- `high` 的 `q.pixelRatio` 保持 `2`；`?fps=1` 不得改变 `autoQuality`（`autoQuality` 仍严格为 `!qParam`）。
- 树冠不得变秃；缩叶宽必须配套增加 D0 簇叶数与合理卡数，并用 D0/卡片数量预算上限同时约束 overdraw。
- **阴影组合规则保持不变**：
  - `high` 实时阴影开启：`uShadowOn = 1`、`uGroundShadowAmt = 0`、`uDappleAmt = 0.35`（`uShadowAmount` 保持 `0.85`）；
  - `medium / low`、降级或阴影失败回退：`uShadowOn = 0`、`uGroundShadowAmt = 1`、`uDappleAmt = 1`；
  - `sunVis`（含 `G_shadow`/`dapple`）只出现在 `GROUND_FRAG` 与 `GRASS_FRAG`；水面仅高光乘 `sunShadow`；飘落叶片与地面落叶在着色器中不采样 `sunShadow` 也不采样 `G_shadow`（地面落叶的树下阴影由 CPU 烘进实例 `ao/color`）；
  - `leaves.params = [size, phase, ao, flex]`，地面落叶 `flex = 0`；`clusters.params = [size, aspect, phase, ao]`。
- Node `npm test` 不得依赖 `document`：所有纯布局、路径、高度场纯函数放在无 DOM/无 Three 依赖或纯数据模块中，`textures.js` 只在浏览器函数内触碰 `document.createElement('canvas')`。

---

## 3. 方案选型记录

| 方案 | 内容 | 结论 |
|---|---|---|
| **A** | 削减管线与噪声/阴影采样隐形开销，预算转投高覆盖枝叶喷雾、法线打包纹理、预烘树皮/地面细节、骨架/AO 精修；保 `pixelRatio=2` | **用户选定（五景一起做）** |
| B | 保留现有管线只改外观细节 | 否决（Retina 基线开销过大，必掉帧或触发降级） |
| C | Z-prepass / 延迟渲染压 overdraw | 否决（与风摆裁切及大量半透明自定义材质冲突，性价比低） |

---

## 4. 渲染管线与后处理（`world.js` + 新文件 `src/scene/post.js`）

### 4.1 主渲染目标、MSAA 与抗锯齿

- `high` `QUALITY.pixelRatio` 保持 `2`。`world.js` `resize()` 创建 composer 的自定义 RT：
  `new THREE.WebGLRenderTarget(w, h, { type: THREE.HalfFloatType, samples: 0 })`（非 MSAA），随后 `composer.setPixelRatio(pr)`、`composer.setSize(w, h)`。
- `m.leaf / m.cluster / m.falling` 删除 `alphaToCoverage`（不再使用）。三者为不透明 pass（`transparent: false`, `depthWrite: true`, `side: THREE.DoubleSide`），片元做 alpha-test `discard`（§6.3）。
- `renderer` 保持 `antialias: true`（供 `low` 档与关 bloom 降级路径直接渲染到默认画布时有 MSAA；composer 路径在 RT 渲染，最终屏幕全屏趟不受画布 MSAA 影响）。
- 移除 `UnrealBloomPass` 与 `OutputPass` 的使用与 import。

### 4.2 `src/scene/post.js` 定案设计

导出 `createForestComposer(renderer, scene, camera, width, height)`，返回 `{ composer, bloomPass, compositePass }`（`composer` 为传入自定义非 MSAA HalfFloat RT 构造的 `EffectComposer`），pass 链共 4 个 pass：

1. **`RenderPass(scene, camera)`**：渲染线性 HDR 到 `readBuffer`（Three 在渲染到非空 RT 时不在材质 chunk 里做 tonemapping/输出色彩空间转换）。
2. **`LightBloomPass extends Pass`**（在 `post.js` 内实现，`needsSwap = false`）：
   - 不修改 `readBuffer`，把泛光结果渲染进自己持有的 `bloomRT`（暴露 getter `bloomTexture` 返回 `this.bloomRT.texture`）。所有内部 RT 均为 `HalfFloatType`、`LinearFilter`、`depthBuffer: false`、`stencilBuffer: false`、`generateMipmaps: false`、`samples: 0`。
   - `setSize(w, h)` 接收 `EffectComposer` 传来的**实际像素宽高**（`EffectComposer.setSize` 内部已乘 `_pixelRatio`）。内部起始 mip0 尺寸 = `max(1, round(w/4)) × max(1, round(h/4))`（2560×1440 下为 `640×360`）。
   - 流程（用 Three `FullScreenQuad`）：
     - 从高亮预滤波 + 首次下采样（1 趟直接画入 mip0 `w/4 × h/4`）：4 个对角偏移纹理读取取 Karis 均值抗闪烁，软阈值高通（threshold 固定 uniform `uThreshold = 0.85`，与原 `UnrealBloomPass` 阈值一致：`knee` 软膝 0.1 左右）；
     - 3 级下采样链（`mip0 → mip1 → mip2 → mip3`，尺寸依次 `1/8, 1/16, 1/32`，共 3 趟；每趟 4 点盒式/双线性读取或 9 点 tent 滤波，固定用 4 点盒式读取即足够柔和）；
     - 3 级上采样链（`mip3 → mip2`、`mip2 → mip1`、`mip1 → mip0`，共 3 趟；使用 tent 滤波 `vec3` 权重，开启 `AdditiveBlending` 叠加到目标 mip RT，累积半径逐级扩大）；
     - 结束后 `this.bloomRT` 即 `mip0`（`w/4 × h/4`）。总计 **7 趟小尺寸渲染**（最大 `640×360`）。
   - `dispose()` 释放全部内部 RT 与材质。
3. **`CompositePass`**（用 `ShaderPass` 或自定义 `Pass`，`needsSwap = true`）：
   - uniforms：`tScene`（由 `Pass.render` 接收 `readBuffer` 手动赋值或 shader 内读 `readBuffer`——自定义 `Pass` 直接在 `render(renderer, writeBuffer, readBuffer)` 里设 `this.mat.uniforms.tScene.value = readBuffer.texture` 并写 `writeBuffer`），`tBloom`（指向 `bloomPass.bloomTexture`，若 `composer` 重建则重新绑定），`uBloomStrength`（初值 `0.3`），`uExposure`（初值 `renderer.toneMappingExposure`）。
   - **片元只做一次曝光**，精确公式：
     ```glsl
     vec3 hdr = texture2D(tScene, vUv).rgb + texture2D(tBloom, vUv).rgb * uBloomStrength;
     // 复制 Three r188 tonemapping_pars_fragment.glsl.js 的 ACESFilmicToneMapping 纯数学：
     // 内含且仅内含一次 color *= exposure / 0.6，再 ACESInputMat -> RRTAndODTFit -> ACESOutputMat -> saturate
     vec3 ldr = acesFilmicExact(hdr, uExposure);
     // sRGB OETF 手写分段函数（<=0.0031308 线性段，其余 1.055*pow(x,1/2.4)-0.055，clamp 到 [0,1] 后）
     gl_FragColor = vec4(linearToSrgbExact(clamp(ldr, 0.0, 1.0)), 1.0);
     ```
   - `CompositePass` 的 `ShaderMaterial` **`toneMapped: false`**，shader 中**不写** `#include <tonemapping_fragment>` 和 `<colorspace_fragment>`，避免 Three 二次处理。输出写入 `EffectComposer` 的非屏幕写缓冲（HalfFloat 存 LDR 数值完全精确）。
   - `renderer.toneMapping` 保持 `ACESFilmicToneMapping` 不动（直渲回退路径仍由 Three 在材质内自动使用同一 ACES 公式和 `toneMappingExposure`）。
4. **`ShaderPass(FXAAShader)`**（`three/addons/shaders/FXAAShader.js`，现有 `three` 包内 addon，非新依赖）：
   - 最后一个 pass，由 `EffectComposer` 自动设 `renderToScreen = true`。FXAA 输入是 `CompositePass` 已做 ACES + sRGB 编码的 LDR 图，正是其设计输入空间。
   - `resolution` 更新时机：`world.js` `resize()` 在 `composer.setSize(w, h)` 后用 `(1/(w*pr), 1/(h*pr))` 显式写入；`post.js` 同时把 `ShaderPass(FXAAShader)` 的默认 `setSize` 改为更新 `resolution = (1/width, 1/height)`（双保险）。

### 4.3 生命周期、同步与异常回退

- `_applyScene` 中设置曝光：`renderer.toneMappingExposure = vis.exposure`，若 `this.composer` 存在立即更新 `this.compositePass` 的 `uExposure.value = vis.exposure`、`uBloomStrength.value = vis.bloom`（不再保留旧的 `this.bloom.strength` 写法）。
- `resize()` 中若 `this.q.bloom && !this.composer` 新建 composer 后，**立刻**用当前 `renderer.toneMappingExposure` 和 `this.sceneCfg ? this.sceneCfg.visual.bloom : 0.3` 初始化 `uExposure` 与 `uBloomStrength`。
- 双保险：`World.update` 在每次 `composer.render()` 前同步一次 `uExposure.value = this.renderer.toneMappingExposure` 与 `uBloomStrength.value`（当前场景 `bloom` 值），防止任何路径漏更新。
- 降级关闭 bloom（`_measure` 中 `bloom: pr >= 1.5` 或显式关 bloom）：逻辑保持 `if (this.q.bloom && this.composer) this.composer.render(); else this.renderer.render(this.scene, this.camera);` 不变。若 `q.bloom` 为 true 但 `composer` 为 null（例如上次失败后），直接走 `renderer.render` 安全直渲。
- 异常回退：构造 composer 或 `composer.render()` 抛异常时 `try/catch` 捕获，`composer.dispose()`（并调用 `post.js` 暴露的 `disposeForestComposer(composer)` 确保自定义 pass 的内部 RT/材质释放）、`this.composer = null`、`this.q.bloom = false`，改走 `renderer.render` 直渲，不向外抛异常。

---

## 5. 纯叶形/叶簇规格模块 `src/scene/leafspec.js` 与纹理系统 `src/scene/textures.js`

### 5.1 新增纯模块 `src/scene/leafspec.js`（无 Three、无 DOM、仅依赖 `mulberry32`）

单源存放所有叶形与叶簇喷雾的数学规格，`textures.js`（画纹理）与 `forest.js`（算实例尺寸/方向）**都从这里读，杜绝两处参数漂移**。导出：

1. **`CARD_ASPECT`**（卡片世界高宽比 `size*aspect : size` 的唯一真源）：
   `{ bamboo: 0.9, pine: 1.0, maple: 1.05, birch: 1.25, broadleaf: 1.1 }`。
   `forest.js` 中所有 `B.cluster(..., aspect, ...)` 的 `aspect` 参数一律传 `CARD_ASPECT[speciesId]`，从 `SPECIES` 删除旧的 `clusterAspect` 字段（避免两套值冲突）。
2. **叶形矢量原语 `LEAF_PRIMITIVES`**：
   - 每种 `shape ∈ {'bamboo','pine','maple','birch','broadleaf'}` 给出**单位正方形 `[0,1]×[0,1]` 坐标**下的一片叶（`pine` 为**一个针叶束 fascicle**：从基部小鞘点发出 3–5 根略弯细针）的绘制原语列表，元素类型：
     `{ op: 'bezierPath' | 'polyPath', pts: [...], closed: true|false, role: 'body' | 'vein' | 'stem' }`
     （`bezierPath` 的 `pts` 存移动点与控制点序列，`textures.js` 用 `ctx.moveTo / bezierCurveTo / quadraticCurveTo` 原样描绘；`polyPath` 为折线，用于锯齿桦叶轮廓与松针）。其中 `'body'` 是需要填色与生成轮廓 alpha 的实心叶肉/针叶区域，`'vein'` 与 `'stem'` 是线条（叶脉、中脉、叶柄、针束鞘点），线宽在 `width` 字段以单位画布宽比例给出。
   - 用纯 JS 采样所有 `'body'` 原语曲线（贝塞尔每段细分 64 段）得到精确外接盒 **`LEAF_BBOX[shape] = { x0, y0, x1, y1, w, h, cx, cy }`**（`w = x1-x0`、`h = y1-y0`、`cx = (x0+x1)/2`、`cy = (y0+y1)/2`），由采样点集直接计算而非手填常量，保证 `LEAF_BBOX` 与画出来的像素外接盒一致。
   - 调整各叶形在 `[0,1]` 单位画布上的构图使其**外接盒饱满居中**（`cx ≈ 0.5, cy ≈ 0.5` 在 `[0.45, 0.55]` 内，最大化有效纹素利用率、减少透明边距）：
     - 枫叶裂片外接盒宽约 `w ≈ 0.88`、高约 `h ≈ 0.80`（叶柄在下方居中），5–7 裂尖齿与心形基部清晰；
     - 桦叶 `w ≈ 0.68`、 `h ≈ 0.92`，明显重锯齿尖齿与尾尖；
     - 竹叶 `w ≈ 0.48`、 `h ≈ 0.96`（画在纹理上的修长披针叶比例约 2:1，通过网格 `aspect` 拉成真实竹叶比例，见下）；
     - 阔叶 `w ≈ 0.68`、 `h ≈ 0.93`（羽状弧形侧脉）；
     - 松针束单束（3–5 根针扇形展开）外接盒按针束扇形自然宽高（`w ≈ 0.72` 扇宽、`h ≈ 0.85` 针长）。
3. **D0 / 地面落叶 / 飘叶网格尺寸公式（精确不拉伸）**：
   - `SPECIES.leaf.w` = **D0/落叶网格四边形宽 `size` 的范围 `[w0, w1]`**（米），`SPECIES.leaf.aspect` = **该网格四边形高宽比 `h/w`**。
   - `leafTexture` 在整张方形 `[0,1]` 画布上按原图元坐标直接绘制（不缩放不变形，即画出的叶身外接盒像素宽 = `LEAF_BBOX.w`、高 = `LEAF_BBOX.h`）。
   - 在网格宽 `size`、网格高 `size*aspect` 上：画叶物理宽 = `size * LEAF_BBOX.w`，画叶物理长 = `size * aspect * LEAF_BBOX.h`。
   - 给定每树种目标**真实叶身宽度区间 `[bw0, bw1]`（米）**与**目标叶身长宽比 `BLADE_RATIO`**，直接计算：
     `S.leaf.w = [bw0 / LEAF_BBOX.w, bw1 / LEAF_BBOX.w]`，
     `S.leaf.aspect = (BLADE_RATIO * LEAF_BBOX.w) / LEAF_BBOX.h`。
     由公式保证：D0 网格上的画叶宽精确等于目标宽、画叶长/宽精确等于 `BLADE_RATIO`、零拉伸。
   - 各树种取值表（写入 `SPECIES`，测试按公式复算验证）：

     | 树种 | 目标叶身宽 `[bw0,bw1]`（米） | `BLADE_RATIO`（叶长/叶宽） | `leavesPerCluster`（D0 外圈簇） | 画叶预期尺寸 |
     |---|---|---|---|---|
     | maple | `[0.115, 0.155]`（均 0.135） | `0.96` | `10` | 宽 ~13.5cm、长 ~13cm |
     | birch | `[0.036, 0.050]`（均 0.043） | `1.55` | `14` | 宽 ~4.3cm、长 ~6.6cm |
     | bamboo | `[0.018, 0.025]`（均 0.0215） | `6.8` | `10` | 宽 ~2.15cm、长 ~14.6cm |
     | broadleaf | `[0.075, 0.105]`（均 0.09） | `1.75` | `10` | 宽 ~9cm、长 ~15.8cm |
     | pine | D0 无单片叶（`leaves.count = 0`）；`S.leaf.w` 改作松针束交叉卡尺寸区间 `[0.42, 0.58]` | `1.0` | 不用 | 松 D0 交叉卡与 D1 卡尺度一致 |

   - 飘落叶与落叶尺寸解耦：新增 `SPECIES.fallQuadW`（飘落叶 `uFallSize` 的网格宽基准，默认 `mean(S.leaf.w)`，松针飘叶单独设 `fallQuadW = 0.26` 使飘落的松针束大小合适；竹/枫/桦/阔叶落叶 `uFallSize = mean(S.leaf.w)` 与 D0 叶片等大）。`world.js` 中 `f.uFallSize.value = S.fallQuadW ?? ((S.leaf.w[0]+S.leaf.w[1])/2)`（删掉旧的 `aspect > 2 ? 1.6 : 1.2` 放大因子）。地面落叶 `litter` 网格用 `quad()`（`uAspect = S.leaf.aspect` 与 D0 同一材质 `m.leaf`），`size` 取 `lerp(S.leaf.w[0], S.leaf.w[1], rng())` → 地面落叶画叶尺寸自动等于真实叶尺寸。

4. **叶簇喷雾布局 `clusterSpec(shape)`（确定性、缓存、Node 可测）**：
   返回对象：
   ```js
   {
     twigs: [ { x0, y0, x1, y1, w } ],   // 细枝线段；(x,y) 中 x 为窗宽分数、y 为窗高分数，w 为线宽占窗宽比例
     leaves: [ { x, y, rot, span, bladeRatio, tiltX, tiltY, shade, spreadAspect } ],
     // x ∈ [-0.5, 0.5]（窗宽分数）、y ∈ [-0.5, 0.5]（窗高分数）
     // rot = Canvas ctx.rotate 的参数（弧度）：0 时叶尖朝卡顶(+y)，+π/2 朝卡右(+x)，π 附近朝下(下垂)
     // span = 画在卡上的叶身宽度占卡片世界宽 size 的比例（松 = 单束针叶扇形展开宽占卡宽比例）！
     // bladeRatio = 画在卡上的叶身长宽比（叶长/叶宽；松为针束外接盒高/宽比）
     // tiltX, tiltY ∈ [-0.5, 0.5]：该片叶法线相对卡片法线的局部倾斜
     // shade ∈ [0.52, 1.0]：簇内 AO 明暗（下层低、上层高）
     crop: [u0, v0, du, dv],   // 纹理 UV 子矩形（v 自下而上，v0 对应卡底），与 CARD_ASPECT 精确匹配
     meanSpan,                 // leaves 的 span 平均值
     targetSpan,               // 该树种 D1 标准卡上目标叶宽/针束展开宽（米）：maple 0.14、birch 0.042、bamboo 0.022、broadleaf 0.08、pine 0.088
   }
   ```
   - **UV 裁切矩形推导（精确、防拉伸、防上下翻转）**：
     - 画布为 `S×S` 正方形像素，`W_win` 为喷雾窗口像素宽，`H_win = W_win * aspect` 为像素高（`aspect = CARD_ASPECT[shape]`）。窗口居中于画布中心 `(cx_mid, cy_mid) = (S/2, S/2)`。
     - 令 `W_win = 0.94*S / Math.max(1, aspect)`，则 `du = W_win/S = 0.94/Math.max(1, aspect)`，`dv = H_win/S = du * aspect`（恒有 `du ≤ 0.94, dv ≤ 0.94`，且 **`dv/du === aspect` 精确成立**）。
     - 纹理 UV 采用左下原点（与 `CLUSTER_VERT` 中 `uv.y=0` 对应卡底一致；`packCanvasPair` 行翻转使画布底部 `py=S` 对应纹理 `v=0`）：
       `u0 = 0.5 - du/2`，`v0 = 0.5 - dv/2`。
   - **画叶像素盒（零变形保证）**：在 `textures.js` 画每片叶时，窗口像素尺寸为 `W_win = du*S`、`H_win = dv*S`，画布位置：
     `px = cx_mid + leaf.x * W_win`，`py = cy_mid - leaf.y * H_win`（注意 `y` 向上为 `+`，画布 `py` 向下故取减号）。
     画叶像素盒宽高：
     `boxW = leaf.span * W_win`（像素），`boxH = boxW * leaf.bladeRatio`（像素，**横纵都用同一像素基准 `W_win`**，所以 `boxH/boxW = bladeRatio` 在画布像素上精确成立）。
     经 `uUvRect` 映射到卡片后，卡片世界宽 `size` 对应窗宽 `W_win` 像素，画叶世界宽 = `size * (boxW/W_win) = size * span` 米（**`crop` 与 `W_win` 完全消去，严格等于 `size*span`**），画叶世界长 = `size * span * bladeRatio`（同样因为 `H_win` 与 `aspect` 的关系 `boxH` 像素对应的世界高度也是 `boxH/W_win * size`——推导：窗高 `H_win` 像素对应卡高 `size*aspect` 米，即 `1` 像素对应 `size*aspect/H_win = size/(aspect*W_win)*aspect = size/W_win` 米，横纵米/像素完全相同！故画叶世界高 = `boxH * size/W_win = size*span*bladeRatio` 米，**严格无拉伸**）。
   - 绘制变换：`ctx.translate(px, py); ctx.rotate(leaf.rot); ctx.scale(boxW / bb.w, boxH / bb.h); ctx.translate(-bb.cx, -bb.cy);` 然后按原语在 `S=1` 单位坐标下描绘（细枝/叶脉线宽也乘 `1/bb.w` 补偿或按目标像素线宽单独 `ctx.lineWidth` 设置以保证清晰）。松针束 `pine` 分支对 `'body'` 细针用圆头渐细线条画针（每根针单独作为 `polyPath/bezierPath` 宽针线条原语，`role='body'`，在 alpha 画布与法线画布同样描边生成），`LEAF_BBOX` 由针线条外接盒采样得到（含线宽半径）或指定针束扇形外接盒常量——为精确一致，松针原语画时用 `ctx.lineWidth = prim.width * scalePx` 并 `lineCap='round'`，包围盒按针尖坐标算（`scalePx` 由目标针宽反推使针宽像素为 1.8–2.6px，线宽误差不影响叶片视觉尺度）。
   - **边界不裁切约束**：`clusterSpec` 生成时按每片叶旋转后的外接盒半宽/半高（由 `boxW/W_win = span`、`boxH/W_win = span*bladeRatio` 和 `rot` 计算旋转矩形在 x/y 方向投影半长）把叶片位置 `(x, y)` 向窗口中心压缩平移到安全范围——**只调整位置坐标 `(x, y)`，绝不修改已定义的 `span` 与 `bladeRatio`**，使每片叶的旋转外接盒完整落在 `[-0.5, 0.5] × [-0.5, 0.5]` 窗口内部（单测精确验证，容差 `0.002`）。这样卡片边缘不会出现被切掉半边的叶子（消除另一种“方块裁切感”来源）。
   - **各树种喷雾参数区间与 `targetSpan`**：

     | shape | `leaves.length` | `span`（叶宽/针束扇宽占卡宽比）区间 | `meanSpan` 目标 | `bladeRatio`（叶身长宽比；松为针长/针束扇宽） | `targetSpan`（米，D1 卡画叶目标宽/针束扇宽） | 由公式 `baseCardW = targetSpan/meanSpan` 得 D1 基础卡宽 |
     |---|---|---|---|---|---|---|
     | maple | `90`（区间 `80–100`） | `~0.125–0.155` | ~0.1418 | `0.92–1.0` | `0.14` | **~0.99m**（卡上画叶宽 = `size*span` ≈ 14cm） |
     | birch | `160`（区间 `145–180`） | `~0.059–0.072` | ~0.0658 | `1.45–1.6` | `0.042` | **~0.64m**（画叶宽 ≈ 4.2cm、长 ≈ 6.5cm） |
     | bamboo | `110`（区间 `95–125`） | `~0.028–0.035` | ~0.0314 | `5.9–6.9` | `0.022` | **~0.70m**（画叶宽 ≈ 2.2cm、叶长 ≈ 14cm） |
     | broadleaf | `105`（区间 `90–120`） | `~0.075–0.085` | ~0.0798 | `1.6–1.8` | `0.08` | **~1.00m**（画叶宽 ≈ 8cm、长 ≈ 14cm） |
     | pine | `70`（区间 `62–80`，项为细松针枝单元） | 原始 `[0.105,0.125]` 经相似缩放 | ~0.0914 | `1.95–2.25` | `0.088`（针枝扇展目标） | **~0.96m**（单针在 D1 卡上画长 ≈ 8–9cm、平均针宽 ≈ 1.6–1.8mm、细长比 L²/A ≥ 30，20 根细针/单元沿枝轴两侧分离着生） |

   - 坐标与细枝一致性契约（终审修复定案）：`leafspec` 内部统一在物理卡宽坐标系生成细枝端点与叶片附着点（`x` 为卡宽分数、`y物理` 为卡宽单位高度），细枝只在最终输出时做一次 `/aspect` 转为窗高分数；采用**纯相似变换铺满窗口**：先算叶与细枝整体包围盒中心并平移到窗口中心，再按同一比例 `k` 同时缩放细枝端点位置、叶片附着点与 `l.span`（`w` 同步缩放，`bladeRatio`/`rot` 不变，保证叶形与枝叶附着关系完全不变），精确解线性约束使所有旋转叶外接盒与细枝端点恰好落在 `[-0.48, 0.48]` 内；`baseCardW = targetSpan/meanSpan` 自动补偿使 D1 画叶物理宽恒等于 `targetSpan`；并由 `SHOOT_SPREAD` 收窄锚点横向展布使原始枝框纵横比贴合卡窗，单测断言喷雾外接框宽与高跨度均 ≥0.85（禁止缩成中下部棉球留大片透明边）。禁止逐叶独立硬夹导致枝叶脱节。单测断言所有 twig 坐标在 `[-0.495,0.495]` 且 ≥92% 叶片中心距细枝线段距离 ≤ `max(0.07, span*bladeRatio*0.62)`。

   - 植物形态要求（写入 `clusterSpec` 构造规则并有单测）：
     - `maple`：**对生叶序**，主枝折线 + 2–3 条侧枝（记入 `twigs`），每节左右对生一对叶（`rot` 一对左右外展 `±(0.5–1.1)` rad，叶尖斜向外上方，不全朝下），多节对生共 90 片（区间 80–100）。
     - `birch`：拱形主枝 + 3–4 条下垂细枝（`twigs`），小叶**互生**沿细枝两侧交替排列，`rot` 以朝下偏外侧为中心（叶尖朝下分量比例高：`cos(rot) < 0` 的叶子占比 ≥ 70%），互生小叶共 160 片（区间 145–180）。
     - `bamboo`：2–3 条枝梢，叶片呈**单侧扇形下垂**（`rot` 集中在 `π` 附近，即 `cos(rot) < -0.1` 的叶子占比 ≥ 80%，不出现莲花座四散朝上叶），110 片（区间 95–125）。
     - `pine`：主枝轴 + 4–6 短侧枝，60 个针束（区间 50–70）沿枝轴两侧扇形着生（`rot` 以枝轴向外伸展方向为中心，范围 `[-1.4, 1.4]` 绕枝向外），针束内针尖方向在针束原语里向外辐射。
     - `broadleaf`：1 主枝 + 3 侧枝，互生叶交替排列，`rot` 两侧外展，共 105 片（区间 90–120）。
     - 所有 `shade`：按深度分层，后画的顶层叶 `shade` 高（`0.82–1.0`），先画的底层叶 `shade` 低（`0.52–0.7`），`leaves` 数组顺序即绘制顺序（从后到前）。

### 5.2 纹理打包格式与缓存命名空间（解决撞键）

- `textures.js` 内部 `const cache = new Map()` 的**所有 key 强制带纹理族前缀**，另设独立的 `specCache = new Map()` 存纯 JS 布局对象（不同 Map 永不混）：

  | 函数 | 缓存 key |
  |---|---|
  | `leafTexture(shape, size)` | `` `leaf:${shape}:${size}` ``（**由旧的无前缀改为带 `leaf:` 前缀**，内部函数改动安全） |
  | `clusterTexture(shape, size)` | `` `cluster:${shape}:${size}` `` |
  | `barkTexture(species, size)` | `` `bark:${species}:${size}` `` |
  | `barkTwigTexture(species, size)` | `` `barkTwig:${species}:${size}` `` |
  | `groundDetailTexture(size = 1024)` | `` `groundDetail:${size}` `` |
  | `noiseTexture()` | `` `noise:256` `` |
  | `clusterSpec` 布局缓存（在 `leafspec.js` 内独立 `Map`） | `shape` |

  导出一个纯函数 `textureCacheKey(family, shape, size)` 供上述函数统一调用，单测验证所有组合两两不撞键。

- **`leafTexture` 与 `clusterTexture` 统一 RGBA 打包**（供同一个 `LEAF_FRAG` 使用）：
  - 画两张画布：`ca`（纯黑底白形 alpha 画布，`ca.clearRect` 清成透明黑后形状/细枝以不透明白填充/描边——`ca` 只取 `.r` 作 alpha）和 `cn`（法线+明暗画布）。
  - `cn` 的每个像素写入 `rgb(R, G, B)` 字节，其中：
    - `R = Math.round((clamp(nx, -0.95, 0.95)*0.5 + 0.5) * 255)`，`G = Math.round((clamp(ny, -0.95, 0.95)*0.5 + 0.5) * 255)`；
    - `B = Math.round(clamp(shadeByte, 0, 1) * 255)`（`B` = 明暗/簇内 AO）。
  - 单片叶 `leafTexture` 的局部法线画布生成方式（精确、无噪点）：
    - 先按 `shade = 0.88–1.0` 的柔和渐变（叶基略暗 `0.88` 到叶尖 `1.0`）填叶片形状的法线底色（`nx = 0, ny = 0.1` 中心）；
    - 叠加**横向 V 折/叶面拱起法线渐变**：在叶形局部变换内（与绘制 `SHAPES` 原语同一变换），用线性渐变从左边缘 `(nx = -0.32, ny = 0, B = shade)` → 中脉 `(nx = 0, ny = 0, B = shade*1.03)` → 右边缘 `(nx = +0.32, ny = 0, B = shade)`，并用 `globalCompositeOperation = 'source-atop'` 只在已画叶肉上着色？——注意 `'source-atop'` 在 Canvas 上会对颜色做 alpha 合成，`cn` 背景先用透明黑 `clearRect` 清空，按每片叶的顺序画 `cn` 时 `source-atop` 只会画在**已有非零 alpha**处（`cn` 背景透明，`fill()` 后该叶区域 alpha=255），可行但多叶重叠时 `source-atop` 会画到下层叶上——为简单稳妥：**不用复合模式，直接沿每片叶轮廓用线性渐变 `fillStyle` 填充该叶闭合路径本身**（渐变范围就取该叶局部盒的 `-boxW/2 .. +boxW/2`，旋转/缩放在当前 transform 内自动跟随，超界部分被路径自身裁掉！），每画一片叶 `cn.fill(path)` 覆盖该叶形状区域 → 每片叶自带横向法线梯度且不污染邻叶！再画一条细中脉（`lineWidth` 细、颜色略偏 `(128,128,shadeB*1.05)`）提亮中脉。这个方法用纯 Canvas 路径裁剪天然干净。
  - 簇卡 `clusterTexture` 的 `cn` 生成方式：
    - 先画细枝（`nx = 0.1*cos, ny = 0.25` 偏圆柱法线，`B = 0.55` 较暗，`ca` 同步画白枝）；
    - 按 `leaves` 从后到前逐片画：每片在 `cn` 上用该片叶局部横向法线渐变 `ctx.fill()` 填充（渐变两端 `nx = -0.36 + tiltX` 到 `+0.36 + tiltX`，`ny` 由 `tiltY - 0.12` 到 `tiltY + 0.12` 的纵向微倾单独用一个低透明线性渐变叠加或不叠加以保持简单：直接用 `rgb` 横向渐变 + 基础 `tiltY` 平移偏置常量色即可——取横向渐变三 stop 的 `ny` 统一设为 `leaf.tiltY`，`nx` 三 stop 为 `tiltX-0.34, tiltX, tiltX+0.34`，`B` 三 stop 为 `shadeB*0.96, shadeB, shadeB*0.96`），再画叶脉（`globalAlpha = 0.25`，色 `rgb(128,128,Math.round(shadeB*0.86))`，同时轻微收敛法线扰动并压出细脉暗纹），`ca` 上同步填白叶形（`ca` 在画完所有后 alpha 为各叶并集，后叶覆盖前叶不影响 alpha 白值）。
  - `packCanvasPair` 改造或新增 `packNormalShadeTexture(cn, ca, size)`：翻转行后 `data = [cn.R, cn.G, cn.B, ca.R]`，生成 `THREE.DataTexture(data, size, size, THREE.RGBAFormat)`：
    - **`tex.colorSpace = THREE.NoColorSpace`**（关键：法线与明暗不可做 sRGB 解码！）；
    - `generateMipmaps = true`、`minFilter = LinearMipmapLinearFilter`、`magFilter = LinearFilter`、`anisotropy = 4`；
    - `clusterTexture` 附加 `tex.userData.crop = spec.crop`（`leafTexture` 不设 `crop`）。

### 5.3 树皮高度场纯函数 `barkFieldData` 与树皮纹理（四方周期连续）

- 在纯模块（放 `src/scene/barkfield.js`，无 DOM、无 Three，可 Node 测）导出 `barkFieldData(species, size)` → `{ data: Uint8Array(size*size*4), size }` 以及纯采样函数 `barkHeightAt(species, u, v, seed)`（内部供生成与单测周期验证）：
  - **四方连续数学保证**：所有底层 value noise 使用**格点索引对周期取模 `mod(ix, PX), mod(iy, PY)`** 的 `periodicNoise(x, y, px, py)`（`x` 在一个 `[0,1)` 周期内调用时频率 `px` 取整数，使 `x+1` 时 `x*px` 增加整数 `px`、取模后哈希完全相同）；Voronoi（松）用整数胞元网格 `cellsX × cellsY` 且邻居胞元坐标对 `(cellsX, cellsY)` 取模并补回 `(dx*cellW, dy*cellH)` 偏移；竹节剖面用环绕相位 `sp = fract(v*2 + 0.5) - 0.5 ∈ [-0.5, 0.5)` 计算到最近竹节的距离（节在 `v` 小数 `0` 和 `0.5` 处），节上粉环在 `sp ∈ (0, +0.12]`、节下箨环在 `sp ∈ [-0.10, 0)`，跨 `v = 0` 完全连续。因此 **`barkHeightAt(u+1, v) === barkHeightAt(u, v)` 与 `barkHeightAt(u, v+1) === barkHeightAt(u, v)` 在浮点精度内精确成立**（单测抽样 200 点断言误差 `< 1e-6`）。
  - 法线计算：`h` 为高度数组，用**环绕索引** `(x±1+S)%S` 与 `(y±1+S)%S` 做中心差分，保证贴图首尾像素法线也周期平滑（无边界差分突跳）。
  - 输出 `Uint8Array` RGBA（`NoColorSpace` 纹理）：
    - `R, G`：归一化法线 `nx, ny` 编码（`nx = clamp(-dh/dx * bumpK, -0.85, 0.85)` 等，随后连同 `nz=sqrt(...)` 归一化后编码 `nx, ny`）；
    - `B`：`tone ∈ [0,1]`（树皮三档色参数）；
    - `A`：空腔 AO（`0.55–1.0`）。
  - 各树种 tile 内容（`barkTexture` 采样时 `wrapS = RepeatWrapping, wrapT = RepeatWrapping`）：
    - `bamboo`：每个 tile 纵向恰 **2 个竹节**（节沟在 `v = 0, 0.5`），节距对应世界 `0.55m`（配 `uBarkTileH = 1.1`），纵向纤维细纹、节上白粉环、节下箨环痕；**`barkTwigTexture('bamboo')`** 为平滑无节嫩枝树皮（极细纤维，`tone ≈ 0.2–0.35`）。竹秆纹理用周期噪声画纤维、节环按 `sp` 周期剖面，竹节环圆周闭合由 `vBarkUv.x` 整数 `reps` 保证。
    - `pine`：周期 Voronoi 鳞片裂片（胞元内微拱、`d2-d1` 裂隙深暗，`tone` 裂隙 `0.92`、鳞心 `0.3`），避免 9 次 `sqrt`（先比平方距离最后只对 `d1,d2` 开方一次）与 `Math.floor` 内层除法（预计算列/行基址数组），把 1024² 生成压到 **≤ 50ms**（Node 实测优化前 81ms，优化目标 `< 50ms`）。
    - `maple`：周期蜿蜒纵沟（横向周期 `sin` 域扭曲 + 纵向周期噪声调制沟深）+ 细横裂与皮孔点。
    - `birch`：乳白底 + 横向皮孔短线（水平长垂直窄的周期阈值噪声短线）+ 剥落纸层细线 + 少量深斑。
    - `broadleaf`：深褐交错裂块与细纵沟 + 地衣浅斑。

### 5.4 共享噪声纹理与地面细节纹理

- `noiseTexture()`（`256×256`，`NoColorSpace`，`RepeatWrapping` 横纵皆可平铺）：`R` 低频可平铺 fbm、`G` 中频可平铺 fbm、`B` 单频可平铺 value noise、`A` 高频细颗粒。模块级缓存，挂入 `makeShared()` 的 `uNoiseTex`（`glsl.js`），`COMMON` 声明 `uniform sampler2D uNoiseTex;`。
- `groundDetailTexture(size = 1024)`（`NoColorSpace`，`RepeatWrapping` 横纵可平铺，缓存 key 独立）：CPU 在周期高度场 `Float32Array` 上叠加鹅卵石拱起、枯细枝脊、碎叶片（直接用 `LEAF_PRIMITIVES` 小叶形原语缩放平铺绘制，跨界补画偏移副本保证连续——或直接绘制在离屏 canvas 再把跨界像素通过环绕偏移复制实现四方连续：`drawImage` 将 canvas 向右/下平移整数像素卷绕 `wrapCanvas(canvas)`，纯像素卷绕 100% 连续无接缝！用 `wrapCanvas` 工具把绘制后的画布内容做环形平移混合或直接在对称位置绘制跨界副本——最稳妥采用 `drawImage` 九宫格外扩绘制法：主画布画完后无需处理，因为绘制每个元素时在 `(x±S, y±S)` 重复画即可对任意形状 100% 连续，贝塞尔/椭圆均适用），再算差分法线写入 `R, G`，明暗写 `B`，枯枝落叶/碎石遮罩写 `A`（0 = 苔土基底，1 = 枯枝落叶/亮石）。

---

## 6. 材质、GLSL 与阴影系统（`glsl.js`、`materials.js`、`shadows.js`、`world.js`）

### 6.1 实时阴影：硬件 PCF `sampler2DShadow` + 持久全亮深度回退（定案，不用 `LinearFilter` 普通深度采样）

已核实 WebGL2 / Three r188 事实：
- `DepthTexture` 在 `compareFunction = null` 时只能用 `NearestFilter`（设 `LinearFilter` 会导致 incomplete 纹理、采样返回 0）；若 `compareFunction = LessEqualCompare` + `LinearFilter` 则必须用 `sampler2DShadow` 采样，且**任何时刻绑给该 uniform 的纹理都必须满足 `compareFunction != null`**（否则 WebGL2 在 draw call 校验时报 `INVALID_OPERATION`，`if` 分支也救不了）。
- Three r188 非反向深度默认（`reversedDepthBuffer = false`），内置 PCF 用 `texture(shadowMap, vec3(uv, refZ))`，`compareFunction = LessEqualCompare`，refZ 越小越亮（`refZ <= depth` 通过比较返回 1.0）。

据此定案：

1. **`shadows.js`**：
   - `SHADOW_MAP_SIZE = 2048`（不变）；`SHADOW_RADIUS = 34`；`SHADOW_CENTER = [0, 4, 0]`（以镜头原点为中心，覆盖半径 34m、直径 68m，镜头向任意方向转动都在覆盖内；纹素 `68/2048 = 3.32cm`，比原 4.5cm 细 26%）。
   - `createShadowTarget(size)` 返回 `WebGLRenderTarget`，配置：
     - 颜色附件：`type: THREE.UnsignedByteType, format: THREE.RGBAFormat, minFilter: NearestFilter, magFilter: NearestFilter, generateMipmaps: false, depthBuffer: true, stencilBuffer: false`（保留颜色附件保证 FBO 完整性与 Three 兼容性）；
     - 深度纹理：`rt.depthTexture = new THREE.DepthTexture(size, size, THREE.UnsignedIntType)`，`format = THREE.DepthFormat`，`compareFunction = THREE.LessEqualCompare`，`minFilter = THREE.LinearFilter`，`magFilter = THREE.LinearFilter`，`generateMipmaps = false`。
   - 导出 `createShadowFallbackTarget(renderer)`：创建一个 **常驻 4×4** 的小型同样配置的 `WebGLRenderTarget`（`depthTexture` 同样 `compareFunction = LessEqualCompare, LinearFilter`），创建时用 Three API 清成远平面深度：
     - 保存 `prevTarget = renderer.getRenderTarget()`、`prevClear = renderer.getClearColor(c).clone()`、`prevAlpha = renderer.getClearAlpha()`；
     - `renderer.setRenderTarget(rt)`；`renderer.setClearColor(0xffffff, 1)`；`renderer.clear(true, true, false)`（默认 depth clear value = `1.0`，Three `state.buffers.depth` 默认清深度值为 1）；
     - 恢复 `renderer.setRenderTarget(prevTarget)` 与 clearColor（用 `try/finally`）。
     - 该 RT 挂载在 `World` 实例上为 `this.shadowFallbackRT`（生命周期与 `World` 相同，**切场景不 dispose**，GPU 显存占用仅几百字节），其 `rt.depthTexture` 在着色器里对 `LessEqualCompare` 的任意合法 `refZ ∈ [0,1]` 与存储值 `1.0` 比较恒返回 `1.0`（全亮无阴影）。**绝不用 `new DepthTexture(1,1)` 未清屏的空数据充当回退**（Three 分配未初始化显存），也绝不用普通 `WHITE_RGBA` `DataTexture`。
   - 导出 `disposeShadowTarget(rt)`：若 `rt` 非空，先 `rt.depthTexture?.dispose()` 再 `rt.dispose()`（Three 对 `depthTexture.renderTarget === rt` 会自动 destroy GPU 纹理，显式调用幂等保险），并清空引用。

2. **GLSL（`glsl.js`）**：
   - `makeShared()` 的 `uShadowMap` 初始值设为 `null`（`World` 构造中创建 `shadowFallbackRT` 后立即 `sh.uShadowMap.value = this.shadowFallbackRT.depthTexture`；在任何 `_applyScene` 之前 `uShadowOn = 0` 不渲染世界，无采样发生）。
   - `COMMON` 中删除 `UNPACK_DEPTH_GLSL` 与 `unpackDepth` 使用，声明 **`uniform sampler2DShadow uShadowMap;`**，`sunShadow` 改为固定 **4 点 Poisson 盘 PCF**（无随机旋转、无颗粒、结果完全确定）：
     ```glsl
     float sunShadow(vec3 worldPos) {
       if (uShadowOn < 0.5) return 1.0;
       vec4 sc4 = uShadowMatrix * vec4(worldPos, 1.0);
       vec3 sc = sc4.xyz / sc4.w;
       if (sc.x < 0.002 || sc.x > 0.998 || sc.y < 0.002 || sc.y > 0.998 || sc.z > 1.0) return 1.0;
       float refZ = sc.z - uShadowBias;
       float r = uShadowTexel * 2.2;
       float lit = texture(uShadowMap, vec3(sc.xy + vec2(-0.65, -0.55) * r, refZ))
                 + texture(uShadowMap, vec3(sc.xy + vec2( 0.68, -0.45) * r, refZ))
                 + texture(uShadowMap, vec3(sc.xy + vec2(-0.45,  0.68) * r, refZ))
                 + texture(uShadowMap, vec3(sc.xy + vec2( 0.55,  0.65) * r, refZ));
       return mix(1.0 - uShadowAmount, 1.0, lit * 0.25);
     }
     ```
     每个 `texture(sampler2DShadow, ...)` 是**硬件 2×2 双线性 PCF**（4 个硬件比较），4 次纹理读取合计 **16 个硬件过滤比较样本**，比原 9 次 RGBA 读取 + 9 次 unpack 便宜得多且无规则网格重影。`uShadowBias` 保持 `0.0015` 并配合 normal bias（接收端法线偏移保留：地面/草 `+vec3(0,0.06,0)`、叶 `+N*0.1`、干 `+bump*0.12`）。
   - 注意：`COMMON` 被 `sky/ground/water/trunk/leaf/cluster/falling/grass/rain/shaft/mist` 使用（uniforms 都展开 `...shared`），`bird/ring` 不用 `COMMON`。所有用 `COMMON` 的片元着色器里声明了 `uniform sampler2DShadow uShadowMap`——Three 对未引用的 uniform 会被 GLSL 编译器优化掉不进 active uniform 列表，引用它的材质其 `uniforms.uShadowMap.value` 恒为带 `LessEqualCompare` 的深度纹理（成功时是 `rt.depthTexture`，其余一切时刻是 `this.shadowFallbackRT.depthTexture`），因此 draw call sampler 校验永远合法。

3. **世界端绑定与状态（`world.js`）**：
   - `_buildSunShadow()`：
     - 开头先把 `sh.uShadowMap.value = this.shadowFallbackRT.depthTexture`，再用 `disposeShadowTarget(this.shadowRT)` 释放上一张并置 `this.shadowRT = null`（注意 `disposeShadowTarget` 不能在释放后留下悬空引用：先 `const old = this.shadowRT; this.shadowRT = null; disposeShadowTarget(old);`）。
     - 非 high 或 `!q.shadows` 直接 return（此时 `uShadowMap` 已是常驻回退深度纹理）。
     - 渲染 caster 时先设置主叶片/簇材质与阴影材质共享的 `uAlphaTest / uMipAlphaBoost / uTexSize`（在 `_applyScene` 渲染阴影前已设置好）。
     - 成功后（`ok && rt` 且 FBO complete、渲染无异常）：`sh.uShadowMap.value = rt.depthTexture;`（**不再绑 `rt.texture`！**）、更新 `uShadowMatrix` 与 `uShadowTexel`、`this.shadowRT = rt`。
     - 失败/异常/不完整时：`disposeShadowTarget(rt)`、`this.shadowRT = null`、`sh.uShadowMap.value = this.shadowFallbackRT.depthTexture`、不外抛异常（保留现有完整 `try/catch/finally` 恢复渲染目标/clearColor/autoClear 逻辑）。
   - 保留 `_applyShadowState()` 的 uniform 数值规则不变（§2.3）。
   - 内存测试断言：连续切场景 30 次 `renderer.info.memory.textures/geometries` 恒定，且 `w.shadowRT` 替换无泄漏。

### 6.2 阴影投射着色器与主着色器姿态完全一致（定案）

- 在 `materials.js` 中抽出共享 GLSL 片段：
  - **`WIND_GLSL`**：声明 `uniform float uTime, uWind, uGust, uFlex; uniform vec2 uWindDir;` + `hash12()`、`windStrength()`、`swayOffset()`（**`COMMON` 里原来的 `uTime/uWind/uGust/uWindDir/uFlex/hash12/windStrength/swayOffset` 从这里统一嵌入，不重复定义**），`swayOffset` 的 `k` 系数乘以 **`0.55`**（峰值树冠水平摆幅降为原来的 55%，约 12–18cm，让后续帧静态阴影残余错位保持在半影宽度内，同时声音 `uGust` 驱动保持灵敏）。`COMMON` 仍保留 `uGust` 等其他 uniform（不重复声明）。
  - **`LEAF_DEFORM_GLSL`**（依赖 `WIND_GLSL` 的 `windStrength()`）：输入实例属性声明（`aCenter, aNormal, aAxis, aParams, aTree`）与 uniform `uAspect`，导出函数 `vec3 leafWorldPos(vec3 localPos, out vec3 outNormal, out mat3 basis)`——内部包含 `LEAF_VERT` 当前的 `a1/a2` 风摆扭转基向量 `t1, b2, n2` 计算与 `world` 组装（含 `swayOffset`），供 `LEAF_VERT` 与 `SHADOW_LEAF_VERT` 调用，保证任意时刻几何公式完全一致。
    - 注意 `leaves` 几何有 `aTree`（`attachLeafInstances` 设置了 `aTree`），`SHADOW_LEAF_VERT` 声明 `attribute vec4 aTree;` 可用；`flex`（`aParams.w`）为 0 的落叶不在阴影投射列表中（`_buildSunShadow` 的 casters 只有 `f.trunks, f.leaves, f.clusters`，不含 `f.litter`——保持不把地面落叶画进阴影图，省开销且避免自阴影噪点）。对于 `leaves` 中的 D0 叶片 `flex` 非零走正常分支；`leafWorldPos` 对 `flex` 小于 0.01 时 `strength = 0` 自然退化为不转（因为 `strength = windStrength() * flex`，乘 `flex=0` 后 `a1, a2` 为 0，无需特判 `if` 分叉！原 `LEAF_VERT` 的三角函数若在 `flex=0` 跳过可用 `if (flex > 0.001)` 包裹仅非叶落分支——为了保证 leaf 与 shadow 顶点公式严格同源，统一在 `leafWorldPos` 内写：`float strength = windStrength() * flex; if (flex < 0.005) { ...无风摆组装... } else { ...完整扭转... }` 并同时输出 basis，两条分支在 main 与 shadow 中调用同一函数，结果必然一致）。这样既省地面落叶 GPU 三角函数又严格同源。
  - **`CLUSTER_DEFORM_GLSL`**：同理导出 `vec3 clusterWorldPos(vec3 localPos, out vec3 outNormal, out mat3 basis)`（含 `CLUSTER_VERT` 的簇颤动基向量旋转与 `swayOffset`），`CLUSTER_VERT` 与 `SHADOW_CLUSTER_VERT` 共同调用，其中 `localPos.z` 系数统一用 `size`（与主簇卡一致，删除旧 `SHADOW_CLUSTER_VERT` 的 `* 0.4`）。
- 三个阴影顶点着色器：`SHADOW_SOLID_VERT`（trunks）、`SHADOW_LEAF_VERT`、`SHADOW_CLUSTER_VERT` 只拼 `#include` 等价的 `WIND_GLSL` + 对应 `*_DEFORM_GLSL`（不用完整 `COMMON`，避免阴影材质声明多余 sampler/uniform），算出的 `world` 直接投影：
  - `SHADOW_SOLID_VERT`：`vec3 wp = position + swayOffset(aTree.xyz, position.y, aTree.w);`（与 `TRUNK_VERT` 完全同一行公式，声明 `attribute vec4 aTree;`）。
  - `SHADOW_LEAF_VERT` / `SHADOW_CLUSTER_VERT`：`vUv = ...`（簇卡用 `uUvRect` 裁切：`uniform vec4 uUvRect; vUv = uUvRect.xy + uv * uUvRect.zw;`，与主簇卡一致），`gl_Position = projectionMatrix * viewMatrix * vec4(world, 1.0);`（阴影视图矩阵相机即 `makeShadowCamera`，沿用 Three 的 `projectionMatrix/viewMatrix`——注意：在 `_buildSunShadow` 中临时 `shadowScene` 用普通 `THREE.Mesh(共享geometry, 阴影material)` 渲染，原主网格的 `modelMatrix` 是单位矩阵（森林网格直接加进 `scene`，未设位移），所以 `projectionMatrix * viewMatrix * vec4(world,1)` 与主 `LEAF_VERT` 的 `projectionMatrix * viewMatrix * vec4(world,1)` 在非相机视图下只差 `cameraPosition` 而非位置本身——`world` 是模型局部坐标且森林网格 `position` 为 `(0,0,0)`、无旋转缩放，因此 `modelMatrix = I`，两边 `world` 完全相同！保持该约定并在注释说明森林网格必须保持单位变换）。
- 三个阴影材质 `m.shadowSolid / m.shadowLeaf / m.shadowCluster` 的 `uniforms` 改为 `{ ...shared, uAspect..., uAlphaTest..., uMipAlphaBoost..., uTexSize..., uUvRect... }`（展开 `...shared` 使 `uTime/uWind/uGust/uWindDir/uFlex` 与主材质共享同一 uniform 引用，风参数变化同步到烘焙帧；展开 `...shared` 虽在 JS 对象里多几个引用键，但 GLSL 未使用的 uniform 被编译器剔除，不产生任何 draw call 绑定开销或 sampler 校验问题）。阴影材质不需要 `side` 特殊改动：保持 `THREE.DoubleSide`。
- 阴影片元着色器：
  - `SHADOW_SOLID_FRAG`：`void main() { gl_FragColor = vec4(1.0); }`（不写 `PACK_DEPTH_GLSL`）。
  - `SHADOW_ALPHA_FRAG`：在 `discard` 之前计算 `lod`（`dFdx/dFdy` of `vUv * uTexSize`）与补偿 `a = texture2D(uLeaf, vUv).a * (1.0 + min(lod, 6.0) * uMipAlphaBoost)`，`if (a < uAlphaTest) discard; gl_FragColor = vec4(1.0);`。`uAlphaTest` 与 `uMipAlphaBoost` 由 `_applyScene` 从 `M.leaf`/`M.cluster` 的当前值**同源拷贝**（`M.shadowLeaf.uniforms.uAlphaTest.value = M.leaf.uniforms.uAlphaTest.value` 等），保证阴影裁切轮廓与主视图逐像素一致。`uMipAlphaBoost` 在 `_applyScene` 统一设为 `0.06` 并同源拷给 `M.shadowLeaf / M.shadowCluster`（轻量补偿防远距针叶轻微缩光，避免大 boost 把叶隙胀成实心团）。

### 6.3 叶片/叶簇材质 `LEAF_FRAG` 与几何

- 簇卡几何 `clusterCardGeometry()`（放 `leafgeo.js`，纯函数）：3 列（`x = -0.5, 0, 0.5`）× 2 行（`y = -0.5, 0.5`）共 **6 顶点、4 三角形（12 索引）**：
  `z(x, y) = 0.12 * (1 - 2*|x|)`（中间脊略凸的 V 形折卡），法线由 `z` 的解析偏导归一化（`z` 在左右半区导数分别为 `±0.24`，顶点法线取所在面片单侧或平滑平均：`x=0` 中脊顶点取 `(0,0,1)`，边缘 `x=±0.5` 顶点取 `(-dz/dx, 0, 1)` 归一化），`uv = (x+0.5, y+0.5)`。索引按标准 `(0,1,3,0,3,2...)` 生成并保证三角形从 `+z` 看外绕序（单测验证几何法线与面法线点积 > 0，`normal` 的 `z` 分量 > 0.5）。`count = 6`。
- `world.js`：`quad()` 补上 `normal` attribute（4 个 `(0,0,1)`）供落叶与其他平面使用；`clusters` 几何改用 `clusterCardGeometry()` 构建的 `InstancedBufferGeometry`（新增辅助函数 `clusterCardBufferGeometry()` 或扩展 `leafGeometryData` 调用方式，与 `leafGeometry()` 并列），`leaves` 与 `litter` 分别用 `leafGeometry()` 和 `quad()`，`aParams / aCenter / aNormal / aAxis / aColor / aTree / aKind` 实例属性照旧挂载（`clusters` 保留 `aKind` attribute 兼容数据结构，shader 可声明也可省略，省略更干净：从 `CLUSTER_VERT` 移除 `attribute float aKind;` 声明，geometry 多挂一个属性 Three 不会报错）。森林各 Mesh（`trunks/leaves/clusters/litter`）保持默认位置 `(0,0,0)`、单位缩放旋转（与静态阴影一致的前提）。
- `CLUSTER_VERT` 使用 `CLUSTER_DEFORM_GLSL` 计算 `world` 与 basis（`t1, b2, n2`），`vNormal = normalize(outNormal)`，`vT = t1`、`vB = b2`，`vUv = uUvRect.xy + uv * uUvRect.zw`，`vAO = aParams.w`，`vTrans = 1.0`，`vShadowRecv = 1.0`。
- `LEAF_VERT` 使用 `LEAF_DEFORM_GLSL` 计算 `world`、basis 与 `outNormal`，`vNormal = normalize(outNormal)`，`vT = basis[0]`、`vB = basis[1]`（若 `leafWorldPos` 内部对 `flex<0.005` 使用未扭转 `t, b, n` 作为 basis，与 world 构造一致），`vUv = uv`，`vAO = aParams.z`，`vTrans = step(0.01, flex)`，`vShadowRecv = step(0.01, flex)`。
- `FALL_VERT` 保留原飘落位置与旋转公式，`vUv = uv`、`vNormal` 照旧、`vT = t`、`vB = b`、`vAO = 0.85`、`vTrans = 0.6`、`vShadowRecv = 0.0`。
- **`LEAF_VERT / CLUSTER_VERT / FALL_VERT` 全部声明并写入同一组 9 个 varyings**：`vUv, vColor, vWorld, vNormal, vT, vB, vAO, vTrans, vShadowRecv`（`LEAF_VERT` 内部若有分支，所有 varyings 在分支内赋值齐全或分支后统一赋值）。
- `LEAF_FRAG` 定案：
  - uniforms 新增：`uNormalStrength`（D0 leaf `0.65`、cluster `0.85`、falling `0.6`），已有 `uAlphaTest`、`uTexSize`、`uSheen`、`uWet`；新增 `uMipAlphaBoost`（`_applyScene` 统一同步为 `0.06`）；`uSheen` 在 `_applyScene` 按树种同步（松 0.30、竹 0.32、桦 0.28、枫 0.26、阔叶 0.28，簇卡；单叶乘 0.85）。
  - 片元步骤：
    1. `vec4 tex = texture2D(uLeaf, vUv);`
    2. 导数与 mip 覆盖率补偿（`discard` 前）：`lod = max(0.0, 0.5*log2(max(dot(dx, dx), dot(dy, dy))))`（`dx = dFdx(vUv*uTexSize)`，`dy = dFdy(vUv*uTexSize)`），`a = tex.a * (1.0 + min(lod, 6.0) * uMipAlphaBoost);`
    3. **`if (a < uAlphaTest) discard;`**（纯 alpha-test 裁切，防止无 `alphaToCoverage` 后透明区变成不透明方块！）
    4. 法线重建：
       `vec3 V = normalize(cameraPosition - vWorld);`
       `vec3 N0 = normalize(vNormal); float faceSign = dot(N0, V) < 0.0 ? -1.0 : 1.0; N0 *= faceSign;`
       `vec2 txy = (tex.rg * 2.0 - 1.0) * (uNormalStrength * faceSign);`
       `vec3 T = normalize(vT - N0 * dot(vT, N0)); vec3 B = cross(N0, T);`（注意 `vT` 对应纹理 `u` 增大方向还是 `x`？在 `LEAF_VERT` 中 `t` 乘的是 `position.x`（对应 `uv.x`），`b` 乘 `position.y`（对应 `uv.y`），`n` 为面法线，`t × b`？验证：`LEAF_VERT` 里 `b` 沿 `aAxis`、`n` 为 `aNormal`、`t = cross(b, n)`。检查 `t, b, n` 手性：`t = b × n` ⇒ `b × n = t` ⇒ `n × t = b` ⇒ `t × b = n`！所以 `(t, b, n)` 是**右手正交系**：`t` = 局部 X（`uv.x` 方向）、`b` = 局部 Y（`uv.y` 方向）、`n` = 局部 Z（法线），与 `leafGeometryData` 中 `x` 对应 `uv.x`、`y` 对应 `uv.y` 完全吻合！故 `T = t1`（对应纹理 `u`）、`B = b2`（对应纹理 `v`），`cross(N0, T)` = `N0 × T` = 对 `(T,B,N0)` 有 `N0 × T = -B`？验证右手系：`T × B = N0` ⇒ `N0 × T = B`（循环置换 `(T,B,N) → (N,T,B)`：`N × T = B` 正确！）所以 `B = cross(N0, T)` 恰好等于 `B` 方向！公式正确：`T = normalize(vT - N0*dot(vT, N0))`，`B = cross(N0, T)` 与 `vB` 同向。）
       `vec3 N = normalize(T * txy.x + B * txy.y + N0 * sqrt(max(0.05, 1.0 - min(0.98, dot(txy, txy)))));`
    5. 光照（保留现有风格与透光特征，`pow` 改乘法，`base = vColor * tex.b`）：
       - `ndl = dot(N, uSunDir)`，`wrap = ndl*0.5 + 0.5`，`bd = max(dot(-V, uSunDir), 0.0)`，`back = bd*bd*bd`；
       - `trans = (max(-ndl, 0.0)*0.55 + back*0.85) * vTrans`（因背面已翻到朝向 `V`，与原行为一致）；
       - `ao = mix(0.5, 1.0, vAO)`；`sh = vShadowRecv > 0.5 ? sunShadow(vWorld + N * 0.1) : 1.0;`；
       - `base = vColor * tex.b`；`base *= 1.0 - 0.18 * uWet * uWet`；
       - `lit = base * (hemi(N)*ao + uSunColor*(max(ndl,0.0)*0.65 + wrap*0.35) * mix(0.7,1.0,vAO) * sh)`；
       - `lit += base * uSunColor * trans * vec3(1.15, 1.08, 0.6) * 0.55 * ao * mix(0.4, 1.0, sh)`；
       - 高光：`hDot = max(dot(N, normalize(uSunDir + V)), 0.0)`；`h2 = hDot*hDot; h4 = h2*h2; h8 = h4*h4;` `spec = h8*h4*h4`（`h^16`）；`lit += uSunColor * spec * uSheen * (0.35 + uWet*1.1) * 0.45 * ao * sh`；
       - `lit = applyFog(lit, vWorld); gl_FragColor = vec4(lit, 1.0); ${OUTPUT}`。

### 6.4 树干材质与 `aBark` vec4 契约

- `tubes.js`：
  - `emitTube` 的 `meta` 新增可选 `culm`（默认 `meta.culm ?? 1`），`out.bark` 每顶点 push 4 个值：**`seed, flare, radius, culmFlag`**（`radius` 为该环含 `rootFlare` 外扩后的半径）。`bark` 数组长度 = `count * 4`。
  - `forest.js` `Builder.tube / tubeBezier / tubeChain` 增加末尾可选参数 `culm = 1` 传给 `emitTube` 的 `meta.culm`（竹侧枝与细分叉传 `0`，竹主干传 `1`，非竹树种均默认 `1`）。
- `world.js`：`aBark` BufferAttribute itemSize 改为 `4`。
- `TRUNK_VERT`：
  - `attribute vec4 aBark;`，保留 `aTree/aFlow`；新增 varyings `vRadius, vCulm, vRootH`（`vRootH = position.y - aTree.y`）与 `vBarkUv`。
  - uniforms：`uBarkTileW`（米，默认 `0.55`）、`uBarkTileH`（米，竹 `1.1`、其他 `1.4`，在 `_applyScene` 按树种设置）。
  - 计算：
    ```glsl
    float seed = aBark.x;
    float reps = max(1.0, floor(6.2831853 * aBark.z / uBarkTileW + 0.5));
    float vy = uv.y / uBarkTileH + (uBarkType < 0.5 ? 0.0 : seed * 3.1);
    vBarkUv = vec2(uv.x * reps + seed * 0.37, vy);
    ```
    竹秆（`uBarkType < 0.5` 且 `vCulm` 为竹秆=1；竹侧枝 `culm=0` 时纹理无节，加 seed 偏移也无妨——简化为竹种一律不加 `vy` 的 seed 偏移，竹侧枝纹理无节所以也不受影响，统一规则“竹不加竖向 seed 偏移”）。`uBarkType` 声明为 uniform（`TRUNK_VERT` 加 `uniform float uBarkType;` 并从 `M.trunk.uniforms` 取值，已有该 uniform）。
    接缝验证：`u=0` 与 `u=1` 处 `vBarkUv.x` 差为整数 `reps`，`vBarkUv.y` 在同一位置相等 → 环绕纹理采样完全连续。
- `TRUNK_FRAG`：
  - uniforms 新增：`uBarkTex`、`uBarkTwigTex`（非竹树种设为与 `uBarkTex` 同一纹理；竹侧枝 `vCulm < 0.5` 时采样 `uBarkTwigTex`——竹侧枝与竹秆不在同一三角形内，`vCulm` 在每个三角形内恒定，片元分支一致）、`uBarkNormalStr`（枫 `0.85`、松 `1.0`、桦 `0.45`、竹 `0.55`、阔叶 `0.85`）、`uMossColor`（`_applyScene` 中 `set(vis.ground.moss)`）。移除不再使用的 `ring()` 函数。
  - 采样：`vec4 bt = (uBarkType < 0.5 && vCulm < 0.5) ? texture2D(uBarkTwigTex, vBarkUv) : texture2D(uBarkTex, vBarkUv);`
  - 三档色：`vec3 base = bt.b < 0.5 ? mix(uBarkA, uBarkB, bt.b*2.0) : mix(uBarkB, uBarkC, (bt.b - 0.5)*2.0);`
  - 凹凸法线（用屏幕空间 cotangent 直接作用于切线空间法线 `bt.rg`，无 `dFdx(h)` 噪声放大）：
    使用内联标准函数 `perturbNormalTex(vec3 surfPos, vec3 surfNorm, vec2 dHdxy)` 的**法线版本** `perturbNormalMap(vec3 pos, vec3 N, vec2 nXY)`：
    ```glsl
    vec3 dpdx = dFdx(pos), dpdy = dFdy(pos);
    vec3 r1 = cross(dpdy, N), r2 = cross(N, dpdx);
    float det = dot(dpdx, r1);
    vec3 grad = sign(det) * (nXY.x * r1 + nXY.y * r2); // 注意 nXY 是局部法线 xy，直接线性组合到梯度
    return normalize(abs(det) * N - grad);
    ```
    精确起见使用切线空间基底展开：由 `vBarkUv.x`（环向 `u*reps`）与 `vBarkUv.y`（纵向）求切向量——最直观无手性风险的是从 `dpdx/dpdy` 与 `dFdx(vBarkUv.x)/dFdy(vBarkUv.x)` 构造标准 cotangent frame：
    ```glsl
    vec3 q0 = dFdx(vWorld), q1 = dFdy(vWorld);
    vec2 st0 = dFdx(vBarkUv), st1 = dFdy(vBarkUv);
    vec3 N0 = normalize(vNormal);
    vec3 S = normalize(q0 * st1.y - q1 * st0.y);
    vec3 T = normalize(q1 * st0.x - q0 * st1.x); // 标准 cotangent frame: T 沿 st.x 增大方向
    ```
    为避免手推符号出错，直接采用 Three.js `bumpmap_pars_fragment.glsl.js` 中 `dHdxy_fwd` + `perturbNormalArb` 的同款公式，只是把 `dHdx` 直接换成法线贴图梯度的已知关系：法线贴图 `nx` 与高度导数关系为 `nx ≈ -dh/dx_tex`，因此等效高度梯度 `vec2(dHdx, dHdy)` 与屏幕梯度满足 `dH/dsurf = T_space * (-nx)`——直接用正交基展开最稳：切线空间基 `(T_uv, B_uv, N0)` 满足 `dFdx(vWorld) ≈ T_uv * dFdx(s_coord) ...`。施工任务中明确指定用标准 Mikkelsen cotangent 矩阵形式（Three 源码 `normal_fragment_begin` 的 `getTangentFrame` 函数原样内联：`mat3 tbn = mat3(t, b, n)` from `dFdx/dFdy(vWorld)` and `dFdx/dFdy(vBarkUv)`），有 Three 原生公式背书且已在真实浏览器截图验收。强度：法线 `nx = (bt.r - 0.5)*2.0`、`ny = (bt.g - 0.5)*2.0`，扰动后 `bump = normalize(N0 + (tbn * vec3(nx, ny, 0.0)) * uBarkNormalStr)`（在 `tbn` 正交化后 `tbn * vec3(nx,ny,0)` 即为沿表面切平面的偏移向量，与 `N0` 相加归一化，无需解 `nz` 也绝对稳定、手性由 `tbn` 第三列取 `N0` 保证）。
  - 特色细节：
    - 桦树基部黑皮（`uBarkType` 3–3.5 分支）：`float rootBand = 1.0 - smoothstep(0.5, 2.8, vRootH + (texture2D(uNoiseTex, vBarkUv * 1.5).r - 0.5) * 1.1); float darkPatch = smoothstep(0.35, 0.7, texture2D(uNoiseTex, vBarkUv * vec2(1.2, 2.5)).g); base = mix(base, uBarkC * 0.9, rootBand * darkPatch * 0.85);` 并在法线偏移上增加粗糙度。树高 `vRootH > 3m` 后洁白，基部 0.5–2.8m 自然黑褐过渡。
    - 苔藓（枫、松、阔叶，非竹非桦）：`float mossN = texture2D(uNoiseTex, vBarkUv * vec2(0.6, 0.35)).r; float mossW = smoothstep(0.52, 0.75, mossN + 0.2 * N0.y + 0.2 * (1.0 - smoothstep(0.0, 5.0, vRootH)));` 混入 `uMossColor`（强度 `mossW * 0.55`）并给苔藓轻微法线平滑。
  - 光照/湿润/AO/fog：保留原结构，AO 改为 `ao = bt.a * (1.0 - 0.28 * vFlow.y) * mix(0.88, 1.0, smoothstep(0.0, 0.2, vFlow.x))`，光照用 `bump` 法线，`sunShadow(vWorld + bump * 0.12)`，高光 `pow` 改平方乘法链（`^24` 用 5 次乘法）。

### 6.5 地面、草、落叶、雾与 `dapple`

- `terrain.js` 新增纯函数 `buildGroundGeometry(segments = 112, halfSize = 120)`：
  - 非均匀网格 `segments+1` × `segments+1`（默认 `113×113` = 12,769 顶点，约 **25,088 三角形**），坐标映射 `mapCoord(t, negSpan, posSpan) = sign(t)*(0.14*|t| + 0.86*|t|^2.2)*span`；`x` 以 `0` 为中心（`span = halfSize`），`z` 以 `zCenter = -6` 为中心（`t < 0` 即 `-z` 远方映射 `span = 126`、`t > 0` 身后 `+z` 映射 `span = 114` → `z` 范围 `[-132, 108]`，覆盖原 240×240 范围并加密镜头前方）。
  - 顶点 `position = (x, groundY(x, z), z)`，`uv` 归一化；三角形顶点序保证 `computeVertexNormals()`（由 `world.js` 或函数内纯计算）得到 **`normal.y > 0.5`** 的朝上外绕法线（在纯函数里直接用 JS 累加三角形叉积 `(b-a)×(c-a)` 计算每顶点法线并归一化，无 Three 依赖，Node 单测直接验证！）。
  - 单测：顶点数与三角形数 `< 30,000`、所有 `position.y` 等于 `groundY(x,z)` 精确相等、所有法线 `y > 0.5` 且单位长、原点附近 `2m×2m` 内网格间距 `< 0.8m`。
- `world.js` 地面网格改用 `buildGroundGeometry()`（`new THREE.BufferGeometry()` 设置 `position/normal/uv` 与 `index`），`ground.frustumCulled = false` 照旧。
- `GROUND_VERT`：声明并写 `varying vec3 vNormal;`（`vNormal = normal;`——模型矩阵单位阵），`vWorld` 照旧。
- `GROUND_FRAG`：
  - uniforms 新增 `uGroundDetail`（`world.js` 创建纹理并赋值 `M.ground.uniforms.uGroundDetail.value = groundDetailTexture(1024)`；`shared` 不含它因为只有地面用）。
  - `macro = texture2D(uNoiseTex, p * 0.028).r`、`mid = texture2D(uNoiseTex, p * 0.11 + vec2(3.1, 7.7)).g`（2 次纹理读取替代原多个 `fbm`）。
  - 细节：`dA = texture2D(uGroundDetail, p * 0.42)`、`dB = texture2D(uGroundDetail, mat2(0.8, -0.6, 0.6, 0.8) * p * 0.93 + vec2(0.37, 0.61))`（2 次旋转异尺度采样消重复感）。纹理 `wrapS/wrapT = RepeatWrapping`。
  - `dn = (dA.rg*2.0-1.0)*0.65 + (dB.rg*2.0-1.0)*0.45`；`N = normalize(vec3(vNormal.x + dn.x*0.55, vNormal.y, vNormal.z + dn.y*0.55))`；`detailShade = dA.b*0.6 + dB.b*0.4`；`litterMask = dA.a*0.6 + dB.a*0.4`。
  - 苔土基色：`base = mix(uSoil, uMoss, smoothstep(0.34, 0.62, macro + (mid - 0.5)*0.35)) * (0.78 + 0.38*detailShade)`；落叶层：`base = mix(base, uLitterCol * (0.72 + 0.5*detailShade), smoothstep(0.35, 0.75, litterMask) * uLitter * 0.85);`
  - 小径/溪床：保留 `creekX` 距离与 `pw`（噪声项换 `texture2D(uNoiseTex, ...).b`），`bed` 明暗由 `detailShade` 与细噪声调制。
  - 雨涟漪：**`float rp = 0.0; if (uRain > 0.01) { rp = (ripple(...) + ripple(...)) * uRain * (0.3 + 0.7*path); }`**（晴天四景直接跳过 18 格循环！）。`WATER_FRAG` 同样用 `if (uRain > 0.01)` 包裹其 `ripple`；`WATER_FRAG` 中 `fbm` 水面波纹可保留（水面面积小）或改用 `uNoiseTex` 两采样（改用 `uNoiseTex` 更快且画面柔和度不变，保留菲涅尔/天空反射/太阳高光乘 `sunShadow` 逻辑不变）。
  - 光照阴影（严格保持原组合）：`shade = sunVis(p)`；`sh = sunShadow(vWorld + vec3(0.0, 0.06, 0.0))`；`ambOcc = mix(mix(1.0, shade, 0.3), mix(1.0, mix(0.62, 1.0, sh), 0.8), uShadowOn)`；`col = base * (hemi(N)*ambOcc + uSunColor * max(dot(N, uSunDir), 0.0) * shade * sh * 1.08)`；雨天高光/湿色保留；`applyFog` 输出 `alpha = 1.0`。
- `dapple(vec2 p)`（`glsl.js`）改两次 `uNoiseTex` 采样（公式见前稿已定的 `dp = p*0.035 + ...` 与 `p*0.11 + ...`），保持 `uCanopy`、`uGust`、`uTime`、`uWindDir` 联动与返回范围语义；`fogTint` 中 `pow(...,5.0)` 改乘法 `x*x*x*x*x`；雾保留每像素计算（不挪顶点，避免远三角形条带与大量 varying 改动）。
- 草（`world.js` + `GRASS_VERT/FRAG`）：
  - `blade` 几何改为 5 顶点 3 三角形（顶点与索引同前稿 §6.5 列表），`normal` 属性不需要（`GRASS_VERT` 不读 `normal`）。
  - `gpr = new Float32Array(GN * 4)`，`instAttr(blade, 'aParams', gpr, 4)`（`aParams` itemSize **4**：`[heightMul, leanYaw, phase, leanAmount]`）。
  - 丛生分布：生成最多 `GN = 28000` 根叶片，按 `4200` 个草丛中心循环（每丛 `6–8` 根直至填满 `gi` 或草丛用完），草丛中心 `r = 22*pow(rng(), 0.65)`、角度随机，溪沟排除与原逻辑相同（`cd < 2.5` 跳过、`cd < 3.4` 60% 跳过）；每根叶片根位置在丛心周围 `0.06m` 内，`leanYaw` = 该叶片相对丛心的向外方向角 `atan2(dz, dx)`（丛心正中央叶片用随机角）+ 抖动 `±0.35`，`leanAmount ∈ [0.25, 0.75]`，`heightMul ∈ [0.55, 1.2]`，`phase` 随机。记录 `this.grassCount = gi`（原有逻辑）。
  - `GRASS_VERT`：`attribute vec4 aParams;`；`dir = vec2(cos(aParams.y), sin(aParams.y))`、`side = vec2(-dir.y, dir.x)`；静态披散偏移 `leanOff = dir * (aParams.w * h*h * height * 0.85)`；风摆 `off` 沿用原公式；`world = aPos + vec3(side.x * position.x * uBladeW, h*height, side.y * position.x * uBladeW) + vec3(leanOff.x + off.x, -length(off)*0.4*h - aParams.w*h*h*height*0.15, leanOff.y + off.y)`；`vNormal = normalize(vec3(-dir.x*aParams.w*0.8, 1.0, -dir.y*aParams.w*0.8))`（新 varying `vNormal`）；`vColor` 与原亮度混合相同；`vH = h`、`vWorld = world`。
  - `GRASS_FRAG`：声明 `varying vec3 vNormal;`，保留原 `sh = sunShadow(vWorld + vec3(0.0,0.06,0.0))`、`ambOcc` 与 `sunVis` 组合规则不变，光照改为：
    `col = col * mix(0.5, 1.18, vH) * (hemi(N) * ambOcc + uSunColor * max(dot(N, uSunDir), 0.0) * sunVis(vWorld.xz) * sh)`（注意原公式 `col = vColor * mix(0.45, 1.15, vH)` 保持原亮度基准微调），`applyFog` 输出。
- 地面落叶 `litter`（`forest.js` + `world.js`）：
  - `world.js` 中 `litG` 改用 `quad()`（4 顶点 2 三角形，带 `normal`），`attachLeafInstances` 照旧；`LEAF_VERT` 的 `flex < 0.005` 分支保证零风摆三角函数。
  - `litter()` 中根据 `sunDir` 与 `trees` 计算 CPU 树下遮阴 `shade01 ∈ [0,1]`（对每个落叶 `(x,z)`，用按格子 `cell = 8m` 建立的树冠投影空间桶查找附近树冠投影中心 `(crown.x - sx*dy/sy, crown.z - sz*dy/sy)` 距离 `< crown.r` 的遮蔽度，取 `max` 得 `occ ∈ [0,0.8]`，`shade01 = 1 - occ`；`sunDir.y <= 0.05` 或 `sunDir == null` 时 `shade01` 固定 `0.85` 中性微暗）：
    - `ao = lerp(0.4, 0.88, shade01)`，`color` 各分量乘 `lerp(0.58, 1.0, shade01)`；`flex = 0` 不变。
    - 空间桶查找在 5,200 落叶上总耗时 `< 3ms`，纯函数、确定性。

### 6.6 风摆幅度与树冠运动

- `glsl.js` `swayOffset` 中 `k` 乘 `0.55`（见 §6.2 共享 `WIND_GLSL`，`TRUNK_VERT`、`LEAF_VERT`（经 `leafWorldPos`）、`CLUSTER_VERT`（经 `clusterWorldPos`）、`SHADOW_*_VERT` 全部同源生效——落叶 `swayOffset` 因 `flex` 分支跳过）。
- 风与声音联动不变：风速 `uWind` 与实时阵风 `uGust` 继续来自声音引擎；近景单片叶自身高频抖动（`a1/a2` 扭转与微位移）保留原有幅度，让叶簇灵动摇曳而主干摆动幅度适中，使静态阴影附着良好。

---

## 7. 森林骨架、LOD 与叶簇分布（`forest.js`）

### 7.1 管体几何 LOD 表（按树心距 `d = hypot(p.x, p.z)`）

记 `radial` 为圆周分段数，生成每环顶点数 `stride = radial + 1`（接缝重复顶点保留）；`n` 为每段贝塞尔细分段数（环数 = `n+1` 对单段 `tubeBezier`，`2n+1` 对两段 `tubeChain`）。

| 部位与距离 | 近 `d < 16` | 中近 `16 ≤ d < 26/28` | 远 `d ≥ 26/28` | 备注 |
|---|---|---|---|---|
| 主干/竹秆（两段链） | `radial`：竹 `10`、其他 `10`；`n = 3`（7 环） | `radial = 6`；`n = 2`（5 环） | `radial = 5`；`n = 2`（5 环） | 竹秆近景 `radial=10`（11 顶点/环）圆润，弯曲 `bend` 竹用 `0.85` 更挺拔 |
| 阔叶/枫一级主枝（单贝塞尔） | `radial = 7`；`n = 3`（4 环） | `radial = 5`；`n = 3`（4 环） | `radial = 4`；`n = 2`（3 环） | 曲线仍保留中点弯曲不拉直 |
| 松一级横枝（近两段链 / 中单链？统一：`d<16` 两段链 `n=3`（7 环）× `radial=8`（9）；`16≤d<28` 单二次贝塞尔 `tubeBezier` `n=3`（4 环）× `radial=5`（6）；`d≥28` 单二次贝塞尔 `n=2`（3 环）× `radial=4`（5）） | 63 顶点/枝 | 24 顶点/枝 | 15 顶点/枝 | 远枝用单二次贝塞尔 `n=2` 保留弧垂中点 |
| 二级小枝管体 | `radial = 6, n = 2`（21 顶点，`d<16`）；`16≤d<26` `radial = 4, n = 2`（15 顶点） | `d < 26` 同左 | `d ≥ 26` 每条主枝画 **2 根**代表小枝 `radial=4, n=2`（15 顶点） | 枫/阔叶；松二级侧枝只在 `d < 24` 生成 |
| 三级细枝管体（`radial = 3, n = 2`，12 顶点/根） | 只在 `d < 22` 生成 | `d ≥ 22` 不生成细枝管体 | 不生成 | 细枝锚点/卡片仍挂在二级小枝末端保证树冠完整 |

竹侧枝管体单独规则：
- 只在 `d < 22` 生成侧枝管体（`d ≥ 22` 的竹节仍产生 `sites` 叶簇锚点铺卡片，不画 6mm 远细枝管体——22m 外 6mm 枝不足 0.5px）；
- `d < 16` 侧枝：`n = 2, radial = 4, culm = 0`（15 顶点），并额外在约 60% 侧枝外半段加 1 根细分叉（`n=2, radial=3, culm=0`，12 顶点）；
- `16 ≤ d < 22` 侧枝：`n = 2, radial = 3, culm = 0`（12 顶点），不加细分叉。

### 7.2 管体顶点与实例数量硬预算（Node 可测硬门禁）

预算数值依据 §7.1 参数与实测树距离分箱（松 `d<16:7, 16–26:11, 26–32:8, ≥32:60`；竹 `63/79/77/201`；枫 `5/8/9/40`；桦 `8/16/3/51`；阔叶 `6/11/6/35`）理论核算并留 ≥10% 裕量：

| 指标（`buildForest(id, 1, false, 'high')`） | 当前 HEAD 基线 | 本轮硬上限（单测断言 `<=`） | 预期值 |
|---|---|---|---|
| `pine` `trunks.count`（管体顶点） | `171,714` | **`95,000`** | ~85k |
| `bamboo` `trunks.count` | `126,975` | **`62,000`** | ~56k |
| `maple` `trunks.count` | `29,460` | **`34,000`** | ~30k |
| `birch` `trunks.count` | `33,141` | **`36,000`** | ~30k |
| `broadleaf` `trunks.count` | `34,542` | **`43,000`** | ~38.3k（修订上限 43,000，见 §12 Ruling） |
| `clusters.count`（全部卡片总数，high 档） | 枫 8290 / 松 12972 / 竹 23197 / 桦 4111 / 阔叶 7517 | **high**：枫 `≤ 12,300`、松 `≤ 18,500`、竹 `≤ 18,000`、桦 `≤ 24,200`、阔叶 `≤ 14,000`；**medium（含移动端默认）**：枫 `≤ 7,500`、松 `≤ 8,000`、竹 `≤ 11,800`、桦 `≤ 10,500`、阔叶 `≤ 10,200`（`NON_HIGH_SCALE` 独立系数，全部来自收紧后的测试字面量 `CLUSTER_BUDGET` 与 `MEDIUM_CLUSTER_CAP`） | 有效叶面积标定 + 独立实测 GPU ms 约束（修订，见 §12） |
| `leaves.count`（D0 单片叶数） | 枫 2702 / 松 0 / 竹 13132 / 桦 5376 / 阔叶 4340 | 枫 `≤ 8,000`、松 `= 0`（契约）、竹 `≤ 15,000`、桦 `≤ 12,000`、阔叶 `≤ 8,000` | 外圈细枝位放 D0 |

- **调参优先级**：若实测超管体顶点硬上限，依次调整：① 缩短三级细枝管体/二级小枝管体的距离阈值（如 `22 → 20` 或 `26 → 23`）；② 降低 `d ≥ 26` 代表小枝的根数（2 → 1.5 概率抽取）或松一级枝每轮枝数在 `[3,5]` 范围内取偏低端；**不得**把近景 `d < 16` 主干 `radial` 降到 8 以下、不得把 `n` 降到 1（避免曲线拉直成棍子），不得砍掉近景叶簇使树冠变秃。
- 超预算项允许在 §11 授权下同步微调卡预算并记录台账，但上述 `trunks.count` 和 `clusters/leaves` 上限单测必须全绿。

### 7.3 叶簇尺寸与种类 `kind` 契约

- `clusters.kind` 取值语义（CPU/测试标记，`shader` 不使用）：
  - `0` = **D1 中景标准卡**（`level === 1` 树的全部卡片 + D0 树的标准填充卡中属于中景规格者——为简单明确，约定：**D0 近景树的卡片全部标 `kind = 3`**，D1 树的卡片标 `kind = 0`，D2 树的卡片标 `kind = 1`，松 D0 交叉卡标 `kind = 2`）。
- 卡宽 `size` 由 `leafspec` 计算的基础卡宽 `baseCardW = targetSpan / meanSpan` 乘档位系数（`sizeMul`）：
  - D1（`level === 1` 树）：`kind = 0`，`sizeMul = 1.0`（`size` 在 `emitCardsDense` 内现有 `(0.88 + rng()*0.28)` 抖动保留 → 均值约 `1.02`，即画叶宽 ≈ `targetSpan`）；
  - D2（`level === 2` 树）：`kind = 1`，`sizeMul = 1.25`（补远树卡片数减少的体积，画叶宽 ≈ `1.25 * targetSpan` 仍在真实范围附近）；
  - D0 内层卡（`level === 0` 树的卡片）：`kind = 3`，枫/阔叶 `sizeMul = 0.85`（近景内层卡比中景卡略小，层次细腻），桦/竹 `sizeMul = 0.85`，松内层如铺卡用 `0.85`（松 `level === 0` 铺 `kind=2` 交叉卡：保留 3 面交叉卡并沿枝轴方向前后错开 `size*0.2` 形成有纵深的小针梢团而非共点扁平三叉星，交叉卡 `size` 用 `baseCardW` 的 `0.75` 倍——当前实测均值约 `0.72m`，单测字面量硬约束均值 `< 0.85m`）。
- 单测按 `kind` 分别断言 `mean(size) * meanSpan` 与 `targetSpan` 的比值区间：
  - `kind === 0`（D1）：枫/桦/竹/阔叶比值在 `[0.9, 1.12]`；松 `kind=0` 比值在 `[0.88, 1.15]`；
  - `kind === 3`（D0 内层）：比值在 `[0.78, 1.0]`；
  - `kind === 1`（D2）：比值在 `[1.1, 1.4]`。
  （测试遍历 `d` 或从 `buildForest` 结果过滤 `clusters.kind` 后用 `leafspec` 的 `meanSpan` 计算 `size * meanSpan` 的平均值验证，数据直接来自真实生成输出而非公式自证！）

### 7.4 卡片朝向 `emitCard`（沿小枝生长展开）

- `site.d` 保证归一化。长轴方向 `axDir`：
  `axDir = norm(d[0] + (rng()-0.5)*0.4, d[1]*0.9 + (style === 'birch' || style === 'bamboo' ? -0.12 : 0.22), d[2] + (rng()-0.5)*0.4)`，
  传入 `B.cluster` 的 `ax, ay, az`（`B.cluster` 原参数名是 `ax, ay, az` 存 `axis`——`axis` 即卡长轴 `b` 方向！）。为避免 `aAxis` 与 `aNormal` 平行退化：
  - 先生成 `axDir`；法线 `n` 按原“45% 外向倾斜 / 55% 体积随机”生成后，计算 `dot = n·axDir`，若 `|dot| > 0.9` 则令 `n = norm(n - axDir*dot)`（向垂直面投影推开），保证 `|dot(n, axDir)| ≤ 0.9`（单测或构造保证，消除 `LEAF_VERT/CLUSTER_VERT` 中 `aAxis - n*dot` 长度接近 0 的退化卡）。

### 7.5 CPU 树冠自遮蔽与光照色相梯度

- 每棵树收集 `sites` 后，用网格哈希（cell = `max(0.6, crown.r * 0.4)`，键 `ix + ',' + iz` 二维水平格即可，因为射线沿太阳方向三维偏移后算三维点到射线距离）存所有 `sites` 索引：
  - 对每个 `site` 位置 `P` 沿 `L = normalize(sunDir)` 发射一条采样线，5 个采样步距 `t_j = (j + 0.5) * stepLen`（`stepLen = crown.r * 0.36`，`j = 0..4`）：在射线采样点附近查 3×3 相邻二维水平格中的其他锚点 `Q`，若 `Q` 到射线段的垂直距离 `< 0.28`（m，代表叶簇遮挡半径）则 `hits++`；
  - `sunOcc = exp(-hits * 0.18)`（无遮挡 `1.0`，内膛多次遮挡降到 `0.2–0.5`），**每个 `site` 只算一次**（每树几十个到百余个 `sites`，全林总耗时 Node 实测预算 `< 10ms`）；
  - 该 `site` 衍生的所有叶片与卡片继承 `siteSunOcc`（实例间再乘 `±0.05` 小抖动防同锚点完全同值）。
- 实例 `ao`：`ao = clamp(crownAO(crown, px, py, pz) * 0.55 + sunOcc * 0.45, 0.15, 1.0)`（下限 `0.15`，同步更新 `tests/forest.test.mjs` 中原 `ao >= 0.3` 断言为 **`ao >= 0.15 && ao <= 1`**；并加新断言：`high` 下 `leaves` 或 `clusters` 的 `ao` 最大值 `> 0.85`、最小值 `< 0.6`，证明自遮蔽拉开了冠层明暗层次）。
- 色相/明度随 `sunOcc` 变化（替换原 `leafColor` 固定 hue 方式，新增 `sunTintedColor(S, baseHue, sunOcc, rng, opts)`）：
  - `maple`：外冠向阳 `h` 趋近 `8–16`（深绯红），内膛背阴 `h` 趋近 `38–44`（金橙黄）：`hue = lerp(40, 11, smoothstep(0.25, 0.88, sunOcc)) + (rng()-0.5)*9`，去掉旧 7% 孤立亮黄点，饱和 `0.72–0.9`、亮 `0.42–0.56`；
  - `birch`：`hue = lerp(74, 52, sunOcc) + jitter`（内黄绿、外金黄）；
  - `bamboo`：`hue = lerp(102, 78, sunOcc) + jitter`（内翠玉、外嫩绿）；
  - `broadleaf`：`hue = lerp(126, 106, sunOcc) + jitter`（内深翠、外偏青受月光），`color` 亮度乘 `lerp(0.8, 1.15, sunOcc)`；
  - `pine`：色相基本稳定 `138–160`，亮度乘 `lerp(0.78, 1.12, sunOcc)` 突出针叶团立体明暗。
- `buildForest(speciesId, q = 1, water = false, tier = 'high', sunDir = null)`（第 5 参可选）：`sunDir` 为数组或 `Vector3`（取 `.x/.y/.z` 或 `[0],[1],[2]` 兼容），默认 `[-0.4, 0.7, -0.55]`。`world.js` 传 `sh.uSunDir.value`（已归一化）。`buildForest` 不 import Three（用纯数值读分量），保持纯 Node 模块。

### 7.6 各树种骨架形态精修

- **枫 / 阔叶 `crownTree`（去扫帚/伞骨）**：
  - 主干用 `trunkCurve` 一直延伸到全高 `H`（收细到 `r * 0.2`），返回 `{ top, pts, arcS }`；
  - 一级主枝 `nb`：枫 `5–7`、阔叶 `6–8`，按**黄金角螺旋错位**着生在主干 `tAttach ∈ [0.30, 0.66]` 区间：第 `i` 根 `tAttach = 0.30 + 0.36*((i + 0.3 + rng()*0.4) / nb)`，方位角 `a = az0 + i * 2.399963 + (rng()-0.5)*0.5`（主枝从主干侧面不同高度伸出，不再共点放射！）；着生点 `F_i = polyAt(pts, tAttach)`，用曲线 `tubeBezier(F_i, C_i, E_i, ...)` 从 `F_i` 向外上伸展；
  - 枝长包络：冠中下部主枝较长（`L` 乘 `1.0`）、上部主枝较短（`L` 乘 `0.72`），仰角 `el` 下部 `0.45–0.8`、上部 `0.7–1.15`；整体保持 `o.rx / o.h` 冠幅参数（`maple rx [2.7,4.3]` 可略调到 `[2.6,4.1]` 保持紧凑饱满，由实测截图定），`tree.crown` 椭球包围全冠：`crown.y = y + H*0.70`，`crown.r` 取实际最大水平枝展半径的 `0.9` 倍（用实际分支末端统计，比拍脑袋更准，`pickTree` 与 `groundShadowData` 都用 `crown`）；
  - 二级小枝：每条一级主枝 `3` 个不规则位置（`tSub = [0.36 + rng*0.08, 0.62 + rng*0.08, 0.88 + rng*0.06]`，交替左右侧偏角 `±(0.6–1.1)` rad，长度 `L2 = L*(0.38 + rng*0.22)`，`el2` 带向光上翘与 `o.droop` 下垂平衡）+ 主枝末端 1 组末端锚点；二级小枝一律画管（近景用 3 根、远景 `d≥26` 抽 2 根代表管，未画管的二级位置仍留 `branchSites` 节点锚点给内层卡）；
  - 三级细枝（`d < 22` 画管）：**每条二级小枝总共 2–3 条细枝**（明确：不是每个位置 2–4 条！分布在二级小枝参数 `t ∈ {0.38, 0.64, 0.88}` 附近，挑 3 个位置或其中 2 个位置各 1 条，均值 2.5 条），细枝方向在二级枝方向基础上外偏 `±(0.5–1.0)` rad 并带轻微重力下垂；`twigSites` 挂在细枝中末段；
  - 锚点分工（D0 近景树 `level === 0`）：
    - 标记 `outerSites`（三级细枝末端 + 二级小枝外端 `tSub` 末端，数量控制在每棵 D0 树约 **70–110 个**）：放 D0 弯曲单片叶（`nLeaf = round(S.leavesPerCluster * k)`，枫 `10`、桦 `14`、阔叶 `10`），使独立叶片集中在**树冠轮廓边缘和外层细枝梢**（人眼最注意的地方），数量受控（如枫 D0 约 8 棵 × 90 簇 × ~10 叶 ≈ 5–7k 片 → 在 `≤8000` 上限内；桦按 `≤12000` 控制 `outerSites` 上限约 90）；
    - 内层 `sites`（其余节点与内层锚点）铺 `kind = 3` 的 D1 规格小一号（`sizeMul 0.85`）内层叶簇卡，预算 `o.cardBudget` 起调枫 `380`、阔叶 `340`、桦 `sites.length * 0.6`（具体数值实测微调以树冠饱满且不秃为准，受 §7.2 卡片总数上限约束）。
- **松 `pine`**：
  - 轮生枝：枝下高 `h0 = H*(0.34 + rng()*0.08)` 至 `0.96H`，轮距 `hw += 1.0 + rng()*0.4`（约 8–9 轮），每轮 `nb = 3 + Math.floor(rng()*3)`（3–5 枝，均值 4），一轮内方位角 `a0 + i/nb*TAU + jitter(±0.35)`；
  - 枝长包络 `L`：塔形但带逐轮强弱（`L = (0.8 + 3.1*Math.pow(1-levelT, 0.85)) * (0.75 + rng()*0.5)`）；
  - 形态：近景 `d < 16` 用两段链表现“出枝下弯 → 中后段回扬上翘”的松枝折线感，方向加方位扰动 `a` 偏移与中段扭折使不是直辐条；`16 ≤ d < 28` 用单二次贝塞尔弯弧；`d ≥ 28` 单二次贝塞尔 3 环；
  - 二级短侧枝（`d < 24`）：沿一级横枝两侧 `t ∈ [0.38, 0.62, 0.82]` 不规则着生 `2–3` 根短侧枝（长 `0.35–0.85m`，向外斜伸并回扬，`radial=3, n=2`），针叶锚点 `sites` 挂在**侧枝与主枝外半段**（形成松树的扁平云片状枝团，而不是沿主枝均匀串珠）；
  - 顶部 6–8 个顶梢针叶簇；下部保留 2–3 根短小枯枝桩（无叶，`n=2, radial=3`），总计 `trunks.count ≤ 95,000`；
  - D0 针束：`emitPineNeedles` 的 `level=0` 交叉卡改用新针束纹理（`clusterTexture('pine')`）的 `kind=2` 卡片——**注意**：当前 `kind=2` 与 `kind=0/1` 在同一个 `clusters` Mesh 里用同一个 `clusterTexture` 和 `uUvRect` 绘制！若松的 `clusterTexture` 只含 `uUvRect` 子区域针束图，交叉卡复用同一纹理与 `uUvRect` 完全兼容（本来就是叶簇卡贴交叉面），但交叉卡不需要 `CARD_ASPECT` 裁切变形——统一使用 `CARD_ASPECT.pine = 1` 的 `aspect` 与 `uUvRect`，保证交叉卡上的针束比例也不拉伸。`size` 用 `baseCardW`（`~0.42m`）乘 `sizeMul ≈ 1.05`，3 张交叉面可减为 **2 张正交交叉面（`deg = 0, 90`）** 或保留 3 张（60° 间隔）——保留 3 张但尺寸统一 `baseCardW`，实测若 overdraw 偏高或像串珠可改 2 张并在台账记录。
- **桦 `birch`**：
  - 主干白桦带弯曲，约 30% 的 `d < 24` 树从低位（`t=0.06–0.14`）多一根伴生次干（向不同方向斜伸，高为主干 `0.7–0.85` 倍，基部半径 `r*0.6`）——用独立 `trunkCurve` 小偏移实现（注意 `tree.crown` 合并包围两干冠层；`trees` 数组仍一棵树一条记录用于点树落叶与树影）；
  - 一级枝 `nb = 12–16` 沿主干 `t ∈ [0.30, 0.94]` 错开着生（黄金角错位，非严格水平一圈），拱形枝末端下垂；管体 LOD 按 §7.1；
  - **下垂细枝喷雾**（`d < 20` 画细管，`d ≥ 20` 只挂锚点）：每条一级枝沿 `t` 取 `3` 个节点（`0.45, 0.7, 0.95` 加抖动），每个节点向下垂出一条细长弯曲枝（长 `0.4–0.85m`，方向 `(dx*0.35, -0.9, dz*0.35)` 下垂弯管 `n=2, radial=3`，`d < 20` 才画管），垂枝上布置叶簇/D0 锚点（`sites` 项 `d` 取垂枝方向使卡片顺垂枝下垂，`leaf` 用 `'birch'` 互生下垂样式）；D1 标准卡尺寸由 `birch baseCardW ≈ 0.42m` × `sizeMul` 得，彻底消除大棉球卡。
- **竹 `bamboo`（精确竹节对齐与无节侧枝）**：
  - `trunkCurve` 返回 `{ top, pts, arcS }`，其中 `pts` **就是传给 `tubeChain` 生成该竹秆管体的同一组折线采样点**（同一数组或等值数组，`pts.length = 2n+1`），`arcS[i]` 为从该管起点（地下 `y_ground - 0.5`）沿这组折线累计的弧长（计算式与 `emitTube` 的 `s[i]` 逐字相同：`s[i] = s[i-1] + hypot(dx, dy, dz)`）。这样管面任意顶点处插值出的 `uv.y` 与中心线 `arcS` 精确对应。
  - 纯函数 `pointAtArcLength(pts, arcS, s)`（在 `forest.js` 定义并导出供单测）按累计弧长线性插值返回 `[x, y, z]`。
  - 纹理竹节位于 `uv.y = s` 满足 `fract(s / 1.1) == 0` 或 `0.5` 处（因为竹秆 `vBarkUv.y = uv.y / 1.1` 不加 seed 竖直偏移），即 **`s = 0.55 * k`（米）**。
  - 侧枝只生在节上：枚举整数 `k` 使 `s_k = 0.55*k` 对应高度 `pointAtArcLength(..., s_k)[1]` 满足 `(y_world - groundY) / H ∈ [0.40, 0.97]`，对每个这样的节 `k`：
    - `base = pointAtArcLength(pts, arcS, s_k)`（**侧枝精确长在纹理竹节高度上，与竹秆弯曲无关，弧长参数 `s_k` 与管面 `uv.y` 精确一致！**）；
    - 每节 `nb` 根侧枝（`0.55` 概率 2 根、否则 1 根，但受 §7.2 竹管体顶点硬上限约束；若顶点超上限先减 `d<16` 细分叉比例或侧枝管距离阈值）；
    - 侧枝管体仅在 `d < 22` 画，`culm = 0`（片元采 `barkTwigTexture` 平滑竹枝皮，**不画竹节环**）；
  - 竹秆近景 `radial = 10` 且 `bend = 0.85` 挺拔少弯；D0 叶片尺寸按 §5.1 真实竹叶（宽 ~2.15cm、长 ~14.6cm），`leavesPerCluster = 10`，中远景 D1/D2 卡片按新竹喷雾 `baseCardW ≈ 0.34m` 与 D2 `sizeMul 1.25` 铺设并调预算使中景叶幕饱满不稀。

---

## 8. 调试角标 `?fps=1` 与卫生小项

- `index.html` `<head>` 加 `<link rel="icon" href="data:,">`，消除既有 favicon 404，使控制台做到字面 0 error / 0 warning。
- `src/main.js`：
  - 现有 `params`（`new URLSearchParams(location.search)`）处读取 `const showFpsHud = params.get('fps') === '1';`（若现有变量名不同按实际名称，**绝不改 `qParam`**；`autoQuality: !qParam` 原样保留）。
  - 若 `showFpsHud && world`：创建 `<div>` 追加到 `document.body`，样式固定左上（`position:fixed; left:10px; top:10px; z-index:9999; pointer-events:none; padding:4px 9px; border-radius:6px; background:rgba(10,16,12,0.55); color:#dff3d8; font:12px/1.4 ui-monospace,SFMono-Regular,Menlo,monospace; letter-spacing:0.02em;`），每 500ms 通过 `setInterval` 用 `performance.now()` 窗口内 RAF 计数更新（RAF 计数直接挂钩一个轻量 `requestAnimationFrame` 计数器或复用主 `frame` 内自增变量 `frameCount`——直接复用主 `frame` 内 `hudFrames++` 最干净，不额外排 RAF）：
    文本为 `` `${fps.toFixed(0)} fps · ${world.tier} · PR ${world.renderer.getPixelRatio().toFixed(2)} · ${world.renderer.domElement.width}×${world.renderer.domElement.height}` ``。
  - 不带 `?fps=1` 时完全不创建该 DOM，现有 UI 与 `id` 均不变。

---

## 9. 跨文件数据契约核对表

| 契约 | 规定值 / 结构 | 涉及文件 |
|---|---|---|
| `trunks.bark` / `aBark` | itemSize **4**，`[seed, flare, radius, culmFlag]`；竹秆 `1`、竹侧枝 `0`、非竹全部 `1` | `tubes.js`、`forest.js`、`world.js`、`materials.js`、`tests/tubes.test.mjs` |
| `trunks` 其他属性 | `position/normal/uv`（`uv=(u∈[0,1], s=弧长米)`）、`aTree(4)`、`aFlow(2)` 不变；森林 Mesh 变换保持单位阵 | `forest.js`、`world.js` |
| `leaves.params` | `[size, phase, ao, flex]`，`flex=0` 为地面落叶 | `forest.js`、`materials.js` |
| `clusters.params` / `kind` | `params = [size, aspect(=CARD_ASPECT[id]), phase, ao]`；`kind`：`0=D1`、`1=D2`、`2=松D0交叉卡`、`3=D0内层卡` | `forest.js`、`world.js`、`materials.js`（`CLUSTER_VERT` 不声明 `aKind` 或声明不用均可，统一不声明） |
| `SPECIES` 字段 | 移除 `clusterAspect`；`leaf.w` 为 D0/落叶**网格宽**范围、`leaf.aspect` 为 D0/落叶网格高宽比（由 `LEAF_BBOX` 公式算出）；新增 `fallQuadW`（可选） | `forest.js`、`world.js`、`tests/forest.test.mjs` |
| 草 `aParams` / `gpr` | itemSize **4**，`[heightMul, leanYaw, phase, leanAmount]` | `world.js`、`materials.js` |
| `leafTexture` / `clusterTexture` | 返回 `DataTexture`；`colorSpace = NoColorSpace`；`R,G` 局部法线 xy、`B` 明暗/AO、`A` 覆盖率 alpha；`clusterTexture.userData.crop` 存在且 `dv/du ≈ CARD_ASPECT` | `textures.js`、`leafspec.js`、`materials.js` |
| `barkTexture` / `barkTwigTexture` / `groundDetailTexture` / `noiseTexture` | `DataTexture`，`NoColorSpace`；树皮 `R,G` 法线、`B` tone 三档色、`A` AO；各自独立缓存前缀 | `textures.js`、`barkfield.js`、`world.js`、`materials.js`、`glsl.js` |
| `LEAF_FRAG` varyings | `vUv, vColor, vWorld, vNormal, vT, vB, vAO, vTrans, vShadowRecv` 共 9 个；`LEAF_VERT / CLUSTER_VERT / FALL_VERT` 全部声明并写入 | `materials.js` |
| `uUvRect` | 仅 `m.cluster` 与 `m.shadowCluster` 持有（`THREE.Vector4`），`_applyScene` 从 `ctex.userData.crop` 同步设置 `u0, v0, du, dv`；两者 shader 都用同一表达式计算 `vUv` | `materials.js`、`world.js` |
| `uAlphaTest` / `uMipAlphaBoost` | `_applyScene` 中先设 `M.leaf` 与 `M.cluster`，再把同值拷给 `M.shadowLeaf` 与 `M.shadowCluster`；`uTexSize` 同理四处同步 | `world.js` |
| 阴影纹理绑定 | `sh.uShadowMap.value` **恒为 `DepthTexture` 且 `compareFunction === LessEqualCompare`**：实时阴影开且成功时 `=== world.shadowRT.depthTexture`，其余一切时刻 `=== world.shadowFallbackRT.depthTexture`；着色器声明 `uniform sampler2DShadow uShadowMap` 并用 `texture(uShadowMap, vec3)` 采样；**绝不绑 `rt.texture` 或普通 `WHITE_RGBA`** | `world.js`、`shadows.js`、`glsl.js` |
| 共享 GLSL 片段 | `WIND_GLSL`（含 `uTime/uWind/uGust/uWindDir/uFlex` 声明与 `hash12/windStrength/swayOffset`）、`LEAF_DEFORM_GLSL`、`CLUSTER_DEFORM_GLSL` 主/影同源；`COMMON` 内嵌 `WIND_GLSL` 不重复声明 | `glsl.js`、`materials.js` |
| `sunVis` 出现位置 | 只在 `GROUND_FRAG`、`GRASS_FRAG`（`dapple` 在 `glsl.js` 内由 `sunVis` 调用）；`sunShadow` 可在地面/草/树干/叶/簇/水高光使用 | `glsl.js`、`materials.js` |
| 共享纹理缓存释放 | `textures.js` 所有缓存纹理 `world.js` 永不 dispose；`world.js` dispose 自己拥有的几何、`groundShadowTex`、`shadowRT`（通过 `disposeShadowTarget`）；常驻 `shadowFallbackRT` 不随切场景 dispose | `world.js`、`shadows.js` |
| `buildForest` 签名 | `(speciesId, q=1, water=false, tier='high', sunDir=null)`（纯 JS，不 import `three`） | `forest.js`、`world.js` |

---

## 10. 验证方案（除最后用户自己看屏幕外，全程不弹浏览器窗口）

### 10.0 动工前先采基线（Step 0，先于任何 `src/` 修改）

用一次**后台静默 headless Chrome**（不弹窗）在当前 HEAD `35f6bb8` 上采集：
- 视口 `1280×720, deviceScaleFactor: 2`，URL `?scene=<id>&q=high`，断言 `gl.drawingBufferWidth === 2560 && gl.drawingBufferHeight === 1440`；
- 固定相机（`yaw=0, pitch=0.03, reducedMotion=true, fade=0`，隐藏 `#intro` 与 `#ui`）截 5 景 PNG 存 `shots/round2-before/<id>-high-2560.png`；
- 记录 5 景当前 HEAD 的 `2560×1440` GPU 帧耗时中位数（§10.3 `readPixels` 排水法）与 `buildMs`，作为本轮性能提升的真实同分辨率基线。

### 10.1 单元测试（TDD：每个模块先写失败测试再实现）

Node `node --test`（无 DOM）：
1. `tests/leafspec.test.mjs`（新增）：
   - `CARD_ASPECT` 与 `SPECIES` 叶参数公式自洽：用 `LEAF_BBOX` 反算 `S.leaf.w` 与 `S.leaf.aspect` 后，在 `[w0, w1]` 两端点计算画叶宽 `size*LEAF_BBOX.w` 等于目标 `[bw0,bw1]`、画叶长宽比 `(size*aspect*LEAF_BBOX.h)/(size*LEAF_BBOX.w)` 等于 `BLADE_RATIO`（误差 `< 1e-9`）；
   - `clusterSpec(shape)`：确定性 deepEqual；`leaves.length` 在各族区间（枫 80–100、桦 145–180、竹 95–125、松 62–80、阔叶 90–120），细枝端点在窗口内且 ≥92% 叶片附着于细枝；`twigs.length > 0`；`crop` 在 `[0,1]` 内且 `dv/du` 与 `CARD_ASPECT[shape]` 误差 `< 1e-9`；`v0` 为下原点公式 `0.5 - dv/2`；
   - 旋转边界不裁切：按 `boxW/W_win = span`、`boxH/W_win = span*bladeRatio` 计算旋转后矩形在 x/y 的投影半宽/半高，断言 `|x| + projHalfX ≤ 0.5 + 0.002` 且 `|y| + projHalfY ≤ 0.5 + 0.002`；
   - 方向语义：竹 ≥80% 叶 `cos(rot) < -0.1`（朝下扇形），桦 ≥70% 叶 `cos(rot) < 0`；`shade ∈ [0.5, 1.0]` 且非全部相等（有簇内层次）；
   - `baseCardW = targetSpan / meanSpan` 数值落在修订后 §5.1 表格预期区间（枫 `[0.88, 1.1]`、桦 `[0.55, 0.74]`、竹 `[0.62, 0.82]`、阔叶 `[0.88, 1.15]`、松 `[0.85, 1.1]`）；物理目标 `targetSpan` 与 `meanSpan` 在测试中写字面量，禁止引用源码 `spec.targetSpan` 自证。
2. `tests/textures.test.mjs`：保留 `TEXTURE_SIZES` 测试；`clusterLayout` 若保留导出则改测返回 `clusterSpec(shape).leaves`；缓存 key 纯函数 `textureCacheKey` 对 `leaf/bark/barkTwig/cluster/groundDetail/noise` 各 family 在所有树种与 `512/1024` 尺寸下生成的 key **两两不重复**。
3. `tests/barkfield.test.mjs`（新增）：
   - `barkHeightAt` 周期：`u+1` 与 `v+1` 与原点值误差 `< 1e-6`（5 树种 × 30 采样点）；
   - `barkFieldData(species, 128)` 小尺寸快速测试：输出长度 `128*128*4`，法线 `R,G` 范围 `[0,255]`，AO `A ∈ [140, 255]`，首尾相邻像素法线差小于内部平均梯度 + 裕量（无接缝突跳），松 Voronoi `tone` 有裂隙低值与高值分布。
4. `tests/tubes.test.mjs`：更新 `bark.length === buf.count * 4`，检查每环 `bark[3]` 为传入 `radius`（与顶点算出的环半径一致，误差 `< 1e-4`）、`culmFlag` 默认 `1` 传 `0` 时为 `0`；保留接缝 `u` 不回绕、外绕序、位置法线重合测试。
5. `tests/leafgeo.test.mjs`：新增 `clusterCardGeometry` 测试：6 顶点、12 索引、所有 `normal.z > 0.5`、三角形外绕序与顶点法线同向、`uv` 范围 `[0,1]`；保留原 `leafGeometryData` 测试。
6. `tests/terrain.test.mjs`（新增）：`buildGroundGeometry()` 顶点高度等于 `groundY(x,z)`、法线 `y > 0.5` 且单位长、索引数 /3 `< 30,000`、原点 4m 内相邻顶点间距 `< 0.8m`。
7. `tests/forest.test.mjs`：
   - 保留确定性、参数有限、`tree.crown` 契约、`q=0` 卡片非空、溪沟 `litter` 排除；把 `ao` 断言从 `>= 0.3` 改为 **`>= 0.15 && <= 1`**；
   - 管体顶点与实例数预算按 §7.2 表逐项断言（`trunks.count` 五上限、`clusters.count` 五上限、`leaves.count` 五上限）；
   - `ao` 层次断言：`clusters`（或 `leaves` 非空者）的 `ao` 最大值 `> 0.85` 且最小值 `< 0.6`；
   - `kind` 比例断言：按 §7.3 对 `kind=0, 1, 3` 分组，用测试内字面量 `meanSpan`（与 `leafspec` 容差 `<0.004` 交叉核对）计算 `size*meanSpan` 均值，断言与 `targetSpan` 的比值落在 §7.3 规定区间；且所有卡片 `aspect` 等于 `CARD_ASPECT[id]`；
   - 竹节对齐：`buildForest('bamboo', ...)` 的 `litter/...` 之外，直接单测 `pointAtArcLength` 精确插值与竹侧枝管起点位置：检查合并管体中 `culmFlag=0` 管段环起点（每个管第一环中心可由 `position/uv` 或抽函数验证——更简单测导出的纯辅助函数 `bambooBranchBases(pts, arcS, groundY, H)` 返回的所有基点 `y` 满足 `(s)` 为 `0.55` 整数倍且 `(y-groundY)/H ∈ [0.40,0.97]`，若 `bamboo` 内部使用该函数则测试它与实现一致；将该纯函数导出以便 Node 直测）。

### 10.2 静态与构建检查

- `npm test` 全绿、`npm run check` 通过；`npm run build` 成功后立即 `git checkout -- forest-breath.html docs/index.html` 还原产物，不提交构建产物。
- 静态 grep 自检：
  - 无残留 `alphaToCoverage`、`UnrealBloomPass`、`OutputPass`、`unpackDepth(`（除注释/纯函数外）；
  - `uNoiseTex` 声明所在的所有 shader 材质 uniforms 含 `...shared`；
  - `THREE` 源码级核对：`post.js` 中 `acesFilmicExact` 公式与 `node_modules/three/src/renderers/shaders/ShaderChunk/tonemapping_pars_fragment.glsl.js` 的 `ACESFilmicToneMapping` 矩阵与 `exposure/0.6` 逐项一致（在测试中加纯 JS 数值比对：取 10 组典型线性 HDR 颜色与 exposure `0.94/1.0/1.1`，对比 `post.js` 中导出的纯 JS 版 `acesFilmicJS(color, exposure)`（供 `post.js` shader 字符串由同一公式注释或手工同步，测试验证 JS 版与 Three 矩阵公式计算结果一致）——为让测试真检验 shader 公式，导出 `ACES_GLSL_SNIPPET` 字符串与 `acesFilmicJS` 并断言 `ACES_GLSL_SNIPPET` 含矩阵常数与 `/ 0.6` 关键字且 `acesFilmicJS` 与独立参考公式一致）。

### 10.3 后台静默 Retina 性能测试（零弹窗、真实 Metal GPU）

- 临时脚本放在系统临时目录 `/private/var/folders/nm/84gtrjw50mbgh3mmqfb64w5m0000gp/T/opencode/`（不进 git），用 `createRequire` 加载 `@playwright/cli` 的 `playwright`。
- **只启动一个** Chrome 进程：`executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', headless: true, args: ['--use-angle=metal', '--enable-gpu', '--ignore-gpu-blocklist', '--disable-background-timer-throttling', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding']`。**绝不传 `headless: false`，绝不用 `playwright-cli`（它是 headed 常驻浏览器）。**
- 进入任何页面先断言 `WEBGL_debug_renderer_info` 的 `UNMASKED_RENDERER_WEBGL` 包含 `Apple` 或 `Metal`（排除 SwiftShader 软件渲染）；若 headless 默认拿不到 Metal，允许在**仅此一个后台进程**上加 `--headless=new` 等 GPU 参数重试，**仍失败则停下如实报告，不弹有界面窗口**。全程同一时刻只保留 1 个 page，测完即关。
- 视口 `1280×720`、`deviceScaleFactor: 2`。固定机位、`autoQuality=false`、`q=high`，预热后用 `gl.readPixels(0,0,1,1, gl.RGBA, gl.UNSIGNED_BYTE, px)`（默认 framebuffer）阻塞排空 GPU。
- 指标与门禁（五景 `high` 全测）：
  1. **真实像素确认**：每次测量返回 `drawingBufferWidth/Height` 必须严格等于 `2560×1440`、`renderer.getPixelRatio() === 2`（否则测量作废）；
  2. **GPU 帧耗时**：12 帧一组测 6 组取中位数（`w.time` 每组递增模拟风动）**≤ 11.5ms**，报告最小/中位/P80；
  3. `buildMs`（`buildForest` 纯数据时间）**≤ 300ms**；`world.lastApplyMs`（在 `world.js` `_applyScene` 首尾用 `performance.now()` 记录并挂载的同步总耗时字段，包含纹理获取/生成、森林构建、阴影烘焙与地面树影烘焙）**暖缓存（二次切回）≤ 300ms、冷生成（首次）≤ 350ms**（冷生成同时报告数值；常态切场景有 §10.3 后的空闲预暖缓存，见下）；
  4. 穿插重测 `maple` 参考值监控本机负载漂移（漂移 > 15% 时挑系统空闲时段重测，如实记录）。

- **空闲纹理预暖（减轻冷切换卡顿，设计内功能）**：`World` 在场景稳定显示后（非淡雾中、`this.fade < 0.05` 且未暂停报错）通过 `window.requestIdleCallback`（带 `{ timeout: 2000 }` 回退到 `setTimeout(..., 1500)`）在浏览器空闲时按顺序预生成尚未缓存的其他树种纹理（`leafTexture`、`clusterTexture`、`barkTexture`、`barkTwigTexture`——纯 CPU/Canvas 写缓存，不创建 GPU 场景 Mesh、不改当前场景任何 uniform），每轮 idle 回调最多处理一个树种，随后用 `renderer.initTexture?.(tex)`（若 Three r188 有该公开 API——有 `renderer.initTexture(texture)`）把纹理上传 GPU，避免首次切到该树种时临时上传 4 张 1024² 纹理造成帧尖峰。切换场景或 `document.hidden` 时若正在预暖只改 JS 缓存对象不影响当前渲染；页面隐藏时不调度。缓存键已存在则直接跳过（幂等）。

### 10.4 后台静默 E2E 与截图自检（同一 headless 进程内完成，只存 PNG 到磁盘）

1. **15 组场景×画质矩阵** + `autoQuality` 强制降级回退：核对 §2.3 全部 uniform 规则、`medium/low` 下 `leaves=0`、`leaves.count` 与 `kind` 分布规则、`uShadowMap.value` **恒为 `isDepthTexture === true` 且 `compareFunction === LessEqualCompare`**（且非高画质回退时 `=== world.shadowFallbackRT.depthTexture`）。
2. **真实画面阴影存在性验证**（防“uniform 全对但阴影全黑/全亮”）：
   - 在 `high` 固定机位渲染，固定曝光与雾（`uFogDensity` 临时设 `0.001` 仅做本测试读数后恢复），用 `gl.readPixels` 读取画面中几处**已知在树冠投影内**与**旁边阳光直射空地**的地面像素（先用 CPU 根据 `trees` 投影找阴影内/外的点并投影到屏幕像素坐标，或网格扫描画面下半部地面亮度直方图）：断言实时阴影开启时画面地面像素亮度**分布方差与暗像素比例显著存在**（如亮度低于中位数 65% 的地面像素占可见地面像素 `8%–65%`），且将 `uShadowAmount` 从 `0.85` 临时改 `0` 后同帧采样暗部像素亮度显著上升（证明暗部来自实时阴影贴图而非颜色贴图）；
   - 阴影渲染抛异常与 FBO 不完整回退（沿用上一轮模拟法）：不向外抛异常、`uShadowOn=0`、`uGroundShadowAmt=1`、`uDappleAmt=1`、`uShadowMap.value === shadowFallbackRT.depthTexture`、临时 `rt` 已释放；恢复后切场景实时阴影重新开启且 `uShadowMap.value === shadowRT.depthTexture`。
3. **资源泄漏**：连续切场景 30 次后 `renderer.info.memory.geometries` 与 `textures` 与第 5 次后读数完全一致（含纹理缓存命中与 `shadowRT`/`depthTexture` 释放）。
4. **交互与 `?fps=1`**：真实点击开始（音频启动）、淡雾切场景、暂停/继续、点树冠落叶（44 片）、隐藏/显示 UI、`reduced-motion`；`?fps=1` 出现 HUD 且文本含 `PR` 与当前像素尺寸，同时确认 `autoQuality` 在 `?fps=1`（无 `q`）时仍为 `true`；无 `fps` 参数时无 HUD；`favicon` 无 404（全部响应无 404，控制台 **0 error、0 warning**）。
5. **移动端触摸上下文**：`390×844, hasTouch:true, isMobile:true` 自动 `medium`、无 D0、无实时阴影、烘焙树影开、无横向溢出。
6. **对比截图**（全部落盘为 PNG，不自动打开看图软件或浏览器）：
   - 升级前（Step 0 采集的当前 HEAD 2560×1440）与升级后同机位 2560×1440 PNG：五景 `high` 全景各一对；
   - 近景特写对（相机 `pitch` 对准最近 `HEROES` 树中下部冠层与树干，或临时把相机放到固定近景坐标看一枝一叶）：枫、桦、松、竹、阔叶各拍一张升级后特写，专门检验叶簇颗粒大小、单叶法线立体度、树皮法线与皮孔/节环、枝干棱柱是否消除；
   - `medium` 五景截图确认中档不秃、层次自然；
   - 实施者用 `read` 工具逐张审看截图，确认无方片、无棉球团块、无洗白或死黑、阴影方向正确、树叶不糊成塑料球，再交用户验收。

### 10.5 用户真机验收

所有自动化测试、后台静默 Retina GPU 门槛（离屏 RT 逐帧排空测 GPU ms，目标 ≤11.5ms；若 60Hz RAF 稳 60 但 GPU ms 在 11.5–16.7ms 区间则由 §12 实测裁决记录）、E2E 与截图自检通过后，一文件一 commit 提交全部代码，保持 worktree 的 Vite dev server 在 `http://127.0.0.1:5197` 可用（若已停则后台静默启动），请用户**在自己日常 Chrome** 打开：

`http://127.0.0.1:5197/?scene=maple&fps=1`（不带 `q` 参数，自动画质照常工作）

看左上角 HUD 的真实 `fps / PR / 像素尺寸` 与五景效果。只有用户确认满意后才走 `finishing-a-development-branch` 流程（PR / 合并 / 清理 worktree 均先问用户）。

---

## 11. Builder-check 11 项问题的处理记录（均已在上文定案）

1. **WebGL2 深度纹理过滤与 sampler 规范冲突** → 定案 `sampler2DShadow` + `compareFunction = LessEqualCompare` + `LinearFilter` + 4 tap 硬件 PCF；所有非实时阴影时刻绑定**常驻 4×4 预清深度 1.0 的 `shadowFallbackRT.depthTexture`**（同样 `LessEqualCompare` + `LinearFilter`），不绑普通 `WHITE_RGBA`，不用 `LinearFilter + sampler2D` 的非法组合（§6.1）。
2. **`uShadowMap` 未改绑 `rt.depthTexture` 的遗漏** → 明确写入 `_buildSunShadow` 步骤与 §9 契约表（`sh.uShadowMap.value = rt.depthTexture`），并在 E2E 加绑定对象断言 + 真实地面像素明暗/扰动 `uShadowAmount` 对照断言（§6.1、§10.4）。
3. **叶簇卡尺寸链数学不自洽 / `crop` 漏因子与 UV 原点 / aspect 双真源** → 定义 `leaf.span` 为画叶宽占卡宽比例、`ctx.scale` 像素盒直接由 `span*W_win` 推出，严格证明 `leafWorldW = size*span`（`crop` 精确消去）；`crop` 由 `CARD_ASPECT` 固定宽高比直接导出（`u0 = 0.5-du/2, v0 = 0.5-dv/2` 下原点），`CARD_ASPECT` 放纯模块 `leafspec.js` 为唯一真源、从 `SPECIES` 删 `clusterAspect`；`kind` 显式区分 `0(D1)/1(D2)/2(松D0交叉)/3(D0内层)`，单测直接测生成实例 `size*meanSpan`（§5.1、§7.3）。
4. **纹理缓存键撞车** → 所有纹理族强制独立前缀（`leaf:` 也改为带前缀），`clusterSpec` 独立 Map，配单测两两不撞键（§5.2）。
5. **管体顶点预算与骨架参数冲突 / 细枝口径歧义** → 用 Node 实测树距离分箱 + LOD 表理论核算重新定了五树种硬上限（松 `95k`、竹 `62k`、枫 `34k`、桦 `36k`、阔叶 `38k`），明确“每二级小枝共 2–3 条细枝”，明确超预算时的削减顺序（先砍远枝距离阈值/远小枝根数，不动近景圆度和曲线弯度），补全五树种上限单测（§7.1–7.2）。
6. **D0 `w/aspect` 数值缺失与落叶/飘叶联动** → `SPECIES.leaf.w` 与 `aspect` 由 `LEAF_BBOX` 与目标真实叶宽/长宽比公式计算，五树种数值表齐全；落叶用同一 `S.leaf` 尺寸自动真实化，飘叶用独立 `fallQuadW`（删除旧 `aspect>2` 放大因子）（§5.1）。
7. **阴影投射与主材质姿态不一致** → 抽取共享 `WIND_GLSL / LEAF_DEFORM_GLSL / CLUSTER_DEFORM_GLSL` 供主/影顶点着色器同源调用（含 V 折 `z*size`、簇颤动扭转、`swayOffset`），烘焙帧 `uTime` 相同故烘焙瞬间 100% 对齐；明确接受静态阴影不逐帧重渲的残余摆动偏移，通过 `swayOffset` 幅度乘 `0.55` 收敛到半影内（§6.2、§6.6）。
8. **旧测试 `ao >= 0.3` 冲突** → 明确把 `tests/forest.test.mjs` 的 `ao` 断言更新为 `0.15..1` 并补充“内膛暗、外冠亮”的分布差异断言（§7.5、§10.1）。
9. **`CompositePass` 双重曝光 / `uBloomMix` 未定义 / 重建初值** → 删除 `uBloomMix`；`acesFilmicExact(hdr, uExposure)` 内部只做一次 `color *= uExposure/0.6`，外部不再先乘 `uExposure`；在 `_applyScene`、`resize` 创建后、`update` 渲染前三处同步 `uExposure` 与 `uBloomStrength`（§4.2–4.3）。
10. **树皮竖向无缝与竹节对齐算错** → 高度场全部用周期取模晶格/Voronoi/环绕节相位使 `u` 与 `v` 双向严格周期（法线差分也环绕索引），单测双向周期误差 `<1e-6`；竹 `vy` 不加 seed 偏移；竹侧枝基点用 `pointAtArcLength(pts, arcS, s=0.55*k)` 精确弧长定位在纹理节环上，配纯函数单测（§5.3、§6.4、§7.6）。
11. **冷/暖 `_applyScene` 预算与“升级前”截图版本不一致** → 区分 `buildMs ≤ 300ms`、暖 `_applyScene`（`lastApplyMs`）`≤ 300ms`、冷 `_applyScene ≤ 350ms` 并配 `requestIdleCallback` 空闲预暖纹理缓存；动工前先采当前 HEAD `35f6bb8` 在 `2560×1440` 的基线图与 GPU 耗时，不再混用旧 `shots/baseline/`（§1.1、§10.0、§10.3）。

## 12. 留给实现者的自主空间（不必再回头问用户的细节）

- Canvas 笔触细节（裂片曲线具体弯度、叶脉条数、树皮噪声种子、苔藓斑块形状）在不改变本文纯函数接口、通道语义、周期连续性、`span`/`crop`/`bladeRatio` 契约与目标尺寸前提下可自由调整。
- 卡片预算 `cardBudget`、D1/D2 数量倍率、`uNormalStrength / uSheen / uAlphaTest` 在达到视觉饱满度与 §7.2 实例数硬上限、§10.3 GPU `≤11.5ms` 硬门槛的前提下可实测微调，最终定值记录到 `.superpowers/sdd` 台账。
- `LightBloomPass` 的上下采样滤波核（4 点盒式或 9 点 tent）与级数（3 或 4 级）可在起始 mip 不超过 `1/4` 分辨率前提下微调。
- 若 Three r188 的 `renderer.initTexture` 对带自定义 `colorSpace` 的 `DataTexture` 有额外约束，空闲预暖可只调 `renderer.initTexture` 做可用性检查后跳过或保留缓存由首次使用时上传，不影响正确性。

### 12.1 终审修订记录（独立代码审查后正式裁决）

1. **喷雾单卡叶数、`targetSpan` 与 `baseCardW`**：为了在纯程序纹理、无外部资产前提下消除“大纸片/棉球”观感并保持单叶真实物理尺寸（枫叶宽 ~14cm、桦叶宽 ~4.2cm、竹叶宽 ~2.2cm/长 ~14cm、阔叶 ~9.5cm、松针束扇宽 ~7.5cm/针长 ~15cm），单卡喷雾采用更多小叶片（90/160/110/105/60）而非 16–30 片大叶，卡宽相应为 0.87/0.67/0.76/1.12/1.26m；松近景单束针叶由 `kind=2` 交叉卡承担，`kind=2` 尺寸定为 `0.75 * baseCardW`（均值 ~0.95m，测试字面量上限 `<1.05m`）。
2. **实例预算与 `NON_HIGH_SCALE`**：`high` 档 `SPRAY_COUNT_SCALE` 按有效投影叶面积闭环标定（枫 100%、松 100%、桦 ~155%、竹 ~104%、阔叶 ~91% 相对基线），对应 §7.2 修订后的 high 实例上限；非 high 档改用独立 `NON_HIGH_SCALE`（枫 0.85、松 1.05、竹 0.58、桦 2.4、阔叶 1.35），避免高画质密度外溢到移动端 `medium`（medium 实测卡片数与硬上限见 §7.2）。
3. **细枝与叶片坐标统一缩放**：`twigs` 只除一次 `aspect`；细枝端点与叶片附着点按同一 `k` 缩放，同时满足窗口不裁切与 ≥92% 叶片几何附着（替代原逐叶独立夹取造成的枝叶错位）。

### 12.2 终审后视觉归因与最终定案（代码/测试同步依据）

1. **细枝线段铺卡取代水平悬空环**：原 `emitCardsDense` 对 `layer>=1` 将卡片置于距锚点 `0.32–0.56m` 的水平随机环（`ringR` 从 `0.06` 跳到 `0.32` 形成环心空洞），且按 `(i*7)%n` 取样混叠，造成“细枝光杆 + 悬空叶团/棉球”。现改为：洗牌后轮询分配使各锚点卡数差 ≤1，每个锚点领有一段真实枝条/细枝子线段 `seg`，卡片在 `seg` 上按 `j` 分层取 `u` 并加厘米级微抖动（≤0.07m 范围），测试断言锚点分卡差 ≤1、全部卡距所属线段 ≤0.12m、同锚点卡沿线段跨度 ≥0.45。`crownTree`（枫/阔叶）、桦、松、竹均补齐一级枝外段与枝端的 `seg` 锚点包住枝干。
2. **簇卡叶尖世界朝向物理契约**：`clusterTexture` 中桦/竹叶尖在卡面基向量中沿 `-b`（`rot≈π`），若 `ax`（决定 `b`）沿向下的 `site.d` 会使世界叶尖朝天（实测桦平均世界叶尖 y 高达 `+0.676`）。现 `emitCard` 对桦/竹令 `ax` 取期望下垂叶尖方向的反向（桦 `y≈-0.88` 朝下偏外、竹朝外下方），枫/松/阔叶沿 `+b`（松额外取向外上方云枕朝向与团簇外法线避免水平薄饼）；单测断言 `buildForest` 全树簇卡平均世界叶尖 y：桦 `< -0.25`、竹 `< -0.2`、枫/松/阔叶 `> -0.12`。
3. **松针原语真针化**：原 `rawPineFascicle` 7 个多边形共基发出、角度间隔 10° 且半宽 `0.052`（针间距小于针宽），几何并集即为掌状阔叶。改为沿细枝轴两侧交替着生 20 根细长微弯针，D1 卡上实测针长 ~8–9cm、平均针宽 ~1.7mm、细长比 L²/A ≥30（测试下限 30），配保覆盖的轻量 `mipBoost=0.06`（保留 `dFdx/dFdy` 在 `discard` 前的标准 alpha-test 以保持针尖毛刺感；曾对比试验哈希 alpha 覆盖采样，FXAA 平滑后仍偏团块且软化了针尖外缘，A/B 对比后弃用）。
4. **溪流 shader 物理重写**：原 `WATER_FRAG` 各向同性噪声法线斜率过大（`±0.35`）且 `fres` 幂次低、低仰角混亮地平线，导致溪面布满奶白色亮斑。改为顺流各向异性细波纹、小波斜率、Schlick 五次方 Fresnel（`F0=0.03`）、低仰角反射两岸树荫/高仰角反射天光、太阳高光集中于 `rs^256` 细闪点（配少量 `rs^64` 柔光），实测截图白色浮斑完全消除。
