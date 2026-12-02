// Dev helper: screenshot specific map spots with the QA camera. Needs `npm run dev`.
// Usage: node tools/mapqa-spot.mjs outDir "x,z,view,yaw" ["x,z,view,yaw" ...]   (view = top | street)
import { chromium } from 'playwright-core';
import { existsSync, mkdirSync } from 'node:fs';

const [out, ...specs] = process.argv.slice(2);
mkdirSync(out, { recursive: true });
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('pageerror', (e) => errors.push(e.message));
await page.goto('http://localhost:5173/?qa');
await page.waitForFunction(() => window.__qa, null, { timeout: 240000 });
let n = 0;
for (const s of specs) {
  const [x, z, view, yaw] = s.split(',');
  await page.evaluate(([x, z, v, y]) => window.__qa.goto(+x, +z, v, +y), [x, z, view, yaw ?? 0]);
  await page.waitForTimeout(500);
  const f = `${out}/spot${++n}_${view}.png`;
  await page.screenshot({ path: f });
  console.log(f);
}
console.log(errors.length ? errors.slice(0, 5).join('\n') : 'no page errors');
await browser.close();
