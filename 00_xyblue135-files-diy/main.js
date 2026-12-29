/*
 * xyblue135 · files-diy
 * 类型：xyblue135 开源插件
 * 说明：入口级笔记定位器。核心是「键盘流 + 拼音首字母」：
 *       - 输入 fzdl 就能找到「反向代理负载均衡」（标题逐字转拼音首字母后做子序列匹配）
 *       - 空格分词 AND；/分类 过滤目录；#标签 过滤标签；@状态 过滤 完成/未完成/开放/私密（旧英文别名仍可用）
 *       - ↑↓ 选择，Enter 当前标签打开，Ctrl+Enter 新标签，Shift+Enter 分屏，Alt+C 复制路径
 *       元数据读自每篇的 files/metadata.json（2026-12-22 起文章 md 无 frontmatter），索引首次打开面板时惰性构建。
 *       左侧栏两个标签页（4.9.0）：整理页（目录树 / 筛选 / 格式校验）与 AI · RAG 页
 *       （本地离线检索，4.8.0 引擎：ONNX 向量 + BM25，模型与索引在库根 00-rag/；
 *        4.18.0 起顶栏 AI 按钮接上本机 Ollama /api/chat：检索命中片段 → 本地模型作答，[n] 引用对应卡片；
 *        4.19.0 顶栏改三行：搜索框一行 / RAG 行（RAG 开关·重建RAG·齿轮）/ AI 行（AI 开关），
 *        开关带绿红连通性指示灯，RAG 关掉或未就绪时回车直接走纯 AI（不查笔记））。
 *       拼音表由 lib/pinyin.js 提供（GB2312 一级字库 + 库内实际用字，pypinyin 数据生成）。
 */
"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const obsidian_1 = require("obsidian");

/* 白名单：只有「库根下的这些目录」纳入管理，其余文件夹（以及库根散文件）一概不看。
 * 写目录名或相对库根的路径都行，例如 "00-files-diy-files-diy-files-diy-files-diy"。
 * 留空 = 管全库（仅为兼容旧配置，不推荐）。 */
const DEFAULT_WHITELIST = ["00-files-diy-files-diy-files-diy-files-diy"];

/* 白名单统一成「去掉首尾斜杠的相对路径数组」：允许用户写多行、逗号分隔，或只写目录名 */
function normalizeWhitelist(v) {
    const list = Array.isArray(v) ? v : String(v == null ? "" : v).split(/[\n,，]/);
    return list
        .map((s) => String(s == null ? "" : s).trim().replace(/^\/+|\/+$/g, ""))
        .filter(Boolean);
}

/* 路径是否落在白名单目录内。roots 为空 = 接管全库（兼容旧配置）。
 * 必须带 "/" 边界，否则 "00-files-diy" 会误吃 "00-files-diy-old/x.md"。 */
function pathInWhitelist(p, roots) {
    const list = normalizeWhitelist(roots);
    if (!list.length) return true;
    return list.some((r) => p === r || p.indexOf(r + "/") === 0);
}

const RECENT_MAX = 40;          // 「最近打开 / 最近完成」只留这么多条，够回看，又不至于把 data.json 撑大

const DEFAULT_SETTINGS = {
    whitelist: DEFAULT_WHITELIST.slice(),
    pinyinEnabled: true,
    markUndone: true,
    autoOpenPanel: true,        // 启动时在左侧栏打开干净目录树
    ribbonIcon: false,          // 不往最左边那根竖条加图标
    defaultExpandDepth: 1,      // 首次展开到第几层
    showStatusDot: true,
    showMetaFlags: true,        // 行尾时效文字（私密不再画方块，改整行 30% 透明度）
    showFreshAll: true,         // true = 每行都显示可用/部分可用/不可用；false = 只显示需要处理的
    /* 第二行补充信息 —— 默认全关：左侧栏不拉宽时一行放不下，开了要给面板留地方。
     * 三项都只出现在第二行（2026-12-09 起，哪怕只剩一个日期也不再挤回第一行）。 */
    showAiTitle: false,         // AI_title：全部候选标题（《A》《B》），与笔记名重复的那个跳过
    showAiTags: false,          // AI_tags（最多 2 个）
    showCreated: false,         // created 时间戳
    /* 「让 AI 建议目录」弹窗里，结构文本要不要带已有文章名。
     * 默认**关**：只给目录（约 4.4 KB）就够判断大类，题目量上千后带标题要 25 KB 以上，
     * 纯浪费 token；需要更准的时候在弹窗里勾一下就行。 */
    aiPromptWithNotes: false,
    staleDays: 90,              // 筛「未完成」时，超过这么多天没更新算搁置（原待完成工作台的阈值）
    /* 「复检 N 天未审查文章数据」的 N：默认 100；按钮/设置里改过就一直用它，不回落默认 */
    recheckDays: 100,
    expandedDirs: null,         // null = 未初始化，按 defaultExpandDepth 展开
    /* 最近在面板里点开过的笔记：[{path, t}]，最新的在前，最多 40 条。
     * 只是本地面板的使用记录（存在 data.json），不写进笔记、不进 metadata.json。 */
    recentNotes: [],

    /* ---- Token 统计（2026-12-09 由 char-count-updater 并入） ----
     * 只写已存在的 token_count 键（模板里本来就有），不新建任何字段。
     * 口径与原插件完全一致：正文字符数（去掉 frontmatter、CRLF 折成 LF）× 统一倍率 0.55，
     * 或中英分拆。保持一致的原因：库里 766 篇的历史值都是这套算的，换口径等于全库值跳变。 */
    tokenCountEnabled: true,
    tokenDebounceMs: 5000,      // 停止编辑多久后重算
    tokenSplitMode: false,      // false = 统一倍率；true = 中英分拆
    tokenUnifiedFactor: 0.55,
    tokenCnFactor: 0.5,
    tokenEnFactor: 0.25,

    /* ---- 右侧栏元数据面板（4.2.0，2026-12-22） ----
     * md 没了 frontmatter，Obsidian 自带属性面板也就空了；这里补一张插件自己画的卡片。
     * metaCardInNote = 打开文章时显示；metaCardOpen = 卡片里长字段（长摘要/点评/问答）默认展开。 */
    metaCardInNote: true,
    metaCardOpen: false,

    /* 打包导出（PDF / ZIP）产物目录："" = 用系统 下载/files-diy-export；每次导出弹窗会记住你填的目录 */
    exportDir: "",

    /* ---- RAG（本地离线检索，4.8.0） ----
     * 引擎与模型都放在库根下的 ragBaseDir（默认 00-rag，不在白名单里）：
     *   00-rag/models/bge-small-zh-v1.5/   ONNX 量化模型 + 词表
     *   00-rag/ort/                        onnxruntime-web 运行时（js / mjs / wasm）
     *   00-rag/index/                      manifest.json / chunks.json / vectors.f32
     * ragSettings：null = 用 lib/rag.js 的默认设置（14 个字段都看、不限范围）；
     *              在「RAG 设置」弹窗里改过后存完整对象（结构见 lib/rag.js normalizeRagSettings）。
     * aiEnabled：AI 问答开关（4.18.0 起真的接通了：打开后先本地 RAG 检索，再把命中的片段
     *            交给本机 Ollama 的 /api/chat 作答；关掉只做本地 RAG 检索）；红框（服务不通）时开不起来。
     * ragEnabled：RAG 开关（4.19.0，默认 true）；关掉或 RAG 红框时回车不查笔记，AI 连通就直接凭知识答。
     * aiPanelOpen：左侧栏 AI · RAG 标签页当前是否开着（记住，下次启动恢复；与整理页 autoOpenPanel 独立）。
     * ---- AI 问答（本地 Ollama，4.18.0）----
     * aiBaseUrl / aiModel / aiThink / aiNumCtx / aiMaxTokens / aiContextNotes / aiContextChars /
     * aiPromptRag / aiPromptPlain（4.20.0 起可在设置里覆盖两段 system 提示词，空串 = 用内置默认）
     * 见 normalizeAiSettings；面板与设置页共用这几项。 */
    ragBaseDir: "00-rag",
    ragSettings: null,
    ragEnabled: true,           // RAG 开关（4.19.0 顶栏，默认开）：关掉后回车不查笔记（AI 开着直接凭知识答）
    aiEnabled: false,
    aiPanelOpen: false,
    aiBaseUrl: "http://127.0.0.1:11434",
    aiModel: "qwen3:8b",
    aiThink: false,             // qwen3 系会先输出一段思考过程（慢 5~10 倍），默认关
    aiNumCtx: 8192,             // 8GB 显存上 qwen3:8b 的合适上下文；再大会溢出到内存变慢
    aiMaxTokens: 700,           // 回答最多生成多少 token（num_predict）
    aiContextNotes: 5,          // 最多喂给模型几篇文章的片段
    aiContextChars: 5000,       // 喂给模型的片段总字数上限（约 3500 token）
    aiPromptRag: "",            // 4.20.0 自定义 system 提示词（查笔记问答）；空 = 用内置默认
    aiPromptPlain: "",          // 4.20.0 自定义 system 提示词（不查笔记的纯 AI）；空 = 用内置默认
    aiStream: false,            // 4.21.0 流式输出开关（顶栏 AI 行「流式」，默认关）；开了逐字显示回答
    aiUseMeta: true,            // 4.21.0 元数据读取总开关（顶栏 AI 行「元数据」，默认开）；关掉后 AI 不读 metadata.json 的元数据块

    /* ---- GitHub 备份（4.23.0 起；4.24.0 改整库）----
     * 把整个知识库快照强制推送到 GitHub 私有仓（默认 git@github.com:xyblue135/obsidian_data.git）。
     * 调本机 git + 已配好的 SSH key，不存 token；.git 在库根，work-tree = 整个库（文章 + .obsidian 配置与插件）。
     * gitBackupLastAt = 上次备份时间（ms，0 = 没备份过）；LastOk / LastMsg 记上次结果给设置页状态行用。 */
    gitBackupRepo: "git@github.com:xyblue135/obsidian_data.git",
    gitBackupBigFileMB: 5,      // 推送前扫大文件的阈值（MB）：有就弹框列清单让你确认
    gitBackupLastAt: 0,
    gitBackupLastOk: true,
    gitBackupLastMsg: "",
};

/* ---------------- 拼音表 ---------------- */

let PINYIN_MAP = null;          // 汉字 -> 首字母（大写），构建一次
let PINYIN_PROMISE = null;

function buildPinyinMap(groups) {
    const map = new Map();
    for (const letter of Object.keys(groups)) {
        const s = groups[letter];
        for (let i = 0; i < s.length; i++) map.set(s[i], letter);
    }
    return map;
}

/* 通过 <script> 载入 lib/pinyin.js（与 docs-nav 加载 echarts 的方式一致），挂 window */
function ensurePinyin(app, pluginDir) {
    if (PINYIN_MAP) return Promise.resolve(PINYIN_MAP);
    if (PINYIN_PROMISE) return PINYIN_PROMISE;
    PINYIN_PROMISE = new Promise((resolve) => {
        const finish = () => {
            const groups = (typeof window !== "undefined" && window.QUICK_FIND_PINYIN) || null;
            PINYIN_MAP = groups ? buildPinyinMap(groups) : new Map();
            resolve(PINYIN_MAP);
        };
        if (typeof window !== "undefined" && window.QUICK_FIND_PINYIN) return finish();
        try {
            const script = document.createElement("script");
            script.src = app.vault.adapter.getResourcePath(pluginDir + "/lib/pinyin.js");
            script.onload = finish;
            script.onerror = () => {
                // 拼音表缺失不致命：搜索降级为纯文本匹配
                console.warn("[files-diy] lib/pinyin.js 加载失败，拼音搜索已降级");
                PINYIN_MAP = new Map();
                resolve(PINYIN_MAP);
            };
            document.head.appendChild(script);
        } catch (e) {
            PINYIN_MAP = new Map();
            resolve(PINYIN_MAP);
        }
    });
    return PINYIN_PROMISE;
}

/* ---------------- RAG 库（lib/rag.js）加载 ----------------
 * 先试 Node require（Obsidian 桌面端 / 离线测试都能直接拿到 CJS 导出）；
 * 拿不到再用 <script> 载入挂 window.FILES_DIY_RAG（和拼音表同一种兜底）。 */
let RAG_LIB = null;
let RAG_LIB_PROMISE = null;

function ragLibSync() {
    if (RAG_LIB) return RAG_LIB;
    try {
        if (typeof window !== "undefined" && window.FILES_DIY_RAG) { RAG_LIB = window.FILES_DIY_RAG; return RAG_LIB; }
    } catch (e) { }
    return null;
}

function ensureRagLib(app, pluginDir) {
    const have = ragLibSync();
    if (have) return Promise.resolve(have);
    if (RAG_LIB_PROMISE) return RAG_LIB_PROMISE;
    /* 1) Node 侧直接 require（同步，最稳） */
    try {
        if (typeof require === "function") {
            const mod = require("./lib/rag.js");
            if (mod && mod.RagEngine) { RAG_LIB = mod; return Promise.resolve(RAG_LIB); }
        }
    } catch (e) { /* Electron 渲染进程可能不给相对 require，走 script 标签 */ }
    /* 2) <script> 标签注入（用 getResourcePath 拿插件内文件 URL） */
    RAG_LIB_PROMISE = new Promise((resolve) => {
        const done = () => {
            RAG_LIB = ragLibSync();
            RAG_LIB_PROMISE = null;
            if (!RAG_LIB) console.warn("[files-diy] lib/rag.js 加载失败，RAG 功能不可用");
            resolve(RAG_LIB);
        };
        try {
            const script = document.createElement("script");
            script.src = app.vault.adapter.getResourcePath(pluginDir + "/lib/rag.js");
            script.onload = done;
            script.onerror = done;
            document.head.appendChild(script);
        } catch (e) {
            done();
        }
    });
    return RAG_LIB_PROMISE;
}

/* ---------------- 文本工具 ---------------- */

const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF]/;
const ALNUM_RE = /[a-z0-9]/i;

/* 名字 -> { py, index }：py 是逐字首字母/原字符的紧凑串，index[i] 是 name[i] 在 py 中的位置（-1 表示不贡献） */
function buildPy(name) {
    let py = "";
    const index = new Int32Array(name.length).fill(-1);
    for (let i = 0; i < name.length; i++) {
        const ch = name[i];
        if (CJK_RE.test(ch)) {
            const letter = PINYIN_MAP ? PINYIN_MAP.get(ch) : null;
            if (letter) {
                index[i] = py.length;
                py += letter.toLowerCase();
            }
        } else if (ALNUM_RE.test(ch)) {
            index[i] = py.length;
            py += ch.toLowerCase();
        }
    }
    return { py, index };
}

function escapeHtml(s) {
    return String(s == null ? "" : s)
        .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;")
        .replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/* 用一个不可见的 span 量文字像素宽（白名单面板自动定宽用）。
 * 没有真实 layout（离线测试的假 DOM）时返回 0，调用方据此跳过。 */
function measureTextPx(text) {
    try {
        if (typeof document === "undefined" || !document || !document.body || !document.createElement) return 0;
        const el = document.createElement("span");
        if (!el || !el.style) return 0;
        el.style.cssText = "position:absolute;left:-9999px;top:0;visibility:hidden;white-space:nowrap;";
        el.style.fontSize = "13px";
        el.style.lineHeight = "1";
        el.textContent = String(text == null ? "" : text);
        document.body.appendChild(el);
        const w = (el.getBoundingClientRect && el.getBoundingClientRect().width) || el.offsetWidth || 0;
        if (el.parentNode && el.parentNode.removeChild) el.parentNode.removeChild(el);
        else if (el.remove) el.remove();
        return Number(w) || 0;
    } catch (e) {
        return 0;
    }
}

/* 子序列匹配：返回 {score, positions}，不匹配返回 null */
function fuzzy(py, token) {
    if (!py || !token) return null;
    let i = 0, j = 0, score = 0, last = -1;
    const positions = [];
    while (i < py.length && j < token.length) {
        if (py[i] === token[j]) {
            score += last === i - 1 ? 12 : 4;
            positions.push(i);
            last = i;
            j++;
        }
        i++;
    }
    if (j < token.length) return null;
    score -= positions[0] * 0.5;      // 起点越靠后扣分
    return { score, positions };
}

/* 把 py 中的命中位置映射回名字字符位置，用于高亮 */
function positionsToChars(item, positions) {
    const out = [];
    const idx = item.pyIndex;
    if (!idx) return out;
    for (let c = 0; c < idx.length; c++) {
        const p = idx[c];
        if (p < 0) continue;
        if (positions.indexOf(p) >= 0) out.push(c);
    }
    return out;
}

/* 名字高亮：字符位置集合 -> HTML */
function highlightName(name, charPositions) {
    if (!charPositions || !charPositions.length) return escapeHtml(name);
    const set = new Set(charPositions);
    let html = "";
    let open = false;
    for (let i = 0; i < name.length; i++) {
        const hit = set.has(i);
        if (hit && !open) { html += "<mark class=\"qf-hit\">"; open = true; }
        if (!hit && open) { html += "</mark>"; open = false; }
        html += escapeHtml(name[i]);
    }
    if (open) html += "</mark>";
    return html;
}

/* ---------------- 索引 ---------------- */

/* status 与 visibility 是两个独立维度，不能合并。
 * 2026-12-23（4.8.0）起枚举全面中文化：盘上与索引统一存中文值 ——
 *   status: "完成" | "未完成"；visibility: "开放" | "私密"；
 *   AI_freshness: "可用" | "部分可用" | "不可用"。
 * 读端兼容旧英文（done/undone/open/unopen/fresh/partial/stale）、旧中文「公开」与带灯写法；
 * 写端只写中文。 */
const DONE_KEYS = ["完成", "未完成"];
const VIS_KEYS = ["开放", "私密"];
const STATUS_KEYS = DONE_KEYS.concat(VIS_KEYS);   // 兼容旧引用
const STATUS_LABEL = { "完成": "完成", "未完成": "未完成", "开放": "开放", "私密": "私密" };
/* 时效三档：schema 2 中文枚举，界面与存储同值 */
const FRESH_KEYS = ["可用", "部分可用", "不可用"];
const FRESH_LABEL = { "可用": "可用", "部分可用": "部分可用", "不可用": "不可用" };

/* 搜索框下面的常用命令：点一下填进输入框，再点一下取消。
 * 一键只看一项：点按钮会换掉其它 @ 条件（想组合就自己手打「@未完成 @缺元」），
 * 所以这里每一项都必须是「一眼能看懂、单独看有意义」的体检项。
 *
 * 按「查什么」分成两组，每组一行小标题：
 *   结构 —— 元数据本身对不对（缺失、键名、值、位置），跟正文无关；
 *   内容 —— 文章写得怎么样、还准不准。
 * 分组的用处：一眼看出「这批结果是在查元数据还是在查文章」，
 * 也免得把「缺元」和「未完成」当成同一类东西加在一起。 */
const PRESET_GROUPS = [
    {
        label: "文章结构判断",
        items: [
            { label: "缺元", token: "@缺元", hint: "10 个 AI_ 字段缺任意一项（AI_title / AI_tags / AI_technical_depth / AI_summary_short / AI_last_verified / AI_freshness / AI_freshness_note / AI_summary_long / AI_take / AI_qa）" },
            { label: "键名错误", token: "@未知键", hint: "files/metadata.json 里有插件不认识的键（拼错最常见，如 visibilit / AI_tile）" },
            { label: "键值格式校验", token: "@格式", hint: "元数据 14 键的键值格式校验：正则 / 类型 / 枚举 / 字数不达标（纯本地校验，不调用 AI）" },
            { label: "名字格式", token: "@名字", hint: "文章结构不合约定（库里是「分类 / 名字 / 名字.md」）：md 文件名 / 所在目录名不能含空格、# % [ ] | ^ 等保留字符，不能以 . 开头/结尾，过长（>60 字）也不算合规。只管结构兼容性，不改名" },
            { label: "异名", token: "@异名", hint: "文件名 ≠ 所在文件夹名（库里约定是「名字/名字.md」，对不上多半是放错了）" },
            { label: "孤儿附件", token: "@孤儿附件", hint: "文章 files/ 里有没被任何白名单文章 md 引用的附件（![](...) / [[...]] / src / href 都算引用）。只报告 + 筛出对应的文章；右键该行「打开文件夹目录」去处理。首次点会先扫一遍，可能要等半秒" },
        ],
    },
    {
        label: "文章内容判断",
        items: [
            { label: "未完成", token: "@未完成", hint: "status: 未完成" },
            { label: "内容部分可用", token: "@部分可用", hint: "AI_freshness: 部分可用 —— 内容有部分可能过时，需要复核" },
            { label: "内容不可用", token: "@不可用", hint: "AI_freshness: 不可用 —— 内容已过时，优先重新确认" },
            { label: "复检100天未审查文章数据", token: "@复检", hint: "截止到今天，超过设定天数未复检的文章（按 AI_last_verified；从未复检的也算）" },
            { label: "空白文章", token: "@空", hint: "过滤原则：token_count ≤ 10（正文基本为空，新建后还没写）" },
        ],
    },
];

/* 「复检 N 天未审查」按钮文案：N 来自设置（默认 100，可改并持久化） */
function recheckLabel(days) {
    const n = Math.max(1, Math.round(Number(days) || 100));
    return "复检" + n + "天未审查文章数据";
}

/* 扁平清单：测试、快捷键、外部引用都按这个看 */
const PRESETS = PRESET_GROUPS.reduce((all, g) => all.concat(g.items), []);

/* 按钮之间不再按「槽位」替换（见 applyPreset：点一下就把所有 @ 换掉），
 * 所以这里不需要 SLOT_PATTERNS —— 手打的多个 @ 一律 AND，交给用户自己决定。 */

/* 元数据里的时间：schema 2（2026-12-22）起是 ISO 8601 带时区，
 * 如 2026-07-31T23:56:38.416+08:00。老数据（17 位 yyyyMMddHHmmssSSS）仍能读，
 * 写盘一律写 ISO —— JSON 没有 YAML 的隐式类型问题，ISO 带时区不会有歧义。 */
const ISO_STAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:\+08:00|Z)$/;

function isIsoStamp(v) {
    return typeof v === "string" && ISO_STAMP_RE.test(v) && isFinite(Date.parse(v));
}

/* Date -> 本地时区的 ISO 8601（带毫秒与偏移，如 2026-12-22T21:43:52.000+08:00） */
function isoOf(d) {
    const t = d || new Date();
    const p = (n, w) => String(n).padStart(w || 2, "0");
    const off = -t.getTimezoneOffset();
    const sign = off >= 0 ? "+" : "-";
    const abs = Math.abs(off);
    return t.getFullYear() + "-" + p(t.getMonth() + 1) + "-" + p(t.getDate()) +
        "T" + p(t.getHours()) + ":" + p(t.getMinutes()) + ":" + p(t.getSeconds()) +
        "." + p(t.getMilliseconds(), 3) + sign + p(Math.floor(abs / 60)) + ":" + p(abs % 60);
}

function isIntValue(v) {
    return typeof v === "number" && Number.isInteger(v);
}

function parseStamp(v) {
    const s = String(v == null ? "" : v).trim();
    if (!s) return 0;
    if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
        const ms = Date.parse(s);
        return isFinite(ms) && ms > 0 ? ms : 0;
    }
    /* 旧 17 位时间戳兼容 */
    if (!/^\d{14,17}$/.test(s)) return 0;
    const t = new Date(
        +s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8),
        +s.slice(8, 10) || 0, +s.slice(10, 12) || 0, +s.slice(12, 14) || 0
    ).getTime();
    return t > 0 ? t : 0;
}

function fmtDate(ms) {
    if (!ms) return "";
    const d = new Date(ms);
    if (isNaN(d.getTime())) return "";
    const p = (n) => (n < 10 ? "0" : "") + n;
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate());
}

/* 完整时间（本地时区，精确到秒）：元数据面板的创建时间 / 复检时间用这个，
 * 不拿 ISO 原串也不精简到只剩日期 —— 差几个小时的那批文章要能一眼看出先生后生。 */
function fmtDateTime(ms) {
    if (!ms) return "";
    const d = new Date(ms);
    if (isNaN(d.getTime())) return "";
    const p = (n) => (n < 10 ? "0" : "") + n;
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
        " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}

/* ---- 枚举中文化（2026-12-23 起）----
 * 读端兼容旧英文枚举 / 旧中文「公开」/ 带灯写法，统一返回中文规范值；写端只写中文。 */
function normalizeStatus(v) {
    const s = String(v == null ? "" : v).replace(/^[🟢🔴🟡⚪]\s*/u, "").trim();
    if (!s) return "";
    if (s === "完成" || s === "done") return "完成";
    if (s === "未完成" || s === "undone") return "未完成";
    return "";
}

function normalizeVisibility(v) {
    const s = String(v == null ? "" : v).replace(/^[🟢🔴🟡⚪]\s*/u, "").trim();
    if (!s) return "";
    if (s === "开放" || s === "open" || s === "公开") return "开放";
    if (s === "私密" || s === "unopen") return "私密";
    return "";
}

/* AI_freshness 归一化成三档中文枚举：可用 / 部分可用 / 不可用。
 * 兼容旧英文（fresh / partial / stale）、旧中文（公开性无关）和更早的带灯写法
 * （🟢 仍可用 等）。「不可用」含子串「可用」，必须先判再匹配。 */
function normalizeFreshness(v) {
    const s = String(v == null ? "" : v).trim();
    if (!s) return "";
    if (s === "可用" || s === "fresh") return "可用";
    if (s === "部分可用" || s === "partial") return "部分可用";
    if (s === "不可用" || s === "stale") return "不可用";
    /* 旧格式兜底 */
    if (/🔴/.test(s) || /主体过时|高度过时|严重过时|不可用/.test(s)) return "不可用";
    if (/🟡/.test(s) || /部分过时|局部过时|部分可用/.test(s)) return "部分可用";
    if (/🟢/.test(s) || /仍可用|仍然可用|未过时|可用/.test(s)) return "可用";
    return "";
}

/* ---- schema 2 的结构化字段（2026-12-22）----
 * 以前为了塞进 md 的 YAML，长字段都挤成一个字符串再靠中文标记人工分隔；
 * 搬进 JSON 后直接用原生结构：标题是字符串数组、标签是字符串数组、问答是 [{q, a}]。
 * 下面这些 helper 读取端一律「新结构优先、老格式兜底」，写盘只写新结构。 */

/* AI_title：schema 2 = ["标题A", "标题B"]；老格式是「《A》《B》」单字符串。
 * 返回干净的字符串数组（去空、去重、书名号剥离）。 */
function titleItems(v) {
    if (v == null) return [];
    let items;
    if (Array.isArray(v)) {
        items = v.map((x) => String(x == null ? "" : x).trim());
    } else {
        const s = String(v).trim();
        if (!s) return [];
        const found = [];
        const re = /《([^》]+)》/g;
        let m;
        while ((m = re.exec(s)) !== null) {
            const t = m[1].trim();
            if (t) found.push(t);
        }
        const rest = s.replace(/《[^》]*》/g, "").trim();
        items = found.length && !rest ? found : [s];
    }
    const out = [];
    for (let x of items) {
        x = String(x == null ? "" : x).trim();
        if (x && out.indexOf(x) < 0) out.push(x);
    }
    return out;
}

/* AI_tags 单项规整：去掉前导 #（只去开头，C# 这种尾部的 # 保留）、空白换成 - */
function normalizeTag(s) {
    return String(s == null ? "" : s).trim().replace(/^#+/, "").trim().replace(/\s+/g, "-");
}

/* AI_tags：schema 2 = ["Agent-Loop", "C#"]；字符串（逗号 / 换行分隔）也收。
 * 去空、去重保序。 */
function tagItems(v) {
    const parts = Array.isArray(v) ? v : (v == null ? [] : String(v).split(/[,，\n]/));
    const out = [];
    for (const p of parts) {
        const t = normalizeTag(p);
        if (t && out.indexOf(t) < 0) out.push(t);
    }
    return out;
}

/* AI_take：schema 2 只存点评正文；老数据开头的固定前缀在读取时脱掉，
 * 展示端自己加「AI 锐评（仅供参考）」的提示。 */
const TAKE_PREFIX = "【AI锐评 仅供参考 可能出错】";
function takeText(v) {
    let s = String(v == null ? "" : v).replace(/\r\n?/g, "\n").trim();
    if (s.indexOf(TAKE_PREFIX) === 0) s = s.slice(TAKE_PREFIX.length).replace(/^\n+/, "").trim();
    return s;
}

/* AI_qa：schema 2 = [{ q: "问题", a: "回答" }, ...]；
 * 老格式是一整段文字：「专家:\n问题\n\n答:\n回答」可以连着好几组。
 * 这里按行扫描两种标记（问 / Q / 专家 与 答 / A），两种格式都能吃。
 * legacy=true 时对「整块只有问题没有答:」的老数据做兜底：首行当问题，其余当回答。 */
function parseQaText(raw, legacy) {
    const s = String(raw == null ? "" : raw).replace(/\r\n?/g, "\n").trim();
    if (!s) return [];
    const out = [];
    let cur = null;
    let mode = "";
    const flush = () => {
        if (!cur) return;
        let q = cur.q.join("\n").trim();
        let a = cur.a.join("\n").trim();
        if (legacy && !a) {
            const lines = q.split("\n");
            if (lines.length > 1) {
                q = lines.shift().trim();
                a = lines.join("\n").trim();
            }
        }
        if (q || a) out.push({ q, a });
        cur = null;
        mode = "";
    };
    for (const line of s.split("\n")) {
        const qm = /^[ \t]*(?:专家|问|Q)[ \t]*[:：][ \t]*(.*)$/.exec(line);
        const am = /^[ \t]*(?:答|A)[ \t]*[:：][ \t]*(.*)$/.exec(line);
        if (qm) { flush(); cur = { q: [qm[1]], a: [] }; mode = "q"; continue; }
        if (am && cur && mode === "q") { cur.a.push(am[1]); mode = "a"; continue; }
        if (am && !cur) { cur = { q: [], a: [am[1]] }; mode = "a"; continue; }
        if (!cur) { cur = { q: [], a: [] }; mode = "q"; }
        cur[mode].push(line);
    }
    flush();
    return out;
}

/* 任意形态的 AI_qa -> [{q, a}] */
function qaPairs(v) {
    if (Array.isArray(v)) {
        const out = [];
        for (const it of v) {
            if (!it || typeof it !== "object" || Array.isArray(it)) continue;
            const q = String(it.q == null ? "" : it.q).trim();
            const a = String(it.a == null ? "" : it.a).trim();
            if (q || a) out.push({ q, a });
        }
        return out;
    }
    if (v == null) return [];
    return parseQaText(v, true);
}

/* 只读展示用：把 [{q, a}] 拼成「问：…\n答：…」多块文本 */
function qaText(pairs) {
    return qaPairs(pairs).map((p) => "问：" + p.q + "\n答：" + p.a).join("\n\n");
}

function numOf(v) {
    const n = Number(String(v == null ? "" : v).trim());
    return isFinite(n) ? n : 0;
}

/* ---------------- 新建笔记（吸收原「待完成工作台」的入口） ----------------
 * 库里的结构是「分类/文章名/文章名.md」，所以新笔记不能直接落在分类目录下，
 * 得自带一层同名目录，否则树里它会和别的笔记挤在同一层、压平规则也认不出来。 */

/* 旧版 17 位时间戳 yyyyMMddHHmmssSSS：schema 2 起只用于读老数据 / 测试兼容，写盘用 isoOf() */
function stamp17(d) {
    const t = d || new Date();
    const p = (n, w) => String(n).padStart(w || 2, "0");
    return t.getFullYear() + p(t.getMonth() + 1) + p(t.getDate()) +
        p(t.getHours()) + p(t.getMinutes()) + p(t.getSeconds()) + p(t.getMilliseconds(), 3);
}

/* 文件名清洗：去掉路径分隔符与 Obsidian 链接里会出问题的字符，末尾的点和空格也去掉 */
function sanitizeNoteName(raw) {
    return String(raw == null ? "" : raw)
        .replace(/[\\/:*?"<>|#^[\]]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[. ]+$/g, "")
        .slice(0, 80);
}

function newNotePath(folder, name) {
    const f = String(folder || "").replace(/^\/+|\/+$/g, "");
    const n = sanitizeNoteName(name);
    if (!n) return "";
    return (f ? f + "/" : "") + n + "/" + n + ".md";
}

/* ---------------- 元数据存放位置（2026-12-22 起） ----------------
 * 文章 md 里不再有任何 frontmatter（键位）；每篇的全部元数据固定写在
 * 同目录的 files/metadata.json 里。键名与原来的 14 键完全一致，只是容器从 YAML 换成 JSON。
 * metaPathFor: 「…/文章名/文章名.md」→「…/文章名/files/metadata.json」。 */
const META_DIR = "files";
const META_FILE = "metadata.json";

function metaPathFor(notePath) {
    const s = String(notePath == null ? "" : notePath).replace(/\\/g, "/");
    const cut = s.lastIndexOf("/");
    const dir = cut >= 0 ? s.slice(0, cut) : "";
    return (dir ? dir + "/" : "") + META_DIR + "/" + META_FILE;
}

/* 读一篇笔记的 files/metadata.json：没有 / 坏了都返回 null（调用方退回空对象）。
 * 优先走 vault.adapter.read（任意文件都能读），没有再试 vault.read(TFile)。 */
async function readMetadataFile(vault, notePath) {
    if (!vault) return null;
    const p = metaPathFor(notePath);
    try {
        let raw = null;
        if (vault.adapter && typeof vault.adapter.read === "function") raw = await vault.adapter.read(p);
        if (raw == null && typeof vault.getAbstractFileByPath === "function" && typeof vault.read === "function") {
            const f = vault.getAbstractFileByPath(p);
            if (f) raw = await vault.read(f);
        }
        if (raw == null) return null;
        const data = JSON.parse(String(raw));
        /* 读出即规范化（旧格式 / 外来写法在内存里升级成 schema 2，不写盘）：
         * 索引、面板、编辑表单永远只面对一种形状。 */
        return data && typeof data === "object" && !Array.isArray(data) ? canonicalMeta(data) : null;
    } catch (e) {
        return null;
    }
}

/* 写 files/metadata.json。键的顺序按对象里现有顺序走，2 空格缩进 + 末尾换行。 */
async function writeMetadataFile(vault, notePath, data) {
    if (!vault) return false;
    const p = metaPathFor(notePath);
    const text = JSON.stringify(data, null, 2) + "\n";
    if (vault.adapter && typeof vault.adapter.write === "function") {
        await vault.adapter.write(p, text);
        return true;
    }
    if (typeof vault.getAbstractFileByPath === "function" && typeof vault.modify === "function") {
        const f = vault.getAbstractFileByPath(p);
        if (f) { await vault.modify(f, text); return true; }
    }
    return false;
}

/* 元数据模板：14 键，写进 同目录/files/metadata.json（2026-12-22 起文章 md 不再带 frontmatter）。
 * 4 个工作流键 + 10 个 AI 键。AI 键一律 null，等 AI 生成逐个填；
 * 时间口径统一用 created（ISO 8601 创建时间；旧键 updated 已彻底移除）。
 * NOTE_TEMPLATE_KEYS 保留成文本形态，只是给设置页展示模板（schema 2 的结构见 README）。 */
const NOTE_TEMPLATE_KEYS = [
    "status: 未完成",
    "visibility: 私密",
    "created: {{timestamp}}",
    "token_count: 0",
    "AI_last_verified:",
    "AI_title:",
    "AI_tags:",
    "AI_freshness:",
    "AI_technical_depth:",
    "AI_freshness_note:",
    "AI_summary_short:",
    "AI_summary_long:",
    "AI_take:",
    "AI_qa:",
];

/* 模板对象（落盘成 JSON 用），键顺序与 NOTE_TEMPLATE_KEYS 一致 */
function newNoteMetadata(now) {
    return {
        status: "未完成",
        visibility: "私密",
        created: isoOf(now),
        token_count: 0,
        AI_last_verified: null,
        AI_title: null,
        AI_tags: null,
        AI_freshness: null,
        AI_technical_depth: null,
        AI_freshness_note: null,
        AI_summary_short: null,
        AI_summary_long: null,
        AI_take: null,
        AI_qa: null,
    };
}

/* 新建笔记正文留空：不写 frontmatter（元数据在 files/metadata.json），
 * 也不写「# 笔记名」—— 笔记名已经是文件名，正文再顶一个 H1 等于重复一行。 */
function newNoteContent(name, now) {
    return "";
}

/* 极简 frontmatter 解析（只服务于「导入现成 md」）：
 * 支持「键: 标量」「键: | / > 多行块」「键: + 缩进列表项」。不追求完整 YAML ——
 * 插件自己存元数据用的是 JSON，这只是在帮外来 md 把开头的键收进 metadata.json。 */
function parseMetaBlock(head) {
    const out = {};
    const lines = String(head == null ? "" : head).split(/\r?\n/);
    const scalar = (s) => {
        let v = String(s == null ? "" : s).trim();
        if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
            v = v.slice(1, -1);
        }
        if (v === "[]") return [];
        if (v === "" || v === "~" || v === "null") return null;
        return v;
    };
    let i = 0;
    while (i < lines.length) {
        const line = lines[i];
        if (!line.trim() || /^\s*#/.test(line)) { i++; continue; }
        const km = /^([A-Za-z0-9_\u4e00-\u9fa5-]+)\s*:(.*)$/.exec(line);
        if (!km) { i++; continue; }
        const key = km[1], rest = km[2];
        i++;
        if (/^\s*[|>][+-]?\s*$/.test(rest)) {
            const buf = [];
            while (i < lines.length && (lines[i] === "" || /^\s/.test(lines[i]))) { buf.push(lines[i]); i++; }
            const indent = buf.reduce((min, l) => (l.trim() ? Math.min(min, l.match(/^\s*/)[0].length) : min), 99);
            let text = buf.map((l) => l.slice(Math.min(indent, l.length))).join("\n");
            if (/^\s*>/.test(rest)) text = text.replace(/\n+/g, " ");
            out[key] = text.replace(/\s+$/, "").replace(/^\n+/, "");
            continue;
        }
        if (!rest.trim()) {
            const arr = [];
            let j = i;
            while (j < lines.length && /^\s*-\s+/.test(lines[j])) { arr.push(scalar(lines[j].replace(/^\s*-\s+/, ""))); j++; }
            if (arr.length) { out[key] = arr; i = j; continue; }
            out[key] = null;          // 「键:」= 空值
            continue;
        }
        out[key] = scalar(rest);
    }
    return out;
}

/* 用现成的 md 建笔记（「让 AI 建议目录」里选了附件时走这条）。
 * 2026-12-22 起文章不留 frontmatter：外来 md 开头的 --- 块解析出来并进 metadata.json
 * （缺的键用模板补，已有的键原样保留），正文只留正文。token_count 按正文现算。
 * 返回 { content, metadata }；正文为空时退回纯模板。 */
function buildImportedNote(raw, name, now, tokenOpts) {
    const src = String(raw == null ? "" : raw).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
    const meta = newNoteMetadata(now);
    const m = /^---[ \t]*\n([\s\S]*?)\n---[ \t]*(?:\n|$)/.exec(src);
    let body = src;
    if (m) {
        const parsed = parseMetaBlock(m[1]);
        for (const k of Object.keys(parsed)) meta[k] = parsed[k];
        body = src.slice(m[0].length);
    }
    body = body.replace(/^\n+/, "");
    if (!String(body).trim()) {
        return { content: "", metadata: canonicalMeta(newNoteMetadata(now)) };
    }
    const tokens = estimateTokens(analyzeBody(body), tokenOpts || { unified: 0.55 });
    if (meta.token_count == null || meta.token_count === "" || Number(meta.token_count) === 0) {
        meta.token_count = tokens;
    }
    /* 外来 md 的旧写法（《A》《B》标题、专家/答 问答串、中文时效、17 位时间…）一律升级成 schema 2 */
    return { content: body.replace(/\n+$/, ""), metadata: canonicalMeta(meta) };
}

/* 元数据缺项（原 undone-workbench 的「完成清单」核心）：10 个 AI_ 字段缺任何一个都算缺元。
 * 4.5.1 起从「只查 4 个核心键」放宽到全部 10 个 —— 只补了 4 项、其余 5 项还是 null 的文章照样要算缺，
 * 否则「复制元数据补全提示词」会认为它没问题、连提示词都不给。 */
const META_FIELDS = [
    "AI_last_verified", "AI_title", "AI_tags", "AI_freshness", "AI_technical_depth",
    "AI_freshness_note", "AI_summary_short", "AI_summary_long", "AI_take", "AI_qa",
];

/* ---- schema 2 规范化（读 / 写 / 导入共用） ---- */

/* 任意形态的元数据对象 -> schema 2（14 键固定顺序，未知键原样接在后面）。
 * 幂等：规范化过的对象再规范化一遍，字节级不变。 */
function canonicalMeta(raw) {
    const src = raw && typeof raw === "object" && !Array.isArray(raw) ? raw : {};
    const str = (v) => {
        if (v == null) return null;
        const t = String(v).replace(/\r\n?/g, "\n").trim();
        return t === "" ? null : t;
    };
    const numOr = (v, dflt) => {
        if (v == null || v === "") return dflt;
        if (typeof v === "number" && isFinite(v)) return v;
        const t = String(v).trim();
        if (/^-?\d+$/.test(t)) return Number(t);
        if (/^-?\d+\.\d+$/.test(t)) return Number(t);
        return v;
    };
    const stamp = (v) => {
        const t = str(v);
        if (t == null) return null;
        if (/^\d{14,17}$/.test(t)) {
            const ms = parseStamp(t);
            return ms ? isoOf(new Date(ms)) : t;
        }
        return t;
    };
    const titles = titleItems(src.AI_title);
    const tags = tagItems(src.AI_tags);
    const qas = qaPairs(src.AI_qa);
    const fresh = normalizeFreshness(src.AI_freshness);
    const out = {
        status: normalizeStatus(src.status) || str(src.status) || "",
        visibility: normalizeVisibility(src.visibility) || str(src.visibility) || "",
        created: stamp(src.created),
        token_count: numOr(src.token_count, 0),
        AI_last_verified: stamp(src.AI_last_verified),
        AI_title: titles.length ? titles : null,
        AI_tags: tags.length ? tags : null,
        AI_freshness: fresh || str(src.AI_freshness),
        AI_technical_depth: numOr(src.AI_technical_depth, null),
        AI_freshness_note: str(src.AI_freshness_note),
        AI_summary_short: str(src.AI_summary_short),
        AI_summary_long: str(src.AI_summary_long),
        AI_take: takeText(src.AI_take) || null,
        AI_qa: qas.length ? qas : null,
    };
    /* 缺失的 token_count 不凭空补：recountFile 依赖「没有这个键就不写盘」的旧语义；
     * 新建/导入路径本来就会带上 token_count，只有手写残缺文件才会走到这里。 */
    if (!Object.prototype.hasOwnProperty.call(src, "token_count")) delete out.token_count;
    for (const k of Object.keys(src)) {
        if (!(k in out)) out[k] = src[k];
    }
    return out;
}

function missingMeta(item) {
    /* format.empty 是 14 键体检时按「null / 空串 / 空数组 / 空对象都算空」算好的，
     * AI_last_verified / AI_freshness / AI_freshness_note / AI_summary_long / AI_take / AI_qa 直接看它；
     * 4 个核心键再用解析后的字段兜一层（items 可能来自测试假数据，没挂 format）。 */
    const empty = (item && item.format && item.format.empty) || [];
    return META_FIELDS.filter((k) => {
        if (empty.indexOf(k) >= 0) return true;
        if (k === "AI_title") return !(item.titles && item.titles.length);
        if (k === "AI_tags") return !(item.tags && item.tags.length);
        if (k === "AI_technical_depth") return item.depth == null;
        if (k === "AI_summary_short") return !item.summary;
        if (k === "AI_freshness") return !item.freshness;
        if (k === "AI_freshness_note") return !item.freshNote;
        if (k === "AI_last_verified") return !(Number(item.verified) > 0);
        return false;
    });
}

/* ---------------- 元数据格式校验（原 metadata-ai 的「格式巡检」并入） ----------------
 * 目的：把「老元数据管理插件」的职责收到这一个插件里——建模板、校验格式、算 token。
 * 纯本地、纯正则：不调用 AI、不写盘、不改数据，只报告。
 * 三档结论：
 *   missing 键根本不存在 / empty 键在但值是空 / fail 值不合规 / warn 值合规但超长
 * 超长单独一档（warn），因为「摘要写了 135 字」不等于「格式坏了」，
 * 混在一起会让用户以为数据大面积出错。 */

/* 14 键（2026-12-22 起存于 files/metadata.json）：4 个工作流键 + 10 个 AI 键，顺序与新建笔记模板一致 */
const FORMAT_KEYS = [
    "status", "visibility", "created", "token_count",
    "AI_last_verified", "AI_title", "AI_tags", "AI_freshness", "AI_technical_depth",
    "AI_freshness_note", "AI_summary_short", "AI_summary_long", "AI_take", "AI_qa",
];

/* 把任意值变成可读文本（只用于超长警告的字数统计与报错展示）：
 * 数组按行拼；问答对象拼成「问题\n回答」。 */
function asFormatText(v) {
    if (v == null) return "";
    if (Array.isArray(v)) {
        return v.map((x) => {
            if (x && typeof x === "object") return [x.q, x.a].filter((y) => y != null).join("\n");
            return String(x == null ? "" : x).trim();
        }).filter(Boolean).join("\n");
    }
    return String(v);
}

function isBlankValue(v) {
    if (v == null) return true;
    if (Array.isArray(v)) return v.length === 0;
    if (typeof v === "object") return Object.keys(v).length === 0;
    return String(v).trim() === "";
}

/* 校验规则（schema 2，2026-12-22）：
 * 结构化字段按 JSON 原生结构判（标题/标签是数组、问答是 [{q,a}]、时效是枚举、
 * 时间是 ISO 8601、数字是 JSON number），不再先拼成文本再用正则猜。
 * check(raw, text) 返回空串 = 合规，返回文案 = 不合规；warn 只在合规时才看。 */
const FORMAT_RULES = {
    status: {
        target: "完成 / 未完成",
        check: (v) => (/^(完成|未完成)$/.test(String(v).trim()) ? "" : "只能是 完成 或 未完成"),
    },
    visibility: {
        target: "开放 / 私密",
        check: (v) => (/^(开放|私密)$/.test(String(v).trim()) ? "" : "只能是 开放 或 私密"),
    },
    created: {
        target: "ISO 8601（+08:00）",
        check: (v) => (isIsoStamp(v) ? "" : "要 ISO 8601，如 2026-12-22T21:43:52.000+08:00"),
    },
    token_count: {
        target: "非负整数",
        check: (v) => (isIntValue(v) && v >= 0 ? "" : "要非负整数（JSON 数字）"),
    },
    AI_last_verified: {
        target: "ISO 8601（+08:00）",
        check: (v) => (isIsoStamp(v) ? "" : "要 ISO 8601，如 2026-10-29T04:38:25.878+08:00"),
    },
    AI_title: {
        target: '字符串数组 ["标题A", "标题B"]',
        check: (v) => {
            if (!Array.isArray(v)) return '要字符串数组，如 ["标题A", "标题B"]';
            if (!v.length) return "至少 1 个标题";
            for (const x of v) {
                if (typeof x !== "string" || !x.trim()) return "每项都要是非空字符串";
                if (/[\r\n]/.test(x)) return "每个标题必须单行";
            }
            if (new Set(v).size !== v.length) return "标题重复";
            return "";
        },
    },
    AI_tags: {
        target: "1~7 个标签（无空格、不带前导 #）",
        check: (v) => {
            if (!Array.isArray(v)) return "要字符串数组，如 [\"Agent-Loop\", \"RAG\"]";
            if (!v.length) return "至少 1 个标签";
            if (v.length > 7) return "最多 7 个，现在 " + v.length + " 个";
            const seen = new Set();
            for (const x of v) {
                if (typeof x !== "string" || !x.trim()) return "每项都要是非空字符串";
                if (/\s/.test(x)) return "标签不能含空格（用 - 连接）：" + x;
                if (/^#/.test(x)) return "标签不用写前导 #：" + x;
                if (seen.has(x)) return "标签重复：" + x;
                seen.add(x);
            }
            return "";
        },
    },
    AI_freshness: {
        target: "可用 / 部分可用 / 不可用",
        check: (v) => (/^(可用|部分可用|不可用)$/.test(String(v).trim())
            ? "" : "只能是 可用 / 部分可用 / 不可用"),
    },
    AI_technical_depth: {
        target: "0~100 的整数",
        check: (v) => (isIntValue(v) && v >= 0 && v <= 100 ? "" : "要 0~100 的整数（JSON 数字）"),
    },
    AI_freshness_note: {
        target: "≤300 字",
        check: (v) => (typeof v === "string" ? "" : "要字符串"),
        warn: (v, t) => (t.length > 300 ? "超过 300 字（" + t.length + "）" : ""),
    },
    AI_summary_short: {
        target: "≤100 字",
        check: (v) => (typeof v === "string" ? "" : "要字符串"),
        warn: (v, t) => (t.length > 100 ? "超过 100 字（" + t.length + "）" : ""),
    },
    AI_summary_long: {
        target: "≤300 字",
        check: (v) => (typeof v === "string" ? "" : "要字符串"),
        warn: (v, t) => (t.length > 300 ? "超过 300 字（" + t.length + "）" : ""),
    },
    AI_take: {
        target: "≤200 字（不带固定前缀）",
        check: (v) => {
            if (typeof v !== "string") return "要字符串";
            if (v.indexOf(TAKE_PREFIX) === 0) return "不要带【AI锐评…】前缀（前缀由界面加）";
            return "";
        },
        warn: (v, t) => (t.length > 200 ? "超过 200 字（" + t.length + "）" : ""),
    },
    AI_qa: {
        target: "[{ q, a }]",
        check: (v) => {
            if (!Array.isArray(v)) return '要 [{ q, a }] 数组';
            if (!v.length) return "至少 1 组问答";
            for (let i = 0; i < v.length; i++) {
                const it = v[i];
                if (!it || typeof it !== "object" || Array.isArray(it)) return "第 " + (i + 1) + " 组要是 { q, a } 对象";
                if (typeof it.q !== "string" || !it.q.trim()) return "第 " + (i + 1) + " 组缺问题（q）";
                if (typeof it.a !== "string" || !it.a.trim()) return "第 " + (i + 1) + " 组缺回答（a）";
            }
            return "";
        },
    },
};

/* 14 键之外还认得这些：Obsidian 自带 / 已知的历史键。
 * 前四个是 Obsidian 自己的 frontmatter 字段；后两个是 char-count-updater 时期留下的，
 * 已经不清了，但备份里可能还有，报出来纯属噪音。 */
const KNOWN_EXTRA_KEYS = ["tags", "aliases", "cssclasses", "publish", "permalink", "created", "char_count"];

/* 编辑距离（带上限，超了直接返回 cap+1）：只用来看「这个键跟哪个已知键长得像」 */
function editDistance(a, b, cap) {
    const n = a.length, m = b.length;
    if (Math.abs(n - m) > cap) return cap + 1;
    let prev = new Array(m + 1);
    let cur = new Array(m + 1);
    for (let j = 0; j <= m; j++) prev[j] = j;
    for (let i = 1; i <= n; i++) {
        cur[0] = i;
        let best = cur[0];
        for (let j = 1; j <= m; j++) {
            const cost = a[i - 1] === b[j - 1] ? 0 : 1;
            cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
            if (cur[j] < best) best = cur[j];
        }
        if (best > cap) return cap + 1;
        const t = prev; prev = cur; cur = t;
    }
    return prev[m];
}

/* 反向扫描元数据对象：插件不认识的键。
 * 为什么必须有这个：正向只校验 14 个键，把 status 写成 statu 时，
 * 报告只会说「缺键 status」，永远不会告诉你多出来一个 statu；
 * 更糟的是「status: done + statu: undone」这种，正向检查完全通过，错误静默留着。
 * near = 最像的已知键（编辑距离 ≤2），用来提示「是不是拼错了」。 */
function unknownKeys(fm) {
    const src = fm || {};
    const known = FORMAT_KEYS.concat(KNOWN_EXTRA_KEYS);
    const knownLower = known.map((k) => k.toLowerCase());
    const out = [];
    for (const raw of Object.keys(src)) {
        const key = String(raw == null ? "" : raw).trim();
        if (!key || known.indexOf(key) >= 0) continue;
        const lower = key.toLowerCase();
        let near = known[knownLower.indexOf(lower)] || "";
        if (!near) {
            let best = "";
            let bestD = 3;                      // 3 = 「最多差两个字符」：再远就不像手误了
            for (let i = 0; i < knownLower.length; i++) {
                const d = editDistance(lower, knownLower[i], 2);
                if (d < bestD) { bestD = d; best = known[i]; }
            }
            near = best;
        }
        out.push({ key, near });
    }
    return out;
}

/* 元数据对象 -> { missing, empty, fail, warn, unknown } */
function formatIssues(fm) {
    const src = fm || {};
    const out = { missing: [], empty: [], fail: [], warn: [], unknown: unknownKeys(src) };
    for (const key of FORMAT_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(src, key)) {
            out.missing.push(key);
            continue;
        }
        const raw = src[key];
        if (isBlankValue(raw)) {
            out.empty.push(key);
            continue;
        }
        const rule = FORMAT_RULES[key];
        if (!rule) continue;
        const text = asFormatText(raw);
        const why = rule.check ? rule.check(raw, text) : "";
        if (why) {
            out.fail.push({ key, why });
            continue;
        }
        const warn = rule.warn ? rule.warn(raw, text) : "";
        if (warn) out.warn.push({ key, why: warn });
    }
    return out;
}

/* 有没有「真问题」：缺键 / 空值 / 格式错都算，超长不算 */
function hasFormatProblem(issues) {
    if (!issues) return false;
    return !!(issues.missing.length || issues.empty.length || issues.fail.length);
}

/* ---------------- 名字格式校验（md 文件名 + 所在路径上的目录名，逐段） ----------------
 * 库里的约定是「分类/名字/名字.md」，博客 slug 又按路径算 md5，名字本身就是结构的一部分：
 * 空格会被 AI 目录建议/链接解析拆段，`#` 会被当标题锚点（3.2.8 踩过），`%` 会撞 URL 编码，
 * `[ ] | ^` 是 Obsidian 链接/表格语法保留字符，`< > : " \ / ? *` 是 Windows 非法字符。
 * 规则从严：以上一律算 fail，过长（>60 字符）算 warn。只报告 + 可筛，不改名
 * （改名会动正文里的相对链接和博客 URL，得人确认）。
 *
 * 提示词里这一类叫「结构合规」：目标是保证「文章目录/文章名/文章名.md + files/」这套结构
 * 在任何平台 / 链接解析下都兼容 —— 所以名字只能由常规字符组成，不能含保留字符、空格，
 * 不能以点开头/结尾，也不能过长。 */
const NAME_MAX_LEN = 60;
const NAME_RULES = [
    { re: /[\s\u00a0\u3000]/, why: "不能有空格 / 空白" },
    { re: /#/, why: "不能有 #（会被当成标题锚点）" },
    { re: /%/, why: "不能有 %（会被当成 URL 编码）" },
    { re: /[\[\]|^]/, why: "不能有 [ ] | ^（链接 / 表格语法保留字符）" },
    { re: /[<>:"\\/?*]/, why: "不能有 < > : \" \\ / ? *（Windows 非法字符）" },
];

/* 单个名字（不带路径、不带 .md）-> { fail: [...], warn: [...] } */
function nameIssues(raw) {
    const s = String(raw == null ? "" : raw);
    const out = { fail: [], warn: [] };
    if (!s) return out;
    for (const r of NAME_RULES) {
        if (r.re.test(s)) out.fail.push(r.why);
    }
    if (/^\./.test(s)) out.fail.push("不能以 . 开头（会被当隐藏文件）");
    if (/\.$/.test(s)) out.fail.push("不能以 . 结尾（Windows 不允许）");
    /* 长度按码点数，别让 emoji / 生僻字被算成两个字符 */
    const len = Array.from(s).length;
    if (len > NAME_MAX_LEN) out.warn.push("过长（" + len + " 字符，建议 ≤" + NAME_MAX_LEN + "）");
    return out;
}

/* 一篇笔记的库内路径逐段检查：每一层目录名 + md 文件名。
 * 白名单根目录本身是用户配置，不参与；files 是约定目录，跳过。
 * 返回的文案带「目录名「…」/ 笔记名「…」」前缀，直接用于 tooltip。 */
function pathNameIssues(rel, roots) {
    let scoped = String(rel == null ? "" : rel).replace(/\\/g, "/");
    const list = normalizeWhitelist(roots);
    let root = "";
    for (const r of list) {
        if ((scoped === r || scoped.indexOf(r + "/") === 0) && r.length > root.length) root = r;
    }
    if (root) scoped = scoped === root ? "" : scoped.slice(root.length + 1);
    const segs = scoped.split("/").filter(Boolean);
    const out = { fail: [], warn: [] };
    for (let i = 0; i < segs.length; i++) {
        const last = i === segs.length - 1;
        const seg = last ? segs[i].replace(/\.md$/i, "") : segs[i];
        if (!seg || seg === "files") continue;
        const kind = last ? "笔记名" : "目录名";
        const r = nameIssues(seg);
        for (const why of r.fail) out.fail.push(kind + "「" + seg + "」" + why);
        for (const why of r.warn) out.warn.push(kind + "「" + seg + "」" + why);
    }
    return out;
}

/* ---------------- 孤儿附件（4.17.0） ----------------
 * 孤儿附件 = 某篇文章 files/ 里放着、但没有任何白名单 md 引用的文件（图片 / pdf / 压缩包…）。
 * 引用按文本匹配：Markdown 链接与图片 `![](...)` / `[](...)`、Wiki 链接 `[[...]]` / `![[...]]`、
 * HTML `src` / `href`、引用式链接定义 `[id]: path`。只比对文件名（去目录、URL 解码、忽略大小写）。
 * 只扫描白名单 md 的正文与白名单内 files/ 下的文件；只报告 + 可筛选，不删不改。 */

function addAttachmentRef(raw, refs) {
    let t = String(raw == null ? "" : raw).trim();
    if (!t) return;
    if (t.length > 1 && t.charAt(0) === "<" && t.charAt(t.length - 1) === ">") t = t.slice(1, -1);
    t = t.replace(/[?#].*$/, "").replace(/\\/g, "/");
    if (!t) return;
    let dec = t;
    try { dec = decodeURIComponent(t); } catch (e) { }
    for (const s of [t, dec]) {
        const b = s.replace(/^.*\//, "").trim();
        if (b) refs.add(b.toLowerCase());
    }
}

/* 把一段 md 正文里出现的所有链接目标收进 refs（小写文件名集合） */
function collectAttachmentRefsInto(text, refs) {
    const s = String(text == null ? "" : text);
    if (!s) return refs;
    let m;
    const wiki = /\[\[([^\]\n]+)\]\]/g;
    while ((m = wiki.exec(s))) {
        let inner = m[1].split("|")[0];
        const h = inner.indexOf("#");
        if (h >= 0) inner = inner.slice(0, h);
        addAttachmentRef(inner, refs);
    }
    const md = /\]\(\s*(?:<([^>\n]+)>|([^)\s\n]+))/g;
    while ((m = md.exec(s))) addAttachmentRef(m[1] || m[2], refs);
    const html = /(?:src|href)\s*=\s*["']([^"'\n]+)["']/gi;
    while ((m = html.exec(s))) addAttachmentRef(m[1], refs);
    const refDef = /^[ \t]{0,3}\[[^\]\n]+\]:[ \t]*(\S+)/gm;
    while ((m = refDef.exec(s))) addAttachmentRef(m[1], refs);
    return refs;
}

function attachmentRefsFromTexts(texts) {
    const refs = new Set();
    for (const t of texts || []) collectAttachmentRefsInto(t, refs);
    return refs;
}

/* 从「全部文件列表 + 白名单 md 正文列表」算出孤儿附件。
 * files 是 vault.getFiles() 风格（{ path, stat? }，md 会被跳过）；
 * mdTexts 是白名单 md 的正文，只用来收集引用名。
 * 返回 { total, attachments, refs, orphans, byDir }：
 *   orphan = { path, ownerDir, name, relInFiles, size }
 *   byDir: ownerDir -> [orphan...] */
function scanOrphansFromData(files, mdTexts, roots) {
    const wl = normalizeWhitelist(roots);
    const refs = attachmentRefsFromTexts(mdTexts);
    const attachments = [];
    const seen = new Set();
    for (const f of files || []) {
        const p = String((f && f.path) || "").replace(/\\/g, "/");
        if (!p || seen.has(p) || /\.md$/i.test(p)) continue;
        if (!pathInWhitelist(p, wl)) continue;
        const segs = p.split("/");
        if (segs.some((s) => s === ".obsidian" || s === ".git")) continue;
        let fi = -1;
        for (let i = segs.length - 2; i >= 1; i--) if (segs[i] === "files") { fi = i; break; }
        if (fi < 0) continue;
        const name = segs[segs.length - 1];
        if (!name || name.charAt(0) === ".") continue;
        if (fi === segs.length - 2 && name === META_FILE) continue;
        const ownerDir = segs.slice(0, fi).join("/");
        if (!ownerDir) continue;
        seen.add(p);
        attachments.push({
            path: p,
            ownerDir,
            name,
            relInFiles: segs.slice(fi + 1).join("/"),
            size: Number(f && f.stat && f.stat.size) || 0,
        });
    }
    const orphans = [];
    const byDir = new Map();
    for (const a of attachments) {
        if (refs.has(a.name.toLowerCase())) continue;
        orphans.push(a);
        if (!byDir.has(a.ownerDir)) byDir.set(a.ownerDir, []);
        byDir.get(a.ownerDir).push(a);
    }
    return { total: attachments.length, attachments, refs, orphans, byDir };
}

/* 附件大小展示（报告里用）：0 或未知就不写 */
function fmtFileSize(n) {
    const v = Number(n) || 0;
    if (v <= 0) return "";
    if (v < 1024) return v + " B";
    if (v < 1024 * 1024) return Math.round(v / 1024) + " KB";
    return (v / 1048576).toFixed(1) + " MB";
}

/* ---------------- Token 统计（原 char-count-updater 并入） ----------------
 * 口径与原插件逐字一致，避免存量值跳变：
 *   正文 = 去掉 frontmatter（2026-12-22 起 md 本就没有了，坏数据兜底）后 replace(/\r\n/g, "\n")，再逐码点数字符；
 *   统一倍率 = 字符数 × 0.55；中英分拆 = 汉字 × 0.5 + 其余 × 0.25。 */

function isHanCodePoint(cp) {
    return (cp >= 0x3400 && cp <= 0x4dbf) ||
        (cp >= 0x4e00 && cp <= 0x9fff) ||
        (cp >= 0xf900 && cp <= 0xfaff) ||
        (cp >= 0x20000 && cp <= 0x2ebef) ||
        (cp >= 0x2f800 && cp <= 0x2fa1f) ||
        (cp >= 0x30000 && cp <= 0x323af);
}

/* 拆出（旧格式残留的）frontmatter 与正文（正文按原插件口径把 CRLF 折成 LF） */
function splitFrontmatter(content) {
    const text = String(content == null ? "" : content);
    const bom = text.charCodeAt(0) === 0xfeff ? 1 : 0;
    const source = text.slice(bom);
    const m = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(source);
    if (!m) return { head: "", body: source.replace(/\r\n/g, "\n"), hasFrontmatter: false };
    return { head: m[1], body: source.slice(m[0].length).replace(/\r\n/g, "\n"), hasFrontmatter: true };
}

function analyzeBody(body) {
    let charCount = 0;
    let chineseCount = 0;
    for (const ch of String(body == null ? "" : body)) {
        charCount += 1;
        if (isHanCodePoint(ch.codePointAt(0))) chineseCount += 1;
    }
    return { charCount, chineseCount, englishCount: charCount - chineseCount };
}

function estimateTokens(stats, opts) {
    const o = opts || {};
    if (o.split) {
        const cn = Number(o.cn) || 0;
        const en = Number(o.en) || 0;
        return Math.round(stats.chineseCount * cn + stats.englishCount * en);
    }
    return Math.round(stats.charCount * (Number(o.unified) || 0));
}

/* 从正文直接算出 token_count（测试与「重算全库」共用） */
function tokenCountOfContent(content, opts) {
    const parts = splitFrontmatter(content);
    return estimateTokens(analyzeBody(parts.body), opts);
}
/* 排序器：query 里写 ~深度 / ~篇幅 / ~时间 / ~名称 时覆盖相关度排序 */
const SORTERS = {
    depth: (a, b) => (b.item.depth || 0) - (a.item.depth || 0) || (b.item.tokens || 0) - (a.item.tokens || 0),
    size: (a, b) => (b.item.tokens || 0) - (a.item.tokens || 0) || (a.item.name < b.item.name ? -1 : 1),
    recent: (a, b) => (b.item.created || 0) - (a.item.created || 0),
    name: (a, b) => a.item.name.localeCompare(b.item.name, "zh"),
};

class FilesDiyIndex {
    constructor(plugin) {
        this.plugin = plugin;
        this.items = [];
        this.byPath = new Map();
        this.built = false;
        this.needsRebuild = true;
    }

    get app() { return this.plugin.app; }
    /* 白名单目录（相对库根，已去掉首尾斜杠）。空数组 = 管全库。 */
    get roots() { return normalizeWhitelist(this.plugin.settings.whitelist); }

    markDirty() {
        this.needsRebuild = true;
        this.treeData = null;
    }

    build() {
        const app = this.app;
        const roots = this.roots;
        const files = app.vault.getMarkdownFiles();
        const items = [];
        /* 多白名单：命中任意一个目录即可。rel 一律用「相对库根的完整路径」，
         * 这样几个白名单目录天然共存，新建/打开也直接拿真实路径，不用再拼前缀。 */
        for (const file of files) {
            if (!pathInWhitelist(file.path, roots)) continue;
            const rel = file.path;
            /* 元数据来源：优先 files/metadata.json（2026-12-22 起）；文件不在时退回旧 frontmatter，
             * 这样还没迁的文章 / 别的工具刚建出来的笔记也还能被认出来（只读，不写回 md）。 */
            const fm = this.plugin.metaOf(file)
                || (app.metadataCache.getFileCache(file) || {}).frontmatter || {};
            const name = file.basename;
            const { py, index } = buildPy(name);
            /* schema 2：AI_title 是字符串数组，title = 主标题（第一个），titles 全留着给搜索和悬停用；
             * AI_tags 也已规整成无空格数组（老的白名单外 frontmatter 里的 tags 一并兜底）。 */
            const titles = titleItems(fm.AI_title);
            const title = titles[0] || "";
            const tags = tagItems(fm.AI_tags != null ? fm.AI_tags : fm.tags);
            const status = normalizeStatus(fm.status);
            const vis = normalizeVisibility(fm.visibility);
            const mtime = (file.stat && file.stat.mtime) || 0;
            const depthRaw = String(fm.AI_technical_depth == null ? "" : fm.AI_technical_depth).trim();
            /* 所在文件夹名：库里约定「名字/名字.md」，两者对不上多半是拖错了地方。 */
            const dirRel = rel.indexOf("/") >= 0 ? rel.slice(0, rel.lastIndexOf("/")) : "";
            const dirName = dirRel ? dirRel.slice(dirRel.lastIndexOf("/") + 1) : "";
            const item = {
                file,
                name,
                nameLower: name.toLowerCase(),
                path: file.path,
                rel,
                dirRel,
                dirName,
                title,
                titles,
                titleLower: String(titles.join(" ") || "").toLowerCase(),
                tags,
                tagsLower: tags.map((t) => String(t).toLowerCase()),
                /* 进度：done / undone */
                status: DONE_KEYS.indexOf(status) >= 0 ? status : "",
                /* 公开性：open / unopen —— 独立维度，不能从 status 推 */
                visibility: VIS_KEYS.indexOf(vis) >= 0 ? vis : "",
                /* AI 判定的时效三档 */
                freshness: normalizeFreshness(fm.AI_freshness),
                freshNote: String(fm.AI_freshness_note || "").replace(/^\|-\s*/, "").trim(),
                depth: depthRaw === "" ? null : numOf(depthRaw),
                tokens: numOf(fm.token_count),
                verified: parseStamp(fm.AI_last_verified),
                /* created 是笔记的创建时间戳；缺了退回文件 mtime */
                created: parseStamp(fm.created) || mtime,
                summary: fm.AI_summary_short || "",
                mtime,
                py,
                pyIndex: index,
            };
            /* 14 键格式体检（纯本地正则）：@格式 / @缺键 两个筛选与「格式校验」报告共用这一份结果，
             * 面板和报告永远不会各说各话。先算 format，missingMeta 要用它的 empty 清单。 */
            item.format = formatIssues(fm);
            item.formatBad = hasFormatProblem(item.format);
            item.missing = missingMeta(item);
            /* 名字格式：md 文件名 + 所在路径每一层目录名（白名单根不查），与元数据校验分开装 */
            item.nameIssues = pathNameIssues(rel, roots);
            item.nameBad = !!(item.nameIssues.fail.length || item.nameIssues.warn.length);
            items.push(item);
        }
        this.items = items;
        this.byPath = new Map(items.map((it) => [it.path, it]));
        this.built = true;
        this.needsRebuild = false;
        this.treeData = null;
        return this;
    }

    ensure() {
        if (!this.built || this.needsRebuild) this.build();
        return this;
    }

    /* 白名单里「真实存在」的目录（相对库根的完整路径）。
     * 只用来补树上那些没有笔记的空目录；files 与任何 .. / . 段一律跳过。
     * 真实库走 `vault.getAllLoadedFiles()`；离线 harness 没有这个接口时用
     * FakeFolder 兜底；两者都没有就当「没有空目录」，不让整棵树挂掉。 */
    scanFolders() {
        const out = [];
        const roots = this.roots;
        const vault = this.app && this.app.vault;
        const all = vault && typeof vault.getAllLoadedFiles === "function" ? vault.getAllLoadedFiles() : [];
        const take = (p, isDir) => {
            const s = String(p || "").replace(/^\/+|\/+$/g, "");
            if (!s || !isDir) return;
            if (!pathInWhitelist(s, roots)) return;
            if (s.split("/").indexOf("files") >= 0) return;
            out.push(s);
        };
        for (const f of all || []) {
            if (!f || !f.path) continue;
            take(f.path, !f.extension && (f.children !== undefined || f._dir === true || f.type === "folder"));
        }
        /* 白名单根本身也可能还没在索引里出现（一个笔记都没有的库），补一层 */
        if (!out.length) for (const r of roots) out.push(r);
        return out;
    }

    /* 「最近打开」的 path -> 时间戳。这不是笔记里的数据，是面板自己的使用记录，
     * 所以不进 build()、不参与 markDirty —— 点开一篇不该让整棵索引重建。
     * 只有 40 条，每次查询现做一张 Map，比维护缓存和失效逻辑便宜。 */
    recentMap() {
        const out = new Map();
        const list = this.plugin.settings.recentNotes;
        if (!Array.isArray(list)) return out;
        for (const r of list) {
            if (r && r.path && !out.has(r.path)) out.set(r.path, Number(r.t) || 0);
        }
        return out;
    }

    /* 查询串 -> { text, dirs, tags, states, vis, flags, sort }
     *
     *   /分类   #标签
     *   @完成 @未完成             进度（旧别名 @done / @undone）
     *   @开放 @私密               公开性（旧别名 @open / @unopen / @private / @pub）
     *   @可用 @部分可用 @不可用     时效三档（旧别名 @新/@过时/@旧、@fresh/@partial/@stale）
     *   @复检 @复检30              复检超期：超过 N 天未复检（裸 @复检 用设置里的天数，默认 100）
     *   @深 @深50                  技术深度 >= 50（裸 @深 默认 40，p75 是 43）
     *   @长 @长2000                篇幅（token_count，裸 @长 默认 1500，p75 是 1799）
     *   @空 @短                    空白文章（token_count ≤ 10，新建后没动过的空白）/ 短文（<800 字）
     *   @异名 @同名                 文件名 vs 所在文件夹名（库里约定「名字/名字.md」）
     *   @名字 @文件名 @badname       md 文件名 / 所在目录名不合规（空格、保留字符、过长）
     *   @孤儿附件 @孤儿 @orphan       files/ 里有没被任何白名单 md 引用的附件
     *   @未知键 @键名错误            files/metadata.json 里有插件不认的键（拼错、外来模板）
     *   @最近                      面板里最近点开过的（本地记录，最多 40 篇，按打开时间倒序）
     *   ~深度 ~篇幅 ~时间 ~名称      覆盖相关度排序
     *
     * 多个条件之间是 AND，可与文本 token 混用。 */
    parseQuery(q) {
        const out = { text: [], dirs: [], tags: [], states: [], vis: [], flags: [], sort: null };
        const parts = String(q || "").trim().split(/\s+/).filter(Boolean);
        for (const p of parts) {
            if (p.startsWith("/") && p.length > 1) { out.dirs.push(p.slice(1).toLowerCase()); continue; }
            if (p.startsWith("#") && p.length > 1) { out.tags.push(p.slice(1).toLowerCase()); continue; }
            if (p.startsWith("~") && p.length > 1) {
                const v = p.slice(1).toLowerCase();
                if (v === "深度" || v === "depth") out.sort = "depth";
                else if (v === "篇幅" || v === "size" || v === "len") out.sort = "size";
                else if (v === "时间" || v === "recent" || v === "created") out.sort = "recent";
                else if (v === "名称" || v === "name") out.sort = "name";
                continue;
            }
            if (p.startsWith("@") && p.length > 1) {
                const v = p.slice(1).toLowerCase();
                let m;
                /* 状态 / 公开性：中文为主，旧英文 token 全部保留为别名 */
                if (DONE_KEYS.indexOf(p.slice(1)) >= 0) { out.states.push(p.slice(1)); continue; }
                if (v === "done" || v === "ok" || v === "finish") { out.states.push("完成"); continue; }
                if (v === "undone" || v === "todo" || v === "pending" || v === "un") { out.states.push("未完成"); continue; }
                if (VIS_KEYS.indexOf(p.slice(1)) >= 0) { out.vis.push(p.slice(1)); continue; }
                if (v === "open" || v === "public" || v === "pub") { out.vis.push("开放"); continue; }
                if (v === "unopen" || v === "private" || v === "priv") { out.vis.push("私密"); continue; }
                /* 时效：@过时 是旧的合并条件（部分可用 + 不可用），保留兼容 */
                if (v === "过时" || v === "stale") { out.flags.push({ type: "fresh", any: ["部分可用", "不可用"] }); continue; }
                if (v === "旧" || v === "old") { out.flags.push({ type: "fresh", any: ["不可用"] }); continue; }
                if (v === "新" || v === "fresh" || v === "可用") { out.flags.push({ type: "fresh", any: ["可用"] }); continue; }
                if (v === "部分可用" || v === "part" || v === "partial") { out.flags.push({ type: "fresh", any: ["部分可用"] }); continue; }
                if (v === "不可用" || v === "unusable") { out.flags.push({ type: "fresh", any: ["不可用"] }); continue; }
                /* 复检超期：@复检（用设置里的天数）或 @复检30（临时指定天数） */
                if ((m = /^复检(\d+)?$/.exec(v))) {
                    out.flags.push({ type: "recheck", days: m[1] ? Number(m[1]) : null });
                    continue;
                }
                /* 元数据是否齐全：原来只有「待完成工作台」会告诉你差哪几项，现在一个条件就筛出来 */
                if (v === "缺元" || v === "缺元数据" || v === "缺" || v === "nometa") { out.flags.push({ type: "missing" }); continue; }
                if (v === "全元" || v === "元数据齐全" || v === "hasmeta") { out.flags.push({ type: "complete" }); continue; }
                /* 14 键体检：@格式 = 有真格式错（不含「写太长」这种警告）；
                 * @缺键 = 键不存在或值为空（模板没补齐的笔记） */
                if (v === "格式" || v === "格式错" || v === "badformat" || v === "违规") { out.flags.push({ type: "badformat" }); continue; }
                if (v === "缺键" || v === "缺字段" || v === "nokey") { out.flags.push({ type: "nokey" }); continue; }
                /* 键名写错（statu / visibilit / AI_tile）：正向校验只能报「缺了某某」，
                 * 这个条件反过来查「多出来什么」，两者互补 */
                if (v === "未知键" || v === "键名错误" || v === "键名" || v === "错键" ||
                    v === "unknown" || v === "badkey") { out.flags.push({ type: "unknownkey" }); continue; }
                if (v === "空" || v === "empty" || v === "blank" || v === "stub" || v === "空白") { out.flags.push({ type: "size", max: 10 }); continue; }
                if (v === "短" || v === "short") { out.flags.push({ type: "size", max: 800 }); continue; }
                /* 结构体检：文件名与所在文件夹名一致（库里约定「名字/名字.md」） */
                if (v === "异名" || v === "名不符" || v === "nomatch" || v === "mismatch") { out.flags.push({ type: "namesplit" }); continue; }
                if (v === "同名" || v === "match") { out.flags.push({ type: "namesame" }); continue; }
                /* 名字格式：md 文件名 / 所在目录名里有空格、保留字符，或过长 */
                if (v === "名字" || v === "名字格式" || v === "文件名" || v === "目录名" ||
                    v === "命名" || v === "badname") { out.flags.push({ type: "badname" }); continue; }
                /* 孤儿附件：files/ 里没被任何白名单 md 引用的附件（缓存由 scanOrphans 先扫） */
                if (v === "孤儿附件" || v === "孤儿" || v === "孤立附件" || v === "未引用附件" ||
                    v === "orphan" || v === "orphanatt" || v === "unreferenced") { out.flags.push({ type: "orphan" }); continue; }
                /* 使用记录（不是笔记内容）：面板里最近点开过的，最多 40 篇 */
                if (v === "最近" || v === "最近打开" || v === "recentopen" || v === "seen") {
                    out.flags.push({ type: "recentopen" }); continue;
                }
                /* 近期完成的 40 篇：status = done，按 created 倒序取前 40 */
                if (v === "最近完成" || v === "近期完成" || v === "最近done" || v === "recentdone") {
                    out.flags.push({ type: "recentdone" }); continue;
                }
                if ((m = /^(?:深|deep)(\d+)$/.exec(v))) { out.flags.push({ type: "depth", min: +m[1] }); continue; }
                if (v === "深" || v === "deep") { out.flags.push({ type: "depth", min: 40 }); continue; }
                if ((m = /^(?:长|long)(\d+)$/.exec(v))) { out.flags.push({ type: "size", min: +m[1] }); continue; }
                if (v === "长" || v === "long") { out.flags.push({ type: "size", min: 1500 }); continue; }
                /* 空目录：一篇笔记都没有（连空子目录也没有）—— 建完还没往里写东西的壳 */
                if (v === "空目录" || v === "空文件夹" || v === "emptydir") { out.flags.push({ type: "blank" }); continue; }
            }
            out.text.push(p.toLowerCase());
        }
        return out;
    }

    /* 这篇笔记名下的孤儿附件（4.17.0）：来自 plugin.scanOrphans() 的缓存，
     * 没扫过 / 这篇没有 → null。只读，不触发扫描。 */
    orphansOf(item) {
        const c = this.plugin && this.plugin.orphanCache;
        if (!c || !item) return null;
        const list = c.byNote && c.byNote.get(item.path);
        return list && list.length ? list : null;
    }

    /* 数值 / 时效类过滤（放在循环外，避免每个 item 重复解析 query） */
    matchFlags(item, flags, recentAt) {
        for (const f of flags) {
            if (f.type === "fresh") {
                if (!item.freshness || f.any.indexOf(item.freshness) < 0) return false;
            } else if (f.type === "missing") {
                if (!item.missing || !item.missing.length) return false;
            } else if (f.type === "complete") {
                if (item.missing && item.missing.length) return false;
            } else if (f.type === "badformat") {
                if (!item.format || !item.format.fail.length) return false;
            } else if (f.type === "nokey") {
                if (!item.format || !(item.format.missing.length || item.format.empty.length)) return false;
            } else if (f.type === "unknownkey") {
                if (!item.format || !(item.format.unknown && item.format.unknown.length)) return false;
            } else if (f.type === "depth") {
                if (item.depth == null || item.depth < f.min) return false;
            } else if (f.type === "size") {
                if (f.min != null && item.tokens < f.min) return false;
                if (f.max != null && item.tokens > f.max) return false;
            } else if (f.type === "namesplit") {
                if (item.dirName && item.dirName === item.name) return false;
            } else if (f.type === "namesame") {
                if (!item.dirName || item.dirName !== item.name) return false;
            } else if (f.type === "badname") {
                /* 名字格式：fail（空格/保留字符/点）与 warn（过长）都算命中 */
                if (!item.nameIssues || !(item.nameIssues.fail.length || item.nameIssues.warn.length)) return false;
            } else if (f.type === "orphan") {
                /* 孤儿附件：扫描结果按笔记挂（还没扫 / 没扫出东西都不算命中） */
                const list = this.orphansOf(item);
                if (!list || !list.length) return false;
            } else if (f.type === "blank") {
                /* 空目录：一个节点都没有（连空子目录都没有）。不写这一档的话
                 * text 里那句「空」会把「空目录」当成普通搜索词，@同名 会顺到它。 */
                if (!item.blank) return false;
            } else if (f.type === "recentopen") {
                /* 只在「面板里点开过、且还在记录里」的笔记 */
                if (!recentAt || !recentAt.has(item.path)) return false;
            } else if (f.type === "recentdone") {
                /* 近期完成 = 状态为 完成（排序与截断 40 篇在 search 末尾做） */
                if (item.status !== "完成") return false;
            } else if (f.type === "recheck") {
                /* 复检超期：AI_last_verified 早于「今天 - N 天」，或从未复检（verified=0） */
                const n = f.days != null
                    ? f.days
                    : (Number(this.plugin && this.plugin.settings && this.plugin.settings.recheckDays) || 100);
                const cut = Date.now() - n * 86400000;
                if (item.verified && item.verified >= cut) return false;
            }
        }
        return true;
    }

    /* 单个文本 token 打分，返回 {score, charPos} 或 null
     * 关键：命中长度占标题长度的比例（覆盖率）参与计分，
     * 否则「长标题里恰好含这三个字」会挤掉「短标题就是这三个字」。 */
    scoreToken(item, token) {
        let best = 0;
        let charPos = [];
        const nameLen = Math.max(1, item.nameLower.length);
        const cover = Math.min(1, token.length / nameLen);

        if (item.nameLower === token) return { score: 1000, charPos: null };
        if (item.nameLower.startsWith(token)) {
            best = 900 + cover * 100;
            charPos = [];
            for (let i = 0; i < token.length; i++) charPos.push(i);
        } else {
            const at = item.nameLower.indexOf(token);
            if (at >= 0) {
                best = 700 - at * 2 + cover * 300;
                for (let i = 0; i < token.length; i++) charPos.push(at + i);
            }
        }

        if (this.plugin.settings.pinyinEnabled && item.py) {
            // 中文 token 也转成首字母再走一遍：输「反代」能命中「反向代理」（字不相邻，纯子串匹配找不到）
            let pyToken = token;
            let pyDiscount = 1;
            if (CJK_RE.test(token)) {
                let s = "";
                for (const ch of token) {
                    if (CJK_RE.test(ch)) {
                        const l = PINYIN_MAP ? PINYIN_MAP.get(ch) : null;
                        if (l) s += l.toLowerCase();
                    } else if (ALNUM_RE.test(ch)) s += ch.toLowerCase();
                }
                pyToken = s || null;
                // 同音匹配只是补充：字面精确命中必须永远排在它前面
                pyDiscount = 0.8;
            }
            const pyLen = Math.max(1, item.py.length);
            const pyCover = pyToken ? Math.min(1, pyToken.length / pyLen) : 0;
            if (pyToken && item.py === pyToken) {
                const sc = 990 * pyDiscount;
                if (sc > best) { best = sc; charPos = positionsToChars(item, [...Array(item.py.length).keys()]); }
            } else if (pyToken) {
                const pyAt = item.py.indexOf(pyToken);
                if (pyAt === 0) {
                    const sc = (900 + pyCover * 100) * pyDiscount;
                    if (sc > best) { best = sc; charPos = positionsToChars(item, [...Array(pyToken.length).keys()]); }
                } else if (pyAt > 0) {
                    // 连续首字母命中 —— 中文标题最常见的输入方式，必须压过散落的子序列
                    const sc = (780 - pyAt * 2 + pyCover * 100) * pyDiscount;
                    if (sc > best) {
                        best = sc;
                        charPos = positionsToChars(item, [...Array(pyToken.length).keys()].map((i) => i + pyAt));
                    }
                } else if (pyToken.length >= 2) {
                    // 子序列兜底（漏打字母时仍能找到），封顶在主命中档之下，防止散落匹配抢位
                    const f = fuzzy(item.py, pyToken);
                    if (f) {
                        const sc = Math.min(700, 320 + f.score) * pyDiscount;
                        if (sc > best) { best = sc; charPos = positionsToChars(item, f.positions); }
                    }
                }
            }
        }

        if (item.titleLower && item.titleLower.indexOf(token) >= 0) {
            const sc = (item.titleLower.startsWith(token) ? 600 : 480) + cover * 100;
            if (sc > best) { best = sc; charPos = []; }
        }
        for (const t of item.tagsLower) {
            if (t.indexOf(token) >= 0) {
                if (best < 320) { best = 320; charPos = []; }
                break;
            }
        }
        if (item.dirRel && item.dirRel.toLowerCase().indexOf(token) >= 0) {
            if (best < 150) { best = 150; charPos = []; }
        }
        return best > 0 ? { score: best, charPos } : null;
    }

    /* 一次给出全部命中：筛选要的是「这批文章散在哪些目录」，
     * 截断会让目录计数失真（未完成 77 篇、可用 650 篇，任何固定上限都不对）。 */
    search(query) {
        this.ensure();
        const parsed = this.parseQuery(query);
        const hasText = parsed.text.length > 0;
        const hasFilter = parsed.dirs.length || parsed.tags.length || parsed.states.length ||
            parsed.vis.length || parsed.flags.length;
        if (!hasText && !hasFilter) return [];

        const recentAt = this.recentMap();
        const results = [];
        for (const item of this.items) {
            if (parsed.states.length && parsed.states.indexOf(item.status) < 0) continue;
            if (parsed.vis.length && parsed.vis.indexOf(item.visibility) < 0) continue;
            if (!this.matchFlags(item, parsed.flags, recentAt)) continue;
            if (parsed.dirs.length) {
                const d = item.dirRel.toLowerCase();
                if (!parsed.dirs.every((x) => d.indexOf(x) >= 0)) continue;
            }
            if (parsed.tags.length) {
                const joined = item.tagsLower.join(" ");
                if (!parsed.tags.every((x) => joined.indexOf(x) >= 0)) continue;
            }
            let total = 0;
            let ok = true;
            let charPos = [];
            for (const tok of parsed.text) {
                const r = this.scoreToken(item, tok);
                if (!r) { ok = false; break; }
                total += r.score;
                if (r.charPos && r.charPos.length) charPos = charPos.length ? charPos : r.charPos;
            }
            if (!ok) continue;
            // 未完成 / 近期编辑的微调（只到 5 分，绝不参与决定主命中档的胜负）
            if (this.plugin.settings.markUndone && item.status === "未完成") total += 5;
            if (!parsed.sort && Date.now() - item.mtime < 30 * 86400000) total += 5;
            results.push({ item, score: total, charPos });
        }
        const sorter = SORTERS[parsed.sort];
        const wantsRecent = parsed.flags.some((f) => f.type === "recentopen");
        const wantsRecentDone = parsed.flags.some((f) => f.type === "recentdone");
        if (sorter) results.sort(sorter);
        else if (wantsRecent) {
            /* 筛「最近打开」而没写 ~ 排序时，按打开时间倒序 —— 刚看过的在最前，
             * 否则它只是一堆零散的命中，看不出「最近」在哪。 */
            results.sort((a, b) => (recentAt.get(b.item.path) || 0) - (recentAt.get(a.item.path) || 0)
                || (b.item.created - a.item.created));
        }
        else if (wantsRecentDone) {
            /* 「最近完成」= done 里创建时间最新的 40 篇；created 相同再按 mtime 兜底 */
            results.sort((a, b) => (b.item.created || 0) - (a.item.created || 0)
                || (b.item.mtime || 0) - (a.item.mtime || 0));
        }
        else results.sort((a, b) => (b.score - a.score) || (b.item.created - a.item.created));
        if (wantsRecentDone && results.length > RECENT_MAX) results.length = RECENT_MAX;
        return results;
    }

    /* ---------------- 目录树（面板用） ----------------
     * 目标：只看见「分类 -> 文章」两层，看不见 files、看不见附件。
     * 关键一步是压平：库里每篇都是 `文章名/文章名.md` + 同级 files/，
     * 只过滤附件的话树上每篇还多套一层同名目录，和原文件树一样啰嗦。 */
    tree() {
        this.ensure();
        if (this.treeData) return this.treeData;

        const coll = new Intl.Collator("zh-Hans-CN", { numeric: true, sensitivity: "base" });
        const root = { type: "folder", name: "", relPath: "", children: [], parent: null, depth: 0 };
        const folders = new Map([["", root]]);

        const folderOf = (relPath) => {
            if (folders.has(relPath)) return folders.get(relPath);
            const cut = relPath.lastIndexOf("/");
            const parent = folderOf(cut < 0 ? "" : relPath.slice(0, cut));
            const node = {
                type: "folder",
                name: cut < 0 ? relPath : relPath.slice(cut + 1),
                relPath,
                children: [],
                parent,
                depth: 0,
            };
            parent.children.push(node);
            folders.set(relPath, node);
            return node;
        };

        for (const item of this.items) {
            const cut = item.rel.lastIndexOf("/");
            const folder = folderOf(cut < 0 ? "" : item.rel.slice(0, cut));
            folder.children.push({
                type: "note",
                name: item.name,
                relPath: item.rel.slice(0, cut < 0 ? 0 : cut),
                item,
                parent: folder,
                depth: 0,
            });
        }

        /* 一篇笔记都没有的目录也要露出来 —— 刚「创建文件夹」之后它是个空壳，
         * 如果树上不显示，人就以为没建成功。做法：把白名单里的真目录补进来
         * （笔记所在的目录上面各层本来就已经在了，这里只新增「不在索引里」的那些）。
         * files 是附件仓，永远不露。 */
        for (const p of this.scanFolders()) folderOf(p);

        // 压平：目录里只有一篇同名笔记 -> 直接变成笔记节点
        const flatten = (node) => {
            node.children = node.children.map((c) => (c.type === "folder" ? flatten(c) : c));
            if (node.relPath && node.children.length === 1) {
                const only = node.children[0];
                if (only.type === "note" && only.name === node.name) {
                    only.parent = node.parent;
                    return only;
                }
            }
            return node;
        };
        root.children = root.children.map((c) => (c.type === "folder" ? flatten(c) : c));

        /* 只有一个白名单目录时，不把这一层容器显示出来：白名单只是「索引边界」，
         * 面板里应该直接看到分类，和以前的「搜索范围」体验一致。多个白名单才保留
         * 各自的目录名作为区分。注意 relPath 仍是含前缀的真实路径，不影响打开/新建。 */
        const roots = this.roots;
        if (roots.length === 1 && root.children.length === 1) {
            const only = root.children[0];
            if (only.type === "folder" && only.relPath === roots[0]) {
                for (const c of only.children) c.parent = root;
                root.children = only.children;
            }
        }

        // 深度重算 + 笔记总数（压平后原来的深度的都变了）
        const fix = (node, depth) => {
            node.depth = depth;
            if (node.type === "note") { node.total = 1; return 1; }
            let n = 0;
            for (const c of node.children) n += fix(c, depth + 1);
            node.total = n;
            return n;
        };
        fix(root, 0);

        const sortRec = (node) => {
            if (!node.children.length) return;
            node.children.sort((a, b) => {
                if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
                return coll.compare(a.name, b.name);
            });
            for (const c of node.children) if (c.type === "folder") sortRec(c);
        };
        sortRec(root);

        this.treeData = root;
        return root;
    }
}

/* ---------------- AI 建议目录：拼一段「结构 + 提示词」的文本 ----------------
 * 插件**不联网、不持 Key、不调模型**。这里只做两件纯文本的事：
 *   1. 把白名单里的目录树 + 一段固定提示词拼成可复制的文本，用户自己贴到网页版 AI；
 *   2. 把 AI 回的「路径: …」解析成目标目录，直接喂给 openNewBar() 新建。
 * 这样「让 AI 帮我分类」不必把插件接进任何 AI 服务。
 */
function dirTreeInfo(index, opts) {
    const o = opts || {};
    const withNotes = o.withNotes !== false;
    const roots = index.roots;
    const root = roots.length === 1 ? roots[0] : "";
    const rootLabel = root || "（库根）";
    const lines = [];
    let folders = 0;
    let notes = 0;
    const walk = (node, depth) => {
        for (const c of node.children) {
            if (c.type === "folder") {
                folders += 1;
                let line = "  ".repeat(depth) + c.name + "/";
                if (typeof c.total === "number" && c.total > 0) line += " (" + c.total + " 篇)";
                lines.push(line);
                walk(c, depth + 1);
            } else {
                notes += 1;
                if (withNotes) lines.push("  ".repeat(depth) + "- " + c.name);
            }
        }
    };
    walk(index.tree(), 1);
    return { text: lines.join("\n"), lines, folders, notes, root, rootLabel, withNotes };
}

/* 拼完整文本：说明/规则 → 目录结构 → 输出格式（放最后一行最容易照做）。 */
function buildDirPrompt(index, opts) {
    const t = dirTreeInfo(index, opts);
    const tmpl = t.root ? t.root + "/分类/子目录" : "分类/子目录";
    const parts = [
        "你是我的 Obsidian 笔记库归档助手。我先给你库里真实的目录结构，随后会发一篇我已经写好的 Markdown 文章，" +
        "请你判断它最适合归到哪个**分类目录**。我拿到路径后会在那个目录下新建「文章名/文章名.md」，" +
        "所以请给我**目录**，不要给文件路径。",
        "",
        "【规则】",
        "1. 目录名必须**一字不差**照抄结构里的写法：下划线、大小写、中文与数字的紧挨关系，一个字符都不要增删。" +
        "结构里写的是 `00_服务器相关软硬件学习/ (51 篇)`，就只能写 `00_服务器相关软硬件学习`，绝对不许补空格写成 `00_ 服务器相关 软硬件学习`。" +
        "这一点最容易错，请逐字符核对。",
        "2. 路径只用 `/` 连接，`/` 两边不加空格；不加引号、不加反引号、不带 .md、不要行尾注释。",
        "3. 只能从下面已存在的目录里选。确实没有合适的，才允许新建，且最多新建 1 层，命名风格必须和同级目录一致。",
        "4. 选最具体的那个目录，不要图省事塞进大类。判断依据：目录里已有文章的题材、目录名本身的意思。",
        "5. 不要建议放进根目录；也不要建议放进「里面只有一篇文章」的目录。",
        "6. 拿不准时选上一级更稳妥的目录，并在理由里说明。",
        "7. 输出格式里的 `<分类>/<子目录>` 只是占位示意，不要原样抄。",
        "",
        "【目录结构】",
        "缩进 2 个空格 = 下一级；`名字/ (N 篇)` 是分类目录，N 是该目录下的文章总数；`- 标题` 是该目录里已有的文章。",
        "根目录：" + t.rootLabel,
        "",
        t.text || "（空）",
        "",
        "【输出格式】只输出下面两行，不要前言、不要解释、不要代码块：",
        "",
        "路径: " + tmpl,
        "理由: 一句话说明（20 字以内）",
        "",
        "写完路径后，请在心里逐级核对一次：每一级都必须在上面结构里出现过（新建的那一层除外），" +
        "并且字符完全一致。核对不通过就重新选，不要把核对过程输出出来。",
    ];
    const text = parts.join("\n");
    return { text, chars: text.length, tree: t.text, folders: t.folders, notes: t.notes, root: t.root };
}

/* 从 AI 的整段回答里抠出目标目录。
 * 认「路径: / 完整路径：/ 目标目录:」这类标签，也认裸路径行；去掉 markdown 装饰、
 * 反引号、结尾 .md。返回 { path, rel, isFile, existedHint }：
 *   path = 相对库根的完整目录（能直接给 openNewBar），rel = 去掉白名单前缀给人看的。 */
function parseSuggestedDir(text, roots) {
    const list = normalizeWhitelist(roots);
    const root = list.length === 1 ? list[0] : "";
    /* 先把加粗标记整段去掉：AI 常写「**路径**：xxx」，标签和冒号之间会夹着 `**`，
     * 带着它连「路径:」都匹配不上，只剩兜底分支把整行当路径存下来。 */
    const src = String(text == null ? "" : text).replace(/\*\*/g, "");
    const clean = (v) => String(v == null ? "" : v)
        .replace(/^[\s`>*·•\-–—]+/, "")          // 列表符 / 引用符 / 代码标记
        /* 行尾注释只在前面有空格时才剥：目录名本身可能带括号（`名字(2)`、`pkg-config(旧)`），
         * 无脑剥会把真目录名改坏。 */
        .replace(/\s+(←|<-|（.*?）|\(.*?\))\s*$/, "")
        .replace(/[\s`'"“”‘’*]+$/, "")
        .replace(/[。；;,，、]+$/, "")
        .replace(/[\\/]+$/, "")
        .trim();
    const lines = src.split(/\r?\n/);
    let picked = "";
    const labelled = /(?:完整路径|目标路径|目标目录|新路径|目录|路径|path|folder)\s*[:：]\s*(.+)$/i;
    for (const line of lines) {
        const m = labelled.exec(line);
        if (!m) continue;
        const v = clean(m[1]);
        if (v) { picked = v; break; }
    }
    if (!picked) {
        /* 没写标签：取第一条「像目录路径」的行（含 / 或 \，且不是句子里随手提的） */
        for (const line of lines) {
            const v = clean(line);
            if (!v) continue;
            if (v.indexOf("/") < 0 && v.indexOf("\\") < 0) continue;
            if (v.length > 160) continue;
            picked = v;
            break;
        }
    }
    if (!picked) return { path: "", rel: "", isFile: false, raw: "" };
    let p = picked.replace(/\\/g, "/").replace(/^\/+/, "").replace(/\/{2,}/g, "/");
    /* 逐段 trim：AI 很爱写「网络 / 网卡知识」，斜杠两边带空格。
     * 不修的话目录名会变成「网络 」「 网卡知识」—— Windows 根本不允许目录名以空格结尾，
     * createFolder 直接抛错，表现就是「点了新建笔记什么也没发生」。 */
    p = p.split("/").map((seg) => seg.trim()).filter(Boolean).join("/");
    /* AI 有时会把要写的文件路径给出来（…/文章名.md），这种取它所在目录 */
    let isFile = false;
    if (/\.md$/i.test(p)) {
        isFile = true;
        const cut = p.lastIndexOf("/");
        p = cut < 0 ? "" : p.slice(0, cut);
    }
    if (root && p.indexOf(root + "/") !== 0 && p !== root) p = p ? root + "/" + p : root;
    if (root && p === root) return { path: "", rel: "", isFile, raw: picked };
    const rel = root && p.indexOf(root + "/") === 0 ? p.slice(root.length + 1) : p;
    return { path: p, rel, isFile, raw: picked };
}

/* 把 AI 写的目录「对回库里真有的写法」。
 * 模型特别爱按语义往里加空格：库里是 `01运维_0网络`，它写成 `01 运维_0 网络` ——
 * 一字不差地建下去就多出一个几乎同名的顶级目录，等于把库分成两半。
 * 比较时忽略空白与大小写，逐级匹配；命中的层级换成库里真实的段名，
 * 没命中的（真要新建的那层）保持原样。 */
function normSeg(s) {
    return String(s == null ? "" : s).replace(/\s+/g, "").toLowerCase();
}

/* 真要新建的那一层也得能落地：Windows 不允许 <>:"|?* 和控制字符，
 * 也不允许目录名以空格或点结尾（`网络 `、`v1.`）。这些就地换成空格再收紧。 */
function cleanDirSeg(s) {
    return String(s == null ? "" : s)
        .replace(/[<>:"|?*\u0000-\u001f]/g, " ")
        .replace(/\s+/g, " ")
        .trim()
        .replace(/[. ]+$/, "")
        .slice(0, 60);
}

function resolveDirAgainst(path, allDirs) {
    const segs = String(path || "").split("/").map((s) => s.trim()).filter(Boolean);
    if (!segs.length) return { path: "", fixes: [] };
    /* normParent -> Map(normChild -> 真实 child) */
    const kids = new Map();
    for (const d of allDirs || []) {
        let pre = "";
        for (const p of String(d || "").split("/").map((s) => s.trim()).filter(Boolean)) {
            const key = normSeg(pre);
            let m = kids.get(key);
            if (!m) { m = new Map(); kids.set(key, m); }
            if (!m.has(normSeg(p))) m.set(normSeg(p), p);
            pre = pre ? pre + "/" + p : p;
        }
    }
    const out = [];
    const fixes = [];
    let cur = "";
    for (const s of segs) {
        const m = kids.get(normSeg(cur));
        const hit = m ? m.get(normSeg(s)) : null;
        let real = hit || s;
        if (hit) {
            if (hit !== s) fixes.push({ from: s, to: hit, kind: "name" });
        } else {
            /* 新的一层：先过一遍文件系统能接受的字符 */
            const safe = cleanDirSeg(real);
            if (safe !== real) fixes.push({ from: real, to: safe, kind: "chars" });
            real = safe;
        }
        if (!real) continue;
        out.push(real);
        cur = cur ? cur + "/" + real : real;
    }
    return { path: out.join("/"), fixes };
}

/* ---------------- 元数据补全提示词（右键「复制元数据补全提示词」） ----------------
 * 跟「AI 建议目录」同一个思路：插件**不联网、不调模型**，只把一段可复制文本拼好 ——
 *   「这一路径下体检出来的问题清单 + schema 2 口径 + 按问题怎么修」，
 * 用户自己复制走，交给能读写库的 AI（agent）去改 files/metadata.json。
 *
 * 检测口径与面板上那 8 个条件按钮严格一致（面板报什么这里就列什么，不另搞一套）：
 *   文章结构判断：缺元(@缺元) / 键名错误(@未知键) / 键值格式校验(@格式) / 名字格式(@名字) / 异名(@异名)
 *   文章内容判断：未完成(@未完成) / 内容部分可用(@部分可用) / 内容不可用(@不可用) / 复检超期(@复检) / 空白文章(@空)
 * 一个路径下可能几十篇有问题，所以清单紧凑（每篇几行），不带正文 —— AI 自己会去读文件。 */

const META_FIX_KINDS = [
    "缺元", "键名错误", "键值格式校验", "名字格式", "异名",
    "未完成", "内容部分可用", "内容不可用", "复检超期", "空白文章",
];

/* 单篇笔记 -> 问题行（没有问题时返回空数组）。行首就是类别名，统计与清单共用。
 * opts.recheckDays 决定「复检超期」的阈值（默认 100，来自设置）。 */
function metaFixIssues(item, opts) {
    const it = item || {};
    const fmt = it.format || {};
    const out = [];
    if (it.missing && it.missing.length) out.push("缺元：" + it.missing.join("、"));
    if (fmt.unknown && fmt.unknown.length) {
        out.push("键名错误：" + fmt.unknown.map((u) => (u.near ? u.key + "（疑似 " + u.near + "）" : u.key)).join("、"));
    }
    if (fmt.fail && fmt.fail.length) {
        out.push("键值格式校验：" + fmt.fail.map((f) => f.key + "（" + f.why + "）").join("；"));
    }
    let nameParts = (it.nameIssues && (it.nameIssues.fail || []).concat(it.nameIssues.warn || [])) || [];
    /* 文章目录的目录名和笔记名通常一模一样，一条毛病会报两遍（「目录名「X」…；笔记名「X」…」）——
     * 去掉重复的那条，只留笔记名版本。 */
    if (nameParts.length > 1) {
        const noteSaid = new Set(nameParts.filter((s) => s.indexOf("笔记名「") === 0)
            .map((s) => s.replace(/^笔记名「/, "名字「")));
        nameParts = nameParts.filter((s) => !(s.indexOf("目录名「") === 0 && noteSaid.has(s.replace(/^目录名「/, "名字「"))));
    }
    if (nameParts.length) out.push("名字格式：" + nameParts.join("；"));
    if (it.dirName && it.dirName !== it.name) {
        out.push("异名：文件名「" + it.name + "」 ≠ 文件夹名「" + it.dirName + "」");
    }
    if (it.status === "未完成") out.push("未完成（status: 未完成）");
    if (it.freshness === "部分可用") out.push("内容部分可用（AI_freshness: 部分可用）");
    if (it.freshness === "不可用") out.push("内容不可用（AI_freshness: 不可用）");
    /* 复检超期：AI_last_verified 为空或早于「今天 - N 天」。
     * 只有索引产出的 item 才带数字 verified（从未复检 = 0）；手写夹具没这个字段就不报。 */
    const recheckDays = Math.max(1, Math.round(Number(opts && opts.recheckDays) || 100));
    const cut = Date.now() - recheckDays * 86400000;
    if (typeof it.verified === "number") {
        if (!it.verified) {
            out.push("复检超期：从未复检（AI_last_verified 为空，阈值 " + recheckDays + " 天）");
        } else if (it.verified < cut) {
            const days = Math.floor((Date.now() - it.verified) / 86400000);
            out.push("复检超期：AI_last_verified " + fmtDateTime(it.verified) + " 距今 " + days + " 天（阈值 " + recheckDays + " 天）");
        }
    }
    /* 与 @空 同口径：token_count ≤ 10 就是空白文章（缺 token_count 也按空白处理） */
    if (!(Number(it.tokens) > 10)) out.push("空白文章（token_count: " + it.tokens + "）");
    return out;
}

const META_FIX_MENU_TITLES = {
    scopeFill: "复制AI提示词-将该文章的json数据补全",
    scopeUpdate: "复制AI提示词-将该文章的json数据更新",
    folderFill: "复制AI提示词-将该文件夹json数据补全",
    folderUpdate: "复制AI提示词-将文件夹的json数据更新",
    filterFill: "复制AI提示词-将筛选结果的json数据补全",
    filterUpdate: "复制AI提示词-将筛选结果的json数据更新",
};

/* 更新模式下清单里给 AI 看的「现状」一行，帮它判断哪些字段老了 */
function metaFixCurrentLine(it) {
    const val = (v) => (v == null || v === "" ? "null" : String(v));
    const bits = ["status=" + val(it.status), "AI_freshness=" + val(it.freshness)];
    if (it.verified) bits.push("AI_last_verified=" + (typeof fmtDateTime === "function" ? fmtDateTime(it.verified) : String(it.verified)));
    else bits.push("AI_last_verified=null");
    if (it.created) bits.push("created=" + (typeof fmtDateTime === "function" ? fmtDateTime(it.created) : String(it.created)));
    return bits.join(" · ");
}

/* 拼完整提示词。target：
 *   { kind: "folder", rel }        这个目录（含子目录）
 *   { kind: "note", rel }          单篇
 *   { kind: "filter", rels: [] }   当前筛选命中的全部笔记（只从空白处右键进；opts.scopeLabel 写筛选条件原文）
 * opts.mode: "fill"（补全，默认）| "update"（更新 / 复核旧元数据）
 * rel 是相对库根的完整路径（含白名单前缀），跟索引里的 item.rel 一致。 */
function buildMetaFixPrompt(index, target, opts) {
    const o = opts || {};
    const mode = o.mode === "update" ? "update" : "fill";
    const t = target || {};
    const kind = t.kind === "note" ? "note" : (t.kind === "filter" || t.kind === "list") ? "filter" : "folder";
    const rel = String(t.rel || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    const wanted = kind === "filter"
        ? new Set((Array.isArray(t.rels) ? t.rels : []).map((x) => String(x || "").replace(/\\/g, "/")))
        : null;
    const items = ((index && index.items) || []).filter((it) => {
        if (kind === "note") return it.rel === rel;
        if (kind === "filter") return wanted.has(it.rel);
        if (!rel) return true;
        return it.rel === rel || it.rel.indexOf(rel + "/") === 0;
    });
    const rows = [];
    const counts = {};
    for (const k of META_FIX_KINDS) counts[k] = 0;
    let issueCount = 0;
    const recheckDays = Math.max(1, Math.round(Number(o.recheckDays) || 100));
    for (const it of items) {
        const issues = metaFixIssues(it, { recheckDays });
        if (issues.length) issueCount += 1;
        for (const line of issues) {
            for (const k of META_FIX_KINDS) {
                if (line.indexOf(k) === 0) { counts[k] += 1; break; }
            }
        }
        /* 补全只列有问题的；更新要刷新范围内全部文章，所以每篇都列 */
        if (mode === "fill" && !issues.length) continue;
        rows.push({ rel: it.rel, issues, item: it });
    }
    const scopeLabel = String(o.scopeLabel || "").replace(/\s+/g, " ").trim().slice(0, 160);
    const scopeLine = kind === "note"
        ? "单篇：" + rel
        : kind === "filter"
            ? "当前筛选结果" + (scopeLabel ? "「" + scopeLabel + "」" : "") + "命中的全部笔记（" + wanted.size + " 篇）"
            : (rel ? "文件夹：" + rel + "/（含子目录）" : "整个白名单");
    const root = String(o.vaultRoot || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const statParts = META_FIX_KINDS.filter((k) => counts[k]).map((k) => k + " " + counts[k]);
    const listLines = [];
    rows.forEach((r, i) => {
        listLines.push((i + 1) + ". " + r.rel);
        if (mode === "update") listLines.push("   - 现状：" + metaFixCurrentLine(r.item || {}));
        for (const line of r.issues) listLines.push("   - " + line);
        if (mode === "update" && !r.issues.length) listLines.push("   - 体检无问题：仍按正文重新复核 10 个 AI_ 字段");
    });

    const isUpdate = mode === "update";
    const modeLabel = isUpdate ? "更新" : "补全";
    const listTitle = isUpdate ? "【更新清单】（范围内全部文章）" : "【问题清单】";
    const listEmpty = isUpdate
        ? "（范围内没有文章）"
        : "（无：该范围内所有文章都通过了这 10 类体检）";

    const hardRules = [
        "1. 元数据只写进 <文章目录>/files/metadata.json。**不要给 .md 加 frontmatter，不要改正文**。",
        "2. metadata.json 顶层是固定的 14 键 JSON 对象（顺序照旧，不增不减；枚举值全部用中文）：",
        "   - status: \"完成\" | \"未完成\"（工作流状态，不是 AI 内容）",
        "   - visibility: \"开放\" | \"私密\"",
        "   - created: ISO 8601 创建时间，带时区，如 \"2026-12-22T21:43:52.000+08:00\"",
        "   - token_count: 非负整数",
        "   - AI_last_verified: ISO 8601 时间（上次复核是否过时的时间）",
        "   - AI_title: 字符串数组，≥1 条、不重复、每条单行（只写标题文字，不带书名号/列表符）",
        "   - AI_tags: 字符串数组，1~7 个、不重复、不含空格（用 - 连接）、不带 # 前缀",
        "   - AI_freshness: \"可用\" | \"部分可用\" | \"不可用\"",
        "   - AI_technical_depth: 0~100 的整数",
        "   - AI_freshness_note: 字符串，≤300 字",
        "   - AI_summary_short: 字符串，≤100 字",
        "   - AI_summary_long: 字符串，≤300 字",
        "   - AI_take: 字符串，≤200 字；不要带「AI 锐评」前缀",
        "   - AI_qa: 数组 [{ \"q\": \"问题\", \"a\": \"回答\" }]，至少 1 组",
        "3. 空值写 null，不要写空字符串；但**只有下面「空白文章」允许留 null**。",
        "4. 只冻结 4 个工作流键：status、visibility、created、token_count 一律保持原值，不要改（token_count 插件会按正文自动重算）。",
        "5. **其余 10 个 AI_ 字段，清单里的每一篇都要写齐、写准**：AI_last_verified、AI_title、AI_tags、AI_freshness、" +
        "AI_technical_depth、AI_freshness_note、AI_summary_short、AI_summary_long、AI_take、AI_qa ——",
        "   - 现在是 null / 缺失的：必须通读正文补上，不能放着不管；",
        isUpdate
            ? "   - 已有值的：**也要逐项按当前正文重新复核**。与正文不符、内容已过时、明显是旧模型/占位/敷衍的，一律改成准确的新内容；仍然准确的可以保留，但 AI_last_verified 和时效判断要刷新；"
            : "   - 已有值但和正文不符、或明显是旧内容 / 占位 / 太敷衍的：按正文改成准确的；已有值且仍准确的：保留原值，不用重写；",
        "   - **不要因为「这篇不缺元」或「只缺 4 个核心键」就把 AI_last_verified / AI_freshness_note / AI_summary_long / AI_take / AI_qa 留成 null**——它们同样是交付内容。",
        "   - AI_last_verified 每次复核都写成你收到提示词当天的日期（ISO 8601 带 +08:00，如 \"2026-12-23T14:30:00.000+08:00\"），不要留空、不要写未来时间。",
        "6. 写出来的必须是合法 JSON（无注释、无尾逗号）；多出来的未知键按下面规则处理。",
    ];

    const fixRules = [
        "- 缺元（10 个 AI_ 字段缺任意一项，清单里已列出缺哪几个）：通读全文把缺的逐项补齐，别只看文件名；AI_title / AI_tags / AI_technical_depth / AI_summary_short / AI_last_verified / AI_freshness / AI_freshness_note / AI_summary_long / AI_take / AI_qa 缺一不可（按硬规则 5，10 个字段全部写齐）。",
        "- 键名错误（清单里带「疑似」的未知键）：把错键改成对应的标准键，值带过去；标准键已有合规值就保留合规值，两边都有信息就合并。看不出对应哪个标准键的：不要删，原样留着并在回报里说明。",
        "- 键值格式校验：把不合规的值改成合规形态（类型 / 枚举 / 字数 / 格式），语义不变。",
        "- 名字格式（结构不合约定「分类 / 名字 / 名字.md」）：md 文件名 / 所在目录名不合规 —— 目标是保证这套结构的兼容性（链接解析、跨平台、URL 编码都稳）：不能含空格、`# % [ ] | ^` 等保留字符，不能以 `.` 开头/结尾，也不能超过 60 字。**按文章正文内容拟一个新名字**（不是只把空格删掉）：名字要适配这篇的内容，满足上面全部规则、中文为主、干净可读（≤60 字）；**尽可能保持原标题、不大幅改动**（只改掉不合规的字符 / 不必要的词，尽量保留原名的关键信息）。**本轮不要改名、不要移动文件**：只把「拟改成什么新名字 + 理由 + 改法是改 md 名还是连文件夹名一起改」写进文末【改名计划表】，等作者核对、圈定哪些要改之后，第二轮再执行。",
        "- 异名（文件名 ≠ 所在文件夹名，库里约定「名字/名字.md」）：**按正文内容给两个候选名打分**（各 1~10 分）——① md 文件名、② 所在文件夹名 —— 看哪个更像这篇内容的标题 / 核心主题、哪个更准确可读。得分高者保留，另一个按得分高者对齐（改文件夹名或 md 文件名）；**若两者都不够准，就以正文重新拟一个新名字，统一两边**（同样尽可能保持原标题不大幅改动）；分数相同且都不差时保留 md 文件名、把文件夹名对齐它。**本轮不要改名、不要移动文件**：只把「打分 + 建议怎么对齐（改哪个）+ 理由」写进【改名计划表】，等作者确认后第二轮再执行。",
        "- 未完成（status: 未完成）：这是状态，不是错误；**不要改成 完成**，但其余 10 个 AI_ 字段照常按硬规则 5 " + modeLabel + "。",
        "- 内容部分可用（AI_freshness 是 部分可用）：按正文现在是否还准确重新判：更新 AI_freshness、重写 AI_freshness_note；10 个 AI_ 字段全部按最新正文再核一遍（含 AI_last_verified 写今天）。",
        "- 内容不可用（AI_freshness 是 不可用）：这篇内容已过时，**重点复核**：按正文逐项重判 10 个 AI_ 字段（含 AI_title / AI_tags / 摘要 / 点评 / 问答），更新 AI_freshness 与 AI_freshness_note 说明为什么不可用 / 是否已修正，AI_last_verified 写今天。",
        "- 复检超期（AI_last_verified 早于阈值 " + recheckDays + " 天，或从未复检）：按当前正文重新走一遍完整复检：逐项核对 10 个 AI_ 字段是否还准确，过时/不符的改写，AI_last_verified 写今天，并按最新正文重判 AI_freshness 与 AI_freshness_note。",
        "- 空白文章（token_count ≤ 10，正文基本为空）：**不要凭空编正文或摘要**；可以按文件名 / 目录名给出 AI_title（以及确实能确定的信息），AI_summary_short / AI_summary_long / AI_take / AI_qa 保持 null，并在回报里注明「空白文章，等作者补正文」。",
    ];

    const updateFocus = [
        "【更新重点】",
        "- 这次是「更新」不是「只补空」：清单里**每一篇**都要通读当前正文，把 10 个 AI_ 字段按现在的内容重新评估；哪怕体检没报问题也要复核。",
        "- 重点刷新时效：按正文内容是否还准确、依赖的信息是否可能过期，重新判 AI_freshness（可用 / 部分可用 / 不可用），并重写 AI_freshness_note 说明理由。",
        "- AI_last_verified 一律写成今天（ISO 8601 带 +08:00）。",
        "- AI_title / AI_tags / AI_technical_depth / AI_summary_short / AI_summary_long / AI_take / AI_qa 过时或不准的要改写；仍然准确的可保留，但不得放着旧摘要不管。",
        "- 不编造正文里没有的事实；空白文章仍按上面「空白文章」规则处理。",
        "",
    ];

    const parts = [
        isUpdate
            ? "你是我的 Obsidian 笔记库的「元数据更新」助手。我的库由 00_xyblue135-files-diy 插件管理：" +
              "每篇文章一个目录（「名字/名字.md」），元数据单独存在同目录的「files/metadata.json」里。" +
              "这次不是只补缺失字段：下面的文章元数据可能已经老了，请逐篇通读当前正文，把 10 个 AI_ 字段重新复核并更新到与正文一致（见硬规则 5 和更新重点）。"
            : "你是我的 Obsidian 笔记库的「元数据补全」助手。我的库由 00_xyblue135-files-diy 插件管理：" +
              "每篇文章一个目录（「名字/名字.md」），元数据单独存在同目录的「files/metadata.json」里。" +
              "下面是插件在这个路径下体检出来的问题，请逐篇把它们补全、修正，并把清单里每篇的 10 个 AI_ 字段全都写齐（见硬规则 5）。",
        "",
        "【范围】",
        "- 库根：" + (root || "（未提供；下面路径都相对库根）"),
        "- 本次范围：" + scopeLine,
        "- 本次任务：" + (isUpdate
            ? "更新（按当前正文重新复核并刷新 10 个 AI_ 字段；范围内每篇都处理）"
            : "补全（缺的补上、错的改对，10 个 AI_ 字段缺一不可）"),
        "- 范围内共 " + items.length + " 篇，其中 " + issueCount + " 篇体检有问题。" +
            (isUpdate
                ? "更新模式下清单列出范围内全部 " + items.length + " 篇。"
                : (rows.length ? "清单没列到的文章不要动。" : "没有问题。")),
        "- 问题统计：" + (statParts.length ? statParts.join(" · ") : "无"),
        "",
        "【硬规则】",
        ...hardRules,
        "",
    ];
    if (isUpdate) parts.push(...updateFocus);
    parts.push(
        "【按问题怎么修】",
        ...fixRules,
        "",
        "【改完回报】每篇一行：<md 相对库根路径> → 已改：…（逐项列出 10 个 AI_ 字段里写/改了什么，带条数）｜ 未改：status / visibility / created / token_count（保持原值）＋其它没动的原因",
        "",
        "【改名计划表】（名字格式 / 异名 两类各篇都要列；**本轮只出计划、不执行改名**——不要动任何文件，等作者核对后自己决定哪些改哪些不改。做成一张 markdown 表格，没有名字问题的篇不用列）",
        "| 旧路径 | 现名（笔记名 / 文件夹名） | 拟改成 | 改动点 | 理由 |",
        "| --- | --- | --- | --- | --- |",
        "| <md 旧相对库根路径> | <笔记名 / 文件夹名> | <新名字> | <改 md 名 / 改文件夹名 / 两边统一改> | <为什么这么改，含异名 文件名 X 分 / 文件夹名 Y 分> |",
        "> 两轮流程：这是第一轮（只体检 + 出计划）。作者会核对上表、圈定要改的行并答复确认；**只有作者明确回复确认后（第二轮）才执行改名**：md 与同名文件夹一起改成 `新名字/新名字.md`，并同步修正正文里指向它的相对链接。现在不要执行。",
        "",
        listTitle,
        rows.length ? listLines.join("\n") : listEmpty
    );
    const text = parts.join("\n");
    return {
        text, chars: text.length, total: items.length, issueNotes: issueCount,
        notes: rows.length, mode, counts, rows, scope: rel || scopeLabel, kind,
    };
}

/* ---------------- 右键菜单统一形状（4.11.0 重排） ----------------
 * 目录行 / 笔记行 / 空白处共用同一张菜单，只是按落点置灰。
 * 顺序（2026-12-27 用户指定）：
 *   ⓪ 修改文章及其文件夹名字 —— 单独一组（上下各一条分割线）
 *   ① 创建：创建笔记 / 创建笔记-AI建议目录 / 创建文件夹
 *   ② 删除 / 复制 / 打开：删除笔记 / 删除文件夹 / 复制文章（无·含元数据）/ 打开文件夹目录
 *   ③ 导出：pdf格式-md文档输出pdf / 压缩包格式-将files文件和md文章打包为压缩包格式
 *   ④ 复制AI提示词：该文章 补全/更新、该文件夹 补全/更新
 *   ⑤ 筛选结果整批提示词：只在空白处右键且当前筛选有命中时追加（前面一条分割线）
 * 图标仍按功能族统一（创建/删除=file-text，文件夹=folder，复制/导出=package，AI=sparkles）。 */
const MENU_TITLES = {
    rename: "修改文章及其文件夹名字",
    newNote: "创建笔记-附带元数据模板",
    newNoteAi: "创建笔记-附带元数据模板-AI建议目录",
    newFolder: "创建文件夹",
    delNote: "删除笔记-附带删除关联files文件",
    delFolder: "删除文件夹-附带删除关联files文件",
    copyNoMeta: "复制文章-无元数据",
    copyWithMeta: "复制文章-包含元数据",
    openFolder: "打开文件夹目录",
    pdf: "pdf格式-md文档输出pdf",
    zip: "压缩包格式-将files文件和md文章打包为压缩包格式",
    aiFill: META_FIX_MENU_TITLES.scopeFill,
    aiUpdate: META_FIX_MENU_TITLES.scopeUpdate,
    aiFolderFill: META_FIX_MENU_TITLES.folderFill,
    aiFolderUpdate: META_FIX_MENU_TITLES.folderUpdate,
    aiFilterFill: META_FIX_MENU_TITLES.filterFill,
    aiFilterUpdate: META_FIX_MENU_TITLES.filterUpdate,
};
const MENU_ICONS = {
    rename: "pencil",       // ⓪ 改名（单独一组）
    note: "file-text",      // 创建笔记 / 删除笔记
    copy: "package",        // 复制文章 / 导出
    folder: "folder",       // 创建/删除/打开文件夹
    ai: "sparkles",         // 复制AI提示词
};

/* ---------------- 打包导出（PDF / ZIP）纯工具 ----------------
 * 插件本体不联网；导出是本地动作：
 *   - PDF：把 md 渲染成 HTML，再用本机 Edge / Chrome 的 headless print-to-pdf 落盘
 *   - ZIP：纯 Node zlib 写标准 zip（存储 + deflate），不引第三方库
 * 产物目录每次弹窗让你填，默认 = 上次用过的目录，没有就用 下载/files-diy-export。 */
function nodeRequire(name) {
    try {
        const req = (typeof require === "function" && require) ||
            (typeof window !== "undefined" && window.require) || null;
        return req ? req(name) : null;
    } catch (e) { return null; }
}

function sanitizeFileName(name) {
    const s = String(name == null ? "" : name).replace(/[\\/:*?"<>|]/g, "_").replace(/\s+/g, " ").trim();
    return s.replace(/^\.+|\.+$/g, "") || "untitled";
}

function defaultExportDir(settings) {
    const s = settings || {};
    const saved = typeof s.exportDir === "string" ? s.exportDir.trim() : "";
    if (saved) return saved.replace(/\\/g, "/").replace(/\/+$/, "");
    const path = nodeRequire("path"), os = nodeRequire("os"), fs = nodeRequire("fs");
    if (!path || !os) return "";
    let home = "";
    try { home = os.homedir(); } catch (e) { home = ""; }
    if (!home) return "";
    const cands = [path.join(home, "Downloads"), path.join(home, "Desktop"), home];
    let base = home;
    for (const c of cands) {
        try { if (fs && fs.existsSync(c)) { base = c; break; } } catch (e) { }
    }
    return path.join(base, "files-diy-export").replace(/\\/g, "/");
}

function resolveExportDir(input, vaultBase, settings) {
    const path = nodeRequire("path"), os = nodeRequire("os");
    let dir = String(input == null ? "" : input).trim();
    if (!dir) dir = defaultExportDir(settings);
    if (!path) return dir.replace(/\\/g, "/");
    if (dir === "~" || dir.indexOf("~/") === 0 || dir.indexOf("~\\") === 0) {
        try { dir = path.join(os.homedir(), dir.slice(1)); } catch (e) { }
    }
    if (!path.isAbsolute(dir)) {
        const base = String(vaultBase || "").trim();
        dir = base ? path.join(base, dir) : path.resolve(dir);
    }
    return path.normalize(dir).replace(/[\\/]+$/, "").replace(/\\/g, "/");
}

/* 导出范围 -> 文章条目（只含索引里的 .md 笔记） */
function collectExportArticles(index, target) {
    const t = target || {};
    const items = (index && index.items) || [];
    if (t.kind === "note") {
        const rel = String(t.rel || "").replace(/\\/g, "/");
        const hit = items.find((it) => it.rel === rel) || t.item || null;
        return hit ? [hit] : [];
    }
    if (t.kind === "folder") {
        const rel = String(t.rel || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        if (!rel) return items.slice();
        return items.filter((it) => it.rel === rel || it.rel.indexOf(rel + "/") === 0);
    }
    return [];
}

/* 极简 markdown -> HTML（Obsidian 渲染器不可用时的兜底；测试也用它保证确定性） */
function markdownLiteToHtml(md) {
    const src = String(md == null ? "" : md).replace(/\r\n?/g, "\n");
    const lines = src.split("\n");
    const inline = (s) => escapeHtml(s)
        .replace(/`([^`]+)`/g, "<code>$1</code>")
        .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
        .replace(/\*([^*]+)\*/g, "<em>$1</em>")
        .replace(/!\[([^\]]*)\]\(([^)]+)\)/g, '<img alt="$1" src="$2">')
        .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '<a href="$2">$1</a>');
    const out = [];
    let inCode = false, code = [];
    let para = [];
    let list = null;
    const flushPara = () => {
        if (para.length) { out.push("<p>" + inline(para.join(" ")) + "</p>"); para = []; }
    };
    const closeList = () => {
        if (list) { out.push("</" + list + ">"); list = null; }
    };
    for (const raw of lines) {
        const line = raw.replace(/\s+$/, "");
        if (/^```/.test(line)) {
            if (inCode) {
                out.push("<pre><code>" + escapeHtml(code.join("\n")) + "</code></pre>");
                inCode = false; code = [];
            } else {
                flushPara(); closeList();
                inCode = true; code = [];
            }
            continue;
        }
        if (inCode) { code.push(raw); continue; }
        if (!line.trim()) { flushPara(); closeList(); continue; }
        const hm = /^(#{1,6})\s+(.*)$/.exec(line);
        if (hm) {
            flushPara(); closeList();
            const lv = Math.min(6, hm[1].length + 1);      // 导出时文章标题是 h1，正文标题降一级
            out.push("<h" + lv + ">" + inline(hm[2]) + "</h" + lv + ">");
            continue;
        }
        if (/^\s*([-*_])\1{2,}\s*$/.test(line)) { flushPara(); closeList(); out.push("<hr>"); continue; }
        const lm = /^\s*[-*+]\s+(.*)$/.exec(line);
        if (lm) {
            flushPara();
            if (list !== "ul") { closeList(); out.push("<ul>"); list = "ul"; }
            out.push("<li>" + inline(lm[1]) + "</li>");
            continue;
        }
        const om = /^\s*\d+\.\s+(.*)$/.exec(line);
        if (om) {
            flushPara();
            if (list !== "ol") { closeList(); out.push("<ol>"); list = "ol"; }
            out.push("<li>" + inline(om[1]) + "</li>");
            continue;
        }
        closeList();
        para.push(line.trim());
    }
    if (inCode) out.push("<pre><code>" + escapeHtml(code.join("\n")) + "</code></pre>");
    flushPara(); closeList();
    return out.join("\n");
}

function rewriteAssetUrls(html, vaultBase) {
    const base = String(vaultBase || "").replace(/\\/g, "/").replace(/\/+$/, "");
    const baseUrl = base ? "file:///" + encodeURI(base.replace(/^\/+/, "")) : "";
    return String(html || "").replace(/\b(src|href)="app:\/\/[^"\/]+\/([^"]*)"/g, (m, attr, p) => {
        let s = p;
        try { s = decodeURIComponent(p); } catch (e) { }
        s = s.replace(/\\/g, "/");
        if (/^[A-Za-z]:\//.test(s)) return attr + '="file:///' + encodeURI(s) + '"';
        if (s.charAt(0) === "/") return attr + '="file:///' + encodeURI(s.replace(/^\/+/, "")) + '"';
        if (baseUrl) return attr + '="' + baseUrl + "/" + encodeURI(s) + '"';
        return m;
    });
}

/* 多篇合成一份 HTML；每篇一个 <section class="doc">，打印时另起一页 */
function buildExportHtml(title, sections, opts) {
    const o = opts || {};
    const secs = Array.isArray(sections) ? sections : [];
    const body = secs.map((s) => {
        const t = escapeHtml(s.title || title || "");
        return '<section class="doc">' +
            (t ? '<h1 class="doc-title">' + t + '</h1>' : "") +
            (s.html || "") + "</section>";
    }).join("\n");
    const docTitle = escapeHtml(title || (secs[0] && secs[0].title) || "导出");
    const css = [
        "@page { size: A4; margin: 16mm 14mm; }",
        "* { box-sizing: border-box; }",
        "body { margin: 0; color: #1f2328; background: #fff; font-family: 'Microsoft YaHei', 'PingFang SC', 'Noto Sans CJK SC', 'SimSun', sans-serif; font-size: 14px; line-height: 1.75; }",
        ".doc + .doc { page-break-before: always; }",
        ".doc-title { font-size: 24px; line-height: 1.35; margin: 0 0 18px; padding-bottom: 8px; border-bottom: 2px solid #d0d7de; }",
        "h2 { font-size: 19px; margin: 22px 0 10px; } h3 { font-size: 16px; margin: 18px 0 8px; } h4,h5,h6 { font-size: 14px; margin: 14px 0 6px; }",
        "p { margin: 8px 0; } ul, ol { padding-left: 24px; margin: 8px 0; } li { margin: 3px 0; }",
        "a { color: #0969da; text-decoration: none; word-break: break-all; }",
        "code { font-family: Consolas, 'Cascadia Code', 'Courier New', monospace; font-size: 12.5px; background: #f3f4f6; padding: 1px 4px; border-radius: 3px; }",
        "pre { background: #f6f8fa; border: 1px solid #e5e7eb; border-radius: 4px; padding: 10px 12px; overflow: hidden; white-space: pre-wrap; word-break: break-word; page-break-inside: avoid; }",
        "pre code { background: transparent; padding: 0; font-size: 12px; line-height: 1.55; }",
        "blockquote { margin: 10px 0; padding: 4px 12px; border-left: 3px solid #d0d7de; color: #57606a; background: #fafbfc; }",
        "table { border-collapse: collapse; width: 100%; margin: 10px 0; font-size: 12.5px; } th, td { border: 1px solid #d0d7de; padding: 5px 8px; text-align: left; vertical-align: top; word-break: break-word; } th { background: #f3f4f6; }",
        "img { max-width: 100%; max-height: 220mm; height: auto; }",
        ".callout { border-left: 3px solid #0969da; background: #f0f7ff; padding: 6px 10px; margin: 10px 0; }",
        "hr { border: 0; border-top: 1px solid #d0d7de; margin: 16px 0; }",
    ].join("\n");
    return "<!DOCTYPE html>\n<html lang=\"zh-CN\"><head><meta charset=\"utf-8\">" +
        "<title>" + docTitle + "</title><style>\n" + css + "\n</style></head><body>\n" +
        body + "\n</body></html>\n";
}

/* ---- ZIP 写入器（纯 Node，无依赖）：UTF-8 文件名 + deflate（大文件才压） ---- */
let CRC_TABLE = null;
function crc32(buf) {
    if (!CRC_TABLE) {
        CRC_TABLE = new Int32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1);
            CRC_TABLE[n] = c;
        }
    }
    let crc = -1;
    for (let i = 0; i < buf.length; i++) crc = (crc >>> 8) ^ CRC_TABLE[(crc ^ buf[i]) & 0xFF];
    return (crc ^ -1) >>> 0;
}

function createZipBuffer(entries, date) {
    const zlib = nodeRequire("zlib");
    const list = Array.isArray(entries) ? entries : [];
    const d = date instanceof Date ? date : new Date();
    const dosTime = ((d.getHours() & 31) << 11) | ((d.getMinutes() & 63) << 5) | ((Math.floor(d.getSeconds() / 2)) & 31);
    const dosDate = (((Math.max(1980, d.getFullYear()) - 1980) & 127) << 9) | (((d.getMonth() + 1) & 15) << 5) | (d.getDate() & 31);
    const chunks = [];
    const central = [];
    let offset = 0;
    for (const e of list) {
        const name = String(e && e.name || "").replace(/\\/g, "/").replace(/^\/+/, "");
        if (!name) continue;
        const nameBuf = Buffer.from(name, "utf8");
        const data = Buffer.isBuffer(e.data) ? e.data : Buffer.from(String(e.data == null ? "" : e.data), "utf8");
        const crc = crc32(data);
        let comp = data, method = 0;
        if (zlib && data.length > 64) {
            try {
                const z = zlib.deflateRawSync(data, { level: 6 });
                if (z.length < data.length) { comp = z; method = 8; }
            } catch (err) { }
        }
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0);
        lh.writeUInt16LE(20, 4);
        lh.writeUInt16LE(0x0800, 6);              // UTF-8 文件名
        lh.writeUInt16LE(method, 8);
        lh.writeUInt16LE(dosTime, 10);
        lh.writeUInt16LE(dosDate, 12);
        lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(comp.length, 18);
        lh.writeUInt32LE(data.length, 22);
        lh.writeUInt16LE(nameBuf.length, 26);
        lh.writeUInt16LE(0, 28);
        chunks.push(lh, nameBuf, comp);

        const ch = Buffer.alloc(46);
        ch.writeUInt32LE(0x02014b50, 0);
        ch.writeUInt16LE(20, 4);
        ch.writeUInt16LE(20, 6);
        ch.writeUInt16LE(0x0800, 8);
        ch.writeUInt16LE(method, 10);
        ch.writeUInt16LE(dosTime, 12);
        ch.writeUInt16LE(dosDate, 14);
        ch.writeUInt32LE(crc, 16);
        ch.writeUInt32LE(comp.length, 20);
        ch.writeUInt32LE(data.length, 24);
        ch.writeUInt16LE(nameBuf.length, 28);
        ch.writeUInt16LE(0, 30);
        ch.writeUInt16LE(0, 32);
        ch.writeUInt16LE(0, 34);
        ch.writeUInt16LE(0, 36);
        ch.writeUInt32LE(0, 38);
        ch.writeUInt32LE(offset, 42);
        central.push(ch, nameBuf);
        offset += 30 + nameBuf.length + comp.length;
    }
    let cdSize = 0;
    for (const b of central) cdSize += b.length;
    const end = Buffer.alloc(22);
    end.writeUInt32LE(0x06054b50, 0);
    end.writeUInt16LE(0, 4);
    end.writeUInt16LE(0, 6);
    end.writeUInt16LE(list.length, 8);
    end.writeUInt16LE(list.length, 10);
    end.writeUInt32LE(cdSize, 12);
    end.writeUInt32LE(offset, 16);
    end.writeUInt16LE(0, 20);
    return Buffer.concat(chunks.concat(central, [end]));
}

/* 读磁盘目录 -> zip 条目。baseAbs 是文章目录 / 文件夹；条目名保留它作为顶层目录名 */
function collectZipEntries(fs, path, baseAbs) {
    const entries = [];
    const parent = path.dirname(baseAbs);
    const stat = fs.statSync(baseAbs);
    if (stat.isFile()) {
        entries.push({ name: path.basename(baseAbs), data: fs.readFileSync(baseAbs) });
        return entries;
    }
    const walk = (dir) => {
        let ents;
        try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
        ents.sort((a, b) => a.name.localeCompare(b.name));
        for (const e of ents) {
            if (e.name === ".git" || e.name === ".DS_Store" || e.name === "node_modules") continue;
            const abs = path.join(dir, e.name);
            if (e.isDirectory()) walk(abs);
            else if (e.isFile()) {
                entries.push({
                    name: path.relative(parent, abs).replace(/\\/g, "/"),
                    data: fs.readFileSync(abs),
                });
            }
        }
    };
    walk(baseAbs);
    return entries;
}

/* 找本机可用于 headless 打印 PDF 的浏览器（Edge / Chrome） */
function findPdfBrowser() {
    const fs = nodeRequire("fs"), path = nodeRequire("path");
    if (!fs || !path) return "";
    const env = process.env && process.env.FILES_DIY_PDF_BROWSER;
    if (env && fs.existsSync(env)) return env;
    const pf = process.env.ProgramFiles || "C:/Program Files";
    const pf86 = process.env["ProgramFiles(x86)"] || "C:/Program Files (x86)";
    const local = process.env.LOCALAPPDATA || "";
    const cands = [
        path.join(pf86, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(pf, "Microsoft", "Edge", "Application", "msedge.exe"),
        path.join(pf, "Google", "Chrome", "Application", "chrome.exe"),
        path.join(pf86, "Google", "Chrome", "Application", "chrome.exe"),
        local ? path.join(local, "Google", "Chrome", "Application", "chrome.exe") : "",
    ].filter(Boolean);
    for (const p of cands) {
        try { if (fs.existsSync(p)) return p; } catch (e) { }
    }
    return "";
}

function runPdfBrowser(browser, htmlPath, pdfPath) {
    return new Promise((resolve, reject) => {
        const cp = nodeRequire("child_process"), fs = nodeRequire("fs"),
            os = nodeRequire("os"), path = nodeRequire("path"), url = nodeRequire("url");
        if (!cp || !fs || !path || !url) return reject(new Error("当前环境缺少 Node 模块"));
        if (fs.existsSync(pdfPath)) { try { fs.unlinkSync(pdfPath); } catch (e) { } }
        const profile = path.join(os.tmpdir(), "files-diy-pdf-profile-" + Date.now() + "-" + Math.floor(Math.random() * 1e6));
        const args = [
            "--headless=new", "--disable-gpu", "--no-sandbox",
            "--no-pdf-header-footer", "--virtual-time-budget=5000",
            "--user-data-dir=" + profile,
            "--print-to-pdf=" + pdfPath,
            url.pathToFileURL(htmlPath).href,
        ];
        let done = false;
        const finish = (err) => {
            if (done) return;
            done = true;
            try { fs.rmSync(profile, { recursive: true, force: true }); } catch (e) { }
            if (err) reject(err);
            else resolve(pdfPath);
        };
        try {
            cp.execFile(browser, args, { windowsHide: true, timeout: 90000, maxBuffer: 8 * 1024 * 1024 }, (err, stdout, stderr) => {
                try {
                    if (fs.existsSync(pdfPath) && fs.statSync(pdfPath).size > 0) return finish(null);
                } catch (e) { }
                finish(new Error("浏览器没有产出 PDF：" + String(stderr || (err && err.message) || err || "").slice(0, 300)));
            });
        } catch (err) { finish(err); }
    });
}

/* ---------------- 面板主体（左侧栏视图 / 弹窗 共用） ----------------
 * 左侧栏版：常驻的干净目录树（无 files、无附件），顶部一个搜索框。
 * 弹窗版：宽面板，搜索优先（结果带目录/标签等更多信息）。
 * 两者共用 FinderPanel，只是 compact 标志与宿主不同。 */

const VIEW_TYPE = "xyblue135-files-diy-view";
/* 左侧栏第二个标签页：AI · RAG（4.9.0）—— 检索条 + 结果区，独立于整理页的目录树 */
const RAG_VIEW_TYPE = "xyblue135-files-diy-ai";

/* 层级缩进：每层 14px，第一层左边留 6px。
 * 缩进不再写进 padding-left，而是由行首一根固定宽度的「竖线栏」(.qf-rails) 撑出来 ——
 * 栏里按 14px 铺一张竖线网格，正好落在每层折叠箭头的中线上。
 * 于是一支展开的分支从上往下能连出一根贯穿的竖线，谁套着谁一眼看得出来。 */
const INDENT_STEP = 14;
const INDENT_BASE = 6;

/* 打开一篇笔记：拿 TFile 走 leaf.openFile，**不要**把 path 当链接文本喂给 openLinkText。
 * openLinkText 会把 `#` 当标题锚点（path#heading）—— 文件名里带 `#` 时（例：`…变成 #Uxxxx 的原因与解决方法.md`）
 * `#` 前面那截并不存在，Obsidian 就把这条未解析的链接当作「新建笔记」，
 * 每点一次就在同目录生出一个空 md（`变成.md`、`变成 1.md`、`变成 2.md` …）。
 * openFile 直接吃文件对象，路径原样使用、不经过链接语法解析。
 * 返回 true = 已交给 leaf.openFile；false = 调用方回退到旧的 openLinkText。 */
function openNoteFile(app, item, mode) {
    const ws = app && app.workspace;
    if (!ws || !item) return false;
    let file = item.file || null;
    if (!file && app.vault && typeof app.vault.getAbstractFileByPath === "function") {
        file = app.vault.getAbstractFileByPath(item.path);
    }
    if (!file) return false;
    let leaf = null;
    try {
        leaf = typeof ws.getLeaf === "function" ? ws.getLeaf(mode || false) : null;
    } catch (e) { leaf = null; }
    if (!leaf || typeof leaf.openFile !== "function") return false;
    try {
        Promise.resolve(leaf.openFile(file, { active: true })).catch(() => { });
        return true;
    } catch (e) {
        return false;
    }
}

/* 新建完笔记后，把主编辑区切到这篇（2026-12-27）。
 * 以前用 workspace.getLeaf("tab")：面板在左侧栏、焦点还在侧栏时，'tab' 会把新标签开进
 * 侧栏所在的那一组，主编辑区一动不动 —— 体感就是「建完了但没跳过去，还得自己去翻」。
 * 这里显式只认主编辑区（workspace.rootSplit）的叶子：
 *   ① 当前激活的叶子就是主区的 Markdown 编辑器 → 直接复用（等同于点开一篇笔记替换当前标签）
 *   ② 否则取主区里最近的 Markdown 叶子（未钉住的）
 *   ③ 主区一个都没有 → getLeaf(true) 在主区新开一个标签页
 * 打开后再 revealLeaf / setActiveLeaf，确保编辑区立刻跳到眼前并拿到焦点。 */
function openNoteInMainArea(app, file) {
    const ws = app && app.workspace;
    if (!ws || !file) return false;
    const mainRoot = ws.rootSplit || null;
    const inMain = (lf) => {
        if (!lf) return false;
        try {
            return !mainRoot || typeof lf.getRoot !== "function" || lf.getRoot() === mainRoot;
        } catch (e) { return true; }
    };
    const viewType = (lf) => {
        try {
            return (lf && lf.view && typeof lf.view.getViewType === "function") ? lf.view.getViewType() : "";
        } catch (e) { return ""; }
    };
    let leaf = null;
    /* ① 当前激活的叶子（只认主区的 markdown 视图） */
    try {
        const act = ws.activeLeaf || (typeof ws.getActiveLeaf === "function" ? ws.getActiveLeaf() : null);
        if (act && typeof act.openFile === "function" && inMain(act) && viewType(act) === "markdown") leaf = act;
    } catch (e) { }
    /* ② 主区里最近的 markdown 叶子（左侧栏的 markdown 也不算） */
    if (!leaf && typeof ws.getLeavesOfType === "function") {
        try {
            const mds = (ws.getLeavesOfType("markdown") || []).filter((lf) =>
                lf && typeof lf.openFile === "function" && !lf.pinned && inMain(lf));
            if (mds.length) {
                const recent = (mainRoot && typeof ws.getMostRecentLeaf === "function")
                    ? ws.getMostRecentLeaf(mainRoot) : null;
                leaf = (recent && mds.indexOf(recent) >= 0) ? recent : mds[mds.length - 1];
            }
        } catch (e) { }
    }
    /* ③ 主区新开标签页 */
    if (!leaf) {
        try {
            if (typeof ws.getLeaf === "function") {
                leaf = ws.getLeaf(true);
                if (leaf && !inMain(leaf)) {
                    const alt = ws.getLeaf("tab");
                    if (alt && inMain(alt)) leaf = alt;
                }
            }
        } catch (e) { leaf = null; }
    }
    if (!leaf || typeof leaf.openFile !== "function") return false;
    try {
        Promise.resolve(leaf.openFile(file, { active: true })).catch(() => { });
        if (typeof ws.revealLeaf === "function") {
            try { Promise.resolve(ws.revealLeaf(leaf)).catch(() => { }); } catch (e) { }
        }
        if (typeof ws.setActiveLeaf === "function") {
            try { ws.setActiveLeaf(leaf, { focus: true }); } catch (e) { }
        }
        return true;
    } catch (e) {
        return false;
    }
}

class FinderPanel {
    constructor(host) {
        this.app = host.app;
        this.plugin = host.plugin;
        this.containerEl = host.containerEl;
        this.compact = !!host.compact;
        this.mode = "tree";
        this.active = 0;
        this.rows = [];
        this.chips = [];
        this.filterUnlocked = false;      // 筛选行：默认锁定（灰 + 锁子）；面板内临时状态，不落盘
        this.tailRows = [];               // 目录组的收口行（不在 rows 里，键盘选不到）
        this.expanded = null;
        this.filter = null;              // 当前筛选（null = 没筛，整棵树）
        this.destroyed = false;
        this._saveTimer = 0;
        this.newbarFolder = null;         // 新建条当前的目标目录（右键点的那个）
        this.onEscape = null;
    }

    get index() { return this.plugin.index; }
    get settings() { return this.plugin.settings; }

    /* ---------- 骨架 ---------- */

    mount() {
        const root = this.containerEl;
        root.empty();
        root.addClass("qf-panel");
        if (this.compact) root.addClass("is-compact");


        const head = root.createDiv({ cls: "qf-head" });
        this.input = head.createEl("input", {
            type: "text",
            cls: "qf-input",
            attr: {
                placeholder: this.compact
                    ? "搜索文章标题（平铺，不带目录层级）"
                    : "搜索文章标题 / 拼音首字母（平铺显示，不带所在目录层级）",
                spellcheck: "false",
                autocomplete: "off",
            },
        });
        this.input.addEventListener("input", () => this.onInput());
        this.input.addEventListener("keydown", (e) => this.onKey(e));

        /* 角落入口：切到左侧栏的 AI · RAG 标签页（整理页不放检索条，保持干净） */
        this.aiOpenBtn = head.createEl("button", {
            cls: "qf-icon-btn qf-head-ai",
            attr: { "aria-label": "打开 AI · RAG 面板", title: "打开 AI · RAG 面板（左侧栏另一个标签页：本地 RAG 检索 + 本地模型问答）" },
        });
        try { obsidian_1.setIcon(this.aiOpenBtn, "sparkles"); } catch (e) { this.aiOpenBtn.setText("AI"); }
        this.aiOpenBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.openAiPanel();
        });

        /* 第二行：筛选条件（一键只看一项）。
         * 这一行平时是「上锁 + 灰掉」的：单点筛选很容易误触、又把树剪得只剩几条，
         * 所以得先点锁子解锁。解锁状态只是面板内的临时状态，不写进 settings。
         * 重要：只有「文章结构判断 / 文章内容判断」这两组条件被锁；
         * 下面的「最近打开 / 最近完成」是使用记录入口，不是筛选条件，常驻可用。 */
        const filterRow = root.createDiv({ cls: "qf-filterrow" });
        this.filterRowEl = filterRow;
        this.lockBtn = filterRow.createEl("button", {
            cls: "qf-lock-btn",
            attr: { "aria-label": "筛选区已锁定，点击解锁", title: "筛选区已锁定：平时不碰它，点这里解锁筛选条件" },
        });
        try { obsidian_1.setIcon(this.lockBtn, "lock"); } catch (e) { this.lockBtn.setText("锁"); }
        this.lockBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.filterUnlocked = !this.filterUnlocked;
            this.applyFilterLock();
        });
        this.filterUnlocked = false;

        /* 常用命令：按「结构 / 内容」分两组，每组一行小标题（真正的分组在 renderPresets 里建） */
        this.presetsEl = filterRow.createDiv({ cls: "qf-presets" });

        /* 树工具按钮（全部展开 / 全部折叠）：压在筛选行最右边，不跟着锁子一起锁 */
        const tools = (this.toolsEl = filterRow.createDiv({ cls: "qf-tools" }));
        this.iconBtn(tools, "chevrons-down", "全部展开", () => this.expandAll(true));
        this.iconBtn(tools, "chevrons-up", "全部折叠", () => this.expandAll(false));

        /* 第三组只有「最近打开 / 最近完成」。它不是体检条件，而是「我这几天在翻什么」，
         * 单独一行放在筛选行下面，不吃锁子的锁定态。 */
        this.recentEl = root.createDiv({ cls: "qf-presets qf-presets-recent" });
        this.renderPresets();
        this.applyFilterLock();

        /* 新建笔记条：平时收起，点 + 才展开（面板窄，不能常驻一个空输入框） */
        this.newbarEl = root.createDiv({ cls: "qf-newbar is-hidden" });
        this.buildNewBar();

        /* 筛选状态条：正在筛的时候才出现，告诉用户命中多少、可一键清空。
         * 不写这个的话，筛选后目录树少了半边，很容易以为文件被删了。 */
        this.hitbarEl = root.createDiv({ cls: "qf-hitbar is-hidden" });

        this.body = root.createDiv({ cls: "qf-body" });
        /* 空白区域右键：只有「让 AI 建议目录」成立 —— 新建笔记得落在某个目录里，
         * 删除目录 / 复制文章都要指向具体节点。其余项照样列出来但置灰，
         * 菜单结构与右键目录时一致，免得以为「这里少了几个功能」。 */
        this.body.addEventListener("contextmenu", (e) => {
            const t = e && e.target;
            if (t && typeof t.closest === "function" && t.closest(".qf-row, .qf-tail")) return;
            this.blankMenu(e);
        });

        this.render();

        // 拼音表异步就绪后重绘一次（首帧可能还没加载完，搜索高亮会缺）
        Promise.resolve(ensurePinyin(this.app, this.plugin.manifest.dir)).then(() => {
            if (!this.destroyed && String((this.input && this.input.value) || "").trim()) this.render();
        });
    }

    destroy() {
        this.destroyed = true;
        this.rows = [];
        this.tailRows = [];
        this.expanded = null;
        if (this._saveTimer) window.clearTimeout(this._saveTimer);
    }

    focus() {
        if (this.input && this.input.focus) this.input.focus();
    }

    /* 角落 ✨ 按钮：切到左侧栏的 AI · RAG 标签页 */
    openAiPanel() {
        if (this.plugin && typeof this.plugin.activateAiView === "function") {
            return Promise.resolve(this.plugin.activateAiView(true)).catch((e) => { console.warn("[files-diy] 打开 AI 面板失败", e); return null; });
        }
        return null;
    }

    iconBtn(parent, icon, title, handler) {
        const btn = parent.createEl("button", { cls: "qf-icon-btn" });
        btn.title = title;
        try { btn.setAttribute("aria-label", title); } catch (e) { }
        try { obsidian_1.setIcon(btn, icon); } catch (e) { btn.setText("·"); }
        btn.addEventListener("click", (e) => { e.preventDefault(); handler(); });
        return btn;
    }

    /* 筛选行锁定态：锁子锁着时整行压灰 + pointer-events 交给 CSS，按钮再补一次 disabled 兜底
     *（键盘 Tab 也点不动）。解锁后锁子换成打开样式、整行恢复可点。 */
    applyFilterLock() {
        const locked = !this.filterUnlocked;
        if (this.filterRowEl) {
            this.filterRowEl.toggleClass("is-locked", locked);
            this.filterRowEl.toggleClass("is-unlocked", !locked);
        }
        if (this.lockBtn) {
            this.lockBtn.toggleClass("is-locked", locked);
            this.lockBtn.toggleClass("is-unlocked", !locked);
            const label = locked ? "筛选区已锁定，点击解锁" : "筛选区已解锁，点击上锁";
            try { this.lockBtn.setAttribute("aria-label", label); } catch (e) { }
            this.lockBtn.title = locked
                ? "筛选区已锁定：平时不碰它，点这里解锁筛选条件"
                : "筛选区已解锁：点这里上锁（收起条件行）";
            try { obsidian_1.setIcon(this.lockBtn, locked ? "lock" : "unlock"); } catch (e) { }
        }
        /* 锁定态用 CSS 的 pointer-events: none 挡鼠标；键盘 Tab 再用 tabindex=-1 挡一下
         *（不发 disabled 属性：免得太真机里 disabled+hover 样式互相打架）。
         * 只处理真正被锁的筛选条件（文章结构 / 文章内容两组）；最近打开 / 最近完成不锁。 */
        for (const c of this.chips || []) {
            if (!c.el || c.lockable === false) continue;
            try { c.el.setAttr ? c.el.setAttr("tabindex", locked ? "-1" : "0") : c.el.setAttribute("tabindex", locked ? "-1" : "0"); } catch (e) { }
        }
    }

    /* 点筛选按钮 / 最近记录时的门禁：没解锁就只抖一下锁子，不真的改条件。
     * 解锁后照旧走 applyPreset。 */
    guardFilterClick(token) {
        if (this.filterUnlocked) return this.applyPreset(token);
        if (this.lockBtn) {
            this.lockBtn.addClass("is-shake");
            if (typeof window !== "undefined" && window.setTimeout) {
                window.setTimeout(() => { if (this.lockBtn) this.lockBtn.removeClass("is-shake"); }, 300);
            }
        }
        return null;
    }

    /* ---------- 新建笔记 ---------- */

    /* 新建位置：选中的笔记 -> 它所在目录；选中的目录 -> 该目录；没选中 -> 搜索范围根。
     * 返回的是「容器目录」，真实路径还会再加一层同名目录（见 newNotePath）。 */
    newNoteFolder() {
        const row = this.rows[this.active];
        if (row && row.kind === "folder") return row.node.relPath || "";
        if (row && row.kind === "note") return row.node.item.dirRel || "";        /* 什么都没选：落在第一个白名单目录下（绝不要落到库根，自治系统之外） */
        return this.index.roots[0] || "";
    }

    buildNewBar() {
        const bar = this.newbarEl;
        if (!bar) return;
        bar.empty();
        this.newbarDir = bar.createSpan({ cls: "qf-newbar-dir" });
        this.newbarInput = bar.createEl("input", {
            type: "text",
            cls: "qf-newbar-input",
            attr: { placeholder: "新笔记名，Enter 创建", spellcheck: "false", autocomplete: "off" },
        });
        /* 这条输入条服务两种模式（笔记 / 文件夹），提示语和按钮文案由 openBar 改；
         * 这里只留一个尾巴说明，平时是空的。 */
        this.newbarTipEl = bar.createSpan({ cls: "qf-newbar-tip" });
        /* 这个输入框在面板内部：keydown 不能冒泡给面板的 onKey，否则 ↑↓ 会去移动树 */
        this.newbarInput.addEventListener("keydown", (e) => {
            e.stopPropagation();
            if (e.key === "Enter") { e.preventDefault(); this.commitNewNote(); }
            else if (e.key === "Escape") { e.preventDefault(); this.closeNewBar(); this.focus(); }
        });
        const ok = bar.createEl("button", { cls: "qf-newbar-ok", text: "创建" });
        this.newbarOkBtn = ok;
        ok.title = "Enter";
        ok.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); this.commitNewNote(); });
        const cancel = bar.createEl("button", { cls: "qf-newbar-cancel", text: "×" });
        cancel.title = "取消（Esc）";
        cancel.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); this.closeNewBar(); this.focus(); });
    }

    /* 右键第三项：生成「结构 + 提示词」，交给库外的网页版 AI 判断该放哪。
     * 刻意**不**预填当前光标所在的目录 —— 这个入口就是为了绕开「先归类再写」，
     * 目录要让 AI 从整棵结构里挑，不能被我点的位置带偏。 */
    openAiSuggest() {
        const modal = new AiSuggestModal(this.app, this);
        this.lastAiModal = modal;
        modal.open();
        return modal;
    }

    openNewBar(folder) {
        this.openBar("note", folder);
    }

    /* 「新建文件夹」和「新建笔记」共用一条输入条：同一个位置、同一个 Enter 提交，
     * 只换提示语和提交动作 —— 两者只差「建目录」还是「建 名字/名字.md」。 */
    openFolderBar(folder) {
        this.openBar("folder", folder);
    }

    openBar(kind, folder) {
        if (!this.newbarEl) return;
        this.newbarKind = kind === "folder" ? "folder" : "note";
        const f = folder == null ? this.newNoteFolder() : folder;
        /* 记住这次的目标目录：右键 A 目录后，键盘选中可能还停在 B，
         * 提交时若重新按「当前选中」推断，就会建到 B 去。 */
        this.newbarFolder = f;
        /* 显示时剥掉白名单前缀：面板太窄，`00-files-diy-…/0_代码` 会把输入框挤没，
         * 只留「相对白名单根」的那一段（多层用 " / " 连起来）。真实路径仍在 title 里。 */
        const stripRoot = (p) => {
            const rootName = String(this.index.roots[0] || "库根").split("/").filter(Boolean).pop() || "库根";
            const pre = this.index.roots.find((r) => p === r || p.indexOf(r + "/") === 0);
            if (!pre) return p || rootName;
            const rest = p === pre ? "" : p.slice(pre.length + 1);
            return rest ? rest.split("/").join(" / ") : rootName;
        };
        this.newbarEl.removeClass("is-hidden");
        this.newbarDir.setText(stripRoot(f) + " /");
        this.newbarEl.addClass(this.newbarKind === "folder" ? "is-folder" : "is-note");
        this.newbarEl.removeClass(this.newbarKind === "folder" ? "is-note" : "is-folder");
        if (this.newbarInput) {
            this.newbarInput.placeholder = this.newbarKind === "folder"
                ? "新文件夹名，Enter 创建" : "新笔记名，Enter 创建";
            this.newbarInput.value = "";
        }
        if (this.newbarOkBtn) this.newbarOkBtn.setText(this.newbarKind === "folder" ? "建文件夹" : "创建");
        if (this.newbarTipEl) this.newbarTipEl.setText(this.newbarKind === "folder" ? "只建目录，不建笔记" : "");
        this.newbarDir.title = this.newbarKind === "folder"
            ? "将创建目录：" + (f ? f + "/" : "") + "文件夹名"
            : "将创建：" + newNotePath(f, "笔记名");
        if (this.newbarInput && this.newbarInput.focus) this.newbarInput.focus();
    }

    closeNewBar() {
        this.newbarFolder = null;
        this.newbarKind = "note";
        if (!this.newbarEl) return;
        this.newbarEl.addClass("is-hidden");
        if (this.newbarInput) this.newbarInput.value = "";
    }

    async ensureFolder(path) {
        const vault = this.app.vault;
        const parts = String(path || "").split("/").map((s) => s.trim()).filter(Boolean);
        let cur = "";
        for (const p of parts) {
            cur = cur ? cur + "/" + p : p;
            if (vault.getAbstractFileByPath(cur)) continue;
            try {
                await vault.createFolder(cur);
            } catch (e) {
                /* 并发下可能已经被建好了；只有「确实还不在」才算失败 ——
                 * 以前这里无条件吞异常，目录名非法时会在后面 vault.create 处
                 * 报一句看不懂的「File already exists / 找不到父目录」。 */
                if (!vault.getAbstractFileByPath(cur)) {
                    throw new Error("建不了目录「" + cur + "」：" + (e && e.message ? e.message : e));
                }
            }
        }
    }

    /* 真正落盘：目录不存在就逐层建，然后写空正文（或导入的正文）+ files/ + files/metadata.json。
     * content 省略 = 新建（正文留空）；meta 省略 = 14 键模板。 */
    async createNoteAt(folder, rawName, content, meta) {
        const name = sanitizeNoteName(rawName);
        if (!name) throw new Error("笔记名是空的");
        const vault = this.app.vault;
        const base = String(folder || "").split("/").map((s) => s.trim()).filter(Boolean).join("/");
        let path = newNotePath(base, name);
        let i = 2;
        while (vault.getAbstractFileByPath(path)) path = newNotePath(base, name + " " + i++);
        const dir = path.slice(0, path.lastIndexOf("/"));
        if (dir) await this.ensureFolder(dir);
        /* 每篇自带 `files/`：同名目录下必有一个，空着也建（附件 + metadata.json 都放这里）。
         * 配合 Obsidian 原生附件目录 ./files，粘贴时就地落位，不依赖任何附件插件。 */
        await this.ensureFolder(dir ? dir + "/files" : "files");
        const file = await vault.create(path, content || newNoteContent(name, new Date()));
        /* 元数据不再写进 md：落在 files/metadata.json。先记进内存表，
         * 面板下一次重绘立刻就能看到状态 / 时效，不用等异步重读。 */
        const metadata = meta && typeof meta === "object" ? meta : newNoteMetadata(new Date());
        if (!this.metaStore) this.metaStore = new Map();
        this.metaStore.set(path, metadata);
        try {
            await writeMetadataFile(vault, path, metadata);
        } catch (e) {
            console.warn("[files-diy] 写 metadata.json 失败", path, e);
            new obsidian_1.Notice("元数据写入失败：" + (e && e.message ? e.message : e));
        }
        this.index.markDirty();
        this.render();
        new obsidian_1.Notice("已创建 " + path);
        /* 建完直接跳到主编辑区里的这篇新笔记 */
        try { if (file) openNoteInMainArea(this.app, file); } catch (e) { }
        return path;
    }

    /* 创建：路径 = 分类/笔记名/笔记名.md，内容只写 5 个工作流键（AI_* 交给 metadata-ai）。
     * 重名不覆盖，自动加「 2」「 3」。 */
    async commitNewNote() {
        /* 新建条有两种模式：笔记（默认）/ 文件夹。同一条输入条，只换落盘动作，
         * 但提交时必须看「打开时是哪一种」，不能按当前别处状态猜。 */
        if (this.newbarKind === "folder") return this.commitNewFolder();
        const name = sanitizeNoteName(this.newbarInput && this.newbarInput.value);
        if (!name) { new obsidian_1.Notice("先写个笔记名"); return; }
        /* 优先用打开新建条时记下的目录（右键点的那个），没有再按当前选中推断 */
        const folder = this.newbarFolder == null ? this.newNoteFolder() : this.newbarFolder;
        try {
            await this.createNoteAt(folder, name);
            this.closeNewBar();
        } catch (e) {
            new obsidian_1.Notice("创建失败：" + (e && e.message ? e.message : e));
        }
    }

    /* 只建一个空目录（就字面意思：不写任何 md、不建 files）。建完立刻
     * markDirty + 重绘：空目录现在也会出现在树上（行尾标「空」），落盘后一眼就能看见。 */
    async commitNewFolder() {
        const raw = String((this.newbarInput && this.newbarInput.value) || "");
        const name = cleanDirSeg(raw);
        if (!name) { new obsidian_1.Notice("先写个文件夹名"); return; }
        if (name !== raw.trim()) new obsidian_1.Notice("名字里的非法字符已去掉：" + name);
        const parent = String(this.newbarFolder == null ? this.newNoteFolder() : this.newbarFolder || "")
            .split("/").map((s) => s.trim()).filter(Boolean).join("/");
        const path = (parent ? parent + "/" : "") + name;
        const vault = this.app.vault;
        try {
            /* 已存在：建到「名字 2」去，别覆盖、也别报一句看不懂的失败 */
            let target = path;
            let i = 2;
            while (vault.getAbstractFileByPath(target)) target = path + " " + i++;
            await this.ensureFolder(target);
            this.index.markDirty();
            this.render();
            new obsidian_1.Notice("已创建文件夹 " + target);
            this.closeNewBar();
            return target;
        } catch (e) {
            new obsidian_1.Notice("创建失败：" + (e && e.message ? e.message : e));
        }
    }

    /* ---------- 常用命令条 ---------- */

    renderPresets() {
        const box = this.presetsEl;
        if (!box) return;
        box.empty();
        this.chips = [];
        for (const g of PRESET_GROUPS) {
            const group = box.createDiv({ cls: "qf-preset-group" });
            group.createDiv({ cls: "qf-preset-head", text: g.label });
            const row = group.createDiv({ cls: "qf-preset-row" });
            for (const p of g.items) {
            const label = p.token === "@复检" ? recheckLabel(this.settings.recheckDays) : p.label;
            const chip = this.addChip(row, label, p.token, p.hint);
            if (p.token === "@复检") {
                this.recheckChip = chip;
                chip.title = label + "\n" + p.hint + "\n点击筛选 · 双击改天数（当前 " + (Number(this.settings.recheckDays) || 100) + " 天）";
                chip.addEventListener("dblclick", (e) => {
                    if (e && e.preventDefault) e.preventDefault();
                    this.editRecheckDays();
                });
            }
        }
        }

        /* 第三组：最近打开 + 最近完成，并排两个按钮。文案带条数，一眼知道有多少。 */
        if (this.recentEl) {
            this.recentEl.empty();
            this.recentChip = this.addChip(
                this.recentEl,
                this.recentLabel(),
                "@最近",
                "在面板里最近点开过的笔记，最多 " + RECENT_MAX + " 篇，按打开时间倒序（第一行最新）\n"
                + "平铺显示，不显示所在目录层级\n"
                + "只是本地使用记录（data.json），不写进笔记、不改 metadata.json"
            );
            this.recentDoneChip = this.addChip(
                this.recentEl,
                this.recentDoneLabel(),
                "@最近完成",
                "status 为 完成 的文章，按创建时间倒序取最近 " + RECENT_MAX + " 篇（第一行最新）\n"
                + "平铺显示，不显示所在目录层级"
            );
        }
        this.syncPresets();
        this.applyFilterLock();
    }

    /* 双击「复检 N 天未审查」按钮：弹窗改 N，保存到 settings.recheckDays 并立刻刷新面板 */
    editRecheckDays() {
        const modal = new RecheckDaysModal(this.app, this.plugin, () => {
            if (this.destroyed) return;
            this.renderPresets();
            this.onInput();
        });
        modal.open();
        return modal;
    }

    /* 「最近打开 12」；还没点过任何一篇时不带数字 */
    recentLabel() {
        const list = this.plugin.settings.recentNotes;
        const n = Array.isArray(list) ? list.length : 0;
        return n ? "最近打开 " + n : "最近打开";
    }

    /* 「最近完成 N」：done 的总数（超 40 就显示 40，和筛选出来的篇数一致） */
    recentDoneLabel() {
        const items = this.index.ensure().items || [];
        let n = 0;
        for (const it of items) if (it.status === "完成") n += 1;
        if (n > RECENT_MAX) n = RECENT_MAX;
        return n ? "最近完成 " + n : "最近完成";
    }

    addChip(box, label, token, hint) {
        const btn = box.createEl("button", { cls: "qf-chip", text: label });
        btn.dataset.token = token;
        btn.title = token + "\n" + hint + "\n（再点一次取消）";
        /* 最近打开 / 最近完成 不算筛选条件：不受锁子约束，一直可点 */
        const lockable = box !== this.recentEl;
        btn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            if (lockable) this.guardFilterClick(token);
            else this.applyPreset(token);
        });
        this.chips.push({ el: btn, token, lockable });
        return btn;
    }

    /* 点开一篇后只改按钮的字，不整条重绘 —— 点完紧接着就要在编辑器里干活 */
    updateRecentChip() {
        const paint = (el, s) => {
            if (!el) return;
            if (el.textContent === s) return;          // 没变就不碰 DOM
            if (typeof el.setText === "function") el.setText(s);
            else el.textContent = s;
        };
        paint(this.recentChip, this.recentLabel());
        paint(this.recentDoneChip, this.recentDoneLabel());
    }

    /* 输入框里已经有这个条件 -> 按钮点亮 */
    syncPresets() {
        const toks = String((this.input && this.input.value) || "").trim().split(/\s+/).filter(Boolean);
        for (const c of this.chips || []) c.el.toggleClass("is-on", toks.indexOf(c.token) >= 0);
        /* 记录条数可能在别处变过（另一个面板、或者笔记被删），顺手对齐一下 */
        this.updateRecentChip();
    }

    /* 点按钮 = 改输入框里的条件，和手打完全等价（不另开一套过滤逻辑）。
     * 但按钮是「一次只看一项」：点「缺元」就把「未完成」换掉，而不是 AND 在一起
     * （两个条件 AND 出来常常是空集，看着像没反应）。想组合就自己手打 @ 串。
     * 手打的关键词、/分类、#标签 不动 —— 按钮只接管 @ 这一族。 */
    applyPreset(token) {
        if (!this.input) return;
        const cur = String(this.input.value || "").trim();
        let toks = cur ? cur.split(/\s+/).filter(Boolean) : [];
        const at = toks.indexOf(token);
        if (at >= 0) {
            toks.splice(at, 1);                       // 再点一次 = 取消
        } else {
            toks = toks.filter((t) => t.charAt(0) !== "@");   // 换条件，不叠加
            toks.push(token);
        }
        this.input.value = toks.join(" ");
        this.onInput();
        this.focus();
    }

    /* ---------- 渲染分派 ---------- */

    /* 整理页只有一种视图：目录树。条件不是「切到另一个页面去搜」，
     * 而是「在树上把不符合的枝叶剪掉」——上层的分类位置必须还在，
     * 否则就没法一眼看出「这批未完成集中在哪个目录」。
     * 本地 RAG 检索在左侧栏另一个标签页（AI · RAG，4.9.0），不挤在这里。 */
    render() {
        if (!this.input || this.destroyed) return;
        this.syncPresets();
        this.renderTree();
    }

    /* 文件增删改后刷新：当前行留在原位（新建/删除发生在别处时，别把视线甩走） */
    refresh() {
        const prev = this.rows[this.active] ? this.rows[this.active].node : null;
        const anchor = this.captureAnchor(prev);
        this.syncPresets();
        this.renderTree({ anchor });
    }

    onInput() {
        this.syncPresets();
        this.renderTree();
    }

    /* 触发一次孤儿附件扫描；扫完（成功或失败）重绘当前面板。
     * 同一段时间只挂一个后续，避免搜索框每敲一个字都重绘一遍。 */
    kickOrphanScan() {
        if (this._orphanKick) return;
        const plugin = this.plugin;
        if (!plugin || typeof plugin.scanOrphans !== "function") return;
        let p = null;
        try { p = plugin.scanOrphans(); } catch (e) { p = null; }
        if (!p || typeof p.then !== "function") return;
        this._orphanKick = p.then(() => {
            this._orphanKick = null;
            if (!this.destroyed) this.renderTree();
        }, () => {
            this._orphanKick = null;
            if (!this.destroyed) this.renderTree();
        });
    }

    /* ---------- 目录树 ---------- */

    isExpanded(relPath) {
        return this.expanded ? this.expanded.has(relPath) : false;
    }

    initExpanded(tree) {
        if (this.expanded) return;
        const saved = this.settings.expandedDirs;
        if (Array.isArray(saved)) {
            this.expanded = new Set(saved);
            return;
        }
        // 首次：按设置展开到第 N 层（默认只展开顶层分类，避免一次渲染上千行）
        const limit = Math.max(0, Number(this.settings.defaultExpandDepth) || 0);
        const set = new Set();
        const walk = (node, depth) => {
            for (const c of node.children) {
                if (c.type !== "folder") continue;
                if (depth < limit) set.add(c.relPath);
                walk(c, depth + 1);
            }
        };
        walk(tree, 0);
        this.expanded = set;
    }

    setExpanded(relPath, on) {
        if (!this.expanded) this.expanded = new Set();
        if (on) this.expanded.add(relPath);
        else this.expanded.delete(relPath);
        this.saveExpanded();
    }

    saveExpanded() {
        if (this._saveTimer) window.clearTimeout(this._saveTimer);
        this._saveTimer = window.setTimeout(() => {
            if (this.destroyed) return;
            this.settings.expandedDirs = Array.from(this.expanded || []);
            this.plugin.saveSettings();
        }, 400);
    }

    expandAll(open) {
        const keep = this.rows[this.active] ? this.rows[this.active].node : null;
        const anchor = this.captureAnchor(keep);
        if (this.filter) {
            /* 筛选态：只处理「命中的目录」，别把整棵树的展开状态一起改了。
             * 筛选默认全折叠，所以这里只有「全部展开」有意义。
             * 空目录筛选（@空目录）时 counts 是空的，只展开 counts 等于什么都没展开
             * —— 把 blankDirs 一起放进去，否则六个空壳一个都看不到。 */
            const openSet = new Set(this.filter.counts.keys());
            if (this.filter.blankDirs) for (const p of this.filter.blankDirs) openSet.add(p);
            this.filter.open = open ? openSet : new Set();
            this.renderTree({ anchor });
            return;
        }
        const tree = this.index.tree();
        if (!this.expanded) this.expanded = new Set();
        if (!open) {
            this.expanded.clear();
        } else {
            const walk = (node) => {
                for (const c of node.children) {
                    if (c.type !== "folder") continue;
                    this.expanded.add(c.relPath);
                    walk(c);
                }
            };
            walk(tree);
        }
        this.saveExpanded();
        this.renderTree({ anchor });
    }

    /* opts.anchor = { node, top }：重建后把这一行还原到它在可视区里的原位置，
     * 用来做「展开/折叠后视线不动」（见 captureAnchor / restoreAnchor）。 */
    renderTree(opts) {
        if (!this.body || this.destroyed) return;
        const anchor = (opts && opts.anchor) || null;
        const q = String((this.input && this.input.value) || "").trim();
        this.mode = q ? "filter" : "tree";
        const tree = this.index.tree();
        this.initExpanded(tree);

        /* 孤儿附件要读全库 md 才知道有没有人引用：没扫过就先起一次异步扫描，
         * 扫完再自动重绘（正在扫的时候先显示一句「扫描中」而不是「没有匹配」）。 */
        const wantOrphan = !!q && this.index.parseQuery(q).flags.some((f) => f.type === "orphan");
        if (wantOrphan && !(this.plugin && this.plugin.orphanCache)) this.kickOrphanScan();

        /* 展开集合由 buildFilter 自己按「条件是否变了」决定，这里不再额外记账 */
        this.filter = q ? this.buildFilter(q) : null;
        /* 最近打开：整棵树共用一份，别在 noteRow 里逐行 new Map（全展开 958 行） */
        this._recent = this.index.recentMap();

        this.body.empty();
        this.rows = [];
        this.tailRows = [];
        this.renderHitbar();

        if (wantOrphan && !(this.plugin && this.plugin.orphanCache)) {
            this.body.createDiv({ cls: "qf-empty", text: "正在扫描孤儿附件…" });
            return;
        }

        /* 一条都没命中才出这个空态。注意 @空目录 命中 0 篇笔记是正常的 ——
         * 它命中「目录」，所以要连 blanks 一起算，否则筛空目录反而显示「没有匹配」。 */
        if (this.filter && !this.filter.total && !(this.filter.blanks > 0)) {
            this.body.createDiv({
                cls: "qf-empty",
                text: "没有匹配。路径还在，但树下已经没有笔记符合这组条件。换个条件或清空试试。",
            });
            return;
        }

        this.active = 0;
        /* 平铺切换：最近打开 / 最近完成 / 普通搜索（标题、拼音）都只出 md 文章行，
         * 没有目录行、没有缩进、不显示所在层级；@ 条件筛选仍走「树上剪枝」。 */
        if (this.filter && (this.filter.flat || this.filter.flatSearch)) this.renderFlat(this.filter);
        else this.renderChildren(tree);
        if (!this.rows.length) {
            this.body.createDiv({
                cls: "qf-empty",
                text: "白名单目录里没有笔记。检查设置里的「白名单目录」：" + (this.index.roots.join(" / ") || "(未设置，接管全库)"),
            });
            return;
        }
        /* 有锚点：把这行重新设为当前行，并且**不滚**，滚回原位由 restoreAnchor 负责 */
        let anchored = false;
        if (anchor) {
            const i = this.rows.findIndex((r) => r.node === anchor.node);
            if (i >= 0) { this.active = i; anchored = true; }
        }
        if (this.active >= this.rows.length) this.active = this.rows.length - 1;
        if (this.active < 0) this.active = 0;
        this.paint(!anchored);
        if (anchored) this.restoreAnchor(anchor);
        /* 筛选条件变了 -> 把左侧栏拉到刚够显示最长标题的宽度（只放宽、不主动缩窄） */
        this.fitPanelForFilter(q);
    }

    /* 平铺清单：只出笔记行，没有目录行、没有缩进。顺序就是 filter.list 的次序
     * （search 已按打开时间 / created 倒序排好，最近打开、最近完成都如此）。 */
    renderFlat(f) {
        for (const r of f.list || []) {
            const item = r.item;
            const node = { type: "note", name: item.name, relPath: item.dirRel, item, parent: null, depth: 0 };
            this.rows.push({ kind: "note", node, el: this.noteRow(node, r.charPos), result: r });
        }
    }

    /* 按当前筛选结果里最长的名字估算面板宽度：每次条件变化只算一次。
     * 测不出来（无 headless 测量 / 弹窗面板）就跳过；只放宽到够用，绝不把用户拉宽的面板缩回去。 */
    fitPanelForFilter(q) {
        if (!q || !this.filter || !this.compact) return;
        if (this._fitQ === q) return;
        this._fitQ = q;
        try {
            let maxW = 0;
            const seen = new Set();
            /* 优先量「这次筛选命中的全量笔记名」（折叠态下 rows 里只有目录名），
             * 长标题往往藏在展开后才出现的笔记行里。 */
            const list = (this.filter.list && this.filter.list.length)
                ? this.filter.list.map((r) => r && r.item && r.item.name)
                : (this.rows || []).map((r) => r && r.node && (r.node.name || (r.node.item && r.node.item.name)));
            for (const text of list) {
                if (!text || seen.has(text)) continue;
                seen.add(text);
                const w = measureTextPx(text);
                if (w > maxW) maxW = w;
            }
            if (!(maxW > 0)) return;
            /* 行首：padding + 竖线栏 + 状态灯 + 时效文字 + 滚动条 留 ~110px */
            let need = Math.ceil(maxW + 110);
            const winW = (typeof window !== "undefined" && window.innerWidth) || 1400;
            const cap = Math.max(280, Math.min(680, Math.floor(winW * 0.42)));
            if (need > cap) need = cap;
            const ws = this.app && this.app.workspace;
            const split = ws && ws.leftSplit;
            let el = split && (split.containerEl || split.el);
            if ((!el || !el.style) && typeof document !== "undefined" && document && document.querySelector) {
                el = document.querySelector(".workspace-split.mod-left-split");
            }
            if (!el || !el.style) return;
            const rectW = el.getBoundingClientRect ? el.getBoundingClientRect().width : 0;
            const cur = rectW || parseFloat(el.style.width) || 0;
            if (need > cur + 4) el.style.width = need + "px";
        } catch (e) { /* 真库里量不到就退回手动拖，不影响渲染 */ }
    }

    /* ---------- 筛选：在树上剪枝，而不是把结果摊平成列表 ----------
     * 做法：先照旧用 search() 算出命中的笔记，只保留「命中的笔记 + 它们的祖先目录」，
     * 其余分支整段丢掉。这样目录层级还在，能看出「这批文章散在哪几个分类里」。
     * 顺带统计每个目录命中多少篇，用来在目录行显示「命中/总数」。 */
    buildFilter(q) {
        const items = this.index.search(q);
        const parsed = this.index.parseQuery(q);
        const matched = new Map();               // item.path -> 搜索结果（带 charPos）
        const counts = new Map();                // 目录 relPath -> 命中篇数
        for (const r of items) {
            matched.set(r.item.path, r);
            if (!r.item.dirRel) continue;
            const segs = r.item.dirRel.split("/");
            let acc = "";
            for (const s of segs) {
                acc = acc ? acc + "/" + s : s;
                counts.set(acc, (counts.get(acc) || 0) + 1);
            }
        }
        /* 空目录也要能筛出来（@空目录）—— 它没有笔记，剪枝规则天然会把它当「没货」剃掉，
         * 所以这里单独记一份命中目录，剪枝时给它们开口子。
         * 注意要连**祖先链**一起记：剪枝是一层一层往下过滤的，只记空壳自己
         * （如 `0_CICD/工具`）的话，父层 `0_CICD` 因为子树「没笔记」会先被剪掉，
         * 空壳根本没机会露出来 —— 表现就是「@空目录 只显示顶层那一两个」。 */
        const blankDirs = new Set();
        let blanks = 0;
        if (parsed.flags.some((f) => f.type === "blank")) {
            const walk = (node) => {
                for (const c of node.children || []) {
                    if (c.type !== "folder") continue;
                    if (!c.children.length) {
                        blankDirs.add(c.relPath);
                        blanks += 1;
                        /* 把这一路祖先都标成「有货」，让分支撑得住 */
                        let cur = c;
                        while (cur && cur.type === "folder" && cur.relPath) {
                            blankDirs.add(cur.relPath);
                            cur = cur.parent;
                        }
                    }
                    walk(c);
                }
            };
            walk(this.index.tree());
        }
        /* 默认全折叠：筛选只负责回答「哪些目录里有货」，展开哪一支由用户自己点。
         * 同一个条件下重绘（点目录、改开关）沿用上次的展开集合，否则点一下就被重置。 */
        let open;
        if (this.filter && this.filter.q === q) {
            open = new Set(this.filter.open);
        } else if (parsed.flags.some((f) => f.type === "recentopen")) {
            /* 「最近打开」最多 40 条，点它就是想看是哪几篇 —— 默认全展开，
             * 不然只看到一排目录和「12/72」，还得再点好几下。 */
            open = new Set(counts.keys());
        } else {
            open = new Set();
        }
        /* 筛「未完成」时顺带报一次全局进度：完成率 + 搁置多久。
         * 这是原「待完成工作台」里唯一没法在树上直接看出来的东西
         * （树上只告诉你「哪些目录里还有没写完的」）。 */
        let stats = null;
        if (parsed.states.indexOf("未完成") >= 0) {
            const staleDays = Number(this.settings.staleDays) || 90;
            const cut = Date.now() - staleDays * 86400000;
            let done = 0, stale = 0;
            for (const it of this.index.items) {
                if (it.status === "完成") done++;
                else if (it.status === "未完成" && it.created && it.created < cut) stale++;
            }
            const all = this.index.items.length;
            stats = { done, all, stale, staleDays, rate: all ? Math.round((done / all) * 1000) / 10 : 0 };
        }
        return {
            q, total: items.length, matched, counts, open, stats, blankDirs, blanks,
            /* 「最近打开 / 最近完成」是时间序清单：平铺，不上树、不显示所在的目录层级 */
            flat: parsed.flags.some((f) => f.type === "recentopen" || f.type === "recentdone"),
            /* 第一行的普通搜索（标题 / 拼音，没有 @ 条件）：也平铺，只显示 md 文章本身，
             * 不显示文章所在层级 —— 这是用户要的「搜索」体验，跟「筛选后在树上剪枝」分开。 */
            flatSearch: parsed.text.length > 0 && !parsed.flags.length && !parsed.states.length &&
                !parsed.vis.length && !parsed.dirs.length && !parsed.tags.length,
            list: items,
            sorter: SORTERS[parsed.sort] || null,
        };
    }

    /* 筛选态下目录是否展开：只有一个来源 —— 这次筛选里用户点开过哪些目录 */
    isOpen(node) {
        if (!this.filter) return this.isExpanded(node.relPath);
        return this.filter.open.has(node.relPath);
    }

    /* 空目录 = 一个节点都没有（连空子目录都没有）。
     * 「有子目录但都没笔记」不算空 —— 展开就看得见东西，别把还有货的分支删掉。 */
    isBlankDir(node) {
        return !!(node && node.type === "folder" && !node.children.length);
    }

    /* 筛选态下一共有几篇：笔记 + 空目录。顶栏的「命中 N / 总 M」两边口径必须一致，
     * 不然筛「@空目录」时会显示「命中 3 / 768 篇」，看着像个 bug。 */
    totalCount() {
        const index = this.index.ensure();
        let n = index.items.length;
        const walk = (node) => {
            for (const c of node.children || []) {
                if (c.type !== "folder") continue;
                if (!c.children.length) n += 1;
                walk(c);
            }
        };
        walk(index.tree());
        return n;
    }

    renderHitbar() {
        const bar = this.hitbarEl;
        if (!bar) return;
        bar.empty();
        if (!this.filter) {
            bar.addClass("is-hidden");
            return;
        }
        bar.removeClass("is-hidden");
        const f = this.filter;
        const txt = bar.createSpan({
            cls: "qf-hit-text",
            text: (f.flatSearch ? "搜索中 · 命中 " : "筛选中 · 命中 ") + (f.total + (f.blanks || 0)) + " / " + this.totalCount() + " 项",
        });
        txt.title = f.flatSearch
            ? "搜索结果平铺显示：只列 md 文章本身，不显示所在目录层级"
            : "笔记 + 空目录。默认只列有货的目录，点目录行展开查看里面的笔记；顶部的展开按钮可一次全摊开";
        const clear = bar.createEl("button", { cls: "qf-hit-clear", text: "清空" });
        clear.title = "清空条件，回到完整目录树（Esc）";
        clear.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.input.value = "";
            this.onInput();
            this.focus();
        });
        /* 筛未完成时的第二行：完成率与搁置数（全局口径，不是命中集的） */
        if (f.stats) {
            const sub = bar.createDiv({ cls: "qf-hit-sub" });
            sub.setText("完成率 " + f.stats.rate + "%（" + f.stats.done + "/" + f.stats.all + "）· 搁置 ≥" +
                f.stats.staleDays + " 天 " + f.stats.stale + " 篇");
            sub.title = "搁置 = 未完成且 created 早于 " + f.stats.staleDays + " 天前；阈值可在插件设置里改";
        }
    }

    renderChildren(node) {
        const f = this.filter;
        for (const child of this.visibleKids(node)) {
            if (child.type === "folder") {
                this.rows.push({ kind: "folder", node: child, el: this.folderRow(child) });
                if (!this.isOpen(child)) continue;
                this.renderChildren(child);
                /* 收口线：展开的目录里还有子目录时，在尾巴上补一行细线。
                 * 没有它，几支展开的分支会连成一片 —— 看不出上一组到哪儿结束。
                 * 目录里只有笔记时不画：短清单本身就有边界，多一条线反而是噪音。 */
                if (this.visibleKids(child).some((c) => c.type === "folder")) this.tailRow(child);
            } else {
                const r = f ? f.matched.get(child.item.path) : null;
                this.rows.push({ kind: "note", node: child, el: this.noteRow(child, r && r.charPos), result: r || null });
            }
        }
    }

    /* 这一层实际要显示的子节点：筛选态下先剪枝，再按 ~排序 排同层笔记 */
    visibleKids(node) {
        const f = this.filter;
        let kids = node.children;
        if (f) {
            /* 目录留下 = 子树里有命中笔记，或它自己是「@空目录」命中的空壳 */
            kids = kids.filter((c) => (c.type === "folder"
                ? (f.counts.has(c.relPath) || (f.blankDirs && f.blankDirs.has(c.relPath)))
                : f.matched.has(c.item.path)));
            if (f.sorter) kids = this.sortBySorter(kids, f.sorter);
        }
        return kids;
    }

    /* 竖线栏宽度：第 1 层没有祖先，0；第 n 层留 n-1 段，每段 14px */
    railWidth(depth) {
        return Math.max(0, depth - 1) * INDENT_STEP;
    }

    /* 行首竖线栏。宽度写内联样式（层数不同宽度不同），线本身由 CSS 的
     * repeating 背景画，一张网格贴片宽 14px、线落在 +7px（箭头中线）。 */
    railsEl(row, depth) {
        const rails = row.createDiv({ cls: "qf-rails" });
        rails.style.width = this.railWidth(depth) + "px";
        return rails;
    }

    /* 用户在条件里写了 ~深度 / ~篇幅 / ~时间 / ~名称 时，同层笔记照那个排；
     * 目录永远在笔记前面，跨目录的顺序不能乱（否则结构就没了）。 */
    sortBySorter(kids, sorter) {
        const wrap = new Map();
        for (const c of kids) if (c.type === "note") wrap.set(c, { item: c.item });
        return kids.slice().sort((a, b) => {
            if (a.type !== b.type) return a.type === "folder" ? -1 : 1;
            if (a.type === "folder") return 0;
            return sorter(wrap.get(a), wrap.get(b));
        });
    }

    folderRow(node) {
        const f = this.filter;
        const depth = Math.max(0, node.depth || 0);
        const row = this.body.createDiv({ cls: "qf-row qf-folder" });
        /* 缩进按节点自己的层级算。以前传的是父层深度，顶层与二层目录都落到 6px，
         * 一展开多层就全贴左，看着像同一层。 */
        row.style.paddingLeft = INDENT_BASE + "px";
        this.railsEl(row, depth);
        if (f) row.addClass("is-hit");
        if (depth === 1) row.addClass("is-top");
        const tw = row.createSpan({ cls: "qf-twist" });
        try { obsidian_1.setIcon(tw, this.isOpen(node) ? "chevron-down" : "chevron-right"); } catch (e) { }
        row.createSpan({ cls: "qf-wname", text: node.name });
        /* 空目录（一篇笔记都没有）：行尾写「空」。没有这个记号时，展开的目录下面
         * 什么也不出，看着像渲染坏了 —— 其实它就是刚建好的壳。 */
        const blank = this.isBlankDir(node);
        if (blank) row.addClass("is-blank");
        if (f) {
            /* 命中数 / 总数：一眼看出这个目录是被整段留下还是只留了几篇。
             * 空目录在筛选态下命中恒为 0，写「0/0」像是「一篇都没剩」，
             * 其实它本来就一篇没有 —— 统一写「空」，和树态一致。 */
            if (blank) {
                row.createSpan({ cls: "qf-wcount is-hit", text: "空" });
            } else {
                const hit = f.counts.get(node.relPath) || 0;
                row.createSpan({ cls: "qf-wcount is-hit", text: hit + "/" + node.total });
            }
        } else {
            row.createSpan({ cls: "qf-wcount", text: blank ? "空" : String(node.total) });
        }
        row.title = node.relPath + (f ? " · 命中 " + (f.counts.get(node.relPath) || 0) + " / 共 " + node.total + " 篇" : (blank ? " · 空目录（还没有笔记）" : " · " + node.total + " 篇"));
        /* 右侧不再挂「+」：新建入口统一收到右键菜单，行里多一个按钮只会挡字。
         * 目录行的右键只有两项——新建笔记 / 删除目录。 */
        row.addEventListener("click", () => this.toggleFolder(node));
        row.addEventListener("contextmenu", (e) => this.folderMenu(e, node));
        return row;
    }

    /* 统一右键菜单：目录行 / 笔记行 / 空白处同一张菜单，按落点置灰。
     * 顺序与分组见 MENU_TITLES 上方注释（2026-12-27 重排）。 */
    buildContextMenu(e, kind, data) {
        if (e && e.preventDefault) e.preventDefault();
        const d = data || {};
        const isNote = kind === "note";
        const isFolder = kind === "folder";
        const isBlank = !isNote && !isFolder;
        const folderRel = isFolder ? String((d.node && d.node.relPath) || "") : "";
        const noteRel = isNote ? String((d.item && d.item.rel) || "") : "";
        const target = isNote ? { kind: "note", rel: noteRel } : { kind: "folder", rel: folderRel };
        const menu = new obsidian_1.Menu();
        const add = (title, icon, disabled, fn) => menu.addItem((i) => {
            i.setTitle(title).setIcon(icon);
            if (disabled) i.setDisabled(true);
            else if (typeof fn === "function") i.onClick(fn);
        });
        /* ⓪ 改名：单独一组（上下各一条分割线），只对笔记行可点 */
        add(MENU_TITLES.rename, MENU_ICONS.rename, !isNote, () => this.openRename(d.item));
        menu.addSeparator();
        /* ① 创建：创建笔记 / AI 建议目录 / 创建文件夹 */
        add(MENU_TITLES.newNote, MENU_ICONS.note, isBlank, () => {
            if (isFolder) this.openNewBar(folderRel);
            else if (isNote) this.openNewBar(this.newNoteParentOf(d.item));
        });
        add(MENU_TITLES.newNoteAi, MENU_ICONS.note, false, () => this.openAiSuggest());
        const newFolderRel = isFolder ? folderRel : (isNote ? this.newNoteParentOf(d.item) : "");
        add(MENU_TITLES.newFolder, MENU_ICONS.folder, isBlank, () => this.openFolderBar(newFolderRel));
        /* ② 删除 / 复制文章 / 打开文件夹 */
        add(MENU_TITLES.delNote, MENU_ICONS.note, !isNote, () => this.confirmDeleteNote(d.item));
        add(MENU_TITLES.delFolder, MENU_ICONS.folder, !isFolder, () => this.confirmDeleteFolder(d.node));
        add(MENU_TITLES.copyNoMeta, MENU_ICONS.copy, !isNote, () => this.copyArticle(d.item, false));
        add(MENU_TITLES.copyWithMeta, MENU_ICONS.copy, !isNote, () => this.copyArticle(d.item, true));
        const openRel = isFolder ? folderRel : (isNote ? String(d.item.dirRel || "") : "");
        add(MENU_TITLES.openFolder, MENU_ICONS.folder, isBlank, () => this.openFolderLocation(openRel));
        /* ③ 导出：PDF / ZIP */
        add(MENU_TITLES.pdf, MENU_ICONS.copy, isBlank, () => this.exportScopePdf(target));
        add(MENU_TITLES.zip, MENU_ICONS.copy, isBlank, () => this.exportScopeZip(target));
        /* ④ AI 提示词：文章两项只对笔记行可点；文件夹两项只对目录行可点 */
        add(MENU_TITLES.aiFill, MENU_ICONS.ai, !isNote, () => this.copyMetaFixPrompt(target, { mode: "fill" }));
        add(MENU_TITLES.aiUpdate, MENU_ICONS.ai, !isNote, () => this.copyMetaFixPrompt(target, { mode: "update" }));
        add(MENU_TITLES.aiFolderFill, MENU_ICONS.ai, !isFolder, () => this.copyMetaFixPrompt(target, { mode: "fill" }));
        add(MENU_TITLES.aiFolderUpdate, MENU_ICONS.ai, !isFolder, () => this.copyMetaFixPrompt(target, { mode: "update" }));
        /* ⑤ 筛选结果整批提示词：只在空白处右键、且当前筛选有命中时追加 */
        const fRels = this.filteredRels();
        if (isBlank && fRels.length) {
            menu.addSeparator();
            add(MENU_TITLES.aiFilterFill, MENU_ICONS.ai, false, () => this.copyFilteredMetaFixPrompt("fill"));
            add(MENU_TITLES.aiFilterUpdate, MENU_ICONS.ai, false, () => this.copyFilteredMetaFixPrompt("update"));
        }
        menu.showAtMouseEvent(e);
        return menu;
    }

    folderMenu(e, node) { return this.buildContextMenu(e, "folder", { node }); }
    noteMenu(e, item) { return this.buildContextMenu(e, "note", { item }); }
    blankMenu(e) { return this.buildContextMenu(e, "blank", {}); }

    /* 当前筛选命中的全部笔记 rel（去重、保持筛选结果顺序）。
     * 没在筛选（搜索框为空）→ 空数组；@空目录 这种只命中目录的 / 没有命中 → 也是空数组。 */
    filteredRels() {
        const f = this.filter;
        if (!f) return [];
        const out = [];
        const seen = new Set();
        for (const r of f.list || []) {
            const it = r && (r.item || r);
            if (!it || !it.rel || seen.has(it.rel)) continue;
            seen.add(it.rel);
            out.push(it.rel);
        }
        return out;
    }

    /* 空白处右键「复制筛选结果 · 元数据补全提示词」：把当前筛选命中的全部文章
     * 当成一个范围拼提示词（例如点了「缺元」之后一次拿走 25 篇）。
     * 只拼文本 + 复制，不联网、不改文件。 */
    copyFilteredMetaFixPrompt(mode) {
        const rels = this.filteredRels();
        if (!rels.length) {
            new obsidian_1.Notice("当前没有筛选结果：先在搜索框里筛出要处理的文章（例如 @缺元 / @不可用），再右键空白处");
            return null;
        }
        const q = String((this.filter && this.filter.q) || (this.input && this.input.value) || "").trim();
        return this.copyMetaFixPrompt({ kind: "filter", rels }, { scopeLabel: q, mode: mode === "update" ? "update" : "fill" });
    }

    /* 右键「打开文件夹位置」：目录 -> 打开该目录；笔记 -> 打开它所在目录（文章目录）。
     * Electron 的 shell.openPath 需要绝对路径，库根从 vault.adapter.getBasePath() 取。 */
    openFolderLocation(relPath) {
        const rel = String(relPath || "").replace(/^\/+|\/+$/g, "");
        let full = rel;
        try {
            const adapter = this.app && this.app.vault && this.app.vault.adapter;
            const base = adapter && typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
            if (base) full = base.replace(/[\\/]+$/, "") + (rel ? "/" + rel : "");
            const req = (typeof require === "function" && require) ||
                (typeof window !== "undefined" && window.require) || null;
            const electron = req ? req("electron") : null;
            const shell = electron && electron.shell;
            if (shell && typeof shell.openPath === "function") {
                Promise.resolve(shell.openPath(full)).catch(() => { });
                return true;
            }
        } catch (e) { /* 非桌面 / 没有 electron：下面给提示 */ }
        new obsidian_1.Notice("打不开文件夹：" + full);
        return false;
    }

    /* 收口行：目录组末尾的一条细线，从该目录的箭头中线往右拉到面板边缘，
     * 和贯穿下来的竖线拼成「└」。只占 9px 高，且不进 this.rows ——
     * 键盘上下选择、is-active 高亮都不会停在它上面。 */
    tailRow(node) {
        const depth = Math.max(0, node.depth || 0);
        const row = this.body.createDiv({ cls: "qf-tail" });
        row.style.paddingLeft = INDENT_BASE + "px";
        /* 多留 8px：让目录自己那一层的竖线也画进这一行，才能和横线接上 */
        const rails = row.createDiv({ cls: "qf-rails" });
        rails.style.width = (this.railWidth(depth) + 8) + "px";
        row.createDiv({ cls: "qf-tail-line" });
        this.tailRows.push(row);
        return row;
    }

    noteRow(node, charPos) {
        const item = node.item;
        const depth = Math.max(0, node.depth || 0);
        const row = this.body.createDiv({ cls: "qf-row qf-note" });
        row.style.paddingLeft = INDENT_BASE + "px";
        this.railsEl(row, depth);
        /* 名字的左起点要和同层目录行对齐：目录是「箭头 14 + 间距 6」= 20px。
         * 笔记这边是「空档 + 间距 + 状态灯 7 + 间距」，中间每个相邻元素都吃一次 6px 的
         * flex 间距，所以空档只补差额 —— 有灯补 1px（1+6+7+6=20），没灯补 14px（14+6=20）。 */
        const dotOn = this.settings.showStatusDot !== false;
        const nameOffset = 20;
        const pad = row.createSpan({ cls: "qf-note-pad" });
        pad.style.width = (nameOffset - 6 - (dotOn ? 13 : 0)) + "px";
        if (dotOn) {
            row.addClass("has-dot");
            const dot = row.createSpan({ cls: "qf-dot" });
            if (item.status) {
                dot.dataset.status = item.status;
                dot.title = STATUS_LABEL[item.status] || item.status;
            } else {
                dot.addClass("is-none");
            }
        }
        /* 私密 = 整行压到 30% 透明度（CSS 里 .qf-note.is-private）。
         * 行样式只由笔记自身的元数据（files/metadata.json）决定，筛不筛选都一样：
         * 按「私密」按钮前后是同一批行，样式不能因为条件变了就翻脸。 */
        if (item.visibility === "私密") row.addClass("is-private");
        if (item.status === "未完成") row.addClass("is-undone");
        const name = row.createSpan({ cls: "qf-wname" });
        name.innerHTML = highlightName(item.name, charPos && charPos.length ? charPos : null);
        this.flagDots(row, item);
        /* 最近在面板里点开过 -> 行尾一个 4px 小方块（方形，跟面板一致）。
         * 只是给人一点「这篇我刚看过」的线索，不参与筛选（筛选是 @最近）。 */
        if (this._recent && this._recent.has(item.path)) {
            row.addClass("is-recent");
            row.createSpan({ cls: "qf-recent-dot", attr: { title: "最近打开" } });
        }
        this.detailLine(row, item, this.railWidth(depth) + nameOffset);
        row.title = this.tooltip(item);
        row.addEventListener("click", (e) => {
            this.focus();
            this.openItem(item, e);
        });
        row.addEventListener("auxclick", (e) => {
            if (e.button === 1) { e.preventDefault(); this.openItem(item, { ctrlKey: true }); }
        });
        row.addEventListener("contextmenu", (e) => this.noteMenu(e, item));
        return row;
    }

    /* 行尾只剩时效文字（可用 / 部分可用 / 不可用）。
     * 私密以前在这里画一个灰方块，现在整行已经是 30% 透明度，方块纯属噪音，已删。
     * 只显示需要处理的（stale / old）可以关掉 showFreshAll。 */
    flagDots(parent, item) {
        if (this.settings.showMetaFlags === false) return;
        if (!item.freshness) return;
        if (item.freshness === "可用" && this.settings.showFreshAll === false) return;
        const label = parent.createSpan({ cls: "qf-fresh" });
        label.dataset.fresh = item.freshness;
        label.setText(FRESH_LABEL[item.freshness]);
        label.title = "AI_freshness: " + FRESH_LABEL[item.freshness];
    }

    /* 第二行：AI_title / AI_tags / created —— 不点进去也能知道这篇在讲什么。
     * 三段各自是 flex 子项：标题可收缩（被截断的永远是标题），标签和日期不收缩，
     * 所以窄栏里也一定能看到「#标签 2026-08-06」。
     * 三个开关默认全关；开了以后行变成两行，面板要拉宽一点才看得全。 */
    detailParts(item) {
        const s = this.settings;
        const out = [];
        if (s.showAiTitle) {
            /* AI_title 是「《A》《B》《C》」拆出来的候选标题列表，**全部**上第二行
             * （以前只放 titles[0]，等于把 AI 起的另外几个名字藏起来了）。
             * 只剔掉和笔记名完全一样的那个 —— 第一行已经写着它，再重复一遍纯属浪费高度。 */
            const all = (item.titles || []).filter((t) => t && t !== item.name);
            if (all.length) out.push({ cls: "qf-d-title", text: all.join(" · ") });
        }
        if (s.showAiTags && item.tags.length) {
            /* 只放 2 个：第 3 个标签会再吃掉 50px，标题就只剩十几个字了。
             * 完整标签在悬停提示里。 */
            out.push({ cls: "qf-d-tag", text: item.tags.slice(0, 2).map((t) => "#" + t).join(" ") });
        }
        if (s.showCreated && item.created) {
            out.push({ cls: "qf-d-time", text: fmtDate(item.created) });
        }
        return out;
    }

    /* indentPx = 名字从行首内容区起算的偏移（竖线栏 + 状态灯），
     * 第二行靠它和第一行的名字左对齐 —— 层级越深，这里越大。 */
    detailLine(parent, item, indentPx) {
        const parts = this.detailParts(item);
        if (!parts.length) return null;
        /* 这三样一律在第二行，哪怕只剩一个日期也一样 ——
         * 以前「只开启创建时间」会把日期塞到第一行末尾，结果元数据越残缺越像第一行挂着杂字，
         * 版面在「单行 / 两行」之间来回跳。现在只要有内容就是两行，行高稳定。 */
        parent.addClass("has-detail");
        const box = parent.createDiv({ cls: "qf-detail", title: parts.map((p) => p.text).join("  ·  ") });
        if (indentPx) box.style.paddingLeft = indentPx + "px";
        for (const p of parts) box.createSpan({ cls: p.cls, text: p.text });
        return box;
    }

    /* 悬停详情：路径 / AI 标题 / 摘要 / 指标一行 / 时效说明 */
    tooltip(item) {
        const lines = [];
        if (item.rel) lines.push(item.rel);
        /* AI_title 是候选标题列表：主标题一行，别名各占一行（和笔记名重复的不再重复写） */
        const alt = (item.titles || []).filter((t) => t && t !== item.name);
        if (alt.length) lines.push(alt.join("\n"));
        if (item.summary) { lines.push(""); lines.push(item.summary); }
        const bits = [];
        if (item.status) bits.push(STATUS_LABEL[item.status]);
        if (item.visibility) bits.push(STATUS_LABEL[item.visibility]);
        if (item.depth != null) bits.push("深度 " + item.depth);
        if (item.tokens) bits.push(item.tokens + " 字");
        if (item.freshness) bits.push("时效 " + (FRESH_LABEL[item.freshness] || item.freshness));
        if (item.verified) bits.push("验证 " + fmtDate(item.verified));
        if (item.created) bits.push("创建 " + fmtDate(item.created));
        if (bits.length) { lines.push(""); lines.push(bits.join(" · ")); }
        if (item.missing && item.missing.length) lines.push("元数据缺：" + item.missing.join(" / "));
        if (item.nameIssues && (item.nameIssues.fail.length || item.nameIssues.warn.length)) {
            lines.push("名字不合规：" + item.nameIssues.fail.concat(item.nameIssues.warn).join("；"));
        }
        if (this.plugin && this.plugin.orphanCache) {
            const of = this.index.orphansOf(item);
            if (of && of.length) lines.push("孤儿附件 " + of.length + " 个：" + of.map((f) => f.name).join(" / "));
        }
        if (item.freshNote) lines.push(item.freshNote);
        return lines.join("\n");
    }

    toggleFolder(node) {
        /* 先量一下这一行现在在屏幕上的位置，重建完再放回同一处。
         * 不记锚点的话，用户点哪个子目录，那个目录就会自己跑到顶部或底部。 */
        const anchor = this.captureAnchor(node);
        if (this.filter) {
            /* 筛选态：折叠状态只活在这次筛选里，不写进 expandedDirs，
             * 免得筛一次就改掉用户平时的树形展开习惯。 */
            if (this.isOpen(node)) this.filter.open.delete(node.relPath);
            else this.filter.open.add(node.relPath);
            this.renderTree({ anchor });
            return;
        }
        this.setExpanded(node.relPath, !this.isExpanded(node.relPath));
        this.renderTree({ anchor });
    }

    /* ---------- 交互 ---------- */

    /* scroll=false：只刷高亮，不动滚动。展开/折叠时用得到 —— 那种场合
     * 「保持眼睛看到的位置」比「把选中行拉进视野」重要得多。 */
    paint(scroll) {
        for (let i = 0; i < this.rows.length; i++) {
            this.rows[i].el.toggleClass("is-active", i === this.active);
        }
        if (scroll === false) return;
        this.scrollToActive();
    }

    /* 把当前选中的行滚进可视区（paint 与「面包屑定位后补一次滚动」共用） */
    scrollToActive() {
        const el = this.rows[this.active] && this.rows[this.active].el;
        if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest" });
    }

    /* ---------- 滚动锚点 ----------
     * 每次展开/折叠都是整棵树重建（body.empty() + 重新 createDiv）。空的瞬间
     * 滚动容器高度归零，浏览器会把 scrollTop 钳到 0 —— 于是点一下子目录，
     * 树先弹回顶部；紧接着 revealNode 又对新行做 scrollIntoView('nearest')，
     * 对靠下的行就是「贴着底边露出来」。两个动作叠在一起，用户看到的就是
     * 「我点的文件夹自己跳到最上面/最下面去了」。
     * 正确做法：重建前记下被点那行相对可视区顶部的位置，重建后按同一位置还原
     * scrollTop。这样目录行原地不动，子项就在它下面长出来 —— 真正的「跟手」。 */
    captureAnchor(node) {
        const body = this.body;
        if (!body || !node) return null;
        if (typeof body.getBoundingClientRect !== "function") return null;
        for (const r of this.rows) {
            if (!r || r.node !== node || !r.el) continue;
            if (typeof r.el.getBoundingClientRect !== "function") return null;
            const top = r.el.getBoundingClientRect().top - body.getBoundingClientRect().top;
            return { node, top };
        }
        return null;
    }

    restoreAnchor(anchor) {
        const body = this.body;
        const row = this.rows[this.active];
        if (!anchor || !body || !row || !row.el) return;
        if (typeof row.el.getBoundingClientRect !== "function") return;
        const now = row.el.getBoundingClientRect().top - body.getBoundingClientRect().top;
        const delta = now - anchor.top;
        if (Math.abs(delta) >= 0.5) body.scrollTop = (body.scrollTop || 0) + delta;
    }

    revealNode(node) {
        if (!node) return;
        for (let i = 0; i < this.rows.length; i++) {
            if (this.rows[i].node === node) {
                this.active = i;
                this.paint();
                return;
            }
        }
    }

    /* 顶栏面包屑点击 → 在树里定位（4.12.0）。
     * dirPath = 被点的面包屑目录（库根相对完整路径）；notePath = 当前文章路径。
     * 先按目录找节点（压平的笔记 relPath 就是目录路径），找不到再按文章路径兜底；
     * 都没有返回 false（调用方不拦截，回退原生）。找到了就：清空搜索框 → 展开整条路径 →
     * 重建树 → 选中并滚到眼前 → 闪一下。 */
    locatePath(dirPath, notePath) {
        if (!this.body || this.destroyed) return false;
        let tree = null;
        try { tree = this.index.ensure().tree(); } catch (e) { return false; }
        const target = findTreeLocateTarget(tree, dirPath, notePath);
        if (!target) return false;
        /* 筛选/搜索态下树是剪过的：不在命中集里的目录根本不渲染，先清掉搜索回到整棵树 */
        if (this.input && String(this.input.value || "").trim()) {
            this.input.value = "";
            this.syncPresets();
        }
        this.initExpanded(tree);
        if (!this.expanded) this.expanded = new Set();
        /* 目标的祖先目录全展开（目标是目录就连它自己一起展开） */
        let cur = target;
        while (cur) {
            if (cur.type === "folder" && cur.relPath) this.expanded.add(cur.relPath);
            cur = cur.parent;
        }
        /* 目标是个目录时，再把它到当前文章之间的目录也展开 —— 点面包屑是为了「看见这篇在哪」 */
        const noteNode = target.type === "note" ? target
            : (notePath ? findTreeLocateTarget(tree, "", notePath) : null);
        if (noteNode && noteNode.type === "note") {
            let up = noteNode.parent;
            while (up) {
                if (up.type === "folder" && up.relPath) this.expanded.add(up.relPath);
                up = up.parent;
            }
        }
        this.saveExpanded();
        this.renderTree();
        let ri = this.rows.findIndex((r) => r.node === target);
        if (ri < 0 && noteNode && noteNode.type === "note") {
            ri = this.rows.findIndex((r) => r.kind === "note" && r.node && r.node.item && r.node.item.path === noteNode.item.path);
        }
        if (ri < 0) return false;
        this.active = ri;
        this.paint();
        /* 闪一下（CSS 动画，1.4s 后自动褪掉）：面板里行多，光有选中底色眼睛未必找得到 */
        const el = this.rows[ri] && this.rows[ri].el;
        if (el && typeof el.addClass === "function") {
            el.addClass("is-located");
            window.setTimeout(() => { try { el.removeClass("is-located"); } catch (e) { } }, 1600);
        }
        return true;
    }

    move(d) {
        const n = this.rows.length;
        if (!n) return;
        this.active = (this.active + d + n) % n;
        this.paint();
    }

    onKey(e) {
        if (e.isComposing) return;                       // 中文输入法组词期间不劫持
        const hasText = !!String(this.input.value || "").trim();
        const row = this.rows[this.active];

        if (e.key === "ArrowDown") { e.preventDefault(); this.move(1); return; }
        if (e.key === "ArrowUp") { e.preventDefault(); this.move(-1); return; }

        if (e.key === "Enter") {
            e.preventDefault();
            if (!row) return;
            if (row.kind === "folder") this.toggleFolder(row.node);
            else this.openItem(row.node.item, e);
            return;
        }

        if (e.key === "Escape") {
            if (hasText) {
                e.preventDefault();
                this.input.value = "";
                this.onInput();
            } else if (this.onEscape) {
                e.preventDefault();
                this.onEscape();
            }
            return;
        }

        if (e.altKey && (e.key === "c" || e.key === "C")) {
            if (!row || !row.node || !row.node.item) return;
            e.preventDefault();
            try { navigator.clipboard.writeText(row.node.item.path); } catch (err) { }
            return;
        }

        if (hasText) return;                              // 下面只服务树模式

        if (e.key === "ArrowRight") {
            e.preventDefault();
            if (!row) return;
            if (row.kind === "folder") {
                if (!this.isExpanded(row.node.relPath)) this.toggleFolder(row.node);
                else if (this.rows[this.active + 1] && this.rows[this.active + 1].node.parent === row.node) this.move(1);
            }
            return;
        }

        if (e.key === "ArrowLeft") {
            e.preventDefault();
            if (!row) return;
            if (row.kind === "folder" && this.isExpanded(row.node.relPath)) {
                this.toggleFolder(row.node);
                return;
            }
            const parent = row.node && row.node.parent;
            if (parent && parent.relPath) this.revealNode(parent);
            return;
        }
    }

    openItem(item, e) {
        let mode = false;
        if (e && (e.ctrlKey || e.metaKey)) mode = "tab";
        else if (e && e.shiftKey) mode = "split";
        /* 先记账再打开：openLinkText 会切走焦点，把记录挂在它后面容易漏 */
        this.plugin.recordRecent(item.path);
        this.markRecentRow(item);
        this.updateRecentChip();
        /* 必须走 openNoteFile：路径里有 `#` 时 openLinkText 会把 `#` 当标题锚点，
         * 解析失败反手新建一个空 md（详见 openNoteFile 注释）。 */
        if (!openNoteFile(this.app, item, mode)) {
            this.app.workspace.openLinkText(item.path, "", mode);
        }
    }

    /* 就地给刚点的那一行加标记，不整棵重绘 —— 重绘会动滚动位置。
     * 下次任何重绘时 noteRow 会照 _recent 自己补上，两条路径结果一致。 */
    markRecentRow(item) {
        if (this._recent) this._recent.set(item.path, Date.now());
        const row = (this.rows || []).find((r) => r.node && r.node.item && r.node.item.path === item.path);
        if (!row || !row.el || row._recentMarked) return;
        row._recentMarked = true;
        if (row.el.addClass) row.el.addClass("is-recent");
        if (row.el.createSpan) row.el.createSpan({ cls: "qf-recent-dot", attr: { title: "最近打开" } });
    }

    /* 复制整篇 / 只复制正文。含元数据 = files/metadata.json 的 JSON 代码块 + 正文；
     * 不含 = 只有正文。两种都把 CRLF 归一成 LF：
     * 粘到网页输入框里带 \r 只会多出看不见的空行。 */
    copyArticle(item, withMeta) {
        const file = item && item.file;
        const vault = this.app && this.app.vault;
        if (!file || !vault || typeof vault.read !== "function") {
            new obsidian_1.Notice("读不到这个文件");
            return;
        }
        const name = item.name;
        Promise.resolve(vault.read(file)).then((text) => {
            const raw = String(text == null ? "" : text);
            const body = splitFrontmatter(raw).body.replace(/\r\n?/g, "\n").trim();
            const meta = this.plugin && this.plugin.metaOf ? this.plugin.metaOf(file) : null;
            let out;
            if (withMeta && meta) {
                out = ("```json\n" + JSON.stringify(meta, null, 2) + "\n```\n\n" + body).trim();
            } else {
                out = (withMeta ? raw : body).replace(/\r\n?/g, "\n").trim();
            }
            if (!out) {
                new obsidian_1.Notice(withMeta ? "这篇是空的" : "这篇只有元数据，没有正文");
                return;
            }
            this.copyText(out, (withMeta ? "已复制「" + name + "」（含元数据）" : "已复制「" + name + "」正文（不含元数据）")
                + " · " + out.length.toLocaleString("zh-CN") + " 字");
        }).catch(() => new obsidian_1.Notice("读不了这个文件"));
    }

    /* 面板内统一的「复制到剪贴板」：navigator.clipboard 可能不存在（老版本 / 权限被拒），
     * 那种情况下要明确说失败，别静默什么都没发生。 */
    copyText(text, msg) {
        const s = String(text == null ? "" : text);
        const done = (ok) => new obsidian_1.Notice(ok ? (msg || "已复制") : "复制失败，请手动全选复制");
        try {
            if (typeof navigator !== "undefined" && navigator && navigator.clipboard && navigator.clipboard.writeText) {
                const p = navigator.clipboard.writeText(s);
                if (p && typeof p.then === "function") p.then(() => done(true), () => done(false));
                else done(true);
                return;
            }
        } catch (e) { }
        done(false);
    }

    /* 库根绝对路径（给「复制元数据补全提示词」里的「库根」一行用）。
     * 真机走 vault.adapter.getBasePath()，测试替身没有这个接口就留空。 */
    vaultBasePath() {
        try {
            const adapter = this.app && this.app.vault && this.app.vault.adapter;
            const base = adapter && typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
            return base ? String(base).replace(/\\/g, "/").replace(/\/+$/, "") : "";
        } catch (e) { return ""; }
    }

    /* 右键「复制 AI 提示词文本」：只拼文本 + 复制，不联网、不改任何文件。
     * mode = "fill"（补全，默认）| "update"（更新旧元数据）；补全只列有问题的篇，
     * 更新列范围内全部篇。范围内没笔记就弹一句；补全模式下没有体检问题也不复制。 */
    copyMetaFixPrompt(target, extra) {
        const opts = Object.assign({ vaultRoot: this.vaultBasePath(), recheckDays: this.settings ? this.settings.recheckDays : 100 }, extra || {});
        const mode = opts.mode === "update" ? "update" : "fill";
        const res = buildMetaFixPrompt(this.index, target, opts);
        const isFilter = !!(target && (target.kind === "filter" || target.kind === "list"));
        if (!res.total) {
            new obsidian_1.Notice(isFilter ? "当前筛选结果里没有笔记（@空目录 这类只命中目录）" : "这个路径下没有笔记");
            return res;
        }
        if (mode !== "update" && !res.issueNotes) {
            new obsidian_1.Notice(isFilter
                ? "筛选结果 " + res.total + " 篇都没有体检问题，不用补"
                : "这个路径下 " + res.total + " 篇都没有体检问题，不用补");
            return res;
        }
        const where = isFilter ? "筛选结果 " : "";
        const label = mode === "update" ? "已复制元数据更新提示词" : "已复制元数据补全提示词";
        const detail = mode === "update"
            ? where + res.total + " 篇（体检有问题 " + res.issueNotes + " 篇）"
            : where + res.issueNotes + " 篇有问题 / 共 " + res.total + " 篇";
        this.copyText(res.text, label + " · " + detail + " · " + res.text.length.toLocaleString("zh-CN") + " 字");
        return res;
    }

    /* ---------- 打包导出（PDF / ZIP）：弹窗选路径，默认 = 上次目录 / 下载/files-diy-export ---------- */
    async readExportMarkdown(item) {
        const vault = this.app && this.app.vault;
        try {
            if (item && item.file && vault && typeof vault.read === "function") return String(await vault.read(item.file));
        } catch (e) { }
        try {
            if (vault && vault.adapter && typeof vault.adapter.read === "function") return String(await vault.adapter.read(item.path));
        } catch (e) { }
        try {
            const fs = nodeRequire("fs");
            const base = this.vaultBasePath();
            if (fs && base) return fs.readFileSync(base + "/" + item.path, "utf8");
        } catch (e) { }
        return "";
    }

    async renderExportSection(item) {
        const raw = await this.readExportMarkdown(item);
        const body = splitFrontmatter(raw).body;
        let html = "";
        try {
            const MR = obsidian_1.MarkdownRenderer;
            const comp = typeof obsidian_1.Component === "function" ? new obsidian_1.Component() : null;
            if (MR && typeof MR.render === "function" && typeof document !== "undefined") {
                const host = document.createElement("div");
                if (comp && typeof comp.load === "function") comp.load();
                await MR.render(this.app, body, host, item.path || "", comp);
                html = host.innerHTML || "";
            }
        } catch (e) { html = ""; }
        if (!html) html = markdownLiteToHtml(body);
        html = rewriteAssetUrls(html, this.vaultBasePath());
        return { title: item.name || item.title || "", html };
    }

    async renderExportSections(articles) {
        const out = [];
        for (const it of articles || []) out.push(await this.renderExportSection(it));
        return out;
    }

    resolveExportDirAndRemember(dir) {
        const abs = resolveExportDir(dir, this.vaultBasePath(), this.settings);
        if (this.plugin && this.plugin.settings) {
            this.plugin.settings.exportDir = abs;
            try {
                if (typeof this.plugin.saveSettings === "function") Promise.resolve(this.plugin.saveSettings()).catch(() => { });
            } catch (e) { }
        }
        return abs;
    }

    exportScopePdf(scope) {
        const arts = collectExportArticles(this.index, scope);
        if (!arts.length) {
            new obsidian_1.Notice("这个路径下没有文章，打不了 PDF");
            return null;
        }
        const t = scope || {};
        const baseName = t.kind === "note" ? (arts[0].name || "article") : (String(t.rel || "").split("/").pop() || "whitelist");
        const fileName = sanitizeFileName(baseName) + ".pdf";
        const modal = new ExportPathModal(this.app, {
            title: "打包文章为 PDF",
            confirmText: "导出 PDF",
            summary: "共 " + arts.length + " 篇文章" + (arts.length > 1 ? "，会合成一个 PDF（每篇另起一页）" : ""),
            defaultDir: defaultExportDir(this.settings),
            targetPreview: "产物文件名：" + fileName,
            onConfirm: async (dir) => {
                const abs = this.resolveExportDirAndRemember(dir);
                try { await this.runExportPdf(arts, abs, fileName, baseName); }
                catch (e) { new obsidian_1.Notice("导出 PDF 失败：" + ((e && e.message) || e)); }
            },
        });
        modal.open();
        return modal;
    }

    async runExportPdf(articles, dir, fileName, docTitle) {
        const fs = nodeRequire("fs"), path = nodeRequire("path"), os = nodeRequire("os");
        if (!fs || !path || !os) throw new Error("当前环境缺少 Node 模块");
        const browser = findPdfBrowser();
        if (!browser) throw new Error("找不到 Edge / Chrome，无法生成 PDF（可设环境变量 FILES_DIY_PDF_BROWSER 指向浏览器）");
        fs.mkdirSync(dir, { recursive: true });
        const outPath = path.join(dir, fileName).replace(/\\/g, "/");
        const sections = await this.renderExportSections(articles);
        const html = buildExportHtml(docTitle, sections, { vaultBase: this.vaultBasePath() });
        const tmpHtml = path.join(os.tmpdir(), "files-diy-pdf-" + Date.now() + ".html");
        fs.writeFileSync(tmpHtml, html, "utf8");
        new obsidian_1.Notice("正在生成 PDF：" + articles.length + " 篇…");
        try {
            await runPdfBrowser(browser, tmpHtml, outPath);
        } finally {
            try { fs.unlinkSync(tmpHtml); } catch (e) { }
        }
        let size = 0; try { size = fs.statSync(outPath).size; } catch (e) { }
        new obsidian_1.Notice("PDF 已导出 · " + fileName + (size ? " · " + Math.max(1, Math.round(size / 1024)) + " KB" : "") + "\n" + outPath);
        return outPath;
    }

    exportScopeZip(scope) {
        const arts = collectExportArticles(this.index, scope);
        if (!arts.length) {
            new obsidian_1.Notice("这个路径下没有文章，打不了 ZIP");
            return null;
        }
        const t = scope || {};
        const baseName = t.kind === "note" ? (arts[0].name || "article") : (String(t.rel || "").split("/").pop() || "whitelist");
        const fileName = sanitizeFileName(baseName) + ".zip";
        const modal = new ExportPathModal(this.app, {
            title: "打包文章为压缩包",
            confirmText: "打包 ZIP",
            summary: "共 " + arts.length + " 篇文章（含目录里的 md、files/ 附件和 metadata.json）",
            defaultDir: defaultExportDir(this.settings),
            targetPreview: "产物文件名：" + fileName,
            onConfirm: async (dir) => {
                const abs = this.resolveExportDirAndRemember(dir);
                try { await this.runExportZip(scope, abs, fileName); }
                catch (e) { new obsidian_1.Notice("打包 ZIP 失败：" + ((e && e.message) || e)); }
            },
        });
        modal.open();
        return modal;
    }

    async runExportZip(scope, dir, fileName) {
        const fs = nodeRequire("fs"), path = nodeRequire("path");
        if (!fs || !path) throw new Error("当前环境缺少 Node 模块");
        const base = this.vaultBasePath();
        if (!base) throw new Error("拿不到库根目录");
        const t = scope || {};
        let baseRel = "";
        if (t.kind === "note") {
            const item = ((this.index && this.index.items) || []).find((x) => x.rel === t.rel);
            if (!item) throw new Error("找不到这篇笔记");
            const carrier = this.noteCarrier(item);
            baseRel = carrier.kind === "folder" ? carrier.path : item.path;
        } else {
            baseRel = String(t.rel || "").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        }
        if (!baseRel) throw new Error("无法确定要打包的目录");
        const baseAbs = path.join(base, baseRel);
        if (!fs.existsSync(baseAbs)) throw new Error("磁盘上找不到：" + baseAbs);
        fs.mkdirSync(dir, { recursive: true });
        const entries = collectZipEntries(fs, path, baseAbs);
        const buf = createZipBuffer(entries, new Date());
        const outPath = path.join(dir, fileName).replace(/\\/g, "/");
        fs.writeFileSync(outPath, buf);
        new obsidian_1.Notice("ZIP 已导出 · " + fileName + " · " + entries.length + " 个文件 · " +
            Math.max(1, Math.round(buf.length / 1024)) + " KB\n" + outPath);
        return outPath;
    }

    /* 目录是不是「这一篇独有的文章文件夹」：里面除了这篇 md 就只有 files/（附件与 metadata.json）。
     * 是的话改名时文件夹跟着改（即使目录名和笔记名原本对不上，也借这次改名对齐成新名字）；
     * 里面还有别的笔记 / 别的子目录（共享目录、分类目录）就只改 md，不动目录。 */
    isExclusiveNoteDir(item, dirRel) {
        const dir = String(dirRel || "");
        const notePath = String((item && (item.path || item.rel)) || "");
        if (!dir || !notePath) return false;
        const vault = this.app && this.app.vault;
        let folder = null;
        try { folder = vault && vault.getAbstractFileByPath ? vault.getAbstractFileByPath(dir) : null; } catch (e) { folder = null; }
        if (folder && Array.isArray(folder.children)) {
            for (const c of folder.children) {
                if (!c) continue;
                const p = String(c.path || "");
                if (p === notePath) continue;
                if (p === dir + "/" + META_DIR) continue;    /* files/：附件 + metadata.json */
                return false;
            }
            return true;
        }
        /* 拿不到 children：退回 vault.getFiles() 看目录里是不是只有这一篇 md（没有别的直接子项） */
        const files = vault && typeof vault.getFiles === "function" ? vault.getFiles() : null;
        if (!files) return false;
        const prefix = dir + "/";
        let mds = 0;
        for (const f of files) {
            const p = String((f && f.path) || "");
            if (p.indexOf(prefix) !== 0) continue;
            const rest = p.slice(prefix.length);
            if (rest === META_DIR || rest.indexOf(META_DIR + "/") === 0) continue;
            if (rest.indexOf("/") >= 0) return false;        /* 子目录里还有文件 → 不是独有文章文件夹 */
            if (f.extension === "md" || /\.md$/i.test(p)) mds += 1;
            else return false;                               /* 目录里散着别的文件 → 不算 */
        }
        return mds === 1;
    }

    /* 一篇笔记的「载体」：库里是 分类/文章名/文章名.md + 同目录 files/。
     * 目录名与笔记名一致 = 这篇代表整个文章目录，删除要连 files 一起删；
     * 名字不一致（分类/子目录/a.md 这种）就只针对文件本身。 */
    noteCarrier(item) {
        const dir = item.dirRel || "";
        const base = dir ? dir.split("/").pop() : "";
        if (dir && base === item.name) return { kind: "folder", path: dir };
        return { kind: "file", path: item.path };
    }

    /* 文章目录的上一级：右键「新建笔记」要落在分类里，别落进文章目录再套一层 */
    newNoteParentOf(item) {
        const carrier = this.noteCarrier(item);
        if (carrier.kind !== "folder") return item.dirRel || "";
        const cut = carrier.path.lastIndexOf("/");
        return cut < 0 ? "" : carrier.path.slice(0, cut);
    }

    /* ---------- 修改文章及其文件夹名字（4.11.0） ----------
     * 库里是「分类/名字/名字.md」+ 同目录 files/：改名字 = md 改成「新名.md」、
     * 同名文件夹改成「新名」；files/（附件 + metadata.json）在文件夹里跟着一起搬。
     * 名字对不上 / 目录里有别的笔记（共享目录）就只改 md，不动目录。 */
    openRename(item) {
        if (!item) return null;
        const carrier = this.noteCarrier(item);
        const dirRel = item.dirRel || "";
        const dirName = dirRel ? dirRel.slice(dirRel.lastIndexOf("/") + 1) : "";
        /* 独有文章文件夹（哪怕目录名和笔记名已经漂移）也连文件夹一起改；共享目录只改 md */
        const withFolder = carrier.kind === "folder" || this.isExclusiveNoteDir(item, dirRel);
        const modal = new RenameNoteModal(this.app, {
            notePath: item.path || item.rel || "",
            name: item.name || "",
            dirName,
            sameFolder: withFolder,
            onSubmit: (newName) => this.renameNote(item, newName),
        });
        this.lastRenameModal = modal;     // 测试 / 调试直接拿它点「改名」
        modal.open();
        return modal;
    }

    async renameNote(item, rawName) {
        const name = sanitizeNoteName(rawName);
        if (!name) throw new Error("新名字是空的");
        if (!item) throw new Error("没选中笔记");
        const vault = this.app.vault;
        const fm = this.app.fileManager;
        const oldPath = item.path;
        const oldDir = String(item.dirRel || "");
        const file = item.file || (vault.getAbstractFileByPath ? vault.getAbstractFileByPath(oldPath) : null);
        if (!file) throw new Error("找不到这篇笔记：" + oldPath);
        const renameOne = async (target, to) => {
            if (fm && typeof fm.renameFile === "function") return fm.renameFile(target, to);
            if (vault && typeof vault.rename === "function") return vault.rename(target, to);
            throw new Error("当前环境不支持改名");
        };
        const carrier = this.noteCarrier(item);
        const withFolder = carrier.kind === "folder" || this.isExclusiveNoteDir(item, oldDir);
        let newPath = oldPath;
        if (!withFolder) {
            /* 共享目录（里面还有别的笔记 / 子目录）：只改 md 文件名 */
            newPath = (oldDir ? oldDir + "/" : "") + name + ".md";
            if (newPath === oldPath) { new obsidian_1.Notice("名字没变"); return oldPath; }
            if (vault.getAbstractFileByPath && vault.getAbstractFileByPath(newPath)) {
                throw new Error("已经有同名笔记：" + newPath);
            }
            await renameOne(file, newPath);
        } else {
            const cut = oldDir.lastIndexOf("/");
            const parent = cut >= 0 ? oldDir.slice(0, cut) : "";
            const newDir = (parent ? parent + "/" : "") + name;
            newPath = newDir + "/" + name + ".md";
            if (newDir === oldDir && newPath === oldPath) { new obsidian_1.Notice("名字没变"); return oldPath; }
            if (newDir !== oldDir && vault.getAbstractFileByPath && vault.getAbstractFileByPath(newDir)) {
                throw new Error("已经有同名文件夹：" + newDir);
            }
            if (newPath !== oldPath && vault.getAbstractFileByPath && vault.getAbstractFileByPath(newPath)) {
                throw new Error("已经有同名笔记：" + newPath);
            }
            /* 先改 md 名（还在旧目录里，路径好算），再改整个文章文件夹名（连 files/ 一起搬） */
            const renamedMd = oldDir + "/" + name + ".md";
            if (renamedMd !== oldPath) await renameOne(file, renamedMd);
            if (newDir !== oldDir) {
                const folder = vault.getAbstractFileByPath(oldDir);
                if (!folder) throw new Error("找不到文章文件夹：" + oldDir);
                await renameOne(folder, newDir);
            }
        }
        if (this.plugin && typeof this.plugin.rekeyMeta === "function") this.plugin.rekeyMeta(oldPath, newPath);
        if (this.index && this.index.markDirty) this.index.markDirty();
        this.render();
        new obsidian_1.Notice("已改名：" + oldPath + " → " + newPath);
        return newPath;
    }

    confirmDeleteNote(item) {
        const carrier = this.noteCarrier(item);
        return this.openDeleteConfirm({
            title: carrier.kind === "folder" ? "删除这条笔记" : "删除这个文件",
            path: carrier.path,
            kind: carrier.kind,
        });
    }

    confirmDeleteFolder(node) {
        return this.openDeleteConfirm({ title: "删除这个目录", path: node.relPath, kind: "folder" });
    }

    /* 统计要删掉的东西：md 几篇、附件几个（files 里那些）。
     * 确认框必须把这个数字说出来 —— 「删一整个目录」和「删一个文件」差得太远。 */
    deleteStats(path) {
        const vault = this.app.vault;
        const files = typeof vault.getFiles === "function" ? vault.getFiles() : [];
        const inside = files.filter((f) => f.path === path || f.path.indexOf(path + "/") === 0);
        const md = inside.filter((f) => f.extension === "md").length;
        return { md, other: inside.length - md, total: inside.length };
    }

    openDeleteConfirm(opts) {
        const modal = new DeleteConfirmModal(this.app, {
            title: opts.title,
            path: opts.path,
            kind: opts.kind,
            stats: this.deleteStats(opts.path),
            onConfirm: () => this.doDelete(opts.path),
        });
        this.lastDeleteModal = modal;     // 测试与调试可以直接拿它点「删除」
        modal.open();
        return modal;
    }

    async doDelete(path) {
        const vault = this.app.vault;
        const target = vault.getAbstractFileByPath(path);
        if (!target) {
            new obsidian_1.Notice("找不到：" + path + "（可能已经删了）");
            return;
        }
        try {
            /* 走系统回收站（第二参数 true）：删错了还能从回收站捞回来，
             * 直接 vault.delete 才是真的没救。 */
            if (typeof vault.trash === "function") await vault.trash(target, true);
            else await vault.delete(target);
            this.index.markDirty();
            this.render();
            new obsidian_1.Notice("已删除：" + path);
        } catch (e) {
            new obsidian_1.Notice("删除失败：" + (e && e.message ? e.message : e));
        }
    }
}

/* ---------------- AI 问答（本地 Ollama，4.18.0） ----------------
 * AI · RAG 面板顶栏的 AI 按钮打开后：先跑本地 RAG 检索（ONNX 向量 + BM25），
 * 再把命中的片段（按篇数 / 字数上限截取）交给本机 Ollama 的 /api/chat 作答。
 *   - 回答里用 [1][2] 标引用，编号和下面结果卡片的 [1][2] 前缀一一对应；
 *   - 请求走 Obsidian 的 requestUrl（主进程发出，不受渲染进程 CORS 限制），只连设置里的本机地址；
 *   - 只用检索到的笔记片段作答，片段不够就让模型直说没记到（提示词里写死）。
 * 纯函数（normalizeAiSettings / buildAiContext / buildAiMessages / parseOllamaChat）都在这里，离线可测。 */

const AI_DEFAULTS = {
    baseUrl: "http://127.0.0.1:11434",
    model: "qwen3:8b",
    think: false,
    numCtx: 8192,
    maxTokens: 700,
    contextNotes: 5,
    contextChars: 5000,
    promptRag: "",
    promptPlain: "",
    stream: false,
    useMeta: true,
};

function normalizeAiSettings(raw) {
    const s = raw && typeof raw === "object" ? raw : {};
    let baseUrl = String(s.aiBaseUrl != null ? s.aiBaseUrl : AI_DEFAULTS.baseUrl).trim().replace(/\/+$/, "");
    if (!/^https?:\/\/[^\s]+$/i.test(baseUrl)) baseUrl = AI_DEFAULTS.baseUrl;
    const model = String(s.aiModel != null ? s.aiModel : AI_DEFAULTS.model).trim() || AI_DEFAULTS.model;
    const clampInt = (v, lo, hi, def) => {
        if (v == null || v === "") return def;
        const n = Number(v);
        if (!isFinite(n)) return def;
        return Math.max(lo, Math.min(hi, Math.round(n)));
    };
    const think = s.aiThink === true || s.aiThink === "true" || s.aiThink === 1;
    const promptText = (v) => String(v == null ? "" : v).trim().slice(0, 8000);
    const stream = s.aiStream === true || s.aiStream === "true" || s.aiStream === 1;
    const useMeta = !(s.aiUseMeta === false || s.aiUseMeta === "false" || s.aiUseMeta === 0);
    return {
        baseUrl,
        model,
        think,
        numCtx: clampInt(s.aiNumCtx, 1024, 131072, AI_DEFAULTS.numCtx),
        maxTokens: clampInt(s.aiMaxTokens, 64, 4096, AI_DEFAULTS.maxTokens),
        contextNotes: clampInt(s.aiContextNotes, 1, 30, AI_DEFAULTS.contextNotes),
        contextChars: clampInt(s.aiContextChars, 500, 40000, AI_DEFAULTS.contextChars),
        promptRag: promptText(s.aiPromptRag),
        promptPlain: promptText(s.aiPromptPlain),
        stream,
        useMeta,
    };
}

/* 喂给模型的字数上限再按 num_ctx 封顶：中英文 token/字 大约 0.3~0.7，取 1.2 倍给系统提示、问题和回答留位置 */
function aiContextCharBudget(cfg) {
    const c = cfg || AI_DEFAULTS;
    const byCtx = Math.floor((Number(c.numCtx) || AI_DEFAULTS.numCtx) * 1.2);
    return Math.max(500, Math.min(Number(c.contextChars) || AI_DEFAULTS.contextChars, byCtx));
}

/* 4.22.0 耗时文案：<1 秒用毫秒，1~10 秒 1 位小数，≥10 秒取整（只显示两段耗时用，不做总时间） */
function fmtDuration(ms) {
    const n = Math.max(0, Number(ms) || 0);
    if (n < 1000) return Math.round(n) + " 毫秒";
    if (n < 10000) return (n / 1000).toFixed(1) + " 秒";
    return Math.round(n / 1000) + " 秒";
}

/* 内置的两段 system 提示词（4.20.0 起可在设置里用自定义提示词覆盖；留空仍用这里）。
 * 导出给设置页当 placeholder 与测试用。 */
const AI_PROMPT_RAG_DEFAULT = [
    "你是用户个人 Obsidian 笔记库的问答助手。下面是从用户自己写的笔记里检索到的片段，编号 [1]…[n]，每段开头是《文章名》。",
    "回答规则：",
    "1. 只根据这些片段作答；片段里没有的信息就直接说「笔记里没有找到相关内容」，不要编造，也不要用片段之外的知识补全。",
    "2. 引用片段时在相应句子后面标 [编号]（如 [1]、[1][3]），编号必须和片段对得上。",
    "3. 用简体中文，先给结论再列要点；不要整段复述原文，尽量控制在 400 字以内（问题确实需要更长时可以超）。",
    "4. 可以用 Markdown（加粗、列表、代码块）；命令、配置项、报错码按笔记原样写。",
].join("\n");

const AI_PROMPT_PLAIN_DEFAULT = [
    "你是用户的技术问答助手。这次没有提供任何笔记片段，请直接凭你自己的知识回答。",
    "回答规则：",
    "1. 用简体中文，先给结论再列要点（2~4 条），尽量控制在 300 字以内；",
    "2. 不确定或可能过时的细节要直说，不要编造具体版本号、参数或命令；",
    "3. 可以用 Markdown（加粗、列表、代码块）；命令、配置项按常规写法写。",
].join("\n");

/* 检索结果 -> 给模型的参考片段。
 * 返回 { notes: [{ n, rel, name, text }], text, chars, truncated }；n 从 1 开始，
 * 只有真的有片段（chunks 非空）的文章才占号，结果卡片上的 [n] 用同一个口径。
 * 4.21.0 撤回时效注入（用户：过时也没关系）：头部固定 [n] 《文章名》，不再带（时效：…）。 */
function buildAiContext(results, opts) {
    const o = opts || {};
    const maxNotes = Math.max(1, Math.round(Number(o.maxNotes) || AI_DEFAULTS.contextNotes));
    const maxChars = Math.max(200, Math.round(Number(o.maxChars) || AI_DEFAULTS.contextChars));
    const notes = [];
    let used = 0;
    let truncated = false;
    const list = Array.isArray(results) ? results : [];
    for (const r of list) {
        if (!r || !r.rel) continue;
        if (notes.length >= maxNotes) { truncated = true; break; }
        const chunks = Array.isArray(r.chunks) ? r.chunks : [];
        const parts = [];
        for (const c of chunks) {
            if (!c) continue;
            const t = String(c.text == null ? "" : c.text).trim();
            if (!t) continue;
            const h = String(c.heading || "").trim();
            parts.push(c.kind === "body" && h ? "【" + h + "】\n" + t : t);
        }
        let text = parts.join("\n…\n").trim();
        if (!text) continue;
        const room = maxChars - used;
        if (room <= 80) { truncated = true; break; }
        if (text.length > room) { text = text.slice(0, room) + "…（截断）"; truncated = true; }
        used += text.length;
        const name = String(r.name || String(r.rel).split("/").pop().replace(/\.md$/i, ""));
        notes.push({ n: notes.length + 1, rel: r.rel, name, text });
        if (truncated) break;
    }
    const text = notes.map((x) => "[" + x.n + "] 《" + x.name + "》\n" + x.text).join("\n\n");
    return { notes, text, chars: used, truncated };
}

function buildAiMessages(question, context, opts) {
    const q = String(question == null ? "" : question).trim();
    const ctxText = String((context && context.text) || "").trim();
    const custom = opts && typeof opts.promptRag === "string" ? opts.promptRag.trim() : "";
    const system = custom || AI_PROMPT_RAG_DEFAULT;
    const user = "【笔记片段】\n" + (ctxText || "（空）") + "\n\n【问题】\n" + q;
    return [
        { role: "system", content: system },
        { role: "user", content: user },
    ];
}

/* 没有笔记片段的「纯模型作答」提示词（4.19.0：顶栏 RAG 开关关着 / 没就绪时用）。
 * 不喂任何文章，直接让模型凭自己的知识答；规则更保守一点（不确定要明说、别编具体数字）。
 * 4.20.0：opts.promptPlain 非空时用它覆盖内置提示词。 */
function buildAiMessagesPlain(question, opts) {
    const q = String(question == null ? "" : question).trim();
    const custom = opts && typeof opts.promptPlain === "string" ? opts.promptPlain.trim() : "";
    const system = custom || AI_PROMPT_PLAIN_DEFAULT;
    return [
        { role: "system", content: system },
        { role: "user", content: q },
    ];
}

/* 模型偶尔自己把思考段用 think 标签写进 content：剥掉，答句才干净 */
function stripThinkTags(text) {
    return String(text == null ? "" : text).replace(/<think>[\s\S]*?<\/think>/gi, "").trim();
}

function parseOllamaChat(data) {
    const d = data && typeof data === "object" ? data : {};
    const msg = d.message && typeof d.message === "object" ? d.message : null;
    const raw = msg && msg.content != null ? String(msg.content) : (d.response != null ? String(d.response) : "");
    return {
        answer: stripThinkTags(raw),
        thinking: msg && msg.thinking != null ? String(msg.thinking) : "",
        stats: {
            promptTokens: Number(d.prompt_eval_count) || 0,
            evalTokens: Number(d.eval_count) || 0,
            totalMs: Math.round((Number(d.total_duration) || 0) / 1e6),
            loadMs: Math.round((Number(d.load_duration) || 0) / 1e6),
            evalMs: Math.round((Number(d.eval_duration) || 0) / 1e6),
        },
    };
}

function obsidianRequest(opts) {
    const rq = obsidian_1.requestUrl;
    if (typeof rq !== "function") return Promise.reject(new Error("当前环境没有 requestUrl"));
    try { return Promise.resolve(rq(opts)); } catch (e) { return Promise.reject(e); }
}

function withTimeout(promise, ms, message) {
    let timer = 0;
    const timeout = new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(message || "请求超时")), ms);
    });
    const done = () => { if (timer) { clearTimeout(timer); timer = 0; } };
    return Promise.race([promise, timeout]).then((v) => { done(); return v; }, (e) => { done(); throw e; });
}

function readJsonBody(res) {
    if (!res) return null;
    try { if (res.json) return res.json; } catch (e) { }
    try { if (typeof res.text === "string" && res.text) return JSON.parse(res.text); } catch (e) { }
    return null;
}

/* 发一次 Ollama /api/chat（非流式）。成功返回 parseOllamaChat 的结果，失败抛带中文说明的 Error。 */
async function aiChatOllama(cfg, messages, opts) {
    const o = opts || {};
    const timeoutMs = Math.max(1000, Number(o.timeoutMs) || 180000);
    const body = {
        model: cfg.model,
        messages,
        stream: false,
        think: !!cfg.think,
        options: {
            temperature: 0.3,
            num_ctx: cfg.numCtx,
            num_predict: cfg.maxTokens,
        },
    };
    let res;
    try {
        res = await withTimeout(obsidianRequest({
            url: cfg.baseUrl + "/api/chat",
            method: "POST",
            contentType: "application/json",
            body: JSON.stringify(body),
            throw: false,
        }), timeoutMs, "生成超时");
    } catch (e) {
        const msg = String((e && e.message) || e);
        if (/生成超时/.test(msg)) {
            throw new Error("本地模型 " + Math.round(timeoutMs / 1000) + " 秒没答完（超时）。可以关掉「深度思考」、把「回答上限」调小，或换更小的模型");
        }
        throw new Error("连不上 Ollama（" + cfg.baseUrl + "）：" + msg + "。确认 Ollama 正在运行、设置里的地址 / 模型名正确");
    }
    const status = Number(res && res.status) || 0;
    const data = readJsonBody(res);
    const rawErr = String((data && data.error) || (res && typeof res.text === "string" ? res.text : "") || "").trim();
    if (status >= 400 || (data && data.error)) {
        if (/not found|does not exist|try pulling|pull/i.test(rawErr)) {
            throw new Error("Ollama 里没有模型「" + cfg.model + "」（先在终端 ollama pull " + cfg.model + "，或在设置里换成本机已有的模型）");
        }
        throw new Error("Ollama 返回 " + (status || "错误") + "：" + (rawErr ? rawErr.slice(0, 200) : "空响应"));
    }
    if (!data || (!data.message && data.response == null)) throw new Error("Ollama 返回格式不对（没有 message）");
    return parseOllamaChat(data);
}

/* —— 4.21.0：元数据总开关 ——
 * 关掉后 AI 不读 metadata.json：把检索结果里的元数据块（kind:"meta"）剥掉，只留正文片段。
 * 元数据块仍留在索引里参与召回（检索结果卡片也不变），只是不喂给模型。 */
function stripMetaChunks(results) {
    const list = Array.isArray(results) ? results : [];
    const out = [];
    for (const r of list) {
        if (!r) continue;
        const chunks = (Array.isArray(r.chunks) ? r.chunks : []).filter((c) => c && c.kind !== "meta");
        if (!chunks.length) continue;
        out.push(Object.assign({}, r, { chunks }));
    }
    return out;
}

/* —— 4.21.0：流式（可选，默认关）——
 * Ollama /api/chat 带 stream:true 时每行一个 JSON（NDJSON）：{"message":{"content":"…","thinking":"…"},"done":false}，
 * 最后一行 {"done":true,"prompt_eval_count":…}。这里是一个纯解析器：push 任意切分的文本块，finish 收尾。 */
function createOllamaStreamParser() {
    const state = {
        answer: "",
        thinking: "",
        stats: { promptTokens: 0, evalTokens: 0, totalMs: 0, loadMs: 0, evalMs: 0 },
        done: false,
        lines: 0,
    };
    let buf = "";
    const handleLine = (line) => {
        const t = String(line == null ? "" : line).trim();
        if (!t) return;
        let obj = null;
        try { obj = JSON.parse(t); } catch (e) { return; }     // 坏行忽略，不打断整条流
        if (!obj || typeof obj !== "object") return;
        state.lines += 1;
        if (obj.error) {
            const err = new Error(String(obj.error));
            err.code = "HTTP_ERR";
            throw err;
        }
        const msg = obj.message && typeof obj.message === "object" ? obj.message : null;
        if (msg) {
            if (msg.content != null && msg.content !== "") state.answer += String(msg.content);
            if (msg.thinking != null && msg.thinking !== "") state.thinking += String(msg.thinking);
        }
        if (obj.done) {
            state.done = true;
            state.stats = {
                promptTokens: Number(obj.prompt_eval_count) || 0,
                evalTokens: Number(obj.eval_count) || 0,
                totalMs: Math.round((Number(obj.total_duration) || 0) / 1e6),
                loadMs: Math.round((Number(obj.load_duration) || 0) / 1e6),
                evalMs: Math.round((Number(obj.eval_duration) || 0) / 1e6),
            };
        }
    };
    return {
        state,
        push(text) {
            buf += String(text == null ? "" : text);
            let idx;
            while ((idx = buf.indexOf("\n")) >= 0) {
                const line = buf.slice(0, idx);
                buf = buf.slice(idx + 1);
                handleLine(line);
            }
        },
        finish() {
            if (buf.trim()) { const rest = buf; buf = ""; handleLine(rest); }
            return state;
        },
    };
}

/* 流式 /api/chat（stream:true）：fetch + ReadableStream 读 NDJSON，onDelta({answer, thinking}) 给累计文本。
 * 抛带 code 的 Error：NO_STREAM（没 fetch / 读不了流 → 调用方退回非流式）、NETWORK（fetch 自己抛，多为 CORS 或连不上 → 也退回非流式看真实错误）、TIMEOUT、HTTP_ERR。 */
async function aiChatOllamaStream(cfg, messages, opts) {
    const o = opts || {};
    const timeoutMs = Math.max(1000, Number(o.timeoutMs) || 180000);
    const f = typeof fetch === "function" ? fetch : null;
    if (!f) { const err = new Error("当前环境没有 fetch，无法流式请求"); err.code = "NO_STREAM"; throw err; }
    const body = {
        model: cfg.model,
        messages,
        stream: true,
        think: !!cfg.think,
        options: { temperature: 0.3, num_ctx: cfg.numCtx, num_predict: cfg.maxTokens },
    };
    let ctrl = null;
    try { ctrl = typeof AbortController === "function" ? new AbortController() : null; } catch (e) { ctrl = null; }
    let timedOut = false;
    let timer = 0;
    if (ctrl) {
        timer = setTimeout(() => { timedOut = true; try { ctrl.abort(); } catch (e) { } }, timeoutMs);
        try { if (timer && typeof timer.unref === "function") timer.unref(); } catch (e) { }
    }
    const clear = () => { if (timer) { try { clearTimeout(timer); } catch (e) { } timer = 0; } };
    let res = null;
    try {
        res = await f(cfg.baseUrl + "/api/chat", {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify(body),
            signal: ctrl ? ctrl.signal : undefined,
        });
    } catch (e) {
        clear();
        if (timedOut || (e && e.name === "AbortError")) { const err = new Error("生成超时"); err.code = "TIMEOUT"; throw err; }
        const err = new Error("连不上 Ollama（" + cfg.baseUrl + "）：" + String((e && e.message) || e));
        err.code = "NETWORK";
        throw err;
    }
    const status = Number(res && res.status) || 0;
    if (status >= 400) {
        let txt = "";
        try { txt = await res.text(); } catch (e) { txt = ""; }
        let data = null;
        try { data = JSON.parse(txt); } catch (e) { data = null; }
        clear();
        const rawErr = String((data && data.error) || txt || "").trim();
        const err = new Error(/not found|does not exist|try pulling|pull/i.test(rawErr)
            ? "Ollama 里没有模型「" + cfg.model + "」（先在终端 ollama pull " + cfg.model + "，或在设置里换成本机已有的模型）"
            : "Ollama 返回 " + (status || "错误") + "：" + (rawErr ? rawErr.slice(0, 200) : "空响应"));
        err.code = "HTTP_ERR";
        throw err;
    }
    const rd = res && res.body && typeof res.body.getReader === "function" ? res.body.getReader() : null;
    if (!rd) {
        clear();
        const err = new Error("当前环境不支持读取响应流");
        err.code = "NO_STREAM";
        throw err;
    }
    const dec = typeof TextDecoder === "function" ? new TextDecoder("utf-8") : null;
    const parser = createOllamaStreamParser();
    let lastEmit = 0;
    const emit = (force) => {
        if (typeof o.onDelta !== "function") return;
        const now = Date.now();
        if (!force && now - lastEmit < 40) return;
        lastEmit = now;
        try { o.onDelta({ answer: parser.state.answer, thinking: parser.state.thinking }); } catch (e) { }
    };
    try {
        while (true) {
            const step = await rd.read();
            if (!step || step.done) break;
            const chunk = step.value;
            const text = dec ? dec.decode(chunk, { stream: true }) : String(chunk == null ? "" : chunk);
            parser.push(text);
            emit(false);
        }
        parser.finish();
        emit(true);
    } catch (e) {
        clear();
        if (timedOut || (e && e.name === "AbortError")) { const err = new Error("生成超时"); err.code = "TIMEOUT"; throw err; }
        throw e;
    }
    clear();
    const st = parser.state;
    return { answer: stripThinkTags(st.answer), thinking: st.thinking, stats: st.stats, streamed: true };
}

/* ---------------- AI · RAG 面板（4.9.0） ----------------
 * 左侧栏第二个标签页（和「files-diy」整理页并排）：
 *   顶栏一条 RAG 检索条 + RAG / 重建RAG / AI 问答开关 / 设置齿轮；下面是常驻结果区。
 * 整理页只管目录树 / 筛选 / 格式校验，不再放 RAG 条 —— 两边操作节奏不同
 *（整理是连续点很多下，检索是问一句读一串），拆开后各自保留输入与结果，
 * 也不用再靠「在搜索框打字就退回目录树」。引擎 / 索引 / RAG 设置仍在插件层共用。
 * 4.19.0：顶栏拆三行（搜索框一行；RAG 开关 + 重建RAG + 齿轮一行；AI 开关一行），
 * 两个开关用边框颜色当连通指示灯：绿=服务连通、红=不通（红框开不起来，永远不会实心）。 */
const RAG_HEALTH_POLL_MS = 15000;

class RagPanel {
    constructor(host) {
        this.app = host.app;
        this.plugin = host.plugin;
        this.containerEl = host.containerEl;
        this.compact = !!host.compact;
        this.destroyed = false;
        this.ragState = "idle";           // idle | empty | loading | done | error
        this.ragQuery = "";
        this.ragResults = null;
        this.ragError = "";
        this.ragCode = "";
        this.ragRows = [];
        this.ragBuildInfo = null;
        this.ragBuiltInfo = null;       // 手动「重建RAG」完成后的摘要（结果区展示）
        this.ragRebuildBtn = null;      // 顶栏「重建RAG」按钮（紧挨 RAG 按钮）
        this._ragSeq = 0;
        /* AI 问答（4.18.0）：ragState 管检索，aiState 管本地模型作答；两个序号互不干扰 */
        this.aiState = "idle";           // idle | loading | done | error
        this.aiAnswer = "";
        this.aiError = "";
        this.aiMeta = null;              // { model, ms, notes, sources:[{n,rel,name}], truncated, stats }
        this.aiSeq = 0;
        this._aiPromise = null;
        /* 连通性指示灯（4.19.0）：null = 还没检测完；true = 服务就绪（绿）；false = 不通（红框、开不起来） */
        this.ragHealthy = null;
        this.ragHealthReason = "";
        this.aiHealthy = null;
        this.aiHealthReason = "";
        this._healthTimer = 0;
        this._ragHealthSeq = 0;
        this._aiHealthSeq = 0;
        this._lastHealthAt = 0;
        this.aiPlain = false;            // true = 这次没查笔记（RAG 关着 / 没就绪，纯 AI 回答）
        /* 4.21.0：流式输出（默认关）+ 元数据总开关（默认开）两个顶栏按钮；aiStreamText = 流式已到的部分 */
        this.aiStreamText = "";
        this._aiStreamTimer = 0;
        this.aiStreamBtn = null;
        this.aiMetaBtn = null;
        /* 4.22.0：耗时显示 —— 只记 RAG 总耗时（检索到出结果；AI 那段看 aiMeta.ms），不算总时间 */
        this.ragMs = 0;
    }

    get settings() { return this.plugin.settings; }

    /* ---------- 骨架 ---------- */

    mount() {
        const root = this.containerEl;
        root.empty();
        root.addClass("qf-panel");
        root.addClass("qf-ai-panel");
        if (this.compact) root.addClass("is-compact");

        /* 顶栏三行（4.19.0）：
         *   第 1 行：搜索框独占整行；
         *   第 2 行：RAG 开关 + 重建RAG + RAG 设置齿轮；
         *   第 3 行：AI 开关。
         * 两个开关的边框色 = 服务连通状态（绿=连通、红=不通、灰=检测中）；开启且连通才实心绿。 */
        const ragRow = root.createDiv({ cls: "qf-head qf-ragbar" });
        this.ragBar = ragRow;
        this.ragInput = ragRow.createEl("input", {
            type: "text",
            cls: "qf-input qf-rag-input",
            attr: {
                placeholder: "RAG 语义查找：直接问一句话，回车检索",
                spellcheck: "false",
                autocomplete: "off",
            },
        });
        this.ragInput.addEventListener("keydown", (e) => {
            if (!e) return;
            if (e.key === "Enter") {
                if (e.preventDefault) e.preventDefault();
                void this.submitQuestion();
            }
        });

        const opsRow = ragRow.createDiv({ cls: "qf-ragbar-row qf-ragbar-rag" });
        this.ragOpsRow = opsRow;
        this.ragBtn = opsRow.createEl("button", {
            cls: "qf-rag-btn qf-rag-toggle",
            text: "RAG",
            attr: { "aria-label": "RAG 开关", title: "RAG 开关（默认开启）" },
        });
        this.ragBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.toggleRag();
        });
        /* 索引只由用户手动重建（4.15.0）：检索时不再自动重建，按钮就在 RAG 开关右边 */
        this.ragRebuildBtn = opsRow.createEl("button", {
            cls: "qf-rag-btn qf-rag-rebuild-btn",
            text: "重建RAG",
            attr: { "aria-label": "重建 RAG 索引", title: "手动重建 RAG 索引" },
        });
        this.ragRebuildBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            if (this.ragState === "loading" && this.ragBuildInfo) return;     // 正在建，别叠第二次
            void this.rebuildRagThenSearch();
        });
        this.ragSetBtn = opsRow.createEl("button", {
            cls: "qf-rag-set-btn",
            attr: { "aria-label": "RAG 设置", title: "RAG 设置：自定义索引哪些元数据字段与取值范围" },
        });
        try { obsidian_1.setIcon(this.ragSetBtn, "settings"); } catch (e) { this.ragSetBtn.setText("⚙"); }
        this.ragSetBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.openRagSettings();
        });

        const aiRow = ragRow.createDiv({ cls: "qf-ragbar-row qf-ragbar-ai" });
        this.aiRow = aiRow;
        this.aiBtn = aiRow.createEl("button", {
            cls: "qf-rag-btn qf-ai-toggle",
            text: "AI",
            attr: { "aria-label": "AI 开关", title: "AI 开关（本地 Ollama）" },
        });
        this.aiBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.toggleAi();
        });
        /* 4.21.0：AI 行右侧两个小开关 —— 「流式」（默认关）与「元数据」总开关（默认开） */
        this.aiStreamBtn = aiRow.createEl("button", {
            cls: "qf-rag-btn qf-ai-aux-btn qf-ai-stream-toggle",
            text: "流式",
            attr: { "aria-label": "流式输出开关", title: "流式输出（默认关）" },
        });
        this.aiStreamBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.toggleAiStream();
        });
        this.aiMetaBtn = aiRow.createEl("button", {
            cls: "qf-rag-btn qf-ai-aux-btn qf-ai-meta-toggle",
            text: "元数据",
            attr: { "aria-label": "元数据读取总开关", title: "AI 读取元数据（总开关，默认开）" },
        });
        this.aiMetaBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.toggleAiMeta();
        });

        /* 结果区常驻（空态 / 引导 / 检索结果 / 错误都在这里） */
        this.body = root.createDiv({ cls: "qf-body qf-rag-body" });
        this.body.addEventListener("contextmenu", (e) => {
            if (e && e.preventDefault) e.preventDefault();      // 不该弹面板自己的右键菜单
        });

        this.render();
        this.startHealthWatch();
    }

    destroy() {
        this.destroyed = true;
        this._ragSeq = (this._ragSeq || 0) + 1;      // 作废还在飞的检索
        this.aiSeq = (this.aiSeq || 0) + 1;          // 也作废还在飞的 AI 作答
        this._ragHealthSeq = (this._ragHealthSeq || 0) + 1;
        this._aiHealthSeq = (this._aiHealthSeq || 0) + 1;
        if (this._healthTimer) { try { clearTimeout(this._healthTimer); } catch (e) { } this._healthTimer = 0; }
        this.ragRows = [];
    }

    focus() {
        if (this.ragInput && this.ragInput.focus) this.ragInput.focus();
    }

    /* 外部刷新（文件 / 设置变化）：只对齐顶栏状态，不打断在飞的检索或已有结果；
     * 距上次检测超过 4 秒时顺手补测一次连通性（防刷新风暴：不会每次刷盘都去 ping Ollama）。 */
    refresh() {
        if (this.destroyed) return;
        this.paintRagBar();
        if (!this._lastHealthAt || Date.now() - this._lastHealthAt > 4000) void this.checkHealth();
    }

    /* ---------- 顶栏：RAG 开关 / 重建RAG / AI 开关（4.19.0 带连通灯） ---------- */

    paintRagBar() {
        const ragOn = !(this.settings && this.settings.ragEnabled === false);
        const aiOn = !!(this.settings && this.settings.aiEnabled);
        const aiCfg = normalizeAiSettings(this.settings);
        const ragOk = this.ragHealthy === true;
        const ragBad = this.ragHealthy === false;
        const aiOk = this.aiHealthy === true;
        const aiBad = this.aiHealthy === false;
        if (this.ragBtn) {
            this.ragBtn.toggleClass("is-ok", ragOk);
            this.ragBtn.toggleClass("is-bad", ragBad);
            this.ragBtn.toggleClass("is-on", ragOn && !ragBad);
            const status = ragBad ? ("RAG 服务未就绪：" + (this.ragHealthReason || "原因未知"))
                : ragOk ? "RAG 服务正常（本地 ONNX 向量 + BM25）" : "RAG 服务检测中…";
            this.ragBtn.title = "RAG 开关：" + (ragBad ? "无法开启（红框）" : (ragOn ? "已开启" : "已关闭")) + "\n" + status +
                (ragBad ? "\n点一下重新检测；服务恢复正常前开不了"
                    : ragOn ? "\n点一下关闭：回车不再查笔记（只走 AI 直接作答）"
                        : "\n点一下开启：回车先查笔记");
        }
        if (this.ragRebuildBtn) {
            const building = this.ragState === "loading" && !!this.ragBuildInfo;
            const dirty = !building && !!(this.plugin && this.plugin._ragDirty);
            this.ragRebuildBtn.toggleClass("is-dirty", dirty);
            this.ragRebuildBtn.toggleClass("is-busy", building);
            this.ragRebuildBtn.title = building
                ? "正在重建 RAG 索引…"
                : dirty
                    ? "文章 / 元数据有改动，索引不是最新：点我手动重建"
                    : "手动重建 RAG 索引（只重算变化的文章与文本块；检索时不会自动重建）";
        }
        if (this.aiBtn) {
            const aiSolid = aiOn && !aiBad;
            this.aiBtn.toggleClass("is-ok", aiOk);
            this.aiBtn.toggleClass("is-bad", aiBad);
            this.aiBtn.toggleClass("is-on", aiSolid);
            const status = aiBad ? ("AI 服务未连通：" + (this.aiHealthReason || "原因未知"))
                : aiOk ? ("AI 服务已连通（" + aiCfg.model + " @ " + aiCfg.baseUrl + "）") : "AI 服务检测中…";
            this.aiBtn.title = "AI 开关：" + (aiBad ? "无法开启（红框）" : (aiOn ? "已开启" : "已关闭")) + "\n" + status +
                (aiBad ? "\n点一下重新检测；服务恢复正常前开不了"
                    : aiOn ? "\n点一下关闭：只做本地 RAG 检索"
                        : "\n点一下开启：先本地 RAG 检索，再由本地 Ollama 模型（" + aiCfg.model + "）作答，不出本机");
        }
        if (this.aiStreamBtn) {
            const streamOn = !!(this.settings && this.settings.aiStream === true);
            this.aiStreamBtn.toggleClass("is-on", streamOn);
            this.aiStreamBtn.title = "流式输出：" + (streamOn ? "已开启（回答逐字显示）" : "已关闭（答完一次性显示）") +
                "\n点一下" + (streamOn ? "关闭" : "开启") + "；默认关";
        }
        if (this.aiMetaBtn) {
            const metaOn = !(this.settings && this.settings.aiUseMeta === false);
            this.aiMetaBtn.toggleClass("is-on", metaOn);
            this.aiMetaBtn.title = "AI 读取元数据：" + (metaOn ? "已开启（元数据块会跟正文一起喂给模型）" : "已关闭（只喂笔记正文，不读 metadata.json 的元数据块）") +
                "\n点一下" + (metaOn ? "关闭" : "开启") + "；总开关，默认开";
        }
        if (this.ragInput) {
            let ph;
            if (aiOn && !aiBad) {
                ph = (ragOn && !ragBad)
                    ? "AI 问答：问一句，先本地 RAG 检索，再由 Ollama（" + aiCfg.model + "）作答"
                    : "AI 问答（RAG 已关闭）：问一句，由 Ollama（" + aiCfg.model + "）凭知识直接作答";
            } else if (ragOn && !ragBad) {
                ph = "RAG 语义查找：直接问一句话，回车检索";
            } else if (aiBad) {
                ph = "AI 服务未连通 —— 先启动 Ollama，或点顶栏 AI / 设置里「测试连接」";
            } else {
                ph = "RAG 与 AI 都关着：打开顶栏的开关再问";
            }
            if (this.ragInput.placeholder !== ph) { try { this.ragInput.placeholder = ph; } catch (e) { } }
        }
    }

    /* ---------- 连通性检测（4.19.0 指示灯） ----------
     * 进面板先测一次，之后每 15 秒复测；refresh() 距上次超过 4 秒也会补测。
     * 插件没提供 ragHealth / aiHealth（离线测试替身 / 旧版）时按「连通」处理。 */

    startHealthWatch() {
        this._lastHealthAt = Date.now();
        void this.checkHealth();
        this.scheduleHealth();
    }

    scheduleHealth() {
        if (this.destroyed) return;
        if (this._healthTimer) { try { clearTimeout(this._healthTimer); } catch (e) { } }
        const t = setTimeout(() => {
            this._healthTimer = 0;
            if (this.destroyed) return;
            this.checkHealth().then(() => { if (!this.destroyed) this.scheduleHealth(); }, () => { if (!this.destroyed) this.scheduleHealth(); });
        }, RAG_HEALTH_POLL_MS);
        try { if (t && typeof t.unref === "function") t.unref(); } catch (e) { }   // Node 测试里不拖住进程
        this._healthTimer = t;
    }

    async checkHealth() {
        if (this.destroyed) return;
        const prevRag = this.ragHealthy, prevAi = this.aiHealthy;
        this._lastHealthAt = Date.now();
        const rseq = (this._ragHealthSeq = (this._ragHealthSeq || 0) + 1);
        let r = { ok: false, reason: "" };
        try {
            if (this.plugin && typeof this.plugin.ragHealth === "function") r = await this.plugin.ragHealth();
            else r = { ok: !!(this.plugin && this.plugin.ragSearch), reason: "RAG 接口未接入" };
        } catch (e) { r = { ok: false, reason: String((e && e.message) || e) }; }
        if (this.destroyed || rseq !== this._ragHealthSeq) return;
        this.ragHealthy = !!(r && r.ok);
        this.ragHealthReason = String((r && r.reason) || "");

        const aseq = (this._aiHealthSeq = (this._aiHealthSeq || 0) + 1);
        let a = { ok: true, reason: "" };
        try {
            if (this.plugin && typeof this.plugin.aiHealth === "function") a = await this.plugin.aiHealth();
        } catch (e) { a = { ok: false, reason: String((e && e.message) || e) }; }
        if (this.destroyed || aseq !== this._aiHealthSeq) return;
        this.aiHealthy = !!(a && a.ok);
        this.aiHealthReason = String((a && a.reason) || "");
        this._lastHealthAt = Date.now();
        this.paintRagBar();
        /* 空闲态的引导文案要跟着连通性变（卡在哪边、红框说明），所以口径变了就重画结果区 */
        if (this.ragState === "idle" && (prevRag !== this.ragHealthy || prevAi !== this.aiHealthy)) this.renderRagResults();
    }

    /* RAG 开关（默认开）：开 → 回车先查笔记；关 → 不查笔记（AI 开着就凭知识直接答）。
     * 红框（服务不通）时点它只重新检测，服务正常前开不起来。 */
    toggleRag() {
        const cur = !(this.settings && this.settings.ragEnabled === false);
        const bad = this.ragHealthy === false;
        if (cur && !bad) return this._setRagEnabled(false);
        if (bad) {
            new obsidian_1.Notice("RAG 服务未就绪：" + (this.ragHealthReason || "原因未知") + "；正在重新检测…");
            const p = this.checkHealth();
            if (p && typeof p.then === "function") {
                p.then(() => { if (!this.destroyed && this.ragHealthy === true) this._setRagEnabled(true); }, () => { });
            }
            return false;
        }
        return this._setRagEnabled(true);
    }

    _setRagEnabled(next) {
        if (this.settings) this.settings.ragEnabled = !!next;
        if (this.plugin && typeof this.plugin.saveSettings === "function") {
            Promise.resolve(this.plugin.saveSettings()).catch(() => { });
        }
        this.paintRagBar();
        new obsidian_1.Notice(next ? "RAG 已开启：回车先检索笔记" : "RAG 已关闭：回车不再检索笔记");
        return !!next;
    }

    /* AI 开关：开/关由 settings.aiEnabled 记；边框色跟连通性走。
     * 红框（服务不通）时点它只重新检测，通了才恢复实心绿；开不起来。 */
    toggleAi() {
        const cur = !!(this.settings && this.settings.aiEnabled);
        const bad = this.aiHealthy === false;
        if (cur) {
            if (bad) {
                new obsidian_1.Notice("AI 服务未连通：" + (this.aiHealthReason || "原因未知") + "；正在重新检测…");
                void this.checkHealth();
                return false;
            }
            return this._setAiEnabled(false);
        }
        if (bad) {
            new obsidian_1.Notice("AI 服务未连通：" + (this.aiHealthReason || "原因未知") + "；正在重新检测…");
            const p = this.checkHealth();
            if (p && typeof p.then === "function") {
                p.then(() => { if (!this.destroyed && this.aiHealthy === true) this._setAiEnabled(true); }, () => { });
            }
            return false;
        }
        return this._setAiEnabled(true);
    }

    _setAiEnabled(next) {
        if (this.settings) this.settings.aiEnabled = !!next;
        if (this.plugin && typeof this.plugin.saveSettings === "function") {
            Promise.resolve(this.plugin.saveSettings()).catch(() => { });
        }
        const cfg = normalizeAiSettings(this.settings);
        if (!next) {
            this.aiSeq = (this.aiSeq || 0) + 1;
            this.aiState = "idle";
            this.aiAnswer = "";
            this.aiError = "";
            this.aiMeta = null;
            this.aiPlain = false;
        }
        this.paintRagBar();
        new obsidian_1.Notice(next
            ? "AI 已开启：先本地 RAG 检索，再由 Ollama（" + cfg.model + "）作答"
            : "AI 已关闭：只做本地 RAG 检索");
        if (next && this.ragState === "done" && this.ragQuery && this.ragResults && !this.aiPlain) {
            void this.runAiAnswer(this.ragQuery, this.ragResults, this._ragSeq);
        } else if (!next && this.ragState !== "idle") {
            this.render();
        }
        return !!next;
    }

    /* 流式输出开关（4.21.0，默认关）：开 → 回答逐字显示；关 → 答完一次性显示。只管显示方式，不影响是否作答。 */
    toggleAiStream() {
        const next = !(this.settings && this.settings.aiStream === true);
        if (this.settings) this.settings.aiStream = next;
        if (this.plugin && typeof this.plugin.saveSettings === "function") {
            Promise.resolve(this.plugin.saveSettings()).catch(() => { });
        }
        this.paintRagBar();
        new obsidian_1.Notice(next ? "流式输出已开启：回答逐字显示" : "流式输出已关闭：答完一次性显示");
        return next;
    }

    /* 元数据总开关（4.21.0，默认开）：关 → AI 不读 metadata.json（元数据块不喂给模型，只喂正文）。 */
    toggleAiMeta() {
        const cur = !(this.settings && this.settings.aiUseMeta === false);
        const next = !cur;
        if (this.settings) this.settings.aiUseMeta = next;
        if (this.plugin && typeof this.plugin.saveSettings === "function") {
            Promise.resolve(this.plugin.saveSettings()).catch(() => { });
        }
        this.paintRagBar();
        new obsidian_1.Notice(next ? "元数据读取已开启：AI 会读元数据块" : "元数据读取已关闭：AI 只读笔记正文，不读元数据");
        return next;
    }

    /* 回车入口：按两个开关 + 连通状态分派。
     *   RAG 开且连通 → 检索（检索完 AI 开着且连通会自动再作答）
     *   RAG 关或没就绪、AI 开且连通 → 不查笔记，直接让模型凭知识作答
     *   都不行 → 说清楚卡在哪边 */
    async submitQuestion() {
        const q = String((this.ragInput && this.ragInput.value) || "").trim();
        if (!q) return this.runRagSearch();          // 空输入走原路径：给「先输入问题」提示
        const ragOn = !(this.settings && this.settings.ragEnabled === false);
        const ragBad = this.ragHealthy === false;
        const aiOn = !!(this.settings && this.settings.aiEnabled);
        const aiBad = this.aiHealthy === false;
        if (ragOn && !ragBad) return this.runRagSearch();
        if (aiOn && !aiBad) return this.runPlainAiAnswer(q);
        if (ragOn && ragBad) new obsidian_1.Notice("RAG 服务未就绪：" + (this.ragHealthReason || "原因未知") + "（点顶栏 RAG 重新检测，或点「重建RAG」）");
        else if (aiOn && aiBad) new obsidian_1.Notice("AI 服务未连通：" + (this.aiHealthReason || "原因未知") + "（点顶栏 AI 重新检测）");
        else new obsidian_1.Notice("RAG 与 AI 都关着：打开顶栏的开关再问");
        return null;
    }

    /* 清空当前检索：回到引导态（输入框也清空），不动两个开关与连通状态 */
    clearResults() {
        this._ragSeq = (this._ragSeq || 0) + 1;      // 作废还在飞的检索
        this.aiSeq = (this.aiSeq || 0) + 1;          // 也作废还在飞的 AI 作答
        this.aiState = "idle";
        this.aiAnswer = "";
        this.aiError = "";
        this.aiMeta = null;
        this.aiPlain = false;
        this.aiStreamText = "";
        if (this._aiStreamTimer) { try { clearTimeout(this._aiStreamTimer); } catch (e) { } this._aiStreamTimer = 0; }
        this.ragState = "idle";
        this.ragQuery = "";
        this.ragResults = null;
        this.ragError = "";
        this.ragCode = "";
        this.ragMs = 0;
        this.ragBuildInfo = null;
        this.ragBuiltInfo = null;
        if (this.ragInput) { try { this.ragInput.value = ""; } catch (e) { } }
        this.render();
        if (this.ragInput && this.ragInput.focus) this.ragInput.focus();
    }

    /* 跑一次 RAG 检索。返回结果对象（失败 / 空返回 null）。
     * 4.19.0 起 RAG 按钮变成开关，回车走 submitQuestion() 再分派到这里；索引仍只在手动「重建RAG」时重建。 */
    async runRagSearch(opts) {
        const q = String((this.ragInput && this.ragInput.value) || "").trim();
        this.ragQuery = q;
        this.ragError = "";
        this.ragCode = "";
        this.ragMs = 0;
        this.ragBuildInfo = null;
        this.ragBuiltInfo = null;
        this.aiPlain = false;
        if (!q) {
            this.ragState = "empty";
            this.ragResults = null;
            this.render();
            return null;
        }
        this.ragState = "loading";
        this.ragResults = null;
        this.aiSeq = (this.aiSeq || 0) + 1;
        this.aiState = "idle";
        this.aiAnswer = "";
        this.aiError = "";
        this.aiMeta = null;
        this.aiPlain = false;
        this.render();
        const seq = (this._ragSeq = (this._ragSeq || 0) + 1);
        try {
            if (!this.plugin || typeof this.plugin.ragSearch !== "function") throw new Error("RAG 引擎未接入");
            const t0 = Date.now();
            const res = await this.plugin.ragSearch(q, opts);
            const ragMs = Math.max(0, Date.now() - t0);
            if (this.destroyed || seq !== this._ragSeq) return res;
            this.ragMs = ragMs;
            this.ragResults = res;
            this.ragState = "done";
            this.ragHealthy = true;                  // 检索跑通了 → 指示灯转绿
            this.ragHealthReason = "";
            const aiUsable = !!(this.settings && this.settings.aiEnabled) && this.aiHealthy !== false;
            const list = res && Array.isArray(res.results) ? res.results : [];
            if (aiUsable && list.length) {
                /* 先把检索结果画出来（卡片 + 「正在作答」占位），再等模型 */
                this.aiState = "loading";
                this.render();
                await this.runAiAnswer(q, res, seq);
            } else {
                this.render();
            }
            return res;
        } catch (e) {
            if (this.destroyed || seq !== this._ragSeq) return null;
            this.ragError = String((e && e.message) || e);
            this.ragCode = (e && e.code) || "";
            if (this.ragCode === "NO_INDEX") { this.ragHealthy = false; this.ragHealthReason = "索引还没建立"; }
            this.ragState = "error";
            this.render();
            return null;
        }
    }

    /* AI 作答（4.18.0）：检索结果交插件 aiAsk → 本地 Ollama；回答画在卡片上方，卡片带 [n] 编号。
     * 失败不吞检索结果：只把回答区换成错误提示 + 配置入口说明。
     * 4.19.0：opts.plain = true 表示这次没查笔记（RAG 关着 / 没就绪），纯凭模型知识答。 */
    async runAiAnswer(question, res, ragSeq, opts) {
        const o = opts || {};
        const seq = (this.aiSeq = (this.aiSeq || 0) + 1);
        this.aiState = "loading";
        this.aiAnswer = "";
        this.aiError = "";
        this.aiMeta = null;
        this.aiStreamText = "";
        if (this._aiStreamTimer) { try { clearTimeout(this._aiStreamTimer); } catch (e) { } this._aiStreamTimer = 0; }
        this.render();
        const live = () => !this.destroyed && seq === this.aiSeq && (!ragSeq || ragSeq === this._ragSeq);
        const p = (async () => {
            try {
                if (!this.plugin || typeof this.plugin.aiAsk !== "function") throw new Error("AI 问答接口未接入（插件缺少 aiAsk）");
                const aiCfgNow = normalizeAiSettings(this.settings);
                const askOpts = { plain: !!o.plain, useMeta: aiCfgNow.useMeta };
                if (aiCfgNow.stream) {
                    /* 4.21.0 流式：已到的文字放进 aiStreamText，最多每 120ms 重画一次（loading 态直接画出来） */
                    askOpts.onDelta = (d) => {
                        if (!live()) return;
                        this.aiStreamText = String((d && d.answer) || "");
                        if (this._aiStreamTimer) return;
                        this._aiStreamTimer = setTimeout(() => {
                            this._aiStreamTimer = 0;
                            if (live() && this.aiState === "loading") this.render();
                        }, 120);
                    };
                }
                const out = await this.plugin.aiAsk(question, res, askOpts);
                if (!live()) return null;
                const answer = String((out && out.answer) || "").trim();
                if (!answer) throw new Error("模型返回了空回答");
                this.aiAnswer = answer;
                this.aiStreamText = "";
                if (this._aiStreamTimer) { try { clearTimeout(this._aiStreamTimer); } catch (e) { } this._aiStreamTimer = 0; }
                this.aiMeta = {
                    model: (out && out.model) || normalizeAiSettings(this.settings).model,
                    ms: Number(out && out.ms) || 0,
                    notes: Array.isArray(out && out.sources) ? out.sources.length : 0,
                    sources: Array.isArray(out && out.sources) ? out.sources : [],
                    truncated: !!(out && out.truncated),
                    streamed: !!(out && out.streamed),
                    plain: !!(o.plain || (out && out.plain)),
                    thinking: String((out && out.thinking) || ""),
                    stats: (out && out.stats) || null,
                };
                this.aiHealthy = true;              // 模型答上了 → AI 指示灯转绿
                this.aiHealthReason = "";
                this.aiState = "done";
                this.render();
                return out;
            } catch (e) {
                if (!live()) return null;
                const msg = String((e && e.message) || e);
                this.aiStreamText = "";
                if (this._aiStreamTimer) { try { clearTimeout(this._aiStreamTimer); } catch (e2) { } this._aiStreamTimer = 0; }
                this.aiState = "error";
                this.aiError = msg;
                /* 连不上 / 模型没装：顺手把 AI 指示灯打红（下一轮健康检测会自己恢复） */
                if (/连不上 Ollama|没有模型「/.test(msg)) { this.aiHealthy = false; this.aiHealthReason = msg; }
                this.render();
                return null;
            }
        })();
        this._aiPromise = p;
        return p;
    }

    /* RAG 关着（或没就绪）时的纯 AI 回答（4.19.0）：不查笔记，直接把问题交给本地模型 */
    async runPlainAiAnswer(question) {
        const q = String(question == null ? "" : question).trim();
        if (!q) return null;
        const seq = (this._ragSeq = (this._ragSeq || 0) + 1);
        this.ragQuery = q;
        this.ragError = "";
        this.ragCode = "";
        this.ragMs = 0;
        this.ragBuildInfo = null;
        this.ragBuiltInfo = null;
        this.ragResults = { query: q, results: [], stale: false, plain: true };
        this.ragState = "done";
        this.aiPlain = true;
        this.aiState = "loading";
        this.render();
        await this.runAiAnswer(q, null, seq, { plain: true });
        return this.ragResults;
    }

    /* 回答用 Obsidian 的 MarkdownRenderer 渲染；拿不到（测试 / 老版本）就退成纯文本块 */
    renderAiMarkdown(el, text) {
        const body = String(text == null ? "" : text);
        const MR = obsidian_1.MarkdownRenderer;
        const comp = typeof obsidian_1.Component === "function" ? new obsidian_1.Component() : null;
        if (MR && typeof MR.render === "function" && typeof document !== "undefined" && typeof document.createElement === "function") {
            try {
                if (comp && typeof comp.load === "function") comp.load();
                const ret = MR.render(this.app, body, el, "", comp);
                if (ret && typeof ret.then === "function") {
                    ret.then(null, () => {
                        try { el.empty(); el.createDiv({ cls: "qf-ai-answer-plain", text: body }); } catch (e) { }
                    });
                }
                return;
            } catch (e) { }
        }
        el.createDiv({ cls: "qf-ai-answer-plain", text: body });
    }

    /* 复制 AI 回答（同面板复制走 navigator.clipboard，失败会明确提示） */
    copyAiAnswer() {
        const text = String(this.aiAnswer || "");
        if (!text) { new obsidian_1.Notice("还没有 AI 回答"); return; }
        const ok = (good) => new obsidian_1.Notice(good ? "AI 回答已复制" : "复制失败，请手动选中复制");
        try {
            if (typeof navigator !== "undefined" && navigator && navigator.clipboard && navigator.clipboard.writeText) {
                const p = navigator.clipboard.writeText(text);
                if (p && typeof p.then === "function") p.then(() => ok(true), () => ok(false));
                else ok(true);
                return;
            }
        } catch (e) { }
        ok(false);
    }

    /* 「重新生成」（4.20.0，A-4）：用上次的问题 + 检索结果再答一次，不重新检索 / 不重新 embed。
     * 纯 AI 态（aiPlain 或 res.plain）继续走 plain；正在作答时忽略点击。 */
    regenerateAiAnswer() {
        const q = String(this.ragQuery || "").trim();
        const res = this.ragResults;
        if (!q || !res) { new obsidian_1.Notice("还没有可以重新生成的问答"); return; }
        if (this.aiState === "loading") return;
        const plain = !!(res.plain || this.aiPlain);
        void this.runAiAnswer(q, plain ? null : res, this._ragSeq, { plain });
    }

    /* 「重建RAG / 建立索引」：手动重建索引，结果区显示进度。
     * 建完输入框有词就自动重跑这次检索；没词就留在结果区显示更新摘要（不回空态）。 */
    async rebuildRagThenSearch() {
        if (!this.plugin || typeof this.plugin.buildRagIndex !== "function") {
            new obsidian_1.Notice("RAG 索引接口不可用");
            return null;
        }
        this.ragState = "loading";
        this.ragError = "";
        this.ragCode = "";
        this.ragBuiltInfo = null;
        this.ragBuildInfo = { phase: "prepare", done: 0, total: 0 };
        this.render();
        const seq = (this._ragSeq = (this._ragSeq || 0) + 1);
        const paint = (done, total, phase) => {
            if (this.destroyed || seq !== this._ragSeq) return;
            this.ragBuildInfo = { phase, done, total };
            let txt = "正在重建 RAG 索引：读取文章…";
            if (phase === "embed") txt = "正在重建 RAG 索引：向量化 " + done + " / " + total;
            try {
                if (this.body && typeof this.body.querySelector === "function") {
                    const hint = this.body.querySelector(".qf-rag-hint");
                    if (hint) hint.textContent = txt;
                }
            } catch (e) { }
        };
        let built = null;
        try {
            built = await this.plugin.buildRagIndex({ onProgress: paint });
        } catch (e) {
            if (this.destroyed || seq !== this._ragSeq) return null;
            this.ragState = "error";
            this.ragError = String((e && e.message) || e);
            this.ragCode = (e && e.code) || "";
            this.ragBuildInfo = null;
            this.render();
            return null;
        }
        if (this.destroyed || seq !== this._ragSeq) return null;
        this.ragBuildInfo = null;
        this.ragHealthy = true;                  // 索引建好 → RAG 指示灯转绿
        this.ragHealthReason = "";
        const q = String((this.ragInput && this.ragInput.value) || "").trim();
        if (q) return await this.runRagSearch();
        this.ragBuiltInfo = built || {};
        this.ragQuery = "";
        this.ragResults = null;
        this.ragState = "built";
        this.render();
        return built;
    }

    /* 齿轮按钮：RAG 设置弹窗（索引哪些元数据字段 / 时间范围 / 技术深度范围 / topK） */
    openRagSettings() {
        const show = (lib) => {
            if (this.destroyed) return null;
            const modal = new RagSettingsModal(this.app, this.plugin, lib, (saved) => {
                if (this.destroyed) return;
                if (saved && saved.rebuild) void this.rebuildRagThenSearch();
                else if (this.ragQuery && this.ragState !== "idle") void this.runRagSearch();
            });
            modal.open();
            this._ragSettingsModal = modal;
            return modal;
        };
        const have = ragLibSync();
        if (have) return show(have);
        if (this.plugin && typeof this.plugin.ragLib === "function") {
            return Promise.resolve(this.plugin.ragLib()).then((lib) => {
                if (!lib) { new obsidian_1.Notice("lib/rag.js 加载失败，无法打开 RAG 设置"); return null; }
                return show(lib);
            });
        }
        new obsidian_1.Notice("lib/rag.js 尚未加载，稍后再试");
        return null;
    }

    /* 结果卡片上那一行摘要：优先长摘要（AI_summary_long），没有就退到短摘要；都没有返回空串
     * （这张卡就不出摘要行）。数据来自内存元数据表（files/metadata.json），不读磁盘。 */
    ragCardSummary(r) {
        const rel = (r && r.rel) || "";
        if (!rel) return "";
        let m = null;
        try { m = this.plugin && typeof this.plugin.metaOf === "function" ? this.plugin.metaOf(rel) : null; } catch (e) { m = null; }
        if (!m) return "";
        return String(m.AI_summary_long || m.AI_summary_short || "").trim();
    }

    openRagResult(r) {
        const rel = r && r.rel;
        if (!rel) return;
        const name = r.name || String(rel).split("/").pop().replace(/\.md$/i, "");
        const item = { path: rel, name, rel, file: null };
        if (this.plugin && typeof this.plugin.recordRecent === "function") this.plugin.recordRecent(rel);
        if (!openNoteFile(this.app, item, false)) {
            try { this.app.workspace.openLinkText(rel, "", false); } catch (e) { }
        }
    }

    /* ---------- 结果区 ---------- */

    render() {
        if (!this.body || this.destroyed) return;
        this.paintRagBar();
        this.renderRagResults();
    }

    /* 每篇一张卡片（标题 + 长摘要），点开文章；没有目录树，结果常驻本页。
     * 不显示路径，也不再贴命中块 / 正文片段 —— 一行摘要比一堆路径和片段好扫。 */
    renderRagResults() {
        const body = this.body;
        if (!body) return;
        this.ragRows = [];
        body.empty();
        const aiOn = !!(this.settings && this.settings.aiEnabled);
        const aiUsable = aiOn && this.aiHealthy !== false;
        const aiPlain = !!this.aiPlain;
        const aiCfg = normalizeAiSettings(this.settings);
        const ragOn = !(this.settings && this.settings.ragEnabled === false);
        const ragUsable = ragOn && this.ragHealthy !== false;

        const headTitle = aiPlain
            ? ("AI 问答（未查笔记 · " + aiCfg.model + "）" + (this.ragQuery ? "：「" + this.ragQuery + "」" : ""))
            : (this.ragQuery
                ? ((aiUsable ? "AI 问答 · RAG 检索：" : "RAG 检索：") + "「" + this.ragQuery + "」")
                : (aiUsable ? "AI 问答（本地 Ollama · " + aiCfg.model + "）" : "RAG 本地检索"));
        const top = body.createDiv({ cls: "qf-rag-head" });
        top.createSpan({ cls: "qf-rag-head-title", text: headTitle });
        if (this.ragState !== "idle") {
            const clear = top.createEl("button", { cls: "qf-rag-clear", text: "清空" });
            clear.title = "清空当前检索与结果";
            clear.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); this.clearResults(); });
        }
        /* 4.22.0 耗时行（RAG 流程 / AI 主流程两段，不算总时间） */
        this.renderRagTiming(body);

        if (this.ragState === "idle") {
            let main, hint;
            if (aiUsable && ragUsable) {
                main = "输入一句自然语言问题，回车开始 AI 问答 —— 先本地 RAG 检索（ONNX 向量 + BM25），再把命中的片段交给本地 Ollama 模型（" + aiCfg.model + "）作答，不出本机。";
                hint = "回答只依据命中的笔记片段，并用 [1][2] 标引用、对应下面的卡片编号；片段里没有的它会直说没记到。顶栏的 AI / RAG 开关可随时关掉其中一个。模型地址 / 模型名在 设置 → files-diy → 「AI 问答（本地 Ollama）」。";
            } else if (aiUsable) {
                main = "RAG 关着（或未就绪）：输入一句自然语言问题，回车直接由本地 Ollama（" + aiCfg.model + "）凭知识作答，不查笔记。";
                hint = "想让回答带上笔记里的内容，点顶栏 RAG 打开检索开关；模型地址 / 模型名在 设置 → files-diy → 「AI 问答（本地 Ollama）」。";
            } else if (ragUsable) {
                main = "输入一句自然语言问题，回车开始本地检索 —— 离线 ONNX 向量 + BM25 融合排序，不出本机。";
                hint = "点顶栏齿轮选择索引哪些元数据字段与取值范围；命中卡片点开即打开对应笔记。也可以直接问配置项名、报错码或文章里的原话。";
            } else {
                const why = [];
                if (ragOn && this.ragHealthy === false) why.push("RAG 未就绪：" + (this.ragHealthReason || "原因未知"));
                if (aiOn && this.aiHealthy === false) why.push("AI 未连通：" + (this.aiHealthReason || "原因未知"));
                if (!ragOn && !aiOn) why.push("RAG 与 AI 两个开关都关着");
                main = "现在没法提问：" + (why.join("；") || "服务还在检测中") + "。红框表示服务不通，开关开不起来。";
                hint = "RAG 未就绪可点顶栏「重建RAG」修复；AI 需要本机 Ollama 正在运行（设置 → files-diy →「AI 问答（本地 Ollama）」里有测试连接）。";
            }
            body.createDiv({ cls: "qf-empty", text: main });
            body.createDiv({ cls: "qf-rag-hint", text: hint });
            return;
        }
        if (this.ragState === "empty") {
            body.createDiv({
                cls: "qf-empty",
                text: "先在输入框里输入一句自然语言问题，再回车 —— 本地离线检索，不联网。",
            });
            return;
        }
        if (this.ragState === "built") {
            const bi = this.ragBuiltInfo || {};
            body.createDiv({
                cls: "qf-rag-built",
                text: "RAG 索引已更新：" + (Number(bi.notes) || 0) + " 篇 / " + (Number(bi.chunks) || 0) + " 块（新算 " +
                    (Number(bi.embedded) || 0) + " 块，复用 " + (Number(bi.reusedChunks) || 0) + " 块）",
            });
            body.createDiv({
                cls: "qf-rag-hint",
                text: "上方输入问题回车即可检索。索引不会在检索时自动重建 —— 文章 / 元数据改过之后，点顶栏「重建RAG」手动更新。",
            });
            return;
        }
        if (this.ragState === "loading") {
            let txt = "正在检索…（本地 ONNX 向量 + BM25 融合）";
            if (this.ragBuildInfo) {
                const bi = this.ragBuildInfo;
                txt = bi.phase === "embed"
                    ? ("正在建立 RAG 索引：向量化 " + bi.done + " / " + bi.total)
                    : "正在建立 RAG 索引：读取文章…";
            }
            body.createDiv({ cls: "qf-rag-hint", text: txt });
            return;
        }
        if (this.ragState === "error") {
            const noIdx = this.ragCode === "NO_INDEX";
            const box = body.createDiv({ cls: "qf-rag-error" });
            box.createDiv({
                cls: "qf-rag-error-text",
                text: noIdx ? "RAG 索引还没有建立。" : ("RAG 检索失败：" + this.ragError),
            });
            if (noIdx) {
                box.createDiv({
                    cls: "qf-rag-error-sub",
                    text: "首次使用需要把白名单内的文章切块并本地向量化（只跑一次；之后文章有改动，点顶栏「重建RAG」手动更新）。Obsidian 内只能单线程，全库首建约 20~35 分钟；想快可在插件目录跑 node tools/rag-build.js --threads 4 预建（约 10 分钟）再回来重试。",
                });
                const mk = box.createEl("button", { cls: "qf-rag-build-btn mod-cta", text: "建立索引" });
                mk.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); void this.rebuildRagThenSearch(); });
            } else {
                const retry = box.createEl("button", { cls: "qf-rag-build-btn", text: "重试" });
                retry.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); void this.runRagSearch(); });
            }
            return;
        }
        const res = this.ragResults || { query: this.ragQuery, results: [] };
        if (res.stale) {
            const warn = body.createDiv({ cls: "qf-rag-stale" });
            warn.createSpan({ text: "索引是按旧的 RAG 设置建立的，结果可能不完整。" });
            const rb = warn.createEl("button", { cls: "qf-rag-build-btn", text: "重建索引" });
            rb.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); void this.rebuildRagThenSearch(); });
        } else if (res.dirty) {
            const warn = body.createDiv({ cls: "qf-rag-stale qf-rag-dirty" });
            warn.createSpan({ text: "文章或元数据有改动，索引可能不是最新（本次直接用现有索引检索）。" });
            const rb = warn.createEl("button", { cls: "qf-rag-build-btn", text: "重建RAG" });
            rb.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); void this.rebuildRagThenSearch(); });
        }
        const list = res.results || [];
        if (!list.length) {
            if (aiPlain && this.aiState !== "idle") {
                this.renderAiAnswerBlock(body);
                body.createDiv({
                    cls: "qf-rag-hint",
                    text: "这次没有查笔记（RAG 关着或未就绪），回答只来自模型自己的知识，没有引用文章。",
                });
                return;
            }
            body.createDiv({
                cls: "qf-empty",
                text: "没有检索到相关内容。换个说法，或检查 RAG 设置里是不是把相关字段 / 范围排除掉了。",
            });
            return;
        }
        body.createDiv({ cls: "qf-rag-count", text: "命中 " + list.length + " 篇（向量 + 关键词融合排序）" });
        /* 回答块：AI 可用时画（loading / done）；刚因连不上而打红的 error 态也要把失败原因留在原地 */
        if (aiUsable || this.aiState !== "idle") this.renderAiAnswerBlock(body);
        /* AI 模式下给命中的文章编号（和模型回答里的 [n] 用同一份 buildAiContext 口径：没片段的文章不占号） */
        const numMap = new Map();
        /* 失败态（error）也保留编号：卡片还是这次检索的那几篇，和失败前的 [n] 保持一致 */
        if ((aiUsable || this.aiState === "error") && !aiPlain) {
            const ctxInfo = buildAiContext(list, { maxNotes: aiCfg.contextNotes, maxChars: aiContextCharBudget(aiCfg) });
            for (const nrec of ctxInfo.notes) numMap.set(nrec.rel, nrec.n);
        }
        for (const r of list) {
            const card = body.createDiv({ cls: "qf-rag-card" });
            try { card.dataset.rel = r.rel || ""; } catch (e) { }
            const name = r.name || String(r.rel || "").split("/").pop().replace(/\.md$/i, "");
            const no = numMap.get(r.rel);
            card.createDiv({ cls: "qf-rag-title", text: (no ? "[" + no + "] " : "") + name });
            const sm = this.ragCardSummary(r);
            if (sm) card.createDiv({ cls: "qf-rag-summary", text: sm });
            card.addEventListener("click", (e) => {
                if (e && e.preventDefault) e.preventDefault();
                this.openRagResult(r);
            });
            this.ragRows.push({ rel: r.rel, el: card, result: r });
        }
    }

    /* 4.22.0 耗时行：只给两段 —— RAG 流程耗时（检索开始到出结果，含模型/索引加载与查询向量编码）
     * 与 AI 主流程耗时（aiMeta.ms：模型作答）；不算总时间。纯 AI 态没有 RAG 那一段。 */
    renderRagTiming(body) {
        const parts = [];
        if (!this.aiPlain && this.ragState === "done") parts.push("RAG " + fmtDuration(this.ragMs));
        if (this.aiState === "loading") parts.push("AI 作答中…");
        else if (this.aiState === "done") parts.push("AI " + fmtDuration(this.aiMeta && this.aiMeta.ms));
        else if (this.aiState === "error") parts.push("AI 失败");
        if (!parts.length) return;
        body.createDiv({ cls: "qf-rag-timing", text: parts.join(" · ") });
    }

    /* AI 回答块（4.18.0）：在命中卡片上方。loading / error / done 三态；idle 不占位。
     * 4.19.0：aiPlain（RAG 关着 / 没就绪的纯模型回答）单独措辞，不写「参考 N 篇」「对应下面卡片」。 */
    renderAiAnswerBlock(body) {
        if (this.aiState === "idle") return;
        const cfg = normalizeAiSettings(this.settings);
        const plain = !!this.aiPlain || !!(this.aiMeta && this.aiMeta.plain);
        const box = body.createDiv({ cls: "qf-ai-answer" });
        if (this.aiState === "loading") {
            box.addClass("is-loading");
            const partial = String(this.aiStreamText || "");
            box.createDiv({ cls: "qf-ai-answer-state", text: (plain
                ? ("本地模型（" + cfg.model + "）正在作答（未查笔记）…")
                : ("本地模型（" + cfg.model + "）正在阅读命中的笔记并作答…")) + (partial ? "（流式输出中）" : "") });
            /* 4.21.0 流式：已经到的部分先画出来（没开流式 / 还没到字时为空） */
            if (partial) {
                const st = box.createDiv({ cls: "qf-ai-answer-body qf-ai-answer-streaming" });
                this.renderAiMarkdown(st, partial);
            }
            box.createDiv({ cls: "qf-ai-answer-hint", text: "首次调用要把模型加载进显存，可能多等几秒；点「清空」可放弃本次等待。" });
            return;
        }
        if (this.aiState === "error") {
            box.addClass("is-error");
            box.createDiv({ cls: "qf-ai-answer-state", text: "AI 回答失败：" + (this.aiError || "未知错误") });
            box.createDiv({ cls: "qf-ai-answer-hint", text: (plain ? "这次是纯 AI 回答（没查笔记），没有检索结果可兜底。" : "下面的 RAG 检索结果照常可用。") + "Ollama 地址、模型名在 设置 → files-diy →「AI 问答（本地 Ollama）」里改，那里也有「测试连接」看本机装了哪些模型。" });
            return;
        }
        if (this.aiState !== "done") return;
        box.addClass("is-done");
        const meta = this.aiMeta || {};
        const head = box.createDiv({ cls: "qf-ai-answer-head" });
        head.createSpan({ cls: "qf-ai-answer-tag", text: "AI 回答" });
        const bits = [];
        if (meta.model) bits.push(meta.model);
        if (plain) bits.push("未查笔记");
        else bits.push("参考 " + (Number(meta.notes) || 0) + " 篇");
        if (meta.truncated) bits.push("片段已截断");
        if (meta.streamed) bits.push("流式");
        head.createSpan({ cls: "qf-ai-answer-meta", text: bits.join(" · ") });
        const copy = head.createEl("button", { cls: "qf-ai-answer-copy", text: "复制" });
        copy.title = "复制 AI 回答";
        copy.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); this.copyAiAnswer(); });
        const regen = head.createEl("button", { cls: "qf-ai-answer-copy qf-ai-answer-regen", text: "重新生成" });
        regen.title = "用同一批笔记片段再答一次（不重新检索）";
        regen.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); this.regenerateAiAnswer(); });
        const content = box.createDiv({ cls: "qf-ai-answer-body" });
        this.renderAiMarkdown(content, this.aiAnswer);
        if (meta.thinking) {
            const det = box.createEl("details", { cls: "qf-ai-answer-think" });
            det.createEl("summary", { text: "查看思考过程（模型草稿，仅供参考）" });
            const tb = det.createDiv({ cls: "qf-ai-answer-think-body" });
            this.renderAiMarkdown(tb, meta.thinking);
        }
        box.createDiv({ cls: "qf-ai-answer-hint", text: plain
            ? "这次没有查笔记（RAG 关着或未就绪），回答没有引用文章；想让它照笔记答，打开顶栏 RAG 开关再问。"
            : "模型只看了下面这几篇的片段；回答里的 [数字] 对应下面卡片的编号，点卡片可打开原文核对。" });
    }
}

/* ---------------- 删除确认 ----------------
 * 删除是不可逆的，所以每次都在这里停一下：写清楚「删哪个路径」「几篇笔记几个附件」
 * 「files 也一起没了」，确认按钮才是红色警告样式。 */

/* ---------------- 「让 AI 建议目录」弹窗 ----------------
 * 纯离线：只生成文本、解析回填，**不发任何网络请求、不读 API Key**。
 * 流程（上下单列四步）：① 粘贴正文（或把 .md 临时拖进来，读完即销毁）→ ② 起个名字（自动取 H1）→
 *       ③ 复制提示词 + 目录结构 + 正文贴到网页版 AI → ④ 把 AI 回的「路径: …」粘回来 →
 *       点「在这个目录新建笔记」，走的是和右键新建同一条 openNewBar 路径。
 */
/* 顶部「复制」按钮的固定文案：提示词 + 目录结构 + 粘贴的 md 正文，一起复制 */
const AI_COPY_BTN_TEXT = "复制提示词 + 目录结构 + 粘贴的 md 正文";

class AiSuggestModal extends obsidian_1.Modal {
    constructor(app, panel) {
        super(app);
        this.panel = panel;
        this.withNotes = panel.settings.aiPromptWithNotes === true;
        this.prompt = null;
        this.textEl = null;
        this.statEl = null;
        this.answerEl = null;
        this.resultEl = null;
        this.openBtn = null;
        this.footHintEl = null;       // 吸底行的「→ 目标目录」摘要
        this.bodyEl = null;           // 正文框（第一步：直接粘 md，或把 .md 临时拖进来）
        this.bodyStatEl = null;
        this.clearBodyBtn = null;
        this.uploadBtn = null;        // 「临时上传」：只取文本，读完销毁
        this.fileInput = null;        // 中转用的隐藏 input：读完清空 value，不持有 File
        this.article = null;          // { name, text } —— 由 bodyEl 的内容派生（name 恒为空串）
        this._autoName = "";          // 上一次由 H1 自动填进名字框的值
        this._autoEdited = false;     // 用户手动改过名字后就不再自动覆盖
        this._dirsCache = null;       // indexDirs() 的缓存
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        if (modalEl && modalEl.addClass) modalEl.addClass("qf-ai-modal");
        contentEl.empty();
        contentEl.addClass("qf-ai");
        contentEl.createEl("h3", { text: "新建笔记 · 让 AI 建议目录" });
        contentEl.createEl("p", {
            cls: "setting-item-description",
            text: "插件不联网、不调模型。从上到下四步：① 粘贴正文（可选，也可把 .md 临时拖进来）→ ② 起个名字（粘了正文会自动取 H1）→ " +
                "③ 复制提示词 + 目录结构 + 正文去问 AI → ④ 把 AI 回的那两行粘回来，点底部「在这个目录新建笔记」即落盘。",
        });

        /* ================= 上下单列，一共四步 =================
         * ① 粘贴正文 → ② 起个名字 → ③ 复制提示词 + 目录结构 + 正文 → ④ 粘回 AI 的路径。
         * 不再左右分栏：一列从上往下顺着做，不用在「问 AI」和「写这篇」两栏之间来回找。 */
        this._autoName = "";
        this._autoEdited = false;

        /* ================= ① 粘贴正文（可选） ================= */
        const step1 = contentEl.createDiv({ cls: "qf-ai-step" });
        const head1 = step1.createDiv({ cls: "qf-ai-step-head" });
        head1.createSpan({ cls: "qf-ai-step-no", text: "1" });
        head1.createSpan({ cls: "qf-ai-step-title", text: "粘贴正文（可选）" });

        /* 工具行：提示 + 字数 + 「临时上传」+「清空」挤在同一行，不单独占行 */
        const bodyHead = step1.createDiv({ cls: "qf-ai-body-head" });
        bodyHead.createSpan({ cls: "qf-ai-body-hint", text: "直接粘 md，或把 .md 拖进来" });
        this.bodyStatEl = bodyHead.createSpan({ cls: "qf-ai-body-stat", text: "还没粘：只建一篇空模板" });
        this.uploadBtn = bodyHead.createEl("button", { cls: "qf-ai-body-pick", text: "临时上传" });
        this.clearBodyBtn = bodyHead.createEl("button", { cls: "qf-ai-body-pick", text: "清空" });

        this.bodyEl = step1.createEl("textarea", { cls: "qf-ai-body" });
        this.bodyEl.spellcheck = false;
        this.bodyEl.placeholder =
            "把正文 md 粘进这里（Ctrl+V），或把本地 .md 拖进来临时读取（读完即销毁，不会存进库）。\n" +
            "不粘也行 —— 那就只建一篇 14 键的空模板。";
        this.bodyEl.addEventListener("input", () => this.onBodyInput());
        /* 拖入文件 = 临时上传：只取文本，读完把 File 丢干净 */
        this.bodyEl.addEventListener("dragover", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            if (this.bodyEl && this.bodyEl.addClass) this.bodyEl.addClass("is-dragover");
        });
        this.bodyEl.addEventListener("dragleave", () => {
            if (this.bodyEl && this.bodyEl.removeClass) this.bodyEl.removeClass("is-dragover");
        });
        this.bodyEl.addEventListener("drop", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            if (this.bodyEl && this.bodyEl.removeClass) this.bodyEl.removeClass("is-dragover");
            const f = this.pickTempFile(e && e.dataTransfer);
            if (f) this.readTempFile(f);
        });

        /* 中转 input 藏起来，只留一个小按钮；读完立刻 value = ""（销毁 File 引用） */
        this.fileInput = step1.createEl("input", { cls: "qf-ai-file-input" });
        this.fileInput.type = "file";
        this.fileInput.accept = ".md,.markdown,.txt,text/markdown,text/plain";
        this.uploadBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            if (this.fileInput && this.fileInput.click) this.fileInput.click();
        });
        this.clearBodyBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.destroyUpload();
            this.setArticle(null);
        });
        this.fileInput.addEventListener("change", () => this.readArticleFile());

        this.setArticle(null);

        /* ================= ② 起个名字 ================= */
        const step2 = contentEl.createDiv({ cls: "qf-ai-step" });
        const head2 = step2.createDiv({ cls: "qf-ai-step-head" });
        head2.createSpan({ cls: "qf-ai-step-no", text: "2" });
        head2.createSpan({ cls: "qf-ai-step-title", text: "起个名字" });
        const nameRow = step2.createDiv({ cls: "qf-ai-name" });
        nameRow.createSpan({ cls: "qf-ai-name-lab", text: "笔记名" });
        this.nameEl = nameRow.createEl("input", { cls: "qf-ai-name-input", type: "text" });
        this.nameEl.placeholder = "粘了正文会自动取 H1；写完按回车即建";
        this.nameEl.addEventListener("keydown", (e) => {
            if (e.key === "Enter") { e.preventDefault(); this.pick(); }
        });
        this.nameEl.addEventListener("input", () => {
            const v = String(this.nameEl.value || "").trim();
            this._autoEdited = !!v && v !== this._autoName;
        });

        /* ================= ③ 复制提示词 + 目录结构 + 粘贴的 md 正文 ================= */
        const step3 = contentEl.createDiv({ cls: "qf-ai-step" });
        const head3 = step3.createDiv({ cls: "qf-ai-step-head" });
        head3.createSpan({ cls: "qf-ai-step-no", text: "3" });
        head3.createSpan({ cls: "qf-ai-step-title", text: "复制提示词 + 目录结构 + 粘贴的 md 正文，去问 AI" });

        /* 一行：左边复制按钮，右边紧挨着「带上已有文章名」（不再单独占一行）；没有「只复制目录结构」 */
        const bar = step3.createDiv({ cls: "qf-ai-btns qf-ai-btns-copy" });
        const copy = bar.createEl("button", { cls: "mod-cta", text: AI_COPY_BTN_TEXT });
        this.copyBtn = copy;
        copy.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.copy(this.payload());
        });
        const optRow = bar.createDiv({ cls: "qf-ai-opt qf-ai-opt-inline" });
        const lab = optRow.createEl("label");
        const cb = lab.createEl("input");
        cb.type = "checkbox";
        cb.checked = this.withNotes;
        this.notesCb = cb;
        lab.createSpan({ text: "带上已有文章名（判断更准、更费 token；默认关）" });
        cb.addEventListener("change", () => {
            this.withNotes = !!cb.checked;
            try {
                this.panel.settings.aiPromptWithNotes = this.withNotes;
                this.panel.plugin.saveSettings();
            } catch (e) { }
            this.renderPrompt();
            this.previewAnswer();
        });

        this.statEl = step3.createDiv({ cls: "qf-ai-stat" });
        this.textEl = step3.createEl("textarea", { cls: "qf-ai-text" });
        this.textEl.readOnly = true;
        this.textEl.spellcheck = false;
        /* 不抢焦点：这是只读预览，focus 它会把光标丢进 2 万字的中间，
         * 接着敲键毫无反应，这就是「点了不跟手」的来源之一。 */

        /* ================= ④ 把 AI 的「路径:」粘回来 ================= */
        const step4 = contentEl.createDiv({ cls: "qf-ai-step" });
        const head4 = step4.createDiv({ cls: "qf-ai-step-head" });
        head4.createSpan({ cls: "qf-ai-step-no", text: "4" });
        head4.createSpan({ cls: "qf-ai-step-title", text: "把 AI 的「路径:」粘回来" });

        /* 回填：把 AI 的回答整段粘进来就行，解析器只认「路径:」那一行 */
        this.answerEl = step4.createEl("textarea", { cls: "qf-ai-answer" });
        this.answerEl.addEventListener("input", () => this.previewAnswer());
        const answerRow = step4.createDiv({ cls: "qf-ai-answer-foot" });
        this.resultEl = answerRow.createDiv({ cls: "qf-ai-result" });
        this.copyDirBtn = answerRow.createEl("button", { text: "复制目录路径" });
        this.copyDirBtn.addEventListener("click", () => {
            const s = this.suggested();
            if (s) this.copy(s.path, "目录路径已复制");
            else new obsidian_1.Notice("先粘回 AI 给出的路径");
        });

        /* ================= 吸底：目标目录 + 落盘按钮 =================
         * 四步竖排，按钮必须一直贴在视口底部；左边顺手把「要建到哪」再写一遍。 */
        const foot = contentEl.createDiv({ cls: "qf-ai-foot" });
        const footRow = foot.createDiv({ cls: "qf-ai-foot-row" });
        this.footHintEl = footRow.createDiv({ cls: "qf-ai-result qf-ai-foot-hint" });
        const bar2 = footRow.createDiv({ cls: "qf-ai-btns qf-ai-foot-btns" });
        this.openBtn = bar2.createEl("button", { cls: "mod-cta", text: "在这个目录新建笔记" });
        this.openBtn.disabled = true;
        this.openBtn.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.pick();
        });
        const close = bar2.createEl("button", { text: "关闭" });
        close.addEventListener("click", () => this.close());

        this.renderPrompt();
        this.previewAnswer();
    }

    renderPrompt() {
        try { this.panel.index.ensure(); } catch (e) { }
        this.prompt = buildDirPrompt(this.panel.index, { withNotes: this.withNotes });
        const payload = this.payload();
        if (this.textEl) this.textEl.value = payload;
        if (this.statEl) {
            const nm = sanitizeNoteName(this.nameEl && this.nameEl.value);
            this.statEl.setText(
                "目录 " + this.prompt.folders + " 个 · " +
                (this.withNotes ? "含 " + this.prompt.notes + " 篇文章名 · " : "不带文章名 · ") +
                "全文 " + payload.length.toLocaleString("zh-CN") + " 字" +
                (this.article ? " · 含正文" + (nm ? "（" + nm + "）" : "") : "")
            );
        }
        if (this.copyBtn) this.copyBtn.setText(AI_COPY_BTN_TEXT);
        if (this.answerEl) {
            const tmpl = this.prompt.root ? this.prompt.root + "/分类/子目录" : "分类/子目录";
            this.answerEl.placeholder = "路径: " + tmpl + "\n理由: …";
        }
    }

    /* 复制出去的整段：提示词 + 结构（+ 正文，粘的或临时上传的都一样） */
    payload() {
        const base = this.prompt ? this.prompt.text : "";
        if (!this.article) return base;
        /* 正文没有独立身份（粘贴/临时上传都不留文件名），昵称就用第二步的名字告诉 AI 这是什么 */
        const name = sanitizeNoteName(this.nameEl && this.nameEl.value);
        return base + (name ? "\n\n【我的文章】文件名：" + name : "\n\n【我的文章】") + "\n\n" +
            String(this.article.text || "").replace(/\r\n?/g, "\n").trim();
    }

    /* 正文只有一个来源：bodyEl 那个框。临时上传的文件读完只取文本填进这个框，
     * File 对象立刻销毁（不记文件名、不入库）；不传 a = 清空。 */
    setArticle(a) {
        const text = a ? String(a.text || "") : "";
        this.article = text.trim() ? { name: "", text } : null;
        if (this.bodyEl) this.bodyEl.value = text;
        /* 笔记名默认取正文里的 # 标题；没有 H1 时退回文件名（仅临时上传时传进来） */
        const fallback = a && a.name ? String(a.name).replace(/\.(md|markdown|txt)$/i, "") : "";
        this.autoFillName(text, fallback);
        this.syncBody();
        this.renderPrompt();
        this.previewAnswer();
    }

    /* 正文粘进来 / 读进来后，立刻用第一个 `# 标题` 当笔记名；用户手动改过就不再覆盖 */
    autoFillName(text, fallback) {
        if (!this.nameEl) return;
        const cur = String(this.nameEl.value || "").trim();
        if (cur && cur !== this._autoName) return; // 用户自己写过名字，不动
        if (this._autoEdited && cur) return;
        const src = String(text || "");
        const m = /^#[ \t]+(.+)$/m.exec(src.slice(0, 800));
        const picked = sanitizeNoteName(m ? m[1] : (fallback || "")) || "";
        if (picked) {
            this.nameEl.value = picked;
            this._autoName = picked;
        } else if (cur && cur === this._autoName) {
            /* 原来自动填的名字是上一篇的，新内容里既没 H1 也没文件名 -> 清掉，免得张冠李戴 */
            this.nameEl.value = "";
            this._autoName = "";
        }
    }

    /* 在框里敲/粘：即时刷新字数、复制文本、按钮与名字 */
    onBodyInput() {
        const text = this.bodyEl ? String(this.bodyEl.value || "") : "";
        this.article = text.trim() ? { name: "", text } : null;
        this.autoFillName(text, "");
        this.syncBody();
        this.renderPrompt();
        this.previewAnswer();
    }

    /* 正文框上方那行小字：「还没粘」/「1,234 字」；空的时候「清空」也不占位 */
    syncBody() {
        const text = this.bodyEl ? String(this.bodyEl.value || "") : "";
        const n = text.trim().length;
        if (this.bodyStatEl) {
            this.bodyStatEl.setText(!n
                ? "还没粘：只建一篇空模板"
                : n.toLocaleString("zh-CN") + " 字");
        }
        if (this.clearBodyBtn) this.clearBodyBtn.style.display = n ? "" : "none";
    }

    /* 从拖放事件里挑出第一个可读文件 */
    pickTempFile(dt) {
        const files = dt && dt.files;
        if (!files || !files.length) return null;
        return files[0];
    }

    /* 按钮「临时上传」选中的文件走这里 */
    readArticleFile() {
        const f = this.fileInput && this.fileInput.files && this.fileInput.files[0];
        if (!f) return;
        this.readTempFile(f);
    }

    /* 临时上传：只取文本、读完就销毁 —— 不把文件复制进库，也不保留 File / 文件名。 */
    readTempFile(f) {
        if (!f) return;
        const fname = String(f.name || "文章.md");
        if (!/\.(md|markdown|txt)$/i.test(fname)) {
            new obsidian_1.Notice("只收 .md / .markdown / .txt，一次一个文件");
            this.destroyUpload();
            return;
        }
        const done = (text) => {
            /* 框里已经有内容时，临时上传会替换掉它 —— 说一声，别静默覆盖 */
            if (this.bodyEl && String(this.bodyEl.value || "").trim()) {
                new obsidian_1.Notice("已用临时上传的「" + fname + "」替换正文框里原有的内容");
            }
            const n = String(text || "").length;
            this.setArticle({ name: fname, text: String(text || "") });
            this.destroyUpload();
            new obsidian_1.Notice("已临时读取「" + fname + "」：" + n.toLocaleString("zh-CN") + " 字；文件已销毁，不会存进库");
        };
        const fail = () => {
            this.destroyUpload();
            new obsidian_1.Notice("读不了这个文件，换个编码试试");
        };
        try {
            if (typeof FileReader === "function") {
                const fr = new FileReader();
                fr.onload = () => {
                    const r = fr.result;
                    fr.onload = null;
                    fr.onerror = null;
                    done(r);
                };
                fr.onerror = fail;
                fr.readAsText(f, "utf-8");
                return;
            }
        } catch (e) { }
        if (typeof f.text === "function") f.text().then((t) => done(t), fail);
        else fail();
    }

    /* 销毁上传中转：清空 input.value 让浏览器释放 File，不持有任何文件对象 */
    destroyUpload() {
        try { if (this.fileInput) this.fileInput.value = ""; } catch (e) { }
        this._tempFile = null;
    }

    /* 解析当前粘进来的回答；没有路径就返回 null（按钮保持禁用） */
    suggested() {
        const text = (this.answerEl && this.answerEl.value) || "";
        const p = parseSuggestedDir(text, this.panel.index.roots);
        if (!p.path) return null;
        const dirs = this.indexDirs();
        /* AI 的写法先对回库里的真名，再判断存不存在 */
        const fixed = resolveDirAgainst(p.path, dirs);
        const path = fixed.path || p.path;
        const root = String(this.panel.index.roots[0] || "");
        const rel = root && path.indexOf(root + "/") === 0 ? path.slice(root.length + 1) : path;
        return { path, rel, isFile: p.isFile, exists: this.dirExists(path, dirs), fixes: fixed.fixes };
    }

    /* 索引里出现过的所有目录（含各级父目录），相对库根的完整路径。
     * 弹窗开着的时候每次输入都会问一次（previewAnswer），所以缓存一份：
     * 768 篇走三遍父目录不算贵，但没必要一个字算一遍。 */
    indexDirs() {
        if (this._dirsCache) return this._dirsCache;
        const all = new Set();
        for (const it of this.panel.index.items) {
            let d = it.dirRel;
            while (d) {
                all.add(d);
                const cut = d.lastIndexOf("/");
                d = cut < 0 ? "" : d.slice(0, cut);
            }
        }
        this._dirsCache = all;
        return all;
    }

    /* 目录在不在库里：先问 vault（真机有目录对象），再用索引里的目录前缀兜底（测试/未落盘的目录） */
    dirExists(path, dirs) {
        const vault = this.app.vault;
        try {
            if (vault && typeof vault.getAbstractFileByPath === "function" && vault.getAbstractFileByPath(path)) return true;
        } catch (e) { }
        return (dirs || this.indexDirs()).has(path);
    }

    previewAnswer() {
        const s = this.suggested();
        if (!s) {
            if (this.resultEl) {
                this.resultEl.setText("还没识别到路径。把 AI 的回答整段粘进来，或直接写一行「路径: 分类/子目录」。");
                this.resultEl.removeClass("is-ok");
                this.resultEl.removeClass("is-new");
            }
            /* 吸底那行的提示要跟着变：按钮为什么点不了，得写在按钮旁边 */
            if (this.footHintEl) {
                this.footHintEl.setText("先做第 3 步：复制提示词去问 AI，再把「路径:」粘回来");
                this.footHintEl.removeClass("is-ok");
                this.footHintEl.removeClass("is-new");
            }
            if (this.openBtn) this.openBtn.disabled = true;
            return;
        }
        const notes = [s.exists ? "已存在" : "新目录，新建时会自动创建"];
        /* 写法被纠正过就说清楚，别让人以为库里真有个带空格的目录 */
        if (s.fixes && s.fixes.length) {
            notes.push("按库里写法纠正：" + s.fixes.map((f) => f.from + " → " + f.to).join("，"));
        }
        if (s.isFile) notes.push("AI 给的是文件路径，已取它所在目录");
        if (this.article) notes.push("正文用 " + (sanitizeNoteName(this.nameEl && this.nameEl.value) || "粘贴的内容"));
        this.resultEl.setText("→ 目标目录：" + (s.rel || s.path) + "（" + notes.join("；") + "）");
        this.resultEl.removeClass("is-ok");
        this.resultEl.removeClass("is-new");
        this.resultEl.addClass(s.exists ? "is-ok" : "is-new");
        if (this.footHintEl) {
            this.footHintEl.setText("→ " + (s.rel || s.path) + (s.exists ? "" : "（新目录）"));
            this.footHintEl.removeClass("is-ok");
            this.footHintEl.removeClass("is-new");
            this.footHintEl.addClass(s.exists ? "is-ok" : "is-new");
        }
        if (this.openBtn) this.openBtn.disabled = false;
    }

    async pick() {
        const s = this.suggested();
        if (!s) { new obsidian_1.Notice("先粘回 AI 给出的路径"); return; }
        const name = sanitizeNoteName(this.nameEl && this.nameEl.value);
        if (!name) {
            new obsidian_1.Notice("先写个笔记名");
            if (this.resultEl) this.resultEl.setText("↑ 还差一个笔记名：第 2 步「起个名字」那里写了再按回车。");
            if (this.nameEl && this.nameEl.focus) this.nameEl.focus();
            return;
        }
        if (this.openBtn) { this.openBtn.disabled = true; this.openBtn.setText("创建中…"); }
        try {
            const built = this.article
                ? buildImportedNote(this.article.text, name, new Date(), this.panel.plugin.tokenOpts())
                : null;
            await this.panel.createNoteAt(s.path, name, built ? built.content : undefined, built ? built.metadata : undefined);
            this.close();
        } catch (e) {
            const msg = e && e.message ? e.message : String(e);
            new obsidian_1.Notice("创建失败：" + msg);
            if (this.resultEl) this.resultEl.setText("创建失败：" + msg);
        } finally {
            if (this.openBtn) { this.openBtn.disabled = false; this.openBtn.setText("在这个目录新建笔记"); }
        }
    }

    copy(text, msg) {
        const done = (ok) => new obsidian_1.Notice(ok ? (msg || "已复制，贴到网页版 AI 里") : "复制失败，请手动全选复制");
        try {
            if (typeof navigator !== "undefined" && navigator && navigator.clipboard && navigator.clipboard.writeText) {
                const p = navigator.clipboard.writeText(text);
                if (p && typeof p.then === "function") p.then(() => done(true), () => done(false));
                else done(true);
                return;
            }
        } catch (e) { }
        done(false);
    }

    onClose() {
        this.destroyUpload();
        this.contentEl.empty();
    }
}

/* 打包导出时选产物目录的弹窗：每次打开都把上次/默认目录填好，可直接改路径 */
class ExportPathModal extends obsidian_1.Modal {
    constructor(app, opts) {
        super(app);
        this.opts = opts || {};
        this.inputEl = null;
        this.okBtn = null;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        const o = this.opts;
        if (modalEl && modalEl.addClass) modalEl.addClass("qf-export-modal");
        contentEl.empty();
        contentEl.addClass("qf-export");
        contentEl.createEl("h3", { text: o.title || "打包导出" });
        if (o.summary) contentEl.createEl("p", { cls: "qf-export-summary", text: o.summary });
        contentEl.createEl("p", {
            cls: "qf-export-hint",
            text: "输出目录（绝对路径；填相对路径时以库根为基准）。这次填的目录会记成下次的默认。",
        });
        const input = (this.inputEl = contentEl.createEl("input", {
            type: "text", cls: "qf-export-input", attr: { spellcheck: "false" },
        }));
        input.value = o.defaultDir || "";
        input.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") {
                if (e.preventDefault) e.preventDefault();
                this.submit();
            }
        });
        if (o.targetPreview) contentEl.createEl("p", { cls: "qf-export-target", text: o.targetPreview });
        const bar = contentEl.createDiv({ cls: "qf-confirm-btns" });
        const cancel = bar.createEl("button", { text: "取消" });
        cancel.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.close();
        });
        const ok = (this.okBtn = bar.createEl("button", { cls: "mod-cta", text: o.confirmText || "开始导出" }));
        ok.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.submit();
        });
        if (typeof input.focus === "function") input.focus();
    }

    submit() {
        const dir = String(this.inputEl ? this.inputEl.value : "").trim();
        const o = this.opts;
        this.close();
        if (typeof o.onConfirm === "function") {
            Promise.resolve(o.onConfirm(dir)).catch((err) => new obsidian_1.Notice("导出失败：" + ((err && err.message) || err)));
        }
    }

    onClose() {
        this.contentEl.empty();
    }
}

/* ---------------- RAG 设置弹窗（4.8.0） ----------------
 * 自定义索引哪些元数据字段 / 取值范围：
 *   status / visibility / AI_freshness：不扫描 / 都看 / 只看某一个值
 *   created / AI_last_verified：不看 / 看（不限时间）/ 只看最近 N 天
 *   AI_technical_depth：不看 / 都看 / 自定义 min~max
 *   其余字段（token_count / AI_title / AI_tags / AI_freshness_note / 摘要 / 点评 / 问答）：不看 / 看
 * 保存写 settings.ragSettings（normalize 后的完整对象）；「保存并更新索引」顺手按新设置增量更新索引。 */
const RAG_FIELD_LABELS = {
    status: "status · 完成状态",
    visibility: "visibility · 可见性",
    created: "created · 创建时间",
    token_count: "token_count · 篇幅（token 数）",
    AI_last_verified: "AI_last_verified · 复检时间",
    AI_title: "AI_title · AI 标题",
    AI_tags: "AI_tags · AI 标签",
    AI_freshness: "AI_freshness · 时效",
    AI_technical_depth: "AI_technical_depth · 技术深度",
    AI_freshness_note: "AI_freshness_note · 时效说明",
    AI_summary_short: "AI_summary_short · 短摘要",
    AI_summary_long: "AI_summary_long · 长摘要",
    AI_take: "AI_take · 点评",
    AI_qa: "AI_qa · 面试问答",
};

class RagSettingsModal extends obsidian_1.Modal {
    constructor(app, plugin, lib, onDone) {
        super(app);
        this.plugin = plugin;
        this.lib = lib;
        this.onDone = onDone;
        this.rows = [];
        this.topKInput = null;
        this.state = null;
        this.errEl = null;
    }

    modeLabel(key, mode) {
        if (mode === "skip") return "不扫描";
        if (mode === "all") return (key === "created" || key === "AI_last_verified" || key === "AI_technical_depth") ? "都看（不限范围）" : "都看";
        if (mode === "range") return key === "AI_technical_depth" ? "自定义范围" : "只看最近 N 天";
        return "只看「" + mode + "」";
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        if (modalEl && modalEl.addClass) modalEl.addClass("qf-rag-set-modal");
        contentEl.empty();
        if (typeof contentEl.addClass === "function") contentEl.addClass("qf-rag-set");
        contentEl.createEl("h3", { text: "RAG 设置" });
        contentEl.createEl("p", {
            cls: "qf-export-hint",
            text: "选择哪些元数据字段参与检索、以及纳入索引的范围。设为「不扫描」的字段既不进元数据块、也不参与筛选；改动后要更新索引（只重算变了的块，未变的块直接复用向量）。",
        });
        const lib = this.lib;
        this.state = lib.normalizeRagSettings((this.plugin && this.plugin.settings && this.plugin.settings.ragSettings) || undefined);
        const wrap = contentEl.createDiv({ cls: "qf-rag-set-rows" });
        for (const key of lib.FIELD_KEYS) {
            const field = this.state.fields[key] || { mode: "all" };
            const row = wrap.createDiv({ cls: "qf-rag-set-row" });
            try { row.dataset.key = key; } catch (e) { }
            row.createDiv({ cls: "qf-rag-set-label", text: RAG_FIELD_LABELS[key] || key });
            const ctl = row.createDiv({ cls: "qf-rag-set-ctl" });
            const sel = ctl.createEl("select", { cls: "qf-meta-input qf-rag-set-select" });
            const allowed = lib.FIELD_MODES[key] || ["skip", "all"];
            for (const mode of allowed) {
                const op = sel.createEl("option", { text: this.modeLabel(key, mode), value: mode });
                try { op.value = mode; } catch (e) { }
            }
            sel.value = allowed.indexOf(field.mode) >= 0 ? field.mode : "all";
            const rec = { key, sel, row, extra: null, daysInput: null, minInput: null, maxInput: null };
            sel.addEventListener("change", () => {
                this.state.fields[key].mode = String(sel.value || "all");
                this.syncExtra(rec);
            });
            if (key === "created" || key === "AI_last_verified") {
                const box = ctl.createDiv({ cls: "qf-rag-set-extra" });
                box.createSpan({ text: "最近 " });
                const di = box.createEl("input", { type: "number", cls: "qf-export-input qf-rag-num", attr: { min: "1", max: "3650", step: "1" } });
                di.value = String(Math.max(1, Math.round(Number(field.days) || (key === "AI_last_verified" ? 100 : 90))));
                box.createSpan({ text: " 天" });
                di.addEventListener("input", () => {
                    const n = Number(String(di.value).trim());
                    if (isFinite(n) && n > 0) this.state.fields[key].days = Math.round(n);
                });
                rec.extra = box;
                rec.daysInput = di;
            } else if (key === "AI_technical_depth") {
                const box = ctl.createDiv({ cls: "qf-rag-set-extra" });
                box.createSpan({ text: "深度 " });
                const lo = box.createEl("input", { type: "number", cls: "qf-export-input qf-rag-num", attr: { min: "0", max: "100", step: "1" } });
                lo.value = String(field.min != null ? field.min : 0);
                box.createSpan({ text: " ~ " });
                const hi = box.createEl("input", { type: "number", cls: "qf-export-input qf-rag-num", attr: { min: "0", max: "100", step: "1" } });
                hi.value = String(field.max != null ? field.max : 100);
                lo.addEventListener("input", () => { const n = Number(String(lo.value).trim()); if (isFinite(n)) this.state.fields[key].min = n; });
                hi.addEventListener("input", () => { const n = Number(String(hi.value).trim()); if (isFinite(n)) this.state.fields[key].max = n; });
                rec.extra = box;
                rec.minInput = lo;
                rec.maxInput = hi;
            }
            this.rows.push(rec);
            this.syncExtra(rec);
        }
        /* 返回篇数 topK */
        const tkRow = wrap.createDiv({ cls: "qf-rag-set-row" });
        try { tkRow.dataset.key = "topK"; } catch (e) { }
        tkRow.createDiv({ cls: "qf-rag-set-label", text: "topK · 检索返回篇数" });
        const tkCtl = tkRow.createDiv({ cls: "qf-rag-set-ctl" });
        const tk = tkCtl.createEl("input", { type: "number", cls: "qf-export-input qf-rag-num", attr: { min: "1", max: "30", step: "1" } });
        tk.value = String(Math.max(1, Math.round(Number(this.state.topK) || 8)));
        this.topKInput = tk;

        this.errEl = contentEl.createDiv({ cls: "qf-export-err" });
        const bar = contentEl.createDiv({ cls: "qf-confirm-btns qf-rag-set-btns" });
        const cancel = bar.createEl("button", { text: "取消" });
        cancel.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); this.close(); });
        const saveOnly = bar.createEl("button", { text: "保存" });
        saveOnly.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); void this.submit(false); });
        const saveRebuild = bar.createEl("button", { cls: "mod-cta", text: "保存并更新索引" });
        saveRebuild.addEventListener("click", (e) => { if (e && e.preventDefault) e.preventDefault(); void this.submit(true); });
        this.saveBtn = saveOnly;
        this.saveRebuildBtn = saveRebuild;
        this.cancelBtn = cancel;
    }

    syncExtra(rec) {
        if (!rec || !rec.extra) return;
        const show = rec.sel.value === "range";
        try { rec.extra.style.display = show ? "" : "none"; } catch (e) { }
    }

    /* 把 DOM 里的值收进 state；返回错误文案（"" = 通过） */
    collect() {
        for (const rec of this.rows || []) {
            const f = this.state && this.state.fields ? this.state.fields[rec.key] : null;
            if (!f) continue;
            f.mode = String((rec.sel && rec.sel.value) || f.mode);
            if (rec.daysInput) {
                const raw = String(rec.daysInput.value == null ? "" : rec.daysInput.value).trim();
                const n = Number(raw);
                if (!/^\d+$/.test(raw) || !isFinite(n) || n < 1 || n > 3650) {
                    return "「" + (RAG_FIELD_LABELS[rec.key] || rec.key) + "」的天数要填 1~3650 的整数";
                }
                f.days = Math.round(n);
            }
            if (rec.minInput || rec.maxInput) {
                const ar = String(rec.minInput && rec.minInput.value != null ? rec.minInput.value : "").trim();
                const br = String(rec.maxInput && rec.maxInput.value != null ? rec.maxInput.value : "").trim();
                const a = Number(ar), b = Number(br);
                if (!ar || !br || !isFinite(a) || !isFinite(b) || a < 0 || b < 0 || a > 100 || b > 100) {
                    return "技术深度范围要填 0~100 的数字";
                }
                if (a > b) return "技术深度范围：下限不能大于上限";
                f.min = a; f.max = b;
            }
        }
        if (this.topKInput) {
            const raw = String(this.topKInput.value == null ? "" : this.topKInput.value).trim();
            const n = Number(raw);
            if (!/^\d+$/.test(raw) || !isFinite(n) || n < 1 || n > 30) return "返回篇数 topK 要填 1~30 的整数";
            this.state.topK = Math.round(n);
        }
        return "";
    }

    async submit(rebuild) {
        const err = this.collect();
        if (err) { if (this.errEl) this.errEl.setText(err); return false; }
        if (!this.plugin || !this.plugin.settings) return false;
        const norm = this.lib.normalizeRagSettings(this.state);
        this.plugin.settings.ragSettings = norm;
        try { await this.plugin.saveSettings(); } catch (e) { console.warn("[files-diy] 保存 RAG 设置失败", e); }
        if (typeof this.plugin.markRagDirty === "function") this.plugin.markRagDirty();
        else this.plugin._ragDirty = true;
        new obsidian_1.Notice(rebuild ? "RAG 设置已保存 · 开始更新索引" : "RAG 设置已保存");
        if (typeof this.onDone === "function") { try { this.onDone({ rebuild: !!rebuild }); } catch (e) { } }
        this.close();
        return true;
    }

    onClose() {
        this.contentEl.empty();
    }
}

/* 「复检 N 天未审查文章数据」的 N 编辑弹窗：默认 100，改完写进 settings 持久化 */
class RecheckDaysModal extends obsidian_1.Modal {
    constructor(app, plugin, onDone) {
        super(app);
        this.plugin = plugin;
        this.onDone = onDone;
        this.inputEl = null;
        this.errEl = null;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        if (modalEl && modalEl.addClass) modalEl.addClass("qf-recheck-modal");
        contentEl.empty();
        contentEl.createEl("h3", { text: "复检天数" });
        contentEl.createEl("p", {
            cls: "qf-export-hint",
            text: "筛出「截止到今天，AI_last_verified 超过 N 天未复检（或从未复检）」的文章。默认 100，改过会一直保留，不会自己变回 100。",
        });
        const input = (this.inputEl = contentEl.createEl("input", {
            type: "number", cls: "qf-export-input", attr: { min: "1", step: "1" },
        }));
        input.value = String(Math.max(1, Math.round(Number(this.plugin && this.plugin.settings && this.plugin.settings.recheckDays) || 100)));
        input.addEventListener("keydown", (e) => {
            if (e && e.key === "Enter") {
                if (e.preventDefault) e.preventDefault();
                void this.submit();
            }
        });
        this.errEl = contentEl.createDiv({ cls: "qf-export-err" });
        const bar = contentEl.createDiv({ cls: "qf-confirm-btns" });
        const cancel = bar.createEl("button", { text: "取消" });
        cancel.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.close();
        });
        const ok = bar.createEl("button", { cls: "mod-cta", text: "保存" });
        ok.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            void this.submit();
        });
        if (typeof input.focus === "function") input.focus();
    }

    async submit() {
        const raw = String(this.inputEl ? this.inputEl.value : "").trim();
        const n = Number(raw);
        if (!/^\d+$/.test(raw) || !Number.isInteger(n) || n < 1 || n > 3650) {
            if (this.errEl) this.errEl.setText("请填 1~3650 的整数天数");
            return;
        }
        if (this.plugin && this.plugin.settings) {
            this.plugin.settings.recheckDays = n;
            try { await this.plugin.saveSettings(); } catch (e) { console.warn("[files-diy] 保存复检天数失败", e); }
            if (typeof this.plugin.refreshViews === "function") this.plugin.refreshViews();
        }
        new obsidian_1.Notice("复检天数已改为 " + n + " 天");
        if (typeof this.onDone === "function") { try { this.onDone(n); } catch (e) { } }
        this.close();
    }

    onClose() {
        this.contentEl.empty();
    }
}

class DeleteConfirmModal extends obsidian_1.Modal {
    constructor(app, opts) {
        super(app);
        this.opts = opts || {};
        this.confirmBtn = null;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        const o = this.opts;
        const stats = o.stats || { md: 0, other: 0, total: 0 };
        if (modalEl && modalEl.addClass) modalEl.addClass("qf-confirm-modal");
        contentEl.empty();
        contentEl.addClass("qf-confirm");
        contentEl.createEl("h3", { text: o.title || "确认删除" });

        const pathLine = contentEl.createEl("p", { cls: "qf-confirm-path" });
        pathLine.createEl("code", { text: o.path });

        const bits = [];
        if (stats.md) bits.push(stats.md + " 篇笔记（.md）");
        if (stats.other) bits.push(stats.other + " 个附件");
        contentEl.createEl("p", {
            cls: "qf-confirm-what",
            text: "将删除" + (o.kind === "folder" ? "整个目录" : "这个文件") +
                (bits.length ? "：" + bits.join(" + ") : ""),
        });

        contentEl.createEl("div", {
            cls: "qf-confirm-warn",
            text: "⚠️ 会连同目录里的 files/（附件 + metadata.json）一起删掉，Obsidian 里没有撤销。文件进系统回收站，需要时去回收站找回。",
        });

        const bar = contentEl.createDiv({ cls: "qf-confirm-btns" });
        const cancel = bar.createEl("button", { text: "取消" });
        cancel.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.close();
        });
        const ok = (this.confirmBtn = bar.createEl("button", { cls: "mod-warning", text: "删除" }));
        ok.title = "删了就没了（进回收站）";
        ok.addEventListener("click", async (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.close();
            if (typeof o.onConfirm === "function") await o.onConfirm();
        });
    }

    onClose() {
        this.contentEl.empty();
    }
}

/* ---------------- 修改文章及其文件夹名字（4.11.0） ----------------
 * 只弹一个输入框：预填旧名字，回车 / 点「改名」提交。
 * 失败原因（重名 / 找不到文件）写在输入框下面，不关窗，方便直接改。 */
class RenameNoteModal extends obsidian_1.Modal {
    constructor(app, opts) {
        super(app);
        this.opts = opts || {};
        this.inputEl = null;
        this.okBtn = null;
        this.errEl = null;
        this._busy = false;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        const o = this.opts;
        if (modalEl && modalEl.addClass) modalEl.addClass("qf-rename-modal");
        contentEl.empty();
        contentEl.addClass("qf-rename");
        contentEl.createEl("h3", { text: "修改文章及其文件夹名字" });
        const pathLine = contentEl.createEl("p", { cls: "qf-rename-path" });
        pathLine.createEl("code", { text: o.notePath || "" });
        contentEl.createEl("p", {
            cls: "qf-rename-hint",
            text: o.sameFolder
                ? "md 文件名和它自己的文章文件夹一起改成新名字（files/ 里的附件 + metadata.json 跟着文件夹走，正文里的链接 Obsidian 会自动改）。"
                : "这个目录不是这篇独有的文章文件夹（里面还有别的笔记或子目录），只改 md 文件名，不动目录。",
        });
        const input = (this.inputEl = contentEl.createEl("input", {
            type: "text",
            cls: "qf-rename-input",
            attr: { spellcheck: "false", autocomplete: "off", placeholder: "新名字" },
        }));
        input.value = o.name || "";
        input.addEventListener("keydown", (e) => {
            if (!e) return;
            if (e.key === "Enter") {
                if (e.preventDefault) e.preventDefault();
                void this.submit();
            } else if (e.key === "Escape") {
                if (e.preventDefault) e.preventDefault();
                this.close();
            }
        });
        input.addEventListener("input", () => { if (this.errEl) this.errEl.setText(""); });
        this.errEl = contentEl.createDiv({ cls: "qf-rename-err" });
        const bar = contentEl.createDiv({ cls: "qf-rename-btns" });
        const cancel = bar.createEl("button", { text: "取消" });
        cancel.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.close();
        });
        const ok = (this.okBtn = bar.createEl("button", { cls: "mod-cta", text: "改名" }));
        ok.title = "Enter 确认";
        ok.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            void this.submit();
        });
        if (input.focus) input.focus();
        if (typeof input.select === "function") input.select();
    }

    async submit() {
        if (this._busy) return;
        const o = this.opts || {};
        const raw = this.inputEl ? this.inputEl.value : "";
        const name = sanitizeNoteName(raw);
        if (!name) {
            if (this.errEl) this.errEl.setText("先写个新名字");
            return;
        }
        /* 名字和 md 一样，但独有文章文件夹的目录名漂移了（目录名 ≠ 笔记名）→ 允许只把文件夹对齐成这个名字 */
        const folderOnly = name === (o.name || "") && !!o.sameFolder && !!o.dirName && o.dirName !== name;
        if (name === (o.name || "") && !folderOnly) {
            if (this.errEl) this.errEl.setText("名字没变");
            return;
        }
        this._busy = true;
        if (this.okBtn) { this.okBtn.disabled = true; this.okBtn.setText("改名中…"); }
        try {
            await o.onSubmit(name);
            this.close();
        } catch (e) {
            const msg = e && e.message ? e.message : String(e);
            if (this.errEl) this.errEl.setText("改名失败：" + msg);
            if (this.okBtn) { this.okBtn.disabled = false; this.okBtn.setText("改名"); }
        } finally {
            this._busy = false;
        }
    }

    onClose() {
        this.contentEl.empty();
    }
}

/* ---------------- 格式校验报告 ----------------
 * 只报告，不改数据：列出「哪篇、哪个键、为什么不合规」。
 * 超长单独一段（写得太长 ≠ 格式坏），并且排在最后，免得把真问题淹了。 */

class FormatReportModal extends obsidian_1.Modal {
    constructor(app, report) {
        super(app);
        this.report = report || { rows: [], totals: { missing: 0, empty: 0, fail: 0, warn: 0 }, bad: 0, scanned: 0 };
        if (!this.report.orphan) {
            this.report.orphan = { status: "pending", rows: [], unowned: [], count: 0, notes: 0 };
        }
        this.closeBtn = null;
        this._closed = false;
    }

    openNoteLink(head, item) {
        const link = head.createEl("a", { text: item.rel });
        link.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            try {
                if (!openNoteFile(this.app, item, false)) this.app.workspace.openLinkText(item.path, "", false);
            } catch (err) { }
        });
    }

    onOpen() {
        this._closed = false;
        const { contentEl, modalEl } = this;
        const r = this.report;
        const o = r.orphan || { status: "pending", rows: [], unowned: [], count: 0, notes: 0 };
        if (modalEl && modalEl.addClass) modalEl.addClass("qf-report-modal");
        contentEl.empty();
        contentEl.addClass("qf-report");
        contentEl.createEl("h3", { text: "格式校验" });

        const t = r.totals;
        const orphanTxt = o.status === "pending"
            ? "孤儿附件 扫描中…"
            : ("孤儿附件 " + (o.count || 0) + " 个" + (o.notes ? "（" + o.notes + " 篇）" : ""));
        contentEl.createEl("p", {
            cls: "qf-report-sum",
            text: "巡检 " + r.scanned + " 篇 · 元数据有问题 " + r.bad + " 篇" +
                "（缺键 " + t.missing + " / 空值 " + t.empty + " / 格式错 " + t.fail +
                " / 超长 " + t.warn + " / 未知键 " + (t.unknown || 0) + "）· " + orphanTxt,
        });
        contentEl.createEl("p", {
            cls: "setting-item-description",
            text: "14 键 = status、visibility、created、token_count + 10 个 AI_ 字段。纯本地正则，不调用 AI、不改文件。超长只提示，不算「格式错」；未知键是「多出来的、插件不认识的键」，同样不算格式错。孤儿附件 = files/ 里没被任何白名单 md 引用的文件（按链接文件名比对），只报告、不删除。",
        });

        if (!r.rows.length) {
            contentEl.createEl("div", { cls: "qf-report-empty", text: "14 键全部合规，没有要处理的。" });
        }

        const list = contentEl.createDiv({ cls: "qf-report-list" });
        for (const row of r.rows) {
            const box = list.createDiv({ cls: "qf-report-item" });
            const head = box.createDiv({ cls: "qf-report-path" });
            this.openNoteLink(head, row.item);
            const issue = row.issues;
            const line = (tag, cls, items, render) => {
                if (!items || !items.length) return;
                const wrap = box.createDiv({ cls: "qf-report-line " + cls });
                wrap.createSpan({ cls: "qf-report-tag", text: tag });
                wrap.createSpan({ cls: "qf-report-body", text: items.map(render).join("；") });
            };
            line("缺键", "is-missing", issue.missing, (k) => k);
            line("空值", "is-empty", issue.empty, (k) => k);
            line("格式错", "is-fail", issue.fail, (x) => x.key + "（" + x.why + "）");
            line("超长", "is-warn", issue.warn, (x) => x.key + "（" + x.why + "）");
            line("未知键", "is-unknown", issue.unknown,
                (x) => (x.near ? x.key + "（是不是 " + x.near + "？）" : x.key + "（插件不认这个键）"));
        }

        /* 孤儿附件：异步扫完才填进来，扫描前这一段是「扫描中…」 */
        contentEl.createEl("h4", { cls: "qf-report-h4", text: "孤儿附件" });
        if (o.status === "pending") {
            contentEl.createEl("div", { cls: "qf-report-empty", text: "正在扫描孤儿附件…" });
        } else if (!o.count) {
            contentEl.createEl("div", { cls: "qf-report-empty", text: "没有孤儿附件：白名单所有 files/ 里的附件都被至少一篇文章引用了。" });
        } else {
            contentEl.createEl("div", {
                cls: "qf-report-orphan-desc",
                text: "共 " + o.count + " 个未被引用的附件（在 " + (o.notes || 0) + " 篇文章的 files/ 里）。只报告、不删除；点路径打开文章，或在面板筛「孤儿附件」后右键该行「打开文件夹目录」去处理。",
            });
            const olist = contentEl.createDiv({ cls: "qf-report-list qf-report-orphan-list" });
            for (const row of o.rows || []) {
                const box = olist.createDiv({ cls: "qf-report-item" });
                const head = box.createDiv({ cls: "qf-report-path" });
                this.openNoteLink(head, row.item);
                const wrap = box.createDiv({ cls: "qf-report-line is-orphan" });
                wrap.createSpan({ cls: "qf-report-tag", text: "孤儿附件" });
                wrap.createSpan({
                    cls: "qf-report-body",
                    text: row.files.map((f) => (f.relInFiles || f.name) + (f.size ? "（" + fmtFileSize(f.size) + "）" : "")).join("；"),
                });
            }
            for (const a of o.unowned || []) {
                const box = olist.createDiv({ cls: "qf-report-item" });
                box.createDiv({ cls: "qf-report-path", text: a.path });
                const wrap = box.createDiv({ cls: "qf-report-line is-orphan" });
                wrap.createSpan({ cls: "qf-report-tag", text: "孤儿附件" });
                wrap.createSpan({ cls: "qf-report-body", text: "目录里没有对应的笔记（" + fmtFileSize(a.size || 0) + "）" });
            }
        }

        const bar = contentEl.createDiv({ cls: "qf-report-btns" });
        const copy = bar.createEl("button", { text: "复制报告" });
        copy.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            try {
                navigator.clipboard.writeText(this.reportText());
                new obsidian_1.Notice("报告已复制");
            } catch (err) { new obsidian_1.Notice("复制失败"); }
        });
        const close = (this.closeBtn = bar.createEl("button", { cls: "mod-cta", text: "关闭" }));
        close.addEventListener("click", (e) => {
            if (e && e.preventDefault) e.preventDefault();
            this.close();
        });
    }

    /* 后台扫描完成后回填孤儿附件结果，并原地重绘（内容不多，直接重走 onOpen 最省事） */
    setOrphans(o) {
        if (this._closed || !o) return;
        this.report.orphan = o;
        try { this.onOpen(); } catch (e) { }
    }

    reportText() {
        const lines = [];
        for (const row of this.report.rows) {
            const parts = [];
            const i = row.issues;
            if (i.missing.length) parts.push("缺键: " + i.missing.join(","));
            if (i.empty.length) parts.push("空值: " + i.empty.join(","));
            if (i.fail.length) parts.push("格式错: " + i.fail.map((x) => x.key + "(" + x.why + ")").join(","));
            if (i.warn.length) parts.push("超长: " + i.warn.map((x) => x.key + "(" + x.why + ")").join(","));
            if (i.unknown && i.unknown.length) {
                parts.push("未知键: " + i.unknown.map((x) => (x.near ? x.key + "(疑似" + x.near + ")" : x.key)).join(","));
            }
            lines.push(row.item.rel + "\t" + parts.join(" | "));
        }
        const o = this.report.orphan;
        if (o && o.status === "done") {
            for (const row of o.rows || []) {
                lines.push(row.item.rel + "\t孤儿附件: " + row.files.map((f) => f.relInFiles || f.name).join(","));
            }
            for (const a of o.unowned || []) lines.push(a.path + "\t孤儿附件");
        }
        return lines.join("\n");
    }

    onClose() {
        this._closed = true;
        this.contentEl.empty();
    }
}

/* ---------------- 左侧栏视图 ---------------- */

class FilesDiyView extends obsidian_1.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.panel = null;
    }

    getViewType() { return VIEW_TYPE; }
    getDisplayText() { return "files-diy"; }
    getIcon() { return "folder-tree"; }

    async onOpen() {
        this.contentEl.empty();
        this.contentEl.addClass("qf-view-content");
        this.panel = new FinderPanel({
            app: this.app,
            plugin: this.plugin,
            containerEl: this.contentEl,
            compact: true,
        });
        this.panel.onEscape = () => {
            try { this.app.workspace.focus() ; } catch (e) { }
            try { this.app.workspace.setActiveLeaf(this.leaf, { focus: true }); } catch (e) { }
        };
        this.panel.mount();
    }

    async onClose() {
        if (this.panel) {
            this.panel.destroy();
            this.panel = null;
        }
        this.contentEl.empty();
    }
}


/* 左侧栏第二个标签页：AI · RAG（4.9.0）
 * 独立的 ItemView，和 FilesDiyView（整理页）在左侧栏里并排成两个标签页；
 * 各自保留输入与结果状态，共用插件层的 RAG 引擎、索引与 RAG 设置。 */
class FilesDiyAiView extends obsidian_1.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.panel = null;
    }

    getViewType() { return RAG_VIEW_TYPE; }
    getDisplayText() { return "AI · RAG"; }
    getIcon() { return "sparkles"; }

    async onOpen() {
        this.contentEl.empty();
        this.contentEl.addClass("qf-view-content");
        this.panel = new RagPanel({
            app: this.app,
            plugin: this.plugin,
            containerEl: this.contentEl,
            compact: true,
        });
        this.panel.mount();
    }

    async onClose() {
        if (this.panel) {
            this.panel.destroy();
            this.panel = null;
        }
        this.contentEl.empty();
    }
}

/* ---------------- 弹窗（保留：命令面板里快速搜一次就关） ---------------- */

class FilesDiyModal extends obsidian_1.Modal {
    constructor(app, plugin) {
        super(app);
        this.plugin = plugin;
        this.panel = null;
    }

    onOpen() {
        const { contentEl, modalEl } = this;
        modalEl.addClass("qf-modal");
        contentEl.empty();
        contentEl.addClass("qf-container");
        this.panel = new FinderPanel({
            app: this.app,
            plugin: this.plugin,
            containerEl: contentEl,
            compact: false,
        });
        this.panel.onEscape = () => this.close();
        this.panel.mount();
        window.setTimeout(() => { if (this.panel) this.panel.focus(); }, 0);
    }

    onClose() {
        if (this.panel) {
            this.panel.destroy();
            this.panel = null;
        }
        this.contentEl.empty();
    }
}

/* ---------------- 设置 ---------------- */

/* ---------------- GitHub 备份（4.23.0 起；4.24.0 改整库） ----------------
 * 把整个知识库快照推到 GitHub 私有仓库（默认 git@github.com:xyblue135/obsidian_data.git）。
 * 不走 GitHub API、不存 token：插件只调本机 git（child_process.execFile），认证交给本机已配好的 SSH key。
 * 每次都是 `push --force origin HEAD:main` —— 需求方会频繁改，远端只当快照，不保留旧历史。
 * 4.24.0 起：.git 就在库根，work-tree = 整个库（白名单文章 + .obsidian 配置与插件一起备份）；
 * 4.24.1 起：00-rag/（RAG 模型与索引）也随整库一起备份（用户移除了 .gitignore 里的黑名单），大文件扫描不再跳过它。
 * 排除项以库根 .gitignore 为准（.trash/ 等），add -A 自动跳过。
 * 推之前先扫大文件（≥ gitBackupBigFileMB，默认 5MB）弹窗列清单让用户确认（GitHub 单文件上限 100MB）。 */

const GIT_BACKUP_DEFAULT_REPO = "git@github.com:xyblue135/obsidian_data.git";
const GIT_BACKUP_GITDIR_NAME = ".git";
/* 扫大文件时跳过的目录（git 自家目录 / 回收站 / 依赖目录；库根 .gitignore 里的排除项由 git add 自己处理） */
const GIT_BACKUP_IGNORE_DIRS = [".git", ".git-backup", ".git-backup.old", ".trash", "node_modules"];
const GIT_BACKUP_BIG_MB = 5;
const GIT_BACKUP_STEP_TIMEOUT_MS = 10 * 60 * 1000;
const GIT_BACKUP_PUSH_TIMEOUT_MS = 15 * 60 * 1000;

/* 整库备份的路径：gitDir = <库根>/.git，workTree = <库根>；whitelist 不再影响备份范围（留着参数只为兼容旧调用） */
function gitBackupPaths(vaultRoot, whitelist) {
    const path = nodeRequire("path");
    const root = String(vaultRoot || "").replace(/\\/g, "/").replace(/\/+$/, "");
    if (!path || !root) return null;
    return {
        root,
        workTree: root,
        gitDir: path.join(root, GIT_BACKUP_GITDIR_NAME),
    };
}

/* 扫整库（跳过 .git / .trash 等，含 00-rag）里 ≥ minBytes 的文件，按大小降序（只读，不改任何文件） */
function scanBigFiles(root, minBytes) {
    const fs = nodeRequire("fs"), path = nodeRequire("path");
    const out = [];
    if (!fs || !path || !root) return out;
    const limit = Number(minBytes) > 0 ? Number(minBytes) : GIT_BACKUP_BIG_MB * 1024 * 1024;
    const walk = (abs) => {
        let ents = [];
        try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch (e) { return; }
        for (const e of ents) {
            if (GIT_BACKUP_IGNORE_DIRS.indexOf(e.name) >= 0) continue;
            const p = path.join(abs, e.name);
            if (e.isDirectory()) { walk(p); continue; }
            if (!e.isFile()) continue;
            try {
                const st = fs.statSync(p);
                if (st.size >= limit) out.push({ rel: path.relative(root, p).replace(/\\/g, "/"), size: st.size });
            } catch (err) { /* 读不到就跳过（被占用 / 权限） */ }
        }
    };
    walk(root);
    out.sort((a, b) => b.size - a.size);
    return out;
}

function gitExec(gitBin, args, opts) {
    return new Promise((resolve) => {
        const cp = nodeRequire("child_process");
        if (!cp) return resolve({ ok: false, code: -1, stdout: "", stderr: "当前环境没有 child_process（只有桌面端能备份）" });
        const o = opts || {};
        const env = Object.assign({}, process.env || {}, { GIT_TERMINAL_PROMPT: "0" });
        /* Electron 里 process.env.HOME 常常没设；git / ssh 找 ~/.gitconfig 与 ~/.ssh 要用它 */
        try {
            if (!env.HOME) {
                const os = nodeRequire("os");
                if (os) env.HOME = os.homedir();
            }
        } catch (e) { }
        try {
            cp.execFile(gitBin || "git", args, {
                cwd: o.cwd,
                windowsHide: true,
                timeout: o.timeoutMs || GIT_BACKUP_STEP_TIMEOUT_MS,
                maxBuffer: 32 * 1024 * 1024,
                env,
            }, (err, stdout, stderr) => {
                resolve({
                    ok: !err,
                    code: err && typeof err.code === "number" ? err.code : (err ? 1 : 0),
                    message: err ? String(err.message || err) : "",
                    stdout: String(stdout || ""),
                    stderr: String(stderr || ""),
                });
            });
        } catch (err) {
            resolve({ ok: false, code: -1, message: String((err && err.message) || err), stdout: "", stderr: "" });
        }
    });
}

/* 本机 git 可执行文件：先试 PATH 里的 git，再试 Git for Windows 的常见安装位置 */
async function findGitBinary(run) {
    const doRun = run || gitExec;
    const fs = nodeRequire("fs");
    const env = process.env || {};
    const pf = env.ProgramFiles || "C:/Program Files";
    const pf86 = env["ProgramFiles(x86)"] || "C:/Program Files (x86)";
    const local = env.LOCALAPPDATA || "";
    const cands = ["git", pf + "/Git/cmd/git.exe", pf86 + "/Git/cmd/git.exe"];
    if (local) cands.push(local + "/Programs/Git/cmd/git.exe");
    for (const c of cands) {
        if (c !== "git" && !(fs && fs.existsSync(c))) continue;
        const r = await doRun(c, ["--version"], { timeoutMs: 8000 });
        if (r && r.ok) return c;
    }
    return "";
}

function gitBrief(r) {
    if (!r) return "";
    const s = String(r.stderr || "").trim() || String(r.stdout || "").trim() || String(r.message || "").trim();
    return s.length > 400 ? s.slice(0, 400) + "…" : s;
}

/* 备份主流程（纯 Node 子进程，不依赖 Obsidian）。
 * opts: { vaultRoot }（整库）或 { workTree, gitDir }；repo / gitBin / message / run（测试注入）/ timeoutMs
 * 返回 { ok, message, changed, pushed, changedCount, steps, workTree, gitDir } */
async function gitBackupRun(opts) {
    const o = opts || {};
    const fs = nodeRequire("fs"), path = nodeRequire("path");
    const run = o.run || gitExec;
    const git = o.gitBin || "git";
    const paths = (o.gitDir && o.workTree) ? { gitDir: o.gitDir, workTree: o.workTree } : gitBackupPaths(o.vaultRoot);
    const steps = [];
    const fail = (message) => ({ ok: false, message, changed: false, pushed: false, steps, workTree: paths && paths.workTree, gitDir: paths && paths.gitDir });
    if (!paths) return { ok: false, message: "没有库根目录", changed: false, pushed: false, steps };
    if (fs && !fs.existsSync(paths.workTree)) return { ok: false, message: "找不到库目录：" + paths.workTree, changed: false, pushed: false, steps };
    /* 防御：备份范围里若有嵌套 .git（比如公开插件仓还放在 .obsidian/plugins/.git），git add 只会记一条 gitlink，
     * 插件文件本身进不了备份。4.24.0 起公开仓的 git-dir 外置到库外，这里发现就明确报错 */
    if (fs && path) {
        const nested = [".obsidian/plugins/.git"].filter((rel) => fs.existsSync(path.join(paths.workTree, rel)));
        if (nested.length) return fail("备份目录里有嵌套 git 仓库（" + nested.join("、") + "）：请把它的 .git 挪到库外（外置 git-dir），否则其中的文件不会被备份");
    }
    const repo = String(o.repo || GIT_BACKUP_DEFAULT_REPO).trim();
    if (!repo) return { ok: false, message: "备份仓库地址是空的", changed: false, pushed: false, steps };
    const gd = ["--git-dir=" + paths.gitDir, "--work-tree=" + paths.workTree];
    const step = async (label, args, extra) => {
        const r = await run(git, gd.concat(args), Object.assign({ cwd: paths.workTree }, extra || {}));
        const res = r || { ok: false, stdout: "", stderr: "" };
        steps.push({ label, ok: !!res.ok, out: gitBrief(res) });
        return res;
    };

    /* 1) init（已有仓库时是 re-init，不会动历史） */
    let r = await step("init", ["init", "-b", "main"]);
    if (!r.ok) return fail("git init 失败：" + gitBrief(r));

    /* 2) 配置（幂等）：remote + 中文文件名不转义 + 不改行尾 + core.worktree */
    const cfgs = [
        ["remote.origin.url", repo],
        ["remote.origin.fetch", "+refs/heads/*:refs/remotes/origin/*"],
        ["core.quotepath", "false"],
        ["core.autocrlf", "false"],
        ["core.worktree", paths.workTree],
        /* 关掉 git 自己的自动 gc / 维护：大仓首次 commit 会 fork 后台 gc 继承 stderr 管道，
         * execFile 会一直等到 gc 结束（实测 4000+ 文件时 5 分钟超时）——手动备份不需要它 */
        ["gc.auto", "0"],
        ["maintenance.auto", "false"],
    ];
    for (const [k, v] of cfgs) {
        r = await step("config " + k, ["config", k, v]);
        if (!r.ok) return fail("git config " + k + " 失败：" + gitBrief(r));
    }

    /* 3) add -A */
    r = await step("add", ["add", "-A"], { timeoutMs: o.timeoutMs || GIT_BACKUP_STEP_TIMEOUT_MS });
    if (!r.ok) return fail("git add 失败：" + gitBrief(r));

    /* 4) 看有没有变更 */
    const st = await run(git, gd.concat(["status", "--porcelain"]), { cwd: paths.workTree });
    const statusOut = (st && st.ok) ? String(st.stdout || "") : "";
    const changedLines = statusOut.split(/\r?\n/).filter((x) => x.trim().length > 0);
    const changed = changedLines.length > 0;

    /* 5) commit（只在有变更时） */
    if (changed) {
        const msg = o.message || ("备份 " + fmtDateTime(Date.now()));
        r = await step("commit", ["commit", "-m", msg]);
        if (!r.ok && /Please tell me who you are|user\.email|empty ident|user\.name/i.test(String(r.stderr || "") + String(r.stdout || ""))) {
            await step("config user.name", ["config", "user.name", "obsidian-backup"]);
            await step("config user.email", ["config", "user.email", "backup@localhost"]);
            r = await step("commit", ["commit", "-m", msg]);
        }
        if (!r.ok) return fail("git commit 失败：" + gitBrief(r));
    }

    /* 6) 有没有 HEAD；空库（没任何文件）就到这儿：没什么可推的 */
    const head = await run(git, gd.concat(["rev-parse", "--verify", "HEAD"]), { cwd: paths.workTree });
    if (!head || !head.ok) {
        return { ok: true, changed: false, pushed: false, steps, workTree: paths.workTree, gitDir: paths.gitDir, message: "库是空的，没有可备份的文件" };
    }

    /* 7) 强制推送（每次都 force：远端只当快照） */
    r = await step("push", ["push", "--force", "origin", "HEAD:main"], { timeoutMs: o.timeoutMs || GIT_BACKUP_PUSH_TIMEOUT_MS });
    if (!r.ok) {
        const hint = /Permission denied|Authentication failed|could not read from remote|Host key/i.test(String(r.stderr || ""))
            ? "（SSH / 凭据不通：确认本机能 ssh -T git@github.com）" : "";
        return fail("git push 失败：" + gitBrief(r) + hint);
    }
    const message = changed ? ("已强制推送 " + changedLines.length + " 个文件变更") : "无变更（已确认远端一致）";
    return { ok: true, message, changed, pushed: true, changedCount: changedLines.length, steps, workTree: paths.workTree, gitDir: paths.gitDir };
}

function gitBackupStatusText(settings) {
    const s = settings || {};
    const at = s.gitBackupLastAt ? fmtDateTime(s.gitBackupLastAt) : "";
    if (!at) return "还没备份过。";
    return "上次备份：" + at + (s.gitBackupLastOk === false ? " · 失败：" : " · 成功：") + String(s.gitBackupLastMsg || "");
}

/* 大文件确认框：推之前把 ≥ 阈值的文件列出来，用户点「继续推送」才真的跑 */
class GitBackupConfirmModal extends obsidian_1.Modal {
    constructor(app, files, minMB, onOk, onCancel) {
        super(app);
        this.files = files || [];
        this.minMB = Number(minMB) || GIT_BACKUP_BIG_MB;
        this._onOk = onOk || null;
        this._onCancel = onCancel || null;
        this.confirmed = false;
        this.cancelled = false;
    }
    onOpen() {
        const el = this.contentEl;
        try { el.empty(); } catch (e) { }
        el.createEl("h4", { text: "备份到 GitHub：有 " + this.files.length + " 个大文件（≥ " + this.minMB + " MB）" });
        const total = this.files.reduce((a, f) => a + (Number(f.size) || 0), 0);
        el.createEl("p", { cls: "setting-item-description" }).setText(
            "这些文件会一起进 git 历史（以后删了也还在历史里，仓库只会更大）；GitHub 单文件上限 100MB，超过会被拒。合计 " +
            fmtFileSize(total) + "，确认后继续推送：");
        const ul = el.createEl("ul", { cls: "qf-gitbackup-biglist" });
        this.files.slice(0, 30).forEach((f) => ul.createEl("li", { text: fmtFileSize(f.size) + "  " + f.rel }));
        if (this.files.length > 30) ul.createEl("li", { text: "…… 还有 " + (this.files.length - 30) + " 个" });
        const btns = el.createEl("div", { cls: "qf-gitbackup-btns" });
        const okBtn = btns.createEl("button", { cls: "mod-cta", text: "继续推送（" + this.files.length + " 个大文件）" });
        okBtn.addEventListener("click", () => {
            this.confirmed = true;
            try { this.close(); } catch (e) { }
            if (this._onOk) this._onOk();
        });
        const cancelBtn = btns.createEl("button", { text: "取消" });
        cancelBtn.addEventListener("click", () => {
            this.cancelled = true;
            try { this.close(); } catch (e) { }
            if (this._onCancel) this._onCancel();
        });
    }
    /* 点右上角 X / 按 ESC 关掉：没点过两个按钮就按「取消」算，免得 gitBackupNow 的 Promise 一直挂着 */
    onClose() {
        try { this.contentEl.empty(); } catch (e) { }
        if (!this.confirmed && !this.cancelled) {
            this.cancelled = true;
            if (this._onCancel) this._onCancel();
        }
    }
}

class FilesDiySettingTab extends obsidian_1.PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.createEl("h3", { text: "files-diy" });

        new obsidian_1.Setting(containerEl)
            .setName("白名单目录（自治范围）")
            .setDesc("只有「库根下的这些目录」会被索引和展示，每行一个（相对库根）。其他文件夹、库根散文件一概不看。建议只留一个自建的系统目录。")
            .addTextArea((t) => {
                t.setPlaceholder(DEFAULT_WHITELIST[0])
                    .setValue((this.plugin.settings.whitelist || []).join("\n"))
                    .onChange(async (v) => {
                        this.plugin.settings.whitelist = normalizeWhitelist(v);
                        await this.plugin.saveSettings();
                        this.plugin.index.markDirty();
                        this.plugin.index.ensure();
                        this.plugin.refreshViews();
                    });
                t.inputEl.rows = 3;
            });

        containerEl.createEl("h4", { text: "GitHub 备份" });
        containerEl.createEl("p", { cls: "setting-item-description" }).setText(
            "把整个知识库快照推到 GitHub 私有仓库（文章目录 + .obsidian 配置与插件 + 00-rag 模型与索引；.trash 等按库根 .gitignore 排除）。" +
            "调本机 git + 你已配好的 SSH key，不存 token；" +
            "每次都是强制推送覆盖远端 main（远端只当快照，不留旧历史）。.git 就在库根。只有桌面端可用。"
        );

        new obsidian_1.Setting(containerEl)
            .setName("立即备份到 GitHub")
            .setDesc("把整个库推一次（首次要打全部对象，约 440MB 可能要 2 分钟）。推之前会扫 ≥ " +
                (Number(this.plugin.settings.gitBackupBigFileMB) || GIT_BACKUP_BIG_MB) + " MB 的大文件并弹框列出来确认。")
            .addButton((b) => b.setButtonText("立即备份").setCta().onClick(() => {
                this.plugin.gitBackupNow().catch((e) => new obsidian_1.Notice("GitHub 备份失败：" + ((e && e.message) || e)));
            }));

        new obsidian_1.Setting(containerEl)
            .setName("备份仓库")
            .setDesc("git 远程地址；默认的仓库是私有仓，走 SSH（git@github.com:…）。")
            .addText((t) => t
                .setPlaceholder(GIT_BACKUP_DEFAULT_REPO)
                .setValue(String(this.plugin.settings.gitBackupRepo || GIT_BACKUP_DEFAULT_REPO))
                .onChange(async (v) => {
                    this.plugin.settings.gitBackupRepo = String(v == null ? "" : v).trim() || GIT_BACKUP_DEFAULT_REPO;
                    await this.plugin.saveSettings();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("大文件提示阈值（MB）")
            .setDesc("推送前扫描这个大小以上的文件；有就弹框列出来确认。默认 5（当前库里命中：33.1MB 的 apk、6.0MB 的 mp4）。")
            .addText((t) => t
                .setPlaceholder("5")
                .setValue(String(this.plugin.settings.gitBackupBigFileMB != null ? this.plugin.settings.gitBackupBigFileMB : GIT_BACKUP_BIG_MB))
                .onChange(async (v) => {
                    const n = Number(String(v == null ? "" : v).trim());
                    this.plugin.settings.gitBackupBigFileMB = isFinite(n) && n > 0 ? Math.round(n) : GIT_BACKUP_BIG_MB;
                    await this.plugin.saveSettings();
                }));

        const gitStatusEl = containerEl.createEl("p", { cls: "setting-item-description qf-gitbackup-status" });
        gitStatusEl.setText(gitBackupStatusText(this.plugin.settings));
        this.plugin._gitBackupStatusEl = gitStatusEl;

        new obsidian_1.Setting(containerEl)
            .setName("启动时打开左侧面板")
            .setDesc("在左侧栏「文件」旁边常驻一个干净的目录树。关掉后可以从命令面板或侧栏图标手动打开。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.autoOpenPanel)
                .onChange(async (v) => {
                    this.plugin.settings.autoOpenPanel = v;
                    await this.plugin.saveSettings();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("默认展开层数")
            .setDesc("首次使用时展开到第几层（之后记住你手动展开的状态）。0 = 全部折叠。")
            .addSlider((s) => s
                .setLimits(0, 4, 1)
                .setValue(Number(this.plugin.settings.defaultExpandDepth) || 0)
                .setDynamicTooltip()
                .onChange(async (v) => {
                    this.plugin.settings.defaultExpandDepth = v;
                    await this.plugin.saveSettings();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("显示状态灯")
            .setDesc("笔记名左侧的颜色点，只表示进度：绿 = 完成，红 = 未完成。公开性与时效走右侧的行尾标记。")
            .addToggle((t) => t
                .setValue(this.plugin.settings.showStatusDot !== false)
                .onChange(async (v) => {
                    this.plugin.settings.showStatusDot = v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("显示元数据标记")
            .setDesc("笔记行尾的时效文字（可用 / 部分可用 / 不可用）。私密不再单独画方块，改为把整行压到 30% 透明度。")
            .addToggle((t) => t
                .setValue(this.plugin.settings.showMetaFlags !== false)
                .onChange(async (v) => {
                    this.plugin.settings.showMetaFlags = v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("时效标签全部显示")
            .setDesc("打开时每行都写「可用」，一眼看全；关闭后只在「部分可用 / 不可用」时显示，版面更安静。")
            .addToggle((t) => t
                .setValue(this.plugin.settings.showFreshAll !== false)
                .onChange(async (v) => {
                    this.plugin.settings.showFreshAll = v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("右侧栏显示元数据面板")
            .setDesc("在右侧边栏（和大纲同一个位置）显示当前文章的元数据面板：状态 / 可见性 / 时效 / 标题 / 标签 / 摘要 / AI 字段；点面板上的「编辑」可直接改 14 键，保存写回同目录的 files/metadata.json。面板不写进 md。")
            .addToggle((t) => t
                .setValue(this.plugin.settings[META_CARD_SETTING] !== false)
                .onChange(async (v) => {
                    this.plugin.settings[META_CARD_SETTING] = v;
                    await this.plugin.saveSettings();
                    if (v) await this.plugin.activateMetaView(true);
                    this.plugin.refreshNoteMetaCards();
                }));

        containerEl.createEl("h4", { text: "元数据（模板 / 格式校验）" });
        containerEl.createEl("p", { cls: "setting-item-description" }).setText(
            "新建笔记按 14 键模板写 files/metadata.json：status / visibility / created / token_count 四个工作流键 + 10 个 AI_ 键（留空等生成）。" +
            "格式校验（原「元数据管理」插件的格式巡检）和 token 统计（原 Token 统计插件）都已并入本插件，那两个可以停用。"
        );

        new obsidian_1.Setting(containerEl)
            .setName("格式校验：巡检一次")
            .setDesc("检查白名单内全部笔记的 14 个字段（键在不在、值空不空、格式对不对、有没有超长）；顺带扫一遍「孤儿附件」——文章 files/ 里没被任何白名单 md 引用的文件。只报告，不调用 AI，不改任何文件。")
            .addButton((b) => b.setButtonText("巡检").onClick(() => this.plugin.openFormatReport()));

        new obsidian_1.Setting(containerEl)
            .setName("模板字段一览")
            .setDesc("与面板筛选、格式校验用的是同一份键表；schema 2 里 AI_title / AI_tags 是数组、AI_qa 是 [{q,a}]、时间是 ISO 8601、时效是 可用/部分可用/不可用（中文）。")
            .addTextArea((t) => {
                t.setValue(NOTE_TEMPLATE_KEYS.join("\n").replace("{{timestamp}}", "(ISO 8601 时间戳)"));
                t.inputEl.rows = 15;
                t.inputEl.readOnly = true;
            });

        containerEl.createEl("h4", { text: "Token 统计" });

        new obsidian_1.Setting(containerEl)
            .setName("自动更新 token_count")
            .setDesc("编辑白名单内的笔记后，按正文重新估算 token_count 并写回 files/metadata.json（只写已存在的键，不新建字段）。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.tokenCountEnabled)
                .onChange(async (v) => {
                    this.plugin.settings.tokenCountEnabled = v;
                    await this.plugin.saveSettings();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("估算倍率")
            .setDesc("统一倍率 = 正文字符数 × 该值（默认 0.55，与原来 Token 统计插件的口径一致，改了这个值请顺手重算一次全库）。")
            .addSlider((s) => s
                .setLimits(10, 200, 5)
                .setValue(Math.round((Number(this.plugin.settings.tokenUnifiedFactor) || 0.55) * 100))
                .setDynamicTooltip()
                .onChange(async (v) => {
                    this.plugin.settings.tokenUnifiedFactor = v / 100;
                    await this.plugin.saveSettings();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("防抖延迟（秒）")
            .setDesc("停止编辑多久后重算。太短会在打字时反复写盘，太长则数字更新滞后。")
            .addSlider((s) => s
                .setLimits(1, 30, 1)
                .setValue(Math.round((Number(this.plugin.settings.tokenDebounceMs) || 5000) / 1000))
                .setDynamicTooltip()
                .onChange(async (v) => {
                    this.plugin.settings.tokenDebounceMs = v * 1000;
                    await this.plugin.saveSettings();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("重算全库")
            .setDesc("按当前倍率把白名单内所有笔记的 token_count 重算一遍（换倍率、或从旧插件迁过来之后用）。")
            .addButton((b) => b.setButtonText("重算").onClick(() => this.plugin.recountAllTokens()));

        containerEl.createEl("h4", { text: "待完成进度" });
        new obsidian_1.Setting(containerEl)
            .setName("搁置阈值（天）")
            .setDesc("筛「未完成」时，状态条会把 created 早于这么多天的笔记算作搁置（原「待完成工作台」的阈值）。")
            .addSlider((s) => s
                .setLimits(30, 365, 5)
                .setValue(Number(this.plugin.settings.staleDays) || 90)
                .setDynamicTooltip()
                .onChange(async (v) => {
                    this.plugin.settings.staleDays = v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("复检天数 N")
            .setDesc("「复检 N 天未审查文章数据」按钮的天数阈值（默认 100）。按钮上双击也能改，改过后持久保存。")
            .addText((t) => t
                .setPlaceholder("100")
                .setValue(String(Math.max(1, Math.round(Number(this.plugin.settings.recheckDays) || 100))))
                .onChange(async (v) => {
                    const n = Number(String(v).trim());
                    if (!/^\d+$/.test(String(v).trim()) || !Number.isInteger(n) || n < 1 || n > 3650) return;
                    this.plugin.settings.recheckDays = n;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        containerEl.createEl("h4", { text: "第二行补充信息" });
        containerEl.createEl("p", { cls: "setting-item-description" }).setText(
            "勾选后笔记行变成两行：第一行只有名字 + 时效，第二行放这些内容，不点进去也能知道这篇在讲什么。" +
            "这三项**只会在第二行**，哪怕只开了一项、元数据不全，也不会挤回第一行。" +
            "第二行会占宽度，建议把左侧面板拉宽一些（拖分隔条）。三个都关时回到默认的单行：状态灯 + 私密透明度 + 时效三档。"
        );

        new obsidian_1.Setting(containerEl)
            .setName("显示 AI_title")
            .setDesc("files/metadata.json 里的 AI_title。《A》《B》《C》这种多标题写法会把**每个都列出来**（用 · 分隔）；" +
                "和笔记名完全一样的那个自动跳过，不占地方。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.showAiTitle)
                .onChange(async (v) => {
                    this.plugin.settings.showAiTitle = v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("显示 AI_tags")
            .setDesc("files/metadata.json 里的 AI_tags，最多显示 2 个（写成 #标签）；完整列表在悬停提示里。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.showAiTags)
                .onChange(async (v) => {
                    this.plugin.settings.showAiTags = v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("显示创建时间")
            .setDesc("files/metadata.json 里的 created（ISO 8601 时间，显示成 2026-12-08；没有就用文件修改时间）。" +
                "和其他两项一样只在第二行出现。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.showCreated)
                .onChange(async (v) => {
                    this.plugin.settings.showCreated = v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("拼音首字母搜索")
            .setDesc("关闭后只按标题字面匹配（输入分类首字母就找不到了）。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.pinyinEnabled)
                .onChange(async (v) => {
                    this.plugin.settings.pinyinEnabled = v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("未完成笔记加权")
            .setDesc("搜索时把 status: 未完成 的笔记略微提前，并在空输入时不额外显示。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.markUndone)
                .onChange(async (v) => {
                    this.plugin.settings.markUndone = v;
                    await this.plugin.saveSettings();
                }));

        containerEl.createEl("h4", { text: "RAG 本地检索（离线）" });
        containerEl.createEl("p", { cls: "setting-item-description" }).setText(
            "左侧栏「AI · RAG」标签页里是 RAG 检索条（整理页搜索框右侧的 ✨ 按钮可直接切过去，也可从命令面板打开）：RAG 按钮跑本地离线混合检索（正文按 ## 结构切块 + 元数据块 → BM25 + ONNX 向量 → RRF 融合），" +
            "结果以卡片留在该页，不挤占整理页的目录树；设为「不扫描」的字段既不参与筛选、也不进元数据块。" +
            "模型（bge-small-zh-v1.5 量化 ONNX）、ONNX 运行时和索引都在库根下的 00-rag/ 目录里，不联网。"
        );
        new obsidian_1.Setting(containerEl)
            .setName("索引哪些元数据（字段与范围）")
            .setDesc("打开 RAG 设置弹窗，逐项选择 status / visibility / AI_freshness 扫描哪些值、created / AI_last_verified 的时间范围、AI_technical_depth 的深度范围，其余字段看 / 不看，以及返回篇数 topK。")
            .addButton((b) => b.setButtonText("打开 RAG 设置").onClick(() => this.plugin.openRagSettings()));
        new obsidian_1.Setting(containerEl)
            .setName("建立 / 更新 RAG 索引")
            .setDesc("手动按当前 RAG 设置把白名单内的文章增量更新一遍：没变的文章 / 文本块直接复用旧向量，只算新增或改过的块。检索时不会自动重建（与面板顶栏「重建RAG」同一个动作）。Obsidian 渲染进程只能单线程，全库首次建索引约 20~35 分钟（有进度提示）；想快可在插件目录跑 node tools/rag-build.js --threads 4 预建（本机约 10 分钟），再回来点更新。")
            .addButton((b) => b.setButtonText("更新索引").onClick(() => this.plugin.ragRebuildFromCommand().catch((e) => new obsidian_1.Notice("RAG 索引失败：" + ((e && e.message) || e)))));
        new obsidian_1.Setting(containerEl)
            .setName("RAG 目录（相对库根）")
            .setDesc("模型 / ONNX 运行时 / 索引所在的目录，默认 00-rag（不在白名单里，不会被当成文章）。")
            .addText((t) => t
                .setPlaceholder("00-rag")
                .setValue(String(this.plugin.settings.ragBaseDir || "00-rag"))
                .onChange(async (v) => {
                    const s = String(v == null ? "" : v).trim().replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
                    this.plugin.settings.ragBaseDir = s || "00-rag";
                    this.plugin._ragEngine = null;
                    this.plugin._ragEngineLib = null;
                    await this.plugin.saveSettings();
                    this.plugin.markRagDirty();
                    this.plugin.refreshViews();
                }));

        containerEl.createEl("h4", { text: "AI 问答（本地 Ollama）" });
        containerEl.createEl("p", { cls: "setting-item-description" }).setText(
            "AI · RAG 标签页顶栏的「AI」按钮打开后：先做本地 RAG 检索，再把命中的片段（按篇数 / 字数上限截取）发给本机 Ollama 的 /api/chat 作答；" +
            "回答里用 [1][2] 标引用、和下面的结果卡片编号一一对应。请求由 Obsidian 发出、只连这里填的地址，不出网。"
        );
        new obsidian_1.Setting(containerEl)
            .setName("Ollama 地址")
            .setDesc("默认 http://127.0.0.1:11434；改了 OLLAMA_HOST 或跑在别的端口就填实际地址。")
            .addText((t) => t
                .setPlaceholder("http://127.0.0.1:11434")
                .setValue(String(this.plugin.settings.aiBaseUrl || "http://127.0.0.1:11434"))
                .onChange(async (v) => {
                    const s = String(v == null ? "" : v).trim().replace(/\/+$/, "");
                    this.plugin.settings.aiBaseUrl = s || "http://127.0.0.1:11434";
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));
        new obsidian_1.Setting(containerEl)
            .setName("对话模型")
            .setDesc("Ollama 里的模型名，如 qwen3:8b / qwen3-vl:4b（必须是本机已经 ollama pull 过的）。8GB 显存建议 7~8B 的 Q4 量化。")
            .addText((t) => t
                .setPlaceholder("qwen3:8b")
                .setValue(String(this.plugin.settings.aiModel || "qwen3:8b"))
                .onChange(async (v) => {
                    const s = String(v == null ? "" : v).trim();
                    this.plugin.settings.aiModel = s || "qwen3:8b";
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));
        new obsidian_1.Setting(containerEl)
            .setName("测试连接")
            .setDesc("问一下 Ollama 的版本和本机已装模型，确认地址、模型名对不对。")
            .addButton((b) => b.setButtonText("测试连接").onClick(async () => {
                const r = await this.plugin.aiTestConnection();
                if (r.ok) {
                    new obsidian_1.Notice("Ollama " + (r.version || "?") + " 已连上：本机 " + r.models.length + " 个模型（" + r.models.join("、") + "）" +
                        (r.modelInstalled ? "；当前模型 " + r.model + " 已装" : "；⚠ 当前模型 " + r.model + " 不在列表里，先 ollama pull " + r.model));
                } else {
                    new obsidian_1.Notice("连不上 Ollama（" + r.baseUrl + "）：" + r.error);
                }
            }));
        new obsidian_1.Setting(containerEl)
            .setName("深度思考")
            .setDesc("qwen3 系打开后会先输出一大段思考过程再作答（慢 5~10 倍、多上千 token）。日常问答默认关；需要更稳的推理再开。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.aiThink)
                .onChange(async (v) => {
                    this.plugin.settings.aiThink = !!v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));
        new obsidian_1.Setting(containerEl)
            .setName("流式输出（默认关）")
            .setDesc("打开后回答逐字显示（fetch 读 /api/chat 的 NDJSON 流）；关着则等模型全部答完一次性显示。面板顶栏 AI 行的「流式」按钮是同一个开关。")
            .addToggle((t) => t
                .setValue(!!this.plugin.settings.aiStream)
                .onChange(async (v) => {
                    this.plugin.settings.aiStream = !!v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));
        new obsidian_1.Setting(containerEl)
            .setName("让 AI 读取元数据（默认开）")
            .setDesc("总开关。开着：检索到的元数据块（AI 摘要 / 点评 / 问答等，来自 files/metadata.json）会跟正文片段一起喂给模型；关掉：只喂笔记正文，元数据块不进上下文（索引与召回不变）。面板顶栏 AI 行的「元数据」按钮是同一个开关。")
            .addToggle((t) => t
                .setValue(this.plugin.settings.aiUseMeta !== false)
                .onChange(async (v) => {
                    this.plugin.settings.aiUseMeta = !!v;
                    await this.plugin.saveSettings();
                    this.plugin.refreshViews();
                }));
        new obsidian_1.Setting(containerEl)
            .setName("上下文长度（num_ctx）")
            .setDesc("默认 8192。qwen3:8b 在 8GB 显存上 8192 已接近满（约 7.5GB），再大会溢出到内存反而慢；换成小模型可以调大。")
            .addText((t) => t
                .setPlaceholder("8192")
                .setValue(String(this.plugin.settings.aiNumCtx != null ? this.plugin.settings.aiNumCtx : 8192))
                .onChange(async (v) => {
                    const n = Number(String(v == null ? "" : v).trim());
                    this.plugin.settings.aiNumCtx = isFinite(n) && n > 0 ? Math.round(n) : 8192;
                    await this.plugin.saveSettings();
                }));
        new obsidian_1.Setting(containerEl)
            .setName("回答上限（token）")
            .setDesc("num_predict，默认 700。qwen3:8b 本机约 43 token/秒，700 大概 15 秒内说完；觉得啰嗦就调小。")
            .addText((t) => t
                .setPlaceholder("700")
                .setValue(String(this.plugin.settings.aiMaxTokens != null ? this.plugin.settings.aiMaxTokens : 700))
                .onChange(async (v) => {
                    const n = Number(String(v == null ? "" : v).trim());
                    this.plugin.settings.aiMaxTokens = isFinite(n) && n > 0 ? Math.round(n) : 700;
                    await this.plugin.saveSettings();
                }));
        new obsidian_1.Setting(containerEl)
            .setName("参考篇数上限")
            .setDesc("喂给模型最多几篇文章的片段，默认 5。越多越全但越慢（上下文也更容易截断）。")
            .addText((t) => t
                .setPlaceholder("5")
                .setValue(String(this.plugin.settings.aiContextNotes != null ? this.plugin.settings.aiContextNotes : 5))
                .onChange(async (v) => {
                    const n = Number(String(v == null ? "" : v).trim());
                    this.plugin.settings.aiContextNotes = isFinite(n) && n > 0 ? Math.round(n) : 5;
                    await this.plugin.saveSettings();
                }));
        new obsidian_1.Setting(containerEl)
            .setName("片段字数上限")
            .setDesc("喂给模型的片段总字数，默认 5000（约 3500 token）；超出的截断，回答上方会注明「片段已截断」。实际还会按 num_ctx 自动封顶（约 num_ctx × 1.2 字），防止撑爆上下文。")
            .addText((t) => t
                .setPlaceholder("5000")
                .setValue(String(this.plugin.settings.aiContextChars != null ? this.plugin.settings.aiContextChars : 5000))
                .onChange(async (v) => {
                    const n = Number(String(v == null ? "" : v).trim());
                    this.plugin.settings.aiContextChars = isFinite(n) && n > 0 ? Math.round(n) : 5000;
                    await this.plugin.saveSettings();
                }));

        new obsidian_1.Setting(containerEl)
            .setName("系统提示词（查笔记问答）")
            .setDesc("留空 = 用内置默认（只根据片段作答、标 [n] 引用、400 字以内、时效提醒）。想换语气 / 长度 / 规则可以改这里；改坏了点「恢复默认」。")
            .addTextArea((t) => {
                t.setPlaceholder(AI_PROMPT_RAG_DEFAULT).setValue(String(this.plugin.settings.aiPromptRag || ""));
                if (t.inputEl) { try { t.inputEl.rows = 6; } catch (e) { } }
                t.onChange(async (v) => {
                    this.plugin.settings.aiPromptRag = String(v == null ? "" : v).trim();
                    await this.plugin.saveSettings();
                });
            })
            .addButton((b) => b.setButtonText("恢复默认").onClick(async () => {
                this.plugin.settings.aiPromptRag = "";
                await this.plugin.saveSettings();
                this.display();
            }));
        new obsidian_1.Setting(containerEl)
            .setName("系统提示词（不查笔记的纯 AI）")
            .setDesc("RAG 关着或没就绪时走纯 AI 作答；留空 = 用内置默认（凭知识答、别编版本号 / 命令）。")
            .addTextArea((t) => {
                t.setPlaceholder(AI_PROMPT_PLAIN_DEFAULT).setValue(String(this.plugin.settings.aiPromptPlain || ""));
                if (t.inputEl) { try { t.inputEl.rows = 4; } catch (e) { } }
                t.onChange(async (v) => {
                    this.plugin.settings.aiPromptPlain = String(v == null ? "" : v).trim();
                    await this.plugin.saveSettings();
                });
            })
            .addButton((b) => b.setButtonText("恢复默认").onClick(async () => {
                this.plugin.settings.aiPromptPlain = "";
                await this.plugin.saveSettings();
                this.display();
            }));

        containerEl.createEl("h4", { text: "查询语法" });
        containerEl.createEl("p", { cls: "setting-item-description" }).setText(
            "空格分隔 = AND；如 fxdl（拼音首字母）、反向代理（字面）、/网络（目录）、#homelab（标签）、@未完成（状态）、@缺元（AI 元数据缺项）。"
        );
        containerEl.createEl("p", { cls: "setting-item-description" }).setText(
            "条件不会切到另一个「结果列表页」，而是在目录树上剪枝：没命中的目录整段收起来，命中的笔记还在原来的分类下面，目录右侧给出「命中/总数」。"
        );
    }
}

/* ==================== 右侧栏元数据面板（4.2.0，2026-12-22） ====================
 * 4.0.0 把元数据搬出 md 之后，Obsidian 自带的「属性」面板就空了（它只认 frontmatter）。
 * 4.1.0 曾在正文顶部画卡片，太抢眼；4.2.0 改成右侧边栏的一个标签页（和大纲同级，
 * 视图类型 META_VIEW_TYPE），里面还是那张卡：默认只读，点「编辑」改 14 个键，
 * 保存只写 files/metadata.json —— md 正文仍然一个键都不带，也不往 markdown 视图插 DOM。 */

const META_CARD_SETTING = "metaCardInNote";

const META_EDIT_FIELDS = [
    { key: "status", kind: "select", options: [{ value: "未完成", label: "未完成" }, { value: "完成", label: "完成" }] },
    { key: "visibility", kind: "select", options: [{ value: "私密", label: "私密" }, { value: "开放", label: "开放" }] },
    { key: "created", kind: "text", hint: "ISO 8601" },
    { key: "token_count", kind: "number" },
    { key: "AI_last_verified", kind: "text", hint: "ISO 8601" },
    { key: "AI_title", kind: "lines", hint: "一行一个标题" },
    { key: "AI_tags", kind: "tags", hint: "逗号或换行分隔；空格自动换成 -" },
    {
        key: "AI_freshness", kind: "select", options: [
            { value: "", label: "—" },
            { value: "可用", label: "可用" },
            { value: "部分可用", label: "部分可用" },
            { value: "不可用", label: "不可用" },
        ],
    },
    { key: "AI_technical_depth", kind: "number" },
    { key: "AI_freshness_note", kind: "textarea" },
    { key: "AI_summary_short", kind: "textarea" },
    { key: "AI_summary_long", kind: "textarea" },
    { key: "AI_take", kind: "textarea", hint: "不带【AI锐评…】前缀" },
    { key: "AI_qa", kind: "qa", hint: "每组「问：…」+「答：…」，组间空一行" },
];

const META_FIELD_LABELS = {
    status: "状态", visibility: "可见性", created: "创建时间", token_count: "token 数",
    AI_last_verified: "AI 复检时间", AI_title: "AI 标题", AI_tags: "AI 标签",
    AI_freshness: "时效", AI_technical_depth: "技术深度", AI_freshness_note: "时效说明",
    AI_summary_short: "短摘要", AI_summary_long: "长摘要", AI_take: "一句话点评", AI_qa: "面试问答",
};

/* 元数据对象 -> 编辑表单的原始字符串（与控件类型一致）。
 * 结构化字段转成人类可编辑的文本：标题一行一个；标签逗号分隔；
 * 问答每组「问：… / 答：…」，组间空一行。 */
function metaEditRaw(meta) {
    const m = meta && typeof meta === "object" ? meta : {};
    const out = {};
    for (const f of META_EDIT_FIELDS) {
        const v = m[f.key];
        if (f.key === "AI_tags") out[f.key] = tagItems(v).join(", ");
        else if (f.key === "AI_title") out[f.key] = titleItems(v).join("\n");
        else if (f.key === "AI_qa") out[f.key] = qaPairs(v).map((p) => "问：" + p.q + "\n答：" + p.a).join("\n\n");
        else if (f.key === "AI_take") out[f.key] = takeText(v);
        else if (f.key === "AI_freshness") out[f.key] = normalizeFreshness(v);
        else if (f.key === "status") out[f.key] = normalizeStatus(v) || (v == null ? "" : String(v));
        else if (f.key === "visibility") out[f.key] = normalizeVisibility(v) || (v == null ? "" : String(v));
        else out[f.key] = v == null ? "" : String(v);
    }
    return out;
}

/* 标签输入（逗号 / 中文逗号 / 换行分隔）-> 规整后的数组（去前导 #、空白换 -、去重）；空 -> null */
function parseMetaTags(raw) {
    const list = tagItems(raw);
    return list.length ? list : null;
}

/* 标题输入：一行一个 -> 数组（去空去重）；空 -> null */
function parseMetaTitles(raw) {
    const list = String(raw == null ? "" : raw).replace(/\r\n?/g, "\n").split("\n")
        .map((s) => s.trim()).filter(Boolean);
    return list.length ? Array.from(new Set(list)) : null;
}

/* 表单原始字符串 -> 新元数据对象（schema 2）。
 * 键顺序固定按 META_EDIT_FIELDS（=14 键模板）走；元数据里原有的未知键原样接在后面，不丢数据。 */
function metaFromEditRaw(meta, raw) {
    const src = meta && typeof meta === "object" ? meta : {};
    const rawStr = (k) => String(raw && raw[k] != null ? raw[k] : "");
    const val = (k) => rawStr(k).trim();
    const next = {};
    for (const f of META_EDIT_FIELDS) {
        const k = f.key;
        if (k === "AI_tags") next[k] = parseMetaTags(rawStr(k));
        else if (k === "AI_title") next[k] = parseMetaTitles(rawStr(k));
        else if (k === "AI_qa") {
            const pairs = parseQaText(rawStr(k), false).map((p) => ({ q: p.q, a: p.a }));
            next[k] = pairs.length ? pairs : null;
        } else if (k === "AI_take") next[k] = takeText(rawStr(k)) || null;
        else if (k === "status") { const t = val(k); next[k] = t === "" ? null : (normalizeStatus(t) || t); }
        else if (k === "visibility") { const t = val(k); next[k] = t === "" ? null : (normalizeVisibility(t) || t); }
        else if (k === "AI_freshness") { const t = val(k); next[k] = t === "" ? null : (normalizeFreshness(t) || t); }
        else if (k === "token_count") {
            const t = val(k);
            next[k] = t === "" ? 0 : (/^\d+$/.test(t) ? Number(t) : t);
        } else if (k === "AI_technical_depth") {
            const t = val(k);
            next[k] = t === "" ? null : (/^-?\d+(\.\d+)?$/.test(t) ? Number(t) : t);
        } else {
            const t = val(k);
            next[k] = t === "" ? null : t;
        }
    }
    for (const k of Object.keys(src)) {
        if (!(k in next)) next[k] = src[k];
    }
    return next;
}

/* 编辑校验：返回错误文案数组（空数组 = 可以保存）。删掉必填的工作流键会拦，其余空着不拦。 */
function validateMetaEdit(meta) {
    const errs = [];
    for (const k of FORMAT_KEYS) {
        if (!(k in meta)) continue;
        const v = meta[k];
        const text = asFormatText(v);
        if (isBlankValue(v)) {
            if (k === "status" || k === "visibility" || k === "created" || k === "token_count") {
                errs.push(META_FIELD_LABELS[k] + "（" + k + "）不能为空");
            }
            continue;
        }
        const rule = FORMAT_RULES[k];
        if (rule && rule.check) {
            const msg = rule.check(v, text);
            if (msg) errs.push(META_FIELD_LABELS[k] + "（" + k + "）：" + msg);
        }
    }
    return errs;
}

/* 只读展示的派生值：状态 / 可见性 / 时效 / 标题 / 标签 / 摘要…… */
function metaCardView(meta) {
    const m = meta && typeof meta === "object" ? meta : {};
    const titles = titleItems(m.AI_title);
    const tags = tagItems(m.AI_tags);
    const pairs = qaPairs(m.AI_qa);
    return {
        status: normalizeStatus(m.status) || String(m.status || "").trim(),
        visibility: normalizeVisibility(m.visibility) || String(m.visibility || "").trim(),
        freshness: normalizeFreshness(m.AI_freshness),
        depth: m.AI_technical_depth == null || m.AI_technical_depth === "" ? null : numOf(m.AI_technical_depth),
        tokens: numOf(m.token_count),
        createdRaw: m.created == null ? "" : String(m.created),
        created: parseStamp(m.created),
        verifiedRaw: m.AI_last_verified == null ? "" : String(m.AI_last_verified),
        verified: parseStamp(m.AI_last_verified),
        titles,
        tags,
        short: String(m.AI_summary_short || ""),
        summaryLong: String(m.AI_summary_long || ""),
        take: takeText(m.AI_take),
        qa: qaText(pairs),
        qaPairs: pairs,
        freshNote: String(m.AI_freshness_note || "").replace(/^\|-\s*/, ""),
    };
}

/* 右侧栏元数据面板（4.2.0）：和大纲同一个级别，挂在右侧边栏，不再是正文顶部的横幅。
 * 里面复用同一张 NoteMetaCard 卡片，但宿主是面板自己的 contentEl，不碰任何 markdown 视图。
 * 当前没有打开 md / 当前文章不在白名单时显示一行占位提示。 */
const META_VIEW_TYPE = "xyblue135-files-diy-meta";

class MetaPanelView extends obsidian_1.ItemView {
    constructor(leaf, plugin) {
        super(leaf);
        this.plugin = plugin;
        this.card = null;
    }
    getViewType() { return META_VIEW_TYPE; }
    getDisplayText() { return "元数据"; }
    getIcon() { return "list"; }

    async onOpen() {
        this.contentEl.empty();
        if (typeof this.contentEl.addClass === "function") this.contentEl.addClass("qf-meta-side");
        else if (this.contentEl.classList) this.contentEl.classList.add("qf-meta-side");
        /* 卡片挂在自己的子容器里，和宿主视图的 DOM 实现细节解耦 */
        this.bodyEl = document.createElement("div");
        this.bodyEl.className = "qf-meta-wrap";
        this.contentEl.appendChild(this.bodyEl);
        this.card = new NoteMetaCard(this.plugin, { contentEl: this.bodyEl });
        this.card.sync();
    }

    async onClose() {
        if (this.card) { try { this.card.destroy(); } catch (e) { } }
        this.card = null;
        this.bodyEl = null;
    }

    /* 插件侧统一调用的刷新入口（换文件 / 元数据重读 / 保存后） */
    refreshMeta() {
        if (this.card) { try { this.card.sync(); } catch (e) { console.warn("[files-diy] 元数据面板刷新失败", e); } }
    }
}

/* 每个面板画一张卡（挂在右侧栏的 MetaPanelView 上）。
 * 切文件、改元数据、关掉设置都在 sync() 里收口；编辑中不重画，避免冲掉没保存的输入。 */
class NoteMetaCard {
    constructor(plugin, view) {
        this.plugin = plugin;
        this.view = view;
        this.el = null;
        this.editing = false;
        this.filePath = "";
        this.controls = null;
        this.errEl = null;
    }

    get host() {
        const v = this.view;
        return (v && (v.contentEl || v.containerEl)) || null;
    }

    /* 面板自己不带 file，向插件取「当前正在看的那篇 md」；
     * 传进来的 view 若自带 file（旧测试 / 其他宿主）优先用它。 */
    get file() {
        let f = this.view && this.view.file;
        if (!f && this.plugin && typeof this.plugin.metaTargetFile === "function") f = this.plugin.metaTargetFile();
        return f && f.extension === "md" ? f : null;
    }

    destroy() {
        if (this.el) { try { this.el.remove(); } catch (e) { } }
        this.el = null;
        this.controls = null;
        this.errEl = null;
        this.editing = false;
    }

    ensureEl(host) {
        if (!host) return;
        if (!this.el) {
            this.el = document.createElement("div");
            this.el.className = "qf-note-meta";
        }
        if (this.el.parentElement !== host) host.insertBefore(this.el, host.firstChild || null);
    }

    metaNow() {
        const file = this.file;
        if (!file) return null;
        const m = this.plugin.metaOf ? this.plugin.metaOf(file) : null;
        return m && typeof m === "object" ? m : null;
    }

    /* 非受管 / 没有打开文章时的占位提示（不显示编辑按钮） */
    renderPlaceholder(text) {
        const el = this.el;
        if (!el) return;
        el.empty();
        const head = el.createDiv({ cls: "qf-meta-head" });
        head.createSpan({ cls: "qf-meta-kind", text: "元数据" });
        el.createDiv({ cls: "qf-meta-empty", text });
    }

    /* 每次刷新（换文件 / 元数据重读 / 保存后）都走这里。
     * 正在编辑时只保证卡片还在，绝不重画 —— 否则用户没保存的输入会被冲掉。 */
    sync() {
        const plugin = this.plugin;
        const host = this.host;
        const on = !!plugin.settings[META_CARD_SETTING];
        if (!host) return;
        if (!on) { this.destroy(); return; }
        this.ensureEl(host);
        const file = this.file;
        if (!file) {
            if (this.editing) return;
            this.filePath = "";
            this.renderPlaceholder("打开一篇文章后在这里显示它的元数据");
            return;
        }
        if (!plugin.isManaged(file)) {
            if (this.editing) return;
            this.filePath = file.path;
            this.renderPlaceholder("这篇不在 files-diy 白名单内");
            return;
        }
        if (this.filePath !== file.path) {
            this.filePath = file.path;
            this.editing = false;
            this.controls = null;
        }
        if (this.editing) return;
        this.renderView();
    }

    renderView() {
        const el = this.el;
        if (!el) return;
        el.empty();
        const meta = this.metaNow();
        const vm = metaCardView(meta || {});
        const openAll = !!this.plugin.settings.metaCardOpen;

        const head = el.createDiv({ cls: "qf-meta-head" });
        head.createSpan({ cls: "qf-meta-kind", text: "元数据" });
        const badge = (text, attr) => {
            const b = head.createSpan({ cls: "qf-meta-chip", text });
            if (attr) b.setAttr("data-state", attr);
            return b;
        };
        badge(vm.status === "完成" ? "完成" : vm.status === "未完成" ? "未完成" : "状态未设", vm.status || "none");
        badge(vm.visibility === "开放" ? "开放" : vm.visibility === "私密" ? "私密" : "可见性未设", vm.visibility || "none");
        if (vm.freshness) badge(FRESH_LABEL[vm.freshness] || String(vm.freshness), "fresh-" + vm.freshness);
        if (vm.depth != null) badge("深度 " + vm.depth);
        if (vm.tokens != null) badge("token " + vm.tokens);
        if (vm.created) badge("创建 " + fmtDateTime(vm.created));

        head.createDiv({ cls: "qf-meta-spacer" });
        const btnExpand = head.createEl("button", { cls: "qf-meta-btn", text: openAll ? "收起" : "展开" });
        btnExpand.addEventListener("click", (e) => {
            e.preventDefault(); e.stopPropagation();
            this.plugin.settings.metaCardOpen = !openAll;
            Promise.resolve(this.plugin.saveSettings()).catch(() => { });
            this.renderView();
        });
        const btnEdit = head.createEl("button", { cls: "qf-meta-btn", text: "编辑" });
        btnEdit.addEventListener("click", (e) => {
            e.preventDefault(); e.stopPropagation();
            this.startEdit();
        });

        if (!meta) {
            el.createDiv({ cls: "qf-meta-empty", text: "这篇还没有 files/metadata.json（点「编辑」新建一份 14 键模板）" });
            return;
        }

        const body = el.createDiv({ cls: "qf-meta-body" });
        const row = (label, text) => {
            if (!text) return;
            const r = body.createDiv({ cls: "qf-meta-row" });
            r.createSpan({ cls: "qf-meta-k", text: label });
            r.createSpan({ cls: "qf-meta-v", text });
        };
        /* 时间放最前面（复检 / 创建时间是文章新鲜度的第一判断依据，不该压在底部）；
         * 一律显示完整本地时间 YYYY-MM-DD HH:mm:ss，不显示 ISO 原串也不只留日期。 */
        row("创建时间", vm.created ? fmtDateTime(vm.created) : vm.createdRaw);
        row("复检", vm.verified ? fmtDateTime(vm.verified) : vm.verifiedRaw);
        /* AI_title：候选标题每个占一行（qf-meta-v 本来就是 pre-wrap） */
        row("标题", vm.titles.join("\n"));
        if (vm.tags.length) {
            const r = body.createDiv({ cls: "qf-meta-row" });
            r.createSpan({ cls: "qf-meta-k", text: "标签" });
            const v = r.createSpan({ cls: "qf-meta-v qf-meta-tags" });
            for (const t of vm.tags) v.createSpan({ cls: "qf-meta-tag", text: "#" + t });
        }
        row("短摘要", vm.short);
        if (openAll) {
            row("长摘要", vm.summaryLong);
            row("AI 锐评（仅供参考）", vm.take);
            row("问答", vm.qa);
            row("时效说明", vm.freshNote);
        } else if (vm.qa || vm.take || vm.summaryLong || vm.freshNote) {
            el.createDiv({ cls: "qf-meta-more", text: "… 还有长摘要 / 点评 / 问答 / 时效说明，点「展开」" });
        }
    }

    startEdit() {
        const el = this.el;
        if (!el) return;
        const meta = this.metaNow();
        this.raw = metaEditRaw(meta || newNoteMetadata(new Date()));
        this.editing = true;
        this.renderEdit();
    }

    renderEdit() {
        const el = this.el;
        if (!el) return;
        el.empty();
        const head = el.createDiv({ cls: "qf-meta-head" });
        head.createSpan({ cls: "qf-meta-kind", text: "编辑元数据" });
        head.createSpan({ cls: "qf-meta-sub", text: "写入 files/metadata.json，不碰 md 正文" });

        const form = el.createDiv({ cls: "qf-meta-form" });
        this.controls = {};
        const wideKinds = ["textarea", "lines", "qa"];
        for (const f of META_EDIT_FIELDS) {
            const wide = wideKinds.indexOf(f.kind) >= 0;
            const wrap = form.createDiv({ cls: "qf-meta-field" + (wide ? " is-wide" : "") });
            wrap.createEl("label", {
                cls: "qf-meta-label",
                text: META_FIELD_LABELS[f.key] + " · " + f.key + (f.hint ? "（" + f.hint + "）" : ""),
            });
            const cur = this.raw[f.key] == null ? "" : String(this.raw[f.key]);
            let ctl;
            if (f.kind === "select") {
                ctl = wrap.createEl("select", { cls: "qf-meta-input" });
                for (const opt of f.options) {
                    const ov = typeof opt === "string" ? opt : opt.value;
                    const ol = typeof opt === "string" ? (opt === "" ? "—" : opt) : opt.label;
                    const o = ctl.createEl("option", { text: ol });
                    o.value = ov;
                }
                ctl.value = cur;
            } else if (wide) {
                const minRows = f.kind === "qa" ? 4 : (f.kind === "lines" ? 2 : 2);
                ctl = wrap.createEl("textarea", {
                    cls: "qf-meta-input",
                    attr: { rows: String(Math.min(f.kind === "qa" ? 14 : 8, Math.max(minRows, cur.split("\n").length))) },
                });
                ctl.value = cur;
            } else {
                ctl = wrap.createEl("input", { cls: "qf-meta-input", type: f.kind === "number" ? "number" : "text" });
                ctl.value = cur;
            }
            ctl.dataset.key = f.key;
            this.controls[f.key] = ctl;
        }
        this.errEl = el.createDiv({ cls: "qf-meta-err" });
        const actions = el.createDiv({ cls: "qf-meta-actions" });
        const saveBtn = actions.createEl("button", { cls: "qf-meta-btn mod-cta", text: "保存" });
        const cancelBtn = actions.createEl("button", { cls: "qf-meta-btn", text: "取消" });
        saveBtn.addEventListener("click", (e) => {
            e.preventDefault(); e.stopPropagation();
            void this.saveEdit();
        });
        cancelBtn.addEventListener("click", (e) => {
            e.preventDefault(); e.stopPropagation();
            this.editing = false;
            this.controls = null;
            this.renderView();
        });
    }

    async saveEdit() {
        const file = this.file;
        if (!file || !this.controls) return;
        const raw = {};
        for (const f of META_EDIT_FIELDS) raw[f.key] = this.controls[f.key] ? this.controls[f.key].value : "";
        const next = metaFromEditRaw(this.metaNow(), raw);
        const errs = validateMetaEdit(next);
        if (errs.length) {
            if (this.errEl) this.errEl.setText("没保存：" + errs.join("；"));
            return;
        }
        const ok = await this.plugin.saveNoteMetadata(file, next);
        if (!ok) {
            if (this.errEl) this.errEl.setText("写入 files/metadata.json 失败");
            return;
        }
        this.editing = false;
        this.controls = null;
        this.renderView();
        new obsidian_1.Notice("已保存元数据：" + file.basename);
    }
}

/* ---------------- 顶栏面包屑定位（4.12.0） ----------------
 * Obsidian 的 Markdown 视图会在顶栏渲染文章所在目录的面包屑（.view-header-breadcrumb），
 * 原生在每段 span 上绑了 click -> file-explorer 的 revealInFolder（切到原生「文件」标签页）。
 * files-diy 在 document 捕获阶段先接住点击：命中的是面包屑、文章在白名单里、且树里能找到
 * 对应目录/笔记，就拦掉这次点击，改在本插件面板里展开 + 选中 + 滚到眼前；否则原样放行。 */
function elHasClassSafe(el, cls) {
    if (!el) return false;
    try {
        if (el.classList && typeof el.classList.contains === "function") return el.classList.contains(cls);
    } catch (e) { }
    try {
        if (typeof el.hasClass === "function") return el.hasClass(cls);
    } catch (e) { }
    return false;
}

function closestHeaderBreadcrumb(target) {
    let el = target || null;
    let guard = 0;
    while (el && guard++ < 40) {
        if (elHasClassSafe(el, "view-header-breadcrumb")) return el;
        el = el.parentElement || el.parentNode || el.parent || null;
    }
    return null;
}

/* 同一组面包屑里的所有段（按文档顺序）。真 DOM 走 querySelectorAll；离线替身走 children 遍历 */
function collectHeaderBreadcrumbs(seg) {
    const parent = seg && (seg.parentElement || seg.parentNode || seg.parent);
    if (!parent) return [];
    let list = null;
    try {
        if (typeof parent.querySelectorAll === "function") {
            list = Array.prototype.slice.call(parent.querySelectorAll(".view-header-breadcrumb"));
        }
    } catch (e) { list = null; }
    if (!list) {
        list = [];
        const walk = (n, out) => {
            const kids = (n && n.children) || [];
            for (let i = 0; i < kids.length; i++) {
                const c = kids[i];
                if (elHasClassSafe(c, "view-header-breadcrumb")) out.push(c);
                walk(c, out);
            }
        };
        walk(parent, list);
    }
    return list;
}

/* 在目录树里找定位目标：先按被点的目录路径找同 relPath 的节点（压平后的笔记 relPath 就是
 * 它所在的文章目录），找不到再按文章路径兜底（例如点的是白名单容器那一层，树里没这行）。 */
function findTreeLocateTarget(tree, dirPath, notePath) {
    if (!tree) return null;
    const wantDir = String(dirPath || "").replace(/^\/+|\/+$/g, "");
    const wantNote = String(notePath || "");
    let byDir = null, byNote = null;
    const walk = (n) => {
        if (!n || (byDir && byNote)) return;
        if (!byDir && wantDir && n.relPath === wantDir) byDir = n;
        if (!byNote && wantNote && n.type === "note" && n.item && n.item.path === wantNote) byNote = n;
        const kids = n.children || [];
        for (let i = 0; i < kids.length; i++) walk(kids[i]);
    };
    walk(tree);
    return byDir || byNote;
}

/* ---------------- 插件入口 ---------------- */

class FilesDiyPlugin extends obsidian_1.Plugin {
    async onload() {
        await this.loadSettings();
        this.index = new FilesDiyIndex(this);
        this._refreshTimer = 0;
        /* Token 统计的运行态（原 char-count-updater 那套防抖/自写标记） */
        this._tokenTimers = new Map();
        this._selfWrites = new Map();
        this._tokenBusy = false;
        /* 元数据（files/metadata.json）内存表：note.path -> 对象。
         * Obsidian 的 metadataCache 只认 md 的 frontmatter，不再管用了，得自己读； */
        this.metaStore = new Map();
        this.metaLoaded = false;
        this._metaTimer = 0;
        this.metaReady = this.loadAllMetadata().catch((e) => { console.warn("[files-diy] 加载元数据失败", e); });
        /* 启动后粗查一次：索引比白名单里最新的 md 还旧（离线改过文章）→ 只亮「有改动」提示，不自动重建 */
        Promise.resolve(this.metaReady).then(() => this.checkRagStaleOnStartup()).catch(() => { });
        /* 右侧栏元数据面板（4.2.0）：只同步面板视图；_metaCardTimer 做刷新防抖 */
        this._metaTargetPath = "";
        this._metaCardTimer = 0;
        /* RAG 运行时（4.8.0）：引擎懒加载；_ragDirty = 白名单文章 / 元数据变过
         *（4.15.0 起只是「有改动」提示，索引由用户点「重建RAG」手动重建） */
        this._ragDirty = false;
        this._ragEngine = null;
        this._ragEngineLib = null;
        this._ragThreads = 0;
        this._ragBuild = null;
        /* 孤儿附件扫描缓存（4.17.0）：null = 还没扫 / 已失效；byNote 按笔记路径挂 */
        this.orphanCache = null;
        this._orphanPromise = null;
        this._unloading = false;
        this._layoutReady = false;
        this._aiOpenTimer = 0;

        this.registerView(VIEW_TYPE, (leaf) => new FilesDiyView(leaf, this));
        this.registerView(RAG_VIEW_TYPE, (leaf) => new FilesDiyAiView(leaf, this));
        this.registerView(META_VIEW_TYPE, (leaf) => new MetaPanelView(leaf, this));

        /* 顶栏面包屑点击改道（4.12.0）：必须在 document 捕获阶段注册，才抢在原生 span 监听器前面 */
        try {
            if (typeof document !== "undefined" && typeof this.registerDomEvent === "function") {
                this.registerDomEvent(document, "click", (evt) => { this.handleHeaderBreadcrumbClick(evt); }, true);
            }
        } catch (e) { /* 没有 DOM / 老环境：不挂，行为同原生 */ }

        // 拼音表预热（不阻塞启动）
        ensurePinyin(this.app, this.manifest.dir);

        this.addCommand({
            id: "open-panel",
            name: "打开 files-diy 面板（左侧栏）",
            callback: () => this.activateView(true),
        });
        this.addCommand({
            id: "open-ai-panel",
            name: "打开 AI · RAG 面板（左侧栏）",
            callback: () => this.activateAiView(true),
        });
        this.addCommand({
            id: "open-meta-panel",
            name: "打开元数据面板（右侧栏）",
            callback: () => this.activateMetaView(true),
        });
        this.addCommand({
            id: "open",
            name: "files-diy（弹窗）",
            callback: () => new FilesDiyModal(this.app, this).open(),
        });
        this.addCommand({
            id: "rebuild",
            name: "重建搜索索引",
            callback: () => {
                this.index.markDirty();
                this.index.ensure();
                this.refreshViews();
                new obsidian_1.Notice("索引已重建：" + this.index.items.length + " 篇笔记");
            },
        });
        this.addCommand({
            id: "new-note",
            name: "新建笔记（在面板当前选中的目录下）",
            callback: () => this.newNoteFromCommand(),
        });
        /* 让 AI 建议目录：只生成可复制文本 + 解析回填，插件本身不联网 */
        this.addCommand({
            id: "ai-suggest-dir",
            name: "新建笔记：让 AI 建议目录（复制结构与提示词）",
            callback: () => this.aiSuggestFromCommand(),
        });
        /* 元数据格式校验：原 metadata-ai 的「格式巡检」并入，纯本地正则，不调用 AI */
        this.addCommand({
            id: "format-report",
            name: "格式校验：巡检白名单内全部笔记（14 键 + 孤儿附件）",
            callback: () => this.openFormatReport(),
        });
        /* Token 统计：原 char-count-updater 并入 */
        this.addCommand({
            id: "token-recount-all",
            name: "Token 统计：重算白名单内全部笔记的 token_count",
            callback: () => this.recountAllTokens(),
        });
        /* RAG 本地检索（4.8.0）：建索引 / 增量更新，跑在本地 ONNX 上，不联网 */
        this.addCommand({
            id: "rag-rebuild",
            name: "RAG：建立 / 更新本地检索索引（ONNX，离线）",
            callback: () => { void this.ragRebuildFromCommand().catch((e) => console.warn("[files-diy] RAG 索引失败", e)); },
        });
        /* GitHub 备份（4.23.0 起；4.24.0 改整库）：整个库快照 → GitHub 私有仓（本机 git + SSH，强制推送） */
        this.addCommand({
            id: "git-backup",
            name: "备份到 GitHub（整库快照强制推送到远程）",
            callback: () => { void this.gitBackupNow().catch((e) => console.warn("[files-diy] GitHub 备份失败", e)); },
        });

        // 侧栏图标：默认关（用户明确不要，只留左侧面板 tab）
        if (this.settings.ribbonIcon) {
            const ribbonEl = this.addRibbonIcon("folder-tree", "files-diy 面板", () => this.activateView(true));
            ribbonEl.addClass("xyblue135-ribbon", "xyblue135-ai");
        }

        // 文件 / 元数据变化 -> 防抖刷新面板
        // RAG 只对「白名单 md / 它的 files/metadata.json」标脏（库外目录、别的插件写文件都不算）；
        // 脏了也只是亮提示，索引由用户点「重建RAG」手动重建（4.15.0）
        const dirty = (file, oldPath) => {
            this.index.markDirty();
            if (this.isRagRelevant(file) || (oldPath && this.isRagRelevant(oldPath))) this._ragDirty = true;
            /* 孤儿附件只跟 md 内容 / 附件增删有关：只改 metadata.json（如 token_count）不重置缓存 */
            const isMeta = (x) => {
                const p = typeof x === "string" ? x : ((x && x.path) || "");
                return /\/files\/metadata\.json$/.test(p);
            };
            if (!isMeta(file) && !isMeta(oldPath)) this.invalidateOrphans();
            this.scheduleRefresh();
        };
        this.registerEvent(this.app.vault.on("create", dirty));
        this.registerEvent(this.app.vault.on("delete", dirty));
        this.registerEvent(this.app.vault.on("rename", dirty));
        this.registerEvent(this.app.vault.on("modify", dirty));
        this.registerEvent(this.app.metadataCache.on("changed", dirty));

        /* files/metadata.json 变了（改状态、AI 生成完字段、外部同步）-> 重读元数据再刷新。
         * metadata.json 不是 md，metadataCache 不管它，只能靠 vault 文件事件。 */
        const META_TAIL = "/" + META_DIR + "/" + META_FILE;
        const onMetaTouch = (file) => {
            const p = (file && file.path) || "";
            if (p.slice(-META_TAIL.length) === META_TAIL) this.scheduleMetaReload();
        };
        this.registerEvent(this.app.vault.on("modify", onMetaTouch));
        this.registerEvent(this.app.vault.on("create", onMetaTouch));
        this.registerEvent(this.app.vault.on("delete", onMetaTouch));

        /* Token 统计：只在「自己的白名单笔记被改」时重算，并且跳过插件自己写盘引起的那一次 */
        const onWrite = (file) => {
            if (!this.isManaged(file)) return;
            if (this.consumeSelfWrite(file.path)) return;
            this.scheduleTokenUpdate(file);
        };
        this.registerEvent(this.app.vault.on("modify", onWrite));
        this.registerEvent(this.app.vault.on("create", onWrite));
        this.registerEvent(this.app.vault.on("rename", onWrite));

        this.addSettingTab(new FilesDiySettingTab(this.app, this));

        /* 右侧栏元数据面板（4.2.0）：换文件 / 切编辑-阅读模式 / 拖动分栏都要同步一次。
         * 面板是独立视图，绝不往 markdown 正文里插任何东西。 */
        if (this.app.workspace && typeof this.app.workspace.on === "function") {
            const syncCards = (file) => {
                if (file && file.extension === "md") this._metaTargetPath = file.path;
                else {
                    const af = this.app.workspace.getActiveFile && this.app.workspace.getActiveFile();
                    if (af && af.extension === "md") this._metaTargetPath = af.path;
                }
                this.scheduleNoteMetaRefresh();
            };
            this.registerEvent(this.app.workspace.on("file-open", syncCards));
            this.registerEvent(this.app.workspace.on("active-leaf-change", syncCards));
            this.registerEvent(this.app.workspace.on("layout-change", syncCards));
            /* 记住 AI · RAG 标签页开没开着（手动关掉/拖走也能记到，不会下次启动又自己冒出来） */
            this.registerEvent(this.app.workspace.on("layout-change", () => this.scheduleAiPanelStateSync()));
        }

        this.app.workspace.onLayoutReady(() => {
            this._layoutReady = true;
            const af = this.app.workspace.getActiveFile && this.app.workspace.getActiveFile();
            if (af && af.extension === "md") this._metaTargetPath = af.path;
            /* 首次启动 / 升级后：开关开着、右侧栏还没有这个标签页、且开着 md 文章，就自动挂上去
             * （之后布局会被 Obsidian 保存，用户手动关掉标签页就不再强开） */
            if (this.settings[META_CARD_SETTING] !== false && af && af.extension === "md"
                && !this.app.workspace.getLeavesOfType(META_VIEW_TYPE).length) {
                Promise.resolve(this.activateMetaView(true)).catch((e) => console.warn("[files-diy] 打开元数据面板失败", e));
            }
            this.scheduleNoteMetaRefresh();
            /* AI · RAG 标签页：上次开着就恢复（独立字段，不跟整理页的 autoOpenPanel 绑在一起） */
            if (this.settings.aiPanelOpen && !this.app.workspace.getLeavesOfType(RAG_VIEW_TYPE).length) {
                Promise.resolve(this.activateAiView(false)).catch((e) => console.warn("[files-diy] 恢复 AI 面板失败", e));
            }
            if (!this.settings.autoOpenPanel) return;
            if (this.app.workspace.getLeavesOfType(VIEW_TYPE).length) return;   // 布局里已有，Obsidian 自己恢复
            Promise.resolve(this.activateView(true)).catch((e) => console.warn("[files-diy] 打开面板失败", e));
        });
    }

    /* 顶栏面包屑点击改道（4.12.0）：
     * 原生把 click 绑在每段 .view-header-breadcrumb 自己身上（切到原生「文件」标签页并 reveal 目录）。
     * 这里在捕获阶段先判断：是面包屑、这篇文章在白名单里、面包屑文字与文章目录逐段对得上、
     * 且 files-diy 的树里确实有对应节点 —— 才拦掉这次点击，改在 files-diy 面板里定位。
     * 只要有一项不成立就什么都不做，事件照常冒泡到原生监听器。 */
    handleHeaderBreadcrumbClick(evt) {
        try {
            if (!evt || evt.defaultPrevented) return false;
            if (typeof evt.button === "number" && evt.button !== 0) return false;
            if (evt.ctrlKey || evt.metaKey || evt.altKey || evt.shiftKey) return false;
            const seg = closestHeaderBreadcrumb(evt.target);
            if (!seg) return false;
            const segs = collectHeaderBreadcrumbs(seg);
            const idx = segs.indexOf(seg);
            if (idx < 0) return false;
            const ws = this.app && this.app.workspace;
            const file = ws && typeof ws.getActiveFile === "function" ? ws.getActiveFile() : null;
            if (!file || !file.path || !/\.md$/i.test(file.path)) return false;
            if (!pathInWhitelist(file.path, this.settings.whitelist)) return false;
            const folderPath = (file.parent && file.parent.path) || String(file.path).replace(/\/[^/]+$/, "");
            const parts = folderPath ? folderPath.split("/").filter(Boolean) : [];
            /* 面包屑逐段 = 文章所在目录每一层；段数或文字对不上（不是这篇文章的头部 / DOM 变了）不插手 */
            if (!parts.length || segs.length !== parts.length) return false;
            for (let i = 0; i < parts.length; i++) {
                if (String(segs[i].textContent || "").trim() !== parts[i]) return false;
            }
            const dirPath = parts.slice(0, idx + 1).join("/");
            let tree = null;
            try { tree = this.index && this.index.ensure().tree(); } catch (e) { tree = null; }
            if (!tree || !findTreeLocateTarget(tree, dirPath, file.path)) return false;
            /* 到这里才拦：原生监听器在 span 自己身上，捕获阶段停掉后它收不到 */
            if (typeof evt.preventDefault === "function") evt.preventDefault();
            if (typeof evt.stopImmediatePropagation === "function") evt.stopImmediatePropagation();
            else if (typeof evt.stopPropagation === "function") evt.stopPropagation();
            this.locateInPanel(dirPath, file.path);
            return true;
        } catch (e) {
            return false;
        }
    }

    /* 在左侧栏 files-diy 面板里定位到 dirPath / notePath：
     * 面板开着就切到它的标签页 + 定位（并补一次滚动，防侧栏刚展开时还没布局）；
     * 没开过就 activateView(true) 打开后再定位。 */
    locateInPanel(dirPath, notePath) {
        const ws = this.app && this.app.workspace;
        if (!ws) return;
        const run = (panel, leaf) => {
            if (!panel || panel.destroyed) return false;
            let ok = false;
            try { ok = panel.locatePath(dirPath, notePath); } catch (e) { ok = false; }
            if (ok) {
                /* revealLeaf / 展开侧栏可能是异步的：下一帧再滚一次，确保目标行真的在可视区 */
                window.setTimeout(() => {
                    try {
                        const cur = (leaf && leaf.view && leaf.view.panel) || panel;
                        if (cur && cur.destroyed === false && typeof cur.scrollToActive === "function") cur.scrollToActive();
                    } catch (e) { }
                }, 80);
            }
            return ok;
        };
        let leaf = null;
        try {
            const leaves = ws.getLeavesOfType ? (ws.getLeavesOfType(VIEW_TYPE) || []) : [];
            leaf = leaves[0] || null;
        } catch (e) { leaf = null; }
        const openPanel = leaf && leaf.view && leaf.view.panel;
        if (openPanel) {
            try { Promise.resolve(ws.revealLeaf(leaf)).catch(() => { }); } catch (e) { }
            if (run(openPanel, leaf)) return;
        }
        Promise.resolve(this.activateView(true)).then((lf) => {
            const p = lf && lf.view && lf.view.panel;
            if (p) run(p, lf);
        }).catch(() => { });
    }

    onunload() {
        this._unloading = true;
        if (this._refreshTimer) window.clearTimeout(this._refreshTimer);
        if (this._metaTimer) { window.clearTimeout(this._metaTimer); this._metaTimer = 0; }
        if (this._metaCardTimer) { window.clearTimeout(this._metaCardTimer); this._metaCardTimer = 0; }
        if (this._aiOpenTimer) { window.clearTimeout(this._aiOpenTimer); this._aiOpenTimer = 0; }
        try { this.app.workspace.detachLeavesOfType(META_VIEW_TYPE); } catch (e) { }
        /* 还没落盘的「最近打开」别丢：卸载时补一次 */
        if (this._recentTimer) {
            window.clearTimeout(this._recentTimer);
            this._recentTimer = null;
            Promise.resolve(this.saveSettings()).catch(() => { });
        }
        for (const timer of (this._tokenTimers || new Map()).values()) window.clearTimeout(timer);
        if (this._tokenTimers) this._tokenTimers.clear();
        if (this._selfWrites) this._selfWrites.clear();
        this.app.workspace.detachLeavesOfType(VIEW_TYPE);
        try { this.app.workspace.detachLeavesOfType(RAG_VIEW_TYPE); } catch (e) { }
        this.index = null;
    }

    /* AI · RAG 标签页开闭状态落盘（防抖 800ms；卸载途中不记账，免得把「开着」误写成「关了」） */
    scheduleAiPanelStateSync() {
        if (this._aiOpenTimer) window.clearTimeout(this._aiOpenTimer);
        this._aiOpenTimer = window.setTimeout(() => {
            this._aiOpenTimer = 0;
            if (this._unloading || !this._layoutReady || !this.app || !this.app.workspace) return;
            let open = false;
            try { open = this.app.workspace.getLeavesOfType(RAG_VIEW_TYPE).length > 0; } catch (e) { }
            if (!!this.settings.aiPanelOpen === open) return;
            this.settings.aiPanelOpen = open;
            Promise.resolve(this.saveSettings()).catch(() => { });
        }, 800);
    }

    /* 「最近打开」记账：只存 path + 时间戳，最新的在前，最多 RECENT_MAX 条 ——
     * 这是「浏览记录」，不是笔记元数据，绝不写进笔记或 metadata.json。
     * 600ms 防抖写盘：连着点几篇只会存一次 data.json。 */
    recordRecent(pathOrFile) {
        const path = typeof pathOrFile === "string" ? pathOrFile : (pathOrFile && pathOrFile.path);
        if (!path) return;
        const list = Array.isArray(this.settings.recentNotes) ? this.settings.recentNotes : [];
        const next = [{ path, t: Date.now() }];
        for (const r of list) {
            if (!r || !r.path || r.path === path) continue;
            next.push({ path: r.path, t: Number(r.t) || 0 });
            if (next.length >= RECENT_MAX) break;
        }
        this.settings.recentNotes = next;
        if (this._recentTimer) window.clearTimeout(this._recentTimer);
        this._recentTimer = window.setTimeout(() => {
            this._recentTimer = null;
            Promise.resolve(this.saveSettings()).catch(() => { });
        }, 600);
    }

    /* ---------- 元数据（files/metadata.json） ---------- */

    /* 取一篇笔记的元数据对象（没读过 / 没有文件 -> null，调用方自行退回空对象） */
    metaOf(file) {
        const p = typeof file === "string" ? file : (file && file.path);
        if (!p || !this.metaStore) return null;
        return this.metaStore.get(p) || null;
    }

    /* 改名后把内存里的元数据表跟着挪到新路径（metadata.json 跟着文件夹搬了，内容没变，只是查表 key 变了） */
    rekeyMeta(oldPath, newPath) {
        if (!this.metaStore || !oldPath || !newPath || oldPath === newPath) return;
        if (this.metaStore.has(oldPath)) {
            const m = this.metaStore.get(oldPath);
            this.metaStore.delete(oldPath);
            this.metaStore.set(newPath, m);
        }
        /* 「最近打开」里记的也是 path，顺手改到新路径（只是浏览记录，不是元数据） */
        const rn = this.settings && Array.isArray(this.settings.recentNotes) ? this.settings.recentNotes : null;
        if (rn) {
            let hit = false;
            for (const r of rn) if (r && r.path === oldPath) { r.path = newPath; hit = true; }
            if (hit) { try { Promise.resolve(this.saveSettings()).catch(() => { }); } catch (e) { } }
        }
        this._ragDirty = true;
    }

    /* 全量读一遍白名单内每篇的 files/metadata.json。
     * 每批 64 个并发：771 个小 JSON 大约百来毫秒，比一把 Promise.all 稳。 */
    async loadAllMetadata() {
        const vault = this.app.vault;
        const files = typeof vault.getMarkdownFiles === "function" ? vault.getMarkdownFiles() : [];
        const list = files.filter((f) => this.isManaged(f));
        const map = new Map();
        for (let s = 0; s < list.length; s += 64) {
            const batch = list.slice(s, s + 64);
            const res = await Promise.all(batch.map(async (f) => [f.path, await readMetadataFile(vault, f.path)]));
            for (const [p, data] of res) if (data) map.set(p, data);
        }
        this.metaStore = map;
        this.metaLoaded = true;
        if (this.index) { this.index.markDirty(); this.refreshViews(); }
        this.refreshNoteMetaCards();
        return map.size;
    }

    /* ---------- RAG（本地离线混合检索，4.8.0） ----------
     * 模型 / 运行时 / 索引都在库根下 ragBaseDir（默认 00-rag，不在白名单里）。
     * 引擎本体在 lib/rag.js：正文按 ## 结构切块 + 元数据块（按设置 skip 字段），
     * 向量走 ONNX（bge-small-zh-v1.5 量化，CLS pooling + L2），与 BM25 做 RRF 融合。
     * 索引 00-rag/index/{manifest.json, chunks.json, vectors.f32}，按文章 hash 增量复用。 */

    async ragLib() {
        return await ensureRagLib(this.app, (this.manifest && this.manifest.dir) || "");
    }

    /* 库根下 RAG 目录的绝对路径（模型 / 运行时 / 索引都在这）；拿不到库根（移动端）返回 "" */
    ragDirAbs() {
        let root = "";
        try {
            const adapter = this.app && this.app.vault && this.app.vault.adapter;
            if (adapter) {
                if (typeof adapter.getBasePath === "function") root = adapter.getBasePath();
                else if (typeof adapter.basePath === "string") root = adapter.basePath;
            }
        } catch (e) { root = ""; }
        root = String(root || "").replace(/\\/g, "/").replace(/\/+$/, "");
        if (!root) return "";
        const sub = String(this.settings.ragBaseDir || "00-rag").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
        return root + (sub ? "/" + sub : "");
    }

    markRagDirty() { this._ragDirty = true; }

    ragThreadsGuess() {
        if (this._ragThreads && this._ragThreads > 0) return this._ragThreads;
        try {
            const cores = (typeof navigator !== "undefined" && Number(navigator.hardwareConcurrency)) || 1;
            return cores >= 4 ? 4 : 1;       // 实测 4 线程接近线性加速；6+ 在 6 核机器上反而回退
        } catch (e) { return 1; }
    }

    /* 打开（或复用）引擎。多线程先做一次连通性探测（30s 超时），不可用就退回单线程。 */
    async openRagEngine(opts) {
        const o = opts || {};
        const lib = o.lib || await this.ragLib();
        if (!lib) throw new Error("lib/rag.js 加载失败，RAG 不可用");
        const baseDir = String(o.baseDir || this.ragDirAbs() || "").replace(/\\/g, "/").replace(/\/+$/, "");
        if (!baseDir) throw new Error("RAG 需要本地库目录（读不到库根绝对路径）");
        if (o.indexDir) {
            return new lib.RagEngine({
                baseDir, indexDir: o.indexDir,
                threads: Math.max(1, Number(o.threads) || this.ragThreadsGuess()),
            });
        }
        if (this._ragEngine && this._ragEngine.baseDir === baseDir && this._ragEngineLib === lib) return this._ragEngine;
        let threads = Math.max(1, Math.min(8, Math.round(Number(o.threads) || this.ragThreadsGuess())));
        const mk = (t) => new lib.RagEngine({ baseDir, threads: t });
        let engine = mk(threads);
        if (threads > 1) {
            let timer = 0;
            const arm = (ms) => new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("超时")), ms); });
            try {
                const model = await Promise.race([engine.ensureModel(), arm(30000)]);
                if (timer) { clearTimeout(timer); timer = 0; }
                await Promise.race([model.embedOne("连通性测试"), arm(30000)]);
                if (timer) { clearTimeout(timer); timer = 0; }
            } catch (e) {
                if (timer) clearTimeout(timer);
                console.warn("[files-diy] RAG 多线程推理不可用，退回单线程：", (e && e.message) || e);
                threads = 1;
                engine = mk(1);
            }
        }
        this._ragThreads = threads;
        this._ragEngine = engine;
        this._ragEngineLib = lib;
        return engine;
    }

    /* 读白名单内全部 md 正文 + metadata.json（给 RAG 构建/增量更新用）；32 个一批并发 */
    async collectRagArticles() {
        const vault = this.app && this.app.vault;
        const files = (vault && typeof vault.getMarkdownFiles === "function" ? vault.getMarkdownFiles() : [])
            .filter((f) => this.isManaged(f));
        const out = [];
        for (let s = 0; s < files.length; s += 32) {
            const part = files.slice(s, s + 32);
            const bodies = await Promise.all(part.map(async (f) => {
                try { const t = await vault.read(f); return String(t == null ? "" : t); } catch (e) { return null; }
            }));
            for (let i = 0; i < part.length; i++) {
                if (bodies[i] == null) continue;
                const fp = part[i].path;
                out.push({
                    rel: fp,
                    name: part[i].basename || String(fp).split("/").pop().replace(/\.md$/i, ""),
                    body: bodies[i],
                    meta: this.metaOf(fp) || {},
                });
            }
        }
        return out;
    }

    /* 构建 / 增量更新索引（同步 ONNX 向量）。opts: { force, onProgress, articles, settings, baseDir, indexDir, threads, batchSize, now } */
    async buildRagIndex(opts) {
        const o = opts || {};
        const lib = o.lib || await this.ragLib();
        if (!lib) throw new Error("lib/rag.js 加载失败");
        if (!this.metaLoaded) { try { await this.metaReady; } catch (e) { } }
        const engine = await this.openRagEngine({ lib, baseDir: o.baseDir, indexDir: o.indexDir, threads: o.threads });
        const articles = o.articles || await this.collectRagArticles();
        const settings = o.settings !== undefined ? o.settings : (this.settings.ragSettings || undefined);
        const startedAt = Date.now();
        const report = (done, total, phase, info) => {
            this._ragBuild = { running: true, phase, done, total, info: info || {}, startedAt };
            if (typeof o.onProgress === "function") { try { o.onProgress(done, total, phase, info); } catch (e) { } }
        };
        report(0, 0, "prepare");
        try {
            const res = await engine.build(articles, settings, {
                force: !!o.force,
                batchSize: Number(o.batchSize) || 8,
                onProgress: report,
                now: o.now,
            });
            this._ragDirty = false;
            this._ragBuild = { running: false, phase: "done", done: res.embedded, total: res.embedded, stats: res, startedAt, finishedAt: Date.now() };
            if (typeof o.onDone === "function") { try { o.onDone(res); } catch (e) { } }
            return res;
        } catch (e) {
            this._ragBuild = { running: false, phase: "error", error: String((e && e.message) || e), startedAt, finishedAt: Date.now() };
            throw e;
        }
    }

    /* 检索：没有索引抛 code=NO_INDEX（面板据此显示「建立索引」）。
     * 4.15.0 起检索永远直接用现有索引，不在检索前自动重建（那是每次搜索慢的根源）；
     * 索引过期只把 _ragDirty 标出来，结果带 dirty:true 给界面提示，重建交给顶栏「重建RAG」/ 命令。 */
    async ragSearch(query, opts) {
        const q = String(query == null ? "" : query).trim();
        if (!q) return { query: "", results: [], stale: false };
        const o = opts || {};
        const lib = o.lib || await this.ragLib();
        if (!lib) throw new Error("lib/rag.js 加载失败");
        const probe = new lib.RagEngine({
            baseDir: String(o.baseDir || this.ragDirAbs() || "").replace(/\\/g, "/").replace(/\/+$/, ""),
            indexDir: o.indexDir,
            threads: Math.max(1, Number(o.threads) || 1),
        });
        if (!probe.hasIndex()) {
            const err = new Error("RAG 索引还没有建立");
            err.code = "NO_INDEX";
            throw err;
        }
        const engine = await this.openRagEngine(o);
        if (!engine.index) engine.loadIndex();
        const res = await engine.search(q, this.settings.ragSettings || undefined, o);
        if (res) res.dirty = !!this._ragDirty;
        return res;
    }

    /* RAG 连通性（4.19.0 面板顶栏的指示灯）：只做文件检查，不加载模型、毫秒级，可以轮询。
     * 就绪 = lib/rag.js 拿得到 + 模型 / 词表 / ONNX 运行时都在 + 索引三件套齐。
     * 返回 { ok, code, reason }；reason 是给悬停提示看的中文原因。 */
    async ragHealth() {
        const lib = ragLibSync() || await this.ragLib();
        if (!lib) return { ok: false, code: "NO_LIB", reason: "lib/rag.js 没加载起来" };
        const baseDir = this.ragDirAbs();
        if (!baseDir) return { ok: false, code: "NO_DIR", reason: "读不到库根的 00-rag 目录（仅桌面端可用）" };
        const fs = nodeRequire("fs"), path = nodeRequire("path");
        if (!fs || !path) return { ok: false, code: "NO_FS", reason: "当前环境没有 Node fs/path" };
        const modelDir = path.join(baseDir, "models", lib.MODEL_NAME || "bge-small-zh-v1.5");
        const need = [
            [path.join(modelDir, "vocab.txt"), "分词词表"],
            [path.join(modelDir, "onnx", "model_quantized.onnx"), "ONNX 模型"],
            [path.join(baseDir, "ort", "ort.wasm.min.js"), "ONNX 运行时"],
            [path.join(baseDir, "ort", "ort-wasm-simd-threaded.mjs"), "ONNX 运行时"],
            [path.join(baseDir, "ort", "ort-wasm-simd-threaded.wasm"), "ONNX 运行时"],
        ];
        for (const it of need) {
            let has = false;
            try { has = fs.existsSync(it[0]); } catch (e) { has = false; }
            if (!has) return { ok: false, code: "NO_MODEL", reason: "缺少" + it[1] + "（" + it[0] + "）" };
        }
        const idxDir = path.join(baseDir, "index");
        const idxNeed = [["manifest.json", "索引 manifest"], ["chunks.json", "索引 chunks"], ["vectors.f32", "索引 vectors"]];
        for (const it of idxNeed) {
            let has = false;
            try { has = fs.existsSync(path.join(idxDir, it[0])); } catch (e) { has = false; }
            if (!has) return { ok: false, code: "NO_INDEX", reason: "索引还没建立（缺 " + it[1] + "）" };
        }
        return { ok: true, code: "", reason: "" };
    }

    /* ---------- AI 问答（本地 Ollama，4.18.0） ----------
     * 先由面板跑完本地 RAG 检索，把结果交过来：拼片段（buildAiContext）→ 拼提示词（buildAiMessages）
     * → POST {baseUrl}/api/chat（非流式，think 默认关）。返回 { answer, thinking, model, ms, sources, truncated, stats }。 */

    async aiAsk(question, ragRes, opts) {
        const o = opts || {};
        const cfg = normalizeAiSettings(o.settings || this.settings);
        const plain = o.plain === true || !!(ragRes && ragRes.plain === true);
        const useMeta = o.useMeta != null ? !!o.useMeta : cfg.useMeta;
        let ctx;
        let messages;
        if (plain) {
            /* RAG 关着 / 没就绪（4.19.0）：这次不查笔记，直接让模型凭知识作答 */
            ctx = { notes: [], text: "", chars: 0, truncated: false };
            messages = buildAiMessagesPlain(question, cfg);
        } else {
            const results = ragRes && Array.isArray(ragRes.results) ? ragRes.results : (Array.isArray(ragRes) ? ragRes : []);
            /* 4.21.0 元数据总开关：关掉后不读 metadata.json——元数据块（kind:"meta"）从上下文剥掉，只喂正文 */
            const ctxResults = useMeta ? results : stripMetaChunks(results);
            ctx = o.context || buildAiContext(ctxResults, { maxNotes: cfg.contextNotes, maxChars: aiContextCharBudget(cfg) });
            if (!ctx.notes.length) {
                const err = new Error(useMeta
                    ? "命中文章里没有可用的正文片段（可能只有元数据），AI 没有东西可以参考"
                    : "命中文章里没有可用的正文片段（元数据读取已关闭，只剩元数据块的文章没有正文可喂）");
                err.code = "NO_CONTEXT";
                throw err;
            }
            messages = buildAiMessages(question, ctx, cfg);
        }
        const startedAt = Date.now();
        /* 4.21.0 流式（开关默认关）：开了用 fetch 读 NDJSON 增量；没 fetch / fetch 连不上（CORS 等）就静默退回 requestUrl 非流式 */
        let out = null;
        if (cfg.stream) {
            try {
                out = await aiChatOllamaStream(cfg, messages, { timeoutMs: o.timeoutMs, onDelta: o.onDelta });
            } catch (e) {
                const code = e && e.code;
                if (code === "NO_STREAM" || code === "NETWORK") out = null;
                else throw e;
            }
        }
        if (!out) out = await aiChatOllama(cfg, messages, { timeoutMs: o.timeoutMs });
        if (!out.answer) {
            if (out.thinking) {
                throw new Error("模型把「回答上限」（" + cfg.maxTokens + " token）都花在思考上了，没给出正式回答；请关掉「深度思考」或把「回答上限」调大（例如 2000）");
            }
            throw new Error("模型返回了空回答（可能是回答上限太小或模型异常）");
        }
        return {
            answer: out.answer,
            thinking: out.thinking,
            streamed: !!out.streamed,
            model: cfg.model,
            ms: Date.now() - startedAt,
            plain,
            sources: ctx.notes.map((x) => ({ n: x.n, rel: x.rel, name: x.name })),
            truncated: ctx.truncated,
            chars: ctx.chars,
            stats: out.stats,
        };
    }

    /* 设置页「测试连接」：GET {baseUrl}/api/tags（+ /api/version），返回 { ok, version, models, model, modelInstalled } 或 { ok:false, error, baseUrl } */
    async aiTestConnection(opts) {
        const cfg = normalizeAiSettings((opts && opts.settings) || this.settings);
        const timeoutMs = Number(opts && opts.timeoutMs) || 8000;
        try {
            const r = await withTimeout(obsidianRequest({ url: cfg.baseUrl + "/api/tags", method: "GET", throw: false }), timeoutMs, "连接超时");
            const data = readJsonBody(r);
            if (Number(r && r.status) >= 400) throw new Error("HTTP " + r.status + " " + String((data && data.error) || "").trim());
            const models = ((data && data.models) || []).map((m) => String((m && (m.name || m.model)) || "")).filter(Boolean);
            let version = "";
            try {
                const vr = await withTimeout(obsidianRequest({ url: cfg.baseUrl + "/api/version", method: "GET", throw: false }), timeoutMs, "连接超时");
                const vd = readJsonBody(vr);
                version = String((vd && vd.version) || "");
            } catch (e) { version = ""; }
            const modelInstalled = models.some((m) => m === cfg.model || m === cfg.model + ":latest");
            return { ok: true, version, models, model: cfg.model, modelInstalled, baseUrl: cfg.baseUrl };
        } catch (e) {
            return { ok: false, error: String((e && e.message) || e), baseUrl: cfg.baseUrl };
        }
    }

    /* AI 连通性（4.19.0 面板顶栏的指示灯）：GET /api/tags 短超时（默认 2.5 秒）。
     * 连通 + 配置的模型已装才算正常；返回 { ok, code, reason, baseUrl, models? }。 */
    async aiHealth(opts) {
        const cfg = normalizeAiSettings((opts && opts.settings) || this.settings);
        const timeoutMs = Number(opts && opts.timeoutMs) || 2500;
        try {
            const r = await withTimeout(obsidianRequest({ url: cfg.baseUrl + "/api/tags", method: "GET", throw: false }), timeoutMs, "连接超时");
            const data = readJsonBody(r);
            if (Number(r && r.status) >= 400) throw new Error("HTTP " + r.status);
            const models = ((data && data.models) || []).map((m) => String((m && (m.name || m.model)) || "")).filter(Boolean);
            const installed = models.some((m) => m === cfg.model || m === cfg.model + ":latest");
            if (!installed) {
                return { ok: false, code: "NO_MODEL", reason: "Ollama 在跑，但没装模型「" + cfg.model + "」", baseUrl: cfg.baseUrl, models };
            }
            return { ok: true, code: "", reason: "", baseUrl: cfg.baseUrl, model: cfg.model, models };
        } catch (e) {
            return { ok: false, code: "UNREACHABLE", reason: "连不上 Ollama（" + cfg.baseUrl + "）：" + String((e && e.message) || e), baseUrl: cfg.baseUrl };
        }
    }

    /* 命令面板：重建/更新 RAG 索引（带进度 Notice） */
    async ragRebuildFromCommand() {
        const notice = new obsidian_1.Notice("RAG 索引：准备中…", 0);
        const say = (t) => { try { if (notice && typeof notice.setMessage === "function") notice.setMessage(t); else if (notice) notice.msg = t; } catch (e) { } };
        try {
            const res = await this.buildRagIndex({
                force: false,
                onProgress: (done, total, phase) => {
                    if (phase === "embed" && total > 0) say("RAG 索引：向量化 " + done + " / " + total);
                    else if (phase === "prepare") say("RAG 索引：读取文章…");
                },
            });
            say("RAG 索引就绪：" + res.notes + " 篇 / " + res.chunks + " 块（新算 " + res.embedded + "，复用 " + res.reusedChunks + "）");
            if (notice && typeof notice.hide === "function") setTimeout(() => { try { notice.hide(); } catch (e) { } }, 4000);
            return res;
        } catch (e) {
            say("RAG 索引失败：" + ((e && e.message) || e));
            throw e;
        }
    }

    /* 打开 RAG 设置弹窗：AI · RAG 面板开着就借面板的（保存后能顺手刷新结果区），否则直接弹 */
    async openRagSettings() {
        try {
            for (const t of [RAG_VIEW_TYPE, VIEW_TYPE]) {
                const leaves = this.app.workspace.getLeavesOfType(t) || [];
                for (const l of leaves) {
                    const p = l && l.view && l.view.panel;
                    if (p && typeof p.openRagSettings === "function") return p.openRagSettings();
                }
            }
        } catch (e) { }
        const lib = await this.ragLib();
        if (!lib) { new obsidian_1.Notice("lib/rag.js 加载失败，无法打开 RAG 设置"); return null; }
        const modal = new RagSettingsModal(this.app, this, lib, (saved) => {
            this.refreshViews();
            if (saved && saved.rebuild) { void this.ragRebuildFromCommand().catch(() => { }); }
        });
        modal.open();
        return modal;
    }

    /* ---------- 右侧栏元数据面板（4.2.0） ---------- */

    /* 元数据面板当前跟踪的那篇 md：优先最近一次 file-open 的 md，
     * 失效或没有就退回当前活动文件。 */
    metaTargetFile() {
        const ws = this.app && this.app.workspace;
        const vault = this.app && this.app.vault;
        let f = null;
        if (this._metaTargetPath && vault && typeof vault.getAbstractFileByPath === "function") {
            f = vault.getAbstractFileByPath(this._metaTargetPath);
        }
        if (!f && ws && typeof ws.getActiveFile === "function") f = ws.getActiveFile();
        return f && f.extension === "md" ? f : null;
    }

    /* 换文件 / 切模式时事件会连发好几个，120ms 防抖后统一刷新右侧栏面板 */
    scheduleNoteMetaRefresh() {
        if (this._metaCardTimer) window.clearTimeout(this._metaCardTimer);
        this._metaCardTimer = window.setTimeout(() => {
            this._metaCardTimer = 0;
            this.refreshNoteMetaCards();
        }, 120);
    }

    /* 刷新右侧栏里的元数据面板；关掉开关就把面板标签页收掉。
     * 编辑中的卡片会被 sync() 原样保留（不能把用户没保存的输入冲掉）。 */
    refreshNoteMetaCards() {
        const ws = this.app && this.app.workspace;
        if (!ws || typeof ws.getLeavesOfType !== "function") return;
        let leaves = [];
        try { leaves = ws.getLeavesOfType(META_VIEW_TYPE) || []; } catch (e) { leaves = []; }
        const on = this.settings[META_CARD_SETTING] !== false;
        if (!on) {
            if (leaves.length) { try { ws.detachLeavesOfType(META_VIEW_TYPE); } catch (e) { } }
            return;
        }
        for (const leaf of leaves) {
            const v = leaf && leaf.view;
            if (!v) continue;
            if (typeof v.refreshMeta === "function") {
                try { v.refreshMeta(); } catch (e) { console.warn("[files-diy] 元数据面板刷新失败", e); }
            } else if (typeof v.refresh === "function") {
                try { v.refresh(); } catch (e) { console.warn("[files-diy] 元数据面板刷新失败", e); }
            }
        }
    }

    /* 打开（或聚焦）右侧栏里的元数据面板，和大纲同一个位置。
     * 优先 ensureSideLeaf；没有就走 getRightLeaf（先找现成的，没有再新建），绝不碰左侧栏的 files 面板。 */
    async activateMetaView(reveal) {
        const ws = this.app.workspace;
        let leaf = ws.getLeavesOfType(META_VIEW_TYPE)[0];
        if (!leaf) {
            if (typeof ws.ensureSideLeaf === "function") {
                try {
                    const l = await ws.ensureSideLeaf(META_VIEW_TYPE, "right", { active: false, reveal: reveal !== false });
                    if (l) return l;
                } catch (e) { /* 老版本没有这个方法，走下面的退路 */ }
            }
            leaf = (typeof ws.getRightLeaf === "function" ? ws.getRightLeaf(false) : null)
                || (typeof ws.getRightLeaf === "function" ? ws.getRightLeaf(true) : null);
            if (!leaf) return null;
            const cur = leaf.view && leaf.view.getViewType ? leaf.view.getViewType() : "";
            if (cur && cur !== META_VIEW_TYPE && cur !== "empty") return null;   // 被别的视图占着，不动它
            await leaf.setViewState({ type: META_VIEW_TYPE, active: false });
        }
        if (reveal !== false) ws.revealLeaf(leaf);
        return leaf;
    }

    /* 元数据卡的「保存」：只写 files/metadata.json，不碰 md 正文。
     * 写完同时更新内存表（面板 / 卡片立刻变），再让索引重算与面板刷新。 */
    async saveNoteMetadata(file, data) {
        if (!file) return false;
        const vault = this.app.vault;
        /* 落盘前统一规范化成 schema 2（键序 / 数组 / null），保证盘上结构永远一致 */
        const clean = canonicalMeta(data);
        let written = false;
        try { written = await writeMetadataFile(vault, file.path, clean); } catch (e) { written = false; }
        if (!written) return false;
        if (!this.metaStore) this.metaStore = new Map();
        this.metaStore.set(file.path, clean);
        this.metaLoaded = true;
        this._ragDirty = true;
        if (this.index) this.index.markDirty();
        this.refreshViews();
        this.refreshNoteMetaCards();
        return true;
    }

    /* metadata.json 变动后的重读（防抖：编辑器 / AI 插件可能连写好几个文件） */
    scheduleMetaReload() {
        if (this._metaTimer) window.clearTimeout(this._metaTimer);
        this._metaTimer = window.setTimeout(() => {
            this._metaTimer = 0;
            Promise.resolve(this.loadAllMetadata()).catch(() => { });
        }, 300);
    }

    scheduleRefresh() {
        if (this._refreshTimer) window.clearTimeout(this._refreshTimer);
        this._refreshTimer = window.setTimeout(() => this.refreshViews(), 900);
    }

    refreshViews() {
        for (const leaf of this.app.workspace.getLeavesOfType(VIEW_TYPE)) {
            const v = leaf.view;
            if (v && v.panel) v.panel.refresh();
        }
        /* AI · RAG 面板只对齐顶栏状态（AI 开关之类），不打断正在进行的检索或已有结果 */
        try {
            for (const leaf of this.app.workspace.getLeavesOfType(RAG_VIEW_TYPE)) {
                const v = leaf.view;
                if (v && v.panel) v.panel.refresh();
            }
        } catch (e) { }
    }

    /* 打开（或聚焦）左侧栏里的面板。
     * 关键：绝不能用 getLeftLeaf(false) —— 有些版本它会返回「文件」那个 leaf，
     * setViewState 直接把文件浏览器吃掉。优先 ensureSideLeaf（有则复用、无则新建），
     * 退路是 getLeftLeaf(true)（强制新建），且拿到非空 leaf 就放弃，不碰别人的视图。 */
    async activateView(reveal) {
        const ws = this.app.workspace;
        let leaf = ws.getLeavesOfType(VIEW_TYPE)[0];
        if (!leaf) {
            if (typeof ws.ensureSideLeaf === "function") {
                try {
                    const l = await ws.ensureSideLeaf(VIEW_TYPE, "left", { active: true, reveal: reveal !== false });
                    if (l) return l;
                } catch (e) { /* 老版本没有这个方法，走下面的退路 */ }
            }
            leaf = ws.getLeftLeaf(true);
            if (!leaf) return null;
            const cur = leaf.view && leaf.view.getViewType ? leaf.view.getViewType() : "";
            if (cur && cur !== VIEW_TYPE && cur !== "empty") return null;   // 被别的视图占着，不动它
            await leaf.setViewState({ type: VIEW_TYPE, active: true });
        }
        if (reveal !== false) ws.revealLeaf(leaf);
        return leaf;
    }

    /* 打开（或聚焦）左侧栏里的 AI · RAG 面板（第二个标签页）。
     * 和 activateView 同一套策略：ensureSideLeaf 优先、退路 getLeftLeaf(true)，
     * 拿到非空 leaf 就放弃 —— 绝不吃掉「文件」「搜索」或别的插件视图。 */
    async activateAiView(reveal) {
        const ws = this.app.workspace;
        let leaf = ws.getLeavesOfType(RAG_VIEW_TYPE)[0];
        if (!leaf) {
            if (typeof ws.ensureSideLeaf === "function") {
                try {
                    const l = await ws.ensureSideLeaf(RAG_VIEW_TYPE, "left", { active: true, reveal: reveal !== false });
                    if (l) return l;
                } catch (e) { /* 老版本没有这个方法，走下面的退路 */ }
            }
            leaf = ws.getLeftLeaf(true);
            if (!leaf) return null;
            const cur = leaf.view && leaf.view.getViewType ? leaf.view.getViewType() : "";
            if (cur && cur !== RAG_VIEW_TYPE && cur !== "empty") return null;   // 被别的视图占着，不动它
            await leaf.setViewState({ type: RAG_VIEW_TYPE, active: true });
        }
        if (reveal !== false) ws.revealLeaf(leaf);
        return leaf;
    }

    /* 命令面板入口：先确保面板开着，再把新建条展开 */
    async newNoteFromCommand() {
        const leaf = await this.activateView(true);
        const view = leaf && leaf.view;
        if (view && view.panel) view.panel.openNewBar();
    }

    /* 命令面板入口：让 AI 建议目录（面板没开也能用，模态本身不依赖面板可见） */
    async aiSuggestFromCommand() {
        const leaf = await this.activateView(true);
        const view = leaf && leaf.view;
        if (view && view.panel) view.panel.openAiSuggest();
        else new obsidian_1.Notice("先打开 files-diy 面板再试");
    }

    /* ==================== 元数据格式校验 ==================== */

    openFormatReport() {
        this.index.markDirty();
        this.index.ensure();
        const report = this.buildFormatReport();
        const modal = new FormatReportModal(this.app, report);
        this.lastFormatModal = modal;
        modal.open();
        /* 孤儿附件要读全部白名单 md 正文，异步扫；扫完回填到已经打开的弹窗里 */
        const fallback = { byNote: new Map(), unowned: [], count: 0, orphans: [] };
        const finish = (cache) => {
            try {
                const or = this.buildOrphanReport(cache || fallback);
                report.orphan = or;
                if (this.lastFormatModal === modal) modal.setOrphans(or);
            } catch (e) { }
        };
        try {
            const p = this.scanOrphans();
            if (p && typeof p.then === "function") p.then(finish, () => finish(fallback));
            else finish(p);
        } catch (e) { finish(fallback); }
        return report;
    }

    /* 汇总：逐篇看 item.format（建索引时就算好了，和 @格式 筛选用的是同一份结果） */
    buildFormatReport() {
        this.index.ensure();
        const rows = [];
        const totals = { missing: 0, empty: 0, fail: 0, warn: 0, unknown: 0 };
        let bad = 0;
        for (const item of this.index.items) {
            const f = item.format;
            if (!f) continue;
            const unknown = (f.unknown || []).length;
            const n = f.missing.length + f.empty.length + f.fail.length + f.warn.length + unknown;
            if (!n) continue;
            if (hasFormatProblem(f)) bad += 1;
            totals.missing += f.missing.length;
            totals.empty += f.empty.length;
            totals.fail += f.fail.length;
            totals.warn += f.warn.length;
            totals.unknown += unknown;
            rows.push({ item, issues: f });
        }
        const orphan = this.orphanCache
            ? this.buildOrphanReport(this.orphanCache)
            : { status: "pending", rows: [], unowned: [], count: 0, notes: 0 };
        return { rows, totals, bad, scanned: this.index.items.length, orphan };
    }

    /* 把扫描缓存整理成报告里的「孤儿附件」段（按笔记归类） */
    buildOrphanReport(cache) {
        const rows = [];
        const byNote = (cache && cache.byNote) || new Map();
        try { this.index.ensure(); } catch (e) { }
        for (const item of (this.index && this.index.items) || []) {
            const files = byNote.get(item.path);
            if (files && files.length) rows.push({ item, files });
        }
        const unowned = (cache && cache.unowned) ? cache.unowned.slice() : [];
        return {
            status: "done",
            rows, unowned,
            count: Number(cache && cache.count) || 0,
            notes: rows.length,
            scannedAt: (cache && cache.scannedAt) || Date.now(),
        };
    }

    /* ==================== Token 统计（原 char-count-updater 并入） ==================== */

    tokenOpts() {
        const s = this.settings;
        return {
            split: !!s.tokenSplitMode,
            unified: Number(s.tokenUnifiedFactor) || 0,
            cn: Number(s.tokenCnFactor) || 0,
            en: Number(s.tokenEnFactor) || 0,
        };
    }

    /* RAG 索引只吃两样：白名单内 md 正文 / 它的 files/metadata.json。
     * 库里别处变动（库外目录、别的插件写文件）不该把 RAG 标脏。 */
    isRagRelevant(x) {
        const p = typeof x === "string" ? x : ((x && x.path) || "");
        if (!p) return false;
        const wl = this.settings && this.settings.whitelist;
        if (/\.md$/i.test(p)) return pathInWhitelist(p, wl);
        if (p.slice(-(META_DIR.length + META_FILE.length + 2)) === "/" + META_DIR + "/" + META_FILE) return pathInWhitelist(p, wl);
        return false;
    }

    /* 启动时粗查一次：有索引的话，manifest 比白名单里最新的 md 还旧 = 离线改过文章；
     * 只把 _ragDirty 置真（亮提示），绝不自动重建。 */
    async checkRagStaleOnStartup() {
        try {
            const vault = this.app && this.app.vault;
            const adapter = vault && vault.adapter;
            if (!adapter || typeof adapter.stat !== "function") return false;
            const sub = String(this.settings.ragBaseDir || "00-rag").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "") || "00-rag";
            const st = await adapter.stat(sub + "/index/manifest.json");
            if (!st || !st.mtime) return false;
            const files = (typeof vault.getMarkdownFiles === "function" ? vault.getMarkdownFiles() : []).filter((f) => this.isManaged(f));
            for (const f of files) {
                if (f && f.stat && Number(f.stat.mtime) > Number(st.mtime)) { this._ragDirty = true; return true; }
            }
        } catch (e) { }
        return false;
    }

    /* 只管白名单里的 md —— 和索引 / 面板是同一个范围，不会去动自治系统外面的文件 */
    isManaged(file) {
        return !!(file && file.extension === "md" && pathInWhitelist(file.path, this.settings.whitelist));
    }

    /* ---------- 孤儿附件扫描（4.17.0） ---------- */

    invalidateOrphans() {
        this.orphanCache = null;
    }

    orphansFor(item) {
        const c = this.orphanCache;
        if (!c || !item) return null;
        const list = c.byNote && c.byNote.get(item.path);
        return list && list.length ? list : null;
    }

    /* 扫描白名单内的孤儿附件（结果缓存到 this.orphanCache；同一时间只跑一份）。
     * 读白名单内全部 md 正文收集引用名，再比对白名单内 files/ 下的文件；
     * 孤儿按文章目录挂到 byNote（item.path -> [文件]），目录里没有笔记的进 unowned。 */
    async scanOrphans(force) {
        if (!force && this.orphanCache) return this.orphanCache;
        if (this._orphanPromise) return this._orphanPromise;
        const vault = this.app && this.app.vault;
        const roots = normalizeWhitelist(this.settings && this.settings.whitelist);
        const job = (async () => {
            const mdFiles = (vault && typeof vault.getMarkdownFiles === "function" ? vault.getMarkdownFiles() : [])
                .filter((f) => f && f.path && /\.md$/i.test(f.path) && pathInWhitelist(f.path, roots));
            const texts = await Promise.all(mdFiles.map(async (f) => {
                try {
                    if (typeof vault.cachedRead === "function") return await vault.cachedRead(f);
                    if (typeof vault.read === "function") return await vault.read(f);
                    if (vault.adapter && typeof vault.adapter.read === "function") return await vault.adapter.read(f.path);
                } catch (e) { }
                return "";
            }));
            const all = vault && typeof vault.getFiles === "function" ? vault.getFiles() : [];
            const res = scanOrphansFromData(all, texts, roots);
            try { this.index.ensure(); } catch (e) { }
            const items = (this.index && this.index.items) || [];
            const dirNotes = new Map();
            for (const it of items) {
                if (!it || !it.dirRel) continue;
                if (!dirNotes.has(it.dirRel)) dirNotes.set(it.dirRel, []);
                dirNotes.get(it.dirRel).push(it);
            }
            const byNote = new Map();
            const unowned = [];
            for (const [dir, list] of res.byDir) {
                const notes = dirNotes.get(dir);
                if (!notes || !notes.length) { unowned.push.apply(unowned, list); continue; }
                for (const it of notes) byNote.set(it.path, list);
            }
            return {
                byDir: res.byDir, byNote, orphans: res.orphans, unowned,
                total: res.total, count: res.orphans.length, scannedAt: Date.now(),
            };
        })();
        this._orphanPromise = job;
        try {
            const cache = await job;
            this.orphanCache = cache;
            return cache;
        } catch (e) {
            const empty = {
                byDir: new Map(), byNote: new Map(), orphans: [], unowned: [],
                total: 0, count: 0, scannedAt: Date.now(), error: String((e && e.message) || e),
            };
            this.orphanCache = empty;
            return empty;
        } finally {
            if (this._orphanPromise === job) this._orphanPromise = null;
        }
    }

    markSelfWrite(path) {
        this._selfWrites.set(path, Date.now() + 5000);
    }

    consumeSelfWrite(path) {
        const until = this._selfWrites.get(path);
        if (!until) return false;
        this._selfWrites.delete(path);
        return Date.now() <= until;
    }

    /* 防抖：停止编辑 N 秒后才算，避免每敲一个字就 processFrontMatter 一次 */
    scheduleTokenUpdate(file) {
        if (!this.settings.tokenCountEnabled) return;
        const prev = this._tokenTimers.get(file.path);
        if (prev) window.clearTimeout(prev);
        const delay = Math.max(250, Number(this.settings.tokenDebounceMs) || 5000);
        const timer = window.setTimeout(() => {
            this._tokenTimers.delete(file.path);
            void this.recountFile(file);
        }, delay);
        this._tokenTimers.set(file.path, timer);
    }

    async readText(file) {
        const vault = this.app.vault;
        try {
            if (typeof vault.cachedRead === "function") return await vault.cachedRead(file);
            if (typeof vault.read === "function") return await vault.read(file);
            if (vault.adapter && typeof vault.adapter.read === "function") return await vault.adapter.read(file.path);
        } catch (e) { }
        return "";
    }

    /* 重算一篇：值没变就不写。token_count 现在在 files/metadata.json：
     * 只改这一个字段（JSON.parse → 改字段 → JSON.stringify），其余键与顺序原样保留。
     * 键不存在就不新建字段（和以前一样，只写已存在的 token_count）。 */
    async recountFile(file) {
        const vault = this.app.vault;
        if (!this.isManaged(file)) return false;
        const text = await this.readText(file);
        const meta = await readMetadataFile(vault, file.path);
        if (!meta) return false;
        if (!Object.prototype.hasOwnProperty.call(meta, "token_count")) return false;
        const want = estimateTokens(analyzeBody(splitFrontmatter(text).body), this.tokenOpts());
        if (Number(meta.token_count) === want) return false;
        meta.token_count = want;
        try {
            const written = await writeMetadataFile(vault, file.path, meta);
            if (!written) return false;
            if (!this.metaStore) this.metaStore = new Map();
            this.metaStore.set(file.path, meta);
            return true;
        } catch (e) {
            console.warn("[files-diy] 写 token_count 失败", file.path, e);
            return false;
        }
    }

    /* 命令：全量重算一次（换了倍率之后用） */
    async recountAllTokens() {
        if (this._tokenBusy) { new obsidian_1.Notice("还在算，等这一轮跑完"); return; }
        this._tokenBusy = true;
        const files = this.app.vault.getMarkdownFiles().filter((f) => this.isManaged(f));
        let changed = 0;
        try {
            for (const file of files) {
                if (await this.recountFile(file)) changed += 1;
            }
        } finally {
            this._tokenBusy = false;
        }
        new obsidian_1.Notice("Token 统计：检查 " + files.length + " 篇，更新 " + changed + " 篇");
        this.index.markDirty();
        this.refreshViews();
        return { scanned: files.length, changed };
    }

    /* 库根绝对路径（GitHub 备份用；与 ragDirAbs 同一口径）；拿不到（移动端 / 测试替身）返回 "" */
    vaultBaseAbs() {
        let root = "";
        try {
            const adapter = this.app && this.app.vault && this.app.vault.adapter;
            if (adapter) {
                if (typeof adapter.getBasePath === "function") root = adapter.getBasePath();
                else if (typeof adapter.basePath === "string") root = adapter.basePath;
            }
        } catch (e) { root = ""; }
        return String(root || "").replace(/\\/g, "/").replace(/\/+$/, "");
    }

    /* ---------------- GitHub 备份（4.23.0 起；4.24.0 改整库） ----------------
     * 手动触发（设置页按钮 / 命令面板）：扫大文件 → 有则弹确认框 → 调本机 git init/config/add/commit/push --force。
     * 4.24.0 起备份整库（.git 在库根，work-tree = 整个库；排除项看库根 .gitignore）。
     * 每次强制推送覆盖远端 main；备份完把时间与结果写进 settings（data.json），设置页状态行同步更新。 */
    async gitBackupNow(opts) {
        const o = opts || {};
        if (this._gitBackupBusy) { new obsidian_1.Notice("正在备份到 GitHub，请稍等…"); return null; }
        const base = this.vaultBaseAbs();
        const paths = gitBackupPaths(base);
        if (!base || !paths) {
            new obsidian_1.Notice("拿不到库的绝对路径（只有桌面端能备份到 GitHub）");
            return null;
        }
        const fs = nodeRequire("fs");
        if (!fs || !fs.existsSync(paths.workTree)) {
            new obsidian_1.Notice("找不到库目录：" + paths.workTree);
            return null;
        }
        const bigMb = Number(this.settings && this.settings.gitBackupBigFileMB) || GIT_BACKUP_BIG_MB;
        const big = scanBigFiles(paths.workTree, bigMb * 1024 * 1024);
        if (big.length && !o.skipConfirm) {
            return await new Promise((resolve) => {
                const modal = new GitBackupConfirmModal(this.app, big, bigMb,
                    () => { this._doGitBackup(paths, big).then(resolve); },
                    () => resolve(null));
                this.lastGitBackupModal = modal;   // 测试 / 调试直接拿它点按钮
                modal.open();
            });
        }
        return this._doGitBackup(paths, big);
    }

    async _doGitBackup(paths, big) {
        if (this._gitBackupBusy) return null;
        this._gitBackupBusy = true;
        const notice = new obsidian_1.Notice("正在备份到 GitHub…");
        try {
            const gitBin = await findGitBinary();
            if (!gitBin) return await this._finishGitBackup(false, "没找到本机 git（装 Git for Windows 或把 git 加进 PATH）", null);
            const repo = String((this.settings && this.settings.gitBackupRepo) || GIT_BACKUP_DEFAULT_REPO).trim();
            const res = await gitBackupRun({ workTree: paths.workTree, gitDir: paths.gitDir, repo, gitBin });
            return await this._finishGitBackup(!!res.ok, res.message, res);
        } catch (e) {
            return await this._finishGitBackup(false, String((e && e.message) || e), null);
        } finally {
            this._gitBackupBusy = false;
            try { if (notice && typeof notice.hide === "function") notice.hide(); } catch (e) { }
        }
    }

    async _finishGitBackup(ok, message, res) {
        if (this.settings) {
            this.settings.gitBackupLastAt = Date.now();
            this.settings.gitBackupLastOk = !!ok;
            this.settings.gitBackupLastMsg = String(message || "").slice(0, 300);
            try { await this.saveSettings(); } catch (e) { }
            try {
                const el = this._gitBackupStatusEl;
                if (el && el.isConnected !== false && typeof el.setText === "function") el.setText(gitBackupStatusText(this.settings));
            } catch (e) { }
        }
        new obsidian_1.Notice(ok ? ("GitHub 备份完成：" + message) : ("GitHub 备份失败：" + message));
        return res || { ok: !!ok, message };
    }

    async loadSettings() {
        const raw = (await this.loadData()) || {};
        const loaded = Object.assign({}, DEFAULT_SETTINGS, raw);
        /* 旧版只有一个「搜索范围」rootFolder，现在换成白名单数组。
         * 迁移一次：老值非空就当成唯一白名单项；老值是死的 my_blog/00_docs 就丢掉用默认。 */
        if (!Array.isArray(loaded.whitelist) || !loaded.whitelist.length) {
            const legacy = String(loaded.rootFolder || "").trim().replace(/^\/+|\/+$/g, "");
            loaded.whitelist = legacy && legacy !== "my_blog/00_docs" ? [legacy] : DEFAULT_WHITELIST.slice();
        }
        delete loaded.rootFolder;
        /* 浏览记录：老库没有这个键；data.json 里被手改坏了就当空表，别让它把面板带崩 */
        if (!Array.isArray(loaded.recentNotes)) loaded.recentNotes = [];
        /* RAG：目录名给个默认；ragSettings 只在「RAG 设置」里改过后才是对象，其余情况走默认值 */
        if (!loaded.ragBaseDir || typeof loaded.ragBaseDir !== "string") loaded.ragBaseDir = "00-rag";
        if (!loaded.ragSettings || typeof loaded.ragSettings !== "object") loaded.ragSettings = null;
        if (typeof loaded.ragEnabled !== "boolean") loaded.ragEnabled = true;
        if (typeof loaded.aiEnabled !== "boolean") loaded.aiEnabled = false;
        if (typeof loaded.aiPanelOpen !== "boolean") loaded.aiPanelOpen = false;
        /* AI 问答（本地 Ollama）：越界 / 空值统一归一到合法值，data.json 里不留脏数据 */
        const aiCfg = normalizeAiSettings(loaded);
        loaded.aiBaseUrl = aiCfg.baseUrl;
        loaded.aiModel = aiCfg.model;
        loaded.aiThink = aiCfg.think;
        loaded.aiNumCtx = aiCfg.numCtx;
        loaded.aiMaxTokens = aiCfg.maxTokens;
        loaded.aiContextNotes = aiCfg.contextNotes;
        loaded.aiContextChars = aiCfg.contextChars;
        loaded.aiPromptRag = aiCfg.promptRag;
        loaded.aiPromptPlain = aiCfg.promptPlain;
        loaded.aiStream = aiCfg.stream;
        loaded.aiUseMeta = aiCfg.useMeta;
        this.settings = loaded;
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }
}

module.exports = FilesDiyPlugin;
/* 供离线测试与预览脚本复用（Obsidian 只用上面的类，不看这些） */
module.exports.FinderPanel = FinderPanel;
module.exports.RagPanel = RagPanel;
module.exports.fmtDuration = fmtDuration;
module.exports.RAG_VIEW_TYPE = RAG_VIEW_TYPE;
module.exports.FilesDiyAiView = FilesDiyAiView;
module.exports.FilesDiyIndex = FilesDiyIndex;
module.exports.openNoteFile = openNoteFile;
module.exports.openNoteInMainArea = openNoteInMainArea;
module.exports.normalizeFreshness = normalizeFreshness;
module.exports.normalizeStatus = normalizeStatus;
module.exports.normalizeVisibility = normalizeVisibility;
module.exports.FRESH_LABEL = FRESH_LABEL;
module.exports.DONE_KEYS = DONE_KEYS;
module.exports.VIS_KEYS = VIS_KEYS;
module.exports.recheckLabel = recheckLabel;
module.exports.RecheckDaysModal = RecheckDaysModal;
/* RAG（4.8.0）：设置弹窗 / 库加载器 */
module.exports.RagSettingsModal = RagSettingsModal;
module.exports.RAG_FIELD_LABELS = RAG_FIELD_LABELS;
module.exports.ensureRagLib = ensureRagLib;
module.exports.ragLibSync = ragLibSync;
module.exports.AI_DEFAULTS = AI_DEFAULTS;
module.exports.AI_PROMPT_RAG_DEFAULT = AI_PROMPT_RAG_DEFAULT;
module.exports.AI_PROMPT_PLAIN_DEFAULT = AI_PROMPT_PLAIN_DEFAULT;
module.exports.FilesDiySettingTab = FilesDiySettingTab;
/* GitHub 备份（4.23.0） */
module.exports.GIT_BACKUP_DEFAULT_REPO = GIT_BACKUP_DEFAULT_REPO;
module.exports.GIT_BACKUP_GITDIR_NAME = GIT_BACKUP_GITDIR_NAME;
module.exports.GIT_BACKUP_IGNORE_DIRS = GIT_BACKUP_IGNORE_DIRS;
module.exports.gitBackupPaths = gitBackupPaths;
module.exports.scanBigFiles = scanBigFiles;
module.exports.gitExec = gitExec;
module.exports.findGitBinary = findGitBinary;
module.exports.gitBackupRun = gitBackupRun;
module.exports.gitBackupStatusText = gitBackupStatusText;
module.exports.GitBackupConfirmModal = GitBackupConfirmModal;
module.exports.normalizeAiSettings = normalizeAiSettings;
module.exports.aiContextCharBudget = aiContextCharBudget;
module.exports.buildAiContext = buildAiContext;
module.exports.buildAiMessages = buildAiMessages;
module.exports.buildAiMessagesPlain = buildAiMessagesPlain;
module.exports.createOllamaStreamParser = createOllamaStreamParser;
module.exports.stripMetaChunks = stripMetaChunks;
module.exports.aiChatOllamaStream = aiChatOllamaStream;
module.exports.parseOllamaChat = parseOllamaChat;
module.exports.stripThinkTags = stripThinkTags;
module.exports.aiChatOllama = aiChatOllama;
module.exports.PRESETS = PRESETS;
module.exports.PRESET_GROUPS = PRESET_GROUPS;
module.exports.RECENT_MAX = RECENT_MAX;
/* 新建笔记相关的纯函数（测试直接验路径与模板文本） */
module.exports.META_FIELDS = META_FIELDS;
module.exports.stamp17 = stamp17;
module.exports.sanitizeNoteName = sanitizeNoteName;
module.exports.newNotePath = newNotePath;
module.exports.newNoteContent = newNoteContent;
module.exports.newNoteMetadata = newNoteMetadata;
module.exports.metaPathFor = metaPathFor;
module.exports.readMetadataFile = readMetadataFile;
module.exports.writeMetadataFile = writeMetadataFile;
module.exports.parseMetaBlock = parseMetaBlock;
module.exports.NOTE_TEMPLATE_KEYS = NOTE_TEMPLATE_KEYS;
/* 格式校验（原 metadata-ai 的格式巡检） */
module.exports.FORMAT_KEYS = FORMAT_KEYS;
module.exports.FORMAT_RULES = FORMAT_RULES;
module.exports.formatIssues = formatIssues;
module.exports.unknownKeys = unknownKeys;
module.exports.KNOWN_EXTRA_KEYS = KNOWN_EXTRA_KEYS;
module.exports.editDistance = editDistance;
module.exports.hasFormatProblem = hasFormatProblem;
/* 孤儿附件（4.17.0） */
module.exports.collectAttachmentRefsInto = collectAttachmentRefsInto;
module.exports.attachmentRefsFromTexts = attachmentRefsFromTexts;
module.exports.scanOrphansFromData = scanOrphansFromData;
module.exports.fmtFileSize = fmtFileSize;
/* 名字格式校验（md 文件名 + 目录名） */
module.exports.nameIssues = nameIssues;
module.exports.pathNameIssues = pathNameIssues;
module.exports.NAME_MAX_LEN = NAME_MAX_LEN;
module.exports.DeleteConfirmModal = DeleteConfirmModal;
module.exports.RenameNoteModal = RenameNoteModal;
module.exports.FormatReportModal = FormatReportModal;
/* AI 建议目录（纯离线：拼文本 + 解析路径） */
module.exports.dirTreeInfo = dirTreeInfo;
module.exports.buildDirPrompt = buildDirPrompt;
module.exports.parseSuggestedDir = parseSuggestedDir;
module.exports.resolveDirAgainst = resolveDirAgainst;
/* 元数据补全/更新提示词（复制给 AI 的修复包） */
module.exports.metaFixIssues = metaFixIssues;
module.exports.buildMetaFixPrompt = buildMetaFixPrompt;
module.exports.META_FIX_MENU_TITLES = META_FIX_MENU_TITLES;
/* 统一右键菜单 + 打包导出（4.6.0） */
module.exports.MENU_TITLES = MENU_TITLES;
module.exports.MENU_ICONS = MENU_ICONS;
module.exports.ExportPathModal = ExportPathModal;
module.exports.sanitizeFileName = sanitizeFileName;
module.exports.defaultExportDir = defaultExportDir;
module.exports.resolveExportDir = resolveExportDir;
module.exports.collectExportArticles = collectExportArticles;
module.exports.markdownLiteToHtml = markdownLiteToHtml;
module.exports.rewriteAssetUrls = rewriteAssetUrls;
module.exports.buildExportHtml = buildExportHtml;
module.exports.crc32 = crc32;
module.exports.createZipBuffer = createZipBuffer;
module.exports.collectZipEntries = collectZipEntries;
module.exports.findPdfBrowser = findPdfBrowser;
module.exports.buildImportedNote = buildImportedNote;
module.exports.cleanDirSeg = cleanDirSeg;
module.exports.AiSuggestModal = AiSuggestModal;
/* Token 统计（原 char-count-updater） */
module.exports.splitFrontmatter = splitFrontmatter;
module.exports.analyzeBody = analyzeBody;
module.exports.estimateTokens = estimateTokens;
module.exports.tokenCountOfContent = tokenCountOfContent;
/* 白名单（自治范围）纯函数 */
module.exports.normalizeWhitelist = normalizeWhitelist;
module.exports.pathInWhitelist = pathInWhitelist;
module.exports.DEFAULT_WHITELIST = DEFAULT_WHITELIST;
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
/* 右侧栏元数据面板（4.2.0） */
module.exports.MetaPanelView = MetaPanelView;
module.exports.META_VIEW_TYPE = META_VIEW_TYPE;
module.exports.NoteMetaCard = NoteMetaCard;
module.exports.metaEditRaw = metaEditRaw;
module.exports.metaFromEditRaw = metaFromEditRaw;
module.exports.parseMetaTags = parseMetaTags;
module.exports.validateMetaEdit = validateMetaEdit;
module.exports.metaCardView = metaCardView;
module.exports.META_EDIT_FIELDS = META_EDIT_FIELDS;
/* schema 2（2026-12-22）：结构化字段 / 时间 / 规范化 */
module.exports.canonicalMeta = canonicalMeta;
module.exports.titleItems = titleItems;
module.exports.tagItems = tagItems;
module.exports.normalizeTag = normalizeTag;
module.exports.takeText = takeText;
module.exports.TAKE_PREFIX = TAKE_PREFIX;
module.exports.parseQaText = parseQaText;
module.exports.qaPairs = qaPairs;
module.exports.qaText = qaText;
module.exports.isoOf = isoOf;
module.exports.parseStamp = parseStamp;
module.exports.isIsoStamp = isIsoStamp;
module.exports.fmtDateTime = fmtDateTime;
