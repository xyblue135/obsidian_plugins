# 版本记录（CHANGELOG）

本文件记录 xyblue135 · files-diy 的版本变更；README 只介绍插件用法。

## 4.25.0（2026-12-30）GitHub 备份拆成独立插件 00_xyblue135-github-backup

- **为什么**：用户要把「整库备份」和 files-diy 彻底分开，单独做一个 github_backup 插件（备份只依赖库根 + 本机 git + SSH，不依赖 files-diy 的索引/面板，拆分零耦合）。
- **迁出内容**：`DEFAULT_SETTINGS` 的 `gitBackupRepo / gitBackupBigFileMB / gitBackupLastAt / gitBackupLastOk / gitBackupLastMsg`；常量 `GIT_BACKUP_*`；函数 `gitBackupPaths / scanBigFiles / gitExec / findGitBinary / gitBrief / gitBackupRun / gitBackupStatusText`；`GitBackupConfirmModal`；设置页「GitHub 备份」区块（含状态行与 `_gitBackupStatusEl`）；命令 `git-backup`；插件方法 `vaultBaseAbs / gitBackupNow / _doGitBackup / _finishGitBackup`；`.qf-gitbackup-*` 样式；测试第 31 节。
- **去向**：新插件 `00_xyblue135-github-backup` 1.0.0（目录 `plugins/00_xyblue135-github-backup/`，`manifest.id = 00_xyblue135-github-backup`，`isDesktopOnly: true`），自带 `main.js` / `styles.css` / `data.json` / `README.md` / `CHANGELOG.md` / `test/run-tests.js`；已加进 `.obsidian/community-plugins.json`；data.json 沿用上次备份状态（2026-12-30 00:39:47 · 成功：已强制推送 2 个文件变更）。
- **files-diy 现状**：不再含备份代码/设置/命令/样式；`data.json` 里的旧 `gitBackup*` 键已删（Obsidian 内存里若还留着旧值回写也无害，新插件只读自己的 data.json）。
- **测试**：files-diy 删掉第 31 节后 **762 / 766**（原 783 / 787，减 21 条迁移测试，余 4 条旧基线失败）；新插件单独跑 **26 / 26**。
- **文档**：files-diy README 的 GitHub 备份段改为「已拆成独立插件」；`plugins/README.md` 新增 `00_xyblue135-github-backup` 行、files-diy 行更新到 4.25.0；新插件 README / CHANGELOG 就位。
## 4.24.1（2026-12-30）00-rag 纳入整库备份（用户移除 .gitignore 黑名单）+ 公开仓路径改名

- **为什么**：用户 2026-12-30 把库根 `.gitignore` 里的 `00-rag/` 删掉，让 RAG 模型与索引也跟着整库备份（63MB：22.9MB `model_quantized.onnx`、15.9MB `vectors.f32`、12.1MB `ort-wasm-simd-threaded.wasm`、7.8MB `chunks.json`）。插件 4.24.0 的 `GIT_BACKUP_IGNORE_DIRS` 还把 `00-rag` 写死在扫描跳过列表里 → 大文件确认框不会提示这 4 个文件，和实际推送范围不一致。
- **改动**：`GIT_BACKUP_IGNORE_DIRS` 去掉 `"00-rag"`（保留 `.git` / `.git-backup` / `.git-backup.old` / `.trash` / `node_modules`）；设置页文案改「文章目录 + .obsidian 配置与插件 + 00-rag 模型与索引；.trash 等按库根 .gitignore 排除」；首次体积提示 380MB → 440MB；库根 `.gitignore` 头注释同步（备份内容含 00-rag）。
- **公开仓路径改名（2026-12-30）**：用户把 `grid_4/_gits` 改名为 `grid_4/obsidian_plugins`、远端改名 `xyblue135/obsidian_plugins`；git-dir 再简化为 `grid_4/obsidian_plugins/repo.git`（原来那层 `xyblue135-obsidian-plugins.git` 去掉了）。同步改了三处：① 目录改名；② 全局别名 `git config --global alias.pub '!git --git-dir="D:/0000/deskbox_control/grid_4/obsidian_plugins/repo.git"'`；③ git-dir 的 `remote.origin.url` = `git@github.com:xyblue135/obsidian_plugins.git`。**以后再手动搬这个目录，这三处要一起改**（`core.worktree` 指回 `.obsidian/plugins` 是绝对路径，不随 git-dir 挪动）。
- **说明文件**：`grid_4/obsidian_plugins/README.txt` 写明这层只有 git 数据库（objects/refs/logs… 看着乱是正常的），插件真实文件在 `obsidian_data/.obsidian/plugins/`，以及 `git pub` 用法。
- **测试**：第 31 节常量与 `scanBigFiles` 断言随改（00-rag 不再被跳过；实测库 ≥5MB 命中 6 个：33.1MB apk、22.9MB onnx、15.9MB vectors、12.1MB wasm、7.8MB chunks、6.0MB mp4）。
- **实测备份**：整库快照含 `00-rag/`（13 个文件 / 63MB），`push --force` 到 `xyblue135/obsidian_data` → 提交 `9b17a49`，`已强制推送 23 个文件变更`，耗时 22.6 秒，远端 main 已同步；`.git` 从 343MB 涨到 382MB。大文件扫描命中 6 个：33.1MB apk、22.9MB onnx、15.9MB vectors、12.1MB wasm、7.8MB chunks、6.0MB mp4。

## 4.24.0（2026-12-29）GitHub 备份改整库：.git 落库根，文章 + .obsidian 插件与配置一起备份

- **为什么**：用户要把「文章 + 插件」一起备份，`.git` 就放在仓库根 `obsidian_data/`；同时插件要开源（`xyblue135/xyblue135-obsidian-plugins`），但 `.obsidian/plugins/.git` 嵌在备份目录里会被 `git add` 当成 embedded repo（只记一条 gitlink，插件文件实际进不了备份）。解法：公开仓的 git-dir 外置到库外（`grid_4/_gits/xyblue135-obsidian-plugins.git`，`core.worktree` 指回 `.obsidian/plugins`，用全局别名 `git pub …` 操作），vault 里只剩库根一层 `.git`。
- **备份范围**：`gitBackupPaths(vaultRoot)` → `gitDir = <库根>/.git`、`workTree = <库根>`（白名单不再影响备份范围）；`GIT_BACKUP_GITDIR_NAME` 从 `.git-backup` 改 `.git`；`scanBigFiles` 跳过 `GIT_BACKUP_IGNORE_DIRS = [.git, .git-backup, .git-backup.old, .trash, 00-rag, node_modules]`（和库根 `.gitignore` 对得上，`00-rag/` 63MB 模型+索引不扫也不推）。
- **嵌套仓库防御**：`gitBackupRun` 在 init 之前检查 `<workTree>/.obsidian/plugins/.git` 是否存在，存在就直接失败并提示「挪到库外（外置 git-dir）」，不再静默把插件记成 gitlink。
- **文案/入口**：设置页「GitHub 备份」说明改成整库（文章目录 + .obsidian 配置与插件；.trash / 00-rag 除外，见库根 .gitignore；.git 就在库根）；命令名改「备份到 GitHub（整库快照强制推送到远程）」；空库提示改「库是空的，没有可备份的文件」；`gitBackupNow()` 改 `gitBackupPaths(base)`。
- **测试**：第 31 节随改并新增 3 条（4.24.0 常量、`gitBackupPaths` 整库、嵌套 `.git` 防御）；真 git 端到端改成库根建 `.git`：远端拿到 `WL/a.md`、`.obsidian/plugins/00_test/main.js` 与 `data.json`，`00-rag/`、`.trash/` 被忽略；插件层断言同步。总 **780 / 787**（余 7 条旧基线）。
- **实测迁移（2026-12-29）**：公开仓补提交 `42d8044`（files-diy 4.23.0 + docs-nav 0.5.7 + 清理已退役/已删插件目录）→ `git pub push`；`mv .obsidian/plugins/.git` 到 `grid_4/_gits/xyblue135-obsidian-plugins.git` 并写 `core.worktree` + 全局别名 `git pub`；库根 `git init -b main` + `.gitignore` → add 4273 文件 → commit `b0231a3` → `push --force`（116s）；旧 `.git-backup`（525MB）删除；新 `.git` 约 343MB（排除 00-rag 后整库 378MB）。`data.json` 保留在私有库（仓库必须保持私有）。
- **踩坑：嵌套 .gitignore 串台**：公开仓原来的 `.obsidian/plugins/.gitignore` 位于 vault 工作树内，私有库 `git add -A` 也会读它 → 第一版整库备份把 `data.json`（5 个）、`docs/`（2 篇）、`AI-RAG改进清单.md` 全挡在外面。解决：把这份规则搬进公开仓外置 git-dir 的 `info/exclude`（`_gits/xyblue135-obsidian-plugins.git/info/exclude`），公开仓工作树不再放 `.gitignore`（公开仓 commit `1fa37ff`）；私有库重跑后 25 个文件变更补齐（commit `d26ca9e`，远端 main 同步）。
- **文档**：`README.md`、`plugins/README.md`、`manifest.json` 4.24.0；`plugins/.gitignore` 头部补外置 git-dir 说明。

## 4.23.0（2026-12-29）GitHub 备份：白名单目录快照强制推送到私有仓

