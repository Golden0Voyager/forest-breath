# TASKS

## 待审阅 / 待验收

- [ ] 审阅 PR #6（`feat/practice-sessions`，worktree `.worktrees/feat-practice-sessions`，基线 `d108017`）并等待 CI。
- [ ] 真机验收：iPhone Safari **未验证**（无设备）——启动、后台切换、暂停恢复、至少 10 分钟运行。
- [ ] 真机验收：Android Chrome **未验证**（无设备）——同上。
- [ ] PR #6 合入后清理 worktree 与本地/远端分支。

## 已完成（v1.1 练习预设与会话闭环）

- [x] Task 1：练习预设与配置校验（`src/config/practices.js`、`tests/practices.test.mjs`、`scripts/check.mjs`），含坏预设红证与恢复。
- [x] Task 2：会话状态机与跨 run 轮次统计（`src/session.js`、`tests/session.test.mjs`）。
- [x] Task 3：自由进入接入统一会话（`src/main.js`），暂停同步与唯一自动结束 timeout。
- [x] Task 4：首屏三个预设、继续上次与响应式布局（`index.html`、`src/ui/ui.js`、`src/main.js`、`src/style.css`）。
- [x] Task 5：结束统计格式化、结束页、再来一次与继续聆听（测试、`src/config/practices.js`、`index.html`、`src/ui/ui.js`、`src/main.js`、`src/style.css`）。
- [x] Task 6：README 更新与单文件构建 `forest-breath.html`（763177 bytes）。
- [x] Task 7：门禁与真实浏览器 7 场景验收（含构建版、390×844、844×390、键盘、控制台 0/0）；`npm run check`、`npm test`、`npm run build`、`git diff --check main..HEAD` 全部通过。
- [x] CodeRabbit 审阅（PR #6）4 项修复：结束后呼吸守卫、结束前轮次刷新、模式首次使用顺序、引导 0 轮总轮次显示；`npm test` 153/153，构建 763300 bytes。
- [x] 更新 HANDOFF.md 与 TASKS.md。
