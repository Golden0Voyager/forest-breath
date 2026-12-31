# Practice Presets and Session Loop Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在保留自由森林体验的同时，增加三个一键练习预设、上次组合入口、统一会话状态以及含实际时间与呼吸轮次的结束页。

**Architecture:** `src/config/practices.js` 提供纯配置和存储校验，`src/session.js` 提供不依赖 DOM 的会话状态与统计。`src/main.js` 将会话状态映射到现有 AudioEngine、BreathGuide 和 World；UI 只渲染配置与 summary。

**Tech Stack:** 原生 JavaScript ES modules、Three.js、Web Audio、Node `node:test`、Vite；不新增依赖。

**Spec:** `docs/superpowers/specs/2026-12-31-practice-sessions-design.md`

## Global Constraints

- 基线为 `main` / `d108017110118c3a4b265578ff072e54d012bb9c`；若基线已移动，先记录新 SHA 并确认设计仍适用。
- 在 `.worktrees/feat-practice-sessions` 的 `feat/practice-sessions` 分支实施；确认 `git check-ignore -q .worktrees` 成功。
- Python 不涉及；Node 使用现有 npm 工具链，不安装新运行时或开发依赖。
- 沿用 `forest-breath:v1`，只新增 `lastSession`；旧字段与八种呼吸微调行为保持有效。
- 所有启动操作必须在原用户点击调用栈中执行 `engine.start()`。
- 实际练习时间排除暂停与结束淡出；切换场景不清空会话；修改时长从当下重新倒计时。
- 每个文件单独提交，英文提交信息块在前、中文摘要在后；禁止 `git add .`。
- 每个功能先写失败测试并保存红色输出，再写最小实现；重构任务用现有测试和真实浏览器证明行为不回归。
- 未经协调者明确授权，不 push、不合并、不创建 PR、不删除远端分支。

## Review Focus

- 快速重复暂停、恢复、结束：非法状态转换不得增加时间或重复显示结束页；Task 2 状态测试、Task 7 浏览器测试。
- 后台一次跨越多轮呼吸：按 run 的 round 差值累计，不漏掉首次大读数；Task 2 大跳转测试。
- 损坏或旧版 localStorage：整条非法 `lastSession` 隐藏，其余设置继续读取；Task 1 校验测试、Task 7 存储测试。
- 无呼吸或中途关闭呼吸：定时仍结束，结束页隐藏呼吸统计；Task 2、Task 5、Task 7。
- 暂停同步回归：现有 `tests/world-render.test.mjs` 对 `world.paused = paused` 和 `world.paused = false` 的约束继续成立；Task 3 全量测试。
- 移动窄屏与矮屏：首屏和结束页可滚动、无横向溢出，键盘焦点可见；Task 4、Task 5、Task 7。

---

### Task 1: 练习预设与上次配置校验

**Files:**
- Create: `src/config/practices.js`
- Create: `tests/practices.test.mjs`
- Modify: `scripts/check.mjs`

**Interfaces:**
- Produces: `SESSION_MINUTES = [5, 10, 15, 20, 30, 45]`。
- Produces: `PRACTICE_PRESETS`，精确包含 `quickRelax(bamboo/relax/5)`、`squareFocus(birch/square/10)`、`sleepExhale(pine/longExhale/20)`。
- Produces: `practiceById(id) -> preset|null`、`configFromPreset(id) -> {presetId,sceneId,breathId,minutes}|null`。
- Produces: `normalizeLastSession(raw) -> config|null`；合法 `breathId: null` 保留，非法 `presetId` 归一为 `null`。
- Produces: `practiceDescription(config) -> string`，例如 `白桦溪畔 · 方形呼吸 · 10 分钟`，无呼吸时使用 `无呼吸引导`。

- [ ] **Step 1: 写失败测试并保存红色证据**

在 `tests/practices.test.mjs` 用 `node:test` 和 `assert/strict` 覆盖：

