import { describe, expect, it } from 'vitest';
import schema from '../../spec/v1/chart.schema.json';
import { CEILINGS, validateChart, type Chart, type Point, type Row } from '../format/index';
import { ID_PATTERN } from './checks';
import { generateRows, originFor, type RowsSpec } from './index';

const BASE: RowsSpec = {
  idPrefix: 'P',
  origin: [0, 0],
  rows: 2,
  seatsPerRow: 3,
  seatPitch: 50,
  rowPitch: 90,
  angle: 0,
  curvature: 0,
  rowLabels: { kind: 'letter', start: 'A' },
  seatLabels: { kind: 'number', start: 1, step: 1 },
  rank: 1,
};
const spec = (more: Partial<RowsSpec> = {}): RowsSpec => ({ ...BASE, ...more });
const at = (rows: Row[]): Point[] => rows.flatMap((row) => row.seats.map((seat): Point => [seat.x, seat.y]));
const distance = (a: Point, b: Point): number => Math.sqrt((a[0] - b[0]) ** 2 + (a[1] - b[1]) ** 2);

/** The rows as the one section of a chart. */
const chartOf = (rows: Row[]): Chart => ({
  schemaVersion: 1,
  name: 'Rows',
  units: 'cm',
  categories: [{ id: 'A', name: 'Seated', color: '#1F6FEB' }],
  levels: [{ id: 'L', name: 'Level', sections: [{ id: 'S', name: 'Section', defaultCategory: 'A', rows }] }],
});

/**
 * Where the documentation of `generateRows` puts the centre of curved rows:
 * before the turn, (R sin h, -R cos h) from the origin, where
 * h = (seatsPerRow - 1) asin(seatPitch / 2R); then turned with the rows.
 */
function centreOf(rows: RowsSpec): Point {
  const R = rows.curvature;
  const h = (rows.seatsPerRow - 1) * Math.asin(rows.seatPitch / (2 * R));
  const [x, y] = [R * Math.sin(h), -R * Math.cos(h)];
  const turn = (rows.angle * Math.PI) / 180;
  return [rows.origin[0] + x * Math.cos(turn) - y * Math.sin(turn), rows.origin[1] + x * Math.sin(turn) + y * Math.cos(turn)];
}

describe('straight rows', () => {
  it('lay the first row from the origin along x and each next row one pitch along y', () => {
    const seat = (id: string, label: string, x: number, y: number) => ({ id, label, x, y, rank: 1, flags: [] });
    expect(generateRows(spec())).toStrictEqual([
      { id: 'P-R1', label: 'A', seats: [seat('P-R1-1', '1', 0, 0), seat('P-R1-2', '2', 50, 0), seat('P-R1-3', '3', 100, 0)] },
      { id: 'P-R2', label: 'B', seats: [seat('P-R2-1', '1', 0, 90), seat('P-R2-2', '2', 50, 90), seat('P-R2-3', '3', 100, 90)] },
    ]);
  });

  it('take their labels from the two rules and their rank from the spec', () => {
    const rows = generateRows(spec({ rowLabels: { kind: 'number', start: 10, step: -2 }, seatLabels: { kind: 'letter', start: 'H', skip: ['I'] }, rank: 7 }));
    expect(rows.map((row) => row.label)).toEqual(['10', '8']);
    expect(rows[0]?.seats.map((seat) => seat.label)).toEqual(['H', 'J', 'K']);
    expect(rows.flatMap((row) => row.seats.map((seat) => seat.rank))).toEqual([7, 7, 7, 7, 7, 7]);
  });

  it('start from the origin, wherever it is', () => {
    expect(at(generateRows(spec({ origin: [1000, -400] })))).toEqual([
      [1000, -400], [1050, -400], [1100, -400],
      [1000, -310], [1050, -310], [1100, -310],
    ]);
  });

  it('give every seat a list of flags of its own, and no row or seat a category', () => {
    const rows = generateRows(spec());
    const flags = rows.flatMap((row) => row.seats.map((seat) => seat.flags));
    expect(new Set(flags).size).toBe(6);
    for (const row of rows) {
      expect(Object.keys(row)).toEqual(['id', 'label', 'seats']);
      for (const seat of row.seats) expect(Object.keys(seat)).toEqual(['id', 'label', 'x', 'y', 'rank', 'flags']);
    }
  });
});

