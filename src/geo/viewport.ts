import type { Point } from "./geometry.js";
import { project } from "./mercator.js";

export interface Viewport {
  width: number;
  height: number;
  padding: number;
  scale: number;
  offsetX: number;
  offsetY: number;
  /** Min/max projected coordinates of the visible area. */
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
}

export interface BBox {
  minLon: number;
  minLat: number;
  maxLon: number;
  maxLat: number;
}

/** Accumulate projected extents across many geometries. */
export function projectBounds(points: Iterable<Point>): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    const { x, y } = project(p.lon, p.lat);
    if (x < minX) minX = x;
    if (y < minY) minY = y;
    if (x > maxX) maxX = x;
    if (y > maxY) maxY = y;
  }
  return { minX, minY, maxX, maxY };
}

/** Convert a lon/lat bbox into projected bounds. */
export function bboxToProjectedBounds(bbox: BBox): { minX: number; minY: number; maxX: number; maxY: number } {
  const { x: x1, y: y1 } = project(bbox.minLon, bbox.minLat);
  const { x: x2, y: y2 } = project(bbox.maxLon, bbox.maxLat);
  return {
    minX: Math.min(x1, x2),
    minY: Math.min(y1, y2),
    maxX: Math.max(x1, x2),
    maxY: Math.max(y1, y2),
  };
}

/**
 * Fit projected bounds into a canvas of width x height with padding.
 * Preserves aspect ratio (no distortion).
 */
export function fitViewport(
  bounds: { minX: number; minY: number; maxX: number; maxY: number },
  width: number,
  height: number,
  padding = 20,
): Viewport {
  const w = bounds.maxX - bounds.minX;
  const h = bounds.maxY - bounds.minY;
  if (!isFinite(w) || w <= 0 || !isFinite(h) || h <= 0) {
    throw new Error("Empty geometry: nothing to render");
  }
  const scale = Math.min((width - padding * 2) / w, (height - padding * 2) / h);
  const offsetX = (width - w * scale) / 2 - bounds.minX * scale;
  const offsetY = (height - h * scale) / 2 - bounds.minY * scale;
  return {
    width,
    height,
    padding,
    scale,
    offsetX,
    offsetY,
    bounds: { ...bounds },
  };
}

/** Transform a projected coordinate to SVG pixel coordinates (flips Y). */
export function toSvg(viewport: Viewport, x: number, y: number): [number, number] {
  return [x * viewport.scale + viewport.offsetX, heightInverted(viewport, y)];
}

function heightInverted(viewport: Viewport, y: number): number {
  // SVG origin is top-left; projected y grows northward.
  return viewport.height - (y * viewport.scale + viewport.offsetY);
}
