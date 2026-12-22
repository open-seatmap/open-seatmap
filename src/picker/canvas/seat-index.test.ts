// The rule of the seat index, held by counting: a draw reads only what meets
// the viewport, and `seatAt` only what meets its reach. Two counts. The
// index's one question, `querySeats`, is wrapped for this file, so that every
// box it is asked about is kept with the seats it handed back for it. And the
// x of every seat of the arena is read through a counter, so that a seat read
// without the index, by a loop over a block, is counted too.

import { describe, expect, it, vi } from 'vitest';
import type { SeatBlock } from './seat-index';

interface Asked {
  block: SeatBlock;
  box: [number, number, number, number];
  read: number;
}
const asked: Asked[] = [];

vi.mock('./seat-index', async (original) => {
  const real = await original<typeof import('./seat-index')>();
  return {
    ...real,
    querySeats: (block: SeatBlock, x0: number, y0: number, x1: number, y1: number, visit: (index: number) => void): void => {
      const entry: Asked = { block, box: [x0, y0, x1, y1], read: 0 };
      asked.push(entry);
      real.querySeats(block, x0, y0, x1, y1, (index) => {
        entry.read += 1;
        visit(index);
      });
    },
  };
});

const { around, arena, drawn, fitPhone, hit, knownTaken, levelOf, onScreen } = await import('./canvas-rig.test');
const { fit, viewRect } = await import('./viewport');
const { detailOf } = await import('./lod');
const { seatAt } = await import('./seat-index');

/** The seats of a block that lie in a box grown by `by` on every side. */
const withinOf = (block: SeatBlock, [x0, y0, x1, y1]: [number, number, number, number], by: number): number => {
  let count = 0;
  for (let at = 0; at < block.count; at += 1) {
    const x = block.x[at] as number;
    const y = block.y[at] as number;
    if (x >= x0 - by && x <= x1 + by && y >= y0 - by && y <= y1 + by) count += 1;
  }
  return count;
};

/** The seats of a block that lie in a box grown by one cell of its grid: all that a question about the box may read. */
const withinACell = (block: SeatBlock, [x0, y0, x1, y1]: [number, number, number, number]): number => {
  const cell = block.grid.cell;
  let count = 0;
  for (let at = 0; at < block.count; at += 1) {
    const x = block.x[at] as number;
    const y = block.y[at] as number;
    if (x >= x0 - cell && x <= x1 + cell && y >= y0 - cell && y <= y1 + cell) count += 1;
  }
  return count;
};

/** The seats of the arena inside a viewport. */
const withinView = (viewport: import('./viewport').Viewport): number => {
  const [x0, y0, x1, y1] = viewRect(viewport);
  let count = 0;
  for (const place of levelOf(arena().model, 'arena').places) {
    const block = place.seats as SeatBlock;
    for (let at = 0; at < block.count; at += 1) {
      const [x, y] = [block.x[at] as number, block.y[at] as number];
      if (x >= x0 && x <= x1 && y >= y0 && y <= y1) count += 1;
    }
  }
  return count;
};

const total = (from: Asked[]): number => from.reduce((sum, entry) => sum + entry.read, 0);

/** Every read of the x of a seat of the arena, however it is made. */
let reads = 0;
function counted(blocks: SeatBlock[]): void {
  for (const block of blocks) {
    block.x = new Proxy(block.x, {
      get(target, key) {
        if (typeof key === 'string' && /^\d+$/.test(key)) reads += 1;
        const value: unknown = Reflect.get(target, key);
        return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(target) : value;
      },
    });
  }
}