describe('the turn', () => {
  it('turns the rows clockwise about the origin, as a screen draws it with y growing downward', () => {
    expect(at(generateRows(spec({ angle: 90 })))).toEqual([
      [0, 0], [0, 50], [0, 100],
      [-90, 0], [-90, 50], [-90, 100],
    ]);
    expect(at(generateRows(spec({ angle: 180 })))).toEqual([
      [0, 0], [-50, 0], [-100, 0],
      [0, -90], [-50, -90], [-100, -90],
    ]);
    expect(at(generateRows(spec({ angle: -90 })))).toEqual([
      [0, 0], [0, -50], [0, -100],
      [90, 0], [90, -50], [90, -100],
    ]);
  });

  it('turns a quarter exactly, so a seat on the edge of rounding stays on it', () => {
    // Before the turn the 21st seat is 1000 along x. A quarter turn by cosine and sine would move it by a hair across the half.
    for (const angle of [90, 270, -90, 630]) {
      const xs = generateRows(spec({ rows: 1, seatsPerRow: 21, origin: [0.5, 0.5], angle }))[0]?.seats.map((seat) => seat.x);
      expect(xs, `angle ${angle}`).toEqual(Array.from({ length: 21 }, () => 1));
    }
  });

  it('gives the same rows for angles a whole turn apart', () => {
    expect(generateRows(spec({ angle: 360 }))).toStrictEqual(generateRows(spec({ angle: 0 })));
    expect(generateRows(spec({ angle: 450 }))).toStrictEqual(generateRows(spec({ angle: 90 })));
    expect(generateRows(spec({ angle: -270 }))).toStrictEqual(generateRows(spec({ angle: 90 })));
    const curved = spec({ rows: 4, seatsPerRow: 9, curvature: 700, angle: 33 });
    expect(generateRows({ ...curved, angle: 33 + 720 })).toStrictEqual(generateRows(curved));
  });
});

describe('coordinates', () => {
  it('are rounded to whole units, a half up', () => {
    expect(at(generateRows(spec({ rows: 1, seatsPerRow: 4, seatPitch: 33.3 })))).toEqual([[0, 0], [33, 0], [67, 0], [100, 0]]);
    expect(at(generateRows(spec({ rows: 1, seatsPerRow: 2, seatPitch: 2.5, origin: [0.5, -1.5] })))).toEqual([[1, -1], [3, -1]]);
    expect(at(generateRows(spec({ rows: 1, seatsPerRow: 2, seatPitch: 2.5, origin: [0.25, -0.5] })))).toEqual([[0, 0], [3, 0]]);
  });

  it('are whole numbers, never a negative zero, at every angle', () => {
    for (let angle = 0; angle < 360; angle += 15) {
      for (const curvature of [0, 400]) {
        for (const value of at(generateRows(spec({ rows: 3, seatsPerRow: 5, angle, curvature }))).flat()) {
          expect(Number.isInteger(value)).toBe(true);
          expect(Object.is(value, -0), `angle ${angle}`).toBe(false);
        }
      }
    }
  });

  it('stay inside the range of the format, and rows that would leave it are refused', () => {
    const limit = CEILINGS.coordinateAbs;
    const edge = generateRows(spec({ rows: 1, seatsPerRow: 3, origin: [limit - 100, -limit] }));
    expect(at(edge)).toEqual([[limit - 100, -limit], [limit - 50, -limit], [limit, -limit]]);
    expect(() => generateRows(spec({ rows: 1, seatsPerRow: 4, origin: [limit - 100, 0] }))).toThrow(RangeError);
    expect(() => generateRows(spec({ rows: 1, seatsPerRow: 3, origin: [-limit + 50, 0], angle: 180 }))).toThrow(RangeError);
    expect(() => generateRows(spec({ rows: 2, origin: [0, limit - 50] }))).toThrow(RangeError);
  });

  it('stay inside the range of the format at a precision too, measured in units and not in hundredths', () => {
    const limit = CEILINGS.coordinateAbs;
    // At 2 decimals, seats 0.25 apart: the last of three lands on the largest coordinate, then half a unit past it.
    const row = (from: number) => spec({ rows: 1, seatsPerRow: 3, seatPitch: 0.25, origin: [from, -limit], decimals: 2 });
    expect(at(generateRows(row(limit - 0.5)))).toEqual([[limit - 0.5, -limit], [limit - 0.25, -limit], [limit, -limit]]);
    expect(() => generateRows(row(limit))).toThrow(RangeError);
    expect(() => generateRows(row(limit))).toThrow(/farther from zero/);
    expect(() => generateRows({ ...row(limit - 0.5), origin: [limit - 0.5, -limit - 0.5] })).toThrow(/farther from zero/);
  });
});

