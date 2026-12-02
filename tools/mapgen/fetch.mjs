// Downloads EVERYTHING OpenStreetMap has in the region box: all nodes, ways and relations, plus every member
// way/node needed for complete geometry. Polite to the free Overpass servers:
//   • one request at a time, waits for a free server slot (checks /api/status) before asking
//   • long back-off between retries (1 → 2 → 4 → 8 min), rotates between servers
//   • live progress: bytes received, speed, elapsed; warns when a download stalls and restarts it
//   • every finished cell is cached in map-src/raw/cells/ → re-running resumes, never re-downloads
//   • everything is logged with timestamps to the console AND map-src/raw/fetch.log
// Usage:  node tools/mapgen/fetch.mjs          (GRID=4 by default → 16 cells of ~1.1 km)
import { appendFileSync, existsSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';

const BBOX = { south: 23.724, west: 90.382, north: 23.763, east: 90.426 };
const REGION = process.env.REGION ?? 'dhaka-core';
const GRID = Number(process.env.GRID ?? 4);
const RAW = 'map-src/raw';
const CELLS = `${RAW}/cells-${REGION}-g${GRID}`;
const OUT = `${RAW}/${REGION}.osm.json`;
const LOG = `${RAW}/fetch.log`;
const SERVERS = [
  'https://overpass-api.de/api',
  'https://overpass.private.coffee/api',
  'https://maps.mail.ru/osm/tools/overpass/api',
];
const FIRST_BYTE_TIMEOUT = 420_000; // server may compute for minutes before sending anything
const STALL_TIMEOUT = 90_000; // no new bytes for this long after data started → stalled
const MAX_ATTEMPTS = 10;

mkdirSync(CELLS, { recursive: true });
const t0 = Date.now();
const stamp = () => new Date().toISOString().slice(11, 19);
const log = (msg) => {
  const line = `[${stamp()}] ${msg}`;
  console.log(line);
  appendFileSync(LOG, line + '\n');
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const mb = (n) => (n / 1048576).toFixed(2) + ' MB';
const fmtTime = (ms) => `${Math.floor(ms / 60000)}m${String(Math.floor((ms % 60000) / 1000)).padStart(2, '0')}s`;
const host = (s) => new URL(s).host;

const query = (s, w, n, e) => `[out:json][timeout:600][maxsize:1073741824];
(nwr(${s},${w},${n},${e}););
out body;
>;
out skel qt;`;

/** Waits until the server reports a free query slot (Overpass rate limiting), max ~10 min. */
async function waitForSlot(server) {
  for (let i = 0; i < 20; i++) {
    try {
      const txt = await (await fetch(`${server}/status`, { signal: AbortSignal.timeout(20_000) })).text();
      if (/slots? available now/i.test(txt) || !/Slot available after/i.test(txt)) return true;
      const m = /in (\d+) seconds/.exec(txt);
      const wait = Math.min(120, Math.max(5, m ? Number(m[1]) + 2 : 30));
      log(`    ${host(server)}: no free slot, waiting ${wait}s`);
      await sleep(wait * 1000);
    } catch (e) {
      log(`    ${host(server)}: status check failed (${e.message}) — trying anyway`);
      return true;
    }
  }
  return false;
}

/** Strip HTML and return the first meaningful error line. */
function errorText(body) {
  const txt = body.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  const m = /(runtime error[^.]*\.|rate_limited[^.]*|Dispatcher_Client[^.]*|timed out[^.]*|at capacity[^.]*|Gateway Timeout|Too Many Requests)/i.exec(txt);
  return (m ? m[0] : txt).slice(0, 160);
}

async function download(server, q, label) {
  const ctrl = new AbortController();
  let received = 0, lastByte = Date.now(), started = Date.now(), firstByte = false, stalled = '';
  const watchdog = setInterval(() => {
    const now = Date.now();
    if (!firstByte && now - started > FIRST_BYTE_TIMEOUT) { stalled = `no response after ${fmtTime(now - started)}`; ctrl.abort(); }
    else if (firstByte && now - lastByte > STALL_TIMEOUT) { stalled = `stalled: no data for ${fmtTime(now - lastByte)} at ${mb(received)}`; ctrl.abort(); }
    else if (!firstByte) process.stdout.write(`\r    ${label}: server is preparing data… ${fmtTime(now - started)}   `);
    else process.stdout.write(`\r    ${label}: ${mb(received)} received, ${(received / 1024 / ((now - started) / 1000)).toFixed(0)} KB/s, ${fmtTime(now - started)}   `);
  }, 2000);
  try {
    const res = await fetch(`${server}/interpreter`, {
      method: 'POST',
      headers: { 'User-Agent': 'deshi-bus-sim-mapgen/0.2 (one-off map extract)', 'Content-Type': 'application/x-www-form-urlencoded' },
      body: 'data=' + encodeURIComponent(q),
      signal: ctrl.signal,
    });
    const chunks = [];
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      firstByte = true;
      received += value.length;
      lastByte = Date.now();
      chunks.push(value);
    }
    process.stdout.write('\n');
    const text = Buffer.concat(chunks).toString('utf8');
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${errorText(text)}`);
    if (!text.trimStart().startsWith('{')) throw new Error(`not JSON: ${errorText(text)}`);
    const json = JSON.parse(text);
    if (json.remark && /error|timed out|runtime|out of memory/i.test(json.remark)) throw new Error(`server remark: ${json.remark.slice(0, 160)}`);
    return { json, bytes: received, ms: Date.now() - started };
  } catch (e) {
    process.stdout.write('\n');
    throw new Error(stalled || e.message);
  } finally {
    clearInterval(watchdog);
  }
}

// ---------------------------------------------------------------------------------------------
log(`=== Overpass download: ${REGION}, bbox ${BBOX.south},${BBOX.west} → ${BBOX.north},${BBOX.east}, ${GRID}×${GRID} cells ===`);
const dLat = (BBOX.north - BBOX.south) / GRID, dLon = (BBOX.east - BBOX.west) / GRID;
const cells = [];
for (let i = 0; i < GRID; i++) for (let j = 0; j < GRID; j++) cells.push({ i, j, s: BBOX.south + i * dLat, w: BBOX.west + j * dLon });
const done = new Set(readdirSync(CELLS).filter((f) => f.endsWith('.json')).map((f) => f.replace('.json', '')));
if (done.size) log(`resuming: ${done.size}/${cells.length} cells already downloaded`);

let serverIdx = 0;
for (const [k, c] of cells.entries()) {
  const id = `${c.i}_${c.j}`;
  const label = `cell ${k + 1}/${cells.length} (${id})`;
  if (done.has(id)) continue;
  const q = query(c.s.toFixed(6), c.w.toFixed(6), (c.s + dLat).toFixed(6), (c.w + dLon).toFixed(6));
  let ok = false;
  for (let attempt = 1; attempt <= MAX_ATTEMPTS && !ok; attempt++) {
    const server = SERVERS[serverIdx % SERVERS.length];
    log(`${label}: attempt ${attempt}/${MAX_ATTEMPTS} on ${host(server)}`);
    await waitForSlot(server);
    try {
      const { json, bytes, ms } = await download(server, q, label);
      writeFileSync(`${CELLS}/${id}.json`, JSON.stringify(json));
      log(`${label}: ✓ ${json.elements.length.toLocaleString()} elements, ${mb(bytes)} in ${fmtTime(ms)}`);
      ok = true;
    } catch (e) {
      const backoff = Math.min(8, 2 ** (attempt - 1)) * 60;
      log(`${label}: ✗ FAILED on ${host(server)} — ${e.message}`);
      serverIdx++;
      if (attempt < MAX_ATTEMPTS) { log(`${label}: waiting ${backoff / 60} min before retrying on ${host(SERVERS[serverIdx % SERVERS.length])}`); await sleep(backoff * 1000); }
    }
  }
  if (!ok) { log(`${label}: giving up for now — run the script again later, finished cells are kept.`); process.exit(1); }
  await sleep(10_000); // be gentle between requests
}

// Merge + de-duplicate all cells.
log('merging cells…');
const merged = new Map();
let meta = null;
for (const c of cells) {
  const json = JSON.parse(readFileSync(`${CELLS}/${c.i}_${c.j}.json`, 'utf8'));
  meta ??= { version: json.version, generator: json.generator, osm3s: json.osm3s };
  for (const el of json.elements) {
    const key = el.type[0] + el.id;
    const prev = merged.get(key);
    // "out skel" copies carry no tags — keep the richest version of every element.
    if (!prev || (!prev.tags && el.tags) || (el.members && !prev.members) || (el.nodes && !prev.nodes)) merged.set(key, el);
  }
}
writeFileSync(OUT, JSON.stringify({ ...meta, bbox: BBOX, elements: [...merged.values()] }));
const counts = {};
for (const el of merged.values()) counts[el.type] = (counts[el.type] ?? 0) + 1;
log(`✓ saved ${OUT}: ${Object.entries(counts).map(([k, v]) => `${v.toLocaleString()} ${k}s`).join(', ')} — total ${fmtTime(Date.now() - t0)}`);
if (existsSync(OUT)) process.exit(0);
