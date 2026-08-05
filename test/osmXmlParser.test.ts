import { describe, it, expect } from "vitest";
import { writeFileSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { OsmXmlParser } from "../src/io/osmXmlParser.js";
import type { OSMReader } from "../src/model/types.js";
import { OsmStore } from "../src/model/osmStore.js";
import { buildGeometry } from "../src/geo/geometry.js";
import { projectBounds, fitViewport } from "../src/geo/viewport.js";
import { renderSvg } from "../src/svg/renderer.js";

const MINI_OSM = `<?xml version="1.0" encoding="UTF-8"?>
<osm version="0.6">
  <node id="1" lat="46.5" lon="6.6"><tag k="place" v="village"/><tag k="name" v="Tiny"/></node>
  <node id="2" lat="46.51" lon="6.61"/>
  <node id="3" lat="46.52" lon="6.62"/>
  <node id="4" lat="46.53" lon="6.63"/>
  <way id="100">
    <nd ref="1"/><nd ref="2"/><nd ref="3"/><nd ref="4"/>
    <tag k="highway" v="residential"/>
  </way>
</osm>`;

function parseXmlToStore(xml: string): Promise<OsmStore> {
  const store = new OsmStore();
  const reader: OSMReader = {
    onNode: (n) => store.addNode(n),
    onWay: (w) => store.addWay(w),
    onRelation: (r) => store.addRelation(r),
    onComplete: () => {},
  };
  const file = join(tmpdir(), `osm2svg-${Date.now()}-${Math.random().toString(36).slice(2)}.osm`);
  writeFileSync(file, xml, "utf8");
  return new OsmXmlParser(reader).parseFile(file).then(() => {
    unlinkSync(file);
    return store;
  });
}

describe("OsmXmlParser", () => {
  it("parses nodes, ways, tags", async () => {
    const store = await parseXmlToStore(MINI_OSM);
    expect(store.nodes.size).toBe(4);
    expect(store.nodes.get(1)?.tags).toEqual({ place: "village", name: "Tiny" });
    expect(store.ways.get(100)?.refs).toEqual([1, 2, 3, 4]);
    expect(store.ways.get(100)?.tags.highway).toBe("residential");
  });
});

describe("buildGeometry", () => {
  it("produces a line for a highway and a label for a place", async () => {
    const store = await parseXmlToStore(MINI_OSM);
    const geometry = buildGeometry(store);
    expect(geometry.lines).toHaveLength(1);
    expect(geometry.lines[0].tags.highway).toBe("residential");
    expect(geometry.places).toHaveLength(1);
    expect(geometry.places[0].node.tags.name).toBe("Tiny");
  });
});

describe("viewport + render", () => {
  it("fits bounds and emits a valid SVG document", async () => {
    const store = await parseXmlToStore(MINI_OSM);
    const geometry = buildGeometry(store);
    const pts: { lat: number; lon: number }[] = [];
    for (const l of geometry.lines) pts.push(...l.line.points);
    const bounds = projectBounds(pts);
    const viewport = fitViewport(bounds, 500, 400, 10);
    const svg = renderSvg(geometry, viewport, { labels: true });
    expect(svg).toContain("<svg");
    expect(svg).toContain("Tiny");
    expect(svg).toContain("stroke=\"#ffffff\"");
    expect(svg).toContain("</svg>");
  });
});
