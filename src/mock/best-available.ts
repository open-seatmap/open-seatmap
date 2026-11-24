// The mock's own way of choosing the best free seats of a category: a
// demonstration, so that a picker's "best available" can be shown and
// tested. How it ranks runs and sections is not a rule of the format or of
// the adapter, and a seating service ranks in a way of its own. What it does
// with a seat flagged `wheelchair` or `companion` is a rule of the adapter:
// `docs/adapter.md`, "Accessible seats". It leaves such a seat out unless the
// request asks for wheelchair spaces, or the caller says that flagged seats
// are sold like any seat.

import { seatCategory, type Chart, type Row, type Seat, type Section, type Table } from '../format/index';
import { isCompanion, isWheelchair, type Standing } from '../picker/accessible';

/** A seat, where it stands in the chart, and whether it may be chosen. */
interface Candidate {
  id: string;
  rank: number;
  /** Its place in the order of the chart, counted over every seat in rows and at tables. */
  order: number;
  /** Free and of the category asked, whatever its flags. */
  free: boolean;
  /** Free, of the category, and a seat a request that asks for no wheelchair space may be given. */
  eligible: boolean;
  at: Standing;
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
 * is not free. A seat flagged `wheelchair` or `companion` is left out: such
 * seats are for the buyers who need them, and a request for the best seats
 * may come from anyone. With `options.takesFlagged` they are chosen like any
 * seat, as where the event's rule releases them. A seat with a restricted
 * view may always be chosen; a chart prices it by its category.
 *
 * With `options.accessible` the request asks for wheelchair spaces, `n` of
 * them (`accessible.wheelchair`), and the three steps above do not apply.
 * The answer is in one row or at one table, and there is no step that looks
 * across rows:
 *
 * - every seat of the answer is free and of the category, the spaces too;
 * - `n` of them are chosen as the wheelchair spaces, from the row's free
 *   seats flagged `wheelchair`. A seat with both flags is such a space. Of
 *   them, those flagged `wheelchair` only come before those with both
 *   flags, which can also serve a buyer as the companion seat to another
 *   space; then the lower rank; then the earlier in the row's list of
 *   seats;
 * - the other `quantity - n` are taken from three groups of the row's free
 *   seats, one after the other: first those flagged `companion` and not
 *   `wheelchair`; then those flagged neither; and last, only when the first
 *   two groups have not enough, the seats with both flags that were not
 *   chosen as spaces, because taking one uses up a wheelchair space for a
 *   seat that was not asked for as one. A seat flagged `wheelchair` only is
 *   never one of them. In each group the nearest first: the distance of a
 *   seat is the least difference between its place in the row's list and
 *   the place of a chosen space, and of two at one distance, the earlier in
 *   the list;
 * - a row that has not `n` free spaces, or not enough other seats in the
 *   three groups together, gives no answer;
 * - of the rows and tables that give an answer, the one whose seats' ranks
 *   add up to the least, and of two that add up to the same, the first in
 *   the chart;
 * - `null` when none gives one.
 *
 * An answer never holds a companion seat without a wheelchair space of its
 * row, since at least one space is chosen with it. `accessible` is answered
 * the same with and without `takesFlagged`.
 *
 * The chart is taken as valid, and neither it nor `taken` is changed.
 *
 * @throws {RangeError} when `quantity` is not a whole number from 1 up, or
 * `accessible.wheelchair` is not a whole number from 1 to `quantity`.
 */
export function bestAvailable(
  chart: Chart,
  taken: ReadonlySet<string>,
  category: string,
  quantity: number,
  options?: { takesFlagged?: boolean; accessible?: { wheelchair: number } },
): string[] | null {
  if (!Number.isInteger(quantity) || quantity < 1) {
    throw new RangeError(`bestAvailable takes a quantity that is a whole number from 1 up, not ${String(quantity)}`);
  }
  const takesFlagged = options?.takesFlagged === true;
  const spaces = options?.accessible?.wheelchair;
  if (options?.accessible !== undefined && (typeof spaces !== 'number' || !Number.isInteger(spaces) || spaces < 1 || spaces > quantity)) {
    throw new RangeError(`bestAvailable takes a number of wheelchair spaces that is a whole number from 1 to the quantity, not ${String(spaces)}`);
  }

  const rows: Candidate[][] = [];
  const places: Candidate[][] = [];
  let order = 0;
  const candidate = (seat: Seat, row: Row | undefined, place: Section | Table): Candidate => {
    const free = !taken.has(seat.id) && seatCategory(seat, row, place) === category;
    order += 1;
    return { id: seat.id, rank: seat.rank, order, free, eligible: free && (takesFlagged || !(isWheelchair(seat) || isCompanion(seat))), at: { seat, row, place } };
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

  let best: Choice | undefined;
  if (spaces !== undefined) {
    // Wheelchair spaces were asked for: one row or one table, and the first of those that add up to the least.
    for (const line of rows) {
      const chosen = accessibleIn(line, quantity, spaces);
      if (chosen === undefined) continue;
      const score = chosen.reduce((sum, seat) => sum + seat.rank, 0);
      if (best === undefined || score < best.score) best = { ids: chosen.map((seat) => seat.id), score };
    }
    return best === undefined ? null : best.ids;
  }

  // 1. A run in one row. A choice replaces the one before only when it adds up to less, so a tie keeps the earlier.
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

/**
 * The seats one row or table gives a request for `quantity` seats of which
 * `spaces` are wheelchair spaces, in the order of the row; `undefined` when
 * it cannot. The doc comment of `bestAvailable` says how they are chosen.
 */
function accessibleIn(line: readonly Candidate[], quantity: number, spaces: number): Candidate[] | undefined {
  const free = line.map((seat, place) => ({ seat, place })).filter(({ seat }) => seat.free);
  type Placed = (typeof free)[number];
  const wheelchair = (one: Placed): boolean => isWheelchair(one.seat.at.seat);
  const companion = (one: Placed): boolean => isCompanion(one.seat.at.seat);
  /** A seat with both flags: a wheelchair space that can also serve as the companion seat to another. */
  const both = (one: Placed): boolean => wheelchair(one) && one.seat.at.seat.flags.includes('companion');
  const chosenSpaces = free
    .filter(wheelchair)
    .sort((a, b) => Number(both(a)) - Number(both(b)) || a.seat.rank - b.seat.rank || a.place - b.place)
    .slice(0, spaces);
  if (chosenSpaces.length < spaces) return undefined;
  const distance = (one: Placed): number => Math.min(...chosenSpaces.map((space) => Math.abs(space.place - one.place)));
  const nearest = (a: Placed, b: Placed): number => distance(a) - distance(b) || a.place - b.place;
  const others = [
    ...free.filter(companion).sort(nearest),
    ...free.filter((one) => !wheelchair(one) && !companion(one)).sort(nearest),
    // Last, and only where the row has nothing else: to take one is to use up a wheelchair space.
    ...free.filter((one) => both(one) && !chosenSpaces.includes(one)).sort(nearest),
  ].slice(0, quantity - spaces);
  if (others.length < quantity - spaces) return undefined;
  return [...chosenSpaces, ...others].sort((a, b) => a.place - b.place).map((one) => one.seat);
}

