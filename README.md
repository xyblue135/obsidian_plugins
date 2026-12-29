# xyblue135-obsidian-plugins

xyblue135 的 Obsidian 插件合集（自研 14 个 + 打包的第三方 6 个）。

> **仓库根 = `<vault>/.obsidian/plugins/`**，也就是「要备份的东西本身」。
> 克隆下来直接放进 vault 的 `.obsidian/plugins/` 即可，插件可以原样加载。
>
> 文章与插件现在一起放在**私有**整库备份仓 `xyblue135/obsidian_data` 里（`.git` 在库根，
> 2026-12-29 起文章目录 + `.obsidian` 配置与插件整库快照备份）；本公开仓只挑插件源码。
> 本公开仓的 git-dir **外置**在库外（`grid_4/obsidian_plugins/repo.git`，远端 `xyblue135/obsidian_plugins`），
> 工作树共用 vault 里的 `.obsidian/plugins/` —— vault 里不再嵌套 `.git`，日常用全局别名
> `git pub status / add -A / commit -m … / push origin main` 操作（即 `git --git-dir=<外置目录>`）。
> **忽略规则随 git-dir 外置放在它的 `info/exclude` 里，本仓库工作树里没有 `.gitignore`**
> （否则 vault 备份仓也会读到它，把 `data.json`、`docs/` 这些「公开不收录但私有要备份」的文件挡掉）。

## 目录结构

```
<vault>/
├── .obsidian/
│   ├── plugins/             # ← 本仓库工作树（公开仓 git-dir 在库外）
│   │   ├── 00_xyblue135-*/  # 自研插件
│   │   ├── <第三方插件>/     # 打包进来的社区插件
│   │   └── README.md        # 就是本文件
│   ├── snippets/            # 个人 CSS 片段
│   ├── themes/              # 第三方主题
│   └── *.json               # Obsidian 本体个人配置
├── .trash/                  # Obsidian 废纸篓（私有备份仓忽略）
├── 00-rag/                  # RAG 索引与模型（2026-12-30 起私有备份仓也一起备份）
├── 00-files-diy-.../         # 文章 + 附件（私有备份仓的主要备份内容）
└── .git/                    # 私有整库备份仓 obsidian_data（work-tree = 整个 vault）
```

> 仓库根为什么放在 `plugins` 而不是 `.obsidian`：后者还装着 Obsidian 本体的
> 个人配置（`workspace.json`、`hotkeys.json`、`snippets/`、`themes/` …），
> 那些既不叫插件、也不该公开。根下移之后，`git pub status` 的结果就是
> 「哪些插件改过 / 哪个新插件还没入库」。

## 自研插件

