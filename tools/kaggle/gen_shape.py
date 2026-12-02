"""Image → 3D shape with Hunyuan3D (full fp16). python gen_shape.py --name cng --image concept/seed2.png --seeds 0 1 2 --model v21"""
import argparse, json, os, sys, time
import torch
from PIL import Image

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--name", required=True)
    ap.add_argument("--image", required=True)
    ap.add_argument("--seeds", type=int, nargs="+", default=[0])
    ap.add_argument("--model", choices=["v20", "v21"], default="v21")
    ap.add_argument("--steps", type=int, default=50)
    ap.add_argument("--octree", type=int, default=384)
    ap.add_argument("--cfg", type=float, default=5.0)
    ap.add_argument("--out", default="/kaggle/working/out")
    a = ap.parse_args()
    out = os.path.join(a.out, a.name, "shape")
    os.makedirs(out, exist_ok=True)
    t0 = time.time()
    if a.model == "v21":
        sys.path.insert(0, "/root/deshi/hy21/hy3dshape")
        from hy3dshape.pipelines import Hunyuan3DDiTFlowMatchingPipeline
        from hy3dshape.rembg import BackgroundRemover
        from hy3dshape.postprocessors import FloaterRemover, DegenerateFaceRemover
        pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained("tencent/Hunyuan3D-2.1", subfolder="hunyuan3d-dit-v2-1", dtype=torch.float16)
    else:
        from hy3dgen.shapegen import Hunyuan3DDiTFlowMatchingPipeline, FloaterRemover, DegenerateFaceRemover
        from hy3dgen.rembg import BackgroundRemover
        pipe = Hunyuan3DDiTFlowMatchingPipeline.from_pretrained("tencent/Hunyuan3D-2", subfolder="hunyuan3d-dit-v2-0", dtype=torch.float16)
    load = time.time() - t0
    img = Image.open(a.image).convert("RGBA")
    nobg = BackgroundRemover()(img.convert("RGB"))
    nobg.save(os.path.join(out, "input_nobg.png"))
    results = []
    for s in a.seeds:
        t = time.time()
        mesh = pipe(image=nobg, num_inference_steps=a.steps, octree_resolution=a.octree, guidance_scale=a.cfg,
                    num_chunks=20000, generator=torch.manual_seed(s), output_type="trimesh")[0]
        mesh = FloaterRemover()(mesh)
        mesh = DegenerateFaceRemover()(mesh)
        path = os.path.join(out, f"{a.model}_seed{s}.glb")
        mesh.export(path)
        r = {"seed": s, "file": path, "faces": int(len(mesh.faces)), "verts": int(len(mesh.vertices)),
             "extents": [round(float(v), 3) for v in mesh.extents], "seconds": round(time.time() - t, 1)}
        results.append(r)
        print(f"[shape] {a.name} {a.model} seed {s}: {r['faces']} faces, {r['seconds']}s", flush=True)
    info = {"name": a.name, "model": a.model, "image": a.image, "steps": a.steps, "octree": a.octree, "cfg": a.cfg,
            "load_s": round(load, 1), "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2), "results": results}
    json.dump(info, open(os.path.join(out, f"{a.model}_meta.json"), "w"), indent=1)
    print(f"[shape] done load {load:.0f}s peak {info['peak_vram_gb']} GB", flush=True)

if __name__ == "__main__":
    main()
