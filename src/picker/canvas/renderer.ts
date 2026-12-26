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
// At the `sections` level a section or a table is its wedge, its corners
// rounded, filled in its category's colour: at full strength where all of it
// is free or availability says nothing of it, and down to a quarter where
// nothing of it is free; a place or a standing area with nothing free has a
// dashed outline too. At the `dots` and `seats` levels a section is drawn on
// its plate (`ModelSection.plate`) and a table on its top (`tableTop`), or on
// its outline where its seats leave no room for a top, each its category's
// colour at the theme's `plateAlpha`, its corners rounded and with no
// outline, but a dashed one where nothing of it is free. A standing
// area is drawn as a place is, by the level's pitch: whole at the `sections`
// level, else as a plate. A stage is filled in the theme's `stageFill`, its
// corners rounded, and the edge of it that faces the level's seats bulges
// toward them; it is named by the chart's label, else by the host's word
// (`DrawState.stageLabel`), in `stageText`, in the middle of the part of it
// on the canvas and below the bar over the canvas's top (`DrawState.bandTop`).
// A wall is filled in `stageFill`, and decor is a line in `seatTaken`. Under
// `noCategoryColors` a stage and a wall have a 1 px line in `sectionStroke`
// too: under forced colours `stageFill` is the colour of the canvas.
//
// A seat's state is never in its colour alone. At the `seats` level, which is
// where a buyer chooses, a seat is its mark (`marks.ts`): free, under a
// pointer (`DrawState.hover`), with the focus (`DrawState.focused`), the
// buyer's, on its way in, on its way out, or taken, each with a fill, a ring,
// a tick, a dot or an × of its own; and its flags are in its shape, whatever
// its state: a wheelchair space is a rounded square with a figure of a
// wheelchair, a companion seat a rounded diamond, any other seat a circle; a
// seat with a restricted view has a bar over it. The radius of a mark is the
// share of the pitch `DrawState.seatRadius` gives. From a pitch of 44 CSS
// pixels (`NUMBERS_FROM_PX`), the mark of a free, hovered, focused or
// releasing seat that is not a wheelchair space carries the seat's number,
// as `drawMark` draws it: 600 at 0.9 of the radius, from 10 to 13 pixels, in
// the ink that stands out on the seat's colour; only where it fits inside
// the mark (`numberFits`) and meets no other number. A place whose marks
// carried their numbers in the frame before (`DrawState.numbered`) keeps
// them down to a tenth below 44. At the `dots` level a free seat is a small
// square, a taken one a stroke, the buyer's a larger square, a pending one a
// hollow square, and one being given up a square with a dashed ring.
//
// The theme's `noCategoryColors` leaves the colours of categories out: places
// and standing areas are filled with the theme's background, a free seat with
// `seatFree`, and everything above is told by its shape. A host turns it on
// with a theme of system colours, under forced colours.
//
// A highlight (`DrawState.highlight`) brings one category forward: at its full
// strength, the seats of every other category are drawn at 0.26 of their
// opacity (`SEAT_DIM`), their numbers and bars with them, and the places and
// standing areas of every other category, whole or as plates, with their
// captions, at 0.40 (`PLACE_DIM`); between no strength and full, as far
// between. A place's category is what the overlay sells it as, else its own;
// a seat's, what the overlay sells the seat as, else the chart's. The names,
// the stage and the shapes are drawn as they are.
//
// The labels: the names of sections and tables at the `sections` level, and
// a table's in its middle at the others where its seats leave room; a
// section's caption above its plate at the `dots` and `seats` levels, and a
// standing area's inside the area, where the draw is handed one
// (`DrawState.captions`, in the host's words: the renderer writes no word of
// its own); the letters of a place's rows beyond each end of them at the
// `seats` level; the names of standing areas, at every level where no caption
// of theirs is drawn; and the labels of shapes at every level.
//
//   - Each is drawn whole or not at all: whole where the box the canvas
//     measures for it lies inside the outline it names, and it is clipped to
//     that outline as well, so that what the measure misses of a glyph stays
//     inside. A row's letter names its place's plate. A caption stands
//     outside its plate: it is drawn where every part of it lies on the
//     canvas, below the bar over its top, and clear of every seat drawn as a
//     dot or a mark, its own place's or another's, by as far as the seat's
//     dot or mark reaches in any state and 2.5 pixels more; and it is clipped
//     to the canvas.
//   - A caption is one line above the edge of the plate that faces up the
//     canvas most nearly, the plate's front where its seats face up it: the
//     title from the edge's left end, at 650 and 14 pixels (12.5 at a
//     phone's size, `DrawState.compact`), then 6 pixels on the detail, at 500
//     and 13, and the free count at 500 and 13 to the edge's right end; the
//     foot of each 12 pixels above the edge's higher end, 9 at a phone's
//     size. Where the parts, 6 pixels apart, do not fit between the edge's
//     ends, none of it is drawn: a caption is never cut.
//   - A standing area's caption is one line inside the area: the title, the
//     detail and the free count in those sizes, 6 pixels apart, their feet
//     level, the line's middle at the area's centroid or, where it does not
//     fit there, where the area's name would stand beside the shapes over
//     it. It is drawn whole or not at all: where every part lies inside the
//     area, on the canvas below the bar, clear of every shape and of every
//     seat as a section's caption is; and it is clipped to the area. Where
//     it is not drawn, for any of those or because it meets a label placed
//     before it, the area's name stands where it fits, as it does with no
//     caption and at the `sections` level.
//   - A row's letter is 600, a quarter of the pitch from 11 to 13 pixels,
//     its middle 0.92 of the pitch past the end seat of its row. A place's
//     rows are lettered at both ends or at neither, by every row of it and
//     its widest letter: where a letter would reach the end seat's mark, its
//     ring held or focused among it, or would not lie inside the plate, no
//     row of the place is lettered.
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
//     tightest place, wherever it is. The rows of a place are lettered at
//     both ends all together or not at all, by the box of the widest of
//     their letters. A caption's parts are drawn all together or none.
//   - No two labels of a draw meet. They are placed in the order of
//     `LABEL_ORDER`: the names of sections and tables, then the captions,
//     then the label of a stage, then the names of standing areas, then the
//     letters of rows, then the labels of walls and decor. A group whose box
//     meets one placed before is not drawn, none of it.
//   - Its colour is the theme's text or its background, whichever stands out
//     more from what is painted under the middle of it, where that is 4.5 to 1
//     or more; else black or white (`inkOn`). A row's letter, and a
//     caption's detail and free count, are in the theme's `textMuted` where
//     that stands out 4.5 to 1 from what is under them, and else so too; a
//     stage's label is in `stageText`. A colour is read in the forms of
//     `parseColour`, and else as the context reads it, which knows every form
//     CSS has.
//   - Its direction is its own: that of its first letter, as the
//     bidirectional algorithm takes a paragraph's. `direction = 'inherit'` is
//     not enough, because a context of a canvas that is not in a page, or of a
//     worker's canvas, has no element to inherit from and is left to right,
//     which would order a Persian name with digits or Latin letters in it as
//     an English one.

import { defaultTheme, type PickerTheme } from '../theme';
import { LABEL_CONTRAST, contrastOf, inkOn, parseColour, type Ground } from './colour';
import { SEAT_RADIUS, detailOf, lodFor, numbersAt, type Lod } from './lod';
import { barPaint, markExtent, markPaints, numberFits, numberSize, numbered, shapeOf, type MarkColours, type MarkPaint, type MarkShape, type MarkState } from './marks';
import { NAME_PX, tableTop, type ModelLevel, type ModelSection } from './model';
import { RESTRICTED_VIEW, querySeats, type SeatBlock } from './seat-index';
import { usable, viewRect, type Viewport } from './viewport';

export { LABEL_CONTRAST, contrastOf, inkOn, parseColour, type Ground } from './colour';

/**
 * A place's caption, in the host's words (`captionOf` of `words.ts` makes it):
 * its name, its category's name and price, and what is free in it. A part
 * that is an empty text is left out of it.
 */
