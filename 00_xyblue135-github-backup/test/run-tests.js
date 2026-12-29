/*
 * github-backup 离线测试（Node 直接跑，不开 Obsidian、不联网）。
 * 用法：node test/run-tests.js
 * 第 2 节用真 git + 本地临时 bare 仓库当 remote 做端到端。
 */
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const cp = require("child_process");
const Module = require("module");

/* ---------------- 极简 Obsidian 替身 ---------------- */
function makeEl() {
    const el = {
        children: [], _cls: new Set(), _text: "", attrs: {}, tag: "", settings: {}, _ev: {},
        empty() { this.children.length = 0; return this; },
        createEl(tag, o) {
            const e = makeEl();
            e.tag = tag;
            e.settings = o || {};
            if (e.settings.cls) String(e.settings.cls).split(/\s+/).filter(Boolean).forEach((c) => e._cls.add(c));
            if (e.settings.text != null) e._text = String(e.settings.text);
            e.parent = this;
            this.children.push(e);
            return e;
        },
        createDiv(o) { return this.createEl("div", o); },
        createSpan(o) { return this.createEl("span", o); },
        setText(t) { this._text = t; return this; },
        addClass(c) { this._cls.add(c); return this; },
        addEventListener(type, fn) { (this._ev[type] = this._ev[type] || []).push(fn); },
        dispatch(type, ev) { for (const fn of (this._ev[type] || [])) fn(ev || {}); },
        get textContent() { return this._text; },
    };
    return el;
}
const notices = [];
class Notice { constructor(msg) { this.msg = msg; notices.push(msg); } hide() { } }
class Modal {
    constructor(app) { this.app = app; this.contentEl = makeEl(); this.modalEl = makeEl(); }
    open() { this.onOpen && this.onOpen(); }
    close() { this.onClose && this.onClose(); }
}
class PluginSettingTab { constructor(app, plugin) { this.app = app; this.plugin = plugin; this.containerEl = makeEl(); } }
const settingInstances = [];
class Setting {
    constructor(containerEl) { this.containerEl = containerEl; this.name = ""; this.desc = ""; settingInstances.push(this); }
    setName(v) { this.name = v; return this; }
    setDesc(v) { this.desc = v; return this; }
    addText(cb) {
        const t = {
            placeholder: "", value: "", _onChange: null,
            setPlaceholder(v) { t.placeholder = v; return t; },
            setValue(v) { t.value = v; return t; },
            onChange(fn) { t._onChange = fn; return t; },
        };
        this.text = t;
        if (cb) cb(t);
        return this;
    }
    addButton(cb) {
        const b = {
            text: "", cta: false, _onClick: null,
            setButtonText(v) { b.text = v; return b; },
            setCta() { b.cta = true; return b; },
            onClick(fn) { b._onClick = fn; return b; },
        };
        this.button = b;
        if (cb) cb(b);
        return this;
    }
}
class Plugin {
    constructor(app, manifest) {
        this.app = app;
        this.manifest = manifest || {};
        this._data = {};
        this.commands = [];
        this.settingTabs = [];
    }
    async loadData() { return this._data; }
    async saveData(d) { this._data = JSON.parse(JSON.stringify(d)); }
    addCommand(c) { this.commands.push(c); }
    addSettingTab(t) { this.settingTabs.push(t); }
    addRibbonIcon() { return { addClass() { } }; }
    registerEvent() { }
}
const harness = { Modal, Plugin, PluginSettingTab, Setting, Notice, makeEl };
const origLoad = Module._load;
Module._load = function (request) {
    if (request === "obsidian") return harness;
    return origLoad.apply(this, arguments);
};
const PLUGIN_DIR = path.join(__dirname, "..");
const P = require(path.join(PLUGIN_DIR, "main.js"));
const manifest = require(path.join(PLUGIN_DIR, "manifest.json"));