| 插件 | 版本 | 说明 |
|---|---|---|
| `00_xyblue135-ai-search` | 1.1.2 | 本地召回 + AI 精排两阶段检索白名单文章，支持语义向量召回、标签/深度过滤、流式 AI 问答与引用跳转；**含面试问答模式**（ragfile 桥接 + 第一人称直答） |
| `00_xyblue135-char-count-updater` | 4.1.4 | 按白名单更新 `token_count` 字段，中英文分倍率粗略估算 |
| `00_xyblue135-docs-archiver` | 1.0.5 | 为 `my_blog/00_docs` 下笔记推荐归档文件夹：AI 推荐为主，本地打分兜底；一键移动（连同笔记同名目录与 `fu_jian` 整体搬移） |
| `00_xyblue135-docs-nav` | 0.5.7 | 平铺矩形树图浏览知识库（方向 → 小组角标 → 技能簇，纯 DOM 自绘、不跳页不重排）；技能树 + 学习树（虚线浅块 = 建议学习，可开关）；点块看详情与代表笔记；可导出技能清单 / 学习清单 / 文章精简内容（AI 标题、短摘要、长摘要可选） |
| `00_xyblue135-files-hider` | 1.0.2 | 右键视觉隐藏指定文件夹，不影响搜索与其他插件访问 |
| `00_xyblue135-image-zoom` | 1.4.4 | Shift + 滚轮临时调整正文图片尺寸，并提供可配置相框 |
| `00_xyblue135-metadata-ai` | 0.10.3 | 用 OpenAI 兼容 API 维护 AI 摘要 / 标签 / 技术深度 / 时效性等 frontmatter 字段；**含模板补全**（新建笔记自动补齐缺失字段） |
| `00_xyblue135-files-diy` | 4.25.0 | 左侧栏干净目录树（白名单自治）：只列 `.md`、隐藏每篇的 `files/` 目录（附件 + `metadata.json`）；**4.0.0 起文章 md 不再有任何 frontmatter，14 键元数据全部存在 `files/metadata.json`**（新建/导入/复制/token 重算都走 JSON）；压平同名目录、空目录也露出；拼音首字母 + 结构条件剪枝（`/分类` `#标签` `@undone` `@缺元` `@未知键` `@格式` `@缺键` `@名字` `@异名` `@空目录` `@最近`），目录右侧「命中/总数」；命令条分「文章结构判断 / 文章内容判断」两组 + 最近打开；右键创建文件夹 / 新建笔记（空正文 + 14 键模板写进 `files/metadata.json`）/ 让 AI 建议目录 / 删除 / 复制文章；**含 14 键元数据格式校验、名字格式校验（md 文件名 + 目录名，禁空格与保留字符）与 `token_count` 自动统计**；**4.2.0 右侧栏元数据面板（和大纲同级）：显示当前文章的只读元数据（可展开长字段），点「编辑」就地改 14 键写回 `files/metadata.json`（不碰 md 正文、不往正文插 DOM）**；**4.3.0 元数据 schema 2：`AI_title` / `AI_tags` 为字符串数组、`AI_qa` 为 `{q,a}` 数组、`AI_take` 去旧前缀、`created` / `AI_last_verified` 为 ISO 8601、`AI_freshness` 为 `fresh/partial/stale` 枚举，写盘统一 canonical JSON（旧格式读取时自动升级）**；**4.18.0 AI 问答：AI · RAG 页顶栏 AI 打开后先本地 RAG 检索，再把命中片段交本机 Ollama `/api/chat` 作答（`[n]` 引用对应卡片编号；地址 / 模型 / num_ctx / 深度思考 / 参考篇数 / 字数上限可配，带测试连接）；4.19.0 顶栏改三行（搜索框一行 + RAG 行：RAG 开关 / 重建RAG / 齿轮 + AI 行：AI 开关），RAG / AI 开关带绿红连通性指示灯（绿框正常、红框不通且开不起来，开且连通才绿实心），RAG 变持久化开关（`ragEnabled` 默认开，关掉或未就绪时回车走纯 AI 不查笔记），重建RAG 去紫色描边；4.20.0 两段 system 提示词可在设置里自定义（空=默认），回答块加「重新生成」（不重检索）与思考过程折叠；4.21.0 AI 行加「流式」（默认关，逐字）+「元数据」（默认开，关掉只喂正文）两个开关，撤回时效注入，规格见 docs/RAG-SPEC.md；4.22.0 结果区加一行耗时（RAG 流程 + AI 主流程两段，不算总时间）；4.23.0–4.24.1 曾内置「GitHub 备份」，4.25.0 起拆成独立插件 `00_xyblue135-github-backup`** |
| `00_xyblue135-github-backup` | 1.0.0 | 整库快照强制推送到 GitHub 私有仓（从 files-diy 4.25.0 拆出）：调本机 git + 已配好的 SSH key，不存 token；每次 `push --force` 覆盖远端 main；.git 在库根（文章 + .obsidian 配置/插件 + 00-rag，排除项看库根 .gitignore）；推前扫 ≥5MB 大文件弹框列清单确认；设置页显示上次备份时间/结果；发现嵌套仓库直接报错；仅桌面端 |
| `00_xyblue135-theme` | 1.1.2 | 无需写 CSS 即可自定义背景 / 文字 / 链接 / 标题 / 代码 / 标签等样式 |
| `00_xyblue135-video-triage` | 0.1.2 | B 站链接 → 字幕 → 要点 → 知识库比对 → 三档判定 → 自动写信箱笔记 |

### 侧边栏图标显示规则

侧栏（ribbon）放哪些图标**不由插件决定，由 CSS 片段决定**：
`snippets/xyblue135-brand.css` 里有一份「隐藏清单」，按 `aria-label` 精确匹配把图标 `display:none`。

| 现象 | 原因 |
|---|---|
| 合并后侧栏出现「面试问答控制台」 | 它替换了原来的「面试检索控制台」，按设计**保留可见**（面试要一键直达） |
| 「岗位透镜」看不见了 | 它是 `skill-miner` 的副入口，与主入口「技能提炼」一起收进隐藏清单；进法是命令面板搜「岗位透镜」 |
| 改了图标文案，隐藏就失效 | 清单按 `aria-label` 精确匹配，改名必须同步改清单（`1.0.1` 起已核对过一轮） |