- **为什么**：用户要把白名单目录（`00-files-diy-files-diy-files-diy-files-diy`，757 篇 / 4151 个文件 / 362MB）备份到自己的私有仓 `xyblue135/obsidian_data`。需求：每次都强制推送（频繁改）、大文件全收但推之前要有检查提醒。
- **做法**：插件只调本机 `git`（`child_process.execFile`），认证走本机已配好的 SSH key（`git@github.com:…`，不存 token、不碰 GitHub API）。git 目录放在库根 `.git-backup`（`--git-dir=<库根>/.git-backup --work-tree=<库根>/<白名单第一个>`），白名单目录里不会多 `.git`，不被 Obsidian 监听、不进 RAG 索引。
- **流程**（`gitBackupRun`）：`init -b main`（已有仓库是 re-init，不动历史）→ `config remote.origin.url <仓库>`（+ `remote.origin.fetch` / `core.quotepath false` / `core.autocrlf false` / `core.worktree` / **`gc.auto 0`、`maintenance.auto false`**——首次 commit 会 fork 后台 gc 继承 stderr 管道，execFile 会一直等到 gc 结束，实测 5 分钟超时；关掉即可）→ `add -A` → `status --porcelain` 看变更 → 有变更才 `commit -m "备份 YYYY-MM-DD HH:mm:ss"` → `rev-parse --verify HEAD`（空目录到此为止，提示「白名单目录是空的」）→ `push --force origin HEAD:main`。无变更时仍 force push 一次（幂等，顺带修复上次没推成功的）。缺 `user.name/email` 时自动补 local 配置重试 commit；push 报 SSH / 凭据错时文案附提示。
- **大文件检查**：`scanBigFiles(root, minBytes)`（默认阈值 `gitBackupBigFileMB = 5`，可改）只读扫白名单目录，≥ 阈值的按大小降序列出（当前库命中 2 个：33.1MB 的 apk、6.0MB 的 mp4）；`GitBackupConfirmModal` 弹框列清单（最多 30 条 + 合计大小 + GitHub 单文件 100MB 上限提醒），点「继续推送」才真的跑，点「取消」不发请求。
- **入口**：设置页「GitHub 备份」区块——`立即备份` 按钮、`备份仓库`（默认 `git@github.com:xyblue135/obsidian_data.git`）、`大文件提示阈值（MB）`、状态行（「还没备份过。」/「上次备份：… · 成功/失败：…」）；命令面板「备份到 GitHub（白名单目录强制推送到远程）」；`plugin.gitBackupNow()` 无 `vaultBasePath`（移动端 / 拿不到库根）时 Notice 提示。备份完把 `gitBackupLastAt/LastOk/LastMsg` 写进 settings（data.json）并刷新状态行。超时：其他步骤 10 分钟、push 15 分钟；`GIT_TERMINAL_PROMPT=0` 防挂起，`HOME` 缺省时用 `os.homedir()`（Electron 里常没设）。
- **样式**：`.modal-content .qf-gitbackup-biglist`、`.modal-content .qf-gitbackup-btns`。
- **测试**：新增第 31 节共 19 条：默认设置、`gitBackupPaths`、`scanBigFiles`（阈值 / 降序 / 跳 `.git`）、`gitBackupRun` 假 run（完整命令序列、无变更不 commit 但仍 force push、空目录不推）、`gitBackupStatusText` 三种文案、**真 git 端到端**（临时库根 + 本地 bare 当 remote：首次推 2 个文件、无变更、再改再推 commit 数 2、远端被无关历史改脏后被 `--force` 覆盖回本地快照）、确认框按钮回调、`plugin.gitBackupNow`（无库根提示 / 真实备份写 settings+Notice / 大文件弹框取消不推送 / 确认后带 big.bin 推上去）、设置页区块与状态行、CSS。总 **778 / 785**（余 7 条为旧基线）。
- **文档**：`README.md`（功能表 + 新小节「GitHub 备份（4.23.0）」）、`plugins/README.md`、`manifest.json` 4.23.0。
- **实测**：真实库 362MB / 4151 文件 / 757 篇 → `xyblue135/obsidian_data`（先临时目录真 git 跑通；再本机首次真实备份 `elapsed 119.6s`：init/config/add/commit/push 全 OK，`已强制推送 3 个文件变更`；GitHub 远端 main 已是最新快照，根目录为 00_linux / ai相关 / game…，`ai相关/RAG/` 下 8 篇齐全）。首次建本地 `.git-backup`（约 525MB pack）后，后续只推增量。踩过的坑：① auto gc 超时（已关）；② 备份期间用户在 Obsidian 里删/改了文章 → 下次 add 会带上删除（正常，快照就是当下状态）。

## 4.22.0（2026-12-29）结果区耗时行（RAG 流程 + AI 主流程，不算总时间）

- **为什么**：用户想在搜索 / 问答后直接看到「RAG 花了多久、开了 AI 又花了多久」，只要这两段，不要拆 RAG 内部环节，也不要总时间。
- **耗时行**：结果区标题行下方新增一行 `.qf-rag-timing`，格式 `RAG 0.18 秒 · AI 1.5 秒`（`fmtDuration`：<1 秒写毫秒、1~10 秒 1 位小数、≥10 秒取整）。
  - `RAG` 段：`runRagSearch` 用 `Date.now()` 包住 `plugin.ragSearch(q, opts)` 的墙钟时间（含首次模型 / 索引加载与查询向量编码），存 `panel.ragMs`；`clearResults` / 新一轮检索 / 纯 AI 复位为 0。
  - `AI` 段：直接用 `aiMeta.ms`（`plugin.aiAsk` 里从发起 `/api/chat` 到拿到完整回答）；AI 作答中显示 `AI 作答中…`，失败显示 `AI 失败`，AI 关着没有 AI 段；纯 AI（未查笔记）只有 AI 一段。
  - 回答块标题行不再塞 `1.5 秒`（避免和耗时行重复），只留模型名 · 参考 N 篇 / 未查笔记 · 片段已截断 · 流式。
