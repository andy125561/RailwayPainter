import type { OSMNode, OSMWay, Tags } from "../model/types.js";
import { OsmStore } from "../model/osmStore.js";
import {
  collectRoutes,
  collectStations,
  isStationAreaTags,
  type Route,
  type Station,
} from "./transit.js";

export interface Point {
  lat: number;
  lon: number;
}

export interface Ring {
  points: Point[];
}

export interface Polygon {
  outer: Ring;
  /** Inner rings (holes). */
  inner: Ring[];
}

export interface Polyline {
  points: Point[];
}

/** Keys whose presence (with any value) marks a way as an area. */
const AREA_KEYS = [
  "building",
  "building:part",
  "landuse",
  "leisure",
  "amenity",
  "shop",
  "aeroway",
  "tourism",
  "place",
];

/** Values of `natural`/`waterway` that are areas. */
const NATURAL_AREAS = new Set([
  "water",
  "wood",
  "grassland",
  "scrub",
  "heath",
  "wetland",
  "beach",
  "glacier",
  "bay",
  "marsh",
]);

const WATERWAY_AREAS = new Set(["riverbank", "water", "dock"]);

/** Decide whether a way's tags describe a filled area. */
export function isAreaTags(tags: Tags): boolean {
  if (tags.area === "no") return false;
  if (tags.area === "yes") return true;
  if (isStationAreaTags(tags)) return true;
  for (const k of AREA_KEYS) {
    if (k in tags) return true;
  }
  if (tags.natural && NATURAL_AREAS.has(tags.natural)) return true;
  if (tags.waterway && WATERWAY_AREAS.has(tags.waterway)) return true;
  return false;
}

/** A way whose tags describe a line (road, waterway, boundary, railway). */
export function isLineTags(tags: Tags): boolean {
  if (tags.highway) return true;
  if (tags.waterway) return true;
  if (tags.railway) return true;
  if (tags.boundary) return true;
  if (tags.aeroway === "runway" || tags.aeroway === "taxiway") return true;
  if (tags.route === "ferry") return true;
  return false;
}

/** A way/node whose tags describe a label-bearing place. */
export function isPlaceTags(tags: Tags): boolean {
  return tags.place !== undefined;
}

function resolvePoints(refs: number[], store: OsmStore): Point[] | undefined {
  const pts: Point[] = [];
  for (const ref of refs) {
    const node = store.getNode(ref);
    if (!node) return undefined;
    pts.push({ lat: node.lat, lon: node.lon });
  }
  return pts;
}

function same(a: Point, b: Point): boolean {
  return a.lat === b.lat && a.lon === b.lon;
}

function isClosed(pts: Point[]): boolean {
  return pts.length >= 4 && same(pts[0], pts[pts.length - 1]);
}

/** Join possibly-open member polylines into closed rings by matching shared endpoints. */
function assembleRings(memberWays: OSMWay[], store: OsmStore): Ring[] {
  const segments: Point[][] = [];
  for (const w of memberWays) {
    const pts = resolvePoints(w.refs, store);
    if (pts && pts.length >= 2) segments.push(pts);
  }

  const chains: Point[][] = [];
  for (const seg of segments) {
    let s = seg.slice();
    let placed = false;
    for (const chain of chains) {
      const head = chain[0];
      const tail = chain[chain.length - 1];
      if (same(tail, s[0])) {
        chain.push(...s.slice(1));
        placed = true;
        break;
      }
      if (same(tail, s[s.length - 1])) {
        s.reverse();
        chain.push(...s.slice(1));
        placed = true;
        break;
      }
      if (same(head, s[s.length - 1])) {
        chain.unshift(...s.slice(0, -1));
        placed = true;
        break;
      }
      if (same(head, s[0])) {
        s.reverse();
        chain.unshift(...s.slice(0, -1));
        placed = true;
        break;
      }
    }
    if (!placed) chains.push(s);
  }

  return chains.filter(isClosed).map((pts) => ({ points: pts }));
}

