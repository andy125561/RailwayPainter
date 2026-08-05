const R = 6378137;

/** Longitude to Web Mercator x in meters. */
export function lonToX(lon: number): number {
  return (lon * Math.PI) / 180 * R;
}

/** Latitude to Web Mercator y in meters. */
export function latToY(lat: number): number {
  const rad = (lat * Math.PI) / 180;
  return Math.log(Math.tan(Math.PI / 4 + rad / 2)) * R;
}

export interface Projected {
  x: number;
  y: number;
}

/** Project a lon/lat pair to Web Mercator meters. */
export function project(lon: number, lat: number): Projected {
  return { x: lonToX(lon), y: latToY(lat) };
}
