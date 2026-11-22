import { describe, expect, it } from 'vitest';
import { CEILINGS, validateChart, type Chart, type Point, type Table } from '../format/index';
import { generateTable, type TableSpec } from './index';

const BASE: TableSpec = {
  id: 'T1',
  name: 'Table 1',
  defaultCategory: 'A',
  centre: [500, 400],
  chairs: 8,
  radius: 120,
  seatLabels: { kind: 'number', start: 1, step: 1 },
  rank: 3,
};
const spec = (more: Partial<TableSpec> = {}): TableSpec => ({ ...BASE, ...more });
const at = (table: Table): Point[] => table.seats.map((seat): Point => [seat.x, seat.y]);
const distance = (a: Point, b: Point): number => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);

const chartOf = (tables: Table[]): Chart => ({
  schemaVersion: 1,
  name: 'Tables',
  units: 'cm',
  categories: [{ id: 'A', name: 'Seated', color: '#1F6FEB' }],
  levels: [{ id: 'L', name: 'Level', tables }],
});

describe('generateTable', () => {
  it('puts 8 chairs around the centre, each one radius from it', () => {
    const table = generateTable(spec());
    expect(table.seats).toHaveLength(8);
    for (const seat of table.seats) expect(Math.abs(distance([seat.x, seat.y], [500, 400]) - 120)).toBeLessThanOrEqual(1);
    expect(table.seats.map((seat) => seat.id)).toEqual(['T1-1', 'T1-2', 'T1-3', 'T1-4', 'T1-5', 'T1-6', 'T1-7', 'T1-8']);
    expect(table.seats.map((seat) => seat.label)).toEqual(['1', '2', '3', '4', '5', '6', '7', '8']);
  });

  it('starts at the top and goes clockwise, as a screen draws it with y growing downward', () => {
    expect(at(generateTable(spec()))).toEqual([
      [500, 280], [585, 315], [620, 400], [585, 485],
      [500, 520], [415, 485], [380, 400], [415, 315],
    ]);
  });

  it('is a table of the format, and nothing more', () => {
    const table = generateTable(spec({ chairs: 2 }));
    expect(table).toStrictEqual({
      id: 'T1',
      name: 'Table 1',
      defaultCategory: 'A',
      seats: [
        { id: 'T1-1', label: '1', x: 500, y: 280, rank: 3, flags: [] },
        { id: 'T1-2', label: '2', x: 500, y: 520, rank: 3, flags: [] },
      ],
    });
    expect(table.seats[0]?.flags).not.toBe(table.seats[1]?.flags);
  });

  it('puts a table of 1 chair at the top', () => {
    expect(at(generateTable(spec({ chairs: 1 })))).toEqual([[500, 280]]);
  });

  it('refuses a table of 0 chairs, and one of more chairs than a table of the format holds', () => {
    expect(() => generateTable(spec({ chairs: 0 }))).toThrow(RangeError);
    expect(() => generateTable(spec({ chairs: CEILINGS.seatsPerTable + 1 }))).toThrow(RangeError);
    expect(generateTable(spec({ chairs: CEILINGS.seatsPerTable, radius: 2000 })).seats).toHaveLength(CEILINGS.seatsPerTable);
    for (const chairs of [-1, 2.5, Number.NaN]) expect(() => generateTable(spec({ chairs })), String(chairs)).toThrow(RangeError);
  });

  it('rounds to whole units, and writes no negative zero', () => {
    const table = generateTable(spec({ centre: [0, 0], chairs: 4, radius: 100 }));
    expect(at(table)).toEqual([[0, -100], [100, 0], [0, 100], [-100, 0]]);
    for (const value of at(table).flat()) expect(Object.is(value, -0)).toBe(false);
    for (const value of at(generateTable(spec({ chairs: 7, centre: [0.5, 10.25], radius: 33.3 }))).flat()) expect(Number.isInteger(value)).toBe(true);
  });

  it('refuses a radius, a centre or a rank the format cannot hold', () => {
    for (const radius of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) expect(() => generateTable(spec({ radius })), String(radius)).toThrow(RangeError);
    expect(() => generateTable(spec({ centre: [Number.NaN, 0] }))).toThrow(/centre/);
    expect(() => generateTable(spec({ centre: [CEILINGS.coordinateAbs, 0] }))).toThrow(RangeError);
    for (const rank of [0, 1.5, CEILINGS.rank + 1]) expect(() => generateTable(spec({ rank })), String(rank)).toThrow(RangeError);
  });

  it('refuses an id, a name or a category that the format would refuse', () => {
    for (const id of ['', 'T 1', '-T', 'x'.repeat(63)]) expect(() => generateTable(spec({ id })), JSON.stringify(id)).toThrow(RangeError);
    expect(generateTable(spec({ id: 'x'.repeat(62) })).seats[7]?.id).toHaveLength(64);
    expect(() => generateTable(spec({ id: 5 as unknown as string }))).toThrow(RangeError);
    for (const name of ['', ' Table', 'Table ', 'Table\u0000', 'x'.repeat(101)]) {
      expect(() => generateTable(spec({ name })), JSON.stringify(name)).toThrow(RangeError);
    }
    expect(() => generateTable(spec({ defaultCategory: 'a b' }))).toThrow(RangeError);
  });

  it('refuses a count of chairs far above the ceiling at once, and a spec that is not an object', () => {
    for (const chairs of [CEILINGS.seatsPerTable + 1, 1_000_000_000, Number.MAX_SAFE_INTEGER]) {
      expect(() => generateTable(spec({ chairs })), String(chairs)).toThrow(/the number of chairs/);
    }
    expect(() => generateTable(null as unknown as TableSpec)).toThrow(TypeError);
    expect(() => generateTable(null as unknown as TableSpec)).toThrow(/the spec of the table is an object/);
  });

  it('at 0 decimals, the default, refuses chairs that would share a point; at 2 it places them to the centimetre', () => {
    // A table in metres: 8 chairs 0.3 from the centre.
    const small = spec({ centre: [5, 4], chairs: 8, radius: 0.3 });
    expect(() => generateTable(small)).toThrow(RangeError);
    expect(() => generateTable(small)).toThrow('the seats "T1-1" and "T1-2" would both be at (5, 4) with coordinates rounded to 0 decimal places');
    const made = generateTable({ ...small, decimals: 2 });
    expect(new Set(at(made).map((point) => point.join(' '))).size).toBe(8);
    expect(at(made)[0]).toEqual([5, 3.7]);
    for (const seat of made.seats) expect(Math.abs(distance([seat.x, seat.y], [5, 4]) - 0.3)).toBeLessThanOrEqual((Math.SQRT2 / 2) * 0.01 + 1e-9);
    for (const value of at(made).flat()) expect(String(value)).toMatch(/^-?\d+(?:\.\d{1,2})?$/);
    expect(validateChart({ ...chartOf([made]), units: 'm' })).toEqual([]);
    expect(generateTable({ ...spec(), decimals: 0 })).toStrictEqual(generateTable(spec()));
  });

  it('stays inside the range of the format at a precision too', () => {
    const limit = CEILINGS.coordinateAbs;
    // Four chairs 0.5 from the centre at 2 decimals: the second, to the right, lands on the largest coordinate, then half a unit past it.
    const table = (x: number) => spec({ centre: [x, 0], chairs: 4, radius: 0.5, decimals: 2 });
    expect(at(generateTable(table(limit - 0.5)))[1]).toEqual([limit, 0]);
    expect(() => generateTable(table(limit))).toThrow(/farther from zero/);
  });

  it('refuses decimals that are not a whole number from 0 to 3', () => {
    for (const decimals of [-1, 4, 1.5, Number.NaN]) {
      expect(() => generateTable(spec({ decimals })), String(decimals)).toThrow(/decimals/);
    }
  });

  it('makes a valid chart', () => {
    const tables = [generateTable(spec()), generateTable(spec({ id: 'T2', name: 'Table 2', centre: [900, 400], chairs: 1 }))];
    expect(validateChart(chartOf(tables))).toEqual([]);
  });
});
