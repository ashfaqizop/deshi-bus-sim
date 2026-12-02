// Renders apps/desktop/icon-src/icon.html to a 1024px PNG (then run: npx tauri icon).
import { chromium } from 'playwright-core';
import { existsSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
const exe = ['C:/Program Files/Google/Chrome/Application/chrome.exe', 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
const browser = await chromium.launch({ executablePath: exe, headless: true });
const page = await browser.newPage({ viewport: { width: 1024, height: 1024 } });
await page.goto(pathToFileURL(resolve('apps/desktop/icon-src/icon.html')).href);
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
await page.locator('svg').screenshot({ path: 'apps/desktop/icon-src/icon.png', omitBackground: true });
await browser.close();
console.log('ok');
