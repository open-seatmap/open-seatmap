import { describe, expect, it } from 'vitest';
import { around, arena, built, chartOf, drawn, expectFiniteViewport, expectSound, fitPhone, levelOf, onScreen, row, sample, seat, sectionLevel } from './canvas-rig.test';
import { inConvex, seatAt, sectionAt } from './seat-index';
import type { Viewport } from './viewport';

describe('seatAt', () => {
  it('seatAt returns the nearest seat within 22 CSS px and null beyond', () => {
    const { model } = built(chartOf([sectionLevel([row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 30, 0), seat('S-A-3', 1000, 0)])])]));
    const level = levelOf(model, 'L');
    // One CSS pixel to the centimetre, the chart's origin at the canvas's.
    const viewport: Viewport = { x: 0, y: 0, scale: 1, width: 1200, height: 400 };
    expect(seatAt(level, viewport, 0, 0)).toBe('S-A-1');
    expect(seatAt(level, viewport, 14, 0)).toBe('S-A-1');
    expect(seatAt(level, viewport, 16, 0)).toBe('S-A-2');
    // S-A-3 stands alone: within 22 of it, the seat; beyond, none.
    expect(seatAt(level, viewport, 1000 + 21.9, 0)).toBe('S-A-3');
    expect(seatAt(level, viewport, 1000, 22)).toBe('S-A-3');
    expect(seatAt(level, viewport, 1000 + 22.1, 0)).toBeNull();
    expect(seatAt(level, viewport, 1000 + 16, 16)).toBeNull();
    expect(seatAt(level, viewport, 500, 0)).toBeNull();
    // The reach is in CSS pixels, whatever the scale.
    const half: Viewport = { ...viewport, scale: 0.5 };
    expect(seatAt(level, half, 500 + 21.9, 0)).toBe('S-A-3');
    expect(seatAt(level, half, 500 + 22.1, 0)).toBeNull();
    // A reach of its own.
    expect(seatAt(level, viewport, 1000 + 6, 0, 5)).toBeNull();
    expect(seatAt(level, viewport, 1000 + 4, 0, 5)).toBe('S-A-3');
  });

  it('seatAt finds every seat of the arena at its own point, at the seats level', () => {
    const level = levelOf(arena().model, 'arena');
    const section = level.sections[37];
    const block = section?.seats;
    expect(block?.count).toBe(300);
    const [x, y] = [block?.x[150] as number, block?.y[150] as number];
    const viewport = around(x, y, 12 / 50);
    for (let at = 0; at < (block?.count ?? 0); at += 1) {
      const [px, py] = onScreen(viewport, block?.x[at] as number, block?.y[at] as number);
      if (px < 0 || py < 0 || px > viewport.width || py > viewport.height) continue;
      expect(seatAt(level, viewport, px, py)).toBe(block?.ids[at]);
    }
  });

  it('a seat of a section whose seats are not added is not found, and a table\'s is', () => {
    const { model } = built(sample('club-12'), false);
    const level = levelOf(model, 'ground');
    const viewport = fitPhone(level);
    expect(seatAt(level, viewport, ...onScreen(viewport, 1, 4))).toBeNull();
    expect(seatAt(level, viewport, ...onScreen(viewport, 9, 4))).toBe('T1-1');
  });
});

