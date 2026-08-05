import type { Point, Polyline, Polygon } from "./geometry.js";
import type { Route } from "./transit.js";

/**
 * Mainline-only simplification for large-scale rail maps.
 *
 * Based on the actual structure of EMU-depot areas (e.g. 廊坊西动车所), where
 * running lines (走行线) and the depot track fan are often plain `railway=rail`
 * ways without `service=` tags. Heuristics based on `service`/`usage` alone
 * therefore fail. Instead we drive the classification from the railway `route`
 * relations:
 *
 * - **正线 (mainline)**: the merged polyline of each `route=train|railway`
 *   relation (one line per route; parallel double-track collapses).
 * - **走行线 (running lines)**: yard-region ways that touch the mainline.
 * - **配线扇区 (depot fan)**: the dense cluster reached from service seeds,
 *   collapsed into an outer-contour (convex hull) footprint.
 */

/** A railway way line record as produced by buildGeometry. */
export interface LineRecord {
  wayId?: number;
  tags: Record<string, string>;
  line: Polyline;
}

export interface MainlineOnlyResult {
  /** Convex hull footprints of depot track fans. */
  hulls: Polygon[];
  /** Running lines (走行线) to be laid out separately as thin lines. */
  runningLines: Polyline[];
}

/** Classic rail (incl. service tracks and disused dashed); metro/tram/etc. excluded. */
export function isMainlineKind(tags: Record<string, string>): boolean {
  if (!tags.railway) return false;
  if (tags.railway === "rail" || tags.railway === "service") return true;
  if (tags.railway === "disused" || tags.railway === "abandoned" || tags.railway === "razed") return true;
  return false;
}

function isYardSeed(tags: Record<string, string>): boolean {
  if (tags.railway === "service") return true;
  if (tags.service !== undefined && tags.service !== "main") return true;
  return false;
}

function ptKey(p: Point): string {
  return `${p.lat.toFixed(7)},${p.lon.toFixed(7)}`;
}

/** Cross product z; > 0 means counter-clockwise turn. */
function cross(o: Point, a: Point, b: Point): number {
  return (a.lon - o.lon) * (b.lat - o.lat) - (a.lat - o.lat) * (b.lon - o.lon);
}

/** Andrew's monotone chain convex hull. Returns hull in CCW order (not closed). */
export function convexHull(points: Point[]): Point[] {
  if (points.length <= 1) return points.slice();
  const pts = points
    .slice()
    .sort((a, b) => (a.lon - b.lon) || (a.lat - b.lat));
  const hull: Point[] = [];
  for (const p of pts) {
    while (hull.length >= 2 && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) {
      hull.pop();
    }
    hull.push(p);
  }
  const lower = hull.length;
  for (let i = pts.length - 2; i >= 0; i--) {
    const p = pts[i];
    while (hull.length > lower && cross(hull[hull.length - 2], hull[hull.length - 1], p) <= 0) {
      hull.pop();
    }
    hull.push(p);
  }
  hull.pop(); // duplicate start point
  return hull;
}

/** Min distinct vertices for a component to be drawn as a depot footprint. */
const MIN_HULL_POINTS = 5;

/** Approximate great-circle distance in km between two coordinates. */
function distKm(la1: number, lo1: number, la2: number, lo2: number): number {
  const dLat = (la2 - la1) * 111.32;
  const dLon = (lo2 - lo1) * 111.32 * Math.cos((la1 + la2) * 0.5 * (Math.PI / 180));
  return Math.hypot(dLat, dLon);
}

/**
 * Classify mainline-only railway ways into mainline (handled by the caller via
 * routes), running lines and depot fans.
 *
 * The yard region is grown from `service`-tagged seeds with a distance cap so
 * it stays localised to the depot; running lines (tracks that touch the
 * mainline) may extend further and are laid out separately.
 */