export interface Caption {
  title: string;
  detail: string;
  free: string;
}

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
  /** The seat with the focus, drawn with the focused mark where it is free; none where absent or `null`. */
  focused?: string | null;
  /** The seat under a fine pointer, drawn with the hover ring where it is free; none where absent or `null`. */
  hover?: string | null;
  /** A seat's radius as a share of its place's pitch (the theme's `seatRadius`); 0.38 where absent or no number above zero. */
  seatRadius?: number;
  /** The word on a stage the chart gives no label (the host's text `map.stage`); where absent, a stage is named by the chart's label alone. */
  stageLabel?: string;
  /** How many CSS pixels at the top of the canvas a bar lies over, which the stage's label keeps below; 0 where absent or no number above zero. */
  bandTop?: number;
  /** Whether the map is at a phone's size, where the stage's label and a caption's title are smaller and a caption nearer its plate; `false` where absent. */
  compact?: boolean;
  /** Each place's caption, by id, drawn above its plate at the `dots` and `seats` levels, and each standing area's, drawn inside it there; none where absent, as in the editor's draw. */
  captions?: Readonly<Record<string, Caption>>;
  /** The places whose seats' marks carried their numbers in the frame before, by id, for a caller that draws frame after frame (`numbersAt`). */
  numbered?: Readonly<Record<string, boolean>>;
  /**
   * The category brought forward (`PickerState.highlight`), and how far, from 0 to 1, as a caller that eases it in
   * frame after frame has it: the others are drawn fainter by that much. None where absent or `null`, or where the
   * strength is no number above zero; a strength above 1 is 1.
   */
  highlight?: { category: string; strength: number } | null;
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
  | 'arcTo'
  | 'quadraticCurveTo'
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
  | 'lineCap'
  | 'lineJoin'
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
/** The least and the most size of a row's letter, in CSS pixels; between them it is a quarter of the pitch (`ROW_LETTER_SHARE`). */
export const ROW_LETTER_PX = [11, 13] as const;
const ROW_LETTER_SHARE = 0.25;
/** How far past the end seat of its row a row's letter stands, from the seat's middle to its own, as a share of the pitch. */
const ROW_LETTER_OFFSET = 0.92;
const ROW_LETTER_WEIGHT = 600;
/** The size and weight of a caption's title, in CSS pixels, and at a phone's size. */
const CAPTION_TITLE_PX = 14;
const CAPTION_TITLE_COMPACT_PX = 12.5;
const CAPTION_TITLE_WEIGHT = 650;
/** The size and weight of a caption's detail and free count. */
const CAPTION_TEXT_PX = 13;
const CAPTION_TEXT_WEIGHT = 500;
/** How far a caption's foot stands above its plate, in CSS pixels, and at a phone's size. */
const CAPTION_GAP = 12;
const CAPTION_GAP_COMPACT = 9;
/** The least room between two parts of a caption, in CSS pixels. */
const CAPTION_SPACE = 6;
/** The weight of a seat's number. */
const NUMBER_WEIGHT = 600;
/** The side of a cell of the grid the boxes of a draw's numbers are kept in, in CSS pixels: about a number's box at 44 px. */
const NUMBER_CELL = 32;
/** The width of the outline of a dot on its way in or out, and of the stroke of a taken dot, in CSS pixels. */
const LINE = 1.5;
/** The dash of the ring of a dot being given up, in CSS pixels. */
const RELEASING_DASH: readonly number[] = [3, 2];
/**
 * How far a dot of half side r reaches from its middle, whatever its seat's state: to the corner of the larger of the
 * buyer's square, 1.6 times the dot, and the dashed ring about one being given up, 1.5 px out with half its line, each
 * side a pixel and a quarter farther out for the snap to the device's pixels.
 */
const dotExtent = (r: number): number => (Math.max(1.6 * r, r + 1.5 + LINE / 2) + 1.25) * Math.SQRT2;
/** The most parts of a standing area clear of its shapes that are kept, the largest, while they are worked out. */
const FREE_PARTS = 64;
/** The dash of the outline of a place or a standing area that has nothing free, in CSS pixels. */
const SOLD_OUT_DASH: readonly number[] = [4, 3];
/** How far a table's name keeps from the marks of its seats, in CSS pixels, beyond as far as a mark reaches with its ring (`markExtent`). */
const OFFSET = 2.5;
/** The width of the dashed outline of a plate, a table's top or a standing area that has nothing free, at the `dots` and `seats` levels, in CSS pixels. */
const SOLD_OUT_LINE = 1.5;
/** The most a plate's corner, a table's top's or a standing area's is rounded by: 22 CSS pixels, and half the pitch on the screen. */
const PLATE_CORNER: readonly [number, number] = [22, 0.5];
/** The most a stage's corner is rounded by: 16 CSS pixels, and 0.32 of its level's pitch on the screen. */
const STAGE_CORNER: readonly [number, number] = [16, 0.32];
/** How far the middle of the edge of a stage that faces the seats bulges toward them, as a share of the stage's width. */
const APRON = 0.12;
/** The size of the stage's label, in CSS pixels, and at a phone's size; and its weight. */
const STAGE_LABEL_PX = 15;
const STAGE_LABEL_COMPACT_PX = 13;
const STAGE_LABEL_WEIGHT = 600;
/** A corner is drawn rounded where its rounding is at least this many CSS pixels: less is not seen, and a draw is shorter without it. */
const LEAST_ROUNDING = 0.5;
/** The opacity a seat of a category that is not brought forward is drawn at, under a highlight at its full strength. */
const SEAT_DIM = 0.26;
/** The opacity a place, a standing area and a caption of a category that is not brought forward are drawn at, so. */
const PLACE_DIM = 0.4;

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
/** A size in CSS pixels to a thousandth, as a font is written with it. */
const tidy = (value: number): number => Math.round(value * 1000) / 1000;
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

/**
 * The state of a seat, as the list says it: on its way in, on its way out,
 * held, taken, or free; and a free seat with the focus or under the pointer
 * is drawn so.
 */
function stateOf(state: DrawState, taken: ReadonlySet<string> | undefined, seatId: string): MarkState {
  if (state.pending.has(seatId)) return 'pending';
  if (state.releasing.has(seatId)) return 'releasing';
  if (state.yours.has(seatId)) return 'yours';
  if (taken !== undefined && taken.has(seatId)) return 'taken';
  if (state.focused === seatId) return 'focused';
  if (state.hover === seatId) return 'hover';
  return 'free';
}

/** A closed outline of flat CSS-pixel pairs as the path. */
function polygonPath(context: DrawContext, points: readonly number[]): void {
  context.beginPath();
  context.moveTo(points[0] as number, points[1] as number);
  for (let index = 2; index + 1 < points.length; index += 2) context.lineTo(points[index] as number, points[index + 1] as number);
  context.closePath();
}

/**
 * A closed outline of flat CSS-pixel pairs as the path, each corner rounded by `radius` (`arcTo`), or by less where the
 * edges beside it are short: a corner takes no more than half of either edge. Where `radius` is less than
 * `LEAST_ROUNDING`, the outline as it is. `curve`, where given, is the edge from corner `curve.edge` to the next drawn as
 * one `quadraticCurveTo` through the point (`curve.x`, `curve.y`).
 */
function roundedPath(context: DrawContext, points: readonly number[], radius: number, curve?: { edge: number; x: number; y: number }): void {
  const count = Math.floor(points.length / 2);
  if (!(radius >= LEAST_ROUNDING) && curve === undefined) {
    polygonPath(context, points);
    return;
  }
  const at = (index: number): [number, number] => {
    const k = ((index % count) + count) % count;
    return [points[2 * k] as number, points[2 * k + 1] as number];
  };
  // Each corner's rounding, and how far from the corner along each edge it begins.
  const radii: number[] = [];
  const reach: number[] = [];
  for (let index = 0; index < count; index += 1) {
    const [px, py] = at(index);
    const [ax, ay] = at(index - 1);
    const [bx, by] = at(index + 1);
    const [before, after] = [Math.hypot(ax - px, ay - py), Math.hypot(bx - px, by - py)];
    const half = before > 0 && after > 0 ? Math.acos(Math.max(-1, Math.min(1, ((ax - px) * (bx - px) + (ay - py) * (by - py)) / (before * after)))) / 2 : 0;
    const tan = Math.tan(half);
    const r = radius >= LEAST_ROUNDING && tan > 1e-9 && Number.isFinite(tan) ? Math.min(radius, (tan * Math.min(before, after)) / 2) : 0;
    radii.push(r);
    reach.push(r > 0 ? r / tan : 0);
  }
  /** The point `distance` along the edge from corner `from` toward corner `to`. */
  const along = (from: number, to: number, distance: number): [number, number] => {
    const [fx, fy] = at(from);
    const [tx, ty] = at(to);
    const length = Math.hypot(tx - fx, ty - fy);
    return length > 0 ? [fx + ((tx - fx) * distance) / length, fy + ((ty - fy) * distance) / length] : [fx, fy];
  };
  context.beginPath();
  context.moveTo(...along(0, 1, reach[0] as number));
  for (let step = 1; step <= count; step += 1) {
    const index = step % count;
    // The edge into this corner, up to where its rounding begins; then the rounding, which ends on the edge out of it.
    const [ex, ey] = along(index, index - 1, reach[index] as number);
    if (curve !== undefined && curve.edge === step - 1) context.quadraticCurveTo(curve.x, curve.y, ex, ey);
    else context.lineTo(ex, ey);
    const [cx, cy] = at(index);
    const [nx, ny] = at(index + 1);
    if ((radii[index] as number) > 0) context.arcTo(cx, cy, nx, ny, radii[index] as number);
  }
  context.closePath();
}

