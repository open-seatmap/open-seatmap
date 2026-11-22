// Ranks by distance: the nearer a seat is to a point, the better its rank.

import { CEILINGS } from '../format/ceilings';
import type { Chart, Seat } from '../format/model';
import { checkPoint, checkPositive, shown } from './checks';

/** A copy of a JSON value that shares no object with it. A key keeps its value, whatever the key is named. */
function copy<T>(value: T): T {
  if (Array.isArray(value)) return value.map((item: unknown) => copy(item)) as T;
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, copy(item)])) as T;
  }
  return value;
}

/**
 * A copy of the chart in which every seat, in a row or at a table, has the
 * rank of its distance from `focus`: rank = 1 + floor(distance / bandWidth).
 * So the seats less than one band from the focus have rank 1, the best, the
 * next band rank 2, and a seat exactly on the edge between two bands is in
 * the farther one. The distance is the straight line, sqrt(dx * dx + dy * dy),
 * worked in doubles from the seat's own x and y; nothing is rounded but by
 * the floor.
 *
 * Nothing else changes: areas, shapes, names, flags and every `ext` are as
 * they were. The chart it is given is not changed, and the answer shares no
 * object with it.
 *
 * @throws {TypeError} when `chart` is not an object with a list of levels.
 * @throws {RangeError} when `bandWidth` is not a finite number above 0, when
 * `focus` is not two finite numbers, when a seat's x or y is not a number,
 * and when a seat would have a rank above the ceiling of the format, or none
 * (an x or a y that is not finite).
 */
export function rankByDistance(chart: Chart, focus: [number, number], bandWidth: number): Chart {
  if (chart === null || typeof chart !== 'object' || !Array.isArray(chart.levels)) throw new TypeError('the chart is an object with a list of levels');
  checkPositive(bandWidth, 'the width of a band');
  checkPoint(focus, 'the focus');
  const [fx, fy] = focus;
  const ranked = copy(chart);
  const rank = (seat: Seat): void => {
    // Not taken as a number when it is not one: a string of digits would subtract as one.
    if (typeof seat.x !== 'number' || typeof seat.y !== 'number') throw new RangeError(`the seat ${shown(seat.id)} has an x or a y that is not a number`);
    const dx = seat.x - fx;
    const dy = seat.y - fy;
    const value = 1 + Math.floor(Math.sqrt(dx * dx + dy * dy) / bandWidth);
    if (!(value <= CEILINGS.rank)) {
      throw new RangeError(`the seat ${shown(seat.id)} would have the rank ${String(value)}, above the ${CEILINGS.rank} of the format: the band is too narrow for the chart`);
    }
    seat.rank = value;
  };
  for (const level of ranked.levels) {
    for (const section of level.sections ?? []) for (const row of section.rows) for (const seat of row.seats) rank(seat);
    for (const table of level.tables ?? []) for (const seat of table.seats) rank(seat);
  }
  return ranked;
}
