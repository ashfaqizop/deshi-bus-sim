# দেশী বাস সিম (Deshi Bus Sim)

Multiplayer bus simulator set in Bangladesh, starting in Dhaka. Desktop app (Tauri) — developed in the browser.

## Run (development)

```bash
npm install
npm run dev        # open http://localhost:5173
npm test           # bus physics tests (headless Rapier)
npm run typecheck
```

No Rust is compiled locally — desktop builds happen in GitHub Actions only.

## Layout

| Path | What |
|---|---|
| `packages/sim` | Engine-agnostic simulation: bus physics (raycast wheels, tyres, drivetrain), tests |
| `apps/game` | Three.js client: rendering, camera, input (keyboard / gamepad / wheel), audio, Bangla HUD |
| `packages/map` | Map tile format + GPS → metres projection (shared by generator and game) |
| `tools/mapgen` | OSM → game tiles: download, region extract, generator (roads, flyovers, junctions, buildings, metro…) |
| `map-src/curation` | Hand curation on top of OSM (spawns, lane/width/height fixes, extra props) |
| `tools/shot.mjs` | Headless screenshot driver for visual checks (`node tools/shot.mjs`) |

## Map pipeline

```bash
npm run map:download   # Geofabrik Bangladesh extract (~340 MB, resumable, logs to map-src/raw/download.log)
npm run map:extract    # cut a region from it (REGION=dhaka-core, boxes in tools/mapgen/regions.json)
npm run map:build      # generate apps/game/public/maps/<region>/ tiles + overview + report
```

Map data © OpenStreetMap contributors (ODbL).

## Milestones

- [x] **M1 — Drive:** one bus, realistic physics, proving ground, 3 cameras, keyboard/gamepad/wheel, synthesized audio
- [x] **M0 — Platform:** Tauri shell, CI-built Windows installer, Supabase login (Bangla), profiles with RLS
- [x] **M2 — Real Dhaka:** Farmgate → Motijheel from OSM (all roads, buildings, metro viaduct & stations, flyovers, bumps), tile streaming, minimap + full map
- [ ] v1 polish pass (visual + feel) — collected during later milestones
- [ ] M3 — AI traffic, pedestrians, passengers, helper
- [ ] M4 — Grid-cell P2P multiplayer (Trystero) + proximity voice
- [ ] M5+ — Game modes, world systems, region packs, Intercity
