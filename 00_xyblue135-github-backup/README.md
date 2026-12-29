# GitHub 备份（00_xyblue135-github-backup）

xyblue135 自研 Obsidian 插件（从 `00_xyblue135-files-diy` 4.25.0 拆出，版本 1.0.0）。
把**整个知识库快照**强制推送到 GitHub 私有仓库（默认 `git@github.com:xyblue135/obsidian_data.git`）。
**仅桌面端可用**（需要 Node 的 `child_process` 与 PATH 里的 git，找不到 git 会提示）。

## 怎么用

- 设置 → 插件选项 → **GitHub 备份**：
  - **立即备份到 GitHub**：把整个库推一次。首次要打全部对象（约 440MB 可能要 2 分钟），之后只推增量。
  - **备份仓库**：git 远程地址（默认 `git@github.com:xyblue135/obsidian_data.git`，走 SSH）。
  - **大文件提示阈值（MB）**：默认 5。推送前扫 ≥ 阈值的文件，有就弹确认框列出清单。
  - 状态行：`还没备份过。` / `上次备份：… · 成功/失败：…`。
- 命令面板：**备份到 GitHub（整库快照强制推送到远程）**（命令 id `git-backup`）。
- 推之前有 ≥ 阈值的文件会弹确认框：列表（最多 30 条 + 合计大小 + GitHub 单文件 100MB 上限提醒），点「继续推送」才真的跑，点「取消」/ X / ESC 不发请求。

## 备份范围与机制

- 只调本机 `git`（`child_process.execFile`）+ 你已配好的 SSH key：**不存 token、不调 GitHub API**，认证走 `ssh -T git@github.com`。
- **每次都是 `push --force origin HEAD:main`**：远端只当快照、不留旧历史（无变更也照推，幂等）。
- `.git` 就在**库根**，work-tree = 整个库：白名单文章 + `.obsidian` 配置与插件（含各插件 `data.json`、内部文档）+ `00-rag/`（RAG 模型与索引）一起备份。
- 排除项只看库根 `.gitignore`（当前 `.trash/`、旧 `.git-backup*`、`*.tmp`），`git add -A` 自动跳过。
- 流程：`init -b main`（re-init 不动历史）→ `config remote.origin.url / remote.origin.fetch / core.quotepath false / core.autocrlf false / core.worktree / gc.auto 0 / maintenance.auto false` → `add -A` → `status --porcelain` → 有变更才 `commit -m "备份 YYYY-MM-DD HH:mm:ss"` → `rev-parse --verify HEAD`（空库停）→ `push --force origin HEAD:main`。
  - `gc.auto 0` + `maintenance.auto false` 是必须的：大仓首次 commit 会 fork 后台 gc 继承 stderr 管道，`execFile` 会一直等到 gc 结束（实测 5 分钟超时）。
  - 缺 `user.name / user.email` 会自动补 local 配置重试 commit；push 报 SSH / 凭据错时文案附提示。
- 嵌套仓库防御：发现 `.obsidian/plugins/.git` 存在就直接报错并提示「挪到库外（外置 git-dir）」，不再静默把它记成 gitlink（GitHub 单仓只记一条指针，插件文件进不了备份）。
- 首次备份会建本地 `.git`（约 380MB，**不要删**，删了下次变全量）；`00-rag/` 已随整库一起备份（13 个文件 / 63MB）。
- 备份完把 `gitBackupLastAt / gitBackupLastOk / gitBackupLastMsg` 写进本插件 `data.json`，设置页状态行同步刷新。

## 当前库的大文件清单（≥5MB，共 6 个）

- 33.1MB `.../低版本安卓4.4用kodi绕过jellyfin版本限制/files/20250129200833832.apk`
- 22.9MB `00-rag/models/bge-small-zh-v1.5/onnx/model_quantized.onnx`
- 15.9MB `00-rag/index/vectors.f32`
- 12.1MB `00-rag/ort/ort-wasm-simd-threaded.wasm`
- 7.8MB `00-rag/index/chunks.json`
- 6.0MB `.../避雷寨板笔记本-风扇异响-电池鼓包/files/20240118021620061.mp4`

## 文件

- `main.js`：插件本体（纯 CommonJS，`nodeRequire` 取 Node 模块）。
- `styles.css`：大文件确认框（`.modal-content .qf-gitbackup-biglist` / `.qf-gitbackup-btns`）。
- `data.json`：设置与上次备份状态（不在公开插件仓里，只随私有整库备份）。
- `test/run-tests.js`：26 条离线测试（含真 git + 本地 bare remote 的端到端）；`node test/run-tests.js`。
