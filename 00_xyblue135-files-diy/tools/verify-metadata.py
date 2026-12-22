# -*- coding: utf-8 -*-
"""全库元数据体检（只读）

2026-12-22 起：文章 md 里不再有 frontmatter，14 键元数据存在每篇同目录的
files/metadata.json。回答五个问题：
  1) 有多少篇 md 里还残留 frontmatter（不该有）
  2) 有多少篇缺 files/metadata.json 或 JSON 坏了
  3) AI_freshness 里还有没有带灯的（🟢🔴🟡⚪）
  4) AI_tags 还有没有写成 [] 的
  5) 14 个模板键的缺失 / 空值分布

用法：python verify-metadata.py
"""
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
LAMP = re.compile("[\U0001F300-\U0001FAFF\u2600-\u27BF]")
FM_RE = re.compile(r"^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)")


def main():
    total = 0
    bad_md_fm = []
    bad_json = []
    lamp = []
    tags_empty = []
    missing = {}
    empty = {}
    extra_keys = {}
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
                with open(mp, "r", encoding="utf-8") as f:
                    meta = json.load(f)
            except Exception as e:
                bad_json.append((rel, "JSON: " + str(e)[:80]))
                continue
            if not isinstance(meta, dict):
                bad_json.append((rel, "不是 JSON 对象"))
                continue
            fresh = meta.get("AI_freshness")
            if isinstance(fresh, str) and LAMP.search(fresh):
                lamp.append((rel, fresh))
            tags = meta.get("AI_tags")
            if isinstance(tags, list) and not tags:
                tags_empty.append(rel)
            for k in KEYS:
                if k not in meta:
                    missing[k] = missing.get(k, 0) + 1
                elif meta[k] in (None, "", []):
                    empty[k] = empty.get(k, 0) + 1
            for k in meta:
                if k not in KEYS:
                    extra_keys[k] = extra_keys.get(k, 0) + 1

    print("扫描 %d 篇" % total)
    print("md 里还残留 frontmatter：%d 篇" % len(bad_md_fm))
    for rel in bad_md_fm[:20]:
        print("   - " + rel)
    print("metadata.json 缺失/坏了：%d 篇" % len(bad_json))
    for rel, why in bad_json[:20]:
        print("   - " + rel + "  (" + why + ")")
    print("AI_freshness 带灯：%d 篇" % len(lamp))
    for rel, v in lamp[:10]:
        print("   - " + rel + "  [" + v + "]")
    print("AI_tags 空数组（[]）：%d 篇" % len(tags_empty))
    for rel in tags_empty[:10]:
        print("   - " + rel)
    print("缺键（键 -> 篇数）：", {k: v for k, v in missing.items() if v} or "无")
    print("空值（键 -> 篇数）：", {k: v for k, v in empty.items() if v} or "无")
    print("14 键之外的键：", extra_keys or "无")

    ok = not bad_md_fm and not bad_json and not lamp and not tags_empty and not missing
    print()
    print("结论：" + ("PASS" if ok else "FAIL"))
    return 0 if ok else 1


if __name__ == "__main__":
    sys.exit(main())
