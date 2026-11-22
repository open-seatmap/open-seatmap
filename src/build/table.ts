// A round table and its chairs.

import { CEILINGS } from '../format/ceilings';
import type { Seat, Table } from '../format/model';
import { checkId, checkMadeId, checkPoint, checkPositive, checkSpec, checkText, checkWhole, decimalsOf, onePointEach, rounded, shown } from './checks';
import { labels, type Numbering } from './numbering';
import { turnOf } from './rows';

/** What `generateTable` makes a table from. */
export interface TableSpec {
  /** The id of the table; its seats are `${id}-${n}`. */
  id: string;
  /** The name of the table, which a ticket prints. */
  name: string;
  /** The id of the category that prices its seats. */
  defaultCategory: string;
  /** Where the middle of the table is. */
  centre: [number, number];
  /** How many chairs, from 1 up. */
  chairs: number;
  /** How far each chair is from the centre, in chart units. */
  radius: number;
  /** How the chairs are labelled, the first chair first. */
  seatLabels: Numbering;
  /** The rank of every seat. */
  rank: number;
  /**
   * How many decimal places every coordinate is rounded to: a whole number
   * from 0 to 3, and 0 when absent. 0 suits a chart in centimetres, and 2 one
   * in metres, which then has its seats to the centimetre.
   */
  decimals?: number;
}

/**
 * A round table: `chairs` seats, each `radius` from `centre`, evenly spaced.
 * The first chair is straight above the centre, toward -y, and the others
 * follow it clockwise as a screen draws it, where y grows downward. Seat ids
 * are `${id}-${n}`, n counting from 1 in that order; labels come from
 * `seatLabels`. Every seat has `rank` and no flag, and no category of its
 * own.
 *
 * Every coordinate is rounded to `decimals` places, whole units when it is
 * absent, as Math.round(value * 10^decimals) / 10^decimals: a half up, never
 * a negative zero, and written with at most `decimals` places. Rounding moves
 * a chair by at most half of 10^-decimals on each axis. No two chairs are
 * left on one point: a table whose chairs would share one once rounded is
 * refused, so a radius that is small beside the precision (a chart in metres
 * at 0 decimals) asks for more decimals.
 *
 * @throws {TypeError} when the spec is not an object.
 * @throws {RangeError} when the table would not be valid in a chart of the
 * format, or would put two chairs on one point: no chair, more chairs than a
 * table holds (refused before anything is made), an id, a name or a category
 * the format refuses, a radius that is not a finite number above 0, a rank
 * outside 1 to its ceiling, decimals that are not 0 to 3, a label rule that
 * cannot label every chair, a coordinate farther from zero than the format
 * allows, or two chairs on one point.
 */
export function generateTable(spec: TableSpec): Table {
  checkSpec(spec, 'the spec of the table');
  const { id, name, defaultCategory, centre, chairs, radius, rank } = spec;
  // The count first, against the ceiling, so that nothing is made for a count no table holds.
  checkWhole(chairs, 1, CEILINGS.seatsPerTable, 'the number of chairs');
  checkId(id, 'the id of the table');
  checkMadeId(`${id}-${chairs}`, `the id ${shown(id)} of the table`);
  checkText(name, 'the name of the table');
  checkId(defaultCategory, 'the category of the table');
  checkPoint(centre, 'the centre');
  checkPositive(radius, 'the radius');
  checkWhole(rank, 1, CEILINGS.rank, 'the rank');
  const decimals = decimalsOf(spec.decimals);
  const seatLabels = labels(spec.seatLabels, chairs);

  const claim = onePointEach(decimals);
  const seats: Seat[] = [];
  for (let chair = 0; chair < chairs; chair += 1) {
    const seatId = `${id}-${chair + 1}`;
    // The point (0, -radius) turned clockwise by the chair's share of a full turn.
    const { cos, sin } = turnOf((chair * 360) / chairs);
    const placed: Seat = {
      id: seatId,
      label: seatLabels[chair] as string,
      x: rounded(centre[0] + radius * sin, decimals, `the seat ${seatId}`),
      y: rounded(centre[1] - radius * cos, decimals, `the seat ${seatId}`),
      rank,
      flags: [],
    };
    claim(placed);
    seats.push(placed);
  }
  return { id, name, defaultCategory, seats };
}
