import { describe, it, expect } from "vitest";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { dirname } from "node:path";
import { PbfParser } from "../src/io/pbfParser.js";
import { OsmStore } from "../src/model/osmStore.js";
import { buildGeometry } from "../src/geo/geometry.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const pbfPath = join(__dirname, "..", "data", "demo.osm.pbf");

function parsePbf(): Promise<OsmStore> {
  const store = new OsmStore();
  return new PbfParser({
    onNode: (n) => store.addNode(n),
    onWay: (w) => store.addWay(w),
    onRelation: (r) => store.addRelation(r),
    onComplete: () => {},
  })
    .parseFile(pbfPath)
    .then(() => store);
}

describe("PbfParser", () => {
  it("parses nodes, ways and relations from a PBF file", async () => {
    const store = await parsePbf();
    expect(store.nodes.size).toBe(55);
    expect(store.ways.size).toBe(25);
    expect(store.relations.size).toBe(3);
    const rel = store.relations.get(200);
    expect(rel?.tags.type).toBe("multipolygon");
    expect(rel?.members).toContainEqual({ type: "way", ref: 110, role: "outer" });
  });

  it("assembles multipolygon relations with holes", async () => {
    const store = await parsePbf();
    const geometry = buildGeometry(store);
    const meadow = geometry.polygons.find((p) => p.tags.landuse === "meadow");
    expect(meadow).toBeDefined();
    expect(meadow?.polygon.outer.points.length).toBe(5);
    expect(meadow?.polygon.inner.length).toBe(1);
  });
});
