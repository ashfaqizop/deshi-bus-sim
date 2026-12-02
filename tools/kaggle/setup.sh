#!/usr/bin/env bash
# Kaggle session setup (uses Kaggle's own Python 3.13 + preinstalled torch cu130 — no extra env, saves ~6 GB).
# Installs the few missing packages (no cache), clones Hunyuan3D sources, compiles the texture renderer for T4.
set -euo pipefail
ROOT=/root/deshi; mkdir -p $ROOT/logs; cd $ROOT
log() { echo "[$(date +%H:%M:%S)] $*"; }
export PIP_NO_CACHE_DIR=1 PIP_DISABLE_PIP_VERSION_CHECK=1
log "missing python packages"
pip install -q trimesh pymeshlab xatlas rembg onnxruntime torchdiffeq 2>&1 | grep -v "already satisfied" | tail -3 || true
[ -d hy2 ] || { log "clone Hunyuan3D-2"; git clone -q --depth 1 https://github.com/Tencent-Hunyuan/Hunyuan3D-2.git hy2; }
[ -d hy21 ] || { log "clone Hunyuan3D-2.1"; git clone -q --depth 1 https://github.com/Tencent-Hunyuan/Hunyuan3D-2.1.git hy21; }
export TORCH_CUDA_ARCH_LIST="7.5" MAX_JOBS=4 CUDA_HOME=/usr/local/cuda
if ! python3 -c "import custom_rasterizer" 2>/dev/null; then
  log "compile custom_rasterizer (sm_75)"
  (cd hy2/hy3dgen/texgen/custom_rasterizer && pip install -q --no-build-isolation . 2>&1 | tail -4)
fi
if ! ls hy2/hy3dgen/texgen/differentiable_renderer/mesh_processor*.so > /dev/null 2>&1; then
  log "compile mesh_processor"
  (cd hy2/hy3dgen/texgen/differentiable_renderer && python3 setup.py build_ext --inplace 2>&1 | tail -2)
fi
log "install hy3dgen package (Hunyuan3D-2)"
(cd hy2 && pip install -q --no-build-isolation --no-deps -e . 2>&1 | tail -2)
log "import check"
python3 - <<'PY'
import torch, custom_rasterizer, trimesh, pymeshlab, xatlas, diffusers, transformers
from hy3dgen.texgen.differentiable_renderer import mesh_processor
print("ok: torch", torch.__version__, "| diffusers", diffusers.__version__, "| transformers", transformers.__version__)
PY
du -sh $ROOT
log "done"
