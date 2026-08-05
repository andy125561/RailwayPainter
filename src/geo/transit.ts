import type { OSMNode, OSMRelation, OSMWay, Tags } from "../model/types.js";
import type { OSMMember } from "../model/types.js";
import { OsmStore } from "../model/osmStore.js";
import type { Point, Polyline } from "./geometry.js";

export type StationKind =
  | "station" // railway=station
  | "halt" // railway=halt
  | "tram_stop" // railway=tram_stop
  | "entrance" // railway=subway_entrance
  | "stop_position"; // railway=stop_position / public_transport=stop_position

export interface Station {
  node: OSMNode;
  kind: StationKind;
}

/** Kinds that are significant stops (station/halt/tram_stop) vs. granular markers. */
export const SIGNIFICANT_KINDS: ReadonlySet<string> = new Set(["station", "halt", "tram_stop"]);

export function significantStation(kind: string): boolean {
  return SIGNIFICANT_KINDS.has(kind);
}

/** One member way of a route with its own tags (for layer-aware rendering). */
export interface RouteSegment {
  wayId?: number;
  line: Polyline;
  tags: Tags;
}

export interface Route {
  tags: Tags;
  /** A route may fall into several disconnected polylines. */
  polylines: Polyline[];
  /** Per-member-way segments, used for layer (elevated/underground) styling. */
  segments: RouteSegment[];
  ref?: string;
  name?: string;
  kind: "train" | "railway" | "subway" | "light_rail" | "tram";
  color: string;
  /** Station node ids that lie on this route's member ways. */
  stationIds: Set<number>;
  /** Node ids that are direct members of the route relation (stops/stations). */
  nodeMemberIds: Set<number>;
  /** Ids of the member ways that make up this route. */
  memberWayIds: Set<number>;
}

export const ROUTE_TYPES = new Set(["train", "railway", "subway", "light_rail", "tram"]);

const STATION_KINDS: Record<string, StationKind> = {
  station: "station",
  halt: "halt",
  stop: "halt", // railway=stop (minor station) treated as a halt
  tram_stop: "tram_stop",
  subway_entrance: "entrance",
  stop_position: "stop_position",
};

/** Classify a node's tags as a transit stop/station, or undefined. */
export function classifyStation(node: OSMNode): StationKind | undefined {
  const rw = node.tags.railway;
  if (rw && rw in STATION_KINDS) return STATION_KINDS[rw];
  if (node.tags.public_transport === "stop_position" && !node.tags.railway) {
    return "stop_position";
  }
  return undefined;
}

/** Closed ways that describe station/platform areas (rendered as fills). */
export function isStationAreaTags(tags: Tags): boolean {
  if (tags.public_transport === "platform") return true;
  if (tags.railway === "platform" || tags.railway === "station") return true;
  return false;
}

/** True if a way's tags describe a transit line (railway or route). */
export function isTransitLineTags(tags: Tags): boolean {
  if (tags.railway) return true;
  return ROUTE_TYPES.has(tags.route ?? "");
}

export interface RailLayer {
  underground: boolean;
  elevated: boolean;
}

/**
 * Infer whether a track runs underground or elevated from common OSM tags
 * (tunnel / location / layer / bridge).
 */
export function railLayer(tags: Tags): RailLayer {
  let underground =
    tags.tunnel === "yes" || tags.location === "underground" || tags.underground === "yes";
  let elevated =
    tags.bridge === "yes" || tags.location === "overground" || tags.elevated === "yes";
  const layer = Number.parseInt(tags.layer ?? "", 10);
  if (!Number.isNaN(layer)) {
    if (layer < 0) underground = true;
    else if (layer > 0) elevated = true;
  }
  return { underground, elevated };
}