图标要重新显示：删掉 `brand.css` 里对应那行即可。插件自己只负责 `addClass('xyblue135-ribbon xyblue135-ai')`
上品牌色，不再用 `document.querySelector` 事后查找（那种写法一改文案就静默失效）。

### 没有启动台了，藏起来的入口怎么进

2026-11-06 移除了 `00_xyblue135-launcher`（插件启动台）：它本身也被 `workspace.json` 的
`hiddenItems` 藏着，只能从命令面板唤起，实际用不上。被它收编的入口改为：

| 想打开 | 怎么进 |
|---|---|
| 岗位透镜 | 命令面板搜「岗位透镜」（`00_xyblue135-skill-miner:job-lens-open`） |
| 模板补全 | 命令面板搜「模板补全」（`00_xyblue135-metadata-ai:template-audit-*`） |
| 面试问答控制台 | 侧栏图标（保留可见），或命令面板搜「面试」 |
| 其它被隐藏的图标 | 删掉 `brand.css` 隐藏清单里对应那行 |

### 快捷键

**自研插件不注册任何默认热键**：`addCommand` 里没有 `hotkeys` 字段，
`.obsidian/hotkeys.json` 里也没有任何 `00_xyblue135-*` 条目（旧插件 `code-wrap-toggle`
遗留的 `Mod+Numpad9` 已于 2026-11-06 清掉）。命令都在，只是不绑键——
要绑自己去 设置 → 快捷键，键位不会随插件升级被覆盖。

插件内仍保留的按键都是**输入框内行为**，与全局热键无关：
搜索框的 `Enter` / `Ctrl+Enter`（提交/追问）、归档面板的 `↑↓ Enter`、
`image-zoom` 的 `Shift/Alt + 滚轮`（鼠标手势）。

### 重建检索索引（建议用 xyindex 程序）

索引是 `00_xyblue135-ai-search/index.json`，**不在 git 里**，删了也能重建。
界面上有「重建检索索引」按钮，但点了之后只能看状态栏，出问题看不到原因。

配套的独立程序 `xyindex` 就是为了这个（**不在本仓库**，在
`D:\2document\obsidian_data\ai_index`，只要 Node ≥ 18，零依赖）：

```bash
xyindex config vault "D:\2document\obsidian_data"   # 设一次默认 vault
xyindex rebuild --dry    # 先看统计，不写盘
xyindex rebuild          # 真重建
xyindex stats            # 索引体检
xyindex verify           # 结构 / 一致性 / 死链 / 能否真 load()
```

不用开 Obsidian、不联网、不调接口。输出里有「进索引多少篇 / 多少篇没有正文 /
有没有埋 fmFallback 雷 / 带不带向量」这些能直接判读的数字。判读标准与排错见
[`00_xyblue135-ai-search/README.md`](00_xyblue135-ai-search/README.md) 的「索引」章节。

**想彻底避免「程序刚建完、插件启动又覆盖回去」**：把插件的「索引所有者」改成 `external`。
之后插件只读索引，文件更新后 3 秒内自动重载，写盘只有 `xyindex rebuild` 一个入口。
不改成 `external` 的话，改完索引仍然需要重启 Obsidian。


## 打包的第三方插件

社区插件放到本仓库里，是为了**换机时一次 clone 全恢复**，不用去插件市场逐个搜、逐个装。
代码未做任何修改，版权归各自作者。升级时重新覆盖 `main.js` / `manifest.json` / `styles.css` 即可。

| 插件 | 版本 | 用途 | 为什么留在这 |
|---|---|---|---|
| `editing-toolbar` | 2.4.16 | 笔记顶部浮动工具栏（类 Word）：加粗、标题、表格、公式、代码块等一键插入 | 自定义了一套按钮顺序，重装会丢 |
| `file-explorer-note-count` | 1.2.2 | 文件列表里每个文件夹旁显示笔记数 | 无配置，纯功能 |
| `lookout` | 1.2.2 | 宽表格 / Mermaid 大图横向查看：滚轮或 Ctrl+滚轮平移缩放、一键适配画布、全屏打开 | 看知识库里的架构图、流程图离不开 |
| `obsidian-pandoc` | 0.4.1 | 调本机 pandoc 导出 DOCX / ePub / PDF | 依赖本机已装 pandoc；仅桌面端 |
| `recent-files-obsidian` | 1.7.9 | 按最近打开时间列文件，快速回到上次看到的位置 | 配置里 50 条历史，迁移后已修正路径 |
| `unicode-search` | 0.7.1 | 搜索并插入 Unicode 字符（箭头、数学符号、框线等） | 写技术笔记常用 |

