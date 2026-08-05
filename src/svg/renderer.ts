import type { GeometryResult, Polygon, Polyline, Point } from "../geo/geometry.js";
import type { Station } from "../geo/transit.js";
import type { Viewport } from "../geo/viewport.js";
import { toSvg } from "../geo/viewport.js";
import { project } from "../geo/mercator.js";
import { routeCountPerStation, isTransitLineTags, railLayerFactors, significantStation, buildLayerRuns, mergeSegments, type Route, type RouteSegment } from "../geo/transit.js";
import { simplifyMainlineOnly } from "../geo/depots.js";
import { collapseParallelTracks } from "../geo/collapse.js";
import {
  areaRules,
  lineRules,
  matchRules,
  getPlaceLabel,
  getStationLabel,
  stationMarker,
  type FillStyle,
  type LineStyle,
} from "../style/style.js";

const svgEscape = (s: string): string =>
  s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

/** Mainline-only mode: single color for the merged rail network. */
const MAINLINE_COLOR = "#37474f";

function fmt(n: number): string {
  return Number.isInteger(n) ? String(n) : String(Math.round(n * 1000) / 1000);
}

function projectToSvg(p: Point, viewport: Viewport): [number, number] {
  const { x, y } = project(p.lon, p.lat);
  return toSvg(viewport, x, y);
}

/** Build a path 'd' string for a set of rings (outer + holes). */
function ringsToPathData(rings: { points: Point[] }[], viewport: Viewport): string {
  const parts: string[] = [];
  for (const ring of rings) {
    const pts = ring.points.map((p) => projectToSvg(p, viewport));
    if (pts.length < 3) continue;
    let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
    for (let i = 1; i < pts.length; i++) {
      d += ` L${fmt(pts[i][0])} ${fmt(pts[i][1])}`;
    }
    d += " Z";
    parts.push(d);
  }
  return parts.join(" ");
}

function polylineToPathData(line: Polyline, viewport: Viewport): string {
  const pts = line.points.map((p) => projectToSvg(p, viewport));
  if (pts.length === 0) return "";
  let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 1; i < pts.length; i++) {
    d += ` L${fmt(pts[i][0])} ${fmt(pts[i][1])}`;
  }
  return d;
}

/**
 * Catmull-Rom spline through the projected points, converted to cubic Bezier
 * commands so tracks render as smooth curves instead of jagged polylines.
 * Control points are clamped to the segment bounding box so a tiny segment
 * next to a long one cannot overshoot and create a loop ("结").
 */
function polylineToSmoothPath(line: Polyline, viewport: Viewport): string {
  const pts = line.points.map((p) => projectToSvg(p, viewport));
  if (pts.length < 3) return polylineToPathData(line, viewport);
  let d = `M${fmt(pts[0][0])} ${fmt(pts[0][1])}`;
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)];
    const p1 = pts[i];
    const p2 = pts[i + 1];
    const p3 = pts[Math.min(pts.length - 1, i + 2)];
    const minX = Math.min(p1[0], p2[0]);
    const maxX = Math.max(p1[0], p2[0]);
    const minY = Math.min(p1[1], p2[1]);
    const maxY = Math.max(p1[1], p2[1]);
    const clamp = (v: number, lo: number, hi: number) => Math.max(lo, Math.min(hi, v));
    const c1x = clamp(p1[0] + (p2[0] - p0[0]) / 6, minX, maxX);
    const c1y = clamp(p1[1] + (p2[1] - p0[1]) / 6, minY, maxY);
    const c2x = clamp(p2[0] - (p3[0] - p1[0]) / 6, minX, maxX);
    const c2y = clamp(p2[1] - (p3[1] - p1[1]) / 6, minY, maxY);
    d += ` C${fmt(c1x)} ${fmt(c1y)} ${fmt(c2x)} ${fmt(c2y)} ${fmt(p2[0])} ${fmt(p2[1])}`;
  }
  return d;
}

function fillAttrs(style: FillStyle): string {
  const parts: string[] = [`fill="${style.fill}"`];
  if (style.fillOpacity !== undefined) parts.push(`fill-opacity="${style.fillOpacity}"`);
  if (style.stroke) parts.push(`stroke="${style.stroke}"`);
  if (style.strokeWidth !== undefined) parts.push(`stroke-width="${style.strokeWidth}"`);
  return parts.join(" ");
}

