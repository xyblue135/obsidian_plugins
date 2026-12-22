# -*- coding: utf-8 -*-
"""全库元数据体检（只读，schema 2）

2026-12-22 起：文章 md 里不再有 frontmatter，14 键元数据存在每篇同目录的
files/metadata.json；值为 JSON 原生类型（数组 / 对象 / 数字 / ISO 8601 / 枚举）。

检查项：
  1) md 里是否残留 frontmatter（不该有）
  2) files/metadata.json 是否缺失或不是合法 JSON 对象
  3) JSON 文本是否严格 canonical（UTF-8 无 BOM、LF、indent=2、ensure_ascii=False、末尾换行）
  4) 14 键的键序是否规范（已知键按模板顺序，未知键排在后面）
  5) schema 2 结构校验：类型 / 枚举 / ISO 时间 / 标签规范 / 问答结构 / 数字范围
  6) AI_freshness 是否还带旧版 emoji 灯
  7) AI_tags 是否还写成空数组 []（应为 null）
  8) 14 个模板键的缺失 / 空值分布（信息项，不直接判 FAIL）

用法：python verify-metadata.py
退出码：0 = PASS，1 = FAIL
"""
import datetime as dt
import json
import os
import re
import sys

VAULT = os.environ.get("QF_VAULT_ROOT", r"D:\0000\deskbox_control\grid_4\obsidian_data")
ROOT = os.path.join(VAULT, "00-files-diy-files-diy-files-diy-files-diy")

KEYS = [
    "status", "visibility", "updated", "token_count",
    "AI_last_verified", "AI_title", "AI_tags", "AI_freshness",
    "AI_technical_depth", "AI_freshness_note",
    "AI_summary_short", "AI_summary_long", "AI_take", "AI_qa",
]
STATUS = {"done", "undone"}
VIS = {"open", "unopen"}
FRESH = {"fresh", "partial", "stale"}
TAKE_PREFIX = "【AI锐评 仅供参考 可能出错】"
ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}(?:\+08:00|Z)$")
LAMP = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF]")
FM_RE = re.compile(r"^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)")
WS_RE = re.compile(r"\s")


def is_iso(v):
    if not isinstance(v, str) or not ISO_RE.match(v):
        return False
    try:
        dt.datetime.fromisoformat(v.replace("Z", "+00:00"))
        return True
    except ValueError:
        return False


def is_int(v):
    return type(v) is int          # 排除 bool（bool 是 int 子类）


