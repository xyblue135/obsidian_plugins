# 版本记录（CHANGELOG）· 00_xyblue135-github-backup

本文件记录 xyblue135 · GitHub 备份插件的版本变更；README 只介绍用法。

## 1.0.0（2026-12-30）从 files-diy 4.25.0 拆出的独立插件

- **来源**：把 `00_xyblue135-files-diy` 里 4.23.0–4.24.1 内置的「GitHub 备份」整套迁出，单独成插件（用户要求：备份和 files-diy 分开，单独做一个 `github_backup` 插件）。备份逻辑只依赖库根 + 本机 git + SSH，不依赖 files-diy 的索引/面板，拆分零耦合。
- **迁入内容**（与 files-diy 4.24.1 行为一致）：
  - 设置：`gitBackupRepo`（默认 `git@github.com:xyblue135/obsidian_data.git`）、`gitBackupBigFileMB`（默认 5）、`gitBackupLastAt / LastOk / LastMsg`。
  - 纯函数：`gitBackupPaths`（`gitDir=<库根>/.git`，`workTree=<库根>`）、`scanBigFiles`（跳过 `.git/.git-backup*/.trash/node_modules`，**含 `00-rag`**）、`gitExec`、`findGitBinary`、`gitBrief`、`gitBackupRun`、`gitBackupStatusText`、`fmtDateTime` / `fmtFileSize`。
  - 界面：`GitBackupConfirmModal`（大文件确认框）、`GithubBackupSettingTab`（设置页「GitHub 备份」区块：立即备份 / 备份仓库 / 阈值 / 状态行）、命令 `git-backup`「备份到 GitHub（整库快照强制推送到远程）」。
  - 流程：`init -b main` → config（含 `gc.auto 0`、`maintenance.auto false`）→ `add -A` → 有变更才 commit → 空库停 → `push --force origin HEAD:main`；嵌套 `.obsidian/plugins/.git` 防御；`GIT_TERMINAL_PROMPT=0` 防挂起，Electron 缺 `HOME` 时用 `os.homedir()`。
- **样式**：`styles.css` 的 `.modal-content .qf-gitbackup-biglist` / `.qf-gitbackup-btns`（从 files-diy 挪来）。
- **manifest**：`id = 00_xyblue135-github-backup`、`name = GitHub 备份`、`version 1.0.0`、`isDesktopOnly: true`、`minAppVersion 1.5.0`。
- **data.json**：沿用迁移前最后一次备份状态（`gitBackupLastAt = 2026-12-30 00:39:47`、成功：`已强制推送 2 个文件变更`）。
- **启用**：加进 `.obsidian/community-plugins.json`（紧挨 files-diy）。
- **测试**：`test/run-tests.js`（自带极简 Obsidian 替身，不依赖 files-diy 的 harness）26 条全过：manifest / 默认设置 / 常量 / 路径 / `scanBigFiles`（含 00-rag）/ 假 run 命令序列 / 无变更仍 force push / 空库不推 / 嵌套仓库防御 / 状态文案 / 真 git 端到端 4 条（首次整库、无变更、再改、远端改脏后 --force 覆盖）/ 确认框 2 条 / 插件层 6 条（onload 命令与设置页、loadSettings、无库根提示、真实备份、阈值弹框取消、确认推送）/ 设置页 2 条 / styles.css。
- **files-diy 侧**：同步升到 4.25.0，删掉全部备份代码、设置键、设置页区块、命令、样式与测试第 31 节（762 / 766，余 4 条旧基线失败）；`data.json` 里旧 `gitBackup*` 键已清掉。
