import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { isDeepStrictEqual } from 'node:util';
import { describe, expect, it, vi } from 'vitest';
import { rankByDistance } from '../build/index';
import { CEILINGS, documentBytes, seatCategory, splitChart, validateChart, type Point, type Seat, type Section } from '../format/index';
import { arenaText, generateArena } from './arena';
import pin from './arena.pin.json';

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

// Made once: every test below reads this one chart, and none changes it.
const arena = generateArena();
const text = arenaText(arena);
const level = arena.levels[0];
const sections: Section[] = level?.sections ?? [];
const seats: Seat[] = sections.flatMap((section) => section.rows.flatMap((row) => row.seats));
const lower = sections.slice(0, 40);
const upper = sections.slice(40);
const names = (from: number, count: number): string[] => Array.from({ length: count }, (_, index) => String(from + index));

/** The middle of the box around a list of points. */
function middleOf(points: Point[]): Point {
  const xs = points.map((point) => point[0]);
  const ys = points.map((point) => point[1]);
  return [(Math.min(...xs) + Math.max(...xs)) / 2, (Math.min(...ys) + Math.max(...ys)) / 2];
}

describe('the sample arena', () => {
  it('is a valid chart', () => {
    expect(validateChart(arena)).toEqual([]);
  });

  it('has exactly 30,000 seats in 100 sections and 1,500 rows, 15 rows of 20 seats to a section', () => {
    expect(seats).toHaveLength(30000);
    expect(sections).toHaveLength(100);
    expect(sections.flatMap((section) => section.rows)).toHaveLength(1500);
    for (const section of sections) {
      expect(section.rows, section.name).toHaveLength(15);
      for (const row of section.rows) expect(row.seats, row.id).toHaveLength(20);
    }
    // 30,000 is the ceiling of the format itself.
    expect(seats.length).toBe(CEILINGS.seats);
  });

  it('is one level in centimetres, with the categories LOWER, UPPER and FLOOR', () => {
    expect(arena.units).toBe('cm');
    expect(arena.levels).toHaveLength(1);
    expect(arena.categories.map((category) => category.id)).toEqual(['LOWER', 'UPPER', 'FLOOR']);
  });

  it('names 40 lower sections 101 to 140 and 60 upper sections 201 to 260, each priced by its tier', () => {
    expect(lower.map((section) => section.name)).toEqual(names(101, 40));
    expect(upper.map((section) => section.name)).toEqual(names(201, 60));
    for (const section of lower) expect(section.defaultCategory).toBe('LOWER');
    for (const section of upper) expect(section.defaultCategory).toBe('UPPER');
    for (const section of sections) {
      for (const row of section.rows) {
        expect('category' in row).toBe(false);
        for (const seat of row.seats) {
          expect('category' in seat).toBe(false);
          expect(seatCategory(seat, row, section)).toBe(section.defaultCategory);
        }
      }
    }
  });

  it('labels rows A to Q without I and O, and seats 1 to 20', () => {
    for (const section of sections) {
      expect(section.rows.map((row) => row.label).join(' ')).toBe('A B C D E F G H J K L M N P Q');
      for (const row of section.rows) expect(row.seats.map((seat) => seat.label)).toEqual(names(1, 20));
    }
  });

  it('has 80 wheelchair seats, seats 1 and 2 of the last row of each lower section, with seats 3 and 4 beside them as companion seats', () => {
    expect(seats.filter((seat) => seat.flags.includes('wheelchair'))).toHaveLength(80);
    expect(seats.filter((seat) => seat.flags.includes('companion'))).toHaveLength(80);
    for (const section of lower) {
      const last = section.rows[section.rows.length - 1];
      expect(last?.seats.slice(0, 4).map((seat) => [seat.label, seat.flags])).toEqual([
        ['1', ['wheelchair']],
        ['2', ['wheelchair']],
        ['3', ['companion']],
        ['4', ['companion']],
      ]);
    }
    const flagged = new Set(lower.flatMap((section) => section.rows[section.rows.length - 1]?.seats.slice(0, 4) ?? []));
    for (const seat of seats) if (!flagged.has(seat)) expect(seat.flags, seat.id).toEqual([]);
  });

  it('has one standing area, the Floor, of 2,000 places, and one stage', () => {
    expect(level?.areas?.map((area) => [area.name, area.capacity, area.defaultCategory])).toEqual([['Floor', 2000, 'FLOOR']]);
    expect(level?.shapes?.map((shape) => shape.kind)).toEqual(['stage']);
  });

  it('ranks every seat by its distance from the centre of the stage, one rank to a band of 100 cm', () => {
    const stage = level?.shapes?.[0]?.points ?? [];
    expect(isDeepStrictEqual(rankByDistance(arena, middleOf(stage), 100), arena)).toBe(true);
    // The ranks spread: a seat nearer the stage has a better rank than one far from it.
    const ranks = new Set(seats.map((seat) => seat.rank));
    expect(ranks.size).toBeGreaterThan(30);
    // No seat is within 63 m of the stage, so no seat has a rank below 64; the documentation of generateArena says so.
    expect([Math.min(...ranks), Math.max(...ranks)]).toEqual([64, 128]);
  });

  it('curves every row round the stage: the middle of a row stands off the line from its first seat to its last, away from the stage', () => {
    const stage = middleOf(level?.shapes?.[0]?.points ?? []);
    for (const row of sections.flatMap((section) => section.rows)) {
      const [first, middle, last] = [row.seats[0], row.seats[10], row.seats[19]] as [Seat, Seat, Seat];
      // How far the middle seat is from the line through the ends, on the side away from the stage when positive.
      const [dx, dy] = [last.x - first.x, last.y - first.y];
      const across = (point: Point): number => (dx * (point[1] - first.y) - dy * (point[0] - first.x)) / Math.sqrt(dx * dx + dy * dy);
      const side = Math.sign(across(stage));
      expect(-side * across([middle.x, middle.y]), row.id).toBeGreaterThan(5);
    }
  });

  it('keeps the seats of a section apart, and an aisle between sections', () => {
    const CELL = 100;
    const grid = new Map<string, { seat: Seat; section: string }[]>();
    const key = (x: number, y: number): string => `${x},${y}`;
    for (const section of sections) {
      for (const seat of section.rows.flatMap((row) => row.seats)) {
        const cell = key(Math.floor(seat.x / CELL), Math.floor(seat.y / CELL));
        grid.set(cell, [...(grid.get(cell) ?? []), { seat, section: section.id }]);
      }
    }
    let inSection = Number.POSITIVE_INFINITY;
    let across = Number.POSITIVE_INFINITY;
    for (const entries of grid.values()) {
      for (const a of entries) {
        const [cx, cy] = [Math.floor(a.seat.x / CELL), Math.floor(a.seat.y / CELL)];
        for (let dx = -1; dx <= 1; dx += 1) {
          for (let dy = -1; dy <= 1; dy += 1) {
            for (const b of grid.get(key(cx + dx, cy + dy)) ?? []) {
              if (a === b) continue;
              const d = Math.sqrt((a.seat.x - b.seat.x) ** 2 + (a.seat.y - b.seat.y) ** 2);
              if (a.section === b.section) inSection = Math.min(inSection, d);
              else across = Math.min(across, d);
            }
          }
        }
      }
    }
    // Two neighbours in a row are 50 apart, less what rounding takes.
    expect(inSection).toBeGreaterThanOrEqual(48);
    expect(across).toBeGreaterThanOrEqual(CELL);
  });

  it('goes round the stage clockwise, as a screen draws it, in the order of the section numbers', () => {
    const stage = middleOf(level?.shapes?.[0]?.points ?? []);
    for (const tier of [lower, upper]) {
      const turns = tier.map((section) => {
        const middle = middleOf(section.rows.flatMap((row) => row.seats.map((seat): Point => [seat.x, seat.y])));
        return Math.atan2(middle[1] - stage[1], middle[0] - stage[0]);
      });
      // Each step from a section to the next is a small turn the same way, and they add up to one whole turn.
      let total = 0;
      for (let index = 0; index < turns.length; index += 1) {
        let step = (turns[(index + 1) % turns.length] as number) - (turns[index] as number);
        if (step < -Math.PI) step += 2 * Math.PI;
        if (step > Math.PI) step -= 2 * Math.PI;
        expect(step).toBeGreaterThan(0);
        total += step;
      }
      expect(total).toBeCloseTo(2 * Math.PI, 6);
    }
  });

  it('has whole coordinates from 0 up inside the range of the format, and no seat on the floor or the stage', () => {
    for (const seat of seats) {
      expect(Number.isInteger(seat.x) && Number.isInteger(seat.y)).toBe(true);
      expect(seat.x >= 0 && seat.y >= 0 && seat.x <= CEILINGS.coordinateAbs && seat.y <= CEILINGS.coordinateAbs).toBe(true);
    }
    const floor = level?.areas?.[0]?.shape ?? [];
    const stage = level?.shapes?.[0]?.points ?? [];
    const box = (points: Point[]) => [Math.min(...points.map((p) => p[0])), Math.min(...points.map((p) => p[1])), Math.max(...points.map((p) => p[0])), Math.max(...points.map((p) => p[1]))];
    const [minX, minY, maxX, maxY] = box(floor) as [number, number, number, number];
    for (const point of stage) expect(point[0] > minX && point[0] < maxX && point[1] > minY && point[1] < maxY).toBe(true);
    const onTheFloor = seats.filter((seat) => seat.x >= minX - 500 && seat.x <= maxX + 500 && seat.y >= minY - 500 && seat.y <= maxY + 500);
    expect(onTheFloor).toEqual([]);
  });
});

