import { createReadStream } from "node:fs";
import { pipeline } from "node:stream/promises";
import type { OSMNode, OSMRelation, OSMWay, OSMMember, OSMReader } from "../model/types.js";
import osmPbf from "osm-pbf-parser";

interface PbfRef {
  type: string;
  id: number;
  role: string;
}

interface PbfItem {
  type: "node" | "way" | "relation";
  id: number;
  lat?: number;
  lon?: number;
  refs?: number[];
  members?: PbfRef[];
  tags?: Record<string, string>;
}

/** Streaming parser for OSM PBF (.osm.pbf). */
export class PbfParser {
  constructor(private reader: OSMReader) {}

  parseFile(filePath: string): Promise<void> {
    const source = createReadStream(filePath);
    const parser = osmPbf();
    return new Promise((resolve, reject) => {
      parser.on("data", (items: PbfItem[]) => {
        for (const item of items) {
          this.emit(item);
        }
      });
      // Resolve only after all items have been emitted (the readable 'end'
      // event fires after 'data', unlike the writable 'finish'/pipeline).
      parser.on("end", () => {
        this.reader.onComplete();
        resolve();
      });
      parser.on("error", reject);
      pipeline(source, parser).catch(reject);
    });
  }

  private emit(item: PbfItem): void {
    if (item.type === "node") {
      const node: OSMNode = {
        id: item.id,
        lat: item.lat ?? 0,
        lon: item.lon ?? 0,
        tags: item.tags ?? {},
      };
      this.reader.onNode(node);
    } else if (item.type === "way") {
      const way: OSMWay = {
        id: item.id,
        refs: (item.refs as number[]) ?? [],
        tags: item.tags ?? {},
      };
      this.reader.onWay(way);
    } else if (item.type === "relation") {
      const members: OSMMember[] = (item.members ?? []).map((m) => ({
        type: (m.type === "node" || m.type === "relation" ? m.type : "way") as OSMMember["type"],
        ref: m.id,
        role: m.role ?? "",
      }));
      const rel: OSMRelation = { id: item.id, members, tags: item.tags ?? {} };
      this.reader.onRelation(rel);
    }
  }
}
