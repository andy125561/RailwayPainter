import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { OsmStore } from "../src/model/osmStore.js";
import { PbfParser } from "../src/io/pbfParser.js";
import { OsmXmlParser } from "../src/io/osmXmlParser.js";
import { buildGeometry } from "../src/geo/geometry.js";
import {
  collectRoutes,
  collectStations,
  routeColor,
  routeCountPerStation,
} from "../src/geo/transit.js";
import { matchRules, lineRules, isMainlineTrack } from "../src/style/style.js";
import { fitViewport, projectBounds } from "../src/geo/viewport.js";
import { renderSvg } from "../src/svg/renderer.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pbfPath = join(__dirname, "..", "data", "demo.osm.pbf");

async function loadStore(): Promise<OsmStore> {
  const store = new OsmStore();
  await new PbfParser({
    onNode: (n) => store.addNode(n),
    onWay: (w) => store.addWay(w),
    onRelation: (r) => store.addRelation(r),
    onComplete: () => {},
  }).parseFile(pbfPath);
  return store;
}

/** Count station markers, excluding the legend's swatch circles. */
function stationMarkerCount(svg: string): number {
  return [...svg.matchAll(/<circle ([^>]*)\/>/g)].filter((m) => !m[1].includes('cx="14.5"')).length;
}

describe("transit geometry", () => {
  it("collects stations with the right kinds", async () => {
    const store = await loadStore();
    const stations = collectStations(store);
    expect(stations.length).toBe(6);
    expect(stations.filter((s) => s.kind === "station").length).toBe(4);
    expect(stations.filter((s) => s.kind === "tram_stop").length).toBe(2);
  });

  it("assembles route relations into colored polylines", async () => {
    const store = await loadStore();
    const routes = collectRoutes(store);
    expect(routes.length).toBe(2);
    const metro = routes.find((r) => r.ref === "1");
    expect(metro).toBeDefined();
    expect(metro?.polylines[0].points.length).toBe(4);
    expect(metro?.color).toBe("#d64541"); // from colour tag
    const tram = routes.find((r) => r.ref === "T");
    expect(tram).toBeDefined();
    expect(tram?.polylines[0].points.length).toBe(3);
    expect(tram?.color).toBe(routeColor(tram!.tags)); // palette fallback
  });

  it("detects the interchange station shared by both routes", async () => {
    const store = await loadStore();
    const geometry = buildGeometry(store);
    const counts = routeCountPerStation(geometry.stations, geometry.routes);
    expect(counts.get(71)).toBe(2); // Central Exchange on metro + tram
    expect(counts.get(70)).toBe(1);
  });
});

describe("routeColor", () => {
  it("respects a hex colour tag first", () => {
    expect(routeColor({ colour: "#123456" })).toBe("#123456");
    expect(routeColor({ route_color: "#abcdef" })).toBe("#abcdef");
  });
  it("maps named colors", () => {
    expect(routeColor({ colour: "red" })).toBe("#d64541");
    expect(routeColor({ color: "blue" })).toBe("#2878b5");
  });
  it("falls back to a stable palette color", () => {
    const a = routeColor({ route: "subway", ref: "M" });
    const b = routeColor({ route: "subway", ref: "M" });
    expect(a).toBe(b);
  });
});

describe("railway style rules", () => {
  it("differentiates railway subtypes", () => {
    const rail = matchRules(lineRules, { railway: "rail" });
    expect(rail?.casingColor).toBeDefined();
    const subway = matchRules(lineRules, { railway: "subway" });
    expect(subway?.casingWidth).toBeGreaterThan(subway?.strokeWidth ?? 0);
    const disused = matchRules(lineRules, { railway: "disused" });
    expect(disused?.strokeDasharray).toBeDefined();
  });
});

describe("isMainlineTrack", () => {
  it("keeps main running lines", () => {
    expect(isMainlineTrack({ railway: "rail" })).toBe(true);
    expect(isMainlineTrack({ railway: "rail", usage: "main" })).toBe(true);
    expect(isMainlineTrack({ railway: "subway" })).toBe(true);
    expect(isMainlineTrack({ railway: "disused" })).toBe(true);
    expect(isMainlineTrack({})).toBe(true);
  });

  it("drops yard / siding / turnout and non-main usage", () => {
    expect(isMainlineTrack({ railway: "service" })).toBe(false);
    expect(isMainlineTrack({ railway: "rail", service: "yard" })).toBe(false);
    expect(isMainlineTrack({ railway: "rail", service: "siding" })).toBe(false);
    expect(isMainlineTrack({ railway: "rail", service: "crossover" })).toBe(false);
    expect(isMainlineTrack({ railway: "rail", usage: "industrial" })).toBe(false);
  });
});

