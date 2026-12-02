// Cuts one region out of the Bangladesh OSM extract (.osm.pbf) into map-src/raw/<region>.osm.json
// (same JSON shape as Overpass output). Keeps EVERYTHING inside the box: all tagged and untagged
// nodes, every way touching the box (with its complete node list, even outside the box) and every
// relation with a member in the box (multipolygon members completed so areas/buildings are closed).
// Usage: REGION=dhaka-core node tools/mapgen/extract.mjs
import { createReadStream, readFileSync, statSync, writeFileSync, appendFileSync } from 'node:fs';
import parseOSM from 'osm-pbf-parser';

const REGION = process.env.REGION ?? 'dhaka-core';
const regions = JSON.parse(readFileSync(new URL('./regions.json', import.meta.url), 'utf8'));
const reg = regions[REGION];
if (!reg) { console.error(`unknown region ${REGION}`); process.exit(1); }
const { south, west, north, east } = reg.bbox;
const PBF = 'map-src/raw/bangladesh-latest.osm.pbf';
const OUT = `map-src/raw/${REGION}.osm.json`;
const LOG = 'map-src/raw/extract.log';
const size = statSync(PBF).size;
const stamp = () => new Date().toISOString().slice(11, 19);
const log = (m) => { const l = `[${stamp()}] ${m}`; console.log(l); appendFileSync(LOG, l + '\n'); };
const t0 = Date.now();

/** Stream the whole file once, calling fn for each element; prints progress. */
function pass(name, fn) {
  return new Promise((resolve, reject) => {
    const input = createReadStream(PBF, { highWaterMark: 1 << 20 });
    let read = 0, lastPct = -1;
    input.on('data', (c) => {
      read += c.length;
      const pct = Math.floor((read / size) * 100);
      if (pct !== lastPct) { lastPct = pct; process.stdout.write(`\r  ${name}: ${pct} %   `); }
    });
    const osm = parseOSM();
    osm.on('data', (items) => { for (const it of items) fn(it); });
    osm.on('end', () => { process.stdout.write('\n'); resolve(); });
    osm.on('error', reject);
    input.on('error', reject);
    input.pipe(osm);
  });
}

const inBox = (lat, lon) => lat >= south && lat <= north && lon >= west && lon <= east;
const nodes = new Map(); // id → element
const ways = new Map();
const relations = new Map();
const neededNodes = new Set();
const neededWays = new Set();

log(`=== extract ${REGION}: ${south},${west} → ${north},${east} from ${PBF} (${(size / 1048576).toFixed(0)} MB) ===`);
const nodeEl = (it) => { const e = { type: 'node', id: Number(it.id), lat: it.lat, lon: it.lon }; if (it.tags && Object.keys(it.tags).length) e.tags = it.tags; return e; };

// Pass 1: nodes in the box, ways touching them, relations touching either.
await pass('pass 1/3 (box)', (it) => {
  if (it.type === 'node') {
    if (inBox(it.lat, it.lon)) nodes.set(Number(it.id), nodeEl(it));
  } else if (it.type === 'way') {
    const refs = it.refs.map(Number);
    if (refs.some((r) => nodes.has(r))) {
      const e = { type: 'way', id: Number(it.id), nodes: refs };
      if (it.tags && Object.keys(it.tags).length) e.tags = it.tags;
      ways.set(e.id, e);
      for (const r of refs) if (!nodes.has(r)) neededNodes.add(r);
    }
  } else if (it.type === 'relation') {
    const members = it.members.map((m) => ({ type: m.type, ref: Number(m.id), role: m.role ?? '' }));
    const touches = members.some((m) => (m.type === 'node' && nodes.has(m.ref)) || (m.type === 'way' && ways.has(m.ref)));
    if (touches) {
      const e = { type: 'relation', id: Number(it.id), members };
      if (it.tags && Object.keys(it.tags).length) e.tags = it.tags;
      relations.set(e.id, e);
      // Areas need every member way to close their rings.
      const t = it.tags ?? {};
      if (t.type === 'multipolygon' || t.type === 'building' || t.type === 'boundary' && t.boundary !== 'administrative') {
        for (const m of members) if (m.type === 'way' && !ways.has(m.ref)) neededWays.add(m.ref);
      }
    }
  }
});
log(`pass 1: ${nodes.size.toLocaleString()} nodes in box, ${ways.size.toLocaleString()} ways, ${relations.size.toLocaleString()} relations; completing ${neededWays.size} member ways`);

// Pass 2: missing member ways of area relations.
if (neededWays.size) {
  await pass('pass 2/3 (member ways)', (it) => {
    if (it.type !== 'way') return;
    const id = Number(it.id);
    if (!neededWays.has(id)) return;
    const refs = it.refs.map(Number);
    const e = { type: 'way', id, nodes: refs };
    if (it.tags && Object.keys(it.tags).length) e.tags = it.tags;
    ways.set(id, e);
    for (const r of refs) if (!nodes.has(r)) neededNodes.add(r);
  });
}
log(`pass 2: ${ways.size.toLocaleString()} ways total; fetching ${neededNodes.size.toLocaleString()} nodes outside the box`);

// Pass 3: coordinates of nodes outside the box that complete ways.
await pass('pass 3/3 (outside nodes)', (it) => {
  if (it.type === 'node' && neededNodes.has(Number(it.id))) nodes.set(Number(it.id), nodeEl(it));
});

const replication = (() => { try { return statSync(PBF).mtime.toISOString(); } catch { return ''; } })();
const elements = [...nodes.values(), ...ways.values(), ...relations.values()];
writeFileSync(OUT, JSON.stringify({
  version: 0.6,
  generator: 'deshi-bus-sim extract.mjs from Geofabrik bangladesh-latest.osm.pbf',
  osm3s: { timestamp_osm_base: replication, copyright: 'The data included in this document is from www.openstreetmap.org. The data is made available under ODbL.' },
  bbox: reg.bbox,
  elements,
}));
log(`✓ ${OUT}: ${nodes.size.toLocaleString()} nodes, ${ways.size.toLocaleString()} ways, ${relations.size.toLocaleString()} relations (${((Date.now() - t0) / 1000).toFixed(0)} s)`);
