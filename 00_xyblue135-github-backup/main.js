/*
 * xyblue135 · github-backup
 * 类型：xyblue135 开源插件
 * 说明：把整个 Obsidian 知识库快照强制推送到 GitHub 私有仓库（从 files-diy 4.25.0 拆出，1.0.0）。
 *       调本机 git（child_process.execFile）+ 本机已配好的 SSH key，不存 token、不调 GitHub API；
 *       每次 `push --force origin HEAD:main`，远端只当快照、不留旧历史；
 *       .git 就在库根（work-tree = 整个库）；推之前先扫 ≥ 阈值的文件弹框列清单让用户确认；
 *       发现 .obsidian/plugins/.git 这类嵌套仓库直接报错（git add 只会记 gitlink，插件文件进不了备份）。
 *       仅桌面端可用（需要 Node 的 child_process 与 PATH 里的 git）。
 */
"use strict";
const { Plugin, PluginSettingTab, Setting, Notice, Modal } = require("obsidian");

/* Obsidian 的 Electron 环境里用 require 取 Node 内置模块；失败返回 null */
function nodeRequire(name) {
    try {
        const req = (typeof require === "function" && require) ||
            (typeof window !== "undefined" && window.require) || null;
        return req ? req(name) : null;
    } catch (e) { return null; }
}

function fmtDateTime(ms) {
    if (!ms) return "";
    const d = new Date(ms);
    if (isNaN(d.getTime())) return "";
    const p = (n) => (n < 10 ? "0" : "") + n;
    return d.getFullYear() + "-" + p(d.getMonth() + 1) + "-" + p(d.getDate()) +
        " " + p(d.getHours()) + ":" + p(d.getMinutes()) + ":" + p(d.getSeconds());
}

function fmtFileSize(n) {
    const v = Number(n) || 0;
    if (v <= 0) return "";
    if (v < 1024) return v + " B";
    if (v < 1024 * 1024) return Math.round(v / 1024) + " KB";
    return (v / 1048576).toFixed(1) + " MB";
}

const DEFAULT_SETTINGS = {
    /* 备份仓库：默认私有整库仓，走 SSH（git@github.com:…） */
    gitBackupRepo: "git@github.com:xyblue135/obsidian_data.git",
    gitBackupBigFileMB: 5,      // 推送前扫大文件的阈值（MB）：有就弹框列清单让你确认
    /* gitBackupLastAt = 上次备份时间（ms，0 = 没备份过）；LastOk / LastMsg 记上次结果给设置页状态行用 */
    gitBackupLastAt: 0,
    gitBackupLastOk: true,
    gitBackupLastMsg: "",
};

/* ---------------- GitHub 备份 ----------------
 * 把整个知识库快照推到 GitHub 私有仓库（默认 git@github.com:xyblue135/obsidian_data.git）。
 * 不走 GitHub API、不存 token：插件只调本机 git（child_process.execFile），认证交给本机已配好的 SSH key。
 * 每次都是 `push --force origin HEAD:main` —— 需求方会频繁改，远端只当快照，不保留旧历史。
 * 4.24.0 起：.git 就在库根，work-tree = 整个库（白名单文章 + .obsidian 配置与插件 + 00-rag 一起备份）；
 * 排除项以库根 .gitignore 为准（.trash/ 等），add -A 自动跳过。
 * 推之前先扫大文件（≥ gitBackupBigFileMB，默认 5MB）弹窗列清单让用户确认（GitHub 单文件上限 100MB）。 */

const GIT_BACKUP_DEFAULT_REPO = "git@github.com:xyblue135/obsidian_data.git";
const GIT_BACKUP_GITDIR_NAME = ".git";
/* 扫大文件时跳过的目录（git 自家目录 / 回收站 / 依赖目录；库根 .gitignore 里的排除项由 git add 自己处理） */
const GIT_BACKUP_IGNORE_DIRS = [".git", ".git-backup", ".git-backup.old", ".trash", "node_modules"];
const GIT_BACKUP_BIG_MB = 5;
const GIT_BACKUP_STEP_TIMEOUT_MS = 10 * 60 * 1000;
const GIT_BACKUP_PUSH_TIMEOUT_MS = 15 * 60 * 1000;

