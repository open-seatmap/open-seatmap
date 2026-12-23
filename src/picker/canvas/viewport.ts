// What part of a level is on the screen, and at what size. A point (x, y) of
// the chart is drawn at ((x - viewport.x) * scale, (y - viewport.y) * scale)
// CSS pixels from the top left corner of the canvas: `x` and `y` are the
// chart coordinates of that corner, and `scale` is CSS pixels per chart unit.
// The arithmetic is done here, in doubles, and the canvas is handed CSS
// pixels: a canvas computes in single precision, which at a coordinate near
// the format's ceiling of 10,000,000 would be off by a whole unit.

import type { ModelLevel } from './model';

export interface Viewport {
  /** The chart x of the left edge of the canvas. */
  x: number;
  /** The chart y of the top edge of the canvas. */
  y: number;
  /** CSS pixels per chart unit. */
  scale: number;
  /** The width of the canvas, in CSS pixels. */
  width: number;
  /** The height of the canvas, in CSS pixels. */
  height: number;
}

/** The room `fit` leaves at each edge, in CSS pixels, unless it is told otherwise. */
export const FIT_PADDING = 24;

const finiteOr = (value: number, otherwise: number): number => (Number.isFinite(value) ? value : otherwise);

/** Whether a viewport can be drawn: every number finite, a scale above zero and a canvas of some size. */
export function usable(viewport: Viewport): boolean {
  const { x, y, scale, width, height } = viewport;
  return Number.isFinite(x) && Number.isFinite(y) && Number.isFinite(scale) && scale > 0 && Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0;
}

/** The part of the chart a usable viewport shows, as `[minX, minY, maxX, maxY]` in chart units. */
export function viewRect(viewport: Viewport): [number, number, number, number] {
  return [viewport.x, viewport.y, viewport.x + viewport.width / viewport.scale, viewport.y + viewport.height / viewport.scale];
}

/**
 * The viewport that shows the whole of a level, centred, with `padding` CSS
 * pixels of room at each edge. Bounds of no width or no height answer scale
 * 1, centred on them. Every number of the answer is finite, whatever the
 * level and the sizes are; a width or a height that is no number is taken as
 * zero.
 */
export function fit(level: ModelLevel, width: number, height: number, padding: number = FIT_PADDING): Viewport {
  const w = Math.max(0, finiteOr(width, 0));
  const h = Math.max(0, finiteOr(height, 0));
  const pad = Math.max(0, finiteOr(padding, FIT_PADDING));
  const [minX, minY, maxX, maxY] = level.bounds.every(Number.isFinite) ? level.bounds : [0, 0, 0, 0];
  const spanX = maxX - minX;
  const spanY = maxY - minY;
  let scale = 1;
  if (spanX > 0 && spanY > 0) {
    // At least one pixel of room, so that a padding wider than the canvas still answers a scale.
    scale = Math.min(Math.max(w - 2 * pad, 1) / spanX, Math.max(h - 2 * pad, 1) / spanY);
    if (!(scale > 0) || !Number.isFinite(scale)) scale = 1;
  }
  // Each half first: the sum of two coordinates near the ceiling stays far from overflow either way, and this reads as
  // the middle.
  const middleX = minX / 2 + maxX / 2;
  const middleY = minY / 2 + maxY / 2;
  return { x: middleX - w / 2 / scale, y: middleY - h / 2 / scale, scale, width: w, height: h };
}

/** The least share of the canvas's height that a fit and a zoom to a place keep for the map, whatever lies over it. */
export const MAP_LEAST = 0.25;

/**
 * The bands at the top and the bottom of a canvas `height` tall that a fit
 * and a zoom to a place keep the map clear of, in CSS pixels. The top one
 * (the bar's, and what lies under the bar) comes first; the bottom one (the
 * foot's) takes what is left. Together they leave the map a quarter of the
 * canvas (`MAP_LEAST`). A band that is no number, or less than none, is none.
 */
export function bandsWithin(height: number, top: number, bottom: number): { above: number; under: number } {
  const room = height * (1 - MAP_LEAST);
  const above = Math.max(0, Math.min(Number.isFinite(top) ? top : 0, room));
  const under = Math.max(0, Math.min(Number.isFinite(bottom) ? bottom : 0, room - above));
  return { above, under };
}

/**
 * The viewport that shows the whole of a level between a band at the top of
 * the canvas and one at the bottom: `fit` into the canvas less the bands,
 * moved down by the top one. The bands are as `bandsWithin` gives them.
 */
export function fitBelowLine(level: ModelLevel, width: number, height: number, top = 0, bottom = 0): Viewport {
  const { above, under } = bandsWithin(height, top, bottom);
  const between = fit(level, width, height - above - under);
  return { ...between, y: between.y - above / between.scale, height };
}
