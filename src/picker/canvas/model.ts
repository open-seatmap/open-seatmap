// What the drawn map is drawn from: the chart's index, made into one model
// level for each level of the chart, and the seats of each section once its
// section's own part of the chart is added. Nothing here draws. A level is
// drawn, hit and fitted alone: the levels of a hall lie over one another, so
// each has its own bounds and its own seats, and nothing of one is found on
// another.
//
// A section's outline, its wedge, is made from the index alone, before any of
// its seats are read: the convex hull of the three seats the index gives of
// each row, widened by one seat pitch on every side so that it holds the
// seats and the room for a row's label at each end. The pitch is the distance
// from seat to seat along a row, from the same three seats. The wedge is what
// is hit and what names are fitted in.
//
// What a section is drawn on, from the dots level in, is its plate, made from
// the same three seats of each row: their box in the frame of the section's
// front row (along it, and across it), so that a section turned on the floor
// has a plate turned with it; 1.6 pitches past the ends of the rows, for
// their labels, and 0.8 in front of the first row and behind the last. Where
// the level has a stage, the edge of the box farthest from it is the back,
// and is 0.45 pitch longer at each end: the plate is a fan that faces the
// stage, sideways for a section beside it.
//
// Where two places stand closer than two pitches, as tables of a floor may,
// their wedges overlap; the one later in `places` is drawn over the other,
// and `sectionAt` answers it.
//
// The model is made from an index of the shape the store reads. An item of a
// list that is `null` or no object, and a coordinate that is no number, is
// left out, so that nothing is thrown and nothing drawn is no number.
//
// A place's pitch sizes everything that is drawn of it: its level of detail,
// its seats' marks, its wedge's margin, its rows' labels, and the reach of a
// tap. It is the place's own, but never more than `MARK_CAP` times the
// level's seat pitch (the middle of the pitches of the level's rows and
// tables), so that a place of a few seats far apart, a platform of wheelchair
// spaces, is not drawn with marks many times its neighbours' and a margin that
// lies over them.

import { seatCategory, type Area, type ChartIndex, type IndexLevel, type IndexSection, type Point, type SectionDocument, type Shape, type Table } from '../../format/index';
import { blockOf, flagBits, type BlockSeat, type SeatBlock } from './seat-index';

/** The seat pitch a place is given where its seats tell none (one seat, or every seat on one point), and no other place of the chart does either. */
export const DEFAULT_PITCH = { cm: 50, m: 0.5 } as const;

/**
 * The most a place's pitch may be, as a multiple of its level's seat pitch.
 * Half again as large leaves the tables of a floor of rows, which stand a
 * little wider, as they are, and keeps a sparse place from dwarfing its
 * neighbours.
 */
export const MARK_CAP = 1.5;

/** How far a plate reaches past the ends of its section's rows, as a share of its pitch: room for a row's label at each end. */
export const PLATE_END = 1.6;
/** How far a plate reaches in front of its section's first row and behind its last, as a share of its pitch. */
export const PLATE_EDGE = 0.8;
/** How much longer a plate's back edge is than its front at each end, as a share of its pitch, where its level has a stage. */
export const PLATE_FLARE = 0.45;

/** A row of a section, as the index gives it: its label, and three of its seats. */
export interface ModelRow {
  label: string;
  seatCount: number;
  /** The first seat, the one at index `floor(seatCount / 2)`, and the last: `[x, y, x, y, x, y]`. */
  span: [number, number, number, number, number, number];
}

/**
 * A section, or a table, as it is drawn and hit. A table has its seats from
 * the start, because the index holds them; a section has them once
 * `addSection` was handed its part of the chart.
 */
