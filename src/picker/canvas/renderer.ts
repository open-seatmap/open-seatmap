// Draws one level of the model onto a 2D context: the standing areas, the
// shapes over them (a stage stands in a standing area), each section and
// table as its level of detail says, and the labels. It is a function of
// what it is handed and of nothing else: it reads no clock, holds nothing
// between two draws, and touches nothing but the context, so that it can run
// wherever a context is, a worker's too. It sets every value it draws with,
// the line dash among them, and takes nothing from what the context held.
//
// The context's transform is set once, at the start of a draw, to the device
// pixel ratio, and everything is then drawn in CSS pixels: a line is as wide
// at a ratio of 3 as at 1, and is drawn on three times the pixels. Positions
// are worked out here, in doubles, from the viewport (`viewport.ts`).
//
// A place whose taken seats are not known is drawn whole at every scale
// (`lod.ts`, `detailOf`): a caller has a section's taken seats before its
// seats are shown, so that a seat that is sold is never drawn free.
//
// At the `sections` level a section or a table is its wedge, filled in its
// category's colour: at full strength where all of it is free or availability
// says nothing of it, and down to a quarter where nothing of it is free; a
// place or a standing area with nothing free has a dashed outline too. At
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
// a restricted view has a short bar just over it. At the `dots` level a free
// seat is a small square, a taken one a stroke, the buyer's a larger square,
// a pending one a hollow square, and one being given up a square with a ring.
//
// The theme's `noCategoryColors` leaves the colours of categories out: places
// and standing areas are filled with the theme's background, a free seat with
// `seatFree`, and everything above is told by its shape. A host turns it on
// with a theme of system colours, under forced colours.
//
// The labels: the names of sections and tables at the `sections` level, and
// a table's in its middle at the others where its seats leave room; the
// labels of a place's rows beyond each end of them at the `seats` level; and
// the names of standing areas and the labels of shapes at every level.
//
//   - Each is drawn whole or not at all: whole where the box the canvas
//     measures for it lies inside the outline it names, and it is clipped to
//     that outline as well, so that what the measure misses of a glyph stays
//     inside.
//   - A name is never put over a shape that is not its own: not on a stage or
//     a wall, and not across the line of decor. A shape's label stays inside
//     its shape. A standing area's name stands at the area's centroid, or,
//     where that is on a shape, in the middle of the largest part of the
//     area clear of every shape over it; else it is not drawn.
//
// A colour of the theme that the context refuses is drawn as the default
// theme's (`themeOn`): a canvas keeps whatever fill it held for a colour it
// refuses, black on a new one.
//   - Some are decided together. The names of places drawn whole are drawn
//     a class at a time (`NameClass`, places of like size): all of a class
//     or none, by whether every one of it on the canvas fits, and its
//     tightest place, wherever it is. The rows of a place are labelled at an
//     end all together or not at all, by the box of the widest of their
//     labels.
//   - No two labels of a draw meet. They are placed in the order of
//     `LABEL_ORDER`: the names of sections and tables, then the label of a
//     stage, then the names of standing areas, then the labels of rows, then
//     those of walls and decor. A group whose box meets one placed before is
//     not drawn, none of it.
//   - Its colour is the theme's text or its background, whichever stands out
//     more from what is painted under the middle of it, where that is 4.5 to 1
//     or more; else black or white (`inkOn`). A colour is read in the forms of
//     `parseColour`, and else as the context reads it, which knows every form
//     CSS has.
//   - Its direction is its own: that of its first letter, as the
//     bidirectional algorithm takes a paragraph's. `direction = 'inherit'` is
//     not enough, because a context of a canvas that is not in a page, or of a
//     worker's canvas, has no element to inherit from and is left to right,
//     which would order a Persian name with digits or Latin letters in it as
//     an English one.

import { defaultTheme, type PickerTheme } from '../theme';
import { SEAT_RADIUS, detailOf, type Lod } from './lod';
import { NAME_PX, type ModelLevel, type ModelSection } from './model';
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
  /** The level of detail each place was drawn at in the frame before, by id, for a caller that draws frame after frame (`lodAfter`). */
  lods?: Readonly<Record<string, Lod>>;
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

/** The size of a label of a section, an area or a shape, in CSS pixels (`model.ts`, which sizes the classes of names by it). */
export { NAME_PX };
export { SEAT_RADIUS };
/** The least and the most size of a row's label, in CSS pixels; between them it is 45% of the pitch. */
export const ROW_LABEL_PX = [8, 12] as const;
/** The width of a seat's ring and stroke, in CSS pixels. */
const LINE = 1.5;
/** The width of the bar over a seat with a restricted view, in CSS pixels. */
const BAR_WIDTH = 1;
/** The width of the tick on the buyer's seat, in CSS pixels: the same on every seat. */
export const TICK_WIDTH = 2;
/** The most parts of a standing area clear of its shapes that are kept, the largest, while they are worked out. */
const FREE_PARTS = 64;
/** The dash of the outline of a place or a standing area that has nothing free, in CSS pixels. */
const SOLD_OUT_DASH: readonly number[] = [4, 3];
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