/**
 * How far rounding can move what a test measures. Rounding moves a seat by at
 * most half a unit on each axis, so by at most sqrt(2) / 2: a distance from a
 * fixed point changes by at most that, and a distance between two seats by at
 * most twice that, sqrt(2), when the two are on a diagonal.
 */
const MOVED = Math.SQRT2 / 2 + 1e-9;

/** For each row, the distances from every seat to the centre less the row's radius, and between neighbours less the pitch. */
function misfits(rows: RowsSpec): { radius: number[]; pitch: number[] } {
  const centre = centreOf(rows);
  const radius: number[] = [];
  const pitch: number[] = [];
  generateRows(rows).forEach((row, index) => {
    row.seats.forEach((seat, seatIndex) => {
      radius.push(Math.abs(distance([seat.x, seat.y], centre) - (rows.curvature + index * rows.rowPitch)));
      const next = row.seats[seatIndex + 1];
      if (next !== undefined) pitch.push(Math.abs(distance([seat.x, seat.y], [next.x, next.y]) - rows.seatPitch));
    });
  });
  return { radius, pitch };
}

describe('curved rows', () => {
  it('keep neighbours one seat pitch apart and every seat of a row at one distance from one centre, within 1 unit', () => {
    const { radius, pitch } = misfits(spec({ rows: 3, seatsPerRow: 9, seatPitch: 50, rowPitch: 90, curvature: 600 }));
    expect(Math.max(...radius)).toBeLessThanOrEqual(1);
    expect(Math.max(...pitch)).toBeLessThanOrEqual(1);
  });

  it('at any angle and origin, are off by no more than rounding moves them', () => {
    for (const rows of [
      spec({ rows: 15, seatsPerRow: 20, seatPitch: 50, rowPitch: 85, curvature: 5000, angle: 37, origin: [12345, 6789] }),
      spec({ rows: 4, seatsPerRow: 12, seatPitch: 55, rowPitch: 100, curvature: 900, angle: 250, origin: [-3000, 4000] }),
      spec({ rows: 6, seatsPerRow: 30, seatPitch: 50, rowPitch: 80, curvature: 2500, angle: 45, origin: [0.4, 0.6] }),
    ]) {
      const { radius, pitch } = misfits(rows);
      expect(Math.max(...radius)).toBeLessThanOrEqual(MOVED);
      expect(Math.max(...pitch)).toBeLessThanOrEqual(2 * MOVED);
    }
  });

  it('are symmetric about the line through the centre and the middle of the first row', () => {
    const made = generateRows(spec({ rows: 3, seatsPerRow: 9, curvature: 600 }));
    for (const row of made) {
      row.seats.forEach((seat, index) => {
        const mirror = row.seats[row.seats.length - 1 - index];
        expect(Math.abs(seat.y - (mirror?.y ?? Number.NaN))).toBeLessThanOrEqual(1);
      });
    }
    // The ends of a row bend toward the front, the side of the centre: before the turn, toward -y.
    const first = made[0]?.seats ?? [];
    expect(first[0]?.y).toBe(0);
    expect(first[4]?.y).toBeGreaterThan(0);
  });

  it('bend a row past a half circle when the curvature is smaller than half the row, while its seats go round at most once', () => {
    // Ten seats 50 apart make a row 450 wide; a radius of 120 is less than half of that.
    const rows = spec({ rows: 2, seatsPerRow: 10, seatPitch: 50, curvature: 120 });
    const made = generateRows(rows);
    const centre = centreOf(rows);
    const { radius, pitch } = misfits(rows);
    expect(Math.max(...radius)).toBeLessThanOrEqual(MOVED);
    expect(Math.max(...pitch)).toBeLessThanOrEqual(2 * MOVED);
    // No two seats of a row closer than the pitch, though the row is a horseshoe.
    for (const row of made) {
      for (const a of row.seats) for (const b of row.seats) if (a !== b) expect(distance([a.x, a.y], [b.x, b.y])).toBeGreaterThanOrEqual(50 - 2 * MOVED);
    }
    // Past a half circle: the ends of the first row are on the front side of the centre, the middle on the other.
    const first = made[0]?.seats ?? [];
    expect(first[0]?.y).toBe(0);
    expect(first[9]?.y).toBe(0);
    expect(centre[1]).toBeGreaterThan(0);
    expect(first[5]?.y ?? 0).toBeGreaterThan(centre[1]);
  });

  it('close a ring exactly when the seats go round once, and refuse one seat more', () => {
    // Six seats 100 apart on a circle of radius 100 are the corners of a hexagon.
    const ring = generateRows(spec({ rows: 1, seatsPerRow: 6, seatPitch: 100, curvature: 100 }));
    const seats = ring[0]?.seats ?? [];
    const [first, last] = [seats[0], seats[5]];
    expect(Math.abs(distance([first?.x ?? 0, first?.y ?? 0], [last?.x ?? 0, last?.y ?? 0]) - 100)).toBeLessThanOrEqual(2 * MOVED);
    expect(() => generateRows(spec({ rows: 1, seatsPerRow: 7, seatPitch: 100, curvature: 100 }))).toThrow(RangeError);
    expect(() => generateRows(spec({ rows: 1, seatsPerRow: 7, seatPitch: 100, curvature: 100 }))).toThrow(/once/);
  });

  it('refuse a curvature so small that neighbours cannot be one pitch apart on the circle', () => {
    expect(() => generateRows(spec({ seatPitch: 50, curvature: 24 }))).toThrow(RangeError);
    expect(() => generateRows(spec({ seatPitch: 50, curvature: 24 }))).toThrow(/do not fit/);
    expect(() => generateRows(spec({ rows: 1, seatsPerRow: 10, seatPitch: 50, curvature: 50 }))).toThrow(RangeError);
  });

  it('put a row of one seat at the origin, and the next rows behind it', () => {
    expect(at(generateRows(spec({ rows: 3, seatsPerRow: 1, curvature: 300 })))).toEqual([[0, 0], [0, 90], [0, 180]]);
  });
});