- **样式**：`.qf-body .qf-rag-timing`（11px、`--text-faint`）。
- **测试**：第 30 节加 9 条：`fmtDuration` 文案；AI 开 + 检索完成 → `RAG … · AI 1.5 秒` 且无「总」字样；标题行不再带秒数；AI 关着只有 RAG 一段；AI 作答中 `AI 作答中…`；AI 失败 `AI 失败`；面板（ms=1200）`AI 1.2 秒`；纯 AI 态只有 `AI 1.2 秒` 且 `ragMs=0`；CSS 规则检查补 `.qf-rag-timing`；另有 `runPlainAiAnswer` 复位 `ragMs=0`。总 **759 / 766**（余 7 条为旧基线）。另：真库新增 8 篇 RAG 笔记（ai相关/RAG/*，用户说元数据暂缓写），把 `索引覆盖 visibility` 缺元阈值从 5 放到 13 并注明原因。
- **文档**：`docs/RAG-SPEC.md`（§8 统计、§9 面板交互、修订记录 r3、版本 4.22.0）、`README.md`、`plugins/README.md`、`manifest.json` 4.22.0。

## 4.21.0（2026-12-29）流式可选开关 + 元数据总开关 + 撤回时效注入 + RAG-SPEC 文档

- **为什么**：按用户 2026-12-29 的新口径改 `AI-RAG改进清单.md` 并落地：流式只做「可选开关、默认关」；时效不用管；元数据读取要一个明面上的总开关；补一份正式规格 `docs/RAG-SPEC.md`（含未做方向与手动搁置项）。
- **流式（A-1，可选，默认关）**：新增 `aiStream` 设置（默认 `false`）+ 顶栏 AI 行「流式」按钮（`aiStreamBtn`，`is-on` 实心 = 开）+ 设置页「流式输出（默认关）」开关。`aiChatOllamaStream(cfg, messages, opts)`：`fetch` POST `/api/chat`（`stream:true`）+ `getReader()` + `TextDecoder(stream:true)`，`createOllamaStreamParser()` 按行解析 NDJSON（半行缓存、坏行忽略、`message.content` / `message.thinking` 分别累加、`done:true` 收 `prompt_eval_count/eval_count/durations`、`error` 字段抛 `HTTP_ERR`）；`onDelta({answer, thinking})` 40ms 节流回传累计文本；`AbortController` 做超时中止（`TIMEOUT`）。`aiAsk` 在 `cfg.stream` 为真时先走流式；`NO_STREAM`（没 fetch / 没 getReader）或 `NETWORK`（fetch 自身抛，多为 CORS / 连不上）**静默退回** `requestUrl` 非流式；返回多 `streamed` 字段。
- **流式 UI**：`runAiAnswer` 在流式开时把 `onDelta` 的累计文本放进 `aiStreamText`，最多每 120ms 重画一次；`renderAiAnswerBlock` 的 loading 态把已到文字画成 `.qf-ai-answer-body.qf-ai-answer-streaming` + 状态行带「（流式输出中）」；done 态元信息多「流式」；`clearResults` / 切 AI 开关 / 出错时清空 `aiStreamText` 与定时器。
- **元数据总开关（A-6，默认开）**：新增 `aiUseMeta` 设置 + 顶栏 AI 行「元数据」按钮（`aiMetaBtn`）+ 设置页「让 AI 读取元数据（默认开）」开关。`stripMetaChunks(results)` 关掉时剥掉 `kind:"meta"` 块（只剩 meta 的篇整篇丢、不改原数组）；`aiAsk` 在 `useMeta=false` 时用剥后的结果拼上下文，全剥空抛 `NO_CONTEXT`（文案说明元数据读取已关闭）。索引、召回、结果卡片都不变，只影响喂给模型的上下文。
- **撤回时效注入（B-3 不做）**：删除 `aiFreshnessOf` 及其导出；`buildAiContext` 头部恢复 `[n] 《文章名》`（去掉 `（时效：…）`、`freshness`/`freshnessNote` 字段与 `metaOf` 选项）；`AI_PROMPT_RAG_DEFAULT` 去掉「有的还会带（时效：…）」与第 5 条提醒过时规则；`renderRagResults` 去掉卡片 `.qf-rag-fresh`；`styles.css` 删掉 `.qf-rag-fresh` 三色块；`plugin.aiAsk` 不再向 `buildAiContext` 传 `metaOf`。RAG 设置里按 `AI_freshness` 筛选的能力保留。
- **样式**：`.qf-panel .qf-rag-btn.qf-ai-aux-btn`（AI 行辅助开关：高 24、字号 10、窄一点，开=`.is-on` 实心绿）、`.qf-body .qf-ai-answer-streaming`（底部虚线提示仍在生成）。
- **文档**：新增 `docs/RAG-SPEC.md`（D-3）：总览、边界、`00-rag` 目录与索引三件套格式（真实库 757 篇 / 8127 块 / `vectors.f32` 16644096 B = 8127×512×4）、切块（meta 块字段顺序 / `##`–`####` 分节 / 800-80 / 围栏不切）、增量构建、BM25 分词与公式、向量与查询前缀、RRF 与聚合、上下文与元数据开关、提示词与 `/api/chat`（含流式 NDJSON）、面板交互、参数总表、测试、**未做与手动搁置（🚫 时效 / 缓存 / 评测集）**、博客移植对照。`README.md` AI 问答小节与设置表、`AI-RAG改进清单.md`（新口径 + A-1 / A-6 / D-3 标 ✅、B-3 标不做/已撤、D-1/D-2 标暂缓）、`manifest.json` 4.21.0、`plugins/README.md` 版本同步。
- **测试**：`test/run-tests.js` 第 30 节重写，覆盖 4.20.0 剩余（提示词可配 / 重新生成 / 思考过程）与 4.21.0（`stripMetaChunks`、流式解析器跨块/坏行/error、`aiChatOllamaStream` 假 fetch / 404 / 网络错、`plugin.aiAsk` 元数据开-关 / 流式 / 退回非流式、`aiStream`/`aiUseMeta` 归一、顶栏两开关点击与提示、loading 流式文字、设置页两个开关与提示词 textarea、CSS 规则、时效标签已撤）；旧的「AI 页顶栏三行」断言改为 AI 行 3 个按钮。总 **750 / 757**（余 7 条为旧基线）。

## 4.20.0（2026-12-29）时效进上下文与卡片 + 提示词可配 + 重新生成 + 思考过程折叠

- **为什么**：对照 `AI-RAG改进清单.md` 的批次 A（先做不引入新依赖、纯插件层就能落地的四项：B-3 时效、C-1 提示词可配、A-4 重新生成、A-5 思考过程），把「Agent 答得对不对、能不能调、能不能重问」这几件最影响体感的事补上。
- **时效进上下文（B-3）**：新增 `aiFreshnessOf(meta)`（`normalizeFreshness(AI_freshness)` + `AI_freshness_note`，返回 `{level, note}`）；`buildAiContext` 接受 `opts.metaOf(rel)`（`r.meta` 优先），每篇头部从 `[1] 《文章名》` 变成 `[1] 《文章名》（时效：部分可用 · 附注≤80字）`；「可用」不带附注，拿不到元数据就不带时效。`plugin.aiAsk` 里把 `this.metaOf(rel)` 作为 `metaOf` 传进去。内置 RAG 提示词规则加第 5 条：片段标「时效：部分可用 / 不可用」的，用到其结论时要顺带提醒可能过时；标「可用」的不用提。
- **卡片时效标签**：命中卡片标题下显示 `时效：可用 / 部分可用 / 不可用`（`span.qf-rag-fresh` + `data-fresh`，与整理树 `.qf-fresh` 同一套三色口径：绿/黄/红，悬停 `title` 带 `AI_freshness_note`）；`metaOf` 没给时效的卡片不显示。
- **提示词可配（C-1）**：新设置 `aiPromptRag` / `aiPromptPlain`（默认空串 = 用内置；`normalizeAiSettings` 里 `trim().slice(0, 8000)`，`loadSettings` 保留）。两段内置默认提到模块级常量 `AI_PROMPT_RAG_DEFAULT` / `AI_PROMPT_PLAIN_DEFAULT`（已导出）；`buildAiMessages(..., {promptRag})` / `buildAiMessagesPlain(..., {promptPlain})` 非空时整段替换 system。设置页新增「系统提示词（查笔记问答）」「系统提示词（不查笔记的纯 AI）」两个 textarea（placeholder 即默认全文）+ 各自「恢复默认」按钮。
- **重新生成（A-4）**：回答块标题行 `复制` 右边加 `重新生成` 按钮；`RagPanel.regenerateAiAnswer()` 用上次的 `ragQuery` + `ragResults` 再调一次 `runAiAnswer`，**不重跑检索**；纯 AI 态（`aiPlain` / `res.plain`）继续走 `{plain:true}`、不传检索结果；作答中（`loading`）点它忽略；还没问过就点只弹 Notice「还没有可以重新生成的问答」。
- **思考过程折叠（A-5）**：`runAiAnswer` 把 `out.thinking` 存进 `aiMeta.thinking`；回答正文下方有思考内容时渲染 `<details class="qf-ai-answer-think"><summary>查看思考过程（模型草稿，仅供参考）</summary>…`（默认收起，正文用同一套 Markdown 渲染）；没思考内容时不出现。
- **样式**：`styles.css` 新增 `.qf-rag-fresh`（三档 `data-fresh` 颜色）、`.qf-ai-answer-think` / `-think-body`（虚线框、最多 180px 滚动）、`.qf-ai-answer-regen`（与「复制」同款按钮，左边距 4px）。
- **测试**：`test/run-tests.js` 新增第 30 节 19 条（默认设置与导出常量 / `aiFreshnessOf` / `buildAiContext` 时效头·截断·`r.meta` 优先·无元数据 / 两段提示词默认与覆盖 / `normalizeAiSettings` 8000 截断 / `loadSettings` 保留 / `plugin.aiAsk` 发出去的 system 与片段头·thinking 透传 / 卡片 `.qf-rag-fresh` / 回答块「重新生成」+ `<details>` / 点重新生成不重检索·重画 / loading 忽略 / 纯 AI 态继续 plain / 空态 Notice / 设置页两项 textarea + 恢复默认 / `styles.css` 规则）；总 **740 / 747**（余 7 条为库里数据漂移旧基线，与本次无关）。为测试导出 `aiFreshnessOf` 与 `FilesDiySettingTab`。
- **版本**：manifest 4.20.0、`plugins/README.md` 版本 4.20.0、README「AI 问答」小节与设置表同步；`AI-RAG改进清单.md` 的批次 A 剩余 C-2（`AI_take` 进头部）与 D-3（`RAG-SPEC`）留待下一轮。

## 4.19.0（2026-12-29）AI · RAG 顶栏改三行 + 连通性指示灯 + RAG 变开关 + 纯 AI 作答

- **为什么**：顶栏原来是一排（输入条 + `RAG` / `重建RAG` / `AI` / 齿轮），挤在一行里看不清谁通谁不通；`RAG` 按钮以前是「再跑一次检索」，语义含糊；Ollama 关着的时候 `AI` 按钮还能点亮，点了才在回答区报错。现在把「开关」和「连通性」都摆到按钮本身上。
- **顶栏三行**：① 搜索框单独占一行（`width:100%`）；② RAG 行：`RAG` 开关 → `重建RAG` → 齿轮（RAG 设置）；③ AI 行：`AI` 开关。
- **连通性指示灯**（CSS 类状态机，绿 `#2f9e57` / 红 `#d64545`）：绿框 = 服务正常，红框 = 服务不通，检测中为原灰框；「开着且连通」才**绿色实心**（`is-ok` + `is-on`）；红框（`is-bad`）永不实心（CSS 放最后且 `:hover` 也不填充）。红框时点开关**只重新检测、开不起来**（检测通过后自动置开）；关掉但服务正常是绿框空心。
  - `plugin.ragHealth()`：毫秒级查 `lib/rag.js` + `00-rag/models/bge-small-zh-v1.5/{vocab.txt,onnx/model_quantized.onnx}` + `00-rag/ort/{ort.wasm.min.js,ort-wasm-simd-threaded.mjs,ort-wasm-simd-threaded.wasm}` + `00-rag/index/{manifest.json,chunks.json,vectors.f32}`，返回 `{ok, code, reason}`（`NO_LIB/NO_DIR/NO_FS/NO_MODEL/NO_INDEX`）。
  - `plugin.aiHealth()`：`GET {aiBaseUrl}/api/tags`（2.5 秒超时），要求配置的模型已安装；返回 `{ok, code, reason, baseUrl, models?}`（`NO_MODEL/UNREACHABLE`）。
  - 面板：`mount()` 进面板先测一次，`scheduleHealth()` 每 15 秒复测（`RAG_HEALTH_POLL_MS`，`unref()` 不拖住 Node 测试进程），`refresh()` 距上次 >4 秒补测；`checkHealth()` 用序号防乱序，空闲态下检测结果变化会重画结果区引导文案（说清卡在哪边）。
- **RAG 变持久化开关**：新设置 `ragEnabled`（默认 `true`，`loadSettings` 缺省补 true）。开着 → 回车先本地检索（再按 AI 开关决定是否作答）；关掉 → 不查笔记，AI 开着且连通就直接凭模型知识答（`buildAiMessagesPlain` + `aiAsk(..., {plain:true})`：不拼片段、不因 `NO_CONTEXT` 报错，返回 `plain:true`）。RAG 红框 + AI 通 → 回车自动降级纯 AI；两边都红/都关 → 不发请求，`Notice` + 引导文案说明卡在哪边。重跑检索改由回车（`submitQuestion()`）承担。
- **纯 AI 态**：`panel.aiPlain`；回答块标「未查笔记」，标题 `AI 问答（未查笔记 · 模型）：「问题」`，结果区只显示回答块 + 「这次没有查笔记…」提示，不出命中卡片；`清空` 一同复位。
- **重建RAG 去紫**：`is-dirty` 描边从 `--interactive-accent` 改为 `--background-modifier-border` + `--text-muted`；重建中由实心改为半透明（`is-busy`）。
- **顺带修复**：AI 作答失败（回答块 error 态）时，命中的卡片仍保留 `[n]` 编号（与失败前一致，以前会掉号）。
- **测试**：`test/run-tests.js` 第 23 节改 5 处旧断言（三行布局、RAG 改开关、AI 失败打红指示灯），新增第 29 节 20 条（默认值 / 归一 / `buildAiMessagesPlain` / `aiAsk(plain)` / `ragHealth` 各缺件分支 / `aiHealth` 三分支 / 指示灯状态机与红框点击只重测 / 纯 AI 降级 / 清空复位 / `styles.css` 静态检查）；总 **721 / 728**（余 7 条为库里数据漂移旧基线，与本次无关）。
- **版本**：manifest 4.19.0、`plugins/README.md` 版本 4.19.0、README 顶栏与 AI 问答小节同步。

## 4.18.0（2026-12-28）AI 问答接通本机 Ollama：先本地 RAG 检索，再让模型按片段作答

- **为什么**：`AI · RAG` 页顶栏的 `AI` 按钮以前只是记个状态（「接口地址尚未接入」）。本机 Ollama 已就位，把这条线接通：检索仍由本地 ONNX 向量 + BM25 完成，命中片段交给本机模型（默认 `qwen3:8b`）作答，引用 `[1][2]` 与卡片编号一一对应，全程不出本机。
- **怎么调**：`POST {aiBaseUrl}/api/chat`（非流式）：`model`=`aiModel`、`stream:false`、`think`=`aiThink`、`options`=`{temperature:0.3, num_ctx, num_predict: aiMaxTokens}`；请求走 Obsidian `requestUrl`（主进程发，不受渲染进程 CORS 限制）。
- **片段与提示词**（纯函数，可离线测）：`normalizeAiSettings` / `aiContextCharBudget` / `buildAiContext` / `buildAiMessages` / `parseOllamaChat` / `aiChatOllama`。
  - `buildAiContext`：按检索序取前 `aiContextNotes`（默认 5）篇**有片段**的文章（`chunks` 空跳过、不占号）；正文块带 `【小节】`、元数据块原样；总字数 ≤ `aiContextChars`（默认 5000）且按 `num_ctx × 1.2` 封顶（默认 8192 → 9830 字）；超出截断 + `…（截断）`。
  - `system` 规则：只依据片段、片段外直说「笔记里没有找到相关内容」、引用标 `[编号]`、简体中文 ≤400 字、可用 Markdown。
  - 模型把思考写进正文（用 <think>…<\/think> 包着）会剥掉；`think:true` 而 `content` 为空（思考吃光 token）时报错提示关深度思考 / 调大回答上限。
- **插件接口**：`plugin.aiAsk(question, ragRes, opts)` → `{answer, thinking, model, ms, sources, truncated, chars, stats}`；命中文章都没片段抛 `code=NO_CONTEXT`；`plugin.aiTestConnection()` → 读 `/api/tags` + `/api/version`，返回版本 / 模型清单 / 当前模型是否已装。错误全中文：连不上带地址与原因、404 缺模型提示 `ollama pull`、超时给建议。
- **AI · RAG 面板**：`RagPanel` 新增 `aiState`（idle/loading/done/error）、`aiAnswer`、`aiMeta`。`aiEnabled` 打开后检索完成自动作答：卡片上方「AI 回答」块（标题行：`AI 回答` 标签 + 模型·参考篇数·耗时·截断 + 复制按钮；正文用 `MarkdownRenderer` 渲染）；命中卡片标题前加 `[n]` 编号（与片段同口径）；作答中显示 loading 提示；失败只替换回答块（提示 + 设置入口），RAG 卡片照常显示。关闭 AI → 回答消失、卡片去编号、结果保留；已有结果时再打开立刻对当前结果作答。`清空` 同时清 AI 态。
- **设置**（`DEFAULT_SETTINGS` 新增 7 项，`loadSettings` 自动补齐并归一）：`aiBaseUrl` `http://127.0.0.1:11434` / `aiModel` `qwen3:8b` / `aiThink` 关 / `aiNumCtx` 8192 / `aiMaxTokens` 700 / `aiContextNotes` 5 / `aiContextChars` 5000；设置页新增「AI 问答（本地 Ollama）」段：地址、对话模型、测试连接、深度思考、上下文长度、回答上限、参考篇数上限、片段字数上限。
- **样式**：`styles.css` 新增 `.qf-ai-answer` 系列（全直角，loading/error 描边色区分，Markdown 正文限制标题 / 代码 / 表格尺寸）。
- **实测**（真实库 + 本机 RTX 4060 8GB，`qwen3:8b`，`num_ctx 8192`，`think:false`）：检索 31~885ms；作答 9.7~10.5 秒（2814~3188 prompt token / 235~325 eval token），引用与卡片编号对应正常；`aiTestConnection` 报 0.32.5 + 4 个模型。`think:true` 且 `num_predict 300` 时思考吃光 token（content 空）已加友好报错。
- **测试**：`test/harness.js` 新增 `requestUrl` 替身（默认拒，测试用 `harness.__requestUrl` 注入）；`run-tests.js` 第 28 节 40 条（默认值 / loadSettings 归一 / normalize / 预算封顶 / 片段编号截断 / 提示词 / 解析 / 请求体与思考开关 / 404 / 连不上 / 超时 / aiAsk / NO_CONTEXT / 思考吃光 / 测试连接 / 面板开关·编号·loading·错误·清空）；总 **698 / 705**（余 7 条为库里数据漂移旧基线，与本次无关）。
- **版本**：manifest 4.18.0（描述加 AI 问答）、`plugins/README.md` 版本 4.18.0、README 新增「AI 问答（本地 Ollama）」小节 + 设置表 + 排错。

## 4.17.0（2026-12-28）孤儿附件进入格式校验 + `@孤儿附件` 筛选；彻底移除旧 `updated` 兼容

- **为什么**：库里 `files/` 有些附件已经没被任何文章引用了（历史残留、改稿删图后留下的），占空间但看不出来。现在格式校验会报、面板能筛，右键文章行「打开文件夹目录」就能去清理。
- **孤儿附件扫描**（`main.js`）：`scanOrphansFromData()` / `plugin.scanOrphans()`。读白名单内全部 md 正文，按 `![](...)` / `[[]]` / `![[]]`、HTML `src` / `href`、`[id]: path` 收集引用文件名（去目录、URL 解码、忽略大小写）；白名单内 `files/` 下的文件（`metadata.json`、隐藏文件除外）若不在引用集合里即孤儿。结果按文章目录挂到 `byNote`，首次异步扫一遍并缓存，md / 附件变动（不含仅 `metadata.json` 变动）自动失效。
- **格式校验报告**：窗口标题改为「格式校验」；在 14 键问题之后新增「孤儿附件」段：汇总 `N 个（M 篇）`，按文章列出文件名与大小；`复制报告` 的 TSV 也追加孤儿行。仍只报告、不删除。
- **面板筛选**：结构组新增按钮「孤儿附件」→ `@孤儿附件`（同义 `@孤儿` / `@orphan`）；首次点先显示「正在扫描孤儿附件…」，扫完自动刷新。筛出的文章可在行右键「打开文件夹目录」直接去处理；悬停提示也会列出该文的孤儿附件名。
- **移除 `updated` 兼容**：`main.js`（normalize / 索引的 `created` 回退、`showUpdated` 迁移）、`lib/rag.js`（`ragSettings.fields.updated` 兼容、元数据块 / 过滤读 `created || updated`）、`docs-nav`（读 `created || updated`）里的旧键兼容全部删掉：**只认 `created`，不再有 `updated` 回退**。
- **docs-nav 0.5.7**：同步移除旧 `updated` 读取兼容。
- **测试**：`run-tests.js` 第 27 节新增若干断言（14 键不含 updated、引用识别、扫描范围/嵌套/metadata 排除、引用跨文章、`scanOrphans` 挂 byNote、`@孤儿附件` 解析与匹配、报告孤儿段、弹窗与 TSV）；更新结构组 6 项断言。总 **658 / 665** 通过（剩余 7 条为库里数据漂移旧基线，与本次无关）。

## 4.16.0（2026-12-28）元数据键 `updated` → `created`（创建时间）

- **改名**：14 键里的工作流时间键 `updated` 全部改名为 `created`（语义是「创建时间」，避免和「更新时间」混淆）。库里 758 篇的 `files/metadata.json` 同步改名，值不变、键序不变（仍是第 3 键）。
- **读取兼容**：`main.js`（normalize / 索引）与 `lib/rag.js`（noteAllowed / 元数据块）读 `created` 时兼容旧 `updated`（旧文件漏改也不会丢时间）；写盘只写 `created`。**（4.17.0 已移除兼容，只认 `created`）**
- **RAG 设置字段**：字段名同步为 `created`；旧 `ragSettings.fields.updated` 读取时自动当作 `created`。**（4.17.0 已移除旧字段兼容）**
- **设置键**：`showUpdated` → `showCreated`（`data.json` 已改名；读取旧 `showUpdated` 自动迁移），设置项文案「显示更新时间」→「显示创建时间」；显示/排序/搁置/元数据面板/提示词里「更新时间」相应改成「创建时间」。
- **docs-nav 0.5.6**：读 `created`（兼容旧 `updated`），详情角标「更新 / 最近更新」→「创建 / 最近创建」。
- **工具**：`tools/verify-metadata.py` 校验键改为 `created`。
- **注意**：`00-rag/index` 里旧元数据块文本仍含旧字段，需点一次「重建RAG」；旧 `updated` 兼容读不影响使用。
- **测试**：`run-tests.js` 增补/改写断言（模板写 created 不写 updated、创建时间字段）；`verify-metadata.py` 通过。
- **版本**：manifest 4.16.0、README（模板说明/字段表/设置表/排序说明）、plugins/README.md 版本号 4.16.0；docs-nav manifest 0.5.6、README。

## 4.15.0（2026-12-27）RAG 索引改为手动重建：顶栏 RAG 旁新增「重建RAG」，检索不再自动重建

- **问题**：RAG 搜索很慢。实测 8127 块打分只要 ~10ms，慢的是「每次检索前先自动重建」：`ragSearch` 看到 `_ragDirty` 就先跑 `buildRagIndex()`（读全库 757 篇 md + metadata、全量重切比对、解析 25MB 旧索引、即使 0 篇变化也把 25MB 索引重写回盘），再加上重建后 BM25 缓存被清空重算（~0.6s）。而脏标记几乎总为真：`loadAllMetadata()` 启动无条件置脏；`vault.on(create/delete/rename/modify)` 与 `metadataCache.on(changed)` 无差别置脏（连库外文件、别的插件写文件都算）。
- **改法**：
  - `ragSearch()` 不再调用 `buildRagIndex()`：永远直接用磁盘上现有索引检索，结果多一个 `dirty` 标记（`!== false` 时结果区顶部提示「文章或元数据有改动，索引可能不是最新」+ 重建按钮）。
  - AI · RAG 页顶栏 RAG 按钮右边新增 **「重建RAG」** 按钮（`RagPanel.ragRebuildBtn`）：点击走 `rebuildRagThenSearch()`；输入框有词 → 建完自动重跑检索；没词 → 结果区显示「RAG 索引已更新：N 篇 / M 块（新算 x 块，复用 y 块）」摘要（新状态 `built`），不回空态。有改动时按钮描边点亮（`is-dirty`），正在重建时实心点亮（`is-on`）。
  - 脏标记只认相关文件：`isRagRelevant()` 判白名单里的 `.md` 与其 `files/metadata.json`；`loadAllMetadata()` 不再置脏（改由 vault 事件里 `metadata.json` 变更置脏）；启动时 `checkRagStaleOnStartup()` 用索引 manifest 的 `mtime` 与白名单最新 md 的 `mtime` 粗判过期（只亮提示，不自动建）。
  - 文案：没有索引的提示改为「只跑一次；之后文章有改动，点顶栏「重建RAG」手动更新」；设置页索引说明同步。
- 测试：新增第 26 节 + 23.6 节若干条（四按钮布局与「重建RAG」在 RAG 右边、脏/不脏按钮描边、空输入重建出摘要、有输入重建后自动重跑、dirty 结果提示、`isRagRelevant` 范围、`ragSearch` 遇脏 0 次 build 且返回 dirty、`sync:true` 也不建）；总 647/651，余 4 条为真库数据漂移旧基线。
- 版本：manifest 4.15.0（描述加「重建RAG」/手动重建）、README（顶栏四按钮表 + 手动重建小节 + 设置/排错段）、plugins/README.md 版本号 4.15.0。

## 4.14.0（2026-12-27）改名修复：目录名与笔记名漂移时文件夹不跟着改

- **现象**：`CPU 没吃满 ≠ …/` 目录里只有一篇 md（名字对不上目录名），用「修改文章及其文件夹名字」改 md 名后 Notice 报「已改名」、md 确实变了，但文件夹没动——树里顶行还是旧目录名，看起来像没改成。
- **原因**：`openRename` / `renameNote` 之前只按 `noteCarrier(item)`（目录名 === 笔记名）判断是否连文件夹一起改；目录名和笔记名一旦漂移就落到「异名 → 只改 md」分支。
- **修复**：新增 `FinderPanel.isExclusiveNoteDir(item, dirRel)` —— 目录里除了这篇 md 只有 `files/`（看 `TFolder.children`，拿不到时退回 `vault.getFiles()` 数）就算「独有文章文件夹」，`openRename` 与 `renameNote` 都按 `同名目录 || 独有文章文件夹` 走「md + 文件夹一起改」，把漂移的目录名一起对齐到新名字。共享目录（还有别的笔记 / 子目录 / 散文件）仍只改 md。
- **顺带**：独有文章文件夹目录漂移时，改名弹窗里直接回车（名字不变）不再提示「名字没变」，而是只把文件夹对齐成 md 当前名字（`RenameNoteModal` 的 `folderOnly` 分支）。
- 文案：弹窗说明由「同名文件夹一起改」改为「文章文件夹一起改」，共享目录文案同步。
- 测试：第 24 节新增 5 条（漂移独有文件夹说明 / 一起改 md+文件夹 / 只对齐文件夹 / 共享目录仍只改 md ×2）；总 638/642，余 4 条为真库数据漂移旧基线。
- 版本：manifest 4.14.0（描述同步）、README 右键表与改名段落同步、plugins/README.md 版本号 4.14.0。

## 4.13.0（2026-12-27）RAG 命中卡片改为「标题 + 长摘要」

- **结果卡片**（`RagPanel.renderRagResults`）：不再显示相对路径（`.qf-rag-path`）和命中块 / 正文片段（`.qf-rag-chunk*`，原每块「小标题 + 260 字正文」），每篇只显示标题 + 文章长摘要 `AI_summary_long`（读内存元数据表 `plugin.metaOf(rel)`，不读磁盘）。
- **摘要取值**（`RagPanel.ragCardSummary`）：优先 `AI_summary_long`；没有就退到 `AI_summary_short`；两者都没有就不出摘要行（卡片只剩标题，仍可点开）。
- 样式：`.qf-rag-path` / `.qf-rag-chunk` / `.qf-rag-chunk-head` / `.qf-rag-chunk-text` 删除，新增 `.qf-rag-summary`（12px、行高 1.55、`--text-muted`、保留换行）。
- 测试：第 23.6 节结果断言改为「有长摘要 + 不出现短摘要 / 路径 / 命中块」，并新增摘要取值优先级 3 例（长摘要、仅短摘要、都没有）。
- 版本：manifest 4.13.0（描述同步）、README 总表与结果区段落同步。

## 4.12.0（2026-12-27）顶栏面包屑点击 = 在 files-diy 里定位

- **原状**：Markdown 视图顶栏的目录面包屑（`.view-header-breadcrumb`）由 Obsidian 原生渲染，每段 span 上直接绑了 click → `file-explorer` 的 `revealInFolder`，点一下就把左侧栏切回原生「文件」标签页。
- **改道**：`onload` 用 `registerDomEvent(document, "click", handler, true)` 在**捕获阶段**先接住点击（抢在原生 span 监听器前面）。满足全部条件才 `preventDefault + stopImmediatePropagation`：
  1. 命中的是 `.view-header-breadcrumb`（左键、无修饰键）；
  2. 当前激活文件是白名单内的 `.md`；
  3. 同一组面包屑的段数与文字和文章目录逐段一致；
  4. `index.tree()` 里能找到被点目录（同 `relPath` 的目录/压平笔记节点）或该文章节点。
- **定位行为**（`FinderPanel.locatePath(dirPath, notePath)`）：清掉面板搜索框里的条件（回到完整树）→ 展开目标节点与当前文章的整条祖先链（点目录时连该目录一起展开）→ 重建树 → 选中目标行 `paint()` 滚到 `nearest` → 给行加 `is-located` 走 1.4s 高亮闪烁（`@keyframes qf-locate-flash`，`--text-highlight-bg`）。点最后一段（文章所在目录）最终选中的是文章行；点上级目录选中的是目录行。定位前会 `revealLeaf` 把左侧栏的 files-diy 标签页切到前面；面板没开过则 `activateView(true)` 打开后再定位，并延迟 80ms 补一次 `scrollToActive()` 防侧栏刚展开未布局。
- 不满足条件时（库外文章、段文字对不上、非面包屑元素等）一律不拦截，原生行为不变。
- 测试：`run-tests.js` 新增第 25 节：捕获阶段注册、截胡拦截并定位文章行（清筛选 / 展开祖先 / revealLeaf / is-active + is-located）、点上级目录选中目录行、库外文章不拦、非面包屑与文字对不上不拦、面板未开时走 `activateView` 再定位。
- README「顶栏面包屑」段落补了事件流 mermaid 流程图（捕获阶段先收到 → 命中才截断 → 改道面板；不命中放行 → 原生 span 监听 → 原生文件页）。

## 4.11.0（2026-12-27）改名单独一组 + 右键菜单重排 + 新建后跳到主编辑区

- **新建后跳转**：`createNoteAt` 落盘后不再 `getLeaf("tab")`（面板在左侧栏、焦点在侧栏时会把新标签开进侧栏，主编辑区不动），改走 `openNoteInMainArea()`：只认主编辑区（`workspace.rootSplit`）的叶子 —— 当前激活的是主区 Markdown 编辑器就复用，否则取主区最近的未钉住 Markdown 叶子，都没有才 `getLeaf(true)` 在主区新开标签页；打开后 `revealLeaf` + `setActiveLeaf(focus)`。手动新建条与 AI 建议目录两条入口都走这一条路径。
- **右键菜单重排**：最顶部新增「修改文章及其文件夹名字」单独一组（前后各一条分割线）；下面 14 项按用户指定顺序连续排列：创建笔记-附带元数据模板 / 创建笔记-附带元数据模板-AI建议目录 / 创建文件夹 / 删除笔记-附带删除关联files文件 / 删除文件夹-附带删除关联files文件 / 复制文章-无元数据 / 复制文章-包含元数据 / 打开文件夹目录 / pdf格式-md文档输出pdf / 压缩包格式-将files文件和md文章打包为压缩包格式 / 复制AI提示词-将该文章的json数据补全 / 更新 / 将该文件夹json数据补全 / 更新。`打包文章为pdf` → `pdf格式-md文档输出pdf`、`打包文章-将files…` → `压缩包格式-将files文件和md文章打包为压缩包格式`、`打开文件夹目录位置` → `打开文件夹目录`。
- **AI 提示词四项按对象拆分**：文章两项只对笔记行可点，文件夹两项只对目录行可点；原来混用的「该文章或文件夹」标题拆成两条明确标题。`META_FIX_MENU_TITLES` 新增 `folderFill / folderUpdate`，`scopeFill / scopeUpdate` 改为文章专属。
- **筛选结果提示词保留但不再常驻**：空白处右键且 `filteredRels()` 非空时，末尾追加一条分割线 +「复制AI提示词-将筛选结果的json数据补全 / 更新」两项；没有筛选命中时不出现（菜单回到 16 项：改名 + 分隔线 + 14 项）。
- **修改文章及其文件夹名字**（新功能）：`RenameNoteModal` 单输入框（预填旧名、Enter 提交、Esc 取消、失败提示留在弹窗内）；`FinderPanel.renameNote()` 同名文章目录先改 md 再改文件夹（`files/` 跟着搬），异名 / 共享目录只改 md；重名拦截；走 `fileManager.renameFile`（链接自动更新），改完调 `plugin.rekeyMeta()` 把元数据表 key 挪到新路径，并 `markDirty + render + Notice`。
- 测试：`run-tests.js` 第 12 / 18 / 21 节菜单断言按新顺序重写，新增第 24 节（改名弹窗、同名目录两步改名、异名只改 md、非法字符清洗、空名拦截、元数据 key 迁移、`openNoteInMainArea` 三种情况、`createNoteAt` 建完跳主区）。

## 4.10.0（2026-12-27）「让 AI 建议目录」弹窗改上下四步 + 临时上传

- **布局改上下单列**：去掉左右两栏（`qf-ai-cols` / `col-left` / `col-right` 及窄屏塌单列的 media query），四步竖排直接挂在弹窗内容区，按操作顺序从 1 到 4 排。
- **步骤重排**：① 粘贴正文（可选）→ ② 起个名字 → ③ 复制提示词 + 目录结构 + 粘贴的 md 正文 → ④ 把 AI 的「路径:」粘回来。粘/拖入正文后立刻自动取第一个 `# 标题` 填进名字框（用户手动改过就不再覆盖；新内容没有 H1 时清掉上一次的自动名）。
- **第 3 步调整**：删掉「只复制目录结构」按钮；「带上已有文章名」勾选框从按钮上方挪到复制按钮**右边同一行**；复制按钮改名为「复制提示词 + 目录结构 + 粘贴的 md 正文」（固定文案，不再随有没有正文变）。
- **临时上传**：按钮由「从文件选」改为「临时上传」；正文框支持把本地 `.md / .markdown / .txt` 直接拖进来读取（拖入时虚线描边提示）。读完立刻销毁：`fileInput.value` 清空、不保留 File / 文件名、不复制进库；上传的正文与直接粘贴走同一条下游（`setArticle` 只取文本，名字取 H1，没有 H1 才退回文件名）。
- **框更矮**：正文框 `clamp(80px, 12vh, 150px)`、只读预览框 `clamp(80px, 12vh, 140px)`、路径粘贴框 `clamp(48px, 7vh, 76px)`，四步能同屏看到；仍可手动拖高。
- 文案同步：未粘路径时的吸底提示改为「先做第 3 步…」；缺名字提示改为「第 2 步『起个名字』」；弹窗说明改为从上到下四步。
- 测试：`run-tests.js` 第 18 节布局 / 复制 / 临时上传断言改写并新增（拖入读取、读完销毁、勾选框位置、无复制结构按钮），总 614 项，608 通过，余 6 条为既有真库数据漂移基线。

## 4.9.1（2026-12-25）README 精简为插件介绍 + 版本记录拆分

- README 不再内置真库快照统计（754 篇、18/192 目录、641/112 时效分布、筛选各条件篇数等）、旧测试对账数字与历史版本段落——这些数字会随库内容变化，不适合当插件介绍；改为通用说明或以当前库为准。
- 历史版本记录迁到本文件 `CHANGELOG.md`；README 只保留功能用法 + 简短「测试」入口并链接到本文件。
- 「按元数据过滤」表去掉「库里的量」一列；示例目录名换成当前库的真实目录；「让 AI 建议目录」提示词里的示例目录同步改为 `00_服务器相关软硬件学习`。
- README 正文去掉版本号标注与旧版沿革措辞（如「4.x 起」「以前删掉了」），只保留兼容性说明。
- 无功能逻辑变更。

## 4.9.0（2026-12-25）左侧栏拆双标签页：整理页 + AI · RAG 页

- **左侧栏两个标签页**：`files-diy`（整理页：目录树 / 筛选 / 格式校验）与 `AI · RAG`（新视图 `RAG_VIEW_TYPE = "xyblue135-files-diy-ai"`，独立 `ItemView` + `RagPanel`），各自保留输入与结果状态，共用同一份索引、RAG 引擎与 RAG 设置。
- **整理页恢复干净**：移除 4.8.0 的顶栏 RAG 条与「结果替换目录树」逻辑，搜索框回到第一行独占；右侧新增 ✨ 入口按钮（`.qf-head-ai`）一键切到 `AI · RAG` 标签页；命令面板新增「打开 AI · RAG 面板（左侧栏）」。
- **AI · RAG 页**：常驻 RAG 输入条 + `RAG` / `AI` 启停 / 齿轮（RAG 设置）；结果区独立成页（引导 → 检索中 → 命中卡片 / 错误 / stale），标题行「清空」替代「返回目录」，再点 `RAG` = 重跑当前问题；无索引时仍给「建立索引」并带进度自动重跑。
- **标签页开关记忆**：新增设置 `aiPanelOpen`，`layout-change` 防抖同步（卸载途中不记账，免得把「开着」误写成「关了」）；重启 / 插件重载后自动恢复；`refreshViews()` 同时刷新两个面板（AI 页只对齐顶栏状态，不打断正在进行的检索）。
- **真机 Electron 实测（Obsidian 1.12.7 / Electron 39）**：✨ 入口切页 → 左侧栏出现 `AI · RAG` 标签页（图标 `sparkles`）；真库检索 8 篇、首条 `nginx配置SNI`；切回整理页目录树完整且无 RAG 条；切回 AI 页结果与输入仍在；「清空」回引导态；AI 启停落盘；齿轮弹窗 14 个字段行；`disablePlugin/enablePlugin` 重载后两个标签页都自动恢复；面板宽度 390px 无横向溢出。
- **测试**：`run-tests.js` 第 23.6 / 23.6b 节改写并新增断言（整理页无 RAG 条 + ✨ 入口、独立 `RagPanel` 全流程、`FilesDiyAiView` 注册 / 激活）；总 608 项，597 通过，余 11 条为既有真库数据漂移基线。

## 4.8.0（2026-12-25）元数据枚举中文化 + 筛选拆分 / 复检阈值 + 本地 Offline RAG

- **元数据枚举全面中文化**（读端兼容旧值，写端只写中文）：`status` 完成 / 未完成；`visibility` 开放 / 私密；`AI_freshness` 可用 / 部分可用 / 不可用。模板、校验、提示词、右键、设置、README 全部同步；真库 754 份 `files/metadata.json` 已批量迁移（备份与工具见 `tools/migrate-enums-20261223.py` / `tools/verify-metadata.py`）。
- **筛选面 10 项**（两组各 5 项）：
  - 文章结构判断：缺元 / 键名错误 / 键值格式校验 / 名字格式 / 异名（不变）
  - 文章内容判断：未完成 / **内容部分可用** / **内容不可用** / **复检100天未审查文章数据** / 空白文章（原「内容过期需复核」拆成两个条件）
- **「复检 N 天未审查文章数据」**：默认 100 天，`AI_last_verified` 早于「今天 − N 天」或从未复检都算；N 存在设置 `recheckDays` 里，改过就一直保留，不会回落。改法：设置页「复检天数 N」，或**双击这个按钮**弹窗改；手打 `@复检30` 可临时指定。按钮文案跟着 N 变。提示词 / `metaFixIssues` 新增「复检超期」类（第 10 类），与右键复制提示词联动。
- **顶栏新增独立 RAG 条**（最上面一行，与搜索框同格式）：输入条 + `RAG` / `AI` 启停 / 齿轮（RAG 设置）三按钮；RAG 检索结果**替换正文区目录树**，可「返回目录」或再点 `RAG` 退回；在下面的搜索框输入或点筛选条件会自动退出 RAG 视图。AI 按钮只做启停（`settings.aiEnabled`），聊天接口待接入。
- **本地离线 RAG 引擎**（`lib/rag.js`，UMD）：正文按 `##`~`####` 切块（围栏内不切，800 字 / 重叠 80 / 每篇最多 2 块）+ 每篇 1 个元数据块；BM25（中文 unigram+bigram + ASCII 词）与 `bge-small-zh-v1.5` 量化 ONNX（512 维，CLS pooling + L2）两路召回，RRF(k=60) 融合取 topK（默认 8）。索引在库根 `00-rag/index/{manifest.json, chunks.json, vectors.f32}`，按文章与块 hash 增量构建；设置变化后 `search()` 返回 `stale:true` 提示重建。ONNX 线程可配（4 线程最快，8 线程回退；探测失败退回 1 线程）。
- **RAG 设置弹窗**：14 个元数据字段逐项选扫描模式（`status` / `visibility` / `AI_freshness` 的跳过·都看·只看某值；`updated` / `AI_last_verified` 的跳过·都看·最近 N 天；`AI_technical_depth` 的自定义范围；其余字段看 / 不看）+ topK；填错拦截提示；「保存」/「保存并更新索引」。设置页新增 RAG 小节（打开 RAG 设置 / 更新索引 / RAG 目录 `ragBaseDir`）。
- **命令与工具**：命令面板 `RAG：建立 / 更新本地检索索引（ONNX，离线）`；离线预建脚本 `tools/rag-build.js`（`--threads` / `--batch` / `--force` / `--base`）。
- **真机 Electron 实测（2026-12-25，Obsidian 1.16.2 / Electron 39）**：修掉一处真实 bug —— Obsidian 渲染进程存在全局 `module`（插件 main.js 的模块对象），UMD 原来据此走 CJS 分支把引擎写进 `module.exports`，导致 `<script>` 载入后 `window.FILES_DIY_RAG` 恒为空、RAG 条一直提示加载失败。改为「宿主 `module.exports` 非空时不覆盖、只挂 `window.FILES_DIY_RAG`」后真机通：真库检索返回 8 篇、首条命中正确，`new Function` 加载 ONNX 运行时不受限（页面 CSP 只约束 style-src），`require('fs')` 在渲染进程可用；线程探测失败按设计退回单线程。
- **测试**：`run-tests.js` 新增第 23 节（83 条，含真库索引校验、真实检索与「渲染进程已有全局 module 时 `<script>` 载入仍能挂 window.FILES_DIY_RAG」回归）；总 606 项，595 通过，余 11 条为既有真库数据漂移。`styles.css` 增加 RAG 条 / 结果卡 / 设置弹窗样式并删除旧 AI 占位按钮样式。

## 4.7.1（2026-12-25）修锁子范围与两行排版

- **锁子只管两组筛选条件**：`最近打开 / 最近完成` 挪出筛选行（回到筛选行下面单独一行，`root` 直接子节点），不再跟着上锁、也不再被压灰；点它照常生效。
- **「全部展开 / 全部折叠」放回筛选行末尾**（`qf-tools` 真正成为 `qf-filterrow` 的子节点，之前建在 `root` 下，会单独占一行、把搜索框和筛选行之间的间距撑开）。
- 锁定时**去掉 `pointer-events: none`**：点条件按钮时事件能落到 chip 上，`guardFilterClick` 才能抖一下锁子提示「先解锁」（之前鼠标点真机没任何反馈）；改由 JS 拦（`lockable` 标记）＋ CSS 只负责压灰 / 去色 / 禁用 hover，`tabindex=-1` 只给 8 个条件按钮，最近打开 / 最近完成不受影响。
- 排版：`.qf-presets` 恢复 `flex: 0 0 auto`（根容器是纵向 flex，之前的 `flex: 1 1 auto` 会把它纵向拉伸顶掉目录树），只有筛选行里的那份才 `flex: 1 1 auto; min-width: 0`；锁子高度对齐第一组小标题；筛选行下边线与最近打开行上边线不再叠成 2px；AI 占位按钮改 flex 居中；弹窗里筛选行左内边距收紧。
- 测试新增 3 条（工具按钮在筛选行里 / 最近在一行外、锁只作用于 8 个条件、锁定时点「最近打开」照常生效）。`run-tests.js` 510/521（余 11 条为既有库数据漂移：库已无缺元 / 未完成 / 名字不合规的文章）。

## 4.7.0（2026-12-24）名字格式 / 异名 提示词：按正文拟名 + 打分，只出【改名计划表】不执行（两轮流程）

- 标题命名原则：先在原名上把不合规的字符 / 空格处理掉，**尽可能保持原标题、不大幅改动**，保留原名中的关键信息与技术词；确实不行才按正文内容重塑。
- **名字格式**（`@名字`）：让 AI **按文章正文内容拟一个新名字**（不是简单删空格）—— 遵守结构规则（不含空格 / `# % [ ] | ^` / 首尾点 / ≤60 字），中文为主、干净可读。**本轮不要改名、不要移动文件**。
- **异名**（`@异名`）：**按正文内容给「md 文件名」和「所在文件夹名」各打 1~10 分**：高分者保留、另一边对齐它；都不够准则按正文重新拟名统一两边（同样尽量不大改原标题）；同分且都不差时保留 md 文件名对齐文件夹名。**本轮不要改名、不要移动文件**。
- 文末新增 **【改名计划表】**（markdown 表格）：`| 旧路径 | 现名（笔记名 / 文件夹名） | 拟改成 | 改动点 | 理由 |`，没有名字问题的篇不用列。
- **两轮流程**：第一轮只体检 + 出改名计划表；作者核对后自己圈定哪些要改哪些不要；**只有作者明确回复确认后，第二轮才执行改名**（md 与同名文件夹一起改成 `新名字/新名字.md`，同步正文相对链接）。
- 测试：第 20 节 3 条断言同步为「本轮不改名 / 保持原标题 / 改名计划表 + 两轮流程」；`run-tests.js` 510/518，余 8 条为既有库数据漂移。

## 4.7.0（2026-12-23）提示词口径改名 + 第一行搜索平铺 / 第二行筛选上锁

- **提示词 / 筛选口径改名**：
  - `内容校验` → **键值格式校验**（`@格式` 同义输入不变；`PRESET_GROUPS`、`META_FIX_KINDS`、`metaFixIssues` 输出、提示词「按问题怎么修」、README、测试全部同步）。
  - `空壳` → **空白文章**，过滤原则从 `< 50` 改成 **`token_count ≤ 10`**（`@空` / `@empty` / `@blank` 同义，`parseQuery` 的 `size.max` 由 50 改 10；`metaFixIssues` 的「空白文章」也按 ≤10 判定；提示词文案同步）。
  - **名字格式** 提示词改成强调**达成约定结构「分类 / 名字 / 名字.md」的兼容性**（链接解析、跨平台、URL 编码都稳）：md 文件名 / 所在目录名不能含空格、`# % [ ] | ^` 等保留字符，不能以 `.` 开头/结尾，不超过 60 字；只给改名建议，不自动改名 / 移动。
- **面板左上角改两行**：
  - **第一行 = 普通搜索框** + 右侧**预留 `AI` 按钮**（占位 UI，暂不可用，后期接 RAG / AI 的入口）。普通搜索（标题 / 拼音，无 `@` 条件）的结果**平铺**列出：只有 md 文章行，**不显示文章所在目录层级**（没有目录行、没有缩进 / 竖线栏），命中多少列多少。`@` 条件筛选（缺元 / 过时 / 最近打开…）仍走树上剪枝。
  - **第二行 = 筛选条件**（`PRESET_GROUPS` 两组）：**默认锁定**——只锁这两组条件（整组压灰 `is-locked`、`tabindex=-1`、点上去只让锁子抖一下），左侧一把小锁（`lock` 图标），点锁子解锁（换 `unlock`、恢复原色）。**锁子不管「最近打开 / 最近完成」和展开 / 折叠工具**。解锁状态只是面板内临时状态，不写进 settings。
- 面板 `mount()` 的 DOM 顺序：`qf-head`（搜索框 + AI 占位按钮）→ `qf-filterrow`（锁子 + `qf-presets`（两组条件）+ `qf-tools`（展开 / 折叠，行末））→ `qf-presets-recent`（最近打开 / 最近完成，锁子管不到）→ 新建条 → 筛选状态条 → 目录树。
- 测试：`run-tests.js` 同步改名与阈值断言（第 16 节改成「空白文章阈值 10」：10 / 0 命中、11 不命中；第 11 节新增锁定态 2 条 + 第 9b 节改成「搜索平铺」断言）。`run-tests.js` 507/516，余下 9 条为既有库数据漂移（库规模与缺元 / 未完成文章数随时间变化），与本次改动无关。

## 4.6.0（2026-12-23）统一右键菜单 + 打包 PDF / ZIP + 提示词拆分补全/更新

- **右键菜单统一形状**：目录行 / 笔记行 / 空白处共用同一张 14 项 + 3 条分隔线菜单，按落点置灰；每个分区统一图标（笔记 `file-text` / 复制打包 `package` / 文件夹 `folder` / AI `sparkles`）。新增/改名：`创建笔记-附带元数据模板`、`创建笔记-附带元数据模板-AI建议目录`、`删除笔记-附带删除关联files文件`、`复制文章-无元数据`、`复制文章-包含元数据`、`打包文章为pdf`、`打包文章-将files文件和md文章打包为压缩包格式`、`打开文件夹目录位置`、`删除文件夹-附带删除关联files文件`。删除笔记只在笔记行可点（目录行灰），删除文件夹只在目录行可点（笔记行灰）。
- **打包文章为 PDF**：弹窗填输出目录（默认上次目录 / `下载/files-diy-export`）；md 优先用 Obsidian `MarkdownRenderer` 渲染（失败兜底内置极简渲染），再调用本机 Edge / Chrome headless `--print-to-pdf`；多篇合并一份，每篇另起一页。
- **打包文章为 ZIP**：纯 Node `zlib` 写标准 zip（UTF-8 文件名），单篇打包文章目录（md + files/），目录打包整棵子树。
- **提示词拆分补全 / 更新**：`buildMetaFixPrompt(..., { mode: "fill" | "update" })`。补全只列有问题的文章；更新列范围内全部文章，新增「更新重点」段，逐篇按当前正文重评 10 个 `AI_*` 字段、重写 `AI_freshness_note`、`AI_last_verified` 写今天。
- 设置新增 `exportDir`（记住上次导出目录）。测试：菜单断言全部按新结构重写，第 22 节新增更新模式 / 导出范围 / HTML / ZIP / crc32 断言；test/run-tests.js 496/506（余下 10 条为既有库数据漂移）。

## 4.5.2（2026-12-23）筛选结果整批补元提示词（仅空白处可点）

- 三个右键菜单都新增一项「**复制筛选结果 · 元数据补全提示词**」：**只有空白处可点**（点了「缺元」等条件之后，直接把当前筛选命中的全部文章拼成一份提示词）；目录行 / 笔记行里这项置灰（行上的「复制元数据补全提示词」仍只负责这一行自己的范围）；搜索框为空或筛选没命中笔记（如 `@空目录`）时也置灰。
- `buildMetaFixPrompt` 新增 `{ kind: "filter", rels: [...] }` 范围 + `opts.scopeLabel`：范围行写「当前筛选结果「@缺元」命中的全部笔记（N 篇）」；`copyMetaFixPrompt` 的 Notice 加「筛选结果」前缀。
- 面板侧：`filteredRels()`（去重、按筛选结果顺序）/ `copyFilteredMetaFixPrompt()`。
- 测试：第 20 节新增 8 项（filter 范围、清单过滤、去重、空白菜单可点 + 点下去复制正确文本、空结果置灰）；菜单结构断言同步更新。`run-tests.js` 480/490，余下为库数据变动导致的既有漂移（7 条 + 本轮库少了/改了文章带出的 3 条，与本次无关）。

## 4.5.1（2026-12-23）元数据补全提示词：10 个 AI_ 字段全部写齐

- 旧提示词只让 AI「补缺的那几项 / 已有字段不要动」，结果一篇缺元的文章只补了 `AI_title / AI_tags / AI_technical_depth / AI_summary_short`，其余 `AI_last_verified / AI_freshness_note / AI_summary_long / AI_take / AI_qa` 继续是 null。
- 新口径：**只冻结 4 个工作流键** `status / visibility / updated / token_count`；清单里每篇的 **10 个 `AI_*` 字段都要写齐、写准**（null 必补，和正文不符 / 陈旧占位的改准确，仍准确的保留）；`AI_last_verified` 每次复核写当天（ISO 8601，`+08:00`）。
- `@缺元` / 提示词「缺元」同步放宽：从「4 个核心键缺任一项」改成 **10 个 `AI_*` 字段缺任意一项**（`META_FIELDS` 扩成 10 个，`missingMeta` 读 `formatIssues().empty`）。否则一篇核心 4 键已齐、但 `AI_take / AI_qa / AI_summary_long` 还是 null 的文章会被判「没问题」，右键连提示词都不给。全库 `@缺元` 篇数随之变化（当前库 `@缺元` 1 / `@全元` 753）。
- 「缺元」「未完成」「内容过期需复核」「空壳」四类的修法同步改写：缺元列出缺哪几个 AI 字段并逐个补齐（10 个缺一不可）；未完成不改 `status` 但 AI 字段照常补；过期类 10 个字段全部按最新正文重核；空壳仍不编摘要 / 锐评 / 问答（可按文件名给 `AI_title`）。
- 回报格式改为「已改：逐项列出 10 个 AI_ 字段写了什么 ｜ 未改：4 个工作流键保持原值」。
- 测试：`run-tests.js` 第 20 节新增 5 项断言（冻结键、10 字段列全、缺元不再写「不缺的别顺手改」、`AI_last_verified` 写今天、开头点题）；第 12 节改成 10 个 `AI_*` 字段口径。

## 4.5.0（2026-12-23）复制元数据补全提示词

- 右键菜单新增「**复制元数据补全提示词**」：目录行（含子目录）/ 笔记行（单篇）可点，空白处置灰。插件仍不联网、不改文件，只把一段可复制的修复包写进剪贴板。
- 修复包 = 范围（库根 / 路径 / 篇数 / 8 类问题计数）+ schema 2 的 14 键口径与硬规则 + 逐篇问题清单（只列有问题的篇，不带正文）。
- 检测口径与面板 8 个条件按钮一一对应：缺元 / 键名错误 / 内容校验 / 名字格式 / 异名 | 未完成 / 内容过期需复核 / 空壳；写明各类的修复边界（名字格式、异名只报告不动文件；未完成不改 status；空壳不编正文）。
- 名字格式同一毛病（目录名 = 笔记名）时合并成一条，不重复报。
- 测试：`run-tests.js` 新增 12 项（范围过滤、8 类计数、提示词口径、清单内容、单篇范围、无问题不复制、剪贴板集成）；菜单结构断言同步更新。

## 4.4.0（2026-12-22）最近完成 + 平铺最近 + 自动宽度 + 右键增强 + 面板时间置顶

- 命令条第三行新增「**最近完成**」按钮（`@最近完成` / `@recentdone`）：`status: done` 按 `updated` 倒序取最近 40 篇。
- 「最近打开」「最近完成」改为**平铺清单**：不显示目录层级、不出目录行，第一行就是最新的那篇。
- 筛选条件变化时自动把左侧栏放宽到够显示最长标题（只放宽不缩窄，上限 42% 窗口 / 680px）。
- 右键菜单：「新建笔记」改名「**创建笔记 - 附带元数据模板**」（AI 项同步为「创建笔记 · 让 AI 建议目录」）；目录行 / 笔记行 / 空白处（置灰）新增「**打开文件夹位置**」（Electron `shell.openPath` 打开系统文件管理器）。
- 右侧栏元数据面板：`更新时间` / `复检` 提到最上方并显示完整本地时间 `YYYY-MM-DD HH:mm:ss`；`AI_title` 每个候选标题占一行（不再用 ` · ` 串联）；字段之间加空行间距。
- 测试：`run-tests.js` 462 项全过（新增最近完成 / 平铺 / 菜单 / 面板时间与换行断言）；`smoke-real-vault.js` 仍为既有快照漂移 4 条。

## 4.3.0（2026-12-22）元数据 schema 2

- `files/metadata.json` 升级为 **schema 2**（14 键顺序不变，值改为 JSON 原生类型）：
  - `AI_title`：`《A》《B》` 字符串 → `["A","B"]` 字符串数组
  - `AI_tags`：字符串 → 字符串数组；去前导 `#`、空白转 `-`、去重
  - `AI_qa`：整段文本 → `[{ "q": "...", "a": "..." }]`
  - `AI_take`：去掉固定前缀 `【AI锐评 仅供参考 可能出错】`，只留正文
  - `updated` / `AI_last_verified`：17 位数字串 → ISO 8601 带毫秒与本地时区（如 `2026-07-31T23:56:38.416+08:00`）
  - `AI_freshness`：`可用 / 部分可用 / 不可用` → `fresh / partial / stale`
- 新增 `canonicalMeta(raw)`（`main.js`）：读取、写盘、导入共用；旧格式 / 字符串数字自动升级，空串归 `null`，固定键序，未知键原样追加，幂等。所有写盘路径（编辑、导入、新建、token 重算）只输出 canonical schema 2。
- 格式校验改为按 JSON 原生结构判断（数组 / 对象 / 枚举 / ISO / number）；`@可用/@部分可用/@不可用/@过时/@旧` 等查询同步用新枚举（别名不变）。
- 右侧栏编辑表单同步：标题一行一个、标签逗号/换行分隔（自动去 `#`、空格转 `-`）、问答按「问：… / 答：…」成块、时效下拉 `fresh/partial/stale`、`updated` 用 ISO 输入。
- 库内全部 `files/metadata.json` 已批量迁移（当前 754 篇；备份在 `C://Users//xyblu//WorkBuddy//2026-11-06-20-26-00//backup//metadata-schema2-20261222//`），每份都写成 canonical JSON（UTF-8 无 BOM / LF / indent=2 / 末尾换行）；md 正文未动。
- `tools/verify-metadata.py` 升级为 schema 2 全量体检（类型 / 枚举 / ISO / 标签 / 问答 / canonical 文本 / 键序）。
- 测试：`run-tests.js` 454 项全过；`smoke-real-vault.js` 23 项全过（真库结构字段：标题数组 / 标签 / 问答 / 锐评 / 复检时间 / 时效枚举均校验通过；对账数字见上方「离线回归」）。

## 4.2.0（2026-12-22）元数据面板移到右侧栏

- 4.1.0 把卡片钉在正文顶部太抢眼（用户反馈影响观感）；**改成右侧边栏的独立标签页** `MetaPanelView`（视图类型 `xyblue135-files-diy-meta`，标题「元数据」），和大纲同级。
- 不再往 markdown 视图 `view.contentEl` 插任何 DOM：移除 `qf-meta-host` 与逐 markdown 叶子同步的逻辑；面板用 `file-open` 记住当前 md，自己取元数据渲染。没有打开文章 / 白名单外显示一行占位。
- 启动时（`onLayoutReady`）若开关开着、右侧栏还没有该标签页、且开着 md 文章，会自动挂上（之后 Obsidian 保存布局，手动关掉就不会再被强开）；命令面板加「打开元数据面板（右侧栏）」；设置项改名「右侧栏显示元数据面板」（仍用 `metaCardInNote` 键），关掉时 `detachLeavesOfType` 收掉标签页。
- CSS：`.qf-note-meta` 改成占满侧栏宽度、无边框无背景；编辑表单改单列适配窄侧栏。
- 测试：第 21 组更新为 26 条（含 `MetaPanelView` 打开 / 占位 / 关闭）；`run-tests.js` 447 项，444 通过（余 3 条既有快照漂移）。

## 4.1.0（2026-12-22）正文顶部元数据卡

- 4.0.0 把元数据搬出 md 后 Obsidian 自带属性面板空了；新增**正文顶部元数据卡**（`NoteMetaCard`，插在 `view.contentEl` 顶部，宿主加 `.qf-meta-host` 改纵向 flex）：状态 / 可见性 / 时效 / 深度 / token 数 / 更新日期标记 + 标题 / 标签 / 短摘要；点「展开」显示长摘要 / 点评 / 面试问答 / 时效说明 / 原始时间戳。
- 卡片可编辑：点「编辑」就地出 14 键表单（select / text / number / tags / textarea），保存走 `saveNoteMetadata`——写 `files/metadata.json` + 更新内存表 + 索引重算 + 面板与卡片刷新；校验不过不写盘，未知键原样保留，编辑中刷新不覆盖输入。
- 新设置 `metaCardInNote`（默认开）、`metaCardOpen`（默认关）；设置页加「正文顶部显示元数据卡」开关。`file-open` / `active-leaf-change` / `layout-change` 120ms 防抖同步；`onunload` 清掉所有卡片节点。
- 测试：第 21 组 26 条（纯函数 + FakeEl 渲染 / 展开 / 编辑 / 保存 / 校验 / 白名单外 / 开关 + `MetaPanelView`）；`run-tests.js` 447 项，444 通过（余 3 条为既有快照漂移）。

## 4.0.0（2026-12-22）元数据搬出 md

- **文章 md 不再有任何 frontmatter**：14 个键整体迁到同目录的 `files/metadata.json`（JSON 对象，键名/顺序不变；`updated`、`AI_last_verified` 存字符串，避免 JS 17 位整数精度丢失）。
- 插件读元数据改为读 `files/metadata.json`（`onload` 时分批预读；`metadata.json` 变动 300ms 防抖重读），没有这个文件时才退回读旧 frontmatter。
- 新建笔记：md 正文留空，14 键模板写进 `files/metadata.json`（AI 键为 null）。
- 导入 md（AI 建议目录 / 粘贴正文）：开头的旧 frontmatter 解析进 metadata，正文不留 `---`。
- 复制文章（含元数据）：` ```json ` 元数据块 + 正文；不含元数据：只正文。
- token_count 自动重算改为改 `files/metadata.json` 的 `token_count` 字段。
- 库已从 `D:\2document\obsidian_data` 迁到 `D:\0000\deskbox_control\grid_4\obsidian_data`，离线测试 harness 的 `VAULT_ROOT` 同步改（可用环境变量 `QF_VAULT_ROOT` 覆盖）。