/** A label to draw: its text, where its middle is, its size, its width as measured in that size, and the outline it names, which it is clipped to. */
interface Label {
  text: string;
  x: number;
  y: number;
  size: number;
  width: number;
  clip: number[];
}

/**
 * The order in which labels are placed, first first: the names of sections
 * and tables, which a buyer chooses; then the label of a stage, which nothing
 * else names; then the names of standing areas; then the labels of rows;
 * then the labels of walls and decor. A group of labels whose box meets the
 * box of one placed before it in the same draw is not drawn, none of it.
 */
export const LABEL_ORDER = ['place', 'stage', 'area', 'row', 'shape'] as const;
type LabelKind = (typeof LABEL_ORDER)[number];

/** Labels that are placed together or not at all: one name, the labels at one end of a place's rows, or the names of a level's places drawn whole. */
interface LabelGroup {
  kind: LabelKind;
  labels: Label[];
}

/** A shape as it is painted: its outline on the canvas and the box of it; a stage and a wall are filled, decor is only its line. */
interface Ink {
  shape: object;
  points: number[];
  box: [number, number, number, number];
  filled: boolean;
}

type Box = [number, number, number, number];
const boxOfLabel = (label: Label): Box => [label.x - label.width / 2, label.y - label.size / 2, label.x + label.width / 2, label.y + label.size / 2];
/** Whether two boxes meet: overlap, or touch. */
const boxesMeet = (a: Box, b: Box): boolean => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/** The groups to draw, in the order of `LABEL_ORDER` and else in the order they were made: each whole, and none of whose boxes meets another's. */
function placeLabels(groups: LabelGroup[]): LabelGroup[] {
  const ranked = groups.map((group, at) => ({ group, at })).sort((a, b) => LABEL_ORDER.indexOf(a.group.kind) - LABEL_ORDER.indexOf(b.group.kind) || a.at - b.at);
  const placed: Box[] = [];
  const kept: LabelGroup[] = [];
  for (const { group } of ranked) {
    const boxes = group.labels.map(boxOfLabel);
    const clear = boxes.every((box, at) => !placed.some((other) => boxesMeet(box, other)) && !boxes.some((other, k) => k !== at && boxesMeet(box, other)));
    if (!clear) continue;
    placed.push(...boxes);
    kept.push(group);
  }
  return kept;
}

/** A number of a colour function: a number, or a percentage of `full`; `undefined` for anything else. */
function amount(text: string, full: number): number | undefined {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/.exec(text);
  if (match === null) return undefined;
  const value = Number(match[1]);
  return match[2] === '%' ? (value / 100) * full : value;
}

/** A hue in degrees, written as a number or with `deg`, `grad`, `rad` or `turn`. */
function hueOf(text: string): number | undefined {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)?$/.exec(text);
  if (match === null) return undefined;
  const value = Number(match[1]);
  const unit = match[2] ?? 'deg';
  return unit === 'deg' ? value : unit === 'grad' ? value * 0.9 : unit === 'rad' ? (value * 180) / Math.PI : value * 360;
}

const clamp = (value: number, most: number): number => Math.min(most, Math.max(0, value));

/**
 * A colour as its three channels from 0 to 255 and its opacity from 0 to 1,
 * where it is written in one of these forms, as a theme may hold it: `#RGB`,
 * `#RGBA`, `#RRGGBB` or `#RRGGBBAA`; `rgb()` or `rgba()`, with commas or with
 * spaces and an optional `/ alpha`, each channel a number or a percentage;
 * `hsl()` or `hsla()` the same way, the hue a number or in `deg`, `grad`,
 * `rad` or `turn`. Values out of range are clamped, as CSS clamps them.
 * `undefined` for any other form: a named colour, a system colour, a newer
 * function. A draw has the context read those for it (`readColour`).
 */
export function parseColour(colour: string): [number, number, number, number] | undefined {
  const text = typeof colour === 'string' ? colour.trim().toLowerCase() : '';
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex !== null) {
    const digits = hex[1] as string;
    const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits;
    const [r, g, b, a] = [0, 2, 4, 6].map((at) => parseInt(full.slice(at, at + 2), 16));
    return [r as number, g as number, b as number, full.length === 8 ? (a as number) / 255 : 1];
  }
  const call = /^(rgba?|hsla?)\((.*)\)$/.exec(text);
  if (call === null) return undefined;
  const inner = (call[2] as string).trim();
  let parts: string[];
  if (inner.includes(',')) parts = inner.split(',').map((part) => part.trim());
  else {
    const [main, alpha, extra] = inner.split('/');
    if (extra !== undefined || main === undefined) return undefined;
    parts = main.trim().split(/\s+/);
    if (alpha !== undefined) parts.push(alpha.trim());
  }
  if (parts.length !== 3 && parts.length !== 4) return undefined;
  const alpha = parts.length === 4 ? amount(parts[3] as string, 1) : 1;
  if (alpha === undefined) return undefined;
  if ((call[1] as string).startsWith('rgb')) {
    const values = parts.slice(0, 3).map((part) => amount(part, 255));
    if (values.some((value) => value === undefined)) return undefined;
    const [r, g, b] = values.map((value) => Math.round(clamp(value as number, 255)));
    return [r as number, g as number, b as number, clamp(alpha, 1)];
  }
  const hue = hueOf(parts[0] as string);
  const saturation = /%$/.test(parts[1] as string) ? amount(parts[1] as string, 1) : undefined;
  const lightness = /%$/.test(parts[2] as string) ? amount(parts[2] as string, 1) : undefined;
  if (hue === undefined || saturation === undefined || lightness === undefined) return undefined;
  const [h, sat, light] = [(((hue % 360) + 360) % 360) / 360, clamp(saturation, 1), clamp(lightness, 1)];
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const channel = (t: number): number => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    const value = u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p;
    return Math.round(value * 255);
  };
  return sat === 0 ? [Math.round(light * 255), Math.round(light * 255), Math.round(light * 255), clamp(alpha, 1)] : [channel(h + 1 / 3), channel(h), channel(h - 1 / 3), clamp(alpha, 1)];
}

