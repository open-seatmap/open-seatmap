import { describe, expect, it } from 'vitest';
import { around, arena, built, chartOf, drawn, expectFiniteViewport, expectSound, fitPhone, hit, knownTaken, levelOf, onScreen, row, sample, seat, sectionLevel } from './canvas-rig.test';
import { SEAT_RADIUS, detailOf } from './lod';
import type { ModelSection } from './model';
import type { Recorded } from './recording-context';
import { inConvex, seatAt, sectionAt } from './seat-index';
import { fit, type Viewport } from './viewport';

describe('seatAt', () => {
  it('seatAt returns the nearest seat within 22 CSS px and null beyond', () => {
    // A row 30 cm from seat to seat, and a seat of its own far off: at one CSS pixel to the centimetre their marks are
    // 11.4 pixels across the middle, well inside the reach.
    const level = levelOf(
      built(chartOf([{ id: 'L', name: 'Level', sections: [{ id: 'S', name: 'S', defaultCategory: 'A', rows: [row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 30, 0), seat('S-A-3', 60, 0)])] }, { id: 'T', name: 'T', defaultCategory: 'A', rows: [row('T-A', 'A', [seat('T-A-1', 1000, 0)])] }] }])).model,
      'L',
    );
    const viewport: Viewport = { x: 0, y: 0, scale: 1, width: 1200, height: 400 };
    expect(level.places.map((place) => place.pitch)).toEqual([30, 30]);
    expect(hit(level, viewport, 0, 0)).toBe('S-A-1');
    expect(hit(level, viewport, 14, 0)).toBe('S-A-1');
    expect(hit(level, viewport, 16, 0)).toBe('S-A-2');
    // T-A-1 stands alone: within 22 of it, the seat; beyond, none.
    expect(hit(level, viewport, 1000 + 21.9, 0)).toBe('T-A-1');
    expect(hit(level, viewport, 1000, 22)).toBe('T-A-1');
    expect(hit(level, viewport, 1000 + 22.1, 0)).toBeNull();
    expect(hit(level, viewport, 1000 + 16, 16)).toBeNull();
    expect(hit(level, viewport, 500, 0)).toBeNull();
    // The reach is in CSS pixels, whatever the scale.
    const half: Viewport = { ...viewport, scale: 0.5 };
    expect(hit(level, half, 500 + 21.9, 0)).toBe('T-A-1');
    expect(hit(level, half, 500 + 22.1, 0)).toBeNull();
    // A reach of its own, which is never less than the mark: 1.22 of its radius, 13.9 pixels here.
    expect(hit(level, viewport, 1000 + 15, 0, 5)).toBeNull();
    expect(hit(level, viewport, 1000 + 13, 0, 5)).toBe('T-A-1');
  });

  it('hit equals draw at seatRadius 0.26: seatAt reaches max(22 px, 1.22r) and detailOf takes the same share', () => {
    // T-A-1 stands alone, its place's pitch 30 cm like S's.
    const level = levelOf(
      built(chartOf([{ id: 'L', name: 'Level', sections: [{ id: 'S', name: 'S', defaultCategory: 'A', rows: [row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 30, 0), seat('S-A-3', 60, 0)])] }, { id: 'T', name: 'T', defaultCategory: 'A', rows: [row('T-A', 'A', [seat('T-A-1', 1000, 0)])] }] }])).model,
      'L',
    );
    const lone = level.places[1] as ModelSection;
    const taken = knownTaken(level);
    const at = (pitchPx: number): Viewport => ({ x: 0, y: -100, scale: pitchPx / 30, width: 3000, height: 200 });
    const [cx, cy] = onScreen(at(44), 1000, 0);
    for (const [share, pitchPx] of [[0.26, 44], [0.26, 64], [0.38, 44], [0.38, 64]] as const) {
      const viewport = at(pitchPx);
      const [x, y] = onScreen(viewport, 1000, 0);
      // What is drawn: the mark's radius, the share of the pitch, as detailOf gives it at that share.
      const detail = detailOf(lone, viewport.scale, taken, undefined, share);
      expect(detail.radius, `${share} at ${pitchPx}`).toBeCloseTo(share * pitchPx, 9);
      const drawnRadii = drawn(level, viewport, { seatRadius: share }).context.of('arc').map((call) => call.args[2] as number);
      expect(drawnRadii, `${share} at ${pitchPx}`).toContain(detail.radius);
      // What is hit: within 22 px of its middle, or 1.22 of that radius where that is more.
      const reach = Math.max(22, 1.22 * detail.radius);
      expect(seatAt(level, viewport, x + reach - 0.1, y, { taken }, undefined, share), `${share} at ${pitchPx}`).toBe('T-A-1');
      expect(seatAt(level, viewport, x + reach + 0.1, y, { taken }, undefined, share), `${share} at ${pitchPx}`).toBeNull();
    }
    // At a 44 px pitch and 0.26, r = 11.44 and the reach is 22 px.
    expect(seatAt(level, at(44), cx + 21.9, cy, { taken }, undefined, 0.26)).toBe('T-A-1');
    expect(seatAt(level, at(44), cx + 22.1, cy, { taken }, undefined, 0.26)).toBeNull();
    // At 64 px the share tells: 0.26 reaches 22 px, the default 0.38 reaches 1.22 × 24.32.
    const [fx, fy] = onScreen(at(64), 1000, 0);
    expect(seatAt(level, at(64), fx + 25, fy, { taken }, undefined, 0.26)).toBeNull();
    expect(seatAt(level, at(64), fx + 25, fy, { taken })).toBe('T-A-1');
    expect(detailOf(lone, at(64).scale, taken).radius).toBeCloseTo(0.38 * 64, 9);
  });

  it('the seat with the focus, drawn 6% larger, is hit as far as its mark is drawn, at every share', () => {
    // T-A-1 is a wheelchair space standing alone: the rounded corner of its square is the farthest its mark reaches.
    const level = levelOf(
      built(chartOf([{ id: 'L', name: 'Level', sections: [{ id: 'S', name: 'S', defaultCategory: 'A', rows: [row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 30, 0), seat('S-A-3', 60, 0)])] }, { id: 'T', name: 'T', defaultCategory: 'A', rows: [row('T-A', 'A', [seat('T-A-1', 1000, 0, ['wheelchair'])])] }] }])).model,
      'L',
    );
    const lone = level.places[1] as ModelSection;
    const taken = knownTaken(level);
    let past = 0;
    for (const share of [0.26, 0.38, 0.45]) {
      for (const pitchPx of [44, 64]) {
        const viewport: Viewport = { x: 0, y: -100, scale: pitchPx / 30, width: 3000, height: 200 };
        const [x, y] = onScreen(viewport, 1000, 0);
        const name = `${share} at ${pitchPx}`;
        const r = detailOf(lone, viewport.scale, taken, undefined, share).radius;
        // The square drawn for it, read off the draw: its first rounded corner is drawn towards the box's corner at
        // (x + half, y - half), with the corner's radius. (The plate under it, at the plates' strength, is not it.)
        const { context } = drawn(level, viewport, { seatRadius: share, focused: 'T-A-1' });
        let path: Recorded[] = [];
        let square: Recorded[] | undefined;
        for (const call of context.calls) {
          if (call.op === 'beginPath') path = [];
          else if (call.op === 'fill' && call.globalAlpha === 1 && square === undefined && path.filter((one) => one.op === 'arcTo').length === 4) square = path.filter((one) => one.op === 'arcTo');
          else path.push(call);
        }
        expect(square, name).toBeDefined();
        const [x1, , , , corner] = (square as Recorded[])[0]?.args as number[];
        const half = (x1 as number) - x;
        expect(half, name).toBeCloseTo(1.06 * 0.95 * r, 9);
        // How far the square reaches along its diagonal: to the far side of its corner's arc.
        const reach = (half - (corner as number)) * Math.SQRT2 + (corner as number);
        if (reach > Math.max(22, 1.22 * r)) past += 1;
        const on = (reach - 0.05) / Math.SQRT2;
        expect(seatAt(level, viewport, x + on, y + on, { taken, focused: 'T-A-1' }, undefined, share), name).toBe('T-A-1');
        expect(seatAt(level, viewport, x - on, y - on, { taken, focused: 'T-A-1' }, undefined, share), name).toBe('T-A-1');
        // Its reach grows by as much as its mark, and no more: 1.06 times 1.22r, or 22 px where that is more.
        const most = Math.max(22, 1.06 * 1.22 * r);
        expect(seatAt(level, viewport, x + most - 0.05, y, { taken, focused: 'T-A-1' }, undefined, share), name).toBe('T-A-1');
        expect(seatAt(level, viewport, x + most + 0.05, y, { taken, focused: 'T-A-1' }, undefined, share), name).toBeNull();
        // Without the focus, or with the focus on another seat, its reach is its own again.
        const own = Math.max(22, 1.22 * r);
        for (const focused of [undefined, null, 'S-A-1']) {
          expect(seatAt(level, viewport, x + own + 0.05, y, focused === undefined ? { taken } : { taken, focused }, undefined, share), `${name} ${String(focused)}`).toBeNull();
          expect(seatAt(level, viewport, x + own - 0.05, y, focused === undefined ? { taken } : { taken, focused }, undefined, share), `${name} ${String(focused)}`).toBe('T-A-1');
        }
      }
    }
    // Worth something only where the drawn corner lies past the reach of a seat without the focus: 0.38 and 0.45 at 64,
    // 0.45 at 44.
    expect(past).toBe(3);
  });

  it('a seat drawn as a mark is hit anywhere on its mark, and a seat drawn as a dot or a place drawn whole is not hit', () => {
    const level = levelOf(built(sample('club-12-fa')).model, 'ground');
    // As tall as the level lets it be: the fit is by the height, the plates beside the rows widening the level.
    const viewport = fit(level, 960, 700);
    const radius = SEAT_RADIUS * (level.sections[0]?.pitch as number) * viewport.scale;
    expect(radius).toBeGreaterThan(27);
    // S1-B-1, a circle: anywhere on it, also beyond 22 pixels from its middle.
    const [cx, cy] = onScreen(viewport, 1, 5);
    for (const away of [0, 10, 21, 23, 25, 27]) expect(hit(level, viewport, cx - away, cy), String(away)).toBe('S1-B-1');
    // S1-A-1, a wheelchair space: a square, hit at its corner.
    const [wx, wy] = onScreen(viewport, 1, 4);
    expect(hit(level, viewport, wx - 0.85 * radius, wy - 0.85 * radius)).toBe('S1-A-1');
    // Off every mark, and farther than 22 pixels from every seat: none.
    expect(hit(level, viewport, cx - 1.3 * radius, cy)).toBeNull();
    // On the arena, a seat's own point at the dots level and at the sections level is no seat.
    const arenaLevel = levelOf(arena().model, 'arena');
    const block = arenaLevel.sections[0]?.seats;
    const [x, y] = [block?.x[150] as number, block?.y[150] as number];
    for (const pitchPx of [3.9, 4, 6, 9.9]) {
      const viewportAt = around(x, y, pitchPx / 50);
      expect(hit(arenaLevel, viewportAt, ...onScreen(viewportAt, x, y)), String(pitchPx)).toBeNull();
    }
    // 10.5: the arena's pitch is a little under 50 cm.
    const seats = around(x, y, 10.5 / 50);
    expect(hit(arenaLevel, seats, ...onScreen(seats, x, y))).toBe(block?.ids[150]);
    const wide = around(x, y, 80 / 50);
    const [px, py] = onScreen(wide, x, y);
    expect(hit(arenaLevel, wide, px + 29, py)).toBe(block?.ids[150]);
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
      expect(hit(level, viewport, px, py)).toBe(block?.ids[at]);
    }
  });

  it('a seat of a section whose seats are not added is not found, and a table\'s is', () => {
    const { model } = built(sample('club-12'), false);
    const level = levelOf(model, 'ground');
    const viewport = fitPhone(level);
    expect(hit(level, viewport, ...onScreen(viewport, 1, 4))).toBeNull();
    expect(hit(level, viewport, ...onScreen(viewport, 9, 4))).toBe('T1-1');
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
        const found = hit(stalls, viewport, ...point);
        expect(found !== null && mine.has(found), String(found)).toBe(true);
        expect(theirs.has(found as string)).toBe(false);
        const above = hit(balcony, viewport, ...point);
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
      expect(hit(one, viewport, 206, 457.5)).toBe('S-A-1');
      expect(sectionAt(one, viewport, 206, 457.5)).toBe('S');
      const { counts, context } = drawn(one, viewport);
      expect(counts.seats).toBe(1);
      expectSound(context, 200);
    }
    const rows = ['A', 'B', 'C'].map((label) => row(`S-${label}`, label, [1, 2, 3, 4].map((n) => seat(`S-${label}-${n}`, 100, 100))));
    const point = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    const viewport = fitPhone(point);
    expectFiniteViewport(viewport);
    const found = hit(point, viewport, ...onScreen(viewport, 100, 100));
    expect(found).toBe('S-A-1');
    const { counts, context } = drawn(point, viewport);
    expect(counts.seats).toBe(12);
    expectSound(context, 400);
  });
});
