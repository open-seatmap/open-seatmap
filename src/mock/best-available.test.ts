import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseChartBytes, validateChart, type Chart } from '../format/index';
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
