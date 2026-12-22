// Charts the format accepts, or its ceilings allow, that a renderer could
// divide by zero on, overflow on or hang on, and a few that only a careless
// service could hand over. Each draw is held to finite numbers in every call
// and to a bound on how many calls there are.

import { describe, expect, it } from 'vitest';
import { splitChart, type Chart, type ChartIndex, type Level } from '../../format/index';
import { around, arena, built, chartOf, drawn, expectFiniteViewport, expectSound, fitPhone, hit, levelOf, onScreen, row, sample, seat, sectionLevel } from './canvas-rig.test';
import { lodFor } from './lod';
import { addSection, buildModel, type ModelLevel } from './model';
import { sectionAt } from './seat-index';
import { fit, type Viewport } from './viewport';

/** A draw of a level at three scales, one for each level of detail, each held to finite numbers and `most` calls. */
function drawsAtEveryLevel(level: ModelLevel, x: number, y: number, pitch: number, most: number): void {
  for (const pitchPx of [3, 6, 30]) {
    const viewport = around(x, y, pitchPx / pitch);
    expect(lodFor(pitch * viewport.scale)).toBe(pitchPx === 3 ? 'sections' : pitchPx === 6 ? 'dots' : 'seats');
    const { context } = drawn(level, viewport);
    expectSound(context, most);
  }
}

