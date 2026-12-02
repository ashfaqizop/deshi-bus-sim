// Dev helper: drive the game headlessly in local Chrome/Edge and save screenshots.
// Usage: node tools/shot.mjs [url] [outDir]
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';

const url = process.argv[2] ?? 'http://localhost:5173/';
const out = process.argv[3] ?? 'screenshots';
const exe = [
  'C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
].find(existsSync);

const browser = await chromium.launch({ executablePath: exe, headless: true, args: ['--use-angle=d3d11', '--enable-gpu', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') errors.push(`[${m.type()}] ${m.text()}`); });
page.on('pageerror', (e) => errors.push(`[pageerror] ${e.message}`));
await page.goto(url);
// Login screen (if Supabase is configured) — screenshot it, then sign in with TEST_EMAIL/TEST_PASSWORD if given.
await page.waitForSelector('.auth, #start:not(.x)', { timeout: 60000 }).catch(() => {});
await page.waitForTimeout(1500);
if (await page.$('.auth')) {
  await page.screenshot({ path: `${out}/00-login.png` });
  await page.click('[data-tab="signup"]');
  await page.screenshot({ path: `${out}/00-signup.png` });
  if (!process.env.TEST_EMAIL) { console.log('login screen shown; set TEST_EMAIL/TEST_PASSWORD to go further'); await browser.close(); process.exit(0); }
  await page.click('[data-tab="login"]');
  await page.fill('input[name=email]', process.env.TEST_EMAIL);
  await page.fill('input[name=password]', process.env.TEST_PASSWORD ?? '');
  await page.click('.primary');
}
// World / start-point menu.
await page.waitForSelector('.menu', { timeout: 120000 });
await page.screenshot({ path: `${out}/00-menu.png` });
const spawn = process.env.SPAWN ?? 'farmgate';
if (spawn === 'test') await page.click('[data-test]'); else await page.click(`[data-spawn="${spawn}"]`);
await page.waitForSelector('#help:not(.hidden) #start', { timeout: 180000 });
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/01-help.png` });
await page.click('#start');
await page.waitForTimeout(800);
await page.screenshot({ path: `${out}/02-parked.png` });
const hold = async (key, ms) => { await page.keyboard.down(key); await page.waitForTimeout(ms); await page.keyboard.up(key); };
await page.keyboard.press('KeyP');
if (!process.env.NODEBUG) await page.keyboard.press('F3');
await hold('KeyW', 5000);
await page.screenshot({ path: `${out}/03-driving.png` });
await page.keyboard.down('KeyW');
await hold('KeyD', 1500);
await page.keyboard.up('KeyW');
await page.screenshot({ path: `${out}/04-turning.png` });
await page.keyboard.press('KeyC');
await page.waitForTimeout(1200);
await page.screenshot({ path: `${out}/05-cockpit.png` });
await page.keyboard.press('KeyC');
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/06-orbit.png` });
// Drag to look at the left (door) side, then the front.
const drag = async (dx) => { await page.mouse.move(640, 360); await page.mouse.down(); await page.mouse.move(640 + dx, 360, { steps: 10 }); await page.mouse.up(); await page.waitForTimeout(1200); };
await drag(-300);
await page.screenshot({ path: `${out}/07-left-side.png` });
await drag(-330);
await page.screenshot({ path: `${out}/08-front.png` });
await drag(-300);
await page.screenshot({ path: `${out}/09-right-side.png` });
// Aerial view: zoom the orbit camera out.
await page.mouse.move(640, 360);
for (let i = 0; i < 10; i++) { await page.mouse.wheel(0, 300); await page.waitForTimeout(60); }
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/10-aerial.png` });
await page.keyboard.press('KeyN');
await page.waitForTimeout(1500);
await page.screenshot({ path: `${out}/11-bigmap.png` });
await page.keyboard.press('KeyN');
const road = await page.textContent('#roadname');
console.log('road name shown:', road);
const debug = await page.textContent('#debug');
console.log(debug);
console.log(errors.length ? errors.slice(0, 20).join('\n') : 'no console errors');
await browser.close();
