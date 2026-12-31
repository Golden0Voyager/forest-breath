# Portable Execution Brief · Forest Breath v1.1 Practice Sessions

本简报可独立交给下游编码 agent。目标是实施已经选定的「练习预设与会话闭环」，不需要访问原聊天。

## 1. Goal & Exact Targets

- **Repository & Base**: `/Users/hainingyu/Code/forest_breath`，基线 `main` / `d108017110118c3a4b265578ff072e54d012bb9c`。若基线已移动，先暂停并报告新 SHA，不自行 rebase。
- **Approved design**: `docs/superpowers/specs/2026-12-31-practice-sessions-design.md`。
- **Implementation plan**: `docs/superpowers/plans/2026-12-31-practice-sessions.md`。严格按 Task 1–7 执行，遵循其中的接口、精确预设值、测试和提交顺序。
- **Primary code targets**:
  - Create `src/config/practices.js`：`PRACTICE_PRESETS`、`SESSION_MINUTES`、配置校验与显示格式化。
  - Create `src/session.js`：`PracticeSession` 状态机、有效练习时间、倒计时和跨 run 轮次统计。
  - Modify `src/main.js`：把音频、呼吸、世界和定时接入统一会话。
  - Modify `src/ui/ui.js`、`index.html`、`src/style.css`：练习卡片、继续上次、结束统计和响应式布局。
  - Create `tests/practices.test.mjs`、`tests/session.test.mjs`；保留并满足现有测试，包括 `tests/world-render.test.mjs` 的暂停同步约束。
  - Modify `scripts/check.mjs`、`README.md`、`HANDOFF.md`、`TASKS.md`、`forest-breath.html`。
- **Exact presets**: `quickRelax = bamboo / relax / 5 分钟`；`squareFocus = birch / square / 10 分钟`；`sleepExhale = pine / longExhale / 20 分钟`。
- **Cross-Repo Dependencies**: None。不得修改 `auto_training` 或其他仓库。

## 2. Resource Ownership & Guardrails (Critical)

- **Writable Targets**: 仅新 worktree `/Users/hainingyu/Code/forest_breath/.worktrees/feat-practice-sessions` 中上述文件，以及构建自动生成的已忽略 `dist/`。浏览器测试只使用独立临时 profile 的 localStorage。
- **Plan transfer**: 三份 Markdown 目前位于主 checkout，可能处于未跟踪状态。创建 worktree 后，将设计、计划和本简报从主 checkout 的绝对路径复制到 worktree 相同路径，分别作为最先三个文档提交；不要依赖它们自动出现在 worktree。
- **Strictly Read-Only**: 主 checkout、其他 worktree、远端仓库、用户现有浏览器 profile，以及所有未列入目标的文件。不得读取或打印 `.env`、密钥、cookie 或凭据文件。
- **Pre-Write Gates**:
  - 在主 checkout 运行 `git status --short --branch`、`git rev-parse HEAD`、`git worktree list`；有未预期改动或分支已存在时停止并报告。
  - 运行 `git check-ignore -q .worktrees`，只有 exit 0 才能创建 worktree。
  - 不运行 `git stash`、`git reset --hard`、强制删除、force push，不清理其他 agent 的文件。
  - 不新增依赖，不修改 `package.json` 或 lockfile。
- **Remote actions**: 不 push、不 merge、不创建 PR、不删除远端分支。完成后保留分支与 worktree供协调者审阅。
- **Exclusive Time Windows & Daemons**: 无系统 daemon、数据库或定时任务。开发服务器优先绑定 `127.0.0.1:5198`；先用 `lsof -nP -iTCP:5198 -sTCP:LISTEN` 检查，占用时换新端口并记录，不结束既有进程。只停止自己启动的服务器。

## 3. 3C Concurrency & Handoff Mode (Pick Exactly One)

**[SERIAL]**

按单个子 agent 串行修改本仓库执行。使用 `relay-baton` 更新 `HANDOFF.md`（不超过 150 行）和 `TASKS.md`，并纳入功能分支最后的文档提交，不另开 docs-only PR。若发现已有其他 agent 同时修改，停止文档交接更新并向协调者报告，再按协调者的新指令处理。

