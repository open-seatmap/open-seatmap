// The venue in three dimensions, built from the chart a store shows: plain
// data, in metres, with no object of three in it, so that it is built and
// tested anywhere. Y is up; X is the chart's x less the middle of the seats'
// x range; Z is the chart's y, which runs away from the stage on a chart
// drawn the usual way.
//
// - Every row faces the stage focus: the middle of the stage nearest it on
//   its own level, else on the first level, else on any; with no stage at
//   all, the chart's -y. A seat's facing is its row's normal on that side,
//   from the tangent its neighbours give, so a curved row curves. A table's
//   seats face its middle.
// - Floors rise with the rows. On each level a row's distance `d` from the
//   stage is measured from its first, middle and last seat; `d0` is the
//   nearest of all the level's rows, or the section's own nearest row when
//   the section has an elevation of its own; `s` is the median gap between
//   consecutive rows of a section on the level. The chart's index has those
//   seats for every row, read or not, so reading a section moves no floor but
//   its own, and that only when it has keys of its own, which come with it.
//   A row's floor is `elevation + rake * (d - d0) / s`, one flat tread for
//   the whole row, and the rake runs on across the sections of a level.
// - A row's tread runs through each of its seats once its section is read,
//   and through its first, middle and last seat until then, leaving out a
//   seat at the same point as the one before it either way.
// - The room and the bounds are measured from the index alone, so reading a
//   section moves neither, but for a section with keys of its own. The room
//   holds every tread and parapet as drawn: its side walls stand 1.2 m beyond
//   the outermost seat or shape and its back wall 1.5 m behind the last row,
//   and farther around a section whose rows stand so far apart that a tread,
//   or the floor under a parapet, reaches past those.
// - A section on a level above the first, or with an elevation of its own,
//   whose front row stands a metre or more above the floor in front of it,
//   gets a parapet before that row; under it a soffit where another level's
//   rows lie beneath, else a solid block down to the floor.
// - A stage is its outline raised to its height. A convex quadrilateral at
//   least 4 m wide with every seat in front of it also reaches its depth
//   upstage and stands behind a proscenium, with a back curtain and a
//   lighting bar. A stage with seats behind it, or of another shape, is its
//   deck alone.
// - A shape is named by its level and its index in `level.shapes`: a shape of
//   the format has no id.
//
// The build is a generator that yields after each section and each table, so
// that a view can build a large venue in slices.

import type { PickerState } from '../picker/index';
import type { VenueHeights } from './heights';

type SeatFlag = PickerState['holdFlags'][string][number];
type ChartIndex = NonNullable<PickerState['index']>;
type IndexLevel = ChartIndex['levels'][number];
type IndexSection = NonNullable<IndexLevel['sections']>[number];
type IndexRow = IndexSection['rows'][number];
type Section = NonNullable<PickerState['sections'][string]>;
type Row = Section['rows'][number];
type Table = NonNullable<IndexLevel['tables']>[number];
type Point = readonly [number, number];
type Line = readonly [number, number, number, number];

/** A seat, where it stands and which way it faces. */
export interface GeoSeat {
  id: string;
  /** The section or table it is in. */
  placeId: string;
  levelId: string;
  /** Its row; `null` at a table. */
  rowId: string | null;
  x: number;
  /** The height of the floor under it. */
  floor: number;
  z: number;
  /** The way it faces, a unit vector along X and Z. */
  facing: readonly [number, number];
  flags: readonly SeatFlag[];
  /** Its category, by the format's rule: its own, else its row's, else its section's or table's. */
  category: string;
  /** How far it is from the nearest seat beside it, in its row or at its table. */
  spacing: number;
  /** How far its row is from the rows beside it. */
  rowSpacing: number;
  /** Whether the place is one to stand at rather than a chair: never so for a seat of a chart, which always has a chair. */
  standing: boolean;
}

/** The tread of a row: a flat step that runs the row's length and 0.6 m past either end. */
export interface GeoTread {
  levelId: string;
  placeId: string;
  rowId: string;
  /**
   * X and Z of each seat of the row, or of its first, middle and last seat while its section is not read, leaving out a
   * seat at the same point as the one before it, with a point 0.6 m past either end seat (across the way the row faces
   * where its seats are all at one point).
   */
  path: readonly number[];
  /** The way the row faces, at its middle. */
  facing: readonly [number, number];
  /** The tread's top, the row's floor. */
  top: number;
  /** The floor the tread stands on: its section's elevation. */
  bottom: number;
  /** How far the tread reaches in front of the row, halfway to the row in front. */
  front: number;
  /** How far it reaches behind the row, halfway to the row behind. */
  back: number;
}

/** The parapet before the front row of a raised floor, and what is under that floor. */
export interface GeoParapet {
  levelId: string;
  /** The section whose floor is raised. */
  placeId: string;
  /** X and Z of each point along the parapet, 0.6 m before the front row. */
  path: readonly number[];
  base: number;
  top: number;
  thickness: number;
  /** Under the raised floor: a soffit where another level's rows lie beneath it, else a solid block down to the floor. */
  under: { kind: 'soffit' | 'block'; outline: readonly number[]; top: number; bottom: number };
}

/** The proscenium of a stage, with its back curtain and its lighting bar. */
export interface GeoProscenium {
  /** Its line, X and Z of either end: 0.6 m behind the stage's front edge, as wide as its opening. */
  line: Line;
  /** The opening's width, 0.4 m more than the stage's. */
  opening: number;
  /** The opening's height above the deck. */
  height: number;
  depth: number;
  /** The height of its top. */
  top: number;
  /** The back curtain, at the back edge of the deck as it reaches upstage. */
  curtain: Line;
  /** The lighting bar, 1.5 m in front of the stage's edge. */
  bar: Line;
  barHeight: number;
}

export interface GeoStage {
  levelId: string;
  shapeIndex: number;
  /** X and Z of each point of its outline. */
  outline: readonly number[];
  base: number;
  /** The height of its deck's top. */
  top: number;
  /** The length of its front edge, the one that faces the seats. */
  width: number;
  /** How far its deck reaches upstage past its outline, where it does. */
  depth: number;
  /** Its front edge, X and Z of either end. */
  front: Line;
  /** The way upstage, away from the seats: a unit vector along X and Z. */
  upstage: readonly [number, number];
  /** The deck past the back edge, X and Z of each point; `null` for a stage that is its deck alone. */
  extension: readonly number[] | null;
  proscenium: GeoProscenium | null;
  /** Its middle, which the rows face. */
  focus: readonly [number, number];
}

