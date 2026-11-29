// Draws one level of the model onto a 2D context: the shapes, the standing
// areas, each section and table as its level of detail says, and the labels.
// It is a function of what it is handed and of nothing else: it reads no
// clock, holds nothing between two draws, and touches nothing but the
// context, so that it can run wherever a context is, a worker's too.
//
// The context's transform is set once, at the start of a draw, to the device
// pixel ratio, and everything is then drawn in CSS pixels: a line is as wide
// at a ratio of 3 as at 1, and is drawn on three times the pixels. Positions
// are worked out here, in doubles, from the viewport (`viewport.ts`).
//
// At the `sections` level a section or a table is its wedge, filled in its
// category's colour: at full strength where all of it is free or availability
// says nothing of it, and down to a quarter where nothing of it is free. At
// the `dots` and `seats` levels the wedge is a faint plate under the seats.
//
// A seat's state is never in its colour alone. At the `seats` level, which is
// where a buyer chooses:
//
//   free        filled, in its category's colour
//   taken       hollow, with a stroke across it: the canvas's form of the
//               list's dashed border and strike, solid, because a dash does
//               not read on a mark a few pixels across
//   yours       filled, with a tick in the background colour
//   pending     hollow, its edge dotted, with a dot in the middle
//   releasing   filled in its category's colour, with a dashed ring about it:
//               still held, on its way to being free
//
// and its flags are in its outline, whatever its state: a wheelchair space is
// a square, a companion seat a diamond, any other seat a circle; a seat with
// a restricted view has a bar over it. At the `dots` level a free seat is a
// small square, a taken one a stroke, the buyer's a larger square, a pending
// one a hollow square, and one being given up a square with a ring.
//
// The labels: the name of a section or table at the `sections` level, and a
// table's in its middle at the others where its seats leave room; the label
// of a row beyond each end of it at the `seats` level; and the names of
// standing areas and the labels of shapes at every level. Each is drawn whole
// or not at all: whole where the box the canvas measures for it, at its
// place, lies inside the outline it names, and else not. It is clipped to
// that outline as well, so that what the measure misses of a glyph stays
// inside. The direction of a label is its own: that of its first letter, as
// the bidirectional algorithm takes a paragraph's. `direction = 'inherit'` is
// not enough, because a context of a canvas that is not in a page, or of a
// worker's canvas, has no element to inherit from and is left to right, which
// would order a Persian name with digits or Latin letters in it as an English
// one.

import type { PickerTheme } from '../theme';
import { lodFor } from './lod';
import type { ModelLevel, ModelSection } from './model';
import { COMPANION, RESTRICTED_VIEW, WHEELCHAIR, querySeats, type SeatBlock } from './seat-index';
import { usable, viewRect, type Viewport } from './viewport';

/**
 * What a draw shows of the buyer and of the sale. Each field is the store's
 * (`PickerState`), as the field says.
 */
export interface DrawState {
  /** `PickerState.free`: for each section, table and standing area, the free places of each category. */
  free: Record<string, Record<string, number>>;
  /** `PickerState.taken`: for each open section and table, the seats that are not to be had, the seats a refusal named among them. */
  taken: Record<string, ReadonlySet<string>>;
  /** The ids of `PickerState.hold.seats`: the buyer's, whatever `taken` says. */
  yours: ReadonlySet<string>;
  /** `PickerState.pending.add`: tapped, and on their way into the hold. */
  pending: ReadonlySet<string>;
  /** `PickerState.pending.remove`: seats of the hold on their way out of it. */
  releasing: ReadonlySet<string>;
  /** The colour of each category the store has one for: `PickerState.categories[id].color`. */
  categoryColors: Record<string, string>;
  /** `PickerState.map?.overlay`: what the map says a section or a seat is sold as. Read where it has its shape. */
  overlay?: unknown;
  theme: PickerTheme;
  /** The device pixel ratio: CSS pixels to the canvas's pixels. One that is no number above zero is 1. */
  dpr: number;
}

