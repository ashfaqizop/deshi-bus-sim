# Map QA visual review brief (Haiku)

You review screenshots of a stylised 3D Dhaka city (bus simulator) to find what looks WRONG, glitchy or cheap.
Index: `G:/AAAChessCo/Dhakaiya-bus-sim/map-src/qa/shots/index.json` — list of spots {id, type, sev, x, z, near, msg, files:{top, street}}.
Images: `G:/AAAChessCo/Dhakaiya-bus-sim/map-src/qa/shots/<file>`. `top` = aerial ~95 m up; `street` = eye height.
Review ONLY the spot ids in your range (given in your task).

For each spot, view both images with Read and judge:
- Does the automatic flag (`type`/`msg`) show a VISIBLE problem? (yes / no / unclear)
- What do you actually see that looks wrong? Use these tags where they fit:
  `road-overlap` (two road surfaces stacked/z-fighting), `gap-hole` (hole/missing surface in road or junction),
  `floating` (road/object hovering or sunk), `building-in-road`, `building-clip` (buildings intersecting),
  `pinch-fold` (road ribbon twisted/pinched), `kerb-glitch`, `barren` (large empty dirt ground),
  `flat-boring` (no detail, monotonous), `odd-junction`, `seam` (visible tile edge line/step), `scale` (wrong size),
  `other` (describe).
- Severity 1–3 (3 = immediately noticeable to a player driving past).

Be concrete and short. Do not invent problems you cannot see.

Write your results as JSON to `G:/AAAChessCo/Dhakaiya-bus-sim/map-src/qa/review-<your range>.json`:
`[{ "id": "001", "flagVisible": "yes", "tags": ["road-overlap"], "sev": 3, "note": "two carriageways overlap at merge, dark doubled patch" }, ...]`

Final report (short): counts per tag, top 5 worst spots (id + note), and any recurring pattern you noticed.
