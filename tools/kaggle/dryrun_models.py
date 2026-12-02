"""Show which files each phase would download and how big it is (no download)."""
import fetch_models as fm
from huggingface_hub import HfApi
api = HfApi()
for phase in ["sdxl", "shape21", "paint"]:
    tot = 0
    for repo, sub in fm.PHASES[phase]:
        files = [f for f in api.list_repo_tree(repo, recursive=True, path_in_repo=sub or None) if hasattr(f, "size")]
        ch = fm.pick(files, repo, sub)
        gb = sum(f.size or 0 for f in ch) / 1e9
        tot += gb
        big = ["/".join(c.path.split("/")[-2:]) + f" {(c.size or 0) / 1e9:.2f}" for c in ch if (c.size or 0) > 1e7]
        print(f"{phase:8s} {repo}/{sub or '.'}: {len(ch)} files {gb:.2f} GB")
        for b in big: print("           ", b)
    print(f"  => {phase} total {tot:.1f} GB")