def check_schema(meta):
    """返回该条 metadata 的 schema 2 问题列表 [(字段, 原因)]。"""
    errs = []

    def err(k, why):
        errs.append((k, why))

    for k in KEYS:
        if k not in meta:
            err(k, "缺键")
    for k, v in meta.items():
        if k not in KEYS:
            continue
        if v == "":
            err(k, "空串应写成 null")
        if isinstance(v, list) and not v:
            err(k, "空数组应写成 null")

    # 工作流键
    if "status" in meta and meta["status"] not in STATUS:
        err("status", "只能是 done / undone，实际 %r" % (meta["status"],))
    if "visibility" in meta and meta["visibility"] not in VIS:
        err("visibility", "只能是 open / unopen，实际 %r" % (meta["visibility"],))
    if "updated" in meta and not is_iso(meta["updated"]):
        err("updated", "要 ISO 8601（毫秒 + 时区），实际 %r" % (meta["updated"],))
    if "token_count" in meta and not (is_int(meta["token_count"]) and meta["token_count"] >= 0):
        err("token_count", "要非负整数（JSON 数字），实际 %r" % (meta["token_count"],))
    if "AI_technical_depth" in meta:
        d = meta["AI_technical_depth"]
        if d is not None and not (is_int(d) and 0 <= d <= 100):
            err("AI_technical_depth", "要 0~100 的整数或 null，实际 %r" % (d,))
    if "AI_freshness" in meta:
        f = meta["AI_freshness"]
        if f is not None and f not in FRESH:
            err("AI_freshness", "只能是 fresh / partial / stale / null，实际 %r" % (f,))
    if "AI_last_verified" in meta:
        v = meta["AI_last_verified"]
        if v is not None and not is_iso(v):
            err("AI_last_verified", "要 ISO 8601 或 null，实际 %r" % (v,))

    # 文本键
    for k in ("AI_freshness_note", "AI_summary_short", "AI_summary_long"):
        if k in meta:
            v = meta[k]
            if v is not None and (not isinstance(v, str) or v != v.strip() or "\r" in v):
                err(k, "要已 trim 的字符串或 null")
    if "AI_take" in meta:
        v = meta["AI_take"]
        if v is not None:
            if not isinstance(v, str):
                err("AI_take", "要字符串或 null")
            elif v.startswith(TAKE_PREFIX):
                err("AI_take", "不应再带固定前缀")

    # AI_title：字符串数组
    if "AI_title" in meta and meta["AI_title"] is not None:
        v = meta["AI_title"]
        if not isinstance(v, list):
            err("AI_title", "要字符串数组或 null，实际 %s" % type(v).__name__)
        else:
            seen = set()
            for i, x in enumerate(v):
                if not isinstance(x, str) or not x.strip() or "\n" in x or "\r" in x:
                    err("AI_title[%d]" % i, "要单行非空字符串")
                elif x in seen:
                    err("AI_title[%d]" % i, "标题重复")
                else:
                    seen.add(x)

    # AI_tags：规范标签数组
    if "AI_tags" in meta and meta["AI_tags"] is not None:
        v = meta["AI_tags"]
        if not isinstance(v, list):
            err("AI_tags", "要字符串数组或 null，实际 %s" % type(v).__name__)
        else:
            if not (1 <= len(v) <= 7):
                err("AI_tags", "标签数要 1~7，实际 %d" % len(v))
            seen = set()
            for i, x in enumerate(v):
                if not isinstance(x, str) or not x:
                    err("AI_tags[%d]" % i, "要非空字符串")
                    continue
                if x != x.strip():
                    err("AI_tags[%d]" % i, "标签首尾不能有空白: %r" % x)
                if WS_RE.search(x):
                    err("AI_tags[%d]" % i, "标签内不能有空白: %r" % x)
                if x.startswith("#"):
                    err("AI_tags[%d]" % i, "标签不能带前导 #: %r" % x)
                if x in seen:
                    err("AI_tags[%d]" % i, "标签重复: %r" % x)
                seen.add(x)

    # AI_qa：{q,a} 对象数组
    if "AI_qa" in meta and meta["AI_qa"] is not None:
        v = meta["AI_qa"]
        if not isinstance(v, list):
            err("AI_qa", "要 [{q,a}] 数组或 null，实际 %s" % type(v).__name__)
        else:
            for i, x in enumerate(v):
                if not isinstance(x, dict) or set(x.keys()) != {"q", "a"}:
                    err("AI_qa[%d]" % i, "每项要且只能有 q / a 两个键")
                    continue
                if not isinstance(x["q"], str) or not x["q"].strip():
                    err("AI_qa[%d].q" % i, "问题要非空字符串")
                if not isinstance(x["a"], str) or not x["a"].strip():
                    err("AI_qa[%d].a" % i, "回答要非空字符串")

    # 键序：已知键按 KEYS 顺序，未知键排最后
    present_known = [k for k in meta if k in KEYS]
    expect_known = [k for k in KEYS if k in meta]
    if present_known != expect_known:
        err("键序", "已知键顺序不符: " + ", ".join(present_known[:6]) + " ...")
    elif any(k not in KEYS for k in list(meta.keys())[:len(present_known)]):
        err("键序", "未知键应排在 14 键之后")

    return errs


