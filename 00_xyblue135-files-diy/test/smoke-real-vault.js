/*
 * 冒烟：用「真实的 data.json + 真实的库」完整走一遍插件加载。
 *
 * 为什么单独一个脚本：离线测试用的是默认设置，而 Obsidian 里用的是
 * 你盘上的 data.json（里面是 whitelist / expandedDirs 这些老值）。
 * 3.0.0 新增了 6 个 token 键，必须确认「老 data.json + 新代码」不会让 onload 抛错
 * —— 抛了就是重启后整个面板白屏，而这种事在测试里看不见。
 *
 * 运行：node test/smoke-real-vault.js
 */
"use strict";
const fs = require("fs");
const path = require("path");
const Module = require("module");
const harness = require("./harness");

global.window = global;
global.document = { createElement: () => ({}), head: { appendChild() { } } };
require("../lib/pinyin.js");

const origLoad = Module._load;
Module._load = function (request) {
    if (request === "obsidian") return harness;
    return origLoad.apply(this, arguments);
};

const FilesDiyPlugin = require("../main.js");
const ROOT = "00-files-diy-files-diy-files-diy-files-diy";

let pass = 0, fail = 0;
function ok(name, cond, detail) {
    if (cond) { pass++; console.log("  ✓ " + name + (detail ? "  " + detail : "")); }
    else { fail++; console.log("  ✗ " + name + "  " + (detail || "")); }
}

