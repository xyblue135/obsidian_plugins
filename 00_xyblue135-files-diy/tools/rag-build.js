#!/usr/bin/env node
/*
 * RAG 离线建索引（Node 侧；支持多线程 wasm，比在 Obsidian 面板里建快很多）
 *
 *   node tools/rag-build.js [--threads 4] [--force] [--batch 8] [--base 00-rag] [--vault <库根>]
 *
 * 读白名单目录里全部 md 正文 + 同目录 files/metadata.json，交给 lib/rag.js 的 RagEngine.build()：
 *   - 正文按 ## / ### / #### 结构切块（代码围栏内不切）+ 每篇一个元数据块
 *   - 向量：bge-small-zh-v1.5 量化 ONNX（512 维，CLS pooling + L2），BM25 建在 chunks.json 上
 *   - 产物：<库根>/<base>/index/{manifest.json, chunks.json, vectors.f32}
 *   - 增量：文章 hash 不变整篇复用；文本块 hash 相同跨篇复用向量（所以改 1 篇只算变了的块）
 *
 * 白名单取插件 data.json 的 whitelist（没有就用默认目录）。
 */
"use strict";
const fs = require("fs");
const path = require("path");
const rag = require("../lib/rag.js");

const PLUGIN_DIR = path.resolve(__dirname, "..");
const VAULT = path.resolve(process.env.QF_VAULT_ROOT || path.resolve(PLUGIN_DIR, "..", "..", ".."));
const DEFAULT_WHITELIST = ["00-files-diy-files-diy-files-diy-files-diy"];

function argVal(name, def) {
    const i = process.argv.indexOf("--" + name);
    if (i >= 0 && i + 1 < process.argv.length && process.argv[i + 1].slice(0, 2) !== "--") return process.argv[i + 1];
    return def;
}
function flag(name) { return process.argv.indexOf("--" + name) >= 0; }

function readWhitelist() {
    try {
        const data = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "data.json"), "utf8"));
        const list = (Array.isArray(data.whitelist) ? data.whitelist : [])
            .map((s) => String(s || "").trim().replace(/^\/+|\/+$/g, "")).filter(Boolean);
        if (list.length) return list;
    } catch (e) { }
    return DEFAULT_WHITELIST.slice();
}

function collectArticles(whitelist) {
    const out = [];
    const seen = new Set();
    const walk = (dir) => {
        let ents;
        try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch (e) { return; }
        for (const e of ents) {
            const p = path.join(dir, e.name);
            if (e.isDirectory()) {
                if (e.name === "files" || e.name === ".git" || e.name.startsWith(".")) continue;
                walk(p);
            } else if (/\.md$/i.test(e.name)) {
                const rel = path.relative(VAULT, p).replace(/\\/g, "/");
                if (seen.has(rel)) continue;
                seen.add(rel);
                let body = "";
                try { body = fs.readFileSync(p, "utf8"); } catch (err) { continue; }
                let meta = {};
                try { meta = JSON.parse(fs.readFileSync(path.join(path.dirname(p), "files", "metadata.json"), "utf8")) || {}; } catch (err) { meta = {}; }
                out.push({ rel, name: e.name.replace(/\.md$/i, ""), body, meta });
            }
        }
    };
    for (const root of whitelist) walk(path.join(VAULT, root));
    return out;
}

(async () => {
    const threads = Math.max(1, Math.min(8, Math.round(Number(argVal("threads", "4")) || 4)));
    const batchSize = Math.max(1, Math.min(16, Math.round(Number(argVal("batch", "8")) || 8)));
    const baseName = String(argVal("base", "00-rag") || "00-rag").replace(/\\/g, "/").replace(/^\/+|\/+$/g, "");
    const baseDir = path.isAbsolute(baseName) ? baseName : path.join(VAULT, baseName);
    const force = flag("force");
    const whitelist = readWhitelist();
    const articles = collectArticles(whitelist);
    console.log("vault:", VAULT);
    console.log("whitelist:", whitelist.join(", "), "· 文章", articles.length, "篇");
    console.log("index:", path.join(baseDir, "index"), "· threads", threads, "· batch", batchSize, force ? "· force" : "");
    const engine = new rag.RagEngine({ baseDir, threads });
    const t0 = Date.now();
    let lastLog = 0;
    const res = await engine.build(articles, null, {
        force, batchSize,
        onProgress: (done, total, phase) => {
            if (phase !== "embed") return;
            const now = Date.now();
            if (done < total && now - lastLog < 5000 && done > 0) return;
            lastLog = now;
            const pct = total ? Math.round((done / total) * 100) : 100;
            const el = ((now - t0) / 1000).toFixed(0);
            console.log("  embed " + done + " / " + total + " (" + pct + "%)  " + el + "s");
        },
    });
    const sec = ((Date.now() - t0) / 1000).toFixed(1);
    console.log("done:", res.notes + " notes,", res.chunks + " chunks,", "embedded", res.embedded,
        ", reused", res.reusedChunks, ", skipped", res.skippedNotes, ",", sec + "s");
    console.log("settingsHash:", res.settingsHash, "· builtAt", res.builtAt);
})().catch((e) => {
    console.error("FAILED:", e && e.stack ? e.stack : e);
    process.exit(1);
});