```js
assert.deepEqual(SESSION_MINUTES, [5, 10, 15, 20, 30, 45]);
assert.deepEqual(configFromPreset('squareFocus'), {
  presetId: 'squareFocus', sceneId: 'birch', breathId: 'square', minutes: 10,
});
assert.equal(configFromPreset('missing'), null);
assert.equal(practiceDescription(configFromPreset('quickRelax')), '竹林晨风 · 放松 · 5 分钟');
assert.deepEqual(normalizeLastSession({ presetId: 'bad', sceneId: 'pine', breathId: null, minutes: 20 }), {
  presetId: null, sceneId: 'pine', breathId: null, minutes: 20,
});
```

再参数化验证 `null`、数组、未知 scene/breath、0、7、60、`Infinity`、字符串时长和缺字段都返回 `null`；三个预设均满足设计表。

- [ ] **Step 2: 运行测试确认因模块缺失而失败**

Run: `node --test tests/practices.test.mjs`
Expected: FAIL，无法找到 `../src/config/practices.js`；保存完整输出。

- [ ] **Step 3: 实现纯配置模块**

在 `src/config/practices.js` 导入 `SCENES` 与 `BREATH_PATTERNS`，只使用现有 ID 校验。`configFromPreset` 返回新对象，避免调用方改写预设；`normalizeLastSession` 不修改输入。

- [ ] **Step 4: 验证绿色并提交测试与实现**

Run: `node --test tests/practices.test.mjs`
Expected: 全部 PASS。

按一文件一提交依次提交 `tests/practices.test.mjs`（test，红色证明）和 `src/config/practices.js`（feat，绿色实现）。英文块在前，中文摘要在后。

- [ ] **Step 5: 扩展配置自检并证明能拒绝坏预设**

在 `scripts/check.mjs` 校验预设 ID 唯一、scene/breath 存在、时长属于 `SESSION_MINUTES`，并把预设数量加入成功输出。

先临时把 `squareFocus.minutes` 改为 `7`：

Run: `npm run check`
Expected: 非零退出并明确指出 `squareFocus` 时长非法。立即恢复为 `10`，再跑 `npm run check`，Expected: exit 0。保存两次输出并提交 `scripts/check.mjs`。

### Task 2: 会话状态、有效时间与轮次统计

**Files:**
- Create: `src/session.js`
- Create: `tests/session.test.mjs`

**Interfaces:**
- Consumes: Task 1 的 config 形状。
- Produces: `PracticeSession`，公开 `status`、`config`、`summary`。
- Produces: `start(config, now)`、`configure({sceneId,breathId,presetId=null})`、`setDuration(minutes,now)`、`pause(now)`、`resume(now)`、`remaining(now)`、`finish(now)`、`completeEnding()`。
- Produces: `beginBreathRun(runId,breathId)`、`updateBreath(runId,round)`。
- `now` 单位为毫秒；`remaining` 返回秒或 `null`；`finish()` 返回 `{elapsedSeconds,totalRounds,breathRounds,config}` 并进入 `ending`。

- [ ] **Step 1: 写状态与时间失败测试**

覆盖以下精确场景：

```js
const s = new PracticeSession();
s.start({ presetId: 'quickRelax', sceneId: 'bamboo', breathId: 'relax', minutes: 5 }, 1000);
assert.equal(s.remaining(1000), 300);
s.pause(61000);
assert.equal(s.remaining(161000), 240);
assert.equal(s.status, 'paused');
s.resume(161000);
assert.equal(s.remaining(162000), 239);
```

另写测试：非法重复 `pause/resume/completeEnding` 不改变时间；`setDuration(5, now)` 保留已积累时间并从当下提供 300 秒，`setDuration(0,now)` 返回 `null`；`start` 重新开始会清零时间与统计。

- [ ] **Step 2: 写结束幂等与呼吸统计失败测试**