export interface ModelSection {
  kind: 'section' | 'table';
  id: string;
  name: string;
  defaultCategory: string;
  /** The category most of its seats have, by the chart; the default category where it has as many as any. */
  category: string;
  seatCount: number;
  /** For each category of the chart, how many of its seats have it. */
  seatsByCategory: Record<string, number>;
  /** The rows, as the index gives them: none for a table. */
  rows: ModelRow[];
  /** The distance from row to row, in chart units: the middle of the distances between the middle seats of rows next to each other, else the pitch. */
  rowGap: number;
  /** The distance from seat to seat, in chart units: the place's own, at most `MARK_CAP` times its level's; above zero and finite. */
  pitch: number;
  /** The wedge: a convex outline, as flat x, y pairs in chart units. Empty where nothing tells where the place is. */
  outline: Float64Array;
  /**
   * What the section is drawn on at the `dots` and `seats` levels: four corners, as flat x, y pairs in chart units, in
   * the order front-left, front-right, back-right, back-left. The front edge, the first two, is the side of the seats'
   * box that faces the stage (with no stage, the first row's side): along the rows where the stage is in front of them
   * or behind them, and across them, at one end of the rows, where it is beside them. Left and right are as the seats
   * face out of the front edge, away from the back: with the stage above the seats on the screen, the front-left
   * corner is the plate's top-left, and with it below them, the plate's bottom-right. So the corners run clockwise on
   * the screen, wherever the stage is and whichever way the seats are numbered.
   * `null` for a table, whose top is drawn from its seats (`tableTop`), and for a section of no row.
   */
  plate: Float64Array | null;
  /** `[minX, minY, maxX, maxY]` of the outline, of the plate and of the seats: what a viewport is compared with. */
  bounds: [number, number, number, number];
  /** The seats, or `null` until they are added. */
  seats: SeatBlock | null;
  /** The area of the wedge, in chart units squared. */
  area: number;
  /** Which of its level's `nameClasses` it is named with: an index into that list. */
  nameClass: number;
}

/**
 * Places of like size, whose names at the `sections` level are drawn all
 * together or not at all. `tightest` is the place whose name needs the
 * largest scale to fit its wedge, by a name's size and an estimate of its
 * width (0.6 of the size for each code point): a draw measures it, and the
 * places of the class on the canvas, and no other.
 */
export interface NameClass {
  tightest: ModelSection;
}

/** The size of a place's name, in CSS pixels: what the renderer draws a name in, and what a class's tightest place is found by. */
export const NAME_PX = 12;
/** A wedge more than this many times the smallest of its class begins a class of its own. */
export const NAME_CLASS_RATIO = 1.5;

/** A standing area, with the box around its outline. */
export interface ModelArea extends Area {
  bounds: [number, number, number, number];
}

/** A shape, with the box around it. */
export interface ModelShape extends Shape {
  bounds: [number, number, number, number];
}

export interface ModelLevel {
  id: string;
  name: string;
  /** `[minX, minY, maxX, maxY]` of everything the level draws. */
  bounds: [number, number, number, number];
  /** The level's seat pitch, in chart units: the middle of the pitches its rows and tables tell, else the chart's. */
  pitch: number;
  sections: ModelSection[];
  areas: ModelArea[];
  /** The tables, as the index holds them. Each is also a place, in `places`. */
  tables: Table[];
  shapes: ModelShape[];
  /** The sections, then one place for each table: what is drawn and hit as a place with seats. */
  places: ModelSection[];
  /** The colour the chart gives each of its categories, by id. Every level of a model has the same object. */
  chartColors: Record<string, string>;
  /**
   * The classes of its places by size, made when the model is built: the
   * places sorted by the area of their wedge, a new class begun where a
   * wedge is more than `NAME_CLASS_RATIO` times the smallest of its class.
   * The wedges come from the index alone, so adding a section changes none.
   */
  nameClasses: NameClass[];
}

/** One model level for each level of the chart, in the order of the chart. */
export interface CanvasModel {
  levels: ModelLevel[];
}

type Bounds = [number, number, number, number];

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/** A record that has no key of its own and none that every object has: a category may be named `constructor`. */
function record<T>(): Record<string, T> {
  return Object.create(null) as Record<string, T>;
}

const cross = (ox: number, oy: number, ax: number, ay: number, bx: number, by: number): number => (ax - ox) * (by - oy) - (ay - oy) * (bx - ox);