describe('hostile and degenerate charts', () => {
  it('a venue of one seat fits, draws at every level of detail and is hit, in finite numbers and few calls', () => {
    const level = levelOf(built(chartOf([sectionLevel([row('S-A', 'A', [seat('S-A-1', 0, 0)])])])).model, 'L');
    const viewport = fitPhone(level);
    expectFiniteViewport(viewport);
    expectSound(drawn(level, viewport).context, 100);
    drawsAtEveryLevel(level, 0, 0, level.sections[0]?.pitch as number, 100);
    expect(hit(level, viewport, ...onScreen(viewport, 0, 0))).toBe('S-A-1');
  });

  it('a section whose every seat is on one point draws at every level of detail in finite numbers, its labels never on each other', () => {
    const rows = ['A', 'B', 'C'].map((label) => row(`S-${label}`, label, [1, 2, 3, 4].map((n) => seat(`S-${label}-${n}`, 100, 100))));
    const level = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    const pitch = level.sections[0]?.pitch as number;
    expect(pitch).toBe(50);
    drawsAtEveryLevel(level, 100, 100, pitch, 200);
    // Near: the twelve marks on one point. The three rows' letters would stand on one spot at each end, so they are
    // not drawn there; of the twelve seats' numbers, which would stand on one another, one is: no two labels of a draw
    // meet.
    const viewport = around(100, 100, 1);
    const { counts, context } = drawn(level, viewport);
    expect(counts.seats).toBe(12);
    const spots = context.of('fillText').map((call) => `${String(call.args[1])},${String(call.args[2])}`);
    expect(new Set(spots).size).toBe(spots.length);
    expect(spots).toEqual([`${onScreen(viewport, 100, 100).join(',')}`]);
    expectSound(context, 200);
  });

  it('a section with no row, which only a hand can make, draws and is hit with no number that is not finite', () => {
    const { index, sections } = splitChart(sample('hall-50'));
    const made = JSON.parse(JSON.stringify(index)) as ChartIndex;
    const empty = made.levels[0]!.sections![0]!;
    Object.assign(empty, { rows: [], seatCount: 0, seatsByCategory: {} });
    const gone = made.levels[0]!.sections![1]!;
    Object.assign(gone, { rows: [], seatCount: 0, seatsByCategory: 'none', bounds: [Number.NaN, 0, 1, 1] });
    const model = buildModel(made);
    addSection(model, { ...sections[0]!, section: { ...sections[0]!.section, rows: [] } });
    const level = model.levels[0] as ModelLevel;
    // The first says where it is by its bounds; the second has nothing that says where it is.
    expect(level.sections[0]?.outline.length).toBeGreaterThan(0);
    expect(level.sections[1]?.outline.length).toBe(0);
    for (const value of [...level.bounds, ...level.sections.flatMap((section) => [...section.bounds, section.pitch, ...section.outline])]) expect(Number.isFinite(value)).toBe(true);
    const viewport = fitPhone(level);
    expectFiniteViewport(viewport);
    const { counts, context } = drawn(level, viewport);
    expect(counts).toEqual({ sections: 1, seats: 0 });
    expectSound(context, 200);
    drawsAtEveryLevel(level, 375, 130, 50, 200);
    expect(hit(level, viewport, ...onScreen(viewport, 150, 100))).toBeNull();
    expect(sectionAt(level, viewport, ...onScreen(viewport, 375, 130))).toBe('S1');
  });

  it('a level with no section draws its table or its area alone, fits and is hit', () => {
    const { model } = built(sample('edges'));
    for (const id of ['L3', 'L2']) {
      const level = levelOf(model, id);
      expect(level.sections).toEqual([]);
      const viewport = fitPhone(level);
      expectFiniteViewport(viewport);
      expectSound(drawn(level, viewport).context, 100);
    }
    const tableOnly = levelOf(model, 'L3');
    const viewport = fitPhone(tableOnly);
    expect(hit(tableOnly, viewport, ...onScreen(viewport, 3, 3))).toBe('T2-1');
    const areaOnly: Level = { id: 'L', name: 'Level', areas: [{ id: 'GA', name: 'Standing', capacity: 10, defaultCategory: 'A', shape: [[0, 0], [400, 0], [400, 300], [0, 300]] }] };
    const level = levelOf(built(chartOf([areaOnly])).model, 'L');
    const fitted = fitPhone(level);
    const { counts, context } = drawn(level, fitted);
    expect(counts).toEqual({ sections: 0, seats: 0 });
    expect(context.of('fillText').map((call) => call.args[0])).toEqual(['Standing']);
    expectSound(context, 100);
    expect(hit(level, fitted, 206, 457)).toBeNull();
  });

  it('a row of one seat is labelled at both of its ends and draws in finite numbers', () => {
    const rows = ['A', 'B', 'C'].map((label, at) => row(`S-${label}`, label, [seat(`S-${label}-1`, 0, at * 80)]));
    const level = levelOf(built(chartOf([sectionLevel(rows)])).model, 'L');
    expect(level.sections[0]?.pitch).toBe(50);
    drawsAtEveryLevel(level, 0, 80, 50, 200);
    const viewport = around(0, 80, 1);
    const { context } = drawn(level, viewport);
    const [px] = onScreen(viewport, 0, 0);
    for (const label of ['A', 'B', 'C']) {
      const drawnFor = context.of('fillText').filter((call) => call.args[0] === label);
      expect(drawnFor.map((call) => Math.sign((call.args[1] as number) - px)).sort()).toEqual([-1, 1]);
    }
    expectSound(context, 200);
  });

  it('bounds of no width or no height fit at scale 1 and draw in finite numbers', () => {
    const flat: Level = { id: 'L', name: 'Flat', areas: [{ id: 'GA', name: 'Line', capacity: 1, defaultCategory: 'A', shape: [[0, 0], [50, 0], [100, 0]] }] };
    const dot: Level = { id: 'D', name: 'Dot', areas: [{ id: 'GB', name: 'Dot', capacity: 1, defaultCategory: 'A', shape: [[5, 5], [5, 5], [5, 5]] }] };
    const { model } = built(chartOf([flat, dot]));
    for (const level of model.levels) {
      const [minX, minY, maxX, maxY] = level.bounds;
      expect(maxX - minX === 0 || maxY - minY === 0).toBe(true);
      const viewport = fitPhone(level);
      expectFiniteViewport(viewport);
      expect(viewport.scale).toBe(1);
      // Centred.
      expect(onScreen(viewport, (minX + maxX) / 2, (minY + maxY) / 2)).toEqual([206, 457.5]);
      const { context } = drawn(level, viewport);
      // A name has no room in an outline of no area.
      expect(context.of('fillText')).toEqual([]);
      expectSound(context, 50);
      expect(sectionAt(level, viewport, 206, 457.5)).toBeNull();
    }
  });

  it("coordinates at the format's ceilings fit, draw and are hit in finite numbers", () => {
    const { model } = built(sample('edges'));
    for (const level of model.levels) {
      const viewport = fitPhone(level);
      expectFiniteViewport(viewport);
      expectSound(drawn(level, viewport).context, 200);
    }
    const edge = model.levels[0] as ModelLevel;
    const far = around(9999999, -10000000, 30 / 50);
    expectSound(drawn(edge, far).context, 200);
    const corner = edge.sections[0]?.seats;
    const at = Array.from(corner?.x ?? []).findIndex((x, index) => x === 9999999 && corner?.y[index] === -10000000);
    expect(hit(edge, far, 206, 457.5)).toBe(corner?.ids[at]);
    // A section from one corner of the range to the other, and a row of 50 seats a centimetre apart at its edge.
    const spread = row('S-A', 'A', [seat('S-A-1', -10000000, -10000000), seat('S-A-2', 10000000, 10000000)]);
    const tight = row('S-B', 'B', Array.from({ length: 50 }, (_, at) => seat(`S-B-${at + 1}`, 9999950 + at, 9999999)));
    const level = levelOf(built(chartOf([sectionLevel([spread, tight])])).model, 'L');
    const block = level.sections[0]?.seats;
    // The grid stays within four cells to a seat, however far apart the seats are.
    expect((block?.grid.cols ?? 0) * (block?.grid.rows ?? 0)).toBeLessThanOrEqual(4 * 52 + 16);
    const viewport = fitPhone(level);
    expectFiniteViewport(viewport);
    expectSound(drawn(level, viewport).context, 400);
    const near = around(9999975, 9999999, 20);
    const { counts, context } = drawn(level, near);
    expect(counts.seats).toBeGreaterThan(0);
    expectSound(context, 20 * counts.seats + 200);
    for (const at of [0, 17, 49]) expect(hit(level, near, ...onScreen(near, 9999950 + at, 9999999))).toBe(`S-B-${at + 1}`);
    // Every seat on one line across the whole range: a grid of the pitch would be twenty million cells long.
    const line = row('S-L', 'L', [seat('S-L-1', -10000000, 0), seat('S-L-2', 10000000, 0)]);
    const dense = row('S-D', 'D', Array.from({ length: 50 }, (_, at) => seat(`S-D-${at + 1}`, at, 0)));
    const flat = levelOf(built(chartOf([sectionLevel([line, dense])])).model, 'L');
    const grid = flat.sections[0]?.seats?.grid;
    expect(flat.sections[0]?.pitch).toBe(1);
    expect((grid?.cols ?? 0) * (grid?.rows ?? 0)).toBeLessThanOrEqual(4 * 52 + 16);
    const onLine = around(25, 0, 20);
    expectSound(drawn(flat, onLine).context, 2000);
    expect(hit(flat, onLine, ...onScreen(onLine, 25, 0))).toBe('S-D-26');
  });

  it('the 30,000 seats of the arena draw at every level of detail in finite numbers and a bounded number of calls', () => {
    const level = levelOf(arena().model, 'arena');
    expectSound(drawn(level, fitPhone(level)).context, 4000);
    // A large screen at 4.5 CSS pixels from seat to seat: all of the arena, as dots.
    const dots = around(14000, 12000, 4.5 / 50, 3840, 2160);
    const many = drawn(level, dots);
    expect(many.counts.seats).toBe(30000);
    expectSound(many.context, 3 * many.counts.seats + 4000);
    const seats = around(14000, 3000, 12 / 50, 1920, 1080);
    const near = drawn(level, seats);
    expect(near.counts.seats).toBeGreaterThan(0);
    expectSound(near.context, 12 * near.counts.seats + 4000);
  });

  it('a viewport that is no viewport draws nothing but the transform, and hits nothing', () => {
    const level = levelOf(built(sample('club-12')).model, 'ground');
    const good = fitPhone(level);
    const bad: Viewport[] = [
      { ...good, scale: 0 },
      { ...good, scale: -1 },
      { ...good, scale: Number.NaN },
      { ...good, width: 0 },
      { ...good, height: Number.NaN },
      { ...good, x: Infinity },
    ];
    for (const viewport of bad) {
      const { counts, context } = drawn(level, viewport);
      expect(counts).toEqual({ sections: 0, seats: 0 });
      expect(context.ops()).toEqual(['setTransform']);
      expect(hit(level, viewport, 100, 100)).toBeNull();
      expect(sectionAt(level, viewport, 100, 100)).toBeNull();
    }
    expect(hit(level, good, Number.NaN, 100)).toBeNull();
    expect(sectionAt(level, good, 100, Infinity)).toBeNull();
  });

  it('an index with values no chart has builds a model of finite numbers that draws', () => {
    const { index } = splitChart(sample('mixed-floor'));
    const made = JSON.parse(JSON.stringify(index)) as ChartIndex;
    const level = made.levels[0]!;
    const section = level.sections![0]!;
    section.rows[0]!.span = [Number.NaN, 0, 1, 1, 2, 2];
    (section.rows[1] as unknown as { span: number[] }).span = [1, 2, 3];
    level.tables![0]!.seats[0]!.x = Number.NaN;
    level.areas![0]!.shape[0] = [Infinity, 0];
    level.shapes![0]!.points[1] = [0, Number.NaN];
    const model = buildModel(made);
    const floor = model.levels[0] as ModelLevel;
    const numbers = [...floor.bounds, ...floor.places.flatMap((place) => [...place.bounds, place.pitch, ...place.outline, ...Array.from(place.seats?.x ?? []), ...Array.from(place.seats?.y ?? [])])];
    expect(numbers.every(Number.isFinite)).toBe(true);
    expect(floor.places[1]?.seats?.count).toBe(5);
    const viewport = fitPhone(floor);
    expectFiniteViewport(viewport);
    expectSound(drawn(floor, viewport).context, 2000);
    const chart: Chart = sample('mixed-floor');
    const { sections } = splitChart(chart);
    addSection(model, sections[0]!);
    expectSound(drawn(floor, fit(floor, 412, 915)).context, 2000);
  });
});
