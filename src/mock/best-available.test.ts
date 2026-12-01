import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseChartBytes, validateChart, type Chart } from '../format/index';
import { flagged } from '../picker/rig.test';
import { bestAvailable } from './index';

const SAMPLES = new URL('../../spec/v1/samples/', import.meta.url);

/** A sample of the format, read from its bytes as a reader reads a chart. */
function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new URL(name, SAMPLES)));
  if (read.chart === null) throw new Error(`${name} is not a valid chart`);
  return read.chart;
}

// theatre-50: S1 "Stalls" (A), rows A, B, C of ten seats, ranks 1, 2, 3; S1-A-1 is a wheelchair seat and S1-A-2
// its companion. S2 "Circle" (B), rows D and E of ten, ranks 4 and 5.
const THEATRE = sample('theatre-50.chart.json');
// hall-50: S1 and S2, both A, each with rows A (rank 1) and B (rank 2) of ten; S1-A-1 wheelchair, S1-A-2 companion.
const HALL = sample('hall-50.chart.json');
// mixed-floor: S1 with row 1 of category P (S1-1-8 is A of its own; S1-1-1 wheelchair, S1-1-2 companion) and row 2 of
// the section's A (S1-2-8 is R of its own, with a restricted view); tables T1 to T3 of B, six seats each at rank 3,
// T1-1 being P of its own; the standing area GA1 of C.
const MIXED = sample('mixed-floor.chart.json');

const NONE: ReadonlySet<string> = new Set();
const range = (prefix: string, from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);