function lineAttrs(style: LineStyle): string {
  const parts: string[] = [
    `stroke="${style.stroke}"`,
    `stroke-width="${fmt(style.strokeWidth)}"`,
    `fill="none"`,
  ];
  if (style.strokeOpacity !== undefined) parts.push(`stroke-opacity="${style.strokeOpacity}"`);
  if (style.strokeDasharray) parts.push(`stroke-dasharray="${style.strokeDasharray}"`);
  if (style.lineCap) parts.push(`stroke-linecap="${style.lineCap}"`);
  if (style.lineJoin) parts.push(`stroke-linejoin="${style.lineJoin}"`);
  return parts.join(" ");
}

/** Emit a casing path beneath the main stroke when the style asks for it. */
function emitLine(lines: string[], polyline: Polyline, style: LineStyle, viewport: Viewport, smooth = false): void {
  const d = smooth ? polylineToSmoothPath(polyline, viewport) : polylineToPathData(polyline, viewport);
  if (!d) return;
  if (style.casingColor !== undefined && style.casingWidth !== undefined) {
    const casing = {
      ...style,
      stroke: style.casingColor,
      strokeWidth: style.casingWidth,
      strokeOpacity: style.strokeOpacity ?? 0.9,
    };
    lines.push(`<path ${lineAttrs(casing)} d="${d}"/>`);
  }
  lines.push(`<path ${lineAttrs(style)} d="${d}"/>`);
}

interface LabelCandidate {
  text: string;
  x: number;
  y: number;
  fontSize: number;
  fontWeight: string;
  fill: string;
  /** Lower draws first (more important). */
  priority: number;
}

/** Rough text width: CJK glyphs are ~1em, ASCII ~0.62em. */
function textWidth(text: string, fontSize: number): number {
  let w = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    const wide = (code >= 0x2e80 && code <= 0x9fff) || (code >= 0xf900 && code <= 0xfaff) || code >= 0xff00;
    w += wide ? 1.0 : 0.62;
  }
  return w * fontSize;
}

function labelBox(c: LabelCandidate, pad: number): { l: number; t: number; r: number; b: number } {
  const w = textWidth(c.text, c.fontSize);
  return {
    l: c.x - pad,
    t: c.y - c.fontSize - pad,
    r: c.x + w + pad,
    b: c.y + c.fontSize * 0.25 + pad,
  };
}

function boxesOverlap(a: LabelCandidate, b: LabelCandidate, pad: number): boolean {
  const aa = labelBox(a, pad);
  const bb = labelBox(b, pad);
  return aa.l < bb.r && aa.r > bb.l && aa.t < bb.b && aa.b > bb.t;
}

/** Greedy label placement: priority order, skipping overlapping boxes. */
function dedupeLabels(cands: LabelCandidate[]): LabelCandidate[] {
  const sorted = cands
    .slice()
    .sort((a, b) => a.priority - b.priority || b.fontSize - a.fontSize);
  const accepted: LabelCandidate[] = [];
  for (const c of sorted) {
    if (accepted.some((a) => boxesOverlap(a, c, 4))) continue;
    accepted.push(c);
  }
  return accepted;
}

const STATION_PRIORITY: Record<string, number> = {
  station: 0,
  halt: 1,
  tram_stop: 2,
  stop_position: 3,
  entrance: 4,
};

/** Collect place + station labels and render them with de-duplication. */
function renderLabels(
  lines: string[],
  geometry: GeometryResult,
  viewport: Viewport,
  transit: boolean,
  labels: boolean,
  stations: Station[],
): void {
  const cands: LabelCandidate[] = [];
  if (!transit && labels) {
    for (const place of geometry.places) {
      const s = getPlaceLabel(place.node.tags);
      if (!s) continue;
      const name = place.node.tags.name;
      if (!name) continue;
      const [sx, sy] = projectToSvg(place.node, viewport);
      cands.push({ text: name, x: sx + s.dx, y: sy + s.dy, fontSize: s.fontSize, fontWeight: s.fontWeight ?? "normal", fill: s.fill, priority: 5 });
    }
  }
  for (const station of stations) {
    const name = station.node.tags.name;
    if (!name) continue;
    const s = getStationLabel(station.kind);
    const [sx, sy] = projectToSvg(station.node, viewport);
    cands.push({ text: name, x: sx + s.dx, y: sy + s.dy, fontSize: s.fontSize, fontWeight: s.fontWeight ?? "normal", fill: s.fill, priority: STATION_PRIORITY[station.kind] ?? 5 });
  }
  for (const c of dedupeLabels(cands)) {
    lines.push(
      `<text x="${fmt(c.x)}" y="${fmt(c.y)}" font-size="${c.fontSize}" font-family="仿宋_GB2312" fill="${c.fill}">${svgEscape(c.text)}</text>`,
    );
  }
}