export function simplifyMainlineOnly(lines: LineRecord[], routes: Route[]): MainlineOnlyResult {
  const routeWayIds = new Set<number>();
  const mainlinePointKeys = new Set<string>();
  for (const route of routes) {
    for (const id of route.memberWayIds) routeWayIds.add(id);
    for (const seg of route.segments) {
      for (const p of seg.line.points) mainlinePointKeys.add(ptKey(p));
    }
  }

  // Classic rail only; route-member ways are the mainline and act as walls that
  // separate the yard region from the rest of the network.
  const rail = lines.filter((l) => l.tags.railway && isMainlineKind(l.tags));
  const nonRoute: LineRecord[] = rail.filter(
    (rec) => rec.wayId === undefined || !routeWayIds.has(rec.wayId),
  );

  const seedIdx = nonRoute
    .map((rec, i) => (isYardSeed(rec.tags) ? i : -1))
    .filter((i) => i >= 0);
  const hulls: Polygon[] = [];
  const runningLines: Polyline[] = [];
  if (seedIdx.length === 0) return { hulls, runningLines };

  // Keep only the largest connected seed cluster (scattered sidings elsewhere
  // must not inflate the depot extent).
  const seedParent = seedIdx.map((_, i) => i);
  const seedFind = (i: number): number => {
    while (seedParent[i] !== i) {
      seedParent[i] = seedParent[seedParent[i]];
      i = seedParent[i];
    }
    return i;
  };
  const seedUnion = (a: number, b: number): void => {
    const ra = seedFind(a);
    const rb = seedFind(b);
    if (ra !== rb) seedParent[rb] = ra;
  };
  const seedPtOwner = new Map<string, number>();
  seedIdx.forEach((li, si) => {
    const seen = new Set<string>();
    for (const p of nonRoute[li].line.points) {
      const key = ptKey(p);
      if (seen.has(key)) continue;
      seen.add(key);
      const owner = seedPtOwner.get(key);
      if (owner !== undefined) seedUnion(owner, si);
      else seedPtOwner.set(key, si);
    }
  });
  const seedGroups = new Map<number, number[]>();
  seedIdx.forEach((_, si) => {
    const r = seedFind(si);
    const arr = seedGroups.get(r);
    if (arr) arr.push(si);
    else seedGroups.set(r, [si]);
  });
  let largestGroup: number[] = [];
  for (const g of seedGroups.values()) {
    if (g.length > largestGroup.length) largestGroup = g;
  }
  const activeSeeds = largestGroup.map((si) => seedIdx[si]);

  // Seed cluster centroid and a generous radius for the fan.
  let latSum = 0;
  let lonSum = 0;
  let cnt = 0;
  for (const li of activeSeeds) {
    for (const p of nonRoute[li].line.points) {
      latSum += p.lat;
      lonSum += p.lon;
      cnt++;
    }
  }
  const cLat = latSum / cnt;
  const cLon = lonSum / cnt;
  let maxSeedDist = 0;
  for (const li of activeSeeds) {
    for (const p of nonRoute[li].line.points) {
      maxSeedDist = Math.max(maxSeedDist, distKm(cLat, cLon, p.lat, p.lon));
    }
  }
  // Fan grows within `radius`; running lines (to the mainline) may reach a
  // larger `outerRadius`. Both caps keep the region localised to the depot.
  const radius = Math.max(maxSeedDist * 1.4, 1.2);
  const outerRadius = Math.max(maxSeedDist * 2.5, 2.5);

  // point -> line indices
  const pointToIdx = new Map<string, number[]>();
  nonRoute.forEach((rec, i) => {
    const seen = new Set<string>();
    for (const p of rec.line.points) {
      const key = ptKey(p);
      if (seen.has(key)) continue;
      seen.add(key);
      const arr = pointToIdx.get(key);
      if (arr) arr.push(i);
      else pointToIdx.set(key, [i]);
    }
  });

  // BFS: dense fan grows within `radius`; tracks that touch the mainline
  // (running lines) may extend to `outerRadius`; nothing grows beyond that.
  const inRegion = new Array<boolean>(nonRoute.length).fill(false);
  const queue: number[] = [];
  for (const li of activeSeeds) {
    inRegion[li] = true;
    queue.push(li);
  }
  while (queue.length > 0) {
    const i = queue.shift()!;
    const seen = new Set<string>();
    for (const p of nonRoute[i].line.points) {
      const key = ptKey(p);
      if (seen.has(key)) continue;
      seen.add(key);
      for (const j of pointToIdx.get(key) ?? []) {
        if (inRegion[j]) continue;
        const rec = nonRoute[j];
        const touchesMainline = rec.line.points.some((q) => mainlinePointKeys.has(ptKey(q)));
        const lim = touchesMainline ? outerRadius : radius;
        const within = rec.line.points.some(
          (q) => distKm(cLat, cLon, q.lat, q.lon) <= lim,
        );
        if (within) {
          inRegion[j] = true;
          queue.push(j);
        }
      }
    }
  }

  // Region graph (ways as nodes, edge when they share a point).
  const regionGraph = new Map<number, Set<number>>();
  const regionWays: LineRecord[] = [];
  const regionIndex = new Map<number, number>(); // nonRoute idx -> region idx
  nonRoute.forEach((rec, i) => {
    if (!inRegion[i]) return;
    regionIndex.set(i, regionWays.length);
    regionWays.push(rec);
    regionGraph.set(regionWays.length - 1, new Set());
  });
  nonRoute.forEach((rec, i) => {
    if (!inRegion[i]) return;
    const ri = regionIndex.get(i)!;
    const seen = new Set<string>();
    for (const p of rec.line.points) {
      const key = ptKey(p);
      if (seen.has(key)) continue;
      seen.add(key);
      for (const j of pointToIdx.get(key) ?? []) {
        if (j === i || !inRegion[j]) continue;
        const rj = regionIndex.get(j)!;
        regionGraph.get(ri)!.add(rj);
        regionGraph.get(rj)!.add(ri);
      }
    }
  });

  // Running lines (走行线): tracks that bridge the fan to the outside network
  // (the mainline or its parallel twin). They form linear chains, so we seed
  // from tracks touching outside points and propagate through chain nodes
  // (region-degree <= 2), stopping at the dense fan.
  const outsideKeys = new Set<string>();
  nonRoute.forEach((rec, i) => {
    if (inRegion[i]) return;
    for (const p of rec.line.points) outsideKeys.add(ptKey(p));
  });
  const touches = (rec: LineRecord, set: Set<string>) => rec.line.points.some((p) => set.has(ptKey(p)));

  const running = new Set<number>();
  regionWays.forEach((rec, i) => {
    if (touches(rec, mainlinePointKeys) || touches(rec, outsideKeys)) running.add(i);
  });
  const runQueue = [...running];
  while (runQueue.length > 0) {
    const i = runQueue.pop()!;
    for (const j of regionGraph.get(i) ?? []) {
      if (running.has(j)) continue;
      if ((regionGraph.get(j)?.size ?? 0) <= 2) {
        running.add(j);
        runQueue.push(j);
      }
    }
  }

  const connKeys = new Set<string>();
  const conn: LineRecord[] = [];
  const fan: LineRecord[] = [];
  regionWays.forEach((rec, i) => {
    if (running.has(i)) {
      conn.push(rec);
      for (const p of rec.line.points) connKeys.add(ptKey(p));
    } else {
      fan.push(rec);
    }
  });

  // 走行线: laid out separately, never part of the hull.
  for (const rec of conn) runningLines.push(rec.line);

  // Hull from fan vertices, excluding junction nodes shared with running lines.
  const distinct = new Map<string, Point>();
  for (const rec of fan) {
    for (const p of rec.line.points) {
      const key = ptKey(p);
      if (connKeys.has(key)) continue;
      distinct.set(key, p);
    }
  }
  if (distinct.size >= MIN_HULL_POINTS) {
    const hull = convexHull([...distinct.values()]);
    if (hull.length >= 3) {
      hulls.push({ outer: { points: [...hull, { ...hull[0] }] }, inner: [] });
    }
  }

  return { hulls, runningLines };
}
