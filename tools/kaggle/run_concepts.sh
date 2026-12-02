#!/usr/bin/env bash
# Phase 1: concept images for a prompt file, one SDXL process per T4, then free SDXL from disk.
# bash run_concepts.sh prompts/pilot.json
set -uo pipefail
cd /root/deshi
PF=${1:?prompt file}
export HY3DGEN_MODELS=/root/deshi/models
python3 fetch_models.py sdxl || exit 1
export SDXL_PATH=/root/deshi/models/stabilityai/stable-diffusion-xl-base-1.0 SDXL_VAE=/root/deshi/models/madebyollin/sdxl-vae-fp16-fix
CUDA_VISIBLE_DEVICES=0 python3 gen_image.py --batch "$PF" --shard 0/2 > logs/concepts-gpu0.log 2>&1 &
CUDA_VISIBLE_DEVICES=1 python3 gen_image.py --batch "$PF" --shard 1/2 > logs/concepts-gpu1.log 2>&1 &
wait
grep -h "\[img\]" logs/concepts-gpu*.log
grep -h -A3 Traceback logs/concepts-gpu*.log | head -20
python3 fetch_models.py --drop sdxl
echo "[concepts] done"
