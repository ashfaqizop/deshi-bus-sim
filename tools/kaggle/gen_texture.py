"""Shape + reference image → textured mesh with Hunyuan3D-2 paint (delight + multiview + bake), full fp16.
python gen_texture.py --name cng --mesh shape/v21_seed0.glb --image shape/input_nobg.png"""
import argparse, json, os, time
import torch
import trimesh
from PIL import Image

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", required=True)
    ap.add_argument("--mesh", required=True)
    ap.add_argument("--image", required=True)
    ap.add_argument("--out", default="/kaggle/working/out")
    a = ap.parse_args()
    out = os.path.join(a.out, a.name, "textured")
    os.makedirs(out, exist_ok=True)
    from hy3dgen.texgen import Hunyuan3DPaintPipeline
    t0 = time.time()
    paint = Hunyuan3DPaintPipeline.from_pretrained("tencent/Hunyuan3D-2")
    load = time.time() - t0
    mesh = trimesh.load(a.mesh, force="mesh")
    img = Image.open(a.image)
    t = time.time()
    textured = paint(mesh, image=img)
    path = os.path.join(out, os.path.basename(a.mesh).replace(".glb", "_tex.glb"))
    textured.export(path)
    info = {"name": a.name, "mesh": a.mesh, "file": path, "load_s": round(load, 1), "seconds": round(time.time() - t, 1),
            "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2)}
    json.dump(info, open(path.replace(".glb", ".json"), "w"), indent=1)
    print(f"[tex] {a.name}: {info['seconds']}s, load {load:.0f}s, peak {info['peak_vram_gb']} GB → {path}", flush=True)

if __name__ == "__main__":
    main()