function signedArea(pts: Point[]): number {
  let sum = 0;
  for (let i = 0; i < pts.length - 1; i++) {
    sum += (pts[i].lon - pts[i + 1].lon) * (pts[i].lat + pts[i + 1].lat);
  }
  return sum / 2;
}

/** Make the ring wind counter-clockwise (positive area) preserving closure. */
function makeCcw(pts: Point[]): void {
  if (signedArea(pts) < 0) {
    pts.reverse();
  }
}

function makeCw(pts: Point[]): void {
  if (signedArea(pts) > 0) {
    pts.reverse();
  }
}

/** Ensure a standalone area way yields a closed ring, closing implicitly if needed. */
function closeRing(points: Point[]): Point[] {
  const pts = points.slice();
  if (pts.length >= 4 && !same(pts[0], pts[pts.length - 1])) {
    pts.push({ lat: pts[0].lat, lon: pts[0].lon });
  }
  return pts;
}

export interface GeometryResult {
  polygons: { tags: Tags; polygon: Polygon }[];
  lines: { wayId?: number; tags: Tags; line: Polyline }[];
  places: { node: OSMNode }[];
  stations: Station[];
  routes: Route[];
}

/** Extract renderable polygons, lines and places from the store. */
export function buildGeometry(store: OsmStore): GeometryResult {
  const polygons: { tags: Tags; polygon: Polygon }[] = [];
  const lines: { wayId?: number; tags: Tags; line: Polyline }[] = [];
  const places: { node: OSMNode }[] = [];
  const stations = collectStations(store);
  const routes = collectRoutes(store);

  const relationMemberWayIds = new Set<number>();
  for (const rel of store.relations.values()) {
    if (rel.tags.type !== "multipolygon" && rel.tags.type !== "boundary") continue;
    for (const m of rel.members) {
      if (m.type === "way") relationMemberWayIds.add(m.ref);
    }
  }

  for (const way of store.ways.values()) {
    if (isPlaceTags(way.tags)) continue;
    if (relationMemberWayIds.has(way.id)) continue;
    if (isAreaTags(way.tags)) {
      const raw = resolvePoints(way.refs, store);
      if (raw && raw.length >= 3) {
        const pts = closeRing(raw);
        makeCcw(pts);
        polygons.push({ tags: way.tags, polygon: { outer: { points: pts }, inner: [] } });
      }
    } else if (isLineTags(way.tags)) {
      const pts = resolvePoints(way.refs, store);
      if (pts && pts.length >= 2) {
        lines.push({ wayId: way.id, tags: way.tags, line: { points: pts } });
      }
    }
  }

  for (const rel of store.relations.values()) {
    if (rel.tags.type !== "multipolygon" && rel.tags.type !== "boundary") continue;
    const outers: OSMWay[] = [];
    const inners: OSMWay[] = [];
    for (const m of rel.members) {
      if (m.type !== "way") continue;
      const way = store.getWay(m.ref);
      if (!way) continue;
      if (m.role === "inner") inners.push(way);
      else outers.push(way);
    }
    const outerRings = assembleRings(outers, store);
    if (outerRings.length === 0) continue;
    const innerRings = assembleRings(inners, store);

    if (rel.tags.type === "boundary") {
      // Boundary relations act as polylines of their outer members.
      for (const ring of outerRings) {
        lines.push({ tags: rel.tags, line: { points: ring.points } });
      }
      continue;
    }

    for (const outer of outerRings) {
      makeCcw(outer.points);
      for (const inner of innerRings) {
        makeCw(inner.points);
      }
      polygons.push({ tags: rel.tags, polygon: { outer, inner: innerRings } });
    }
  }

  for (const node of store.nodes.values()) {
    if (isPlaceTags(node.tags)) {
      places.push({ node });
    }
  }

  return { polygons, lines, places, stations, routes };
}
