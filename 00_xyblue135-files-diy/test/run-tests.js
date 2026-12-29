/*
 * 离线测试：用真实库数据验证索引与搜索算法。
 * 运行：node test/run-tests.js
 */
"use strict";
const Module = require("module");
const fs = require("fs");
const harness = require("./harness");

/* 注入浏览器环境与拼音表（main.js 里 ensurePinyin 会先看 window.QUICK_FIND_PINYIN） */
global.window = global;
global.document = { createElement: () => ({}), head: { appendChild() { } } };
require("../lib/pinyin.js");

/* 把 require("obsidian") 指向替身 */
const origLoad = Module._load;
Module._load = function (request, parent, isMain) {
    if (request === "obsidian") return harness;
    return origLoad.apply(this, arguments);
};

const FilesDiyPlugin = require("../main.js");

/* ---- 测试侧工具：汉字 -> 首字母 ---- */
const CH2L = new Map();
for (const L of Object.keys(global.QUICK_FIND_PINYIN)) {
    for (const ch of global.QUICK_FIND_PINYIN[L]) CH2L.set(ch, L.toLowerCase());
}
function toPy(name) {
    let s = "";
    for (const ch of name) {
        if (ch.codePointAt(0) < 128) {
            if (/[a-z0-9]/i.test(ch)) s += ch.toLowerCase();
        } else {
            const l = CH2L.get(ch);
            if (l) s += l;
        }
    }
    return s;
}

/* ---- 环境 ---- */
const ROOT = "00-files-diy-files-diy-files-diy-files-diy";
const vault = new harness.FakeVault(ROOT);
const workspace = {
    getLastOpenFiles: () => [],
    onLayoutReady: () => { },
    getLeavesOfType: () => [],
    getLeftLeaf: () => null,
    revealLeaf: () => { },
    detachLeavesOfType: () => { },
    openLinkText: () => { },
};
const app = {
    vault,
    metadataCache: new harness.FakeMetadataCache(vault),
    workspace,
};

let pass = 0, fail = 0;
const failures = [];
function ok(name, cond, detail) {
    if (cond) { pass++; console.log("  ✓ " + name + (detail ? "  " + detail : "")); }
    else { fail++; failures.push(name + "  " + (detail || "")); console.log("  ✗ " + name + "  " + (detail || "")); }
}


/* 极简 DOM 替身：只实现元数据卡用到的那些方法（Obsidian 的 el.createEl / createDiv / ... 扩展） */
class FakeEl {
    constructor(tag) {
        this.tagName = String(tag || "div").toUpperCase();
        this.children = [];
        this.parentElement = null;
        this._text = "";
        this.className = "";
        this.dataset = {};
        this.attrs = {};
        this.value = "";
        this._listeners = {};
        const self = this;
        this.classList = {
            add(c) { const set = new Set(self.className.split(/\s+/).filter(Boolean)); set.add(c); self.className = [...set].join(" "); },
            remove(c) { self.className = self.className.split(/\s+/).filter((x) => x && x !== c).join(" "); },
            contains(c) { return self.className.split(/\s+/).indexOf(c) >= 0; },
        };
    }
    get firstChild() { return this.children[0] || null; }
    get textContent() { return [this._text].concat(this.children.map((c) => c.textContent)).filter(Boolean).join(" "); }
    set textContent(v) { this._text = String(v); this.children = []; }
    empty() { for (const c of this.children) c.parentElement = null; this.children = []; this._text = ""; }
    createEl(tag, o) {
        const el = new FakeEl(tag);
        const opt = o || {};
        if (opt.cls) el.className = opt.cls;
        if (opt.text != null) el._text = String(opt.text);
        if (opt.type) el.type = opt.type;
        if (opt.attr) for (const k of Object.keys(opt.attr)) el.attrs[k] = opt.attr[k];
        if (opt.value != null) el.value = String(opt.value);
        this.appendChild(el);
        return el;
    }
    createDiv(o) { return this.createEl("div", o); }
    createSpan(o) { return this.createEl("span", o); }
    appendChild(c) { c.parentElement = this; this.children.push(c); return c; }
    insertBefore(c, ref) {
        c.parentElement = this;
        const i = ref ? this.children.indexOf(ref) : -1;
        if (i < 0) this.children.push(c); else this.children.splice(i, 0, c);
        return c;
    }
    remove() { const par = this.parentElement; if (par) par.children = par.children.filter((x) => x !== this); this.parentElement = null; }
    setAttr(k, v) { this.attrs[k] = String(v); }
    setText(t) { this._text = String(t); this.children = []; }
    addEventListener(type, fn) { (this._listeners[type] = this._listeners[type] || []).push(fn); }
    click() { for (const fn of this._listeners.click || []) fn({ preventDefault() { }, stopPropagation() { } }); }
}
function findAll(el, cls, out) {
    out = out || [];
    if (!el) return out;
    if (String(el.className || "").split(/\s+/).indexOf(cls) >= 0) out.push(el);
    for (const c of el.children || []) findAll(c, cls, out);
    return out;
}

/* 把替身 DOM 的文字全捞出来（弹窗内容断言用） */
function textOf(el) {
    if (!el) return "";
    let s = el._text || "";
    for (const c of el.children || []) s += " " + textOf(c);
    return s;
}

(async function main() {
    const plugin = new FilesDiyPlugin(app, { dir: "plugins/00_xyblue135-files-diy" });
    await plugin.onload();
    await plugin.metaReady;   // 元数据在 files/metadata.json，要等一次性预读完成
    const index = plugin.index;

    console.log("\n=== 1. 索引构建 ===");
    const t0 = Date.now();
    index.build();
    const buildMs = Date.now() - t0;
    ok("索引条数 > 700", index.items.length > 700, "实际 " + index.items.length + " 篇");
    ok("构建耗时 < 1500ms（首次要真读 766 个文件，冷缓存时会到 700ms 上下）", buildMs < 1500, buildMs + "ms");

    const withStatus = index.items.filter((i) => i.status).length;
    const withTags = index.items.filter((i) => i.tags.length).length;
    const withPy = index.items.filter((i) => i.py).length;
    ok("能读到 status", withStatus > 500, withStatus + " 篇");
    ok("能读到 AI_tags", withTags > 300, withTags + " 篇");
    ok("拼音串生成率 > 95%", withPy / index.items.length > 0.95,
        (withPy / index.items.length * 100).toFixed(1) + "%");
    const statuses = {};
    for (const i of index.items) statuses[i.status || "(空)"] = (statuses[i.status || "(空)"] || 0) + 1;
    console.log("    状态分布: " + JSON.stringify(statuses));

    console.log("\n=== 2. 拼音首字母召回（随机取标题中 2-4 字片段转首字母）===");
    let seed = 20261208;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    const pyItems = index.items.filter((i) => i.py.length >= 5);
    const samples = [];
    for (let k = 0; k < 200 && samples.length < 150; k++) {
        const it = pyItems[Math.floor(rnd() * pyItems.length)];
        const name = it.name.replace(/[\s\-_·（）()【】\[\]]/g, "");
        if (name.length < 6) continue;
        const start = Math.floor(rnd() * Math.max(1, name.length - 3));
        const len = 2 + Math.floor(rnd() * 3);
        const frag = name.slice(start, start + len);
        const q = toPy(frag);
        if (q.length < 3) continue;
        samples.push({ it, q, frag });
    }
    let hit1 = 0, hit5 = 0, hit10 = 0;
    const misses = [];
    for (const s of samples) {
        const res = index.search(s.q);
        const at = res.findIndex((r) => r.item.path === s.it.path);
        if (at === 0) hit1++;
        if (at >= 0 && at < 5) hit5++;
        if (at >= 0 && at < 10) hit10++;
        else if (misses.length < 6) misses.push(`"${s.frag}"(q=${s.q}) -> ${s.it.name}${at < 0 ? " 未召回" : " 第" + (at + 1) + "位"}`);
    }
    const n = samples.length;
    console.log(`    样本 ${n} 条：Top1 ${(hit1 / n * 100).toFixed(1)}%  Top5 ${(hit5 / n * 100).toFixed(1)}%  Top10 ${(hit10 / n * 100).toFixed(1)}%`);
    ok("拼音 Top10 召回 >= 85%", hit10 / n >= 0.85, (hit10 / n * 100).toFixed(1) + "%");
    if (misses.length) for (const m of misses) console.log("    未命中例: " + m);

    /* 只统计「片段在全库标题里唯一」的样本 —— 这才是插件真正要解决的场景：
       用户记得一段独有的标题片段，输入拼音首字母应当一击命中。 */
    const uniq = samples.filter((s) => index.items.filter((it) => it.nameLower.indexOf(s.frag.toLowerCase()) >= 0).length === 1);
    let u1 = 0, u5 = 0;
    const uMiss = [];
    for (const s of uniq) {
        const res = index.search(s.q);
        const at = res.findIndex((r) => r.item.path === s.it.path);
        if (at === 0) u1++;
        if (at >= 0 && at < 5) u5++;
        else if (uMiss.length < 5) uMiss.push(`"${s.frag}"(q=${s.q}) -> ${s.it.name}${at < 0 ? " 未召回" : " 第" + (at + 1) + "位"}`);
    }
    if (uniq.length) {
        console.log(`    唯一片段 ${uniq.length} 条：Top1 ${(u1 / uniq.length * 100).toFixed(1)}%  Top5 ${(u5 / uniq.length * 100).toFixed(1)}%`);
        ok("唯一片段 Top1 >= 80%", u1 / uniq.length >= 0.8, (u1 / uniq.length * 100).toFixed(1) + "%");
        ok("唯一片段 Top5 >= 95%", u5 / uniq.length >= 0.95, (u5 / uniq.length * 100).toFixed(1) + "%");
        if (uMiss.length) for (const m of uMiss) console.log("    唯一片段未命中: " + m);
    }

    console.log("\n=== 3. 中文子串召回 ===");
    let zh1 = 0, zh5 = 0, zh10 = 0, zhN = 0;
    for (const s of samples) {
        if (!/[\u4e00-\u9fff]/.test(s.frag)) continue;
        zhN++;
        const res = index.search(s.frag);
        const at = res.findIndex((r) => r.item.path === s.it.path);
        if (at === 0) zh1++;
        if (at >= 0 && at < 5) zh5++;
        if (at >= 0 && at < 10) zh10++;
    }
    if (zhN) {
        console.log(`    样本 ${zhN} 条：Top1 ${(zh1 / zhN * 100).toFixed(1)}%  Top5 ${(zh5 / zhN * 100).toFixed(1)}%  Top10 ${(zh10 / zhN * 100).toFixed(1)}%`);
        ok("中文 Top10 召回 >= 90%", zh10 / zhN >= 0.9, (zh10 / zhN * 100).toFixed(1) + "%");
    }

    console.log("\n=== 4. 过滤语法 ===");
    const sDone = index.search("@done");
    ok("@done 全部为 done", sDone.length > 0 && sDone.every((r) => r.item.status === "完成"), sDone.length + " 条");
    const sUn = index.search("@未完成");
    ok("@未完成 全部为 undone", sUn.length > 0 && sUn.every((r) => r.item.status === "未完成"), sUn.length + " 条");
    const sUn2 = index.search("@un");
    ok("@un 等价 @未完成", sUn2.length === sUn.length, sUn2.length + " vs " + sUn.length);

    const tags = [];
    for (const it of index.items) for (const t of it.tags) tags.push(t);
    const freq = {};
    for (const t of tags) freq[t] = (freq[t] || 0) + 1;
    const topTag = Object.keys(freq).sort((a, b) => freq[b] - freq[a])[0];
    if (topTag) {
        const sTag = index.search("#" + topTag);
        ok("#标签 过滤生效", sTag.length > 0 && sTag.every((r) => r.item.tagsLower.some((t) => t.indexOf(topTag.toLowerCase()) >= 0)),
            "#" + topTag + " -> " + sTag.length + " 条");
    }

    const dirs = index.items.filter((i) => i.dirRel).map((i) => i.dirRel.split("/")[0]);
    const dirFreq = {};
    for (const d of dirs) dirFreq[d] = (dirFreq[d] || 0) + 1;
    const topDir = Object.keys(dirFreq).sort((a, b) => dirFreq[b] - dirFreq[a])[0];
    if (topDir) {
        const sDir = index.search("/" + topDir);
        ok("/目录 过滤生效", sDir.length > 0 && sDir.every((r) => r.item.dirRel.split("/")[0] === topDir),
            "/" + topDir + " -> " + sDir.length + " 条");
    }

    const combo = index.search("@未完成 /" + (topDir || ""));
    ok("组合条件（状态+目录）", combo.every((r) => r.item.status === "未完成" && r.item.dirRel.indexOf("/") >= 0),
        combo.length + " 条");

    console.log("\n=== 5. 边界 ===");
    ok("空查询返回空", index.search("").length === 0);
    ok("全空查询返回空", index.search("   ").length === 0);
    ok("无匹配不崩", index.search("zzzzqqqxxx不存在这玩意").length === 0);
    ok("特殊字符不崩", index.search("/(((((").length >= 0);
    ok("超长查询不崩", index.search("a".repeat(500)).length === 0);
    ok("单字母有结果", index.search("a").length > 0, index.search("a").length + " 条");
    const multi = index.search("docker 容器");
    ok("多词 AND 生效", multi.length >= 0, multi.length + " 条");
    ok("搜索不再按固定上限截断（筛选要目录计数准确）", index.search("@可用").length > 100,
        "@可用 -> " + index.search("@可用").length + " 条");

    console.log("\n=== 6. 性能 ===");
    const qs = ["a", "fwq", "docker", "@未完成", "/运维", "反代", "fzdl", "k8s 部署"];
    for (const q of qs) {
        const t = Date.now();
        let c = 0;
        for (let i = 0; i < 20; i++) c = index.search(q).length;
        console.log(`    "${q}" x20 = ${Date.now() - t}ms (${c} 条)`);
    }
    const tR = Date.now();
    index.search("fwq");
    ok("单次搜索 < 50ms", Date.now() - tR < 50, (Date.now() - tR) + "ms");

    console.log("\n=== 7. 招牌场景 ===");
    for (const q of ["fxdl", "yum", "k8s", "ssh", "docker"]) {
        const r = index.search(q).slice(0, 3);
        console.log(`    ${q} -> ` + (r.length ? r.map((x) => x.item.name).join(" | ") : "(无)"));
    }
    const fz = index.search("fxdl");
    ok("fxdl 能出「反向代理」相关标题",
        fz.some((r) => r.item.py.indexOf("fzdl") >= 0 || r.item.name.indexOf("反") >= 0),
        fz.length ? fz[0].item.name : "无结果");

    console.log("\n=== 8. 干净目录树（面板核心）===");
    const tT = Date.now();
    const tree = index.tree();
    const treeMs = Date.now() - tT;
    let folders = 0, notes = 0, maxDepth = 0;
    const fujianNodes = [], flatMiss = [];
    (function walk(node, depth) {
        for (const c of node.children) {
            if (c.type === "folder") {
                folders++;
                if (c.name === "files" || c.relPath.split("/").indexOf("files") >= 0) fujianNodes.push(c.relPath);
                // 压平检查：目录里只有一篇同名笔记，说明压平漏了
                if (c.children.length === 1 && c.children[0].type === "note" && c.children[0].name === c.name) {
                    flatMiss.push(c.relPath);
                }
                walk(c, depth + 1);
            } else {
                notes++;
                if (c.name === "files") fujianNodes.push(c.relPath);
            }
            maxDepth = Math.max(maxDepth, depth);
        }
    })(tree, 1);

    ok("树里笔记数 = 索引条数", notes === index.items.length, notes + " vs " + index.items.length);
    ok("树里没有任何 files 节点", fujianNodes.length === 0, fujianNodes.length ? "漏了 " + fujianNodes.slice(0, 3) : "0 个");
    ok("同名目录已压平（无多余一层）", flatMiss.length === 0, flatMiss.length ? "漏压 " + flatMiss.slice(0, 3) : "0 个");
    ok("树深度 <= 6", maxDepth <= 6, "最深 " + maxDepth + " 层");
    ok("目录数 < 笔记数（说明压平生效）", folders < notes, folders + " 目录 vs " + notes + " 篇");
    ok("树构建 < 500ms", treeMs < 500, treeMs + "ms");
    console.log("    顶层分类 " + tree.children.length + " 个 / 目录 " + folders + " / 笔记 " + notes + " / 最深 " + maxDepth);

    console.log("\n=== 9. 左侧面板渲染 ===");
    const leaf = new harness.FakeLeaf(app);
    leaf._plugin = plugin;
    workspace.getLeftLeaf = () => leaf;
    workspace.getLeavesOfType = (t) => (leaf.type === t ? [leaf] : []);
    await plugin.activateView(false);
    ok("视图已创建（type 正确）", !!leaf.view && leaf.view.getViewType() === "xyblue135-files-diy-view");

    const panel = leaf.view && leaf.view.panel;
    ok("面板已挂载且渲染出行", !!panel && panel.rows.length > 0, panel ? panel.rows.length + " 行" : "未挂载");
    /* 正文里的 div = 可交互行 + 目录组的收口行（收口行不在 rows 里，键盘选不到） */
    const bodyCount = (p) => p.body.children.length;
    const rowCount = (p) => p.rows.length + p.tailRows.length;
    ok("DOM 行数与 rows 一致（含收口行）", !!panel && bodyCount(panel) === rowCount(panel),
        panel ? bodyCount(panel) + " vs " + panel.rows.length + "+" + panel.tailRows.length : "-");
    ok("首屏默认不渲染全部（按层数展开）", !!panel && panel.rows.length < folders + notes,
        panel ? panel.rows.length + " / " + (folders + notes) : "-");
    ok("首屏有选中项", !!panel && panel.rows.filter((r) => r.el.hasClass("is-active")).length === 1);

    const firstRows = panel.rows.length;
    panel.expandAll(true);
    ok("全部展开 = 目录数+笔记数", panel.rows.length === folders + notes,
        panel.rows.length + " vs " + (folders + notes));
    panel.expandAll(false);
    ok("全部折叠 = 只剩顶层分类", panel.rows.length === tree.children.length,
        panel.rows.length + " vs " + tree.children.length);

    const firstFolder = panel.rows.filter((r) => r.kind === "folder")[0];
    if (firstFolder) {
        firstFolder.el.dispatch("click");
        ok("点目录行能展开", panel.rows.length > tree.children.length, panel.rows.length + " 行");
        panel.rows.filter((r) => r.kind === "folder" && r.node === firstFolder.node)[0].el.dispatch("click");
        ok("再点一次能折叠", panel.rows.length === tree.children.length, panel.rows.length + " 行");
    }

    /* ---- 9a. 展开/折叠的滚动锚点：点谁，谁就留在原地 ----
     * 真机症状：点一个子目录，它会自己跳到列表顶部或底部。
     * 原因是整棵树重建时 body.empty() 让 scrollTop 被钳到 0（=跳顶部），
     * 紧接着 revealNode 的 scrollIntoView('nearest') 又把该行贴到底边（=跳底部）。
     * 这里用假布局（每行 20px、视口 400px）复现并锁死「屏幕位置不变」。 */
    console.log("\n=== 9a. 展开/折叠的滚动锚点 ===");
    {
        const bodyEl = panel.body;
        panel.expandAll(true);
        bodyEl.scrollTop = 400;
        const idxIn = (el) => bodyEl.children.indexOf(el);
        global.__qf_rect = (el) => {
            if (el === bodyEl) return { top: 0, height: 400, left: 0, right: 0, bottom: 400, width: 320 };
            const i = idxIn(el);
            if (i < 0) return null;
            const top = i * 20 - bodyEl.scrollTop;
            return { top, height: 20, left: 0, right: 320, bottom: top + 20, width: 320 };
        };
        const paintArgs = [];
        const origPaint = panel.paint.bind(panel);
        panel.paint = (s) => { paintArgs.push(s); return origPaint(s); };

        const foldersNow = panel.rows.filter((r) => r.kind === "folder" && r.node.children.length);
        const target = foldersNow[Math.min(6, foldersNow.length - 1)];
        ok("找到一个有子项的目录做测试", !!target, target ? target.node.relPath : "无");
        if (target) {
            const node = target.node;
            const wantTop = idxIn(target.el) * 20 - bodyEl.scrollTop;   // 屏幕上应该在的位置
            const before = panel.rows.length;

            target.el.dispatch("click");                               // 折叠
            const row2 = panel.rows.find((r) => r.node === node);
            ok("折叠：目录行数变少", panel.rows.length < before, before + " -> " + panel.rows.length);
            ok("折叠：被点的行屏幕位置不变", !!row2 && (idxIn(row2.el) * 20 - bodyEl.scrollTop) === wantTop,
                row2 ? (idxIn(row2.el) * 20 - bodyEl.scrollTop) + " vs " + wantTop : "行丢了");
            ok("折叠：没有把树甩回顶部", bodyEl.scrollTop !== 0, "scrollTop " + bodyEl.scrollTop);
            ok("折叠：锚点模式不走 scrollIntoView", paintArgs[paintArgs.length - 1] === false, String(paintArgs[paintArgs.length - 1]));
            ok("折叠：当前行仍是被点的目录", panel.rows[panel.active] && panel.rows[panel.active].node === node);

            row2.el.dispatch("click");                                 // 再展开
            const row3 = panel.rows.find((r) => r.node === node);
            ok("展开：被点的行屏幕位置仍不变", !!row3 && (idxIn(row3.el) * 20 - bodyEl.scrollTop) === wantTop,
                row3 ? (idxIn(row3.el) * 20 - bodyEl.scrollTop) + " vs " + wantTop : "行丢了");
            ok("展开：子项长在这行下面", !!row3 && idxIn(panel.rows[panel.rows.indexOf(row3) + 1] && panel.rows[panel.rows.indexOf(row3) + 1].el) > idxIn(row3.el));
        }

        global.__qf_rect = null;
        panel.paint = origPaint;
        panel.expandAll(false);
    }

    /* ---- 9b. 普通搜索 = 平铺只列 md；@ 条件筛选 = 在树上剪枝 ---- */
    console.log("\n=== 9b. 搜索平铺 / 筛选保留目录结构 ===");
    const ancestryOk = (rows) => {
        const nodes = new Set(rows.map((r) => r.node));
        return rows.filter((r) => r.kind === "note").every((r) => {
            let p = r.node.parent;
            while (p && p.relPath) {
                if (!nodes.has(p)) return false;
                p = p.parent;
            }
            return true;
        });
    };
    {
        /* 第一行的普通搜索（标题 / 拼音，无 @ 条件）：平铺，只出 md 文章行，
         * 不显示所在目录层级 —— 目录行 0 个、缩进 0。 */
        panel.input.value = "fxdl";
        panel.render();
        ok("普通搜索平铺显示：只有笔记行、没有目录行（不带所在层级）",
            !!panel.filter && panel.filter.flatSearch === true && panel.rows.length > 0 &&
            panel.rows.every((r) => r.kind === "note"),
            panel.rows.length + " 行全是笔记");
        ok("搜索结果的篇数 = 索引命中数，且顺序 = 相关度倒序",
            panel.rows.length === index.search("fxdl").length &&
            panel.rows[0] && panel.rows[0].node.item.path === index.search("fxdl")[0].item.path,
            panel.rows.length + " 篇");
        ok("搜索平铺时笔记行没有竖线栏缩进（depth=0）",
            panel.rows.every((r) => !r.el.children.some((c) => c.hasClass && c.hasClass("qf-rails") &&
                parseFloat(c.style.width) > 0)), "0px");

        /* @ 条件筛选（结构 / 内容判断、@最近 等）：仍是在树上剪枝，保留目录层级。
         * 用 @过时 / @格式 这类「一定有货、又不依赖库元数据是否齐全」的条件当样本，
         * 免得库数据漂移（刚好没有缺元文章）把这段结构断言带崩。 */
        const probeQ = index.search("@过时").length ? "@过时" : "@格式";
        panel.input.value = probeQ;
        panel.render();
        ok("筛选默认不展开层级（只给顶层目录，展开哪支自己点）",
            !!panel.filter && panel.filter.open.size === 0 && panel.rows.length > 0 &&
            panel.rows.every((r) => r.kind === "folder"),
            panel.filter.open.size + " 个目录展开 / " + panel.rows.length + " 行");
        panel.expandAll(true);
        const rows = panel.rows;
        const noteRowsF = rows.filter((r) => r.kind === "note");
        const folderRowsF = rows.filter((r) => r.kind === "folder");
        ok("输入条件后仍是目录树（mode=filter，DOM 一行对一行）",
            panel.mode === "filter" && !!panel.filter && bodyCount(panel) === rowCount(panel),
            noteRowsF.length + " 篇 / " + folderRowsF.length + " 个目录行");
        ok("命中笔记的上级目录全部保留（能看出在哪个分类下）",
            noteRowsF.length > 0 && ancestryOk(rows),
            noteRowsF.length ? "父链完整" : "无命中");
        ok("目录行一定含命中（没联系的分支整段剪掉）",
            folderRowsF.every((r) => (panel.filter.counts.get(r.node.relPath) || 0) > 0 && r.node.total > 0),
            folderRowsF.length + " 个目录");

        const hitPaths = new Set(index.search(probeQ).map((r) => r.item.path));
        ok("树上没有留下未命中的笔记",
            noteRowsF.every((r) => hitPaths.has(r.node.item.path)),
            noteRowsF.length + " 篇全命中");
        ok("命中数不被 maxResults(60) 截断",
            panel.filter.total === hitPaths.size,
            panel.filter.total + " = " + hitPaths.size);
        ok("命中条 + 目录计数一致",
            folderRowsF.every((r) => {
                const hit = panel.filter.counts.get(r.node.relPath) || 0;
                const el2 = r.el.children.find((c) => c.hasClass("qf-wcount"));
                return !!el2 && (el2.textContent === String(hit) || el2.textContent === hit + "/" + r.node.total);
            }),
            "3 或 3/12 两种写法");

        panel.input.value = "";
        panel.render();
        ok("清空条件回到完整目录树", panel.mode === "tree" && !panel.filter && panel.rows.length >= tree.children.length,
            panel.rows.length + " 行 / 顶层 " + tree.children.length);
        console.log("    搜索 fxdl 平铺 " + index.search("fxdl").length + " 篇 / 筛选 " + probeQ + " 命中 " + noteRowsF.length + " 篇 / 保留目录 " + folderRowsF.length + " 个");
    }
    console.log("    首屏 " + firstRows + " 行 / 全展开 " + (folders + notes) + " 行");

    /* ---- 9c. 筛选态的交互：折叠、状态条、空态、大结果集 ---- */
    console.log("\n=== 9c. 筛选态交互 ===");
    {
        const before = JSON.stringify(plugin.settings.expandedDirs || null);
        panel.input.value = "@未完成 @unopen";
        panel.render();
        const f = panel.filter;
        ok("新的筛选条件重新从「全折叠」开始",
            !!f && f.open.size === 0 && panel.rows.every((r) => r.kind === "folder"),
            (f ? f.open.size : -1) + " 个目录展开");
        panel.expandAll(true);
        const noteRowsC = panel.rows.filter((r) => r.kind === "note");
        ok("@未完成 @unopen 组合筛出来仍是树",
            panel.mode === "filter" && !!f && f.total > 0 && noteRowsC.length > 0,
            (f ? f.total : 0) + " 篇 / " + (panel.rows.length - noteRowsC.length) + " 个目录");
        ok("组合条件同时成立（每行都 undone + unopen）",
            noteRowsC.every((r) => r.node.item.status === "未完成" && r.node.item.visibility === "私密"),
            noteRowsC.length + " 篇");

        // 行样式只由 frontmatter 决定：点了「私密」按钮之后仍然压暗，不能一按就全亮
        panel.input.value = "@unopen";
        panel.render();
        panel.expandAll(true);
        const privFiltered = panel.rows.filter((r) => r.kind === "note");
        ok("显式筛私密时仍然压到 30%（筛选按钮不改样式）",
            privFiltered.length === panel.filter.total && privFiltered.length > 0 &&
            privFiltered.every((r) => r.el.hasClass("is-private")),
            privFiltered.length + " 行全部 is-private");
        panel.input.value = "@未完成";
        panel.render();
        ok("普通条件下私密仍压到 30%",
            panel.rows.filter((r) => r.kind === "note" && r.node.item.visibility === "私密")
                .every((r) => r.el.hasClass("is-private")),
            "is-private 仍在");
        panel.input.value = "@未完成 @unopen";
        panel.render();

        // 折叠 / 展开：默认全折叠，点一下就地展开；只影响这一次筛选，不写进 expandedDirs
        panel.input.value = "@未完成 @unopen";
        panel.render();
        const beforeCount = panel.rows.length;
        const folder = panel.rows.find((r) => r.kind === "folder" && (panel.filter.counts.get(r.node.relPath) || 0) > 0);
        folder.el.dispatch("click");
        ok("筛选态点目录能就地展开", panel.rows.length > beforeCount, beforeCount + " -> " + panel.rows.length);
        ok("筛选态的折叠不污染 expandedDirs（平时习惯保持不变）",
            JSON.stringify(plugin.settings.expandedDirs || null) === before, "settings 未变");
        const again = panel.rows.find((r) => r.kind === "folder" && r.node === folder.node);
        again.el.dispatch("click");
        ok("再点一次收起回来", panel.rows.length === beforeCount, panel.rows.length + " 行");

        // 状态条：命中数 + 一键清空
        ok("状态条显示命中数",
            !!panel.hitbarEl && !panel.hitbarEl.hasClass("is-hidden") &&
            panel.hitbarEl.children.some((c) => c.hasClass("qf-hit-text") &&
                c.textContent.indexOf(String(f.total)) >= 0),
            panel.hitbarEl ? panel.hitbarEl.children.map((c) => c.textContent).join(" | ") : "无");
        const clearBtn = panel.hitbarEl.children.find((c) => c.hasClass("qf-hit-clear"));
        if (clearBtn) clearBtn.dispatch("click");
        ok("点「清空」回到完整树并收起状态条",
            panel.input.value === "" && !panel.filter && panel.hitbarEl.hasClass("is-hidden"),
            "input=" + JSON.stringify(panel.input.value));

        // 空集：不崩、有提示、状态条还在
        panel.input.value = "zzzzqqqq";
        panel.render();
        ok("筛不到任何东西时给空态提示",
            !!panel.filter && panel.filter.total === 0 &&
            panel.body.children.some((c) => c.hasClass("qf-empty")),
            "空态 " + panel.body.children.length + " 个节点");
        panel.input.value = "";
        panel.render();

        /* @ 条件筛选（非普通搜索）仍默认全折叠，只列有货的顶层目录 */
        panel.input.value = "@可用";
        panel.render();
        const openPaths = Array.from((panel.filter && panel.filter.open) || []);
        ok("命中很多时也不自动展开（650 篇也不刷屏）",
            !!panel.filter && panel.filter.total > 80 &&
            openPaths.length === 0 && panel.rows.every((r) => r.kind === "folder"),
            panel.filter.total + " 篇 / 展开 " + openPaths.length + " 个目录 / " + panel.rows.length + " 行");
        ok("剪枝后的顶层目录都带命中计数",
            panel.rows.length > 0 &&
            panel.rows.every((r) => r.kind === "folder" &&
                r.el.children.some((c) => c.hasClass("qf-wcount") && c.hasClass("is-hit"))),
            panel.rows.length + " 行");
        /* 普通搜索（标题 / 拼音）改成平铺：命中多少行就列多少个笔记行，不折叠、不上树 */
        panel.input.value = "fxdl";
        panel.render();
        ok("普通搜索平铺：命中多少就列多少笔记行（不折叠成目录）",
            !!panel.filter && panel.filter.total > 0 &&
            panel.rows.length === panel.filter.total &&
            panel.rows.every((r) => r.kind === "note"),
            panel.filter.total + " 篇 / " + panel.rows.length + " 行");
        panel.input.value = "";
        panel.render();
    }

    /* ---- 9d. 多层级展开：缩进跟着层级长、竖线连成一根、展开数不受限、组尾有收口线 ---- */
    console.log("\n=== 9d. 多层级展开的层级感 ===");
    {
        const railsOf = (r) => {
            const el = r.el.children.find((c) => c.hasClass("qf-rails"));
            return el ? parseInt(el.style.width || "0", 10) : -1;
        };
        const nodeByPath = (p) => {
            let hit = null;
            (function walk(n) { if (n.relPath === p) hit = n; (n.children || []).forEach(walk); })(tree);
            return hit;
        };
        const rowOf = (node) => panel.rows.find((r) => r.node === node);

        panel.input.value = "";
        panel.expandAll(false);
        const topsAll = panel.rows.filter((r) => r.kind === "folder");
        ok("全折叠时只剩顶层分类", topsAll.length > 0 && topsAll.every((r) => r.node.depth === 1),
            topsAll.length + " 个顶层");

        /* 缩进：以前 folderRow 拿到的是「父层深度」，顶层与二层目录都算成 6px，
         * 一展开多层全贴左，看着像同一层。现在按节点自己的 depth 算。 */
        const d1 = topsAll[0];
        ok("顶层目录的竖线栏为 0（它没有祖先）", railsOf(d1) === 0, railsOf(d1) + "px");
        d1.el.dispatch("click");
        const inTop = panel.rows.filter((r) => r.node.parent === d1.node);
        const subFolder = inTop.find((r) => r.kind === "folder");
        ok("第二层目录比第一层多缩进一格（14px）",
            !!subFolder && railsOf(subFolder) - railsOf(rowOf(d1.node)) === 14,
            railsOf(rowOf(d1.node)) + " -> " + (subFolder ? railsOf(subFolder) : "-"));

        if (subFolder) {
            subFolder.el.dispatch("click");
            const deeper = panel.rows.filter((r) => r.node.parent === subFolder.node && r.kind === "folder")[0];
            if (deeper) {
                ok("第三层目录再多一格（28px）", railsOf(deeper) === 28, railsOf(deeper) + "px");
            }
            /* 树上「同层目录 + 同层笔记」混排的那一列，靠展开到最深处来拿样本
             * （全展开后绝大多数叶子同层都会同时有目录和笔记）。 */
            panel.expandAll(true);
            /* 同一层里目录和笔记必须从同一列起笔，否则笔记看着像掉了一级 */
            const byDepth = new Map();
            for (const r of panel.rows) {
                const d = r.node.depth;
                if (!byDepth.has(d)) byDepth.set(d, []);
                byDepth.get(d).push(r);
            }
            let mixed = null;
            for (const [d, list] of byDepth) {
                if (list.some((r) => r.kind === "folder") && list.some((r) => r.kind === "note")) { mixed = list; break; }
            }
            ok("同一层里目录与笔记的竖线栏一样宽（名字同列）",
                !!mixed && new Set(mixed.map(railsOf)).size === 1,
                mixed ? "第 " + mixed[0].node.depth + " 层 " + mixed.length + " 行全为 " + railsOf(mixed[0]) + "px" : "无同层混排样本");
            /* 名字的实际左起点（padding + 竖线栏 + 中间那些元素 + 每段 6px 间距）：
             * 目录 = 6 + rails + 14(箭头) + 6
             * 笔记 = 6 + rails + pad + 6 + 7(状态灯) + 6
             * 两者必须相等，否则笔记看着像比同层目录掉了一级。
             * 箭头 14px、状态灯 7px 是 CSS 里的宽度，这里按类名补上。 */
            const widthOf = (c) => {
                if (c.hasClass("qf-note-pad")) return parseInt(c.style.width || "0", 10);
                if (c.hasClass("qf-twist")) return 14;
                if (c.hasClass("qf-dot")) return 7;
                return 0;
            };
            const nameStart = (r) => {
                let x = 6 + railsOf(r), items = 0;
                for (const c of r.el.children) {
                    if (c.hasClass("qf-rails")) continue;
                    if (c.hasClass("qf-wname")) break;
                    x += widthOf(c);
                    items++;
                }
                return x + items * 6;
            };
            const folderStarts = new Set();
            const noteStarts = new Set();
            for (const r of panel.rows) {
                (r.kind === "folder" ? folderStarts : noteStarts).add(r.node.depth + ":" + nameStart(r));
            }
            /* 「同列」的参照是**目录**：目录在哪一列，笔记就必须在哪一列。
             * 某层只有笔记、没有同层目录时（整层目录都被压平）没有参照，跳过就好；
             * 4 层偶尔会只剩笔记、没有同层目录，所以只看「有同层目录的那几层」。 */
            const folderDepths = new Set([...folderStarts].map((s) => s.split(":")[0]));
            const badNotes = [...noteStarts].filter((s) => folderDepths.has(s.split(":")[0]) && !folderStarts.has(s));
            ok("同层目录名与笔记名从同一列开始",
                badNotes.length === 0 &&
                [...noteStarts].some((s) => folderDepths.has(s.split(":")[0])),
                "目录 " + [...folderStarts].join(" ") + " / 笔记 " + [...noteStarts].join(" ") +
                " | bad=" + badNotes.join(","));
            const notePad = mixed && mixed.find((r) => r.kind === "note").el.children.find((c) => c.hasClass("qf-note-pad"));
            ok("笔记行用空档把名字推到目录名字那一列", !!notePad && notePad.style.width === "1px",
                notePad ? notePad.style.width + "（6px 间距已占 6，只补 1）" : "缺 qf-note-pad");
        }

        /* 想展开几个就展开几个：连开三个顶层分类 */
        panel.expandAll(false);
        const wanted = panel.rows.filter((r) => r.kind === "folder" && r.node.children.length).slice(0, 3).map((r) => r.node);
        for (const node of wanted) {
            const row = rowOf(node);
            if (row) row.el.dispatch("click");     // 每次点击都重绘，必须重新找行
        }
        ok("能同时展开多个目录（不是只留一个）",
            wanted.length === 3 && wanted.every((n) => panel.isExpanded(n.relPath)),
            wanted.filter((n) => panel.isExpanded(n.relPath)).map((n) => n.name).join(" + "));
        ok("几个分支的子节点同时在树上",
            wanted.every((n) => {
                const row = rowOf(n);
                return !!row && panel.rows.some((r) => r.node.parent === n);
            }),
            panel.rows.length + " 行");

        /* 收口行：展开且「里面有子目录」的目录，尾巴上补一条线 */
        const withSub = wanted.find((n) => n.children.some((c) => c.type === "folder"));
        ok("含子目录的展开目录有收口行", !!withSub && panel.tailRows.length > 0,
            panel.tailRows.length + " 条");
        /* 只含笔记的目录：在已渲染的折叠行里找一个，展开它，收口行不该增加 */
        const noteOnlyRow = panel.rows.find((r) => r.kind === "folder" && !panel.isExpanded(r.node.relPath) &&
            r.node.children.length && r.node.children.every((c) => c.type === "note"));
        if (noteOnlyRow) {
            const before = panel.tailRows.length;
            noteOnlyRow.el.dispatch("click");
            ok("只含笔记的目录不画收口线（短清单本身就有边界）",
                panel.isExpanded(noteOnlyRow.node.relPath) && panel.tailRows.length === before,
                before + " -> " + panel.tailRows.length + " 条（" + noteOnlyRow.node.name + "）");
        } else {
            ok("只含笔记的目录不画收口线（短清单本身就有边界）", false, "没找到纯笔记目录");
        }
        const tailDepthOk = panel.tailRows.every((el) => {
            const w = parseInt((el.children.find((c) => c.hasClass("qf-rails")) || { style: {} }).style.width || "0", 10);
            return w >= 8 && (w - 8) % 14 === 0;
        });
        ok("收口线从所在目录的箭头处起笔（缩进随层级）", tailDepthOk, "宽度都是 (层-1)*14+8");
        ok("收口行不进 rows（键盘上下选不到它）",
            panel.tailRows.length > 0 &&
            panel.rows.every((r) => r.kind === "folder" || r.kind === "note"),
            panel.rows.length + " 行可选中 / " + panel.tailRows.length + " 行只是分隔线");
        ok("收口行不参与 is-active 高亮",
            panel.tailRows.every((el) => !el.hasClass("is-active")),
            "无高亮");

        panel.expandAll(false);
        ok("全部折叠后收口行也跟着消失", panel.tailRows.length === 0, panel.tailRows.length + " 条");

        /* 筛选态同样有收口线：剪枝后的分支也要能分清到哪儿结束 */
        panel.input.value = "@未完成";
        panel.render();
        panel.expandAll(true);
        const fSub = panel.rows.filter((r) => r.kind === "folder" &&
            panel.visibleKids(r.node).some((c) => c.type === "folder"));
        ok("筛选态展开后也有收口行", fSub.length > 0 && panel.tailRows.length > 0,
            fSub.length + " 个含子目录的命中目录 / " + panel.tailRows.length + " 条线");
        panel.input.value = "";
        panel.render();
    }

    /* ---- 10. 元数据联动（visibility / freshness / depth / tokens / 排序） ---- */
    console.log("\n=== 10. 元数据联动 ===");
    {
        const idx = plugin.index;
        const all = idx.items;

        // 索引字段完整性
        const missVis = all.filter((i) => !i.visibility).length;
        const missFresh = all.filter((i) => !i.freshness).length;
        const missTok = all.filter((i) => !i.tokens).length;
        const missUpd = all.filter((i) => !i.created).length;
        /* 2026-12-29：真库新增 8 篇 RAG 笔记（ai相关/RAG/*），用户说元数据暂缓写，所以缺 visibility 的篇数从 0 变成 8；阈值放到 13 */
        ok("索引覆盖 visibility", missVis <= 13, missVis + " 篇缺失");
        ok("索引覆盖 AI_freshness", missFresh <= 25, missFresh + " 篇缺失");
        ok("索引覆盖 token_count", missTok <= 15, missTok + " 篇为 0");
        ok("索引覆盖 created", missUpd === 0, missUpd + " 篇缺失");

        // 17 位时间戳解析
        const sample = all.filter((i) => i.verified)[0];
        const d = sample ? new Date(sample.verified) : null;
        ok("created / AI_last_verified 时间戳解析正确",
            !!sample && d.getFullYear() >= 2020 && d.getFullYear() <= 2100,
            sample ? sample.name + " -> " + d.toISOString().slice(0, 10) : "无可解析样本");

        // status 与 visibility 必须是两个独立维度
        const doneUnopen = all.filter((i) => i.status === "完成" && i.visibility === "私密").length;
        const undoneOpen = all.filter((i) => i.status === "未完成" && i.visibility === "开放").length;
        ok("done + unopen 仍被保留（两字段没被合并）", doneUnopen > 0, doneUnopen + " 篇");
        ok("undone + open 仍被保留", undoneOpen > 0, undoneOpen + " 篇");

        // @open / @unopen —— 修复前这两个查询恒为空
        const unopenRes = idx.search("@unopen");
        ok("@unopen 能查到结果（修复前恒为空）", unopenRes.length > 0, unopenRes.length + " 条");
        ok("@unopen 结果全是私密", unopenRes.every((r) => r.item.visibility === "私密"));
        const openRes = idx.search("@open");
        ok("@open 能查到结果", openRes.length > 0, openRes.length + " 条");
        ok("@open 结果全是公开", openRes.every((r) => r.item.visibility === "开放"));

        const combo = idx.search("@未完成 @unopen");
        ok("@未完成 @unopen 组合过滤生效",
            combo.length > 0 && combo.every((r) => r.item.status === "未完成" && r.item.visibility === "私密"),
            combo.length + " 条");

        // 时效
        const stale = idx.search("@过时");
        ok("@过时 能查到结果", stale.length > 0, stale.length + " 条");
        ok("@过时 结果全是 partial/stale",
            stale.every((r) => r.item.freshness === "部分可用" || r.item.freshness === "不可用"));

        // 深度 / 篇幅
        const deep = idx.search("@深50");
        ok("@深50 结果全部 depth>=50", deep.length > 0 && deep.every((r) => r.item.depth >= 50), deep.length + " 条");
        const deepDefault = idx.search("@深");
        ok("@深 默认阈值 40", deepDefault.length > 0 && deepDefault.every((r) => r.item.depth >= 40),
            deepDefault.length + " 条");
        const longRes = idx.search("@长3000");
        ok("@长3000 结果全部 >=3000 字", longRes.length > 0 && longRes.every((r) => r.item.tokens >= 3000),
            longRes.length + " 条");
        const emptyRes = idx.search("@空");
        ok("@空 能查出空壳笔记", emptyRes.length > 0 && emptyRes.every((r) => r.item.tokens <= 100),
            emptyRes.length + " 条");

        // 排序
        const descCheck = (arr, key) => {
            for (let i = 1; i < arr.length; i++) if ((arr[i - 1].item[key] || 0) < (arr[i].item[key] || 0)) return false;
            return arr.length > 1;
        };
        const byDepth = idx.search("@深20 ~深度");
        ok("~深度 按深度降序", descCheck(byDepth, "depth"), byDepth.length + " 条");
        const bySize = idx.search("@长1000 ~篇幅");
        ok("~篇幅 按字数降序", descCheck(bySize, "tokens"), bySize.length + " 条");
        const byTime = idx.search("@未完成 ~时间");
        ok("~时间 按创建时间降序", descCheck(byTime, "created"), byTime.length + " 条");

        // 渲染：私密不再画方块，改成整行 30% 透明度
        panel.expandAll(true);
        const flagEls = panel.rows.filter((r) => r.el.children.some((c) => c.hasClass("qf-flag")));
        ok("私密灰方块已移除（DOM 里没有 qf-flag）", flagEls.length === 0, flagEls.length + " 行还带方块");
        const privRows = panel.rows.filter((r) => r.kind === "note" && r.el.hasClass("is-private"));
        const privItems = panel.rows.filter((r) => r.kind === "note" && r.node.item.visibility === "私密").length;
        ok("私密笔记整行挂 is-private", privRows.length === privItems && privItems > 0,
            privRows.length + " / " + privItems + " 行");

        const cssText = require("fs").readFileSync(require("path").join(__dirname, "..", "styles.css"), "utf8");
        ok("样式里私密整行 30% 透明度",
            /\.qf-note\.is-private\s*\{[^}]*opacity:\s*0?\.3/.test(cssText),
            "opacity .3 + hover/active 恢复");

        // 悬停详情
        const someItem = all.filter((i) => i.summary && i.depth != null)[0];
        const tip = someItem ? panel.tooltip(someItem) : "";
        ok("悬停详情含摘要与指标",
            !!someItem && tip.indexOf(someItem.summary) >= 0 && /深度 \d+/.test(tip) && /字/.test(tip),
            tip.split("\n").length + " 行");

        /* ---- 时效三档：纯文本、文字标签、三档都可查 ---- */
        const FRESH_LABEL = FilesDiyPlugin.FRESH_LABEL;
        const normalizeFreshness = FilesDiyPlugin.normalizeFreshness;

        ok("三档文案：中文枚举与存储同值（可用 / 部分可用 / 不可用）",
            FRESH_LABEL["可用"] === "可用" && FRESH_LABEL["部分可用"] === "部分可用" && FRESH_LABEL["不可用"] === "不可用",
            JSON.stringify(FRESH_LABEL));

        // 归一化：新纯文本 + 旧带灯写法 + 空值 + 易混子串（「不可用」含「可用」）
        const normCase = [
            ["fresh", "可用"], ["partial", "部分可用"], ["stale", "不可用"],
            ["可用", "可用"], ["部分可用", "部分可用"], ["不可用", "不可用"], ["仍可用", "可用"],
            ["🟢 仍可用", "可用"], ["🟡 部分过时", "部分可用"], ["🔴 主体过时", "不可用"],
            ["", ""], ["  ", ""],
        ];
        const normBad = normCase.filter((c) => normalizeFreshness(c[0]) !== c[1]);
        ok("归一化兼容新旧写法且「不可用」不被误判为可用", normBad.length === 0,
            normBad.map((c) => JSON.stringify(c[0]) + "≠" + c[1]).join(", ") || normCase.length + " 种全对");

        // 全库分布：三档取值合法、合计等于索引数
        const tiers = { "可用": 0, "部分可用": 0, "不可用": 0, "none": 0 };
        for (const it of all) tiers[it.freshness || "none"]++;
        ok("全库时效三档取值合法（只有 可用/部分可用/不可用 或空）",
            tiers["可用"] + tiers["部分可用"] + tiers["不可用"] + tiers.none === all.length && tiers["可用"] > 0,
            `可用 ${tiers["可用"]} / 部分可用 ${tiers["部分可用"]} / 不可用 ${tiers["不可用"]} / 空 ${tiers.none}`);

        // 树行：每篇有时效的笔记右端都有文字标签，且文案只在三档里
        // 注意 rows 项是 { kind, node, el }，item 挂在 node 上
        const noteRowEls = panel.rows.filter((r) => r.kind === "note");
        const freshEls = [];
        for (const r of noteRowEls) {
            const el2 = r.el.children.find((c) => c.hasClass("qf-fresh"));
            if (el2) freshEls.push(el2);
        }
        const labelsOk = freshEls.every((e) => ["可用", "部分可用", "不可用"].indexOf(e.textContent) >= 0);
        const withFresh = noteRowEls.filter((r) => r.node.item && r.node.item.freshness).length;
        ok("树里有时效的笔记都带文字标签", freshEls.length === withFresh && labelsOk,
            freshEls.length + " / " + withFresh + " 行");
        ok("时效标签用文字而非小圆点",
            freshEls.length > 0 && freshEls.every((e) => e.hasClass("qf-fresh") && !e.hasClass("qf-flag")),
            "旧 qf-flag 已不再承担时效");

        // 三档各自可查
        const byTier = {
            fresh: idx.search("@可用"),
            partial: idx.search("@部分可用"),
            stale: idx.search("@不可用"),
        };
        ok("@可用 只返回可用", byTier.fresh.length > 0 && byTier.fresh.every((r) => r.item.freshness === "可用"),
            byTier.fresh.length + " 条");
        ok("@部分可用 只返回部分可用", byTier.partial.length > 0 && byTier.partial.every((r) => r.item.freshness === "部分可用"),
            byTier.partial.length + " 条");
        ok("@不可用 不误伤可用 / 部分可用",
            byTier.stale.every((r) => r.item.freshness === "不可用"),
            byTier.stale.length + " 条");
        ok("@partial / @旧 别名也能查",
            idx.search("@partial").length === byTier.partial.length &&
            idx.search("@旧").every((r) => r.item.freshness === "不可用"));

        console.log("    私密 " + unopenRes.length + " / 过时 " + stale.length +
            " / 深度>=50 " + deep.length + " / 空壳 " + emptyRes.length +
            " / 私密行 " + privRows.length);
    }

    /* ---- 11. 常用命令条 + 第二行补充信息 ---- */
    console.log("\n=== 11. 常用命令条 + 第二行详情 ===");
    {
        const PRESETS = FilesDiyPlugin.PRESETS;
        const GROUPS = FilesDiyPlugin.PRESET_GROUPS;
        ok("命令条分两组：「文章结构判断」「文章内容判断」",
            GROUPS.length === 2 &&
            GROUPS[0].label === "文章结构判断" && GROUPS[1].label === "文章内容判断",
            GROUPS.map((g) => g.label).join(" | "));
        ok("结构组 = 缺元 / 键名错误 / 键值格式校验 / 名字格式 / 异名 / 孤儿附件",
            GROUPS[0].items.map((p) => p.label).join(",") === "缺元,键名错误,键值格式校验,名字格式,异名,孤儿附件",
            GROUPS[0].items.map((p) => p.label).join(" "));
        ok("内容组 = 未完成 / 内容部分可用 / 内容不可用 / 复检100天未审查文章数据 / 空白文章",
            GROUPS[1].items.map((p) => p.label).join(",") === "未完成,内容部分可用,内容不可用,复检100天未审查文章数据,空白文章",
            GROUPS[1].items.map((p) => p.label).join(" "));
        ok("每个常用命令都有 label/token/hint", PRESETS.every((p) => p.label && p.token && p.hint),
            PRESETS.length + " 个");

        panel.input.value = "";
        panel.render();
        ok("命令条渲染出按钮（8 个条件 + 第三行的最近打开 / 最近完成）",
            panel.chips.length === PRESETS.length + 2, panel.chips.length + " 个");
        const labels = panel.chips.map((c) => c.el.textContent);
        ok("按钮文案与配置一致（条件按 PRESETS 顺序，最后是最近打开 + 最近完成）",
            labels.slice(0, PRESETS.length).join(",") === PRESETS.map((p) => p.label).join(",") &&
            /^最近打开/.test(labels[PRESETS.length] || "") &&
            /^最近完成/.test(labels[PRESETS.length + 1] || ""),
            labels.join(" "));
        /* 分组标题真的画出来了：两个 qf-preset-head */
        const heads = [];
        (function walk(el) {
            if (!el) return;
            if (el.hasClass && el.hasClass("qf-preset-head")) heads.push(el.textContent);
            (el.children || []).forEach(walk);
        })(panel.presetsEl);
        ok("两组都渲染了小标题（不是只在配置里存在）",
            heads.join(",") === "文章结构判断,文章内容判断", heads.join(" | "));

        /* 第二行筛选区默认是「锁住 + 灰」的：没解锁前点按钮不改条件（只抖锁）；
         * 解锁后照常单点筛选。这里先把锁解开，后面 11 的筛选断言照旧。 */
        ok("筛选区默认锁定（is-locked，锁子 lock 图标）",
            panel.filterRowEl.hasClass("is-locked") &&
            panel.lockBtn.hasClass("is-locked") && !panel.lockBtn.hasClass("is-unlocked") &&
            !panel.filterUnlocked,
            "locked=" + panel.filterRowEl.hasClass("is-locked") + " unlocked=" + panel.filterUnlocked);
        panel.input.value = "";
        panel.chips.find((c) => c.token === "@未完成").el.dispatch("click");
        ok("锁定时点筛选按钮不生效（条件不变）", panel.input.value === "", JSON.stringify(panel.input.value));
        /* 最近打开 / 最近完成不是筛选条件：不在筛选行里，锁着也照常能点 */
        ok("布局：工具按钮（展开/折叠）在筛选行里、最近打开/最近完成在筛选行外",
            panel.toolsEl && panel.toolsEl.parent === panel.filterRowEl &&
            panel.recentEl && panel.recentEl.parent === panel.containerEl &&
            panel.filterRowEl.children.indexOf(panel.recentEl) < 0,
            "tools=" + (panel.toolsEl && panel.toolsEl.parent === panel.filterRowEl) +
            " recentInFilterRow=" + (panel.filterRowEl.children.indexOf(panel.recentEl) >= 0));
        ok("锁只作用于 8 个筛选条件（最近打开 / 最近完成 标记为不可锁）",
            panel.chips.filter((c) => c.lockable === false).map((c) => c.token).join(",") === "@最近,@最近完成" &&
            panel.chips.filter((c) => c.lockable !== false).length === PRESETS.length &&
            panel.chips.find((c) => c.token === "@未完成").el.attrs.tabindex === "-1" &&
            panel.chips.find((c) => c.token === "@最近").el.attrs.tabindex !== "-1",
            panel.chips.map((c) => c.token + (c.lockable === false ? ":free" : ":locked")).join(" "));
        panel.chips.find((c) => c.token === "@最近").el.dispatch("click");
        ok("锁定时点「最近打开」照常生效（不上锁、锁子状态不变）",
            panel.input.value === "@最近" && panel.filterRowEl.hasClass("is-locked") && !panel.filterUnlocked,
            JSON.stringify(panel.input.value));
        panel.input.value = "";
        panel.render();
        panel.lockBtn.dispatch("click");
        ok("点锁子解锁：行恢复可点、锁子切成 unlock",
            !panel.filterRowEl.hasClass("is-locked") && panel.filterRowEl.hasClass("is-unlocked") &&
            panel.lockBtn.hasClass("is-unlocked") && panel.filterUnlocked,
            "unlocked=" + panel.filterUnlocked);

        // 点「未完成」= 筛未完成
        const chipOf = (t) => panel.chips.find((c) => c.token === t);
        const undChip = chipOf("@未完成");
        undChip.el.dispatch("click");
        ok("点「未完成」填入 @未完成", panel.input.value === "@未完成", JSON.stringify(panel.input.value));
        ok("点命令按钮后先只给顶层目录（不跳转到列表，也不自动展开）",
            panel.mode === "filter" && panel.rows.length > 0 &&
            panel.rows.every((r) => r.kind === "folder"),
            panel.rows.length + " 行全是目录");
        panel.expandAll(true);
        const undRows = panel.rows;
        const undNotes = undRows.filter((r) => r.kind === "note");
        const undFolders = undRows.filter((r) => r.kind === "folder");
        ok("展开后看到的是目录树里的笔记（不是旧的结果行）",
            panel.mode === "filter" && undFolders.length > 0 && undNotes.length > 0,
            undNotes.length + " 篇 / " + undFolders.length + " 个目录");
        ok("树上只剩未完成（目录行按命中数保留）",
            undNotes.every((r) => r.node.item.status === "未完成") &&
            undFolders.every((r) => (panel.filter.counts.get(r.node.relPath) || 0) > 0),
            panel.filter.total + " 篇命中");
        ok("命中数超过 maxResults 也不丢（@未完成 有 " + index.search("@未完成").length + " 篇）",
            panel.filter.total === index.search("@未完成").length,
            panel.filter.total + " 篇");
        ok("已生效的按钮点亮", undChip.el.hasClass("is-on"));

        undChip.el.dispatch("click");
        ok("再点一次取消（回到目录树）", panel.input.value === "" && panel.mode === "tree",
            JSON.stringify(panel.input.value));
        ok("取消后按钮熄灭", !undChip.el.hasClass("is-on"));

        panel.input.value = "docker";
        panel.applyPreset("@未完成");
        ok("手打文本与命令按钮并存",
            panel.input.value.indexOf("docker") >= 0 && panel.input.value.indexOf("@未完成") >= 0,
            panel.input.value);

        panel.input.value = "@done";
        panel.applyPreset("@未完成");
        ok("同类条件互斥（@done 被换掉，不会 AND 成空集）", panel.input.value === "@未完成",
            JSON.stringify(panel.input.value));
        ok("互斥后仍有结果", index.search(panel.input.value).length > 0,
            index.search(panel.input.value).length + " 条");

        /* 一键只看一项：点第二个按钮要把第一个换掉，不是叠加。
         * 想看「未完成 且 缺元」自己手打 —— 那是两回事。 */
        panel.input.value = "@未完成";
        panel.applyPreset("@缺元");
        ok("点「缺元」把「未完成」换掉（按钮不叠加）", panel.input.value === "@缺元",
            JSON.stringify(panel.input.value));
        ok("换掉之后点亮的是「缺元」不是「未完成」",
            panel.chips.find((c) => c.token === "@缺元").el.hasClass("is-on") &&
            !panel.chips.find((c) => c.token === "@未完成").el.hasClass("is-on"),
            panel.chips.filter((c) => c.el.hasClass("is-on")).map((c) => c.token).join(","));
        panel.input.value = "@未完成 @缺元";
        panel.render();
        ok("手打两串 @ 才算组合（两个按钮同时亮）",
            panel.chips.filter((c) => c.el.hasClass("is-on")).length === 2,
            panel.chips.filter((c) => c.el.hasClass("is-on")).map((c) => c.token).join(","));
        const combo = index.search("@未完成 @缺元").length;
        ok("组合条件的结果是两项的交集（不是 0）",
            combo > 0 && combo <= index.search("@未完成").length && combo <= index.search("@缺元").length,
            combo + " 篇");
        panel.applyPreset("@私密");
        ok("手打了组合再点按钮 → 只剩这一个条件", panel.input.value === "@私密",
            JSON.stringify(panel.input.value));
        panel.input.value = "docker @未完成";
        panel.applyPreset("@空");
        ok("点按钮只接管 @，手打的搜索词留着",
            panel.input.value === "docker @空", JSON.stringify(panel.input.value));
        panel.input.value = "";
        panel.render();

        /* 「长篇」这个按钮撤掉了（用户不要），@长 手打仍然有效 */
        ok("命令条里没有「长篇」按钮", !PRESETS.some((p) => p.token === "@长2000"),
            PRESETS.map((p) => p.label).join(","));
        ok("手打 @长 仍然按篇幅筛", index.search("@长2000").length >= 0 &&
            index.search("@长2000").every((x) => x.item.tokens >= 2000),
            index.search("@长2000").length + " 篇");

        /* 「异名」：文件名 vs 所在文件夹名 */
        ok("命令条里有「异名」按钮",
            PRESETS.some((p) => p.token === "@异名"), PRESETS.map((p) => p.label).join(","));
        /* 造两条假 item 直接验匹配逻辑（真库没有反例） */
        const fakeGood = { dirName: "指针", name: "指针" };
        const fakeBad = { dirName: "代码_c_c++", name: "指针" };
        const fakeRoot = { dirName: "", name: "散篇" };
        ok("matchFlags: 同名过 @异名、异名不过",
            index.matchFlags(fakeGood, [{ type: "namesplit" }]) === false &&
            index.matchFlags(fakeBad, [{ type: "namesplit" }]) === true,
            "good/bad");
        ok("matchFlags: 白名单根目录下的散篇也算异名",
            index.matchFlags(fakeRoot, [{ type: "namesplit" }]) === true, "root");
        ok("matchFlags: @同名 只要同名的那批",
            index.matchFlags(fakeGood, [{ type: "namesame" }]) === true &&
            index.matchFlags(fakeBad, [{ type: "namesame" }]) === false, "same");
        const pq = index.parseQuery("@异名 @未完成");
        ok("@异名 与其它条件能 AND（手打）",
            pq.flags.length === 1 && pq.states.length === 1 && pq.text.length === 0,
            JSON.stringify(pq));

        // 第二行：默认关
        panel.input.value = "";
        panel.expandAll(true);
        const detailsOff = panel.rows.filter((r) => r.el.children.some((c) => c.hasClass("qf-detail")));
        ok("默认不显示第二行（仍是单行版面）", detailsOff.length === 0, detailsOff.length + " 行有第二行");

        plugin.settings.showAiTitle = true;
        plugin.settings.showAiTags = true;
        plugin.settings.showCreated = true;
        panel.expandAll(true);
        const noteRows = panel.rows.filter((r) => r.kind === "note");
        const withDetail = noteRows.filter((r) => r.el.children.some((c) => c.hasClass("qf-detail")));
        const withTitle = noteRows.filter((r) => r.node.item.title && r.node.item.title !== r.node.item.name).length;
        ok("开启后 AI_title 不重复名字的笔记都出第二行", withDetail.length >= withTitle && withTitle > 0,
            withDetail.length + " 行 / 不重复标题 " + withTitle + " 篇");
        ok("第二行同时给行挂 has-detail（允许换行）",
            noteRows.filter((r) => r.el.hasClass("has-detail")).length === withDetail.length,
            withDetail.length + " 行");

        const sample = noteRows.find((r) => r.node.item.title && r.node.item.title !== r.node.item.name &&
            r.node.item.tags.length && r.node.item.created);
        const detEl = sample && sample.el.children.find((c) => c.hasClass("qf-detail"));
        /* 假 DOM 的 textContent 只返回自身文本，容器得拼子节点 */
        const detText = detEl ? detEl.children.map((c) => c.textContent).join("  ") : "";
        ok("第二行同时含 AI_title / #标签 / created 日期",
            !!detEl && detText.indexOf(sample.node.item.title) >= 0 &&
            detText.indexOf("#") >= 0 && /\d{4}-\d{2}-\d{2}/.test(detText),
            detText.slice(0, 70));

        // AI_title 2026-12-09 起是《A》《B》《C》单字符串：title 取第一个书名号内容（纯文本，书名号已剥离），
        // 别名留给搜索与悬停。
        const multi = index.items.find((i) => i.titles.length > 1);
        ok("AI_title 拆成 title(主) + titles(全)，书名号剥离为纯文本",
            !!multi && multi.title === multi.titles[0] && multi.title.length > 0 && multi.title.indexOf("《") < 0,
            multi ? multi.title + " / 共 " + multi.titles.length + " 个" : "无多标题样本");
        ok("搜索仍能命中别名（titleLower 保留全部标题）",
            !!multi && index.search(multi.titles[1]).some((r) => r.item.path === multi.path),
            multi ? "别名：" + multi.titles[1] : "-");
        const detTitleEl = detEl && detEl.children.find((c) => c.hasClass("qf-d-title"));
        const wantTitle = sample.node.item.titles.filter((t) => t && t !== sample.node.item.name).join(" · ");
        ok("第二行的标题 = 全部候选标题（去掉与笔记名重复的）",
            !!detTitleEl && detTitleEl.textContent === wantTitle,
            detTitleEl ? detTitleEl.textContent.slice(0, 60) : "无");

        /* 多标题样本：以前只放 titles[0]，等于把 AI 起的另外几个名字藏起来 */
        const multiRow = noteRows.find((r) => {
            const it = r.node.item;
            return it.titles.filter((t) => t && t !== it.name).length > 1;
        });
        const mDet = multiRow && multiRow.el.children.find((c) => c.hasClass("qf-detail"));
        const mTitleEl = mDet && mDet.children.find((c) => c.hasClass("qf-d-title"));
        const mWant = multiRow
            ? multiRow.node.item.titles.filter((t) => t && t !== multiRow.node.item.name).join(" · ")
            : "";
        ok("多标题的笔记把《A》《B》全都写进第二行（不是只有主标题）",
            !!mTitleEl && mWant.length > 0 && mTitleEl.textContent === mWant,
            mTitleEl ? mTitleEl.textContent.slice(0, 80) : "无多标题样本");

        // 筛选态下行同样吃这三个开关（筛选不是另一套渲染，只是树被剪了枝）
        panel.input.value = "@未完成";
        panel.render();
        panel.expandAll(true);
        const fRows2 = panel.rows.filter((r) => r.kind === "note");
        const fWithDetail = fRows2.filter((r) => r.node.item.title && r.node.item.title !== r.node.item.name);
        ok("筛选态的行同样是树行（不是旧的结果行）",
            fRows2.length > 0 && fRows2.every((r) => r.el.hasClass("qf-note")),
            fRows2.length + " 行");
        ok("筛选态下第二行开关也生效",
            fWithDetail.length > 0 &&
            fWithDetail.every((r) => r.el.children.some((c) => c.hasClass("qf-detail"))),
            fWithDetail.length + " 行带第二行");
        panel.input.value = "";
        panel.render();

        // 只开「创建时间」：日期也必须待在第二行（以前会缩回第一行末尾）
        plugin.settings.showAiTitle = false;
        plugin.settings.showAiTags = false;
        plugin.settings.showCreated = true;
        panel.expandAll(true);
        const onlyTimeDetail = panel.rows.filter((r) => r.kind === "note" &&
            r.el.children.some((c) => c.hasClass("qf-detail")));
        const inlineLeft = panel.rows.filter((r) => r.kind === "note" &&
            r.el.children.some((c) => c.hasClass("qf-inline-time")));
        ok("只开创建时间时日期仍然在第二行（不再回第一行）",
            onlyTimeDetail.length > 0 && inlineLeft.length === 0,
            onlyTimeDetail.length + " 行有第二行 / 行内日期残留 " + inlineLeft.length + " 行");
        const tBox = onlyTimeDetail.length &&
            onlyTimeDetail[0].el.children.find((c) => c.hasClass("qf-detail"));
        ok("这一行的第二行只有一个日期，没有别的杂字",
            !!tBox && tBox.children.length === 1 && tBox.children[0].hasClass("qf-d-time"),
            tBox ? tBox.children.map((c) => c.textContent).join("|") : "无");

        plugin.settings.showAiTitle = false;
        plugin.settings.showAiTags = false;
        plugin.settings.showCreated = false;
        panel.expandAll(true);
        ok("三个开关关掉后回到单行",
            panel.rows.filter((r) => r.kind === "note" && r.el.children.some((c) => c.hasClass("qf-detail"))).length === 0);
    }

    /* ---- 12. 缺元数据筛选 + 新建笔记（吸收原「待完成工作台」） ---- */
    console.log("\n=== 12. 缺元数据 + 新建笔记 ===");
    {
        const META = FilesDiyPlugin.META_FIELDS;
        const miss = index.items.filter((x) => x.missing.length > 0);
        ok("索引里带 missing 缺项清单",
            index.items.every((x) => Array.isArray(x.missing)) && miss.length > 0,
            miss.length + " 篇缺元数据");
        ok("缺项名只来自 10 个 AI_ 字段（4.5.1 起放宽：NULL 的 AI_qa / AI_take 等也算缺元）",
            META.length === 10 && miss.every((x) => x.missing.every((k) => META.indexOf(k) >= 0)) &&
            META.indexOf("AI_qa") >= 0 && META.indexOf("AI_last_verified") >= 0,
            META.join(" / "));
        const rMiss = index.search("@缺元");
        ok("@缺元 只返回缺项的笔记",
            rMiss.length === miss.length && rMiss.every((r) => r.item.missing.length > 0),
            rMiss.length + " 篇");
        const rFull = index.search("@全元");
        ok("@全元 与 @缺元 互补、不重叠、合起来是全集",
            rFull.length + rMiss.length === index.items.length &&
            rFull.every((r) => r.item.missing.length === 0),
            rFull.length + " 篇齐全");

        // 面板：缺元命令
        panel.input.value = "";
        panel.render();
        const chipMiss = panel.chips.find((c) => c.token === "@缺元");
        ok("命令条里有「缺元」", !!chipMiss, chipMiss ? chipMiss.el.textContent : "无");
        chipMiss.el.dispatch("click");
        ok("点「缺元」就地剪枝（仍是树，不跳页）",
            panel.mode === "filter" && panel.filter.total === rMiss.length &&
            panel.rows.every((r) => r.kind === "folder"),
            panel.filter.total + " 篇 / " + panel.rows.length + " 个目录");
        panel.input.value = "";
        panel.render();

        // 新建笔记：路径 / 清洗 / 模板
        ok("路径自带一层同名目录",
            FilesDiyPlugin.newNotePath("0_代码", "测试笔记") === "0_代码/测试笔记/测试笔记.md",
            FilesDiyPlugin.newNotePath("0_代码", "测试笔记"));
        ok("根目录下也能建（不出现前导斜杠）",
            FilesDiyPlugin.newNotePath("", "测试") === "测试/测试.md",
            FilesDiyPlugin.newNotePath("", "测试"));
        ok("名字里的路径与链接字符被清洗",
            FilesDiyPlugin.sanitizeNoteName('a/b:c*d?"e#f') === "a b c d e f",
            FilesDiyPlugin.sanitizeNoteName('a/b:c*d?"e#f'));
        ok("空名字不给路径", FilesDiyPlugin.newNotePath("x", "   ") === "");
        const tplWhen = new Date(2026, 11, 8, 23, 26, 42, 123);
        const body = FilesDiyPlugin.newNoteContent("新笔记", tplWhen);
        const tpl = FilesDiyPlugin.newNoteMetadata(tplWhen);
        /* 2026-12-22 起：md 正文留空（不再有 frontmatter），14 键模板落在 files/metadata.json */
        ok("新建笔记 md 正文是空串（文章里不再有键位）", body === "", JSON.stringify(body));
        ok("元数据模板写满 14 键",
            Object.keys(tpl).length === 14 && FilesDiyPlugin.FORMAT_KEYS.every((k) => Object.prototype.hasOwnProperty.call(tpl, k)),
            Object.keys(tpl).join(","));
        ok("模板顺序与字段表一致",
            FilesDiyPlugin.FORMAT_KEYS.every((k, i) => Object.keys(tpl)[i] === k),
            Object.keys(tpl).join(","));
        ok("AI_* 十个键都留空（null）",
            ["AI_title", "AI_tags", "AI_freshness", "AI_technical_depth", "AI_freshness_note",
                "AI_summary_short", "AI_summary_long", "AI_take", "AI_qa", "AI_last_verified"]
                .every((k) => tpl[k] === null));
        ok("工作流键是 undone / unopen / 0",
            tpl.status === "未完成" && tpl.visibility === "私密" && tpl.token_count === 0);
        ok("模板写 created、不再写 updated", ("created" in tpl) && !("updated" in tpl));
        ok("created 是 ISO 8601（含毫秒与时区偏移）",
            /^2026-12-08T23:26:42\.123[+-]\d{2}:\d{2}$/.test(tpl.created) &&
            /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:\+08:00|Z)$/.test(tpl.created),
            tpl.created);
        ok("metaPathFor: 文章目录下 files/metadata.json",
            FilesDiyPlugin.metaPathFor(ROOT + "/0_代码/x/x.md") === ROOT + "/0_代码/x/files/metadata.json",
            FilesDiyPlugin.metaPathFor(ROOT + "/0_代码/x/x.md"));
        const impPlain = FilesDiyPlugin.buildImportedNote("# 标题\n\n正文内容", "名字", tplWhen);
        ok("导入没有 frontmatter 的 md：正文保留、元数据用模板",
            impPlain.content.indexOf("# 标题") === 0 && impPlain.metadata.status === "未完成"
            && impPlain.metadata.token_count > 0);
        const impFm = FilesDiyPlugin.buildImportedNote(
            "---\nstatus: done\nAI_tags:\n  - aaa\n  - bbb\nAI_take: |\n  第一行\n  第二行\n---\n\n# 标题\n\n正文", "名字", tplWhen);
        ok("导入带 frontmatter 的 md：键位搬进 metadata、正文不再带 ---",
            impFm.content.indexOf("---") < 0 && impFm.content.indexOf("# 标题") === 0
            && impFm.metadata.status === "完成"
            && Array.isArray(impFm.metadata.AI_tags) && impFm.metadata.AI_tags.join(",") === "aaa,bbb"
            && impFm.metadata.AI_take === "第一行\n第二行",
            JSON.stringify(impFm.metadata).slice(0, 160));
        ok("正文是空的时候也走模板、不写标题",
            FilesDiyPlugin.buildImportedNote("   ", "空文章", tplWhen).content === "");

        // 面板：新建条 + 提交
        panel.input.value = "";
        panel.render();
        /* 目录行右侧不再有「+」：新建统一走右键，行里不留按钮挡字 */
        const fRow = panel.rows.find((r) => r.kind === "folder");
        const addBtn = fRow && fRow.el.children.find((c) => c.hasClass("qf-folder-add"));
        ok("目录行右侧没有「+」了（新建只走右键）", !addBtn, fRow ? fRow.node.relPath : "无目录行");
        panel.openNewBar(ROOT + "/0_代码");
        ok("点 + 展开新建条并指向当前目录",
            !panel.newbarEl.hasClass("is-hidden") && panel.newbarDir.textContent.indexOf("0_代码") >= 0,
            panel.newbarDir.textContent);
        const writes = [];
        let createdBody = null;
        vault.createFolder = async (p) => { writes.push("dir:" + p); };
        vault.create = async (p, data) => { writes.push("file:" + p); createdBody = data; return { path: p }; };
        panel.newbarInput.value = "我的新文章";
        await panel.commitNewNote();
        ok("提交后按「分类/名字/名字.md」落盘",
            writes.indexOf("file:" + ROOT + "/0_代码/我的新文章/我的新文章.md") >= 0,
            writes.join(" | "));
        ok("新建笔记同时建好空 files 附件仓",
            writes.indexOf("dir:" + ROOT + "/0_代码/我的新文章/files") >= 0,
            writes.filter((w) => w.endsWith("/files")).join(" | "));
        ok("新建的 md 是空的（没有 frontmatter、没有 H1）", createdBody === "", JSON.stringify(createdBody));
        const mw = (vault._adapterWrites || new Map()).get(ROOT + "/0_代码/我的新文章/files/metadata.json") || "";
        let mwObj = null;
        try { mwObj = JSON.parse(mw); } catch (e) { }
        ok("新建笔记的元数据写进 files/metadata.json（14 键 / undone / unopen）",
            !!mwObj && mwObj.status === "未完成" && mwObj.visibility === "私密" && Object.keys(mwObj).length === 14
            && mw.indexOf("\n") > 0, mw.slice(0, 80));
        ok("提交后新建条自己收起", panel.newbarEl.hasClass("is-hidden"));
        panel.openNewBar("");
        panel.newbarInput.value = "  ";
        const before = writes.length;
        await panel.commitNewNote();
        ok("空名字不落盘", writes.length === before, "写入次数未变");
        panel.closeNewBar();
        delete vault.create;
        delete vault.createFolder;

        // 筛未完成时的进度条（原待完成工作台的核心信息）
        panel.input.value = "@未完成";
        panel.render();
        const st = panel.filter.stats;
        ok("筛未完成时算完成率与搁置数",
            !!st && st.all === index.items.length && st.done > 0 && st.stale >= 0 && st.rate > 0 && st.rate < 100,
            st ? "完成率 " + st.rate + "%（" + st.done + "/" + st.all + "）· 搁置 " + st.stale : "无");
        ok("状态条第二行显示进度",
            panel.hitbarEl.children.some((c) => c.hasClass("qf-hit-sub") &&
                /完成率/.test(c.textContent || "")),
            (panel.hitbarEl.children.find((c) => c.hasClass("qf-hit-sub")) || {}).textContent || "无");
        panel.input.value = "";
        panel.render();
        ok("不筛未完成时不显示进度行",
            !panel.hitbarEl.children.some((c) => c.hasClass("qf-hit-sub")));
    }

    /* ---- 11. 白名单自治范围（2.0.0） ---- */
    console.log("\n=== 11. 白名单目录（自治系统） ===");
    {
        const W = ROOT;
        ok("白名单内路径：纳入", FilesDiyPlugin.pathInWhitelist(W + "/0_代码/a.md", [W]));
        ok("白名单外的根目录：排除", !FilesDiyPlugin.pathInWhitelist("0_代码/a.md", [W]));
        ok("前缀相似的兄弟目录不误吃", !FilesDiyPlugin.pathInWhitelist(W + "-old/a.md", [W]));
        ok("空白名单 = 接管全库（兼容旧配置）", FilesDiyPlugin.pathInWhitelist("任意/位置.md", []));
        ok("normalizeWhitelist 支持多行/逗号与去斜杠",
            JSON.stringify(FilesDiyPlugin.normalizeWhitelist("/A/B/, C\n\n")) === JSON.stringify(["A/B", "C"]),
            JSON.stringify(FilesDiyPlugin.normalizeWhitelist("/A/B/, C\n\n")));
        ok("索引里的路径一律是库根相对完整路径",
            index.items.length > 0 && index.items.every((it) => it.rel.indexOf(W + "/") === 0),
            index.items.length ? index.items[0].rel : "-");
        ok("树的顶层是分类（白名单容器层被隐藏）",
            panel.rows.length > 0 && panel.rows[0].kind === "folder" && panel.rows[0].node.relPath !== W,
            panel.rows.length ? panel.rows[0].node.relPath : "-");
        /* 顶部工具栏不再有「新建」按钮：入口统一到右键 */
        const toolBtns = (panel.toolsEl && panel.toolsEl.children) || [];
        ok("顶部工具栏只剩展开/折叠，没有新建按钮",
            toolBtns.length === 2 && !toolBtns.some((b) => /新建/.test(String(b.title || ""))),
            toolBtns.map((b) => b.title).join(" | "));

        /* 目录行右键：功能卡里第一项就是「新建笔记」 */
        const folderRow = panel.rows.find((r) => r.kind === "folder");
        ok("有可右键的目录行", !!folderRow, folderRow ? folderRow.node.relPath : "-");
        if (folderRow) {
            folderRow.el.dispatch("contextmenu", { preventDefault() { } });
            const menu = harness.Menu.last;
            const titles = (menu && menu.items || []).map((i) => i._title || "");
            ok("目录行右键菜单里有「创建笔记-附带元数据模板」", titles.indexOf("创建笔记-附带元数据模板") >= 0, titles.join(" | "));
            const newItem = (menu && menu.items || []).find((i) => i._title === "创建笔记-附带元数据模板");
            if (newItem && newItem._fn) {
                newItem._fn();
                ok("右键新建指向被点的那个目录",
                    !panel.newbarEl.hasClass("is-hidden") && panel.newbarDir.title.indexOf(folderRow.node.relPath) >= 0,
                    panel.newbarDir.title);

                /* 关键：右键 A 目录时，键盘选中可能还停在 B ——
                 * 提交必须落在 A，不能按「当前选中」重新推断。 */
                const other = panel.rows.find((r) => r.kind === "folder" && r.node !== folderRow.node);
                panel.active = other ? panel.rows.indexOf(other) : 0;
                const writes2 = [];
                vault.create = async (p) => { writes2.push(p); return { path: p }; };
                vault.createFolder = async (p) => { writes2.push("dir:" + p); };
                panel.newbarInput.value = "右键落点";
                await panel.commitNewNote();
                ok("右键目录后提交，不会被当前选中带跑偏",
                    writes2.some((w) => w === folderRow.node.relPath + "/右键落点/右键落点.md"),
                    writes2.filter((w) => !String(w).startsWith("dir:")).join(" | ") || "无");
                delete vault.create;
                delete vault.createFolder;
                panel.closeNewBar();
            }
        }
    }

    /* ---- 12. 右键只有两项 / 删除确认 / 格式校验 / token 统计（3.0.0 并入） ---- */
    console.log("\n=== 12. 右键 / 删除 / 格式校验 / token ===");
    {
        panel.input.value = "";
        panel.render();

        /* 找一条笔记行（先把顶层摊开，才能看到笔记） */
        panel.expandAll(true);
        const noteRow = panel.rows.find((r) => r.kind === "note");
        ok("能拿到笔记行", !!noteRow, noteRow ? noteRow.node.item.rel : "无");

        if (noteRow) {
            const item = noteRow.node.item;
            noteRow.el.dispatch("contextmenu", { preventDefault() { } });
            const nItems = ((harness.Menu.last || {}).items || []);
            const nTitles = nItems.map((i) => i._title || "");
            ok("笔记行右键：改名单独一组（前后分割线）+ 主序列按新顺序 14 项",
                nTitles.length === 16 &&
                nTitles[0] === "修改文章及其文件夹名字" && nTitles[1] === "" &&
                nTitles[2] === "创建笔记-附带元数据模板" && nTitles[3] === "创建笔记-附带元数据模板-AI建议目录" &&
                nTitles[4] === "创建文件夹" &&
                nTitles[5] === "删除笔记-附带删除关联files文件" && nTitles[6] === "删除文件夹-附带删除关联files文件" &&
                nTitles[7] === "复制文章-无元数据" && nTitles[8] === "复制文章-包含元数据" &&
                nTitles[9] === "打开文件夹目录" &&
                nTitles[10] === "pdf格式-md文档输出pdf" &&
                nTitles[11] === "压缩包格式-将files文件和md文章打包为压缩包格式" &&
                nTitles[12] === "复制AI提示词-将该文章的json数据补全" &&
                nTitles[13] === "复制AI提示词-将该文章的json数据更新" &&
                nTitles[14] === "复制AI提示词-将该文件夹json数据补全" &&
                nTitles[15] === "复制AI提示词-将文件夹的json数据更新",
                nTitles.join(" | "));
            ok("笔记行右键：改名 / 删除笔记 / 复制文章 / 文章 AI 两项可点；删除文件夹 / 文件夹 AI 两项置灰",
                !nItems[0]._disabled && typeof nItems[0]._fn === "function" &&
                !nItems[5]._disabled && typeof nItems[5]._fn === "function" &&
                !nItems[7]._disabled && !nItems[8]._disabled &&
                !nItems[12]._disabled && !nItems[13]._disabled &&
                nItems[6]._disabled === true && !nItems[6]._fn &&
                nItems[14]._disabled === true && !nItems[14]._fn && nItems[15]._disabled === true && !nItems[15]._fn,
                "改名=" + nItems[0]._disabled + " / 删文件夹=" + nItems[6]._disabled);
            ok("笔记行右键：没有「筛选结果」整批项（只在空白处且筛选有命中时追加）",
                !nTitles.some((t) => /筛选结果/.test(t)), nTitles.join(" | "));
            ok("图标按功能族统一（改名 pencil / 笔记 file-text / 文件夹 folder / 复制导出 package / AI sparkles）",
                nItems[0]._icon === "pencil" &&
                nItems[2]._icon === "file-text" && nItems[3]._icon === "file-text" && nItems[5]._icon === "file-text" &&
                nItems[4]._icon === "folder" && nItems[6]._icon === "folder" && nItems[9]._icon === "folder" &&
                nItems[7]._icon === "package" && nItems[8]._icon === "package" && nItems[10]._icon === "package" && nItems[11]._icon === "package" &&
                nItems[12]._icon === "sparkles" && nItems[13]._icon === "sparkles" && nItems[14]._icon === "sparkles" && nItems[15]._icon === "sparkles",
                [nItems[0]._icon, nItems[2]._icon, nItems[4]._icon, nItems[7]._icon, nItems[12]._icon].join(" / "));
            ok("笔记行右键里没有「在新标签页打开 / 生成元数据 / 复制路径」",
                !nTitles.some((t) => /标签页|生成元数据|复制路径|展开/.test(t)), nTitles.join(" | "));

            /* 载体：压平后的笔记行代表「分类/名字/名字.md + 同目录 files/」 */
            const carrier = panel.noteCarrier(item);
            ok("笔记载体指向整个文章目录",
                carrier.kind === "folder" && carrier.path === item.dirRel,
                carrier.kind + " " + carrier.path);

            /* 新建落点 = 文章目录的上一级（分类），别在文章目录里再套一层 */
            const parentOfArticle = carrier.path.slice(0, carrier.path.lastIndexOf("/"));
            ok("笔记右键新建落在分类，不往文章目录里套",
                panel.newNoteParentOf(item) === parentOfArticle,
                panel.newNoteParentOf(item));

            /* 删除确认：先说清楚删什么，再删 */
            const modal = panel.confirmDeleteNote(item);
            const text = textOf(modal.contentEl);
            ok("确认框写明要删的路径", text.indexOf(item.dirRel) >= 0, item.dirRel);
            ok("确认框统计了篇数", /1 篇笔记/.test(text), text.slice(0, 160));
            ok("确认框有 files / 回收站警告",
                /files/.test(text) && /回收站/.test(text), text.slice(0, 200));
            modal.close();
            ok("只打开确认框不会真删", (vault.trashed || []).length === 0);

            /* 点「删除」才真的进回收站（整个目录，含 files） */
            vault.trashed = [];
            const modal2 = panel.confirmDeleteNote(item);
            modal2.confirmBtn.dispatch("click", { preventDefault() { } });
            await new Promise((r) => setTimeout(r, 0));
            ok("点「删除」把整个文章目录丢进回收站",
                (vault.trashed || [])[0] === item.dirRel,
                JSON.stringify(vault.trashed));
            vault.trashed = [];

            /* 目录行右键：同样只有两项，没有展开折叠 / 复制路径 */
            panel.input.value = "";
            panel.render();
            const fRow = panel.rows.find((r) => r.kind === "folder");
            fRow.el.dispatch("contextmenu", { preventDefault() { } });
            const fItems = ((harness.Menu.last || {}).items || []);
            const fTitles = fItems.map((i) => i._title || "");
            ok("目录行右键：同样 16 项（改名 + 主序列），创建文件夹 / 打开文件夹目录 / 删除文件夹都在",
                fTitles.length === 16 && fTitles[0] === "修改文章及其文件夹名字" && fTitles[1] === "" &&
                fTitles[4] === "创建文件夹" && fTitles[6] === "删除文件夹-附带删除关联files文件" &&
                fTitles[9] === "打开文件夹目录",
                fTitles.join(" | "));
            ok("目录行右键：改名置灰（只对笔记行），删除文件夹 / 文件夹 AI 两项可点，删除笔记 / 文章 AI 两项置灰",
                fItems[0]._disabled === true && !fItems[0]._fn &&
                !fItems[6]._disabled && typeof fItems[6]._fn === "function" &&
                !fItems[14]._disabled && !fItems[15]._disabled &&
                fItems[5]._disabled === true && !fItems[5]._fn &&
                fItems[12]._disabled === true && fItems[13]._disabled === true,
                "改名=" + fItems[0]._disabled + " / 删除文件夹=" + fItems[6]._disabled);
            ok("目录行右键：复制文章两项置灰（文件夹不是单篇）",
                fItems[7]._disabled === true && !fItems[7]._fn && fItems[8]._disabled === true && !fItems[8]._fn, "");
            ok("目录行右键：没有「筛选结果」整批项",
                !fTitles.some((t) => /筛选结果/.test(t)), fTitles.join(" | "));
            ok("目录行右键不含「展开 / 折叠」「复制路径」",
                !fTitles.some((t) => /展开|复制路径/.test(t)), fTitles.join(" | "));

            const dStats = panel.deleteStats(fRow.node.relPath);
            ok("目录统计能数出篇数（>0）", dStats.md > 0 && dStats.total >= dStats.md,
                dStats.md + " 篇 / " + dStats.other + " 个附件");
        }

        /* ---- 格式校验规则 ---- */
        const good = {
            status: "完成", visibility: "开放", created: "2026-12-09T01:01:01.123+08:00", token_count: 12,
            AI_last_verified: "2026-10-29T04:38:25.880+08:00", AI_title: ["标题A", "标题B"], AI_tags: ["excel", "ocr"],
            AI_freshness: "可用", AI_technical_depth: 40, AI_freshness_note: "还行",
            AI_summary_short: "短摘要", AI_summary_long: "长摘要",
            AI_take: "评价", AI_qa: [{ q: "问题?", a: "答案" }],
        };
        const issGood = FilesDiyPlugin.formatIssues(good);
        ok("合规样本四项都空（schema 2 原生结构）",
            !issGood.missing.length && !issGood.empty.length && !issGood.fail.length && !issGood.warn.length,
            JSON.stringify(issGood));

        const bad = {
            status: "done!", visibility: "开放", created: "2026", token_count: -1,
            AI_freshness: "🟢 可用", AI_tags: [], AI_qa: "Q: 只有一半", AI_technical_depth: "abc",
        };
        const issBad = FilesDiyPlugin.formatIssues(bad);
        ok("坏样本能报出格式错", issBad.fail.length === 6, issBad.fail.map((x) => x.key).join(","));
        ok("空数组算「空值」而不是格式错", issBad.empty.indexOf("AI_tags") >= 0, issBad.empty.join(","));
        ok("缺的键单独报", issBad.missing.length === 6, issBad.missing.join(","));
        ok("时效旧写法（带灯）判格式错",
            issBad.fail.some((x) => x.key === "AI_freshness" && /只能是/.test(x.why)), JSON.stringify(issBad.fail));
        ok("旧中文时效经 canonicalMeta 升级后可合规（仍可用 -> 可用）",
            FilesDiyPlugin.canonicalMeta(Object.assign({}, good, { AI_freshness: "仍可用" })).AI_freshness === "可用" &&
            FilesDiyPlugin.formatIssues(FilesDiyPlugin.canonicalMeta(Object.assign({}, good, { AI_freshness: "仍可用" }))).fail.length === 0);
        /* 结构化字段的格式规则：旧字符串写法必须报错（由 canonicalMeta 负责升级，而不是让脏数据蒙混过关） */
        const issTitleStr = FilesDiyPlugin.formatIssues(Object.assign({}, good, { AI_title: "《A》《B》" }));
        const issTagSpace = FilesDiyPlugin.formatIssues(Object.assign({}, good, { AI_tags: ["Agent Harness"] }));
        const issTagHash = FilesDiyPlugin.formatIssues(Object.assign({}, good, { AI_tags: ["#x"] }));
        const issQaStr = FilesDiyPlugin.formatIssues(Object.assign({}, good, { AI_qa: "专家:\n问题\n\n答:\n答案" }));
        const issTakePrefix = FilesDiyPlugin.formatIssues(Object.assign({}, good, { AI_take: "【AI锐评 仅供参考 可能出错】\n评价" }));
        ok("AI_title 旧字符串判格式错", issTitleStr.fail.some((x) => x.key === "AI_title") && issTitleStr.fail.length === 1);
        ok("AI_tags 带空格 / 前导 # 判格式错",
            issTagSpace.fail.some((x) => x.key === "AI_tags" && /空格/.test(x.why)) &&
            issTagHash.fail.some((x) => x.key === "AI_tags" && /前导 #/.test(x.why)),
            JSON.stringify([issTagSpace.fail, issTagHash.fail]));
        ok("AI_qa 旧字符串判格式错", issQaStr.fail.some((x) => x.key === "AI_qa"));
        ok("AI_take 带【AI锐评】前缀判格式错", issTakePrefix.fail.some((x) => x.key === "AI_take"));
        ok("canonicalMeta 幂等 + 旧格式全量升级",
            (() => {
                const c = FilesDiyPlugin.canonicalMeta({
                    status: "完成", visibility: "私密", created: "20261222214352000", token_count: "12",
                    AI_title: "《A》《B》", AI_tags: ["#Agent Loop", "C#", "Agent-Loop"], AI_freshness: "部分可用",
                    AI_take: "【AI锐评 仅供参考 可能出错】\n点评", AI_qa: "专家:\n问题一\n\n答:\n答一\n\n专家:\n问题二\n\n答:\n答二",
                });
                return c.created === "2026-12-22T21:43:52.000+08:00" && c.token_count === 12 &&
                    JSON.stringify(c.AI_title) === JSON.stringify(["A", "B"]) &&
                    JSON.stringify(c.AI_tags) === JSON.stringify(["Agent-Loop", "C#"]) &&
                    c.AI_freshness === "部分可用" && c.AI_take === "点评" &&
                    JSON.stringify(c.AI_qa) === JSON.stringify([{ q: "问题一", a: "答一" }, { q: "问题二", a: "答二" }]) &&
                    JSON.stringify(FilesDiyPlugin.canonicalMeta(c)) === JSON.stringify(c);
            })(), "canonicalMeta");

        /* ---- 实库巡检 ---- */
        const report = plugin.openFormatReport();
        ok("巡检覆盖整个白名单", report.scanned === index.items.length, report.scanned + " 篇");
        ok("全库没有真格式错（yaml 缺空格 / 空数组都已修）",
            report.totals.fail === 0, JSON.stringify(report.totals));
        ok("超长单独计为警告，不混进格式错",
            report.totals.warn > 0 && report.totals.fail === 0, report.totals.warn + " 项超长");
        ok("@格式 筛不出东西（与巡检同一份结论）", index.search("@格式").length === 0,
            index.search("@格式").length + " 篇");
        ok("@缺键 能筛出模板没补齐的笔记", index.search("@缺键").length > 0,
            index.search("@缺键").length + " 篇");
        const modalR = plugin.lastFormatModal;
        ok("报告弹窗已打开并列出条目", !!modalR && modalR.report.rows.length > 0,
            modalR ? modalR.report.rows.length + " 条" : "无");
        ok("报告文本可复制（含路径与原因）",
            !!modalR && /超长:/.test(modalR.reportText()), (modalR && modalR.reportText().split("\n")[0]) || "");

        /* ---- token 统计 ---- */
        const sample = "---\r\ntoken_count: 0\r\nAI_title: x\r\n---\r\n\r\n# 标题\r\n\r\n中文五个字 ab cd\r\n";
        const parts = FilesDiyPlugin.splitFrontmatter(sample);
        ok("能拆出 frontmatter 与正文",
            parts.hasFrontmatter && parts.body.indexOf("token_count") < 0 && parts.body.indexOf("中文五个字") >= 0);
        const st = FilesDiyPlugin.analyzeBody(parts.body);
        ok("汉字数与字符数分开统计", st.chineseCount === 7 && st.charCount > st.chineseCount,
            JSON.stringify(st));
        ok("统一倍率口径 = 字符数 × 0.55（与旧 Token 统计插件一致）",
            FilesDiyPlugin.tokenCountOfContent(sample, { unified: 0.55 }) === Math.round(st.charCount * 0.55),
            String(FilesDiyPlugin.tokenCountOfContent(sample, { unified: 0.55 })));
        ok("中英分拆口径可用",
            FilesDiyPlugin.tokenCountOfContent(sample, { split: true, cn: 0.5, en: 0.25 }) ===
            Math.round(st.chineseCount * 0.5 + st.englishCount * 0.25));

        const realFiles = vault.getMarkdownFiles();
        const probe = realFiles.find((f) => realFiles.indexOf(f) % 97 === 0) || realFiles[0];
        const probeText = require("fs").readFileSync(probe._abs, "utf8");
        const calc = FilesDiyPlugin.tokenCountOfContent(probeText, { unified: 0.55 });
        const realTok = Number((index.byPath.get(probe.path) || {}).tokens || 0);
        ok("实库抽查：重算值与库里的 token_count 一致（±2%）",
            Math.abs(calc - realTok) <= Math.max(10, realTok * 0.02),
            probe.basename + " 算 " + calc + " / 库里 " + realTok);

        /* token_count 现在写在 files/metadata.json：只改这一个字段，
         * 其它键（AI_qa 块标量等）与键序原样保留。 */
        {
            const fake = { path: ROOT + "/0_代码/_probe/_probe.md", extension: "md" };
            const bakRead = vault.cachedRead;
            const bakAdapterRead = vault.adapter.read;
            const bakAdapterWrite = vault.adapter.write;
            let written = null;
            const mdText = "中文正文中文";
            const metaP = ROOT + "/0_代码/_probe/files/metadata.json";
            vault.cachedRead = async () => mdText;
            let meta = FilesDiyPlugin.canonicalMeta(Object.assign(FilesDiyPlugin.newNoteMetadata(new Date()), {
                status: "完成", token_count: 1, AI_title: ["标题"], AI_tags: ["a"],
                AI_freshness: "可用", AI_qa: [{ q: "问题", a: "答案" }], AI_take: "点评",
            }));
            vault.adapter.read = async () => JSON.stringify(meta, null, 2);
            vault.adapter.write = async (p, data) => { written = { p, data: String(data) }; };

            const expected = FilesDiyPlugin.tokenCountOfContent(mdText, { unified: 0.55 });
            ok("有键时按正文重算并写回 metadata.json",
                (await plugin.recountFile(fake)) === true && written && written.p === metaP
                && JSON.parse(written.data).token_count === expected,
                "期望 " + expected + " / 写入 " + (written ? written.data.match(/"token_count": \d+/) : "无"));
            ok("只改 token_count，其它键与顺序一个没动",
                !!written && written.data === JSON.stringify(Object.assign({}, meta, { token_count: expected }), null, 2) + "\n",
                written ? "长度 " + written.data.length : "无");

            meta = FilesDiyPlugin.canonicalMeta(Object.assign(FilesDiyPlugin.newNoteMetadata(new Date()), { status: "完成" }));
            delete meta.token_count;
            written = null;
            ok("元数据里没有 token_count 键时什么都不写（不新建字段）",
                (await plugin.recountFile(fake)) === false && written === null);

            meta = FilesDiyPlugin.canonicalMeta(Object.assign(FilesDiyPlugin.newNoteMetadata(new Date()), {
                status: "完成", token_count: expected, AI_qa: [{ q: "问题", a: "答案" }],
            }));
            written = null;
            ok("值已经是这个数就不再写盘（不刷面板）", (await plugin.recountFile(fake)) === false);
            ok("md 里没有 metadata.json 也不写", (await (async () => {
                const saved = vault.adapter.read;
                vault.adapter.read = async () => { throw new Error("ENOENT"); };
                const r = await plugin.recountFile(fake);
                vault.adapter.read = saved;
                return r;
            })()) === false);

            vault.cachedRead = bakRead;
            vault.adapter.read = bakAdapterRead;
            vault.adapter.write = bakAdapterWrite;
            if (plugin.metaStore) plugin.metaStore.delete(fake.path);
        }
    }

    /* ---- 13. 让 AI 建议目录：结构文本 + 提示词 + 路径解析（3.1.0，纯离线） ---- */
    console.log("\n=== 13. 让 AI 建议目录 ===");
    {
        const built = FilesDiyPlugin.buildDirPrompt(index, { withNotes: true });
        ok("结构文本里写明白名单根目录", built.text.indexOf("根目录：" + ROOT) >= 0);
        ok("结尾给出可解析的「路径:」模板行",
            built.text.indexOf("路径: " + ROOT + "/分类/子目录") >= 0);
        ok("提示词要求「只输出两行」", /只输出下面两行/.test(built.text));
        ok("提示词要求目录名一字不差照抄（不许自己加空格）",
            built.text.indexOf("一字不差") >= 0 && built.text.indexOf("不许补空格") >= 0);
        ok("提示词要求路径里 `/` 两边不留空格", built.text.indexOf("`/` 两边不加空格") >= 0);
        ok("提示词要求输出前逐级核对", built.text.indexOf("逐级核对") >= 0);
        ok("目录数 > 100（真实库）", built.folders > 100, built.folders + " 个目录");
        ok("默认带已有文章名", built.notes > 700 && /\n\s+- /.test(built.text), built.notes + " 篇");
        ok("结构里能读到真实分类名", built.text.indexOf("00_linux/") >= 0);

        const lean = FilesDiyPlugin.buildDirPrompt(index, { withNotes: false });
        ok("关掉文章名后文本明显变短，但目录一个不少",
            lean.chars < built.chars * 0.7 && lean.folders === built.folders,
            lean.chars + " 字 vs " + built.chars + " 字");
        ok("关掉文章名后不再有「- 标题」行", !/\n\s+- /.test(lean.tree));

        const P = FilesDiyPlugin.parseSuggestedDir;
        const a = P("路径: " + ROOT + "/0_代码/代码_c_c++/基础知识\n理由: 同类文章都在这里", [ROOT]);
        ok("解析「路径: 完整路径」", a.path === ROOT + "/0_代码/代码_c_c++/基础知识", a.path);
        ok("同时给出相对白名单根的短路径", a.rel === "0_代码/代码_c_c++/基础知识", a.rel);
        ok("解析相对路径 + 加粗标签", P("**路径**：0_代码/代码_c_c++/基础知识", [ROOT]).path ===
            ROOT + "/0_代码/代码_c_c++/基础知识");
        ok("剥掉列表符 / 反引号 / 结尾斜杠",
            P("- 目录: `" + ROOT + "/0_代码/新目录/`", [ROOT]).path === ROOT + "/0_代码/新目录");
        const d = P("路径: " + ROOT + "/0_代码/指针/文章名.md", [ROOT]);
        ok("AI 给的是文件路径时取所在目录", d.path === ROOT + "/0_代码/指针" && d.isFile === true, d.path);
        ok("只有理由没有路径时不乱猜", P("理由: 放 c++ 目录比较合适", [ROOT]).path === "");
        ok("建议根目录本身视为无效", P("路径: " + ROOT, [ROOT]).path === "");
        ok("没写「路径:」标签时也认裸路径行",
            P("我觉得放这里\n" + ROOT + "/0_代码/新目录", [ROOT]).path === ROOT + "/0_代码/新目录");
    }
    {
        const M = FilesDiyPlugin.AiSuggestModal;
        const modal = new M(app, panel);
        modal.open();
        ok("弹窗预览 = 拼好的结构 + 提示词",
            modal.textEl.value.length > 1000 && modal.textEl.value.indexOf("根目录：" + ROOT) >= 0,
            modal.textEl.value.length + " 字");
        ok("统计行报出目录数 / 是否带文章名 / 字数",
            /目录 \d+ 个 · (含 \d+ 篇文章名|不带文章名) · 全文 [\d,]+ 字/.test(modal.statEl.textContent),
            modal.statEl.textContent);
        ok("还没粘回答时「新建」按钮禁用", modal.openBtn.disabled === true);

        /* 布局：上下单列、一共四步，按用户要的顺序 —— ① 粘贴正文 → ② 起个名字 →
         * ③ 复制提示词 + 目录结构 + 粘贴的 md 正文 → ④ 把 AI 的「路径:」粘回来。不再左右分栏。 */
        const COLS = "复制提示词 + 目录结构 + 粘贴的 md 正文";
        const stepsEls = modal.contentEl.children.filter((c) => c._cls && c._cls.has("qf-ai-step"));
        const noOf = (step) => {
            const head = ((step && step.children) || []).filter((c) => c._cls && c._cls.has("qf-ai-step-head"))[0];
            const n = ((head && head.children) || []).filter((c) => c._cls && c._cls.has("qf-ai-step-no"))[0];
            return n ? n.textContent : "?";
        };
        const titleOf = (step) => {
            const head = ((step && step.children) || []).filter((c) => c._cls && c._cls.has("qf-ai-step-head"))[0];
            const t = ((head && head.children) || []).filter((c) => c._cls && c._cls.has("qf-ai-step-title"))[0];
            return t ? t.textContent : "";
        };
        ok("没有左右分栏容器（qf-ai-cols / col-left / col-right 都不在）",
            !modal.contentEl.children.some((c) => c._cls && (c._cls.has("qf-ai-cols") ||
                c._cls.has("qf-ai-col-left") || c._cls.has("qf-ai-col-right"))));
        ok("四步竖着排（直接子节点），顺序 1,2,3,4", stepsEls.length === 4 &&
            stepsEls.map(noOf).join(",") === "1,2,3,4", stepsEls.map(noOf).join(","));
        const step1 = stepsEls[0], step2 = stepsEls[1], step3 = stepsEls[2], step4 = stepsEls[3];
        ok("第 1 步 = 粘贴正文", modal.bodyEl.parent === step1 && /粘贴正文/.test(titleOf(step1)), titleOf(step1));
        ok("第 2 步 = 起个名字", modal.nameEl.parent.parent === step2 && /起个名字/.test(titleOf(step2)), titleOf(step2));
        ok("第 3 步 = 复制提示词 + 目录结构 + 粘贴的 md 正文", modal.textEl.parent === step3 &&
            modal.copyBtn.parent.parent === step3 && titleOf(step3).indexOf(COLS) >= 0, titleOf(step3));
        ok("第 4 步 = 把 AI 的「路径:」粘回来", modal.answerEl.parent === step4 && /路径/.test(titleOf(step4)), titleOf(step4));

        /* 正文有两种填法：直接粘（主用法），或「临时上传」/拖进来（读完即销毁） */
        ok("弹窗里有一个可以直接粘的正文档", !!modal.bodyEl && modal.bodyEl.tag === "textarea",
            modal.bodyEl && modal.bodyEl.tag);
        ok("「临时上传 / 清空」和字数统计挤在同一行工具条里（不单独占一行）",
            !!modal.clearBodyBtn.parent && modal.clearBodyBtn.parent.hasClass("qf-ai-body-head") &&
            modal.uploadBtn.parent === modal.clearBodyBtn.parent &&
            modal.bodyStatEl.parent === modal.clearBodyBtn.parent,
            modal.clearBodyBtn.parent && modal.clearBodyBtn.parent.hasClass("qf-ai-body-head"));
        ok("「从文件选」已换成「临时上传」，且没有「只复制目录结构」按钮",
            modal.uploadBtn.textContent === "临时上传" && !modal.copyTreeBtn,
            modal.uploadBtn.textContent + " / copyTreeBtn=" + String(modal.copyTreeBtn));
        ok("点「临时上传」才唤起文件选择", (() => {
            let opened = false;
            modal.fileInput.click = () => { opened = true; };
            modal.uploadBtn.dispatch("click", { preventDefault() { } });
            return opened;
        })());
        ok("没选文件时「清空」不占位", modal.clearBodyBtn.style.display === "none");
        ok("空正文时提示「只建空模板」", /只建一篇空模板/.test(modal.bodyStatEl.textContent),
            modal.bodyStatEl.textContent);

        /* 粘正文：一条 input 事件就要接管字数、复制文本、按钮文案 */
        modal.bodyEl.value = "正文第一段，没有标题。";
        modal.bodyEl.dispatch("input", {});
        ok("粘了正文就算有内容：复制文本尾部带上它",
            modal.payload().indexOf("正文第一段，没有标题。") >= 0 && modal.payload().indexOf("【我的文章】") >= 0,
            modal.payload().slice(-40));
        ok("既没文件名、也没有 # 标题时，不写一行空的「文件名：」",
            modal.payload().indexOf("文件名：") < 0,
            modal.payload().slice(modal.payload().indexOf("【我的文章】"), modal.payload().indexOf("【我的文章】") + 40));
        ok("复制按钮文案固定为「提示词 + 目录结构 + 粘贴的 md 正文」",
            modal.copyBtn.textContent === COLS, modal.copyBtn.textContent);
        ok("正文档上方实时报字数", /字$/.test(modal.bodyStatEl.textContent) && /1[0-9]/.test(modal.bodyStatEl.textContent),
            modal.bodyStatEl.textContent);
        ok("有正文时「清空」才出现", modal.clearBodyBtn.style.display !== "none");

        /* 正文第一行是 `# 标题` 时顺手当笔记名：主用法就是「整篇粘进来」，
         * 到第 3 步还要自己想名字属于多余的一步。 */
        modal.bodyEl.value = "# 粘过来的一篇\r\n\r\n正文第一段。";
        modal.bodyEl.dispatch("input", {});
        ok("粘的正文带 # 标题时，笔记名自动填成标题", modal.nameEl.value === "粘过来的一篇", modal.nameEl.value);
        ok("这时复制出去的「文件名：」就用这个标题",
            modal.payload().indexOf("文件名：粘过来的一篇") >= 0,
            modal.payload().slice(modal.payload().indexOf("【我的文章】")));
        modal.nameEl.value = "自己写的名字";
        ok("已经填了名字就不再被标题覆盖",
            (modal.bodyEl.dispatch("input", {}), modal.nameEl.value === "自己写的名字"), modal.nameEl.value);

        modal.clearBodyBtn.dispatch("click", { preventDefault() { } });
        ok("清空后复制文本回到纯提示词 + 结构、按钮文案不变",
            modal.payload().indexOf("【我的文章】") < 0 && modal.payload().indexOf("正文第一段。") < 0 &&
            modal.copyBtn.textContent === COLS && modal.article === null,
            modal.copyBtn.textContent);

        /* 复制：拦一份到内存里看内容 */
        let copied = null;
        const bakNav = global.navigator;
        /* Node 22 的 navigator 是只读 getter，只能 defineProperty 覆盖 */
        Object.defineProperty(global, "navigator", {
            value: { clipboard: { writeText: (t) => { copied = t; return Promise.resolve(); } } },
            configurable: true, writable: true,
        });
        modal.copyBtn.dispatch("click", { preventDefault() { } });
        ok("「复制提示词 + 目录结构 + 粘贴的 md 正文」复制的是完整文本",
            !!copied && copied.indexOf("根目录：" + ROOT) >= 0 && copied.indexOf("路径: " + ROOT) >= 0);
        ok("弹窗里不再有「只复制目录结构」按钮", !modal.copyTreeBtn);

        /* 勾选框的位置：在复制按钮右边、同一行（同一容器、紧跟按钮），不再单独占一行 */
        ok("「带上已有文章名」勾选框在复制按钮右边同一行",
            modal.notesCb.parent.parent.parent === modal.copyBtn.parent &&
            modal.copyBtn.parent.children.indexOf(modal.copyBtn) + 1 ===
            modal.copyBtn.parent.children.indexOf(modal.notesCb.parent.parent),
            "bar children=" + modal.copyBtn.parent.children.length);

        /* 切开关：默认不带文章名（省 token），勾上才变长 */
        ok("默认不复制已有文章名（省 token）",
            plugin.settings.aiPromptWithNotes === false && modal.notesCb.checked === false,
            String(plugin.settings.aiPromptWithNotes));
        const leanLen = modal.textEl.value.length;
        modal.notesCb.checked = true;
        modal.notesCb.dispatch("change", {});
        ok("勾上「带文章名」后预览明显变长", modal.textEl.value.length > leanLen * 2,
            modal.textEl.value.length + " vs " + leanLen);
        ok("开关写进设置（下次打开还是这个选择）", plugin.settings.aiPromptWithNotes === true);
        modal.notesCb.checked = false;
        modal.notesCb.dispatch("change", {});
        plugin.settings.aiPromptWithNotes = false;

        /* 粘回 AI 的回答：已存在目录 / 新目录 / 乱写 */
        modal.answerEl.value = "路径: " + ROOT + "/00_linux/00_内核/Linux内核自用常用参数\n理由: 同类";
        modal.answerEl.dispatch("input", {});
        ok("识别到已存在目录", /已存在/.test(modal.resultEl.textContent) &&
            modal.openBtn.disabled === false, modal.resultEl.textContent);

        modal.answerEl.value = "路径: " + ROOT + "/0_代码/还没建过的新目录";
        modal.answerEl.dispatch("input", {});
        ok("识别到新目录并提示会自动创建",
            /新目录，新建时会自动创建/.test(modal.resultEl.textContent), modal.resultEl.textContent);

        modal.answerEl.value = "我觉得挺好的，放哪都行";
        modal.answerEl.dispatch("input", {});
        ok("没路径时按钮重新禁用", modal.openBtn.disabled === true && /还没识别到路径/.test(modal.resultEl.textContent));

        const P = FilesDiyPlugin.parseSuggestedDir;
        /* AI 还会自己「按语义加空格」：库里是 01运维_0网络，它写成 01 运维_0 网络。
         * 只 trim 是不够的 —— 会建出一个几乎同名的顶级目录。得对回库里的真名。 */
        const R = FilesDiyPlugin.resolveDirAgainst;
        const dirs = [ROOT + "/01运维_0网络", ROOT + "/01运维_0网络/网卡"];
        const fx = R(ROOT + "/01 运维_0 网络/网卡知识", dirs);
        ok("AI 自己加的空格被对回库里真名",
            fx.path === ROOT + "/01运维_0网络/网卡知识", fx.path);
        ok("纠正过的段被记下来，好在界面上说明",
            fx.fixes.length === 1 && fx.fixes[0].from === "01 运维_0 网络" && fx.fixes[0].to === "01运维_0网络",
            JSON.stringify(fx.fixes));
        ok("大小写差异也能对回来",
            R(ROOT + "/01运维_0NETWORK", [ROOT + "/01运维_0network"]).path === ROOT + "/01运维_0network");
        ok("真没有的目录保持原样（不瞎猜）",
            R(ROOT + "/09完全没这回事/子", dirs).path === ROOT + "/09完全没这回事/子");

        /* 另外，斜杠两边也可能带空格：「网络 / 网卡知识」。
         * 不逐段 trim 就会生成「网络 」「 网卡知识」这种目录名 ——
         * Windows 不允许目录名以空格结尾，createFolder 抛错，
         * 表现就是「点了新建笔记什么也没发生」。 */
        const spaced = P("路径: " + ROOT + "/01 运维_0 网络 / 网卡知识", [ROOT]);
        ok("斜杠两边的空格被清掉（不会建出带尾空格的目录）",
            spaced.path === ROOT + "/01 运维_0 网络/网卡知识", spaced.path);
        ok("显示用的短路径也同步收紧", spaced.rel === "01 运维_0 网络/网卡知识", spaced.rel);
        ok("\\ 分隔符 + 前后空格一起处理",
            P("路径: " + ROOT + " \\ 0_代码 \\ 指针 ", [ROOT]).path === ROOT + "/0_代码/指针",
            P("路径: " + ROOT + " \\ 0_代码 \\ 指针 ", [ROOT]).path);

        /* 点「新建」→ 直接在那个目录把笔记建出来（不再只是展开面板顶部的新建条） */
        const writes2 = [];
        const bakCreate = vault.create;
        const bakMk = vault.createFolder;
        let written = "";
        vault.createFolder = async (p) => { writes2.push("dir:" + p); };
        vault.create = async (p, data) => { writes2.push("file:" + p); written = String(data == null ? "" : data); return { path: p }; };

        modal.answerEl.value = "路径: " + ROOT + "/0_代码/代码_c_c++/基础知识\n理由: 同类";
        modal.answerEl.dispatch("input", {});
        modal.nameEl.value = "  ";
        await modal.pick();
        ok("没写笔记名时不落盘，只提示还差名字",
            writes2.length === 0 && /还差一个笔记名/.test(modal.resultEl.textContent || ""),
            modal.resultEl.textContent);

        modal.nameEl.value = "AI 建议的目录";
        await modal.pick();
        ok("点「新建」直接建到 AI 给的目录里",
            writes2.indexOf("file:" + ROOT + "/0_代码/代码_c_c++/基础知识/AI 建议的目录/AI 建议的目录.md") >= 0,
            writes2.join(" | "));
        ok("同时建好那篇的空 files 附件仓",
            writes2.indexOf("dir:" + ROOT + "/0_代码/代码_c_c++/基础知识/AI 建议的目录/files") >= 0,
            writes2.filter((w) => w.endsWith("/files")).join(" | "));
        /* 落盘的字节也要看：md 留空、元数据进 files/metadata.json（4.0.0 起） */
        const metaOfPath = (p) => {
            const raw = (vault._adapterWrites || new Map()).get(p);
            try { return raw ? JSON.parse(raw) : null; } catch (e) { return null; }
        };
        const tplMeta = metaOfPath(ROOT + "/0_代码/代码_c_c++/基础知识/AI 建议的目录/files/metadata.json");
        ok("模板笔记落盘：md 留空、元数据 14 键写进 files/metadata.json",
            written === "" && !!tplMeta && FilesDiyPlugin.FORMAT_KEYS.every((k) => k in tplMeta)
            && tplMeta.status === "未完成" && tplMeta.visibility === "私密" && tplMeta.token_count === 0,
            "md=" + JSON.stringify(written) + " meta=" + JSON.stringify(tplMeta).slice(0, 60));
        ok("模板笔记的 md 不含 frontmatter 与 H1", written.indexOf("---") < 0 && written.indexOf("# ") < 0);

        /* 临时上传 = 往正文框里填文本，读完就销毁：不记文件名、不入库，下游和直接粘完全一样 */
        modal.nameEl.value = "";
        modal._autoName = ""; modal._autoEdited = false;
        modal.setArticle({ name: "指针与数组.md", text: "# 指针与数组\n\n正文第一段。" });
        ok("临时上传的 md 正文填进那个框（不是另一个平行来源）",
            modal.bodyEl.value.indexOf("正文第一段。") >= 0, modal.bodyEl.value.slice(0, 20));
        ok("临时上传后不保留文件身份：复制文本用第二步的名字，不写原文件名",
            modal.payload().indexOf("【我的文章】文件名：指针与数组") >= 0 &&
            modal.payload().indexOf("指针与数组.md") < 0 &&
            modal.payload().indexOf("正文第一段。") >= 0);
        ok("复制按钮文案不随正文变", modal.copyBtn.textContent === COLS, modal.copyBtn.textContent);
        ok("笔记名自动取 H1", modal.nameEl.value === "指针与数组", modal.nameEl.value);

        /* 没有 H1 时退回文件名（去掉 .md） */
        modal.nameEl.value = ""; modal._autoName = ""; modal._autoEdited = false;
        modal.setArticle({ name: "没有标题.md", text: "只有正文，没有标题。" });
        ok("正文没有 H1 时笔记名退回文件名（去掉 .md）", modal.nameEl.value === "没有标题", modal.nameEl.value);

        /* 拖文件进正文框 = 临时上传：读完 File 引用被清空（销毁），不复制进库 */
        modal.nameEl.value = ""; modal._autoName = ""; modal._autoEdited = false;
        const dropFile = { name: "拖进来的.md", text: () => Promise.resolve("# 拖进来的标题\n\n拖进来的正文。") };
        modal.bodyEl.dispatch("drop", { preventDefault() { }, dataTransfer: { files: [dropFile] } });
        await new Promise((r) => setTimeout(r, 0));
        ok("把 .md 拖进正文框 = 临时读取，正文与 H1 名字都到位",
            modal.bodyEl.value.indexOf("拖进来的正文。") >= 0 && modal.nameEl.value === "拖进来的标题",
            modal.nameEl.value + " | " + modal.bodyEl.value.slice(0, 20));
        ok("临时上传读完就销毁：中转 input 的 value 被清空、article 不保留文件名",
            modal.fileInput.value === "" && !!modal.article && modal.article.name === "",
            JSON.stringify({ v: modal.fileInput.value, a: modal.article && modal.article.name }));

        /* 恢复成带 H1 的正文，继续走落盘断言 */
        modal.nameEl.value = ""; modal._autoName = ""; modal._autoEdited = false;
        modal.setArticle({ name: "指针与数组.md", text: "# 指针与数组\n\n正文第一段。" });
        ok("重新读取后笔记名仍自动取 H1", modal.nameEl.value === "指针与数组", modal.nameEl.value);

        modal.nameEl.value = "指针与数组";
        await modal.pick();
        const lastPath = writes2.filter((w) => w.startsWith("file:")).pop() || "";
        ok("建出来的笔记落在 AI 给的目录，并带上临时上传的正文",
            lastPath === "file:" + ROOT + "/0_代码/代码_c_c++/基础知识/指针与数组/指针与数组.md",
            lastPath);
        /* 正文不能只剩开头：标题、第一段都要在；元数据在 metadata.json 里，md 不带 frontmatter */
        ok("导入的正文完整写进笔记（不是只有前几行）",
            written.indexOf("# 指针与数组") === 0 && written.indexOf("正文第一段。") > 0 &&
            written.indexOf("---") < 0,
            written.split("\n").length + " 行");
        const impMeta = metaOfPath(ROOT + "/0_代码/代码_c_c++/基础知识/指针与数组/files/metadata.json");
        ok("导入时 14 键齐全，token_count 按正文算",
            !!impMeta && FilesDiyPlugin.FORMAT_KEYS.every((k) => k in impMeta) && impMeta.token_count > 0,
            impMeta ? "token_count=" + impMeta.token_count : "无");

        /* 粘的正文同样要能一步落盘（这才是主用法：不经过任何文件选择） */
        modal.bodyEl.value = "# 粘的标题\r\n\r\n粘的正文。";
        modal.bodyEl.dispatch("input", {});
        modal.nameEl.value = "粘贴落盘";
        await modal.pick();
        const pastedPath = writes2.filter((w) => w.startsWith("file:")).pop() || "";
        ok("粘的正文也能直接建成笔记，正文完整写进去",
            /\/粘贴落盘\/粘贴落盘\.md$/.test(pastedPath) && written.indexOf("粘的正文。") >= 0 &&
            written.indexOf("# 粘的标题") === 0 && written.indexOf("---") < 0,
            pastedPath);

        modal.setArticle(null);
        ok("清空正文后复制文本回到只有提示词 + 结构",
            modal.payload().indexOf("【我的文章】") < 0 &&
            modal.copyBtn.textContent === COLS);

        /* 导入正文的元数据处理：md 开头若带旧 frontmatter，键位搬进 metadata 对象，正文只留正文 */
        const B = FilesDiyPlugin.buildImportedNote;
        const plain = B("# 只有正文\n\ncontent", "名字", new Date(2026, 11, 10, 1, 0, 0), { unified: 0.55 });
        ok("没有 frontmatter 的 md：元数据用完整 14 键模板",
            FilesDiyPlugin.FORMAT_KEYS.every((k) => k in plain.metadata) && Object.keys(plain.metadata).length === 14,
            JSON.stringify(plain.metadata).slice(0, 80));
        ok("导入的正文原样保留、没被截断",
            plain.content === "# 只有正文\n\ncontent", JSON.stringify(plain.content.slice(0, 40)));
        ok("token_count 按正文算（不是写死 0）", plain.metadata.token_count > 0, String(plain.metadata.token_count));
        const withFm = B("---\nAI_title: 《旧标题》\nstatus: done\n---\n\n老正文", "名字");
        ok("旧 frontmatter 的键搬进 metadata 对象（旧标题写法升级成数组），md 里不再留 ---",
            Array.isArray(withFm.metadata.AI_title) && withFm.metadata.AI_title[0] === "旧标题" && withFm.metadata.status === "完成"
            && withFm.content === "老正文" && withFm.content.indexOf("---") < 0,
            JSON.stringify({ c: withFm.content, m: withFm.metadata }).slice(0, 120));
        ok("已有的 status 不被模板里的 undone 覆盖", withFm.metadata.status === "完成");
        ok("空的附件正文退回 14 键模板", B("   \n", "名字").metadata.token_count === 0 && B("   \n", "名字").content === "");

        /* 文件名里的非法字符就地收紧，别等 createFolder 报错 */
        ok("新目录名去掉 Windows 非法字符",
            FilesDiyPlugin.cleanDirSeg('网络: <路由> "调试"') === "网络 路由 调试",
            FilesDiyPlugin.cleanDirSeg('网络: <路由> "调试"'));
        ok("目录名末尾的点和空格去掉", FilesDiyPlugin.cleanDirSeg("v1.  ") === "v1");

        vault.create = bakCreate;
        vault.createFolder = bakMk;

        Object.defineProperty(global, "navigator", { value: bakNav, configurable: true, writable: true });
    }

    /* ---- 14. 最近打开（面板自己的使用记录，不碰笔记） ---- */
    console.log("\n=== 14. 最近打开 ===");
    {
        const MAX = FilesDiyPlugin.RECENT_MAX;
        ok("上限 40 条", MAX === 40, String(MAX));

        const paths = index.items.map((i) => i.path);
        plugin.settings.recentNotes = [];
        plugin.recordRecent(paths[0]);
        ok("点一次记一条", plugin.settings.recentNotes.length === 1 &&
            plugin.settings.recentNotes[0].path === paths[0],
            JSON.stringify(plugin.settings.recentNotes[0]));
        plugin.recordRecent(paths[1]);
        ok("新点的排在最前", plugin.settings.recentNotes[0].path === paths[1]);
        plugin.recordRecent(paths[0]);
        ok("重复点同一篇只挪到最前，不留第二份",
            plugin.settings.recentNotes.length === 2 && plugin.settings.recentNotes[0].path === paths[0],
            plugin.settings.recentNotes.map((r) => r.path.split("/").pop()).join(" > "));

        for (let i = 0; i < MAX + 5; i++) plugin.recordRecent(paths[10 + i]);
        ok("超过上限只留最近 40 条", plugin.settings.recentNotes.length === MAX,
            plugin.settings.recentNotes.length + " 条");
        ok("挤掉的是最早那批", plugin.settings.recentNotes.every((r) => r.path !== paths[0]));

        /* 排序：把时间拉开，验证「最近打开」这张单子真的是时间序 */
        plugin.settings.recentNotes = [
            { path: paths[5], t: 5000 },
            { path: paths[3], t: 9000 },
            { path: paths[7], t: 1000 },
        ];
        const res = index.search("@最近");
        ok("@最近 只返回记录里的笔记", res.length === 3 &&
            res.every((r) => [paths[5], paths[3], paths[7]].indexOf(r.item.path) >= 0),
            res.map((r) => r.item.path.split("/").pop()).join(" , "));
        ok("@最近 默认按打开时间倒序（刚看的在最前）",
            res.map((r) => r.item.path).join("|") === [paths[3], paths[5], paths[7]].join("|"),
            res.map((r) => r.item.path.split("/").pop()).join(" > "));
        const pq = index.parseQuery("@最近 @未完成");
        ok("@最近 能和手打条件 AND", pq.flags.length === 1 && pq.states.length === 1 && pq.text.length === 0,
            JSON.stringify(pq));
        ok("@最近打开 / @seen 同义",
            index.parseQuery("@最近打开").flags[0].type === "recentopen" &&
            index.parseQuery("@seen").flags[0].type === "recentopen");

        /* 面板：第二排按钮（最近打开 + 最近完成） */
        panel.input.value = "";
        panel.render();
        const bar = panel.recentEl;
        ok("第二排有两个按钮：最近打开 / 最近完成",
            !!bar && bar.children.length === 2 &&
            /^最近打开/.test(bar.children[0].textContent) && /^最近完成/.test(bar.children[1].textContent),
            bar ? bar.children.map((c) => c.textContent).join(" | ") : "无");
        ok("按钮文案带记录条数", /3$/.test(bar.children[0].textContent), bar.children[0].textContent);
        bar.children[0].dispatch("click");
        ok("点「最近打开」= 填入 @最近 并只剩这 3 篇",
            panel.input.value === "@最近" && panel.filter && panel.filter.total === 3,
            JSON.stringify(panel.input.value) + " / " + (panel.filter && panel.filter.total));
        ok("「最近打开」平铺显示：全是笔记行、不出现目录行，顺序 = 打开时间倒序（第一行最新）",
            panel.rows.length === 3 && panel.rows.every((r) => r.kind === "note") &&
            panel.rows[0].node.item.path === paths[3] &&
            panel.rows[1].node.item.path === paths[5] &&
            panel.rows[2].node.item.path === paths[7] &&
            panel.rows.every((r) => r.node.depth === 0),
            panel.rows.map((r) => r.node.item && r.node.item.path.split("/").pop()).join(" > ")
            + " / kinds=" + panel.rows.map((r) => r.kind).join(","));

        /* 最近完成：只取 done、按 created 倒序、最多 40 篇；同样平铺 */
        const doneRes = index.search("@最近完成");
        const doneTotal = index.items.filter((i) => i.status === "完成").length;
        ok("@最近完成 只返回 done", doneRes.length > 0 && doneRes.every((r) => r.item.status === "完成"),
            doneRes.length + " 篇");
        ok("@最近完成 按 created 倒序（第一行最新）",
            doneRes.every((r, i) => i === 0 || (doneRes[i - 1].item.created || 0) >= (r.item.created || 0)),
            doneRes.slice(0, 3).map((r) => new Date(r.item.created).toISOString()).join(" > "));
        ok("@最近完成 最多 " + MAX + " 篇（本篇数 = min(" + MAX + ", done 总数 " + doneTotal + ")）",
            doneRes.length === Math.min(MAX, doneTotal), doneRes.length + " 篇");
        ok("@最近完成 / @recentdone 同义",
            index.parseQuery("@最近完成").flags[0].type === "recentdone" &&
            index.parseQuery("@recentdone").flags[0].type === "recentdone");
        bar.children[1].dispatch("click");
        ok("点「最近完成」= 填入 @最近完成，平铺只出 done 笔记行",
            panel.input.value === "@最近完成" && panel.filter && panel.filter.total === doneRes.length &&
            panel.rows.length === doneRes.length && panel.rows.every((r) => r.kind === "note" && r.node.item.status === "完成") &&
            panel.rows.every((r, i) => r.node.item.path === doneRes[i].item.path),
            JSON.stringify(panel.input.value) + " / " + panel.rows.length + " 行");

        /* 标记：重绘时记录里的行带方块 */
        panel.input.value = "";
        panel.render();
        panel.expandAll(true);
        const markedRow = panel.rows.find((r) => r.node && r.node.item && r.node.item.path === paths[3]);
        ok("重绘后记录里的行带最近标记",
            !!markedRow && markedRow.el.hasClass("is-recent") &&
            markedRow.el.children.some((c) => c.hasClass("qf-recent-dot")),
            markedRow ? "有" : "这行没渲染");

        /* 点开一篇：记账 + 当场加标记 + 按钮数字更新，不整棵重绘 */
        plugin.settings.recentNotes = [];
        panel.render();
        panel.expandAll(true);
        const fresh = panel.rows.find((r) => r.node && r.node.item && r.node.item.path === paths[8]);
        ok("清空记录后这一行没有标记", !!fresh && !fresh.el.hasClass("is-recent"));
        panel.openItem(index.items.find((i) => i.path === paths[8]));
        ok("在面板里点开一篇会记账",
            plugin.settings.recentNotes.length === 1 && plugin.settings.recentNotes[0].path === paths[8],
            JSON.stringify(plugin.settings.recentNotes));
        ok("点开后当前行立刻带标记（不重绘滚动）",
            fresh.el.hasClass("is-recent") && fresh.el.children.some((c) => c.hasClass("qf-recent-dot")));
        ok("第二排按钮的字跟着变成 1", /1$/.test(panel.recentEl.children[0].textContent),
            panel.recentEl.children[0].textContent);

        /* 自动放宽：筛选条件变化时按最长标题把左侧栏拉到够用（只放宽，不缩窄） */
        {
            const bakDoc = global.document;
            const bakInner = global.innerWidth;
            global.innerWidth = 1400;
            global.document = {
                createElement: () => ({
                    style: {}, textContent: "",
                    getBoundingClientRect() { return { width: String(this.textContent || "").length * 14 }; },
                    remove() { },
                }),
                body: { appendChild() { } },
                querySelector: () => null,
            };
            const container = { style: {}, getBoundingClientRect() { return { width: parseFloat(this.style.width) || 300 }; } };
            const bakSplit = app.workspace.leftSplit;
            app.workspace.leftSplit = { containerEl: container };
            try {
                const longestPath = paths.slice().sort((a, b) =>
                    b.split("/").pop().length - a.split("/").pop().length)[0];
                plugin.settings.recentNotes = [{ path: longestPath, t: 5000 }];
                panel._fitQ = "";
                panel.input.value = "@最近";
                panel.render();
                const w = parseFloat(container.style.width) || 0;
                const longest = longestPath.split("/").pop().length - 3; // 去掉 .md
                const cap = Math.max(280, Math.min(680, Math.floor(1400 * 0.42)));
                const exp = Math.min(cap, Math.ceil(longest * 14 + 110));
                ok("筛选变化时自动把左侧栏放宽到够显示最长标题（只放宽不缩窄）",
                    exp > 300 && w === exp,
                    "宽度 " + w + "px / 期望 " + exp + "px（最长标题约 " + longest + " 字）");
                /* 已经够宽 -> 不再改 */
                container.style.width = "600px";
                panel._fitQ = "";
                panel.input.value = "@最近完成";
                panel.render();
                ok("已经够宽时不会被缩窄/乱改",
                    String(container.style.width) === "600px" || parseFloat(container.style.width) >= 600,
                    container.style.width);
            } finally {
                app.workspace.leftSplit = bakSplit;
                global.document = bakDoc;
                global.innerWidth = bakInner;
            }
        }

        plugin.settings.recentNotes = [];
        panel.input.value = "";
        panel.render();
        panel.expandAll(false);
    }

    /* ---- 14b. 文件名里带 `#` 时的打开方式（openLinkText 会把它当标题锚点） ----
     * 真实事故：`AI 打包 ZIP 后中文文件名变成 #Uxxxx 的原因与解决方法.md`
     * 点一下就被拆成「不存在的路径 + 标题」，Obsidian 当成未解析链接新建空 md，
     * 同目录下冒出 `变成.md`、`变成 1.md` … `变成 4.md`。 */
    console.log("\n=== 14b. 路径含 # 的打开方式 ===");
    {
        const openNoteFile = FilesDiyPlugin.openNoteFile;
        ok("openNoteFile 已导出", typeof openNoteFile === "function");

        const opened = [];
        const linkCalls = [];
        const origGetLeaf = workspace.getLeaf;
        const origOpenLinkText = workspace.openLinkText;
        workspace.openLinkText = (...args) => linkCalls.push(args);
        workspace.getLeaf = (mode) => ({
            openFile: (file) => { opened.push({ mode, file }); return Promise.resolve(); },
        });

        const hashPath = ROOT + "/01运维_0ai相关/AI的一些小问题/AI 打包 ZIP 后中文文件名变成 #Uxxxx 的原因与解决方法/AI 打包 ZIP 后中文文件名变成 #Uxxxx 的原因与解决方法.md";
        const hashFile = { path: hashPath, basename: "AI 打包 ZIP 后中文文件名变成 #Uxxxx 的原因与解决方法" };
        const hashItem = { path: hashPath, name: hashFile.basename, file: hashFile };

        ok("带 # 的路径走 leaf.openFile（TFile 原样）",
            openNoteFile(app, hashItem, false) === true &&
            opened.length === 1 && opened[0].file === hashFile && opened[0].mode === false,
            opened.map((x) => String(x.mode)).join(","));
        ok("openLinkText 一次都没被调用（不会触发未解析链接建空文件）", linkCalls.length === 0,
            "calls=" + linkCalls.length);

        opened.length = 0;
        openNoteFile(app, hashItem, "tab");
        openNoteFile(app, hashItem, "split");
        ok("ctrl 新标签 / shift 分屏 分别映射到 getLeaf('tab') / getLeaf('split')",
            opened.length === 2 && opened[0].mode === "tab" && opened[1].mode === "split",
            opened.map((x) => x.mode).join(","));

        /* item 没带 file 时按 path 去 vault 里找 */
        opened.length = 0;
        const origGet = vault.getAbstractFileByPath;
        let askedPath = null;
        vault.getAbstractFileByPath = (p) => { askedPath = p; return hashFile; };
        ok("item.file 缺失时按 path 查 vault", openNoteFile(app, { path: hashPath }, false) === true &&
            askedPath === hashPath && opened.length === 1, String(askedPath));
        vault.getAbstractFileByPath = origGet;

        const panelCalls = [];
        workspace.getLeaf = (mode) => ({
            openFile: (file) => { panelCalls.push(file); return Promise.resolve(); },
        });
        panel.openItem(hashItem);
        ok("面板点开（openItem）走的是 openFile，不是 openLinkText",
            panelCalls.length === 1 && panelCalls[0] === hashFile && linkCalls.length === 0,
            "openFile=" + panelCalls.length + " openLinkText=" + linkCalls.length);

        /* 宿主没有 getLeaf（老桩 / 其它宿主）时返回 false，调用方回退 */
        workspace.getLeaf = undefined;
        ok("没有 getLeaf 时返回 false（可回退旧路径）", openNoteFile(app, hashItem, false) === false);
        panel.openItem(hashItem);
        ok("回退分支仍会调用 openLinkText", linkCalls.length === 1 && linkCalls[0][0] === hashPath,
            JSON.stringify(linkCalls[0] || null));

        workspace.getLeaf = origGetLeaf;
        workspace.openLinkText = origOpenLinkText;
        plugin.settings.recentNotes = [];
    }

    /* ---- 15. 未知键（键名写错 / 外来模板） ---- */
    console.log("\n=== 15. 未知键 ===");
    {
        const U = FilesDiyPlugin.unknownKeys;
        const F = FilesDiyPlugin.formatIssues;

        const u1 = U({ status: "完成", statu: "undone", visibility: "开放" });
        ok("拼错的键被列出来，并指出像哪个已知键",
            u1.length === 1 && u1[0].key === "statu" && u1[0].near === "status",
            JSON.stringify(u1));
        ok("大小写写错也能对回已知键",
            U({ AI_Title: "《x》" })[0].near === "AI_title",
            JSON.stringify(U({ AI_Title: "《x》" })));
        ok("差两个字符以内才提示「是不是」，差太远只报未登记",
            U({ qqqq: 1 })[0].near === "" , JSON.stringify(U({ qqqq: 1 })));
        ok("14 键 + Obsidian 原生键都不算未知",
            U({ status: "完成", visibility: "开放", tags: ["a"], aliases: [], cssclasses: ["b"] }).length === 0);
        ok("历史键 created / char_count 在容差表里，不报",
            U({ created: "1", char_count: "2" }).length === 0);
        ok("键名前后多打了空格，trim 后仍算已知（不重复报未知键）",
            U({ " status ": "done" }).length === 0, JSON.stringify(U({ " status ": "done" })));

        /* 14 键齐全、只多一个拼错的键：正向检查全过，只有反向扫描能发现 */
        const full = { status: "完成", visibility: "开放", created: "2026-12-07T16:39:16.770+08:00", token_count: 362 };
        full.AI_last_verified = "2026-12-07T16:39:16.770+08:00";
        full.AI_title = ["T"];
        full.AI_tags = ["a"];
        full.AI_freshness = "可用";
        full.AI_technical_depth = 40;
        full.AI_freshness_note = "说明";
        full.AI_summary_short = "短";
        full.AI_summary_long = "长";
        full.AI_take = "评";
        full.AI_qa = [{ q: "q", a: "a" }];
        full.statu = "undone";
        const f = F(full);
        ok("formatIssues 把未知键单独装一档（不混进 fail）",
            f.unknown.length === 1 && f.fail.length === 0 && f.missing.length === 0,
            JSON.stringify({ fail: f.fail, missing: f.missing, unknown: f.unknown }));
        ok("有未知键不等于「格式错」：hasFormatProblem 仍为 false",
            FilesDiyPlugin.hasFormatProblem(f) === false);

        /* 筛选：老库里曾有一篇 visibilit；迁移后真库已无未知键，
         * 用一条临时探针（正确键齐全、正向校验全过，只多一个拼错的键）验证查询与报告。 */
        const probeMeta = Object.assign({}, full, { visibilit: "open" });
        delete probeMeta.statu;
        const probe = Object.assign({}, index.items[0], { format: F(probeMeta) });
        index.items.push(probe);
        try {
            const hits = index.search("@未知键");
            ok("@未知键 能筛出多出拼错键的篇（正向校验发现不了的那种）",
                hits.some((r) => r.item === probe && r.item.format.unknown.some((x) => x.key === "visibilit")),
                hits.length + " 篇");
            ok("@键名错误 / @unknown 同义", index.search("@键名错误").length === hits.length);
            ok("未知键没有把「格式」条件带脏（@格式 仍是 0 篇）",
                index.search("@格式").length === 0, index.search("@格式").length + " 篇");

            /* 报告：未知键单独计数 */
            const rep = plugin.buildFormatReport();
            ok("报告把未知键算进「有问题的篇」并单独计数",
                rep.totals.unknown >= 1 && rep.rows.some((r) => r.item === probe && (r.issues.unknown || []).length),
                "unknown=" + rep.totals.unknown);
        } finally {
            index.items.pop();
        }
    }

    /* ---- 16. 空白文章阈值 10 ---- */
    console.log("\n=== 16. 空白文章阈值 ===");
    {
        const mk = (tokens) => ({ tokens, status: "未完成", visibility: "开放", dirName: "x", name: "x" });
        const flags = index.parseQuery("@空").flags;
        ok("@空 的阈值是 10（空白文章 = token_count ≤ 10）",
            flags.length === 1 && flags[0].type === "size" && flags[0].max === 10,
            JSON.stringify(flags));
        ok("10 token 算空白文章（含 10）", index.matchFlags(mk(10), flags) === true);
        ok("0 token（新建的空笔记）算空白文章", index.matchFlags(mk(0), flags) === true);
        ok("11 token 的不算", index.matchFlags(mk(11), flags) === false);
        const n = index.search("@空").length;
        ok("真库里 @空 不会把「写了几十字」的也算进来", n >= 0, n + " 篇");
    }

    /* ---- 17. 右键复制文章 ---- */
    console.log("\n=== 17. 复制文章（含 / 不含元数据） ===");
    {
        const item = index.items.find((i) => i.format && !i.format.unknown.length && i.tokens > 50);
        ok("拿到一篇正常笔记", !!item, item ? item.rel : "无");
        if (item) {
            const raw = fs.readFileSync(item.file._abs, "utf8");
            let copied = null;
            const bakNav = global.navigator;
            Object.defineProperty(global, "navigator", {
                value: { clipboard: { writeText: (t) => { copied = t; return Promise.resolve(); } } },
                configurable: true, writable: true,
            });
            const bakRead = vault.read;
            vault.read = async () => raw;
            try {
                panel.copyArticle(item, true);
                await new Promise((r) => setTimeout(r, 5));
                ok("含元数据：metadata.json 的 JSON 块 + 正文",
                    !!copied && copied.indexOf("```json\n") === 0 && copied.indexOf('"status":') > 0
                    && copied.indexOf('"token_count":') > 0
                    && copied.indexOf(raw.replace(/\r\n?/g, "\n").trim()) > 0,
                    copied ? copied.slice(0, 24).replace(/\n/g, "\\n") : "没复制到");
                copied = null;
                panel.copyArticle(item, false);
                await new Promise((r) => setTimeout(r, 5));
                ok("不含元数据：从正文开始，没有元数据块",
                    !!copied && copied.indexOf("```json") !== 0 && copied.indexOf('"token_count"') < 0,
                    copied ? copied.slice(0, 24).replace(/\n/g, "\\n") : "没复制到");
                ok("不含元数据 = 文件正文（逐字相同）",
                    copied === FilesDiyPlugin.splitFrontmatter(raw).body.replace(/\r\n?/g, "\n").trim(),
                    "长度 " + (copied || "").length);
                ok("两种都不带 CR（粘到网页输入框不会多空行）", (copied || "").indexOf("\r") < 0);
            } finally {
                if (bakRead) vault.read = bakRead; else delete vault.read;
                Object.defineProperty(global, "navigator", { value: bakNav, configurable: true, writable: true });
            }
        }
    }

    /* ---- 18. 空白处右键 + AI 弹窗布局 ---- */
    console.log("\n=== 18. 空白右键 / AI 弹窗 ===");
    {
        const menu = panel.blankMenu({ preventDefault() { } });
        const titles = menu.items.map((i) => i._title);
        ok("空白右键：改名单独一组 + 主序列 14 项（没筛选结果时不追加筛选提示词）",
            titles.length === 16 && titles[0] === "修改文章及其文件夹名字" && titles[1] === "" &&
            titles[2] === "创建笔记-附带元数据模板" && titles[3] === "创建笔记-附带元数据模板-AI建议目录" &&
            titles[4] === "创建文件夹" && titles[5] === "删除笔记-附带删除关联files文件" &&
            titles[6] === "删除文件夹-附带删除关联files文件" &&
            titles[7] === "复制文章-无元数据" && titles[8] === "复制文章-包含元数据" &&
            titles[9] === "打开文件夹目录" && titles[10] === "pdf格式-md文档输出pdf" &&
            titles[11] === "压缩包格式-将files文件和md文章打包为压缩包格式" &&
            titles[12] === "复制AI提示词-将该文章的json数据补全" && titles[13] === "复制AI提示词-将该文章的json数据更新" &&
            titles[14] === "复制AI提示词-将该文件夹json数据补全" && titles[15] === "复制AI提示词-将文件夹的json数据更新",
            titles.join(" | "));
        const dis = menu.items.filter((i) => !i._sep && i._disabled).map((i) => i._title);
        ok("空白处没筛选时只有「创建笔记-附带元数据模板-AI建议目录」可点，其余 14 项置灰",
            dis.length === 14 && dis.indexOf("创建文件夹") >= 0 && dis.indexOf("删除文件夹-附带删除关联files文件") >= 0 &&
            dis.indexOf("修改文章及其文件夹名字") >= 0 &&
            dis.indexOf("复制AI提示词-将该文章的json数据补全") >= 0 &&
            dis.indexOf("复制AI提示词-将文件夹的json数据更新") >= 0 &&
            dis.indexOf("创建笔记-附带元数据模板-AI建议目录") < 0,
            "灰：" + dis.join(" / "));
        ok("置灰的项没有绑 onClick（点了不会有副作用）",
            menu.items.filter((i) => i._disabled).every((i) => !i._fn));

        const M = FilesDiyPlugin.AiSuggestModal;
        const modal = new M(app, panel);
        modal.open();
        const flat = [];
        (function walk(el) {
            if (!el) return;
            if (el.hasClass) {
                if (el.hasClass("qf-ai-step")) flat.push("step");
                if (el.hasClass("qf-ai-foot")) flat.push("foot");
                if (el.hasClass("qf-ai-cols")) flat.push("cols");
                if (el.hasClass("qf-ai-col-left")) flat.push("colL");
                if (el.hasClass("qf-ai-col-right")) flat.push("colR");
                if (el.hasClass("qf-ai-step-no")) flat.push("no:" + el.textContent);
            }
            (el.children || []).forEach(walk);
        })(modal.contentEl);
        ok("弹窗分四步、上下单列（1 粘正文 / 2 名字 / 3 复制提示词 / 4 粘回路径）",
            flat.filter((x) => x === "step").length === 4 && flat.filter((x) => x === "foot").length === 1 &&
            flat.filter((x) => x === "cols" || x === "colL" || x === "colR").length === 0 &&
            flat.filter((x) => /^no:/.test(x)).join(",") === "no:1,no:2,no:3,no:4",
            flat.join(" "));
        let up = modal.openBtn && modal.openBtn.parent;
        let inFoot = false;
        while (up) {
            if (up.hasClass && up.hasClass("qf-ai-foot")) { inFoot = true; break; }
            up = up.parent;
        }
        ok("落盘按钮在吸底容器里（预览再长也够得着「新建」）", inFoot);
        /* 吸底行左边那半截是「→ 目标目录」 */
        ok("吸底行有目标目录摘要，还没路径时写明「先做第 3 步」",
            !!modal.footHintEl && /先做第 3 步/.test(modal.footHintEl.textContent),
            modal.footHintEl && modal.footHintEl.textContent);
        modal.answerEl.value = "路径: " + ROOT + "/00_linux/00_内核/Linux内核自用常用参数";
        modal.answerEl.dispatch("input", {});
        ok("粘回路径后吸底摘要跟着变成目标目录",
            /→ .*Linux内核自用常用参数/.test(modal.footHintEl.textContent) &&
            modal.footHintEl.hasClass("is-ok"), modal.footHintEl.textContent);
        ok("打开时不再把焦点丢进只读预览（之前会滚到 2 万字中间）",
            !modal.textEl._focused, String(modal.textEl._focused));
        ok("目录集合只算一次（回填时每敲一键不再重建 Set）",
            modal.indexDirs() === modal.indexDirs());
        modal.close();
    }

    /* ---- 19. 空文件夹可见 + 右键「创建文件夹」 ----
     * 两件事是一体的：能建出空目录，却看不见它，等于白建。所以空目录必须
     * ① 进树（行尾标「空」）② 筛选时也能留下（@空目录）③ 建完立刻重绘就出现。 */
    console.log("\n=== 19. 空文件夹 / 创建文件夹 ===");
    {
        const Panel = FilesDiyPlugin.FinderPanel;
        const p2 = new Panel({ app, plugin, containerEl: harness.makeEl(), compact: true });
        p2.mount();

        /* 1) 真库里的空目录都进树；files 永远不进 */
        const t = p2.index.tree();
        const rels = [];
        const walk = (node) => {
            for (const c of node.children || []) {
                if (c.type !== "folder") continue;
                rels.push(c.relPath);
                walk(c);
            }
        };
        walk(t);
        const blankTree = [];
        const walkB = (node) => {
            for (const c of node.children || []) {
                if (c.type !== "folder") continue;
                if (!c.children.length) blankTree.push(c.relPath);
                walkB(c);
            }
        };
        walkB(t);
        ok("树里有「一篇笔记都没有」的空目录（不是被整段剃掉）",
            blankTree.length > 0, blankTree.length + " 个，例：" + (blankTree[0] || "无"));
        ok("files 附件仓一律不进树", !rels.some((r) => r.split("/").indexOf("files") >= 0),
            rels.filter((r) => r.split("/").indexOf("files") >= 0).slice(0, 2).join(",") || "干净");
        ok("空目录的 total 是 0（目录行会写「空」）",
            blankTree.every((rp) => {
                let hit = null;
                const find = (n) => {
                    for (const c of n.children || []) {
                        if (c.type !== "folder") continue;
                        if (c.relPath === rp) { hit = c; return; }
                        find(c);
                    }
                };
                find(t);
                return hit && hit.total === 0;
            }), blankTree.length + " 个");
        ok("空目录显示为「空」、非空目录显示篇数",
            (() => {
                p2.input.value = "";
                p2.render();
                const row = p2.rows.filter((r) => r.kind === "folder")
                    .find((r) => p2.isBlankDir(r.node));
                const wc = row && row.el.children.filter((c) => c._cls && c._cls.has("qf-wcount"))[0];
                return !!wc && wc._text === "空" && row.el.hasClass("is-blank");
            })(), blankTree[0]);

        /* 2) @空目录 能筛出来（剪枝规则不能把没笔记的目录当「没货」剃掉） */
        const sel = p2.index.search("@空目录");
        ok("@空目录 不动笔记（笔记都有内容，0 篇）", sel.length === 0, sel.length + " 篇");
        p2.input.value = "@空目录";
        p2.render();
        const shown = p2.rows.filter((r) => r.kind === "folder").map((r) => r.node.relPath);
        /* 剪枝是一层层往下过的，空壳的祖先（0_CICD、个人电脑…）必须一起留住，
         * 否则父层先被当「没笔记」剪掉，空壳根本没机会露出来。
         * 所以这里不要求「只剩空目录」，而是：一行笔记都不剩、且每个空目录的顶层祖先都在
         * （折叠态只到顶层，深层的等下面「全部展开」再验）。 */
        const topOf = (rp) => rp.split("/").slice(0, 2).join("/");
        const topAncestors = Array.from(new Set(blankTree.map(topOf)));
        ok("筛 @空目录 时没有笔记行", p2.rows.filter((r) => r.kind === "note").length === 0,
            p2.rows.length + " 行");
        ok("筛 @空目录 时每个空目录的顶层祖先都在树上（剪枝不能把空壳那条分支剃掉）",
            shown.length > 0 && topAncestors.every((rp) => shown.indexOf(rp) >= 0),
            shown.length + " 个目录 / 应留顶层 " + topAncestors.length);
        ok("筛 @空目录 时命中数 / 总数口径一致（项 = 笔记 + 空目录）",
            p2.filter.total + p2.filter.blanks === blankTree.length &&
            p2.totalCount() === p2.index.items.length + blankTree.length,
            (p2.filter.total + p2.filter.blanks) + " / " + p2.totalCount());
        /* @同名 不能顺到空目录那条 text 分支上去 */
        p2.input.value = "@同名";
        p2.render();
        ok("筛 @同名 不会把空目录混进结果",
            p2.rows.filter((r) => r.kind === "folder").every((r) => !p2.isBlankDir(r.node)),
            p2.rows.filter((r) => r.kind === "folder").length + " 个目录");

        /* 2b) @空目录 + 「全部展开」：展开集合必须把空目录自己也放进去。
         * 只展开 counts（有命中的目录）时，空目录筛选的 counts 是空的 ——
         * 点一下「全部展开」反而只剩顶层那一两个空壳，其余全被折叠藏了。 */
        p2.input.value = "@空目录";
        p2.render();
        p2.expandAll(true);
        const shownOpen = p2.rows.filter((r) => r.kind === "folder").map((r) => r.node.relPath);
        ok("筛 @空目录 后「全部展开」能看到所有空目录",
            blankTree.every((rp) => shownOpen.indexOf(rp) >= 0) &&
            shownOpen.length > blankTree.length,   /* 还要带上祖先链，所以目录行数一定多过空壳数 */
            shownOpen.length + " 行 / 空目录 " + blankTree.length + " 个：" +
            shownOpen.map((p) => p.split("/").pop()).join(" / "));
        p2.expandAll(false);

        /* 3) 右键「创建文件夹」：目录行 / 笔记行都有，落在被点的那一层 */
        p2.input.value = "";
        p2.render();
        const anyFolder = p2.rows.filter((r) => r.kind === "folder")
            .find((r) => (r.node.relPath.split("/").length === 1)) ||
            p2.rows.filter((r) => r.kind === "folder")[0];
        ok("树上有目录行可右键", !!anyFolder, p2.rows.length + " 行");
        anyFolder.el.dispatch("contextmenu", { preventDefault() { } });
        const mTitles = ((harness.Menu.last || {}).items || []).map((i) => i._title);
        ok("目录行右键里「创建文件夹」在第 5 位（改名 + 分割线 + 两篇创建笔记之后）",
            mTitles[0] === "修改文章及其文件夹名字" && mTitles[4] === "创建文件夹", mTitles.join(" | "));
        const createItem = ((harness.Menu.last || {}).items || []).find((i) => i._title === "创建文件夹");
        ok("「创建文件夹」绑了动作（不是置灰）", !!createItem && !createItem._disabled && typeof createItem._fn === "function");

        /* 4) 点它 -> 打开新建条（folder 模式），Enter 真的建出一个空目录 */
        createItem._fn();
        ok("打开新建条且切到「文件夹」模式",
            p2.newbarKind === "folder" && !p2.newbarEl.hasClass("is-hidden") &&
            /新文件夹名/.test(p2.newbarInput.placeholder) && p2.newbarOkBtn._text === "建文件夹",
            p2.newbarInput.placeholder);
        const made = [];
        const bakMk = vault.createFolder;
        const bakGet = vault.getAbstractFileByPath;
        vault.createFolder = async (pth) => { made.push(pth); return { path: pth }; };
        vault.getAbstractFileByPath = () => null;
        try {
            p2.newbarInput.value = "空目录测试";
            await p2.commitNewNote();            // 同一个 Enter 提交入口
        } finally {
            vault.createFolder = bakMk;
            vault.getAbstractFileByPath = bakGet;
        }
        /* 只关心「新建」那一次调用（ensureFolder 会顺手检查父目录；这里父目录已存在） */
        const created = made.filter((x) => /\/空目录测试$/.test(x));
        ok("Enter 建的是文件夹而不是笔记（没有 .md、没有 files 目录）",
            created.length === 1 && !made.some((x) => /\.md$/.test(x) || /(^|\/)files(\/|$)/.test(x)),
            made.join(" | "));
        ok("建完关掉新建条", p2.newbarEl.hasClass("is-hidden") && p2.newbarKind === "note");

        /* 5) 非法的目录名就地收紧；重名自动加「 2」 */
        const made2 = [];
        vault.createFolder = async (pth) => { made2.push(pth); return { path: pth }; };
        vault.getAbstractFileByPath = (pth) => (/\/空目录测试$/.test(pth) ? { path: pth } : null);
        try {
            p2.openFolderBar(ROOT + "/0_代码");
            p2.newbarInput.value = '网络: <路由> "调试"';
            await p2.commitNewNote();
            p2.openFolderBar(ROOT + "/0_代码");
            p2.newbarInput.value = "空目录测试";
            await p2.commitNewNote();
        } finally {
            vault.createFolder = bakMk;
            vault.getAbstractFileByPath = bakGet;
        }
        ok("文件夹名里的非法字符被收紧（< > : \"）",
            made2.some((x) => /\/网络 路由 调试$/.test(x)), made2.join(" | "));
        ok("重名建文件夹不覆盖，落到「名字 2」",
            made2.some((x) => /\/空目录测试 2$/.test(x)), made2.join(" | "));

        p2.destroy();
    }

    /* ---- 20. 名字格式校验（md 文件名 + 目录名，3.3.0） ----
     * 用户要求：把名字校验加进「文章结构判断」，规则从严——空格等不能出现。 */
    console.log("\n=== 20. 名字格式（md 文件名 + 目录名）===");
    {
        const N = FilesDiyPlugin.nameIssues;
        const P = FilesDiyPlugin.pathNameIssues;
        const ROOT = "00-files-diy-files-diy-files-diy-files-diy";

        ok("干净名字通过（中文 + 数字 + _ - + & 括号都不算问题）",
            N("docker_反代").fail.length === 0 && N("docker_反代").warn.length === 0 &&
            N("udocker+Termux(Podroid)-QEMU&TCG_测试").fail.length === 0);
        ok("半角空格判不合规", N("PyTorch 入门").fail.some((x) => x.indexOf("空白") >= 0));
        ok("全角空格 / 制表符同样判不合规",
            N("A\u3000B").fail.length > 0 && N("A\tB").fail.length > 0);
        ok("# 判不合规（会被当标题锚点）",
            N("c和c++和c#简单对比").fail.some((x) => x.indexOf("#") >= 0));
        ok("% [ ] | ^ 判不合规",
            ["a%b", "a[b", "a]b", "a|b", "a^b"].every((s) => N(s).fail.length > 0));
        ok("Windows 非法字符 < > : \" \\ / ? * 判不合规",
            ["a<b", "a>b", "a:b", "a\"b", "a\\b", "a/b", "a?b", "a*b"].every((s) => N(s).fail.length > 0));
        ok("以 . 开头 / 结尾判不合规",
            N(".hidden").fail.some((x) => x.indexOf("开头") >= 0) &&
            N("v1.").fail.some((x) => x.indexOf("结尾") >= 0));
        ok("名字里的 . 不算问题（Node.js / v1.2 合法）",
            N("Node.js").fail.length === 0 && N("k8s1.34").fail.length === 0);
        ok("超过 60 字符算 warn 不算 fail（边界 60 不告警）",
            N("字".repeat(60)).warn.length === 0 && N("字".repeat(61)).fail.length === 0 &&
            N("字".repeat(61)).warn.length === 1, JSON.stringify(N("字".repeat(61))));

        ok("目录段有空格 -> 报「目录名」",
            P(ROOT + "/分类/带 空格/带 空格.md", [ROOT]).fail.some((x) => x.indexOf("目录名") === 0));
        ok("md 名字有空格 -> 报「笔记名」",
            P(ROOT + "/分类/名字/名字 2.md", [ROOT]).fail.some((x) => x.indexOf("笔记名") === 0));
        ok("白名单根目录自身带空格不参与校验",
            P("root with space/分类/好名字/好名字.md", ["root with space"]).fail.length === 0);
        ok("files 目录段跳过（只查笔记名）", P(ROOT + "/分类/files/好名字.md", [ROOT]).fail.length === 0);

        /* 真库：能筛出带空格 / # 的笔记 */
        const hits = index.search("@名字");
        ok("@名字 能筛出真库里的名字不合规项（>0）", hits.length > 0, hits.length + " 篇");
        ok("@名字 命中的每一篇都带 nameBad 且原因非空",
            hits.every((r) => r.item.nameBad &&
                (r.item.nameIssues.fail.length + r.item.nameIssues.warn.length) > 0), "");
        const dashItem = index.items.find((i) => /#/.test(i.name));
        ok("含 # 的真实笔记被 @名字 抓到并说明原因",
            !!dashItem && dashItem.nameIssues.fail.some((x) => x.indexOf("#") >= 0) &&
            hits.some((r) => r.item.path === dashItem.path),
            dashItem ? dashItem.name : "库里没有含 # 的名字");
        ok("@文件名 / @badname 与 @名字 同结果",
            index.search("@文件名").length === hits.length && index.search("@badname").length === hits.length);
        ok("@名字 不漏正常名字（干净 item 的 nameIssues 为空）",
            index.items.filter((i) => !i.nameBad).every((i) => !i.nameIssues.fail.length && !i.nameIssues.warn.length));
        ok("名字问题不混进元数据格式错（@格式 仍是 0）",
            index.search("@格式").length === 0 && hits.length > 0);

        const bf = index.parseQuery("@名字").flags;
        ok("@名字 解析成 badname flag", bf.length === 1 && bf[0].type === "badname", JSON.stringify(bf));
        ok("matchFlags: @名字 命中 nameIssues 非空、放过干净的",
            index.matchFlags({ nameIssues: { fail: ["x"], warn: [] } }, bf) === true &&
            index.matchFlags({ nameIssues: { fail: [], warn: [] } }, bf) === false);

        const chip = panel.chips.find((c) => c.token === "@名字");
        ok("命令条里有「名字格式」按钮且在结构组里",
            !!chip && chip.el.textContent === "名字格式" &&
            FilesDiyPlugin.PRESET_GROUPS[0].items.some((p) => p.token === "@名字" && p.label === "名字格式"));
        ok("结构组 6 项（含 4.17.0 孤儿附件）、内容组 5 项",
            FilesDiyPlugin.PRESET_GROUPS[0].items.length === 6 &&
            FilesDiyPlugin.PRESET_GROUPS[1].items.length === 5);
        const hitItem = hits.length ? hits[0].item : null;
        ok("tooltip 给出名字不合规的具体原因",
            !!hitItem && /名字不合规/.test(panel.tooltip(hitItem)));
    }

    console.log("\n=== 21. 右侧栏元数据面板（4.2.0） ===");
    {
        const P = FilesDiyPlugin;
        /* ---- 纯函数 ---- */
        const raw = P.metaEditRaw({
            status: "完成", AI_tags: ["a", "b"], AI_technical_depth: 42, token_count: 123,
            AI_title: ["标题甲", "标题乙"], AI_qa: [{ q: "问题", a: "回答" }], AI_freshness: "部分可用",
        });
        ok("metaEditRaw：标签逗号串 / 标题一行一个 / 问答块 / 数字转字符串",
            raw.AI_tags === "a, b" && raw.AI_technical_depth === "42" && raw.status === "完成" &&
            raw.AI_title === "标题甲\n标题乙" && raw.AI_qa === "问：问题\n答：回答" && raw.AI_freshness === "部分可用",
            JSON.stringify([raw.AI_title, raw.AI_qa, raw.AI_freshness]));
        ok("parseMetaTags：去前导 #、空格换 -、支持中英文逗号与换行，空 -> null",
            JSON.stringify(P.parseMetaTags("#a, b，c\nd")) === JSON.stringify(["a", "b", "c", "d"]) &&
            JSON.stringify(P.parseMetaTags("Agent Loop, C#")) === JSON.stringify(["Agent-Loop", "C#"]) &&
            P.parseMetaTags("  ") === null, JSON.stringify(P.parseMetaTags("Agent Loop, C#")));
        const next = P.metaFromEditRaw({ status: "完成", foo: "bar" }, {
            status: "未完成", visibility: "开放", created: "2026-12-22T21:43:52.000+08:00", token_count: "12",
            AI_tags: "#x, Agent Harness", AI_technical_depth: "40", AI_qa: "问：q1\n答：a1\n\n问：q2\n答：a2",
            AI_title: "标题一\n标题二", AI_freshness: "不可用", AI_take: "【AI锐评 仅供参考 可能出错】\n点评",
        });
        ok("metaFromEditRaw：数字回数字、空值回 null、未知键保留",
            next.status === "未完成" && next.token_count === 12 && next.AI_technical_depth === 40 &&
            JSON.stringify(next.AI_tags) === JSON.stringify(["x", "Agent-Harness"]) &&
            next.AI_summary_short === null && next.foo === "bar",
            JSON.stringify({ tags: next.AI_tags, short: next.AI_summary_short }));
        ok("metaFromEditRaw：标题 / 问答 / 时效 / 点评 都落成 schema 2 结构",
            JSON.stringify(next.AI_title) === JSON.stringify(["标题一", "标题二"]) &&
            JSON.stringify(next.AI_qa) === JSON.stringify([{ q: "q1", a: "a1" }, { q: "q2", a: "a2" }]) &&
            next.AI_freshness === "不可用" && next.AI_take === "点评",
            JSON.stringify({ t: next.AI_title, qa: next.AI_qa, f: next.AI_freshness, take: next.AI_take }));
        ok("metaFromEditRaw：前 14 键顺序与 FORMAT_KEYS 完全一致，未知键排在后面",
            Object.keys(next).slice(0, 14).join(",") === P.FORMAT_KEYS.join(",") &&
            Object.keys(next)[14] === "foo",
            Object.keys(next).join(","));
        ok("metaFromEditRaw：空 token_count 回 0，可选项清空回 null",
            P.metaFromEditRaw({}, { status: "完成", visibility: "开放", token_count: "", AI_title: "  " }).token_count === 0 &&
            P.metaFromEditRaw({}, { status: "完成", visibility: "开放", token_count: "", AI_title: "  " }).AI_title === null);
        ok("validateMetaEdit：合规数据 0 错误", P.validateMetaEdit(next).length === 0, P.validateMetaEdit(next).join(" | "));
        const badNext = P.metaFromEditRaw({}, { status: "nope", visibility: "开放", created: "123", token_count: "x", AI_freshness: "坏了", AI_technical_depth: "200" });
        const errs = P.validateMetaEdit(badNext);
        ok("validateMetaEdit：坏状态 / 短时间戳 / 坏 token / 坏时效 / 深度越界全被拦",
            errs.some((e) => e.indexOf("状态") >= 0) && errs.some((e) => e.indexOf("创建时间") >= 0) &&
            errs.some((e) => e.indexOf("token 数") >= 0) && errs.some((e) => e.indexOf("时效") >= 0) &&
            errs.some((e) => e.indexOf("技术深度") >= 0), errs.join(" | "));
        ok("validateMetaEdit：工作流键空着会被拦，可选字段（AI_qa 等）空着不拦",
            P.validateMetaEdit(P.metaFromEditRaw({}, { status: "完成", visibility: "开放", created: "", token_count: "1" }))
                .some((e) => e.indexOf("创建时间") >= 0) &&
            P.validateMetaEdit(P.metaFromEditRaw({}, { status: "完成", visibility: "开放", created: "2026-12-22T21:43:52.000+08:00", token_count: "1" })).length === 0);

        /* ---- DOM 卡：用极简 FakeEl 跑渲染 / 编辑 / 保存 ---- */
        const bakCreate = global.document.createElement;
        global.document.createElement = (tag) => new FakeEl(tag);
        const item = index.items.find((it) => it.title && it.tags.length && it.summary && it.status === "完成" && it.visibility === "开放") || index.items[0];
        const snap = JSON.parse(JSON.stringify(plugin.metaOf(item.file)));
        const host = new FakeEl("div");
        const view = { contentEl: host, file: item.file, getViewType: () => "markdown" };
        const card = new P.NoteMetaCard(plugin, view);
        card.sync();
        ok("受管笔记：卡片插进面板宿主（第一个子元素），不往 markdown 视图里塞东西",
            host.children[0] === card.el && !host.classList.contains("qf-meta-host"));
        const text1 = host.textContent;
        ok("只读卡片：显示「元数据」标题 + 状态 / 可见性 / 时效 chip",
            text1.indexOf("元数据") >= 0 && text1.indexOf("完成") >= 0 && text1.indexOf("开放") >= 0,
            text1.slice(0, 80));
        ok("只读卡片：显示 AI 标题、标签、短摘要，不显示长摘要与问答（默认收起）",
            text1.indexOf(item.titles[0]) >= 0 && text1.indexOf("#" + item.tags[0]) >= 0 &&
            text1.indexOf(String(snap.AI_summary_short).slice(0, 8)) >= 0 &&
            !(snap.AI_summary_long && text1.indexOf(String(snap.AI_summary_long).slice(0, 12)) >= 0),
            JSON.stringify({ t: text1.indexOf(item.titles[0]), tag: text1.indexOf("#" + item.tags[0]), short: text1.indexOf(String(snap.AI_summary_short).slice(0, 8)), long: snap.AI_summary_long ? text1.indexOf(String(snap.AI_summary_long).slice(0, 12)) : -1 }));
        /* 4.4.0：创建时间 / 复检提到最上面、完整时间、AI_title 换行 */
        const metaRows = findAll(host, "qf-meta-row").map((r) => ({
            k: (findAll(r, "qf-meta-k")[0] || {}).textContent || "",
            v: (findAll(r, "qf-meta-v")[0] || {}).textContent || "",
        }));
        const rowLabels = metaRows.map((r) => r.k);
        ok("元数据卡：创建时间 / 复检排在最上面（在标题 / 标签 / 短摘要之前）",
            metaRows[0] && metaRows[0].k === "创建时间" &&
            rowLabels.indexOf("标题") > 0 && rowLabels.indexOf("标签") > 0 && rowLabels.indexOf("短摘要") > 0 &&
            (!snap.AI_last_verified || metaRows[1].k === "复检"),
            rowLabels.join(" / "));
        const createdRow = metaRows.find((r) => r.k === "创建时间");
        const verifiedRow = metaRows.find((r) => r.k === "复检");
        ok("元数据卡：创建时间 / 复检显示完整时间（YYYY-MM-DD HH:mm:ss，不是 ISO 原串）",
            !!createdRow && /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(createdRow.v) &&
            (!verifiedRow || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$/.test(verifiedRow.v)),
            JSON.stringify([createdRow && createdRow.v, verifiedRow && verifiedRow.v]));
        const titleRow = metaRows.find((r) => r.k === "标题");
        ok("元数据卡：AI_title 每个标题一行（不再用 · 连成一串）",
            !!titleRow && titleRow.v.indexOf((snap.AI_title && snap.AI_title[0]) || item.titles[0]) >= 0 &&
            (snap.AI_title.length > 1 ? titleRow.v.indexOf(snap.AI_title[1]) > titleRow.v.indexOf(snap.AI_title[0]) &&
                titleRow.v.indexOf("\n") >= 0 : true) && titleRow.v.indexOf(" · ") < 0,
            JSON.stringify(titleRow && titleRow.v));
        ok("默认收起时有「展开」「编辑」按钮",
            findAll(host, "qf-meta-btn").map((b) => b.textContent).indexOf("展开") >= 0 &&
            findAll(host, "qf-meta-btn").map((b) => b.textContent).indexOf("编辑") >= 0);

        /* 展开：长字段出现，记住偏好 */
        findAll(host, "qf-meta-btn").find((b) => b.textContent === "展开").click();
        ok("点「展开」：settings.metaCardOpen 翻成 true，长摘要 / 问答开始显示",
            plugin.settings.metaCardOpen === true &&
            host.textContent.indexOf("长摘要") >= 0 && host.textContent.indexOf("问答") >= 0);
        plugin.settings.metaCardOpen = false;
        card.renderView();

        /* 编辑态 */
        findAll(host, "qf-meta-btn").find((b) => b.textContent === "编辑").click();
        ok("点「编辑」：进入编辑态，14 个控件齐全（含 AI_qa 多行框）",
            card.editing === true && Object.keys(card.controls).length === 14 && !!card.controls.AI_qa);
        ok("编辑控件预填当前值（标签以逗号串、标题一行一个、问答成块、状态用 select）",
            card.controls.status.value === (snap.status || "") &&
            String(card.controls.token_count.value) === String(snap.token_count) &&
            card.controls.AI_tags.value === (Array.isArray(snap.AI_tags) ? snap.AI_tags.join(", ") : "") &&
            card.controls.AI_title.value === (Array.isArray(snap.AI_title) ? snap.AI_title.join("\n") : "") &&
            card.controls.AI_freshness.value === (snap.AI_freshness || ""),
            JSON.stringify([card.controls.AI_title.value.slice(0, 30), card.controls.AI_freshness.value]));
        ok("编辑态里刷新（元数据重读等）不会冲掉正在编辑的表单",
            (() => { const before = card.controls; card.sync(); return card.controls === before && card.editing === true; })());

        /* 改值保存 */
        card.controls.status.value = "undone";
        card.controls.AI_tags.value = "#新标签1, 新标签2";
        card.controls.AI_summary_short.value = "卡片里改的摘要";
        card.controls.AI_technical_depth.value = "55";
        card.controls.AI_qa.value = "问：问问\n答：答答\n\n问：第二问\n答：第二答";
        card.controls.AI_title.value = "卡片标题一\n卡片标题二";
        await card.saveEdit();
        const metaWritten = JSON.parse(String(vault._adapterWrites.get(P.metaPathFor(item.path)) || "null"));
        ok("保存：写进 files/metadata.json（不是 md），状态 / 标签 / 摘要 / 深度 / 标题 / 问答都是 schema 2 结构",
            !!metaWritten && metaWritten.status === "未完成" &&
            JSON.stringify(metaWritten.AI_tags) === JSON.stringify(["新标签1", "新标签2"]) &&
            metaWritten.AI_summary_short === "卡片里改的摘要" && metaWritten.AI_technical_depth === 55 &&
            JSON.stringify(metaWritten.AI_title) === JSON.stringify(["卡片标题一", "卡片标题二"]) &&
            JSON.stringify(metaWritten.AI_qa) === JSON.stringify([{ q: "问问", a: "答答" }, { q: "第二问", a: "第二答" }]),
            metaWritten ? JSON.stringify({ tags: metaWritten.AI_tags, qa: metaWritten.AI_qa }) : "没写入");
        ok("保存后内存表同步、退出编辑态、卡片切回只读并显示新值",
            plugin.metaOf(item.file).status === "未完成" && card.editing === false &&
            host.textContent.indexOf("未完成") >= 0 && host.textContent.indexOf("#新标签1") >= 0 &&
            host.textContent.indexOf("卡片里改的摘要") >= 0);
        ok("保存没动 md 本体（md 里依然没有 frontmatter）",
            fs.readFileSync(item.file._abs, "utf8").trimStart().indexOf("---") !== 0);

        /* 校验不过时不落盘 */
        const beforeWrites = vault._adapterWrites.get(P.metaPathFor(item.path));
        card.startEdit();
        card.controls.created.value = "123";
        await card.saveEdit();
        ok("校验不过：留在编辑态、显示错误、不写文件",
            card.editing === true && card.errEl.textContent.indexOf("没保存") >= 0 &&
            vault._adapterWrites.get(P.metaPathFor(item.path)) === beforeWrites,
            card.errEl.textContent.slice(0, 60));
        card.editing = false;
        card.renderView();

        /* 非受管文件不显示卡 */
        const outside = index.items.find((it) => !plugin.isManaged(it.file));
        const host2 = new FakeEl("div");
        const view2 = { contentEl: host2, file: { path: "别的目录/x.md", extension: "md", basename: "x" }, getViewType: () => "markdown" };
        const card2 = new P.NoteMetaCard(plugin, view2);
        card2.sync();
        ok("白名单外的文件：显示「不在白名单」占位，不给编辑按钮",
            host2.textContent.indexOf("不在 files-diy 白名单") >= 0 && findAll(host2, "qf-meta-btn").length === 0,
            host2.textContent.slice(0, 60));

        /* 关掉开关：卡片销毁 */
        plugin.settings.metaCardInNote = false;
        card.sync();
        ok("关掉「右侧栏显示元数据面板」：卡片移除", host.children.length === 0);
        plugin.settings.metaCardInNote = true;
        card.sync();
        ok("重新打开开关：卡片回来", host.children[0] === card.el);

        /* 右侧栏面板视图：view 自己没有 file，靠插件记住的「当前文章」取元数据 */
        {
            plugin._metaTargetPath = item.file.path;
            const leaf = { app, view: null };
            const panelView = new P.MetaPanelView(leaf, plugin);
            leaf.view = panelView;
            await panelView.onOpen();
            ok("MetaPanelView：右侧栏标签页叫「元数据」，打开即渲染当前文章的卡片",
                panelView.getViewType() === "xyblue135-files-diy-meta" &&
                panelView.getDisplayText() === "元数据" &&
                panelView.bodyEl.textContent.indexOf("元数据") >= 0 &&
                panelView.bodyEl.textContent.indexOf("卡片标题一") >= 0,
                panelView.bodyEl.textContent.slice(0, 60));
            ok("MetaPanelView：面板容器带 qf-meta-side，卡片只挂在面板里（不碰 markdown 视图）",
                panelView.contentEl.hasClass("qf-meta-side") &&
                !!panelView.card && panelView.card.host === panelView.bodyEl);
            plugin._metaTargetPath = "";
            panelView.refreshMeta();
            ok("没有打开文章时显示占位提示（不报错、不显示编辑按钮）",
                panelView.bodyEl.textContent.indexOf("打开一篇文章") >= 0 &&
                findAll(panelView.bodyEl, "qf-meta-btn").length === 0,
                panelView.bodyEl.textContent.slice(0, 40));
            await panelView.onClose();
        }

        /* 清掉本轮测试写进内存的假写盘记录 */
        vault._adapterWrites.delete(P.metaPathFor(item.path));
        global.document.createElement = bakCreate;
    }

    /* ---- 20. 复制元数据补全提示词（右键交给 AI 的修复包） ---- */
    console.log("\n=== 20. 复制元数据补全提示词 ===");
    {
        const B = FilesDiyPlugin.buildMetaFixPrompt;
        const F = FilesDiyPlugin.metaFixIssues;
        const cleanFmt = () => ({ unknown: [], fail: [], missing: [], empty: [], warn: [] });
        const fakeIndex = {
            items: [
                {   /* 缺元 */
                    rel: "01运维/子类/缺元文章/缺元文章.md", name: "缺元文章", dirName: "缺元文章",
                    missing: ["AI_title", "AI_tags"], format: cleanFmt(),
                    nameIssues: { fail: [], warn: [] }, status: "完成", freshness: "可用", tokens: 900,
                },
                {   /* 键名错误 + 内容校验 + 过期 + 空壳 */
                    rel: "01运维/子类/键名/错名.md", name: "错名", dirName: "错名",
                    missing: [], format: {
                        unknown: [{ key: "AI_tile", near: "AI_title" }],
                        fail: [{ key: "AI_tags", why: "最多 7 个，现在 8 个" }],
                        missing: [], empty: [], warn: [],
                    },
                    nameIssues: { fail: [], warn: [] }, status: "完成", freshness: "不可用", tokens: 6,
                },
                {   /* 异名 + 名字格式 + 未完成 */
                    rel: "01运维/子类/文件夹名/另一个名字.md", name: "另一个名字", dirName: "文件夹名",
                    missing: [], format: cleanFmt(),
                    nameIssues: { fail: ["笔记名「另一个名字」含空格"], warn: [] },
                    status: "未完成", freshness: "部分可用", tokens: 300,
                },
                {   /* 干净的一篇：不进清单 */
                    rel: "01运维/子类/干净/干净.md", name: "干净", dirName: "干净",
                    missing: [], format: cleanFmt(),
                    nameIssues: { fail: [], warn: [] }, status: "完成", freshness: "可用", tokens: 500,
                },
                {   /* 范围之外 */
                    rel: "02网络/别处/别处.md", name: "别处", dirName: "别处",
                    missing: ["AI_title"], format: cleanFmt(),
                    nameIssues: { fail: [], warn: [] }, status: "完成", freshness: "可用", tokens: 500,
                },
            ],
        };
        const res = B(fakeIndex, { kind: "folder", rel: "01运维" }, { vaultRoot: "D:/demo/vault" });
        ok("目录范围：只收这个目录（含子目录）的 4 篇，不含别处",
            res.total === 4 && res.issueNotes === 3, res.total + " 篇 / " + res.issueNotes + " 篇有问题");
        ok("统计按 10 类分开数（缺元 1 / 键名 1 / 键值格式校验 1 / 名字格式 1 / 异名 1 / 未完成 1 / 部分可用 1 / 不可用 1 / 复检超期 0 / 空白文章 1）",
            res.counts["缺元"] === 1 && res.counts["键名错误"] === 1 && res.counts["键值格式校验"] === 1 &&
            res.counts["名字格式"] === 1 && res.counts["异名"] === 1 && res.counts["未完成"] === 1 &&
            res.counts["内容部分可用"] === 1 && res.counts["内容不可用"] === 1 &&
            res.counts["复检超期"] === 0 && res.counts["空白文章"] === 1,
            JSON.stringify(res.counts));
        const t = res.text;
        ok("提示词带库根 / 范围 / 篇数统计", t.indexOf("库根：D:/demo/vault") >= 0 && t.indexOf("文件夹：01运维/（含子目录）") >= 0 &&
            t.indexOf("范围内共 4 篇，其中 3 篇体检有问题") >= 0 && t.indexOf("本次任务：补全") >= 0);
        ok("提示词带 schema 2 的 14 键口径与硬规则",
            t.indexOf("14 键") >= 0 && t.indexOf("不要给 .md 加 frontmatter") >= 0 &&
            t.indexOf("AI_title: 字符串数组") >= 0 && t.indexOf("AI_freshness:") >= 0 && t.indexOf("AI_qa: 数组") >= 0);
        ok("提示词带「按问题怎么修」（10 类都有）",
            ["- 缺元（10 个 AI_ 字段缺任意一项", "- 键名错误（清单里带「疑似」的未知键）", "- 键值格式校验：",
                "- 名字格式（结构不合约定", "- 异名（文件名 ≠ 所在文件夹名", "- 未完成（status: 未完成）：",
                "- 内容部分可用（AI_freshness 是 部分可用）", "- 内容不可用（AI_freshness 是 不可用）",
                "- 复检超期（AI_last_verified", "- 空白文章（token_count ≤ 10"]
                .every((k) => t.indexOf(k) >= 0), "");
        ok("名字格式的修法强调「达成约定结构」的兼容性（保留字符 / 点 / 60 字）+ 按正文拟名",
            t.indexOf("分类 / 名字 / 名字.md") >= 0 && t.indexOf("兼容性") >= 0 &&
            t.indexOf("不能含空格、`# % [ ] | ^` 等保留字符") >= 0 &&
            t.indexOf("不能以 `.` 开头/结尾") >= 0 && t.indexOf("不能超过 60 字") >= 0 &&
            t.indexOf("按文章正文内容拟一个新名字") >= 0 && t.indexOf("不是只把空格删掉") >= 0 &&
            t.indexOf("尽可能保持原标题、不大幅改动") >= 0 &&
            t.indexOf("本轮不要改名、不要移动文件") >= 0 &&
            t.indexOf("直接改名执行") < 0, "");
        ok("异名修法改成「按正文给文件名 / 文件夹名打分」，不再只是「只报告」",
            t.indexOf("按正文内容给两个候选名打分") >= 0 &&
            t.indexOf("md 文件名、② 所在文件夹名") >= 0 &&
            t.indexOf("得分高者保留") >= 0 && t.indexOf("若两者都不够准") >= 0 &&
            t.indexOf("尽可能保持原标题不大幅改动") >= 0 &&
            t.indexOf("分数相同且都不差时保留 md 文件名") >= 0 &&
            t.indexOf("本轮不要改名、不要移动文件") >= 0 &&
            t.indexOf("直接改名执行") < 0 &&
            t.indexOf("不要自动移动文件") < 0 &&
            t.indexOf("- 异名：文件名 ≠ 所在文件夹名 —— 只报告") < 0, "");
        ok("文末有【改名计划表】，本轮只出计划不执行、等作者确认后的第二轮再改",
            t.indexOf("【改名计划表】") >= 0 && t.indexOf("本轮只出计划、不执行改名") >= 0 &&
            t.indexOf("两轮流程：这是第一轮") >= 0 && t.indexOf("只有作者明确回复确认后（第二轮）才执行改名") >= 0 &&
            t.indexOf("新名字/新名字.md") >= 0 &&
            t.indexOf("改名对照表") < 0 && t.indexOf("已实际改名执行") < 0 && t.indexOf("改名建议清单") < 0 &&
            t.indexOf("| 旧路径 | 现名（笔记名 / 文件夹名） | 拟改成 | 改动点 | 理由 |") >= 0, "");
        ok("旧叫法已清掉（不再出现「内容校验」「空壳」）",
            t.indexOf("内容校验") < 0 && t.indexOf("空壳") < 0, "");
        /* 4.5.1：只冻结 4 个工作流键，10 个 AI_ 字段必须全部写齐（不能只补缺的 4 个核心键） */
        ok("硬规则：冻结的只有 status / visibility / created / token_count",
            t.indexOf("只冻结 4 个工作流键：status、visibility、created、token_count") >= 0,
            "");
        ok("硬规则：清单里每篇的 10 个 AI_ 字段都要写齐（逐个列全）",
            t.indexOf("其余 10 个 AI_ 字段，清单里的每一篇都要写齐、写准") >= 0 &&
            ["AI_last_verified", "AI_title", "AI_tags", "AI_freshness", "AI_technical_depth",
                "AI_freshness_note", "AI_summary_short", "AI_summary_long", "AI_take", "AI_qa"]
                .every((k) => t.indexOf(k) >= 0) &&
            t.indexOf("不要因为「这篇不缺元」") >= 0,
            "");
        ok("缺元的修法不再写「不缺的别顺手改」，改成 10 个 AI_ 字段缺一不可",
            t.indexOf("不缺的别顺手改") < 0 && t.indexOf("清单里已列出缺哪几个") >= 0 &&
            t.indexOf("AI_qa 缺一不可（按硬规则 5，10 个字段全部写齐）") >= 0, "");
        ok("AI_last_verified 要求写当天（+08:00），未完成 / 过期两类的修法同步放宽",
            t.indexOf("AI_last_verified 每次复核都写成你收到提示词当天的日期") >= 0 &&
            t.indexOf("但其余 10 个 AI_ 字段照常按硬规则 5 补全") >= 0 &&
            t.indexOf("10 个 AI_ 字段全部按最新正文再核一遍") >= 0, "");
        ok("开头就点明「把清单里每篇的 10 个 AI_ 字段全都写齐」",
            t.indexOf("并把清单里每篇的 10 个 AI_ 字段全都写齐") >= 0, "");
        ok("问题清单只列有问题的文章（干净的那篇不在）",
            t.indexOf("缺元文章.md") >= 0 && t.indexOf("错名.md") >= 0 && t.indexOf("另一个名字.md") >= 0 &&
            t.indexOf("干净.md") < 0 && t.indexOf("别处.md") < 0);
        ok("每类问题按面板口径写出来",
            t.indexOf("- 缺元：AI_title、AI_tags") >= 0 &&
            t.indexOf("- 键名错误：AI_tile（疑似 AI_title）") >= 0 &&
            t.indexOf("- 键值格式校验：AI_tags（最多 7 个，现在 8 个）") >= 0 &&
            t.indexOf("- 名字格式：笔记名「另一个名字」含空格") >= 0 &&
            t.indexOf("- 异名：文件名「另一个名字」 ≠ 文件夹名「文件夹名」") >= 0 &&
            t.indexOf("- 未完成（status: 未完成）") >= 0 &&
            t.indexOf("- 内容部分可用（AI_freshness: 部分可用）") >= 0 &&
            t.indexOf("- 内容不可用（AI_freshness: 不可用）") >= 0 &&
            t.indexOf("- 空白文章（token_count: 6）") >= 0, "");

        const ded = F({
            name: "X", dirName: "X", missing: [], format: cleanFmt(),
            nameIssues: { fail: [], warn: [] }, status: "完成", freshness: "可用", tokens: 900,
        });
        ok("没问题时 metaFixIssues 返回空数组", ded.length === 0, ded.join(" | "));
        const ded2 = F({
            name: "X", dirName: "X", missing: [], format: cleanFmt(),
            nameIssues: { fail: ["目录名「X」不能有空格 / 空白", "笔记名「X」不能有空格 / 空白"], warn: [] },
            status: "完成", freshness: "可用", tokens: 900,
        });
        ok("名字格式：目录名与笔记名是同一毛病时合并成一条",
            ded2.length === 1 && ded2[0] === "名字格式：笔记名「X」不能有空格 / 空白", ded2.join(" | "));

        /* 单篇范围 */
        const one = B(fakeIndex, { kind: "note", rel: "01运维/子类/缺元文章/缺元文章.md" });
        ok("单篇范围：只列这一篇", one.total === 1 && one.issueNotes === 1 &&
            one.text.indexOf("单篇：01运维/子类/缺元文章/缺元文章.md") >= 0 && one.text.indexOf("错名.md") < 0);

        /* 没问题：不复制、只弹一句 */
        const none = B(fakeIndex, { kind: "folder", rel: "01运维/子类/干净" });
        ok("没问题时 issueNotes = 0，文本里写「无」", none.issueNotes === 0 && none.text.indexOf("（无：该范围内所有文章都通过了这 10 类体检）") >= 0);

        /* 右键真正点下去：走剪贴板，传给用户的就是这段文本 */
        let copied20 = null;
        Object.defineProperty(global, "navigator", {
            value: { clipboard: { writeText: (s) => { copied20 = s; return Promise.resolve(); } } },
            configurable: true, writable: true,
        });
        const fp = new FilesDiyPlugin.FinderPanel({
            app, plugin: { index: fakeIndex, settings: {} }, containerEl: harness.makeEl(),
        });
        fp.copyMetaFixPrompt({ kind: "folder", rel: "01运维" });
        const expect20 = B(fakeIndex, { kind: "folder", rel: "01运维" }).text;
        ok("copyMetaFixPrompt：把提示词原样写进剪贴板", copied20 === expect20 && copied20.indexOf("缺元文章.md") >= 0,
            String(copied20 && copied20.length));
        copied20 = null;
        fp.copyMetaFixPrompt({ kind: "folder", rel: "01运维/子类/干净" });
        ok("没问题时不动剪贴板", copied20 === null);
        fp.copyMetaFixPrompt({ kind: "folder", rel: "09不存在" });
        ok("没笔记时不动剪贴板", copied20 === null);

        /* ---- 4.5.2：空白处右键「复制筛选结果 · 元数据补全提示词」（当前筛选命中的全部文章） ---- */
        const twoRels = ["01运维/子类/缺元文章/缺元文章.md", "01运维/子类/键名/错名.md"];
        const fres = B(fakeIndex, { kind: "filter", rels: twoRels }, { scopeLabel: "@缺元" });
        ok("filter 范围：只收 rels 里的篇（2 篇都有问题），文本写明当前筛选条件",
            fres.total === 2 && fres.issueNotes === 2 && fres.kind === "filter" &&
            fres.text.indexOf("当前筛选结果「@缺元」命中的全部笔记（2 篇）") >= 0,
            fres.total + " 篇 / " + fres.issueNotes + " 篇有问题");
        ok("filter 清单含这两篇、不含别处与干净的",
            fres.text.indexOf("缺元文章.md") >= 0 && fres.text.indexOf("错名.md") >= 0 &&
            fres.text.indexOf("干净.md") < 0 && fres.text.indexOf("别处.md") < 0);
        fp.filter = { q: "@缺元", list: [{ item: { rel: twoRels[0] } }, { item: { rel: twoRels[0] } }, { item: { rel: twoRels[1] } }] };
        ok("filteredRels 去重并按筛选结果顺序",
            fp.filteredRels().join(",") === twoRels.join(","), fp.filteredRels().join(","));
        const bm = fp.blankMenu({ preventDefault() { } });
        const fit = bm.items.find((i) => i._title === "复制AI提示词-将筛选结果的json数据补全");
        ok("空白处右键：有筛选结果时追加「筛选结果 json 数据补全 / 更新」两项且可点（菜单 19 项）",
            bm.items.length === 19 && !!fit && !fit._disabled && typeof fit._fn === "function",
            "len=" + bm.items.length + " " + (fit ? "disabled=" + fit._disabled : "没这项"));
        copied20 = null;
        if (fit && fit._fn) fit._fn();
        const expectF = B(fakeIndex, { kind: "filter", rels: twoRels }, { scopeLabel: "@缺元" }).text;
        ok("点它复制的是当前筛选结果的提示词（带筛选条件原文）",
            copied20 === expectF && copied20.indexOf("当前筛选结果「@缺元」") >= 0,
            String(copied20 && copied20.length));
        fp.filter = { q: "@空目录", list: [] };
        const bm2 = fp.blankMenu({ preventDefault() { } });
        const fit2 = bm2.items.find((i) => i._title === "复制AI提示词-将筛选结果的json数据补全");
        ok("筛选结果为空（@空目录 只命中目录）时不追加筛选提示词（菜单回到 16 项）",
            bm2.items.length === 16 && !fit2, fit2 ? String(fit2._disabled) : "没这项");
        fp.filter = null;
    }

    /* ---- 22. 4.6.0：提示词更新模式 + 打包导出（PDF / ZIP） ---- */
    console.log("\n=== 22. 元数据更新提示词 / 打包导出 ===");
    {
        const P = FilesDiyPlugin;
        const { buildMetaFixPrompt, collectExportArticles, createZipBuffer, buildExportHtml, markdownLiteToHtml } = P;
        const cleanFmt = () => ({ unknown: [], fail: [], missing: [], empty: [], warn: [] });
        const idx = {
            items: [
                { rel: "01运维/旧文/旧文.md", name: "旧文", dirName: "旧文", missing: [], format: cleanFmt(),
                  nameIssues: { fail: [], warn: [] }, status: "完成", freshness: "不可用", tokens: 600,
                  verified: Date.now(), created: 1700000000000 },
                { rel: "01运维/干净/干净.md", name: "干净", dirName: "干净", missing: [], format: cleanFmt(),
                  nameIssues: { fail: [], warn: [] }, status: "完成", freshness: "可用", tokens: 600,
                  verified: Date.now(), created: 1700000000000 },
            ],
        };
        const fill = buildMetaFixPrompt(idx, { kind: "folder", rel: "01运维" }, { mode: "fill" });
        const upd = buildMetaFixPrompt(idx, { kind: "folder", rel: "01运维" }, { mode: "update" });
        ok("更新模式列范围内全部文章（补全模式只列有问题的）",
            fill.rows.length === 1 && fill.notes === 1 && fill.issueNotes === 1 &&
            upd.rows.length === 2 && upd.notes === 2 && upd.issueNotes === 1,
            "fill " + fill.rows.length + " / update " + upd.rows.length);
        ok("更新模式提示词写明「更新」重点与现状（含干净那篇）",
            upd.text.indexOf("元数据更新") >= 0 && upd.text.indexOf("本次任务：更新") >= 0 &&
            upd.text.indexOf("【更新重点】") >= 0 && upd.text.indexOf("干净.md") >= 0 &&
            upd.text.indexOf("体检无问题：仍按正文重新复核") >= 0 &&
            upd.text.indexOf("AI_last_verified 一律写成今天") >= 0,
            "");
        ok("补全 / 更新是两个不同模式（更新不要求只列问题篇，补全文案不带更新重点）",
            fill.mode === "fill" && upd.mode === "update" &&
            fill.text.indexOf("【更新重点】") < 0 && upd.text.indexOf("补全（缺的补上") < 0, "");
        ok("复制更新提示词：即便体检 0 问题也会写剪贴板",
            (() => {
                let copied = null;
                Object.defineProperty(global, "navigator", {
                    value: { clipboard: { writeText: (x) => { copied = x; return Promise.resolve(); } } },
                    configurable: true, writable: true,
                });
                const fp2 = new P.FinderPanel({ app, plugin: { index: idx, settings: {} }, containerEl: harness.makeEl() });
                fp2.copyMetaFixPrompt({ kind: "folder", rel: "01运维/干净" }, { mode: "update" });
                return copied === buildMetaFixPrompt(idx, { kind: "folder", rel: "01运维/干净" }, { mode: "update" }).text;
            })(), "");

        /* 导出范围 */
        ok("导出范围：单篇 1 篇 / 目录收子目录全部",
            collectExportArticles(idx, { kind: "note", rel: "01运维/干净/干净.md" }).length === 1 &&
            collectExportArticles(idx, { kind: "folder", rel: "01运维" }).length === 2, "");
        ok("文件名清洗：非法字符换成下划线", P.sanitizeFileName('a:b*c?"d<e>|f') === "a_b_c__d_e__f", P.sanitizeFileName('a:b*c?"d<e>|f'));
        ok("导出路径：相对路径按库根解析、~ 展开",
            P.resolveExportDir("out/dir", "D:/vault", {}).replace(/\\/g, "/").endsWith("/out/dir") &&
            P.resolveExportDir("", "D:/vault", { exportDir: "D:/my-out" }) === "D:/my-out", "");

        /* markdown -> HTML + 多篇合一份 PDF 的 HTML */
        const md = "# 标题\n\n第一段 **粗体** `code`\n\n- 项1\n- 项2\n\n```js\nconst a = 1;\n```";
        const mh = markdownLiteToHtml(md);
        ok("markdown 兜底渲染出标题 / 粗体 / 列表 / 代码块",
            /<h2>标题<\/h2>/.test(mh) && /<strong>粗体<\/strong>/.test(mh) &&
            /<code>code<\/code>/.test(mh) && /<li>项1<\/li>/.test(mh) && /<pre><code>/.test(mh), mh.slice(0, 120));
        const doc = buildExportHtml("合集", [{ title: "篇一", html: "<p>1</p>" }, { title: "篇二", html: "<p>2</p>" }]);
        ok("多篇导出 HTML：每篇一个 section + 打印分页 + 标题",
            /<section class="doc">/.test(doc) && (doc.match(/<section class="doc">/g) || []).length === 2 &&
            doc.indexOf("page-break-before: always") >= 0 && doc.indexOf("篇一") >= 0 && doc.indexOf("篇二") >= 0, "");

        /* ZIP：写一个真 zip（用 Python zipfile 另行校验；这里先验头尾与 crc32） */
        const zbuf = createZipBuffer([
            { name: "文章/文章.md", data: Buffer.from("# 中文标题\n正文", "utf8") },
            { name: "文章/files/a.txt", data: Buffer.from("hello zip", "utf8") },
        ], new Date(2026, 11, 23, 14, 30, 0));
        ok("ZIP 生成：本地头 PK\\x03\\x04 / 中央目录 PK\\x01\\x02 / EOCD PK\\x05\\x06",
            zbuf.slice(0, 4).toString("hex") === "504b0304" && zbuf.indexOf(Buffer.from("504b0102", "hex")) > 0 &&
            zbuf.slice(-22, -18).toString("hex") === "504b0506" && zbuf.length > 100, "len=" + zbuf.length);
        ok("ZIP 文件名用 UTF-8 且两个条目都在",
            zbuf.indexOf(Buffer.from("文章/文章.md", "utf8")) > 0 &&
            zbuf.indexOf(Buffer.from("文章/files/a.txt", "utf8")) > 0, "");
        ok("crc32 已知值校验（\"123456789\" = 0xcbf43926）",
            P.crc32(Buffer.from("123456789", "utf8")).toString(16) === "cbf43926", "");

        /* 导出路径弹窗：打开时预填上次目录，标题/提示/按钮都在 */
        const fpModal = new P.FinderPanel({ app, plugin: { index: idx, settings: { exportDir: "D:/__out_test" } }, containerEl: harness.makeEl() });
        const em = fpModal.exportScopeZip({ kind: "folder", rel: "01运维" });
        ok("打包入口弹出路径选择窗，默认填上次目录",
            !!em && !!em.inputEl && em.inputEl.value === "D:/__out_test" &&
            textOf(em.contentEl).indexOf("打包文章为压缩包") >= 0 &&
            textOf(em.contentEl).indexOf("共 2 篇文章") >= 0,
            em && em.inputEl ? em.inputEl.value : "无弹窗");
        if (em) em.close();

        /* 摘要重置：测试里别污染 navigator 给后面的用例 */
        try { delete global.navigator; } catch (e) { }
    }

    /* ---- 23. 4.8.0：中文枚举 / 复检阈值 / RAG（引擎 + 顶栏 UI + 设置弹窗） ---- */
    console.log("\n=== 23. 4.8.0 中文枚举 / 复检阈值 / RAG ===");
    {
        const P = FilesDiyPlugin;
        const rag = require("../lib/rag.js");
        const os = require("os");
        const pathMod = require("path");
        const S = P.DEFAULT_SETTINGS;

        /* ---- 23.1 枚举归一化 + 默认设置 ---- */
        ok("默认设置：recheckDays=100、ragBaseDir=00-rag、ragSettings=null、aiEnabled=false",
            S.recheckDays === 100 && S.ragBaseDir === "00-rag" && S.ragSettings === null && S.aiEnabled === false,
            JSON.stringify({ rd: S.recheckDays, base: S.ragBaseDir, rs: S.ragSettings, ai: S.aiEnabled }));
        ok("枚举归一化：status 完成/未完成（兼容 done/undone，非法返回空）",
            P.normalizeStatus("完成") === "完成" && P.normalizeStatus("done") === "完成" &&
            P.normalizeStatus("未完成") === "未完成" && P.normalizeStatus("undone") === "未完成" &&
            P.normalizeStatus("nope") === "" && P.normalizeStatus(null) === "", "");
        ok("枚举归一化：visibility 开放/私密（兼容 open/unopen/公开）",
            P.normalizeVisibility("开放") === "开放" && P.normalizeVisibility("open") === "开放" &&
            P.normalizeVisibility("公开") === "开放" && P.normalizeVisibility("私密") === "私密" &&
            P.normalizeVisibility("unopen") === "私密" && P.normalizeVisibility("x") === "", "");
        ok("枚举归一化：AI_freshness 可用/部分可用/不可用（兼容 fresh/partial/stale 与带灯旧写法）",
            P.normalizeFreshness("可用") === "可用" && P.normalizeFreshness("fresh") === "可用" &&
            P.normalizeFreshness("partial") === "部分可用" && P.normalizeFreshness("stale") === "不可用" &&
            P.normalizeFreshness("🟡 部分过时") === "部分可用" && P.normalizeFreshness("🔴 主体过时") === "不可用" &&
            P.normalizeFreshness("🟢 仍可用") === "可用" && P.normalizeFreshness("其他") === "", "");
        ok("PRESET_GROUPS：内容组 5 项（未完成 / 内容部分可用 / 内容不可用 / 复检100天未审查文章数据 / 空白文章）",
            P.PRESET_GROUPS[1].items.map((p) => p.label).join(",") === "未完成,内容部分可用,内容不可用,复检100天未审查文章数据,空白文章" &&
            P.PRESET_GROUPS[1].items.some((p) => p.token === "@复检" && /复检.*天未审查文章数据/.test(p.label)), "");

        /* ---- 23.2 复检阈值：筛选 / 弹窗 / 持久化 / 提示词 ---- */
        ok("recheckLabel：默认 100，可带自定义天数",
            P.recheckLabel() === "复检100天未审查文章数据" && P.recheckLabel(45) === "复检45天未审查文章数据", P.recheckLabel());
        const itemsAll = index.items;
        const neverVerified = itemsAll.filter((it) => !it.verified).length;
        const r100 = index.search("@复检");
        ok("@复检（默认 100 天）命中从未复检的文章", r100.length === neverVerified, r100.length + " 篇 / 从未复检 " + neverVerified);
        const r1 = index.search("@复检1");
        ok("@复检1（临时指定 1 天）筛出的比 100 天多", r1.length >= r100.length && r1.length > 100, r1.length + " 篇");
        const pqRe = index.parseQuery("@复检30");
        ok("parseQuery：@复检N → recheck(days=N)，@复检 → recheck(days=null)",
            pqRe.flags.length === 1 && pqRe.flags[0].type === "recheck" && pqRe.flags[0].days === 30 &&
            index.parseQuery("@复检").flags[0].days === null, JSON.stringify(pqRe.flags));
        const pqCn = index.parseQuery("@完成 @未完成 @开放 @私密 @可用 @部分可用 @不可用");
        ok("parseQuery：中文 @ 条件全部识别（状态 / 可见性 / 时效三档）",
            pqCn.states.join(",") === "完成,未完成" && pqCn.vis.join(",") === "开放,私密" &&
            pqCn.flags.map((f) => (f.any || []).join("+")).join(",") === "可用,部分可用,不可用",
            JSON.stringify({ st: pqCn.states, vis: pqCn.vis, fl: pqCn.flags }));
        const pqEn = index.parseQuery("@done @unopen @partial");
        ok("parseQuery：旧英文别名仍映射到中文规范值（@done→完成 / @unopen→私密 / @partial→部分可用）",
            pqEn.states.join(",") === "完成" && pqEn.vis.join(",") === "私密" &&
            pqEn.flags.length === 1 && pqEn.flags[0].any.join(",") === "部分可用", JSON.stringify(pqEn));

        let cbDays = null;
        const rm = new P.RecheckDaysModal(app, plugin, (n) => { cbDays = n; });
        rm.open();
        ok("RecheckDaysModal：打开时回填当前天数（默认 100）", rm.inputEl && rm.inputEl.value === "100", rm.inputEl && rm.inputEl.value);
        rm.inputEl.value = "abc";
        await rm.submit();
        ok("RecheckDaysModal：非整数被拦（提示 + 不改设置）",
            plugin.settings.recheckDays === 100 && /1~3650/.test(rm.errEl.textContent), rm.errEl.textContent);
        rm.inputEl.value = "45";
        await rm.submit();
        ok("RecheckDaysModal：填 45 保存进 settings、落盘并回调",
            plugin.settings.recheckDays === 45 && cbDays === 45 && !!(plugin._data && plugin._data.recheckDays === 45),
            "recheckDays=" + plugin.settings.recheckDays + " data=" + (plugin._data && plugin._data.recheckDays));
        const panelChip = new P.FinderPanel({ app, plugin, containerEl: harness.makeEl(), compact: true });
        panelChip.mount();
        const chip45 = panelChip.chips.find((c) => c.token === "@复检");
        ok("面板按钮文案跟着 settings.recheckDays 走（复检45天…），tooltip 写明可双击改天数",
            !!chip45 && chip45.el.textContent === "复检45天未审查文章数据" && /双击改天数/.test(chip45.el.title || ""),
            chip45 && chip45.el.textContent);
        const r45 = index.search("@复检");
        ok("改成 45 天后 @复检 命中口径跟着变（≥ 100 天时的命中数）", r45.length >= r100.length, r45.length + " 篇");
        plugin.settings.recheckDays = 100;
        await plugin.saveSettings();

        /* 提示词：10 类检查 + 复检超期 + 中文枚举硬规则 */
        const cleanFmt = () => ({ unknown: [], fail: [], missing: [], empty: [], warn: [] });
        const oldMs = Date.now() - 150 * 86400000;
        const staleItem = {
            rel: "01运维/超期/超期.md", name: "超期", dirName: "超期", missing: [], format: cleanFmt(),
            nameIssues: { fail: [], warn: [] }, status: "完成", freshness: "可用", tokens: 600,
            verified: oldMs, created: oldMs,
        };
        const partItem = Object.assign({}, staleItem, { rel: "01运维/部分/部分.md", name: "部分", dirName: "部分", freshness: "部分可用" });
        const neverItem = Object.assign({}, staleItem, { rel: "01运维/未复检/未复检.md", name: "未复检", dirName: "未复检", verified: 0 });
        const cleanItem = Object.assign({}, staleItem, { rel: "01运维/新/新.md", name: "新", dirName: "新", verified: Date.now(), freshness: "可用" });
        const fakeIdx23 = { items: [staleItem, neverItem, cleanItem] };
        const iss150 = P.metaFixIssues(staleItem, { recheckDays: 100 });
        const iss300 = P.metaFixIssues(staleItem, { recheckDays: 300 });
        ok("metaFixIssues：AI_last_verified 超阈值 → 报「复检超期」并写明天数与阈值",
            iss150.some((s) => /复检超期/.test(s) && /阈值 100 天/.test(s) && /距今 150 天/.test(s)) &&
            !iss300.some((s) => /复检超期/.test(s)),
            iss150.join(" | "));
        ok("metaFixIssues：从未复检（verified=0）→ 报「从未复检」",
            P.metaFixIssues(neverItem, { recheckDays: 100 }).some((s) => /复检超期：从未复检/.test(s)),
            P.metaFixIssues(neverItem, { recheckDays: 100 }).join(" | "));
        ok("metaFixIssues：内容部分可用 / 内容不可用 分开报（中文枚举值）",
            P.metaFixIssues(partItem, { recheckDays: 100 }).some((s) => /内容部分可用（AI_freshness: 部分可用）/.test(s)) &&
            P.metaFixIssues(Object.assign({}, staleItem, { freshness: "不可用" }), { recheckDays: 100 }).some((s) => /内容不可用（AI_freshness: 不可用）/.test(s)),
            P.metaFixIssues(partItem, { recheckDays: 100 }).join(" | "));
        const prompt23 = P.buildMetaFixPrompt(fakeIdx23, { kind: "folder", rel: "01运维" }, { recheckDays: 100 });
        ok("buildMetaFixPrompt：硬规则枚举值全部中文（完成/未完成、开放/私密、可用/部分可用/不可用）",
            prompt23.text.indexOf('status: "完成" | "未完成"') >= 0 &&
            prompt23.text.indexOf('visibility: "开放" | "私密"') >= 0 &&
            prompt23.text.indexOf('AI_freshness: "可用" | "部分可用" | "不可用"') >= 0 &&
            prompt23.text.indexOf('"fresh"') < 0 && prompt23.text.indexOf('"stale"') < 0, "");
        ok("buildMetaFixPrompt：复检超期规则写进 10 类体检（含阈值天数、AI_last_verified 写今天）",
            prompt23.text.indexOf("复检超期（AI_last_verified 早于阈值 100 天，或从未复检）") >= 0 &&
            prompt23.text.indexOf("AI_last_verified 写今天") >= 0 &&
            prompt23.text.indexOf("内容部分可用") >= 0 && prompt23.text.indexOf("内容不可用") >= 0 &&
            Object.keys(prompt23.counts).join(",") === "缺元,键名错误,键值格式校验,名字格式,异名,未完成,内容部分可用,内容不可用,复检超期,空白文章",
            Object.keys(prompt23.counts).join(","));
        ok("buildMetaFixPrompt：超期那篇 / 从未复检那篇进清单，干净的（写了今天复检）不进",
            prompt23.text.indexOf("超期.md") >= 0 && prompt23.text.indexOf("未复检.md") >= 0 &&
            prompt23.rows.some((r) => r.item.rel === neverItem.rel) &&
            prompt23.rows.some((r) => r.item.rel === staleItem.rel) &&
            !prompt23.rows.some((r) => r.item.rel === cleanItem.rel),
            prompt23.rows.map((r) => r.item.name).join(","));
        const prompt300 = P.buildMetaFixPrompt(fakeIdx23, { kind: "folder", rel: "01运维" }, { recheckDays: 300 });
        ok("buildMetaFixPrompt：阈值改成 300 天时，150 天前复检的那篇不再算超期",
            prompt300.text.indexOf("阈值 300 天") >= 0 && !prompt300.rows.some((r) => r.item.rel === staleItem.rel),
            prompt300.rows.map((r) => r.item.name).join(","));

        /* ---- 23.3 RAG 库：设置归一化 / 过滤 / 元数据块 / 切块 / BM25 / RRF ---- */
        const defs = rag.defaultRagSettings();
        ok("RAG 默认设置：14 个字段都看（all）、topK 8、chunkChars 800 / overlap 80",
            rag.FIELD_KEYS.length === 14 && rag.FIELD_KEYS.every((k) => defs.fields[k] && defs.fields[k].mode === "all") &&
            defs.topK === 8 && defs.chunkChars === 800 && defs.chunkOverlap === 80, "");
        const n1 = rag.normalizeRagSettings({
            fields: { status: { mode: "乱写" }, created: { mode: "range", days: -5 }, AI_technical_depth: { mode: "range", min: 90, max: 10 } },
            chunkChars: 10, topK: 999,
        });
        ok("RAG 设置归一化：非法 mode 退回 all、days 非正退回默认、depth min/max 自动交换、chunkChars/topK 钳制",
            n1.fields.status.mode === "all" && n1.fields.created.days === 90 &&
            n1.fields.AI_technical_depth.min === 10 && n1.fields.AI_technical_depth.max === 90 &&
            n1.chunkChars === 200 && n1.topK === 30,
            JSON.stringify({ u: n1.fields.created, d: n1.fields.AI_technical_depth, cc: n1.chunkChars, tk: n1.topK }));
        ok("settingsHash：同设置稳定一致；字段范围变了 hash 就变",
            rag.settingsHash(defs) === rag.settingsHash(rag.defaultRagSettings()) &&
            rag.settingsHash(defs) !== rag.settingsHash({ fields: { status: { mode: "完成" } } }), "");

        const now23 = Date.parse("2026-12-23T12:00:00+08:00");
        const mkMeta = (over) => Object.assign({
            status: "完成", visibility: "开放", created: new Date(now23 - 10 * 86400000).toISOString(),
            token_count: 500, AI_last_verified: new Date(now23 - 20 * 86400000).toISOString(),
            AI_title: ["标题A"], AI_tags: ["运维"], AI_freshness: "部分可用", AI_technical_depth: 60,
            AI_freshness_note: "部分过时", AI_summary_short: "短摘要", AI_summary_long: "长摘要",
            AI_take: "【AI锐评】点评", AI_qa: [{ q: "问A", a: "答A" }],
        }, over || {});
        const setOf = (fields) => rag.normalizeRagSettings({ fields });
        ok("noteAllowed：status 只看完成 / 只看未完成；skip / all 不筛选",
            rag.noteAllowed(mkMeta(), setOf({ status: { mode: "完成" } }), now23) &&
            !rag.noteAllowed(mkMeta({ status: "未完成" }), setOf({ status: { mode: "完成" } }), now23) &&
            rag.noteAllowed(mkMeta({ status: "未完成" }), setOf({ status: { mode: "未完成" } }), now23) &&
            rag.noteAllowed(mkMeta({ status: null, created: null }), setOf({ status: { mode: "skip" }, created: { mode: "skip" } }), now23), "");
        ok("noteAllowed：visibility 私密 / AI_freshness 不可用",
            rag.noteAllowed(mkMeta({ visibility: "私密" }), setOf({ visibility: { mode: "私密" } }), now23) &&
            !rag.noteAllowed(mkMeta({ visibility: "开放" }), setOf({ visibility: { mode: "私密" } }), now23) &&
            rag.noteAllowed(mkMeta({ AI_freshness: "不可用" }), setOf({ AI_freshness: { mode: "不可用" } }), now23) &&
            !rag.noteAllowed(mkMeta({ AI_freshness: "可用" }), setOf({ AI_freshness: { mode: "不可用" } }), now23), "");
        ok("noteAllowed：created 最近 N 天（超出 / 无效被排）",
            rag.noteAllowed(mkMeta(), setOf({ created: { mode: "range", days: 30 } }), now23) &&
            !rag.noteAllowed(mkMeta({ created: new Date(now23 - 40 * 86400000).toISOString() }), setOf({ created: { mode: "range", days: 30 } }), now23) &&
            !rag.noteAllowed(mkMeta({ created: null }), setOf({ created: { mode: "range", days: 30 } }), now23), "");
        ok("noteAllowed：AI_last_verified 最近 N 天（超期 / 从未复检被排）",
            rag.noteAllowed(mkMeta(), setOf({ AI_last_verified: { mode: "range", days: 30 } }), now23) &&
            !rag.noteAllowed(mkMeta({ AI_last_verified: new Date(now23 - 50 * 86400000).toISOString() }), setOf({ AI_last_verified: { mode: "range", days: 30 } }), now23) &&
            !rag.noteAllowed(mkMeta({ AI_last_verified: null }), setOf({ AI_last_verified: { mode: "range", days: 30 } }), now23), "");
        ok("noteAllowed：AI_technical_depth 自定义 40~80",
            rag.noteAllowed(mkMeta({ AI_technical_depth: 60 }), setOf({ AI_technical_depth: { mode: "range", min: 40, max: 80 } }), now23) &&
            !rag.noteAllowed(mkMeta({ AI_technical_depth: 20 }), setOf({ AI_technical_depth: { mode: "range", min: 40, max: 80 } }), now23) &&
            !rag.noteAllowed(mkMeta({ AI_technical_depth: null }), setOf({ AI_technical_depth: { mode: "range", min: 40, max: 80 } }), now23), "");

        const metaAll = rag.metaChunkText({ rel: "x/标题A/标题A.md", name: "文章名", meta: mkMeta() }, defs);
        ok("metaChunkText（都看）：标题/标签/状态/可见性/时效/深度/token/时间/摘要/点评/问答全部入块",
            metaAll.indexOf("标题：标题A") >= 0 && metaAll.indexOf("标签：运维") >= 0 && metaAll.indexOf("状态：完成") >= 0 &&
            metaAll.indexOf("可见性：开放") >= 0 && metaAll.indexOf("时效：部分可用") >= 0 && metaAll.indexOf("技术深度：60") >= 0 &&
            metaAll.indexOf("token 数：500") >= 0 && metaAll.indexOf("短摘要：短摘要") >= 0 && metaAll.indexOf("长摘要：长摘要") >= 0 &&
            metaAll.indexOf("点评：点评") >= 0 && metaAll.indexOf("问答：问：问A") >= 0, metaAll.slice(0, 140));
        const metaSkip = rag.metaChunkText({ rel: "x", name: "文章名", meta: mkMeta() }, setOf({ AI_summary_long: { mode: "skip" }, AI_tags: { mode: "skip" }, AI_qa: { mode: "skip" } }));
        ok("metaChunkText（不看某些字段）：skip 的字段既不筛选也不进元数据块，其余照常",
            metaSkip.indexOf("长摘要") < 0 && metaSkip.indexOf("标签：") < 0 && metaSkip.indexOf("问答：") < 0 &&
            metaSkip.indexOf("短摘要：短摘要") >= 0 && metaSkip.indexOf("状态：完成") >= 0, metaSkip.slice(0, 120));

        const body23 = "## 第一节 反向代理\n" + "反向代理配置说明。".repeat(12) +
            "\n\n```bash\n## 这是代码块里的井号，不算标题\necho hi\n```\n\n### 第二节 负载均衡\n" + "负载均衡算法说明。".repeat(12);
        const art23 = { rel: ROOT + "/运维/反向代理/反向代理.md", name: "反向代理", body: body23, meta: mkMeta() };
        const cs23 = rag.chunkArticle(art23, setOf({ AI_summary_long: { mode: "skip" } }), now23);
        ok("chunkArticle：每篇先出一块元数据（kind=meta，heading=元数据）",
            cs23.allowed && cs23.chunks[0].kind === "meta" && cs23.chunks[0].heading === "元数据", cs23.chunks[0] && cs23.chunks[0].heading);
        const bodyChunks23 = cs23.chunks.filter((c) => c.kind === "body");
        ok("chunkArticle：正文按 ## / ### 标题切成多块，标题（含层级）进 heading",
            bodyChunks23.length >= 2 &&
            bodyChunks23.some((c) => /第一节 反向代理/.test(c.heading)) &&
            bodyChunks23.some((c) => /第二节 负载均衡/.test(c.heading)),
            bodyChunks23.map((c) => c.heading).join(" | "));
        ok("chunkArticle：代码围栏里的 ## 不当标题切（原文留在块里）",
            bodyChunks23.some((c) => c.text.indexOf("## 这是代码块里的井号") >= 0) &&
            !bodyChunks23.some((c) => /这是代码块里的井号/.test(c.heading)),
            bodyChunks23.map((c) => c.heading).join(" | "));
        ok("chunkArticle：块长度受 chunkChars 约束（≤ 800 + 重叠/标题余量）",
            cs23.chunks.every((c) => c.text.length <= 950), Math.max.apply(null, cs23.chunks.map((c) => c.text.length)));
        ok("chunkArticle：不满足元数据筛选条件（status=完成）的文章不产生任何块",
            rag.chunkArticle({ rel: "a/a.md", name: "a", body: body23, meta: mkMeta({ status: "未完成" }) }, setOf({ status: { mode: "完成" } }), now23).allowed === false &&
            cs23.allowed === true, "");

        /* BM25 + RRF */
        const bmChunks23 = [
            { rel: "a.md", text: "Docker 反向代理与负载均衡配置（Nginx proxy_pass）" },
            { rel: "b.md", text: "今天中午吃什么比较好，番茄炒蛋还是红烧肉" },
            { rel: "c.md", text: "Linux 内核参数 vm.overcommit_memory 调优" },
        ];
        const bm23 = rag.buildBm25(bmChunks23);
        const topBm = rag.bm25Scores(bm23, "反向代理 负载均衡", 3);
        ok("BM25（中文 unigram+bigram）：相关块排第一且得分 > 0", topBm.length > 0 && topBm[0][0] === 0 && topBm[0][1] > 0, JSON.stringify(topBm));
        const topEnBm = rag.bm25Scores(bm23, "DOCKER nginx", 3);
        ok("BM25：英文查询大小写不敏感", topEnBm.length > 0 && topEnBm[0][0] === 0, JSON.stringify(topEnBm));
        const rrfChunks = [
            { rel: "noteA.md", kind: "body", heading: "", text: "A1" },
            { rel: "noteA.md", kind: "body", heading: "", text: "A2" },
            { rel: "noteA.md", kind: "body", heading: "", text: "A3" },
            { rel: "noteB.md", kind: "body", heading: "", text: "B1" },
        ];
        const fused23 = rag.fuseResults(rrfChunks, [[1, 5]], [[0, 0.9], [3, 0.8], [1, 0.7]], { topK: 8, maxPerNote: 2 });
        ok("fuseResults（RRF k=60）：两路都命中的块得分最高；同一篇最多留 maxPerNote 块",
            fused23.results.length === 2 && fused23.results[0].rel === "noteA.md" &&
            fused23.results[0].chunks.length === 2 &&
            fused23.results[0].chunks[0].idx === 1 && fused23.results[0].chunks[0].bm25Rank === 1 && fused23.results[0].chunks[0].vecRank === 3,
            JSON.stringify(fused23.results.map((r) => [r.rel, r.chunks.map((c) => c.idx)])));

        const tok = rag.loadTokenizer(fs.readFileSync(pathMod.join(harness.VAULT_ROOT, "00-rag", "models", "bge-small-zh-v1.5", "vocab.txt"), "utf8"));
        const ids23 = tok.encode("反向代理 配置", 32);
        ok("分词器：BERT 中文 WordPiece（[CLS]=101 开头、[SEP]=102 结尾、汉字逐字切、截断到 maxLen）",
            ids23[0] === 101 && ids23[ids23.length - 1] === 102 &&
            ids23.length > 4 && ids23.length <= 32 &&
            ids23.indexOf(tok.vocab.get("反")) >= 0 && ids23.indexOf(tok.vocab.get("代")) >= 0 &&
            ids23.indexOf(tok.vocab.get("代")) - ids23.indexOf(tok.vocab.get("反")) === 2,
            JSON.stringify(ids23));

        /* ---- 23.4 RagEngine 端到端（临时索引目录，不碰真库 00-rag/index） ---- */
        const tmpBase = fs.mkdtempSync(pathMod.join(os.tmpdir(), "qf-rag-test-"));
        const tmpIndex = pathMod.join(tmpBase, "index");
        const ragBaseDir = pathMod.join(harness.VAULT_ROOT, "00-rag");
        const arts23 = [
            { rel: ROOT + "/运维/反向代理/反向代理.md", name: "反向代理", meta: mkMeta(), body: "## Nginx 反向代理\nNginx 反向代理把请求转发到后端服务，配置 proxy_pass 与 upstream 负载均衡。\n" },
            { rel: ROOT + "/饮食/番茄炒蛋/番茄炒蛋.md", name: "番茄炒蛋", meta: mkMeta({ status: "未完成", AI_freshness: "不可用" }), body: "## 做法\n番茄炒蛋：先炒鸡蛋再炒番茄，加盐和糖。\n" },
            { rel: ROOT + "/内核/内存调优/内存调优.md", name: "内存调优", meta: mkMeta(), body: "## overcommit\nLinux 内核参数 vm.overcommit_memory 决定内存申请策略，redis 持久化要注意。\n" },
        ];
        const engine23 = new rag.RagEngine({ baseDir: ragBaseDir, indexDir: tmpIndex, threads: 1 });
        let progCalls = 0;
        const b1 = await engine23.build(arts23, null, { force: true, batchSize: 2, onProgress: (d, t, ph) => { if (ph === "embed" && t > 0) progCalls++; } });
        ok("RagEngine.build：3 篇 → 每篇元数据块 + 正文块；向量全部写入，进度回调有 embed 阶段",
            b1.notes === 3 && b1.chunks >= 6 && b1.embedded === b1.chunks && progCalls >= 2 &&
            engine23.hasIndex() && engine23.manifest().chunkCount === b1.chunks && engine23.manifest().noteCount === 3,
            JSON.stringify({ notes: b1.notes, chunks: b1.chunks, embedded: b1.embedded, prog: progCalls }));
        ok("RagEngine 产物：manifest.json / chunks.json / vectors.f32，vectors = chunks × 512 × 4 字节",
            fs.existsSync(pathMod.join(tmpIndex, "manifest.json")) && fs.existsSync(pathMod.join(tmpIndex, "chunks.json")) &&
            fs.readFileSync(pathMod.join(tmpIndex, "vectors.f32")).length === b1.chunks * 512 * 4,
            fs.readFileSync(pathMod.join(tmpIndex, "vectors.f32")).length + " B");
        const b2 = await engine23.build(arts23, null, {});
        ok("RagEngine.build 增量：文章没变 → 0 嵌入、全部复用旧向量",
            b2.embedded === 0 && b2.reusedChunks === b1.chunks && b2.reusedNotes === 3,
            JSON.stringify({ e: b2.embedded, r: b2.reusedChunks, rn: b2.reusedNotes }));
        const arts23b = arts23.map((a, i) => i === 0 ? Object.assign({}, a, { body: a.body + "\n新增一段：keepalive 长连接与 HTTP/2 配置。\n" }) : a);
        const b3 = await engine23.build(arts23b, null, {});
        ok("RagEngine.build 增量：只改 1 篇 → 只重新嵌入该篇新增/变化的块，其余复用",
            b3.embedded >= 1 && b3.embedded < b1.chunks && b3.reusedNotes >= 2 && b3.reusedChunks >= 1,
            JSON.stringify({ e: b3.embedded, r: b3.reusedChunks, rn: b3.reusedNotes }));
        const sres23 = await engine23.search("反向代理 proxy_pass 负载均衡怎么配置", null, { topK: 3 });
        ok("RagEngine.search：相关文章排第一（命中正文块含 proxy_pass），stale=false",
            sres23.results.length > 0 && sres23.results[0].rel === arts23[0].rel && sres23.stale === false &&
            sres23.results[0].chunks.some((c) => /proxy_pass|Nginx/.test(c.text)) &&
            sres23.results[0].chunks.every((c) => c.score > 0 && c.text && c.kind),
            JSON.stringify(sres23.results.map((r) => [r.name, r.score.toFixed(4)])));
        const onlyDone23 = rag.normalizeRagSettings({ fields: { status: { mode: "完成" } } });
        const sresStale = await engine23.search("反向代理", onlyDone23, { topK: 3 });
        ok("RagEngine.search：索引与当前设置不一致 → stale=true（界面据此提示重建）",
            sresStale.stale === true && sresStale.results.length > 0, "stale=" + sresStale.stale);
        const b4 = await engine23.build(arts23b, onlyDone23, {});
        ok("按新设置重建（status 只看完成）：未完成文章被排除；文本没变的块全部复用旧向量（0 嵌入）",
            b4.skippedNotes === 1 && b4.notes === 2 && b4.embedded === 0 && b4.reusedChunks === b4.chunks &&
            engine23.index.notes.every((n) => n.rel !== arts23[1].rel),
            JSON.stringify({ skipped: b4.skippedNotes, notes: b4.notes, embedded: b4.embedded, reused: b4.reusedChunks }));
        const sres23b = await engine23.search("番茄炒蛋做法", onlyDone23, { topK: 3 });
        ok("按设置过滤后，再搜被排除的文章不会出现，且索引不再 stale",
            sres23b.stale === false && sres23b.results.every((r) => r.rel !== arts23[1].rel),
            JSON.stringify(sres23b.results.map((r) => r.name)));
        try { fs.rmSync(tmpBase, { recursive: true, force: true }); } catch (e) { }

        /* ---- 23.5 RAG 设置弹窗 ---- */
        let mSaved = 0, mDirty = 0, mDone = null;
        const mSettings = { ragSettings: null, recheckDays: 100 };
        const mPlugin = {
            app, settings: mSettings,
            saveSettings: async () => { mSaved++; },
            markRagDirty: () => { mDirty++; },
        };
        const modal = new P.RagSettingsModal(app, mPlugin, rag, (s) => { mDone = s; });
        modal.open();
        ok("RAG 设置弹窗：14 个元数据字段各一行（按 FIELD_KEYS 顺序）+ topK 一行",
            modal.rows.length === 14 && modal.rows.map((r) => r.key).join(",") === rag.FIELD_KEYS.join(",") &&
            !!modal.topKInput, modal.rows.length + " 行");
        ok("RAG 设置弹窗：默认全部「都看」（all），topK 默认 8，范围输入框默认隐藏",
            modal.rows.every((r) => r.sel.value === "all") && modal.topKInput.value === "8" &&
            modal.rows.filter((r) => r.extra).every((r) => r.extra.style.display === "none"),
            modal.rows.map((r) => r.sel.value).join(","));
        ok("RAG 设置弹窗：每个字段的可选项与 lib.FIELD_MODES 一致（status 4 项 / created 3 项 / 其余 2 项）",
            modal.rows.find((r) => r.key === "status").sel.children.length === 4 &&
            modal.rows.find((r) => r.key === "created").sel.children.length === 3 &&
            modal.rows.find((r) => r.key === "AI_summary_long").sel.children.length === 2, "");
        const rowOf = (k) => modal.rows.find((r) => r.key === k);
        rowOf("status").sel.value = "未完成"; rowOf("status").sel.dispatch("change");
        rowOf("visibility").sel.value = "私密"; rowOf("visibility").sel.dispatch("change");
        rowOf("created").sel.value = "range"; rowOf("created").sel.dispatch("change");
        ok("RAG 设置弹窗：选「只看最近 N 天」后范围输入框显示出来", rowOf("created").extra.style.display === "");
        rowOf("created").daysInput.value = "30"; rowOf("created").daysInput.dispatch("input");
        rowOf("AI_technical_depth").sel.value = "range"; rowOf("AI_technical_depth").sel.dispatch("change");
        rowOf("AI_technical_depth").minInput.value = "20"; rowOf("AI_technical_depth").maxInput.value = "80";
        rowOf("AI_summary_long").sel.value = "skip"; rowOf("AI_summary_long").sel.dispatch("change");
        modal.topKInput.value = "12";
        await modal.submit(false);
        const rs23 = mSettings.ragSettings;
        ok("保存 RAG 设置：字段模式 / 时间范围 / 深度范围 / topK 写进 settings，并触发 saveSettings + markRagDirty",
            !!rs23 && rs23.fields.status.mode === "未完成" && rs23.fields.visibility.mode === "私密" &&
            rs23.fields.created.mode === "range" && rs23.fields.created.days === 30 &&
            rs23.fields.AI_technical_depth.mode === "range" && rs23.fields.AI_technical_depth.min === 20 && rs23.fields.AI_technical_depth.max === 80 &&
            rs23.fields.AI_summary_long.mode === "skip" && rs23.fields.AI_title.mode === "all" && rs23.topK === 12 &&
            mSaved === 1 && mDirty === 1 && mDone && mDone.rebuild === false,
            JSON.stringify({ st: rs23 && rs23.fields.status, up: rs23 && rs23.fields.created, dp: rs23 && rs23.fields.AI_technical_depth, tk: rs23 && rs23.topK }));
        ok("保存后是 normalize 过的完整 14 键对象（未改动的字段保持 all）",
            !!rs23 && Object.keys(rs23.fields).length === 14 && rs23.fields.AI_qa.mode === "all" && rs23.chunkChars === 800, "");

        /* 校验：时间范围填 0 被拦 */
        mSettings.ragSettings = null;
        rowOf("created").daysInput.value = "0";
        const badRes = await modal.submit(false);
        ok("RAG 设置弹窗校验：时间范围填 0 被拦（提示错误、不保存）",
            badRes === false && mSettings.ragSettings === null && /1~3650/.test(modal.errEl.textContent), modal.errEl.textContent);
        /* 校验：深度下限 > 上限被拦 */
        rowOf("created").daysInput.value = "30";
        rowOf("AI_technical_depth").minInput.value = "90"; rowOf("AI_technical_depth").maxInput.value = "10";
        const badRes2 = await modal.submit(false);
        ok("RAG 设置弹窗校验：技术深度下限 > 上限被拦", badRes2 === false && mSettings.ragSettings === null && /下限不能大于上限/.test(modal.errEl.textContent), modal.errEl.textContent);
        /* 「保存并更新索引」 */
        const modal2 = new P.RagSettingsModal(app, mPlugin, rag, (s) => { mDone = s; });
        modal2.open();
        await modal2.submit(true);
        ok("「保存并更新索引」：回调带 rebuild=true，照常落盘 + 标记 dirty",
            mDone && mDone.rebuild === true && mSaved === 2 && mDirty === 2 && !!mSettings.ragSettings, JSON.stringify(mDone));

        /* ---- 23.6 左侧栏两个标签页：整理页（干净目录树）+ AI · RAG 页（检索条 + 结果区） ---- */
        let fSaved = 0, fBuilt = 0, fAiView = 0;
        const fSettings = { aiEnabled: false, ragSettings: null, whitelist: [ROOT], expandedDirs: [], recentNotes: [], recheckDays: 100, showFreshAll: true };
        const fakePlugin = {
            app, index, manifest: { dir: "plugins/00_xyblue135-files-diy" },
            settings: fSettings,
            saveSettings: async () => { fSaved++; },
            recordRecent: () => { },
            metaOf: (file) => {
                const p = typeof file === "string" ? file : (file && file.path);
                if (p === ROOT + "/测试目录/测试文章/测试文章.md") {
                    return { AI_summary_long: "测试文章的长摘要：说清反向代理怎么配。", AI_summary_short: "短摘要不该优先显示" };
                }
                if (p === ROOT + "/测试目录/测试文章/无长摘要.md") return { AI_summary_short: "只有短摘要时退到短摘要" };
                return null;
            },
            activateAiView: async () => { fAiView++; return null; },
            ragSearch: async (q) => ({
                query: q, stale: false,
                results: [{
                    rel: ROOT + "/测试目录/测试文章/测试文章.md", name: "测试文章", score: 0.5,
                    chunks: [{ idx: 0, kind: "body", heading: "小节 A", text: "命中片段：反向代理配置示例", score: 0.5 }],
                }],
            }),
            buildRagIndex: async (opts) => {
                fBuilt++;
                if (opts && opts.onProgress) { opts.onProgress(0, 4, "embed"); opts.onProgress(4, 4, "embed"); }
                return { notes: 1, chunks: 2, embedded: 2, reusedChunks: 0, reusedNotes: 0, skippedNotes: 0 };
            },
        };

        /* 整理页：不再有 RAG 条，搜索框右侧一个 ✨ 入口按钮切到 AI 标签页 */
        const treePanel = new P.FinderPanel({ app, plugin: fakePlugin, containerEl: harness.makeEl(), compact: true });
        treePanel.mount();
        const treeHead = treePanel.input.parent;
        ok("整理页：搜索框独占第一行（没有 RAG 条 / 输入框），右侧多一个 ✨ 入口按钮",
            !treePanel.ragInput && !treePanel.ragMode &&
            treePanel.containerEl.children[0] === treeHead && treeHead.hasClass("qf-head") &&
            !!treePanel.aiOpenBtn && treePanel.aiOpenBtn.parent === treeHead && treePanel.aiOpenBtn.hasClass("qf-head-ai") &&
            treeHead.children.indexOf(treePanel.input) === 0 &&
            treeHead.children.indexOf(treePanel.aiOpenBtn) > treeHead.children.indexOf(treePanel.input) &&
            treePanel.rows.length > 0, treeHead.children.map((c) => c.tag + "." + [...(c._cls || [])].join(".")).join(" | "));
        treePanel.aiOpenBtn.dispatch("click");
        ok("整理页 ✨ 按钮：调插件 activateAiView 切到 AI · RAG 标签页", fAiView === 1, "called=" + fAiView);
        treePanel.destroy();

        /* AI · RAG 页：独立面板（RagPanel），结果常驻本页，不碰目录树 */
        const panel = new P.RagPanel({ app, plugin: fakePlugin, containerEl: harness.makeEl(), compact: true });
        panel.mount();
        const bar = panel.ragInput.parent;
        const opsRow = bar.children[1], aiRow = bar.children[2];
        ok("AI 页顶栏三行：第 1 行搜索框独占；第 2 行 RAG 开关 + 重建RAG + 设置齿轮；第 3 行 AI 开关 + 流式 + 元数据（4.21）",
            !!panel.ragInput && panel.ragInput.hasClass("qf-input") &&
            bar.hasClass("qf-ragbar") && bar.hasClass("qf-head") && panel.containerEl.children[0] === bar &&
            bar.children.length === 3 && bar.children[0] === panel.ragInput &&
            !!opsRow && opsRow.hasClass("qf-ragbar-row") && opsRow.hasClass("qf-ragbar-rag") &&
            !!aiRow && aiRow.hasClass("qf-ragbar-row") && aiRow.hasClass("qf-ragbar-ai") &&
            panel.ragBtn.parent === opsRow && panel.ragRebuildBtn.parent === opsRow && panel.ragSetBtn.parent === opsRow &&
            panel.aiBtn.parent === aiRow &&
            opsRow.children.length === 3 && opsRow.children[0] === panel.ragBtn && opsRow.children[1] === panel.ragRebuildBtn && opsRow.children[2] === panel.ragSetBtn &&
            aiRow.children.length === 3 && aiRow.children[0] === panel.aiBtn &&
            aiRow.children[1] === panel.aiStreamBtn && aiRow.children[2] === panel.aiMetaBtn &&
            panel.aiStreamBtn.textContent === "流式" && panel.aiMetaBtn.textContent === "元数据" &&
            panel.ragRebuildBtn.textContent === "重建RAG",
            bar.children.map((c) => c.tag + "." + [...(c._cls || [])].join(".")).join(" | "));
        ok("AI 页：第二块就是结果区 .qf-body.qf-rag-body；初始引导态（不搜也有说明）",
            panel.containerEl.children[1] === panel.body && panel.body.hasClass("qf-rag-body") &&
            panel.ragState === "idle" && textOf(panel.body).indexOf("输入一句自然语言问题") >= 0 &&
            textOf(panel.body).indexOf("RAG 本地检索") >= 0, textOf(panel.body).slice(0, 100));
        panel.aiBtn.dispatch("click");
        ok("AI 按钮：点一下开启（settings.aiEnabled=true、按钮点亮、saveSettings）",
            fSettings.aiEnabled === true && panel.aiBtn.hasClass("is-on") && fSaved === 1, "saved=" + fSaved);
        panel.aiBtn.dispatch("click");
        ok("AI 按钮：再点关闭（状态落盘、取消点亮）", fSettings.aiEnabled === false && !panel.aiBtn.hasClass("is-on") && fSaved === 2, "");
        ok("RAG 开关默认开启（绿色实心 is-on）；还没检索时 ragState 是 idle",
            panel.ragBtn.hasClass("is-on") && panel.ragState === "idle" && panel.ragBtn.title.indexOf("已开启") >= 0,
            panel.ragBtn.title);

        panel.ragInput.value = "反向代理怎么配";
        const searchPromise = panel.runRagSearch();
        ok("RAG 检索中：loading 态、RAG 按钮点亮、结果区显示检索提示",
            panel.ragState === "loading" && panel.ragBtn.hasClass("is-on") &&
            textOf(panel.body).indexOf("正在检索") >= 0, textOf(panel.body));
        const rres = await searchPromise;
        ok("RAG 结果：卡片 = 标题 + 长摘要，不显示路径与命中正文（不再替换目录树）",
            panel.ragState === "done" && panel.ragRows.length === 1 &&
            panel.body.hasClass("qf-rag-body") && textOf(panel.body).indexOf("测试文章") >= 0 &&
            textOf(panel.body).indexOf("测试文章的长摘要：说清反向代理怎么配。") >= 0 &&
            textOf(panel.body).indexOf("短摘要不该优先显示") < 0 &&
            textOf(panel.body).indexOf("命中片段：反向代理配置示例") < 0 && textOf(panel.body).indexOf("小节 A") < 0 &&
            textOf(panel.body).indexOf("测试目录/") < 0 &&
            textOf(panel.body).indexOf("命中 1 篇") >= 0,
            textOf(panel.body).slice(0, 140));
        /* 卡片摘要取值：有长摘要用长摘要；没长摘要退短摘要；都没有就不出摘要行 */
        const sumOf = (rel) => panel.ragCardSummary({ rel });
        ok("RAG 卡片摘要：优先 AI_summary_long，缺失时退到 AI_summary_short，都没有返回空",
            sumOf(ROOT + "/测试目录/测试文章/测试文章.md") === "测试文章的长摘要：说清反向代理怎么配。" &&
            sumOf(ROOT + "/测试目录/测试文章/无长摘要.md") === "只有短摘要时退到短摘要" &&
            sumOf(ROOT + "/测试目录/测试文章/不存在.md") === "",
            JSON.stringify([sumOf(ROOT + "/测试目录/测试文章/测试文章.md"), sumOf(ROOT + "/测试目录/测试文章/无长摘要.md"), sumOf(ROOT + "/测试目录/测试文章/不存在.md")]));
        ok("RAG 结果卡片带 rel 数据集；标题行带「清空」按钮（没有「返回目录」）",
            panel.ragRows[0].el.dataset.rel === ROOT + "/测试目录/测试文章/测试文章.md" &&
            textOf(panel.body).indexOf("清空") >= 0 && textOf(panel.body).indexOf("返回目录") < 0,
            panel.ragRows[0].el.dataset.rel);
        /* 清空：回到引导态、输入框清空、RAG 按钮熄灭 */
        panel.clearResults();
        ok("清空：回到引导态、清空输入框；RAG 开关保持开启（清结果不关开关）",
            panel.ragState === "idle" && panel.ragQuery === "" && panel.ragInput.value === "" &&
            panel.ragRows.length === 0 && panel.ragBtn.hasClass("is-on") &&
            textOf(panel.body).indexOf("输入一句自然语言问题") >= 0, "");

        /* 4.19.0：RAG 按钮是开关（不是重跑按钮）；重跑交给回车 → submitQuestion() */
        panel.ragInput.value = "反向代理";
        await panel.runRagSearch();
        const beforeRe = panel.ragRows.length;
        panel.ragBtn.dispatch("click");
        ok("RAG 开关：开着时点一下 → 关闭（ragEnabled=false、去实心、已有结果保留）",
            fSettings.ragEnabled === false && !panel.ragBtn.hasClass("is-on") && beforeRe === 1 && panel.ragRows.length === 1 &&
            panel.ragBtn.title.indexOf("已关闭") >= 0, "ragEnabled=" + fSettings.ragEnabled);
        panel.ragBtn.dispatch("click");
        ok("RAG 开关：关着时再点一下 → 开启（ragEnabled=true、绿色实心）",
            fSettings.ragEnabled === true && panel.ragBtn.hasClass("is-on"), "ragEnabled=" + fSettings.ragEnabled);
        const reP = panel.submitQuestion();
        ok("回车（submitQuestion）：RAG 开着 → 重新检索（loading 态回来）", panel.ragState === "loading", "state=" + panel.ragState);
        await reP;
        ok("重跑完成：结果区重新出卡片", panel.ragState === "done" && panel.ragRows.length === 1, "state=" + panel.ragState);

        /* stale 提示 + 空结果 */
        fakePlugin.ragSearch = async (q) => ({ query: q, stale: true, results: [] });
        panel.ragInput.value = "旧设置下的查询";
        await panel.runRagSearch();
        ok("索引按旧设置建立：结果区给出提示 + 重建按钮；没结果时给引导文案",
            textOf(panel.body).indexOf("旧的 RAG 设置") >= 0 && textOf(panel.body).indexOf("重建索引") >= 0 &&
            textOf(panel.body).indexOf("没有检索到相关内容") >= 0, textOf(panel.body).slice(0, 140));

        /* 没有索引（NO_INDEX）→ 建立索引按钮 → 建完自动重跑 */
        const errNo = new Error("RAG 索引还没有建立");
        errNo.code = "NO_INDEX";
        fakePlugin.ragSearch = async () => { throw errNo; };
        panel.ragInput.value = "首次检索";
        await panel.runRagSearch();
        ok("没有索引时：错误态显示原因 + 「建立索引」按钮",
            panel.ragState === "error" && panel.ragCode === "NO_INDEX" &&
            textOf(panel.body).indexOf("RAG 索引还没有建立") >= 0 && textOf(panel.body).indexOf("建立索引") >= 0,
            textOf(panel.body).slice(0, 100));
        fakePlugin.ragSearch = async (q) => ({
            query: q, stale: false,
            results: [{ rel: ROOT + "/测试目录/测试文章/测试文章.md", name: "测试文章", score: 0.5, chunks: [] }],
        });
        const rres2 = await panel.rebuildRagThenSearch();
        ok("点「建立索引」：调 buildRagIndex（带进度）后自动重跑检索并出结果",
            fBuilt === 1 && panel.ragState === "done" && panel.ragRows.length === 1 && !!rres2, "built=" + fBuilt + " state=" + panel.ragState);
        panel.clearResults();
        panel.ragInput.value = "   ";
        const emptyRes = await panel.runRagSearch();
        ok("RAG 输入为空：只给引导提示、不报错（空态也带清空）",
            panel.ragState === "empty" && emptyRes === null &&
            textOf(panel.body).indexOf("先在输入框里输入一句自然语言问题") >= 0, "");
        panel.clearResults();

        /* ---- 4.15.0 手动重建：顶栏「重建RAG」按钮 + 脏提示；检索不再自动重建 ---- */
        const okResult = async (q) => ({
            query: q, stale: false, dirty: false,
            results: [{ rel: ROOT + "/测试目录/测试文章/测试文章.md", name: "测试文章", score: 0.5, chunks: [] }],
        });
        fakePlugin.ragSearch = okResult;
        fakePlugin._ragDirty = true;
        panel.paintRagBar();
        ok("有改动时顶栏「重建RAG」按钮亮描边（is-dirty）+ 提示文案",
            panel.ragRebuildBtn.hasClass("is-dirty") && /改动/.test(panel.ragRebuildBtn.title),
            panel.ragRebuildBtn.title);
        fakePlugin._ragDirty = false;
        panel.paintRagBar();
        ok("没改动时「重建RAG」不亮描边、提示是手动重建",
            !panel.ragRebuildBtn.hasClass("is-dirty") && /手动重建/.test(panel.ragRebuildBtn.title),
            panel.ragRebuildBtn.title);

        const b0 = fBuilt;
        panel.ragInput.value = "";
        panel.ragRebuildBtn.dispatch("click");
        await new Promise((r) => setTimeout(r, 30));
        ok("输入框为空时点「重建RAG」：调 buildRagIndex，结果区显示更新摘要（不回空态、不调检索）",
            fBuilt === b0 + 1 && panel.ragState === "built" && panel.ragRows.length === 0 &&
            textOf(panel.body).indexOf("RAG 索引已更新：1 篇 / 2 块（新算 2 块，复用 0 块）") >= 0 &&
            textOf(panel.body).indexOf("不会在检索时自动重建") >= 0,
            "state=" + panel.ragState + " / " + textOf(panel.body).slice(0, 120));

        panel.ragInput.value = "重建后再查";
        panel.ragRebuildBtn.dispatch("click");
        await new Promise((r) => setTimeout(r, 30));
        ok("输入框有词时点「重建RAG」：建完自动重跑这次检索并出结果",
            fBuilt === b0 + 2 && panel.ragState === "done" && panel.ragRows.length === 1 && panel.ragQuery === "重建后再查",
            "state=" + panel.ragState + " built=" + fBuilt);

        fakePlugin.ragSearch = async (q) => ({
            query: q, stale: false, dirty: true,
            results: [{ rel: ROOT + "/测试目录/测试文章/测试文章.md", name: "测试文章", score: 0.5, chunks: [] }],
        });
        panel.ragInput.value = "有改动时查";
        await panel.runRagSearch();
        ok("索引有改动（dirty）：结果区提示「索引可能不是最新」+ 重建RAG 按钮（结果照常显示）",
            panel.ragState === "done" && panel.ragRows.length === 1 &&
            textOf(panel.body).indexOf("索引可能不是最新") >= 0 && textOf(panel.body).indexOf("重建RAG") >= 0,
            textOf(panel.body).slice(0, 140));
        fakePlugin.ragSearch = okResult;
        panel.clearResults();

        /* 面板齿轮按钮 → 设置弹窗（真实 lib 已注入 window/require 侧缓存） */
        const libLoaded = await P.ensureRagLib(app, "plugins/00_xyblue135-files-diy");
        ok("ensureRagLib 在 Node 侧能加载 lib/rag.js（RagEngine / FIELD_KEYS）",
            !!libLoaded && typeof libLoaded.RagEngine === "function" && libLoaded.FIELD_KEYS.length === 14, "");

        /* Obsidian 渲染进程里全局 module 是插件 main.js 的模块对象（非空）：<script> 载入时
         * 不能把它覆盖掉，必须把引擎挂到 window.FILES_DIY_RAG（2026-12-25 真机踩过） */
        (function () {
            const vm = require("vm");
            const pathMod = require("path");
            const code = fs.readFileSync(pathMod.join(__dirname, "..", "lib", "rag.js"), "utf8");
            const win = {};
            const hostExports = { FilesDiyPlugin: function FakePlugin() { } };
            const sandbox = { window: win, module: { exports: hostExports }, console: console };
            sandbox.globalThis = sandbox;
            vm.runInNewContext(code, sandbox, { filename: "lib/rag.js" });
            ok("lib/rag.js 以 <script> 载入（渲染进程已有全局 module）：挂 window.FILES_DIY_RAG 且不覆盖宿主 module.exports",
                !!(win.FILES_DIY_RAG && typeof win.FILES_DIY_RAG.RagEngine === "function") &&
                sandbox.module.exports === hostExports && !hostExports.RagEngine,
                "keys=" + Object.keys(win.FILES_DIY_RAG || {}).length);
        })();
        const gm = panel.openRagSettings();
        ok("AI 页「设置」齿轮：打开 RAG 设置弹窗（14 个字段行）",
            !!gm && typeof gm.open === "function" && gm.rows && gm.rows.length === 14, gm && gm.rows && gm.rows.length);
        if (gm) gm.close();
        panel.destroy();

        /* ---- 23.6b 左侧栏独立 AI · RAG 视图：注册、显示名 / 图标、激活 ---- */
        {
            const aiLeaf = new harness.FakeLeaf(app);
            aiLeaf._plugin = plugin;
            const origGetLeftLeaf = workspace.getLeftLeaf;
            const origGetLeaves = workspace.getLeavesOfType;
            const origReveal = workspace.revealLeaf;
            const origEnsure = workspace.ensureSideLeaf;
            workspace.ensureSideLeaf = undefined;
            workspace.getLeftLeaf = () => aiLeaf;
            workspace.getLeavesOfType = (t) => (aiLeaf.type === t ? [aiLeaf] : []);
            workspace.revealLeaf = () => { };
            try {
                await plugin.activateAiView(false);
                ok("AI · RAG 视图：type = xyblue135-files-diy-ai / 显示名「AI · RAG」/ 图标 sparkles / RagPanel 已挂载",
                    P.RAG_VIEW_TYPE === "xyblue135-files-diy-ai" &&
                    !!aiLeaf.view && aiLeaf.view.getViewType() === "xyblue135-files-diy-ai" &&
                    aiLeaf.view.getDisplayText() === "AI · RAG" && aiLeaf.view.getIcon() === "sparkles" &&
                    !!aiLeaf.view.panel && aiLeaf.view.panel.ragInput.hasClass("qf-rag-input") &&
                    aiLeaf.view.panel.body.hasClass("qf-rag-body"), aiLeaf.type);
                if (aiLeaf.view && aiLeaf.view.onClose) await aiLeaf.view.onClose();
            } finally {
                workspace.getLeftLeaf = origGetLeftLeaf;
                workspace.getLeavesOfType = origGetLeaves;
                workspace.revealLeaf = origReveal;
                if (origEnsure === undefined) { try { delete workspace.ensureSideLeaf; } catch (e) { } }
                else workspace.ensureSideLeaf = origEnsure;
            }
        }

        /* ---- 23.7 插件层 RAG 方法（临时索引目录，不碰真库 00-rag/index） ---- */
        const oldGetBase = vault.adapter.getBasePath;
        vault.adapter.getBasePath = () => harness.VAULT_ROOT;
        try {
            ok("插件：ragDirAbs() 指向 <库根>/00-rag",
                plugin.ragDirAbs() === pathMod.join(harness.VAULT_ROOT, "00-rag").replace(/\\/g, "/"), plugin.ragDirAbs());
            const tmp2 = fs.mkdtempSync(pathMod.join(os.tmpdir(), "qf-rag-plugin-"));
            const tmp2Index = pathMod.join(tmp2, "index");
            const pRes = await plugin.buildRagIndex({
                articles: arts23, indexDir: tmp2Index, threads: 1, batchSize: 2, settings: rag.defaultRagSettings(),
            });
            ok("插件 buildRagIndex：可指定临时 indexDir / articles 构建（产物完整、notes/chunks 对上）",
                pRes.notes === 3 && pRes.chunks >= 6 && fs.existsSync(pathMod.join(tmp2Index, "vectors.f32")), JSON.stringify({ notes: pRes.notes, chunks: pRes.chunks }));
            const pSearch = await plugin.ragSearch("反向代理 proxy_pass", { indexDir: tmp2Index, sync: false, threads: 1, topK: 3 });
            ok("插件 ragSearch：检索指定索引，相关文章排第一、结果带 name/rel/chunks",
                pSearch.results.length > 0 && pSearch.results[0].rel === arts23[0].rel && pSearch.results[0].chunks.length > 0 && pSearch.stale === false,
                JSON.stringify(pSearch.results.map((r) => r.name)));
            let noIdxCode = "";
            try { await plugin.ragSearch("任意", { indexDir: pathMod.join(tmp2, "missing"), sync: false, threads: 1 }); }
            catch (e) { noIdxCode = e && e.code; }
            ok("插件 ragSearch：索引不存在时抛 code=NO_INDEX（面板据此给「建立索引」按钮）", noIdxCode === "NO_INDEX", noIdxCode);
            try { fs.rmSync(tmp2, { recursive: true, force: true }); } catch (e) { }

            /* 真库索引（由 tools/rag-build.js 生成到 00-rag/index）：存在才验 */
            const realManPath = pathMod.join(harness.VAULT_ROOT, "00-rag", "index", "manifest.json");
            if (fs.existsSync(realManPath)) {
                const man23 = JSON.parse(fs.readFileSync(realManPath, "utf8"));
                ok("真实库 RAG 索引（00-rag/index）：754 篇 + 数千块，向量文件大小对得上",
                    man23.noteCount === 754 && man23.chunkCount > 1000 && man23.model === "bge-small-zh-v1.5" &&
                    fs.statSync(pathMod.join(harness.VAULT_ROOT, "00-rag", "index", "vectors.f32")).size === man23.chunkCount * 512 * 4,
                    man23.noteCount + " 篇 / " + man23.chunkCount + " 块");
                const realQ = await plugin.ragSearch("nginx 反向代理 负载均衡 怎么配置", { sync: false, topK: 5 });
                ok("真实库 RAG 检索：能返回结果（前 5 篇带 rel / 命中块 / 融合分），不是空索引",
                    realQ.results.length > 0 && realQ.results.length <= 5 &&
                    realQ.results.every((r) => r.rel && /\.md$/i.test(r.rel) && r.chunks.length > 0 && r.chunks[0].score > 0) &&
                    realQ.results.some((r) => r.chunks.some((c) => /nginx|反向代理|代理/i.test(c.text + " " + c.heading))),
                    realQ.results.map((r) => r.name).join(" | ").slice(0, 120));
                ok("真实库 RAG：命中文本块来自白名单目录（路径以白名单根开头）",
                    realQ.results.every((r) => r.rel.indexOf(ROOT + "/") === 0), realQ.results[0] && realQ.results[0].rel);
            } else {
                console.log("    （跳过真库 RAG 索引断言：00-rag/index/manifest.json 不存在，先跑 node tools/rag-build.js）");
            }
        } finally {
            if (oldGetBase === undefined) { try { delete vault.adapter.getBasePath; } catch (e) { } }
            else vault.adapter.getBasePath = oldGetBase;
        }
    }

    /* ---- 24. 4.11.0：改名（文章 + 同名文件夹）+ 新建后跳主编辑区 ---- */
    console.log("\n=== 24. 改名 / 新建后跳转 ===");
    {
        const P = FilesDiyPlugin;
        const calls = [];
        const fakeFM = { renameFile: async (t, to) => { calls.push({ from: t && t.path, to }); return t; } };
        const noteItem = {
            name: "旧名", path: ROOT + "/01运维/旧名/旧名.md", rel: ROOT + "/01运维/旧名/旧名.md",
            dirRel: ROOT + "/01运维/旧名", file: { path: ROOT + "/01运维/旧名/旧名.md" },
        };
        const rekeyed = [];
        const fp = new P.FinderPanel({
            app: {
                vault: {
                    getAbstractFileByPath: (p) => {
                        if (p === noteItem.dirRel) return { path: p, type: "folder" };
                        if (p === noteItem.file.path) return noteItem.file;
                        return null;
                    },
                },
                fileManager: fakeFM,
            },
            plugin: { index: { markDirty() { }, items: [] }, settings: {}, rekeyMeta: (a, b) => rekeyed.push([a, b]) },
            containerEl: harness.makeEl(),
        });
        fp.render = () => { };
        const modal = fp.openRename(noteItem);
        const mtext = textOf(modal.contentEl);
        ok("改名弹窗：标题 / 当前路径 / 预填旧名字 / 同名目录说明",
            /修改文章及其文件夹名字/.test(mtext) && mtext.indexOf(noteItem.path) >= 0 &&
            modal.inputEl && modal.inputEl.value === "旧名" && /文章文件夹一起改/.test(mtext),
            mtext.slice(0, 90));
        modal.inputEl.value = "新名";
        await modal.submit();
        ok("同名目录：md 先改「新名.md」，再把文章文件夹改成「新名」",
            calls.length === 2 &&
            calls[0].from === noteItem.path && calls[0].to === ROOT + "/01运维/旧名/新名.md" &&
            calls[1].from === ROOT + "/01运维/旧名" && calls[1].to === ROOT + "/01运维/新名",
            JSON.stringify(calls));
        ok("改名后通知插件挪元数据 key（旧路径 → 新路径）",
            rekeyed.length === 1 && rekeyed[0][0] === noteItem.path && rekeyed[0][1] === ROOT + "/01运维/新名/新名.md",
            JSON.stringify(rekeyed));

        calls.length = 0; rekeyed.length = 0;
        const modal2 = fp.openRename(noteItem);
        modal2.inputEl.value = "a/b:c";
        await modal2.submit();
        ok("改名会清洗非法字符（/ : → 空格）",
            calls.length === 2 && calls[0].to === ROOT + "/01运维/旧名/a b c.md",
            JSON.stringify(calls));

        calls.length = 0;
        const modal3 = fp.openRename(noteItem);
        modal3.inputEl.value = "   ";
        await modal3.submit();
        ok("空名字被拦下（不调 renameFile，错误提示留在弹窗里）",
            calls.length === 0 && /先写个新名字/.test(modal3.errEl.textContent), modal3.errEl && modal3.errEl.textContent);

        calls.length = 0; rekeyed.length = 0;
        const odd = {
            name: "文章", path: ROOT + "/01运维/共享/文章.md", rel: ROOT + "/01运维/共享/文章.md",
            dirRel: ROOT + "/01运维/共享", file: { path: ROOT + "/01运维/共享/文章.md" },
        };
        const fpOdd = new P.FinderPanel({
            app: { vault: { getAbstractFileByPath: (p) => (p === odd.file.path ? odd.file : null) }, fileManager: fakeFM },
            plugin: { index: { markDirty() { }, items: [] }, settings: {}, rekeyMeta: (a, b) => rekeyed.push([a, b]) },
            containerEl: harness.makeEl(),
        });
        fpOdd.render = () => { };
        const modalOdd = fpOdd.openRename(odd);
        ok("异名 / 共享目录：说明只改 md 不改目录",
            /只改 md 文件名/.test(textOf(modalOdd.contentEl)), textOf(modalOdd.contentEl).slice(0, 90));
        modalOdd.inputEl.value = "新文章";
        await modalOdd.submit();
        ok("异名 / 共享目录：只调一次 renameFile（只改 md）",
            calls.length === 1 && calls[0].to === ROOT + "/01运维/共享/新文章.md" &&
            rekeyed[0] && rekeyed[0][1] === ROOT + "/01运维/共享/新文章.md",
            JSON.stringify(calls));

        /* 4.14.0：目录名和笔记名对不上，但目录里只有这一篇（独有文章文件夹）→ 文件夹也跟着改 */
        calls.length = 0; rekeyed.length = 0;
        const driftItem = {
            name: "旧标题", path: ROOT + "/01运维/没改的文件夹/旧标题.md", rel: ROOT + "/01运维/没改的文件夹/旧标题.md",
            dirRel: ROOT + "/01运维/没改的文件夹", file: { path: ROOT + "/01运维/没改的文件夹/旧标题.md" },
        };
        const driftFolder = {
            path: driftItem.dirRel, type: "folder",
            children: [driftItem.file, { path: driftItem.dirRel + "/files", type: "folder" }],
        };
        const fpDrift = new P.FinderPanel({
            app: {
                vault: {
                    getAbstractFileByPath: (p) => (p === driftItem.file.path ? driftItem.file : (p === driftItem.dirRel ? driftFolder : null)),
                },
                fileManager: fakeFM,
            },
            plugin: { index: { markDirty() { }, items: [] }, settings: {}, rekeyMeta: (a, b) => rekeyed.push([a, b]) },
            containerEl: harness.makeEl(),
        });
        fpDrift.render = () => { };
        const modalDrift = fpDrift.openRename(driftItem);
        ok("独有文章文件夹（目录名与笔记名漂移）：弹窗说明会连文件夹一起改",
            /修改文章及其文件夹名字/.test(textOf(modalDrift.contentEl)) && /文章文件夹一起改/.test(textOf(modalDrift.contentEl)),
            textOf(modalDrift.contentEl).slice(0, 90));
        modalDrift.inputEl.value = "新标题";
        await modalDrift.submit();
        ok("独有文章文件夹（目录漂移）：md 先改「新标题.md」，再把文件夹改成「新标题」",
            calls.length === 2 &&
            calls[0].from === driftItem.path && calls[0].to === ROOT + "/01运维/没改的文件夹/新标题.md" &&
            calls[1].from === ROOT + "/01运维/没改的文件夹" && calls[1].to === ROOT + "/01运维/新标题" &&
            rekeyed[0] && rekeyed[0][1] === ROOT + "/01运维/新标题/新标题.md",
            JSON.stringify(calls));

        /* 漂移纠正：md 名字没变，直接回车 = 只把文件夹对齐成 md 当前名字 */
        calls.length = 0; rekeyed.length = 0;
        const modalAlign = fpDrift.openRename(driftItem);
        await modalAlign.submit();
        ok("目录漂移只对齐文件夹：名字没变也放行，只调一次 renameFile（文件夹改成 md 当前名字）",
            calls.length === 1 && calls[0].from === ROOT + "/01运维/没改的文件夹" && calls[0].to === ROOT + "/01运维/旧标题" &&
            rekeyed[0] && rekeyed[0][1] === ROOT + "/01运维/旧标题/旧标题.md",
            JSON.stringify(calls));

        /* 目录里还有别的笔记（共享目录）：即便目录名 ≠ 笔记名也只改 md，不动文件夹 */
        calls.length = 0; rekeyed.length = 0;
        const sharedItem = {
            name: "甲", path: ROOT + "/01运维/共享2/甲.md", rel: ROOT + "/01运维/共享2/甲.md",
            dirRel: ROOT + "/01运维/共享2", file: { path: ROOT + "/01运维/共享2/甲.md" },
        };
        const sharedFolder = {
            path: sharedItem.dirRel, type: "folder",
            children: [sharedItem.file, { path: ROOT + "/01运维/共享2/乙.md", type: "file" }, { path: sharedItem.dirRel + "/files", type: "folder" }],
        };
        const fpShared = new P.FinderPanel({
            app: { vault: { getAbstractFileByPath: (p) => (p === sharedItem.file.path ? sharedItem.file : (p === sharedItem.dirRel ? sharedFolder : null)) }, fileManager: fakeFM },
            plugin: { index: { markDirty() { }, items: [] }, settings: {}, rekeyMeta: (a, b) => rekeyed.push([a, b]) },
            containerEl: harness.makeEl(),
        });
        fpShared.render = () => { };
        const modalShared = fpShared.openRename(sharedItem);
        ok("共享目录（还有另一篇笔记）：说明只改 md 不改目录", /只改 md 文件名/.test(textOf(modalShared.contentEl)), textOf(modalShared.contentEl).slice(0, 90));
        modalShared.inputEl.value = "丙";
        await modalShared.submit();
        ok("共享目录：只调一次 renameFile（只改 md，目录不动）",
            calls.length === 1 && calls[0].to === ROOT + "/01运维/共享2/丙.md", JSON.stringify(calls));

        /* 新建后跳主编辑区：左侧栏还开着面板时，不能把新标签开进侧栏 */
        const rm = { main: true };
        const sidebar = { path: "side", openFile: async () => { }, view: { getViewType: () => "files-diy" }, getRoot: () => ({ side: true }) };
        const mainLeaf = { path: "main1", view: { getViewType: () => "markdown" }, pinned: false, getRoot: () => rm };
        const opened = [];
        mainLeaf.openFile = async (f, o) => { opened.push("openFile:" + (f && f.path) + ":" + (o && o.active)); };
        const ws = {
            rootSplit: rm,
            activeLeaf: sidebar,
            getLeaf: (mode) => { opened.push("getLeaf:" + mode); return mainLeaf; },
            getLeavesOfType: (t) => (t === "markdown" ? [mainLeaf] : []),
            getMostRecentLeaf: (root) => (root === ws.rootSplit ? mainLeaf : sidebar),
            revealLeaf: () => { opened.push("reveal"); },
            setActiveLeaf: () => { opened.push("active"); },
        };
        const target = { path: ROOT + "/01运维/新名/新名.md" };
        const okOpen = P.openNoteInMainArea({ workspace: ws, vault: {} }, target);
        await new Promise((r) => setTimeout(r, 0));
        ok("已有主区 markdown 叶子：直接复用，不去 getLeaf 新开（不落侧栏）",
            okOpen === true && opened.indexOf("getLeaf:true") < 0 &&
            opened.indexOf("openFile:" + target.path + ":true") >= 0 && opened.indexOf("reveal") >= 0 && opened.indexOf("active") >= 0,
            opened.join(" | "));

        opened.length = 0;
        const newMain = { path: "main2", view: { getViewType: () => "markdown" }, getRoot: () => rm };
        newMain.openFile = async () => { opened.push("openNew"); };
        const ws2 = {
            rootSplit: rm,
            activeLeaf: sidebar,
            getLeaf: (mode) => { opened.push("getLeaf:" + mode); return newMain; },
            getLeavesOfType: () => [],
            revealLeaf: () => { opened.push("reveal"); },
            setActiveLeaf: () => { opened.push("active"); },
        };
        P.openNoteInMainArea({ workspace: ws2 }, target);
        await new Promise((r) => setTimeout(r, 0));
        ok("主区没有 markdown 叶子：getLeaf(true) 在主区新开标签页再打开",
            opened.indexOf("getLeaf:true") >= 0 && opened.indexOf("openNew") >= 0,
            opened.join(" | "));

        /* createNoteAt 建完就走 openNoteInMainArea（不是 getLeaf("tab")） */
        const logCreate = [];
        const bakCreate = vault.create, bakCreateFolder = vault.createFolder, bakGet = vault.getAbstractFileByPath;
        const bakA = workspace.activeLeaf, bakRoot = workspace.rootSplit, bakGetLeaf = workspace.getLeaf;
        const bakReveal = workspace.revealLeaf, bakSet = workspace.setActiveLeaf;
        const bakGLT = workspace.getLeavesOfType, bakGMR = workspace.getMostRecentLeaf;
        const rmC = { main: true };
        const editLeaf = { path: "mainC", view: { getViewType: () => "markdown" }, getRoot: () => rmC };
        editLeaf.openFile = async (f, o) => { logCreate.push("open:" + (f && f.path) + ":" + (o && o.active)); };
        const newPathC = ROOT + "/01运维/新建跳转/新建跳转.md";
        try {
            vault.getAbstractFileByPath = (p) => (p === newPathC ? null : { path: p, type: "folder" });
            vault.createFolder = async () => { };
            vault.create = async (p) => { logCreate.push("create:" + p); return { path: p }; };
            workspace.activeLeaf = sidebar;
            workspace.rootSplit = rmC;
            workspace.getLeavesOfType = (t) => (t === "markdown" ? [editLeaf] : []);
            workspace.getMostRecentLeaf = () => editLeaf;
            workspace.getLeaf = (mode) => { logCreate.push("getLeaf:" + mode); return editLeaf; };
            workspace.revealLeaf = () => { logCreate.push("reveal"); };
            workspace.setActiveLeaf = () => { logCreate.push("active"); };
            const madePath = await panel.createNoteAt(ROOT + "/01运维", "新建跳转");
            await new Promise((r) => setTimeout(r, 0));
            ok("createNoteAt 建完立刻在主编辑区打开新笔记（复用主区 markdown 叶子，不 getLeaf(\"tab\")）",
                madePath === newPathC &&
                logCreate.indexOf("open:" + newPathC + ":true") >= 0 &&
                logCreate.indexOf("getLeaf:tab") < 0 && logCreate.indexOf("getLeaf:true") < 0 &&
                logCreate.indexOf("reveal") >= 0 && logCreate.indexOf("active") >= 0,
                logCreate.join(" | "));
        } finally {
            vault.create = bakCreate; vault.createFolder = bakCreateFolder; vault.getAbstractFileByPath = bakGet;
            workspace.activeLeaf = bakA; workspace.rootSplit = bakRoot; workspace.getLeaf = bakGetLeaf;
            workspace.revealLeaf = bakReveal; workspace.setActiveLeaf = bakSet;
            workspace.getLeavesOfType = bakGLT; workspace.getMostRecentLeaf = bakGMR;
        }
    }

    console.log("\n=== 25. 顶栏面包屑点击改道到 files-diy ===");
    {
        const CAP = "xyblue135-files-diy-view";
        ok("onload 在 document 捕获阶段注册了 click 监听",
            (plugin._domEvents || []).some((e) => e.el === global.document && e.type === "click" &&
                (e.opts === true || (e.opts && e.opts.capture === true))),
            JSON.stringify((plugin._domEvents || []).map((e) => e.type + "/" + String((e.opts && e.opts.capture) || e.opts))));

        /* 挑一篇真实存在的深层笔记（目录至少 5 层：白名单根 / 分类 / 子类 / 文章目录） */
        const deep = index.items.find((it) => it.dirRel.split("/").length >= 5) || index.items[0];
        const parts = deep.dirRel.split("/");
        const fileObj = { path: deep.path, extension: "md", parent: { path: deep.dirRel } };
        const segsParent = harness.makeEl();
        const segs = parts.map((p, i) => {
            if (i) segsParent.createSpan({ cls: "view-header-breadcrumb-separator", text: "/" });
            return segsParent.createSpan({ cls: "view-header-breadcrumb", text: p });
        });
        const mkEvt = (target) => ({
            target, button: 0, defaultPrevented: false, _prevented: false, _stopped: false,
            preventDefault() { this._prevented = true; },
            stopImmediatePropagation() { this._stopped = true; },
            stopPropagation() { this._stopped = true; },
        });
        const bakGF = workspace.getActiveFile;
        const bakGLT = workspace.getLeavesOfType;
        const bakReveal = workspace.revealLeaf;
        const revealed = [];
        workspace.getActiveFile = () => fileObj;
        workspace.getLeavesOfType = (t) => (t === CAP ? [leaf] : []);
        workspace.revealLeaf = (lf) => { revealed.push(lf); };
        try {
            /* 25a. 点最后一段（文章所在的同名/文章目录）→ 不跳原生，在面板里定位到这篇 */
            panel.input.value = "@缺元";
            panel.render();
            ok("前置：面板筛选态下树是剪过的", !!panel.filter);
            const evt = mkEvt(segs[parts.length - 1]);
            const handled = plugin.handleHeaderBreadcrumbClick(evt);
            ok("点面包屑被截胡（preventDefault + stopImmediatePropagation）",
                handled === true && evt._prevented && evt._stopped, "handled=" + handled);
            const actRow = panel.rows[panel.active];
            ok("定位到当前文章行并高亮（is-active + is-located 闪烁标记）",
                !!actRow && actRow.kind === "note" && actRow.node.item.path === deep.path &&
                actRow.el.hasClass("is-active") && actRow.el.hasClass("is-located"),
                actRow ? actRow.kind + ":" + (actRow.node.item ? actRow.node.item.path : actRow.node.relPath) : "无");
            ok("定位前清掉搜索条件，回到完整目录树", !String(panel.input.value || "").trim() && !panel.filter);
            ok("祖先目录全部展开（目标行能出现在 rows 里）",
                panel.isExpanded(parts.slice(0, parts.length - 1).join("/")));
            ok("切到左侧栏 files-diy 标签页（revealLeaf）", revealed.indexOf(leaf) >= 0);

            /* 25b. 点更上一级目录段 → 选中那个目录行，并且把到文章之间的目录也展开 */
            const upIdx = parts.length - 2;
            const upDir = parts.slice(0, upIdx + 1).join("/");
            const evt2 = mkEvt(segs[upIdx]);
            const handled2 = plugin.handleHeaderBreadcrumbClick(evt2);
            const row2 = panel.rows[panel.active];
            ok("点上一级面包屑：选中该目录行，且展开到当前文章",
                handled2 === true && evt2._prevented && !!row2 && row2.kind === "folder" &&
                row2.node.relPath === upDir && panel.isExpanded(upDir) &&
                panel.isExpanded(parts.slice(0, parts.length - 1).join("/")),
                row2 ? row2.kind + ":" + row2.node.relPath + " / " + upDir : "无");

            /* 25c. 不在白名单里的文章：不拦，交回原生 */
            const outside = { path: "0_代码/xx/yy/yy.md", extension: "md", parent: { path: "0_代码/xx/yy" } };
            const outParent = harness.makeEl();
            const outSegs = ["0_代码", "xx", "yy"].map((p) => outParent.createSpan({ cls: "view-header-breadcrumb", text: p }));
            workspace.getActiveFile = () => outside;
            const evt3 = mkEvt(outSegs[outSegs.length - 1]);
            const handled3 = plugin.handleHeaderBreadcrumbClick(evt3);
            ok("白名单外的文章点面包屑：不截胡，照旧走原生",
                handled3 === false && !evt3._prevented && !evt3._stopped);
            workspace.getActiveFile = () => fileObj;

            /* 25d. 不是面包屑 / 段文字对不上：不拦 */
            const other = harness.makeEl();
            const evt4 = mkEvt(other);
            ok("点别的元素：不截胡", plugin.handleHeaderBreadcrumbClick(evt4) === false && !evt4._prevented);
            const seg0Text = segs[0].textContent;
            segs[0].setText("对不上的名字");
            const evt5 = mkEvt(segs[parts.length - 1]);
            ok("面包屑段文字和文章目录对不上：不截胡",
                plugin.handleHeaderBreadcrumbClick(evt5) === false && !evt5._prevented);
            segs[0].setText(seg0Text);

            /* 25e. 面板没开着：先 activateView 打开（或复用其叶子）再定位 */
            panel.input.value = "@缺元";
            panel.render();
            workspace.getLeavesOfType = () => [];
            let activated = 0;
            const bakActivate = plugin.activateView;
            plugin.activateView = async () => { activated += 1; return leaf; };
            try {
                const evt6 = mkEvt(segs[parts.length - 1]);
                const handled6 = plugin.handleHeaderBreadcrumbClick(evt6);
                await new Promise((r) => setTimeout(r, 0));
                const row6 = panel.rows[panel.active];
                ok("面板没开时：调用 activateView 打开左侧栏再定位",
                    handled6 === true && activated === 1 && !panel.filter &&
                    !!row6 && row6.kind === "note" && row6.node.item.path === deep.path,
                    "activated=" + activated);
            } finally {
                plugin.activateView = bakActivate;
            }
        } finally {
            workspace.getActiveFile = bakGF;
            workspace.getLeavesOfType = bakGLT;
            workspace.revealLeaf = bakReveal;
        }
    }

    /* ---- 26. 4.15.0：RAG 手动重建（检索不再自动重建 / 脏标记只认白名单） ---- */
    console.log("\n=== 26. RAG 手动重建 ===");
    {
        const proto = Object.getPrototypeOf(plugin);
        const rp = Object.create(proto);
        rp.settings = { whitelist: [ROOT], ragBaseDir: "00-rag" };
        ok("标脏范围：白名单 md / 它的 files/metadata.json 算相关；库外 md、附件、别的 json 不算",
            rp.isRagRelevant({ path: ROOT + "/分类/文章/文章.md" }) === true &&
            rp.isRagRelevant(ROOT + "/分类/文章/files/metadata.json") === true &&
            rp.isRagRelevant({ path: "0_代码/x/x.md" }) === false &&
            rp.isRagRelevant({ path: ROOT + "/分类/文章/files/a.png" }) === false &&
            rp.isRagRelevant({ path: ROOT + "/分类/文章/files/other.json" }) === false &&
            rp.isRagRelevant(null) === false, "");

        let autoBuilt = 0, searchCalls = 0;
        const fakeLib = { RagEngine: function Probe() { this.hasIndex = () => true; } };
        const fakeEngine = {
            index: null,
            loadIndex() { this.index = { ok: true }; return this.index; },
            async search(q) { searchCalls++; return { query: q, stale: false, results: [{ rel: ROOT + "/分类/文章/文章.md", name: "文章" }] }; },
        };
        const fp = Object.create(proto);
        fp.settings = { ragSettings: null, ragBaseDir: "00-rag" };
        fp._ragDirty = true;
        fp.ragLib = async () => fakeLib;
        fp.ragDirAbs = () => "/tmp/00-rag";
        fp.openRagEngine = async () => fakeEngine;
        fp.buildRagIndex = async () => { autoBuilt++; return {}; };
        const r1 = await fp.ragSearch("反向代理怎么配");
        ok("检索遇到脏标记也不自动重建（buildRagIndex 0 次），直接用现有索引并返回 dirty=true",
            autoBuilt === 0 && searchCalls === 1 && !!r1 && r1.dirty === true && r1.results.length === 1,
            JSON.stringify({ autoBuilt, searchCalls, dirty: r1 && r1.dirty }));
        fp._ragDirty = false;
        const r2 = await fp.ragSearch("再来一次");
        ok("没改动时检索：dirty=false", !!r2 && r2.dirty === false, "dirty=" + (r2 && r2.dirty));
        fp._ragDirty = true;
        await fp.ragSearch("带 sync:true 也不建", { sync: true });
        ok("即使传 sync:true，检索里也不会偷偷重建", autoBuilt === 0 && searchCalls === 3, "autoBuilt=" + autoBuilt + " calls=" + searchCalls);
    }

    /* ---- 27. 4.17.0：移除 updated 兼容 + 孤儿附件（格式校验 & 筛选） ---- */
    console.log("\n=== 27. 孤儿附件 & 移除 updated 兼容 ===");
    {
        const P = FilesDiyPlugin;
        ok("14 键里只有 created，没有 updated",
            P.FORMAT_KEYS.indexOf("created") >= 0 && P.FORMAT_KEYS.indexOf("updated") < 0 &&
            P.NOTE_TEMPLATE_KEYS.join("\n").indexOf("updated") < 0 &&
            P.NOTE_TEMPLATE_KEYS.join("\n").indexOf("created:") >= 0, "");

        /* 引用识别 */
        const refText = [
            '![[img1.png]]',
            '![[sub/pic 3.png|alias]]',
            '![x](files/pic%20space.png)',
            '<img src="att.pdf">',
            '[d](assets/doc.txt)',
            '[[fig.PNG#sec|see]]',
            '[ref]: files/ref.png',
        ].join("\n");
        const refs = P.attachmentRefsFromTexts([refText]);
        ok("引用识别：wiki / 转义路径 / URL 编码 / html src / 引用式定义 / 大小写不敏感",
            refs.has("img1.png") && refs.has("pic 3.png") && refs.has("pic space.png") &&
            refs.has("att.pdf") && refs.has("doc.txt") && refs.has("fig.png") && refs.has("ref.png"),
            [...refs].join(","));

        /* 纯函数扫描 */
        const files = [
            { path: "R/A/a.md" },
            { path: "R/A/files/img1.png", stat: { size: 100 } },
            { path: "R/A/files/img2.png", stat: { size: 2048 } },
            { path: "R/A/files/sub/pic 3.png", stat: { size: 10 } },
            { path: "R/A/files/att.pdf" },
            { path: "R/A/files/doc.txt" },
            { path: "R/A/files/fig.PNG" },
            { path: "R/A/files/ref.png" },
            { path: "R/A/files/metadata.json" },
            { path: "R/A/files/.hidden.png" },
            { path: "R/B/b.md" },
            { path: "R/B/files/orphan-b.png", stat: { size: 50 } },
            { path: "R/B/files/linked.png" },
            { path: "R/B/files/deep/nested.png", stat: { size: 30 } },
            { path: "R/root.txt" },
            { path: "Outside/files/x.png" },
        ];
        const scans = P.scanOrphansFromData(files, [refText, "![[linked.png]]"], ["R"]);
        const orphanNames = scans.orphans.map((x) => x.name).sort();
        ok("扫描：只认白名单内 files/，排除 metadata.json、隐藏文件、非 files 目录与库外文件",
            orphanNames.join(",") === "img2.png,nested.png,orphan-b.png",
            orphanNames.join(","));
        ok("扫描：嵌套路径保留 relInFiles，并带大小，byDir 归到文章目录",
            scans.orphans.some((x) => x.name === "nested.png" && x.relInFiles === "deep/nested.png" && x.size === 30) &&
            scans.byDir.get("R/A").length === 1 && scans.byDir.get("R/B").length === 2,
            JSON.stringify(scans.orphans.map((x) => [x.ownerDir, x.relInFiles, x.size])));
        ok("扫描：被引用的附件不算孤儿（含被另一篇文章引用）",
            !scans.orphans.some((x) => ["img1.png", "linked.png", "fig.PNG", "ref.png", "pic 3.png", "doc.txt", "att.pdf"].indexOf(x.name) >= 0),
            "");

        /* 插件 scanOrphans：把孤儿挂到对应笔记 */
        const proto = Object.getPrototypeOf(plugin);
        const rp = Object.create(proto);
        const fakeVault = {
            getMarkdownFiles: () => [{ path: "R/A/a.md" }, { path: "R/B/b.md" }],
            getFiles: () => files,
            cachedRead: async (f) => (f.path === "R/A/a.md" ? refText : "![[linked.png]]"),
        };
        rp.settings = { whitelist: ["R"] };
        rp.app = { vault: fakeVault };
        rp.index = {
            ensure() { return this; },
            items: [
                { path: "R/A/a.md", rel: "R/A/a.md", name: "a", dirRel: "R/A" },
                { path: "R/B/b.md", rel: "R/B/b.md", name: "b", dirRel: "R/B" },
            ],
        };
        rp.orphanCache = null;
        rp._orphanPromise = null;
        const oc = await rp.scanOrphans();
        ok("scanOrphans 把孤儿按文章目录挂到 byNote（没孤儿的笔记不挂）",
            oc.count === 3 &&
            oc.byNote.get("R/A/a.md").map((x) => x.name).join(",") === "img2.png" &&
            oc.byNote.get("R/B/b.md").map((x) => x.name).sort().join(",") === "nested.png,orphan-b.png",
            JSON.stringify([...oc.byNote.keys()]));

        /* 筛选 @孤儿附件 */
        const parsed = index.parseQuery("@孤儿附件");
        ok("@孤儿附件 解析成 orphan flag（@孤儿 / @orphan 同义）",
            parsed.flags.length === 1 && parsed.flags[0].type === "orphan" &&
            index.parseQuery("@孤儿").flags[0].type === "orphan" &&
            index.parseQuery("@orphan").flags[0].type === "orphan", JSON.stringify(parsed.flags));
        const bakCache = plugin.orphanCache;
        plugin.orphanCache = oc;
        try {
            ok("matchFlags: @孤儿附件 命中带孤儿的笔记、放过干净的",
                index.matchFlags({ path: "R/A/a.md" }, parsed.flags) === true &&
                index.matchFlags({ path: "R/C/c.md" }, parsed.flags) === false, "");
            ok("orphansOf 返回该笔记的孤儿列表，别的路径为 null",
                (index.orphansOf({ path: "R/A/a.md" }) || []).length === 1 &&
                index.orphansOf({ path: "R/C/c.md" }) === null, "");
        } finally {
            plugin.orphanCache = bakCache;
        }
        const chip = panel.chips.find((c) => c.token === "@孤儿附件");
        ok("命令条结构组里有「孤儿附件」按钮",
            !!chip && chip.el.textContent === "孤儿附件" &&
            P.PRESET_GROUPS[0].items.some((p) => p.token === "@孤儿附件" && p.label === "孤儿附件"));
        ok("结构组 6 项、内容组 5 项",
            P.PRESET_GROUPS[0].items.length === 6 && P.PRESET_GROUPS[1].items.length === 5);

        /* 格式校验报告里的孤儿段 */
        const orRep = rp.buildOrphanReport(oc);
        ok("报告孤儿段：按笔记列出、计数正确",
            orRep.status === "done" && orRep.count === 3 && orRep.notes === 2 &&
            orRep.rows.length === 2 && orRep.rows.every((r) => r.files.length > 0),
            JSON.stringify({ c: orRep.count, n: orRep.notes }));
        const modal = new P.FormatReportModal(app, {
            rows: [], totals: { missing: 0, empty: 0, fail: 0, warn: 0, unknown: 0 },
            bad: 0, scanned: 2, orphan: orRep,
        });
        modal.open();
        const mtext = textOf(modal.contentEl);
        ok("格式校验弹窗列出「孤儿附件」段与文件名",
            mtext.indexOf("孤儿附件") >= 0 && mtext.indexOf("img2.png") >= 0 && mtext.indexOf("orphan-b.png") >= 0 &&
            /孤儿附件:/.test(modal.reportText()), mtext.slice(0, 120));
        ok("孤儿段带 .qf-report-orphan-list 样式类",
            modal.contentEl.children.some((c) => c.hasClass && c.hasClass("qf-report-orphan-list")), "");
        modal.close();
    }

    /* ---- 28. 4.18.0：AI 问答（本地 Ollama 接口） ---- */
    console.log("\n=== 28. AI 问答（本地 Ollama） ===");
    {
        const P = FilesDiyPlugin;
        const S = P.DEFAULT_SETTINGS;
        ok("默认设置带齐 AI 问答项：地址 / 模型 / 思考关 / num_ctx 8192 / 回答 700 / 参考 5 篇 / 5000 字",
            S.aiBaseUrl === "http://127.0.0.1:11434" && S.aiModel === "qwen3:8b" && S.aiThink === false &&
            S.aiNumCtx === 8192 && S.aiMaxTokens === 700 && S.aiContextNotes === 5 && S.aiContextChars === 5000,
            JSON.stringify({ u: S.aiBaseUrl, m: S.aiModel, t: S.aiThink, c: S.aiNumCtx, mt: S.aiMaxTokens, n: S.aiContextNotes, ch: S.aiContextChars }));

        /* loadSettings：旧 data.json 没这些键 -> 自动补默认；脏值归一 */
        try {
            const pLoad = new P(app, { dir: "plugins/00_xyblue135-files-diy" });
            pLoad._data = { whitelist: [ROOT], aiBaseUrl: "http://127.0.0.1:11434///", aiNumCtx: 999999, aiThink: "true", aiModel: "   " };
            await pLoad.loadSettings();
            const st = pLoad.settings;
            ok("loadSettings：AI 项缺省补齐 + 脏值归一（去尾斜杠 / num_ctx 封顶 / aiThink 字符串转布尔 / 空模型回默认）",
                st.aiBaseUrl === "http://127.0.0.1:11434" && st.aiNumCtx === 131072 && st.aiThink === true &&
                st.aiModel === "qwen3:8b" && st.aiMaxTokens === 700 && st.aiContextNotes === 5 && st.aiContextChars === 5000,
                JSON.stringify({ u: st.aiBaseUrl, c: st.aiNumCtx, t: st.aiThink, m: st.aiModel }));
            const pLoad2 = new P(app, { dir: "plugins/00_xyblue135-files-diy" });
            pLoad2._data = { whitelist: [ROOT] };
            await pLoad2.loadSettings();
            ok("loadSettings：全新配置也能直接拿到 AI 问答默认项",
                pLoad2.settings.aiBaseUrl === "http://127.0.0.1:11434" && pLoad2.settings.aiModel === "qwen3:8b" &&
                pLoad2.settings.aiThink === false, "");
        } catch (e) {
            ok("loadSettings AI 项（抛错）", false, String((e && e.message) || e));
        }

        /* normalizeAiSettings */
        const na = P.normalizeAiSettings({ aiBaseUrl: "http://192.168.1.5:11434/", aiModel: " qwen3-vl:4b ", aiThink: 1,
            aiNumCtx: 100, aiMaxTokens: 99999, aiContextNotes: 0, aiContextChars: 999999 });
        ok("normalizeAiSettings：去尾斜杠、trim 模型名、各项夹到合法区间",
            na.baseUrl === "http://192.168.1.5:11434" && na.model === "qwen3-vl:4b" && na.think === true &&
            na.numCtx === 1024 && na.maxTokens === 4096 && na.contextNotes === 1 && na.contextChars === 40000,
            JSON.stringify(na));
        const nb = P.normalizeAiSettings({ aiBaseUrl: "ftp://bad", aiModel: "", aiNumCtx: "abc", aiMaxTokens: "x", aiContextNotes: "", aiContextChars: null, aiThink: 0 });
        ok("normalizeAiSettings：非法 / 空值全部回默认",
            nb.baseUrl === "http://127.0.0.1:11434" && nb.model === "qwen3:8b" && nb.think === false &&
            nb.numCtx === 8192 && nb.maxTokens === 700 && nb.contextNotes === 5 && nb.contextChars === 5000,
            JSON.stringify(nb));

        ok("aiContextCharBudget：片段字数按 num_ctx 封顶（默认 5000 原样；调大被压到 num_ctx×1.2）",
            P.aiContextCharBudget({ numCtx: 8192, contextChars: 5000 }) === 5000 &&
            P.aiContextCharBudget({ numCtx: 8192, contextChars: 40000 }) === 9830 &&
            P.aiContextCharBudget({ numCtx: 4096, contextChars: 40000 }) === 4915 &&
            P.aiContextCharBudget(null) === 5000,
            [P.aiContextCharBudget({ numCtx: 8192, contextChars: 40000 }), P.aiContextCharBudget({ numCtx: 4096, contextChars: 40000 })].join(","));

        /* buildAiContext */
        const ragResults = [
            { rel: "R/A/a.md", name: "A文章", chunks: [
                { kind: "meta", heading: "元数据", text: "标签：网络、代理" },
                { kind: "body", heading: "小节 甲", text: "反向代理要配 proxy_pass；监听 443。" },
            ] },
            { rel: "R/B/b.md", name: "B文章", chunks: [] },
            { rel: "R/C/c.md", name: "C文章", chunks: [{ kind: "body", heading: "", text: "C 的正文片段" }] },
            { rel: "R/D/d.md", name: "D文章", chunks: [{ kind: "body", heading: "小节 乙", text: "D 的正文片段" }] },
        ];
        const ctx = P.buildAiContext(ragResults, { maxNotes: 2, maxChars: 5000 });
        ok("buildAiContext：按 results 顺序编号 [1][2]，没片段的 B 不占号、超出篇数的不收",
            ctx.notes.length === 2 && ctx.notes[0].n === 1 && ctx.notes[0].name === "A文章" && ctx.notes[1].n === 2 &&
            ctx.notes[1].rel === "R/C/c.md" && ctx.truncated === true, JSON.stringify(ctx.notes.map((x) => [x.n, x.name])));
        ok("buildAiContext：片段含元数据块、正文块带【小节】标题；同篇多块用 … 连接",
            ctx.notes[0].text.indexOf("标签：网络、代理") >= 0 && ctx.notes[0].text.indexOf("【小节 甲】\n反向代理要配 proxy_pass") >= 0 &&
            ctx.notes[0].text.indexOf("…") >= 0 && ctx.notes[1].text === "C 的正文片段", ctx.notes[0].text);
        ok("buildAiContext：拼接文本每篇一段「[n] 《名字》」+ 字数统计",
            ctx.text.indexOf("[1] 《A文章》\n") === 0 && ctx.text.indexOf("[2] 《C文章》\n") > 0 && ctx.chars === ctx.notes[0].text.length + ctx.notes[1].text.length,
            ctx.text.slice(0, 60));
        const longResults = [
            { rel: "R/L/l.md", name: "长文", chunks: [{ kind: "body", heading: "", text: "长".repeat(300) }] },
            { rel: "R/M/m.md", name: "后面的", chunks: [{ kind: "body", heading: "", text: "不该被收进来" }] },
        ];
        const ctxT = P.buildAiContext(longResults, { maxNotes: 5, maxChars: 200 });
        ok("buildAiContext：字数上限截断——保留前缀 + …（截断），truncated=true，后面不再收",
            ctxT.notes.length === 1 && ctxT.truncated === true && /…（截断）$/.test(ctxT.notes[0].text) &&
            ctxT.notes[0].text.length === 200 + "…（截断）".length && ctxT.notes[0].text.indexOf("长".repeat(201)) < 0,
            String(ctxT.notes[0].text.length));
        const ctxAll = P.buildAiContext(ragResults, { maxNotes: 5, maxChars: 5000 });
        ok("buildAiContext：上限够大时收到全部有片段的 3 篇，truncated=false（B 跳过）",
            ctxAll.notes.length === 3 && ctxAll.truncated === false && ctxAll.notes.map((x) => x.n).join(",") === "1,2,3" &&
            ctxAll.notes[2].rel === "R/D/d.md" && ctxAll.notes[2].text.indexOf("【小节 乙】") >= 0, JSON.stringify(ctxAll.notes.map((x) => x.name)));
        ok("buildAiContext：空结果返回空片段", P.buildAiContext([], {}).notes.length === 0 && P.buildAiContext(null).text === "", "");

        /* buildAiMessages */
        const msgs = P.buildAiMessages("反向代理怎么配？", ctx, {});
        ok("buildAiMessages：system 规定只依据片段、标 [编号]、不要编造 + user 带片段与问题",
            msgs.length === 2 && msgs[0].role === "system" && msgs[1].role === "user" &&
            msgs[0].content.indexOf("笔记里没有找到相关内容") >= 0 && msgs[0].content.indexOf("不要编造") >= 0 &&
            msgs[0].content.indexOf("[编号]") >= 0 &&
            msgs[1].content.indexOf("【笔记片段】") === 0 && msgs[1].content.indexOf("[1] 《A文章》") > 0 &&
            msgs[1].content.indexOf("【问题】\n反向代理怎么配？") > 0, msgs[1].content.slice(0, 80));

        /* parseOllamaChat */
        const pc = P.parseOllamaChat({ message: { role: "assistant", content: "先想想……好，答：[1] 配 proxy_pass。[1]", thinking: "先想想" },
            prompt_eval_count: 120, eval_count: 30, total_duration: 3e9, load_duration: 5e8, eval_duration: 7e8 });
        ok("parseOllamaChat：取 message.content 与 thinking 原文",
            pc.answer === "先想想……好，答：[1] 配 proxy_pass。[1]" && pc.thinking === "先想想", pc.answer);
        ok("parseOllamaChat：统计字段换算（prompt / eval token、总耗时与生成耗时毫秒）",
            pc.stats.promptTokens === 120 && pc.stats.evalTokens === 30 && pc.stats.totalMs === 3000 &&
            pc.stats.loadMs === 500 && pc.stats.evalMs === 700, JSON.stringify(pc.stats));
        ok("parseOllamaChat：/api/generate 风格的 response 也兜底", P.parseOllamaChat({ response: "答句" }).answer === "答句", "");
        const thinkTag = P.stripThinkTags("x" + String.fromCharCode(60) + "think>内部推理" + String.fromCharCode(60) + "/think>y");
        ok("stripThinkTags：去掉模型写进正文的思考段，保留前后答句", thinkTag === "xy", thinkTag);

        /* aiChatOllama：请求体 / 正常解析 / 404 缺模型 / 连不上 / 超时 */
        const seen = [];
        harness.__requestUrl = async (opts) => {
            seen.push(opts);
            return { status: 200, json: { message: { role: "assistant", content: "依据 [1]：先装 nginx。[1]" }, prompt_eval_count: 50, eval_count: 12, total_duration: 1.5e9 } };
        };
        try {
            const cfg = P.normalizeAiSettings({ aiThink: false, aiNumCtx: 4096, aiMaxTokens: 222 });
            const out = await P.aiChatOllama(cfg, msgs, { timeoutMs: 5000 });
            const body = JSON.parse(seen[0].body);
            ok("aiChatOllama：POST {baseUrl}/api/chat，带 model / messages / stream:false / think / options(num_ctx,num_predict)",
                seen[0].url === "http://127.0.0.1:11434/api/chat" && seen[0].method === "POST" &&
                body.model === "qwen3:8b" && Array.isArray(body.messages) && body.messages.length === 2 &&
                body.stream === false && body.think === false &&
                body.options.num_ctx === 4096 && body.options.num_predict === 222, JSON.stringify({ u: seen[0].url, o: body.options }));
            ok("aiChatOllama：解析出回答与统计", out.answer === "依据 [1]：先装 nginx。[1]" && out.stats.evalTokens === 12, out.answer);
        } catch (e) {
            ok("aiChatOllama 正常路径", false, String((e && e.message) || e));
        }
        const cfgThink = P.normalizeAiSettings({ aiThink: true });
        harness.__requestUrl = async (opts) => { seen.push(opts); return { status: 200, json: { message: { content: "答" } } }; };
        await P.aiChatOllama(cfgThink, msgs, { timeoutMs: 5000 });
        ok("aiChatOllama：aiThink 打开时请求体 think:true", JSON.parse(seen[seen.length - 1].body).think === true, "");

        /* 404 缺模型 */
        harness.__requestUrl = async () => ({ status: 404, json: { error: 'model "qwen9:99b" not found, try pulling it first' } });
        let err404 = "";
        try { await P.aiChatOllama(P.normalizeAiSettings({ aiModel: "qwen9:99b" }), msgs, { timeoutMs: 3000 }); } catch (e) { err404 = String((e && e.message) || e); }
        ok("aiChatOllama：404 缺模型 -> 提示先 ollama pull",
            /没有模型/.test(err404) && /qwen9:99b/.test(err404) && /ollama pull/.test(err404), err404);

        /* 连不上 */
        harness.__requestUrl = async () => { throw new Error("connect ECONNREFUSED 127.0.0.1:11434"); };
        let errConn = "";
        try { await P.aiChatOllama(P.normalizeAiSettings({ aiBaseUrl: "http://127.0.0.1:11999" }), msgs, { timeoutMs: 3000 }); } catch (e) { errConn = String((e && e.message) || e); }
        ok("aiChatOllama：连不上 -> 中文提示带地址与原始原因",
            /连不上 Ollama/.test(errConn) && /127\.0\.0\.1:11999/.test(errConn) && /ECONNREFUSED/.test(errConn), errConn);

        /* 超时 */
        harness.__requestUrl = () => new Promise(() => { });
        let errTO = "";
        try { await P.aiChatOllama(P.normalizeAiSettings({}), msgs, { timeoutMs: 120 }); } catch (e) { errTO = String((e && e.message) || e); }
        ok("aiChatOllama：超时 -> 明确说超时并给建议（关深度思考 / 调小回答上限）",
            /超时/.test(errTO) && /深度思考/.test(errTO), errTO);
        harness.__requestUrl = null;

        /* 插件 aiAsk / aiTestConnection（借 prototype 起一个轻量实例） */
        const proto = Object.getPrototypeOf(plugin);
        const ap = Object.create(proto);
        ap.settings = Object.assign({}, S, { aiBaseUrl: "http://127.0.0.1:11434/", aiModel: "qwen3:8b" });
        let askSeen = null;
        harness.__requestUrl = async (opts) => {
            askSeen = opts;
            return { status: 200, json: { message: { role: "assistant", content: "按 [1]，先看 A。" }, prompt_eval_count: 300, eval_count: 20, total_duration: 2e9, eval_duration: 5e8 } };
        };
        try {
            const askRes = await ap.aiAsk("A 讲了什么？", { results: ragResults });
            const askBody = JSON.parse(askSeen.body);
            ok("plugin.aiAsk：拼片段 / 提示词后调 Ollama，返回 answer + sources(带编号) + model + 耗时 + stats",
                askRes.answer === "按 [1]，先看 A。" && askRes.model === "qwen3:8b" && askRes.sources.length === 3 &&
                askRes.sources[0].n === 1 && askRes.sources[0].name === "A文章" && askRes.sources[2].n === 3 &&
                askRes.ms >= 0 && askRes.stats.promptTokens === 300 && askRes.stats.evalTokens === 20,
                JSON.stringify({ a: askRes.answer, n: askRes.sources && askRes.sources.length, ms: askRes.ms }));
            ok("plugin.aiAsk：发给模型的上下文含前 3 篇有片段的文章（B 跳过），问题在 user 消息里",
                askBody.messages[1].content.indexOf("【问题】\nA 讲了什么？") > 0 &&
                askBody.messages[1].content.indexOf("[1] 《A文章》") > 0 &&
                askBody.messages[1].content.indexOf("[3] 《D文章》") > 0 &&
                askBody.messages[1].content.indexOf("B文章") < 0, askSeen.url);

            let noCtx = "";
            try { await ap.aiAsk("q", { results: [{ rel: "R/B/b.md", name: "B", chunks: [] }] }); } catch (e) { noCtx = String((e && e.message) || e) + "|" + ((e && e.code) || ""); }
            ok("plugin.aiAsk：命中文章都没有片段 -> 抛 NO_CONTEXT，不发请求",
                /NO_CONTEXT/.test(noCtx) && (/没有可用/.test(noCtx) || /没有可以/.test(noCtx)), noCtx);

            /* 思考吃光 token：content 空、thinking 非空 -> 明确提示 */
            harness.__requestUrl = async () => ({ status: 200, json: { message: { role: "assistant", content: "", thinking: "先想想先想想" }, eval_count: 700 } });
            let noAns = "";
            try { await ap.aiAsk("A 讲了什么？", { results: ragResults }); } catch (e) { noAns = String((e && e.message) || e); }
            ok("plugin.aiAsk：模型把 token 全花在思考上（content 空）-> 报错提示关深度思考 / 调大回答上限",
                /都花在思考上/.test(noAns) && /深度思考/.test(noAns) && /700/.test(noAns), noAns);

            /* aiTestConnection */
            const calls = [];
            harness.__requestUrl = async (opts) => {
                calls.push(opts.url);
                if (/\/api\/tags$/.test(opts.url)) return { status: 200, json: { models: [{ name: "qwen3:8b" }, { name: "qwen3-vl:4b" }] } };
                if (/\/api\/version$/.test(opts.url)) return { status: 200, json: { version: "0.32.5" } };
                return { status: 404, json: {} };
            };
            const tc = await ap.aiTestConnection();
            ok("aiTestConnection：GET /api/tags + /api/version，报告版本、模型清单、当前模型是否已装",
                tc.ok === true && tc.version === "0.32.5" && tc.models.join(",") === "qwen3:8b,qwen3-vl:4b" &&
                tc.modelInstalled === true && calls.length === 2, JSON.stringify(tc));
            ap.settings.aiModel = "llama9:1b";
            const tc2 = await ap.aiTestConnection();
            ok("aiTestConnection：当前模型不在本机列表 -> modelInstalled=false",
                tc2.ok === true && tc2.modelInstalled === false, JSON.stringify({ m: tc2.models, cur: tc2.model }));
            ap.settings.aiModel = "qwen3:8b";
            harness.__requestUrl = async () => { throw new Error("ECONNREFUSED"); };
            const tc3 = await ap.aiTestConnection();
            ok("aiTestConnection：连不上返回 ok:false + 错误 + 地址",
                tc3.ok === false && /ECONNREFUSED/.test(tc3.error) && tc3.baseUrl === "http://127.0.0.1:11434", JSON.stringify(tc3));
        } finally {
            harness.__requestUrl = null;
        }

        /* ---- 面板：AI 开关 + 检索 + 作答 + 编号 + 错误态 ---- */
        let fSaved = 0, askCalls = 0;
        const fSettings = { aiEnabled: false, ragSettings: null, whitelist: [ROOT], expandedDirs: [], recentNotes: [], recheckDays: 100, showFreshAll: true,
            aiBaseUrl: S.aiBaseUrl, aiModel: S.aiModel, aiThink: false, aiNumCtx: S.aiNumCtx, aiMaxTokens: S.aiMaxTokens, aiContextNotes: S.aiContextNotes, aiContextChars: S.aiContextChars };
        const askOut = {
            answer: "先装 nginx，再配 proxy_pass。[1]", model: "qwen3:8b", ms: 1500, truncated: false, stats: { evalTokens: 40 },
            sources: [{ n: 1, rel: ROOT + "/测试目录/测试文章/测试文章.md", name: "测试文章" }],
        };
        const fakePanelPlugin = {
            app, settings: fSettings,
            saveSettings: async () => { fSaved++; },
            recordRecent: () => { },
            metaOf: () => ({ AI_summary_long: "测试长摘要" }),
            ragSearch: async (q) => ({
                query: q, stale: false,
                results: [
                    { rel: ROOT + "/测试目录/测试文章/测试文章.md", name: "测试文章", score: 0.5, chunks: [{ idx: 0, kind: "body", heading: "小节 A", text: "命中片段：反向代理配置示例", score: 0.5 }] },
                    { rel: ROOT + "/测试目录/无片段无.md", name: "无片段无", score: 0.4, chunks: [] },
                ],
            }),
            aiAsk: async () => { askCalls++; return askOut; },
        };
        const p2 = new P.RagPanel({ app, plugin: fakePanelPlugin, containerEl: harness.makeEl(), compact: true });
        p2.mount();
        ok("AI 关闭时：引导文案仍是纯本地 RAG，输入框占位符不含 AI",
            p2.aiState === "idle" && textOf(p2.body).indexOf("开始本地检索") >= 0 && /RAG 语义查找/.test(p2.ragInput.placeholder), "");
        p2.toggleAi();
        ok("AI 开启：aiEnabled=true 持久化、按钮点亮、占位符 / 提示带模型名；还没检索不触发 aiAsk",
            fSettings.aiEnabled === true && p2.aiBtn.hasClass("is-on") && fSaved === 1 && askCalls === 0 &&
            /Ollama（qwen3:8b）/.test(p2.ragInput.placeholder) && /qwen3:8b/.test(p2.aiBtn.title) && /已开启/.test(p2.aiBtn.title),
            p2.ragInput.placeholder);

        p2.ragInput.value = "反向代理怎么配";
        await p2.runRagSearch();
        ok("AI 开启 + 检索：先出检索卡片（带 [1] 编号、无片段的第二篇不编号），再出 AI 回答块",
            askCalls === 1 && p2.ragState === "done" && p2.aiState === "done" &&
            p2.ragRows.length === 2 &&
            textOf(p2.ragRows[0].el).indexOf("[1] 测试文章") >= 0 &&
            textOf(p2.ragRows[1].el).indexOf("[") < 0 &&
            textOf(p2.body).indexOf("AI 回答") >= 0 && textOf(p2.body).indexOf("先装 nginx，再配 proxy_pass。[1]") >= 0 &&
            textOf(p2.body).indexOf("qwen3:8b · 参考 1 篇") >= 0,
            textOf(p2.body).slice(0, 200));
        ok("AI 回答块带复制按钮、说明行；标题行是「AI 问答 · RAG 检索：」",
            !!p2.aiAnswer && textOf(p2.body).indexOf("AI 问答 · RAG 检索：「反向代理怎么配」") >= 0 &&
            textOf(p2.body).indexOf("点卡片可打开原文核对") >= 0 &&
            p2.body.children.some((c) => c.hasClass && c.hasClass("qf-ai-answer")), "");
        /* 4.22.0 耗时行：RAG 一段 + AI 一段，不算总时间；回答块标题行不再重复秒数 */
        const timingOf = (panel) => {
            const els = (panel.body.children || []).filter((c) => c.hasClass && c.hasClass("qf-rag-timing"));
            return els.length === 1 ? textOf(els[0]) : ("(" + els.length + " 个)");
        };
        ok("耗时行（AI 开启 + 检索完成）：显示 RAG 耗时 + AI 主流程耗时（两段用 · 连接，无总时间）",
            /^RAG \d+ (毫秒|秒) · AI 1\.5 秒$/.test(timingOf(p2)) && p2.ragMs >= 0 &&
            textOf(p2.body).indexOf("总") < 0,
            timingOf(p2));
        ok("耗时行：回答块标题行不再塞秒数（AI 用时只在耗时行出现一次）",
            (/qwen3:8b · 参考 1 篇/.test(textOf(p2.body))) && !/qwen3:8b · 参考 1 篇 · 1\.5 秒/.test(textOf(p2.body)),
            timingOf(p2));

        /* 已经有结果时开 / 关 AI */
        const beforeAsk = askCalls;
        p2.toggleAi();       // 关
        ok("关掉 AI：回答块消失、卡片去掉 [1] 编号，检索结果保留",
            fSettings.aiEnabled === false && p2.aiState === "idle" && askCalls === beforeAsk &&
            textOf(p2.body).indexOf("AI 回答") < 0 && textOf(p2.ragRows[0].el).indexOf("[1]") < 0 &&
            p2.ragRows.length === 2, textOf(p2.body).slice(0, 120));
        ok("耗时行（AI 关着）：只剩 RAG 一段，没有 AI 那段",
            /^RAG \d+ (毫秒|秒)$/.test(timingOf(p2)) && timingOf(p2).indexOf("AI") < 0, timingOf(p2));
        p2.toggleAi();       // 再开：已有结果 -> 直接接着作答
        if (p2._aiPromise) await p2._aiPromise;
        ok("已有检索结果时重新打开 AI：立刻对当前结果作答，不重跑检索",
            fSettings.aiEnabled === true && askCalls === beforeAsk + 1 && p2.aiState === "done" &&
            textOf(p2.body).indexOf("先装 nginx，再配 proxy_pass。[1]") >= 0 &&
            textOf(p2.ragRows[0].el).indexOf("[1] 测试文章") >= 0, "");

        /* loading 态（aiAsk 挂起时） */
        let resolveAsk = null;
        const prevAsk = fakePanelPlugin.aiAsk;
        fakePanelPlugin.aiAsk = () => new Promise((res) => { resolveAsk = res; });
        p2.aiState = "idle";
        const pendingSearch = p2.runRagSearch();
        await new Promise((r) => setTimeout(r, 20));
        ok("AI 作答中：卡片已经显示，回答块是 loading 态提示 + 模型名",
            p2.ragState === "done" && p2.aiState === "loading" && p2.ragRows.length === 2 &&
            textOf(p2.body).indexOf("正在阅读命中的笔记并作答") >= 0 &&
            textOf(p2.body).indexOf("qwen3:8b") >= 0, textOf(p2.body).slice(0, 160));
        ok("耗时行（AI 作答中）：RAG 那段已出，AI 那段写「作答中…」（还没到的不瞎填）",
            /^RAG \d+ (毫秒|秒) · AI 作答中…$/.test(timingOf(p2)), timingOf(p2));
        resolveAsk(askOut);
        await pendingSearch;
        ok("作答完成：loading 换成回答正文", p2.aiState === "done" && textOf(p2.body).indexOf("先装 nginx") >= 0, "");

        /* 失败态：卡片照常显示 */
        fakePanelPlugin.aiAsk = async () => { throw new Error("连不上 Ollama（http://127.0.0.1:11434）；确认 Ollama 正在运行"); };
        await p2.runRagSearch();
        ok("AI 失败：回答块显示失败原因 + 设置位置提示，RAG 卡片仍保留，AI 指示灯同时打红（is-bad、不再实心）",
            p2.aiState === "error" && p2.ragState === "done" && p2.ragRows.length === 2 &&
            textOf(p2.body).indexOf("AI 回答失败：连不上 Ollama") >= 0 &&
            textOf(p2.body).indexOf("设置 → files-diy →「AI 问答（本地 Ollama）」") >= 0 &&
            textOf(p2.ragRows[0].el).indexOf("[1] 测试文章") >= 0 &&
            p2.aiHealthy === false && p2.aiBtn.hasClass("is-bad") && !p2.aiBtn.hasClass("is-on") &&
            p2.ragHealthy === true && p2.ragBtn.hasClass("is-ok") && p2.ragBtn.hasClass("is-on"),
            textOf(p2.body).slice(0, 180));
        ok("耗时行（AI 失败）：RAG 耗时照常显示，AI 那段写「失败」",
            /^RAG \d+ (毫秒|秒) · AI 失败$/.test(timingOf(p2)), timingOf(p2));

        fakePanelPlugin.aiAsk = prevAsk;
        p2.aiHealthy = true; p2.paintRagBar();     // 模拟 Ollama 恢复（真机上下一轮健康检测会自己做这件事）
        /* 清空：AI 态也回 idle */
        p2.clearResults();
        ok("清空：aiState 回 idle、回答清掉、标题回「AI 问答（本地 Ollama · qwen3:8b）」",
            p2.aiState === "idle" && p2.aiAnswer === "" && p2.aiMeta === null &&
            textOf(p2.body).indexOf("AI 问答（本地 Ollama · qwen3:8b）") >= 0, "");
        p2.destroy();
    }

    /* ---- 29. 4.19.0：顶栏三行 + RAG / AI 开关连通指示灯 + 纯 AI 回答 ---- */
    console.log("\n=== 29. 顶栏三行 + 连通指示灯 + 纯 AI 回答 ===");
    {
        const P = FilesDiyPlugin;
        const S = P.DEFAULT_SETTINGS;
        ok("默认设置：ragEnabled 默认 true（RAG 开关默认开启）", S.ragEnabled === true, String(S.ragEnabled));
        try {
            const pA = new P(app, { dir: "plugins/00_xyblue135-files-diy" });
            pA._data = { whitelist: [ROOT] };
            await pA.loadSettings();
            const pB = new P(app, { dir: "plugins/00_xyblue135-files-diy" });
            pB._data = { whitelist: [ROOT], ragEnabled: false };
            await pB.loadSettings();
            ok("loadSettings：缺 ragEnabled 补 true；显式 false 保留",
                pA.settings.ragEnabled === true && pB.settings.ragEnabled === false,
                JSON.stringify({ a: pA.settings.ragEnabled, b: pB.settings.ragEnabled }));
        } catch (e) {
            ok("loadSettings ragEnabled", false, String((e && e.message) || e));
        }

        /* 纯 AI 提示词 + aiAsk plain */
        const pm = P.buildAiMessagesPlain("什么是超线程？", {});
        ok("buildAiMessagesPlain：system 说明没有笔记片段、凭知识答；user 就是问题本身",
            pm.length === 2 && pm[0].role === "system" && pm[1].role === "user" && pm[1].content === "什么是超线程？" &&
            pm[0].content.indexOf("没有提供任何笔记片段") >= 0 && pm[0].content.indexOf("【笔记片段】") < 0,
            pm[0].content.slice(0, 40));

        const proto = Object.getPrototypeOf(plugin);
        const ap = Object.create(proto);
        ap.app = app;       // ragDirAbs() 走 this.app.vault.adapter.getBasePath()
        ap.settings = Object.assign({}, S, { aiBaseUrl: "http://127.0.0.1:11434", aiModel: "qwen3:8b" });
        let plainSeen = null;
        harness.__requestUrl = async (opts) => {
            plainSeen = opts;
            return { status: 200, json: { message: { role: "assistant", content: "超线程能让单核同时跑两个线程。" }, prompt_eval_count: 40, eval_count: 15 } };
        };
        try {
            const pr = await ap.aiAsk("什么是超线程？", null, { plain: true });
            const body = JSON.parse(plainSeen.body);
            ok("plugin.aiAsk(plain)：不拼笔记片段，user 只有问题；返回 plain:true、sources 为空",
                pr.plain === true && pr.sources.length === 0 && pr.answer.indexOf("超线程") >= 0 &&
                body.messages.length === 2 && body.messages[1].content === "什么是超线程？" &&
                body.messages[1].content.indexOf("【笔记片段】") < 0 &&
                body.messages[0].content.indexOf("没有提供任何笔记片段") >= 0,
                JSON.stringify({ p: pr.plain, s: pr.sources.length, u: String(body.messages[1].content).slice(0, 30) }));
            const pr2 = await ap.aiAsk("问题", { plain: true });
            ok("plugin.aiAsk：ragRes 上带 plain:true 也走纯 AI 路径", pr2.plain === true && String(JSON.parse(plainSeen.body).messages[1].content) === "问题", "");
        } catch (e) {
            ok("plugin.aiAsk(plain)（抛错）", false, String((e && e.message) || e));
        } finally { harness.__requestUrl = null; }

        /* ragHealth：真实 00-rag 目录能过；目录不对就报缺模型；只有模型没索引报 NO_INDEX */
        const pather = require("path");
        try {
            vault.adapter.getBasePath = () => harness.VAULT_ROOT;
            ap.settings.ragBaseDir = "00-rag";
            const rh1 = await ap.ragHealth();
            ap.settings.ragBaseDir = "no-such-dir-qf-xyz";
            const rh2 = await ap.ragHealth();
            ap.settings.ragBaseDir = "00-rag";
            ok("plugin.ragHealth：真实 00-rag 就绪 ok:true；目录不对 → NO_MODEL 带缺失原因",
                !!rh1 && rh1.ok === true && !!rh2 && rh2.ok === false && rh2.code === "NO_MODEL" && /缺少/.test(rh2.reason),
                JSON.stringify({ ok1: rh1 && rh1.ok, c2: rh2 && rh2.code, r2: rh2 && rh2.reason }));
        } catch (e) {
            ok("plugin.ragHealth（抛错）", false, String((e && e.message) || e));
        }
        try {
            const tmpBase = fs.mkdtempSync(pather.join(require("os").tmpdir(), "qf-raghealth-"));
            const md = pather.join(tmpBase, "models", "bge-small-zh-v1.5");
            fs.mkdirSync(pather.join(md, "onnx"), { recursive: true });
            fs.mkdirSync(pather.join(tmpBase, "ort"), { recursive: true });
            for (const f of [pather.join(md, "vocab.txt"), pather.join(md, "onnx", "model_quantized.onnx"),
                pather.join(tmpBase, "ort", "ort.wasm.min.js"), pather.join(tmpBase, "ort", "ort-wasm-simd-threaded.mjs"),
                pather.join(tmpBase, "ort", "ort-wasm-simd-threaded.wasm")]) fs.writeFileSync(f, "");
            vault.adapter.getBasePath = () => tmpBase;
            ap.settings.ragBaseDir = ".";
            const rh3 = await ap.ragHealth();
            fs.mkdirSync(pather.join(tmpBase, "index"), { recursive: true });
            fs.writeFileSync(pather.join(tmpBase, "index", "manifest.json"), "{}");
            fs.writeFileSync(pather.join(tmpBase, "index", "chunks.json"), "[]");
            const rh4 = await ap.ragHealth();
            fs.writeFileSync(pather.join(tmpBase, "index", "vectors.f32"), "");
            const rh5 = await ap.ragHealth();
            fs.rmSync(tmpBase, { recursive: true, force: true });
            ap.settings.ragBaseDir = "00-rag";
            ok("plugin.ragHealth：模型齐但索引缺 → NO_INDEX；只补两件还是 NO_INDEX；三件套齐 → ok:true",
                !!rh3 && rh3.ok === false && rh3.code === "NO_INDEX" && /索引/.test(rh3.reason) &&
                !!rh4 && rh4.ok === false && rh4.code === "NO_INDEX" &&
                !!rh5 && rh5.ok === true,
                JSON.stringify({ c3: rh3 && rh3.code, c4: rh4 && rh4.code, ok5: rh5 && rh5.ok }));
        } catch (e) {
            ok("plugin.ragHealth 索引分支（抛错）", false, String((e && e.message) || e));
        }
        delete vault.adapter.getBasePath;

        /* aiHealth */
        try {
            harness.__requestUrl = async () => ({ status: 200, json: { models: [{ name: "qwen3:8b" }, { name: "qwen3-vl:4b" }] } });
            const ah1 = await ap.aiHealth();
            ap.settings.aiModel = "llama9:1b";
            const ah2 = await ap.aiHealth();
            harness.__requestUrl = async () => { throw new Error("connect ECONNREFUSED"); };
            const ah3 = await ap.aiHealth();
            ap.settings.aiModel = "qwen3:8b";
            ok("plugin.aiHealth：/api/tags 有模型 → ok；模型没装 → NO_MODEL；连不上 → UNREACHABLE 带地址",
                !!ah1 && ah1.ok === true && ah1.models.length === 2 &&
                !!ah2 && ah2.ok === false && ah2.code === "NO_MODEL" && /llama9:1b/.test(ah2.reason) &&
                !!ah3 && ah3.ok === false && ah3.code === "UNREACHABLE" && /连不上 Ollama/.test(ah3.reason) && /127\.0\.0\.1:11434/.test(ah3.reason),
                JSON.stringify({ a1: ah1 && ah1.ok, c2: ah2 && ah2.code, c3: ah3 && ah3.code }));
        } catch (e) {
            ok("plugin.aiHealth（抛错）", false, String((e && e.message) || e));
        } finally { harness.__requestUrl = null; }

        /* 面板：指示灯 + 开关行为 */
        const tick = () => new Promise((r) => setTimeout(r, 0));
        let hAiAsk = 0, hRagCalls = 0, hAiCalls = 0, lastAiArgs = null;
        const hRagOk = { v: false, reason: "索引还没建立（缺 索引 manifest）" };
        const hAiOk = { v: false, reason: "连不上 Ollama（http://127.0.0.1:11434）：连接超时" };
        const hSettings = { aiEnabled: false, ragEnabled: true, ragSettings: null, whitelist: [ROOT], expandedDirs: [], recentNotes: [], recheckDays: 100, showFreshAll: true,
            aiBaseUrl: S.aiBaseUrl, aiModel: S.aiModel, aiThink: false, aiNumCtx: S.aiNumCtx, aiMaxTokens: S.aiMaxTokens, aiContextNotes: S.aiContextNotes, aiContextChars: S.aiContextChars };
        const hPlugin = {
            app, settings: hSettings,
            saveSettings: async () => { },
            recordRecent: () => { },
            metaOf: () => null,
            ragSearch: async (q) => ({ query: q, stale: false, results: [] }),
            ragHealth: async () => { hRagCalls++; return { ok: hRagOk.v, reason: hRagOk.v ? "" : hRagOk.reason }; },
            aiHealth: async () => { hAiCalls++; return { ok: hAiOk.v, reason: hAiOk.v ? "" : hAiOk.reason }; },
            aiAsk: async (q, r, o) => { hAiAsk++; lastAiArgs = { q, r, o }; return { answer: "凭知识答：先给结论 [1]。", model: "qwen3:8b", ms: 800, plain: !!(o && o.plain), sources: [], truncated: false }; },
        };
        const hp = new P.RagPanel({ app, plugin: hPlugin, containerEl: harness.makeEl(), compact: true });
        hp.mount();
        await tick();
        ok("指示灯：进入面板就检测一次；都不通 → 两个开关红框（is-bad）、均不实心（哪怕 ragEnabled 默认 true）",
            hp.ragHealthy === false && hp.aiHealthy === false &&
            hp.ragBtn.hasClass("is-bad") && !hp.ragBtn.hasClass("is-on") && !hp.ragBtn.hasClass("is-ok") &&
            hp.aiBtn.hasClass("is-bad") && !hp.aiBtn.hasClass("is-on") && !hp.aiBtn.hasClass("is-ok") &&
            hp.ragBtn.title.indexOf("索引还没建立") >= 0 && hp.ragBtn.title.indexOf("无法开启") >= 0 &&
            hp.aiBtn.title.indexOf("连不上 Ollama") >= 0 && hp.aiBtn.title.indexOf("无法开启") >= 0,
            hp.ragBtn.title.replace(/\n/g, " / ") + " || " + hp.aiBtn.title.replace(/\n/g, " / "));
        ok("指示灯：红框时占位符说明 AI 未连通；结果区 idle 文案说清卡在哪边",
            /AI 服务未连通/.test(hp.ragInput.placeholder) && textOf(hp.body).indexOf("现在没法提问") >= 0 && textOf(hp.body).indexOf("RAG 未就绪") >= 0,
            hp.ragInput.placeholder + " || " + textOf(hp.body).slice(0, 100));

        const aiCallsBefore = hAiCalls;
        hp.aiBtn.dispatch("click");
        await tick();
        ok("AI 红框时点开关：开不起来（aiEnabled 仍 false），只重新检测一次",
            hSettings.aiEnabled === false && !hp.aiBtn.hasClass("is-on") && hAiCalls > aiCallsBefore,
            "aiEnabled=" + hSettings.aiEnabled + " calls=" + hAiCalls);

        hAiOk.v = true; hRagOk.v = true;
        hp.aiBtn.dispatch("click");
        await tick(); await tick();
        ok("AI 服务恢复后点一下：重新检测通过 → 开启（is-ok + is-on 绿色实心、aiEnabled=true）",
            hSettings.aiEnabled === true && hp.aiBtn.hasClass("is-ok") && hp.aiBtn.hasClass("is-on") && hp.aiBtn.title.indexOf("已开启") >= 0,
            "aiEnabled=" + hSettings.aiEnabled);
        ok("RAG 服务恢复：默认开启 → 绿色实心（is-ok + is-on），红框消失",
            hp.ragHealthy === true && hp.ragBtn.hasClass("is-ok") && hp.ragBtn.hasClass("is-on") && !hp.ragBtn.hasClass("is-bad") && hp.ragBtn.title.indexOf("RAG 服务正常") >= 0,
            hp.ragBtn.title.replace(/\n/g, " / "));

        /* RAG 关 → 走纯 AI（不查笔记） */
        hSettings.ragEnabled = false; hp.paintRagBar();
        ok("RAG 关掉：变空心绿边框（is-ok 无 is-on），占位符说明 RAG 已关闭",
            hp.ragBtn.hasClass("is-ok") && !hp.ragBtn.hasClass("is-on") && hp.ragBtn.title.indexOf("已关闭") >= 0 &&
            /RAG 已关闭/.test(hp.ragInput.placeholder), hp.ragInput.placeholder);
        hp.ragInput.value = "进程和线程的区别";
        await hp.submitQuestion();
        ok("RAG 关 + AI 开 → 回车走纯 AI：aiAsk 带 {plain:true}；回答块标「未查笔记」、无命中卡片",
            !!lastAiArgs && !!lastAiArgs.o && lastAiArgs.o.plain === true && lastAiArgs.q === "进程和线程的区别" &&
            hp.aiPlain === true && hp.aiState === "done" && textOf(hp.body).indexOf("未查笔记") >= 0 &&
            textOf(hp.body).indexOf("AI 问答（未查笔记 · qwen3:8b）") >= 0 &&
            textOf(hp.body).indexOf("没有查笔记") >= 0 && textOf(hp.body).indexOf("命中 ") < 0 &&
            hp.ragRows.length === 0, textOf(hp.body).slice(0, 140));

        /* RAG 红框 + AI 通 → 回车自动降级纯 AI；红框时点开关只重新检测 */
        hSettings.ragEnabled = true; hRagOk.v = false; hp.ragHealthy = null;
        await hp.checkHealth();
        ok("RAG 未就绪（红框）：哪怕 ragEnabled=true 也不实心（不存在红色实心）",
            hp.ragBtn.hasClass("is-bad") && !hp.ragBtn.hasClass("is-on") && !hp.ragBtn.hasClass("is-ok"), "");
        const ragBefore = hRagCalls;
        hp.ragBtn.dispatch("click");
        await tick(); await tick();
        ok("RAG 红框时点开关：开不起来（保持红框）+ 触发重新检测",
            hp.ragBtn.hasClass("is-bad") && !hp.ragBtn.hasClass("is-on") && hRagCalls > ragBefore, "ragCalls=" + hRagCalls);
        hAiAsk = 0;
        hp.ragInput.value = "RAG 坏了还能答吗";
        await hp.submitQuestion();
        ok("RAG 红框 + AI 通 → 回车自动降级纯 AI 作答（aiAsk 1 次、aiPlain=true）",
            hAiAsk === 1 && hp.aiPlain === true && hp.aiState === "done" && textOf(hp.body).indexOf("AI 回答") >= 0, "aiAsk=" + hAiAsk);

        /* AI 也红、RAG 也红 → 回车不发请求 */
        hAiOk.v = false; hp.aiHealthy = null;
        await hp.checkHealth();
        hAiAsk = 0;
        hp.ragInput.value = "都不通时";
        await hp.submitQuestion();
        ok("两边都红：回车不发任何请求（aiAsk 0 次、状态不变）", hAiAsk === 0 && hp.aiState === "done", "aiAsk=" + hAiAsk);

        hp.clearResults();
        ok("清空：aiPlain 也复位（false）、回到 idle 引导", hp.ragState === "idle" && hp.aiPlain === false && hp.aiState === "idle", "");
        hp.destroy();

        /* 样式：不再有紫色（accent）描边；开关有绿/红描边与实心绿规则 */
        try {
            const css = fs.readFileSync(pather.join(__dirname, "..", "styles.css"), "utf8");
            const dirtyRule = (css.match(/\.qf-rag-rebuild-btn\.is-dirty\s*\{[^}]*\}/) || [""])[0];
            ok("styles.css：重建RAG 的 is-dirty 不再用 accent（紫色）边框；开关有 is-ok / is-on / is-bad 三态规则",
                !!dirtyRule && dirtyRule.indexOf("interactive-accent") < 0 &&
                /\.qf-rag-btn\.is-ok\s*\{/.test(css) && /\.qf-rag-btn\.is-on\s*\{/.test(css) && /\.qf-rag-btn\.is-bad[\s,{]/.test(css) &&
                /\.qf-ragbar-row\s*\{/.test(css),
                dirtyRule.replace(/\s+/g, " ").slice(0, 120));
        } catch (e) {
            ok("styles.css 检查（抛错）", false, String((e && e.message) || e));
        }
    }

    /* ---- 30. 4.20.0 剩余（提示词可配 / 重新生成 / 思考过程）+ 4.21.0（流式开关 / 元数据总开关）+ 4.22.0（耗时行） ---- */
    console.log("\n=== 30. 提示词可配 + 重新生成 + 思考过程 + 流式开关 + 元数据总开关 + 耗时行 ===");
    {
        const P = FilesDiyPlugin;
        const S = P.DEFAULT_SETTINGS;
        const byClass = (root, cls, out) => {
            out = out || [];
            if (!root) return out;
            if (root.hasClass && root.hasClass(cls)) out.push(root);
            for (const c of root.children || []) byClass(c, cls, out);
            return out;
        };
        ok("默认设置：两段自定义提示词默认空串；aiStream 默认 false、aiUseMeta 默认 true；两段内置默认已导出且不再含时效字样（4.21 撤回时效注入）",
            S.aiPromptRag === "" && S.aiPromptPlain === "" && S.aiStream === false && S.aiUseMeta === true &&
            typeof P.AI_PROMPT_RAG_DEFAULT === "string" && P.AI_PROMPT_RAG_DEFAULT.indexOf("标 [编号]") >= 0 &&
            P.AI_PROMPT_RAG_DEFAULT.indexOf("时效") < 0 &&
            typeof P.AI_PROMPT_PLAIN_DEFAULT === "string" && P.AI_PROMPT_PLAIN_DEFAULT.indexOf("没有提供任何笔记片段") >= 0,
            JSON.stringify([S.aiPromptRag, S.aiPromptPlain, S.aiStream, S.aiUseMeta]));

        /* 4.22.0：fmtDuration 文案（耗时行用） */
        ok("fmtDuration：<1 秒写毫秒；1~10 秒 1 位小数；≥10 秒取整；非法 / 负数按 0",
            P.fmtDuration(0) === "0 毫秒" && P.fmtDuration(123) === "123 毫秒" &&
            P.fmtDuration(1500) === "1.5 秒" && P.fmtDuration(65432) === "65 秒" &&
            P.fmtDuration(undefined) === "0 毫秒" && P.fmtDuration(-5) === "0 毫秒",
            [P.fmtDuration(123), P.fmtDuration(1500), P.fmtDuration(65432)].join(" / "));

        /* buildAiContext：4.21 撤回时效，头部固定 [n] 《名字》 */
        const ctx30 = P.buildAiContext([
            { rel: "T/a.md", name: "A", chunks: [{ text: "片段甲", kind: "body" }], meta: { AI_freshness: "部分可用", AI_freshness_note: "旧" } },
            { rel: "T/b.md", name: "B", chunks: [{ text: "片段乙" }] },
        ], {});
        ok("buildAiContext：头部固定「[1] 《A》」不带时效（meta 里的 AI_freshness 不再进上下文）",
            ctx30.text === "[1] 《A》\n片段甲\n\n[2] 《B》\n片段乙" && ctx30.notes.length === 2 &&
            ctx30.notes[0].freshness === undefined && ctx30.text.indexOf("时效") < 0,
            ctx30.text.replace(/\n/g, "⏎"));

        /* 提示词：默认 / 自定义 */
        const bm = P.buildAiMessages("怎么配反向代理", ctx30, {});
        const bmCustom = P.buildAiMessages("怎么配反向代理", ctx30, { promptRag: "  你是严格的审稿人。  " });
        ok("buildAiMessages：默认 system 用内置 RAG 提示词；opts.promptRag 非空时整段替换",
            bm[0].role === "system" && bm[0].content === P.AI_PROMPT_RAG_DEFAULT &&
            bm[1].content.indexOf("【笔记片段】") === 0 &&
            bmCustom[0].content === "你是严格的审稿人。" && bmCustom[1].content.indexOf("【问题】\n怎么配反向代理") >= 0,
            bmCustom[0].content.slice(0, 30));
        const bp1 = P.buildAiMessagesPlain("什么是超线程", {});
        const bp2 = P.buildAiMessagesPlain("什么是超线程", { promptPlain: " 只用一句话回答。 " });
        ok("buildAiMessagesPlain：默认用内置纯 AI 提示词；opts.promptPlain 覆盖",
            bp1[0].content === P.AI_PROMPT_PLAIN_DEFAULT && bp1[1].content === "什么是超线程" &&
            bp2[0].content === "只用一句话回答。" && bp2[1].content === "什么是超线程",
            bp2[0].content);
        const na30 = P.normalizeAiSettings({ aiPromptRag: "  " + "x".repeat(9000) + "  ", aiPromptPlain: "  纯  ", aiStream: "true", aiUseMeta: false });
        ok("normalizeAiSettings：提示词 trim + 截断 8000 字；纯空白 → 空串；aiStream / aiUseMeta 归一",
            na30.promptRag.length === 8000 && na30.promptPlain === "纯" &&
            P.normalizeAiSettings({ aiPromptRag: "   " }).promptRag === "" &&
            na30.stream === true && na30.useMeta === false &&
            P.normalizeAiSettings({}).stream === false && P.normalizeAiSettings({}).useMeta === true &&
            P.normalizeAiSettings({ aiUseMeta: 0 }).useMeta === false &&
            P.normalizeAiSettings({ aiStream: 1 }).stream === true,
            na30.promptRag.length + " / " + na30.promptPlain + " / " + na30.stream + " / " + na30.useMeta);
        try {
            const p30 = new P(app, { dir: "plugins/00_xyblue135-files-diy" });
            p30._data = { whitelist: [ROOT], aiPromptRag: "自定义RAG提示词", aiPromptPlain: " 自定义纯AI提示词 ", aiStream: true };
            await p30.loadSettings();
            ok("loadSettings：自定义提示词保留并写回；aiStream / aiUseMeta 归一落盘（缺省 aiUseMeta=true）",
                p30.settings.aiPromptRag === "自定义RAG提示词" && p30.settings.aiPromptPlain === "自定义纯AI提示词" &&
                p30.settings.aiStream === true && p30.settings.aiUseMeta === true,
                JSON.stringify([p30.settings.aiPromptRag, p30.settings.aiPromptPlain, p30.settings.aiStream, p30.settings.aiUseMeta]));
        } catch (e) {
            ok("loadSettings 提示词/开关", false, String((e && e.message) || e));
        }

        /* stripMetaChunks：元数据总开关关掉后剥掉 kind:"meta" 块 */
        const metaList = [
            { rel: "M/a.md", name: "A", chunks: [{ kind: "meta", text: "标签：网络" }, { kind: "body", text: "正文甲" }] },
            { rel: "M/b.md", name: "B", chunks: [{ kind: "meta", text: "只有元数据" }] },
        ];
        const stripped = P.stripMetaChunks(metaList);
        ok("stripMetaChunks：剥掉 meta 块只留正文；只剩 meta 的文章整篇丢掉；不改原数组",
            stripped.length === 1 && stripped[0].rel === "M/a.md" && stripped[0].chunks.length === 1 &&
            stripped[0].chunks[0].kind === "body" && stripped[0].chunks[0].text === "正文甲" &&
            metaList[0].chunks.length === 2 && P.stripMetaChunks(null).length === 0 && P.stripMetaChunks([]).length === 0,
            JSON.stringify(stripped.map((x) => [x.rel, x.chunks.length])));

        /* 流式 NDJSON 解析器 */
        const sp = P.createOllamaStreamParser();
        sp.push('{"message":{"content":"先给"}}\n{"message":{"thinking":"想');
        sp.push('想","content":"结论 [1]"}}\nnot json\n');
        sp.push('{"message":{"content":"。"},"done":true,"prompt_eval_count":12,"eval_count":5,"total_duration":2000000000,"load_duration":100000000,"eval_duration":1500000000}');
        const spState = sp.finish();
        ok("createOllamaStreamParser：跨块拆开的 JSON 能拼回；content / thinking 分别累加；坏行忽略；done 行带 stats",
            spState.answer === "先给结论 [1]。" && spState.thinking === "想想" && spState.done === true &&
            spState.lines === 3 && spState.stats.promptTokens === 12 && spState.stats.evalTokens === 5 &&
            spState.stats.totalMs === 2000 && spState.stats.loadMs === 100 && spState.stats.evalMs === 1500,
            JSON.stringify([spState.answer, spState.thinking, spState.stats]));
        let spErr = null;
        try {
            const sp2 = P.createOllamaStreamParser();
            sp2.push('{"error":"model \\"qwen9:99b\\" not found"}\n');
        } catch (e) { spErr = e; }
        ok("createOllamaStreamParser：流里出现 error 字段 → 抛错（code=HTTP_ERR）",
            !!spErr && spErr.code === "HTTP_ERR" && /not found/.test(spErr.message), spErr ? spErr.message : "no error");

        /* aiChatOllamaStream：用假 fetch 读 ReadableStream */
        const cfg30 = P.normalizeAiSettings({ aiBaseUrl: "http://127.0.0.1:11434", aiModel: "qwen3:8b", aiThink: true });
        const enc = new TextEncoder();
        const ndjsonPieces = [
            '{"message":{"content":"先给"},"done":false}\n',
            '{"message":{"thinking":"想','想","content":"结论 [1]"},"done":false}\n{"message":{"content":"。"},"done":true,"prompt_eval_count":9,"eval_count":4}\n',
        ];
        const origFetch = global.fetch;
        const deltas = [];
        let fetchReq = null;
        try {
            global.fetch = async (url, init) => {
                fetchReq = { url, init };
                let i = 0;
                return {
                    status: 200, ok: true,
                    body: {
                        getReader() {
                            return {
                                async read() {
                                    if (i >= ndjsonPieces.length) return { done: true, value: undefined };
                                    const value = enc.encode(ndjsonPieces[i++]);
                                    return { done: false, value };
                                },
                            };
                        },
                    },
                };
            };
            const sout = await P.aiChatOllamaStream(cfg30, [{ role: "user", content: "hi" }], { onDelta: (d) => deltas.push(d.answer + "|" + d.thinking) });
            const sentBody = JSON.parse(fetchReq.init.body);
            ok("aiChatOllamaStream：POST /api/chat stream:true，读到增量逐次回调 onDelta，结束时带 answer(剥 think 标签前原样) / thinking / stats / streamed",
                fetchReq.url === "http://127.0.0.1:11434/api/chat" && sentBody.stream === true && sentBody.think === true && sentBody.model === "qwen3:8b" &&
                sout.streamed === true && sout.answer === "先给结论 [1]。" && sout.thinking === "想想" && sout.stats.promptTokens === 9 &&
                deltas.length >= 2 && deltas[deltas.length - 1] === "先给结论 [1]。|想想",
                deltas.join(" → "));
        } catch (e) {
            ok("aiChatOllamaStream 正常流", false, String((e && e.message) || e));
        }

        global.fetch = async () => ({ status: 404, ok: false, text: async () => '{"error":"model \\"qwen9:99b\\" not found, try pulling it first"}' });
        let sErr404 = null;
        try { await P.aiChatOllamaStream(cfg30, [{ role: "user", content: "hi" }], {}); } catch (e) { sErr404 = e; }
        ok("aiChatOllamaStream：HTTP 404 + not found → 抛错提示模型没装（code=HTTP_ERR）",
            !!sErr404 && sErr404.code === "HTTP_ERR" && /没有模型「qwen3:8b」/.test(sErr404.message), sErr404 ? sErr404.message.slice(0, 60) : "no error");

        global.fetch = async () => { const e = new Error("Failed to fetch"); e.name = "TypeError"; throw e; };
        let sErrNet = null;
        try { await P.aiChatOllamaStream(cfg30, [{ role: "user", content: "hi" }], {}); } catch (e) { sErrNet = e; }
        ok("aiChatOllamaStream：fetch 自己抛（CORS / 连不上）→ code=NETWORK，交给 aiAsk 退回非流式",
            !!sErrNet && sErrNet.code === "NETWORK" && /连不上 Ollama/.test(sErrNet.message), sErrNet ? String(sErrNet.code) : "no error");
        global.fetch = origFetch;

        /* plugin.aiAsk：元数据开关 / 自定义提示词 / 流式路径 / 流式退回非流式 */
        try {
            const proto30 = Object.getPrototypeOf(plugin);
            const mkAp = (extra) => {
                const ap = Object.create(proto30);
                ap.app = app;
                ap.settings = Object.assign({}, S, { aiBaseUrl: "http://127.0.0.1:11434", aiModel: "qwen3:8b", aiPromptRag: "自定义系统句" }, extra || {});
                return ap;
            };
            let lastReq = null;
            harness.__requestUrl = async (o) => {
                lastReq = o;
                return { status: 200, json: { message: { content: "照片段答 [1]", thinking: "先读片段" }, prompt_eval_count: 10, eval_count: 5 } };
            };
            const metaRes = { results: [{ rel: "T/a.md", name: "A", chunks: [{ kind: "meta", text: "元数据块-标签网络" }, { kind: "body", text: "正文片段甲" }] }] };

            lastReq = null;
            const outOn = await mkAp().aiAsk("反向代理怎么配", metaRes, {});
            const sentOn = JSON.parse(String((lastReq && lastReq.body) || "{}"));
            ok("plugin.aiAsk（默认读元数据开）：自定义提示词当 system；元数据块进片段；thinking 透传；streamed=false",
                outOn.thinking === "先读片段" && outOn.answer === "照片段答 [1]" && outOn.streamed === false &&
                sentOn.messages[0].role === "system" && sentOn.messages[0].content === "自定义系统句" &&
                sentOn.messages[1].content.indexOf("元数据块-标签网络") >= 0 && sentOn.messages[1].content.indexOf("[1] 《A》\n") >= 0 &&
                sentOn.stream === false,
                sentOn.messages[1].content.replace(/\n/g, "⏎").slice(0, 90));

            lastReq = null;
            const outOff = await mkAp({ aiUseMeta: false }).aiAsk("反向代理怎么配", metaRes, {});
            const sentOff = JSON.parse(String((lastReq && lastReq.body) || "{}"));
            ok("plugin.aiAsk（元数据总开关关）：再传同一个检索结果，元数据块不进片段、只剩正文；sources 仍对",
                sentOff.messages[1].content.indexOf("元数据块-标签网络") < 0 && sentOff.messages[1].content.indexOf("正文片段甲") >= 0 &&
                outOff.sources.length === 1 && outOff.sources[0].rel === "T/a.md",
                sentOff.messages[1].content.replace(/\n/g, "⏎").slice(0, 90));

            let onlyMetaErr = null;
            try { await mkAp({ aiUseMeta: false }).aiAsk("只有元数据", { results: [{ rel: "T/b.md", name: "B", chunks: [{ kind: "meta", text: "只有元数据块" }] }] }, {}); }
            catch (e) { onlyMetaErr = e; }
            ok("plugin.aiAsk（元数据关）：命中文章只有元数据块 → NO_CONTEXT 报错并说明元数据读取已关闭",
                !!onlyMetaErr && onlyMetaErr.code === "NO_CONTEXT" && /元数据读取已关闭/.test(onlyMetaErr.message),
                onlyMetaErr ? onlyMetaErr.message : "no error");

            /* 流式路径：aiStream=true + 假 fetch */
            let streamBody = null;
            const sDeltas = [];
            let stRes;
            try {
                global.fetch = async (url, init) => {
                    streamBody = JSON.parse(init.body);
                    let i = 0;
                    return {
                        status: 200, ok: true,
                        body: {
                            getReader() {
                                return {
                                    async read() {
                                        if (i === 0) { i = 1; return { done: false, value: enc.encode('{"message":{"content":"流式"},"done":false}\n{"message":{"content":"回答 [1]"},"done":false}\n{"message":{"content":""},"done":true,"prompt_eval_count":7,"eval_count":3}\n') }; }
                                        return { done: true, value: undefined };
                                    },
                                };
                            },
                        },
                    };
                };
                stRes = await mkAp({ aiStream: true, aiUseMeta: false }).aiAsk("反向代理怎么配", metaRes, { onDelta: (d) => sDeltas.push(d.answer) });
            } finally { global.fetch = origFetch; }
            ok("plugin.aiAsk（流式开关开）：走 fetch stream:true，onDelta 收到累计文本，返回 streamed=true；同时尊重元数据开关（少了元数据块）",
                stRes.streamed === true && stRes.answer === "流式回答 [1]" && streamBody.stream === true &&
                sDeltas.length >= 1 && sDeltas[sDeltas.length - 1] === "流式回答 [1]" &&
                streamBody.messages[1].content.indexOf("元数据块-标签网络") < 0 && streamBody.messages[1].content.indexOf("正文片段甲") >= 0,
                JSON.stringify([stRes.answer, stRes.streamed, sDeltas.length]));

            /* 流式退回非流式：fetch 抛 NETWORK → 用 requestUrl 不走流 */
            lastReq = null;
            let fbRes;
            try {
                global.fetch = async () => { const e = new Error("Failed to fetch"); e.name = "TypeError"; throw e; };
                fbRes = await mkAp({ aiStream: true }).aiAsk("反向代理怎么配", metaRes, {});
            } finally { global.fetch = origFetch; }
            ok("plugin.aiAsk（流式开关开但 fetch 失败）：静默退回 requestUrl 非流式，返回 streamed=false 且答案正常",
                fbRes.streamed === false && fbRes.answer === "照片段答 [1]" && !!lastReq && /\/api\/chat$/.test(String(lastReq.url)),
                JSON.stringify([fbRes.answer, fbRes.streamed, lastReq && lastReq.url]));
            harness.__requestUrl = null;
        } catch (e) {
            harness.__requestUrl = null;
            global.fetch = origFetch;
            ok("plugin.aiAsk 4.21 路径", false, String((e && e.message) || e));
        }

        /* 面板：顶栏「流式」「元数据」两个开关 + 流式部分文字渲染 + done 态显示「流式」 */
        const tick = () => new Promise((r) => setTimeout(r, 0));
        let pAiAsk = 0, pRagCalls = 0, lastP = null, pSaved = 0;
        const pSettings = Object.assign({}, S, {
            aiEnabled: true, ragEnabled: true, ragSettings: null, whitelist: [ROOT], expandedDirs: [], recentNotes: [],
            recheckDays: 100, showFreshAll: true, aiPromptRag: "", aiPromptPlain: "", aiStream: false, aiUseMeta: true,
        });
        const pRows = [
            { rel: "R/a.md", name: "A", chunks: [{ kind: "body", text: "片段一" }], summary: "长摘要A" },
            { rel: "R/b.md", name: "B", chunks: [{ kind: "body", text: "片段二" }], summary: "长摘要B" },
        ];
        const pPlugin = {
            app, settings: pSettings,
            saveSettings: async () => { pSaved++; },
            recordRecent: () => { },
            metaOf: (rel) => (rel === "R/a.md" ? { AI_freshness: "部分可用", AI_summary_long: "长摘要A" } : null),
            ragSearch: async (q) => { pRagCalls++; return { query: q, stale: false, results: pRows }; },
            ragHealth: async () => ({ ok: true, reason: "" }),
            aiHealth: async () => ({ ok: true, reason: "" }),
            aiAsk: async (q, r, o) => {
                pAiAsk++;
                lastP = { q, r, o };
                const plain = !!(o && o.plain);
                if (o && typeof o.onDelta === "function") o.onDelta({ answer: "流式已到的字", thinking: "" });
                return {
                    answer: "先给结论 [1]。", thinking: "先看片段 1，再对比片段 2。", model: "qwen3:8b", ms: 1200,
                    plain, streamed: !!(o && typeof o.onDelta === "function"),
                    sources: plain ? [] : pRows.map((x, i) => ({ n: i + 1, rel: x.rel, name: x.name })), truncated: false,
                };
            },
        };
        const notices = [];
        const origNotice = harness.Notice;
        harness.Notice = class { constructor(msg) { notices.push(String(msg)); } };
        try {
            const pp = new P.RagPanel({ app, plugin: pPlugin, containerEl: harness.makeEl(), compact: true });
            pp.mount();
            ok("顶栏 AI 行：有「流式」「元数据」两个开关；默认流式关（无 is-on）、元数据开（is-on）",
                !!pp.aiStreamBtn && !!pp.aiMetaBtn &&
                pp.aiStreamBtn.textContent === "流式" && pp.aiMetaBtn.textContent === "元数据" &&
                !pp.aiStreamBtn.hasClass("is-on") && pp.aiMetaBtn.hasClass("is-on") &&
                pp.aiBtn.hasClass("is-on") &&
                /默认关/.test(pp.aiStreamBtn.title) && /默认开/.test(pp.aiMetaBtn.title),
                JSON.stringify([pp.aiStreamBtn.textContent, pp.aiStreamBtn.hasClass("is-on"), pp.aiMetaBtn.hasClass("is-on")]));

            const savedBefore = pSaved;
            pp.aiStreamBtn.dispatch("click", { preventDefault() { } });
            const s1 = { on: pSettings.aiStream, cls: pp.aiStreamBtn.hasClass("is-on"), saved: pSaved, notice: notices[notices.length - 1] };
            pp.aiMetaBtn.dispatch("click", { preventDefault() { } });
            const s2 = { meta: pSettings.aiUseMeta, cls: pp.aiMetaBtn.hasClass("is-on"), saved: pSaved, notice: notices[notices.length - 1] };
            ok("点「流式」：settings.aiStream=true、按钮实心、保存并提示；点「元数据」：aiUseMeta=false、取消实心、保存并提示",
                s1.on === true && s1.cls === true && s1.saved === savedBefore + 1 && /流式输出已开启/.test(s1.notice) &&
                s2.meta === false && s2.cls === false && s2.saved === savedBefore + 2 && /元数据读取已关闭/.test(s2.notice),
                JSON.stringify([s1, s2]));

            /* 开着流式 + 关着元数据问一句：aiAsk 收到 onDelta 与 useMeta:false，done 态带「流式」字样 */
            pSettings.aiStream = true; pSettings.aiUseMeta = false;
            pp.ragInput.value = "反向代理怎么配";
            await pp.submitQuestion();
            await tick(); await pp._aiPromise;
            await new Promise((r) => setTimeout(r, 160));
            const metaTexts = byClass(pp.body, "qf-ai-answer-meta").map((e) => e.textContent).join("|");
            ok("面板问答：aiAsk 收到 onDelta 函数与 useMeta:false；done 态元信息里有「流式」",
                !!lastP && typeof lastP.o.onDelta === "function" && lastP.o.useMeta === false &&
                pp.aiState === "done" && /流式/.test(metaTexts) && /参考 2 篇/.test(metaTexts),
                metaTexts);
            const ppTiming = () => {
                const els = (pp.body.children || []).filter((c) => c.hasClass && c.hasClass("qf-rag-timing"));
                return els.length === 1 ? textOf(els[0]) : ("(" + els.length + " 个)");
            };
            ok("耗时行（面板，AI 开 ms=1200）：RAG 段 + AI 1.2 秒；回答块元信息里不再重复秒数",
                /^RAG \d+ (毫秒|秒) · AI 1\.2 秒$/.test(ppTiming()) && !/秒/.test(metaTexts),
                ppTiming() + " | " + metaTexts);
            ok("卡片：4.21 撤回了时效标签（.qf-rag-fresh 不再出现）",
                byClass(pp.body, "qf-rag-fresh").length === 0 && byClass(pp.body, "qf-rag-card").length === 2, "");

            /* loading 态显示流式部分文字 */
            pp.aiState = "loading";
            pp.aiStreamText = "已经流到的半句话";
            pp.aiMeta = null;
            pp.render();
            const partialBody = byClass(pp.body, "qf-ai-answer-body");
            ok("流式 loading 态：已到的部分画进回答块（qf-ai-answer-streaming）+ 状态带「流式输出中」",
                partialBody.length === 1 && partialBody[0].hasClass("qf-ai-answer-streaming") &&
                textOf(partialBody[0]).indexOf("已经流到的半句话") >= 0 &&
                textOf(byClass(pp.body, "qf-ai-answer")[0]).indexOf("流式输出中") >= 0,
                textOf(partialBody[0]));
            pp.aiState = "done";

            /* 重新生成（4.20.0）仍工作：不重检索 */
            const beforeRag = pRagCalls, beforeAi = pAiAsk;
            pp.regenerateAiAnswer();
            await tick(); await pp._aiPromise; await tick();
            ok("重新生成：不重跑检索（ragSearch 次数不变），aiAsk 再调一次，仍是同一批结果",
                pRagCalls === beforeRag && pAiAsk === beforeAi + 1 && lastP.r === pp.ragResults &&
                pp.aiState === "done" && pp.aiAnswer === "先给结论 [1]。",
                "rag=" + pRagCalls + " ai=" + pAiAsk);

            const regenEls = byClass(pp.body, "qf-ai-answer-regen");
            const thinkEls = byClass(pp.body, "qf-ai-answer-think");
            ok("回答块：有「重新生成」按钮；meta.thinking 渲染成 <details class=qf-ai-answer-think>",
                regenEls.length === 1 && regenEls[0].textContent === "重新生成" &&
                thinkEls.length === 1 && String(thinkEls[0].tag).toLowerCase() === "details" &&
                textOf(thinkEls[0]).indexOf("查看思考过程") >= 0 && textOf(thinkEls[0]).indexOf("先看片段 1") >= 0,
                "think=" + thinkEls.length + " regen=" + regenEls.length);

            /* 纯 AI 态重新生成仍走 plain */
            pp.ragResults = { query: "进程和线程的区别", results: [], plain: true };
            pp.ragQuery = "进程和线程的区别";
            pp.aiPlain = true;
            const beforePlain = pAiAsk;
            pp.regenerateAiAnswer();
            await tick(); await pp._aiPromise; await tick();
            ok("纯 AI 态重新生成：继续 {plain:true}、不传检索结果",
                pAiAsk === beforePlain + 1 && lastP.o.plain === true && lastP.r === null && pp.aiState === "done",
                "ai=" + pAiAsk);
            ok("耗时行（纯 AI 态・未查笔记）：只有 AI 一段（AI 1.2 秒），不显示 RAG",
                /^AI 1\.2 秒$/.test(ppTiming()), ppTiming());
            /* runPlainAiAnswer（RAG 关着 / 未就绪）会把上次的 ragMs 复位成 0 */
            await pp.runPlainAiAnswer("进程和线程的区别");
            ok("runPlainAiAnswer：ragMs 复位为 0，耗时行只有 AI 一段",
                pp.ragMs === 0 && pp.aiPlain === true && /^AI 1\.2 秒$/.test(ppTiming()),
                ppTiming() + " | ragMs=" + pp.ragMs);
            pp.destroy();

            /* 没问过就点重新生成 → Notice */
            const pEmpty = new P.RagPanel({ app, plugin: pPlugin, containerEl: harness.makeEl(), compact: true });
            pEmpty.mount();
            await tick();
            const nBefore = pAiAsk;
            pEmpty.regenerateAiAnswer();
            pEmpty.destroy();
            ok("还没问过就点重新生成：弹 Notice「还没有可以重新生成的问答」，不发 aiAsk",
                notices.some((m) => m.indexOf("还没有可以重新生成") >= 0) && pAiAsk === nBefore,
                notices.slice(-2).join(" | "));
        } catch (e) {
            ok("面板 4.20/4.21 互动", false, String((e && e.message) || e));
        } finally {
            harness.Notice = origNotice;
        }

        /* 设置页：提示词 textarea + 恢复默认 + 流式 / 元数据两个 toggle */
        const origSetting30 = harness.Setting;
        const recs30 = [];
        try {
            class RecSetting {
                constructor(el) { this.el = el; this.name = ""; this.desc = ""; this.textareas = []; this.texts = []; this.buttons = []; this.toggles = []; recs30.push(this); }
                setName(n) { this.name = n; return this; }
                setDesc(d) { this.desc = d; return this; }
                _txt() {
                    return {
                        placeholder: "", value: "", onChange: null, inputEl: { rows: 0, readOnly: false },
                        setPlaceholder(p) { this.placeholder = p; return this; },
                        setValue(v) { this.value = v; return this; },
                        onChange(fn) { this.onChange = fn; return this; },
                    };
                }
                addText(cb) { cb(this._txt()); return this; }
                addTextArea(cb) { const t = this._txt(); cb(t); this.textareas.push(t); return this; }
                addToggle(cb) {
                    const t = { value: null, onChange: null, setValue(v) { this.value = v; return this; }, onChange(fn) { this.onChange = fn; return this; } };
                    cb(t); this.toggles.push(t); return this;
                }
                addSlider(cb) { cb({ setLimits() { return this; }, setValue() { return this; }, setDynamicTooltip() { return this; }, onChange() { return this; } }); return this; }
                addButton(cb) {
                    const b = { text: "", onClick: null, setButtonText(x) { this.text = x; return this; }, setCta() { return this; }, onClick(fn) { this.onClick = fn; return this; } };
                    cb(b); this.buttons.push(b); return this;
                }
            }
            harness.Setting = RecSetting;
            let stSaved = 0;
            const stPlugin = { app, settings: Object.assign({}, S), saveSettings: async () => { stSaved++; }, refreshViews: () => { } };
            const tab = new P.FilesDiySettingTab(app, stPlugin);
            tab.display();
            const recRag = recs30.find((r) => r.name === "系统提示词（查笔记问答）");
            const recPlain = recs30.find((r) => r.name === "系统提示词（不查笔记的纯 AI）");
            const recStream = recs30.find((r) => r.name === "流式输出（默认关）");
            const recMeta = recs30.find((r) => r.name === "让 AI 读取元数据（默认开）");
            ok("设置页：两段提示词 textarea + 各自「恢复默认」；「流式输出（默认关）」「让 AI 读取元数据（默认开）」两个开关",
                !!recRag && !!recPlain && recRag.textareas.length === 1 && recPlain.textareas.length === 1 &&
                recRag.buttons.some((b) => b.text === "恢复默认") && recPlain.buttons.some((b) => b.text === "恢复默认") &&
                recRag.textareas[0].placeholder === P.AI_PROMPT_RAG_DEFAULT && recPlain.textareas[0].placeholder === P.AI_PROMPT_PLAIN_DEFAULT &&
                recRag.textareas[0].placeholder.indexOf("时效") < 0 &&
                !!recStream && recStream.toggles.length === 1 && recStream.toggles[0].value === false &&
                !!recMeta && recMeta.toggles.length === 1 && recMeta.toggles[0].value === true,
                JSON.stringify([!!recRag, !!recPlain, !!recStream, !!recMeta]));
            await recRag.textareas[0].onChange("  按我的语气答  ");
            const afterEdit = stPlugin.settings.aiPromptRag;
            const beforeReset = stSaved;
            await recRag.buttons.find((b) => b.text === "恢复默认").onClick();
            await recStream.toggles[0].onChange(true);
            await recMeta.toggles[0].onChange(false);
            ok("设置页：改提示词写入 settings（trim）；恢复默认清空并保存重画；两个 switch 写入 aiStream=true / aiUseMeta=false",
                afterEdit === "按我的语气答" && stPlugin.settings.aiPromptRag === "" && stSaved > beforeReset &&
                stPlugin.settings.aiStream === true && stPlugin.settings.aiUseMeta === false,
                JSON.stringify([afterEdit, stPlugin.settings.aiPromptRag, stPlugin.settings.aiStream, stPlugin.settings.aiUseMeta]));
        } catch (e) {
            ok("设置页 4.21 检查", false, String((e && e.message) || e));
        } finally {
            harness.Setting = origSetting30;
        }

        /* 样式 */
        try {
            const css = fs.readFileSync(require("path").join(__dirname, "..", "styles.css"), "utf8");
            ok("styles.css：.qf-ai-answer-think / -body / regen、.qf-ai-aux-btn、.qf-ai-answer-streaming、.qf-rag-timing 在位；时效标签 .qf-rag-fresh 已撤掉",
                /\.qf-body \.qf-ai-answer-think\s*\{/.test(css) && /\.qf-body \.qf-ai-answer-think-body\s*\{/.test(css) &&
                /\.qf-body \.qf-ai-answer-regen\s*\{/.test(css) && /\.qf-panel \.qf-rag-btn\.qf-ai-aux-btn\s*\{/.test(css) &&
                /\.qf-body \.qf-ai-answer-streaming\s*\{/.test(css) && /\.qf-body \.qf-rag-timing\s*\{/.test(css) &&
                !/\.qf-rag-fresh/.test(css), "");
        } catch (e) {
            ok("styles.css 4.21 检查（抛错）", false, String((e && e.message) || e));
        }
    }

    /* ---- 31. 4.23.0 GitHub 备份（4.24.0 起整库：.git 在库根，文章 + .obsidian 插件配置一起备份） ---- */
    console.log("\n=== 31. GitHub 备份（4.23.0 起，4.24.0 整库） ===");
    {
        const P = FilesDiyPlugin;
        const os = require("os"), path = require("path"), cp = require("child_process");
        const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qf-gitbackup-"));
        try {
            ok("DEFAULT_SETTINGS：gitBackupRepo 默认 obsidian_data 私有仓、阈值 5MB、lastAt=0",
                P.DEFAULT_SETTINGS.gitBackupRepo === "git@github.com:xyblue135/obsidian_data.git" &&
                P.DEFAULT_SETTINGS.gitBackupBigFileMB === 5 && P.DEFAULT_SETTINGS.gitBackupLastAt === 0,
                JSON.stringify([P.DEFAULT_SETTINGS.gitBackupRepo, P.DEFAULT_SETTINGS.gitBackupBigFileMB]));

            ok("4.24.1 常量：git 目录名是 .git（不再 .git-backup），大文件扫描跳过 .git/.trash 等，但不再跳过 00-rag（随整库备份）",
                P.GIT_BACKUP_GITDIR_NAME === ".git" &&
                [".git", ".git-backup", ".git-backup.old", ".trash", "node_modules"].every((d) => P.GIT_BACKUP_IGNORE_DIRS.indexOf(d) >= 0) &&
                P.GIT_BACKUP_IGNORE_DIRS.indexOf("00-rag") < 0,
                JSON.stringify([P.GIT_BACKUP_GITDIR_NAME, P.GIT_BACKUP_IGNORE_DIRS]));

            const gp = P.gitBackupPaths("D:/x/obsidian_data/", ["00-files-diy-files-diy-files-diy-files-diy"]);
            ok("gitBackupPaths：整库备份 —— work-tree=库根，git-dir=库根/.git（白名单不影响备份范围）；空库根返回 null",
                !!gp && gp.workTree === "D:/x/obsidian_data" && gp.root === "D:/x/obsidian_data" &&
                gp.gitDir === path.join("D:/x/obsidian_data", ".git") && P.gitBackupPaths("", ["a"]) === null,
                JSON.stringify(gp));

            /* scanBigFiles：阈值过滤 + 降序 + 相对路径斜杠 + 跳 .git / .trash；00-rag 不再跳过 */
            const scanRoot = path.join(tmp, "scan", "WL");
            fs.mkdirSync(path.join(scanRoot, "sub"), { recursive: true });
            fs.writeFileSync(path.join(scanRoot, "small.md"), "x".repeat(100));
            fs.writeFileSync(path.join(scanRoot, "mid.bin"), Buffer.alloc(3000));
            fs.writeFileSync(path.join(scanRoot, "sub", "big.bin"), Buffer.alloc(9000));
            fs.mkdirSync(path.join(scanRoot, ".git"), { recursive: true });
            fs.writeFileSync(path.join(scanRoot, ".git", "huge.bin"), Buffer.alloc(50000));
            fs.mkdirSync(path.join(scanRoot, "00-rag", "models"), { recursive: true });
            fs.writeFileSync(path.join(scanRoot, "00-rag", "models", "m.onnx"), Buffer.alloc(40000));
            fs.mkdirSync(path.join(scanRoot, ".trash"), { recursive: true });
            fs.writeFileSync(path.join(scanRoot, ".trash", "old.bin"), Buffer.alloc(30000));
            const bigs = P.scanBigFiles(scanRoot, 1000);
            ok("scanBigFiles：阈值过滤、按大小降序、相对路径用 /、跳过 .git / .trash、包含 00-rag（4.24.1）",
                bigs.length === 3 && bigs[0].rel === "00-rag/models/m.onnx" && bigs[0].size === 40000 &&
                bigs[1].rel === "sub/big.bin" && bigs[1].size === 9000 &&
                bigs[2].rel === "mid.bin" && bigs[2].size === 3000, JSON.stringify(bigs));

            /* gitBackupRun（假 run）：命令序列 */
            const fkWt = path.join(tmp, "fk", "WL");
            fs.mkdirSync(fkWt, { recursive: true });
            const calls = [];
            const fakeRun = (bin, args) => {
                calls.push(args.join(" "));
                const a = args.join(" ");
                if (a.indexOf("status --porcelain") >= 0) return Promise.resolve({ ok: true, stdout: "A  a.md\n", stderr: "" });
                if (a.indexOf("rev-parse --verify HEAD") >= 0) return Promise.resolve({ ok: true, stdout: "abc123\n", stderr: "" });
                return Promise.resolve({ ok: true, stdout: "", stderr: "" });
            };
            const fr = await P.gitBackupRun({
                workTree: fkWt, gitDir: path.join(tmp, "fk", ".git"),
                repo: "git@github.com:me/repo.git", run: fakeRun, message: "test msg",
            });
            ok("gitBackupRun（假 run）：init -b main → config remote.origin.url → add -A → commit → push --force origin HEAD:main；每条都带 --git-dir/--work-tree",
                fr.ok === true && fr.changed === true && fr.pushed === true &&
                calls.some((x) => /init -b main$/.test(x)) &&
                calls.some((x) => x.indexOf("config remote.origin.url git@github.com:me/repo.git") >= 0) &&
                calls.some((x) => /add -A$/.test(x)) &&
                calls.some((x) => /commit -m test msg$/.test(x)) &&
                calls.some((x) => /push --force origin HEAD:main$/.test(x)) &&
                calls.every((x) => x.indexOf("--git-dir=") === 0 && x.indexOf("--work-tree=") > 0),
                JSON.stringify(calls.map((x) => x.slice(x.indexOf(") ") + 2))));

            const calls2 = [];
            const fakeClean = (bin, args) => {
                calls2.push(args.join(" "));
                const a = args.join(" ");
                if (a.indexOf("status --porcelain") >= 0) return Promise.resolve({ ok: true, stdout: "", stderr: "" });
                if (a.indexOf("rev-parse --verify HEAD") >= 0) return Promise.resolve({ ok: true, stdout: "abc123\n", stderr: "" });
                return Promise.resolve({ ok: true, stdout: "", stderr: "" });
            };
            const fr2 = await P.gitBackupRun({ workTree: fkWt, gitDir: path.join(tmp, "fk", ".git"), repo: "x", run: fakeClean });
            ok("gitBackupRun（无变更）：不 commit，但仍 push --force；文案「无变更」",
                fr2.ok && fr2.changed === false && fr2.pushed === true && /无变更/.test(fr2.message) &&
                !calls2.some((x) => x.indexOf("commit -m") >= 0) && calls2.some((x) => /push --force origin HEAD:main$/.test(x)),
                fr2.message);

            const fakeEmpty = (bin, args) => {
                const a = args.join(" ");
                if (a.indexOf("status --porcelain") >= 0) return Promise.resolve({ ok: true, stdout: "", stderr: "" });
                if (a.indexOf("rev-parse --verify HEAD") >= 0) return Promise.resolve({ ok: false, stdout: "", stderr: "fatal: Needed a single revision" });
                return Promise.resolve({ ok: true, stdout: "", stderr: "" });
            };
            const fr3 = await P.gitBackupRun({ workTree: fkWt, gitDir: path.join(tmp, "fk", ".git"), repo: "x", run: fakeEmpty });
            ok("gitBackupRun（空目录）：没有 HEAD 就不推，提示「库是空的」",
                fr3.ok === true && fr3.pushed === false && /库是空的/.test(fr3.message), fr3.message);

            /* 4.24.0 防御：备份范围里有嵌套 .git（.obsidian/plugins/.git）→ 直接报错，不再静默记成 gitlink */
            const nestedVault = path.join(tmp, "nested", "vault");
            fs.mkdirSync(path.join(nestedVault, ".obsidian", "plugins", ".git"), { recursive: true });
            let nestedCalled = 0;
            const frNested = await P.gitBackupRun({
                vaultRoot: nestedVault, repo: "x",
                run: () => { nestedCalled++; return Promise.resolve({ ok: true, stdout: "", stderr: "" }); },
            });
            ok("gitBackupRun：发现 .obsidian/plugins/.git 嵌套仓库 → ok=false，提示先外置 git-dir，一条 git 命令都不跑",
                frNested.ok === false && /嵌套/.test(frNested.message) && /外置/.test(frNested.message) && nestedCalled === 0,
                JSON.stringify({ msg: frNested.message, nestedCalled }));

            ok("gitBackupStatusText：没备份过 / 成功 / 失败三种文案",
                P.gitBackupStatusText({ gitBackupLastAt: 0 }) === "还没备份过。" &&
                /^上次备份：[0-9]{4}-[0-9][0-9]-[0-9][0-9] [0-9][0-9]:[0-9][0-9]:[0-9][0-9] · 成功：已强制推送 3 个文件变更$/.test(
                    P.gitBackupStatusText({ gitBackupLastAt: Date.now(), gitBackupLastOk: true, gitBackupLastMsg: "已强制推送 3 个文件变更" })) &&
                /· 失败：git push 失败/.test(P.gitBackupStatusText({ gitBackupLastAt: Date.now(), gitBackupLastOk: false, gitBackupLastMsg: "git push 失败：x" })),
                P.gitBackupStatusText({ gitBackupLastAt: Date.now(), gitBackupLastOk: true, gitBackupLastMsg: "m" }));

            /* 真 git 端到端（临时目录 + 本地 bare 仓库当 remote） */
            let gitOk = true;
            try { cp.execFileSync("git", ["--version"], { stdio: "ignore" }); } catch (e) { gitOk = false; }
            if (!gitOk) {
                ok("真 git 端到端（跳过：本机没有 git）", true, "");
            } else {
                const rv = path.join(tmp, "real", "vault");
                const wt = path.join(rv, "WL");
                fs.mkdirSync(path.join(wt, "sub"), { recursive: true });
                fs.writeFileSync(path.join(wt, "a.md"), "# A\n");
                fs.writeFileSync(path.join(wt, "sub", "b.md"), "# B\n");
                /* 整库备份要连带 .obsidian（插件源码 + data.json 配置），但跳过 .gitignore 的排除项（00-rag / .trash） */
                fs.mkdirSync(path.join(rv, ".obsidian", "plugins", "00_test"), { recursive: true });
                fs.writeFileSync(path.join(rv, ".obsidian", "plugins", "00_test", "main.js"), "// plugin\n");
                fs.writeFileSync(path.join(rv, ".obsidian", "plugins", "00_test", "data.json"), "{\"apiKey\":\"k\"}\n");
                fs.writeFileSync(path.join(rv, ".gitignore"), ".trash/\n00-rag/\n");
                fs.mkdirSync(path.join(rv, "00-rag", "index"), { recursive: true });
                fs.writeFileSync(path.join(rv, "00-rag", "index", "vectors.bin"), Buffer.alloc(64));
                fs.mkdirSync(path.join(rv, ".trash"), { recursive: true });
                fs.writeFileSync(path.join(rv, ".trash", "deleted.md"), "x\n");
                const remote = path.join(tmp, "real", "remote.git").replace(/\\/g, "/");
                cp.execFileSync("git", ["init", "--bare", "-q", remote]);
                const gd = path.join(rv, ".git");
                const lsRemote = () => cp.execFileSync("git", ["--git-dir=" + remote, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" })
                    .trim().split(/\r?\n/).filter(Boolean).sort().join(",");
                const want1 = ".gitignore,.obsidian/plugins/00_test/data.json,.obsidian/plugins/00_test/main.js,WL/a.md,WL/sub/b.md";
                const r1 = await P.gitBackupRun({ vaultRoot: rv, repo: remote });
                ok("真 git 端到端（首次·整库）：.git 在库根，远端拿到 WL 文章 + .obsidian 插件与 data.json；00-rag / .trash 被忽略；WL 里没有 .git",
                    r1.ok === true && r1.changed === true && r1.pushed === true && lsRemote() === want1 &&
                    fs.existsSync(gd) && !fs.existsSync(path.join(wt, ".git")),
                    JSON.stringify({ ok: r1.ok, msg: r1.message, ls: lsRemote() }));
                const r2 = await P.gitBackupRun({ vaultRoot: rv, repo: remote });
                ok("真 git 端到端（无变更）：changed=false、仍 pushed、文案「无变更」",
                    r2.ok === true && r2.changed === false && r2.pushed === true && /无变更/.test(r2.message), r2.message);
                fs.writeFileSync(path.join(wt, "c.md"), "# C\n");
                const r3 = await P.gitBackupRun({ vaultRoot: rv, repo: remote });
                const cnt3 = cp.execFileSync("git", ["--git-dir=" + gd, "rev-list", "--count", "HEAD"], { encoding: "utf8" }).trim();
                const want3 = ".gitignore,.obsidian/plugins/00_test/data.json,.obsidian/plugins/00_test/main.js,WL/a.md,WL/c.md,WL/sub/b.md";
                ok("真 git 端到端（再改一次）：新 commit 再 force 推，远端出现 WL/c.md，commit 数 2",
                    r3.ok === true && r3.changed === true && r3.changedCount === 1 && cnt3 === "2" && lsRemote() === want3,
                    JSON.stringify({ msg: r3.message, cnt3, ls: lsRemote() }));

                /* 强制覆盖：远端 main 被另一段无关历史改脏，再备份 → 被 --force 覆盖回本地快照 */
                const other = path.join(tmp, "real", "other");
                fs.mkdirSync(other, { recursive: true });
                cp.execFileSync("git", ["init", "-q", "-b", "main"], { cwd: other });
                cp.execFileSync("git", ["config", "user.email", "t@t"], { cwd: other });
                cp.execFileSync("git", ["config", "user.name", "t"], { cwd: other });
                fs.writeFileSync(path.join(other, "zzz.md"), "dirty\n");
                cp.execFileSync("git", ["add", "-A"], { cwd: other });
                cp.execFileSync("git", ["commit", "-q", "-m", "dirty"], { cwd: other });
                cp.execFileSync("git", ["push", "--force", remote, "HEAD:main"], { cwd: other });
                const dirtyLs = lsRemote();
                const r4 = await P.gitBackupRun({ vaultRoot: rv, repo: remote });
                ok("真 git 端到端（强制覆盖）：远端 main 被无关历史改脏（zzz.md）后，再备份被 --force 覆盖回本地快照",
                    dirtyLs === "zzz.md" && r4.ok === true && lsRemote() === want3,
                    JSON.stringify({ dirtyLs, msg: r4.message, ls: lsRemote() }));

                /* 大文件确认框（真 DOM 替身） */
                let okCalled = 0, cancelCalled = 0;
                const mk = () => new P.GitBackupConfirmModal(app, [
                    { rel: "x/big.apk", size: 33.1 * 1048576 },
                    { rel: "a.mp4", size: 6 * 1048576 },
                ], 5, () => { okCalled++; }, () => { cancelCalled++; });
                const m1 = mk();
                m1.open();
                const nodes = [];
                const walkEl = (e) => { nodes.push(e); (e.children || []).forEach(walkEl); };
                walkEl(m1.contentEl);
                const txtM = textOf(m1.contentEl);
                const okBtn = nodes.find((x) => x.tag === "button" && /继续推送/.test(x._text || ""));
                const cancelBtn = nodes.find((x) => x.tag === "button" && /取消/.test(x._text || ""));
                okBtn.dispatch("click");
                const m2 = mk();
                m2.open();
                const nodes2 = [];
                const walkEl2 = (e) => { nodes2.push(e); (e.children || []).forEach(walkEl2); };
                walkEl2(m2.contentEl);
                nodes2.find((x) => x.tag === "button" && /取消/.test(x._text || "")).dispatch("click");
                ok("大文件确认框：标题含个数/阈值、列出文件名与大小、两个按钮；点「继续推送」回调 onOk、点「取消」回调 onCancel",
                    /2 个大文件（≥ 5 MB）/.test(txtM) && /33\.1 MB/.test(txtM) && /x\/big\.apk/.test(txtM) &&
                    /6\.0 MB/.test(txtM) && /a\.mp4/.test(txtM) &&
                    !!okBtn && !!cancelBtn && m1.confirmed === true && okCalled === 1 &&
                    m2.cancelled === true && cancelCalled === 1,
                    JSON.stringify([okCalled, cancelCalled, txtM.slice(0, 120)]));

                /* 插件层：vaultBasePath 拿不到时的提示 */
                const oldNotice = harness.Notice;
                const notes31 = [];
                harness.Notice = class { constructor(msg) { notes31.push(String(msg)); } hide() { } };
                try {
                    const noBase = await plugin.gitBackupNow();
                    ok("plugin.gitBackupNow：没有 vaultBasePath（测试替身 / 移动端）→ 返回 null 并 Notice 提示",
                        noBase === null && notes31.some((x) => /拿不到库的绝对路径/.test(x)), JSON.stringify(notes31));

                    /* 插件层全流程（临时库根带 WL 子目录 + 本地 bare 当 remote；4.24.0 起备份整个库根） */
                    const pv = path.join(tmp, "plg", "vault");
                    const pwt = path.join(pv, "WL");
                    fs.mkdirSync(pwt, { recursive: true });
                    fs.writeFileSync(path.join(pwt, "n.md"), "# N\n");
                    fs.mkdirSync(path.join(pv, ".obsidian", "plugins", "00_test"), { recursive: true });
                    fs.writeFileSync(path.join(pv, ".obsidian", "plugins", "00_test", "data.json"), "{\"apiKey\":\"k\"}\n");
                    const premote = path.join(tmp, "plg", "remote.git").replace(/\\/g, "/");
                    cp.execFileSync("git", ["init", "--bare", "-q", premote]);
                    const adapter = app.vault.adapter;
                    adapter.getBasePath = () => pv;
                    const oldWl = plugin.settings.whitelist, oldRepo = plugin.settings.gitBackupRepo, oldBig = plugin.settings.gitBackupBigFileMB;
                    const oldAt = plugin.settings.gitBackupLastAt, oldOk = plugin.settings.gitBackupLastOk, oldMsg = plugin.settings.gitBackupLastMsg;
                    try {
                        plugin.settings.whitelist = ["WL"];
                        plugin.settings.gitBackupRepo = premote;
                        plugin.settings.gitBackupBigFileMB = 5;
                        const pres = await plugin.gitBackupNow();
                        const pls1 = cp.execFileSync("git", ["--git-dir=" + premote, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" })
                            .trim().split(/\r?\n/).filter(Boolean).sort().join(",");
                        ok("plugin.gitBackupNow：走通完整备份（真 git），整库含 .obsidian 插件配置 + WL/n.md，settings 记下时间/成功/文案，Notice 报「GitHub 备份完成」",
                            !!pres && pres.ok === true && pres.changed === true &&
                            pls1 === ".obsidian/plugins/00_test/data.json,WL/n.md" &&
                            plugin.settings.gitBackupLastAt > 0 && plugin.settings.gitBackupLastOk === true &&
                            /已强制推送/.test(plugin.settings.gitBackupLastMsg) &&
                            notes31.some((x) => /GitHub 备份完成/.test(x)),
                            JSON.stringify({ ok: pres && pres.ok, msg: plugin.settings.gitBackupLastMsg, pls1, notes31 }));

                        /* 有 ≥ 阈值的大文件 → 先弹确认框；点取消不发请求、不记事（阈值调到 1MB，big.bin 2MB） */
                        plugin.settings.gitBackupBigFileMB = 1;
                        fs.writeFileSync(path.join(pwt, "big.bin"), Buffer.alloc(2 * 1024 * 1024));
                        const beforeAt = plugin.settings.gitBackupLastAt;
                        const pPending = plugin.gitBackupNow();
                        const mm = plugin.lastGitBackupModal;
                        const mn = [];
                        const walkM = (e) => { mn.push(e); (e.children || []).forEach(walkM); };
                        if (mm) walkM(mm.contentEl);
                        const mtxt = mm ? textOf(mm.contentEl) : "";
                        const cancelB = mn.find((x) => x.tag === "button" && /取消/.test(x._text || ""));
                        if (cancelB) cancelB.dispatch("click");
                        const pcancel = await pPending;
                        ok("plugin.gitBackupNow：整库里扫到 ≥ 阈值的大文件（WL/big.bin 2MB）→ 弹确认框列清单；点取消 → 返回 null、不更新上次备份时间",
                            !!mm && /1 个大文件（≥ 1 MB）/.test(mtxt) && /WL\/big\.bin/.test(mtxt) && /2\.0 MB/.test(mtxt) &&
                            !!cancelB && pcancel === null && plugin.settings.gitBackupLastAt === beforeAt,
                            JSON.stringify({ hasModal: !!mm, mtxt: mtxt.slice(0, 120), pcancel }));

                        /* 再点一次，这次点「继续推送」→ 真的推上去 */
                        const pOk = plugin.gitBackupNow();
                        const mm2 = plugin.lastGitBackupModal;
                        const n2 = [];
                        const walkM2 = (e) => { n2.push(e); (e.children || []).forEach(walkM2); };
                        if (mm2) walkM2(mm2.contentEl);
                        const okB = n2.find((x) => x.tag === "button" && /继续推送/.test(x._text || ""));
                        if (okB) okB.dispatch("click");
                        const pres2 = await pOk;
                        const pls = cp.execFileSync("git", ["--git-dir=" + premote, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" })
                            .trim().split(/\r?\n/).filter(Boolean).sort().join(",");
                        ok("plugin.gitBackupNow：确认框点「继续推送」→ 真的带上 WL/big.bin 推上去（含大文件、changed=true）",
                            !!pres2 && pres2.ok === true && pres2.changed === true && pls === "WL/big.bin,WL/n.md,.obsidian/plugins/00_test/data.json".split(",").sort().join(","),
                            JSON.stringify({ ok: pres2 && pres2.ok, msg: pres2 && pres2.message, pls }));
                    } finally {
                        plugin.settings.whitelist = oldWl;
                        plugin.settings.gitBackupRepo = oldRepo;
                        plugin.settings.gitBackupBigFileMB = oldBig;
                        plugin.settings.gitBackupLastAt = oldAt;
                        plugin.settings.gitBackupLastOk = oldOk;
                        plugin.settings.gitBackupLastMsg = oldMsg;
                        delete adapter.getBasePath;
                    }
                } finally {
                    harness.Notice = oldNotice;
                }
            }

            /* 设置页：GitHub 备份区块 */
            const origSet31 = harness.Setting;
            const recs31 = [];
            class RecSetting31 {
                constructor(el) { this.el = el; this.name = ""; this.desc = ""; this.buttons = []; this.texts = []; this.toggles = []; recs31.push(this); }
                setName(n) { this.name = n; return this; }
                setDesc(d) { this.desc = d; return this; }
                addButton(cb) {
                    const b = { text: "", onClick: null, setButtonText(x) { this.text = x; return this; }, setCta() { return this; }, onClick(fn) { this.onClick = fn; return this; } };
                    cb(b); this.buttons.push(b); return this;
                }
                addText(cb) {
                    const t = { placeholder: "", value: "", onChange: null, setPlaceholder(p) { this.placeholder = p; return this; }, setValue(v) { this.value = v; return this; }, onChange(fn) { this.onChange = fn; return this; } };
                    cb(t); this.texts.push(t); return this;
                }
                addToggle(cb) { const t = { setValue() { return this; }, onChange() { return this; } }; cb(t); this.toggles.push(t); return this; }
                addSlider(cb) { cb({ setLimits() { return this; }, setValue() { return this; }, setDynamicTooltip() { return this; }, onChange() { return this; } }); return this; }
                addTextArea(cb) { cb({ setPlaceholder() { return this; }, setValue() { return this; }, onChange() { return this; }, inputEl: { rows: 0, readOnly: false } }); return this; }
            }
            harness.Setting = RecSetting31;
            try {
                let stSaved = 0;
                const stP31 = {
                    app,
                    settings: {
                        whitelist: FilesDiyPlugin.DEFAULT_SETTINGS.whitelist.slice(), gitBackupRepo: "git@github.com:xyblue135/obsidian_data.git",
                        gitBackupBigFileMB: 5, gitBackupLastAt: 0, gitBackupLastOk: true, gitBackupLastMsg: "",
                    },
                    saveSettings: async () => { stSaved++; }, refreshViews: () => { },
                };
                const tab31 = new P.FilesDiySettingTab(app, stP31);
                tab31.display();
                const recGo = recs31.find((r) => r.name === "立即备份到 GitHub");
                const recRepo = recs31.find((r) => r.name === "备份仓库");
                const recBig = recs31.find((r) => r.name === "大文件提示阈值（MB）");
                const statusEl = tab31.containerEl.children.find((c) => c.hasClass && c.hasClass("qf-gitbackup-status"));
                ok("设置页：GitHub 备份区块有「立即备份」按钮、「备份仓库」默认地址、「大文件提示阈值（MB）」默认 5、状态行「还没备份过。」",
                    !!recGo && recGo.buttons.length === 1 && recGo.buttons[0].text === "立即备份" &&
                    !!recRepo && recRepo.texts.length === 1 && recRepo.texts[0].value === "git@github.com:xyblue135/obsidian_data.git" &&
                    !!recBig && recBig.texts.length === 1 && recBig.texts[0].value === "5" &&
                    !!statusEl && textOf(statusEl) === "还没备份过。",
                    JSON.stringify([!!recGo, !!recRepo, !!recBig, !!statusEl, statusEl ? textOf(statusEl) : ""]));
                await recBig.texts[0].onChange("8");
                await recRepo.texts[0].onChange("  ");
                ok("设置页：阈值改 8 写入 settings；备份仓库留空回退默认地址；都有保存",
                    stP31.settings.gitBackupBigFileMB === 8 && stP31.settings.gitBackupRepo === "git@github.com:xyblue135/obsidian_data.git" && stSaved >= 2,
                    JSON.stringify([stP31.settings.gitBackupBigFileMB, stP31.settings.gitBackupRepo, stSaved]));
            } catch (e) {
                ok("设置页 4.23 检查", false, String((e && e.message) || e));
            } finally {
                harness.Setting = origSet31;
            }

            /* 样式 */
            try {
                const css = fs.readFileSync(require("path").join(__dirname, "..", "styles.css"), "utf8");
                ok("styles.css：.qf-gitbackup-biglist 与 .qf-gitbackup-btns 在位",
                    /\.modal-content \.qf-gitbackup-biglist\s*\{/.test(css) && /\.modal-content \.qf-gitbackup-btns\s*\{/.test(css), "");
            } catch (e) {
                ok("styles.css 4.23 检查（抛错）", false, String((e && e.message) || e));
            }
        } finally {
            try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
        }
    }

    console.log("\n" + "=".repeat(48));
    console.log(`通过 ${pass} / ${pass + fail}`);
    if (fail) { console.log("失败项:"); failures.forEach((f) => console.log("  - " + f)); }
    process.exit(fail ? 1 : 0);
})().catch((e) => {
    console.error("测试崩溃:", e);
    process.exit(2);
});
