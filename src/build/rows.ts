// Rows made from a few numbers: how many, how far apart, which way they face
// and how much they bend.

import { CEILINGS } from '../format/ceilings';
import type { Point, Row, Seat } from '../format/model';
import { checkFinite, checkMadeId, checkPoint, checkPositive, checkSpec, checkWhole, decimalsOf, onePointEach, rounded, shown } from './checks';
import { labels, type Numbering } from './numbering';

/** The largest curvature taken: beyond it a row pitch is lost beside the radius in a double, and such a row is straight. */
const MOST_CURVATURE = 1000 * CEILINGS.coordinateAbs;

/** What `generateRows` makes the rows of one section from. */
export interface RowsSpec {
  /** The start of every id: rows are `${idPrefix}-R${n}` and seats `${rowId}-${n}`. */
  idPrefix: string;
  /** Where the first seat of the first row is. */
  origin: [number, number];
  /** How many rows, from 1 up. */
  rows: number;
  /** How many seats in each row, from 1 up. */
  seatsPerRow: number;
  /** How far a seat is from the next in its row, in chart units, in a straight line. */
  seatPitch: number;
  /** How far a row is from the next, in chart units. */
  rowPitch: number;
  /** How far the rows are turned about `origin`, in degrees, clockwise as a screen draws it, where y grows downward. */
  angle: number;
  /** 0 for straight rows; otherwise the radius of the first row's arc, in chart units. */
  curvature: number;
  /** How the rows are labelled, the first row first. */
  rowLabels: Numbering;
  /** How the seats of each row are labelled, the first seat first. */
  seatLabels: Numbering;
  /** The rank of every seat. `rankByDistance` gives seats ranks of their own. */
  rank: number;
  /**
   * How many decimal places every coordinate is rounded to: a whole number
   * from 0 to 3, and 0 when absent. 0 suits a chart in centimetres, and 2 one
   * in metres, which then has its seats to the centimetre.
   */
  decimals?: number;
}

/** What a turn by `angle` degrees multiplies by. A quarter turn is exact. */
export function turnOf(angle: number): { cos: number; sin: number } {
  // `%` of doubles is exact, so 360 and 0 are the same turn and give the same rows.
  const degrees = ((angle % 360) + 360) % 360;
  if (degrees === 0) return { cos: 1, sin: 0 };
  if (degrees === 90) return { cos: 0, sin: 1 };
  if (degrees === 180) return { cos: -1, sin: 0 };
  if (degrees === 270) return { cos: 0, sin: -1 };
  const radians = (degrees * Math.PI) / 180;
  return { cos: Math.cos(radians), sin: Math.sin(radians) };
}

/** Where each seat is before the turn, with the first seat of the first row at 0, 0; and the middle of the first row. */
interface Layout {
  place(row: number, seat: number): Point;
  middle: Point;
}

type Shape = Pick<RowsSpec, 'seatsPerRow' | 'seatPitch' | 'rowPitch' | 'curvature'>;

/** A full turn, and a hair more: six seats on a circle whose radius is their pitch close a ring, and their angles add up to one ulp above 2 pi. */
const FULL_TURN = 2 * Math.PI + 1e-9;

function layout({ seatsPerRow, seatPitch, rowPitch, curvature }: Shape): Layout {
  const last = seatsPerRow - 1;
  if (curvature === 0) {
    return { place: (row, seat) => [seat * seatPitch, row * rowPitch], middle: [(last * seatPitch) / 2, 0] };
  }
  // The angle between two neighbours of a row of radius r, seatPitch apart in a straight line.
  const step = (radius: number): number => 2 * Math.asin(seatPitch / (2 * radius));
  if (seatPitch > 2 * curvature) {
    throw new RangeError(`two seats ${seatPitch} apart do not fit on a circle of radius ${curvature}: the curvature is at least half the seat pitch`);
  }
  if (seatsPerRow * step(curvature) > FULL_TURN) {
    throw new RangeError(`${seatsPerRow} seats ${seatPitch} apart go round a circle of radius ${curvature} more than once: the curvature is too small for the row`);
  }
  const half = (last * step(curvature)) / 2;
  // The centre, on the side of the first row away from the others, so that the first seat is at 0, 0.
  const centre: Point = [curvature * Math.sin(half), -curvature * Math.cos(half)];
  return {
    place(row, seat) {
      const radius = curvature + row * rowPitch;
      const at = -((last * step(radius)) / 2) + seat * step(radius);
      return [centre[0] + radius * Math.sin(at), centre[1] + radius * Math.cos(at)];
    },
    middle: [centre[0], centre[1] + curvature],
  };
}