export interface RenderOptions {
  /** Background color of the canvas. */
  background?: string;
  /** Add a scale bar and a north arrow. */
  decorate?: boolean;
  /** Include place name labels. */
  labels?: boolean;
  /** Render only transit layers (railways, routes, stations). */
  transit?: boolean;
  /** Add the transit legend box. */
  legend?: boolean;
  /**
   * Which stations to mark/label.
   * - "all": every station, halt, tram stop, stop position and entrance.
   * - "significant": only station/halt/tram_stop (default in transit mode).
   */
  stations?: "all" | "significant";
  /** Drop yard/siding/turnout tracks, keeping only mainlines (large-scale maps). */
  mainlineOnly?: boolean;
  /**
   * Render tracks as smooth Catmull-Rom curves instead of polylines.
   * Defaults to true in transit mode, false otherwise.
   */
  smooth?: boolean;
  /** Show elevated (thicker) / underground (lighter) layer styling. */
  layers?: boolean;
  /** Collapse close parallel tracks into single corridor lines (mainline-only). */
  collapse?: boolean;
}

/**
 * Render geometry into a complete standalone SVG document string.
 */
export function renderSvg(geometry: GeometryResult, viewport: Viewport, options: RenderOptions = {}): string {
  const transit = options.transit === true;
  const background = options.background ?? (transit ? "#ffffff" : "#f8f4ee");
  const lines: string[] = [];

  lines.push(
    `<svg xmlns="http://www.w3.org/2000/svg" width="${viewport.width}" height="${viewport.height}" viewBox="0 0 ${viewport.width} ${viewport.height}">`,
  );
  lines.push(`<rect width="${viewport.width}" height="${viewport.height}" fill="${background}"/>`);

  // --- Areas, drawn in z order.
  if (!transit) {
    const areas: { polygon: Polygon; style: FillStyle }[] = [];
    for (const item of geometry.polygons) {
      const style = matchRules(areaRules, item.tags);
      if (!style) continue;
      areas.push({ polygon: item.polygon, style });
    }
    areas.sort((a, b) => a.style.z - b.style.z);
    for (const { polygon, style } of areas) {
      const d = ringsToPathData([polygon.outer, ...polygon.inner], viewport);
      if (!d) continue;
      lines.push(`<path ${fillAttrs(style)} d="${d}"/>`);
    }
  }

  // --- Base lines, drawn in z order.
  const routeMemberWayIds = new Set<number>();
  for (const route of geometry.routes) {
    for (const id of route.memberWayIds) routeMemberWayIds.add(id);
  }
  const smooth = options.smooth ?? transit;

  // Mainline-only simplification: compute depot footprints and running lines
  // from ALL classic-rail ways, driven by the route relations (正线).
  const depotSimpl = options.mainlineOnly
    ? simplifyMainlineOnly(geometry.lines, geometry.routes)
    : { hulls: [], runningLines: [] as Polyline[] };

  // Mainline-only: dedupe mainline (train/railway) route ways into the single
  // physical network (one line) and the layer segments.
  let mainlineSegments: RouteSegment[] = [];
  let mainlineNetwork: Polyline[] = [];
  if (options.mainlineOnly) {
    const segByWay = new Map<number, RouteSegment>();
    for (const route of geometry.routes) {
      if (!isMainlineRoute(route.kind)) continue;
      for (const seg of route.segments) {
        if (seg.wayId !== undefined && !segByWay.has(seg.wayId)) segByWay.set(seg.wayId, seg);
      }
    }
    mainlineSegments = [...segByWay.values()];
    mainlineNetwork = mergeSegments(mainlineSegments.map((s) => s.line.points)).map((pts) => ({ points: pts }));
    // Collapse parallel double/triple tracks into single corridor lines.
    if (options.collapse !== false) {
      mainlineNetwork = collapseParallelTracks(mainlineNetwork, 60);
    }
  }

  for (const line of depotSimpl.runningLines) {
    emitLine(
      lines,
      line,
      { stroke: "#a99f8e", strokeWidth: 1.0, strokeOpacity: 0.9, z: 88, strokeDasharray: "4,3", lineCap: "round", lineJoin: "round" },
      viewport,
      smooth,
    );
  }
  for (const poly of depotSimpl.hulls) {
    const d = ringsToPathData([poly.outer, ...poly.inner], viewport);
    if (!d) continue;
    lines.push(
      `<path fill="#ece6db" stroke="#b3aa98" stroke-width="1" fill-opacity="0.6" d="${d}"/>`,
    );
  }

  const lineItems: { polyline: Polyline; style: LineStyle; tags: Record<string, string> }[] = [];
  for (const item of geometry.lines) {
    if (options.mainlineOnly) {
      // Railway handled specially (mainline via routes, fan hull, running thin).
      if (item.tags.railway) continue;
      if (transit) continue;
    } else {
      if (transit && !isTransitLineTags(item.tags)) continue;
      if (transit && item.wayId !== undefined && routeMemberWayIds.has(item.wayId)) continue;
    }
    const style = matchRules(lineRules, item.tags);
    if (!style) continue;
    lineItems.push({ polyline: item.line, style, tags: item.tags });
  }
  lineItems.sort((a, b) => a.style.z - b.style.z);
  for (const { polyline, style, tags } of lineItems) {
    // Higher-contrast casing on the white transit background.
    let s = transit && style.casingColor !== undefined ? { ...style, casingColor: "#c9c9c9" } : style;
    // Layer annotation: elevated thicker, underground lighter.
    if (tags.railway) {
      const { width, opacity } = railLayerFactors(tags);
      s = {
        ...s,
        strokeWidth: s.strokeWidth * width,
        strokeOpacity: (s.strokeOpacity ?? 1) * opacity,
      };
      if (s.casingWidth !== undefined) s.casingWidth *= width;
    }
    emitLine(lines, polyline, s, viewport, smooth && !!tags.railway);
  }

  // --- Route lines.
  const showLayers = options.layers ?? !options.mainlineOnly;
  if (options.mainlineOnly) {
    // 正线: one merged physical network line (deduped by way), with elevated
    // sections thicker and underground sections lighter.
    if (showLayers) {
      for (const run of buildLayerRuns(mainlineSegments)) {
        const { width, opacity } = run.factors;
        const isElevated = width > 1;
        const isUnderground = opacity < 1;
        if (!isElevated && !isUnderground) continue;
        const underlayWidth = 1.3 * width + 1.0;
        const underlayOpacity = isUnderground ? 0.22 : 0.6;
        emitLine(
          lines,
          run.line,
          { stroke: MAINLINE_COLOR, strokeWidth: underlayWidth, strokeOpacity: underlayOpacity, z: 94, lineCap: "round", lineJoin: "round" },
          viewport,
          smooth,
        );
      }
    }
    for (const polyline of mainlineNetwork) {
      emitLine(
        lines,
        polyline,
        { stroke: MAINLINE_COLOR, strokeWidth: 1.3, z: 95, lineCap: "round", lineJoin: "round" },
        viewport,
        smooth,
      );
    }
  } else if (transit) {
    // Colored double-track: color underlay -> white gap -> dark core.
    // Rendered per layer run so contiguous same-layer segments form one
    // continuous path (aligned joints, no bulges at every segment junction).
    for (const pass of ["color", "white", "core"] as const) {
      for (const route of geometry.routes) {
        for (const run of buildLayerRuns(route.segments)) {
          const { width, opacity } = run.factors;
          const stroke = pass === "color" ? route.color : pass === "white" ? "#ffffff" : "#2b2b2b";
          const sw = (pass === "color" ? 4 : pass === "white" ? 2.6 : 1.3) * (showLayers ? width : 1);
          emitLine(
            lines,
            run.line,
            { stroke, strokeWidth: sw, strokeOpacity: showLayers ? opacity : 1, z: 95 + (pass === "color" ? 0 : pass === "white" ? 1 : 2), lineCap: "round", lineJoin: "round" },
            viewport,
            smooth,
          );
        }
      }
    }
  } else {
    for (const route of geometry.routes) {
      for (const polyline of route.polylines) {
        emitLine(lines, polyline, { stroke: route.color, strokeWidth: 1.4, strokeOpacity: 0.9, z: 95, lineCap: "round", lineJoin: "round" }, viewport, smooth);
      }
    }
  }

  // --- Route ref labels (small colored tag at the longest segment midpoint).
  // In mainline-only mode the network is merged into one line, so per-route
  // refs are only meaningful when there are very few mainline routes.
  const mainlineRouteCount = options.mainlineOnly
    ? geometry.routes.filter((r) => isMainlineRoute(r.kind)).length
    : Infinity;
  const drawRouteTags = mainlineRouteCount <= 3;
  for (const route of geometry.routes) {
    if (options.mainlineOnly && !isMainlineRoute(route.kind)) continue;
    if (!drawRouteTags) continue;
    const label = route.ref || route.name;
    if (!label) continue;
    const seg = longestPolyline(route);
    if (!seg) continue;
    const [mx, my] = polylineMidpoint(seg, viewport);
    lines.push(...routeTag(route.color, label, mx, my));
  }

  // --- Station markers (filtered by the stations option).
  // In mainline-only mode only stations that are direct members of a mainline
  // (train/railway) route relation are shown; metro stations are removed.
  const showAllStations =
    options.stations === "all" || (options.stations === undefined && !transit);
  const mainlineStationIds = new Set<number>();
  if (options.mainlineOnly) {
    for (const route of geometry.routes) {
      if (isMainlineRoute(route.kind)) {
        // Direct stop-node members of the route relation...
        for (const id of route.nodeMemberIds) mainlineStationIds.add(id);
        // ...or stations that lie on the route's member ways.
        for (const id of route.stationIds) mainlineStationIds.add(id);
      }
    }
  }
  const stations = (showAllStations
    ? geometry.stations
    : geometry.stations.filter((s) => significantStation(s.kind))
  ).filter((s) => !options.mainlineOnly || mainlineStationIds.has(s.node.id));
  const interchange = routeCountPerStation(stations, geometry.routes);
  // Draw main stations first, then dedupe markers within a small radius so the
  // several nodes of one station (railway=station + railway=stop + ...) do not
  // stack as nested circles.
  const STATION_MARKER_PRIORITY: Record<string, number> = { station: 0, halt: 1, tram_stop: 2, entrance: 3, stop_position: 4 };
  const sortedStations = stations
    .slice()
    .sort((a, b) => (STATION_MARKER_PRIORITY[a.kind] ?? 5) - (STATION_MARKER_PRIORITY[b.kind] ?? 5));
  const acceptedMarkers: { x: number; y: number }[] = [];
  const MARKER_DEDUP_PX = 6;
  for (const station of sortedStations) {
    const marker = stationMarker(station.kind, (interchange.get(station.node.id) ?? 0) >= 2);
    const [sx, sy] = projectToSvg(station.node, viewport);
    if (acceptedMarkers.some((a) => Math.hypot(a.x - sx, a.y - sy) < MARKER_DEDUP_PX)) continue;
    acceptedMarkers.push({ x: sx, y: sy });
    lines.push(
      `<circle cx="${fmt(sx)}" cy="${fmt(sy)}" r="${marker.r}" fill="${marker.fill}" stroke="${marker.stroke}" stroke-width="${marker.strokeWidth}"/>`,
    );
  }

  // --- Labels (place + station), with overlap de-duplication.
  renderLabels(lines, geometry, viewport, transit, options.labels !== false, stations);

  if (options.decorate) {
    lines.push(...decorations(viewport));
  }
  if (options.legend || transit) {
    lines.push(...transitLegend(viewport, options.mainlineOnly === true));
  }

  lines.push(`</svg>`);
  return lines.join("\n");
}