/** The room around the venue: walls and a ceiling seen from inside. */
export interface GeoRoom {
  minX: number;
  maxX: number;
  minZ: number;
  maxZ: number;
  floor: number;
  ceiling: number;
  /** Z of each pilaster along either side wall, about 1.6 m apart. */
  pilasters: readonly number[];
}

/** A shape raised to a height: a wall, or a stage beside the one the venue faces. */
export interface GeoPrism {
  levelId: string;
  shapeIndex: number;
  kind: 'wall' | 'stage';
  outline: readonly number[];
  base: number;
  top: number;
}

/** A decoration, an inlay in the floor. */
export interface GeoPolygon {
  levelId: string;
  shapeIndex: number;
  outline: readonly number[];
  base: number;
  top: number;
}

export interface GeoTable {
  id: string;
  levelId: string;
  centre: readonly [number, number];
  floor: number;
  top: number;
  /** Whether its seats lie on a circle, so that its top is round. */
  round: boolean;
  /** The radius of a round top; 0 for a rectangle. */
  radius: number;
  /** The box of its seats, 0.45 m in from each side: the least X and Z, then the most. */
  box: readonly [number, number, number, number];
}

/** A standing area: a zone of the floor. */
export interface GeoArea {
  id: string;
  levelId: string;
  outline: readonly number[];
  floor: number;
  top: number;
  category: string;
  centroid: readonly [number, number];
}

export interface VenueGeometry {
  seats: GeoSeat[];
  treads: GeoTread[];
  parapets: GeoParapet[];
  /** The stage the venue faces: the one on the first level nearest the seats, else the nearest on any level. */
  stage: GeoStage | null;
  stageFocus: readonly [number, number] | null;
  room: GeoRoom;
  walls: GeoPrism[];
  decor: GeoPolygon[];
  tables: GeoTable[];
  areas: GeoArea[];
  bounds: { min: readonly [number, number, number]; max: readonly [number, number, number] };
}

// Sizes, in metres.
const TREAD_PAST_END = 0.6;
const PARAPET_BEFORE = 0.6;
const PARAPET_HEIGHT = 0.8;
const PARAPET_THICKNESS = 0.1;
/** How far above the floor in front of it a front row stands before it gets a parapet. */
const RAISED = 1;
/** How far in front of a front row the floor in front of it is looked for. */
const IN_FRONT = 2;
const SOFFIT_BELOW = 0.3;
/** The step between rows where a level's rows give none. */
const ROW_STEP = 0.9;
/** Rows closer than this, by their distance from the stage, are one step. */
const SAME_STEP = 0.3;
/** How far behind a stage's front edge a seat may be and the stage still have a proscenium. */
const IN_FRONT_SLACK = 0.05;
const PROSCENIUM_WIDTH = 4;
const PROSCENIUM_BEHIND = 0.6;
const PROSCENIUM_WIDER = 0.4;
const PROSCENIUM_DEPTH = 0.25;
const PROSCENIUM_SHARE = 0.55;
const PROSCENIUM_LOW = 3.5;
const PROSCENIUM_HIGH = 9;
const BAR_IN_FRONT = 1.5;
const BAR_BELOW = 0.3;
const ROOM_SIDE = 1.2;
const ROOM_BACK = 1.5;
const ABOVE_PROSCENIUM = 1;
const ABOVE_FLOOR = 3.2;
const LOWEST_CEILING = 6;
const PILASTER_STEP = 1.6;
const PILASTERS_MOST = 256;
const DECOR_HEIGHT = 0.005;
const AREA_HEIGHT = 0.01;
const TABLE_HEIGHT = 0.74;
const TABLE_INSET = 0.45;
const TABLE_ROUND = 0.15;
const TABLE_RADIUS_LEAST = 0.05;
const TABLE_HALF_LEAST = 0.1;
/** The spacing of a seat with no seat beside it, and the row spacing at a table. */
const LONE_SPACING = 0.6;
const TABLE_ROW_SPACING = 0.8;

/** A stage of the chart, in the chart's units. */
interface StageRef {
  levelAt: number;
  levelId: string;
  shapeIndex: number;
  points: readonly Point[];
  centre: Point;
  /** Its front edge, from point `frontAt` to the next: the edge with the most seats in front of it. */
  frontAt: number;
  /** The front edge's outward normal, a unit vector. */
  normal: Point;
  /** Whether every seat is in front of the front edge: a stage at the end of the room, not one in the round. */
  inFront: boolean;
}

/** A row of the index, measured: in the chart's units but for `floor`, `base`, `front`, `back` and `spacing`. */
interface RowFacts {
  levelAt: number;
  levelId: string;
  sectionId: string;
  row: IndexRow;
  /** Its first, middle and last seat, without repeats. */
  points: Point[];
  d: number;
  xMin: number;
  xMax: number;
  floor: number;
  base: number;
  front: number;
  back: number;
  spacing: number;
}

/** A row's path, X and Z of each point, with the way the row faces at each. */
interface RowPath {
  path: number[];
  facings: [number, number][];
}

/** The middle of a polygon by its area, or of its points where it has none. */
function centreOf(points: readonly Point[]): Point {
  let area = 0;
  let x = 0;
  let y = 0;
  const [ox, oy] = points[0] ?? [0, 0];
  for (let i = 0; i < points.length; i += 1) {
    const [ax, ay] = points[i] ?? [0, 0];
    const [bx, by] = points[(i + 1) % points.length] ?? [0, 0];
    // From the first point, so that coordinates far from 0 lose no precision.
    const cross = (ax - ox) * (by - oy) - (bx - ox) * (ay - oy);
    area += cross;
    x += (ax - ox + bx - ox) * cross;
    y += (ay - oy + by - oy) * cross;
  }
  if (Math.abs(area) > 1e-12) return [ox + x / (3 * area), oy + y / (3 * area)];
  let sx = 0;
  let sy = 0;
  for (const [px, py] of points) {
    sx += px;
    sy += py;
  }
  return points.length === 0 ? [0, 0] : [sx / points.length, sy / points.length];
}

