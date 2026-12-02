// Local tangent-plane projection (metres). x = east, y = up, z = south (so −z is north, matching the bus frame).
// Accurate to centimetres over the tens of kilometres a region covers; each region has its own origin.

export interface GeoOrigin { lat: number; lon: number }

const R = 6378137; // WGS84 equatorial radius
const E2 = 0.00669437999014; // WGS84 first eccentricity squared

export class LocalProjection {
  readonly origin: GeoOrigin;
  private mLat: number; // metres per degree latitude
  private mLon: number; // metres per degree longitude
  constructor(origin: GeoOrigin) {
    this.origin = origin;
    const phi = (origin.lat * Math.PI) / 180;
    const s = Math.sin(phi);
    const w = Math.sqrt(1 - E2 * s * s);
    this.mLat = ((Math.PI / 180) * R * (1 - E2)) / (w * w * w);
    this.mLon = ((Math.PI / 180) * R * Math.cos(phi)) / w;
  }
  /** lat/lon → [x, z] metres. */
  toLocal(lat: number, lon: number): [number, number] {
    return [(lon - this.origin.lon) * this.mLon, -(lat - this.origin.lat) * this.mLat];
  }
  /** [x, z] metres → lat/lon. */
  toGeo(x: number, z: number): GeoOrigin {
    return { lat: this.origin.lat - z / this.mLat, lon: this.origin.lon + x / this.mLon };
  }
}
