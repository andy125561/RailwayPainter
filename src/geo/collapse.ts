import type { Point, Polyline } from "./geometry.js";

/**
 * Collapse close parallel tracks into single corridor lines.
 *
 * A mainline rail corridor often carries several parallel tracks (up/down
 * lines, high-speed lines) mapped as separate ways a few tens of metres apart.
 * Rendering all of them makes the map look like a thick bundle of overlapping
 * strokes. We keep whole polylines and drop any polyline that mostly runs
 * within a small distance of an already-kept one, so each corridor is drawn
 * once as a clean, long line.
 */
export function collapseParallelTracks(network: Polyline[], maxDistM = 60): Polyline[] {
  let latSum = 0;
  let n = 0;
  for (const pl of network) for (const p of pl.points) {
    latSum += p.lat;
    n++;
  }
  if (n === 0) return [];
  const cosLat = Math.cos((latSum / n) * (Math.PI / 180));
  const maxDist = maxDistM / 111320;

  const kept: Polyline[] = [];
  for (const pl of network) {
    if (pl.points.length === 0) continue;
    let duplicate = false;
    for (const k of kept) {
      if (mostPointsWithinDist(pl, k, maxDist, cosLat)) {
        duplicate = true;
        break;
      }
    }
    if (!duplicate) kept.push(pl);
  }

  // Re-add dropped polylines that bridge two distinct lines (connectors like
  // 联络线). A pure parallel duplicate runs alongside one kept line; a bridge
  // attaches to two different lines at its ends and must not be removed.
  const tol = maxDist;
  for (const pl of network) {
    if (pl.points.length === 0) continue;
    const keptNear = (pt: Point): Polyline | null => {
      let best: Polyline | null = null;
      let bestD = Infinity;
      for (const k of kept) {
        if (k === pl) continue;
        const d = minDistSq(pt, k, cosLat, tol * tol);
        if (d < bestD) {
          bestD = d;
          best = k;
        }
      }
      return bestD <= tol * tol ? best : null;
    };
    const aNear = keptNear(pl.points[0]);
    const bNear = keptNear(pl.points[pl.points.length - 1]);
    if (aNear && bNear && aNear !== bNear) {
      // Bridges two different kept lines.
      if (!kept.some((k) => k === pl)) kept.push(pl);
    }
  }
  return kept;
}

/** Squared distance (lon cos-scaled) from a point to a polyline. */
function minDistSq(p: Point, ref: Polyline, cosLat: number, maxSq: number): number {
  const px = p.lon * cosLat;
  const py = p.lat;
  let best = Infinity;
  for (let i = 0; i < ref.points.length - 1; i++) {
    const a = ref.points[i];
    const b = ref.points[i + 1];
    const ax = a.lon * cosLat;
    const ay = a.lat;
    const bx = b.lon * cosLat;
    const by = b.lat;
    const dx = bx - ax;
    const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    if (len2 < 1e-18) continue;
    let t = ((px - ax) * dx + (py - ay) * dy) / len2;
    t = Math.max(0, Math.min(1, t));
    const cx = ax + t * dx;
    const cy = ay + t * dy;
    const ex = px - cx;
    const ey = py - cy;
    const d2 = ex * ex + ey * ey;
    if (d2 < best) best = d2;
    if (best < maxSq) break;
  }
  return best;
}

/** True if at least `ratio` of the candidate's points lie within maxDist of ref. */
function mostPointsWithinDist(candidate: Polyline, ref: Polyline, maxDist: number, cosLat: number, ratio = 0.75): boolean {
  if (candidate.points.length === 0) return false;
  const maxSq = maxDist * maxDist;
  // Reference bounding box precheck.
  let minLat = Infinity;
  let maxLat = -Infinity;
  let minLon = Infinity;
  let maxLon = -Infinity;
  for (const p of ref.points) {
    if (p.lat < minLat) minLat = p.lat;
    if (p.lat > maxLat) maxLat = p.lat;
    if (p.lon < minLon) minLon = p.lon;
    if (p.lon > maxLon) maxLon = p.lon;
  }
  let within = 0;
  for (const p of candidate.points) {
    if (p.lat < minLat - maxDist || p.lat > maxLat + maxDist || p.lon < minLon - maxDist || p.lon > maxLon + maxDist) {
      continue;
    }
    if (minDistSq(p, ref, cosLat, maxSq) < maxSq) within++;
  }
  return within / candidate.points.length >= ratio;
}
