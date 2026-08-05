import { createReadStream } from "node:fs";
import sax from "sax";
import type { OSMNode, OSMRelation, OSMWay, OSMMember, Tags, OSMReader } from "../model/types.js";

interface XmlAttrs {
  [key: string]: string;
}

/**
 * Streaming parser for OSM XML (.osm). Memory friendly for large exports.
 * Invokes the supplied OSMReader callbacks as elements are closed.
 */
export class OsmXmlParser {
  private tags: Tags = {};
  private currentWay?: OSMWay;
  private currentRelation?: OSMRelation;
  private currentNode?: OSMNode;

  constructor(private reader: OSMReader) {}

  parseFile(filePath: string): Promise<void> {
    return new Promise((resolve, reject) => {
      const stream = createReadStream(filePath);
      stream.on("error", reject);

      const saxStream = sax.createStream(true, {
        trim: true,
        normalize: true,
        lowercase: false,
      });

      saxStream.on("error", (err: Error) => reject(err));
      saxStream.on("opentag", (node: { name: string; attributes: XmlAttrs }) => {
        this.onOpenTag(node.name, node.attributes);
      });
      saxStream.on("closetag", (name: string) => this.onCloseTag(name));
      saxStream.on("end", () => {
        this.reader.onComplete();
        resolve();
      });

      stream.pipe(saxStream);
    });
  }

  private onOpenTag(name: string, attrs: XmlAttrs): void {
    switch (name) {
      case "node":
        this.currentNode = {
          id: Number(attrs.id),
          lat: Number(attrs.lat),
          lon: Number(attrs.lon),
          tags: {},
        };
        this.tags = {};
        break;
      case "way":
        this.currentWay = { id: Number(attrs.id), refs: [], tags: {} };
        this.tags = {};
        break;
      case "relation":
        this.currentRelation = { id: Number(attrs.id), members: [], tags: {} };
        this.tags = {};
        break;
      case "nd":
        this.currentWay?.refs.push(Number(attrs.ref));
        break;
      case "member":
        this.currentRelation?.members.push({
          type: (attrs.type as "node" | "way" | "relation") ?? "way",
          ref: Number(attrs.ref),
          role: attrs.role ?? "",
        });
        break;
      case "tag": {
        const k = attrs.k;
        const v = attrs.v;
        if (k !== undefined) {
          this.tags[k] = v ?? "";
        }
        break;
      }
      default:
        break;
    }
  }

  private onCloseTag(name: string): void {
    switch (name) {
      case "node": {
        const node = this.currentNode;
        if (node) {
          node.tags = this.tags;
          this.reader.onNode(node);
          this.currentNode = undefined;
        }
        this.tags = {};
        break;
      }
      case "way": {
        const way = this.currentWay;
        if (way) {
          way.tags = this.tags;
          this.reader.onWay(way);
          this.currentWay = undefined;
        }
        this.tags = {};
        break;
      }
      case "relation": {
        const rel = this.currentRelation;
        if (rel) {
          rel.tags = this.tags;
          this.reader.onRelation(rel);
          this.currentRelation = undefined;
        }
        this.tags = {};
        break;
      }
      default:
        break;
    }
  }
}