describe('the text of the sample', () => {
  it('is the chart as JSON with an indent of two spaces, and one line end', () => {
    expect(text).toBe(`${JSON.stringify(arena, null, 2)}\n`);
  });

  it('has the SHA-256 and the length pinned in arena.pin.json', () => {
    expect(sha256(text)).toBe(pin.sha256);
    expect(Buffer.byteLength(text, 'utf8')).toBe(pin.bytes);
    expect(pin.bytes).toBeLessThanOrEqual(CEILINGS.chartBytes);
  });

  it('is the same every time, and is made without a clock or randomness', () => {
    const refuse = (): never => {
      throw new Error('the sample read a clock or a random number');
    };
    const spies = [vi.spyOn(Math, 'random').mockImplementation(refuse), vi.spyOn(Date, 'now').mockImplementation(refuse), vi.spyOn(performance, 'now').mockImplementation(refuse)];
    try {
      const again = generateArena();
      expect(isDeepStrictEqual(again, arena)).toBe(true);
      expect(arenaText(again)).toBe(text);
    } finally {
      for (const spy of spies) spy.mockRestore();
    }
  });

  it('comes from code that names no clock, no randomness and no locale', () => {
    const files = ['../build/numbering.ts', '../build/rows.ts', '../build/table.ts', '../build/rank.ts', '../build/checks.ts', '../build/index.ts', './arena.ts'];
    for (const file of files) {
      const source = readFileSync(new URL(file, import.meta.url), 'utf8');
      expect(source.match(/\bMath\.random\b|\bDate\.|\bnew Date\b|\bperformance\.|\btoLocale\w*|\bIntl\.|\bgetRandomValues\b|\brandomUUID\b|\bprocess\./g), file).toBeNull();
    }
  });
});

describe('the split of the sample', () => {
  it('has 100 section documents and an index under 400,000 bytes', () => {
    const { index, sections: documents } = splitChart(arena);
    expect(documents).toHaveLength(100);
    expect(documentBytes(index).length).toBeLessThan(400000);
  });
});