- running 0–60 秒、paused 60–160 秒、resume 后 160–260 秒，`finish(260000)` 的 `elapsedSeconds === 160`。
- finish 后推进时间并再次 finish，summary 引用或值保持一致；`completeEnding()` 后状态为 `ended`。
- run 1 `square` 更新到 7；run 2 `coherent` 首次直接更新到 3；run 3 `square` 更新到 2，则总数 12、`square === 9`、`coherent === 3`。
- 同一 run 重复 `updateBreath(id,7)`、随后 `updateBreath(id,6)` 不增加；未知 run ID 不混入当前 run；大读数 `1000` 按差值计入。

- [ ] **Step 3: 运行测试确认红色**

Run: `node --test tests/session.test.mjs`
Expected: FAIL，无法找到 `../src/session.js`；保存输出。

- [ ] **Step 4: 实现最小状态机**

内部用 `activeStartedAt`、`accumulatedMs`、`deadlineActiveMs` 和当前 breath run。只在 `running` 累加当前区段；`finish` 先冻结时间再构造 summary。`updateBreath` 只接受当前 run 的有限非负 round，并累计 `max(0,floor(round)-lastRound)`。

- [ ] **Step 5: 验证并提交**

Run: `node --test tests/session.test.mjs && npm test`
Expected: 新测试全 PASS，既有测试无回归。

依次独立提交 `tests/session.test.mjs` 和 `src/session.js`。

### Task 3: 将现有自由进入流程接入会话状态

**Files:**
- Modify: `src/main.js`
- Test: `tests/session.test.mjs`
- Test: `tests/world-render.test.mjs`

**Interfaces:**
- Consumes: Task 2 `PracticeSession` 全部接口。
- Produces: `window.__forest.session` 只读 getter，供浏览器验收读取真实状态与 summary。
- Produces: 每次 `BreathGuide.start` 对应的单调递增 `breathRunId`。

- [ ] **Step 1: 记录重构前基线**

Run: `npm run check && npm test`
Expected: exit 0、133 项基线加本分支新增测试全部通过。

用真实浏览器走原自由进入、暂停/恢复、设置 5 分钟、继续聆听流程，记录当前行为作为对照。

- [ ] **Step 2: 用一个 PracticeSession 替换重复状态**

在 `src/main.js` 删除 `pausedAt`、`timerEnd`、`lastTimerMin`、`ending` 的独立管理；保留应用级 `started`。创建当前自由配置 `{presetId:null,sceneId:current.id,breathId:store.breath||null,minutes:0}` 并启动会话。

所有用户切换场景、呼吸和时长的路径同步 `configure` / `setDuration`；有效定时配置调用统一 `rememberSession()`，自由与不限时不覆盖上次定时记录。

- [ ] **Step 3: 同步暂停、世界和每帧倒计时**

`togglePlay` 调用 session pause/resume，再用局部 `const paused = session.status === 'paused'` 同步 `world.paused = paused`；restart 继续显式 `world.paused = false`，满足旧测试。

每帧先 `updateBreath`，再读取 `remaining(now)` 更新 UI 并补查到期。另设唯一的 `scheduleSessionFinish()`：按剩余时间安排结束 timeout，在暂停、修改时长、restart 时取消并重排，用递增会话代数令牌忽略旧回调；`visibilitychange` 回到可见时立即补查。`world.onTap` 与切场景 guard 读取会话状态。

- [ ] **Step 4: 接入跨 run 呼吸统计**

`startBreathGuide` 在停止旧 guide 前同步旧 round，随后取消 cue、递增 runId、启动 guide 并 `beginBreathRun`。finish 必须在 `setBreath(null,{persist:false})` 前捕获最后一帧 round 和 summary。

- [ ] **Step 5: 验证原流程不回归并提交**

Run: `npm run check && npm test`
Expected: 全 PASS，尤其 `world-render.test.mjs`。

真实浏览器确认自由进入、暂停冻结、恢复、定时修改与继续聆听；控制台 0 error。独立提交 `src/main.js`。

### Task 4: 首屏三个预设与继续上次练习

