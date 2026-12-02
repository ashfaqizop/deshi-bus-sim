import * as THREE from 'three';
import { rng } from '../../render/Livery';
import { facadeTexture, hazardTexture } from '../textures';

// Procedural city materials, created once and shared by every tile.

function canvas(w: number, h: number, draw: (ctx: CanvasRenderingContext2D, r: () => number) => void, seed: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d')!, rng(seed));
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 8;
  return t;
}

function speckle(ctx: CanvasRenderingContext2D, r: () => number, w: number, h: number, n: number, base: number, spread: number, alpha = 0.5, size = 3) {
  for (let i = 0; i < n; i++) {
    const g = base + r() * spread;
    ctx.fillStyle = `rgba(${g},${g},${g + 2},${alpha})`;
    const s = 1 + r() * size;
    ctx.fillRect(r() * w, r() * h, s, s);
  }
}

/** Asphalt with lane markings. u: 0 = left edge … 1 = right edge; v repeats every 12 m. */
function markingTexture(lanes: number, oneway: boolean, major: boolean, seed: number) {
  return canvas(256, 512, (ctx, r) => {
    ctx.fillStyle = major ? '#4b4b4e' : '#55534f';
    ctx.fillRect(0, 0, 256, 512);
    speckle(ctx, r, 256, 512, 6000, 50, 50, 0.5);
    // Worn wheel tracks per lane.
    ctx.fillStyle = 'rgba(28,28,30,0.22)';
    for (let l = 0; l < lanes; l++) {
      const x0 = (l / lanes) * 256, lw = 256 / lanes;
      ctx.fillRect(x0 + lw * 0.18, 0, lw * 0.16, 512);
      ctx.fillRect(x0 + lw * 0.66, 0, lw * 0.16, 512);
    }
    // Oil / patch stains.
    for (let i = 0; i < 6; i++) {
      ctx.fillStyle = `rgba(20,20,22,${0.15 + r() * 0.25})`;
      ctx.beginPath();
      ctx.ellipse(r() * 256, r() * 512, 8 + r() * 30, 6 + r() * 20, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
    if (major) {
      ctx.fillStyle = 'rgba(236,236,226,0.85)';
      ctx.fillRect(5, 0, 5, 512);
      ctx.fillRect(246, 0, 5, 512);
      for (let l = 1; l < lanes; l++) {
        const x = (l / lanes) * 256 - 2;
        const centre = !oneway && l === lanes / 2;
        if (centre) { ctx.fillStyle = 'rgba(240,200,40,0.9)'; ctx.fillRect(x - 4, 0, 4, 512); ctx.fillRect(x + 4, 0, 4, 512); ctx.fillStyle = 'rgba(236,236,226,0.85)'; }
        else ctx.fillRect(x, 0, 4, 200);
      }
      // Wear: erase bits of paint.
      ctx.globalCompositeOperation = 'destination-out';
      for (let i = 0; i < 400; i++) { ctx.fillStyle = 'rgba(0,0,0,0.6)'; ctx.fillRect(r() * 256, r() * 512, 2 + r() * 4, 2 + r() * 4); }
      ctx.globalCompositeOperation = 'destination-over';
      ctx.fillStyle = '#4b4b4e';
      ctx.fillRect(0, 0, 256, 512);
      ctx.globalCompositeOperation = 'source-over';
    }
  }, seed);
}

function shopfrontTexture(seed: number) {
  const NAMES = [
    'মায়ের দোয়া স্টোর', 'বিসমিল্লাহ হোটেল', 'নিউ মডেল টেইলার্স', 'আল-মদিনা ফার্মেসী', 'মোবাইল সেন্টার', 'রহমান ট্রেডার্স',
    'ঢাকা সুইটস', 'বাবা-মায়ের দোয়া', 'চা-নাস্তা', 'হাজী বিরিয়ানী', 'ফটোকপি ও কম্পিউটার', 'নিউ স্টার হার্ডওয়্যার',
    'স্বপ্ন জেনারেল স্টোর', 'জনতা ব্যাংক', 'সোনালী ইলেকট্রনিক্স', 'ভাই ভাই হোটেল', 'নূর ক্লথ স্টোর', 'আদর্শ লাইব্রেরি',
  ];
  const COLORS = ['#c1121f', '#1d7a4a', '#1c4fa8', '#ff9f1c', '#6a2c91', '#0f766e', '#b45309', '#be185d'];
  return canvas(1024, 256, (ctx, r) => {
    ctx.fillStyle = '#7b7266';
    ctx.fillRect(0, 0, 1024, 256);
    for (let s = 0; s < 4; s++) {
      const x = s * 256;
      // Signboard.
      ctx.fillStyle = COLORS[Math.floor(r() * COLORS.length)];
      ctx.fillRect(x + 6, 8, 244, 70);
      ctx.fillStyle = '#fff';
      ctx.font = '700 30px "Baloo Da 2", "Noto Sans Bengali", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(NAMES[Math.floor(r() * NAMES.length)], x + 128, 45, 230);
      // Shop opening: half-open rolling shutter, goods inside.
      ctx.fillStyle = '#2b2722';
      ctx.fillRect(x + 14, 90, 228, 166);
      const shut = 20 + r() * 90;
      ctx.fillStyle = '#9aa0a6';
      ctx.fillRect(x + 14, 90, 228, shut);
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      for (let y = 92; y < 90 + shut; y += 6) ctx.fillRect(x + 14, y, 228, 2);
      for (let i = 0; i < 14; i++) {
        ctx.fillStyle = COLORS[Math.floor(r() * COLORS.length)] + 'aa';
        ctx.fillRect(x + 20 + r() * 200, 90 + shut + 10 + r() * (140 - shut), 10 + r() * 30, 8 + r() * 25);
      }
      ctx.fillStyle = '#5c544a';
      ctx.fillRect(x, 80, 6, 176);
    }
    ctx.fillStyle = 'rgba(40,30,20,0.25)';
    for (let i = 0; i < 40; i++) ctx.fillRect(r() * 1024, 200 + r() * 56, 4 + r() * 30, 2 + r() * 50);
  }, seed);
}

function tinTexture() {
  return canvas(256, 256, (ctx, r) => {
    for (let x = 0; x < 256; x += 8) {
      const g = 120 + (x % 16 ? 25 : 0);
      ctx.fillStyle = `rgb(${g + 20},${g},${g - 25})`;
      ctx.fillRect(x, 0, 8, 256);
    }
    for (let i = 0; i < 50; i++) {
      ctx.fillStyle = `rgba(${140 + r() * 40},${60 + r() * 30},20,${0.3 + r() * 0.4})`;
      ctx.beginPath();
      ctx.ellipse(r() * 256, r() * 256, 4 + r() * 20, 3 + r() * 14, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 41);
}

function pavingTexture(base: string, seed: number) {
  return canvas(256, 256, (ctx, r) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 256);
    speckle(ctx, r, 256, 256, 2500, 110, 60, 0.35, 2);
    ctx.strokeStyle = 'rgba(40,36,30,0.45)';
    ctx.lineWidth = 2;
    for (let y = 0; y <= 256; y += 32) {
      ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(256, y); ctx.stroke();
      for (let x = (y / 32) % 2 ? 0 : 32; x <= 256; x += 64) { ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + 32); ctx.stroke(); }
    }
    for (let i = 0; i < 30; i++) { ctx.fillStyle = 'rgba(30,25,20,0.2)'; ctx.fillRect(r() * 256, r() * 256, 6 + r() * 30, 4 + r() * 20); }
  }, seed);
}

function grassTexture(seed: number, base: string) {
  return canvas(256, 256, (ctx, r) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 256);
    for (let i = 0; i < 6000; i++) {
      ctx.fillStyle = `rgba(${40 + r() * 60},${90 + r() * 70},${30 + r() * 30},0.5)`;
      ctx.fillRect(r() * 256, r() * 256, 1 + r() * 2, 2 + r() * 4);
    }
    for (let i = 0; i < 25; i++) {
      ctx.fillStyle = `rgba(${120 + r() * 30},${100 + r() * 20},${60},0.35)`;
      ctx.beginPath();
      ctx.ellipse(r() * 256, r() * 256, 6 + r() * 26, 4 + r() * 16, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }, seed);
}

function dirtTexture() {
  return canvas(512, 512, (ctx, r) => {
    ctx.fillStyle = '#8c8270';
    ctx.fillRect(0, 0, 512, 512);
    for (let i = 0; i < 12000; i++) {
      ctx.fillStyle = `rgba(${100 + r() * 60},${90 + r() * 50},${70 + r() * 40},0.4)`;
      ctx.fillRect(r() * 512, r() * 512, 1 + r() * 3, 1 + r() * 3);
    }
    for (let i = 0; i < 50; i++) {
      ctx.fillStyle = `rgba(${70 + r() * 30},${75 + r() * 30},${50},0.25)`;
      ctx.beginPath();
      ctx.ellipse(r() * 512, r() * 512, 10 + r() * 40, 8 + r() * 30, r() * 3, 0, Math.PI * 2);
      ctx.fill();
    }
  }, 51);
}

function brickTexture() {
  // 256 px ≈ 12 m wide, 512 px ≈ 25.6 m tall → ~21 px/m. Bricks ~0.4 × 0.15 m.
  return canvas(256, 512, (ctx, r) => {
    ctx.fillStyle = '#7c4030';
    ctx.fillRect(0, 0, 256, 512);
    for (let y = 0; y < 512; y += 3) for (let x = (y / 3) % 2 ? -4 : 0; x < 256; x += 8) {
      ctx.fillStyle = `rgb(${125 + r() * 45},${58 + r() * 22},${38 + r() * 16})`;
      ctx.fillRect(x + 0.5, y + 0.5, 7, 2);
    }
    for (let y = 18; y < 512; y += 64) for (let x = 14; x < 256; x += 60) {
      ctx.fillStyle = '#e2dccb';
      ctx.fillRect(x - 3, y - 3, 40, 44);
      ctx.fillStyle = '#2a2f36';
      ctx.fillRect(x, y, 34, 38);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fillRect(x, y, 34, 6);
    }
  }, 61);
}

/** Weathered cast concrete with formwork joints and rain streaks. */
function concreteTexture(base: string, seed: number) {
  return canvas(256, 256, (ctx, r) => {
    ctx.fillStyle = base;
    ctx.fillRect(0, 0, 256, 256);
    speckle(ctx, r, 256, 256, 4000, 120, 50, 0.25, 2);
    ctx.strokeStyle = 'rgba(60,58,54,0.35)';
    ctx.lineWidth = 1.5;
    for (let x = 0; x <= 256; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 256); ctx.stroke(); }
    ctx.beginPath(); ctx.moveTo(0, 128); ctx.lineTo(256, 128); ctx.stroke();
    for (let i = 0; i < 40; i++) {
      const g = ctx.createLinearGradient(0, 0, 0, 256);
      g.addColorStop(0, 'rgba(40,38,34,0.25)');
      g.addColorStop(1, 'rgba(40,38,34,0)');
      ctx.fillStyle = g;
      ctx.fillRect(r() * 256, r() * 60, 2 + r() * 6, 80 + r() * 170);
    }
  }, seed);
}

/** Expressway deck edge (fascia): smooth precast panels, drip groove, rain/soot streaks below joints. 1 tex = 8 m × 2 m. */
function expresswayFasciaTexture() {
  return canvas(512, 128, (ctx, r) => {
    ctx.fillStyle = '#bdb9b0';
    ctx.fillRect(0, 0, 512, 128);
    speckle(ctx, r, 512, 128, 3000, 140, 50, 0.22, 2);
    // Panel joints every 4 m with dark seepage streaks running down from them.
    for (let x = 0; x <= 512; x += 256) {
      ctx.fillStyle = 'rgba(55,52,47,0.55)'; ctx.fillRect(x - 1, 0, 3, 128);
      const g = ctx.createLinearGradient(0, 0, 0, 128);
      g.addColorStop(0, 'rgba(45,42,38,0.35)'); g.addColorStop(1, 'rgba(45,42,38,0.05)');
      ctx.fillStyle = g; ctx.fillRect(x - 10 + r() * 8, 20, 14 + r() * 10, 108);
    }
    // Random soot / rain streaks from the top edge (Dhaka monsoon grime).
    for (let i = 0; i < 70; i++) {
      const g = ctx.createLinearGradient(0, 0, 0, 128);
      g.addColorStop(0, `rgba(40,38,34,${0.12 + r() * 0.25})`); g.addColorStop(1, 'rgba(40,38,34,0)');
      ctx.fillStyle = g; ctx.fillRect(r() * 512, 0, 1 + r() * 5, 30 + r() * 98);
    }
    // Drip groove + darker band near the bottom edge.
    ctx.fillStyle = 'rgba(60,58,54,0.6)'; ctx.fillRect(0, 108, 512, 3);
    ctx.fillStyle = 'rgba(70,66,60,0.35)'; ctx.fillRect(0, 111, 512, 17);
  }, 98);
}

/** New-Jersey barrier: lighter cast concrete, horizontal formwork lines, scuffed base. 1 tex = 6 m × 1.4 m. */
function barrierTexture() {
  return canvas(512, 128, (ctx, r) => {
    ctx.fillStyle = '#cfcbc2';
    ctx.fillRect(0, 0, 512, 128);
    speckle(ctx, r, 512, 128, 3500, 170, 45, 0.2, 2);
    ctx.fillStyle = 'rgba(70,66,60,0.25)';
    ctx.fillRect(0, 40, 512, 2); ctx.fillRect(0, 86, 512, 2);
    for (let x = 0; x < 512; x += 170) ctx.fillRect(x, 0, 2, 128); // 2 m cast segments
    // Tyre scuffs & road grime at the base.
    const g = ctx.createLinearGradient(0, 128, 0, 70);
    g.addColorStop(0, 'rgba(35,33,30,0.55)'); g.addColorStop(1, 'rgba(35,33,30,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 70, 512, 58);
    for (let i = 0; i < 25; i++) { ctx.fillStyle = `rgba(25,25,25,${0.15 + r() * 0.3})`; ctx.fillRect(r() * 512, 95 + r() * 25, 10 + r() * 50, 2 + r() * 3); }
    // Yellow/black reflective delineator strip on top every 2 m.
    for (let x = 30; x < 512; x += 170) { ctx.fillStyle = '#f2c200'; ctx.fillRect(x, 4, 18, 8); }
  }, 99);
}

/** MRT-6 parapet / fascia: light concrete panels with a dark band. */
function fasciaTexture() {
  return canvas(512, 128, (ctx, r) => {
    ctx.fillStyle = '#c8c6c0';
    ctx.fillRect(0, 0, 512, 128);
    speckle(ctx, r, 512, 128, 2500, 150, 50, 0.2, 2);
    ctx.fillStyle = '#4b5563';
    ctx.fillRect(0, 96, 512, 14);
    ctx.fillStyle = 'rgba(70,68,62,0.5)';
    for (let x = 0; x < 512; x += 128) ctx.fillRect(x, 0, 2, 128);
    for (let i = 0; i < 20; i++) { ctx.fillStyle = 'rgba(50,48,44,0.15)'; ctx.fillRect(r() * 512, 110, 3 + r() * 8, 18); }
  }, 91);
}

/** Metro station cladding: white panels with continuous glass bands. */
function stationTexture() {
  return canvas(512, 512, (ctx, r) => {
    ctx.fillStyle = '#e9e7e1';
    ctx.fillRect(0, 0, 512, 512);
    speckle(ctx, r, 512, 512, 2000, 200, 40, 0.15, 2);
    for (const [y0, h] of [[60, 110], [300, 130]] as const) {
      const g = ctx.createLinearGradient(0, y0, 0, y0 + h);
      g.addColorStop(0, '#5f7f95');
      g.addColorStop(1, '#2c3e4c');
      ctx.fillStyle = g;
      ctx.fillRect(0, y0, 512, h);
      ctx.fillStyle = 'rgba(255,255,255,0.18)';
      for (let x = 0; x < 512; x += 64) ctx.fillRect(x, y0, 4, h);
      ctx.fillRect(0, y0 + 6, 512, 3);
    }
    ctx.fillStyle = '#1f7a4a';
    ctx.fillRect(0, 230, 512, 22);
    ctx.fillStyle = '#c8102e';
    ctx.fillRect(0, 252, 512, 8);
  }, 92);
}

/** Ballastless track bed: concrete plinths with sleepers. */
function trackTexture() {
  return canvas(128, 256, (ctx, r) => {
    ctx.fillStyle = '#77736b';
    ctx.fillRect(0, 0, 128, 256);
    speckle(ctx, r, 128, 256, 1200, 90, 50, 0.3, 2);
    for (let y = 0; y < 256; y += 16) { ctx.fillStyle = '#a19c92'; ctx.fillRect(14, y, 100, 7); }
    ctx.fillStyle = '#3b3b3d';
    ctx.fillRect(30, 0, 6, 256);
    ctx.fillRect(92, 0, 6, 256);
    ctx.fillStyle = '#b9bcc0';
    ctx.fillRect(31, 0, 3, 256);
    ctx.fillRect(93, 0, 3, 256);
  }, 93);
}

const SURFACE_COLOURS: Record<string, string> = {
  park: '#5f8a3c', grass: '#6c8f45', water: '#3c6e78', wood: '#3f6a2e', scrub: '#6b7a3e', sand: '#bda77d', pitch: '#4f8d3f',
  playground: '#a48b62', parking: '#5a5856', plaza: '#a39c8e', residential: '#8c8270', commercial: '#8a8478', industrial: '#7d786e',
  institutional: '#8f8a76', cemetery: '#6f8150', construction: '#9c8461', railway: '#6f665a', farmland: '#8a9a4a', other: '#8c8270',
};

export class CityMaterials {
  private roadCache = new Map<string, THREE.MeshStandardMaterial>();
  readonly junction: THREE.MeshStandardMaterial;
  readonly sidewalk: THREE.MeshStandardMaterial;
  readonly median: THREE.MeshStandardMaterial;
  readonly kerb: THREE.MeshStandardMaterial;
  readonly footway: THREE.MeshStandardMaterial;
  readonly deck: THREE.MeshStandardMaterial;
  readonly pillar: THREE.MeshStandardMaterial;
  readonly barrier: THREE.MeshStandardMaterial;
  readonly deckFascia: THREE.MeshStandardMaterial;
  readonly soffit: THREE.MeshStandardMaterial;
  readonly joint: THREE.MeshStandardMaterial;
  readonly ground: THREE.MeshStandardMaterial;
  readonly roof: THREE.MeshStandardMaterial;
  readonly tin: THREE.MeshStandardMaterial;
  readonly facades: THREE.MeshStandardMaterial[];
  readonly shopfronts: THREE.MeshStandardMaterial[];
  readonly special: Record<'religious' | 'education' | 'government' | 'hospital' | 'industrial', THREE.MeshStandardMaterial>;
  readonly areas = new Map<string, THREE.MeshStandardMaterial>();
  readonly rail: THREE.MeshStandardMaterial;
  readonly wall: THREE.MeshStandardMaterial;
  readonly fence: THREE.MeshStandardMaterial;
  readonly hedge: THREE.MeshStandardMaterial;
  readonly water: THREE.MeshStandardMaterial;
  readonly wire: THREE.LineBasicMaterial;
  readonly props: THREE.MeshStandardMaterial;
  readonly hazard: THREE.MeshStandardMaterial;
  readonly concrete: THREE.MeshStandardMaterial;
  readonly concreteDark: THREE.MeshStandardMaterial;
  readonly fascia: THREE.MeshStandardMaterial;
  readonly station: THREE.MeshStandardMaterial;
  readonly track: THREE.MeshStandardMaterial;

  constructor() {
    const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ roughness: 0.9, ...p });
    const plainAsphalt = markingTexture(1, false, false, 3);
    this.junction = std({ map: plainAsphalt, color: '#e8e8e8' });
    const pave = pavingTexture('#9b948a', 71);
    this.sidewalk = std({ map: pave });
    this.median = std({ map: pavingTexture('#a5a092', 72), color: '#d8e6c8' });
    this.kerb = std({ color: '#c9c4b8', side: THREE.DoubleSide });
    this.footway = std({ map: pavingTexture('#a3826a', 73) });
    this.deck = std({ map: concreteTexture('#a39f97', 96), side: THREE.DoubleSide });
    this.pillar = std({ map: concreteTexture('#a8a39a', 97) });
    this.barrier = std({ map: barrierTexture(), side: THREE.DoubleSide, roughness: 0.85 });
    this.deckFascia = std({ map: expresswayFasciaTexture(), side: THREE.DoubleSide });
    this.soffit = std({ map: concreteTexture('#85817a', 100), side: THREE.DoubleSide, roughness: 0.95 });
    this.joint = std({ color: '#2c2d2f', metalness: 0.6, roughness: 0.45 });
    for (const m of [this.deck, this.pillar, this.barrier, this.deckFascia, this.soffit]) m.map!.wrapS = m.map!.wrapT = THREE.RepeatWrapping;
    const dirt = dirtTexture();
    this.ground = std({ map: dirt });
    this.roof = std({ color: '#8d877c' });
    this.tin = std({ map: tinTexture(), metalness: 0.35, roughness: 0.6 });
    const palette = ['#d9c7a3', '#c9b8a6', '#e3d5b8', '#b9a48a', '#d4c4c4', '#a7b5a0', '#e8dcc2', '#c2a98c', '#d8b4a0', '#b8c4cc'];
    this.facades = palette.map((c, i) => std({ map: facadeTexture(c, 300 + i) }));
    this.shopfronts = [0, 1, 2, 3].map((i) => std({ map: shopfrontTexture(500 + i) }));
    this.special = {
      religious: std({ map: facadeTexture('#f1ede2', 401) }),
      education: std({ map: brickTexture() }),
      government: std({ map: facadeTexture('#e6dcc0', 402) }),
      hospital: std({ map: facadeTexture('#eef1f2', 403) }),
      industrial: std({ map: facadeTexture('#9a9890', 404) }),
    };
    const grass = grassTexture(81, '#5d7f3a');
    for (const [k, c] of Object.entries(SURFACE_COLOURS)) {
      const map = k === 'park' || k === 'grass' || k === 'pitch' || k === 'wood' || k === 'scrub' || k === 'cemetery' || k === 'farmland' ? grass
        : k === 'plaza' ? pave : k === 'parking' ? plainAsphalt : dirt;
      this.areas.set(k, std({ map, color: new THREE.Color(c).lerp(new THREE.Color('#ffffff'), 0.45) }));
    }
    this.water = new THREE.MeshStandardMaterial({ color: '#2f5f6a', roughness: 0.08, metalness: 0.1 });
    this.areas.set('water', this.water);
    this.rail = std({ color: '#6a5f52' });
    this.wall = std({ color: '#b9b2a2', side: THREE.DoubleSide });
    this.fence = std({ color: '#5a5f63', metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide });
    this.hedge = std({ color: '#3f6a2e', side: THREE.DoubleSide });
    this.wire = new THREE.LineBasicMaterial({ color: '#151515' });
    this.props = std({ vertexColors: true, roughness: 0.7 });
    const hz = hazardTexture();
    hz.repeat.set(3, 1);
    this.hazard = std({ map: hz, roughness: 0.7 });
    this.concrete = std({ map: concreteTexture('#a7a49c', 94), side: THREE.DoubleSide });
    this.concreteDark = std({ map: concreteTexture('#8c8982', 95), side: THREE.DoubleSide });
    this.fascia = std({ map: fasciaTexture(), side: THREE.DoubleSide, roughness: 0.7 });
    this.station = std({ map: stationTexture(), roughness: 0.5, metalness: 0.1, side: THREE.DoubleSide });
    this.track = std({ map: trackTexture(), roughness: 0.8 });
  }

  road(lanes: number, oneway: boolean, major: boolean): THREE.MeshStandardMaterial {
    const key = `${lanes}|${oneway}|${major}`;
    let m = this.roadCache.get(key);
    if (!m) {
      m = new THREE.MeshStandardMaterial({ map: markingTexture(Math.max(1, Math.min(lanes, 8)), oneway, major, 10 + lanes * 2 + (oneway ? 1 : 0)), roughness: 0.88 });
      this.roadCache.set(key, m);
    }
    return m;
  }
}
