import { readFileSync } from "node:fs";
import { extname } from "node:path";
import { OsmStore } from "../model/osmStore.js";
import type { OSMReader } from "../model/types.js";
import { OsmXmlParser } from "./osmXmlParser.js";
import { PbfParser } from "./pbfParser.js";

class StoreCollector implements OSMReader {
  constructor(readonly store = new OsmStore()) {}

  onNode(node: Parameters<OSMReader["onNode"]>[0]): void {
    this.store.addNode(node);
  }
  onWay(way: Parameters<OSMReader["onWay"]>[0]): void {
    this.store.addWay(way);
  }
  onRelation(rel: Parameters<OSMReader["onRelation"]>[0]): void {
    this.store.addRelation(rel);
  }
  onComplete(): void {}
}

/** Detect input format by extension and parse the file into an OsmStore. */
export async function parseOsmFile(filePath: string): Promise<OsmStore> {
  const ext = extname(filePath).toLowerCase();
  const collector = new StoreCollector();
  if (ext === ".osm" || ext === ".xml") {
    await new OsmXmlParser(collector).parseFile(filePath);
  } else if (ext === ".pbf" || ext === ".osm.pbf") {
    await new PbfParser(collector).parseFile(filePath);
  } else {
    // Try XML first, fall back to PBF magic bytes.
    const buf = readFileSync(filePath);
    if (buf.subarray(0, 4).toString("latin1") === "\u0000\u0000\u0000\u0000") {
      await new PbfParser(collector).parseFile(filePath);
    } else {
      await new OsmXmlParser(collector).parseFile(filePath);
    }
  }
  return collector.store;
}
