"""Audit reference-photo coverage for every asset in assets-src/ASSET_CHECKLIST.md.

  python tools/searxng/audit_refs.py            # summary per category + list of thin assets
  python tools/searxng/audit_refs.py --scope assets-src/v1_scope.json --min 8 --queue 6
  python tools/searxng/audit_refs.py --queue 7  # also write asset-work/pull-q-NN.json batches (7 assets each)
                                                #   for thin assets not already queued in an older run
Animations and Audio are skipped (photos don't help them). "Thin" = fewer than --min images.
"""
import argparse, json, re, sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
SKIP_CATS = ("10 Animations", "25 Audio")
IMG = {".jpg", ".jpeg", ".png", ".webp", ".gif"}
ORDER = {"🔴": 0, "🟡": 1, "🟢": 2, "⚪": 3}


def assets():
    cat = None
    lines = (ROOT / "assets-src/ASSET_CHECKLIST.md").read_text("utf-8").splitlines()
    for i, l in enumerate(lines):
        if l.startswith("## "):
            cat = l[3:].strip()
        m = re.match(r"- \[(.*?)\] (\S+) \*\*(.+?)\*\*", l)
        if m and cat not in SKIP_CATS:
            folder = re.search(r"`reference-images/(.+?)/`", lines[i + 1]).group(1)
            d = ROOT / "reference-images" / folder
            n = sum(1 for f in d.iterdir() if f.suffix.lower() in IMG) if d.is_dir() else 0
            yield {"cat": cat, "pri": m.group(2), "name": m.group(3), "folder": folder, "have": n}


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser()
    ap.add_argument("--min", type=int, default=5)
    ap.add_argument("--queue", type=int, default=0, help="batch size; writes asset-work/pull-q-*.json")
    ap.add_argument("--scope", help="only assets listed in this json (e.g. assets-src/v1_scope.json)")
    a = ap.parse_args()
    rows = [r for r in assets() if r["pri"] != "✅"]
    if a.scope:
        keep = {x["folder"] for x in json.loads((ROOT / a.scope).read_text("utf-8"))}
        rows = [r for r in rows if r["folder"] in keep]
    cats = {}
    for r in rows:
        c = cats.setdefault(r["cat"], [0, 0, 0])
        c[0] += 1; c[1] += r["have"] >= a.min; c[2] += r["have"]
    for c, (n, ok, imgs) in cats.items():
        print(f"{c:38s} {ok:3d}/{n:<3d} assets ok   {imgs:4d} images")
    thin = sorted([r for r in rows if r["have"] < a.min], key=lambda r: (ORDER.get(r["pri"], 9), r["folder"]))
    print(f"\nTOTAL {len(rows) - len(thin)}/{len(rows)} assets with >= {a.min} images; {len(thin)} thin")
    for r in thin:
        print(f"  {r['pri']} {r['have']:2d}  {r['folder']}")
    if a.queue:
        work = ROOT / "asset-work"
        queued = set()
        for f in work.glob("pull-*.json"):
            if f.name != "pull-targets.json":
                queued |= {x["folder"] for x in json.loads(f.read_text("utf-8"))}
        todo = [r for r in thin if r["folder"] not in queued]
        start = 1 + max([int(f.stem[7:]) for f in work.glob("pull-q-*.json")] + [0])
        for k in range(0, len(todo), a.queue):
            p = work / f"pull-q-{start + k // a.queue:02d}.json"
            p.write_text(json.dumps(todo[k:k + a.queue], ensure_ascii=False, indent=1), "utf-8")
        print(f"\nqueued {len(todo)} assets into {-(-len(todo) // a.queue)} batches from pull-q-{start:02d}")


if __name__ == "__main__":
    main()