/**
 * What the context answers for a colour set as its fill style, or `undefined`
 * where it refuses it. A colour it refuses leaves the fill style as it was,
 * so a mark is set first, and a second where the answer is the first mark
 * itself. It leaves the fill style as it sets it.
 */
function answerOf(context: Pick<CanvasRenderingContext2D, 'fillStyle'>, colour: string): string | undefined {
  for (const mark of ['#010203', '#030201']) {
    context.fillStyle = mark;
    context.fillStyle = colour;
    const answer = context.fillStyle;
    if (answer !== mark) return typeof answer === 'string' ? answer : undefined;
  }
  return undefined;
}

/**
 * A colour read as written (`parseColour`), or else as the context reads it,
 * which knows every form CSS has, a named colour and a system colour among
 * them: set as its fill style, the context answers it in a form
 * `parseColour` reads (`answerOf`). The fill style is put back afterwards.
 * `undefined` for a colour neither can read.
 */
export function colourOn(context: Pick<CanvasRenderingContext2D, 'fillStyle'>, colour: string): [number, number, number, number] | undefined {
  const written = parseColour(colour);
  if (written !== undefined || typeof colour !== 'string') return written;
  const before = context.fillStyle;
  const answer = answerOf(context, colour);
  context.fillStyle = before;
  return answer === undefined ? undefined : parseColour(answer);
}

/** The colours of a theme. */
const THEME_COLOURS = ['background', 'text', 'seatFree', 'seatTaken', 'seatYours', 'seatPending', 'sectionStroke', 'focusRing', 'textMuted', 'seatTakenFill', 'stageFill', 'stageText'] as const;

/** Whether the context takes a colour (`answerOf`). It leaves the fill style as it sets it: it is asked before a draw sets any value. */
const takes = (context: Pick<CanvasRenderingContext2D, 'fillStyle'>, colour: string): boolean => parseColour(colour) !== undefined || answerOf(context, colour) !== undefined;

/**
 * The theme a draw draws with: the one handed over, but for a colour of it
 * that the context refuses, which is the default theme's instead. A canvas
 * keeps whatever fill it held for a colour it refuses (black, on a new one),
 * so a background written wrongly would otherwise be painted black.
 */
export function themeOn(context: Pick<CanvasRenderingContext2D, 'fillStyle'>, theme: PickerTheme): PickerTheme {
  let mended: PickerTheme | undefined;
  for (const key of THEME_COLOURS) {
    if (typeof theme[key] === 'string' && takes(context, theme[key])) continue;
    mended ??= { ...theme };
    mended[key] = defaultTheme[key];
  }
  return mended ?? theme;
}

