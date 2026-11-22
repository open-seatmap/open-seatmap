// The mock's own way of choosing the best free seats of a category: a
// demonstration, so that a picker's "best available" can be shown and
// tested. How it ranks runs and sections is not a rule of the format or of
// the adapter, and a seating service ranks in a way of its own. By default it
// leaves out a seat flagged `wheelchair` or `companion`, as `docs/adapter.md`,
// "Making a hold", says a service should; an option makes it choose them
// like any seat, as a service that chooses otherwise may.

import { seatCategory, type Chart, type Row, type Seat, type Section, type Table } from '../format/index';

/** A seat, where it stands in the chart, and whether it may be chosen. */
interface Candidate {
  id: string;
  rank: number;
  /** Its place in the order of the chart, counted over every seat in rows and at tables. */
  order: number;
  eligible: boolean;
}

/** The seats chosen so far, and what they add up to in ranks. */
interface Choice {
  ids: string[];
  score: number;
}

/**
 * Chooses `quantity` free seats of one category, the best by their ranks (a
 * lower rank is a better seat), as a demonstration:
 *
 * 1. the run of `quantity` seats side by side in one row whose ranks add up
 *    to the least, where side by side is one after the other in the row's
 *    list of seats, and every seat of the run is free and of the category;
 * 2. when no row has such a run, the `quantity` seats of the lowest ranks
 *    in one section, from the section whose seats so chosen add up to the
 *    least;
 * 3. when no section has that many, `null`.
 *
 * A table is a row of its seats, in the order of its list, and a place of
 * its own like a section. A standing area has no seat and is not looked at.
 * Of two choices whose ranks add up to the same, the one that comes first in
 * the chart is taken: the levels in their order, in a level its sections and
 * then its tables, in a row its seats from the first. The seats are answered
 * in the order of the chart.
 *
 * The category of a seat is the format's `seatCategory`: its own, else its
 * row's, else the default of its section or table. A seat that is in `taken`
 * is not free. By default a seat flagged `wheelchair` or `companion` is left
 * out, as a service should leave it out: such seats are for the buyers who
 * need them, who choose them on the map, and a request for the best seats
 * may come from anyone. With `options.takesFlagged` they are chosen like any
 * seat, as by a service that chooses otherwise, so that a picker's handling
 * of a flagged seat in a hold it did not choose seat by seat can be tested.
 * A seat with a restricted view may always be chosen; a chart prices it by
 * its category.
 *
 * The chart is taken as valid, and neither it nor `taken` is changed.
 *
 * @throws {RangeError} when `quantity` is not a whole number from 1 up.
 */
export function bestAvailable(
  chart: Chart,
  taken: ReadonlySet<string>,
  category: string,
  quantity: number,
  options?: { takesFlagged?: boolean },
): string[] | null {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new RangeError(`bestAvailable takes a quantity that is a whole number from 1 up, not ${String(quantity)}`);
  }
  const takesFlagged = options?.takesFlagged === true;

  const rows: Candidate[][] = [];
  const places: Candidate[][] = [];
  let order = 0;
  const candidate = (seat: Seat, row: Row | undefined, place: Section | Table): Candidate => {
    const flagged = seat.flags.includes('wheelchair') || seat.flags.includes('companion');
    const eligible = !taken.has(seat.id) && seatCategory(seat, row, place) === category && (takesFlagged || !flagged);
    order += 1;
    return { id: seat.id, rank: seat.rank, order, eligible };
  };
  for (const level of chart.levels) {
    for (const section of level.sections ?? []) {
      const inSection: Candidate[] = [];
      for (const row of section.rows) {
        const line = row.seats.map((seat) => candidate(seat, row, section));
        rows.push(line);
        inSection.push(...line);
      }
      places.push(inSection);
    }
    for (const table of level.tables ?? []) {
      const line = table.seats.map((seat) => candidate(seat, undefined, table));
      rows.push(line);
      places.push(line);
    }
  }

  // 1. A run in one row. A choice replaces the one before only when it adds up to less, so a tie keeps the earlier.
  let best: Choice | undefined;
  for (const line of rows) {
    for (let start = 0; start + quantity <= line.length; start += 1) {
      const run = line.slice(start, start + quantity);
      if (!run.every((seat) => seat.eligible)) continue;
      const score = run.reduce((sum, seat) => sum + seat.rank, 0);
      if (best === undefined || score < best.score) best = { ids: run.map((seat) => seat.id), score };
    }
  }
  if (best !== undefined) return best.ids;

  // 2. The seats of the lowest ranks in one section or at one table.
  for (const seats of places) {
    const free = seats.filter((seat) => seat.eligible);
    if (free.length < quantity) continue;
    const chosen = [...free].sort((a, b) => a.rank - b.rank || a.order - b.order).slice(0, quantity);
    const score = chosen.reduce((sum, seat) => sum + seat.rank, 0);
    if (best === undefined || score < best.score) {
      best = { ids: chosen.sort((a, b) => a.order - b.order).map((seat) => seat.id), score };
    }
  }
  return best === undefined ? null : best.ids;
}