/** Whether a point lies inside a polygon given as X and Z pairs, by the even-odd rule. */
export function inside(x: number, y: number, outline: readonly number[]): boolean {
  let within = false;
  const count = outline.length / 2;
  for (let i = 0, j = count - 1; i < count; j = i, i += 1) {
    const xi = outline[2 * i] ?? 0;
    const yi = outline[2 * i + 1] ?? 0;
    const xj = outline[2 * j] ?? 0;
    const yj = outline[2 * j + 1] ?? 0;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) within = !within;
  }
  return within;
}

/** How far a point is from a polygon: 0 inside it, else to its nearest edge. */
function distanceTo(x: number, y: number, points: readonly Point[]): number {
  if (points.length >= 3 && inside(x, y, points.flat())) return 0;
  let least = Infinity;
  for (let i = 0; i < points.length; i += 1) {
    const [ax, ay] = points[i] ?? [0, 0];
    const [bx, by] = points[(i + 1) % points.length] ?? [0, 0];
    const ex = bx - ax;
    const ey = by - ay;
    const length = ex * ex + ey * ey;
    const t = length === 0 ? 0 : Math.min(1, Math.max(0, ((x - ax) * ex + (y - ay) * ey) / length));
    least = Math.min(least, Math.hypot(x - ax - t * ex, y - ay - t * ey));
  }
  return least;
}

/** Whether four points make a convex quadrilateral, turning the same way at every corner. */
function convexQuadrilateral(points: readonly Point[]): boolean {
  if (points.length !== 4) return false;
  let sign = 0;
  for (let i = 0; i < 4; i += 1) {
    const [ax, ay] = points[i] ?? [0, 0];
    const [bx, by] = points[(i + 1) % 4] ?? [0, 0];
    const [cx, cy] = points[(i + 2) % 4] ?? [0, 0];
    const turn = Math.sign((bx - ax) * (cy - by) - (by - ay) * (cx - bx));
    if (turn === 0 || (sign !== 0 && turn !== sign)) return false;
    sign = turn;
  }
  return true;
}

/** The median of numbers, which are sorted in place. */
function median(values: number[]): number {
  values.sort((a, b) => a - b);
  const half = values.length >> 1;
  return values.length % 2 === 1 ? (values[half] ?? 0) : ((values[half - 1] ?? 0) + (values[half] ?? 0)) / 2;
}

/** The unit normal of a tangent on the side `toward` points to; `toward` itself, made a unit, where there is no tangent. */
function normalOf(tx: number, ty: number, towardX: number, towardY: number): [number, number] {
  const length = Math.hypot(tx, ty);
  if (length === 0 || !Number.isFinite(length)) {
    const reach = Math.hypot(towardX, towardY);
    return reach === 0 || !Number.isFinite(reach) ? [0, -1] : [towardX / reach, towardY / reach];
  }
  const nx = -ty / length;
  const ny = tx / length;
  return nx * towardX + ny * towardY < 0 ? [-nx, -ny] : [nx, ny];
}

/** The tangent at point `k` of a run of points, from its neighbours, one of them at either end. */
function tangentAt(xs: Float64Array, ys: Float64Array, count: number, k: number): [number, number] {
  const before = Math.max(0, k - 1);
  const after = Math.min(count - 1, k + 1);
  return [(xs[after] ?? 0) - (xs[before] ?? 0), (ys[after] ?? 0) - (ys[before] ?? 0)];
}

/** Room for the points of the longest row, grown as needed. */
let scratchX = new Float64Array(512);
let scratchY = new Float64Array(512);
function scratch(count: number): void {
  if (count <= scratchX.length) return;
  scratchX = new Float64Array(count);
  scratchY = new Float64Array(count);
}

/**
 * The venue's geometry, a step at a time: the generator yields after each
 * section and each table, and returns the whole when it is done.
 */