describe('sectionAt', () => {
  it('sectionAt finds the wedge under a point', () => {
    const level = levelOf(arena().model, 'arena');
    const viewport = fitPhone(level);
    for (const section of level.sections) {
      const block = section.seats;
      // The middle seat of its middle row: inside the wedge, far from its edge.
      const at = 7 * 20 + 10;
      expect(sectionAt(level, viewport, ...onScreen(viewport, block?.x[at] as number, block?.y[at] as number))).toBe(section.id);
    }
    // Over the whole canvas, every few pixels: the place whose wedge holds the point, the last of them where two do,
    // and none in the corners of a turned section's box that its wedge leaves out.
    let outside = 0;
    for (let py = 0; py <= viewport.height; py += 3) {
      for (let px = 0; px <= viewport.width; px += 3) {
        const [x, y] = [viewport.x + px / viewport.scale, viewport.y + py / viewport.scale];
        const holding = level.places.filter((place) => inConvex(place.outline, x, y));
        const boxed = level.places.filter((place) => x >= place.bounds[0] && x <= place.bounds[2] && y >= place.bounds[1] && y <= place.bounds[3]);
        if (boxed.length > holding.length) outside += 1;
        expect(sectionAt(level, viewport, px, py)).toBe(holding.length === 0 ? null : (holding[holding.length - 1] as (typeof holding)[number]).id);
      }
    }
    // The test is worth something only where boxes reach beyond wedges.
    expect(outside).toBeGreaterThan(100);
    // The stage, in the middle of the floor, and the corner of the canvas, are in no section.
    expect(sectionAt(level, viewport, ...onScreen(viewport, 14000, 12000))).toBeNull();
    expect(sectionAt(level, viewport, 1, 1)).toBeNull();
    // A table is a place a point can be in; a standing area is not a section.
    const mixed = levelOf(built(sample('mixed-floor')).model, 'floor');
    const near = fitPhone(mixed);
    expect(sectionAt(mixed, near, ...onScreen(near, 13, 4))).toBe('T1');
    expect(sectionAt(mixed, near, ...onScreen(near, 5, 4.5))).toBe('S1');
    expect(sectionAt(mixed, near, ...onScreen(near, 5, 14))).toBeNull();
  });
});

describe('levels', () => {
  it('seatAt on level stalls never answers a seat of the balcony that lies at the same point', () => {
    const { model } = built(sample('balcony-2-levels'));
    const stalls = levelOf(model, 'stalls');
    const balcony = levelOf(model, 'balcony');
    const viewport = fitPhone(balcony);
    const ids = (level: typeof stalls): Set<string> => new Set(level.places.flatMap((place) => place.seats?.ids ?? []));
    const [mine, theirs] = [ids(stalls), ids(balcony)];
    let asked = 0;
    for (const place of balcony.places) {
      const block = place.seats;
      for (let at = 0; at < (block?.count ?? 0); at += 1) {
        const point = onScreen(viewport, block?.x[at] as number, block?.y[at] as number);
        const found = seatAt(stalls, viewport, ...point);
        expect(found !== null && mine.has(found), String(found)).toBe(true);
        expect(theirs.has(found as string)).toBe(false);
        const above = seatAt(balcony, viewport, ...point);
        expect(above).toBe(block?.ids[at]);
        expect(sectionAt(stalls, viewport, ...point)).toMatch(/^S[LR]$/);
        expect(sectionAt(balcony, viewport, ...point)).toMatch(/^B[LR]$/);
        asked += 1;
      }
    }
    expect(asked).toBe(24);
  });
});

describe('degenerate geometry', () => {
  it('fit of a one-seat chart and of a chart with every seat on one point is finite, and seatAt finds the seat', () => {
    for (const units of ['cm', 'm'] as const) {
      const one = levelOf(built(chartOf([sectionLevel([row('S-A', 'A', [seat('S-A-1', 7, -3)])])], units)).model, 'L');
      const viewport = fitPhone(one);
      expectFiniteViewport(viewport);
      // Centred on the seat.
      expect(onScreen(viewport, 7, -3)[0]).toBeCloseTo(206, 6);
      expect(onScreen(viewport, 7, -3)[1]).toBeCloseTo(457.5, 6);
      expect(seatAt(one, viewport, 206, 457.5)).toBe('S-A-1');
      expect(sectionAt(one, viewport, 206, 457.5)).toBe('S');
      const { counts, context } = drawn(one, viewport);
      expect(counts.seats).toBe(1);
      expectSound(context, 200);
    }
    const rows = ['A', 'B', 'C'].map((label) => row(`S-${label}`, label, [1, 2, 3, 4].map((n) => seat(`S-${label}-${n}`, 100, 100))));
    const point = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    const viewport = fitPhone(point);
    expectFiniteViewport(viewport);
    const found = seatAt(point, viewport, ...onScreen(viewport, 100, 100));
    expect(found).toBe('S-A-1');
    const { counts, context } = drawn(point, viewport);
    expect(counts.seats).toBe(12);
    expectSound(context, 400);
  });
});
