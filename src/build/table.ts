// A round table and its chairs.

import { CEILINGS } from '../format/ceilings';
import type { Seat, Table } from '../format/model';
import { checkId, checkPoint, checkPositive, checkText, checkWhole, whole } from './checks';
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
}

/**
 * A round table: `chairs` seats, each `radius` from `centre`, evenly spaced.
 * The first chair is straight above the centre, toward -y, and the others
 * follow it clockwise as a screen draws it, where y grows downward. Seat ids
 * are `${id}-${n}`, n counting from 1 in that order; labels come from
 * `seatLabels`. Every seat has `rank` and no flag, and no category of its
 * own. Every coordinate is rounded to the nearest whole unit, a half up, and
 * is never a negative zero.
 *
 * @throws {RangeError} when the table would not be valid in a chart of the
 * format: no chair, more chairs than a table holds, an id, a name or a
 * category the format refuses, a radius that is not a finite number above 0,
 * a rank outside 1 to its ceiling, a label rule that cannot label every
 * chair, or a coordinate farther from zero than the format allows.
 */
export function generateTable(spec: TableSpec): Table {
  const { id, name, defaultCategory, centre, chairs, radius, rank } = spec;
  checkWhole(chairs, 1, CEILINGS.seatsPerTable, 'the number of chairs');
  checkId(id, 'the id of the table');
  checkId(`${id}-${chairs}`, `the id ${JSON.stringify(id)} makes the id of a seat`);
  checkText(name, 'the name of the table');
  checkId(defaultCategory, 'the category of the table');
  checkPoint(centre, 'the centre');
  checkPositive(radius, 'the radius');
  checkWhole(rank, 1, CEILINGS.rank, 'the rank');
  const seatLabels = labels(spec.seatLabels, chairs);

  const seats: Seat[] = [];
  for (let chair = 0; chair < chairs; chair += 1) {
    const seatId = `${id}-${chair + 1}`;
    // The point (0, -radius) turned clockwise by the chair's share of a full turn.
    const { cos, sin } = turnOf((chair * 360) / chairs);
    seats.push({
      id: seatId,
      label: seatLabels[chair] as string,
      x: whole(centre[0] + radius * sin, `the seat ${seatId}`),
      y: whole(centre[1] - radius * cos, `the seat ${seatId}`),
      rank,
      flags: [],
    });
  }
  return { id, name, defaultCategory, seats };
}
