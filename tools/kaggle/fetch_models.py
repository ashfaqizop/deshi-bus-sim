"""Download exactly one copy of each model component into $HY3DGEN_MODELS (where Hunyuan's loader looks first),
so its own loader never pulls whole folders with duplicate checkpoints. Disk-guarded.
python fetch_models.py sdxl | shape21 | shape20 | paint     (and: python fetch_models.py --drop sdxl)"""
import os, shutil, sys, time
os.environ.setdefault("HF_XET_CHUNK_CACHE_SIZE_BYTES", "0")  # no hidden chunk cache
from huggingface_hub import HfApi, hf_hub_download

MODELS = os.environ.setdefault("HY3DGEN_MODELS", "/root/deshi/models")
LIMIT_GB = float(os.environ.get("DESHI_DISK_LIMIT_GB", "17"))
PHASES = {
    "sdxl": [("stabilityai/stable-diffusion-xl-base-1.0", ""), ("madebyollin/sdxl-vae-fp16-fix", "")],
    "shape21": [("tencent/Hunyuan3D-2.1", "hunyuan3d-dit-v2-1")],
    "shape20": [("tencent/Hunyuan3D-2", "hunyuan3d-dit-v2-0")],
    "paint": [("tencent/Hunyuan3D-2", "hunyuan3d-paint-v2-0"), ("tencent/Hunyuan3D-2", "hunyuan3d-delight-v2-0")],
}
WEIGHT_EXT = (".safetensors", ".bin", ".ckpt", ".pth")
PREF = ["fp16.safetensors", ".safetensors", "fp16.ckpt", ".ckpt", ".bin", ".pth"]

def used_gb():
    tot = 0
    for d in ["/root/deshi", "/kaggle/working"]:
        for r, _, fs in os.walk(d):
            for f in fs:
                p = os.path.join(r, f)
                if not os.path.islink(p):
                    try: tot += os.path.getsize(p)
                    except OSError: pass
    return tot / 1e9

def pick(files, repo, sub):
    """Non-weight files + one weight file per directory (preferring fp16 safetensors)."""
    if repo.startswith("stabilityai"):
        keep_dirs = ("unet", "vae", "text_encoder", "text_encoder_2", "tokenizer", "tokenizer_2", "scheduler")
        files = [f for f in files if f.path == "model_index.json" or f.path.split("/")[0] in keep_dirs]
    else:
        if sub: files = [f for f in files if f.path.split("/")[0] == sub]  # exact folder, not -turbo / -fast siblings
    out, weights = [], {}
    for f in files:
        if f.path.endswith(WEIGHT_EXT): weights.setdefault(os.path.dirname(f.path), []).append(f)
        elif (f.size or 0) < 10_000_000: out.append(f)  # configs, tokenizers, schedulers
        # anything else large (flax .msgpack, openvino, onnx data…) is an alternate format: skip
    for d, ws in weights.items():
        def rank(f):
            for i, p in enumerate(PREF):
                if f.path.endswith(p): return i
            return 99
        ws.sort(key=rank)
        out.append(ws[0])
    return out

def fetch(phase):
    api = HfApi()
    for repo, sub in PHASES[phase]:
        files = [f for f in api.list_repo_tree(repo, recursive=True, path_in_repo=sub or None) if hasattr(f, "size")]
        chosen = pick(files, repo, sub)
        need = sum(f.size or 0 for f in chosen) / 1e9
        have = used_gb()
        print(f"[fetch] {repo}/{sub or '.'}: {len(chosen)} files, {need:.1f} GB (in use {have:.1f}/{LIMIT_GB} GB)", flush=True)
        if have + need > LIMIT_GB:
            sys.exit(f"[fetch] STOP: would exceed the {LIMIT_GB} GB disk budget — drop a phase first")
        t = time.time()
        for f in chosen:
            hf_hub_download(repo, f.path, local_dir=os.path.join(MODELS, repo))
        print(f"[fetch]   done in {time.time() - t:.0f}s", flush=True)
    shutil.rmtree(os.path.join(os.environ.get("HF_HOME", os.path.expanduser("~/.cache/huggingface")), "xet"), ignore_errors=True)
    print(f"[fetch] disk in use: {used_gb():.1f} GB", flush=True)

def drop(phase):
    for repo, sub in PHASES[phase]:
        shutil.rmtree(os.path.join(MODELS, repo, sub) if sub else os.path.join(MODELS, repo), ignore_errors=True)
    print(f"[fetch] dropped {phase}; disk in use: {used_gb():.1f} GB", flush=True)

if __name__ == "__main__":
    if sys.argv[1] == "--drop": drop(sys.argv[2])
    else:
        for p in sys.argv[1:]: fetch(p)