(async function main() {
    const dataPath = path.join(__dirname, "..", "data.json");
    const saved = JSON.parse(fs.readFileSync(dataPath, "utf8"));
    console.log("\n=== 用真实 data.json 加载（" + Object.keys(saved).length + " 个键）===");

    const vault = new harness.FakeVault(ROOT);
    const app = {
        vault,
        metadataCache: new harness.FakeMetadataCache(vault),
        workspace: {
            getLastOpenFiles: () => [], onLayoutReady: () => { },
            getLeavesOfType: () => [], getLeftLeaf: () => null,
            revealLeaf: () => { }, detachLeavesOfType: () => { }, openLinkText: () => { },
        },
    };

    const plugin = new FilesDiyPlugin(app, { dir: "plugins/00_xyblue135-files-diy" });
    plugin.loadData = async () => JSON.parse(JSON.stringify(saved));   // ← 盘上那份
    plugin.saveData = async () => { };

    let err = null;
    try { await plugin.onload(); await plugin.metaReady; } catch (e) { err = e; }
    ok("onload 不抛错", !err, err ? (err && err.message) : "");

    if (err) { console.log("\n通过 " + pass + " / " + (pass + fail)); process.exit(1); }

    /* 1. 老的 data.json 值要被保留，缺的新键要补默认值 */
    ok("whitelist 保留盘上的值",
        JSON.stringify(plugin.settings.whitelist) === JSON.stringify(saved.whitelist),
        JSON.stringify(plugin.settings.whitelist));
    ok("盘上没有的 token 键补上了默认值",
        plugin.settings.tokenCountEnabled === true &&
        plugin.settings.tokenDebounceMs === 5000 &&
        plugin.settings.tokenUnifiedFactor === 0.55,
        "tokenCountEnabled=" + plugin.settings.tokenCountEnabled +
        " debounce=" + plugin.settings.tokenDebounceMs +
        " factor=" + plugin.settings.tokenUnifiedFactor);
    ok("老键一个没丢",
        Object.keys(saved).every((k) => plugin.settings[k] !== undefined),
        Object.keys(saved).filter((k) => plugin.settings[k] === undefined).join(",") || "全在");

    /* 2. 真库建索引 */
    const index = plugin.index;
    index.build();
    const items = index.items;
    ok("索引篇数 = 771（12-11 复测：768 + 之后又写了 3 篇）", items.length === 771, "实际 " + items.length);

    /* 3. 用 JS 侧格式规则复算，和 pyyaml 体检对账（schema 2：2026-12-22 迁移后） */
    const sum = { missing: 0, empty: 0, fail: 0, warn: 0 };
    for (const it of items) {
        const f = it.format || { missing: [], empty: [], fail: [], warn: [] };
        sum.missing += f.missing.length;
        sum.empty += f.empty.length;
        sum.fail += f.fail.length;
        sum.warn += f.warn.length;
    }
    ok("格式错 fail = 0（与 verify-metadata.py 一致）", sum.fail === 0, JSON.stringify(sum));
    /* missing/empty 这两条不是「规则对不对」的断言，而是「库现在有多少洞」的快照。
     * 数字变了说明你（或 AI 插件）往里写/删了笔记，先跑一遍体检确认不是插件写坏，
     * 再把这里的数改成新值 —— 不要为了让它绿而去改插件。 */
    ok("缺键 missing = 0（schema 2 迁移已补齐）", sum.missing === 0, "missing=" + sum.missing);
    ok("空值 empty = 205（快照，库里可选字段留 null 的真实遗留）", sum.empty === 205, "empty=" + sum.empty);
    ok("超长 warn = 25", sum.warn === 25, "warn=" + sum.warn);
    ok("每篇都带 format 字段", items.every((i) => i.format), "");

    /* 3b. schema 2 结构快照 */
    const P = FilesDiyPlugin;
    const metas = items.map((it) => plugin.metaOf(it.file));
    ok("每篇元数据 14 键齐全且顺序与 FORMAT_KEYS 一致",
        metas.every((m) => !!m && Object.keys(m).join(",") === P.FORMAT_KEYS.join(",")),
        metas.filter((m) => !m || Object.keys(m).join(",") !== P.FORMAT_KEYS.join(",")).length + " 篇不符");
    ok("canonicalMeta 对已迁移数据幂等",
        metas.every((m) => JSON.stringify(P.canonicalMeta(m)) === JSON.stringify(m)),
        "0 篇变化");
    ok("updated 全部是 ISO 8601（AI_last_verified 允许 null）",
        metas.every((m) => P.isIsoStamp(m.updated) && (m.AI_last_verified == null || P.isIsoStamp(m.AI_last_verified))),
        metas.filter((m) => !P.isIsoStamp(m.updated)).length + " 篇 updated 异常");
    const cntShape = { title: 0, tags: 0, qa: 0, take: 0, verified: 0 };
    let shapeBad = 0;
    for (const m of metas) {
        if (m.AI_title != null) {
            cntShape.title++;
            if (!Array.isArray(m.AI_title) || !m.AI_title.length || m.AI_title.some((x) => typeof x !== "string" || !x)) shapeBad++;
        }
        if (m.AI_tags != null) {
            cntShape.tags++;
            if (!Array.isArray(m.AI_tags) || !m.AI_tags.length ||
                m.AI_tags.some((x) => typeof x !== "string" || !x || /\s/.test(x) || x[0] === "#") ||
                new Set(m.AI_tags).size !== m.AI_tags.length) shapeBad++;
        }
        if (m.AI_qa != null) {
            cntShape.qa++;
            if (!Array.isArray(m.AI_qa) || !m.AI_qa.length ||
                m.AI_qa.some((x) => !x || typeof x.q !== "string" || !x.q || typeof x.a !== "string" || !x.a)) shapeBad++;
        }
        if (m.AI_take != null) {
            cntShape.take++;
            if (typeof m.AI_take !== "string" || m.AI_take.indexOf(P.TAKE_PREFIX) === 0) shapeBad++;
        }
        if (m.AI_last_verified != null) cntShape.verified++;
        if (m.AI_technical_depth != null && !(typeof m.AI_technical_depth === "number" && m.AI_technical_depth >= 0 && m.AI_technical_depth <= 100)) shapeBad++;
        if (typeof m.token_count !== "number" || m.token_count < 0) shapeBad++;
    }
    ok("AI_title / AI_tags / AI_qa 全是数组结构，AI_take 无旧前缀，标签无空白无 #",
        shapeBad === 0 && cntShape.title === 749 && cntShape.tags === 750 &&
        cntShape.qa === 749 && cntShape.take === 749 && cntShape.verified === 754,
        JSON.stringify(cntShape) + " shapeBad=" + shapeBad);
    const freshCount = { fresh: 0, partial: 0, stale: 0 };
    let freshBad = 0;
    for (const m of metas) {
        if (m.AI_freshness == null) continue;
        if (Object.prototype.hasOwnProperty.call(freshCount, m.AI_freshness)) freshCount[m.AI_freshness]++;
        else freshBad++;
    }
    ok("AI_freshness 全部是 fresh / partial / stale 枚举（fresh 649 / partial 113）",
        freshBad === 0 && freshCount.fresh === 649 && freshCount.partial === 113 && freshCount.stale === 0,
        JSON.stringify(freshCount) + " bad=" + freshBad);

    /* 4. 面板筛选：@缺键 / @格式 应与上面数字自洽 */
    const nokey = index.search("@缺键").length;
    const bad = index.search("@格式").length;
    ok("@缺键 篇数 = 29（快照：空值字段涉及的篇数）", nokey === 29, "实际 " + nokey);
    ok("@格式 筛出 0 篇", bad === 0, "实际 " + bad);

    /* 未知键：真库曾有 visibilit / source / triage；schema 2 迁移后已清零（未知键的筛选与报告
     * 逻辑由 run-tests.js 的临时探针覆盖）。 */
    const unk = index.search("@未知键");
    ok("@未知键 命中 0 篇（库里的拼错键已清）", unk.length === 0, unk.length + " 篇");
    /* 结构体检：库里约定每篇都是「名字/名字.md」。 */
    const split = index.search("@异名").length;
    const same = index.search("@同名").length;
    ok("@异名 0 / @同名 771", split === 0 && same === 771 && split + same === items.length, split + " / " + same);

    /* 空文件夹：树由笔记长出来，空目录必须另外从 getAllLoadedFiles 补进来。
     * 真库当前 7 个空目录，一律要能看见；但 total 必须是 0（一个笔记都不算），且任何一个都不能是 files。 */
    const tree = index.tree();
    const blanks = [];
    (function walk(n) {
        for (const k of n.children || []) {
            if (k.type !== "folder") continue;
            if (!k.children.length) blanks.push(k);
            walk(k);
        }
    })(tree);
    ok("空文件夹露出 = 7 个", blanks.length === 7,
        "实际 " + blanks.length + (blanks.length ? "：" + blanks.map((b) => b.name).join(" / ") : ""));
    ok("空文件夹 total = 0（不冒充笔记）", blanks.every((b) => b.total === 0),
        blanks.filter((b) => b.total).map((b) => b.name + "=" + b.total).join(",") || "全是 0");
    ok("空文件夹里没有 files", blanks.every((b) => b.name !== "files"),
        blanks.map((b) => b.name).join(","));
    /* 节点级 @空目录 不返回笔记（笔记永远不是空目录），面板侧的空白数由 buildFilter 给 */
    ok("@空目录 在索引层返回 0 篇（空目录不是笔记）", index.search("@空目录").length === 0,
        "实际 " + index.search("@空目录").length);

    console.log("\n通过 " + pass + " / " + (pass + fail));
    process.exit(fail ? 1 : 0);
})();