/** The convex hull of points given as flat x, y pairs: its corners counter-clockwise, as flat pairs, without a point twice. */
export function hull(points: readonly number[]): number[] {
  const count = Math.floor(points.length / 2);
  const order = Array.from({ length: count }, (_, index) => index).sort(
    (a, b) => (points[2 * a] as number) - (points[2 * b] as number) || (points[2 * a + 1] as number) - (points[2 * b + 1] as number),
  );
  const xs: number[] = [];
  const ys: number[] = [];
  for (const index of order) {
    const px = points[2 * index] as number;
    const py = points[2 * index + 1] as number;
    if (xs.length > 0 && xs[xs.length - 1] === px && ys[ys.length - 1] === py) continue;
    xs.push(px);
    ys.push(py);
  }
  if (xs.length < 3) return xs.flatMap((px, index) => [px, ys[index] as number]);
  // Andrew's monotone chain: the lower half from left to right, the upper half back.
  const chain: number[] = [];
  const add = (index: number, floor: number): void => {
    const px = xs[index] as number;
    const py = ys[index] as number;
    while (chain.length >= floor + 2) {
      const last = chain.length - 1;
      if (cross(xs[chain[last - 1] as number] as number, ys[chain[last - 1] as number] as number, xs[chain[last] as number] as number, ys[chain[last] as number] as number, px, py) > 0) break;
      chain.pop();
    }
    chain.push(index);
  };
  for (let index = 0; index < xs.length; index += 1) add(index, 0);
  const lower = chain.length - 1;
  for (let index = xs.length - 2; index >= 0; index -= 1) add(index, lower);
  chain.pop();
  return chain.flatMap((index) => [xs[index] as number, ys[index] as number]);
}

/** A convex outline widened by `by` on every side: the hull of an octagon of that radius about each of its corners. */
export function widen(corners: readonly number[], by: number): Float64Array {
  if (corners.length === 0) return new Float64Array(0);
  const points: number[] = [];
  for (let index = 0; index + 1 < corners.length; index += 2) {
    const px = corners[index] as number;
    const py = corners[index + 1] as number;
    for (let step = 0; step < 8; step += 1) {
      const angle = (step * Math.PI) / 4;
      points.push(px + by * Math.cos(angle), py + by * Math.sin(angle));
    }
  }
  return Float64Array.from(hull(points));
}

function boundsOf(points: ArrayLike<number>): Bounds | undefined {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let index = 0; index + 1 < points.length; index += 2) {
    const px = points[index] as number;
    const py = points[index + 1] as number;
    if (px < minX) minX = px;
    if (py < minY) minY = py;
    if (px > maxX) maxX = px;
    if (py > maxY) maxY = py;
  }
  return minX <= maxX ? [minX, minY, maxX, maxY] : undefined;
}

function union(a: Bounds | undefined, b: Bounds | undefined): Bounds | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return [Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.max(a[2], b[2]), Math.max(a[3], b[3])];
}

const finite = (...values: number[]): boolean => values.every((value) => typeof value === 'number' && Number.isFinite(value));

/** A seat's label as a mark shows it: the chart's, and none where that is no text. */
const labelOf = (label: unknown): string => (typeof label === 'string' ? label : '');

/**
 * The objects of a list: none where it is no list, and never an item that is
 * `null` or no object. The store hands over an index of its own reading's
 * shape; this keeps a model of one that is not from throwing.
 */
function items<T>(list: readonly T[] | undefined | null): T[] {
  return Array.isArray(list) ? list.filter((item: T): item is T => typeof item === 'object' && item !== null) : [];
}

/** The flat points of an outline of the format, those of them that are numbers. */
function flatPoints(points: readonly Point[]): number[] {
  const flat: number[] = [];
  for (const point of Array.isArray(points) ? points : []) {
    if (Array.isArray(point) && finite(point[0], point[1])) flat.push(point[0], point[1]);
  }
  return flat;
}

