// The seats of a level, kept for drawing and for finding the seat under a
// finger. Two steps: a level holds its places (sections and tables), each
// with the box around it, and a place that has its seats holds them in typed
// arrays with a grid over them. A question about a part of the chart reads
// the boxes of the places, a thousand at the most, and then only the cells of
// the grids that meet that part: never every seat.
//
// A grid and not a tree: the seats of a section stand in rows at a steady
// pitch, so cells as wide as the pitch hold a seat or none each, and a cell
// is found by a division. The number of cells is held to four for each
// seat and sixteen more, so a section spread across the format's whole range
// of coordinates costs no more memory than one that is not; its cells are
// then larger, and a question reads more seats of it.

import type { SeatFlag } from '../../format/index';
import { FOCUSED_GROWTH, MARK_REACH, SEAT_RADIUS, detailOf, type Lod } from './lod';
import type { ModelLevel, ModelSection } from './model';
import { usable, type Viewport } from './viewport';

/** The bits of `SeatBlock.flags`. A seat may have more than one. */
export const WHEELCHAIR = 1;
export const COMPANION = 2;
export const RESTRICTED_VIEW = 4;

/** The bits of a seat's flags. */
export function flagBits(flags: readonly SeatFlag[]): number {
  let bits = 0;
  for (const flag of flags) {
    if (flag === 'wheelchair') bits |= WHEELCHAIR;
    else if (flag === 'companion') bits |= COMPANION;
    else if (flag === 'restricted_view') bits |= RESTRICTED_VIEW;
  }
  return bits;
}

/** The grid over the seats of one place: the seats of cell `c` are `order[start[c]]` to `order[start[c + 1] - 1]`. */
export interface SeatGrid {
  x0: number;
  y0: number;
  /** The side of a cell, in chart units: above zero and finite. */
  cell: number;
  cols: number;
  rows: number;
  /** For each cell, where its seats begin in `order`, and one entry more for the end of the last. */
  start: Uint32Array;
  /** The seats, by their index, cell after cell. */
  order: Uint32Array;
}

/** The seats of one section or table, as typed arrays, each seat at the same index in every one of them. */
export interface SeatBlock {
  count: number;
  ids: string[];
  /** Each seat's label, its number as the chart writes it, at the same index as its id. */
  labels: string[];
  x: Float64Array;
  y: Float64Array;
  /** `WHEELCHAIR`, `COMPANION` and `RESTRICTED_VIEW`. */
  flags: Uint8Array;
  /** Each seat's category, as an index into `categories`: the one `seatCategory` of the format gives it. */
  category: Uint32Array;
  categories: string[];
  /** `[minX, minY, maxX, maxY]` of the seats. */
  bounds: [number, number, number, number];
  grid: SeatGrid;
}

/** A seat as a block is made from: a seat whose x and y are finite. */
export interface BlockSeat {
  id: string;
  label: string;
  x: number;
  y: number;
  flags: number;
  category: string;
}

/**
 * The seats of one place in typed arrays, and the grid over them. `pitch` is
 * the place's seat pitch in chart units, which sizes the cells; the seats
 * are expected to have finite coordinates, and one that has not is left out.
 */
export function blockOf(seats: readonly BlockSeat[], pitch: number): SeatBlock {
  const kept = seats.filter((seat) => Number.isFinite(seat.x) && Number.isFinite(seat.y));
  const count = kept.length;
  const x = new Float64Array(count);
  const y = new Float64Array(count);
  const flags = new Uint8Array(count);
  const category = new Uint32Array(count);
  const categories: string[] = [];
  const known = new Map<string, number>();
  const ids: string[] = [];
  const labels: string[] = [];
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  kept.forEach((seat, index) => {
    ids.push(seat.id);
    labels.push(seat.label);
    x[index] = seat.x;
    y[index] = seat.y;
    flags[index] = seat.flags;
    let at = known.get(seat.category);
    if (at === undefined) {
      at = categories.length;
      categories.push(seat.category);
      known.set(seat.category, at);
    }
    category[index] = at;
    if (seat.x < minX) minX = seat.x;
    if (seat.y < minY) minY = seat.y;
    if (seat.x > maxX) maxX = seat.x;
    if (seat.y > maxY) maxY = seat.y;
  });
  const bounds: [number, number, number, number] = count === 0 ? [0, 0, 0, 0] : [minX, minY, maxX, maxY];
  return { count, ids, labels, x, y, flags, category, categories, bounds, grid: gridOf(x, y, bounds, pitch) };
}

