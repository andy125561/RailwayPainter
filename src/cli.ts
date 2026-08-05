import { Command } from "commander";
import { writeFileSync } from "node:fs";
import { parseOsmFile } from "./io/index.js";
import { buildGeometry } from "./geo/geometry.js";
import { bboxToProjectedBounds, fitViewport, projectBounds } from "./geo/viewport.js";
import { renderSvg } from "./svg/renderer.js";

interface CliOptions {
  output: string;
  width: number;
  height: number;
  bbox?: string;
  background?: string;
  decorate: boolean;
  labels: boolean;
  transit: boolean;
  legend: boolean;
  allStops: boolean;
  mainlineOnly: boolean;
  smooth: boolean | undefined;
  layers: boolean | undefined;
  collapse: boolean;
}

function parseBbox(text: string): { minLon: number; minLat: number; maxLon: number; maxLat: number } {
  const parts = text.split(",").map((s) => Number(s.trim()));
  if (parts.length !== 4 || parts.some((n) => !isFinite(n))) {
    throw new Error(`Invalid --bbox "${text}"; expected minLon,minLat,maxLon,maxLat`);
  }
  const [minLon, minLat, maxLon, maxLat] = parts;
  if (minLon >= maxLon || minLat >= maxLat) {
    throw new Error("Invalid --bbox: min must be less than max");
  }
  return { minLon, minLat, maxLon, maxLat };
}

async function main(): Promise<void> {
  const program = new Command();
  program
    .name("osm2svg")
    .description("Convert OpenStreetMap data (XML or PBF) into an SVG map")
    .version("0.1.0")
    .argument("<input>", "input .osm or .osm.pbf file")
    .option("-o, --output <file>", "output SVG file (default: stdout)")
    .option("-W, --width <px>", "canvas width in pixels", "1000")
    .option("-H, --height <px>", "canvas height in pixels", "1000")
    .option("-b, --bbox <minLon,minLat,maxLon,maxLat>", "bounding box to frame the map")
    .option("-B, --background <color>", "background color")
    .option("--decorate", "add scale bar / north arrow", false)
    .option("--no-labels", "disable place name labels")
    .option("--transit", "render only transit layers (railways, routes, stations)", false)
    .option("--legend", "add a transit symbol legend", false)
    .option("--all-stops", "in transit mode, also mark/label stop positions and entrances", false)
    .option("--mainline-only", "drop yard/siding/turnout tracks, keep only mainlines", false)
    .option("--smooth", "render tracks as smooth curves (default in transit mode)")
    .option("--no-smooth", "render tracks as straight polylines")
    .option("--layers", "show elevated/underground layer styling (default off in mainline-only)")
    .option("--no-layers", "disable elevated/underground layer styling")
    .option("--no-collapse", "keep parallel tracks (disable mainline-only track collapse)");

  program.parse(process.argv);
  const opts = program.opts<CliOptions>();
  const input = program.args[0];

  const store = await parseOsmFile(input);
  const geometry = buildGeometry(store);

  let bounds;
  if (opts.bbox) {
    bounds = bboxToProjectedBounds(parseBbox(opts.bbox));
  } else {
    const points: Iterable<{ lat: number; lon: number }> = (function* () {
      if (opts.transit) {
        for (const r of geometry.routes) for (const pl of r.polylines) yield* pl.points;
        for (const s of geometry.stations) yield s.node;
        for (const l of geometry.lines) {
          if (l.tags.railway) yield* l.line.points;
        }
        return;
      }
      for (const p of geometry.polygons) {
        yield* p.polygon.outer.points;
        for (const inner of p.polygon.inner) yield* inner.points;
      }
      for (const l of geometry.lines) yield* l.line.points;
      for (const pl of geometry.places) yield* [pl.node];
    })();
    bounds = projectBounds(points);
  }

  const width = Number(opts.width);
  const height = Number(opts.height);
  if (!isFinite(width) || width <= 0 || !isFinite(height) || height <= 0) {
    throw new Error("--width and --height must be positive numbers");
  }

  const viewport = fitViewport(bounds, width, height, 20);
  const svg = renderSvg(geometry, viewport, {
    background: opts.background,
    decorate: opts.decorate,
    labels: opts.labels,
    transit: opts.transit,
    legend: opts.legend,
    stations: opts.allStops ? "all" : opts.transit ? "significant" : "all",
    mainlineOnly: opts.mainlineOnly,
    smooth: opts.smooth,
    layers: opts.layers,
    collapse: opts.collapse,
  });

  if (opts.output) {
    writeFileSync(opts.output, svg, "utf8");
    process.stderr.write(`Wrote ${opts.output}\n`);
  } else {
    process.stdout.write(svg + "\n");
  }
}

main().catch((err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  process.stderr.write(`error: ${msg}\n`);
  process.exit(1);
});
