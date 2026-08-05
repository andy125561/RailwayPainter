#!/usr/bin/env node
// Builds a minimal valid .osm.pbf from an inline dataset, using only Node's
// zlib and hand-rolled protobuf encoding. Used to verify the PBF input path.
import { deflateSync } from "node:zlib";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const __dirname = dirname(fileURLToPath(import.meta.url));

// ---- protobuf primitives -------------------------------------------------
function varint(n) {
  const out = [];
  let v = BigInt.asUintN(64, BigInt(n));
  while (v > 0x7fn) {
    out.push(Number((v & 0x7fn) | 0x80n));
    v >>= 7n;
  }
  out.push(Number(v));
  return Buffer.from(out);
}

function zigzag(n) {
  const v = BigInt(n);
  return BigInt.asUintN(64, v < 0n ? -v * 2n - 1n : v * 2n);
}

function tag(field, wireType) {
  return varint(BigInt(field) << 3n | BigInt(wireType));
}

function fieldVarint(field, value) {
  return Buffer.concat([tag(field, 0), varint(value)]);
}

function fieldSInt(field, value) {
  return Buffer.concat([tag(field, 0), varint(zigzag(value))]);
}

function fieldBytes(field, buf) {
  return Buffer.concat([tag(field, 2), varint(buf.length), buf]);
}

function fieldString(field, s) {
  return fieldBytes(field, Buffer.from(s, "utf8"));
}

function packedVarints(field, values, zigzagMode = false) {
  const body = Buffer.concat(values.map((v) => (zigzagMode ? varint(zigzag(v)) : varint(v))));
  return fieldBytes(field, body);
}

// ---- data (mirrors data/demo.osm) ---------------------------------------
const nodes = [
  { id: 1, lat: 46.52, lon: 6.63 },
  { id: 2, lat: 46.521, lon: 6.631 },
  { id: 3, lat: 46.5205, lon: 6.632 },
  { id: 4, lat: 46.5195, lon: 6.6315 },
  { id: 5, lat: 46.5185, lon: 6.632 },
  { id: 6, lat: 46.518, lon: 6.6305 },
  { id: 7, lat: 46.519, lon: 6.629 },
  { id: 8, lat: 46.52, lon: 6.628 },
  { id: 10, lat: 46.524, lon: 6.628 },
  { id: 11, lat: 46.525, lon: 6.63 },
  { id: 12, lat: 46.5245, lon: 6.632 },
  { id: 13, lat: 46.523, lon: 6.6325 },
  { id: 14, lat: 46.5225, lon: 6.63 },
  { id: 20, lat: 46.517, lon: 6.629 },
  { id: 21, lat: 46.518, lon: 6.628 },
  { id: 22, lat: 46.5175, lon: 6.6265 },
  { id: 23, lat: 46.5165, lon: 6.627 },
  { id: 30, lat: 46.5198, lon: 6.6302 },
  { id: 31, lat: 46.5198, lon: 6.6308 },
  { id: 32, lat: 46.5193, lon: 6.6308 },
  { id: 33, lat: 46.5193, lon: 6.6302 },
  { id: 40, lat: 46.5203, lon: 6.63 },
  { id: 41, lat: 46.5203, lon: 6.6305 },
  { id: 42, lat: 46.5201, lon: 6.6305 },
  { id: 43, lat: 46.5201, lon: 6.63 },
  { id: 50, lat: 46.521, lon: 6.63, tags: { place: "town", name: "Rivertown" } },
  { id: 51, lat: 46.5188, lon: 6.6308, tags: { place: "suburb", name: "Mill Quarter" } },
  { id: 60, lat: 46.515, lon: 6.632 },
  { id: 61, lat: 46.516, lon: 6.634 },
  { id: 62, lat: 46.5145, lon: 6.6355 },
  { id: 63, lat: 46.5135, lon: 6.6335 },
  { id: 64, lat: 46.5152, lon: 6.6333 },
  { id: 65, lat: 46.5154, lon: 6.6338 },
  { id: 66, lat: 46.5151, lon: 6.634 },
  { id: 70, lat: 46.522, lon: 6.6345, tags: { railway: "station", name: "North End" } },
  { id: 71, lat: 46.5205, lon: 6.635, tags: { railway: "station", name: "Central Exchange" } },
  { id: 72, lat: 46.519, lon: 6.6345, tags: { railway: "station", name: "Market Sq" } },
  { id: 73, lat: 46.5178, lon: 6.6355, tags: { railway: "station", name: "South Gate" } },
  { id: 74, lat: 46.5195, lon: 6.637, tags: { railway: "tram_stop", name: "Riverside Stop" } },
  { id: 75, lat: 46.5215, lon: 6.6365, tags: { railway: "tram_stop", name: "Hilltop Stop" } },
  { id: 76, lat: 46.5187, lon: 6.6372 },
  { id: 77, lat: 46.5193, lon: 6.6372 },
  { id: 78, lat: 46.5193, lon: 6.6378 },
  { id: 79, lat: 46.5187, lon: 6.6378 },
  { id: 80, lat: 46.5175, lon: 6.6302 },
  { id: 81, lat: 46.517, lon: 6.63 },
  { id: 82, lat: 46.517, lon: 6.6293 },
  { id: 83, lat: 46.5176, lon: 6.6298 },
  { id: 84, lat: 46.5176, lon: 6.629 },
  { id: 85, lat: 46.518, lon: 6.6292 },
  { id: 86, lat: 46.5173, lon: 6.6295 },
  { id: 87, lat: 46.5171, lon: 6.6288 },
  { id: 88, lat: 46.5178, lon: 6.6295 },
  { id: 89, lat: 46.5175, lon: 6.6288 },
  { id: 90, lat: 46.5172, lon: 6.6283 },
];