describe('what the index reads', () => {
  const { model, index } = arena();
  const level = levelOf(model, 'arena');
  const [minX, minY, maxX, maxY] = index.levels[0]!.sections![0]!.bounds;
  const overOne = around((minX + maxX) / 2, (minY + maxY) / 2, 10.5 / 50);
  counted(level.places.map((place) => place.seats as SeatBlock));

  it('a draw at the seats level asks the index for the viewport and never reads all 30,000', () => {
    asked.length = 0;
    reads = 0;
    const { counts } = drawn(level, overOne);
    // Taken at once: the checks below read seats too.
    const readByDraw = reads;
    expect(asked.length).toBeGreaterThan(0);
    const [vx0, vy0, vx1, vy1] = viewRect(overOne);
    for (const entry of asked) {
      // The viewport, and no more than a seat's mark beyond it.
      const [x0, y0, x1, y1] = entry.box;
      const margin = 20 / overOne.scale;
      expect(x0 <= vx0 && y0 <= vy0 && x1 >= vx1 && y1 >= vy1).toBe(true);
      expect(x0 >= vx0 - margin && y0 >= vy0 - margin && x1 <= vx1 + margin && y1 <= vy1 + margin).toBe(true);
      // No more than the seats within one pitch of that box: what a grid of cells a pitch wide reads.
      expect(entry.read).toBeLessThanOrEqual(withinOf(entry.block, entry.box, level.sections[0]!.pitch));
    }
    const read = total(asked);
    expect(read).toBeGreaterThanOrEqual(counts.seats);
    expect(read).toBeLessThan(30000 / 10);
    // Every seat read was one the index handed back.
    expect(readByDraw).toBe(read);
    // Only the places whose box meets the viewport are asked about.
    const meeting = level.places.filter((place) => !(place.bounds[2] < vx0 || place.bounds[0] > vx1 || place.bounds[3] < vy0 || place.bounds[1] > vy1));
    expect(new Set(asked.map((entry) => entry.block))).toEqual(new Set(meeting.map((place) => place.seats)));
    expect(meeting.length).toBeLessThan(10);
    // Bounded by what the viewport holds: on the arena, 494 read for 476 drawn and 451 inside it, over 3 places.
    expect(read).toBeLessThanOrEqual(2 * withinView(overOne));
  });

  it('at the sections level a draw reads no seat', () => {
    asked.length = 0;
    reads = 0;
    expect(drawn(level, fitPhone(level)).counts).toEqual({ sections: 100, seats: 0 });
    expect(asked).toEqual([]);
    expect(reads).toBe(0);
  });

  it('seatAt reads a bounded number of candidates, and never every seat', () => {
    const block = level.sections[0]!.seats as SeatBlock;
    const [x, y] = [block.x[150] as number, block.y[150] as number];
    reads = 0;
    expect(hit(level, overOne, ...onScreen(overOne, x, y))).toBe(block.ids[150]);
    const near = reads;
    expect(near).toBeGreaterThan(0);
    // The seats of the cells that meet a square of 22 CSS pixels about the point, in the one section there.
    const reach = 22 / overOne.scale;
    expect(near).toBeLessThanOrEqual(withinACell(block, [x - reach, y - reach, x + reach, y + reach]));
    expect(near).toBeLessThanOrEqual(64);
    // At fit, 22 CSS pixels reach across sections: more candidates, still those of the reach alone.
    const whole = fitPhone(level);
    reads = 0;
    hit(level, whole, ...onScreen(whole, x, y));
    const far = reads;
    const wide = 22 / whole.scale;
    const bound = level.places.reduce((sum, place) => sum + withinACell(place.seats as SeatBlock, [x - wide, y - wide, x + wide, y + wide]), 0);
    expect(far).toBeLessThanOrEqual(bound);
    expect(far).toBeLessThan(30000 / 10);
    // On the arena: 22 at the seats level, and none at fit, where no seat is drawn as a mark.
  });

  it('seatAt at every share of the pitch reads only the seats of the cells within the reach that share gives', () => {
    const block = level.sections[0]!.seats as SeatBlock;
    const [x, y] = [block.x[150] as number, block.y[150] as number];
    const viewport = around(x, y, 64 / 50);
    const taken = knownTaken(level);
    const [px, py] = onScreen(viewport, x, y);
    const counts: number[] = [];
    for (const share of [0.2, 0.26, 0.38, 0.45]) {
      reads = 0;
      expect(seatAt(level, viewport, px, py, { taken }, undefined, share)).toBe(block.ids[150]);
      // The reach is 22 CSS pixels, or 1.22 of the mark's radius at this share where that is more.
      const reach = Math.max(22, 1.22 * detailOf(level.sections[0]!, viewport.scale, taken, undefined, share).radius) / viewport.scale;
      expect(reads, String(share)).toBeLessThanOrEqual(withinACell(block, [x - reach, y - reach, x + reach, y + reach]));
      counts.push(reads);
    }
    // A larger share reaches as far or farther, and reads as many seats or more.
    expect(counts).toEqual([...counts].sort((a, b) => a - b));
  });

  it('seatAt reads a bounded number of seats at every scale, the fits into small canvases among them', () => {
    const block = level.sections[0]!.seats as SeatBlock;
    const views = [
      fitPhone(level),
      fit(level, 200, 200),
      fit(level, 100, 100),
      fit(level, 60, 60),
      ...[10.5, 14, 24, 40, 80].map((pitchPx) => around(block.x[150] as number, block.y[150] as number, pitchPx / 50)),
    ];
    const worst: number[] = [];
    for (const viewport of views) {
      let most = 0;
      for (let py = 0; py <= viewport.height; py += 7) {
        for (let px = 0; px <= viewport.width; px += 7) {
          reads = 0;
          hit(level, viewport, px, py);
          if (reads > most) most = reads;
        }
      }
      worst.push(most);
    }
    // At the four fits every place is drawn whole and no seat is read; nearer, a tap reads a few rows of a few seats.
    expect(worst.slice(0, 4)).toEqual([0, 0, 0, 0]);
    expect(Math.max(...worst)).toBeLessThanOrEqual(150);
  });
});
