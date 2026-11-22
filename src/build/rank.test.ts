import { describe, expect, it } from 'vitest';
import { CEILINGS, validateChart, type Chart, type Seat } from '../format/index';
import { rankByDistance } from './index';

const seat = (id: string, x: number, y: number, more: Partial<Seat> = {}): Seat => ({ id, label: id, x, y, rank: 9, flags: [], ...more });

/** A chart with a seat at each distance from [0, 0] that a band has an edge near, and one of every kind of object. */
const CHART: Chart = {
  schemaVersion: 1,
  name: 'Bands',
  units: 'cm',
  categories: [{ id: 'A', name: 'Seated', color: '#1F6FEB', ext: { note: 'kept' } }],
  ext: { maker: 'test' },
  levels: [
    {
      id: 'L',
      name: 'Level',
      sections: [
        {
          id: 'S',
          name: 'Section',
          defaultCategory: 'A',
          ext: { side: 'left' },
          rows: [
            { id: 'R1', label: '1', seats: [seat('a', 0, 0), seat('b', 299, 400), seat('c', 300, 400, { flags: ['wheelchair'] })] },
            { id: 'R2', label: '2', category: 'A', seats: [seat('d', 600, 800, { ext: { n: 1 } }), seat('e', -600, -800, { category: 'A' })] },
          ],
        },
      ],
      tables: [{ id: 'T', name: 'Table', defaultCategory: 'A', seats: [seat('t1', -300, -400), seat('t2', 0, 1499)] }],
      areas: [{ id: 'G', name: 'Standing', capacity: 10, defaultCategory: 'A', shape: [[0, 0], [10, 0], [10, 10]] }],
      shapes: [{ kind: 'stage', label: 'Stage', points: [[-5, -5], [5, -5], [5, 5]] }],
    },
  ],
};

/** A copy of a JSON value. */
const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

/** Every seat of a chart, in rows and at tables, in order. */
const seatsOf = (chart: Chart): Seat[] =>
  chart.levels.flatMap((level) => [...(level.sections ?? []).flatMap((section) => section.rows.flatMap((row) => row.seats)), ...(level.tables ?? []).flatMap((table) => table.seats)]);

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/** Every object and list a value holds, itself included. */
function objectsOf(value: unknown, found = new Set<object>()): Set<object> {
  if (value !== null && typeof value === 'object') {
    found.add(value);
    for (const item of Object.values(value)) objectsOf(item, found);
  }
  return found;
}

describe('rankByDistance', () => {
  it('gives rank 1 to the nearest band, one more for each band farther, and changes nothing else', () => {
    const ranked = rankByDistance(CHART, [0, 0], 500);
    // a: 0; b: 499.4; c: 500; d and e: 1000; t1: 500; t2: 1499.
    expect(seatsOf(ranked).map((each) => [each.id, each.rank])).toEqual([
      ['a', 1], ['b', 1], ['c', 2], ['d', 3], ['e', 3], ['t1', 2], ['t2', 3],
    ]);
    const expected = copy(CHART);
    for (const [index, each] of seatsOf(expected).entries()) each.rank = seatsOf(ranked)[index]?.rank ?? 0;
    expect(ranked).toStrictEqual(expected);
  });

  it('puts a seat exactly on the edge of a band in the farther band', () => {
    const ranks = (focus: [number, number], band: number) => seatsOf(rankByDistance(CHART, focus, band)).map((each) => each.rank);
    // c is 500 from the focus: the edge between the first band and the second.
    expect(ranks([0, 0], 500)[2]).toBe(2);
    expect(ranks([0, 0], 500.5)[2]).toBe(1);
    // A band of a fraction: 1000 is 2,000 bands of 0.5.
    expect(ranks([0, 0], 0.5)[3]).toBe(2001);
    // From c itself, c is in the first band.
    expect(ranks([300, 400], 500)[2]).toBe(1);
  });

  it('measures from the focus', () => {
    const ranked = seatsOf(rankByDistance(CHART, [600, 800], 100));
    expect(ranked.find((each) => each.id === 'd')?.rank).toBe(1);
    expect(ranked.find((each) => each.id === 'e')?.rank).toBe(21);
  });

  it('refuses a band width that is not a finite number above 0', () => {
    for (const band of [0, -0, -1, -500, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => rankByDistance(CHART, [0, 0], band), String(band)).toThrow(RangeError);
      expect(() => rankByDistance(CHART, [0, 0], band), String(band)).toThrow(/width of a band/);
    }
  });

  it('refuses a focus that is not two finite numbers', () => {
    expect(() => rankByDistance(CHART, [Number.NaN, 0], 500)).toThrow(RangeError);
    expect(() => rankByDistance(CHART, [Number.NaN, 0], 500)).toThrow(/focus/);
    expect(() => rankByDistance(CHART, [0, Number.POSITIVE_INFINITY], 500)).toThrow(/focus/);
    expect(() => rankByDistance(CHART, [0] as unknown as [number, number], 500)).toThrow(/focus/);
  });

  it('refuses a chart without a list of levels, and a seat whose x or y is not a number', () => {
    expect(() => rankByDistance(null as unknown as Chart, [0, 0], 500)).toThrow(TypeError);
    expect(() => rankByDistance(null as unknown as Chart, [0, 0], 500)).toThrow(/a list of levels/);
    expect(() => rankByDistance({ ...CHART, levels: undefined } as unknown as Chart, [0, 0], 500)).toThrow(/a list of levels/);
    const text = copy(CHART);
    (seatsOf(text)[1] as unknown as { x: unknown }).x = '299';
    expect(() => rankByDistance(text, [0, 0], 500)).toThrow(RangeError);
    expect(() => rankByDistance(text, [0, 0], 500)).toThrow(/"b"/);
  });

  it('refuses a rank above the ceiling of the format', () => {
    const far = copy(CHART);
    const first = seatsOf(far)[0] as Seat;
    // 9,999,990 from the focus is band 999,999 of width 10 counted from 0: rank 1,000,000, the ceiling itself.
    first.x = CEILINGS.coordinateAbs - 10;
    expect(seatsOf(rankByDistance(far, [0, 0], 10))[0]?.rank).toBe(CEILINGS.rank);
    first.x = CEILINGS.coordinateAbs;
    expect(() => rankByDistance(far, [0, 0], 10)).toThrow(RangeError);
    expect(() => rankByDistance(far, [-CEILINGS.coordinateAbs, 0], 10)).toThrow(RangeError);
  });

  it('returns a new chart, leaves the one it is given as it was, and shares no object with it', () => {
    const before = copy(CHART);
    const frozen = deepFreeze(copy(CHART));
    const ranked = rankByDistance(frozen, [0, 0], 500);
    expect(frozen).toStrictEqual(before);
    const given = objectsOf(frozen);
    for (const made of objectsOf(ranked)) expect(given.has(made)).toBe(false);
    // What it returns can be changed by whoever has it.
    expect(Object.isFrozen(ranked)).toBe(false);
    expect(Object.isFrozen(seatsOf(ranked)[0])).toBe(false);
  });

  it('leaves areas and shapes as they are', () => {
    const ranked = rankByDistance(CHART, [0, 0], 500);
    expect(ranked.levels[0]?.areas).toStrictEqual(CHART.levels[0]?.areas);
    expect(ranked.levels[0]?.shapes).toStrictEqual(CHART.levels[0]?.shapes);
  });

  it('keeps a valid chart valid', () => {
    expect(validateChart(CHART)).toEqual([]);
    expect(validateChart(rankByDistance(CHART, [0, 0], 500))).toEqual([]);
  });
});
