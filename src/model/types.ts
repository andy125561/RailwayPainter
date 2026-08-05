export type Tags = Record<string, string>;

export interface OSMNode {
  id: number;
  lat: number;
  lon: number;
  tags: Tags;
}

export interface OSMWay {
  id: number;
  refs: number[];
  tags: Tags;
}

export interface OSMMember {
  type: "node" | "way" | "relation";
  ref: number;
  role: string;
}

export interface OSMRelation {
  id: number;
  members: OSMMember[];
  tags: Tags;
}

export type OSMObject =
  | ({ type: "node" } & OSMNode)
  | ({ type: "way" } & OSMWay)
  | ({ type: "relation" } & OSMRelation);

/** Callback interface for streaming OSM readers. */
export interface OSMReader {
  onNode(node: OSMNode): void;
  onWay(way: OSMWay): void;
  onRelation(rel: OSMRelation): void;
  onComplete(): void;
}
