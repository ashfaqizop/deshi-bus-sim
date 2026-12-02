// OSM tags → game feature classes, widths, heights. Tuned for Dhaka.
import type { AreaKind, BuildingKind, LineKind, PointKind, RoadKind } from '../../../packages/map/src/types.ts';
import { hash01, type Tags } from './osm.ts';

const ROAD_KINDS: Record<string, RoadKind> = {
  motorway: 'motorway', motorway_link: 'motorway', trunk: 'trunk', trunk_link: 'trunk',
  primary: 'primary', primary_link: 'primary', secondary: 'secondary', secondary_link: 'secondary',
  tertiary: 'tertiary', tertiary_link: 'tertiary', unclassified: 'unclassified', residential: 'residential',
  living_street: 'living_street', service: 'service', track: 'track', pedestrian: 'pedestrian',
  footway: 'footway', path: 'path', cycleway: 'cycleway', steps: 'steps', bridleway: 'path', corridor: 'footway',
  road: 'unclassified', busway: 'service', bus_guideway: 'service', construction: 'other', proposed: 'other',
  raceway: 'other', escape: 'service', platform: 'footway', elevator: 'other', via_ferrata: 'path',
};

export function roadKind(t: Tags): RoadKind | null {
  const h = t.highway;
  if (!h) return null;
  if (t.area === 'yes' && (h === 'pedestrian' || h === 'footway' || h === 'service')) return null; // area, not a line
  if (h === 'construction') return ROAD_KINDS[t.construction ?? ''] ?? 'other';
  return ROAD_KINDS[h] ?? 'other';
}

export const isLink = (t: Tags) => /_link$/.test(t.highway ?? '');

