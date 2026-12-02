// Downloads the complete OpenStreetMap extract for Bangladesh from Geofabrik (one file, updated daily).
// Every region of the game (Dhaka first, the whole country later) is cut from this one file, so the busy
// public Overpass servers are not needed.
//   • live progress: MB, %, speed, ETA (also logged every 10 % to map-src/raw/download.log)
//   • resumes an interrupted download (HTTP Range on a .part file)
//   • detects stalls (no data for 60 s) and reconnects, with back-off; clear error messages
//   • skips the download when the local copy is already the latest (Last-Modified check)
// Usage: node tools/mapgen/download-pbf.mjs
import { appendFileSync, createWriteStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';

const URL_ = process.env.PBF_URL ?? 'https://download.geofabrik.de/asia/bangladesh/bangladesh-latest.osm.pbf';
const DIR = 'map-src/raw';
const OUT = `${DIR}/bangladesh-latest.osm.pbf`;
const PART = OUT + '.part';
const META = OUT + '.meta.json';
const LOG = `${DIR}/download.log`;
const STALL_MS = 60_000;
const MAX_TRIES = 12;

mkdirSync(DIR, { recursive: true });
const stamp = () => new Date().toISOString().slice(11, 19);
const log = (m) => { const l = `[${stamp()}] ${m}`; console.log(l); appendFileSync(LOG, l + '\n'); };
const mb = (n) => (n / 1048576).toFixed(1) + ' MB';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const fmt = (s) => (s === Infinity || isNaN(s) ? '--' : `${Math.floor(s / 60)}m${String(Math.floor(s % 60)).padStart(2, '0')}s`);

const head = await fetch(URL_, { method: 'HEAD', redirect: 'follow' });
if (!head.ok) { log(`✗ cannot reach ${URL_}: HTTP ${head.status}`); process.exit(1); }
const total = Number(head.headers.get('content-length'));
const modified = head.headers.get('last-modified') ?? '';
log(`=== Geofabrik Bangladesh extract: ${mb(total)}, updated ${modified} ===`);

if (existsSync(OUT) && existsSync(META)) {
  const meta = JSON.parse(readFileSync(META, 'utf8'));
  if (meta.modified === modified && statSync(OUT).size === total) { log('✓ already up to date — nothing to download'); process.exit(0); }
}
// A partial file from a different version cannot be resumed.
if (existsSync(PART) && existsSync(META)) {
  const meta = JSON.parse(readFileSync(META, 'utf8'));
  if (meta.modified !== modified) { log('remote file changed since the partial download — starting over'); writeFileSync(PART, ''); }
}
writeFileSync(META, JSON.stringify({ url: URL_, modified, total, complete: false }));

let tries = 0;
for (;;) {
  const have = existsSync(PART) ? statSync(PART).size : 0;
  if (have >= total) break;
  tries++;
  if (tries > MAX_TRIES) { log('✗ giving up after repeated failures — run again later; the partial file is kept and will resume.'); process.exit(1); }
  log(have ? `resuming at ${mb(have)} (${((have / total) * 100).toFixed(1)} %), attempt ${tries}` : `starting download, attempt ${tries}`);
  const ctrl = new AbortController();
  let got = have, last = Date.now(), lastLoggedPct = Math.floor((have / total) * 10);
  const started = Date.now(), startBytes = have;
  let stalled = false;
  const tick = setInterval(() => {
    const now = Date.now();
    if (now - last > STALL_MS) { stalled = true; ctrl.abort(); return; }
    const speed = (got - startBytes) / ((now - started) / 1000);
    process.stdout.write(`\r  ${mb(got)} / ${mb(total)}  ${((got / total) * 100).toFixed(1)} %  ${(speed / 1024).toFixed(0)} KB/s  ETA ${fmt((total - got) / speed)}   `);
  }, 1000);
  try {
    const res = await fetch(URL_, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: ctrl.signal, redirect: 'follow' });
    if (have && res.status !== 206) { log(`server ignored resume (HTTP ${res.status}) — restarting from zero`); writeFileSync(PART, ''); clearInterval(tick); continue; }
    if (!res.ok) throw new Error(`HTTP ${res.status} ${res.statusText}`);
    const out = createWriteStream(PART, { flags: 'a' });
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      if (!out.write(value)) await new Promise((r) => out.once('drain', r));
      got += value.length;
      last = Date.now();
      const pct = Math.floor((got / total) * 10);
      if (pct > lastLoggedPct) { lastLoggedPct = pct; appendFileSync(LOG, `[${stamp()}]   ${pct * 10} % (${mb(got)})\n`); }
    }
    await new Promise((r) => out.end(r));
  } catch (e) {
    process.stdout.write('\n');
    const why = stalled ? `stalled — no data for ${STALL_MS / 1000}s` : e.message;
    const wait = Math.min(300, 15 * 2 ** (tries - 1));
    log(`✗ interrupted at ${mb(got)}: ${why}. Retrying in ${wait}s`);
    clearInterval(tick);
    await sleep(wait * 1000);
    continue;
  }
  clearInterval(tick);
  process.stdout.write('\n');
}
renameSync(PART, OUT);
writeFileSync(META, JSON.stringify({ url: URL_, modified, total, complete: true }));
log(`✓ saved ${OUT} (${mb(statSync(OUT).size)})`);