/** Width/opacity factors for a track segment, by layer. */
export function railLayerFactors(tags: Tags): { width: number; opacity: number } {
  const { underground, elevated } = railLayer(tags);
  let width = 1;
  let opacity = 1;
  if (underground) {
    width = 0.8;
    opacity = 0.5;
  }
  if (elevated) {
    width = 1.25;
  }
  return { width, opacity };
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

/**
 * Join route member ways (in relation order) into one or more polylines.
 * Chain building grows in both directions, so the result is independent of
 * member order; topological gaps start new chains.
 */
export function joinRoutePolylines(members: OSMMember[], store: OsmStore): Polyline[] {
  const segs: Point[][] = [];
  for (const m of members) {
    if (m.type !== "way") continue;
    const way = store.getWay(m.ref);
    if (!way || !way.tags.railway) continue;
    const seg = resolvePoints(way.refs, store);
    if (seg && seg.length >= 2) segs.push(seg);
  }
  return mergeSegments(segs).map((pts) => ({ points: pts }));
}

/** Greedy bidirectional chaining of segments sharing endpoint coordinates. */
export function mergeSegments(segs: Point[][]): Point[][] {
  const used = new Array(segs.length).fill(false);
  const chains: Point[][] = [];
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    const chain = segs[i].slice();
    used[i] = true;
    let grown = true;
    while (grown) {
      grown = false;
      for (let j = 0; j < segs.length; j++) {
        if (used[j]) continue;
        const s = segs[j];
        const head = chain[0];
        const tail = chain[chain.length - 1];
        if (same(tail, s[0])) {
          chain.push(...s.slice(1));
        } else if (same(tail, s[s.length - 1])) {
          chain.push(...s.slice().reverse().slice(1));
        } else if (same(head, s[s.length - 1])) {
          chain.unshift(...s.slice(0, -1));
        } else if (same(head, s[0])) {
          chain.unshift(...s.slice().reverse().slice(0, -1));
        } else {
          continue;
        }
        used[j] = true;
        grown = true;
        break;
      }
    }
    chains.push(removeReversals(chain));
  }
  return chains;
}

/**
 * Remove sharp U-turn reversals (spikes/knots) from a chained polyline.
 * Parallel/double-track ways merged into one route often double back at
 * junctions, producing ugly teeth; dropping the reversal point keeps the
 * through line clean.
 */