/** The part of a 2D context a draw uses: what a canvas of the page, a worker's canvas and a test's stand-in all have. */
export type DrawContext = Pick<
  CanvasRenderingContext2D,
  | 'save'
  | 'restore'
  | 'setTransform'
  | 'beginPath'
  | 'closePath'
  | 'moveTo'
  | 'lineTo'
  | 'arc'
  | 'rect'
  | 'fill'
  | 'stroke'
  | 'fillRect'
  | 'clip'
  | 'fillText'
  | 'measureText'
  | 'setLineDash'
  | 'fillStyle'
  | 'strokeStyle'
  | 'globalAlpha'
  | 'lineWidth'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
  | 'direction'
>;

/** What a draw drew: the places drawn as an outline (sections and tables), and the seats drawn as a mark. */
export interface DrawCounts {
  sections: number;
  seats: number;
}

/** The radius of a seat at the `seats` level, as a share of its pitch. */
export const SEAT_RADIUS = 0.38;
/** The size of a label of a section, an area or a shape, in CSS pixels. */
export const NAME_PX = 12;
/** The least and the most size of a row's label, in CSS pixels; between them it is 45% of the pitch. */
export const ROW_LABEL_PX = [8, 12] as const;
/** The width of a seat's ring and stroke, in CSS pixels. */
const LINE = 1.5;
/** How far the ring of a seat being given up stands off it, and the bar of a restricted view above it, in CSS pixels. */
const OFFSET = 2.5;

type SeatState = 'free' | 'taken' | 'yours' | 'pending' | 'releasing';
type Outline = 'circle' | 'square' | 'diamond';

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

/** The code points of the scripts written from right to left: Hebrew, Arabic, Syriac, Thaana, N'Ko and their kin. */
const RIGHT_TO_LEFT: readonly (readonly [number, number])[] = [
  [0x0590, 0x08ff],
  [0xfb1d, 0xfdff],
  [0xfe70, 0xfeff],
  [0x10800, 0x10fff],
  [0x1e800, 0x1efff],
];
const LETTER = /\p{L}/u;

/** The direction of a text: that of its first letter, right to left for a letter of a script written so, else left to right. */
export function textDirection(text: string): 'ltr' | 'rtl' {
  for (const character of text) {
    if (!LETTER.test(character)) continue;
    const code = character.codePointAt(0) as number;
    return RIGHT_TO_LEFT.some(([first, last]) => code >= first && code <= last) ? 'rtl' : 'ltr';
  }
  return 'ltr';
}

/** What the map's overlay says a place or a seat is sold as, read as the store reads it: a text of the seat, else of its place. */
export function overlayOf(overlay: unknown): (placeId: string, seatId: string | undefined) => string | undefined {
  try {
    if (!isObject(overlay)) return () => undefined;
    const seats = isObject(overlay.seats) ? overlay.seats : undefined;
    const sections = isObject(overlay.sections) ? overlay.sections : undefined;
    return (placeId, seatId) => {
      if (seats !== undefined && seatId !== undefined && own(seats, seatId) && typeof seats[seatId] === 'string') return seats[seatId] as string;
      if (sections !== undefined && own(sections, placeId) && typeof sections[placeId] === 'string') return sections[placeId] as string;
      return undefined;
    };
  } catch {
    return () => undefined;
  }
}

/** The state of a seat, as the list says it: on its way in, on its way out, held, taken, or free. */
function stateOf(state: DrawState, taken: ReadonlySet<string> | undefined, seatId: string): SeatState {
  if (state.pending.has(seatId)) return 'pending';
  if (state.releasing.has(seatId)) return 'releasing';
  if (state.yours.has(seatId)) return 'yours';
  if (taken !== undefined && taken.has(seatId)) return 'taken';
  return 'free';
}

const outlineOf = (flags: number): Outline => ((flags & WHEELCHAIR) !== 0 ? 'square' : (flags & COMPANION) !== 0 ? 'diamond' : 'circle');

/** Adds the outline of a seat to the path. */
function seatPath(context: DrawContext, outline: Outline, x: number, y: number, r: number): void {
  if (outline === 'square') {
    const half = 0.86 * r;
    context.rect(x - half, y - half, 2 * half, 2 * half);
  } else if (outline === 'diamond') {
    const half = 1.2 * r;
    context.moveTo(x, y - half);
    context.lineTo(x + half, y);
    context.lineTo(x, y + half);
    context.lineTo(x - half, y);
    context.closePath();
  } else {
    context.moveTo(x + r, y);
    context.arc(x, y, r, 0, 2 * Math.PI);
  }
}