const ways = [
  { id: 101, refs: [10, 11, 12, 13, 14, 10], tags: { natural: "water", name: "Blue Lake" } },
  { id: 102, refs: [20, 21, 22, 23, 20], tags: { leisure: "park", name: "Central Park" } },
  { id: 103, refs: [1, 2, 3, 4, 5, 6, 7, 8], tags: { waterway: "river", name: "Green River" } },
  { id: 104, refs: [1, 6], tags: { highway: "primary", name: "Main Street" } },
  { id: 105, refs: [6, 5, 4], tags: { highway: "secondary", name: "Riverside Ave" } },
  { id: 106, refs: [1, 2], tags: { highway: "residential", name: "Old Mill Rd" } },
  { id: 107, refs: [8, 7, 6], tags: { railway: "rail" } },
  { id: 124, refs: [6, 80], tags: { railway: "rail", service: "yard" } },
  { id: 125, refs: [6, 81, 82], tags: { railway: "service" } },
  { id: 126, refs: [80, 83, 84], tags: { railway: "service" } },
  { id: 127, refs: [80, 85], tags: { railway: "service" } },
  { id: 128, refs: [81, 86, 87], tags: { railway: "service" } },
  { id: 129, refs: [84, 88], tags: { railway: "service" } },
  { id: 130, refs: [86, 89, 90], tags: { railway: "service" } },
  { id: 131, refs: [87, 90], tags: { railway: "service" } },
  { id: 132, refs: [88, 89], tags: { railway: "service" } },
  { id: 133, refs: [85, 90], tags: { railway: "service" } },
  { id: 108, refs: [30, 31, 32, 33, 30], tags: { building: "yes" } },
  { id: 109, refs: [40, 41, 42, 43, 40], tags: { building: "residential" } },
  { id: 110, refs: [60, 61, 62, 63, 60], tags: { landuse: "meadow" } },
  { id: 111, refs: [64, 65, 66, 64], tags: { natural: "water" } },
  { id: 120, refs: [70, 71], tags: { railway: "subway", name: "Metro Line 1 (tunnel)", tunnel: "yes", layer: "-1" } },
  { id: 123, refs: [71, 72, 73], tags: { railway: "subway", name: "Metro Line 1 (viaduct)", bridge: "yes", layer: "1" } },
  { id: 121, refs: [74, 71, 75], tags: { railway: "tram", name: "Riverside Tram" } },
  { id: 122, refs: [76, 77, 78, 79, 76], tags: { public_transport: "platform", name: "Riverside Stop Platform" } },
];

const relations = [
  {
    id: 200,
    tags: { type: "multipolygon", landuse: "meadow" },
    members: [
      { type: "way", ref: 110, role: "outer" },
      { type: "way", ref: 111, role: "inner" },
    ],
  },
  {
    id: 210,
    tags: { type: "route", route: "subway", ref: "1", name: "Line 1", colour: "#d64541" },
    members: [
      { type: "way", ref: 120, role: "" },
      { type: "way", ref: 123, role: "" },
    ],
  },
  {
    id: 211,
    tags: { type: "route", route: "tram", ref: "T", name: "Riverside Tram" },
    members: [{ type: "way", ref: 121, role: "" }],
  },
];