function gridOf(x: Float64Array, y: Float64Array, bounds: [number, number, number, number], pitch: number): SeatGrid {
  const count = x.length;
  const spanX = bounds[2] - bounds[0];
  const spanY = bounds[3] - bounds[1];
  // Cells as wide as the pitch, so that a question reads no seat farther than a pitch from its box; larger only where
  // the cells would be too many.
  let cell = pitch;
  if (!(cell > 0) || !Number.isFinite(cell)) cell = Math.max(spanX, spanY, 1);
  const across = (span: number): number => Math.max(1, Math.ceil(span / cell));
  const most = 4 * count + 16;
  let cols = across(spanX);
  let rows = across(spanY);
  while (cols * rows > most) {
    cell *= 2;
    cols = across(spanX);
    rows = across(spanY);
  }
  const cellOf = (index: number): number => {
    const col = Math.min(cols - 1, Math.floor(((x[index] as number) - bounds[0]) / cell));
    const row = Math.min(rows - 1, Math.floor(((y[index] as number) - bounds[1]) / cell));
    return row * cols + col;
  };
  // A counting sort of the seats by their cell.
  const start = new Uint32Array(cols * rows + 1);
  for (let index = 0; index < count; index += 1) {
    const at = cellOf(index) + 1;
    start[at] = (start[at] as number) + 1;
  }
  for (let at = 1; at < start.length; at += 1) start[at] = (start[at] as number) + (start[at - 1] as number);
  const next = start.slice(0, cols * rows);
  const order = new Uint32Array(count);
  for (let index = 0; index < count; index += 1) {
    const at = cellOf(index);
    const slot = next[at] as number;
    order[slot] = index;
    next[at] = slot + 1;
  }
  return { x0: bounds[0], y0: bounds[1], cell, cols, rows, start, order };
}

/**
 * Hands `visit` the index of every seat of the block whose cell meets the box
 * from (x0, y0) to (x1, y1), in chart units: those in the box and a few
 * beside it, which the caller tells apart. It reads no other seat. A box that
 * is no box (an end that is no number, or the ends in the wrong order) visits
 * nothing.
 */
export function querySeats(block: SeatBlock, x0: number, y0: number, x1: number, y1: number, visit: (index: number) => void): void {
  if (!(x0 <= x1 && y0 <= y1) || block.count === 0) return;
  const [minX, minY, maxX, maxY] = block.bounds;
  if (x1 < minX || y1 < minY || x0 > maxX || y0 > maxY) return;
  const { x0: gx, y0: gy, cell, cols, rows, start, order } = block.grid;
  const clamp = (value: number, most: number): number => Math.max(0, Math.min(most, Math.floor(value)));
  const c0 = clamp((x0 - gx) / cell, cols - 1);
  const c1 = clamp((x1 - gx) / cell, cols - 1);
  const r0 = clamp((y0 - gy) / cell, rows - 1);
  const r1 = clamp((y1 - gy) / cell, rows - 1);
  for (let row = r0; row <= r1; row += 1) {
    for (let col = c0; col <= c1; col += 1) {
      const at = row * cols + col;
      const end = start[at + 1] as number;
      for (let k = start[at] as number; k < end; k += 1) visit(order[k] as number);
    }
  }
}

/** Whether a point lies in a convex outline of flat x, y pairs, or on its edge. */
export function inConvex(outline: Float64Array, px: number, py: number): boolean {
  const corners = outline.length / 2;
  if (corners < 3) return false;
  let positive = false;
  let negative = false;
  for (let index = 0; index < corners; index += 1) {
    const ax = outline[2 * index] as number;
    const ay = outline[2 * index + 1] as number;
    const next = (index + 1) % corners;
    const bx = outline[2 * next] as number;
    const by = outline[2 * next + 1] as number;
    const cross = (bx - ax) * (py - ay) - (by - ay) * (px - ax);
    if (cross > 0) positive = true;
    else if (cross < 0) negative = true;
    if (positive && negative) return false;
  }
  return true;
}