## 4. Git & Worktree Workflow

初始操作：

```bash
cd /Users/hainingyu/Code/forest_breath
git status --short --branch
git rev-parse HEAD
git worktree list
git check-ignore -q .worktrees
git worktree add .worktrees/feat-practice-sessions -b feat/practice-sessions d108017110118c3a4b265578ff072e54d012bb9c
cd .worktrees/feat-practice-sessions
npm ci
```

复制三份方案文档到 worktree 相同路径后，按以下顺序分别提交：设计文档、实施计划、本简报。然后执行计划 Task 1–7。

- 每个文件独立提交；测试红证提交与实现提交分开。
- 提交信息使用英文块在前、中文摘要在后，例如：

```text
test(session): add active time and round tracking tests

新增会话有效时间与跨模式轮次统计测试
```

- 禁止 `git add .`；每次只 `git add <exact-file>`。
- 构建只更新 `forest-breath.html`；`dist/` 已忽略，不强行跟踪。
- 最终运行 `git diff --check main..HEAD`，并逐条列出 `git log --oneline main..HEAD`。

## 5. Verification Gates & Red-Proof Evidence

最后编辑后必须完整运行并全部通过：

```bash
npm run check
npm test
npm run build
git diff --check main..HEAD
git status --short
```

成功标准：

- 配置自检识别 5 场景、7 声部、8 种呼吸节奏和 3 个练习预设。
- `node:test` 显示 `# fail 0`，报告实际 `# tests` / `# pass` 数。
- Vite 与 `forest-breath.html` 构建 exit 0，报告单文件实际大小。
- 工作区无未提交源码、测试、文档或构建变化，无测试日志、截图、临时脚本残留。

必须保留以下红绿证据：

1. `tests/practices.test.mjs` 在配置模块不存在时 FAIL，添加模块后 PASS。
2. `tests/session.test.mjs` 在会话模块不存在时 FAIL，添加模块后 PASS。
3. 格式化新增测试在函数缺失时 FAIL，实现后 PASS。
4. 临时把 `squareFocus.minutes` 改为 7 时 `npm run check` 非零退出，恢复 10 后 exit 0；确认无临时改动残留。
5. 首屏实现前记录 `#practice-list [data-practice]` 数量为 0，实现后为 3，并验证真实点击启动。

真实浏览器验收必须覆盖设计文档全部 7 个场景、构建后的单文件版、390×844、844×390、键盘操作、控制台 0 errors / 0 warnings。自动到时可用浏览器虚拟时钟或完整 5 分钟计时，不能只调用内部函数就宣称验证了自动倒计时。

真机门槛：有设备则记录 iPhone Safari 和 Android Chrome 的启动、后台切换、暂停恢复及至少 10 分钟运行结果；无设备则在 `HANDOFF.md`、`TASKS.md` 和返回包明确标为「未验证」，由协调者保留任务，不能用模拟视口替代。

## 6. Standard Return Packet

返回以下五项，附命令输出，不接受只有「完成/通过」的结论：

1. **Files & Commits**：所有修改/新增文件、逐文件提交列表、当前 HEAD、分支与 worktree 状态；PR 写 `None（未 push）`。
2. **Gate Output**：最后编辑后的 `npm run check`、`npm test`、`npm run build`、`git diff --check main..HEAD` 的 exit 状态、测试计数和构建大小。
3. **Red-Proof Delta**：第五部分每组前置 FAIL 与后置 PASS 的关键输出；配置坏值已恢复的证据。
4. **Workspace State**：逐字 `git status --short`、`git worktree list`、`git log --oneline main..HEAD`；自有开发服务器已停止及端口检查结果。
5. **Baton Update**：确认 `HANDOFF.md` 与 `TASKS.md` 已在功能分支更新，另给 3–5 行协调摘要；明确真机已验证的项目或保留的「未验证」事项。