describe('originFor', () => {
  it('is the origin that puts the middle of the first row at a point', () => {
    for (const rows of [
      spec({ rows: 3, seatsPerRow: 9, curvature: 600, angle: 20 }),
      spec({ rows: 3, seatsPerRow: 9, curvature: 0, angle: 200 }),
      spec({ rows: 15, seatsPerRow: 21, curvature: 4321, angle: -75 }),
    ]) {
      const origin = originFor(rows, [5000, 3000]);
      const made = generateRows({ ...rows, origin });
      const middle = made[0]?.seats[Math.floor(rows.seatsPerRow / 2)];
      expect(distance([middle?.x ?? 0, middle?.y ?? 0], [5000, 3000])).toBeLessThanOrEqual(1);
    }
  });

  it('refuses a shape generateRows refuses, and a middle that is not two finite numbers', () => {
    expect(() => originFor(spec({ seatPitch: 0 }), [0, 0])).toThrow(RangeError);
    expect(() => originFor(spec({ curvature: 10, seatsPerRow: 10 }), [0, 0])).toThrow(RangeError);
    expect(() => originFor(spec(), [Number.NaN, 0])).toThrow(/middle/);
  });
});

describe('ids', () => {
  it('are unique across the section, and each is an id of the format', () => {
    for (const rows of [spec({ rows: 12, seatsPerRow: 12 }), spec({ rows: 15, seatsPerRow: 20, curvature: 3000 })]) {
      const made = generateRows(rows);
      const ids = made.flatMap((row) => [row.id, ...row.seats.map((seat) => seat.id)]);
      expect(new Set(ids).size).toBe(rows.rows * (rows.seatsPerRow + 1));
      for (const id of ids) expect(id).toMatch(ID_PATTERN);
    }
    // The row and seat numbers cannot run together: P-R1-11 and P-R11-1 are two ids.
    const ids = generateRows(spec({ rows: 12, seatsPerRow: 12 })).flatMap((row) => row.seats.map((seat) => seat.id));
    expect(ids).toContain('P-R1-11');
    expect(ids).toContain('P-R11-1');
  });

  it('use the pattern of the schema', () => {
    expect(ID_PATTERN.source).toBe(schema.$defs.id.pattern);
  });

  it('refuse a prefix that does not make an id of the format', () => {
    for (const idPrefix of ['', '-P', '.P', 'P Q', 'P\n', 'É', 'P/1', 'x'.repeat(60)]) {
      expect(() => generateRows(spec({ idPrefix })), JSON.stringify(idPrefix)).toThrow(RangeError);
    }
    // The longest id, x...x-R2-3, is then 64 characters: an id may be that long.
    expect(generateRows(spec({ idPrefix: 'x'.repeat(59) }))[1]?.seats[2]?.id).toHaveLength(64);
    // A number would make ids that look right, but an id is a string.
    expect(() => generateRows(spec({ idPrefix: 5 as unknown as string }))).toThrow(RangeError);
    expect(() => generateRows(spec({ idPrefix: '' }))).toThrow('the prefix "" makes the id "-R2-3", which is not an id of the format');
  });
});