/* ---------------- 断言工具 ---------------- */
let passed = 0, failed = 0;
const failures = [];
function ok(name, cond, detail) {
    if (cond) { passed++; console.log("  ✓ " + name); }
    else {
        failed++;
        failures.push(name);
        console.log("  ✗ " + name + (detail !== undefined ? "  " + (typeof detail === "string" ? detail : JSON.stringify(detail)) : ""));
    }
}
function textOf(el) {
    let s = el._text || "";
    (el.children || []).forEach((c) => { s += " " + textOf(c); });
    return s;
}
function walkEl(el, fn) { fn(el); (el.children || []).forEach((c) => walkEl(c, fn)); }

(async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "qf-ghbackup-"));
    try {
        /* ---- 1. 基础：manifest / 默认设置 / 常量 / 路径 ---- */
        console.log("\n=== 1. 基础 ===");
        ok("manifest：id=00_xyblue135-github-backup、version 1.0.0、isDesktopOnly=true",
            manifest.id === "00_xyblue135-github-backup" && manifest.version === "1.0.0" && manifest.isDesktopOnly === true,
            JSON.stringify([manifest.id, manifest.version, manifest.isDesktopOnly]));
        ok("DEFAULT_SETTINGS：obsidian_data 私有仓、阈值 5MB、lastAt=0",
            P.DEFAULT_SETTINGS.gitBackupRepo === "git@github.com:xyblue135/obsidian_data.git" &&
            P.DEFAULT_SETTINGS.gitBackupBigFileMB === 5 && P.DEFAULT_SETTINGS.gitBackupLastAt === 0 &&
            P.DEFAULT_SETTINGS.gitBackupLastOk === true && P.DEFAULT_SETTINGS.gitBackupLastMsg === "",
            JSON.stringify(P.DEFAULT_SETTINGS));
        ok("常量：git 目录名 .git，扫描跳过 .git/.trash 等但不跳过 00-rag",
            P.GIT_BACKUP_GITDIR_NAME === ".git" &&
            [".git", ".git-backup", ".git-backup.old", ".trash", "node_modules"].every((d) => P.GIT_BACKUP_IGNORE_DIRS.indexOf(d) >= 0) &&
            P.GIT_BACKUP_IGNORE_DIRS.indexOf("00-rag") < 0,
            JSON.stringify(P.GIT_BACKUP_IGNORE_DIRS));
        const gp = P.gitBackupPaths("D:/x/obsidian_data/");
        ok("gitBackupPaths：work-tree=库根，git-dir=库根/.git；空库根返回 null",
            !!gp && gp.workTree === "D:/x/obsidian_data" && gp.root === "D:/x/obsidian_data" &&
            gp.gitDir === path.join("D:/x/obsidian_data", ".git") && P.gitBackupPaths("") === null, JSON.stringify(gp));
        ok("fmtDateTime / fmtFileSize 基本格式",
            /^2026-12-30 00:39:47$/.test(P.fmtDateTime(new Date("2026-12-30T00:39:47+08:00").getTime())) &&
            P.fmtFileSize(2 * 1024 * 1024) === "2.0 MB" && P.fmtFileSize(2048) === "2 KB",
            JSON.stringify([P.fmtDateTime(new Date("2026-12-30T00:39:47+08:00").getTime()), P.fmtFileSize(2 * 1024 * 1024)]));

        /* scanBigFiles */
        const scanRoot = path.join(tmp, "scan");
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
        ok("scanBigFiles：阈值过滤、按大小降序、相对路径用 /、跳过 .git / .trash、包含 00-rag",
            bigs.length === 3 && bigs[0].rel === "00-rag/models/m.onnx" && bigs[0].size === 40000 &&
            bigs[1].rel === "sub/big.bin" && bigs[1].size === 9000 &&
            bigs[2].rel === "mid.bin" && bigs[2].size === 3000, JSON.stringify(bigs));

        /* ---- 2. gitBackupRun（假 run） ---- */
        console.log("\n=== 2. gitBackupRun（假 run） ===");
        const fkWt = path.join(tmp, "fk");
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
            workTree: fkWt, gitDir: path.join(tmp, "fk-git"),
            repo: "git@github.com:me/repo.git", run: fakeRun, message: "test msg",
        });
        ok("gitBackupRun（假 run）：init -b main → config remote.origin.url → 关 gc → add -A → commit → push --force origin HEAD:main；每条都带 --git-dir/--work-tree",
            fr.ok === true && fr.changed === true && fr.pushed === true &&
            calls.some((x) => /init -b main$/.test(x)) &&
            calls.some((x) => x.indexOf("config remote.origin.url git@github.com:me/repo.git") >= 0) &&
            calls.some((x) => x.indexOf("config gc.auto 0") >= 0) &&
            calls.some((x) => x.indexOf("config maintenance.auto false") >= 0) &&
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
        const fr2 = await P.gitBackupRun({ workTree: fkWt, gitDir: path.join(tmp, "fk-git"), repo: "x", run: fakeClean });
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
        const fr3 = await P.gitBackupRun({ workTree: fkWt, gitDir: path.join(tmp, "fk-git"), repo: "x", run: fakeEmpty });
        ok("gitBackupRun（空库）：没有 HEAD 就不推，提示「库是空的」",
            fr3.ok === true && fr3.pushed === false && /是空的/.test(fr3.message), fr3.message);

        const nestedVault = path.join(tmp, "nested");
        fs.mkdirSync(path.join(nestedVault, ".obsidian", "plugins", ".git"), { recursive: true });
        let nestedCalled = 0;
        const nestedRun = () => { nestedCalled++; return Promise.resolve({ ok: true, stdout: "", stderr: "" }); };
        const fr4 = await P.gitBackupRun({ workTree: nestedVault, gitDir: path.join(tmp, "nested-git"), repo: "x", run: nestedRun });
        ok("gitBackupRun：发现 .obsidian/plugins/.git 嵌套仓库 → ok=false，提示先外置 git-dir，一条 git 命令都不跑",
            fr4.ok === false && /嵌套/.test(fr4.message) && nestedCalled === 0, JSON.stringify({ msg: fr4.message, nestedCalled }));

        /* 状态文案 */
        ok("gitBackupStatusText：没备份过 / 成功 / 失败三种文案",
            P.gitBackupStatusText({}) === "还没备份过。" &&
            /· 成功：已强制推送 2 个文件变更$/.test(P.gitBackupStatusText({ gitBackupLastAt: new Date("2026-12-30T00:39:47+08:00").getTime(), gitBackupLastOk: true, gitBackupLastMsg: "已强制推送 2 个文件变更" })) &&
            /· 失败：git push 失败/.test(P.gitBackupStatusText({ gitBackupLastAt: Date.now(), gitBackupLastOk: false, gitBackupLastMsg: "git push 失败" })),
            JSON.stringify([P.gitBackupStatusText({}), P.gitBackupStatusText({ gitBackupLastAt: Date.now(), gitBackupLastOk: false, gitBackupLastMsg: "x" })]));

        /* ---- 3. 真 git 端到端 ---- */
        console.log("\n=== 3. 真 git 端到端 ===");
        const rv = path.join(tmp, "real", "vault");
        fs.mkdirSync(path.join(rv, "WL", "sub"), { recursive: true });
        fs.mkdirSync(path.join(rv, ".obsidian", "plugins", "00_test"), { recursive: true });
        fs.writeFileSync(path.join(rv, "WL", "a.md"), "# A\n");
        fs.writeFileSync(path.join(rv, "WL", "sub", "b.md"), "# B\n");
        fs.writeFileSync(path.join(rv, ".obsidian", "plugins", "00_test", "main.js"), "// test\n");
        fs.writeFileSync(path.join(rv, ".gitignore"), ".trash/\n");
        fs.mkdirSync(path.join(rv, ".trash"), { recursive: true });
        fs.writeFileSync(path.join(rv, ".trash", "deleted.md"), "x\n");
        const remote = path.join(tmp, "real", "remote.git").replace(/\\/g, "/");
        cp.execFileSync("git", ["init", "--bare", "-q", remote]);
        const gd = path.join(rv, ".git");
        const lsRemote = () => cp.execFileSync("git", ["--git-dir=" + remote, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" })
            .trim().split(/\r?\n/).filter(Boolean).sort().join(",");
        const r1 = await P.gitBackupRun({ vaultRoot: rv, repo: remote });
        ok("真 git 端到端（首次）：整库 .git 在库根，远端拿到 WL 文章 + .obsidian 插件；.trash 被忽略",
            r1.ok === true && r1.changed === true && r1.pushed === true &&
            lsRemote() === ".gitignore,.obsidian/plugins/00_test/main.js,WL/a.md,WL/sub/b.md" &&
            fs.existsSync(path.join(rv, ".git")) && !fs.existsSync(path.join(rv, "WL", ".git")),
            JSON.stringify({ ok: r1.ok, msg: r1.message, ls: lsRemote() }));
        const r2 = await P.gitBackupRun({ vaultRoot: rv, repo: remote });
        ok("真 git 端到端（无变更）：changed=false、仍 pushed、文案「无变更」",
            r2.ok === true && r2.changed === false && r2.pushed === true && /无变更/.test(r2.message), r2.message);
        fs.writeFileSync(path.join(rv, "WL", "c.md"), "# C\n");
        const r3 = await P.gitBackupRun({ vaultRoot: rv, repo: remote });
        const cnt3 = cp.execFileSync("git", ["--git-dir=" + gd, "rev-list", "--count", "HEAD"], { encoding: "utf8" }).trim();
        ok("真 git 端到端（再改一次）：新 commit 再 force 推，远端出现 c.md，commit 数 2",
            r3.ok === true && r3.changed === true && r3.changedCount === 1 && cnt3 === "2" &&
            lsRemote() === ".gitignore,.obsidian/plugins/00_test/main.js,WL/a.md,WL/c.md,WL/sub/b.md",
            JSON.stringify({ msg: r3.message, cnt3, ls: lsRemote() }));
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
            dirtyLs === "zzz.md" && r4.ok === true && lsRemote() === ".gitignore,.obsidian/plugins/00_test/main.js,WL/a.md,WL/c.md,WL/sub/b.md",
            JSON.stringify({ dirtyLs, msg: r4.message, ls: lsRemote() }));

        /* ---- 4. 大文件确认框 ---- */
        console.log("\n=== 4. 大文件确认框 ===");
        const mf = [{ rel: "a.bin", size: 33.1 * 1048576 }, { rel: "b.onnx", size: 22.9 * 1048576 }];
        let mOk = 0, mCancel = 0;
        const modal = new P.GitBackupConfirmModal({}, mf, 5, () => mOk++, () => mCancel++);
        modal.open();
        const mtxt = textOf(modal.contentEl);
        const mAll = [];
        walkEl(modal.contentEl, (e) => mAll.push(e));
        const okBtn = mAll.find((x) => x.tag === "button" && /继续推送/.test(x._text || ""));
        const cancelBtn = mAll.find((x) => x.tag === "button" && /取消/.test(x._text || ""));
        ok("确认框：标题含个数/阈值、列出文件名与大小、两个按钮；点「继续推送」回调 onOk",
            /2 个大文件（≥ 5 MB）/.test(mtxt) && /a\.bin/.test(mtxt) && /33\.1 MB/.test(mtxt) && /b\.onnx/.test(mtxt) &&
            /合计 56\.0 MB/.test(mtxt) && !!okBtn && !!cancelBtn,
            mtxt.slice(0, 120));
        okBtn.dispatch("click");
        const modal2 = new P.GitBackupConfirmModal({}, mf, 5, () => mOk++, () => mCancel++);
        modal2.open();
        const m2All = [];
        walkEl(modal2.contentEl, (e) => m2All.push(e));
        m2All.find((x) => x.tag === "button" && /取消/.test(x._text || "")).dispatch("click");
        const modal3 = new P.GitBackupConfirmModal({}, mf, 5, () => mOk++, () => mCancel++);
        modal3.open();
        modal3.close();   // 点 X / ESC：按取消算
        ok("确认框：点取消回调 onCancel；点 X / ESC 关闭也按取消算；回调各只触发一次",
            mOk === 1 && mCancel === 2, JSON.stringify({ mOk, mCancel }));

        /* ---- 5. 插件层（真 git + 临时库根 + 本地 bare remote） ---- */
        console.log("\n=== 5. 插件层 ===");
        const plugin = new P.GithubBackupPlugin({ vault: { adapter: {} } }, { dir: "plugins/00_xyblue135-github-backup" });
        plugin._data = JSON.parse(fs.readFileSync(path.join(PLUGIN_DIR, "data.json"), "utf8"));
        await plugin.onload();
        ok("onload：注册设置页与命令「备份到 GitHub（整库快照强制推送到远程）」（id git-backup）",
            plugin.settingTabs.length === 1 && plugin.commands.length === 1 &&
            plugin.commands[0].id === "git-backup" && /备份到 GitHub/.test(plugin.commands[0].name),
            JSON.stringify(plugin.commands));
        ok("loadSettings：读 data.json，沿用上次备份时间/成功/文案",
            plugin.settings.gitBackupBigFileMB === 5 && plugin.settings.gitBackupLastAt > 0 &&
            plugin.settings.gitBackupLastOk === true && /已强制推送/.test(plugin.settings.gitBackupLastMsg),
            JSON.stringify(plugin.settings));

        notices.length = 0;
        const nNoBase = await plugin.gitBackupNow();
        ok("gitBackupNow：拿不到库根（测试替身 / 移动端）→ 返回 null 并 Notice 提示",
            nNoBase === null && notices.some((x) => /拿不到库的绝对路径/.test(x)), JSON.stringify(notices));

        const pv = path.join(tmp, "plg", "vault");
        const pwt = path.join(pv, "WL");
        fs.mkdirSync(pwt, { recursive: true });
        fs.writeFileSync(path.join(pwt, "n.md"), "# N\n");
        fs.mkdirSync(path.join(pv, ".obsidian", "plugins", "00_test"), { recursive: true });
        fs.writeFileSync(path.join(pv, ".obsidian", "plugins", "00_test", "data.json"), "{\"k\":1}\n");
        const premote = path.join(tmp, "plg", "remote.git").replace(/\\/g, "/");
        cp.execFileSync("git", ["init", "--bare", "-q", premote]);
        plugin.app.vault.adapter.getBasePath = () => pv;
        plugin.settings.gitBackupRepo = premote;
        plugin.settings.gitBackupBigFileMB = 5;
        notices.length = 0;
        const pres = await plugin.gitBackupNow();
        const pls = () => cp.execFileSync("git", ["--git-dir=" + premote, "ls-tree", "-r", "--name-only", "main"], { encoding: "utf8" })
            .trim().split(/\r?\n/).filter(Boolean).sort().join(",");
        ok("gitBackupNow：走通完整备份（真 git），整库含 .obsidian 插件与 data.json；settings 记下时间/成功/文案，Notice 报「GitHub 备份完成」",
            !!pres && pres.ok === true && pres.changed === true &&
            plugin.settings.gitBackupLastAt > 0 && plugin.settings.gitBackupLastOk === true &&
            /已强制推送/.test(plugin.settings.gitBackupLastMsg) &&
            notices.some((x) => /GitHub 备份完成/.test(x)) &&
            pls() === ".obsidian/plugins/00_test/data.json,WL/n.md",
            JSON.stringify({ ok: pres && pres.ok, msg: plugin.settings.gitBackupLastMsg, pls: pls(), notices }));

        plugin.settings.gitBackupBigFileMB = 1;
        fs.writeFileSync(path.join(pwt, "big.bin"), Buffer.alloc(2 * 1024 * 1024));
        const beforeAt = plugin.settings.gitBackupLastAt;
        const pPending = plugin.gitBackupNow();
        const mm = plugin.lastGitBackupModal;
        const mAll2 = [];
        if (mm) walkEl(mm.contentEl, (e) => mAll2.push(e));
        const mtxt2 = mm ? textOf(mm.contentEl) : "";
        const cancelB = mAll2.find((x) => x.tag === "button" && /取消/.test(x._text || ""));
        if (cancelB) cancelB.dispatch("click");
        const pcancel = await pPending;
        ok("gitBackupNow：库里有 ≥ 阈值的大文件（big.bin 2MB）→ 弹确认框列清单；点取消 → 返回 null、不更新上次备份时间",
            !!mm && /1 个大文件（≥ 1 MB）/.test(mtxt2) && /big\.bin/.test(mtxt2) && /2\.0 MB/.test(mtxt2) &&
            !!cancelB && pcancel === null && plugin.settings.gitBackupLastAt === beforeAt,
            JSON.stringify({ hasModal: !!mm, mtxt: mtxt2.slice(0, 120), pcancel }));

        const pOk = plugin.gitBackupNow();
        const mm2 = plugin.lastGitBackupModal;
        const n2 = [];
        if (mm2) walkEl(mm2.contentEl, (e) => n2.push(e));
        const okB = n2.find((x) => x.tag === "button" && /继续推送/.test(x._text || ""));
        if (okB) okB.dispatch("click");
        const pres2 = await pOk;
        ok("gitBackupNow：确认框点「继续推送」→ 真的带上 big.bin 推上去（changed=true）",
            !!pres2 && pres2.ok === true && pres2.changed === true && pls() === ".obsidian/plugins/00_test/data.json,WL/big.bin,WL/n.md",
            JSON.stringify({ ok: pres2 && pres2.ok, msg: pres2 && pres2.message, pls: pls() }));

        /* 设置页 */
        settingInstances.length = 0;
        const tab = plugin.settingTabs[0];
        tab.display();
        const stTxt = textOf(tab.containerEl);
        const names = settingInstances.map((s) => s.name);
        const saveBtn = (settingInstances.find((s) => s.name === "立即备份到 GitHub") || {}).button;
        ok("设置页：有「立即备份到 GitHub」按钮、「备份仓库」默认地址、「大文件提示阈值（MB）」、状态行显示上次备份成功",
            names.indexOf("立即备份到 GitHub") >= 0 && names.indexOf("备份仓库") >= 0 && names.indexOf("大文件提示阈值（MB）") >= 0 &&
            !!saveBtn && /立即备份/.test(saveBtn.text) && /上次备份：\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2} · 成功：/.test(stTxt.replace(/\s+/g, " ")),
            JSON.stringify({ names, st: stTxt.slice(0, 160) }));
        const repoS = settingInstances.find((s) => s.name === "备份仓库");
        await repoS.text._onChange("");
        const bigS = settingInstances.find((s) => s.name === "大文件提示阈值（MB）");
        await bigS.text._onChange("8");
        ok("设置页：备份仓库留空回退默认地址；阈值改 8 写入 settings 并保存",
            plugin.settings.gitBackupRepo === "git@github.com:xyblue135/obsidian_data.git" &&
            plugin.settings.gitBackupBigFileMB === 8 && plugin._data.gitBackupBigFileMB === 8,
            JSON.stringify([plugin.settings.gitBackupRepo, plugin.settings.gitBackupBigFileMB, plugin._data.gitBackupBigFileMB]));

        /* styles.css */
        const css = fs.readFileSync(path.join(PLUGIN_DIR, "styles.css"), "utf8");
        ok("styles.css：.qf-gitbackup-biglist 与 .qf-gitbackup-btns 在位",
            css.indexOf(".modal-content .qf-gitbackup-biglist") >= 0 && css.indexOf(".modal-content .qf-gitbackup-btns") >= 0);
    } finally {
        try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (e) { }
    }

    console.log("\n" + "=".repeat(48));
    console.log("通过 " + passed + " / " + (passed + failed));
    if (failed) {
        console.log("失败项:");
        failures.forEach((f) => console.log("  - " + f));
        process.exitCode = 1;
    }
})();