export function* geometrySteps(state: PickerState, heights: VenueHeights): Generator<void, VenueGeometry> {
  const index = state.index;
  const levels = index?.levels ?? [];
  const perMetre = 1 / heights.metresPerUnit;

  // The middle of the seats' x range, from the bounds the index gives each section and from the tables' seats.
  let xLeast = Infinity;
  let xMost = -Infinity;
  for (const level of levels) {
    for (const section of level.sections ?? []) {
      xLeast = Math.min(xLeast, section.bounds[0]);
      xMost = Math.max(xMost, section.bounds[2]);
    }
    for (const table of level.tables ?? []) {
      for (const seat of table.seats) {
        xLeast = Math.min(xLeast, seat.x);
        xMost = Math.max(xMost, seat.x);
      }
    }
  }
  if (xLeast > xMost) {
    for (const level of levels) {
      for (const point of [...(level.areas ?? []).flatMap((area) => area.shape), ...(level.shapes ?? []).flatMap((shape) => shape.points)]) {
        xLeast = Math.min(xLeast, point[0]);
        xMost = Math.max(xMost, point[0]);
      }
    }
  }
  const middle = xLeast > xMost ? 0 : (xLeast + xMost) / 2;
  const X = (x: number): number => (x - middle) / perMetre;
  const Z = (y: number): number => y / perMetre;
  const outlineOf = (points: readonly Point[]): number[] => points.flatMap(([x, y]) => [X(x), Z(y)]);

  // Where the seats are, by the index: the first, middle and last seat of every row, read or not, and every table's seats.
  const seatPoints: Point[] = [];
  for (const level of levels) {
    for (const section of level.sections ?? []) for (const row of section.rows) seatPoints.push([row.span[0], row.span[1]], [row.span[2], row.span[3]], [row.span[4], row.span[5]]);
    for (const table of level.tables ?? []) for (const seat of table.seats) seatPoints.push([seat.x, seat.y]);
  }

  // The stages, and the middle of each level's seats.
  const stageShapes: { levelAt: number; levelId: string; shapeIndex: number; points: readonly Point[] }[] = [];
  const seatMiddles: (Point | null)[] = [];
  let allX = 0;
  let allY = 0;
  let allCount = 0;
  levels.forEach((level, levelAt) => {
    (level.shapes ?? []).forEach((shape, shapeIndex) => {
      if (shape.kind === 'stage' && shape.points.length > 0) stageShapes.push({ levelAt, levelId: level.id, shapeIndex, points: shape.points });
    });
    let sx = 0;
    let sy = 0;
    let count = 0;
    for (const section of level.sections ?? []) {
      sx += ((section.bounds[0] + section.bounds[2]) / 2) * section.seatCount;
      sy += ((section.bounds[1] + section.bounds[3]) / 2) * section.seatCount;
      count += section.seatCount;
    }
    for (const table of level.tables ?? []) {
      for (const seat of table.seats) {
        sx += seat.x;
        sy += seat.y;
        count += 1;
      }
    }
    seatMiddles.push(count === 0 ? null : [sx / count, sy / count]);
    allX += sx;
    allY += sy;
    allCount += count;
  });
  const seatsMiddle: Point | null = allCount === 0 ? null : [allX / allCount, allY / allCount];
  const stages = stageShapes.map((shape) => frontOf(shape.points, { ...shape, centre: centreOf(shape.points) }));

  /**
   * A stage with its front edge: the edge with the most seats in front of its line; between edges with as many, the
   * one whose outward normal points most toward the seats' middle (toward +y where there are no seats).
   */
  function frontOf(points: readonly Point[], stage: Omit<StageRef, 'frontAt' | 'normal' | 'inFront'>): StageRef {
    const count = points.length;
    const [toX, toY] = seatsMiddle === null ? [0, 1] : [seatsMiddle[0] - stage.centre[0], seatsMiddle[1] - stage.centre[1]];
    let frontAt = 0;
    let normal: Point = [0, 1];
    let most = -1;
    let best = -Infinity;
    for (let i = 0; i < count; i += 1) {
      const [ax, ay] = points[i] ?? [0, 0];
      const [bx, by] = points[(i + 1) % count] ?? [0, 0];
      const length = Math.hypot(bx - ax, by - ay);
      if (length === 0) continue;
      let nx = (by - ay) / length;
      let ny = -(bx - ax) / length;
      if (nx * ((ax + bx) / 2 - stage.centre[0]) + ny * ((ay + by) / 2 - stage.centre[1]) < 0) {
        nx = -nx;
        ny = -ny;
      }
      let ahead = 0;
      for (const [x, y] of seatPoints) if ((x - ax) * nx + (y - ay) * ny > 0) ahead += 1;
      const score = nx * toX + ny * toY;
      if (ahead > most || (ahead === most && score > best)) {
        most = ahead;
        best = score;
        frontAt = i;
        normal = [nx, ny];
      }
    }
    const [fx, fy] = points[frontAt] ?? [0, 0];
    const inFront = seatPoints.every(([x, y]) => (x - fx) * normal[0] + (y - fy) * normal[1] >= -IN_FRONT_SLACK * perMetre);
    return { ...stage, frontAt, normal, inFront };
  }

  const nearest = (pool: StageRef[], to: Point | null): StageRef | null => {
    let best: StageRef | null = null;
    let bestDistance = Infinity;
    for (const stage of pool) {
      const distance = to === null ? 0 : Math.hypot(stage.centre[0] - to[0], stage.centre[1] - to[1]);
      if (best === null || distance < bestDistance) {
        best = stage;
        bestDistance = distance;
      }
    }
    return best;
  };
  const faced = levels.map((_, levelAt) => {
    for (const pool of [stages.filter((stage) => stage.levelAt === levelAt), stages.filter((stage) => stage.levelAt === 0), stages]) {
      if (pool.length > 0) return nearest(pool, seatMiddles[levelAt] ?? null);
    }
    return null;
  });
  const primary = nearest(stages.some((stage) => stage.levelAt === 0) ? stages.filter((stage) => stage.levelAt === 0) : stages, seatsMiddle);

  /**
   * How far a point is from the stage a level faces: from its front edge's line for a stage with every seat in front of
   * it, from the stage itself for one with seats around it, and down the chart where there is no stage.
   */
  const distanceOf = (x: number, y: number, stage: StageRef | null): number => {
    if (stage === null) return y;
    if (!stage.inFront) return distanceTo(x, y, stage.points);
    const [fx, fy] = stage.points[stage.frontAt] ?? [0, 0];
    return (x - fx) * stage.normal[0] + (y - fy) * stage.normal[1];
  };

  // Every row of the index, measured; then each level's step and nearest row, and each row's floor.
  const rowsOf = new Map<string, RowFacts>();
  const levelRows: RowFacts[][] = levels.map(() => []);
  const sectionRows = new Map<string, RowFacts[]>();
  const ownElevation = (sectionId: string): boolean => typeof state.sections[sectionId]?.ext?.elevation === 'number';
  levels.forEach((level, levelAt) => {
    const stage = faced[levelAt] ?? null;
    for (const section of level.sections ?? []) {
      for (const row of section.rows) {
        const [ax, ay, bx, by, cx, cy] = row.span;
        const points: Point[] = [[ax, ay]];
        for (const point of [[bx, by], [cx, cy]] as const) {
          const last = points[points.length - 1];
          if (last === undefined || last[0] !== point[0] || last[1] !== point[1]) points.push(point);
        }
        const d = (distanceOf(ax, ay, stage) + distanceOf(bx, by, stage) + distanceOf(cx, cy, stage)) / 3;
        const facts: RowFacts = { levelAt, levelId: level.id, sectionId: section.id, row, points, d, xMin: Math.min(ax, bx, cx), xMax: Math.max(ax, bx, cx), floor: 0, base: 0, front: 0, back: 0, spacing: 0 };
        rowsOf.set(row.id, facts);
        levelRows[levelAt]?.push(facts);
        const ofSection = sectionRows.get(section.id);
        if (ofSection === undefined) sectionRows.set(section.id, [facts]);
        else ofSection.push(facts);
      }
    }
  });
  levels.forEach((level, levelAt) => {
    const rows = levelRows[levelAt] ?? [];
    if (rows.length === 0) return;
    // The step: the median gap between consecutive rows of the level, each row beside the next of its own section by
    // distance, so that sections at other distances from the stage add no gap of their own. Rows nearer each other
    // than SAME_STEP are no step.
    const gaps: number[] = [];
    for (const section of level.sections ?? []) {
      const distances = (sectionRows.get(section.id) ?? []).map((facts) => facts.d).sort((a, b) => a - b);
      for (let k = 1; k < distances.length; k += 1) {
        const gap = (distances[k] ?? 0) - (distances[k - 1] ?? 0);
        if (gap >= SAME_STEP * perMetre) gaps.push(gap);
      }
    }
    const step = gaps.length === 0 ? ROW_STEP * perMetre : median(gaps);
    // Over every row of the level, which the index gives read or not, so that reading a section moves no other's floor.
    const levelNearest = Math.min(...rows.map((facts) => facts.d));
    for (const section of level.sections ?? []) {
      const own = sectionRows.get(section.id) ?? [];
      if (own.length === 0) continue;
      const nearestRow = ownElevation(section.id) ? Math.min(...own.map((facts) => facts.d)) : levelNearest;
      const { elevation, rake } = heights.floor(level.id, section.id);
      for (const facts of own) {
        facts.floor = elevation + (rake * Math.max(0, facts.d - nearestRow)) / step;
        facts.base = elevation;
      }
      // The rows beside each, by distance: a tread reaches halfway to them, and a chair fits between them.
      const ordered = [...own].sort((a, b) => a.d - b.d);
      ordered.forEach((facts, k) => {
        const gapOf = (other: RowFacts | undefined): number | undefined => {
          const gap = other === undefined ? undefined : Math.abs(facts.d - other.d) / perMetre;
          return gap === undefined || gap < SAME_STEP ? undefined : gap;
        };
        const before = gapOf(ordered[k - 1]);
        const after = gapOf(ordered[k + 1]);
        facts.spacing = Math.min(before ?? Infinity, after ?? Infinity);
        if (!Number.isFinite(facts.spacing)) facts.spacing = step / perMetre;
        facts.front = (before ?? facts.spacing) / 2;
        facts.back = (after ?? facts.spacing) / 2;
      });
    }
  });

  /** The way a row's point faces: its normal on the side of its stage, or of -y. */
  const facingAt = (xs: Float64Array, ys: Float64Array, count: number, k: number, stage: StageRef | null): [number, number] => {
    const [tx, ty] = tangentAt(xs, ys, count, k);
    const x = xs[k] ?? 0;
    const y = ys[k] ?? 0;
    return stage === null ? normalOf(tx, ty, 0, -1) : normalOf(tx, ty, stage.centre[0] - x, stage.centre[1] - y);
  };

  /** Puts the seats of a row, in the chart's units, in the scratch arrays, and answers how many there are. */
  const loadSeats = (seatsOfRow: readonly { readonly x: number; readonly y: number }[]): number => {
    const count = seatsOfRow.length;
    scratch(count);
    for (let k = 0; k < count; k += 1) {
      scratchX[k] = seatsOfRow[k]?.x ?? 0;
      scratchY[k] = seatsOfRow[k]?.y ?? 0;
    }
    return count;
  };

  /**
   * Puts the seats of a row, in the chart's units, in the scratch arrays for its path, leaving out a seat at the same
   * point as the one before it, as the index's points do; answers how many it put.
   */
  const loadPath = (seatsOfRow: readonly { readonly x: number; readonly y: number }[]): number => {
    scratch(seatsOfRow.length);
    let count = 0;
    for (const seat of seatsOfRow) {
      if (count > 0 && seat.x === scratchX[count - 1] && seat.y === scratchY[count - 1]) continue;
      scratchX[count] = seat.x;
      scratchY[count] = seat.y;
      count += 1;
    }
    return count;
  };

  /** Puts points, in the chart's units, in the scratch arrays, and answers how many there are. */
  const loadPoints = (points: readonly Point[]): number => {
    const count = points.length;
    scratch(count);
    for (let k = 0; k < count; k += 1) {
      scratchX[k] = points[k]?.[0] ?? 0;
      scratchY[k] = points[k]?.[1] ?? 0;
    }
    return count;
  };

  /** A row's path, X and Z, 0.6 m past its ends, with the facing at each point; from the first `count` points of the scratch arrays. */
  const pathOf = (count: number, stage: StageRef | null): RowPath => {
    const facings: [number, number][] = [];
    const path: number[] = [];
    for (let k = 0; k < count; k += 1) {
      facings.push(facingAt(scratchX, scratchY, count, k, stage));
      path.push(X(scratchX[k] ?? 0), Z(scratchY[k] ?? 0));
    }
    // Along the row at either end: the tangent there, or across the facing for a row of one point.
    const first = facings[0] ?? [0, -1];
    const last = facings[count - 1] ?? first;
    const [hx, hy] = count > 1 ? tangentAt(scratchX, scratchY, count, 0) : [-first[1], first[0]];
    const [tx, ty] = count > 1 ? tangentAt(scratchX, scratchY, count, count - 1) : [-last[1], last[0]];
    const head = Math.hypot(hx, hy) || 1;
    const tail = Math.hypot(tx, ty) || 1;
    path.unshift((path[0] ?? 0) - (hx / head) * TREAD_PAST_END, (path[1] ?? 0) - (hy / head) * TREAD_PAST_END);
    path.push((path[path.length - 2] ?? 0) + (tx / tail) * TREAD_PAST_END, (path[path.length - 1] ?? 0) + (ty / tail) * TREAD_PAST_END);
    facings.unshift(first);
    facings.push(last);
    return { path, facings };
  };

  const seats: GeoSeat[] = [];
  const treads: GeoTread[] = [];
  const tables: GeoTable[] = [];
  // Each row's path as drawn, and its path through the index's points alone, which the room is measured from.
  const paths = new Map<string, RowPath>();
  const spans = new Map<string, RowPath>();
  let highest = 0;
  let lowest = 0;

  for (let levelAt = 0; levelAt < levels.length; levelAt += 1) {
    const level = levels[levelAt] as IndexLevel;
    const stage = faced[levelAt] ?? null;
    const levelFloor = heights.floor(level.id, null).elevation;
    highest = Math.max(highest, levelFloor);
    lowest = Math.min(lowest, levelFloor);

    for (const entry of level.sections ?? []) {
      const section = state.sections[entry.id];
      // A row's tread runs through its seats once the store has read its section, leaving out a seat at the same point
      // as the one before it; until then, through the first, middle and last seat the index gives. Its floor is the
      // index's either way.
      const read = new Map<string, Row>();
      if (section !== undefined) for (const row of section.rows) read.set(row.id, row);
      for (const row of entry.rows) {
        const facts = rowsOf.get(row.id);
        if (facts === undefined) continue;
        const seatsOfRow = read.get(row.id)?.seats;
        const spanned = pathOf(loadPoints(facts.points), stage);
        const made = seatsOfRow !== undefined && seatsOfRow.length > 0 ? pathOf(loadPath(seatsOfRow), stage) : spanned;
        paths.set(row.id, made);
        spans.set(row.id, spanned);
        const middleFacing = made.facings[Math.floor(made.facings.length / 2)] ?? [0, -1];
        treads.push({ levelId: level.id, placeId: entry.id, rowId: row.id, path: made.path, facing: middleFacing, top: facts.floor, bottom: facts.base, front: facts.front, back: facts.back });
        highest = Math.max(highest, facts.floor);
        lowest = Math.min(lowest, facts.base);
      }
      if (section !== undefined) for (const row of section.rows) addRow(section, row, level.id, stage);
      yield;
    }

    for (const table of level.tables ?? []) {
      addTable(table, level.id, levelFloor, stage);
      yield;
    }
  }

  /** The seats of a row of a section the store has read. */
  function addRow(section: Section, row: Row, levelId: string, stage: StageRef | null): void {
    const facts = rowsOf.get(row.id);
    const count = loadSeats(row.seats);
    for (let k = 0; k < count; k += 1) {
      const seat = row.seats[k];
      if (seat === undefined) continue;
      const before = k > 0 ? Math.hypot(seat.x - (scratchX[k - 1] ?? 0), seat.y - (scratchY[k - 1] ?? 0)) : Infinity;
      const after = k < count - 1 ? Math.hypot((scratchX[k + 1] ?? 0) - seat.x, (scratchY[k + 1] ?? 0) - seat.y) : Infinity;
      const near = Math.min(before, after);
      seats.push({
        id: seat.id,
        placeId: section.id,
        levelId,
        rowId: row.id,
        x: X(seat.x),
        floor: facts?.floor ?? heights.floor(levelId, section.id).elevation,
        z: Z(seat.y),
        facing: facingAt(scratchX, scratchY, count, k, stage),
        flags: seat.flags,
        category: seat.category ?? row.category ?? section.defaultCategory,
        spacing: Number.isFinite(near) ? near / perMetre : LONE_SPACING,
        rowSpacing: facts?.spacing ?? ROW_STEP,
        standing: false,
      });
    }
  }

  /** A table and its seats, which face its middle. */
  function addTable(table: Table, levelId: string, floor: number, stage: StageRef | null): void {
    const count = table.seats.length;
    let cx = 0;
    let cy = 0;
    for (const seat of table.seats) {
      cx += seat.x;
      cy += seat.y;
    }
    cx = count === 0 ? 0 : cx / count;
    cy = count === 0 ? 0 : cy / count;
    const reaches = table.seats.map((seat) => Math.hypot(seat.x - cx, seat.y - cy));
    const mean = reaches.reduce((sum, reach) => sum + reach, 0) / Math.max(1, count);
    const spread = count === 0 ? 0 : Math.max(...reaches) - Math.min(...reaches);
    const round = count >= 2 && mean > 0 && spread < TABLE_ROUND * mean;
    let left = Infinity;
    let near = Infinity;
    let right = -Infinity;
    let far = -Infinity;
    for (const seat of table.seats) {
      left = Math.min(left, X(seat.x));
      right = Math.max(right, X(seat.x));
      near = Math.min(near, Z(seat.y));
      far = Math.max(far, Z(seat.y));
    }
    const inset = (least: number, most: number): [number, number] => {
      const middleOf = (least + most) / 2;
      return most - least > 2 * (TABLE_INSET + TABLE_HALF_LEAST) ? [least + TABLE_INSET, most - TABLE_INSET] : [middleOf - TABLE_HALF_LEAST, middleOf + TABLE_HALF_LEAST];
    };
    const [boxLeft, boxRight] = count === 0 ? [-TABLE_HALF_LEAST, TABLE_HALF_LEAST] : inset(left, right);
    const [boxNear, boxFar] = count === 0 ? [-TABLE_HALF_LEAST, TABLE_HALF_LEAST] : inset(near, far);
    tables.push({
      id: table.id,
      levelId,
      centre: [X(cx), Z(cy)],
      floor,
      top: floor + TABLE_HEIGHT,
      round,
      radius: round ? Math.max(TABLE_RADIUS_LEAST, mean / perMetre - TABLE_INSET) : 0,
      box: [boxLeft, boxNear, boxRight, boxFar],
    });
    table.seats.forEach((seat, k) => {
      let closest = Infinity;
      table.seats.forEach((other, j) => {
        if (j !== k) closest = Math.min(closest, Math.hypot(other.x - seat.x, other.y - seat.y));
      });
      // Toward the table's middle; a seat at the middle faces as a row with no neighbour would.
      const towardX = cx - seat.x;
      const towardY = cy - seat.y;
      const facing = towardX === 0 && towardY === 0 ? normalOf(0, 0, stage === null ? 0 : stage.centre[0] - seat.x, stage === null ? -1 : stage.centre[1] - seat.y) : normalOf(0, 0, towardX, towardY);
      seats.push({
        id: seat.id,
        placeId: table.id,
        levelId,
        rowId: null,
        x: X(seat.x),
        floor,
        z: Z(seat.y),
        facing,
        flags: seat.flags,
        category: seat.category ?? table.defaultCategory,
        spacing: Number.isFinite(closest) ? closest / perMetre : LONE_SPACING,
        rowSpacing: TABLE_ROW_SPACING,
        standing: false,
      });
    });
  }

  // Standing areas and shapes.
  const areas: GeoArea[] = [];
  const walls: GeoPrism[] = [];
  const decor: GeoPolygon[] = [];
  let venueStage: GeoStage | null = null;

  levels.forEach((level, levelAt) => {
    const base = heights.floor(level.id, null).elevation;
    for (const area of level.areas ?? []) {
      const [ax, ay] = centreOf(area.shape);
      areas.push({ id: area.id, levelId: level.id, outline: outlineOf(area.shape), floor: base, top: base + AREA_HEIGHT, category: area.defaultCategory, centroid: [X(ax), Z(ay)] });
    }
    (level.shapes ?? []).forEach((shape, shapeIndex) => {
      const outline = outlineOf(shape.points);
      if (shape.kind === 'decor') decor.push({ levelId: level.id, shapeIndex, outline, base, top: base + DECOR_HEIGHT });
      else if (shape.kind === 'wall') walls.push({ levelId: level.id, shapeIndex, kind: 'wall', outline, base, top: base + heights.wall(level.id, shapeIndex) });
      else if (primary !== null && primary.levelAt === levelAt && primary.shapeIndex === shapeIndex) venueStage = stageOf(primary, base);
      else walls.push({ levelId: level.id, shapeIndex, kind: 'stage', outline, base, top: base + heights.stage(level.id, shapeIndex).height });
    });
  });

  /** The stage the venue faces: its deck, and for a wide convex quadrilateral with the seats in front, the rest. */
  function stageOf(ref: StageRef, base: number): GeoStage {
    const { height, depth } = heights.stage(ref.levelId, ref.shapeIndex);
    const top = base + height;
    const { points, frontAt } = ref;
    const count = points.length;
    const [fax, fay] = points[frontAt] ?? [0, 0];
    const [fbx, fby] = points[(frontAt + 1) % count] ?? [0, 0];
    const width = Math.hypot(fbx - fax, fby - fay) / perMetre;
    const upstage: [number, number] = [-ref.normal[0], -ref.normal[1]];
    const front: Line = [X(fax), Z(fay), X(fbx), Z(fby)];
    let extension: number[] | null = null;
    let proscenium: GeoProscenium | null = null;
    if (convexQuadrilateral(points) && width >= PROSCENIUM_WIDTH && ref.inFront) {
      const [bax, bay] = points[(frontAt + 2) % 4] ?? [0, 0];
      const [bbx, bby] = points[(frontAt + 3) % 4] ?? [0, 0];
      const back: Line = [X(bax), Z(bay), X(bbx), Z(bby)];
      const pushed: Line = [back[0] + upstage[0] * depth, back[1] + upstage[1] * depth, back[2] + upstage[0] * depth, back[3] + upstage[1] * depth];
      extension = [back[0], back[1], back[2], back[3], pushed[2], pushed[3], pushed[0], pushed[1]];
      const opening = width + PROSCENIUM_WIDER;
      const tall = Math.min(PROSCENIUM_HIGH, Math.max(PROSCENIUM_LOW, PROSCENIUM_SHARE * width));
      const along: [number, number] = [(front[2] - front[0]) / width, (front[3] - front[1]) / width];
      const mid: [number, number] = [(front[0] + front[2]) / 2, (front[1] + front[3]) / 2];
      const across = (centre: readonly [number, number], half: number): Line => [centre[0] - along[0] * half, centre[1] - along[1] * half, centre[0] + along[0] * half, centre[1] + along[1] * half];
      proscenium = {
        line: across([mid[0] + upstage[0] * PROSCENIUM_BEHIND, mid[1] + upstage[1] * PROSCENIUM_BEHIND], opening / 2),
        opening,
        height: tall,
        depth: PROSCENIUM_DEPTH,
        top: top + tall,
        curtain: pushed,
        bar: across([mid[0] - upstage[0] * BAR_IN_FRONT, mid[1] - upstage[1] * BAR_IN_FRONT], width / 2),
        barHeight: top + tall - BAR_BELOW,
      };
    }
    return { levelId: ref.levelId, shapeIndex: ref.shapeIndex, outline: outlineOf(points), base, top, width, depth, front, upstage, extension, proscenium, focus: [X(ref.centre[0]), Z(ref.centre[1])] };
  }

  // Parapets: a section above the first level, or with an elevation of its own, standing a metre above what is in front.
  const parapets: GeoParapet[] = [];
  // The outline under each parapet along the index's paths, which the room is measured from.
  const spanOutlines: number[][] = [];
  const ground = levels[0] === undefined ? 0 : heights.floor(levels[0].id, null).elevation;
  const allRows = [...rowsOf.values()];
  levels.forEach((level, levelAt) => {
    for (const section of level.sections ?? []) {
      if (levelAt === 0 && !ownElevation(section.id)) continue;
      const own = [...(sectionRows.get(section.id) ?? [])].sort((a, b) => a.d - b.d);
      const first = own[0];
      const last = own[own.length - 1];
      if (first === undefined || last === undefined) continue;
      let inFront = ground;
      for (const other of allRows) {
        if (other.sectionId === section.id || other.floor >= first.floor) continue;
        if (other.d >= first.d || other.d < first.d - IN_FRONT * perMetre) continue;
        if (other.xMax < first.xMin || other.xMin > first.xMax) continue;
        inFront = Math.max(inFront, other.floor);
      }
      if (first.floor - inFront < RAISED) continue;
      const shifted = (made: RowPath, by: number): number[] => made.path.map((value, k) => value + (made.facings[k >> 1]?.[k % 2] ?? 0) * by);
      /** The parapet's path 0.6 m before the front row, and the outline of the floor from it to behind the back row, along the given paths. */
      const along = (from: Map<string, RowPath>): { path: number[]; outline: number[] } | null => {
        const frontPath = from.get(first.row.id);
        const backPath = from.get(last.row.id);
        if (frontPath === undefined || backPath === undefined) return null;
        const path = shifted(frontPath, PARAPET_BEFORE);
        const behind = shifted(backPath, -last.back);
        const outline = [...path];
        for (let k = behind.length - 2; k >= 0; k -= 2) outline.push(behind[k] ?? 0, behind[k + 1] ?? 0);
        return { path, outline };
      };
      const drawn = along(paths);
      const spanned = along(spans);
      if (drawn === null || spanned === null) continue;
      spanOutlines.push(spanned.outline);
      const { path, outline } = drawn;
      const beneath = allRows.some((other) => other.levelAt !== levelAt && other.floor < first.floor && other.points.some(([x, y]) => inside(X(x), Z(y), outline)));
      parapets.push({
        levelId: level.id,
        placeId: section.id,
        path,
        base: first.floor,
        top: first.floor + PARAPET_HEIGHT,
        thickness: PARAPET_THICKNESS,
        under: beneath ? { kind: 'soffit', outline, top: first.floor, bottom: first.floor - SOFFIT_BELOW } : { kind: 'block', outline, top: first.floor, bottom: ground },
      });
    }
  });

  for (const table of tables) highest = Math.max(highest, table.floor);
  for (const area of areas) highest = Math.max(highest, area.floor);

  // The extent of everything, in X and Z, from what the index gives whether a section is read or not: each section's
  // bounds, which hold its seats, the tables' seats, each row's path through its first, middle and last seat, and the
  // parapets along those paths. So the room is the same before a section is read. A tread as drawn runs through seats
  // inside those bounds, 0.6 m past its end seats, and its `front` and `back` either side of them; a parapet stands
  // 0.6 m before its front row, and the floor under it reaches the back row's `back` behind that row. So nothing drawn
  // lies farther than `hypot(0.6, the most of those)` from a seat inside the bounds, and where that reaches past the
  // room's margin of 1.2 m, as it does behind rows more than about 2 m apart, the section's bounds are taken that much
  // wider. Each of those is a fact of the index too.
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  let minY = lowest;
  let maxY = highest;
  const take = (x: number, z: number): void => {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minZ = Math.min(minZ, z);
    maxZ = Math.max(maxZ, z);
  };
  const takeOutline = (outline: readonly number[]): void => {
    for (let k = 0; k + 1 < outline.length; k += 2) take(outline[k] ?? 0, outline[k + 1] ?? 0);
  };
  for (const level of levels) {
    for (const section of level.sections ?? []) {
      let reach = PARAPET_BEFORE;
      for (const facts of sectionRows.get(section.id) ?? []) reach = Math.max(reach, facts.front, facts.back);
      const wider = Math.max(0, Math.hypot(TREAD_PAST_END, reach) - ROOM_SIDE);
      take(X(section.bounds[0]) - wider, Z(section.bounds[1]) - wider);
      take(X(section.bounds[2]) + wider, Z(section.bounds[3]) + wider);
    }
  }
  for (const seat of seats) take(seat.x, seat.z);
  for (const spanned of spans.values()) takeOutline(spanned.path);
  for (const outline of spanOutlines) takeOutline(outline);
  for (const parapet of parapets) {
    maxY = Math.max(maxY, parapet.top);
    minY = Math.min(minY, parapet.under.bottom);
  }
  for (const table of tables) {
    takeOutline(table.box);
    maxY = Math.max(maxY, table.top);
  }
  for (const area of areas) takeOutline(area.outline);
  for (const shape of [...walls, ...decor]) {
    takeOutline(shape.outline);
    maxY = Math.max(maxY, shape.top);
  }
  // Set inside a callback, which the compiler does not follow.
  const faces = venueStage as GeoStage | null;
  if (faces !== null) {
    takeOutline(faces.outline);
    takeOutline(faces.extension ?? []);
    maxY = Math.max(maxY, faces.top);
    if (faces.proscenium !== null) {
      takeOutline(faces.proscenium.line);
      takeOutline(faces.proscenium.bar);
      maxY = Math.max(maxY, faces.proscenium.top);
    }
  }
  if (minX > maxX) {
    minX = 0;
    maxX = 0;
    minZ = 0;
    maxZ = 0;
  }

  const prosceniumTop = faces?.proscenium?.top;
  const ceiling = Math.max(prosceniumTop === undefined ? -Infinity : prosceniumTop + ABOVE_PROSCENIUM, highest + ABOVE_FLOOR, LOWEST_CEILING);
  const room = { minX: minX - ROOM_SIDE, maxX: maxX + ROOM_SIDE, minZ: minZ - ROOM_SIDE, maxZ: maxZ + ROOM_BACK, floor: lowest, ceiling, pilasters: [] as number[] };
  const length = room.maxZ - room.minZ;
  const pilasterCount = Math.min(PILASTERS_MOST, Math.max(1, Math.round(length / PILASTER_STEP)));
  for (let k = 0; k < pilasterCount; k += 1) room.pilasters.push(room.minZ + (length * (k + 0.5)) / pilasterCount);

  return {
    seats,
    treads,
    parapets,
    stage: faces,
    stageFocus: faces === null ? null : faces.focus,
    room,
    walls,
    decor,
    tables,
    areas,
    bounds: { min: [room.minX, Math.min(minY, room.floor), room.minZ], max: [room.maxX, Math.max(maxY, room.ceiling), room.maxZ] },
  };
}