describe('what is refused', () => {
  it('no row, or rows of no seat: a section has a row and a row has a seat', () => {
    expect(() => generateRows(spec({ rows: 0 }))).toThrow(RangeError);
    expect(() => generateRows(spec({ seatsPerRow: 0 }))).toThrow(RangeError);
  });

  it('counts that are not whole numbers from 1 up', () => {
    for (const count of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => generateRows(spec({ rows: count })), `rows ${count}`).toThrow(RangeError);
      expect(() => generateRows(spec({ seatsPerRow: count })), `seats ${count}`).toThrow(RangeError);
    }
  });

  it('a count far above its ceiling, at once and by its own name, before anything is made', () => {
    for (const count of [CEILINGS.rowsPerSection + 1, 1_000_000_000, 2 ** 53, Number.MAX_SAFE_INTEGER]) {
      expect(() => generateRows(spec({ rows: count })), `rows ${count}`).toThrow(/the number of rows/);
      expect(() => generateRows(spec({ seatsPerRow: count })), `seats ${count}`).toThrow(/the number of seats in a row/);
      expect(() => originFor(spec({ seatsPerRow: count }), [0, 0]), `seats ${count}`).toThrow(/the number of seats in a row/);
    }
  });

  it('a spec that is not an object', () => {
    expect(() => generateRows(null as unknown as RowsSpec)).toThrow(TypeError);
    expect(() => generateRows(null as unknown as RowsSpec)).toThrow(/the spec of the rows is an object/);
    expect(() => originFor(undefined as unknown as RowsSpec, [0, 0])).toThrow(/the spec of the rows is an object/);
  });

  it('a curvature so large that a row pitch would be lost in it: such a row is straight', () => {
    const largest = 1000 * CEILINGS.coordinateAbs;
    expect(validateChart(chartOf(generateRows(spec({ curvature: largest }))))).toEqual([]);
    expect(() => generateRows(spec({ curvature: largest * 2 }))).toThrow(RangeError);
    expect(() => generateRows(spec({ curvature: largest * 2 }))).toThrow(/use 0/);
    expect(() => generateRows(spec({ curvature: 1e19 }))).toThrow(/use 0/);
  });

  it('more rows, or more seats, than a section of the format holds', () => {
    expect(() => generateRows(spec({ rows: CEILINGS.rowsPerSection + 1, seatsPerRow: 1 }))).toThrow(RangeError);
    expect(() => generateRows(spec({ rows: 1, seatsPerRow: CEILINGS.seatsPerRow + 1 }))).toThrow(RangeError);
    expect(() => generateRows(spec({ rows: 11, seatsPerRow: CEILINGS.seatsPerRow, seatPitch: 1 }))).toThrow(RangeError);
    expect(generateRows(spec({ rows: 10, seatsPerRow: CEILINGS.seatsPerRow, seatPitch: 1 }))).toHaveLength(10);
  });

  it('pitches that are not finite numbers above 0', () => {
    for (const pitch of [0, -50, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => generateRows(spec({ seatPitch: pitch })), `seat pitch ${pitch}`).toThrow(RangeError);
      expect(() => generateRows(spec({ rowPitch: pitch })), `row pitch ${pitch}`).toThrow(RangeError);
    }
  });

  it('an origin, an angle or a curvature that is not a finite number, and a curvature below 0', () => {
    // Each is refused for what it is, and not later for the coordinate it would make.
    expect(() => generateRows(spec({ origin: [Number.NaN, 0] }))).toThrow(/origin/);
    expect(() => generateRows(spec({ origin: [0, Number.POSITIVE_INFINITY] }))).toThrow(/origin/);
    expect(() => generateRows(spec({ angle: Number.NaN }))).toThrow(/angle/);
    expect(() => generateRows(spec({ angle: Number.NEGATIVE_INFINITY }))).toThrow(/angle/);
    for (const curvature of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => generateRows(spec({ curvature })), String(curvature)).toThrow(RangeError);
      expect(() => generateRows(spec({ curvature })), String(curvature)).toThrow(/finite number above 0/);
    }
  });

  it('a rank that is not a whole number from 1 to the ceiling', () => {
    for (const rank of [0, -1, 1.5, Number.NaN, CEILINGS.rank + 1]) {
      expect(() => generateRows(spec({ rank })), String(rank)).toThrow(RangeError);
    }
    expect(generateRows(spec({ rank: CEILINGS.rank }))[0]?.seats[0]?.rank).toBe(CEILINGS.rank);
  });

  it('a label rule that cannot label every row', () => {
    expect(() => generateRows(spec({ rowLabels: { kind: 'number', start: 1, step: -1 } }))).toThrow(RangeError);
    expect(() => generateRows(spec({ seatLabels: { kind: 'number', start: 2, step: -1 } }))).toThrow(RangeError);
  });
});