/**
 * The edge of a stage's outline (flat pairs) that faces a point: of the edges the point lies beyond, the one whose
 * outward normal points most nearly at it, by its first corner's index, with that normal. `undefined` where the point
 * lies beyond no edge, as the middle of seats all round a stage does.
 */
function facingEdge(points: readonly number[], px: number, py: number): { edge: number; nx: number; ny: number } | undefined {
  const count = Math.floor(points.length / 2);
  let twice = 0;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    twice += (points[2 * index] as number) * (points[2 * next + 1] as number) - (points[2 * next] as number) * (points[2 * index + 1] as number);
  }
  if (!(Math.abs(twice) > 0)) return undefined;
  // The outward side of an edge is to its right where the corners run so that the area is positive, else to its left.
  const side = twice > 0 ? 1 : -1;
  let found: { edge: number; nx: number; ny: number } | undefined;
  let best = 0;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    const [ax, ay, bx, by] = [points[2 * index] as number, points[2 * index + 1] as number, points[2 * next] as number, points[2 * next + 1] as number];
    const length = Math.hypot(bx - ax, by - ay);
    const [mx, my] = [(ax + bx) / 2, (ay + by) / 2];
    const distance = Math.hypot(px - mx, py - my);
    if (!(length > 0) || !(distance > 0)) continue;
    const [nx, ny] = [(side * (by - ay)) / length, (side * -(bx - ax)) / length];
    const facing = ((px - mx) * nx + (py - my) * ny) / distance;
    if (facing > best) {
      best = facing;
      found = { edge: index, nx, ny };
    }
  }
  return found;
}

/**
 * The edge of a convex outline (flat pairs) whose outer side faces most nearly up the canvas, as the x of its left end
 * and of its right end and the y of its higher end, which is the outline's highest point; `undefined` where the
 * outline has no area. A caption stands above it.
 */
function topEdge(points: readonly number[]): { left: number; right: number; top: number } | undefined {
  const count = Math.floor(points.length / 2);
  let twice = 0;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    twice += (points[2 * index] as number) * (points[2 * next + 1] as number) - (points[2 * next] as number) * (points[2 * index + 1] as number);
  }
  if (!(Math.abs(twice) > 0)) return undefined;
  // The outward side of an edge is to its right where the corners run so that the area is positive, else to its left.
  const side = twice > 0 ? 1 : -1;
  let found: { left: number; right: number; top: number } | undefined;
  let best = 0;
  for (let index = 0; index < count; index += 1) {
    const next = (index + 1) % count;
    const [ax, ay, bx, by] = [points[2 * index] as number, points[2 * index + 1] as number, points[2 * next] as number, points[2 * next + 1] as number];
    const length = Math.hypot(bx - ax, by - ay);
    if (!(length > 0)) continue;
    // How far up the canvas the edge's outward normal points: the y of the canvas runs down.
    const up = (side * (bx - ax)) / length;
    if (up > best) {
      best = up;
      found = { left: Math.min(ax, bx), right: Math.max(ax, bx), top: Math.min(ay, by) };
    }
  }
  return found;
}