// ---- encoding ------------------------------------------------------------
function buildStringTable(block) {
  const table = [""];
  const index = new Map([["", 0]]);
  const all = [];
  for (const n of block.nodes) if (n.tags) all.push(...Object.keys(n.tags), ...Object.values(n.tags));
  for (const w of block.ways) all.push(...Object.keys(w.tags), ...Object.values(w.tags));
  for (const r of block.relations) {
    all.push(...Object.keys(r.tags), ...Object.values(r.tags));
    for (const m of r.members) all.push(m.role);
  }
  for (const s of all) {
    if (!index.has(s)) {
      index.set(s, table.length);
      table.push(s);
    }
  }
  return { table, index };
}

function encodeNodeLatLon(nodes, str) {
  const raw = (v) => Math.round(v * 1e7);
  const ids = [];
  const lats = [];
  const lons = [];
  const keysVals = [];
  let prevId = 0;
  let prevLat = 0;
  let prevLon = 0;
  for (const n of nodes) {
    const id = n.id;
    const lat = raw(n.lat);
    const lon = raw(n.lon);
    ids.push(id - prevId);
    lats.push(lat - prevLat);
    lons.push(lon - prevLon);
    prevId = id;
    prevLat = lat;
    prevLon = lon;
    if (n.tags && Object.keys(n.tags).length) {
      for (const [k, v] of Object.entries(n.tags)) {
        keysVals.push(str.index.get(k), str.index.get(v));
      }
    }
    keysVals.push(0); // delimiter between nodes
  }
  const dense = Buffer.concat([
    packedVarints(1, ids, true),
    packedVarints(8, lats, true),
    packedVarints(9, lons, true),
    packedVarints(10, keysVals, false),
  ]);
  return fieldBytes(2, dense);
}

function encodeWay(w, str) {
  const keys = Object.keys(w.tags).map((k) => str.index.get(k));
  const vals = Object.values(w.tags).map((v) => str.index.get(v));
  const refs = [];
  let prevRef = 0;
  for (const r of w.refs) {
    refs.push(r - prevRef);
    prevRef = r;
  }
  const way = Buffer.concat([
    fieldVarint(1, w.id),
    packedVarints(2, keys, false),
    packedVarints(3, vals, false),
    packedVarints(8, refs, true),
  ]);
  return fieldBytes(3, way);
}

function encodeRelation(r, str) {
  const keys = Object.keys(r.tags).map((k) => str.index.get(k));
  const vals = Object.values(r.tags).map((v) => str.index.get(v));
  const roles = r.members.map((m) => str.index.get(m.role));
  const memids = [];
  let prevMemId = 0;
  for (const m of r.members) {
    memids.push(m.ref - prevMemId);
    prevMemId = m.ref;
  }
  const types = r.members.map((m) => (m.type === "node" ? 0 : m.type === "way" ? 1 : 2));
  const rel = Buffer.concat([
    fieldVarint(1, r.id),
    packedVarints(2, keys, false),
    packedVarints(3, vals, false),
    packedVarints(8, roles, false),
    packedVarints(9, memids, true),
    packedVarints(10, types, false),
  ]);
  return fieldBytes(4, rel);
}

function encodePrimitiveBlock(block) {
  const str = buildStringTable(block);
  const stringTableBody = Buffer.concat(str.table.map((s) => fieldString(1, s)));
  const groupBody = Buffer.concat([
    encodeNodeLatLon(block.nodes, str),
    ...block.ways.map((w) => encodeWay(w, str)),
    ...block.relations.map((r) => encodeRelation(r, str)),
  ]);
  return Buffer.concat([
    fieldBytes(1, stringTableBody),
    fieldBytes(2, groupBody),
    fieldVarint(17, 100), // granularity
  ]);
}

function encodeHeaderBlock() {
  return Buffer.concat([
    fieldString(4, "OsmSchema-V0.6"),
    fieldString(4, "DenseNodes"),
  ]);
}

function encodeBlob(blobBytes) {
  const zlib = deflateSync(blobBytes, { level: 9 });
  const blob = Buffer.concat([
    fieldBytes(1, blobBytes), // raw
    fieldVarint(2, blobBytes.length), // raw_size
    fieldBytes(3, zlib), // zlib_data
  ]);
  return blob;
}

function writeBlock(type, payload) {
  const blob = encodeBlob(payload);
  const header = Buffer.concat([
    fieldString(1, type),
    fieldVarint(3, blob.length),
  ]);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(header.length, 0);
  return Buffer.concat([len, header, blob]);
}

function build() {
  const headerPayload = encodeHeaderBlock();
  const dataPayload = encodePrimitiveBlock({ nodes, ways, relations });
  const out = Buffer.concat([writeBlock("OSMHeader", headerPayload), writeBlock("OSMData", dataPayload)]);
  const dest = join(__dirname, "..", "data", "demo.osm.pbf");
  writeFileSync(dest, out);
  process.stdout.write(`Wrote ${dest} (${out.length} bytes)\n`);
}

build();