/* 整库备份的路径：gitDir = <库根>/.git，workTree = <库根> */
function gitBackupPaths(vaultRoot) {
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
     * 插件文件本身进不了备份。公开仓的 git-dir 外置到库外，这里发现就明确报错 */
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
class GitBackupConfirmModal extends Modal {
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

class GithubBackupSettingTab extends PluginSettingTab {
    constructor(app, plugin) {
        super(app, plugin);
        this.plugin = plugin;
    }

    display() {
        const { containerEl } = this;
        containerEl.empty();
        containerEl.createEl("h3", { text: "GitHub 备份" });
        containerEl.createEl("p", { cls: "setting-item-description" }).setText(
            "把整个知识库快照推到 GitHub 私有仓库（文章目录 + .obsidian 配置与插件 + 00-rag 模型与索引；.trash 等按库根 .gitignore 排除）。" +
            "调本机 git + 你已配好的 SSH key，不存 token；" +
            "每次都是强制推送覆盖远端 main（远端只当快照，不留旧历史）。.git 就在库根。只有桌面端可用。"
        );

        new Setting(containerEl)
            .setName("立即备份到 GitHub")
            .setDesc("把整个库推一次（首次要打全部对象，约 440MB 可能要 2 分钟）。推之前会扫 ≥ " +
                (Number(this.plugin.settings.gitBackupBigFileMB) || GIT_BACKUP_BIG_MB) + " MB 的大文件并弹框列出来确认。")
            .addButton((b) => b.setButtonText("立即备份").setCta().onClick(() => {
                this.plugin.gitBackupNow().catch((e) => new Notice("GitHub 备份失败：" + ((e && e.message) || e)));
            }));

        new Setting(containerEl)
            .setName("备份仓库")
            .setDesc("git 远程地址；默认的仓库是私有仓，走 SSH（git@github.com:…）。")
            .addText((t) => t
                .setPlaceholder(GIT_BACKUP_DEFAULT_REPO)
                .setValue(String(this.plugin.settings.gitBackupRepo || GIT_BACKUP_DEFAULT_REPO))
                .onChange(async (v) => {
                    this.plugin.settings.gitBackupRepo = String(v == null ? "" : v).trim() || GIT_BACKUP_DEFAULT_REPO;
                    await this.plugin.saveSettings();
                }));

        new Setting(containerEl)
            .setName("大文件提示阈值（MB）")
            .setDesc("推送前扫描这个大小以上的文件；有就弹框列出来确认。默认 5（当前库里命中：33.1MB apk、22.9MB onnx、15.9MB vectors、12.1MB wasm、7.8MB chunks、6.0MB mp4）。")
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
    }
}

class GithubBackupPlugin extends Plugin {
    async onload() {
        await this.loadSettings();
        this.addSettingTab(new GithubBackupSettingTab(this.app, this));
        this.addCommand({
            id: "git-backup",
            name: "备份到 GitHub（整库快照强制推送到远程）",
            callback: () => { void this.gitBackupNow().catch((e) => console.warn("[github-backup] GitHub 备份失败", e)); },
        });
    }

    onunload() { }

    /* 库根绝对路径（与 files-diy 的 ragDirAbs 同一口径）；拿不到（移动端 / 测试替身）返回 "" */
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

    /* 手动触发（设置页按钮 / 命令面板）：扫大文件 → 有则弹确认框 → 调本机 git init/config/add/commit/push --force。
     * 每次强制推送覆盖远端 main；备份完把时间与结果写进 settings（data.json），设置页状态行同步更新。 */
    async gitBackupNow(opts) {
        const o = opts || {};
        if (this._gitBackupBusy) { new Notice("正在备份到 GitHub，请稍等…"); return null; }
        const base = this.vaultBaseAbs();
        const paths = gitBackupPaths(base);
        if (!base || !paths) {
            new Notice("拿不到库的绝对路径（只有桌面端能备份到 GitHub）");
            return null;
        }
        const fs = nodeRequire("fs");
        if (!fs || !fs.existsSync(paths.workTree)) {
            new Notice("找不到库目录：" + paths.workTree);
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
        const notice = new Notice("正在备份到 GitHub…");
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
        new Notice(ok ? ("GitHub 备份完成：" + message) : ("GitHub 备份失败：" + message));
        return res || { ok: !!ok, message };
    }

    async loadSettings() {
        const raw = (await this.loadData()) || {};
        const loaded = Object.assign({}, DEFAULT_SETTINGS, raw);
        if (typeof loaded.gitBackupRepo !== "string" || !loaded.gitBackupRepo.trim()) loaded.gitBackupRepo = GIT_BACKUP_DEFAULT_REPO;
        const mb = Number(loaded.gitBackupBigFileMB);
        loaded.gitBackupBigFileMB = isFinite(mb) && mb > 0 ? Math.round(mb) : GIT_BACKUP_BIG_MB;
        if (typeof loaded.gitBackupLastAt !== "number" || !isFinite(loaded.gitBackupLastAt) || loaded.gitBackupLastAt < 0) loaded.gitBackupLastAt = 0;
        if (typeof loaded.gitBackupLastOk !== "boolean") loaded.gitBackupLastOk = true;
        if (typeof loaded.gitBackupLastMsg !== "string") loaded.gitBackupLastMsg = "";
        this.settings = loaded;
    }

    async saveSettings() {
        await this.saveData(this.settings);
    }
}

module.exports = GithubBackupPlugin;
/* 供离线测试与脚本复用（Obsidian 只用上面的类，不看这些） */
module.exports.GithubBackupPlugin = GithubBackupPlugin;
module.exports.GithubBackupSettingTab = GithubBackupSettingTab;
module.exports.DEFAULT_SETTINGS = DEFAULT_SETTINGS;
module.exports.GIT_BACKUP_DEFAULT_REPO = GIT_BACKUP_DEFAULT_REPO;
module.exports.GIT_BACKUP_GITDIR_NAME = GIT_BACKUP_GITDIR_NAME;
module.exports.GIT_BACKUP_IGNORE_DIRS = GIT_BACKUP_IGNORE_DIRS;
module.exports.GIT_BACKUP_BIG_MB = GIT_BACKUP_BIG_MB;
module.exports.gitBackupPaths = gitBackupPaths;
module.exports.scanBigFiles = scanBigFiles;
module.exports.gitExec = gitExec;
module.exports.findGitBinary = findGitBinary;
module.exports.gitBrief = gitBrief;
module.exports.gitBackupRun = gitBackupRun;
module.exports.gitBackupStatusText = gitBackupStatusText;
module.exports.GitBackupConfirmModal = GitBackupConfirmModal;
module.exports.fmtDateTime = fmtDateTime;
module.exports.fmtFileSize = fmtFileSize;
