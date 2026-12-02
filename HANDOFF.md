# HANDOFF — Deshi Bus Sim (দেশী বাস সিম)

Last updated: 2026-12-02 (evening). Read this first when resuming work.

> **STATUS: PAUSED** (user started a different project). Folder moved to `G:\AAAChessCo\_paused\Dhakaiya-bus-sim`.
> Claude's project memory is keyed to the old path (`~/.claude/projects/g--AAAChessCo-Dhakaiya-bus-sim/memory/`) — when resuming from the new path, point Claude at this file and that memory folder.

## Session 2026-12-02 (evening) — what was done
- **Reference photos:** local SearXNG (`tools/searxng/`, see below) + Haiku agents pulled photos for the **v1 scope** (`assets-src/V1_SCOPE.md`, 66 assets — user decision: few assets, high detail). 574 photos total; 41/66 assets ≥ 8 good, 15 at 6–7, 10 thin. Gaps + best sources: `asset-work/pull-gaps.md` (bus interior → one phone trip on a local bus; art patterns/shutters → generate).
- **Map Phase A (QA):** `node tools/mapgen/src/qa.ts` → `map-src/qa/dhaka-core.qa.md` (geometry checks); `node tools/mapqa-shots.mjs` (needs dev server) screenshots worst spots via dev-only `?qa` mode (`window.__qa.goto(x,z,'top'|'street'|'deck')`); Haiku visual review in `map-src/qa/review-*.json`; `tools/mapqa-spot.mjs out "x,z,view,yaw"` for ad-hoc shots.
- **Map Phase B (geometry):** `tools/mapgen/src/fit.ts` — per-side lane width fit + lateral shift off walls, corner fillets; driveways/parking aisles = `minor` roads (narrow, unmarked); small mis-traced buildings a street runs through are dropped; medians/footpaths narrow where parallel carriageways merge (TileBuilder `sideRoom`). Results: sharp corners 335→5, road-in-building 3296→1830 (severe 477→132).
- **Map Phase C (fill), first pass:** `tools/mapgen/src/infill.ts` — 18k generated buildings (`gen: true`) on empty plots near streets, 15.7k trees, paved strips under decks. Barren 37.6%→29.1%. **Pending: user FPS check** (tiles 8.4→12.2 MB). Next in C: facade/sign variety, boundary walls/gates, stalls under flyovers, junction asphalt tone, tin-hut texture.
- **Expressway/flyovers rebuilt** (TileBuilder `buildElevatedDeck`): New-Jersey barrier, fascia with grime, box girder, hammerhead/portal piers, expansion joints, deck lamps, ramp retaining walls, metre UVs; ground lamps no longer poke through decks.
- **HUD:** GTA-style 3D minimap (`ui/Minimap3D.ts`, own WebGL renderer, built from tile data); road-name tag above the map shown only on road change; world name in title badge.

## Project in one paragraph
Multiplayer bus simulator set in Bangladesh (Dhaka first, whole country later). Desktop app via **Tauri** (Rust built **only in GitHub CI — never compile Rust/cargo locally**). Game is TypeScript: Three.js (WebGL2, log depth), Rapier WASM physics, Vite. UI **Bangla only** (fonts Baloo Da 2, Noto Sans/Serif Bengali). Backend **Supabase** (auth, profiles; money server-only). Multiplayer plan: grid-cell P2P via Trystero (each 500 m map tile = room). Repo: https://github.com/ashfaqizop/deshi-bus-sim (public, branch `main`). User supervises; Claude builds. User tests on `npm run dev` → http://localhost:5173 and prefers to test themselves (don't run headless browser tests unless asked).

## Milestones
- ✅ **M1** drivable bus (`packages/sim`: raycast-wheel physics, drivetrain, 7 tests; `apps/game`: procedural bus + livery, proving ground, cameras, input incl. wheel calibration, synth audio, Bangla HUD).
- ✅ **M0** Tauri shell (`apps/desktop`), CI (`.github/workflows/ci.yml`, `desktop.yml` → Windows NSIS installer artifact / release on `v*` tag), Supabase login (email + password; Bangla UI; profile chip).
- ✅ **M2** real Dhaka Farmgate→Motijheel from OSM (commit `73a0e91`): map pipeline `tools/mapgen` (download Geofabrik pbf → extract region → build tiles), `packages/map` (tile format + projection), streamed `CityWorld`, MRT-6 viaduct + 6 elevated stations, flyovers, junctions, bumps, minimap + full map (N), road names, world/spawn menu.
- ⏳ **M3** (next): AI traffic, pedestrians, passengers, helper, signals/police. **Blocked on assets** (see below).
- Later: M4 multiplayer, M5 modes, M6 world systems, M7 region packs/updater, M8 depth. Visual polish deferred to a final "v1 polish" pass.