/** A closed outline of flat CSS-pixel pairs as the path. */
function polygonPath(context: DrawContext, points: readonly number[]): void {
  context.beginPath();
  context.moveTo(points[0] as number, points[1] as number);
  for (let index = 2; index + 1 < points.length; index += 2) context.lineTo(points[index] as number, points[index + 1] as number);
  context.closePath();
}

/** Whether a point lies in a convex outline of flat pairs, or on its edge. */
function inConvexPoints(points: readonly number[], px: number, py: number): boolean {
  const corners = points.length / 2;
  let positive = false;
  let negative = false;
  for (let index = 0; index < corners; index += 1) {
    const ax = points[2 * index] as number;
    const ay = points[2 * index + 1] as number;
    const next = (index + 1) % corners;
    const cross = ((points[2 * next] as number) - ax) * (py - ay) - ((points[2 * next + 1] as number) - ay) * (px - ax);
    if (cross > 0) positive = true;
    else if (cross < 0) negative = true;
  }
  return !(positive && negative);
}

/** Whether a point lies inside a closed outline of flat pairs, by the even-odd rule. */
function inPolygon(points: readonly number[], px: number, py: number): boolean {
  let inside = false;
  const corners = points.length / 2;
  for (let index = 0, before = corners - 1; index < corners; before = index, index += 1) {
    const ax = points[2 * index] as number;
    const ay = points[2 * index + 1] as number;
    const bx = points[2 * before] as number;
    const by = points[2 * before + 1] as number;
    if (ay > py !== by > py && px < ((bx - ax) * (py - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

/** Whether the segment from (ax, ay) to (bx, by) meets the box, by clipping it to the box. */
function segmentMeetsBox(ax: number, ay: number, bx: number, by: number, x0: number, y0: number, x1: number, y1: number): boolean {
  let from = 0;
  let to = 1;
  const dx = bx - ax;
  const dy = by - ay;
  const edges: [number, number][] = [
    [-dx, ax - x0],
    [dx, x1 - ax],
    [-dy, ay - y0],
    [dy, y1 - ay],
  ];
  for (const [p, q] of edges) {
    if (p === 0) {
      if (q < 0) return false;
    } else {
      const t = q / p;
      if (p < 0) from = Math.max(from, t);
      else to = Math.min(to, t);
      if (from > to) return false;
    }
  }
  return true;
}

/** Whether a box of half width `hw` and half height `hh` about (cx, cy) lies inside an outline of flat pairs. */
function boxInside(points: readonly number[], convex: boolean, cx: number, cy: number, hw: number, hh: number): boolean {
  if (points.length < 6 || !Number.isFinite(hw) || !Number.isFinite(hh)) return false;
  const corners = [cx - hw, cy - hh, cx + hw, cy - hh, cx + hw, cy + hh, cx - hw, cy + hh];
  for (let index = 0; index < 8; index += 2) {
    const px = corners[index] as number;
    const py = corners[index + 1] as number;
    if (!(convex ? inConvexPoints(points, px, py) : inPolygon(points, px, py))) return false;
  }
  if (convex) return true;
  // An outline that is not convex may reach into the box between its corners.
  const count = points.length / 2;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    if (segmentMeetsBox(points[2 * index] as number, points[2 * index + 1] as number, points[2 * next] as number, points[2 * next + 1] as number, cx - hw, cy - hh, cx + hw, cy + hh)) return false;
  }
  return true;
}

/** A label to draw: its text, where its middle is, and its size. */
interface Label {
  text: string;
  x: number;
  y: number;
  size: number;
}

/** Labels, each clipped to the outline it belongs to. */
interface LabelGroup {
  clip: number[];
  labels: Label[];
}

/** The state of the context a draw is in, so that a value is set only when it changes. */
class Pen {
  private fill: unknown;
  private stroke: unknown;
  private alpha = -1;
  private width = -1;
  private dash = '';
  private font = '';
  private direction = '';
  private readonly context: DrawContext;

  constructor(context: DrawContext) {
    this.context = context;
  }

  fillStyle(value: string): void {
    if (this.fill !== value) this.context.fillStyle = this.fill = value;
  }

  strokeStyle(value: string): void {
    if (this.stroke !== value) this.context.strokeStyle = this.stroke = value;
  }

  globalAlpha(value: number): void {
    if (this.alpha !== value) this.context.globalAlpha = this.alpha = value;
  }

  lineWidth(value: number): void {
    if (this.width !== value) this.context.lineWidth = this.width = value;
  }

  lineDash(value: number[]): void {
    const key = value.join(',');
    if (this.dash === key) return;
    this.dash = key;
    this.context.setLineDash(value);
  }

  fontOf(value: string): void {
    if (this.font !== value) this.context.font = this.font = value;
  }

  directionOf(value: 'ltr' | 'rtl'): void {
    if (this.direction !== value) this.context.direction = this.direction = value;
  }

  /** What `save` and `restore` change: forgotten, so that it is set again. */
  forget(): void {
    this.fill = this.stroke = undefined;
    this.alpha = this.width = -1;
    this.dash = this.font = this.direction = '';
  }
}

/**
 * Draws one level as the viewport shows it, and answers how many places it
 * drew as an outline and how many seats as a mark. It reads only the places
 * whose box meets the viewport, and of those, at the `dots` and `seats`
 * levels, only the seats the index gives for the viewport. A viewport that is
 * no viewport (a scale of zero, a size that is no number) draws nothing but
 * the transform.
 */
export function draw(context: DrawContext, level: ModelLevel, viewport: Viewport, state: DrawState): DrawCounts {
  const counts: DrawCounts = { sections: 0, seats: 0 };
  const dpr = Number.isFinite(state.dpr) && state.dpr > 0 ? state.dpr : 1;
  context.setTransform(dpr, 0, 0, dpr, 0, 0);
  if (!usable(viewport)) return counts;

  const { theme } = state;
  const pen = new Pen(context);
  const { scale } = viewport;
  const [vx0, vy0, vx1, vy1] = viewRect(viewport);
  const toX = (x: number): number => (x - viewport.x) * scale;
  const toY = (y: number): number => (y - viewport.y) * scale;
  const meets = (bounds: readonly number[], margin: number): boolean =>
    !((bounds[2] as number) < vx0 - margin || (bounds[0] as number) > vx1 + margin || (bounds[3] as number) < vy0 - margin || (bounds[1] as number) > vy1 + margin);
  const soldAs = overlayOf(state.overlay);
  const colours = new Map<string, string>();
  const themed = isObject(theme.categoryColors) ? theme.categoryColors : undefined;
  /** A category's colour: the theme's for it, else the store's, else the chart's, else the theme's colour of a free seat. */
  const colourOf = (category: string): string => {
    let colour = colours.get(category);
    if (colour !== undefined) return colour;
    if (themed !== undefined && own(themed, category) && typeof themed[category] === 'string') colour = themed[category] as string;
    else if (own(state.categoryColors, category) && typeof state.categoryColors[category] === 'string') colour = state.categoryColors[category];
    else if (own(level.chartColors, category)) colour = level.chartColors[category];
    colour = colour ?? theme.seatFree;
    colours.set(category, colour);
    return colour;
  };
  /** How much of a place is free, from 0 to 1; `undefined` where availability says nothing of it. */
  const freeShare = (placeId: string, total: number): number | undefined => {
    const counted: unknown = own(state.free, placeId) ? state.free[placeId] : undefined;
    if (!isObject(counted)) return undefined;
    let sum = 0;
    for (const key of Object.keys(counted)) {
      const value = counted[key];
      if (typeof value === 'number' && value > 0 && Number.isFinite(value)) sum += value;
    }
    return total > 0 ? Math.min(1, sum / total) : 0;
  };
  /** The opacity of a place drawn whole: full where it is all free or nothing is known, a quarter where nothing is free. */
  const shareAlpha = (share: number | undefined): number => (share === undefined ? 1 : 0.25 + 0.75 * share);
  const pixels = (points: ArrayLike<number>): number[] => {
    const out: number[] = [];
    for (let index = 0; index + 1 < points.length; index += 2) out.push(toX(points[index] as number), toY(points[index + 1] as number));
    return out;
  };
  const middleOf = (points: readonly number[]): [number, number] => {
    let sx = 0;
    let sy = 0;
    const count = points.length / 2;
    for (let index = 0; index + 1 < points.length; index += 2) {
      sx += points[index] as number;
      sy += points[index + 1] as number;
    }
    return [sx / count, sy / count];
  };
  const fontOf = (size: number): string => `${size}px ${theme.font}`;
  /** A label at the middle of an outline, where it fits whole. */
  const named = (groups: LabelGroup[], text: string | undefined, outline: number[], convex: boolean): void => {
    if (text === undefined || text === '' || outline.length < 6) return;
    const [x, y] = middleOf(outline);
    pen.fontOf(fontOf(NAME_PX));
    const width = context.measureText(text).width;
    if (boxInside(outline, convex, x, y, width / 2, NAME_PX / 2)) groups.push({ clip: outline, labels: [{ text, x, y, size: NAME_PX }] });
  };

  // The background, then from the bottom up: shapes, standing areas, places, seats, labels.
  pen.globalAlpha(1);
  pen.fillStyle(theme.background);
  context.fillRect(0, 0, viewport.width, viewport.height);
  const groups: LabelGroup[] = [];

  for (const shape of level.shapes) {
    if (!meets(shape.bounds, 0)) continue;
    const points = pixels(shape.points.flatMap((point) => (Number.isFinite(point[0]) && Number.isFinite(point[1]) ? [point[0], point[1]] : [])));
    if (points.length < 6) continue;
    polygonPath(context, points);
    if (shape.kind === 'stage') {
      pen.globalAlpha(0.12);
      pen.fillStyle(theme.text);
      context.fill();
      pen.globalAlpha(1);
      pen.strokeStyle(theme.sectionStroke);
      pen.lineWidth(1);
      context.stroke();
    } else if (shape.kind === 'wall') {
      pen.fillStyle(theme.sectionStroke);
      context.fill();
    } else {
      pen.strokeStyle(theme.sectionStroke);
      pen.lineWidth(1);
      context.stroke();
    }
    named(groups, shape.label, points, false);
  }

  for (const area of level.areas) {
    if (!meets(area.bounds, 0)) continue;
    const points = pixels(area.shape.flatMap((point) => (Number.isFinite(point[0]) && Number.isFinite(point[1]) ? [point[0], point[1]] : [])));
    if (points.length < 6) continue;
    polygonPath(context, points);
    pen.globalAlpha(shareAlpha(freeShare(area.id, area.capacity)));
    pen.fillStyle(colourOf(soldAs(area.id, undefined) ?? area.defaultCategory));
    context.fill();
    pen.globalAlpha(1);
    pen.strokeStyle(theme.sectionStroke);
    pen.lineWidth(1);
    context.stroke();
    named(groups, area.name, points, false);
  }

  const seats = new SeatMarks(dpr);
  for (const place of level.places) {
    const block = place.seats !== null && place.seats.count > 0 ? place.seats : null;
    if ((place.outline.length < 6 && block === null) || !meets(place.bounds, 0)) continue;
    const pitchPx = place.pitch * scale;
    const lod = block === null ? 'sections' : lodFor(pitchPx);
    const outline = pixels(place.outline);
    const placeCategory = soldAs(place.id, undefined) ?? place.category;
    if (outline.length >= 6) {
      polygonPath(context, outline);
      pen.globalAlpha(lod === 'sections' ? shareAlpha(freeShare(place.id, place.seatCount)) : 0.08);
      pen.fillStyle(colourOf(placeCategory));
      context.fill();
      pen.globalAlpha(1);
      pen.strokeStyle(theme.sectionStroke);
      pen.lineWidth(1);
      context.stroke();
      counts.sections += 1;
    }
    if (lod === 'sections' || block === null) {
      named(groups, place.name, outline, true);
      continue;
    }
    const radius = lod === 'seats' ? SEAT_RADIUS * pitchPx : dotSize(pitchPx) / 2;
    // As far beyond the edge as a mark reaches: its ring, or the bar over it.
    const margin = (radius * 1.2 + OFFSET + LINE) / scale;
    const taken = own(state.taken, place.id) ? state.taken[place.id] : undefined;
    querySeats(block, vx0 - margin, vy0 - margin, vx1 + margin, vy1 + margin, (index) => {
      const x = block.x[index] as number;
      const y = block.y[index] as number;
      if (x < vx0 - margin || x > vx1 + margin || y < vy0 - margin || y > vy1 + margin) return;
      const id = block.ids[index] as string;
      // What the seat is sold as: the overlay's for the seat, else for its place, else the chart's for the seat.
      const category = soldAs(place.id, id) ?? (block.categories[block.category[index] as number] as string);
      seats.add(lod, stateOf(state, taken, id), block.flags[index] as number, colourOf(category), toX(x), toY(y), radius);
      counts.seats += 1;
    });
    if (lod === 'seats') rowLabels(context, pen, groups, place, outline, pitchPx, radius, fontOf, toX, toY, meets);
    // A table's name in its middle, where its seats leave room for it.
    if (place.kind === 'table') tableName(context, pen, groups, place.name, block, outline, radius, toX, toY);
  }
  seats.draw(context, pen, theme);

  pen.globalAlpha(1);
  for (const group of groups) {
    context.save();
    polygonPath(context, group.clip);
    context.clip();
    pen.fillStyle(theme.text);
    context.textAlign = 'center';
    context.textBaseline = 'middle';
    for (const label of group.labels) {
      pen.fontOf(fontOf(label.size));
      pen.directionOf(textDirection(label.text));
      context.fillText(label.text, label.x, label.y);
    }
    context.restore();
    pen.forget();
  }
  return counts;
}

/** The side of a dot at the `dots` level, in CSS pixels, for a pitch: half of it, from 2 to 5. */
const dotSize = (pitchPx: number): number => Math.max(2, Math.min(5, pitchPx / 2));

/** A table's name at the middle of its outline, where the box of it lies inside the outline and clear of every seat's mark. */
function tableName(
  context: DrawContext,
  pen: Pen,
  groups: LabelGroup[],
  name: string,
  block: SeatBlock,
  outline: number[],
  radius: number,
  toX: (x: number) => number,
  toY: (y: number) => number,
): void {
  if (name === '' || outline.length < 6) return;
  let sx = 0;
  let sy = 0;
  for (let index = 0; index + 1 < outline.length; index += 2) {
    sx += outline[index] as number;
    sy += outline[index + 1] as number;
  }
  const x = sx / (outline.length / 2);
  const y = sy / (outline.length / 2);
  const width = context.measureText(name).width;
  const [hw, hh] = [width / 2, NAME_PX / 2];
  if (!boxInside(outline, true, x, y, hw, hh)) return;
  for (let index = 0; index < block.count; index += 1) {
    // The nearest point of the box to the seat, and whether the seat's mark reaches it.
    const sx2 = toX(block.x[index] as number);
    const sy2 = toY(block.y[index] as number);
    const dx = Math.max(Math.abs(sx2 - x) - hw, 0);
    const dy = Math.max(Math.abs(sy2 - y) - hh, 0);
    if (dx * dx + dy * dy <= (1.2 * radius + OFFSET) ** 2) return;
  }
  groups.push({ clip: outline, labels: [{ text: name, x, y, size: NAME_PX }] });
}

/** A unit vector from (bx, by) to (ax, ay), or `undefined` where the two are one point. */
function away(ax: number, ay: number, bx: number, by: number): [number, number] | undefined {
  const length = Math.hypot(ax - bx, ay - by);
  return length > 0 && Number.isFinite(length) ? [(ax - bx) / length, (ay - by) / length] : undefined;
}

/** The label of each row of a place at each of its ends, beyond its end seat, where it fits inside the place's outline. */
function rowLabels(
  context: DrawContext,
  pen: Pen,
  groups: LabelGroup[],
  place: ModelSection,
  outline: number[],
  pitchPx: number,
  radius: number,
  fontOf: (size: number) => string,
  toX: (x: number) => number,
  toY: (y: number) => number,
  meets: (bounds: readonly number[], margin: number) => boolean,
): void {
  if (outline.length < 6) return;
  const size = Math.max(ROW_LABEL_PX[0], Math.min(ROW_LABEL_PX[1], Math.round(0.45 * pitchPx)));
  const labels: Label[] = [];
  pen.fontOf(fontOf(size));
  for (const row of place.rows) {
    const [fx, fy, mx, my, lx, ly] = row.span;
    if (![fx, fy, mx, my, lx, ly].every(Number.isFinite) || row.label === '') continue;
    const box = [Math.min(fx, mx, lx), Math.min(fy, my, ly), Math.max(fx, mx, lx), Math.max(fy, my, ly)];
    if (!meets(box, 2 * place.pitch)) continue;
    const width = context.measureText(row.label).width;
    const ends: [number, number, [number, number]][] = [
      // Beyond the first seat, away from the middle of the row; for a row of one seat, to its left and to its right.
      [fx, fy, away(fx, fy, mx, my) ?? away(fx, fy, lx, ly) ?? [-1, 0]],
      [lx, ly, away(lx, ly, mx, my) ?? away(lx, ly, fx, fy) ?? [1, 0]],
    ];
    for (const [ex, ey, [ux, uy]] of ends) {
      // As far out as the half of the box that faces the seat, so that the box clears the seat's mark.
      const reach = radius + OFFSET + (Math.abs(ux) * width) / 2 + (Math.abs(uy) * size) / 2;
      const x = toX(ex) + ux * reach;
      const y = toY(ey) + uy * reach;
      if (boxInside(outline, true, x, y, width / 2, size / 2)) labels.push({ text: row.label, x, y, size });
    }
  }
  if (labels.length > 0) groups.push({ clip: outline, labels });
}

/** The marks of the seats of a draw, gathered by how they are drawn, so that each kind is one path. */
class SeatMarks {
  /** By kind, outline and colour: the x and y of each seat, and its radius. */
  private readonly groups = new Map<string, { lod: 'dots' | 'seats'; state: SeatState; outline: Outline; colour: string; points: number[] }>();
  private readonly bars: number[] = [];
  private readonly dpr: number;

  constructor(dpr: number) {
    this.dpr = dpr;
  }

  /** On the device's pixels, so that a dot is as sharp at a ratio of 1.5 as at 2. */
  private snap(value: number): number {
    return Math.round(value * this.dpr) / this.dpr;
  }

  add(lod: 'dots' | 'seats', state: SeatState, flags: number, colour: string, x: number, y: number, radius: number): void {
    const outline = lod === 'dots' ? 'square' : outlineOf(flags);
    // Only a free seat and one being given up are in their category's colour: the others are in the colour of their state.
    const tinted = state === 'free' || state === 'releasing';
    const key = `${lod}|${state}|${outline}|${tinted ? colour : ''}`;
    let group = this.groups.get(key);
    if (group === undefined) {
      group = { lod, state, outline, colour: tinted ? colour : '', points: [] };
      this.groups.set(key, group);
    }
    group.points.push(x, y, radius);
    if (lod === 'seats' && (flags & RESTRICTED_VIEW) !== 0) this.bars.push(x, y, radius);
  }

  draw(context: DrawContext, pen: Pen, theme: PickerTheme): void {
    const order: SeatState[] = ['free', 'releasing', 'taken', 'pending', 'yours'];
    const groups = [...this.groups.values()].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
    for (const group of groups) {
      if (group.lod === 'dots') this.dots(context, pen, theme, group.state, group.colour, group.points);
      else this.seats(context, pen, theme, group.state, group.outline, group.colour, group.points);
    }
    if (this.bars.length > 0) {
      // A restricted view: a bar over the seat, in the colour of text, whatever the seat's state.
      pen.lineDash([]);
      pen.strokeStyle(theme.text);
      pen.lineWidth(LINE);
      context.beginPath();
      for (let index = 0; index < this.bars.length; index += 3) {
        const [x, y, r] = [this.bars[index] as number, this.bars[index + 1] as number, this.bars[index + 2] as number];
        const top = y - 1.2 * r - OFFSET;
        context.moveTo(x - r, top);
        context.lineTo(x + r, top);
      }
      context.stroke();
    }
    pen.lineDash([]);
  }

  private each(points: number[], mark: (x: number, y: number, r: number) => void): void {
    for (let index = 0; index < points.length; index += 3) mark(points[index] as number, points[index + 1] as number, points[index + 2] as number);
  }

  private dots(context: DrawContext, pen: Pen, theme: PickerTheme, state: SeatState, colour: string, points: number[]): void {
    const square = (grow: number) => (x: number, y: number, r: number): void => {
      const side = 2 * r + grow;
      context.rect(this.snap(x - side / 2), this.snap(y - side / 2), side, side);
    };
    pen.lineDash([]);
    if (state === 'taken') {
      // A stroke across where the dot would be, and no dot.
      pen.strokeStyle(theme.seatTaken);
      pen.lineWidth(1);
      context.beginPath();
      this.each(points, (x, y, r) => {
        context.moveTo(x - r, y + r);
        context.lineTo(x + r, y - r);
      });
      context.stroke();
      return;
    }
    if (state === 'pending') {
      pen.strokeStyle(theme.seatPending);
      pen.lineWidth(1);
      context.beginPath();
      this.each(points, square(1));
      context.stroke();
      return;
    }
    pen.fillStyle(state === 'yours' ? theme.seatYours : colour);
    context.beginPath();
    this.each(points, square(state === 'yours' ? 2 : 0));
    context.fill();
    if (state === 'releasing') {
      pen.strokeStyle(theme.seatYours);
      pen.lineWidth(1);
      context.beginPath();
      this.each(points, square(3));
      context.stroke();
    }
  }

  private seats(context: DrawContext, pen: Pen, theme: PickerTheme, state: SeatState, outline: Outline, colour: string, points: number[]): void {
    const path = (grow: number) => (x: number, y: number, r: number): void => seatPath(context, outline, x, y, r + grow);
    if (state === 'free' || state === 'releasing' || state === 'yours') {
      pen.fillStyle(state === 'yours' ? theme.seatYours : colour);
      context.beginPath();
      this.each(points, path(0));
      context.fill();
    }
    if (state === 'yours') {
      // A tick, in the colour of the background on the colour of the buyer's seats.
      pen.lineDash([]);
      pen.strokeStyle(theme.background);
      context.beginPath();
      this.each(points, (x, y, r) => {
        context.moveTo(x - 0.45 * r, y);
        context.lineTo(x - 0.1 * r, y + 0.35 * r);
        context.lineTo(x + 0.45 * r, y - 0.35 * r);
      });
      pen.lineWidth(Math.max(LINE, 0.22 * ((points[2] as number) || 0)));
      context.stroke();
    } else if (state === 'releasing') {
      pen.lineDash([3, 2]);
      pen.strokeStyle(theme.seatYours);
      pen.lineWidth(LINE);
      context.beginPath();
      this.each(points, path(OFFSET));
      context.stroke();
    } else if (state === 'taken') {
      pen.lineDash([]);
      pen.strokeStyle(theme.seatTaken);
      pen.lineWidth(LINE);
      context.beginPath();
      this.each(points, path(0));
      // The stroke across, from the lower left to the upper right.
      this.each(points, (x, y, r) => {
        context.moveTo(x - 0.75 * r, y + 0.75 * r);
        context.lineTo(x + 0.75 * r, y - 0.75 * r);
      });
      context.stroke();
    } else if (state === 'pending') {
      pen.lineDash([1.5, 2]);
      pen.strokeStyle(theme.seatPending);
      pen.lineWidth(LINE);
      context.beginPath();
      this.each(points, path(0));
      context.stroke();
      pen.fillStyle(theme.seatPending);
      context.beginPath();
      this.each(points, (x, y, r) => seatPath(context, 'circle', x, y, 0.3 * r));
      context.fill();
    }
  }
}
