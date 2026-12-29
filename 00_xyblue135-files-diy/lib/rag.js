/*
 * xyblue135 · files-diy —— RAG 引擎（本地离线）
 * ---------------------------------------------------------------------------
 * 纯本地、不联网：
 *   - 分词：BERT 中文 WordPiece（vocab.txt，do_lower_case=false，CJK 逐字切）
 *   - 向量：Xenova/bge-small-zh-v1.5 量化 ONNX（512 维，CLS pooling + L2 归一化）
 *   - 切块：正文按 ## / ### 结构切 + 元数据块（按设置只索引启用的字段）
 *   - 索引：00-rag/index/{manifest.json, chunks.json, vectors.f32}，按文章 hash 增量
 *   - 检索：BM25（中文 unigram + bigram）与向量召回 → RRF 融合 → 同篇最多 2 块
 *
 * 同时支持两种加载方式：
 *   - Node / 离线测试：const rag = require("./lib/rag.js")
 *   - Obsidian 左侧栏：<script src=getResourcePath(".../lib/rag.js")> 挂 window.FILES_DIY_RAG
 */
(function (root, factory) {
    var api = factory();
    var cjs = typeof module === "object" && module && module.exports;
    /* Node require：module.exports 是全新的空对象（或已经装过本引擎）才写；
     * Obsidian 渲染进程里全局 module 是插件 main.js 的模块对象，不能覆盖它，
     * 这种 <script> 载入场景只挂到 window.FILES_DIY_RAG。 */
    if (cjs && (typeof module.exports !== "object" || !Object.keys(module.exports).length || module.exports.RagEngine)) {
        module.exports = api;
    }
    try { if (root && root !== module.exports) root.FILES_DIY_RAG = api; } catch (e) { }
})(typeof window !== "undefined" ? window : (typeof globalThis !== "undefined" ? globalThis : this), function () {
    "use strict";

    const RAG_VERSION = 1;
    const MODEL_NAME = "bge-small-zh-v1.5";
    const MODEL_DIM = 512;
    const MAX_TOKENS = 512;
    const META_QUERY_PREFIX = "为这个句子生成表示以用于检索相关文章：";

    /* ---------------- 默认元数据扫描范围 ----------------
     * mode: "skip"（不看）/ "all"（都看，不限范围）/ 具体枚举值 / "range"（范围）
     * 字段含义与用户口径一一对应：
     *   status / visibility / AI_freshness：不扫描 / 都看 / 只看某一个值
     *   created / AI_last_verified：不扫描 / 都看 / 最近 N 天（range + days）
     *   AI_technical_depth：不扫描 / 都看 / min~max（range + min + max）
     *   其余：不看 / 看
     */
    const FIELD_KEYS = [
        "status", "visibility", "created", "token_count",
        "AI_last_verified", "AI_title", "AI_tags", "AI_freshness",
        "AI_technical_depth", "AI_freshness_note",
        "AI_summary_short", "AI_summary_long", "AI_take", "AI_qa",
    ];

    function defaultFieldSettings() {
        return {
            status: { mode: "all" },
            visibility: { mode: "all" },
            created: { mode: "all", days: 90 },
            token_count: { mode: "all" },
            AI_last_verified: { mode: "all", days: 100 },
            AI_title: { mode: "all" },
            AI_tags: { mode: "all" },
            AI_freshness: { mode: "all" },
            AI_technical_depth: { mode: "all", min: 0, max: 100 },
            AI_freshness_note: { mode: "all" },
            AI_summary_short: { mode: "all" },
            AI_summary_long: { mode: "all" },
            AI_take: { mode: "all" },
            AI_qa: { mode: "all" },
        };
    }

    /* 每个字段允许的 mode（normalizeRagSettings 会按这张表校验，非法值退回默认） */
    const FIELD_MODES = {
        status: ["skip", "all", "完成", "未完成"],
        visibility: ["skip", "all", "开放", "私密"],
        created: ["skip", "all", "range"],
        token_count: ["skip", "all"],
        AI_last_verified: ["skip", "all", "range"],
        AI_title: ["skip", "all"],
        AI_tags: ["skip", "all"],
        AI_freshness: ["skip", "all", "可用", "部分可用", "不可用"],
        AI_technical_depth: ["skip", "all", "range"],
        AI_freshness_note: ["skip", "all"],
        AI_summary_short: ["skip", "all"],
        AI_summary_long: ["skip", "all"],
        AI_take: ["skip", "all"],
        AI_qa: ["skip", "all"],
    };

    function defaultRagSettings() {
        return {
            version: RAG_VERSION,
            fields: defaultFieldSettings(),
            chunkChars: 800,
            chunkOverlap: 80,
            maxChunksPerNote: 2,
            topK: 8,
        };
    }

    function normalizeRagSettings(raw) {
        const src = raw && typeof raw === "object" ? raw : {};
        const def = defaultRagSettings();
        const fieldsSrc = src.fields && typeof src.fields === "object" ? src.fields : {};
        const fields = {};
        for (const k of FIELD_KEYS) {
            const d = def.fields[k];
            const one = fieldsSrc[k];
            const s = one && typeof one === "object" ? one : {};
            let mode = typeof s.mode === "string" && s.mode ? s.mode : d.mode;
            if (!FIELD_MODES[k] || FIELD_MODES[k].indexOf(mode) < 0) mode = d.mode;
            const out = { mode };
            if (k === "created" || k === "AI_last_verified") {
                const n = Number(s.days != null ? s.days : d.days);
                out.days = isFinite(n) && n > 0 ? Math.round(n) : d.days;
            }
            if (k === "AI_technical_depth") {
                let lo = Number(s.min != null ? s.min : d.min);
                let hi = Number(s.max != null ? s.max : d.max);
                if (!isFinite(lo)) lo = 0;
                if (!isFinite(hi)) hi = 100;
                if (lo > hi) { const t = lo; lo = hi; hi = t; }
                out.min = lo; out.max = hi;
            }
            fields[k] = out;
        }
        const cc = Number(src.chunkChars) || def.chunkChars;
        const ov = Number(src.chunkOverlap);
        return {
            version: RAG_VERSION,
            fields,
            chunkChars: Math.max(200, Math.min(2000, Math.round(cc))),
            chunkOverlap: Math.max(0, Math.min(300, isFinite(ov) ? Math.round(ov) : def.chunkOverlap)),
            maxChunksPerNote: Math.max(1, Math.min(5, Math.round(Number(src.maxChunksPerNote) || def.maxChunksPerNote))),
            topK: Math.max(1, Math.min(30, Math.round(Number(src.topK) || def.topK))),
        };
    }

    function settingsHash(settings) {
        const n = normalizeRagSettings(settings);
        const parts = [];
        for (const k of FIELD_KEYS) {
            const f = n.fields[k];
            parts.push(k + ":" + f.mode + (f.days != null ? ":" + f.days : "") +
                (f.min != null ? ":" + f.min + "-" + f.max : ""));
        }
        parts.push("cc" + n.chunkChars, "ov" + n.chunkOverlap);
        return hashText(parts.join("|"));
    }

    /* ---------------- 通用工具 ---------------- */

    function getRequire() {
        try { if (typeof require === "function") return require; } catch (e) { }
        try {
            if (typeof window !== "undefined" && typeof window.require === "function") return window.require;
        } catch (e) { }
        return null;
    }

    function nodeDeps(opts) {
        const o = opts || {};
        let req = null;
        try { req = getRequire(); } catch (e) { }
        const fs = o.fs || (req ? req("fs") : null);
        const path = o.path || (req ? req("path") : null);
        const url = o.url || (req ? req("url") : null);
        return { fs, path, url };
    }

    function hashText(s) {
        const str = String(s == null ? "" : s);
        let h1 = 0x811c9dc5, h2 = 5381;
        for (let i = 0; i < str.length; i++) {
            const c = str.charCodeAt(i);
            h1 ^= c; h1 = (h1 + ((h1 << 1) + (h1 << 4) + (h1 << 7) + (h1 << 8) + (h1 << 24))) >>> 0;
            h2 = ((h2 << 5) + h2 + c) >>> 0;
        }
        return ("00000000" + h1.toString(16)).slice(-8) + ("00000000" + h2.toString(16)).slice(-8);
    }

    function normalizeEnum(v, kind) {
        const s = String(v == null ? "" : v).replace(/^[🟢🔴🟡⚪]\s*/u, "").trim();
        if (!s) return "";
        if (kind === "status") {
            if (s === "完成" || s === "done") return "完成";
            if (s === "未完成" || s === "undone") return "未完成";
            return "";
        }
        if (kind === "visibility") {
            if (s === "开放" || s === "open" || s === "公开") return "开放";
            if (s === "私密" || s === "unopen") return "私密";
            return "";
        }
        if (s === "可用" || s === "fresh") return "可用";
        if (s === "部分可用" || s === "partial") return "部分可用";
        if (s === "不可用" || s === "stale") return "不可用";
        if (/🔴/.test(s) || /主体过时|高度过时|严重过时|不可用/.test(s)) return "不可用";
        if (/🟡/.test(s) || /部分过时|局部过时|部分可用/.test(s)) return "部分可用";
        if (/🟢/.test(s) || /仍可用|仍然可用|未过时/.test(s)) return "可用";
        return "";
    }

    function parseStampLite(v) {
        const s = String(v == null ? "" : v).trim();
        if (!s) return 0;
        if (/^\d{4}-\d{2}-\d{2}T/.test(s)) {
            const ms = Date.parse(s);
            return isFinite(ms) && ms > 0 ? ms : 0;
        }
        if (!/^\d{14,17}$/.test(s)) return 0;
        const t = new Date(+s.slice(0, 4), +s.slice(4, 6) - 1, +s.slice(6, 8),
            +s.slice(8, 10) || 0, +s.slice(10, 12) || 0, +s.slice(12, 14) || 0).getTime();
        return t > 0 ? t : 0;
    }

    function titleItemsLite(v) {
        if (v == null) return [];
        if (Array.isArray(v)) return v.map((x) => String(x == null ? "" : x).trim()).filter(Boolean);
        const s = String(v).trim();
        if (!s) return [];
        const out = [];
        const re = /《([^》]+)》/g;
        let m;
        while ((m = re.exec(s)) !== null) { const t = m[1].trim(); if (t) out.push(t); }
        if (!out.length) out.push(s);
        return out;
    }

    function tagItemsLite(v) {
        const parts = Array.isArray(v) ? v : (v == null ? [] : String(v).split(/[,，\n]/));
        const out = [];
        for (let p of parts) {
            const t = String(p == null ? "" : p).trim().replace(/^#+/, "").trim().replace(/\s+/g, "-");
            if (t && out.indexOf(t) < 0) out.push(t);
        }
        return out;
    }

    function qaPairsLite(v) {
        if (Array.isArray(v)) {
            const out = [];
            for (const p of v) {
                if (p && typeof p === "object" && p.q != null && p.a != null) {
                    const q = String(p.q).trim(), a = String(p.a).trim();
                    if (q && a) out.push({ q, a });
                }
            }
            return out;
        }
        const s = String(v == null ? "" : v).trim();
        if (!s) return [];
        const lines = s.split(/\r?\n/);
        const out = [];
        let q = "", a = "";
        const push = () => { if (q.trim() || a.trim()) out.push({ q: q.trim(), a: a.trim() }); q = ""; a = ""; };
        for (const line of lines) {
            const qm = /^\s*(?:问|Q|专家)\s*[:：]\s*(.*)$/.exec(line);
            const am = /^\s*(?:答|A)\s*[:：]\s*(.*)$/.exec(line);
            if (qm) { if (q.trim() || a.trim()) push(); q = qm[1]; continue; }
            if (am) { a = am[1]; continue; }
            if (!line.trim()) { push(); continue; }
            if (a) a += "\n" + line; else if (q) q += "\n" + line;
        }
        push();
        return out;
    }

    /* ---------------- 元数据过滤 + 元数据块文本 ---------------- */

    /* 按设置判断这篇是否纳入索引（值为具体枚举 / 时间范围 / 深度范围时生效） */
    function noteAllowed(meta, settings, nowMs) {
        const m = meta && typeof meta === "object" ? meta : {};
        const s = normalizeRagSettings(settings);
        const f = s.fields;
        const now = Number(nowMs) > 0 ? Number(nowMs) : Date.now();

        const st = f.status.mode;
        if (st !== "skip" && st !== "all") {
            if (normalizeEnum(m.status, "status") !== st) return false;
        }
        const vis = f.visibility.mode;
        if (vis !== "skip" && vis !== "all") {
            if (normalizeEnum(m.visibility, "visibility") !== vis) return false;
        }
        const fr = f.AI_freshness.mode;
        if (fr !== "skip" && fr !== "all") {
            if (normalizeEnum(m.AI_freshness, "freshness") !== fr) return false;
        }
        if (f.created.mode === "range") {
            const t = parseStampLite(m.created);
            if (!t || t < now - f.created.days * 86400000) return false;
        }
        if (f.AI_last_verified.mode === "range") {
            const t = parseStampLite(m.AI_last_verified);
            if (!t || t < now - f.AI_last_verified.days * 86400000) return false;
        }
        if (f.AI_technical_depth.mode === "range") {
            const d = Number(m.AI_technical_depth);
            if (m.AI_technical_depth == null || m.AI_technical_depth === "" || !isFinite(d)) return false;
            if (d < f.AI_technical_depth.min || d > f.AI_technical_depth.max) return false;
        }
        return true;
    }

    /* 元数据块文本：只包含「没被设为不扫描」的字段；skip 的字段既不筛选也不进文本 */
    function metaChunkText(article, settings) {
        const a = article || {};
        const m = a.meta && typeof a.meta === "object" ? a.meta : {};
        const name = String(a.name || String(a.rel || "").split("/").pop().replace(/\.md$/i, ""));
        const s = normalizeRagSettings(settings);
        const f = s.fields;
        const lines = ["文章：" + name];
        const push = (k, label, text) => {
            if (!text) return;
            if (f[k] && f[k].mode === "skip") return;
            lines.push(label + "：" + text);
        };
        push("AI_title", "标题", titleItemsLite(m.AI_title).join(" / "));
        push("AI_tags", "标签", tagItemsLite(m.AI_tags).join("、"));
        push("status", "状态", normalizeEnum(m.status, "status"));
        push("visibility", "可见性", normalizeEnum(m.visibility, "visibility"));
        push("AI_freshness", "时效", normalizeEnum(m.AI_freshness, "freshness"));
        if (m.AI_technical_depth != null && m.AI_technical_depth !== "") push("AI_technical_depth", "技术深度", String(m.AI_technical_depth));
        if (m.token_count != null && m.token_count !== "") push("token_count", "token 数", String(m.token_count));
        const createdVal = m.created;
        if (createdVal) push("created", "创建时间", String(createdVal));
        if (m.AI_last_verified) push("AI_last_verified", "复检时间", String(m.AI_last_verified));
        if (m.AI_summary_short) push("AI_summary_short", "短摘要", String(m.AI_summary_short));
        if (m.AI_summary_long) push("AI_summary_long", "长摘要", String(m.AI_summary_long));
        if (m.AI_freshness_note) push("AI_freshness_note", "时效说明", String(m.AI_freshness_note));
        if (m.AI_take) push("AI_take", "点评", String(m.AI_take).replace(/^【AI锐评[^】]*】\s*/, ""));
        const qas = qaPairsLite(m.AI_qa);
        if (qas.length) push("AI_qa", "问答", qas.map((p) => "问：" + p.q + "\n答：" + p.a).join("\n"));
        return lines.join("\n");
    }

    /* ---------------- 切块（正文按 ## / ### 结构，代码块不切） ---------------- */

    function stripFrontmatter(text) {
        const s = String(text == null ? "" : text).replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
        const m = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/.exec(s);
        return m ? s.slice(m[0].length) : s;
    }

    function splitBodySections(body) {
        const src = stripFrontmatter(body);
        const lines = src.split("\n");
        const out = [];
        let headingStack = [];
        let cur = { heading: "", lines: [] };
        let inFence = false;
        const flush = () => {
            const text = cur.lines.join("\n").trim();
            if (text) out.push({ heading: cur.heading, text });
            cur = { heading: headingStack.filter(Boolean).join(" > "), lines: [] };
        };
        for (const line of lines) {
            if (/^\s*(```|~~~)/.test(line)) {
                inFence = !inFence;
                cur.lines.push(line);
                continue;
            }
            if (!inFence) {
                const hm = /^(#{2,4})\s+(.+?)\s*#*\s*$/.exec(line);
                if (hm) {
                    flush();
                    const level = Math.min(4, hm[1].length);
                    headingStack = headingStack.slice(0, level - 1);
                    headingStack[level - 1] = hm[2].trim();
                    cur.heading = headingStack.filter(Boolean).join(" > ");
                    cur.lines.push(line);
                    continue;
                }
            }
            cur.lines.push(line);
        }
        flush();
        return out;
    }

    function overlapTail(text, n) {
        if (!n || text.length <= n) return "";
        let t = text.slice(text.length - n);
        const nl = t.indexOf("\n");
        if (nl >= 0 && nl < t.length - 1) t = t.slice(nl + 1);
        return t;
    }

    function splitLongText(text, maxChars, overlap) {
        const out = [];
        const s = String(text || "").trim();
        if (!s) return out;
        if (s.length <= maxChars) return [s];
        let i = 0;
        while (i < s.length) {
            let end = Math.min(s.length, i + maxChars);
            if (end < s.length) {
                // 尽量在换行 / 句号 / 分号处断开，别切碎一行命令
                const win = s.slice(i, end);
                let cut = -1;
                for (const sep of ["\n\n", "\n", "。", "；", "！", "？", "; "]) {
                    const at = win.lastIndexOf(sep);
                    if (at > maxChars * 0.45) { cut = at + sep.length; break; }
                }
                if (cut > 0) end = i + cut;
            }
            const piece = s.slice(i, end).trim();
            if (piece) out.push(piece);
            if (end >= s.length) break;
            const next = Math.max(i + 1, end - overlap);
            i = next;
        }
        return out;
    }

    function splitTextIntoChunks(text, maxChars, overlap) {
        const max = Math.max(100, Number(maxChars) || 800);
        const ov = Math.max(0, Math.min(max - 1, Number(overlap) || 0));
        const clean = String(text || "").replace(/\n{3,}/g, "\n\n").trim();
        if (!clean) return [];
        if (clean.length <= max) return [clean];
        const paras = clean.split(/\n{2,}/).map((p) => p.trim()).filter(Boolean);
        const out = [];
        let cur = "";
        const flush = () => { if (cur.trim()) out.push(cur.trim()); cur = ""; };
        for (const para of paras) {
            if (para.length > max) {
                flush();
                const pieces = splitLongText(para, max, ov);
                for (const p of pieces) out.push(p);
                continue;
            }
            if (!cur) { cur = para; continue; }
            if (cur.length + 2 + para.length <= max) { cur += "\n\n" + para; continue; }
            const tail = overlapTail(cur, ov);
            flush();
            cur = tail && tail.length + 2 + para.length <= max ? tail + "\n\n" + para : para;
        }
        flush();
        return out;
    }

    /* 单篇文章 -> 切块数组（不做模型调用，离线测试可以直接验） */
    function chunkArticle(article, settings, nowMs) {
        const a = article || {};
        const rel = String(a.rel || a.path || "");
        const name = String(a.name || rel.split("/").pop().replace(/\.md$/i, ""));
        const meta = a.meta && typeof a.meta === "object" ? a.meta : {};
        const s = normalizeRagSettings(settings);
        if (!noteAllowed(meta, s, nowMs)) return { allowed: false, chunks: [] };
        const chunks = [];
        const push = (kind, heading, text) => {
            const t = String(text || "").trim();
            if (t) chunks.push({ rel, kind, heading: String(heading || ""), text: t });
        };

        const metaText = metaChunkText({ rel, name, meta }, s);
        if (metaText && metaText.split("\n").length > 1) {
            for (const piece of splitLongText(metaText, Math.max(1400, s.chunkChars), 0)) {
                push("meta", "元数据", piece);
            }
        }

        const body = stripFrontmatter(a.body || a.content || "");
        if (body.trim()) {
            const sections = splitBodySections(body);
            for (const sec of sections) {
                const pieces = splitTextIntoChunks(sec.text, s.chunkChars, s.chunkOverlap);
                for (const piece of pieces) push("body", sec.heading || "", piece);
            }
        }
        return { allowed: true, chunks };
    }

    /* ---------------- BERT 中文 WordPiece 分词 ---------------- */

    function isCjkCp(cp) {
        return (cp >= 0x4E00 && cp <= 0x9FFF) || (cp >= 0x3400 && cp <= 0x4DBF) ||
            (cp >= 0x20000 && cp <= 0x2A6DF) || (cp >= 0x2A700 && cp <= 0x2B73F) ||
            (cp >= 0x2B740 && cp <= 0x2B81F) || (cp >= 0x2B820 && cp <= 0x2CEAF) ||
            (cp >= 0xF900 && cp <= 0xFAFF) || (cp >= 0x2F800 && cp <= 0x2FA1F);
    }

    function isPunctCp(cp) {
        if ((cp >= 33 && cp <= 47) || (cp >= 58 && cp <= 64) ||
            (cp >= 91 && cp <= 96) || (cp >= 123 && cp <= 126)) return true;
        try {
            const cat = String.fromCodePoint(cp);
            if (/\p{P}/u.test(cat)) return true;
            if (/\p{S}/u.test(cat)) return false;
        } catch (e) { }
        return false;
    }

    function isControlCp(cp) {
        if (cp === 0 || cp === 0xFFFD) return true;
        if (cp === 9 || cp === 10 || cp === 13) return false;
        if ((cp >= 0 && cp <= 0x1F) || (cp >= 0x7F && cp <= 0x9F)) return true;
        try {
            const ch = String.fromCodePoint(cp);
            return /[\p{Cc}\p{Cf}]/u.test(ch);
        } catch (e) { return false; }
    }

    function loadTokenizer(vocabText) {
        const vocab = new Map();
        const lines = String(vocabText == null ? "" : vocabText).split(/\r?\n/);
        for (let i = 0; i < lines.length; i++) {
            const tok = lines[i];
            if (tok === "") continue;
            if (!vocab.has(tok)) vocab.set(tok, i);
        }
        const clsId = vocab.has("[CLS]") ? vocab.get("[CLS]") : 101;
        const sepId = vocab.has("[SEP]") ? vocab.get("[SEP]") : 102;
        const unkId = vocab.has("[UNK]") ? vocab.get("[UNK]") : 100;
        const padId = vocab.has("[PAD]") ? vocab.get("[PAD]") : 0;

        function wordPiece(word) {
            const chars = Array.from(word);
            if (chars.length > 100) return [unkId];
            const ids = [];
            let start = 0;
            while (start < chars.length) {
                let end = chars.length;
                let found = -1;
                while (start < end) {
                    let sub = chars.slice(start, end).join("");
                    if (start > 0) sub = "##" + sub;
                    if (vocab.has(sub)) { found = vocab.get(sub); break; }
                    end--;
                }
                if (found < 0) return [unkId];
                ids.push(found);
                start = end;
            }
            return ids;
        }

        /* 返回纯 token id 数组（含 [CLS]/[SEP]），超过 maxLen 截断 */
        function encode(text, maxLen) {
            const max = Math.max(8, Math.min(MAX_TOKENS, Number(maxLen) || MAX_TOKENS));
            const pieces = [];
            const s = String(text == null ? "" : text);
            let buf = "";
            const flush = () => {
                if (buf) { for (const id of wordPiece(buf)) pieces.push(id); buf = ""; }
            };
            for (const ch of s) {
                const cp = ch.codePointAt(0);
                if (isCjkCp(cp)) { flush(); for (const id of wordPiece(ch)) pieces.push(id); }
                else if (cp === 9 || cp === 10 || cp === 13 || cp === 32 || cp === 0xA0 || cp === 0x3000 || /\s/.test(ch)) { flush(); }
                else if (isControlCp(cp)) { /* skip */ }
                else if (isPunctCp(cp)) { flush(); for (const id of wordPiece(ch)) pieces.push(id); }
                else buf += ch;
            }
            flush();
            const take = pieces.slice(0, Math.max(0, max - 2));
            return [clsId].concat(take, [sepId]);
        }

        return { vocab, clsId, sepId, unkId, padId, encode };
    }

    /* ---------------- BM25（中文 unigram + bigram，纯本地） ---------------- */

    function bm25Tokens(text) {
        const s = String(text == null ? "" : text).toLowerCase();
        const out = [];
        const runs = s.match(/[a-z0-9_+#.-]+|[\u3400-\u4dbf\u4e00-\u9fff]+/g) || [];
        for (const run of runs) {
            const first = run.codePointAt(0);
            if ((first >= 0x3400 && first <= 0x4dbf) || (first >= 0x4e00 && first <= 0x9fff)) {
                const chars = Array.from(run);
                for (let i = 0; i < chars.length; i++) {
                    out.push(chars[i]);
                    if (i + 1 < chars.length) out.push(chars[i] + chars[i + 1]);
                }
            } else if (run.length >= 2 || /[0-9]/.test(run)) {
                out.push(run);
            }
        }
        return out;
    }

    function buildBm25(chunks) {
        const postings = new Map();
        const docLen = new Int32Array(chunks.length);
        let total = 0;
        for (let i = 0; i < chunks.length; i++) {
            const c = chunks[i];
            const text = (c.heading && c.kind === "body" ? c.heading + "\n" : "") + c.text;
            const toks = bm25Tokens(text);
            docLen[i] = toks.length;
            total += toks.length;
            const tf = new Map();
            for (const t of toks) tf.set(t, (tf.get(t) || 0) + 1);
            for (const [t, n] of tf) {
                let arr = postings.get(t);
                if (!arr) { arr = []; postings.set(t, arr); }
                arr.push(i, n);
            }
        }
        return { postings, docLen, avgdl: chunks.length ? total / chunks.length : 1, n: chunks.length };
    }

    function bm25Scores(bm25, query, limit) {
        const N = bm25.n;
        const out = [];
        if (!N) return out;
        const qt = bm25Tokens(query);
        if (!qt.length) return out;
        const qset = new Set(qt);
        const scores = new Float64Array(N);
        const k1 = 1.5, b = 0.75;
        const avg = bm25.avgdl || 1;
        for (const tok of qset) {
            const arr = bm25.postings.get(tok);
            if (!arr) continue;
            const df = arr.length / 2;
            const idf = Math.log(1 + (N - df + 0.5) / (df + 0.5));
            for (let j = 0; j < arr.length; j += 2) {
                const idx = arr[j], tf = arr[j + 1];
                const dl = bm25.docLen[idx] || 1;
                scores[idx] += idf * (tf * (k1 + 1)) / (tf + k1 * (1 - b + b * dl / avg));
            }
        }
        for (let i = 0; i < N; i++) if (scores[i] > 0) out.push([i, scores[i]]);
        out.sort((a, b2) => b2[1] - a[1]);
        return limit && out.length > limit ? out.slice(0, limit) : out;
    }

    /* 把两路召回（BM25 + 向量）做 RRF 融合，再按文章聚合 */
    function fuseResults(chunks, bm25Ranked, vecRanked, opts) {
        const k = Number((opts && opts.rrfK) || 60);
        const topK = Number((opts && opts.topK) || 8);
        const maxPerNote = Number((opts && opts.maxPerNote) || 2);
        const fused = new Map();
        const touch = (idx) => {
            let f = fused.get(idx);
            if (!f) {
                f = { idx, score: 0, bm25Rank: -1, vecRank: -1, bm25Score: 0, vecScore: 0 };
                fused.set(idx, f);
            }
            return f;
        };
        bm25Ranked.forEach(([idx, score], i) => {
            const f = touch(idx);
            f.score += 1 / (k + i + 1);
            f.bm25Rank = i + 1;
            f.bm25Score = score;
        });
        vecRanked.forEach(([idx, score], i) => {
            const f = touch(idx);
            f.score += 1 / (k + i + 1);
            f.vecRank = i + 1;
            f.vecScore = score;
        });
        const list = Array.from(fused.values()).sort((a, b) =>
            (b.score - a.score) || (b.vecScore - a.vecScore) || (b.bm25Score - a.bm25Score));
        const byNote = new Map();
        for (const f of list) {
            const c = chunks[f.idx];
            if (!c) continue;
            let note = byNote.get(c.rel);
            if (!note) {
                note = { rel: c.rel, name: String(c.rel).split("/").pop().replace(/\.md$/i, ""), score: 0, chunks: [] };
                byNote.set(c.rel, note);
            }
            if (note.chunks.length >= maxPerNote) continue;
            note.score += f.score;
            note.chunks.push({
                idx: f.idx,
                kind: c.kind,
                heading: c.heading || "",
                text: c.text,
                score: f.score,
                bm25Rank: f.bm25Rank,
                vecRank: f.vecRank,
                bm25Score: f.bm25Score,
                vecScore: f.vecScore,
            });
        }
        const results = Array.from(byNote.values())
            .sort((a, b) => b.score - a.score)
            .slice(0, topK);
        return { results, fused: list.map((f) => Object.assign({ rel: chunks[f.idx] && chunks[f.idx].rel }, f)) };
    }

    /* ---------------- 分词器/模型加载（ORT WASM） ---------------- */

    const _modelCache = new Map();
    let _cachedOrt = null;
    let _cachedOrtThreads = 0;

    /* threads：wasm 线程数。默认 1（最稳，Node / Electron 渲染进程都不依赖 SharedArrayBuffer）；
     * 传 2~4 时需要宿主环境支持线程化 wasm + SAB，失败时调用方自行退回 1。 */
    function loadOrtFromDir(ortDir, deps, opts) {
        const wantThreads = Math.max(1, Math.min(8, Math.round(Number(opts && opts.threads) || 1)));
        if (_cachedOrt && _cachedOrtThreads === wantThreads) return _cachedOrt;
        const fs = deps.fs, path = deps.path, url = deps.url;
        const ortJs = path.join(ortDir, "ort.wasm.min.js");
        const mjsPath = path.join(ortDir, "ort-wasm-simd-threaded.mjs");
        const wasmPath = path.join(ortDir, "ort-wasm-simd-threaded.wasm");
        if (!fs.existsSync(ortJs) || !fs.existsSync(mjsPath) || !fs.existsSync(wasmPath)) {
            throw new Error("缺少 ONNX 运行时文件：请把 ort.wasm.min.js / ort-wasm-simd-threaded.mjs / ort-wasm-simd-threaded.wasm 放到 " + ortDir);
        }
        let code = fs.readFileSync(ortJs, "utf8");
        const pat = "(await import(/*webpackIgnore:true*/e)).default";
        if (code.indexOf(pat) >= 0) {
            code = code.replace(pat, "globalThis.__filesDiyLoadOrtWasm(e)");
        } else {
            code = code.replace(/\(await import\(\/\*webpackIgnore:true\*\/[^)]*\)\)\.default/g, "globalThis.__filesDiyLoadOrtWasm(e)");
        }
        let mjs = fs.readFileSync(mjsPath, "utf8");
        const expAt = mjs.lastIndexOf("export default ortWasmThreaded;");
        if (expAt >= 0) mjs = mjs.slice(0, expAt);
        let fileUrl = mjsPath;
        try { if (url && url.pathToFileURL) fileUrl = url.pathToFileURL(mjsPath).href; } catch (e) { }
        mjs = mjs.replace(/import\.meta\.url/g, JSON.stringify(fileUrl));
        globalThis.__filesDiyLoadOrtWasm = async function () {
            const fn = new Function("__filename", "__dirname", mjs + "\nreturn ortWasmThreaded;");
            return fn(mjsPath, ortDir);
        };
        const ort = new Function("__dirname", "__filename", code + "\nreturn ort;")(ortDir, ortJs);
        ort.env.wasm.numThreads = wantThreads;
        ort.env.wasm.wasmBinary = new Uint8Array(fs.readFileSync(wasmPath));
        _cachedOrt = ort;
        _cachedOrtThreads = wantThreads;
        return ort;
    }

    /* 加载模型 + 分词器（按 modelDir 缓存）。返回 { tokenizer, embedBatch, embedOne, dim, ort, session } */
    async function loadModel(opts) {
        const o = opts || {};
        const deps = nodeDeps(o);
        const baseDir = o.baseDir;
        const modelDir = o.modelDir || (baseDir && deps.path ? deps.path.join(baseDir, "models", MODEL_NAME) : "");
        const ortDir = o.ortDir || (baseDir && deps.path ? deps.path.join(baseDir, "ort") : "");
        const threads = Math.max(1, Math.min(8, Math.round(Number(o.threads) || 1)));
        const key = modelDir + "|" + ortDir + "|t" + threads;
        if (_modelCache.has(key)) return _modelCache.get(key);
        const p = (async () => {
            const { fs, path } = deps;
            if (!fs || !path) throw new Error("当前环境没有 Node fs/path，RAG 无法加载本地模型");
            const vocabPath = path.join(modelDir, "vocab.txt");
            const modelPath = o.modelPath || path.join(modelDir, "onnx", "model_quantized.onnx");
            if (!fs.existsSync(vocabPath)) throw new Error("缺少分词词表：" + vocabPath);
            if (!fs.existsSync(modelPath)) throw new Error("缺少 ONNX 模型：" + modelPath);
            const tokenizer = loadTokenizer(fs.readFileSync(vocabPath, "utf8"));
            const ort = loadOrtFromDir(ortDir, deps, { threads });
            const modelBytes = new Uint8Array(fs.readFileSync(modelPath));
            const session = await ort.InferenceSession.create(modelBytes);
            const inputNames = session.inputNames || ["input_ids", "attention_mask"];
            const hasTypeIds = inputNames.indexOf("token_type_ids") >= 0;

            async function embedBatch(texts, batchOpts) {
                const list = Array.isArray(texts) ? texts : [texts];
                const batchSize = Math.max(1, Math.min(16, Number(batchOpts && batchOpts.batchSize) || 4));
                const maxLen = Math.min(MAX_TOKENS, Number(batchOpts && batchOpts.maxLen) || MAX_TOKENS);
                const out = [];
                for (let s = 0; s < list.length; s += batchSize) {
                    const part = list.slice(s, s + batchSize);
                    const seqs = part.map((t) => tokenizer.encode(t, maxLen));
                    let width = 0;
                    for (const ids of seqs) if (ids.length > width) width = ids.length;
                    const B = seqs.length;
                    const idsArr = new BigInt64Array(B * width);
                    const maskArr = new BigInt64Array(B * width);
                    const typeArr = new BigInt64Array(B * width);
                    for (let b = 0; b < B; b++) {
                        const ids = seqs[b];
                        for (let i = 0; i < width; i++) {
                            const isReal = i < ids.length;
                            idsArr[b * width + i] = BigInt(isReal ? ids[i] : tokenizer.padId);
                            maskArr[b * width + i] = isReal ? 1n : 0n;
                        }
                    }
                    const feeds = {
                        input_ids: new ort.Tensor("int64", idsArr, [B, width]),
                        attention_mask: new ort.Tensor("int64", maskArr, [B, width]),
                    };
                    if (hasTypeIds) feeds.token_type_ids = new ort.Tensor("int64", typeArr, [B, width]);
                    const res = await session.run(feeds);
                    const outKey = res.last_hidden_state ? "last_hidden_state" : Object.keys(res)[0];
                    const tensor = res[outKey];
                    const data = tensor.data;
                    const dim = tensor.dims && tensor.dims[tensor.dims.length - 1] ? tensor.dims[tensor.dims.length - 1] : MODEL_DIM;
                    for (let b = 0; b < B; b++) {
                        /* BGE 用 CLS pooling：取每条序列第 0 个位置，再 L2 归一化 */
                        const base = b * width * dim;
                        const vec = new Float32Array(dim);
                        let norm = 0;
                        for (let d = 0; d < dim; d++) {
                            const v = data[base + d];
                            vec[d] = v;
                            norm += v * v;
                        }
                        norm = Math.sqrt(norm) || 1;
                        for (let d = 0; d < dim; d++) vec[d] /= norm;
                        out.push(vec);
                    }
                }
                return out;
            }
            async function embedOne(text, batchOpts) {
                const list = await embedBatch([text], batchOpts);
                return list[0];
            }
            return { tokenizer, embedBatch, embedOne, dim: MODEL_DIM, ort, session, inputNames };
        })();
        _modelCache.set(key, p);
        try {
            return await p;
        } catch (e) {
            _modelCache.delete(key);
            throw e;
        }
    }

    /* ---------------- RagEngine：索引读写 / 增量构建 / 检索 ---------------- */

    function toIso(ms) { return new Date(ms || Date.now()).toISOString(); }

    class RagEngine {
        constructor(opts) {
            const o = opts || {};
            this.deps = nodeDeps(o);
            this.fs = this.deps.fs;
            this.path = this.deps.path;
            this.baseDir = o.baseDir;
            this.modelDir = o.modelDir;
            this.ortDir = o.ortDir;
            this.indexDir = o.indexDir || (this.baseDir && this.path ? this.path.join(this.baseDir, "index") : "");
            this.threads = Math.max(1, Math.min(8, Math.round(Number(o.threads) || 1)));
            this.index = null;
            this._bm25 = null;
            this._model = null;
            this.lastBuild = null;
        }

        files() {
            const p = this.path;
            return {
                manifest: p.join(this.indexDir, "manifest.json"),
                chunks: p.join(this.indexDir, "chunks.json"),
                vectors: p.join(this.indexDir, "vectors.f32"),
            };
        }

        hasIndex() {
            try {
                const f = this.files();
                return this.fs.existsSync(f.manifest) && this.fs.existsSync(f.chunks) && this.fs.existsSync(f.vectors);
            } catch (e) { return false; }
        }

        manifest() {
            try {
                const f = this.files();
                if (!this.fs.existsSync(f.manifest)) return null;
                return JSON.parse(this.fs.readFileSync(f.manifest, "utf8"));
            } catch (e) { return null; }
        }

        loadIndex() {
            const f = this.files();
            if (!this.fs.existsSync(f.manifest) || !this.fs.existsSync(f.chunks) || !this.fs.existsSync(f.vectors)) return null;
            const manifest = JSON.parse(this.fs.readFileSync(f.manifest, "utf8"));
            const chunks = JSON.parse(this.fs.readFileSync(f.chunks, "utf8"));
            const buf = this.fs.readFileSync(f.vectors);
            const dim = Number(manifest.dim) || MODEL_DIM;
            const floatBuf = new Float32Array(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
            if (!Array.isArray(chunks) || floatBuf.length < chunks.length * dim) {
                throw new Error("RAG 索引向量与切块数量不一致");
            }
            const vectors = new Array(chunks.length);
            for (let i = 0; i < chunks.length; i++) vectors[i] = floatBuf.subarray(i * dim, (i + 1) * dim);
            const idx = {
                version: manifest.version || RAG_VERSION,
                model: manifest.model || MODEL_NAME,
                dim,
                settingsHash: manifest.settingsHash || "",
                builtAt: manifest.builtAt || "",
                notes: manifest.notes || [],
                chunks,
                vectors,
            };
            this.index = idx;
            this._bm25 = null;
            return idx;
        }

        saveIndex(index) {
            const f = this.files();
            if (!this.fs.existsSync(this.indexDir)) this.fs.mkdirSync(this.indexDir, { recursive: true });
            const dim = index.dim || MODEL_DIM;
            const flat = new Float32Array(index.chunks.length * dim);
            for (let i = 0; i < index.chunks.length; i++) {
                const v = index.vectors[i] || new Float32Array(dim);
                flat.set(v, i * dim);
            }
            const manifest = {
                version: RAG_VERSION,
                model: MODEL_NAME,
                dim,
                settingsHash: index.settingsHash,
                builtAt: index.builtAt || toIso(),
                chunkCount: index.chunks.length,
                noteCount: index.notes.length,
                notes: index.notes,
            };
            const tmp = (p) => p + ".tmp";
            this.fs.writeFileSync(tmp(f.chunks), JSON.stringify(index.chunks), "utf8");
            this.fs.writeFileSync(tmp(f.vectors), Buffer.from(flat.buffer, flat.byteOffset, flat.byteLength));
            this.fs.writeFileSync(tmp(f.manifest), JSON.stringify(manifest, null, 2) + "\n", "utf8");
            try {
                this.fs.renameSync(tmp(f.chunks), f.chunks);
                this.fs.renameSync(tmp(f.vectors), f.vectors);
                this.fs.renameSync(tmp(f.manifest), f.manifest);
            } catch (e) {
                // 某些环境 rename 覆盖已存在文件会失败：退回直接写
                this.fs.writeFileSync(f.chunks, JSON.stringify(index.chunks), "utf8");
                this.fs.writeFileSync(f.vectors, Buffer.from(flat.buffer, flat.byteOffset, flat.byteLength));
                this.fs.writeFileSync(f.manifest, JSON.stringify(manifest, null, 2) + "\n", "utf8");
            }
            this.index = index;
            this._bm25 = null;
            return manifest;
        }

        async ensureModel() {
            if (this._model) return this._model;
            this._model = await loadModel({
                fs: this.fs, path: this.path, url: this.deps.url,
                baseDir: this.baseDir, modelDir: this.modelDir, ortDir: this.ortDir,
                threads: this.threads,
            });
            return this._model;
        }

        /* 用已有索引里的向量做文本缓存（同文本跨文章复用，设置变化时也能复用未变块） */
        _oldIndexInfo(oldIndex) {
            const byRel = new Map();
            const vecCache = new Map();
            if (!oldIndex || !Array.isArray(oldIndex.chunks)) return { byRel, vecCache };
            for (const n of oldIndex.notes || []) {
                if (!n || !n.rel) continue;
                byRel.set(n.rel, { rel: n.rel, hash: n.hash || "", chunks: [], vectors: [] });
            }
            for (let i = 0; i < oldIndex.chunks.length; i++) {
                const c = oldIndex.chunks[i];
                const entry = byRel.get(c.rel);
                if (entry) { entry.chunks.push(c); entry.vectors.push(oldIndex.vectors[i]); }
                vecCache.set(hashText(c.text), oldIndex.vectors[i]);
            }
            return { byRel, vecCache };
        }

        /* 构建 / 增量更新索引。
         * articles: [{ rel, name?, body, meta }]（调用方负责只传入白名单内文章）
         * opts: { force, onProgress(done,total,phase), now } */
        async build(articles, settings, opts) {
            const o = opts || {};
            const s = normalizeRagSettings(settings);
            const sh = settingsHash(s);
            const now = Number(o.now) > 0 ? Number(o.now) : Date.now();
            let old = null;
            if (!o.force && this.hasIndex()) {
                try { old = this.loadIndex(); } catch (e) { old = null; }
            }
            const oldInfo = this._oldIndexInfo(old && old.settingsHash && old.model === MODEL_NAME ? old : null);
            const list = Array.isArray(articles) ? articles : [];
            const newChunks = [];
            const newVectors = [];
            const newNotes = [];
            const pending = [];
            let reusedChunks = 0, reusedNotes = 0;

            for (const article of list) {
                const rel = String((article && (article.rel || article.path)) || "");
                if (!rel) continue;
                const res = chunkArticle(article, s, now);
                if (!res.allowed) continue;
                const body = stripFrontmatter(article.body || article.content || "");
                /* 文章 hash：正文 + 相关元数据 + 设置哈希；设置了 skip 的字段变化不应触发重切，
                 * 但为了简单起见这里把整份 meta 的稳定序列化带上（设置本身也进 hash）。 */
                let metaKey = "";
                try { metaKey = JSON.stringify(article.meta || {}); } catch (e) { metaKey = String(article.meta || ""); }
                const noteHash = hashText(sh + "|" + rel + "|" + body + "|" + metaKey);
                const oldNote = oldInfo.byRel.get(rel);
                if (oldNote && oldNote.hash === noteHash && oldNote.chunks.length) {
                    for (let i = 0; i < oldNote.chunks.length; i++) {
                        newChunks.push(oldNote.chunks[i]);
                        newVectors.push(oldNote.vectors[i]);
                    }
                    newNotes.push({ rel, name: article.name || "", hash: noteHash, chunkStart: newChunks.length - oldNote.chunks.length, chunkCount: oldNote.chunks.length });
                    reusedChunks += oldNote.chunks.length;
                    reusedNotes += 1;
                    continue;
                }
                const start = newChunks.length;
                for (const c of res.chunks) {
                    const idx = newChunks.length;
                    newChunks.push({ rel: c.rel, kind: c.kind, heading: c.heading, text: c.text });
                    const key = hashText(c.text);
                    const cached = oldInfo.vecCache.get(key);
                    if (cached) {
                        newVectors.push(cached);
                        reusedChunks += 1;
                    } else {
                        newVectors.push(null);
                        pending.push({ idx, text: c.text });
                    }
                }
                newNotes.push({ rel, name: article.name || "", hash: noteHash, chunkStart: start, chunkCount: newChunks.length - start });
            }

            if (o.onProgress) {
                try { o.onProgress(0, pending.length, "embed", { reusedChunks, notes: newNotes.length }); } catch (e) { }
            }
            if (pending.length) {
                const model = await this.ensureModel();
                const batchSize = Math.max(1, Math.min(8, Number(o.batchSize) || 3));
                for (let i = 0; i < pending.length; i += batchSize) {
                    const part = pending.slice(i, i + batchSize);
                    const addHeading = part.map((p) => {
                        const c = newChunks[p.idx];
                        return c && c.kind === "body" && c.heading ? c.heading + "\n" + c.text : p.text;
                    });
                    const vecs = await model.embedBatch(addHeading, { batchSize: part.length });
                    for (let j = 0; j < part.length; j++) newVectors[part[j].idx] = vecs[j];
                    if (o.onProgress) {
                        try { o.onProgress(Math.min(pending.length, i + part.length), pending.length, "embed", { reusedChunks, notes: newNotes.length }); } catch (e) { }
                    }
                }
            }
            const index = {
                version: RAG_VERSION,
                model: MODEL_NAME,
                dim: MODEL_DIM,
                settingsHash: sh,
                builtAt: toIso(now),
                notes: newNotes,
                chunks: newChunks,
                vectors: newVectors,
            };
            /* 兜底：任何空向量补零，避免坏索引让检索崩 */
            for (let i = 0; i < index.vectors.length; i++) {
                if (!index.vectors[i]) index.vectors[i] = new Float32Array(MODEL_DIM);
            }
            const manifest = this.saveIndex(index);
            const stats = {
                notes: newNotes.length,
                chunks: newChunks.length,
                embedded: pending.length,
                reusedChunks,
                reusedNotes,
                skippedNotes: list.length - newNotes.length,
                settingsHash: sh,
                builtAt: index.builtAt,
            };
            this.lastBuild = stats;
            return Object.assign({ manifest }, stats);
        }

        bm25() {
            if (this._bm25) return this._bm25;
            if (!this.index) this.loadIndex();
            if (!this.index) return null;
            this._bm25 = buildBm25(this.index.chunks);
            return this._bm25;
        }

        /* 检索：query -> { query, results:[{rel,name,score,chunks:[...]}], stale:false } */
        async search(query, settings, opts) {
            const q = String(query == null ? "" : query).trim();
            if (!q) return { query: q, results: [], stale: false };
            if (!this.index) this.loadIndex();
            if (!this.index) throw new Error("RAG 索引还没有建立");
            const s = normalizeRagSettings(settings);
            const sh = settingsHash(s);
            const stale = !!this.index.settingsHash && this.index.settingsHash !== sh;
            const model = await this.ensureModel();
            const qVec = await model.embedOne(META_QUERY_PREFIX + q);
            const chunks = this.index.chunks;
            const vectors = this.index.vectors;
            const dim = this.index.dim || MODEL_DIM;
            /* 向量相似度（已归一化，点积即余弦） */
            const vecScored = new Array(chunks.length);
            for (let i = 0; i < chunks.length; i++) {
                const v = vectors[i];
                let dot = 0;
                for (let d = 0; d < dim; d++) dot += qVec[d] * v[d];
                vecScored[i] = [i, dot];
            }
            vecScored.sort((a, b) => b[1] - a[1]);
            const vecTop = vecScored.slice(0, Math.max(60, Number(opts && opts.pool) || 60));
            const bm = this.bm25();
            const bmTop = bm ? bm25Scores(bm, q, Math.max(60, Number(opts && opts.pool) || 60)) : [];
            const o = opts || {};
            const fused = fuseResults(chunks, bmTop, vecTop, {
                topK: o.topK || s.topK,
                maxPerNote: o.maxPerChunkNote || s.maxChunksPerNote,
                rrfK: o.rrfK,
            });
            /* 附上每篇的元信息（标题 / 标签等）方便结果卡片展示 */
            const notes = new Map();
            for (const n of this.index.notes) notes.set(n.rel, n);
            const results = fused.results.map((r) => Object.assign({}, r, { stale }));
            return {
                query: q, stale,
                counts: { chunks: chunks.length, nonEmpty: chunks.length },
                results,
            };
        }
    }

    /* ---------------- 导出 ---------------- */
    return {
        RAG_VERSION, MODEL_NAME, MODEL_DIM,
        FIELD_KEYS, FIELD_MODES,
        defaultRagSettings, normalizeRagSettings, defaultFieldSettings, settingsHash,
        hashText, normalizeEnum, parseStampLite,
        titleItemsLite, tagItemsLite, qaPairsLite,
        noteAllowed, metaChunkText, chunkArticle,
        stripFrontmatter, splitBodySections, splitTextIntoChunks,
        loadTokenizer, bm25Tokens, buildBm25, bm25Scores, fuseResults,
        loadModel, loadOrtFromDir,
        RagEngine,
    };
});
