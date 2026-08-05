import type { Tags } from "../model/types.js";

export interface FillStyle {
  fill: string;
  fillOpacity?: number;
  stroke?: string;
  strokeWidth?: number;
  /** Draw order; higher values draw later (on top). */
  z: number;
}

export interface LineStyle {
  stroke: string;
  strokeWidth: number;
  strokeOpacity?: number;
  strokeDasharray?: string;
  lineCap?: string;
  lineJoin?: string;
  /** Wider casing stroke drawn beneath the main stroke (two-tone rail look). */
  casingColor?: string;
  casingWidth?: number;
  /** Draw order within line layer. */
  z: number;
}

export interface MarkerStyle {
  r: number;
  fill: string;
  stroke: string;
  strokeWidth: number;
}

export interface LabelStyle {
  fontSize: number;
  fontWeight?: string;
  fill: string;
  /** Where to anchor the text relative to the node. */
  dx: number;
  dy: number;
}

/** Match a tag set against the first rule whose predicates all pass. */
export interface StyleRule<T> {
  name: string;
  /** Return a style if the tags match, else undefined. */
  match(tags: Tags): T | undefined;
}

function hasTag(tags: Tags, key: string, values?: string[]): boolean {
  const v = tags[key];
  if (v === undefined) return false;
  if (!values) return true;
  return values.includes(v);
}

/** `service` values that mark a track as a yard/siding/turnout, not a mainline. */
const NON_MAIN_SERVICE = new Set(["yard", "siding", "spur", "crossover", "industrial"]);

/**
 * Decide whether a railway way is a main running line (姝ｇ嚎) as opposed to
 * yard/siding/turnout detail. Used by `--mainline-only` for large-scale maps.
 * Non-main `usage` values also exclude the way; disused/abandoned tracks are
 * kept (they render as faint dashed lines already).
 */
export function isMainlineTrack(tags: Tags): boolean {
  if (!tags.railway) return true;
  if (tags.railway === "service") return false;
  if (tags.service && NON_MAIN_SERVICE.has(tags.service)) return false;
  if (tags.usage !== undefined && tags.usage !== "" && tags.usage !== "main") return false;
  return true;
}

/** Land/water area fill styles, in background-to-foreground order. */
export const areaRules: StyleRule<FillStyle>[] = [
  { name: "natural: water", match: (t) => (hasTag(t, "natural", ["water"]) || hasTag(t, "waterway", ["riverbank", "dock"]) || hasTag(t, "landuse", ["reservoir", "basin"]) ? { fill: "#aad3df", z: 40 } : undefined) },
  { name: "leisure: swimming_pool", match: (t) => (hasTag(t, "leisure", ["swimming_pool"]) ? { fill: "#aad3df", z: 45 } : undefined) },
  { name: "landuse: forest", match: (t) => (hasTag(t, "landuse", ["forest"]) || hasTag(t, "natural", ["wood"]) ? { fill: "#b5d9a3", z: 30 } : undefined) },
  { name: "natural: grassland", match: (t) => (hasTag(t, "natural", ["grassland", "scrub", "heath", "wetland", "marsh"]) ? { fill: "#cde8c4", z: 30 } : undefined) },
  { name: "leisure: park", match: (t) => (hasTag(t, "leisure", ["park", "garden", "golf_course"]) || hasTag(t, "landuse", ["grass", "recreation_ground", "meadow", "village_green"]) ? { fill: "#c8e6c0", z: 30 } : undefined) },
  { name: "leisure: pitch", match: (t) => (hasTag(t, "leisure", ["pitch", "sports_centre", "playground"]) ? { fill: "#c9e8c9", z: 30 } : undefined) },
  { name: "landuse: residential", match: (t) => (hasTag(t, "landuse", ["residential", "garages"]) ? { fill: "#efe9e0", z: 25 } : undefined) },
  { name: "landuse: commercial", match: (t) => (hasTag(t, "landuse", ["commercial", "retail", "industrial", "brownfield"]) ? { fill: "#e8e0d5", z: 25 } : undefined) },
  { name: "landuse: farmland", match: (t) => (hasTag(t, "landuse", ["farmland", "farmyard", "orchard", "vineyard"]) ? { fill: "#e6e3c8", z: 25 } : undefined) },
  { name: "landuse: cemetery", match: (t) => (hasTag(t, "landuse", ["cemetery", "grave_yard"]) ? { fill: "#d8dcc8", z: 25 } : undefined) },
  { name: "amenity: general", match: (t) => (hasTag(t, "amenity") || hasTag(t, "shop") || hasTag(t, "tourism") || hasTag(t, "aeroway") ? { fill: "#e9e3d5", z: 25 } : undefined) },
  { name: "station area", match: (t) => (hasTag(t, "railway", ["station", "platform"]) || t.public_transport === "platform" ? { fill: "#e7e2da", stroke: "#cfc9bf", strokeWidth: 0.5, z: 48 } : undefined) },
  { name: "building", match: (t) => (hasTag(t, "building") || hasTag(t, "building:part") ? { fill: "#d8c6a8", stroke: "#c0a888", strokeWidth: 0.5, z: 50 } : undefined) },
];