/** Roads that cars/buses use (the rest are pedestrian). */
export const MOTOR = new Set<RoadKind>(['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'other']);
const RANK: RoadKind[] = ['motorway', 'trunk', 'primary', 'secondary', 'tertiary', 'unclassified', 'residential', 'living_street', 'service', 'track', 'pedestrian', 'other', 'footway', 'cycleway', 'path', 'steps'];
export const roadRank = (k: RoadKind) => RANK.indexOf(k);

export function parseNum(v: string | undefined): number | undefined {
  if (!v) return undefined;
  const m = /-?\d+(\.\d+)?/.exec(v.replace(',', '.'));
  if (!m) return undefined;
  let n = parseFloat(m[0]);
  if (/ft|'/.test(v)) n *= 0.3048;
  return Number.isFinite(n) ? n : undefined;
}

export function onewayOf(t: Tags): -1 | 0 | 1 {
  const o = t.oneway;
  if (o === '-1' || o === 'reverse') return -1;
  if (o === 'yes' || o === 'true' || o === '1') return 1;
  if (o === 'no') return 0;
  if (t.junction === 'roundabout' || t.junction === 'circular' || t.highway === 'motorway') return 1;
  return 0;
}

const LANE_W = 3.25;

/** Carriageway lanes and width (m). */
export function laneWidth(kind: RoadKind, t: Tags, oneway: boolean): { lanes: number; width: number } {
  const tagLanes = parseNum(t.lanes);
  const tagWidth = parseNum(t.width) ?? parseNum(t['est_width']);
  let lanes: number;
  switch (kind) {
    case 'motorway': lanes = 2; break;
    case 'trunk': lanes = oneway ? 3 : 4; break;
    case 'primary': lanes = oneway ? 3 : 4; break;
    case 'secondary': lanes = oneway ? 2 : 2; break;
    case 'tertiary': lanes = 2; break;
    case 'unclassified': case 'residential': lanes = 2; break;
    default: lanes = 1;
  }
  if (tagLanes && tagLanes > 0 && tagLanes < 12) lanes = Math.round(tagLanes);
  let width: number;
  switch (kind) {
    case 'residential': case 'unclassified': width = lanes <= 2 ? 6 : lanes * LANE_W; break;
    case 'living_street': width = 4.5; break;
    case 'service': width = 4.5; break;
    case 'track': width = 3.5; break;
    case 'pedestrian': width = 5; break;
    case 'footway': width = 2.2; break;
    case 'cycleway': width = 2; break;
    case 'path': width = 1.6; break;
    case 'steps': width = 2.2; break;
    case 'other': width = 5; break;
    default: width = lanes * LANE_W + 0.6;
  }
  if (tagWidth && tagWidth > 1 && tagWidth < 60) width = tagWidth;
  return { lanes, width };
}

/** Raised footpath widths on the left/right of the direction of travel (Bangladesh drives on the left). */
export function sidewalks(kind: RoadKind, t: Tags, oneway: boolean, elevated: boolean): { walkL: number; walkR: number } {
  if (elevated) return { walkL: 0.5, walkR: 0.5 }; // parapet ledge
  let w = 0;
  if (kind === 'trunk' || kind === 'primary') w = 2.8;
  else if (kind === 'secondary') w = 2.2;
  else if (kind === 'tertiary') w = 1.6;
  let L = w, R = w;
  // Dual carriageway: kerbside on the left, narrow raised median on the right.
  if (oneway && w > 0) R = 1.2;
  const s = t.sidewalk ?? t['sidewalk:both'];
  if (s === 'no' || s === 'none' || s === 'separate') { L = 0; R = oneway && w > 0 ? 1.2 : 0; }
  else if (s === 'left') { L = Math.max(L, 1.8); R = oneway ? R : 0; }
  else if (s === 'right') { R = Math.max(R, 1.8); L = 0; }
  else if (s === 'both' || s === 'yes') { L = Math.max(L, 1.8); R = Math.max(R, 1.8); }
  if (t['sidewalk:left'] === 'no') L = 0;
  if (t['sidewalk:right'] === 'no') R = 0;
  return { walkL: L, walkR: R };
}

export function buildingKind(t: Tags): BuildingKind {
  const b = t.building ?? t['building:part'] ?? 'yes';
  if (/^(house|residential|apartments|dormitory|terrace|detached|semidetached_house|bungalow|flats)$/.test(b)) return 'residential';
  if (/^(commercial|office)$/.test(b)) return 'office';
  if (/^(retail|supermarket|kiosk|shop|mall)$/.test(b)) return 'retail';
  if (/^(industrial|warehouse|factory|manufacture)$/.test(b)) return 'industrial';
  if (/^(mosque|temple|church|religious|shrine|chapel|cathedral)$/.test(b) || t.amenity === 'place_of_worship') return 'religious';
  if (/^(school|university|college|kindergarten)$/.test(b)) return 'education';
  if (/^(hospital|clinic)$/.test(b)) return 'hospital';
  if (/^(government|public|civic|courthouse|fire_station|police|military)$/.test(b)) return 'government';
  if (/^(hut|shed|cabin|slum|shack|tin_shed)$/.test(b)) return 'hut';
  if (/^(garage|garages|parking|carport_garage)$/.test(b)) return 'garage';
  if (/^(roof|carport|canopy)$/.test(b)) return 'roof';
  if (b === 'construction') return 'construction';
  const elevatedStation = (b === 'train_station' || t.railway === 'station' || t.public_transport === 'station') &&
    ((parseNum(t.layer) ?? 0) >= 1 || /মেট্রো|metro/i.test(`${t.name ?? ''} ${t['name:en'] ?? ''}`) || t.station === 'subway');
  if (elevatedStation) return 'station';
  return 'generic';
}

const LEVEL_H = 3.2;

/** Height, base height and levels. Missing data → Dhaka-typical guess from footprint size (deterministic per id). */
export function buildingHeight(id: number, t: Tags, kind: BuildingKind, area: number): { height: number; minHeight: number; levels: number } {
  const minHeight = parseNum(t.min_height) ?? (parseNum(t['building:min_level']) ?? 0) * LEVEL_H;
  const h = parseNum(t.height) ?? parseNum(t['building:height']);
  const lv = parseNum(t['building:levels']);
  const roofLv = parseNum(t['roof:levels']) ?? 0;
  if (kind === 'station') return { height: 22, minHeight: 6.5, levels: 3 }; // elevated metro station on columns
  if (h && h > 1) return { height: h, minHeight, levels: Math.max(1, Math.round(lv ?? h / LEVEL_H)) };
  if (lv && lv > 0) return { height: (lv + roofLv) * LEVEL_H + 0.6, minHeight, levels: Math.round(lv) };
  const r = hash01(id, 3);
  let levels: number;
  if (kind === 'hut') levels = 1;
  else if (kind === 'roof') return { height: 4, minHeight: 3.4, levels: 1 };
  else if (kind === 'garage') levels = 1;
  else if (kind === 'religious') levels = 2 + Math.floor(r * 3);
  else if (area < 40) levels = 1 + Math.floor(r * 2);
  else if (area < 120) levels = 2 + Math.floor(r * 4);
  else if (area < 400) levels = 4 + Math.floor(r * 5);
  else if (area < 1500) levels = kind === 'office' || kind === 'retail' ? 6 + Math.floor(r * 10) : 5 + Math.floor(r * 6);
  else levels = kind === 'education' || kind === 'government' || kind === 'industrial' ? 2 + Math.floor(r * 4) : 6 + Math.floor(r * 8);
  return { height: levels * LEVEL_H + 0.6, minHeight, levels };
}

export function areaKind(t: Tags): AreaKind | null {
  const l = t.landuse, le = t.leisure, n = t.natural, a = t.amenity;
  if (n === 'water' || t.water || l === 'reservoir' || l === 'basin' || t.waterway === 'riverbank') return 'water';
  if (le === 'park' || le === 'garden' || le === 'common' || le === 'nature_reserve' || l === 'village_green') return 'park';
  if (le === 'pitch' || le === 'stadium' || le === 'sports_centre' || le === 'track' || le === 'golf_course') return 'pitch';
  if (le === 'playground') return 'playground';
  if (l === 'grass' || l === 'meadow' || l === 'recreation_ground' || n === 'grassland' || n === 'heath') return 'grass';
  if (n === 'wood' || l === 'forest' || l === 'orchard' || l === 'plant_nursery') return 'wood';
  if (n === 'scrub' || n === 'wetland') return 'scrub';
  if (n === 'sand' || n === 'beach' || n === 'bare_rock') return 'sand';
  if (a === 'parking' || a === 'bus_station' || a === 'fuel' || a === 'parking_space' || a === 'taxi') return 'parking';
  if (t.place === 'square' || a === 'marketplace' || t.highway === 'pedestrian' || t.highway === 'footway' || t.highway === 'service' || t['area:highway']) return 'plaza';
  if (l === 'cemetery' || a === 'grave_yard') return 'cemetery';
  if (l === 'construction' || l === 'brownfield' || l === 'greenfield' || l === 'landfill') return 'construction';
  if (l === 'railway') return 'railway';
  if (l === 'farmland' || l === 'farmyard' || l === 'allotments') return 'farmland';
  if (l === 'residential') return 'residential';
  if (l === 'commercial' || l === 'retail') return 'commercial';
  if (l === 'industrial' || l === 'depot' || l === 'port') return 'industrial';
  if (l === 'education' || l === 'institutional' || l === 'military' || l === 'religious' || l === 'government' ||
      a === 'university' || a === 'school' || a === 'college' || a === 'hospital' || a === 'kindergarten' || t.office === 'government') return 'institutional';
  if (l || le || n || a || t.man_made || t.tourism || t.historic) return 'other';
  return null;
}

const AREA_PRIORITY: Record<AreaKind, number> = {
  residential: 0, commercial: 0, industrial: 0, institutional: 1, railway: 1, farmland: 1, construction: 2, other: 2, cemetery: 2,
  grass: 3, park: 3, wood: 4, scrub: 4, sand: 4, pitch: 5, playground: 5, parking: 5, plaza: 6, water: 7,
};
export const areaPriority = (k: AreaKind) => AREA_PRIORITY[k];

export function lineKind(t: Tags): { kind: LineKind; height?: number; width?: number } | null {
  const r = t.railway;
  if (r === 'rail' || r === 'light_rail' || r === 'narrow_gauge' || r === 'subway' || r === 'monorail') return { kind: 'rail', width: 3.2 };
  if (r === 'tram') return { kind: 'tram', width: 2.8 };
  const w = t.waterway;
  if (w === 'canal') return { kind: 'canal', width: parseNum(t.width) ?? 8 };
  if (w === 'river') return { kind: 'river', width: parseNum(t.width) ?? 20 };
  if (w === 'stream') return { kind: 'stream', width: parseNum(t.width) ?? 3 };
  if (w === 'drain' || w === 'ditch') return { kind: 'drain', width: parseNum(t.width) ?? 1.5 };
  const b = t.barrier;
  if (b === 'wall' || b === 'retaining_wall' || b === 'city_wall') return { kind: 'wall', height: parseNum(t.height) ?? 2.4 };
  if (b === 'fence' || b === 'guard_rail' || b === 'railing' || b === 'handrail') return { kind: 'fence', height: parseNum(t.height) ?? 1.6 };
  if (b === 'hedge') return { kind: 'hedge', height: parseNum(t.height) ?? 1.4 };
  if (b === 'kerb') return { kind: 'kerb', height: 0.15 };
  if (t.power === 'line' || t.power === 'minor_line' || t.power === 'cable') return { kind: 'power', height: t.power === 'line' ? 18 : 9 };
  if (t.natural === 'tree_row') return { kind: 'tree_row' };
  if (b || r || w || t.power || t.man_made) return { kind: 'other' };
  return null;
}

export function pointKind(t: Tags): PointKind | null {
  const h = t.highway, a = t.amenity;
  if (h === 'bus_stop' || (t.public_transport === 'platform' && (t.bus === 'yes' || t.highway === 'bus_stop')) || (t.public_transport === 'stop_position' && t.bus === 'yes')) return 'bus_stop';
  if (h === 'traffic_signals' || t.crossing === 'traffic_signals') return h === 'crossing' ? 'crossing' : 'traffic_signals';
  if (h === 'crossing' || t.crossing) return 'crossing';
  if (h === 'street_lamp') return 'street_lamp';
  if (t.natural === 'tree') return 'tree';
  if (t.power === 'pole') return 'power_pole';
  if (t.power === 'tower') return 'power_tower';
  if (a === 'place_of_worship') return t.religion === 'muslim' ? 'mosque' : t.religion === 'hindu' ? 'temple' : t.religion === 'christian' ? 'church' : 'landmark';
  if (a === 'restaurant' || a === 'cafe' || a === 'fast_food' || a === 'food_court' || a === 'ice_cream') return 'food';
  if (a === 'bank' || a === 'bureau_de_change') return 'bank';
  if (a === 'atm') return 'atm';
  if (a === 'fuel') return 'fuel';
  if (a === 'hospital' || a === 'clinic' || a === 'doctors' || a === 'dentist') return 'hospital';
  if (a === 'school' || a === 'college' || a === 'university' || a === 'kindergarten') return 'school';
  if (a === 'police') return 'police';
  if (a === 'toilets') return 'toilet';
  if (a === 'pharmacy' || t.shop === 'chemist') return 'pharmacy';
  if (t.shop || t.craft) return 'shop';
  if (t.traffic_calming && t.traffic_calming !== 'no') return 'bump';
  if (t.railway === 'level_crossing' || t.railway === 'crossing') return 'level_crossing';
  if (t.police) return 'police';
  if (t.place) return 'place';
  if (t.historic || t.memorial || t.tourism === 'artwork') return 'monument';
  if (t.tourism || t.railway === 'station' || t.public_transport === 'station' || t.office || t.leisure || t.amenity) return 'landmark';
  if (t.barrier) return 'barrier';
  if (t.entrance) return 'entrance';
  if (t.railway) return 'rail_feature';
  return 'other';
}

/** Short tag summary kept on unclassified features so nothing is silently dropped. */
export function tagSummary(t: Tags): string {
  const keys = ['amenity', 'shop', 'office', 'tourism', 'historic', 'man_made', 'leisure', 'craft', 'emergency', 'barrier', 'power', 'railway', 'highway', 'natural', 'landuse', 'healthcare', 'building'];
  for (const k of keys) if (t[k]) return `${k}=${t[k]}`;
  const first = Object.keys(t).find((k) => !/^(name|source|note|addr|ref|created_by|fixme|description)/.test(k));
  return first ? `${first}=${t[first]}` : '';
}