describe('bestAvailable', () => {
  it('quantity 1 is the free seat of the lowest rank, and never a wheelchair or companion seat', () => {
    expect(bestAvailable(THEATRE, NONE, 'A', 1)).toStrictEqual(['S1-A-3']);
    expect(bestAvailable(THEATRE, NONE, 'B', 1)).toStrictEqual(['S2-D-1']);
    expect(bestAvailable(THEATRE, new Set(['S1-A-3']), 'A', 1)).toStrictEqual(['S1-A-4']);
    expect(bestAvailable(THEATRE, new Set(range('S1-A-', 3, 10)), 'A', 1)).toStrictEqual(['S1-B-1']);
  });

  it('the lowest-ranked run of quantity adjacent free seats in one row of the category', () => {
    expect(bestAvailable(THEATRE, NONE, 'A', 2)).toStrictEqual(['S1-A-3', 'S1-A-4']);
    // A taken seat breaks a run: 3 alone is no run of two.
    expect(bestAvailable(THEATRE, new Set(['S1-A-4']), 'A', 2)).toStrictEqual(['S1-A-5', 'S1-A-6']);
    // Row A has free seats, but no two side by side: the run is in row B, and the section is not looked at.
    expect(bestAvailable(THEATRE, new Set(['S1-A-4', 'S1-A-6', 'S1-A-8', 'S1-A-10']), 'A', 2)).toStrictEqual(['S1-B-1', 'S1-B-2']);
    // Row A has eight seats that may be chosen, so a run of nine is in row B.
    expect(bestAvailable(THEATRE, NONE, 'A', 9)).toStrictEqual(range('S1-B-', 1, 9));
  });

  it('of two runs of the same ranks, the first in the chart', () => {
    // S1-A-3 and S1-A-4 against S2-A-1 and S2-A-2, all of rank 1.
    expect(bestAvailable(HALL, NONE, 'A', 2)).toStrictEqual(['S1-A-3', 'S1-A-4']);
    // S2-A is broken; S1-B and S2-B, of rank 2, tie, and S1 comes first.
    expect(bestAvailable(HALL, new Set(['S2-A-5']), 'A', 10)).toStrictEqual(range('S1-B-', 1, 10));
    expect(bestAvailable(HALL, NONE, 'A', 10)).toStrictEqual(range('S2-A-', 1, 10));
  });

  it('more than a row: the lowest-ranked free seats of one section, in the order of the chart', () => {
    expect(bestAvailable(THEATRE, NONE, 'A', 11)).toStrictEqual([...range('S1-A-', 3, 10), 'S1-B-1', 'S1-B-2', 'S1-B-3']);
    // S1's best eleven add up to 14 ranks (row A has two seats that are not chosen), S2's to 12.
    expect(bestAvailable(HALL, NONE, 'A', 11)).toStrictEqual([...range('S2-A-', 1, 10), 'S2-B-1']);
    // With S2-A-1 and S2-A-2 taken, S2's best eleven add up to 14 too, and S1 comes first.
    expect(bestAvailable(HALL, new Set(['S2-A-1', 'S2-A-2']), 'A', 11)).toStrictEqual([...range('S1-A-', 3, 10), 'S1-B-1', 'S1-B-2', 'S1-B-3']);
    // The section skips its taken seats.
    expect(bestAvailable(THEATRE, new Set(['S1-A-5', 'S1-B-1']), 'A', 11)).toStrictEqual(['S1-A-3', 'S1-A-4', ...range('S1-A-', 6, 10), ...range('S1-B-', 2, 5)]);
  });

  it('the seats of a section are answered in the order of the chart, not of their ranks', () => {
    // Row A is the worse row here: its ranks are 3, row B's are 1.
    const seat = (id: string, x: number, rank: number) => ({ id, label: id.slice(-1), x, y: 0, rank, flags: [] });
    const chart: Chart = {
      schemaVersion: 1,
      name: 'Two rows',
      units: 'cm',
      categories: [{ id: 'A', name: 'All', color: '#336699' }],
      levels: [
        {
          id: 'L',
          name: 'Level',
          sections: [
            {
              id: 'S',
              name: 'Section',
              defaultCategory: 'A',
              rows: [
                { id: 'S-A', label: 'A', seats: [seat('S-A-1', 0, 3), seat('S-A-2', 50, 3), seat('S-A-3', 100, 3)] },
                { id: 'S-B', label: 'B', seats: [seat('S-B-1', 0, 1), seat('S-B-2', 50, 1)] },
              ],
            },
          ],
        },
      ],
    };
    expect(validateChart(chart)).toStrictEqual([]);
    expect(bestAvailable(chart, NONE, 'A', 2)).toStrictEqual(['S-B-1', 'S-B-2']);
    expect(bestAvailable(chart, NONE, 'A', 4)).toStrictEqual(['S-A-1', 'S-A-2', 'S-B-1', 'S-B-2']);
  });

  it('more than a section: null', () => {
    // S1 has 30 seats of A, and 28 that may be chosen.
    expect(bestAvailable(THEATRE, NONE, 'A', 28)).toHaveLength(28);
    expect(bestAvailable(THEATRE, NONE, 'A', 29)).toBeNull();
    // Seats of one category in two sections are not put together: S1 and S2 of hall-50 have 18 and 20 of A.
    expect(bestAvailable(HALL, NONE, 'A', 21)).toBeNull();
    expect(bestAvailable(THEATRE, new Set(range('S2-D-', 1, 10)), 'B', 11)).toBeNull();
  });

  it('a category that no seat has: null', () => {
    expect(bestAvailable(THEATRE, NONE, 'Z', 1)).toBeNull();
    // C is the category of the standing area, and an area has no seat.
    expect(bestAvailable(MIXED, NONE, 'C', 1)).toBeNull();
  });

  it("a seat's category is its own, else its row's, else its section's or its table's", () => {
    // Row 1 is P; its first two seats are a wheelchair seat and its companion, and S1-1-8 is A of its own.
    expect(bestAvailable(MIXED, NONE, 'P', 2)).toStrictEqual(['S1-1-3', 'S1-1-4']);
    expect(bestAvailable(MIXED, NONE, 'P', 5)).toStrictEqual(range('S1-1-', 3, 7));
    // Five of P in S1, and T1-1 of P at a table, which is another place.
    expect(bestAvailable(MIXED, NONE, 'P', 6)).toBeNull();
    // S1-1-8 is A alone in its row, so the run of two is in row 2, A by the section.
    expect(bestAvailable(MIXED, NONE, 'A', 2)).toStrictEqual(['S1-2-1', 'S1-2-2']);
    expect(bestAvailable(MIXED, NONE, 'A', 1)).toStrictEqual(['S1-1-8']);
    // A seat with a restricted view may be chosen: only wheelchair and companion seats are left out.
    expect(bestAvailable(MIXED, NONE, 'R', 1)).toStrictEqual(['S1-2-8']);
  });

  it('a table is one row of its seats and one place of its own', () => {
    // T1 has five seats of B (T1-1 is P), T2 six.
    expect(bestAvailable(MIXED, NONE, 'B', 6)).toStrictEqual(range('T2-', 1, 6));
    // T1-2 to T1-6 and T2-1 to T2-5 tie, and T1 comes first.
    expect(bestAvailable(MIXED, NONE, 'B', 5)).toStrictEqual(range('T1-', 2, 6));
    expect(bestAvailable(MIXED, NONE, 'P', 1)).toStrictEqual(['S1-1-3']);
    // No table has seven seats.
    expect(bestAvailable(MIXED, NONE, 'B', 7)).toBeNull();
    expect(bestAvailable(MIXED, new Set(['T2-3']), 'B', 6)).toStrictEqual(range('T3-', 1, 6));
  });

  it('never a seat flagged wheelchair or companion, unless takesFlagged says so; a restricted view is always taken', () => {
    expect(bestAvailable(THEATRE, NONE, 'A', 2)).toStrictEqual(['S1-A-3', 'S1-A-4']);
    expect(bestAvailable(THEATRE, NONE, 'A', 2, { takesFlagged: false })).toStrictEqual(['S1-A-3', 'S1-A-4']);
    expect(bestAvailable(THEATRE, NONE, 'A', 2, { takesFlagged: true })).toStrictEqual(['S1-A-1', 'S1-A-2']);
    expect(bestAvailable(THEATRE, NONE, 'A', 1, { takesFlagged: true })).toStrictEqual(['S1-A-1']);
    expect(bestAvailable(MIXED, NONE, 'P', 7, { takesFlagged: true })).toStrictEqual(range('S1-1-', 1, 7));
    expect(bestAvailable(MIXED, NONE, 'P', 6)).toBeNull();
    // S1 has 30 seats of A, all of which may now be chosen.
    expect(bestAvailable(THEATRE, NONE, 'A', 30, { takesFlagged: true })).toHaveLength(30);
  });

  it('takesFlagged without accessible chooses a wheelchair space and a companion seat like any seat', () => {
    expect(bestAvailable(THEATRE, NONE, 'A', 10, { takesFlagged: true })).toStrictEqual(range('S1-A-', 1, 10));
    // The companion seat alone, where it is the best seat that is free: nothing keeps it for anybody.
    expect(bestAvailable(THEATRE, new Set(['S1-A-1']), 'A', 1, { takesFlagged: true })).toStrictEqual(['S1-A-2']);
  });

  it('quantity is a whole number from 1 up', () => {
    for (const quantity of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => bestAvailable(THEATRE, NONE, 'A', quantity), String(quantity)).toThrow(RangeError);
    }
  });

  it('changes neither the chart nor the taken set', () => {
    const chart = structuredClone(THEATRE);
    const before = JSON.stringify(chart);
    const taken = new Set(['S1-A-3']);
    expect(bestAvailable(chart, taken, 'A', 11)).toHaveLength(11);
    expect(JSON.stringify(chart)).toBe(before);
    expect([...taken]).toStrictEqual(['S1-A-3']);
  });
});