function checkShape(spec: Shape & Pick<RowsSpec, 'angle'>): void {
  checkWhole(spec.seatsPerRow, 1, CEILINGS.seatsPerRow, 'the number of seats in a row');
  checkPositive(spec.seatPitch, 'the seat pitch');
  checkPositive(spec.rowPitch, 'the row pitch');
  checkFinite(spec.angle, 'the angle');
  if (typeof spec.curvature !== 'number' || !Number.isFinite(spec.curvature) || spec.curvature < 0) {
    throw new RangeError(`the curvature is 0, for straight rows, or the radius of the first row's arc, a finite number above 0: ${shown(spec.curvature)}`);
  }
  if (spec.curvature > MOST_CURVATURE) {
    throw new RangeError(`a curvature of ${spec.curvature} is so large that a row pitch is lost beside it, and the rows come out wrong; rows that bend that little are straight: use 0`);
  }
}

/**
 * The rows of one section: `rows` rows of `seatsPerRow` seats each.
 *
 * Before the turn, the first row runs from `origin` toward +x with a seat
 * every `seatPitch`, and each next row is `rowPitch` farther toward +y. Then
 * the rows are turned by `angle` degrees about `origin`, clockwise as a
 * screen draws it, where y grows downward. So `origin` is the first seat of
 * the first row, and the rows face -y before the turn.
 *
 * With a `curvature` above 0 the rows are arcs about one centre, on the side
 * they face: the centre is `curvature` from the middle of the first row, and
 * the k-th row is an arc of radius curvature + (k - 1) * rowPitch. In every
 * row the seats are `seatPitch` apart in a straight line, and the row is
 * symmetric about the line through the centre and the middle of the first
 * row. Before the turn the centre is at (R sin h, -R cos h) from the origin,
 * where R is the curvature and h = (seatsPerRow - 1) * asin(seatPitch / 2R)
 * is half the angle the first row spans. A curvature smaller than half a
 * row's width bends the row past a half circle, into a horseshoe; that is
 * allowed while the seats of the first row go round its circle at most once,
 * no two of them closer than `seatPitch`. A smaller curvature is refused, and
 * so is one above 10,000,000,000, beside which a row pitch is lost: rows that
 * bend that little are straight, and 0 makes them.
 *
 * Row ids are `${idPrefix}-R${n}` and seat ids `${rowId}-${n}`, where n counts
 * from 1 in the order of the rows and of the seats; labels come from
 * `rowLabels` and `seatLabels`. Every seat has `rank` and no flag, each seat
 * a list of flags of its own, and no row or seat has a category: the
 * section's `defaultCategory` prices them.
 *
 * Every coordinate is rounded to `decimals` places, whole units when it is
 * absent, as Math.round(value * 10^decimals) / 10^decimals: the nearest
 * multiple of 10^-decimals, a half up, never a negative zero, and written
 * with at most `decimals` places. Rounding moves a seat by at most half of
 * 10^-decimals on each axis, so two neighbours may be up to sqrt(2) *
 * 10^-decimals nearer or farther than `seatPitch`: 1.42 units at 0 decimals.
 * No two seats are left on one point: rows whose seats would share a point
 * once rounded are refused, so a pitch that is small beside the precision (a
 * chart in metres at 0 decimals) asks for more decimals.
 *
 * @throws {TypeError} when the spec is not an object.
 * @throws {RangeError} when the rows would not be valid in a section of the
 * format, or would put two seats on one point: no row or no seat, more of
 * either than its ceilings (refused before anything is made), a pitch or a
 * curvature that is not a number this takes, a rank outside 1 to its
 * ceiling, decimals that are not 0 to 3, an id that is not an id of the
 * format, a label rule that cannot label every row or seat, a coordinate
 * farther from zero than the format allows, or two seats on one point.
 */
