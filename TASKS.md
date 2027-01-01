# TASKS

## 待验收

- [ ] 真机验收：iPhone Safari **未验证**（无设备）——启动、后台切换、暂停恢复、至少 10 分钟运行。
- [ ] 真机验收：Android Chrome **未验证**（无设备）——同上。

## 已完成（v1.1 练习预设与会话闭环）

- [x] Task 1：练习预设与配置校验（`src/config/practices.js`、`tests/practices.test.mjs`、`scripts/check.mjs`），含坏预设红证与恢复。
- [x] Task 2：会话状态机与跨 run 轮次统计（`src/session.js`、`tests/session.test.mjs`）。
- [x] Task 3：自由进入接入统一会话（`src/main.js`），暂停同步与唯一自动结束 timeout。
- [x] Task 4：首屏三个预设、继续上次与响应式布局（`index.html`、`src/ui/ui.js`、`src/main.js`、`src/style.css`）。
- [x] Task 5：结束统计格式化、结束页、再来一次与继续聆听（测试、`src/config/practices.js`、`index.html`、`src/ui/ui.js`、`src/main.js`、`src/style.css`）。
- [x] Task 6：README 更新与单文件构建 `forest-breath.html`（763300 bytes）。
- [x] Task 7：门禁与真实浏览器 7 场景验收（含构建版、390×844、844×390、键盘、控制台 0/0）；`npm run check`、`npm test`、`npm run build`、`git diff --check main..HEAD` 全部通过。
- [x] CodeRabbit 审阅（PR #6）4 项修复：结束后呼吸守卫、结束前轮次刷新、模式首次使用顺序、引导 0 轮总轮次显示；`npm test` 153/153，构建 763300 bytes。
- [x] PR #6 合入 `main`，发布 `v1.1.0`，清理 worktree 与本地/远端分支。
- [x] 更新 HANDOFF.md 与 TASKS.md。

## 已完成（竹林疏枝与滑翔滚叶）

- [x] Task 1：B 疏枝树冠 40 叶、派生规格与实例预算回归；面积填充下限按用户确认调整为 `0.15`。
- [x] Task 2：D 滑翔滚叶材质，含长轴滚动、偶发侧翻和轻微俯仰。
- [x] Task 3：竹种场景路由，其他树种保持原路径；`npm test` 156/156。
- [x] Task 4：静态门禁、实例计数、单文件构建与原型残留检查。
- [x] 范围调整：按用户要求跳过完整浏览器验收并直接提交 PR；相关未验项已写入 HANDOFF.md。
- [x] 更新 HANDOFF.md 与 TASKS.md。