// theatre-50 with a second row of accessible seats: row B has two wheelchair spaces, S1-B-4 and S1-B-6, and the
// companion seat S1-B-5 between them. Row A is as the sample has it.
const TWO = flagged(THEATRE, { 'S1-B-4': ['wheelchair'], 'S1-B-5': ['companion'], 'S1-B-6': ['wheelchair'] });
// theatre-50 with seats that have both flags in row C, and no flagged seat in row A: S1-C-1 and S1-C-2 have both
// flags, S1-C-3 is a wheelchair space only.
const BOTH_FLAGS = flagged(THEATRE, {
  'S1-A-1': [],
  'S1-A-2': [],
  'S1-C-1': ['wheelchair', 'companion'],
  'S1-C-2': ['wheelchair', 'companion'],
  'S1-C-3': ['wheelchair'],
});
// mixed-floor with a wheelchair space and its companion at the table T2, of category B.
const TABLES = flagged(MIXED, { 'T2-3': ['wheelchair'], 'T2-4': ['companion'] });
// hall-50 with a wheelchair space in S2 too: S1-A-1 and S2-A-5 are both of rank 1.
const TIE = flagged(HALL, { 'S2-A-5': ['wheelchair'] });

/** A copy of a chart with the ranks of some of its seats changed. */
function ranked(chart: Chart, ranks: Record<string, number>): Chart {
  const made = structuredClone(chart);
  for (const level of made.levels) {
    for (const seat of [...(level.sections ?? []).flatMap((section) => section.rows.flatMap((row) => row.seats)), ...(level.tables ?? []).flatMap((table) => table.seats)]) {
      seat.rank = ranks[seat.id] ?? seat.rank;
    }
  }
  if (validateChart(made).length > 0) throw new Error('the chart with these ranks is not valid');
  return made;
}