## Key commands
```bash
npm run dev            # game at http://localhost:5173
npm test               # sim (7) + mapgen (6) tests
npm run typecheck
npm run map:download   # Geofabrik Bangladesh pbf → map-src/raw/ (git-ignored, 340 MB)
npm run map:extract    # REGION=dhaka-core, boxes in tools/mapgen/regions.json
npm run map:build      # → apps/game/public/maps/<region>/ (tiles committed)
```
Test login: `e2e-test@deshibussim.test` / `TestDriver#2026` (pre-confirmed test account in Supabase).

## Supabase
- Project ref `ybqqjczfpllyirdybdoe`. Publishable key in git-ignored `apps/game/.env.local` (`VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY`); same values are GitHub Actions secrets.
- Migration `supabase/migrations/0001_profiles.sql` applied (profiles, RLS, money/xp server-only, username_available RPC). Apply/config via `tools/supabase-setup.mjs` with `SUPABASE_ACCESS_TOKEN` env var (**never store tokens in files**; user's token was used once in-session only).
- Free tier: custom email templates need custom SMTP (not set up) → sign-up email is Supabase default with a confirmation link; built-in email ≈2/hour limit. TODO later: Resend SMTP + Bangla 6-digit-code template (code path already in `AuthScreen.ts` + setup script `CUSTOM_SMTP=1`).

## Current work: AI 3D asset pipeline on Kaggle
Free models were hard to find → generate with **SDXL (concept images) → Hunyuan3D (mesh + texture)** on the user's Kaggle notebook (2× Tesla T4 15 GB — separate cards, not pooled).

### Access (details also in memory `reference-kaggle-ssh`)
- Local key `~/.ssh/deshi_kaggle`; local `~/.deshi/bin/cloudflared.exe`; SSH alias `kaggle` in `~/.ssh/config` (update `HostName` each session).
- Each Kaggle session: user runs ONE setup cell (env save + sshd on **127.0.0.1:2222** + tunnel started with `setsid nohup cloudflared tunnel --url ssh://127.0.0.1:2222`) and pastes the `*.trycloudflare.com` URL. Fallback if Cloudflare rate-limits (429): bore (`bore local 2222 --to bore.pub`) — but bore.pub was unreachable last time.
- **Kaggle idle timeout = 20 min** → user must keep a keep-alive loop cell running (the version that prints status each 60 s; safe to stop).
- **Disk budget ~20 GB per session** → models are fetched per phase and deleted after (`fetch_models.py` with 17 GB guard). Never download whole HF folders (Hunyuan repos contain many duplicate checkpoints; that crashed the first session).
- Uses Kaggle's own Python 3.13 + preinstalled torch 2.11 cu130 (no venv). Kaggle env sets `UV_SYSTEM_PYTHON=true` / `PYTHONPATH` — beware. Scripts must have **LF line endings** (`.gitattributes` enforces for *.sh, *.py).

### Scripts (`tools/kaggle/`, copied to `/root/deshi/` on Kaggle)
- `setup.sh` — installs 6 missing pkgs, clones Hunyuan3D-2 (`hy2`) and 2.1 (`hy21`), compiles custom_rasterizer (sm_75) + mesh_processor, installs hy3dgen. **Done & verified in current session** (if session restarted: rerun).
- `fetch_models.py sdxl|shape21|shape20|paint` / `--drop <phase>` — one weight copy per component into `$HY3DGEN_MODELS=/root/deshi/models`. Sizes: sdxl 7.0 GB, shape21 7.4 GB, paint+delight 9.5 GB. `dryrun_models.py` lists them.
- `run_concepts.sh prompts/<file>.json` — Phase 1: SDXL concepts, one process per GPU (`gen_image.py --batch --shard i/2`), then drops SDXL. Output `/kaggle/working/out/<name>/concept/seed*.png`.
- `contact_sheet.py <dir>` — labelled grid (labels render tiny; fix font later).
- `gen_shape.py` (Phase 2, Hunyuan 2.1 shape fp16, 3 seeds, floater/degenerate cleanup) and `gen_texture.py` (Phase 3, Hunyuan 2.0 paint) — **written but NOT yet run/tested**. Hunyuan loaders must find pre-fetched files under `HY3DGEN_MODELS` (else they download whole folders!). Run each phase with `CUDA_VISIBLE_DEVICES` per GPU.
- Planned after: Blender (bpy) cleanup on Kaggle — real-world scale, −z forward, decimate (vehicles 15–25k tris, props 1–5k, people 8–12k), cut wheels → our procedural wheels, LODs, KTX2 textures, meshopt; turntable contact sheets for approval → `apps/game/public/assets/` + manifest (prompt, seed, model, license).

### Pilot results (concepts downloaded to `asset-work/`, git-ignored)
- Cycle rickshaw: good — recommended **#55** (alt #33).
- Tea stall: good — recommended **#66** (alt #22).
- CNG auto-rickshaw: **SDXL failed** (draws pedal rickshaws) → needs reference photos / img2img / better prompt.
- **Waiting on user** to pick concepts; Phase 2 (shapes) not started.

### Licensing
Hunyuan3D-2 = Tencent Hunyuan Community License (not valid in EU/UK/South Korea; user read & agreed). SDXL outputs OK. OSM data ODbL — credit shown in game.

## Asset planning
- `assets-src/ASSET_CHECKLIST.md` — **280 assets, ~701 variations, 25 categories** with priorities (🔴 M3 · 🟡 M4–M6 · 🟢 v1 · ⚪ later · ✅ done). Generated by `assets-src/gen_checklist.py` (edit CATALOG there, rerun).
- `assets-src/catalogue.json` — earlier 69-type list with method per type: ai3d / ai3d-rig / proc (code) / proc+tex / tex. Variations mostly via repaint/livery/texture, not new generations (~53 base generations ≈ 7–9 GPU h).
- `reference-images/` (git-ignored) — one folder per asset, `reference-images/<category>/<asset>/`. **User is dropping photos into `reference-images/_unfiltered/`**.

### Reference-photo pulling (local SearXNG)
- `tools/searxng/` — SearXNG run natively from source (no Docker/WSL on this PC). `src/` clone + `.venv/` are git-ignored; one-time install commands are in `start.ps1`. `shim/pwd.py` stands in for the Unix-only `pwd` module.
- Start: `pwsh -File tools/searxng/start.ps1` → http://127.0.0.1:8888 (JSON: `/search?q=…&format=json&categories=images`). Engines that work: bing/brave/google-cse images, pinterest, wikicommons (DDG blocks).
- `python -I tools/searxng/pull_refs.py <cat>/<asset> -q "…" -q "…" -n 10` → `reference-images/<cat>/<asset>/web_NN.*` + `_sources.json` (URL/page per file; re-runs skip seen URLs; stock-photo sites skipped).
- Haiku agents drive it with `asset-work/pull-agent-brief.md` on batches `asset-work/pull-red-N.json` (from `pull-targets.json` = assets with <6 photos, by priority). The user's 112 hand-gathered photos were already sorted out of `_unfiltered` (only a Cybertruck left).

## IMMEDIATE NEXT STEPS
1. **When the user says the photos are in:** run a **Haiku agent** (Agent tool, `model: "haiku"`) to look at each image in `reference-images/_unfiltered/` and move it to the matching `reference-images/<category>/<asset>/` folder (folder list = `find reference-images -mindepth 2 -type d`). Leave uncertain ones in `_unfiltered/`; report counts per asset.
2. Get concept picks from the user; for photo-backed assets, use photos directly (bg removed) or as SDXL img2img guide; multi-view photos → consider Hunyuan3D-2mv.
3. New Kaggle session → user runs setup cell + keep-alive; rerun `setup.sh`; run Phase 2 shapes on approved concepts; review; Phase 3 textures; build Blender cleanup step.
4. Then M3 (traffic/people/passengers) using the generated assets.
5. Planned map "enrich" step (agreed idea, not built): Google Open Buildings 2.5D heights + Overture/Microsoft footprints + rule-based road tag inference, tagged with source so curation can override.

## Uncommitted local changes (as of writing)
`.gitignore` additions (asset-work/, reference-images/, map-src/raw/ already), `.gitattributes`, `tools/kaggle/*`, `assets-src/*`, `HANDOFF.md`. Not yet committed — commit when the user asks (they approved pushes per milestone before).