**Files:**
- Modify: `index.html`
- Modify: `src/ui/ui.js`
- Modify: `src/main.js`
- Modify: `src/style.css`
- Test: `tests/practices.test.mjs`

**Interfaces:**
- Consumes: Task 1 的预设、description、normalize；Task 3 的会话启动函数。
- Produces: `#practice-list`、`#btn-last-session`、`#last-session-description`。
- Produces: UI handlers `onPractice(id)`、`onLastSession()`；原 `onStart` 继续表示自由进入。

- [ ] **Step 1: 记录界面红色证明**

在真实浏览器首屏断言三个预设和继续入口尚不存在，保存 `document.querySelectorAll('#practice-list [data-practice]').length === 0` 的结果。配置单测保持对三个显示文案的断言。

- [ ] **Step 2: 增加首屏语义结构**

在 `index.html` 的 intro 中加入练习区、三个按钮的容器和默认 hidden 的继续按钮；保留 `#intro-scenes` 与 `#btn-start`，把自由按钮文案改为「自由进入」。结束页结构本任务不改。

- [ ] **Step 3: 构建卡片与启动回调**

`UI._buildPractices()` 根据 `PRACTICE_PRESETS` 创建原生按钮和 description，并设置 `button.dataset.practice = p.id`；`setLastSession(config)` 控制继续按钮及文案；`showFatal` 禁用 intro 内全部启动按钮。

`main.js` 将 preset/last/free 都汇入一个配置化启动函数，仍在点击调用栈里先 `engine.start()`。启动后一次性应用 scene、breath、minutes 与 presetId，避免中间的用户变更路径误清 presetId。

- [ ] **Step 4: 完成响应式样式并验证**

`src/style.css` 复用现有 intro/scene-card 视觉语言；390×844 和 844×390 无横向溢出，矮屏可纵向滚动，键盘焦点清楚。

真实浏览器验证：点击方形专注后场景为 birch、breathId 为 square、剩余约 10:00；微调后的方形四段时长仍生效。刷新后点击继续上次，按组合从头开始；损坏 `lastSession` 时入口隐藏且旧 master/breathPatterns 可用。

- [ ] **Step 5: 运行检查并逐文件提交**

Run: `npm run check && npm test`
Expected: 全 PASS。

按 `index.html`、`src/ui/ui.js`、`src/main.js`、`src/style.css` 顺序独立提交；测试若有新增也独立提交。

### Task 5: 结束统计、再来一次与继续聆听

**Files:**
- Modify: `tests/practices.test.mjs`
- Modify: `tests/session.test.mjs`
- Modify: `src/config/practices.js`
- Modify: `index.html`
- Modify: `src/ui/ui.js`
- Modify: `src/main.js`
- Modify: `src/style.css`

**Interfaces:**
- Produces: `formatPracticeTime(seconds) -> 'mm:ss'`，负值按 0，分钟可超过 99。
- Produces: `formatBreathRounds(breathRounds) -> string`，按对象插入顺序输出 `方形呼吸 8 轮 · 共振呼吸 3 轮`。
- Consumes: Task 2 summary；UI `showEnd(summary)` 只接收数据，不自行计算时间。

- [ ] **Step 1: 添加格式化失败测试**

```js
assert.equal(formatPracticeTime(0), '00:00');
assert.equal(formatPracticeTime(600.9), '10:00');
assert.equal(formatPracticeTime(6000), '100:00');
assert.equal(formatBreathRounds({ square: 8, coherent: 3 }), '方形呼吸 8 轮 · 共振呼吸 3 轮');
assert.equal(formatBreathRounds({}), '');
```

在 session 测试补充无呼吸 summary：`totalRounds === 0`、`breathRounds` 为空。

- [ ] **Step 2: 运行新增测试确认红色**

Run: `node --test tests/practices.test.mjs tests/session.test.mjs`
Expected: 格式化函数缺失导致 FAIL；保存输出。

- [ ] **Step 3: 实现格式化和结束页**