/** Routes drawn as the single mainline in mainline-only mode. */
function isMainlineRoute(kind: Route["kind"]): boolean {
  return kind === "train" || kind === "railway";
}

function longestPolyline(route: Route): Polyline | undefined {
  let best: Polyline | undefined;
  let bestLen = 0;
  for (const pl of route.polylines) {
    if (pl.points.length > bestLen) {
      bestLen = pl.points.length;
      best = pl;
    }
  }
  return best;
}

function polylineMidpoint(line: Polyline, viewport: Viewport): [number, number] {
  const pts = line.points.map((p) => projectToSvg(p, viewport));
  const a = pts[0];
  const b = pts[pts.length - 1];
  return [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
}

/** A small rounded tag showing a route's ref, filled with the route color. */
function routeTag(color: string, label: string, x: number, y: number): string[] {
  const fontSize = 11;
  const padX = 4;
  const w = label.length * fontSize * 0.62 + padX * 2;
  const h = fontSize + 4;
  return [
    `<g transform="translate(${fmt(x - w / 2)} ${fmt(y - h / 2)})">`,
    `<rect width="${fmt(w)}" height="${fmt(h)}" rx="3" fill="${color}" stroke="#ffffff" stroke-width="1"/>`,
    `<text x="${fmt(w / 2)}" y="${fmt(h / 2 + fontSize * 0.34)}" text-anchor="middle" font-size="${fontSize}" font-family="仿宋_GB2312" fill="#ffffff">${svgEscape(label)}</text>`,
    `</g>`,
  ];
}

/** Simple north arrow and scale bar in the bottom-right corner. */
function decorations(viewport: Viewport): string[] {
  const x = viewport.width - 90;
  const y = viewport.height - 30;
  const scalePx = 60;
  const out: string[] = [];
  out.push(`<g transform="translate(${x} ${y})">`);
  out.push(`<rect x="0" y="0" width="${scalePx}" height="3" fill="#444"/>`);
  out.push(`<rect x="0" y="0" width="${scalePx / 2}" height="3" fill="#fff"/>`);
  out.push(`</g>`);
  return out;
}

/** Transit / mainline-only symbol legend in the bottom-left corner. */
function transitLegend(viewport: Viewport, mainlineOnly: boolean): string[] {
  const rows: { swatch: string; label: string }[] = mainlineOnly
    ? [
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#37474f" stroke-width="1.3"/>`, label: "正线" },
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#37474f" stroke-width="2.6" stroke-opacity="0.6"/><line x1="3" y1="7" x2="26" y2="7" stroke="#37474f" stroke-width="1.3"/>`, label: "高架/加粗" },
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#37474f" stroke-width="2.0" stroke-opacity="0.22"/><line x1="3" y1="7" x2="26" y2="7" stroke="#37474f" stroke-width="1.3"/>`, label: "地下/变浅" },
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#a99f8e" stroke-width="1.0" stroke-dasharray="4,3"/>`, label: "走行线" },
        { swatch: `<rect x="3" y="3" width="23" height="8" fill="#ece6db" stroke="#b3aa98" stroke-width="1"/>`, label: "车辆段" },
        { swatch: `<circle cx="14.5" cy="7" r="4.5" fill="#fff" stroke="#4a4a4a" stroke-width="1.2"/>`, label: "车站" },
      ]
    : [
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#e6e6e6" stroke-width="3.4"/><line x1="3" y1="7" x2="26" y2="7" stroke="#3a3a3a" stroke-width="1.4"/>`, label: "干线铁路" },
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#cfcfcf" stroke-width="4.4"/><line x1="3" y1="7" x2="26" y2="7" stroke="#2b2b2b" stroke-width="2"/>`, label: "地铁" },
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#5a5a5a" stroke-width="1.6"/>`, label: "有轨电车" },
        { swatch: `<circle cx="14.5" cy="7" r="6" fill="#fff" stroke="#202020" stroke-width="2.2"/>`, label: "换乘站" },
        { swatch: `<circle cx="14.5" cy="7" r="4.5" fill="#fff" stroke="#4a4a4a" stroke-width="1.2"/>`, label: "站点" },
        { swatch: `<circle cx="14.5" cy="7" r="1.8" fill="#fff" stroke="#4a4a4a" stroke-width="1.2"/>`, label: "停靠站" },
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#cfcfcf" stroke-width="5.2"/><line x1="3" y1="7" x2="26" y2="7" stroke="#2b2b2b" stroke-width="2.5"/>`, label: "高架/加粗" },
        { swatch: `<line x1="3" y1="7" x2="26" y2="7" stroke="#cfcfcf" stroke-width="3.4" stroke-opacity="0.5"/><line x1="3" y1="7" x2="26" y2="7" stroke="#2b2b2b" stroke-width="1.5" stroke-opacity="0.5"/>`, label: "地下/变浅" },
      ];
  const boxW = 132;
  const boxH = 24 + rows.length * 20 + 8;
  const x = 12;
  const y = viewport.height - boxH - 12;
  const out: string[] = [];
  out.push(`<g transform="translate(${x} ${y})">`);
  out.push(`<rect width="${boxW}" height="${boxH}" rx="4" fill="#ffffff" fill-opacity="0.92" stroke="#cccccc"/>`);
  out.push(`<text x="10" y="18" font-size="12" font-family="仿宋_GB2312" fill="#333">交通图例</text>`);
  rows.forEach((row, i) => {
    const ry = 30 + i * 20;
    out.push(`<g transform="translate(10 ${ry})">`);
    out.push(row.swatch);
    out.push(`<text x="34" y="10.5" font-size="11" font-family="仿宋_GB2312" fill="#444">${row.label}</text>`);
    out.push(`</g>`);
  });
  out.push(`</g>`);
  return out;
}