/**
 * The points of a path, X and Z pairs, with the unit normal at each on the side `toward` points to, from the points
 * either side of it: what the scene lays a tread's top and a parapet along, and the view from a seat steps back over.
 */
export function along(path: readonly number[], toward: readonly [number, number]): { x: number; z: number; nx: number; nz: number }[] {
  const count = path.length >> 1;
  const at = (k: number): [number, number] => [path[2 * Math.min(count - 1, Math.max(0, k))] ?? 0, path[2 * Math.min(count - 1, Math.max(0, k)) + 1] ?? 0];
  const points = [];
  for (let k = 0; k < count; k += 1) {
    const [bx, bz] = at(k - 1);
    const [ax, az] = at(k + 1);
    const length = Math.hypot(ax - bx, az - bz) || 1;
    let [nx, nz] = [-(az - bz) / length, (ax - bx) / length];
    if (nx * toward[0] + nz * toward[1] < 0) [nx, nz] = [-nx, -nz];
    const [x, z] = at(k);
    points.push({ x, z, nx, nz });
  }
  return points;
}

/** The venue's geometry, whole: `geometrySteps` run to its end. */
export function buildVenueGeometry(state: PickerState, heights: VenueHeights): VenueGeometry {
  const steps = geometrySteps(state, heights);
  for (;;) {
    const step = steps.next();
    if (step.done === true) return step.value;
  }
}
