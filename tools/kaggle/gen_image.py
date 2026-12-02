"""SDXL concept images for an asset (run with CUDA_VISIBLE_DEVICES set to one GPU).
python gen_image.py --name cng --prompt "..." --seeds 1 2 3 4 --out /root/deshi/out"""
import argparse, json, os, time
import torch
from diffusers import AutoencoderKL, StableDiffusionXLPipeline

STYLE = ("single object, centered, full object visible, three-quarter front view, plain pure white background, "
         "studio lighting, soft shadows, highly detailed, realistic proportions, product render, game asset reference")
NEGATIVE = ("text, watermark, logo, brand name, people, person, driver, multiple objects, cropped, cut off, "
            "background scenery, street, road, blurry, lowres, deformed, extra wheels, fisheye")

def load_pipe():
    vae = AutoencoderKL.from_pretrained(os.environ.get("SDXL_VAE", "madebyollin/sdxl-vae-fp16-fix"), torch_dtype=torch.float16)
    pipe = StableDiffusionXLPipeline.from_pretrained(os.environ.get("SDXL_PATH", "stabilityai/stable-diffusion-xl-base-1.0"), vae=vae,
                                                     torch_dtype=torch.float16, variant="fp16", use_safetensors=True).to("cuda")
    pipe.set_progress_bar_config(disable=True)
    return pipe


def render(pipe, name, prompt, negative, seeds, steps, cfg, out_root):
    out = os.path.join(out_root, name, "concept")
    os.makedirs(out, exist_ok=True)
    meta = []
    for s in seeds:
        t = time.time()
        img = pipe(prompt=f"{prompt}, {STYLE}", negative_prompt=", ".join(x for x in (NEGATIVE, negative) if x),
                   num_inference_steps=steps, guidance_scale=cfg, width=1024, height=1024,
                   generator=torch.Generator("cuda").manual_seed(s)).images[0]
        path = os.path.join(out, f"seed{s}.png")
        img.save(path)
        meta.append({"seed": s, "file": path, "seconds": round(time.time() - t, 1)})
        print(f"[img] {name} seed {s}: {time.time() - t:.1f}s", flush=True)
    info = {"name": name, "prompt": prompt, "negative": negative, "steps": steps, "cfg": cfg,
            "model": "sdxl-base-1.0 fp16 + vae-fp16-fix", "peak_vram_gb": round(torch.cuda.max_memory_allocated() / 1e9, 2), "images": meta}
    json.dump(info, open(os.path.join(out, "meta.json"), "w"), indent=1, ensure_ascii=False)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--batch", help="prompt JSON file (list of {name, prompt, negative, seeds})")
    ap.add_argument("--shard", default="0/1", help="i/n: this process handles every n-th asset starting at i")
    ap.add_argument("--name")
    ap.add_argument("--prompt")
    ap.add_argument("--negative", default="")
    ap.add_argument("--seeds", type=int, nargs="+", default=[1, 2, 3, 4])
    ap.add_argument("--steps", type=int, default=35)
    ap.add_argument("--cfg", type=float, default=6.5)
    ap.add_argument("--out", default="/kaggle/working/out")
    a = ap.parse_args()
    t0 = time.time()
    pipe = load_pipe()
    print(f"[img] SDXL loaded in {time.time() - t0:.0f}s", flush=True)
    if a.batch:
        i, n = map(int, a.shard.split("/"))
        jobs = json.load(open(a.batch, encoding="utf8"))[i::n]
        for j in jobs:
            render(pipe, j["name"], j["prompt"], j.get("negative", ""), j.get("seeds", a.seeds), j.get("steps", a.steps), j.get("cfg", a.cfg), a.out)
    else:
        render(pipe, a.name, a.prompt, a.negative, a.seeds, a.steps, a.cfg, a.out)
    print(f"[img] done, peak {torch.cuda.max_memory_allocated() / 1e9:.1f} GB", flush=True)


if __name__ == "__main__":
    main()