describe('decimals', () => {
  /** A section in metres: seats 0.5 apart and rows 0.85 apart. */
  const METRES = spec({ rows: 3, seatsPerRow: 10, seatPitch: 0.5, rowPitch: 0.85 });
  const distinct = (rows: Row[]): number => new Set(at(rows).map((point) => point.join(' '))).size;

  it('at 0, the default, refuse seats that would share a point, naming the first two and the precision', () => {
    expect(() => generateRows(METRES)).toThrow(RangeError);
    expect(() => generateRows(METRES)).toThrow('the seats "P-R1-2" and "P-R1-3" would both be at (1, 0) with coordinates rounded to 0 decimal places');
    expect(() => generateRows({ ...METRES, decimals: 0 })).toThrow(/0 decimal places/);
    expect(() => generateRows({ ...METRES, decimals: 1, seatPitch: 0.05 })).toThrow(/1 decimal place/);
  });

  it('at 2, put 30 seats on 30 points, neighbours 0.5 apart less what rounding moves them', () => {
    const made = generateRows({ ...METRES, decimals: 2 });
    expect(distinct(made)).toBe(30);
    expect(made[0]?.seats.map((seat) => seat.x)).toEqual([0, 0.5, 1, 1.5, 2, 2.5, 3, 3.5, 4, 4.5]);
    expect(made.map((row) => row.seats[0]?.y)).toEqual([0, 0.85, 1.7]);
    for (const row of made) {
      row.seats.forEach((seat, index) => {
        const next = row.seats[index + 1];
        if (next !== undefined) expect(Math.abs(distance([seat.x, seat.y], [next.x, next.y]) - 0.5)).toBeLessThanOrEqual(2 * MOVED * 0.01);
      });
    }
  });

  it('round a turned, curved section in metres to the centimetre: a valid chart, one seat to a point, the ids as in centimetres', () => {
    const metres = spec({ rows: 4, seatsPerRow: 12, seatPitch: 0.55, rowPitch: 0.9, curvature: 9, angle: 33, origin: [3.21, 4.56], decimals: 2 });
    const made = generateRows(metres);
    expect(validateChart({ ...chartOf(made), units: 'm' })).toEqual([]);
    expect(distinct(made)).toBe(48);
    const centimetres = generateRows({ ...metres, seatPitch: 55, rowPitch: 90, curvature: 900, origin: [321, 456], decimals: 0 });
    expect(made.flatMap((row) => [row.id, ...row.seats.map((seat) => seat.id)])).toEqual(centimetres.flatMap((row) => [row.id, ...row.seats.map((seat) => seat.id)]));
    const { radius, pitch } = misfits(metres);
    expect(Math.max(...radius)).toBeLessThanOrEqual(MOVED * 0.01);
    expect(Math.max(...pitch)).toBeLessThanOrEqual(2 * MOVED * 0.01);
  });

  it('write every coordinate with at most that many decimal places', () => {
    for (const decimals of [0, 1, 2, 3]) {
      // The same section at each precision, scaled so that its seats keep their room.
      const scale = 10 ** -decimals;
      const made = generateRows(spec({ rows: 6, seatsPerRow: 17, seatPitch: 70.71 * scale, rowPitch: 91.33 * scale, curvature: 770 * scale, angle: 17, origin: [123.456, -78.91011], decimals }));
      const form = decimals === 0 ? /^-?\d+$/ : new RegExp(`^-?\\d+(?:\\.\\d{1,${decimals}})?$`);
      for (const value of at(made).flat()) {
        expect(String(value), `${decimals}: ${value}`).toMatch(form);
        expect(Object.is(value, -0)).toBe(false);
      }
    }
  });

  it('give the same rows every time, and for angles a whole turn apart', () => {
    const metres = spec({ rows: 4, seatsPerRow: 12, seatPitch: 0.55, rowPitch: 0.9, curvature: 9, angle: 33, decimals: 3 });
    expect(generateRows(metres)).toStrictEqual(generateRows(metres));
    expect(generateRows({ ...metres, angle: 393 })).toStrictEqual(generateRows(metres));
  });

  it('round a half up at every precision, as at 0', () => {
    expect(at(generateRows(spec({ rows: 1, seatsPerRow: 2, seatPitch: 0.25, origin: [0.125, -0.375], decimals: 2 })))).toEqual([[0.13, -0.37], [0.38, -0.37]]);
  });

  it('leave rows in centimetres as they were when absent or 0', () => {
    const rows = spec({ rows: 15, seatsPerRow: 20, curvature: 3000, angle: 37, origin: [5000, 5000] });
    expect(generateRows({ ...rows, decimals: 0 })).toStrictEqual(generateRows(rows));
  });

  it('refuse decimals that are not a whole number from 0 to 3', () => {
    for (const decimals of [-1, 4, 1.5, Number.NaN, Number.POSITIVE_INFINITY, '2' as unknown as number, null as unknown as number]) {
      expect(() => generateRows(spec({ decimals })), String(decimals)).toThrow(RangeError);
      expect(() => generateRows(spec({ decimals })), String(decimals)).toThrow(/decimals/);
    }
  });
});

describe('a chart of generated rows', () => {
  it('is valid', () => {
    for (const rows of [
      spec(),
      spec({ rows: 15, seatsPerRow: 20, curvature: 3000, angle: 37, origin: [5000, 5000], rowLabels: { kind: 'letter', start: 'A', skip: ['I', 'O'] } }),
      spec({ rows: 10, seatsPerRow: 10, seatPitch: 50, curvature: 200 }),
    ]) {
      expect(validateChart(chartOf(generateRows(rows)))).toEqual([]);
    }
  });
});