function removeReversals(pts: Point[], maxTurnDeg = 150): Point[] {
  if (pts.length < 3) return pts;
  const out: Point[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const v1x = b.lon - a.lon;
    const v1y = b.lat - a.lat;
    const v2x = c.lon - b.lon;
    const v2y = c.lat - b.lat;
    const len1 = Math.hypot(v1x, v1y);
    const len2 = Math.hypot(v2x, v2y);
    if (len1 < 1e-9 || len2 < 1e-9) continue;
    const cos = (v1x * v2x + v1y * v2y) / (len1 * len2);
    const ang = Math.acos(Math.max(-1, Math.min(1, cos))) * (180 / Math.PI);
    if (ang > maxTurnDeg) continue; // skip the reversal point
    out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** A maximal contiguous run of route segments with the same layer class. */
export interface RouteRun {
  line: Polyline;
  factors: { width: number; opacity: number };
}

/**
 * Merge topologically contiguous route segments that share the same layer
 * class into single polylines. Interior joints are aligned; width changes
 * happen only at layer boundaries. This keeps transit double-track lines
 * continuous instead of bulging at every segment junction.
 *
 * Segments are grouped by layer and chained bidirectionally (independent of
 * relation member order), so gaps in the relation never merge into a path.
 */
export function buildLayerRuns(segments: RouteSegment[]): RouteRun[] {
  const byLayer = new Map<string, RouteSegment[]>();
  for (const seg of segments) {
    const l = railLayer(seg.tags);
    const key = `${l.underground}|${l.elevated}`;
    const arr = byLayer.get(key);
    if (arr) arr.push(seg);
    else byLayer.set(key, [seg]);
  }

  const runs: RouteRun[] = [];
  for (const [key, segs] of byLayer) {
    const chains = mergeSegments(segs.map((s) => s.line.points));
    for (const pts of chains) {
      if (pts.length >= 2) {
        runs.push({ line: { points: pts }, factors: railLayerFactors(segs[0].tags) });
      }
    }
  }
  return runs;
}

/** Stable hash for palette picking. */
function hashString(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) {
    h = (h << 5) - h + s.charCodeAt(i);
    h |= 0;
  }
  return Math.abs(h);
}

const PALETTE = [
  "#d64541",
  "#2878b5",
  "#38a169",
  "#e6a817",
  "#7f4fbf",
  "#0e9aa7",
  "#e2725b",
  "#4f9d69",
  "#c86dd7",
  "#2b5876",
  "#d4a373",
  "#556677",
];

const NAMED_COLORS: Record<string, string> = {
  red: "#d64541",
  blue: "#2878b5",
  green: "#38a169",
  yellow: "#e6a817",
  orange: "#e2725b",
  purple: "#7f4fbf",
  violet: "#7f4fbf",
  brown: "#8b5a2b",
  black: "#111111",
  grey: "#888888",
  gray: "#888888",
  white: "#f5f5f5",
  pink: "#e68ab8",
  cyan: "#0e9aa7",
  teal: "#0e9aa7",
};

function tagColor(tags: Tags): string | undefined {
  for (const key of ["colour", "route_color", "color"]) {
    const v = tags[key];
    if (!v) continue;
    const t = v.trim();
    if (t.startsWith("#")) return t;
    const named = NAMED_COLORS[t.toLowerCase()];
    if (named) return named;
  }
  return undefined;
}

/** Resolve a route's color: tag first, stable palette otherwise. */
export function routeColor(tags: Tags): string {
  const tagged = tagColor(tags);
  if (tagged) return tagged;
  const seed = tags.ref || tags.name || tags.route || "";
  return PALETTE[hashString(seed) % PALETTE.length];
}

function routeKind(tags: Tags): Route["kind"] {
  const r = tags.route;
  if (r === "train" || r === "railway" || r === "subway" || r === "light_rail" || r === "tram") return r;
  return "train";
}

/** Collect all transit stations (nodes) from the store. */
export function collectStations(store: OsmStore): Station[] {
  const stations: Station[] = [];
  for (const node of store.nodes.values()) {
    const kind = classifyStation(node);
    if (kind) stations.push({ node, kind });
  }
  return stations;
}

/** Collect route relations and build colored route polylines. */
export function collectRoutes(store: OsmStore): Route[] {
  const routes: Route[] = [];
  for (const rel of store.relations.values()) {
    if (rel.tags.type !== "route") continue;
    const kind = rel.tags.route;
    if (!kind || !ROUTE_TYPES.has(kind)) continue;
    const polylines = joinRoutePolylines(rel.members, store);
    if (polylines.length === 0) continue;
    const stationIds = collectRouteStationIds(rel, store);
    const nodeMemberIds = new Set<number>();
    const memberWayIds = new Set<number>();
    const segments: RouteSegment[] = [];
    for (const m of rel.members) {
      if (m.type === "node") {
        nodeMemberIds.add(m.ref);
        continue;
      }
      if (m.type !== "way") continue;
      const way = store.getWay(m.ref);
      if (!way || !way.tags.railway) continue;
      memberWayIds.add(m.ref);
      const pts = resolvePoints(way.refs, store);
      if (pts && pts.length >= 2) segments.push({ wayId: way.id, line: { points: pts }, tags: way.tags });
    }
    routes.push({
      tags: rel.tags,
      polylines,
      segments,
      ref: rel.tags.ref,
      name: rel.tags.name,
      kind: routeKind(rel.tags),
      color: routeColor(rel.tags),
      stationIds,
      nodeMemberIds,
      memberWayIds,
    });
  }
  return routes;
}

/** Station node ids that appear on any member way of the route. */
function collectRouteStationIds(rel: OSMRelation, store: OsmStore): Set<number> {
  const ids = new Set<number>();
  for (const m of rel.members) {
    if (m.type !== "way") continue;
    const way = store.getWay(m.ref);
    if (!way || !way.tags.railway) continue;
    for (const ref of way.refs) {
      const node = store.getNode(ref);
      if (node && classifyStation(node)) ids.add(ref);
    }
  }
  return ids;
}

/**
 * Count how many routes each station node lies on (>= 2 means interchange).
 */
export function routeCountPerStation(stations: Station[], routes: Route[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const s of stations) counts.set(s.node.id, 0);
  for (const route of routes) {
    for (const sid of route.stationIds) {
      counts.set(sid, (counts.get(sid) ?? 0) + 1);
    }
  }
  return counts;
}
