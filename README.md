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
| `tools/shot.mjs` | Headless screenshot driver for visual checks (`node tools/shot.mjs`) |

## Milestones

- [x] **M1 — Drive:** one bus, realistic physics, proving ground, 3 cameras, keyboard/gamepad/wheel, synthesized audio
- [ ] M0 — Tauri shell + CI exe + Supabase login
- [ ] M2 — Real Dhaka slice (Farmgate → Motijheel) from OSM + curation
- [ ] M3 — AI traffic, pedestrians, passengers, helper
- [ ] M4 — Grid-cell P2P multiplayer (Trystero) + proximity voice
- [ ] M5+ — Game modes, world systems, region packs, Intercity
