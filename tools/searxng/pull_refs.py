"""Pull reference photos for one asset folder via the local SearXNG (tools/searxng/start.ps1).

  python -I tools/searxng/pull_refs.py 02-three-wheelers/cng-auto-rickshaw-green \
      -q "CNG auto rickshaw Dhaka green" -q "সিএনজি অটোরিকশা" -n 12

Saves to reference-images/<folder>/web_<NN>.<ext>, records every file's URL / page / query in
_sources.json there (so re-runs skip URLs already fetched or rejected). Polite: one download at a
time, 0.4 s gap, 1.5 s between searches, 15 s timeout, 12 MB cap. Needs Pillow (system Python has it).
"""
import argparse, hashlib, io, json, sys, time, urllib.parse, urllib.request
from pathlib import Path

from PIL import Image

ROOT = Path(__file__).resolve().parents[2]
REFS = ROOT / "reference-images"
SEARX = "http://127.0.0.1:8888/search"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36"
SKIP_HOSTS = ("alamy.com", "shutterstock.com", "dreamstime.com", "123rf.com", "istockphoto.com",
              "gettyimages", "depositphotos.com", "vecteezy.com", "freepik.com", "adobe.com")  # watermarked


GAP_FILE = ROOT / "asset-work" / ".searx_last"
GAP = 8.0  # seconds between searches across ALL puller processes (upstream engines ban bursts)


def throttle():
    while True:
        try:
            last = float(GAP_FILE.read_text())
        except Exception:  # noqa: BLE001
            last = 0.0
        wait = last + GAP - time.time()
        if wait <= 0:
            GAP_FILE.write_text(str(time.time()))
            return
        time.sleep(min(wait, GAP) + 0.05 * (hash(time.time()) % 7))


def search(q: str, pages: int):
    out = []
    for p in range(1, pages + 1):
        throttle()
        url = SEARX + "?" + urllib.parse.urlencode({"q": q, "format": "json", "categories": "images", "pageno": p, "safesearch": 1})
        try:
            with urllib.request.urlopen(url, timeout=40) as r:
                d = json.load(r)
                out += d.get("results", [])
                if d.get("unresponsive_engines"):
                    print(f"  (engines resting: {', '.join(e[0] for e in d['unresponsive_engines'])})")
        except urllib.error.URLError as e:
            if "10061" in str(e) or "refused" in str(e).lower():
                sys.exit("SEARXNG IS DOWN (connection refused). Start it: tools/searxng/start.ps1 — then retry.")
            print(f"  ! search failed ({q!r} p{p}): {e}")
        except Exception as e:  # noqa: BLE001
            print(f"  ! search failed ({q!r} p{p}): {e}")
    return out


def res_ok(res: str, min_side: int) -> bool:
    try:
        w, h = (int(x) for x in res.lower().split("x"))
        return min(w, h) >= min_side
    except Exception:  # unknown resolution → let the download check decide
        return True


def fetch(url: str) -> bytes | None:
    ua = "DeshiRefFetcher/0.1 (reference-photo research; low volume)" if "wikimedia.org" in url else UA
    if "wikimedia.org" in url:
        time.sleep(1.5)  # Wikimedia rate-limits fast clients
    req = urllib.request.Request(url, headers={"User-Agent": ua, "Accept": "image/*,*/*;q=0.5"})
    with urllib.request.urlopen(req, timeout=15) as r:
        data = r.read(12 * 1024 * 1024 + 1)
    return None if len(data) > 12 * 1024 * 1024 else data


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("folder", help="<category>/<asset> under reference-images/")
    ap.add_argument("-q", "--query", action="append", required=True)
    ap.add_argument("-n", type=int, default=12, help="new images to save (total across queries)")
    ap.add_argument("--pages", type=int, default=1)
    ap.add_argument("--min-side", type=int, default=480)
    a = ap.parse_args()
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")  # Bangla queries on a cp1252 console

    dest = REFS / a.folder
    if not dest.is_dir():
        sys.exit(f"no such asset folder: {dest}")
    src_file = dest / "_sources.json"
    sources = json.loads(src_file.read_text("utf-8")) if src_file.exists() else {"files": {}, "seen": []}
    seen = set(sources["seen"])
    hashes = {v.get("sha1") for v in sources["files"].values()}
    idx = 1 + max([int(f[4:6]) for f in sources["files"] if f[4:6].isdigit()] + [0])

    cands = []
    for q in a.query:
        res = search(q, a.pages)
        print(f"[search] {q!r}: {len(res)} results")
        for r in res:
            u = r.get("img_src") or ""
            if not u.startswith("http") or u in seen or any(h in u for h in SKIP_HOSTS):
                continue
            if not res_ok(r.get("resolution") or "", a.min_side):
                continue
            cands.append((q, r))
            seen.add(u)

    saved = 0
    for q, r in cands:
        if saved >= a.n:
            break
        u = r["img_src"]
        sources["seen"].append(u)
        try:
            data = fetch(u)
            if not data:
                raise ValueError("too big")
            im = Image.open(io.BytesIO(data))
            im.load()
            if min(im.size) < a.min_side:
                raise ValueError(f"small {im.size}")
            sha1 = hashlib.sha1(data).hexdigest()
            if sha1 in hashes:
                raise ValueError("duplicate")
            ext = {"JPEG": "jpg", "PNG": "png", "WEBP": "webp", "GIF": "gif"}.get(im.format or "", "jpg")
            name = f"web_{idx:02d}.{ext}"
            (dest / name).write_bytes(data)
            sources["files"][name] = {"url": u, "page": r.get("url"), "title": r.get("title"), "query": q,
                                      "engine": r.get("engine"), "size": list(im.size), "sha1": sha1}
            hashes.add(sha1)
            idx += 1
            saved += 1
            print(f"  + {name} {im.size[0]}x{im.size[1]}  {urllib.parse.urlparse(u).netloc}")
        except Exception as e:  # noqa: BLE001
            if "429" in str(e):
                sources["seen"].remove(u)  # retry on a later run
            print(f"  - skip {urllib.parse.urlparse(u).netloc}: {str(e)[:60]}")
        time.sleep(0.4)

    src_file.write_text(json.dumps(sources, ensure_ascii=False, indent=1), "utf-8")
    print(f"[done] {a.folder}: saved {saved} new ({len(cands)} candidates)")


if __name__ == "__main__":
    main()