/** Road / waterway / railway line styles, in draw order (minor first). */
export const lineRules: StyleRule<LineStyle>[] = [
  { name: "path", match: (t) => (hasTag(t, "highway", ["footway", "path", "cycleway", "track", "bridleway", "steps", "pedestrian"]) ? { stroke: "#ffffff", strokeWidth: 1.5, z: 10, strokeDasharray: "3,2" } : undefined) },
  { name: "service", match: (t) => (hasTag(t, "highway", ["service", "living_street"]) ? { stroke: "#ffffff", strokeWidth: 2, z: 10 } : undefined) },
  { name: "unclassified", match: (t) => (hasTag(t, "highway", ["unclassified", "residential"]) ? { stroke: "#ffffff", strokeWidth: 3, z: 20 } : undefined) },
  { name: "tertiary", match: (t) => (hasTag(t, "highway", ["tertiary", "tertiary_link"]) ? { stroke: "#fff2b0", strokeWidth: 4.5, z: 30 } : undefined) },
  { name: "secondary", match: (t) => (hasTag(t, "highway", ["secondary", "secondary_link"]) ? { stroke: "#fbd68b", strokeWidth: 6, z: 40 } : undefined) },
  { name: "primary", match: (t) => (hasTag(t, "highway", ["primary", "primary_link"]) ? { stroke: "#f7b56b", strokeWidth: 7, z: 50 } : undefined) },
  { name: "trunk", match: (t) => (hasTag(t, "highway", ["trunk", "trunk_link"]) ? { stroke: "#e8823a", strokeWidth: 8, z: 60 } : undefined) },
  { name: "motorway", match: (t) => (hasTag(t, "highway", ["motorway", "motorway_link"]) ? { stroke: "#ff8c8c", strokeWidth: 9, z: 70 } : undefined) },
  { name: "waterway", match: (t) => (hasTag(t, "waterway", ["river", "stream", "canal", "drain"]) ? { stroke: "#9cc8e0", strokeWidth: t.waterway === "river" ? 3 : 1.5, z: 15 } : undefined) },
  { name: "railway: disused", match: (t) => (hasTag(t, "railway", ["disused", "abandoned", "razed", "dismantled"]) ? { stroke: "#9a9a9a", strokeWidth: 1, strokeOpacity: 0.5, z: 75, strokeDasharray: "3,5" } : undefined) },
  { name: "railway: service", match: (t) => (hasTag(t, "railway", ["service", "yard", "siding"]) ? { stroke: "#9a9a9a", strokeWidth: 1, strokeOpacity: 0.7, z: 85 } : undefined) },
  { name: "railway: tram", match: (t) => (hasTag(t, "railway", ["tram", "light_rail", "monorail", "funicular", "narrow_gauge"]) ? { stroke: "#5a5a5a", strokeWidth: 1.6, z: 86 } : undefined) },
  { name: "railway: subway", match: (t) => (hasTag(t, "railway", ["subway"]) ? { stroke: "#2b2b2b", strokeWidth: 2, casingColor: "#cfcfcf", casingWidth: 4.4, z: 87 } : undefined) },
  { name: "railway: rail", match: (t) => (hasTag(t, "railway", ["rail", "construction"]) ? { stroke: "#3a3a3a", strokeWidth: 1.4, casingColor: "#e6e6e6", casingWidth: 3.4, z: 88 } : undefined) },
  { name: "boundary", match: (t) => (hasTag(t, "boundary") ? { stroke: "#c0c0c0", strokeWidth: 1, z: 5, strokeDasharray: "4,4" } : undefined) },
];

const PLACE_FONT: Record<string, number> = {
  city: 20,
  town: 16,
  suburb: 14,
  village: 12,
  hamlet: 10,
  isolated_dwelling: 9,
};

/** Node labels. */
export function getPlaceLabel(tags: Tags): LabelStyle | undefined {
  if (!tags.place) return undefined;
  const fontSize = PLACE_FONT[tags.place] ?? 11;
  return {
    fontSize,
    fill: "#4a4a4a",
    dx: 4,
    dy: -4,
  };
}

/** Match a tag set against rules, returning the first match. */
export function matchRules<T>(rules: StyleRule<T>[], tags: Tags): T | undefined {
  for (const rule of rules) {
    const s = rule.match(tags);
    if (s) return s;
  }
  return undefined;
}

const STATION_RADIUS: Record<string, number> = {
  station: 4.5,
  halt: 2.2,
  tram_stop: 1.8,
  entrance: 1.8,
  stop_position: 1.5,
};

/** Marker style for a station/stop. Main stations are bigger; minor stops are small. */
export function stationMarker(kind: string, interchange: boolean): MarkerStyle {
  const base = STATION_RADIUS[kind] ?? 2;
  return {
    r: interchange ? base + 1.5 : base,
    fill: "#ffffff",
    stroke: interchange ? "#202020" : "#4a4a4a",
    strokeWidth: interchange ? 2.2 : 1.2,
  };
}

const STATION_FONT: Record<string, number> = {
  station: 13,
  halt: 11,
  tram_stop: 10,
  entrance: 10,
  stop_position: 9,
};

/** Label style for a station/stop name. */
export function getStationLabel(kind: string): LabelStyle {
  return {
    fontSize: STATION_FONT[kind] ?? 11,
    fill: "#333333",
    dx: 6,
    dy: -2,
  };
}