在 `src/config/practices.js` 实现两个纯函数。`index.html` 增加实际时间、总轮次、分模式轮次元素。`UI.showEnd(summary)` 填充时间；无呼吸时隐藏呼吸行。`main.js` 在淡出前把 summary 传给 UI，再来一次使用刚结束的 config 并清零，继续聆听使用同 scene/breath、minutes 0 的新会话。

- [ ] **Step 4: 验证统计与重复结束**

Run: `node --test tests/practices.test.mjs tests/session.test.mjs && npm test`
Expected: 全 PASS。

真实浏览器用 `window.__forest.finish()` 触发既有调试入口：结束页只出现一次，暂停时长和淡出时长不计入；多模式统计顺序正确；再来一次归零，继续聆听显示不限时。控制台 0 error。

- [ ] **Step 5: 逐文件提交**

按测试、格式化实现、HTML、UI、main、CSS 的顺序，每个文件独立提交。

### Task 6: 使用文档与单文件构建

**Files:**
- Modify: `README.md`
- Modify: `forest-breath.html`（仅构建生成）

**Interfaces:**
- Consumes: Task 1–5 的最终行为。

- [ ] **Step 1: 更新使用说明**

`README.md` 增加三个预设、继续上次、自由进入、实际时间与分模式轮次的说明；明确继续上次是重新开始相同组合，不恢复进行中的时钟。

- [ ] **Step 2: 完整构建并检查产物**

Run: `npm run check && npm test && npm run build`
Expected: 配置含 3 个练习预设；全部测试通过；Vite 和 standalone 均 exit 0。

用浏览器打开构建后的 `forest-breath.html`，复验一个预设和结束统计。独立提交 README 和 `forest-breath.html`；`dist/` 已忽略，不强行加入。

### Task 7: 最终验收与交付

**Files:**
- Modify: `HANDOFF.md`
- Modify: `TASKS.md`
- Modify only if evidence exposes a defect: 对应实现与其测试文件。
- Verify all Task 1–6 files.

**Interfaces:**
- Consumes: 完整功能分支。

- [ ] **Step 1: 跑桌面真实浏览器全流程**

在可用端口启动 `npm run dev -- --host 127.0.0.1 --port 5198`；若端口被占用，记录并换端口，不结束既有进程。

逐项验证设计文档的 7 个验收场景，包括虚拟时钟或完整 5 分钟自动到时、后台大跳转、暂停、模式切换、无呼吸、重开、继续、刷新持久化、旧存储和坏存储。390×844、844×390 检查溢出与键盘操作，控制台 0 errors / 0 warnings。

- [ ] **Step 2: 单独记录真机门槛**

有真实设备时，在 iPhone Safari 与 Android Chrome 各完成启动、后台切换、暂停恢复和至少 10 分钟运行，记录设备、OS、浏览器、音频连续性、FPS/发热和异常。没有设备时明确写「未验证」，由协调者保留验收任务，不用桌面模拟替代。

- [ ] **Step 3: 运行完整门禁并记录结果**

Run: `npm run check && npm test && npm run build`
Expected: exit 0；记录测试总数、构建文件大小和实际输出。

- [ ] **Step 4: 更新最终交接文档**

把仍停留在 PR #5 待审阅的 `HANDOFF.md`、`TASKS.md` 更新为本分支实际状态，写入已完成的实现、浏览器证据、门禁结果、真机是否可用及剩余事项。不要写尚未发生的 push、PR 或真机结果。两个文件分别提交。

- [ ] **Step 5: 最后编辑后复验并检查工作区**

Run: `npm run check && npm test && npm run build && git diff --check main..HEAD`
Expected: 全部 exit 0，构建后无未提交变化。

Run: `git status --short`、`git worktree list`、`git log --oneline main..HEAD`
Expected: 所有需要的文件均已独立提交，没有测试日志、截图或临时脚本残留。

按交付简报返回文件与提交、门禁输出、红绿证据、工作区状态和交接摘要。保持分支与 worktree，等待协调者决定集成。