/** The middle of a level's seats, from the index: the middle seat of each row as many times as the row has seats, and each seat of a table. */
function seatsMiddle(level: ModelLevel): [number, number] | undefined {
  let [x, y, count] = [0, 0, 0];
  for (const place of level.places) {
    if (place.kind === 'table') {
      const block = place.seats;
      for (let at = 0; block !== null && at < block.count; at += 1) [x, y, count] = [x + (block.x[at] as number), y + (block.y[at] as number), count + 1];
      continue;
    }
    for (const row of place.rows) {
      const [, , mx, my] = row.span;
      const seats = row.seatCount;
      if (Number.isFinite(mx) && Number.isFinite(my) && typeof seats === 'number' && seats > 0 && Number.isFinite(seats)) [x, y, count] = [x + mx * seats, y + my * seats, count + seats];
    }
  }
  return count > 0 ? [x / count, y / count] : undefined;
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

/**
 * A label to draw: its text, where it is (`x` its middle, or its left or right end as `align` says, `y` its middle),
 * its size, its width as measured in that size, and the outline it names or the canvas, which it is clipped to; its
 * weight, where it has one, and its colour, where it is not the ink that stands out on what is under it (`inkOn`):
 * `ink`, or the theme's `textMuted` where `muted` and that stands out 4.5 to 1.
 */
interface Label {
  text: string;
  x: number;
  y: number;
  size: number;
  width: number;
  clip: number[];
  weight?: number;
  ink?: string;
  muted?: boolean;
  align?: 'left' | 'right';
  /** Its opacity, where it is drawn fainter than 1: a caption of a category that is not brought forward. */
  alpha?: number;
}

/**
 * The order in which labels are placed, first first: the names of sections
 * and tables, which a buyer chooses; then the captions of the places, which
 * say what each is and costs; then the label of a stage, which nothing else
 * names; then the names of standing areas; then the letters of rows; then the
 * labels of walls and decor. A group of labels whose box meets the box of one
 * placed before it in the same draw is not drawn, none of it.
 */
export const LABEL_ORDER = ['place', 'caption', 'stage', 'area', 'row', 'shape'] as const;
type LabelKind = (typeof LABEL_ORDER)[number];

/**
 * Labels that are placed together or not at all: one name, a caption, the letters of a place's rows, or the names of a
 * level's places drawn whole. One that stands in for another, a standing area's name for its caption, is placed only
 * where that one was not (`unless`), which comes before it in the order.
 */
interface LabelGroup {
  kind: LabelKind;
  labels: Label[];
  unless?: LabelGroup;
}

/** A shape as it is painted: its outline on the canvas and the box of it; a stage and a wall are filled, decor is only its line. */
interface Ink {
  shape: object;
  points: number[];
  box: [number, number, number, number];
  filled: boolean;
}

type Box = [number, number, number, number];
const boxOfLabel = (label: Label): Box => {
  const left = label.align === 'left' ? label.x : label.align === 'right' ? label.x - label.width : label.x - label.width / 2;
  return [left, label.y - label.size / 2, left + label.width, label.y + label.size / 2];
};
/** Whether two boxes meet: overlap, or touch. */
const boxesMeet = (a: Box, b: Box): boolean => a[0] <= b[2] && b[0] <= a[2] && a[1] <= b[3] && b[1] <= a[3];

/**
 * The groups to draw, in the order of `LABEL_ORDER` and else in the order they were made: each whole, none of whose
 * boxes meets another's, and none whose `unless` is drawn.
 */
function placeLabels(groups: LabelGroup[]): LabelGroup[] {
  const ranked = groups.map((group, at) => ({ group, at })).sort((a, b) => LABEL_ORDER.indexOf(a.group.kind) - LABEL_ORDER.indexOf(b.group.kind) || a.at - b.at);
  const placed: Box[] = [];
  const kept: LabelGroup[] = [];
  for (const { group } of ranked) {
    if (group.unless !== undefined && kept.includes(group.unless)) continue;
    const boxes = group.labels.map(boxOfLabel);
    const clear = boxes.every((box, at) => !placed.some((other) => boxesMeet(box, other)) && !boxes.some((other, k) => k !== at && boxesMeet(box, other)));
    if (!clear) continue;
    placed.push(...boxes);
    kept.push(group);
  }
  return kept;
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
  /** Butt caps and mitred joins: a draw sets them first. */
  private cap: CanvasLineCap | '' = 'butt';
  private join: CanvasLineJoin | '' = 'miter';
  private font = '';
  private direction = '';
  private align = '';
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

  lineCap(value: CanvasLineCap): void {
    if (this.cap !== value) this.context.lineCap = this.cap = value;
  }

  lineJoin(value: CanvasLineJoin): void {
    if (this.join !== value) this.context.lineJoin = this.join = value;
  }

  fontOf(value: string): void {
    if (this.font !== value) this.context.font = this.font = value;
  }

  directionOf(value: 'ltr' | 'rtl'): void {
    if (this.direction !== value) this.context.direction = this.direction = value;
  }

  textAlign(value: 'center' | 'left' | 'right'): void {
    if (this.align !== value) this.context.textAlign = this.align = value;
  }

  /** What `save` and `restore` change: forgotten, so that it is set again. */
  forget(): void {
    this.fill = this.stroke = undefined;
    this.alpha = this.width = -1;
    this.dash = this.cap = this.join = this.font = this.direction = this.align = '';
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
  // Whatever dash, caps and joins the context was left with are not this draw's: the pen takes the context to be without
  // a dash, with butt caps and mitred joins, as a new context is.
  context.setLineDash([]);
  context.lineCap = 'butt';
  context.lineJoin = 'miter';

  const theme = themeOn(context, state.theme);
  const pen = new Pen(context);
  const { scale } = viewport;
  const [vx0, vy0, vx1, vy1] = viewRect(viewport);
  const toX = (x: number): number => (x - viewport.x) * scale;
  const toY = (y: number): number => (y - viewport.y) * scale;
  const meets = (bounds: readonly number[], margin: number): boolean =>
    !((bounds[2] as number) < vx0 - margin || (bounds[0] as number) > vx1 + margin || (bounds[3] as number) < vy0 - margin || (bounds[1] as number) > vy1 + margin);
  const soldAs = overlayOf(state.overlay);
  // The category brought forward, and how far: none where the draw was handed none, or no strength above zero.
  const given: unknown = state.highlight;
  const lit =
    isObject(given) && typeof given.category === 'string' && typeof given.strength === 'number' && given.strength > 0 ? { category: given.category, strength: Math.min(1, given.strength) } : undefined;
  /** The opacity of a seat (`SEAT_DIM`) or a place (`PLACE_DIM`) of a category under the highlight: 1 for the category brought forward, and with none. */
  const dimOf = (category: string, least: number): number => (lit === undefined || category === lit.category ? 1 : least + (1 - least) * (1 - lit.strength));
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
  const fontOf = (size: number, weight?: number): string => (weight === undefined ? `${size}px ${theme.font}` : `${weight} ${size}px ${theme.font}`);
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
  /** The theme's `textMuted`, where it can be read, is opaque and stands out 4.5 to 1 from a ground that can be read; else `undefined`. */
  const mutedOn = (ground: Ground): string | undefined => {
    const muted = readColour(theme.textMuted);
    if (ground.ground === undefined || muted === undefined || (muted[3] ?? 1) < 1) return undefined;
    return contrastOf(muted, ground.ground) >= LABEL_CONTRAST ? theme.textMuted : undefined;
  };

  // Without the colours of categories, places and areas drawn whole are the background, a plate the theme's colour of a
  // free seat at the plates' strength, and a free seat that colour.
  const plain = theme.noCategoryColors === true;
  // What is filled, in the order it is painted, for the colour of the labels over it.
  const layers: Layer[] = [];
  const layer = (points: number[], convex: boolean, colour: string, alpha: number): void => {
    const box = boundsOfPoints(points);
    if (box !== undefined) layers.push({ points, convex, box, colour, alpha });
  };
  // How strongly a plate takes its colour: the theme's (which the map holds to its range), the default where it is none.
  const plateAlpha = typeof theme.plateAlpha === 'number' && theme.plateAlpha >= 0 && Number.isFinite(theme.plateAlpha) ? Math.min(1, theme.plateAlpha) : defaultTheme.plateAlpha;
  /** How much a plate's corners are rounded at a pitch on the screen. */
  const plateCorner = (pitchPx: number): number => Math.min(PLATE_CORNER[0], PLATE_CORNER[1] * pitchPx);
  /**
   * A plate on the path just made: filled at the plates' strength, unless that is none, and outlined dashed where
   * nothing of it is free; both at `dim` of their opacity, under a highlight of another category.
   */
  const plateOn = (points: number[], convex: boolean, colour: string, soldOut: boolean, dim: number): void => {
    if (plateAlpha > 0) {
      pen.globalAlpha(plateAlpha * dim);
      pen.fillStyle(colour);
      context.fill();
      layer(points, convex, colour, plateAlpha * dim);
    }
    pen.globalAlpha(1);
    if (!soldOut) return;
    pen.globalAlpha(dim);
    pen.strokeStyle(theme.seatTaken);
    pen.lineWidth(SOLD_OUT_LINE);
    pen.lineDash(SOLD_OUT_DASH);
    context.stroke();
    pen.lineDash([]);
    pen.globalAlpha(1);
  };
  // The level's pitch on the screen: a standing area is drawn whole at the sections level of it, and a stage's corners
  // are rounded by it.
  const levelPitchPx = level.pitch * scale;
  const bandTop = typeof state.bandTop === 'number' && state.bandTop > 0 && Number.isFinite(state.bandTop) ? state.bandTop : 0;
  /**
   * A stage's name, in the middle of the part of the stage's box that is on the canvas and below the bar, where it fits
   * there whole: inside the stage, below the bar, on the canvas, and clear of every other shape.
   */
  const stageName = (groups: LabelGroup[], text: string, points: number[], shape: object): void => {
    const box = boundsOfPoints(points);
    if (box === undefined) return;
    const [x0, y0, x1, y1] = [Math.max(box[0], 0), Math.max(box[1], bandTop), Math.min(box[2], viewport.width), Math.min(box[3], viewport.height)];
    if (!(x1 > x0) || !(y1 > y0)) return;
    const size = state.compact === true ? STAGE_LABEL_COMPACT_PX : STAGE_LABEL_PX;
    pen.fontOf(fontOf(size, STAGE_LABEL_WEIGHT));
    const width = context.measureText(text).width;
    const [x, y, hw, hh] = [(x0 + x1) / 2, (y0 + y1) / 2, width / 2, size / 2];
    if (x - hw < 0 || x + hw > viewport.width || y - hh < bandTop || y + hh > viewport.height) return;
    if (!boxInside(points, false, x, y, hw, hh) || !clearOfShapes([x - hw, y - hh, x + hw, y + hh], shape)) return;
    groups.push({ kind: 'stage', labels: [{ text, x, y, size, width, clip: points, weight: STAGE_LABEL_WEIGHT, ink: theme.stageText }] });
  };

  // The canvas, which a caption is clipped to: it stands outside the outline it names.
  const canvasClip = [0, 0, viewport.width, 0, viewport.width, viewport.height, 0, viewport.height];
  const captionGap = state.compact === true ? CAPTION_GAP_COMPACT : CAPTION_GAP;
  const titlePx = state.compact === true ? CAPTION_TITLE_COMPACT_PX : CAPTION_TITLE_PX;
  const captions = isObject(state.captions) ? state.captions : undefined;
  /** The caption the draw was handed for a place, its parts as texts (an empty one for a part that is none); `undefined` where it has none. */
  const captionFor = (placeId: string): Caption | undefined => {
    const given: unknown = captions !== undefined && own(captions, placeId) ? captions[placeId] : undefined;
    if (!isObject(given)) return undefined;
    const part = (value: unknown): string => (typeof value === 'string' ? value : '');
    return { title: part(given.title), detail: part(given.detail), free: part(given.free) };
  };
  /**
   * A place's caption, one line above its plate (flat CSS-pixel pairs, convex), along the edge of the plate that faces
   * up the canvas most nearly: its title from the edge's left end, its detail `CAPTION_SPACE` after it, its free count
   * to the edge's right end, the foot of each `captionGap` above the edge's higher end. Placed whole or not at all:
   * where the parts, `CAPTION_SPACE` apart, do not fit between the edge's ends, or one of them is not on the canvas below
   * the bar, or is on a shape, none of it.
   */
  const captioned = (groups: LabelGroup[], caption: Caption, plate: number[], alpha: number): void => {
    const edge = topEdge(plate);
    if (edge === undefined) return;
    const foot = edge.top - captionGap;
    const parts: Label[] = [];
    let end = edge.left;
    for (const [text, size, weight, muted] of [
      [caption.title, titlePx, CAPTION_TITLE_WEIGHT, false],
      [caption.detail, CAPTION_TEXT_PX, CAPTION_TEXT_WEIGHT, true],
    ] as const) {
      if (text === '') continue;
      pen.fontOf(fontOf(size, weight));
      const width = context.measureText(text).width;
      const x = parts.length === 0 ? end : end + CAPTION_SPACE;
      parts.push({ text, x, y: foot - size / 2, size, width, clip: canvasClip, weight, align: 'left', ...(muted ? { muted } : {}) });
      end = x + width;
    }
    if (caption.free !== '') {
      pen.fontOf(fontOf(CAPTION_TEXT_PX, CAPTION_TEXT_WEIGHT));
      const width = context.measureText(caption.free).width;
      // Room for it beside the rest, with the space between, or between the edge's ends alone: else the caption does not
      // fit, and none of it is drawn.
      if ((parts.length > 0 ? end + CAPTION_SPACE : end) > edge.right - width) return;
      parts.push({ text: caption.free, x: edge.right, y: foot - CAPTION_TEXT_PX / 2, size: CAPTION_TEXT_PX, width, clip: canvasClip, weight: CAPTION_TEXT_WEIGHT, align: 'right', muted: true });
    }
    if (parts.length === 0 || end > edge.right) return;
    for (const label of parts) {
      const box = boxOfLabel(label);
      if (box[0] < 0 || box[2] > viewport.width || box[1] < bandTop || box[3] > viewport.height || !clearOfShapes(box)) return;
    }
    groups.push({ kind: 'caption', labels: alpha < 1 ? parts.map((label) => ({ ...label, alpha })) : parts });
  };
  /**
   * A standing area's caption, one line inside the area (flat CSS-pixel pairs): its title, its detail `CAPTION_SPACE`
   * after it and its free count `CAPTION_SPACE` after that, their feet level, the line's middle at the area's centroid
   * or, where it does not fit there, beside the shapes painted over the area, where the area's name would stand. Placed
   * whole or not at all: at the first of those points where every part lies inside the area, on the canvas below the
   * bar, and clear of every shape; else none of it, and `undefined`.
   */
  const areaCaption = (caption: Caption, outline: number[]): LabelGroup | undefined => {
    const parts: { text: string; size: number; weight: number; muted: boolean; width: number }[] = [];
    for (const [text, size, weight, muted] of [
      [caption.title, titlePx, CAPTION_TITLE_WEIGHT, false],
      [caption.detail, CAPTION_TEXT_PX, CAPTION_TEXT_WEIGHT, true],
      [caption.free, CAPTION_TEXT_PX, CAPTION_TEXT_WEIGHT, true],
    ] as const) {
      if (text === '') continue;
      pen.fontOf(fontOf(size, weight));
      parts.push({ text, size, weight, muted, width: context.measureText(text).width });
    }
    if (parts.length === 0 || outline.length < 6) return undefined;
    const span = parts.reduce((sum, part) => sum + part.width, CAPTION_SPACE * (parts.length - 1));
    const tall = Math.max(...parts.map((part) => part.size));
    for (const [cx, cy] of [centroidOf(outline), ...besideShapes(outline)]) {
      const labels: Label[] = [];
      let x = cx - span / 2;
      for (const part of parts) {
        const y = cy + tall / 2 - part.size / 2;
        const label: Label = { text: part.text, x, y, size: part.size, width: part.width, clip: outline, weight: part.weight, align: 'left', ...(part.muted ? { muted: true } : {}) };
        const box = boxOfLabel(label);
        if (!boxInside(outline, false, x + part.width / 2, y, part.width / 2, part.size / 2) || box[0] < 0 || box[2] > viewport.width || box[1] < bandTop || box[3] > viewport.height || !clearOfShapes(box)) break;
        labels.push(label);
        x += part.width + CAPTION_SPACE;
      }
      if (labels.length === parts.length) return { kind: 'caption', labels };
    }
    return undefined;
  };
  // The seats drawn as dots or marks, by place, and how far from a seat's middle a caption keeps: as far as its dot or
  // its mark reaches, whatever its state, and `OFFSET` beyond. Known once every place is drawn.
  const seated: { block: SeatBlock; keep: number }[] = [];
  /** Whether a box on the canvas keeps clear of every seat drawn: none of them lies within its `keep` of the box. */
  const clearOfSeats = (box: Box): boolean =>
    seated.every(({ block, keep }) => {
      let clear = true;
      querySeats(block, viewport.x + (box[0] - keep) / scale, viewport.y + (box[1] - keep) / scale, viewport.x + (box[2] + keep) / scale, viewport.y + (box[3] + keep) / scale, (index) => {
        const [x, y] = [toX(block.x[index] as number), toY(block.y[index] as number)];
        const [dx, dy] = [Math.max(box[0] - x, 0, x - box[2]), Math.max(box[1] - y, 0, y - box[3])];
        if (dx * dx + dy * dy < keep * keep) clear = false;
      });
      return clear;
    });

  // The background, then from the bottom up: standing areas, shapes (a stage stands in a standing area), places, seats,
  // labels.
  pen.globalAlpha(1);
  pen.fillStyle(theme.background);
  context.fillRect(0, 0, viewport.width, viewport.height);
  const groups: LabelGroup[] = [];
  // The captions, kept apart until every place's seats are drawn: then those clear of every seat join the labels.
  const captionGroups: LabelGroup[] = [];
  // The standing areas' captions, kept apart as the places' are.
  const areaCaptions: LabelGroup[] = [];

  // A standing area: whole at the sections level of the level's pitch, as a place is, its corners rounded as a plate's;
  // from the dots level in, a plate.
  const areasWhole = lodFor(levelPitchPx) === 'sections';
  for (const area of level.areas) {
    if (!meets(area.bounds, 0)) continue;
    const points = pixels(pairs(area.shape));
    if (points.length < 6) continue;
    roundedPath(context, points, plateCorner(levelPitchPx));
    const share = freeShare(area.id, area.capacity);
    const areaCategory = soldAs(area.id, undefined) ?? area.defaultCategory;
    const dim = dimOf(areaCategory, PLACE_DIM);
    if (areasWhole) {
      const fill = plain ? theme.background : colourOf(areaCategory);
      const alpha = (plain ? 1 : shareAlpha(share)) * dim;
      pen.globalAlpha(alpha);
      pen.fillStyle(fill);
      context.fill();
      layer(points, false, fill, alpha);
      pen.globalAlpha(dim);
      pen.strokeStyle(theme.sectionStroke);
      pen.lineWidth(1);
      pen.lineDash(share === 0 ? SOLD_OUT_DASH : []);
      context.stroke();
      pen.lineDash([]);
      pen.globalAlpha(1);
    } else plateOn(points, false, plain ? theme.seatFree : colourOf(areaCategory), share === 0, dim);
    // From the dots level in, its caption inside it, where the draw has one and it fits whole; and its name, which
    // stands wherever the caption is not drawn: it does not fit, seats keep it out, or it gives way to a label placed
    // before it.
    const caption = areasWhole ? undefined : captionFor(area.id);
    const found = caption === undefined ? undefined : areaCaption(caption, points);
    const group = found === undefined || dim >= 1 ? found : { ...found, labels: found.labels.map((label) => ({ ...label, alpha: dim })) };
    if (group !== undefined) areaCaptions.push(group);
    const names: LabelGroup[] = [];
    named(names, 'area', area.name, points, false);
    for (const name of names) groups.push(group === undefined ? name : { ...name, unless: group });
  }

  /**
   * Without the colours of categories, a 1 px line in `sectionStroke` round the stage or the wall on the path just made:
   * under forced colours `stageFill` is the colour of the canvas, and the line is what shows it.
   */
  const shapeLine = (): void => {
    if (!plain) return;
    pen.strokeStyle(theme.sectionStroke);
    pen.lineWidth(1);
    pen.lineDash([]);
    context.stroke();
  };
  // The middle of the level's seats, which a stage's front faces: worked out once, for the first stage on the canvas.
  let middle: [number, number] | undefined | null = null;
  for (const shape of level.shapes) {
    // A stage's curved front reaches beyond its box by half of `APRON` times its width along the edge that faces the
    // seats, a width no more than its box's diagonal: it is culled that far out, so that the curve does not come and go.
    const [s0, t0, s1, t1] = shape.bounds;
    if (!meets(shape.bounds, shape.kind === 'stage' ? APRON * Math.hypot(s1 - s0, t1 - t0) : 0)) continue;
    const points = pixels(pairs(shape.points));
    if (points.length < 6) continue;
    if (shape.kind === 'stage') {
      if (middle === null) middle = seatsMiddle(level);
      const facing = middle === undefined ? undefined : facingEdge(points, toX(middle[0]), toY(middle[1]));
      let curve: { edge: number; x: number; y: number } | undefined;
      if (facing !== undefined) {
        // The edge's middle, moved toward the seats by 12% of the stage's width along that edge.
        const next = (facing.edge + 1) % (points.length / 2);
        const [ax, ay, bx, by] = [points[2 * facing.edge] as number, points[2 * facing.edge + 1] as number, points[2 * next] as number, points[2 * next + 1] as number];
        const length = Math.hypot(bx - ax, by - ay);
        let [low, high] = [Infinity, -Infinity];
        for (let at = 0; at + 1 < points.length; at += 2) {
          const along = ((points[at] as number) * (bx - ax) + (points[at + 1] as number) * (by - ay)) / length;
          [low, high] = [Math.min(low, along), Math.max(high, along)];
        }
        const bulge = APRON * (high - low);
        curve = { edge: facing.edge, x: (ax + bx) / 2 + facing.nx * bulge, y: (ay + by) / 2 + facing.ny * bulge };
      }
      roundedPath(context, points, Math.min(STAGE_CORNER[0], STAGE_CORNER[1] * levelPitchPx), curve);
      pen.globalAlpha(1);
      pen.fillStyle(theme.stageFill);
      context.fill();
      shapeLine();
      layer(points, false, theme.stageFill, 1);
      const word = typeof shape.label === 'string' && shape.label !== '' ? shape.label : state.stageLabel;
      if (typeof word === 'string' && word !== '') stageName(groups, word, points, shape);
      continue;
    }
    polygonPath(context, points);
    pen.globalAlpha(1);
    if (shape.kind === 'wall') {
      pen.fillStyle(theme.stageFill);
      context.fill();
      shapeLine();
      layer(points, false, theme.stageFill, 1);
    } else {
      pen.strokeStyle(theme.seatTaken);
      pen.lineWidth(1);
      context.stroke();
    }
    named(groups, 'shape', shape.label, points, false, shape);
  }

  const marks = new SeatMarks(dpr);
  const numberedBefore = isObject(state.numbered) ? state.numbered : undefined;
  const numberWidths = new Map<string, number>();
  // The boxes of the numbers drawn so far, by cells of `NUMBER_CELL` CSS pixels.
  const numberCells = new Map<string, Box[]>();
  /** Whether a number's box meets no number placed before it in the draw; if so, it is placed. */
  const numberClear = (box: Box): boolean => {
    const keys: string[] = [];
    for (let cx = Math.floor(box[0] / NUMBER_CELL); cx <= Math.floor(box[2] / NUMBER_CELL); cx += 1) {
      for (let cy = Math.floor(box[1] / NUMBER_CELL); cy <= Math.floor(box[3] / NUMBER_CELL); cy += 1) keys.push(`${cx},${cy}`);
    }
    if (keys.some((key) => numberCells.get(key)?.some((other) => boxesMeet(box, other)) === true)) return false;
    for (const key of keys) {
      const list = numberCells.get(key);
      if (list === undefined) numberCells.set(key, [box]);
      else list.push(box);
    }
    return true;
  };
  /**
   * A seat's label as the number its mark carries about (x, y): where the mark of its state and flags shows one
   * (`numbered`), the label, measured in the size it is drawn in once a draw, fits inside the mark (`numberFits`), and
   * its box meets no other number's, as on seats that stand on one another; else `undefined`.
   */
  const numberOn = (label: string | undefined, mark: MarkState, flags: number, r: number, x: number, y: number): string | undefined => {
    const shape = shapeOf(flags);
    if (typeof label !== 'string' || label === '' || !numbered(mark, shape)) return undefined;
    const size = numberSize(r);
    const key = `${size}|${label}`;
    let width = numberWidths.get(key);
    if (width === undefined) {
      pen.fontOf(fontOf(size, NUMBER_WEIGHT));
      width = context.measureText(label).width;
      numberWidths.set(key, width);
    }
    if (!numberFits(width, shape, r)) return undefined;
    return numberClear([x - width / 2, y - size / 2, x + width / 2, y + size / 2]) ? label : undefined;
  };
  // The places drawn whole on the canvas, by their class of names.
  const whole = new Map<number, { place: ModelSection; outline: number[] }[]>();
  for (const place of level.places) {
    const block = place.seats !== null && place.seats.count > 0 ? place.seats : null;
    if (!meets(place.bounds, 0) || (place.outline.length < 6 && block === null)) continue;
    // Whole where its seats or their state are not known: `detailOf` says when.
    const { lod, pitchPx, radius } = detailOf(place, scale, state.taken, state.lods, state.seatRadius);
    const outline = pixels(place.outline);
    const placeCategory = soldAs(place.id, undefined) ?? place.category;
    const dim = dimOf(placeCategory, PLACE_DIM);
    const share = freeShare(place.id, place.seatCount);
    // A section's plate on the canvas, from the dots level in: what its caption stands above and its rows' letters lie in.
    let sectionPlate: number[] | undefined;
    if (lod === 'sections') {
      // Whole: its wedge, the place's colour as strong as it is free.
      if (outline.length >= 6) {
        roundedPath(context, outline, plateCorner(pitchPx));
        const fill = plain ? theme.background : colourOf(placeCategory);
        const alpha = (plain ? 1 : shareAlpha(share)) * dim;
        pen.globalAlpha(alpha);
        pen.fillStyle(fill);
        context.fill();
        layer(outline, true, fill, alpha);
        pen.globalAlpha(dim);
        pen.strokeStyle(theme.sectionStroke);
        pen.lineWidth(1);
        // Nothing free: told by the outline's dash as well as by the tint, which a theme without colours has not.
        pen.lineDash(share === 0 ? SOLD_OUT_DASH : []);
        context.stroke();
        pen.lineDash([]);
        pen.globalAlpha(1);
      }
    } else {
      // Under its seats: a section's plate, or a table's top where its seats leave room for one, else its outline, so that a
      // table always has its category's tint and its seats are seen together.
      const colour = plain ? theme.seatFree : colourOf(placeCategory);
      const top = place.kind === 'table' ? tableTop(place) : undefined;
      if (top !== undefined && top.kind === 'disc') {
        const [x, y, r] = [toX(top.x), toY(top.y), top.r * scale];
        context.beginPath();
        context.arc(x, y, r, 0, 2 * Math.PI);
        // What the labels over it see of it: the octagon inside it.
        const ring: number[] = [];
        for (let at = 0; at < 8; at += 1) ring.push(x + r * Math.cos((at * Math.PI) / 4), y + r * Math.sin((at * Math.PI) / 4));
        plateOn(ring, true, colour, share === 0, dim);
      } else {
        const plate = top !== undefined ? pixels(top.corners) : place.plate !== null ? pixels(place.plate) : outline;
        if (plate.length >= 6) {
          roundedPath(context, plate, plateCorner(pitchPx));
          plateOn(plate, true, colour, share === 0, dim);
          if (place.kind === 'section' && place.plate !== null) sectionPlate = plate;
        }
      }
      // Its caption above its plate, where the draw was handed one.
      const caption = sectionPlate === undefined ? undefined : captionFor(place.id);
      if (caption !== undefined && sectionPlate !== undefined) captioned(captionGroups, caption, sectionPlate, dim);
    }
    if (outline.length >= 6) counts.sections += 1;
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
    const margin = markExtent(radius) / scale;
    seated.push({ block, keep: (lod === 'seats' ? markExtent(radius) : dotExtent(radius)) + OFFSET });
    const taken = own(state.taken, place.id) ? state.taken[place.id] : undefined;
    // Its seats' numbers on their marks, from 44 px; down to a tenth below where its marks carried them in the frame before.
    const numbersOn = lod === 'seats' && numbersAt(pitchPx, numberedBefore !== undefined && own(numberedBefore, place.id) ? numberedBefore[place.id] === true : undefined);
    querySeats(block, vx0 - margin, vy0 - margin, vx1 + margin, vy1 + margin, (index) => {
      const x = block.x[index] as number;
      const y = block.y[index] as number;
      if (x < vx0 - margin || x > vx1 + margin || y < vy0 - margin || y > vy1 + margin) return;
      const id = block.ids[index] as string;
      // What the seat is sold as: the overlay's for the seat, else for its place, else the chart's for the seat.
      const category = soldAs(place.id, id) ?? (block.categories[block.category[index] as number] as string);
      const mark = stateOf(state, taken, id);
      const flags = block.flags[index] as number;
      const [px, py] = [toX(x), toY(y)];
      marks.add(lod, mark, flags, plain ? theme.seatFree : colourOf(category), px, py, radius, numbersOn ? numberOn(block.labels[index], mark, flags, radius, px, py) : undefined, dimOf(category, SEAT_DIM));
      counts.seats += 1;
    });
    if (lod === 'seats') rowLabels(context, pen, groups, place, sectionPlate ?? outline, pitchPx, radius, fontOf, toX, toY, meets, clearOfShapes);
    // A table's name in its middle, where its seats leave room for it.
    if (place.kind === 'table') tableName(context, pen, groups, place.name, block, outline, radius, nameWidth, toX, toY, clearOfShapes);
  }
  marks.draw(context, pen, theme, fontOf, readColour);
  // A caption over a seat would hide it, and its ink is chosen for the plate or the background under it, not for the
  // seat's colour: one that comes near any seat drawn, its own place's or another's, is left out, all of it.
  for (const group of captionGroups) if (group.labels.every((label) => clearOfSeats(boxOfLabel(label)))) groups.push(group);
  // A standing area's caption after the places', so that a place's is placed first where two would meet; where it is
  // not drawn, its area's name stands (`unless`).
  for (const group of areaCaptions) if (group.labels.every((label) => clearOfSeats(boxOfLabel(label)))) groups.push(group);
  // Caps and joins as a new context has them, for a caller that strokes over the draw.
  pen.lineCap('butt');
  pen.lineJoin('miter');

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
    if (every && tightest !== undefined && !members.some((member) => member.place === tightest) && detailOf(tightest, scale, state.taken, state.lods, state.seatRadius).lod === 'sections') {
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
        context.textBaseline = 'middle';
        clipped = label.clip;
      }
      // In its own colour, or muted where that stands out from what is painted under its middle, or else whichever of
      // the theme's text and background stands out from it.
      const [left, , right] = boxOfLabel(label);
      const ground = groundAt(theme.background, layers, (left + right) / 2, label.y, readColour);
      pen.fillStyle(label.ink ?? (label.muted === true ? mutedOn(ground) : undefined) ?? inkOn(ground, theme, readColour));
      // Under a highlight, a caption of another category fainter; and every other label at full strength.
      if (lit !== undefined) pen.globalAlpha(label.alpha ?? 1);
      pen.fontOf(fontOf(label.size, label.weight));
      pen.textAlign(label.align ?? 'center');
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
    // The nearest point of the box to the seat, and whether the seat's mark reaches it, its ring held or focused among it,
    // whatever its state: so that the name does not come and go as a seat is held or focused.
    const sx2 = toX(block.x[index] as number);
    const sy2 = toY(block.y[index] as number);
    const dx = Math.max(Math.abs(sx2 - x) - hw, 0);
    const dy = Math.max(Math.abs(sy2 - y) - hh, 0);
    if (dx * dx + dy * dy <= (markExtent(radius) + OFFSET) ** 2) return;
  }
  groups.push({ kind: 'place', labels: [{ text: name, x, y, size: NAME_PX, width, clip: outline }] });
}

/** A unit vector from (bx, by) to (ax, ay), or `undefined` where the two are one point. */
function away(ax: number, ay: number, bx: number, by: number): [number, number] | undefined {
  const length = Math.hypot(ax - bx, ay - by);
  return length > 0 && Number.isFinite(length) ? [(ax - bx) / length, (ay - by) / length] : undefined;
}

/**
 * The letters of a place's rows at both ends of them, beyond the end seats,
 * in `plate`, the outline they name: its plate, or its wedge where it has
 * none. Decided once for every row of the place and both ends, by its widest
 * letter: each stands 0.92 of the pitch past its end seat, from the seat's
 * middle to its own, and where one would reach that seat's mark (its ring
 * held or focused among it), lie outside the plate or on a shape, none is
 * drawn, so that rows are never lettered one here and one not, nor at one
 * end only. They are 600, a quarter of the pitch from 11 to 13 pixels, in
 * the theme's `textMuted` where it stands out (`muted`). The letters are
 * one group: placed together or not at all.
 */
function rowLabels(
  context: DrawContext,
  pen: Pen,
  groups: LabelGroup[],
  place: ModelSection,
  plate: number[],
  pitchPx: number,
  radius: number,
  fontOf: (size: number, weight?: number) => string,
  toX: (x: number) => number,
  toY: (y: number) => number,
  meets: (bounds: readonly number[], margin: number) => boolean,
  clearOfShapes: (box: Box) => boolean,
): void {
  if (plate.length < 6) return;
  const size = tidy(Math.max(ROW_LETTER_PX[0], Math.min(ROW_LETTER_PX[1], ROW_LETTER_SHARE * pitchPx)));
  pen.fontOf(fontOf(size, ROW_LETTER_WEIGHT));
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
  // Clear by a pixel of as far as the end seat's mark reaches, whatever its state: its ring held or focused, about a
  // wheelchair space's corner (`markExtent`), so that a letter does not move or go as a seat is held or focused.
  const clear = markExtent(radius) + 1;
  const offset = ROW_LETTER_OFFSET * pitchPx;
  const labels: Label[] = [];
  for (const end of ['first', 'last'] as const) {
    for (const row of rows) {
      const [fx, fy, mx, my, lx, ly] = row.span;
      // Beyond the end seat, away from the middle of the row; for a row of one seat, to its left and to its right.
      const [ex, ey, [ux, uy]] =
        end === 'first' ? [fx, fy, away(fx, fy, mx, my) ?? away(fx, fy, lx, ly) ?? [-1, 0]] : [lx, ly, away(lx, ly, mx, my) ?? away(lx, ly, fx, fy) ?? [1, 0]];
      // The half of the widest box that faces the seat: at 0.92 pitch, its near side must clear the seat's mark.
      const half = (Math.abs(ux) * widest + Math.abs(uy) * size) / 2;
      if (offset - half < clear) return;
      const x = toX(ex) + ux * offset;
      const y = toY(ey) + uy * offset;
      if (!boxInside(plate, true, x, y, widest / 2, size / 2) || !clearOfShapes([x - widest / 2, y - size / 2, x + widest / 2, y + size / 2])) return;
      const box = [Math.min(fx, mx, lx), Math.min(fy, my, ly), Math.max(fx, mx, lx), Math.max(fy, my, ly)];
      if (meets(box, 2 * place.pitch)) labels.push({ text: row.label, x, y, size, width: widthOf(row.label), clip: plate, weight: ROW_LETTER_WEIGHT, muted: true });
    }
  }
  if (labels.length > 0) groups.push({ kind: 'row', labels });
}

/**
 * The marks of the seats of a draw, gathered by how they are drawn, so that
 * each kind is one path. At the `seats` level a kind is a state, a shape, a
 * colour and a radius, and each of its paths is a path of `markPaints`, the
 * one code `drawMark` draws a single mark with: so a seat on the map is the
 * mark a host's key shows. A seat's number, where it is handed one and its
 * mark shows one (`numbered`), is drawn over every mark as `drawMark` draws
 * it. At the `dots` level a dot is a square, and the focused and the hovered
 * seat are free ones.
 */
class SeatMarks {
  /** By kind, and by opacity under a highlight: the x and y of each seat, and at the `dots` level its radius. */
  private readonly groups = new Map<string, { lod: 'dots' | 'seats'; state: MarkState; shape: MarkShape; colour: string; radius: number; alpha: number; points: number[] }>();
  /** The bars of the seats with a restricted view, by state, shape, radius and opacity: the x and y of each. */
  private readonly bars = new Map<string, { state: MarkState; shape: MarkShape; radius: number; alpha: number; points: number[] }>();
  /** The seats' numbers, by the colour of their seats, the radius of their marks and their opacity: the x and y of each, and its number. */
  private readonly numbers = new Map<string, { colour: string; radius: number; alpha: number; points: number[]; labels: string[] }>();
  private readonly dpr: number;

  constructor(dpr: number) {
    this.dpr = dpr;
  }

  /** On the device's pixels, so that a dot is as sharp at a ratio of 1.5 as at 2. */
  private snap(value: number): number {
    return Math.round(value * this.dpr) / this.dpr;
  }

  /** A seat's mark; `label`, its number, where its mark is to carry it; `alpha`, the opacity of all of it. */
  add(lod: 'dots' | 'seats', state: MarkState, flags: number, colour: string, x: number, y: number, radius: number, label: string | undefined, alpha: number): void {
    const dots = lod === 'dots';
    const drawn: MarkState = dots && (state === 'focused' || state === 'hover') ? 'free' : state;
    const shape = dots ? 'square' : shapeOf(flags);
    // Only a free seat and one being given up are in their category's colour: the others are in the colour of their state.
    const tinted = drawn === 'free' || drawn === 'releasing' || drawn === 'focused' || drawn === 'hover';
    const key = dots ? `dots|${drawn}|${tinted ? colour : ''}|${alpha}` : `seats|${drawn}|${shape}|${tinted ? colour : ''}|${radius}|${alpha}`;
    let group = this.groups.get(key);
    if (group === undefined) {
      group = { lod, state: drawn, shape, colour: tinted ? colour : '', radius, alpha, points: [] };
      this.groups.set(key, group);
    }
    if (dots) group.points.push(x, y, radius);
    else group.points.push(x, y);
    if (!dots && typeof label === 'string' && label !== '' && numbered(drawn, shape)) {
      const numberKey = `${colour}|${radius}|${alpha}`;
      let numbers = this.numbers.get(numberKey);
      if (numbers === undefined) {
        numbers = { colour, radius, alpha, points: [], labels: [] };
        this.numbers.set(numberKey, numbers);
      }
      numbers.points.push(x, y);
      numbers.labels.push(label);
    }
    if (dots || (flags & RESTRICTED_VIEW) === 0) return;
    const barKey = `${drawn}|${shape}|${radius}|${alpha}`;
    let bar = this.bars.get(barKey);
    if (bar === undefined) {
      bar = { state: drawn, shape, radius, alpha, points: [] };
      this.bars.set(barKey, bar);
    }
    bar.points.push(x, y);
  }

  draw(context: DrawContext, pen: Pen, theme: PickerTheme, fontOf: (size: number, weight?: number) => string, read: (colour: string) => readonly number[] | undefined): void {
    const order: MarkState[] = ['free', 'releasing', 'taken', 'pending', 'yours', 'hover', 'focused'];
    const groups = [...this.groups.values()].sort((a, b) => order.indexOf(a.state) - order.indexOf(b.state));
    const colours = (fill: string): MarkColours => ({ fill, text: theme.text, background: theme.background, seatYours: theme.seatYours, seatPending: theme.seatPending, seatTaken: theme.seatTaken, seatTakenFill: theme.seatTakenFill });
    for (const group of groups) {
      pen.globalAlpha(group.alpha);
      if (group.lod === 'dots') this.dots(context, pen, theme, group.state, group.colour, group.points);
      else for (const paint of markPaints(group.state, group.shape, group.radius, colours(group.colour))) this.paint(context, pen, paint, group.points);
    }
    // A restricted view: a bar over the seat, in the colour of text, whatever the seat's state, over every mark.
    for (const bar of this.bars.values()) {
      pen.globalAlpha(bar.alpha);
      this.paint(context, pen, barPaint(bar.state, bar.shape, bar.radius, colours('')), bar.points);
    }
    pen.lineDash([]);
    if (this.numbers.size === 0) {
      pen.globalAlpha(1);
      return;
    }
    // The seats' numbers, over every mark, in the middle of each: in the ink that stands out on the seat's colour, as
    // `drawMark` draws one, and read left to right, as a number.
    pen.globalAlpha(1);
    pen.textAlign('center');
    context.textBaseline = 'middle';
    pen.directionOf('ltr');
    for (const group of this.numbers.values()) {
      pen.globalAlpha(group.alpha);
      const rgb = read(group.colour);
      pen.fillStyle(inkOn({ ground: rgb === undefined || (rgb[3] ?? 1) < 1 ? undefined : [rgb[0] as number, rgb[1] as number, rgb[2] as number], fill: undefined }, theme, read));
      pen.fontOf(fontOf(numberSize(group.radius), NUMBER_WEIGHT));
      for (let index = 0; index < group.labels.length; index += 1) context.fillText(group.labels[index] as string, group.points[2 * index] as number, group.points[2 * index + 1] as number);
    }
    pen.globalAlpha(1);
  }

  /** One path of a mark, about every seat of `points` (x and y pairs), painted as `drawMark` paints it. */
  private paint(context: DrawContext, pen: Pen, paint: MarkPaint, points: number[]): void {
    if (paint.fill) pen.fillStyle(paint.colour);
    else {
      pen.strokeStyle(paint.colour);
      pen.lineWidth(paint.width);
      pen.lineDash(paint.dash);
      pen.lineCap(paint.cap);
      pen.lineJoin(paint.join);
    }
    context.beginPath();
    for (let index = 0; index + 1 < points.length; index += 2) paint.path(context, points[index] as number, points[index + 1] as number);
    if (paint.fill) context.fill();
    else context.stroke();
  }

  private each(points: number[], mark: (x: number, y: number, r: number) => void): void {
    for (let index = 0; index < points.length; index += 3) mark(points[index] as number, points[index + 1] as number, points[index + 2] as number);
  }

  private dots(context: DrawContext, pen: Pen, theme: PickerTheme, state: MarkState, colour: string, points: number[]): void {
    // On the device's pixels: the corner and the side of a dot; and an outline, 1.5 px wide, has its edge on a device
    // pixel's middle where it is an odd number of device pixels wide, so that it is sharp where it can be.
    const shift = Math.round(LINE * this.dpr) % 2 === 1 ? 0.5 / this.dpr : 0;
    const square = (side: (r: number) => number, stroked: boolean) => (x: number, y: number, r: number): void => {
      const length = Math.max(1 / this.dpr, this.snap(side(r)));
      const offset = stroked ? shift : 0;
      context.rect(this.snap(x - length / 2) + offset, this.snap(y - length / 2) + offset, length, length);
    };
    pen.lineDash([]);
    pen.lineCap('butt');
    pen.lineJoin('miter');
    if (state === 'taken') {
      // A stroke across where the dot would be, and no dot.
      pen.strokeStyle(theme.seatTaken);
      pen.lineWidth(LINE);
      context.beginPath();
      this.each(points, (x, y, r) => {
        context.moveTo(x - r, y + r);
        context.lineTo(x + r, y - r);
      });
      context.stroke();
      return;
    }
    if (state === 'pending') {
      // A hollow square, a pixel larger than the dot.
      pen.strokeStyle(theme.seatPending);
      pen.lineWidth(LINE);
      context.beginPath();
      this.each(points, square((r) => 2 * r + 1, true));
      context.stroke();
      return;
    }
    // The buyer's: a square 1.6 times the dot's side.
    pen.fillStyle(state === 'yours' ? theme.seatYours : colour);
    context.beginPath();
    this.each(points, square((r) => (state === 'yours' ? 1.6 * 2 * r : 2 * r), false));
    context.fill();
    if (state === 'releasing') {
      pen.strokeStyle(theme.seatTaken);
      pen.lineWidth(LINE);
      pen.lineDash(RELEASING_DASH);
      context.beginPath();
      this.each(points, square((r) => 2 * r + 3, true));
      context.stroke();
      pen.lineDash([]);
    }
  }
}
