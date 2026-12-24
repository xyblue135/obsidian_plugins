# -*- coding: utf-8 -*-
"""把全库 metadata.json 的三个枚举字段迁移成中文规范值（4.8.0，2026-12-23）。

  status:       done -> 完成, undone -> 未完成
  visibility:   open -> 开放, unopen -> 私密
  AI_freshness: fresh -> 可用, partial -> 部分可用, stale -> 不可用

幂等；只改这三个键（其余键与键序原样保留），统一写 canonical JSON（indent=2 / UTF-8 / LF / 末尾换行）。
第一次运行会把原文件备份到 00-rag/backup/metadata-enums-20261223.json（按相对路径存原始文本）。

用法：python tools/migrate-enums-20261223.py [--dry-run]
"""
import datetime as dt
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
PLUGIN = os.path.dirname(HERE)
VAULT = os.environ.get("QF_VAULT_ROOT", os.path.abspath(os.path.join(PLUGIN, "..", "..", "..")))
ROOT = os.path.join(VAULT, "00-files-diy-files-diy-files-diy-files-diy")
BACKUP = os.path.join(VAULT, "00-rag", "backup", "metadata-enums-20261223.json")

STATUS_MAP = {"done": "完成", "undone": "未完成", "完成": "完成", "未完成": "未完成"}
VIS_MAP = {"open": "开放", "公开": "开放", "unopen": "私密", "开放": "开放", "私密": "私密"}
FRESH_MAP = {
    "fresh": "可用", "partial": "部分可用", "stale": "不可用",
    "可用": "可用", "部分可用": "部分可用", "不可用": "不可用",
}


def main():
    dry = "--dry-run" in sys.argv
    files = []
    for dirpath, dirnames, filenames in os.walk(ROOT):
        dirnames[:] = [d for d in dirnames if d not in ("files", ".git")]
        for name in filenames:
            if name.lower().endswith(".md"):
                mp = os.path.join(dirpath, "files", "metadata.json")
                if os.path.isfile(mp):
                    files.append(mp)
    files.sort()
    print("扫描 metadata.json：%d 份" % len(files))

    counts = {"status": {}, "visibility": {}, "AI_freshness": {}}
    bad = []
    changed = []
    backup = {}
    for mp in files:
        rel = os.path.relpath(mp, VAULT).replace("\\", "/")
        with open(mp, "rb") as f:
            raw = f.read().decode("utf-8")
        meta = json.loads(raw)
        if not isinstance(meta, dict):
            bad.append((rel, "不是 JSON 对象"))
            continue
        orig = dict(meta)
        for key, mapping in (("status", STATUS_MAP), ("visibility", VIS_MAP), ("AI_freshness", FRESH_MAP)):
            if key not in meta or meta[key] is None or not isinstance(meta[key], str):
                continue
            v = meta[key].strip()
            if v == "":
                continue
            if v not in mapping:
                bad.append((rel, "%s 未知值 %r" % (key, meta[key])))
                continue
            meta[key] = mapping[v]
            counts[key][meta[key]] = counts[key].get(meta[key], 0) + 1
        text = json.dumps(meta, ensure_ascii=False, indent=2) + "\n"
        if text != raw:
            changed.append((mp, rel, raw, text))
            backup[rel] = raw

    print("枚举统计：")
    for k in ("status", "visibility", "AI_freshness"):
        print("  %-12s %s" % (k, counts[k] or "无"))
    print("需要改写：%d 份" % len(changed))
    if bad:
        print("发现未知值（未改）：%d" % len(bad))
        for rel, why in bad[:20]:
            print("   - %s (%s)" % (rel, why))
        return 1
    if dry:
        return 0

    if changed and not os.path.isfile(BACKUP):
        os.makedirs(os.path.dirname(BACKUP), exist_ok=True)
        with open(BACKUP, "w", encoding="utf-8", newline="\n") as f:
            json.dump(backup, f, ensure_ascii=False, indent=2)
            f.write("\n")
        print("已备份原始文本：" + BACKUP)

    for mp, rel, raw, text in changed:
        with open(mp, "w", encoding="utf-8", newline="\n") as f:
            f.write(text)
    print("已改写：%d 份（%s）" % (len(changed), dt.datetime.now().strftime("%Y-%m-%d %H:%M:%S")))
    return 0


if __name__ == "__main__":
    sys.exit(main())