/** The point of the chart under a point of the canvas, or `undefined` where the viewport or the point is no number. */
function chartPoint(viewport: Viewport, px: number, py: number): [number, number] | undefined {
  if (!usable(viewport) || !Number.isFinite(px) || !Number.isFinite(py)) return undefined;
  return [viewport.x + px / viewport.scale, viewport.y + py / viewport.scale];
}

/**
 * The id of the seat of the level nearest to the point (px, py) of the
 * canvas, in CSS pixels, when it is within reach of it; else `null`. The
 * reach is `reachPx`, or the size of the seat's mark where that is larger, so
 * that a seat is hit anywhere on its mark: its radius at the share
 * `radiusShare` of the pitch, the share the draw was handed (`seatRadius`).
 * `state` is what the draw was handed, or its `taken` at least, its `lods`
 * where it had them, and its `focused` where it had one: the mark of the seat
 * with the focus is drawn `FOCUSED_GROWTH` larger, and is reached as much
 * farther. A seat is found only where it is drawn as a mark, at the `seats`
 * level (`detailOf`), so never a seat of another level, of a place drawn
 * whole or of one drawn as dots. It reads the seats of the cells that meet a
 * square of the reach about the point, the focused seat's where there is
 * one, and no other.
 */
export function seatAt(
  level: ModelLevel,
  viewport: Viewport,
  px: number,
  py: number,
  state: { taken: Readonly<Record<string, ReadonlySet<string>>>; lods?: Readonly<Record<string, Lod>>; focused?: string | null },
  reachPx = 22,
  radiusShare: number = SEAT_RADIUS,
): string | null {
  const point = chartPoint(viewport, px, py);
  if (point === undefined) return null;
  const [cx, cy] = point;
  const scale = viewport.scale;
  const given = Number.isFinite(reachPx) && reachPx > 0 ? reachPx : 0;
  const focused = typeof state.focused === 'string' ? state.focused : undefined;
  let best: string | null = null;
  let nearest = Infinity;
  for (const place of level.places) {
    const block = place.seats;
    const detail = detailOf(place, scale, state.taken, state.lods, radiusShare);
    if (block === null || detail.lod !== 'seats') continue;
    const reach = Math.max(given, MARK_REACH * detail.radius);
    // The focused seat's, as far as its larger mark is drawn; the cells are read as far as it, where there is one.
    const grown = focused === undefined ? reach : Math.max(given, FOCUSED_GROWTH * MARK_REACH * detail.radius);
    const around = grown / scale;
    const [minX, minY, maxX, maxY] = block.bounds;
    if (cx < minX - around || cx > maxX + around || cy < minY - around || cy > maxY + around) continue;
    querySeats(block, cx - around, cy - around, cx + around, cy + around, (index) => {
      // In CSS pixels, from differences of chart coordinates, which stay exact near the ceiling.
      const dx = ((block.x[index] as number) - cx) * scale;
      const dy = ((block.y[index] as number) - cy) * scale;
      const distance = dx * dx + dy * dy;
      const id = block.ids[index] as string;
      const limit = id === focused ? grown : reach;
      if (distance <= limit * limit && distance < nearest) {
        nearest = distance;
        best = id;
      }
    });
  }
  return best;
}

/**
 * The id of the section or table of the level whose outline is under the
 * point (px, py) of the canvas, or `null`. Where two outlines meet there, the
 * one drawn later, which is on top, is answered. A standing area is not a
 * section and is not answered.
 */
export function sectionAt(level: ModelLevel, viewport: Viewport, px: number, py: number): string | null {
  const point = chartPoint(viewport, px, py);
  if (point === undefined) return null;
  const [cx, cy] = point;
  for (let index = level.places.length - 1; index >= 0; index -= 1) {
    const place = level.places[index] as ModelSection;
    const [minX, minY, maxX, maxY] = place.bounds;
    if (cx < minX || cx > maxX || cy < minY || cy > maxY) continue;
    if (inConvex(place.outline, cx, cy)) return place.id;
  }
  return null;
}