describe("transit rendering", () => {
  it("renders transit-only output with stations, routes and legend", async () => {
    const store = await loadStore();
    const geometry = buildGeometry(store);
    const pts: { lat: number; lon: number }[] = [];
    for (const r of geometry.routes) for (const pl of r.polylines) pts.push(...pl.points);
    for (const s of geometry.stations) pts.push(s.node);
    for (const l of geometry.lines) if (l.tags.railway) pts.push(...l.line.points);
    const viewport = fitViewport(projectBounds(pts), 800, 600, 10);
    const svg = renderSvg(geometry, viewport, { transit: true });

    expect(svg).toContain("#d64541"); // metro route color
    expect(svg).toContain("Central Exchange");
    expect(svg).toContain("交通图例");
    // transit mode must not contain landuse/water fills or roads
    expect(svg).not.toContain("#aad3df"); // water fill
    expect(svg).not.toContain("stroke=\"#f7b56b\""); // primary road
  });

  it("renders station markers for stations and stops", async () => {
    const store = await loadStore();
    const geometry = buildGeometry(store);
    const pts: { lat: number; lon: number }[] = [];
    for (const s of geometry.stations) pts.push(s.node);
    const viewport = fitViewport(projectBounds(pts), 400, 400, 10);
    const svg = renderSvg(geometry, viewport);
    expect((svg.match(/<circle /g) ?? []).length).toBe(6);
  });

  it("renders the colored double-track in transit mode", async () => {
    const store = await loadStore();
    const geometry = buildGeometry(store);
    const pts: { lat: number; lon: number }[] = [];
    for (const r of geometry.routes) for (const pl of r.polylines) pts.push(...pl.points);
    for (const l of geometry.lines) if (l.tags.railway) pts.push(...l.line.points);
    const viewport = fitViewport(projectBounds(pts), 800, 600, 10);
    const svg = renderSvg(geometry, viewport, { transit: true });

    // tram (no layer tags) keeps the default double-track widths
    expect(svg).toContain('stroke="#d64541" stroke-width="4"');
    expect(svg).toContain('stroke="#ffffff" stroke-width="2.6"');
    expect(svg).toContain('stroke="#2b2b2b" stroke-width="1.3"');
    // ... and its plain subway casing is no longer drawn as a path
    expect(svg).not.toContain('<path stroke="#cfcfcf"');
    // non-route rail way (107) still rendered with the contrast casing
    expect(svg).toContain('stroke="#c9c9c9"');
  });

  it("annotates elevated (thicker) and underground (lighter) segments", async () => {
    const store = await loadStore();
    const geometry = buildGeometry(store);
    const pts: { lat: number; lon: number }[] = [];
    for (const r of geometry.routes) for (const pl of r.polylines) pts.push(...pl.points);
    const viewport = fitViewport(projectBounds(pts), 800, 600, 10);
    const svg = renderSvg(geometry, viewport, { transit: true });

    // underground segment (tunnel=yes, layer=-1): thinner + faded
    expect(svg).toContain('stroke="#d64541" stroke-width="3.2"');
    expect(svg).toContain('stroke="#d64541" stroke-width="3.2" fill="none" stroke-opacity="0.5"');
    // elevated segment (bridge=yes, layer=1): thicker
    expect(svg).toContain('stroke="#d64541" stroke-width="5"');
  });

  it("filters out stop positions / entrances in transit mode by default", () => {
    const store = new OsmStore();
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: { railway: "station", name: "Main" } });
    store.addNode({ id: 2, lat: 46.5, lon: 6.51, tags: { public_transport: "stop_position", name: "Main" } });
    store.addNode({ id: 3, lat: 46.6, lon: 6.6, tags: { railway: "station", name: "Other" } });
    const geometry = buildGeometry(store);
    const bounds = [{ lat: 46.5, lon: 6.5 }, { lat: 46.6, lon: 6.6 }];
    const viewport = fitViewport(projectBounds(bounds), 800, 600, 10);

    const transitSvg = renderSvg(geometry, viewport, { transit: true });
    expect(stationMarkerCount(transitSvg)).toBe(2);

    const allSvg = renderSvg(geometry, viewport, { stations: "all" });
    expect(stationMarkerCount(allSvg)).toBe(3);
  });

  it("mainlineOnly collapses the mainline into a single route line", () => {
    const store = new OsmStore();
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: {} });
    store.addNode({ id: 2, lat: 46.5, lon: 6.6, tags: {} });
    store.addNode({ id: 3, lat: 46.51, lon: 6.5, tags: {} });
    store.addNode({ id: 4, lat: 46.51, lon: 6.6, tags: {} });
    store.addWay({ id: 100, refs: [1, 2], tags: { railway: "rail" } }); // mainline (route member)
    store.addWay({ id: 101, refs: [3, 4], tags: { railway: "rail", service: "yard" } }); // yard track
    store.addRelation({ id: 99, tags: { type: "route", route: "railway", ref: "M" }, members: [{ type: "way", ref: 100, role: "" }] });
    const geometry = buildGeometry(store);
    const viewport = fitViewport(projectBounds([{ lat: 46.5, lon: 6.5 }, { lat: 46.51, lon: 6.6 }]), 600, 400, 10);
    const svg = renderSvg(geometry, viewport, { mainlineOnly: true });

    // no casing/core double-stroke; the mainline is ONE merged line (#37474f)
    expect((svg.match(/<path stroke="#3a3a3a"/g) ?? []).length).toBe(0);
    expect((svg.match(/<path stroke="#37474f" stroke-width="1.3"/g) ?? []).length).toBe(1);
  });

  it("draws a depot outer contour and lays running lines out separately", () => {
    const store = new OsmStore();
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: {} });
    store.addNode({ id: 2, lat: 46.5, lon: 6.6, tags: {} });
    store.addNode({ id: 3, lat: 46.51, lon: 6.5, tags: {} });
    store.addNode({ id: 4, lat: 46.51, lon: 6.51, tags: {} });
    store.addNode({ id: 5, lat: 46.52, lon: 6.5, tags: {} });
    store.addNode({ id: 6, lat: 46.52, lon: 6.51, tags: {} });
    store.addNode({ id: 7, lat: 46.53, lon: 6.5, tags: {} });
    store.addNode({ id: 8, lat: 46.53, lon: 6.51, tags: {} });
    store.addNode({ id: 9, lat: 46.54, lon: 6.5, tags: {} });
    // mainline (route member)
    store.addWay({ id: 100, refs: [1, 2], tags: { railway: "rail" } });
    store.addRelation({ id: 99, tags: { type: "route", route: "railway", ref: "M" }, members: [{ type: "way", ref: 100, role: "" }] });
    // running line (走行�? tying the fan to the mainline at node 1
    store.addWay({ id: 101, refs: [1, 3], tags: { railway: "rail", service: "yard" } });
    // dense internal fan (never touches the mainline)
    store.addWay({ id: 102, refs: [3, 4], tags: { railway: "service" } });
    store.addWay({ id: 103, refs: [3, 5], tags: { railway: "service" } });
    store.addWay({ id: 104, refs: [4, 6], tags: { railway: "service" } });
    store.addWay({ id: 105, refs: [5, 7], tags: { railway: "service" } });
    store.addWay({ id: 106, refs: [6, 8], tags: { railway: "service" } });
    store.addWay({ id: 107, refs: [7, 8], tags: { railway: "service" } });
    store.addWay({ id: 108, refs: [8, 9], tags: { railway: "service" } });
    const geometry = buildGeometry(store);
    const viewport = fitViewport(projectBounds([{ lat: 46.5, lon: 6.5 }, { lat: 46.54, lon: 6.6 }]), 600, 400, 10);
    const svg = renderSvg(geometry, viewport, { mainlineOnly: true });

    // depot footprint appears, individual yard tracks gone, mainline single line
    expect(svg).toContain('<path fill="#ece6db"');
    expect((svg.match(/<path stroke="#3a3a3a"/g) ?? []).length).toBe(0);
    // running line is laid out separately as a thin dashed line
    expect(svg).toContain('stroke="#a99f8e"');
  });

  it("renders tracks as smooth curves in transit mode by default", async () => {
    const store = await loadStore();
    const geometry = buildGeometry(store);
    const pts: { lat: number; lon: number }[] = [];
    for (const r of geometry.routes) for (const pl of r.polylines) pts.push(...pl.points);
    const viewport = fitViewport(projectBounds(pts), 800, 600, 10);

    const smooth = renderSvg(geometry, viewport, { transit: true });
    expect(smooth).toContain('stroke="#d64541" stroke-width="4"'); // color underlay
    expect(smooth).toMatch(/stroke="#d64541" stroke-width="4"[^>]*d="M[^"]+ C/);

    const straight = renderSvg(geometry, viewport, { transit: true, smooth: false });
    expect(straight).toMatch(/stroke="#d64541" stroke-width="4"[^>]*d="M[^"]+ L/);
  });

  it("merges contiguous same-layer route segments into one aligned path", () => {
    const store = new OsmStore();
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: {} });
    store.addNode({ id: 2, lat: 46.5005, lon: 6.51, tags: {} });
    store.addNode({ id: 3, lat: 46.5005, lon: 6.52, tags: {} });
    store.addNode({ id: 4, lat: 46.5, lon: 6.53, tags: {} });
    store.addWay({ id: 10, refs: [1, 2], tags: { railway: "subway" } });
    store.addWay({ id: 11, refs: [2, 3, 4], tags: { railway: "subway" } });
    store.addRelation({ id: 99, tags: { type: "route", route: "subway", ref: "9" }, members: [{ type: "way", ref: 10, role: "" }, { type: "way", ref: 11, role: "" }] });
    const geometry = buildGeometry(store);
    const viewport = fitViewport(projectBounds([{ lat: 46.5, lon: 6.5 }, { lat: 46.5005, lon: 6.53 }]), 800, 600, 10);
    const svg = renderSvg(geometry, viewport, { transit: true });

    // ref "9" -> palette index 9 -> #2b5876; merged into a single color underlay path
    expect((svg.match(/<path stroke="#2b5876" stroke-width="4"/g) ?? []).length).toBe(1);
    // ... and the merged path is one continuous smooth curve through all 4 points
    expect(svg).toMatch(/stroke="#2b5876" stroke-width="4"[^>]*d="M[^"]+ C[^"]+ C[^"]+ C[^"]+"/);
  });

  it("simplifies a double-track depot area into one mainline, hull and running lines", async () => {
    const store = new OsmStore();
    await new OsmXmlParser({
      onNode: (n) => store.addNode(n),
      onWay: (w) => store.addWay(w),
      onRelation: (r) => store.addRelation(r),
      onComplete: () => {},
    }).parseFile(join(__dirname, "..", "data", "depot.osm"));
    const geometry = buildGeometry(store);
    const pts: { lat: number; lon: number }[] = [];
    for (const r of geometry.routes) for (const pl of r.polylines) pts.push(...pl.points);
    const viewport = fitViewport(projectBounds(pts), 800, 600, 10);
    const svg = renderSvg(geometry, viewport, { mainlineOnly: true });

    // exactly one merged mainline line
    expect((svg.match(/<path stroke="#37474f" stroke-width="1.3"/g) ?? []).length).toBe(1);
    // running line laid out separately, thin
    expect(svg).toContain('stroke="#a99f8e"');
    // depot fan footprint
    expect(svg).toContain('<path fill="#ece6db"');
    // no casing/core double-stroke on any base rail
    expect((svg.match(/<path stroke="#3a3a3a"/g) ?? []).length).toBe(0);
  });

  it("renders the mainline as one continuous line with elevated casing", () => {
    const store = new OsmStore();
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: {} });
    store.addNode({ id: 2, lat: 46.5005, lon: 6.51, tags: {} });
    store.addNode({ id: 3, lat: 46.5005, lon: 6.52, tags: {} });
    store.addNode({ id: 4, lat: 46.5, lon: 6.53, tags: {} });
    store.addWay({ id: 10, refs: [1, 2], tags: { railway: "rail" } }); // ground
    store.addWay({ id: 11, refs: [2, 3, 4], tags: { railway: "rail", bridge: "yes", layer: "1" } }); // elevated
    store.addRelation({ id: 99, tags: { type: "route", route: "railway", ref: "M" }, members: [{ type: "way", ref: 10, role: "" }, { type: "way", ref: 11, role: "" }] });
    const geometry = buildGeometry(store);
    const viewport = fitViewport(projectBounds([{ lat: 46.5, lon: 6.5 }, { lat: 46.5005, lon: 6.53 }]), 800, 600, 10);
    const svg = renderSvg(geometry, viewport, { mainlineOnly: true, layers: true });

    // ONE continuous core line for the whole route
    expect((svg.match(/<path stroke="#37474f" stroke-width="1.3"/g) ?? []).length).toBe(1);
    // elevated section gets a wider casing underlay (thicker on both sides)
    expect(svg).toContain('stroke="#37474f" stroke-width="2.625"');
    // layers are OFF by default in mainline-only
    const flat = renderSvg(geometry, viewport, { mainlineOnly: true });
    expect(flat).not.toContain('stroke="#37474f" stroke-width="2.625"');
    expect((flat.match(/<path stroke="#37474f" stroke-width="1.3"/g) ?? []).length).toBe(1);
  });

  it("collapses parallel tracks into one corridor line", () => {
    const store = new OsmStore();
    // two parallel mainline tracks (double-track), both in the route
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: {} });
    store.addNode({ id: 2, lat: 46.5, lon: 6.6, tags: {} });
    store.addNode({ id: 3, lat: 46.5003, lon: 6.5, tags: {} }); // ~33m south
    store.addNode({ id: 4, lat: 46.5003, lon: 6.6, tags: {} });
    store.addWay({ id: 100, refs: [1, 2], tags: { railway: "rail" } });
    store.addWay({ id: 101, refs: [3, 4], tags: { railway: "rail" } }); // parallel twin
    store.addRelation({ id: 99, tags: { type: "route", route: "railway", ref: "M" }, members: [{ type: "way", ref: 100, role: "" }, { type: "way", ref: 101, role: "" }] });
    const geometry = buildGeometry(store);
    const viewport = fitViewport(projectBounds([{ lat: 46.5, lon: 6.5 }, { lat: 46.5006, lon: 6.6 }]), 600, 400, 10);

    // collapse: the twin is within 60m and mostly parallel -> one core line
    const collapsed = renderSvg(geometry, viewport, { mainlineOnly: true });
    expect((collapsed.match(/<path stroke="#37474f" stroke-width="1.3"/g) ?? []).length).toBe(1);

    // no-collapse: both tracks drawn
    const full = renderSvg(geometry, viewport, { mainlineOnly: true, collapse: false });
    expect((full.match(/<path stroke="#37474f" stroke-width="1.3"/g) ?? []).length).toBe(2);
  });

  it("de-duplicates same-named labels that overlap", () => {
    const store = new OsmStore();
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: { railway: "station", name: "Same Stop" } });
    store.addNode({ id: 2, lat: 46.5, lon: 6.5, tags: { railway: "station", name: "Same Stop" } });
    store.addNode({ id: 3, lat: 46.5, lon: 6.5, tags: { railway: "halt", name: "Same Stop" } });
    store.addNode({ id: 4, lat: 46.6, lon: 6.6, tags: { railway: "halt", name: "Elsewhere" } });
    const geometry = buildGeometry(store);
    const viewport = fitViewport(projectBounds([{ lat: 46.5, lon: 6.5 }, { lat: 46.6, lon: 6.6 }]), 800, 600, 10);
    const svg = renderSvg(geometry, viewport);
    // exactly one label survives despite three overlapping candidates
    expect(svg.match(/Same Stop/g) ?? []).toHaveLength(1);
    expect(svg).toContain(">Elsewhere</text>");
  });

  it("keeps labels that do not overlap", () => {
    const store = new OsmStore();
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: { railway: "station", name: "One" } });
    store.addNode({ id: 2, lat: 46.6, lon: 6.6, tags: { railway: "station", name: "Two" } });
    const geometry = buildGeometry(store);
    const viewport = fitViewport(projectBounds([{ lat: 46.5, lon: 6.5 }, { lat: 46.6, lon: 6.6 }]), 800, 600, 10);
    const svg = renderSvg(geometry, viewport);
    expect(svg).toContain(">One</text>");
    expect(svg).toContain(">Two</text>");
  });

  it("prefers the station label over a same-position place label", () => {
    const store = new OsmStore();
    store.addNode({ id: 1, lat: 46.5, lon: 6.5, tags: { railway: "station", name: "Central" } });
    store.addNode({ id: 2, lat: 46.5, lon: 6.5, tags: { place: "town", name: "Central" } });
    store.addNode({ id: 3, lat: 46.6, lon: 6.6, tags: { place: "suburb", name: "Outskirts" } });
    const geometry = buildGeometry(store);
    const viewport = fitViewport(projectBounds([{ lat: 46.5, lon: 6.5 }, { lat: 46.6, lon: 6.6 }]), 800, 600, 10);
    const svg = renderSvg(geometry, viewport);
    expect(svg.match(/Central/g) ?? []).toHaveLength(1);
    expect(svg).toContain(">Outskirts</text>");
  });
});
