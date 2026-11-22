// Rows made from a few numbers: how many, how far apart, which way they face
// and how much they bend.

import { CEILINGS } from '../format/ceilings';
import type { Point, Row, Seat } from '../format/model';
import { checkFinite, checkId, checkPoint, checkPositive, checkWhole, shown, whole } from './checks';
import { labels, type Numbering } from './numbering';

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
 * no two of them closer than `seatPitch`. A smaller curvature is refused.
 *
 * Row ids are `${idPrefix}-R${n}` and seat ids `${rowId}-${n}`, where n counts
 * from 1 in the order of the rows and of the seats; labels come from
 * `rowLabels` and `seatLabels`. Every seat has `rank` and no flag, each seat
 * a list of flags of its own, and no row or seat has a category: the
 * section's `defaultCategory` prices them. Every coordinate is rounded to the
 * nearest whole unit, a half up, and is never a negative zero. Rounding moves
 * a seat by at most half a unit on each axis.
 *
 * @throws {RangeError} when the rows would not be valid in a section of the
 * format: no row or no seat, more of either than its ceilings, a pitch or a
 * curvature that is not a number this takes, a rank outside 1 to its
 * ceiling, an id that is not an id of the format, a label rule that cannot
 * label every row or seat, or a coordinate farther from zero than the format
 * allows.
 */
export function generateRows(spec: RowsSpec): Row[] {
  const { idPrefix, origin, rows, seatsPerRow, rank } = spec;
  checkWhole(rows, 1, CEILINGS.rowsPerSection, 'the number of rows');
  checkShape(spec);
  if (rows * seatsPerRow > CEILINGS.seatsPerSection) {
    throw new RangeError(`${rows} rows of ${seatsPerRow} seats are ${rows * seatsPerRow} seats, more than the ${CEILINGS.seatsPerSection} of a section`);
  }
  checkPoint(origin, 'the origin');
  checkWhole(rank, 1, CEILINGS.rank, 'the rank');
  if (typeof idPrefix !== 'string') throw new RangeError(`the prefix of the ids is a string: ${shown(idPrefix)}`);
  // The longest id is of the last seat of the last row; it is an id when the prefix makes one.
  checkId(`${idPrefix}-R${rows}-${seatsPerRow}`, `the prefix ${shown(idPrefix)} makes the id`);
  const rowLabels = labels(spec.rowLabels, rows);
  const seatLabels = labels(spec.seatLabels, seatsPerRow);

  const { place } = layout(spec);
  const { cos, sin } = turnOf(spec.angle);
  const made: Row[] = [];
  for (let row = 0; row < rows; row += 1) {
    const rowId = `${idPrefix}-R${row + 1}`;
    const seats: Seat[] = [];
    for (let seat = 0; seat < seatsPerRow; seat += 1) {
      const id = `${rowId}-${seat + 1}`;
      const [x, y] = place(row, seat);
      seats.push({
        id,
        label: seatLabels[seat] as string,
        x: whole(origin[0] + x * cos - y * sin, `the seat ${id}`),
        y: whole(origin[1] + x * sin + y * cos, `the seat ${id}`),
        rank,
        flags: [],
      });
    }
    made.push({ id: rowId, label: rowLabels[row] as string, seats });
  }
  return made;
}

/**
 * The `origin` that puts the middle of the first row of these rows at
 * `middle`: on the seat in the middle when the row has an odd number of
 * seats, between the two in the middle otherwise, and on the arc when the row
 * is curved. The point is before rounding: the seat there may be half a unit
 * off on each axis.
 *
 * @throws {RangeError} for a shape `generateRows` refuses.
 */
export function originFor(spec: Omit<RowsSpec, 'origin'>, middle: Point): Point {
  checkShape(spec);
  checkPoint(middle, 'the middle');
  const [x, y] = layout(spec).middle;
  const { cos, sin } = turnOf(spec.angle);
  return [middle[0] - (x * cos - y * sin), middle[1] - (x * sin + y * cos)];
}
