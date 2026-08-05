import type {
  OSMNode,
  OSMRelation,
  OSMWay,
  Tags,
} from "./types.js";

/** Normalize a coordinate to 1e-7 degrees (PBF granularity). */
function normCoord(v: number): number {
  return Math.round(v * 1e7) / 1e7;
}

/** In-memory store of parsed OSM objects, indexed for fast lookups. */
export class OsmStore {
  readonly nodes = new Map<number, OSMNode>();
  readonly ways = new Map<number, OSMWay>();
  readonly relations = new Map<number, OSMRelation>();

  addNode(node: OSMNode): void {
    this.nodes.set(node.id, {
      ...node,
      lat: normCoord(node.lat),
      lon: normCoord(node.lon),
    });
  }

  addWay(way: OSMWay): void {
    this.ways.set(way.id, way);
  }

  addRelation(rel: OSMRelation): void {
    this.relations.set(rel.id, rel);
  }

  getNode(id: number): OSMNode | undefined {
    return this.nodes.get(id);
  }

  getWay(id: number): OSMWay | undefined {
    return this.ways.get(id);
  }

  getRelation(id: number): OSMRelation | undefined {
    return this.relations.get(id);
  }

  /** Resolve a way's node refs into coordinates. Returns undefined if any node is missing. */
  resolveWay(way: OSMWay): { lat: number; lon: number }[] | undefined {
    const coords: { lat: number; lon: number }[] = [];
    for (const ref of way.refs) {
      const node = this.nodes.get(ref);
      if (!node) return undefined;
      coords.push({ lat: node.lat, lon: node.lon });
    }
    return coords;
  }

  /**
   * Build a typed node array (id, lat, lon) in one pass, used by the XML parser.
   */
  static parseTags(attrs: Record<string, string> | undefined): Tags {
    if (!attrs) return {};
    const tags: Tags = {};
    for (const [k, v] of Object.entries(attrs)) {
      if (k.startsWith("k")) {
        tags[v] = attrs["v" + k.slice(1)] ?? "";
      }
    }
    return tags;
  }
}