/** The pitch of a row from its span: the two stretches of the row it gives, over the seats between them. Undefined for a row of one seat, or of seats on one point. */
function rowPitch(row: { seatCount: number; span: readonly number[] }): number | undefined {
  const [fx, fy, mx, my, lx, ly] = row.span as [number, number, number, number, number, number];
  if (row.seatCount < 2 || !finite(fx, fy, mx, my, lx, ly)) return undefined;
  const pitch = (Math.hypot(mx - fx, my - fy) + Math.hypot(lx - mx, ly - my)) / (row.seatCount - 1);
  return pitch > 0 && Number.isFinite(pitch) ? pitch : undefined;
}

/** The pitch of a table: the shortest distance from one of its seats to the next, round the table. */
function tablePitch(seats: readonly { x: number; y: number }[]): number | undefined {
  let shortest = Infinity;
  for (let index = 0; index < seats.length && seats.length > 1; index += 1) {
    const a = seats[index] as { x: number; y: number };
    const b = seats[(index + 1) % seats.length] as { x: number; y: number };
    const distance = Math.hypot(b.x - a.x, b.y - a.y);
    if (distance > 0 && distance < shortest) shortest = distance;
  }
  return Number.isFinite(shortest) ? shortest : undefined;
}

function median(values: number[]): number | undefined {
  if (values.length === 0) return undefined;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.floor((sorted.length - 1) / 2)];
}

/** The category with the most seats, by the counts; the default category where it has as many as any. */
function mainCategory(defaultCategory: string, counts: Record<string, number>): string {
  let best = defaultCategory;
  let most = own(counts, defaultCategory) ? (counts[defaultCategory] as number) : 0;
  for (const id of Object.keys(counts)) {
    const count = counts[id] as number;
    if (count > most) {
      best = id;
      most = count;
    }
  }
  return best;
}

/** A span of six numbers; one that is not is six numbers that are none, which every reader of a span leaves out. */
function spanOf(span: unknown): ModelRow['span'] {
  return Array.isArray(span) && span.length === 6 ? (span as ModelRow['span']) : [NaN, NaN, NaN, NaN, NaN, NaN];
}

/** The rows of a section, as the model keeps them. */
const modelRows = (section: IndexSection): ModelRow[] =>
  items(section.rows).map((row) => ({ label: row.label, seatCount: row.seatCount, span: spanOf(row.span) }));

/** The pitches a section's rows tell. */
const rowPitches = (section: IndexSection): number[] => modelRows(section).map(rowPitch).filter((pitch): pitch is number => pitch !== undefined);

/** The seats of a table that have a place. */
const placedSeats = (table: Table): Table['seats'] => items(table.seats).filter((seat) => finite(seat.x, seat.y));

/** The pitches a level's rows and tables tell, one for each row and one for each table. */
function levelPitches(level: IndexLevel): number[] {
  const pitches = items(level.sections).flatMap(rowPitches);
  for (const table of items(level.tables)) {
    const pitch = tablePitch(placedSeats(table));
    if (pitch !== undefined) pitches.push(pitch);
  }
  return pitches;
}

/** The middle of the distances from the middle seat of each row to that of the next. */
function rowGapOf(rows: ModelRow[]): number | undefined {
  const gaps: number[] = [];
  for (let index = 1; index < rows.length; index += 1) {
    const [, , ax, ay] = (rows[index - 1] as ModelRow).span;
    const [, , bx, by] = (rows[index] as ModelRow).span;
    const gap = Math.hypot(bx - ax, by - ay);
    if (gap > 0 && Number.isFinite(gap)) gaps.push(gap);
  }
  return median(gaps);
}

/**
 * The plate of a section from the three seats the index gives of each row (`ModelSection.plate`), `stage` the middle
 * of its level's stage, where the level has one. `null` where no row has a seat with a place.
 */