/** The relative luminance of a colour, as WCAG 2 defines it. */
const luminanceOf = (rgb: readonly number[]): number => {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** The contrast ratio of two colours, from 1 to 21, as WCAG 2 defines it. */
export function contrastOf(a: readonly number[], b: readonly number[]): number {
  const [la, lb] = [luminanceOf(a), luminanceOf(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The contrast a label has against what is under it, at the least. */
export const LABEL_CONTRAST = 4.5;

/**
 * The colour of a label on a ground: the theme's text or its background,
 * whichever has the more contrast with the ground, where that is 4.5 to 1 or
 * more; else black or white, whichever has the more, which is always more
 * than 4.5 to 1. Where the ground cannot be read but the fill the label is on
 * can, black or white against that fill. Where neither can be read, the
 * theme's text, which the theme pairs with its background.
 */
export function inkOn(ground: Ground, theme: PickerTheme, read: (colour: string) => readonly number[] | undefined = parseColour): string {
  const under = ground.ground ?? ground.fill;
  if (under === undefined) return theme.text;
  if (ground.ground !== undefined) {
    let best: string | undefined;
    let most = 0;
    for (const token of [theme.text, theme.background]) {
      const rgb = read(token);
      if (rgb === undefined || (rgb[3] ?? 1) < 1) continue;
      const ratio = contrastOf(rgb, under);
      if (ratio > most) {
        best = token;
        most = ratio;
      }
    }
    if (best !== undefined && most >= LABEL_CONTRAST) return best;
  }
  return contrastOf([0, 0, 0], under) >= contrastOf([255, 255, 255], under) ? '#000000' : '#FFFFFF';
}

/** The points of an outline of the format as flat pairs, those of them that are two numbers; a list that is none is no point. */
function pairs(points: unknown): number[] {
  const flat: number[] = [];
  for (const point of Array.isArray(points) ? (points as unknown[]) : []) {
    if (Array.isArray(point) && Number.isFinite(point[0]) && Number.isFinite(point[1])) flat.push(point[0] as number, point[1] as number);
  }
  return flat;
}

/** The middle of an outline's area, its centroid; the mean of its corners where it has no area. */
function centroidOf(points: readonly number[]): [number, number] {
  const count = points.length / 2;
  let area = 0;
  let sx = 0;
  let sy = 0;
  let mx = 0;
  let my = 0;
  for (let at = 0; at < count; at += 1) {
    const [ax, ay] = [points[2 * at] as number, points[2 * at + 1] as number];
    const next = (at + 1) % count;
    const [bx, by] = [points[2 * next] as number, points[2 * next + 1] as number];
    const cross = ax * by - bx * ay;
    area += cross;
    sx += (ax + bx) * cross;
    sy += (ay + by) * cross;
    mx += ax;
    my += ay;
  }
  // An area this small against the outline's size is none: the corners' mean, which is finite.
  const [x0, y0, x1, y1] = boundsOfPoints(points) ?? [0, 0, 0, 0];
  if (!(Math.abs(area) > 1e-9 * Math.max(1, (x1 - x0) * (y1 - y0)))) return [mx / count, my / count];
  return [sx / (3 * area), sy / (3 * area)];
}

/** The box of an outline of flat pairs, or `undefined` for none. */
function boundsOfPoints(points: readonly number[]): Box | undefined {
  if (points.length < 6) return undefined;
  const box: Box = [Infinity, Infinity, -Infinity, -Infinity];
  for (let at = 0; at + 1 < points.length; at += 2) {
    const [x, y] = [points[at] as number, points[at + 1] as number];
    box[0] = Math.min(box[0], x);
    box[1] = Math.min(box[1], y);
    box[2] = Math.max(box[2], x);
    box[3] = Math.max(box[3], y);
  }
  return box;
}

/** Whether a box meets a painted shape: crosses its line, or, for a stage or a wall, lies on it. */
function boxMeetsInk(box: Box, ink: Ink): boolean {
  if (!boxesMeet(box, ink.box)) return false;
  const count = ink.points.length / 2;
  for (let at = 0; at < count; at += 1) {
    const next = (at + 1) % count;
    if (segmentMeetsBox(ink.points[2 * at] as number, ink.points[2 * at + 1] as number, ink.points[2 * next] as number, ink.points[2 * next + 1] as number, box[0], box[1], box[2], box[3])) return true;
  }
  return ink.filled && inPolygon(ink.points, (box[0] + box[2]) / 2, (box[1] + box[3]) / 2);
}

/** Something filled under the labels: its outline on the canvas, its colour and its opacity. */
interface Layer {
  points: number[];
  convex: boolean;
  box: Box;
  colour: string;
  alpha: number;
}

/**
 * What is painted under a point: `ground`, the colour there, where it can be
 * read; and `fill`, the topmost fill there whose colour can be read, as a
 * fallback where the ground cannot.
 */
export interface Ground {
  ground: number[] | undefined;
  fill: number[] | undefined;
}

/**
 * The colour painted at a point of the canvas: the background, with each
 * layer that holds the point laid over it in turn. A layer whose colour
 * cannot be read leaves the ground unknown, and an opaque layer whose colour
 * can sets it again, so that a background written in a form nobody reads
 * does not hide the colour of a wedge drawn at full strength.
 */
function groundAt(background: string, layers: readonly Layer[], x: number, y: number, read: (colour: string) => readonly number[] | undefined): Ground {
  const base = read(background);
  let ground: number[] | undefined = base !== undefined && (base[3] ?? 1) >= 1 ? [base[0] as number, base[1] as number, base[2] as number] : undefined;
  let fill: number[] | undefined;
  for (const layer of layers) {
    const [x0, y0, x1, y1] = layer.box;
    if (x < x0 || x > x1 || y < y0 || y > y1) continue;
    if (!(layer.convex ? inConvexPoints(layer.points, x, y) : inPolygon(layer.points, x, y))) continue;
    const top = read(layer.colour);
    if (top === undefined) {
      ground = undefined;
      continue;
    }
    const alpha = layer.alpha * (top[3] ?? 1);
    const rgb = [top[0] as number, top[1] as number, top[2] as number];
    fill = rgb;
    if (alpha >= 1) ground = rgb;
    else if (ground !== undefined) ground = ground.map((value, at) => alpha * (rgb[at] as number) + (1 - alpha) * value);
  }
  return { ground, fill };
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

  lineDash(value: readonly number[]): void {
    const key = value.join(',');
    if (this.dash === key) return;
    this.dash = key;
    // The context copies the list it is given: it never writes to it.
    this.context.setLineDash(value as number[]);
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
  // Whatever dash the context was left with is not this draw's: the pen takes the context to be without one.
  context.setLineDash([]);

  const theme = themeOn(context, state.theme);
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
  const fontOf = (size: number): string => `${size}px ${theme.font}`;
  const nameWidths = new Map<string, number>();
  /** The width of a name in the size of names, measured once a draw. */
  const nameWidth = (text: string): number => {
    let width = nameWidths.get(text);
    if (width === undefined) {
      pen.fontOf(fontOf(NAME_PX));
      width = context.measureText(text).width;
      nameWidths.set(text, width);
    }
    return width;
  };
  // Every shape as it is painted, so that no name is put over one that is not its own.
  const inks: Ink[] = [];
  for (const shape of level.shapes) {
    const points = pixels(pairs(shape.points));
    const box = boundsOfPoints(points);
    if (box !== undefined) inks.push({ shape, points, box, filled: shape.kind !== 'decor' });
  }
  /** Whether a box is clear of every shape but `own`: not on a stage or a wall, and not across the line of decor. */
  const clearOfShapes = (box: Box, own?: object): boolean => inks.every((ink) => ink.shape === own || !boxMeetsInk(box, ink));
  /**
   * Where a standing area's name may stand beside the shapes painted over it: the middles of the parts of the area's
   * box clear of every one of them, largest first. The parts are taken shape by shape: each part that a shape's box
   * reaches into gives way to the four parts of it above, below, left and right of that box. At most `FREE_PARTS`
   * parts are kept, the largest; a part inside another stays, as one more place to try.
   */
  const besideShapes = (outline: number[]): [number, number][] => {
    const area = boundsOfPoints(outline);
    if (area === undefined) return [];
    const over = inks.filter((ink) => boxesMeet(ink.box, area));
    if (over.length === 0) return [];
    const size = (box: Box): number => (box[2] - box[0]) * (box[3] - box[1]);
    let free: Box[] = [area];
    for (const { box: [s0, t0, s1, t1] } of over) {
      const next: Box[] = [];
      for (const part of free) {
        const [x0, y0, x1, y1] = part;
        if (s1 <= x0 || s0 >= x1 || t1 <= y0 || t0 >= y1) {
          next.push(part);
          continue;
        }
        if (t0 > y0) next.push([x0, y0, x1, t0]);
        if (t1 < y1) next.push([x0, t1, x1, y1]);
        if (s0 > x0) next.push([x0, y0, s0, y1]);
        if (s1 < x1) next.push([s1, y0, x1, y1]);
      }
      free = next.sort((a, b) => size(b) - size(a)).slice(0, FREE_PARTS);
    }
    return free.map((part) => [(part[0] + part[2]) / 2, (part[1] + part[3]) / 2]);
  };
  /**
   * A name inside the outline it names, where it fits whole and is clear of every shape but its own: at the outline's
   * centroid, or, for a standing area, beside the shapes painted over it.
   */
  const named = (groups: LabelGroup[], kind: LabelKind, text: string | undefined, outline: number[], convex: boolean, own?: object): void => {
    if (text === undefined || text === '' || outline.length < 6) return;
    const width = nameWidth(text);
    const [hw, hh] = [width / 2, NAME_PX / 2];
    const anchors = [centroidOf(outline), ...(kind === 'area' ? besideShapes(outline) : [])];
    for (const [x, y] of anchors) {
      if (!boxInside(outline, convex, x, y, hw, hh) || !clearOfShapes([x - hw, y - hh, x + hw, y + hh], own)) continue;
      groups.push({ kind, labels: [{ text, x, y, size: NAME_PX, width, clip: outline }] });
      return;
    }
  };

  // A colour as the ink of a label needs it, once a draw for each colour.
  const read = new Map<string, readonly number[] | undefined>();
  const readColour = (colour: string): readonly number[] | undefined => {
    if (!read.has(colour)) read.set(colour, colourOn(context, colour));
    return read.get(colour);
  };

  // Without the colours of categories, places and areas are the background, and a free seat the theme's own colour.
  const plain = theme.noCategoryColors === true;
  // What is filled, in the order it is painted, for the colour of the labels over it.
  const layers: Layer[] = [];
  const layer = (points: number[], convex: boolean, colour: string, alpha: number): void => {
    const box = boundsOfPoints(points);
    if (box !== undefined) layers.push({ points, convex, box, colour, alpha });
  };

  // The background, then from the bottom up: standing areas, shapes (a stage stands in a standing area), places, seats,
  // labels.
  pen.globalAlpha(1);
  pen.fillStyle(theme.background);
  context.fillRect(0, 0, viewport.width, viewport.height);
  const groups: LabelGroup[] = [];

  for (const area of level.areas) {
    if (!meets(area.bounds, 0)) continue;
    const points = pixels(pairs(area.shape));
    if (points.length < 6) continue;
    polygonPath(context, points);
    const share = freeShare(area.id, area.capacity);
    const fill = plain ? theme.background : colourOf(soldAs(area.id, undefined) ?? area.defaultCategory);
    const alpha = plain ? 1 : shareAlpha(share);
    pen.globalAlpha(alpha);
    pen.fillStyle(fill);
    context.fill();
    layer(points, false, fill, alpha);
    pen.globalAlpha(1);
    pen.strokeStyle(theme.sectionStroke);
    pen.lineWidth(1);
    pen.lineDash(share === 0 ? SOLD_OUT_DASH : []);
    context.stroke();
    pen.lineDash([]);
    named(groups, 'area', area.name, points, false);
  }

  for (const shape of level.shapes) {
    if (!meets(shape.bounds, 0)) continue;
    const points = pixels(pairs(shape.points));
    if (points.length < 6) continue;
    polygonPath(context, points);
    if (shape.kind === 'stage') {
      pen.globalAlpha(0.12);
      pen.fillStyle(theme.text);
      context.fill();
      layer(points, false, theme.text, 0.12);
      pen.globalAlpha(1);
      pen.strokeStyle(theme.sectionStroke);
      pen.lineWidth(1);
      context.stroke();
    } else if (shape.kind === 'wall') {
      pen.fillStyle(theme.sectionStroke);
      context.fill();
      layer(points, false, theme.sectionStroke, 1);
    } else {
      pen.strokeStyle(theme.sectionStroke);
      pen.lineWidth(1);
      context.stroke();
    }
    named(groups, shape.kind === 'stage' ? 'stage' : 'shape', shape.label, points, false, shape);
  }

  const seats = new SeatMarks(dpr);
  // The places drawn whole on the canvas, by their class of names.
  const whole = new Map<number, { place: ModelSection; outline: number[] }[]>();
  for (const place of level.places) {
    const block = place.seats !== null && place.seats.count > 0 ? place.seats : null;
    if (!meets(place.bounds, 0) || (place.outline.length < 6 && block === null)) continue;
    // Whole where its seats or their state are not known: `detailOf` says when.
    const { lod, pitchPx, radius } = detailOf(place, scale, state.taken, state.lods);
    const outline = pixels(place.outline);
    const placeCategory = soldAs(place.id, undefined) ?? place.category;
    if (outline.length >= 6) {
      polygonPath(context, outline);
      // Whole: the place's colour, as strong as it is free. Under its seats: a faint plate, or none without colours.
      const share = lod === 'sections' ? freeShare(place.id, place.seatCount) : undefined;
      const fill = plain ? theme.background : colourOf(placeCategory);
      const alpha = lod === 'sections' ? (plain ? 1 : shareAlpha(share)) : plain ? 0 : 0.08;
      if (alpha > 0) {
        pen.globalAlpha(alpha);
        pen.fillStyle(fill);
        context.fill();
        layer(outline, true, fill, alpha);
      }
      pen.globalAlpha(1);
      pen.strokeStyle(theme.sectionStroke);
      pen.lineWidth(1);
      // Nothing free: told by the outline's dash as well as by the tint, which a theme without colours has not.
      pen.lineDash(share === 0 ? SOLD_OUT_DASH : []);
      context.stroke();
      pen.lineDash([]);
      counts.sections += 1;
    }
    if (lod === 'sections' || block === null) {
      // Its name, with those of its class: below.
      if (outline.length >= 6 && place.nameClass >= 0) {
        const members = whole.get(place.nameClass) ?? [];
        members.push({ place, outline });
        whole.set(place.nameClass, members);
      }
      continue;
    }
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
      seats.add(lod, stateOf(state, taken, id), block.flags[index] as number, plain ? theme.seatFree : colourOf(category), toX(x), toY(y), radius);
      counts.seats += 1;
    });
    if (lod === 'seats') rowLabels(context, pen, groups, place, outline, pitchPx, place.rowGap * scale, radius, fontOf, toX, toY, meets, clearOfShapes);
    // A table's name in its middle, where its seats leave room for it.
    if (place.kind === 'table') tableName(context, pen, groups, place.name, block, outline, radius, nameWidth, toX, toY, clearOfShapes);
  }
  seats.draw(context, pen, theme);

  // The names of the places drawn whole, a class of like size all together or none: every place of the class on the
  // canvas, and the class's tightest place wherever it is, must have its name fit its wedge clear of every shape. So a
  // name never stands alone among its like, does not come and go as the map is moved, and a small place does not keep
  // the names off large ones. Only the places on the canvas, and one more for each class, are read.
  const fits = (place: ModelSection, outline: number[]): Label | undefined => {
    const [x, y] = centroidOf(outline);
    const width = nameWidth(place.name);
    const box: Box = [x - width / 2, y - NAME_PX / 2, x + width / 2, y + NAME_PX / 2];
    if (!boxInside(outline, true, x, y, width / 2, NAME_PX / 2) || !clearOfShapes(box)) return undefined;
    return { text: place.name, x, y, size: NAME_PX, width, clip: outline };
  };
  for (const [index, members] of whole) {
    const labels: Label[] = [];
    let every = true;
    for (const { place, outline } of members) {
      const label = place.name === '' ? undefined : fits(place, outline);
      if (label === undefined) {
        every = false;
        break;
      }
      if (boxesMeet(boxOfLabel(label), [0, 0, viewport.width, viewport.height])) labels.push(label);
    }
    const tightest = level.nameClasses[index]?.tightest;
    if (every && tightest !== undefined && !members.some((member) => member.place === tightest) && detailOf(tightest, scale, state.taken, state.lods).lod === 'sections') {
      every = tightest.name !== '' && fits(tightest, pixels(tightest.outline)) !== undefined;
    }
    if (every && labels.length > 0) groups.push({ kind: 'place', labels });
  }

  pen.globalAlpha(1);
  let clipped: number[] | undefined;
  for (const group of placeLabels(groups)) {
    for (const label of group.labels) {
      if (label.clip !== clipped) {
        if (clipped !== undefined) context.restore();
        context.save();
        pen.forget();
        polygonPath(context, label.clip);
        context.clip();
        context.textAlign = 'center';
        context.textBaseline = 'middle';
        clipped = label.clip;
      }
      // In whichever of the theme's text and background stands out from what is painted under it.
      pen.fillStyle(inkOn(groundAt(theme.background, layers, label.x, label.y, readColour), theme, readColour));
      pen.fontOf(fontOf(label.size));
      pen.directionOf(textDirection(label.text));
      context.fillText(label.text, label.x, label.y);
    }
  }
  if (clipped !== undefined) {
    context.restore();
    pen.forget();
  }
  return counts;
}

/** A table's name at the middle of its outline, where the box of it lies inside the outline and clear of every seat's mark. */
function tableName(
  context: DrawContext,
  pen: Pen,
  groups: LabelGroup[],
  name: string,
  block: SeatBlock,
  outline: number[],
  radius: number,
  nameWidth: (text: string) => number,
  toX: (x: number) => number,
  toY: (y: number) => number,
  clearOfShapes: (box: Box) => boolean,
): void {
  if (name === '' || outline.length < 6) return;
  const [x, y] = centroidOf(outline);
  // Measured in the size it is drawn in, whatever the context held before.
  const width = nameWidth(name);
  const [hw, hh] = [width / 2, NAME_PX / 2];
  if (!boxInside(outline, true, x, y, hw, hh) || !clearOfShapes([x - hw, y - hh, x + hw, y + hh])) return;
  for (let index = 0; index < block.count; index += 1) {
    // The nearest point of the box to the seat, and whether the seat's mark reaches it.
    const sx2 = toX(block.x[index] as number);
    const sy2 = toY(block.y[index] as number);
    const dx = Math.max(Math.abs(sx2 - x) - hw, 0);
    const dy = Math.max(Math.abs(sy2 - y) - hh, 0);
    if (dx * dx + dy * dy <= (1.2 * radius + OFFSET) ** 2) return;
  }
  groups.push({ kind: 'place', labels: [{ text: name, x, y, size: NAME_PX, width, clip: outline }] });
}

/** A unit vector from (bx, by) to (ax, ay), or `undefined` where the two are one point. */
function away(ax: number, ay: number, bx: number, by: number): [number, number] | undefined {
  const length = Math.hypot(ax - bx, ay - by);
  return length > 0 && Number.isFinite(length) ? [(ax - bx) / length, (ay - by) / length] : undefined;
}

/**
 * The labels of a place's rows at each end of them, beyond the end seat. Each
 * end is decided once, for every row of the place, by its widest label: the
 * labels of an end are drawn where a box as wide as the widest, at every row,
 * lies inside the outline, and none of them where one does not, so that rows
 * are never labelled one here and one not. Their size is 45% of the pitch,
 * and no more than 70% of the distance between rows, from 8 to 12 pixels.
 */
function rowLabels(
  context: DrawContext,
  pen: Pen,
  groups: LabelGroup[],
  place: ModelSection,
  outline: number[],
  pitchPx: number,
  gapPx: number,
  radius: number,
  fontOf: (size: number) => string,
  toX: (x: number) => number,
  toY: (y: number) => number,
  meets: (bounds: readonly number[], margin: number) => boolean,
  clearOfShapes: (box: Box) => boolean,
): void {
  if (outline.length < 6) return;
  const size = Math.max(ROW_LABEL_PX[0], Math.min(ROW_LABEL_PX[1], Math.round(Math.min(0.45 * pitchPx, 0.7 * gapPx))));
  pen.fontOf(fontOf(size));
  const widths = new Map<string, number>();
  const widthOf = (text: string): number => {
    let width = widths.get(text);
    if (width === undefined) {
      width = context.measureText(text).width;
      widths.set(text, width);
    }
    return width;
  };
  const rows = place.rows.filter((row) => row.label !== '' && row.span.every(Number.isFinite));
  let widest = 0;
  for (const row of rows) widest = Math.max(widest, widthOf(row.label));
  if (rows.length === 0 || !(widest > 0)) return;
  // Clear of the end seat's mark at its widest shape, a diamond's point, by a pixel. The margin of a wedge is one pitch,
  // so a label needs about half of it and its own width: from about 17 pixels from seat to seat for one letter.
  const clear = 1.2 * radius + 1;
  for (const end of ['first', 'last'] as const) {
    const labels: Label[] = [];
    let fits = true;
    for (const row of rows) {
      const [fx, fy, mx, my, lx, ly] = row.span;
      // Beyond the end seat, away from the middle of the row; for a row of one seat, to its left and to its right.
      const [ex, ey, [ux, uy]] =
        end === 'first' ? [fx, fy, away(fx, fy, mx, my) ?? away(fx, fy, lx, ly) ?? [-1, 0]] : [lx, ly, away(lx, ly, mx, my) ?? away(lx, ly, fx, fy) ?? [1, 0]];
      // As far out as the half of the widest box that faces the seat.
      const reach = clear + (Math.abs(ux) * widest) / 2 + (Math.abs(uy) * size) / 2;
      const x = toX(ex) + ux * reach;
      const y = toY(ey) + uy * reach;
      if (!boxInside(outline, true, x, y, widest / 2, size / 2) || !clearOfShapes([x - widest / 2, y - size / 2, x + widest / 2, y + size / 2])) {
        fits = false;
        break;
      }
      const box = [Math.min(fx, mx, lx), Math.min(fy, my, ly), Math.max(fx, mx, lx), Math.max(fy, my, ly)];
      if (meets(box, 2 * place.pitch)) labels.push({ text: row.label, x, y, size, width: widthOf(row.label), clip: outline });
    }
    if (fits && labels.length > 0) groups.push({ kind: 'row', labels });
  }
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
    // How far the mark reaches above its middle, as a share of its radius: a circle, a square, a diamond's point.
    if (lod === 'seats' && (flags & RESTRICTED_VIEW) !== 0) this.bars.push(x, y, radius, outline === 'square' ? 0.86 : outline === 'diamond' ? 1.2 : 1);
  }

  draw(context: DrawContext, pen: Pen, theme: PickerTheme): void {
    const order: SeatState[] = ['free', 'releasing', 'taken', 'pending', 'yours'];
    const groups = [...this.groups.values()].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
    for (const group of groups) {
      if (group.lod === 'dots') this.dots(context, pen, theme, group.state, group.colour, group.points);
      else this.seats(context, pen, theme, group.state, group.outline, group.colour, group.points);
    }
    if (this.bars.length > 0) {
      // A restricted view: a bar over the seat, in the colour of text, whatever the seat's state: a pixel above the top
      // of its own mark, whatever the mark's shape, a pixel wide and shorter than the seat. Where rows stand one pitch
      // apart it stays clear of the seat before it from the seats level up; but for a diamond under a diamond, whose two
      // points are less than a pixel and a half apart below 17 pixels from seat to seat.
      pen.lineDash([]);
      pen.strokeStyle(theme.text);
      pen.lineWidth(BAR_WIDTH);
      context.beginPath();
      for (let index = 0; index < this.bars.length; index += 4) {
        const [x, y, r, reach] = [this.bars[index] as number, this.bars[index + 1] as number, this.bars[index + 2] as number, this.bars[index + 3] as number];
        const top = y - reach * r - 1;
        context.moveTo(x - 0.7 * r, top);
        context.lineTo(x + 0.7 * r, top);
      }
      context.stroke();
    }
    pen.lineDash([]);
  }

  private each(points: number[], mark: (x: number, y: number, r: number) => void): void {
    for (let index = 0; index < points.length; index += 3) mark(points[index] as number, points[index + 1] as number, points[index + 2] as number);
  }

  private dots(context: DrawContext, pen: Pen, theme: PickerTheme, state: SeatState, colour: string, points: number[]): void {
    // On the device's pixels: the corner and the side of a dot, and an outline a whole number of device pixels wide,
    // which is sharp where its edge is on a pixel's middle for an odd width and on a pixel's edge for an even one.
    const device = Math.max(1, Math.round(this.dpr));
    const outlineWidth = device / this.dpr;
    const shift = device % 2 === 1 ? 0.5 / this.dpr : 0;
    const square = (grow: number, stroked: boolean) => (x: number, y: number, r: number): void => {
      const side = Math.max(1 / this.dpr, this.snap(2 * r + grow));
      const offset = stroked ? shift : 0;
      context.rect(this.snap(x - side / 2) + offset, this.snap(y - side / 2) + offset, side, side);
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
      pen.lineWidth(outlineWidth);
      context.beginPath();
      this.each(points, square(1, true));
      context.stroke();
      return;
    }
    pen.fillStyle(state === 'yours' ? theme.seatYours : colour);
    context.beginPath();
    this.each(points, square(state === 'yours' ? 2 : 0, false));
    context.fill();
    if (state === 'releasing') {
      pen.strokeStyle(theme.seatYours);
      pen.lineWidth(outlineWidth);
      context.beginPath();
      this.each(points, square(3, true));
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
      pen.lineWidth(TICK_WIDTH);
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