> 各插件的 `data.json`（`editing-toolbar`、`recent-files-obsidian`、`unicode-search` 三个有）
> 同样**不入库** —— 里面是个人界面配置。恢复后需要自己在设置里再调一次。

## 注意

- **插件的 `data.json` 不在本仓库**：自研插件的含明文 API Key，第三方插件的是个人界面配置，一并不入库。忽略规则在公开仓外置 git-dir 的 `info/exclude`（`grid_4/_gits/xyblue135-obsidian-plugins.git/info/exclude`，2026-12-30 从原来的 `.gitignore` 搬过去）；从 GitHub 重新 clone 时那段规则不会跟着来，提交前自己确认 `git status` 里没有 `data.json`。
- `index.json`、`reports/`、`node_modules/` 等运行时产物、`*.bak` 备份均不跟踪。
- 克隆本仓库到 `<vault>/.obsidian/plugins` 后，插件能正常加载；需要凭证的照 `data.example.json` 抄一份填上（见下节）。
- `docs-logo` 已于 2026-12-08 退役（状态在 files-diy 面板里可见），它的 `icons.json` / `whitelist.json` 从来不入库；`undone-workbench` 同批退役。两者的完整副本在 `D:\3共享\obsidian-plugins-retired-20261208`，需要时 `git checkout <commit> -- <path>` 也能拿回。
- `mirror`（附件镜像）已于 2026-12-09 退役：附件落位改由 Obsidian 原生设置 `attachmentFolderPath: ./files` 承担，`files-diy` 新建笔记时预建空 `files/`。副本在 `D:\3共享\obsidian-plugins-retired-20261209`。

### 配置与密钥

约定很简单，两条：

| 文件 | 内容 | 是否入库 |
|---|---|---|
| `data.example.json` | 模板，凭证字段留空 | **入库**，供照抄 |
| `data.json` | 真实配置，含明文 key | **永不入库**（已被外置 git-dir 的 `info/exclude` 挡住；私有备份仓 obsidian_data 会收） |

第一次用某个插件（在本仓库根，也就是 `.obsidian/plugins` 下）：

```bash
cd 00_xyblue135-ai-search
cp data.example.json data.json
# 编辑 data.json，填上 apiKey
```

模板是照各插件的 `DEFAULT_SETTINGS` 生成的，**列出全部可配置项及其默认值**，
可以当设置项速查表用；凭证字段一律空串。没写进模板的键也不影响加载 ——
插件启动时会用默认值补齐。

需要填凭证的插件。**字段名已统一**：凡是「OpenAI 兼容接口」的凭证，一律叫
`baseUrl` / `apiKey` / `model`，值填同一套（同一台本地网关，直接复制粘贴）：

| 插件 | 字段 | 说明 |
|---|---|---|
| `ai-search` | `baseUrl` `apiKey` `model` | |
| `docs-archiver` | `baseUrl` `apiKey` `model` | 1.0.3 起统一，旧 `ai*` 键自动迁移 |
| `ai-search`（面试模式） | 共用 `baseUrl` `apiKey`，模型单独 `ivModel` | 面试要快、要短，模型常与主检索不同；其余 `iv*` 键各有默认值 |
| `metadata-ai` | `settings.baseUrl` `settings.apiKey` `settings.model` | 整份配置包在 `settings` 下 |
| `skill-miner` | `settings.baseUrl` `settings.apiKey` `settings.model` | 同上 |
| `skill-miner`（可选） | `settings.searchApiKey` | **不是** LLM 的 key，是 Tavily 搜索的 key，用途不同，保留独立字段 |

> 为什么 `metadata-ai` / `skill-miner` 多一层 `settings.`：这两个插件把整个配置
> 包在 `settings` 子对象里（含版本号、harness 提示词等上百个键），是它们的配置
> 结构如此，不是命名不统一。**字段名本身仍是 `apiKey`**，不该为了整齐去动那一层。

> 真要把 key 放出去过（比如曾经提交过），换 key 才算真解决 —— 从历史里删掉的对象
> 在 GitHub 上还会残留一段时间，且任何拉过旧历史的人手里都有。

### 路径约定

所有插件的目录设置项都是**相对 vault 根**的路径，不是相对 `.obsidian`。

本套环境把文章放在 vault 的子目录 `my_blog/` 下，因此插件的默认值统一带 `my_blog/` 前缀
（`my_blog/00_docs`、`my_blog/00_assets`、`my_blog/00_agent_for_projects` …）。
如果你的库把文章直接放在根目录，把设置里的 `my_blog/` 前缀去掉即可 —— 没有硬编码。