function plateOf(rows: ModelRow[], pitch: number, stage: readonly [number, number] | undefined): Float64Array | null {
  const points: number[] = [];
  for (const row of rows) {
    for (let index = 0; index + 1 < 6; index += 2) {
      const px = row.span[index] as number;
      const py = row.span[index + 1] as number;
      if (finite(px, py)) points.push(px, py);
    }
  }
  if (points.length === 0) return null;
  // The frame: `u` along the front row, the first whose ends are apart, from its first seat to its last (else along
  // x); `v` a quarter turn from it.
  let [ux, uy] = [1, 0];
  let front: ModelRow | undefined;
  for (const row of rows) {
    const [fx, fy, , , lx, ly] = row.span;
    const length = Math.hypot(lx - fx, ly - fy);
    if (length > 0 && Number.isFinite(length)) {
      [ux, uy] = [(lx - fx) / length, (ly - fy) / length];
      front = row;
      break;
    }
  }
  const [vx, vy] = [-uy, ux];
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  let [cx, cy] = [0, 0];
  for (let index = 0; index + 1 < points.length; index += 2) {
    const px = points[index] as number;
    const py = points[index + 1] as number;
    const u = px * ux + py * uy;
    const v = px * vx + py * vy;
    [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
    cx += px;
    cy += py;
  }
  const count = points.length / 2;
  [cx, cy] = [cx / count, cy / count];
  [u0, u1, v0, v1] = [u0 - PLATE_END * pitch, u1 + PLATE_END * pitch, v0 - PLATE_EDGE * pitch, v1 + PLATE_EDGE * pitch];
  // Which edge of the box is the back: the one whose outward side faces most nearly away from the stage, with a
  // flare; with no stage, the one behind the front row, with none. The edges by their outward side: -v, +u, +v, -u.
  const awayX = stage === undefined ? 0 : cx - stage[0];
  const awayY = stage === undefined ? 0 : cy - stage[1];
  const flared = (awayX !== 0 || awayY !== 0) && Number.isFinite(awayX) && Number.isFinite(awayY);
  let back = 2;
  if (flared) {
    const outward = [-(awayX * vx + awayY * vy), awayX * ux + awayY * uy, awayX * vx + awayY * vy, -(awayX * ux + awayY * uy)];
    back = outward.indexOf(Math.max(...outward));
  } else if (front !== undefined) {
    const [, , mx, my] = front.span;
    // The front row's middle seat is on the -v side of the seats' middle, or on it: the back is +v.
    back = finite(mx, my) && mx * vx + my * vy > cx * vx + cy * vy ? 0 : 2;
  }
  const flare = flared ? PLATE_FLARE * pitch : 0;
  // The corners in the frame: front-left, front-right, back-right, back-left, left and right as the seats face out of
  // the front edge. On the screen, whose y runs down, `v` is `u` turned a quarter clockwise, so these run clockwise.
  const corners: [number, number][] =
    back === 2 ? [[u0, v0], [u1, v0], [u1 + flare, v1], [u0 - flare, v1]]
    : back === 0 ? [[u1, v1], [u0, v1], [u0 - flare, v0], [u1 + flare, v0]]
    : back === 1 ? [[u0, v1], [u0, v0], [u1, v0 - flare], [u1, v1 + flare]]
    : [[u1, v0], [u1, v1], [u0, v1 + flare], [u0, v0 - flare]];
  return Float64Array.from(corners.flatMap(([u, v]) => [u * ux + v * vx, u * uy + v * vy]));
}

function sectionPlace(section: IndexSection, pitch: number, stage: readonly [number, number] | undefined): ModelSection {
  const rows = modelRows(section);
  const points: number[] = [];
  for (const row of rows) {
    for (let index = 0; index + 1 < 6; index += 2) {
      const px = row.span[index] as number;
      const py = row.span[index + 1] as number;
      if (finite(px, py)) points.push(px, py);
    }
  }
  // A section of no row says where it is by its bounds alone, when they are numbers.
  if (points.length === 0 && Array.isArray(section.bounds) && finite(...section.bounds)) {
    const [minX, minY, maxX, maxY] = section.bounds;
    points.push(minX, minY, maxX, minY, maxX, maxY, minX, maxY);
  }
  const outline = widen(hull(points), pitch);
  const plate = plateOf(rows, pitch, stage);
  const counts = record<number>();
  Object.assign(counts, section.seatsByCategory);
  return {
    kind: 'section',
    id: section.id,
    name: section.name,
    defaultCategory: section.defaultCategory,
    category: mainCategory(section.defaultCategory, counts),
    seatCount: section.seatCount,
    seatsByCategory: counts,
    rows,
    rowGap: rowGapOf(rows) ?? pitch,
    pitch,
    outline,
    plate,
    bounds: union(boundsOf(outline), plate === null ? undefined : boundsOf(plate)) ?? [0, 0, 0, 0],
    seats: null,
    area: areaOf(outline),
    nameClass: -1,
  };
}

function tablePlace(table: Table, pitch: number): ModelSection {
  const seats = placedSeats(table);
  const outline = widen(hull(seats.flatMap((seat) => [seat.x, seat.y])), pitch);
  const counts = record<number>();
  const block: BlockSeat[] = seats.map((seat) => {
    const category = seatCategory(seat, undefined, table);
    counts[category] = (own(counts, category) ? (counts[category] as number) : 0) + 1;
    return { id: seat.id, label: labelOf(seat.label), x: seat.x, y: seat.y, flags: flagBits(Array.isArray(seat.flags) ? seat.flags : []), category };
  });
  const made = blockOf(block, pitch);
  return {
    kind: 'table',
    id: table.id,
    name: table.name,
    defaultCategory: table.defaultCategory,
    category: mainCategory(table.defaultCategory, counts),
    seatCount: made.count,
    seatsByCategory: counts,
    rows: [],
    rowGap: pitch,
    pitch,
    outline,
    plate: null,
    bounds: union(boundsOf(outline), made.count > 0 ? made.bounds : undefined) ?? [0, 0, 0, 0],
    seats: made,
    area: areaOf(outline),
    nameClass: -1,
  };
}

/** How far a table's top keeps from the middles of its seats, as a share of its pitch. */
export const TABLE_CLEAR = 0.6;
/** How far from the mean of their distances from its middle a table's seats may lie and still be on a circle, as a share of its pitch. */
export const ON_CIRCLE = 0.1;

/** A table's top, in chart units: a disc, or a rectangle of four corners in order round it, as flat x, y pairs. */
export type TableTop = { kind: 'disc'; x: number; y: number; r: number } | { kind: 'box'; corners: Float64Array };

/**
 * A table's top, as its seats leave room for it, `TABLE_CLEAR` of its pitch clear of each seat's middle. Where three
 * seats or more lie on a circle about their mean, within `ON_CIRCLE` of the pitch, a disc about it, of their mean
 * distance from it less that; else a rectangle, the box of the seats in the frame of their spread (along the line
 * they lie widest along, and across it) less that on every side. `undefined` where the seats leave no room: one seat,
 * two a pitch apart, or seats in a line. The map then draws the table on its outline.
 */
export function tableTop(place: ModelSection): TableTop | undefined {
  const block = place.seats;
  if (block === null || block.count < 2) return undefined;
  let [mx, my] = [0, 0];
  for (let at = 0; at < block.count; at += 1) [mx, my] = [mx + (block.x[at] as number), my + (block.y[at] as number)];
  [mx, my] = [mx / block.count, my / block.count];
  const clear = TABLE_CLEAR * place.pitch;
  let mean = 0;
  for (let at = 0; at < block.count; at += 1) mean += Math.hypot((block.x[at] as number) - mx, (block.y[at] as number) - my);
  mean /= block.count;
  let round = block.count >= 3;
  for (let at = 0; at < block.count && round; at += 1) round = Math.abs(Math.hypot((block.x[at] as number) - mx, (block.y[at] as number) - my) - mean) <= ON_CIRCLE * place.pitch;
  if (round) return mean - clear > 0 ? { kind: 'disc', x: mx, y: my, r: mean - clear } : undefined;
  // The line the seats lie widest along: the first axis of their spread.
  let [sxx, syy, sxy] = [0, 0, 0];
  for (let at = 0; at < block.count; at += 1) {
    const [dx, dy] = [(block.x[at] as number) - mx, (block.y[at] as number) - my];
    [sxx, syy, sxy] = [sxx + dx * dx, syy + dy * dy, sxy + dx * dy];
  }
  const angle = Math.atan2(2 * sxy, sxx - syy) / 2;
  const [ux, uy] = [Math.cos(angle), Math.sin(angle)];
  const [vx, vy] = [-uy, ux];
  let [u0, u1, v0, v1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (let at = 0; at < block.count; at += 1) {
    const [dx, dy] = [(block.x[at] as number) - mx, (block.y[at] as number) - my];
    const [u, v] = [dx * ux + dy * uy, dx * vx + dy * vy];
    [u0, u1, v0, v1] = [Math.min(u0, u), Math.max(u1, u), Math.min(v0, v), Math.max(v1, v)];
  }
  [u0, u1, v0, v1] = [u0 + clear, u1 - clear, v0 + clear, v1 - clear];
  if (!(u1 > u0) || !(v1 > v0)) return undefined;
  const corners: [number, number][] = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
  return { kind: 'box', corners: Float64Array.from(corners.flatMap(([u, v]) => [mx + u * ux + v * vx, my + u * uy + v * vy])) };
}

/** The pitch a level of the chart falls back to: the middle of the pitches every row and table of the chart tells, else the default of its unit. */
function chartPitch(index: ChartIndex): number {
  return median(items(index.levels).flatMap(levelPitches)) ?? (index.units === 'm' ? DEFAULT_PITCH.m : DEFAULT_PITCH.cm);
}

function modelLevel(level: IndexLevel, fallback: number, chartColors: Record<string, string>): ModelLevel {
  // The level's own pitch first: what a place that tells none is given, and what every place is held to.
  const pitch = median(levelPitches(level)) ?? fallback;
  const pitchOf = (own: number | undefined): number => Math.min(own ?? pitch, MARK_CAP * pitch);
  const stage = stageMiddle(items(level.shapes));
  const sections = items(level.sections).map((section) => sectionPlace(section, pitchOf(median(rowPitches(section))), stage));
  const tables = items(level.tables);
  const tablePlaces = tables.map((table) => tablePlace(table, pitchOf(tablePitch(placedSeats(table)))));
  const areas: ModelArea[] = items(level.areas).map((area) => ({ ...area, bounds: boundsOf(flatPoints(area.shape)) ?? [0, 0, 0, 0] }));
  const shapes: ModelShape[] = items(level.shapes).map((shape) => ({ ...shape, bounds: boundsOf(flatPoints(shape.points)) ?? [0, 0, 0, 0] }));
  let bounds: Bounds | undefined;
  for (const place of [...sections, ...tablePlaces]) if (place.outline.length > 0 || (place.seats?.count ?? 0) > 0) bounds = union(bounds, place.bounds);
  for (const area of areas) bounds = union(bounds, boundsOf(flatPoints(area.shape)));
  for (const shape of shapes) bounds = union(bounds, boundsOf(flatPoints(shape.points)));
  const places = [...sections, ...tablePlaces];
  return { id: level.id, name: level.name, bounds: bounds ?? [0, 0, 0, 0], pitch, sections, areas, tables, shapes, places, chartColors, nameClasses: nameClassesOf(places) };
}

/** The middle of a level's first stage, the mean of its corners, or `undefined` where it has no stage of three corners. */
function stageMiddle(shapes: readonly Shape[]): [number, number] | undefined {
  for (const shape of shapes) {
    if (shape.kind !== 'stage') continue;
    const flat = flatPoints(shape.points);
    if (flat.length < 6) continue;
    let [x, y] = [0, 0];
    for (let index = 0; index + 1 < flat.length; index += 2) [x, y] = [x + (flat[index] as number), y + (flat[index + 1] as number)];
    return [x / (flat.length / 2), y / (flat.length / 2)];
  }
  return undefined;
}

/** The area of an outline of flat pairs, by the shoelace formula. */
function areaOf(points: ArrayLike<number>): number {
  let twice = 0;
  const count = Math.floor(points.length / 2);
  for (let at = 0; at < count; at += 1) {
    const next = (at + 1) % count;
    twice += (points[2 * at] as number) * (points[2 * next + 1] as number) - (points[2 * next] as number) * (points[2 * at + 1] as number);
  }
  return Math.abs(twice) / 2;
}

/**
 * The least scale, in pixels per chart unit, at which a box of `width` by
 * `height` pixels about the middle of a convex outline lies inside it: for
 * each edge, its distance from the middle against how far the box reaches
 * toward it. Infinity where the outline has no area.
 */
function leastScale(outline: ArrayLike<number>, width: number, height: number): number {
  const count = Math.floor(outline.length / 2);
  if (count < 3) return Infinity;
  let cx = 0;
  let cy = 0;
  for (let at = 0; at < count; at += 1) {
    cx += outline[2 * at] as number;
    cy += outline[2 * at + 1] as number;
  }
  [cx, cy] = [cx / count, cy / count];
  let least = 0;
  for (let at = 0; at < count; at += 1) {
    const next = (at + 1) % count;
    const [ax, ay, bx, by] = [outline[2 * at] as number, outline[2 * at + 1] as number, outline[2 * next] as number, outline[2 * next + 1] as number];
    const length = Math.hypot(bx - ax, by - ay);
    if (!(length > 0)) continue;
    const [nx, ny] = [(by - ay) / length, -(bx - ax) / length];
    const distance = Math.abs((cx - ax) * nx + (cy - ay) * ny);
    if (!(distance > 0)) return Infinity;
    least = Math.max(least, ((Math.abs(nx) * width) / 2 + (Math.abs(ny) * height) / 2) / distance);
  }
  return least;
}

/** The classes of like size of a level's places, each place's `nameClass` set. */
function nameClassesOf(places: ModelSection[]): NameClass[] {
  const sorted = places.filter((place) => place.outline.length >= 6).sort((a, b) => a.area - b.area);
  const classes: NameClass[] = [];
  let smallest = 0;
  let estimate = -1;
  for (const place of sorted) {
    const needs = leastScale(place.outline, [...place.name].length * 0.6 * NAME_PX, NAME_PX);
    if (classes.length === 0 || place.area > NAME_CLASS_RATIO * smallest) {
      classes.push({ tightest: place });
      smallest = place.area;
      estimate = needs;
    } else if (needs > estimate) {
      (classes[classes.length - 1] as NameClass).tightest = place;
      estimate = needs;
    }
    place.nameClass = classes.length - 1;
  }
  return classes;
}

/**
 * The model of a chart's index: one level for each of its levels, in order,
 * each with its sections (their wedges and pitches, from their rows' spans,
 * and no seats yet), its tables with their seats, its standing areas and its
 * shapes. Coordinates that are no number are left out, so that nothing drawn
 * from the model is.
 */
export function buildModel(index: ChartIndex): CanvasModel {
  const fallback = chartPitch(index);
  const chartColors = record<string>();
  for (const category of items(index.categories)) chartColors[category.id] = category.color;
  return { levels: items(index.levels).map((level) => modelLevel(level, fallback, chartColors)) };
}

/**
 * Adds the seats of a section to the model: into the level the part names,
 * as typed arrays with a grid over them. A part whose level or section the
 * model does not have adds nothing. Adding a section again replaces its
 * seats.
 */
export function addSection(model: CanvasModel, part: SectionDocument): void {
  const level = model.levels.find((candidate) => candidate.id === part.levelId);
  const place = level?.sections.find((candidate) => candidate.id === part.section.id);
  if (level === undefined || place === undefined) return;
  const section = part.section;
  const seats: BlockSeat[] = [];
  for (const row of items(section.rows)) {
    for (const seat of items(row.seats)) {
      if (!finite(seat.x, seat.y)) continue;
      seats.push({ id: seat.id, label: labelOf(seat.label), x: seat.x, y: seat.y, flags: flagBits(Array.isArray(seat.flags) ? seat.flags : []), category: seatCategory(seat, row, section) });
    }
  }
  place.seats = blockOf(seats, place.pitch);
  if (place.seats.count > 0) {
    // What was read is what is drawn: where the seats lie outside the wedge and the plate the index gave, the box holds
    // them too.
    place.bounds = union(union(boundsOf(place.outline), place.plate === null ? undefined : boundsOf(place.plate)), place.seats.bounds) ?? place.bounds;
    level.bounds = union(level.bounds, place.bounds) ?? level.bounds;
  }
}