describe('bestAvailable with accessible', () => {
  const one = { accessible: { wheelchair: 1 } };
  const two = { accessible: { wheelchair: 2 } };

  it('one wheelchair space: the space; with a second seat its companion; with a third the nearest other seat of the row', () => {
    expect(bestAvailable(THEATRE, NONE, 'A', 1, one)).toStrictEqual(['S1-A-1']);
    expect(bestAvailable(THEATRE, NONE, 'A', 2, one)).toStrictEqual(['S1-A-1', 'S1-A-2']);
    expect(bestAvailable(THEATRE, NONE, 'A', 3, one)).toStrictEqual(['S1-A-1', 'S1-A-2', 'S1-A-3']);
    expect(bestAvailable(THEATRE, NONE, 'A', 10, one)).toStrictEqual(range('S1-A-', 1, 10));
  });

  it('when the companion seat is taken, the nearest other seat of the row stands in for it; a taken seat is passed over', () => {
    expect(bestAvailable(THEATRE, new Set(['S1-A-2']), 'A', 2, one)).toStrictEqual(['S1-A-1', 'S1-A-3']);
    expect(bestAvailable(THEATRE, new Set(['S1-A-2', 'S1-A-3']), 'A', 3, one)).toStrictEqual(['S1-A-1', 'S1-A-4', 'S1-A-5']);
  });

  it('one row or one table, and nothing across rows: null when the row cannot give it all', () => {
    // Row A has ten seats, and the section thirty: the rest is not taken from the rows behind.
    expect(bestAvailable(THEATRE, NONE, 'A', 11, one)).toBeNull();
    expect(bestAvailable(THEATRE, new Set(['S1-A-10']), 'A', 10, one)).toBeNull();
    // The only wheelchair space is taken: no other row has one.
    expect(bestAvailable(THEATRE, new Set(['S1-A-1']), 'A', 1, one)).toBeNull();
    // S2 is of category B and has no wheelchair space.
    expect(bestAvailable(THEATRE, NONE, 'B', 1, one)).toBeNull();
  });

  it('two wheelchair spaces: only a row that has two free, and null on a chart where no row has', () => {
    expect(bestAvailable(THEATRE, NONE, 'A', 2, two)).toBeNull();
    expect(bestAvailable(TWO, NONE, 'A', 2, two)).toStrictEqual(['S1-B-4', 'S1-B-6']);
    expect(bestAvailable(TWO, NONE, 'A', 3, two)).toStrictEqual(['S1-B-4', 'S1-B-5', 'S1-B-6']);
    expect(bestAvailable(TWO, new Set(['S1-B-6']), 'A', 2, two)).toBeNull();
  });

  it('of two seats at the same distance from a chosen space, the one earlier in the row', () => {
    // S1-B-3 is one place before S1-B-4, and S1-B-7 one place after S1-B-6.
    expect(bestAvailable(TWO, NONE, 'A', 4, two)).toStrictEqual(['S1-B-3', 'S1-B-4', 'S1-B-5', 'S1-B-6']);
    expect(bestAvailable(TWO, NONE, 'A', 5, two)).toStrictEqual(['S1-B-3', 'S1-B-4', 'S1-B-5', 'S1-B-6', 'S1-B-7']);
  });

  it('the distance is to a space that was chosen, and a space that was not chosen is not taken as another seat', () => {
    const rowB = new Set(['S1-A-1']);
    // One space of row B: S1-B-4, the earlier of two of one rank. Then its companion, S1-B-3 beside it, and S1-B-2:
    // S1-B-7 is beside S1-B-6, which was not chosen, and three places from S1-B-4.
    expect(bestAvailable(TWO, rowB, 'A', 1, one)).toStrictEqual(['S1-B-4']);
    expect(bestAvailable(TWO, rowB, 'A', 2, one)).toStrictEqual(['S1-B-4', 'S1-B-5']);
    expect(bestAvailable(TWO, rowB, 'A', 4, one)).toStrictEqual(['S1-B-2', 'S1-B-3', 'S1-B-4', 'S1-B-5']);
    // With the seats around it taken, S1-B-6 would be the nearest seat. It is a wheelchair space, and only one was
    // asked for: S1-B-1 and S1-B-7 are both three places away, and the earlier is taken.
    expect(bestAvailable(TWO, new Set(['S1-A-1', 'S1-B-2', 'S1-B-3', 'S1-B-5']), 'A', 2, one)).toStrictEqual(['S1-B-1', 'S1-B-4']);
    // Nine seats of row B with one space: every seat but the other space.
    expect(bestAvailable(TWO, rowB, 'A', 9, one)).toStrictEqual([...range('S1-B-', 1, 5), ...range('S1-B-', 7, 10)]);
    expect(bestAvailable(TWO, rowB, 'A', 10, one)).toBeNull();
  });

  it('a companion seat comes before a nearer seat that is none', () => {
    // S1-B-7 is beside the chosen S1-B-6; the companion S1-B-5 is beside it too, and comes first whatever the distance.
    expect(bestAvailable(TWO, new Set(['S1-A-1', 'S1-B-4']), 'A', 2, one)).toStrictEqual(['S1-B-5', 'S1-B-6']);
    const far = flagged(THEATRE, { 'S1-A-2': [], 'S1-A-9': ['companion'] });
    expect(bestAvailable(far, NONE, 'A', 2, one)).toStrictEqual(['S1-A-1', 'S1-A-9']);
    expect(bestAvailable(far, NONE, 'A', 3, one)).toStrictEqual(['S1-A-1', 'S1-A-2', 'S1-A-9']);
  });

  it('which spaces of a row with more than were asked for: the lower rank first, then the earlier in the row', () => {
    const rowB = new Set(['S1-A-1']);
    expect(bestAvailable(TWO, rowB, 'A', 1, one)).toStrictEqual(['S1-B-4']);
    const better = ranked(TWO, { 'S1-B-6': 1 });
    expect(bestAvailable(better, rowB, 'A', 1, one)).toStrictEqual(['S1-B-6']);
    expect(bestAvailable(better, rowB, 'A', 3, one)).toStrictEqual(['S1-B-5', 'S1-B-6', 'S1-B-7']);
  });

  it('a seat with both flags is a wheelchair space for the spaces asked for, chosen after one that is a space only, and alone like any', () => {
    // S1-C-3 is a space only: it is the one, though S1-C-1 and S1-C-2 come before it in the row.
    expect(bestAvailable(BOTH_FLAGS, NONE, 'A', 1, one)).toStrictEqual(['S1-C-3']);
    expect(bestAvailable(BOTH_FLAGS, NONE, 'A', 2, two)).toStrictEqual(['S1-C-1', 'S1-C-3']);
    expect(bestAvailable(BOTH_FLAGS, NONE, 'A', 3, { accessible: { wheelchair: 3 } })).toStrictEqual(['S1-C-1', 'S1-C-2', 'S1-C-3']);
    // With S1-C-3 taken, the spaces left have both flags. One of them is a space like any: it is given alone.
    const taken = new Set(['S1-C-3']);
    expect(bestAvailable(BOTH_FLAGS, taken, 'A', 1, one)).toStrictEqual(['S1-C-1']);
    expect(bestAvailable(BOTH_FLAGS, taken, 'A', 2, two)).toStrictEqual(['S1-C-1', 'S1-C-2']);
    for (const takesFlagged of [false, true]) {
      expect(bestAvailable(BOTH_FLAGS, taken, 'A', 1, { ...one, takesFlagged })).toStrictEqual(['S1-C-1']);
      expect(bestAvailable(BOTH_FLAGS, taken, 'A', 2, { ...one, takesFlagged })).toStrictEqual(['S1-C-1', 'S1-C-4']);
    }
    // Nine seats of the row with S1-C-1 as the space: the seven with no flag, and S1-C-2 last. No seat twice.
    expect(bestAvailable(BOTH_FLAGS, taken, 'A', 9, one)).toStrictEqual(['S1-C-1', 'S1-C-2', ...range('S1-C-', 4, 10)]);
    expect(bestAvailable(BOTH_FLAGS, taken, 'A', 10, one)).toBeNull();
  });

  it('a seat with both flags that was not chosen as a space is the last to be taken for the rest: after the companion seats and after every other seat', () => {
    // The other seat of a request for one space is S1-C-4, one place from S1-C-3 as S1-C-2 is, and neither S1-C-2 nor
    // S1-C-1: to take one of those would use up a wheelchair space for someone who asked for none.
    expect(bestAvailable(BOTH_FLAGS, NONE, 'A', 2, one)).toStrictEqual(['S1-C-3', 'S1-C-4']);
    // Row C has seven seats with no flag. With the space, eight seats are had without a seat that has both flags.
    expect(bestAvailable(BOTH_FLAGS, NONE, 'A', 8, one)).toStrictEqual(range('S1-C-', 3, 10));
    // A ninth is not to be had otherwise: the nearer of the two, S1-C-2. A tenth: the other.
    expect(bestAvailable(BOTH_FLAGS, NONE, 'A', 9, one)).toStrictEqual(range('S1-C-', 2, 10));
    expect(bestAvailable(BOTH_FLAGS, NONE, 'A', 10, one)).toStrictEqual(range('S1-C-', 1, 10));
    // It is not taken as a companion seat: the seat flagged companion only comes first, though it is no nearer.
    const mixed = flagged(THEATRE, { 'S1-A-1': [], 'S1-A-2': [], 'S1-C-1': ['wheelchair', 'companion'], 'S1-C-3': ['wheelchair'], 'S1-C-5': ['companion'] });
    expect(bestAvailable(mixed, NONE, 'A', 2, one)).toStrictEqual(['S1-C-3', 'S1-C-5']);
    expect(bestAvailable(mixed, NONE, 'A', 3, one)).toStrictEqual(['S1-C-2', 'S1-C-3', 'S1-C-5']);
    // A seat that is a wheelchair space only is never taken for the rest, however few seats the row has left.
    expect(bestAvailable(TWO, new Set(['S1-A-1']), 'A', 10, one)).toBeNull();
  });

  it('without accessible, a seat with both flags is left out like any flagged seat', () => {
    const row = new Set([...range('S1-A-', 1, 10), ...range('S1-B-', 1, 10), ...range('S1-C-', 4, 10)]);
    expect(bestAvailable(BOTH_FLAGS, row, 'A', 1)).toBeNull();
    expect(bestAvailable(BOTH_FLAGS, row, 'A', 1, { takesFlagged: true })).toStrictEqual(['S1-C-1']);
  });

  it('of the rows that can, the one whose seats add up to the least, and of two that add up to the same the first in the chart', () => {
    // Row A, of rank 1, against row B, of rank 2.
    expect(bestAvailable(TWO, NONE, 'A', 1, one)).toStrictEqual(['S1-A-1']);
    expect(bestAvailable(TWO, NONE, 'A', 2, one)).toStrictEqual(['S1-A-1', 'S1-A-2']);
    // Row A made worse than row B: the later row is taken, because it adds up to less.
    const worse = ranked(TWO, Object.fromEntries(range('S1-A-', 1, 10).map((id) => [id, 5])));
    expect(bestAvailable(worse, NONE, 'A', 2, one)).toStrictEqual(['S1-B-4', 'S1-B-5']);
    // S1-A-1 and S2-A-5, both of rank 1: S1 comes first. With S1-A-1 taken, S2.
    expect(bestAvailable(TIE, NONE, 'A', 1, one)).toStrictEqual(['S1-A-1']);
    expect(bestAvailable(TIE, NONE, 'A', 2, one)).toStrictEqual(['S1-A-1', 'S1-A-2']);
    expect(bestAvailable(TIE, new Set(['S1-A-1']), 'A', 2, one)).toStrictEqual(['S2-A-4', 'S2-A-5']);
  });

  it('at a table, which is a row of its seats', () => {
    expect(bestAvailable(TABLES, NONE, 'B', 1, one)).toStrictEqual(['T2-3']);
    expect(bestAvailable(TABLES, NONE, 'B', 2, one)).toStrictEqual(['T2-3', 'T2-4']);
    expect(bestAvailable(TABLES, NONE, 'B', 3, one)).toStrictEqual(['T2-2', 'T2-3', 'T2-4']);
    expect(bestAvailable(TABLES, NONE, 'B', 6, one)).toStrictEqual(range('T2-', 1, 6));
    expect(bestAvailable(TABLES, NONE, 'B', 7, one)).toBeNull();
    expect(bestAvailable(TABLES, new Set(['T2-3']), 'B', 1, one)).toBeNull();
  });

  it('every seat of the answer is of the category asked, the wheelchair space too', () => {
    // Row 1 of mixed-floor is of P, but for S1-1-8, which is A of its own.
    expect(bestAvailable(MIXED, NONE, 'P', 7, one)).toStrictEqual(range('S1-1-', 1, 7));
    expect(bestAvailable(MIXED, NONE, 'P', 8, one)).toBeNull();
    expect(bestAvailable(MIXED, NONE, 'A', 1, one)).toBeNull();
    expect(bestAvailable(TABLES, NONE, 'P', 1, one)).toStrictEqual(['S1-1-1']);
  });

  it('is honoured whether flagged seats are sold like any seat or not', () => {
    for (const takesFlagged of [false, true]) {
      expect(bestAvailable(THEATRE, NONE, 'A', 2, { ...one, takesFlagged })).toStrictEqual(['S1-A-1', 'S1-A-2']);
      expect(bestAvailable(TWO, NONE, 'A', 3, { ...two, takesFlagged })).toStrictEqual(['S1-B-4', 'S1-B-5', 'S1-B-6']);
      expect(bestAvailable(THEATRE, NONE, 'A', 11, { ...one, takesFlagged })).toBeNull();
    }
  });

  it('the number of wheelchair spaces is a whole number from 1 to the quantity', () => {
    for (const wheelchair of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, 3]) {
      expect(() => bestAvailable(THEATRE, NONE, 'A', 2, { accessible: { wheelchair } }), String(wheelchair)).toThrow(RangeError);
    }
    expect(() => bestAvailable(THEATRE, NONE, 'A', 2, { accessible: { wheelchair: '1' as unknown as number } })).toThrow(RangeError);
    expect(bestAvailable(TWO, NONE, 'A', 2, { accessible: { wheelchair: 2 } })).toHaveLength(2);
  });

  it('changes neither the chart nor the taken set', () => {
    const chart = structuredClone(TWO);
    const before = JSON.stringify(chart);
    const taken = new Set(['S1-A-1']);
    expect(bestAvailable(chart, taken, 'A', 4, one)).toHaveLength(4);
    expect(JSON.stringify(chart)).toBe(before);
    expect([...taken]).toStrictEqual(['S1-A-1']);
  });
});