export function generateRows(spec: RowsSpec): Row[] {
  checkSpec(spec, 'the spec of the rows');
  const { idPrefix, origin, rows, seatsPerRow, rank } = spec;
  // The counts first, against the ceilings, so that nothing is made for a count no section holds.
  checkWhole(rows, 1, CEILINGS.rowsPerSection, 'the number of rows');
  checkShape(spec);
  if (rows * seatsPerRow > CEILINGS.seatsPerSection) {
    throw new RangeError(`${rows} rows of ${seatsPerRow} seats are ${rows * seatsPerRow} seats, more than the ${CEILINGS.seatsPerSection} of a section`);
  }
  checkPoint(origin, 'the origin');
  checkWhole(rank, 1, CEILINGS.rank, 'the rank');
  const decimals = decimalsOf(spec.decimals);
  if (typeof idPrefix !== 'string') throw new RangeError(`the prefix of the ids is a string: ${shown(idPrefix)}`);
  // The longest id is of the last seat of the last row; it is an id when the prefix makes one.
  checkMadeId(`${idPrefix}-R${rows}-${seatsPerRow}`, `the prefix ${shown(idPrefix)}`);
  const rowLabels = labels(spec.rowLabels, rows);
  const seatLabels = labels(spec.seatLabels, seatsPerRow);

  const { place } = layout(spec);
  const { cos, sin } = turnOf(spec.angle);
  const claim = onePointEach(decimals);
  const made: Row[] = [];
  for (let row = 0; row < rows; row += 1) {
    const rowId = `${idPrefix}-R${row + 1}`;
    const seats: Seat[] = [];
    for (let seat = 0; seat < seatsPerRow; seat += 1) {
      const id = `${rowId}-${seat + 1}`;
      const [x, y] = place(row, seat);
      const placed: Seat = {
        id,
        label: seatLabels[seat] as string,
        x: rounded(origin[0] + x * cos - y * sin, decimals, `the seat ${id}`),
        y: rounded(origin[1] + x * sin + y * cos, decimals, `the seat ${id}`),
        rank,
        flags: [],
      };
      claim(placed);
      seats.push(placed);
    }
    made.push({ id: rowId, label: rowLabels[row] as string, seats });
  }
  return made;
}

/**
 * Where to put `origin` so that a block of rows stands where you want it.
 *
 * `generateRows` places rows by their first seat, but where that seat falls
 * depends on the turn and the bend. What you usually know is where the
 * middle of the front row (the first row) should be: the place a section
 * faces from, around a stage or an oval. Give `originFor` the spec without
 * its `origin`, and that point as `middle`; it answers the `origin` that puts
 * the middle of the first row there once the rows are turned by `angle` and
 * bent by `curvature`. Put the answer in the spec and call `generateRows`:
 *
 * ```ts
 * const shape = { idPrefix: 'S101', rows: 15, seatsPerRow: 20, seatPitch: 50, rowPitch: 85, angle: 30, curvature: 5000, rowLabels, seatLabels, rank: 1 };
 * const rows = generateRows({ ...shape, origin: originFor(shape, [12000, 8000]) });
 * ```
 *
 * The middle of a row is its middle seat when it has an odd number of seats,
 * and the point between its two middle seats otherwise; on a curved row it
 * is on the arc. The answer is not rounded, and `generateRows` rounds the
 * seats, so the middle seat may stand off the point by up to half of
 * 10^-decimals on each axis. Only the shape of the spec is read: the counts,
 * the pitches, `angle` and `curvature`.
 *
 * @throws {TypeError} when the spec is not an object.
 * @throws {RangeError} for a shape `generateRows` refuses, and a `middle`
 * that is not two finite numbers.
 */
export function originFor(spec: Omit<RowsSpec, 'origin'>, middle: Point): Point {
  checkSpec(spec, 'the spec of the rows');
  checkShape(spec);
  checkPoint(middle, 'the middle');
  const [x, y] = layout(spec).middle;
  const { cos, sin } = turnOf(spec.angle);
  return [middle[0] - (x * cos - y * sin), middle[1] - (x * sin + y * cos)];
}
