// Map QA (Phase A2): screenshot the worst spots from map-src/qa/<region>.qa.json in the real game renderer.
// Needs `npm run dev` running. Usage: node tools/mapqa-shots.mjs [perType=6] [url=http://localhost:5173/?qa]
// Output: map-src/qa/shots/NNN_<type>_{top,street}.png + map-src/qa/shots/index.json
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';

const REGION = process.env.REGION ?? 'dhaka-core';
const perType = Number(process.argv[2] ?? 6);
const url = process.argv[3] ?? 'http://localhost:5173/?qa';
const qa = JSON.parse(readFileSync(`map-src/qa/${REGION}.qa.json`, 'utf8'));
const out = 'map-src/qa/shots';
if (existsSync(out)) rmSync(out, { recursive: true });
mkdirSync(out, { recursive: true });

// Pick spots: worst per type (severity, then how many raw hits merged into it), spread apart ≥ 120 m.
const spots = [];
const far = (s) => spots.every((o) => Math.hypot(o.x - s.x, o.z - s.z) > 120);
const types = [...new Set(qa.issues.map((i) => i.type))];
for (const t of types) {
  const list = qa.issues.filter((i) => i.type === t).sort((a, b) => b.sev - a.sev || b.count - a.count);
  let n = 0;
  for (const s of list) { if (n >= (t === 'barren' ? perType + 4 : perType)) break; if (far(s)) { spots.push(s); n++; } }
}
console.log(`${spots.length} spots × 2 views`);

const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
await page.goto(url);
await page.waitForFunction(() => window.__qa, null, { timeout: 240000 });
console.log('game ready');

const index = [];
let k = 0;
const t0 = Date.now();
for (const s of spots) {
  k++;
  const id = String(k).padStart(3, '0');
  const yaw = ((s.x * 13 + s.z * 7) % 628) / 100; // varied but deterministic viewing direction
  const files = {};
  for (const view of ['top', 'street']) {
    try {
      await page.evaluate(([x, z, v, y]) => window.__qa.goto(x, z, v, y), [s.x, s.z, view, yaw]);
      await page.waitForTimeout(400);
      const f = `${id}_${s.type}_${view}.png`;
      await page.screenshot({ path: `${out}/${f}` });
      files[view] = f;
    } catch (e) { console.log(`  ! ${id} ${view}: ${String(e).slice(0, 120)}`); }
  }
  index.push({ id, type: s.type, sev: s.sev, count: s.count, x: s.x, z: s.z, lat: s.lat, lon: s.lon, near: s.near, msg: s.msg, files });
  if (k % 5 === 0) console.log(`  ${k}/${spots.length} (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
}
writeFileSync(`${out}/index.json`, JSON.stringify(index, null, 1));
console.log(errors.length ? `console errors:\n${[...new Set(errors)].slice(0, 10).join('\n')}` : 'no console errors');
await browser.close();