def main():
    total = 0
    bad_md_fm = []
    bad_json = []
    bad_canon = []
    schema_bad = []
    lamp = []
    tags_empty = []
    unknown_keys = {}
    missing = {}
    empty = {}

    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in ("files", ".git")]
        for name in filenames:
            if not name.lower().endswith(".md"):
                continue
            path = os.path.join(dirpath, name)
            total += 1
            rel = os.path.relpath(path, ROOT)
            with open(path, "r", encoding="utf-8-sig", newline="") as f:
                text = f.read()
            if FM_RE.match(text):
                bad_md_fm.append(rel)
            mp = os.path.join(dirpath, "files", "metadata.json")
            if not os.path.isfile(mp):
                bad_json.append((rel, "缺 files/metadata.json"))
                continue
            try:
                with open(mp, "rb") as f:
                    raw_bytes = f.read()
                raw_text = raw_bytes.decode("utf-8")
                meta = json.loads(raw_text)
            except Exception as e:
                bad_json.append((rel, "JSON: " + str(e)[:80]))
                continue
            if not isinstance(meta, dict):
                bad_json.append((rel, "不是 JSON 对象"))
                continue

            # canonical 文本格式
            expected = json.dumps(meta, ensure_ascii=False, indent=2) + "\n"
            if raw_text != expected:
                why = []
                if raw_bytes.startswith(b"\xef\xbb\xbf"):
                    why.append("有 BOM")
                if b"\r\n" in raw_bytes:
                    why.append("CRLF")
                if not raw_text.endswith("\n"):
                    why.append("末尾无换行")
                if not why:
                    why.append("非标准缩进/转义/键序")
                bad_canon.append((rel, "、".join(why)))

            # schema 2 结构
            errs = check_schema(meta)
            if errs:
                schema_bad.append((rel, errs))

            fresh = meta.get("AI_freshness")
            if isinstance(fresh, str) and LAMP.search(fresh):
                lamp.append((rel, fresh))
            tags = meta.get("AI_tags")
            if isinstance(tags, list) and not tags:
                tags_empty.append(rel)

            for k in KEYS:
                if k not in meta:
                    missing[k] = missing.get(k, 0) + 1
                elif meta[k] in (None, ""):
                    empty[k] = empty.get(k, 0) + 1
            for k in meta:
                if k not in KEYS:
                    unknown_keys[k] = unknown_keys.get(k, 0) + 1

    print("扫描 %d 篇" % total)
    print("md 里还残留 frontmatter：%d 篇" % len(bad_md_fm))
    for rel in bad_md_fm[:20]:
        print("   - " + rel)
    print("metadata.json 缺失/坏了：%d 篇" % len(bad_json))
    for rel, why in bad_json[:20]:
        print("   - " + rel + "  (" + why + ")")
    print("JSON 文本不是 canonical 格式：%d 篇" % len(bad_canon))
    for rel, why in bad_canon[:20]:
        print("   - " + rel + "  (" + why + ")")
    print("schema 2 结构问题：%d 篇" % len(schema_bad))
    for rel, errs in schema_bad[:20]:
        desc = "；".join("%s: %s" % (k, w) for k, w in errs[:3])
        more = "" if len(errs) <= 3 else " ...(+%d)" % (len(errs) - 3)
        print("   - " + rel + "  " + desc + more)
    print("AI_freshness 带灯：%d 篇" % len(lamp))
    for rel, v in lamp[:10]:
        print("   - " + rel + "  [" + v + "]")
    print("AI_tags 空数组（[]）：%d 篇" % len(tags_empty))
    for rel in tags_empty[:10]:
        print("   - " + rel)
    print("缺键（键 -> 篇数）：", {k: v for k, v in missing.items() if v} or "无")
    print("空值（键 -> 篇数）：", {k: v for k, v in empty.items() if v} or "无")
    print("14 键之外的键：", unknown_keys or "无")

    ok = (not bad_md_fm and not bad_json and not bad_canon
          and not schema_bad and not lamp and not tags_empty and not missing)
    print()
    print("结论：" + ("PASS" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
