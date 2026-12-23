import { readFileSync } from 'node:fs';
import { URL as NodeUrl } from 'node:url';
import { describe, expect, it } from 'vitest';
import { splitChart, type SectionDocument, type Table } from '../../format/index';
import { generateArena } from '../../samples/arena';
import { defaultTheme } from '../theme';
import { around, arena, built, chartOf, drawState, drawn, hit, knownTaken, onScreen, expectFiniteViewport, expectSound, fitPhone, levelOf, row, sample, seat, sectionLevel, validSampleNames } from './canvas-rig.test';
import { detailOf, lodAfter, lodFor, type Lod } from './lod';
import { DEFAULT_PITCH, MARK_CAP, NAME_CLASS_RATIO, addSection, buildModel, hull, type ModelLevel, type ModelSection } from './model';
import { blockOf, inConvex, seatAt } from './seat-index';
import { fit } from './viewport';

describe('the level of detail', () => {
  it('lodFor(3.9), lodFor(4), lodFor(9.9), lodFor(10) are sections, dots, dots, seats', () => {
    expect([lodFor(3.9), lodFor(4), lodFor(9.9), lodFor(10)]).toEqual(['sections', 'dots', 'dots', 'seats']);
  });

  it('a pitch that is no number, or none, is drawn as sections', () => {
    expect([lodFor(Number.NaN), lodFor(-1), lodFor(0), lodFor(Infinity)]).toEqual(['sections', 'sections', 'sections', 'seats']);
  });

  it('a place drawn at one level of detail goes to the next only once its pitch is a tenth past the threshold, either way', () => {
    // Up from sections at 4.4, back down below 3.6; up from dots at 11, back down below 9.
    expect([lodAfter(4.39, 'sections'), lodAfter(4.41, 'sections'), lodAfter(3.61, 'dots'), lodAfter(3.59, 'dots')]).toEqual(['sections', 'dots', 'dots', 'sections']);
    expect([lodAfter(10.99, 'dots'), lodAfter(11.01, 'dots'), lodAfter(9.01, 'seats'), lodAfter(8.99, 'seats')]).toEqual(['dots', 'seats', 'seats', 'dots']);
    // Nothing drawn before: as lodFor. A jump past both thresholds is taken at once.
    expect([3.9, 4, 9.9, 10].map((pitch) => lodAfter(pitch, undefined))).toEqual(['sections', 'dots', 'dots', 'seats']);
    expect([lodAfter(30, 'sections'), lodAfter(1, 'seats'), lodAfter(Number.NaN, 'seats')]).toEqual(['seats', 'sections', 'sections']);
    // A pinch resting on a threshold, the pitch going back and forth over it by less than a tenth, flips nothing.
    let lod: Lod = lodFor(9.8);
    for (const pitch of [9.8, 10.2, 9.7, 10.4, 9.95, 10.6, 9.3]) {
      lod = lodAfter(pitch, lod);
      expect(lod, String(pitch)).toBe('dots');
    }
    lod = lodFor(4.2);
    for (const pitch of [4.2, 3.9, 4.1, 3.7, 4.3]) {
      lod = lodAfter(pitch, lod);
      expect(lod, String(pitch)).toBe('dots');
    }
  });

  it('a draw and seatAt take the level of detail each place was drawn at before', () => {
    const { model } = built(chartOf([sectionLevel([row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 50, 0), seat('S-A-3', 100, 0)])])]));
    const level = levelOf(model, 'L');
    // 10.5 CSS pixels from seat to seat: seats, unless the place was drawn as dots and has not gone past 11.
    const viewport = around(50, 0, 10.5 / 50, 300, 200);
    const [x, y] = onScreen(viewport, 50, 0);
    const fresh = drawn(level, viewport).context;
    const held = drawn(level, viewport, { lods: { S: 'dots' } }).context;
    expect(fresh.of('arc').length).toBeGreaterThan(0);
    expect(held.of('arc')).toHaveLength(0);
    expect(held.of('rect')).toHaveLength(3);
    const taken = knownTaken(level);
    expect(seatAt(level, viewport, x, y, { taken })).toBe('S-A-2');
    expect(seatAt(level, viewport, x, y, { taken, lods: { S: 'dots' } })).toBeNull();
    // An inherited key is no record of a place.
    expect(seatAt(level, viewport, x, y, { taken, lods: Object.create({ S: 'dots' }) as Record<string, Lod> })).toBe('S-A-2');
    expect(detailOf(level.places[0] as ModelSection, viewport.scale, taken, { S: 'dots' }).lod).toBe('dots');
  });
});

describe('the model', () => {
  it('has one level for each level of the chart, in its order, each with its sections, tables, areas and shapes', () => {
    const { model, index } = built(sample('mixed-floor'), false);
    expect(model.levels.map((level) => level.id)).toEqual(index.levels.map((level) => level.id));
    const floor = levelOf(model, 'floor');
    expect(floor.sections.map((section) => section.id)).toEqual(['S1']);
    expect(floor.tables.map((table) => table.id)).toEqual(['T1', 'T2', 'T3']);
    expect(floor.places.map((place) => `${place.kind}:${place.id}`)).toEqual(['section:S1', 'table:T1', 'table:T2', 'table:T3']);
    expect(floor.areas.map((area) => area.id)).toEqual(['GA1']);
    expect(floor.shapes.map((shape) => shape.kind)).toEqual(['stage']);
    // A section has no seats until its part is added; a table has its seats from the index.
    expect(floor.sections[0]?.seats).toBeNull();
    expect(floor.places.filter((place) => place.kind === 'table').map((place) => place.seats?.count)).toEqual([6, 6, 6]);
  });

  it("a section's wedge and its seat pitch come from its rows' spans, and the wedge holds every seat", () => {
    const { model, index } = built(generateArena());
    const level = levelOf(model, 'arena');
    for (const section of level.sections) {
      // 20 seats 50 cm apart along a gently curved row.
      expect(section.pitch).toBeGreaterThan(49);
      expect(section.pitch).toBeLessThan(51);
      const block = section.seats;
      expect(block?.count).toBe(300);
      for (let at = 0; at < (block?.count ?? 0); at += 1) expect(inConvex(section.outline, block?.x[at] as number, block?.y[at] as number)).toBe(true);
    }
    // Made from the index alone: the same before any seat is added.
    const bare = buildModel(index);
    expect(Array.from(bare.levels[0]?.sections[7]?.outline ?? [])).toEqual(Array.from(level.sections[7]?.outline ?? []));
  });

  it('addSection puts the seats of a section into the level its part names, and nothing for a part the model has not', () => {
    const { model, sections } = built(sample('balcony-2-levels'), false);
    const [first] = sections as [SectionDocument];
    addSection(model, { ...first, levelId: 'balcony' });
    expect(model.levels.flatMap((level) => level.sections).every((section) => section.seats === null)).toBe(true);
    addSection(model, { ...first, section: { ...first.section, id: 'NOPE' } });
    expect(model.levels.flatMap((level) => level.sections).every((section) => section.seats === null)).toBe(true);
    addSection(model, first);
    expect(levelOf(model, 'stalls').sections[0]?.seats?.ids).toEqual(first.section.rows.flatMap((one) => one.seats.map((s) => s.id)));
    expect(levelOf(model, 'balcony').sections.every((section) => section.seats === null)).toBe(true);
  });

  it("a seat block carries each seat's label in order", () => {
    // A section's seats, as addSection reads them, row after row; and a table's, as the index gives them.
    const theatre = sample('theatre-50');
    const stalls = levelOf(built(theatre).model, 'main').sections[0]?.seats;
    const rows = theatre.levels[0]?.sections?.[0]?.rows ?? [];
    expect(stalls?.labels).toEqual(rows.flatMap((one) => one.seats.map((s) => s.label)));
    expect(stalls?.labels).toHaveLength(stalls?.ids.length ?? -1);
    expect(stalls?.labels.slice(0, 3)).toEqual(['1', '2', '3']);
    const club = sample('club-12');
    const table = levelOf(built(club).model, 'ground').places.find((place) => place.kind === 'table')?.seats;
    const seats = club.levels[0]?.tables?.[0]?.seats ?? [];
    expect(table?.labels).toEqual(seats.map((s) => s.label));
    expect(table?.labels.length).toBeGreaterThan(0);
    // Index-aligned with ids where a part read later has a seat with no number for a coordinate, which is left out.
    const plain = [row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 50, 0), seat('S-A-3', 100, 0)])];
    const { model, sections } = built(chartOf([sectionLevel(plain)]), false);
    const [part] = sections as [SectionDocument];
    const rowsWithAGap = [row('S-A', 'A', [seat('S-A-1', 0, 0), { ...seat('S-A-2', 50, 0), x: Number.NaN }, seat('S-A-3', 100, 0)])];
    addSection(model, { ...part, section: { ...part.section, rows: rowsWithAGap } });
    const gap = levelOf(model, 'L').sections[0]?.seats;
    expect(gap?.ids).toEqual(['S-A-1', 'S-A-3']);
    expect(gap?.labels).toEqual(['1', '3']);
    // And where the block itself is handed such a seat.
    const block = blockOf(
      [
        { id: 'a', label: 'A1', x: 0, y: 0, flags: 0, category: 'A' },
        { id: 'b', label: 'A2', x: Number.NaN, y: 0, flags: 0, category: 'A' },
        { id: 'c', label: 'A3', x: 100, y: 0, flags: 0, category: 'A' },
      ],
      50,
    );
    expect(block.ids).toEqual(['a', 'c']);
    expect(block.labels).toEqual(['A1', 'A3']);
  });

  it('a seat keeps its own category, else its row\'s, else its section\'s', () => {
    const { model } = built(sample('mixed-floor'));
    const block = levelOf(model, 'floor').sections[0]?.seats;
    const categoryOf = (id: string): string | undefined => {
      const at = block?.ids.indexOf(id) ?? -1;
      return block?.categories[block.category[at] as number];
    };
    // Row 1 is P of its own, and its last seat A of its own; Row 2 is the section's A, and its last seat R of its own.
    expect(categoryOf('S1-1-1')).toBe('P');
    expect(categoryOf('S1-1-8')).toBe('A');
    expect(categoryOf('S1-2-1')).toBe('A');
    expect(categoryOf('S1-2-8')).toBe('R');
  });

  it('buildModel on the arena\'s index takes under 200 ms and addSection for all 100 documents under 1,500 ms', () => {
    const { index, sections } = splitChart(generateArena());
    // Once to warm the code up, then measured: a regression fence, not the benchmark.
    buildModel(index);
    const began = performance.now();
    const model = buildModel(index);
    const builtIn = performance.now() - began;
    const added = performance.now();
    for (const part of sections) addSection(model, part);
    const addedIn = performance.now() - added;
    expect(sections).toHaveLength(100);
    expect(builtIn).toBeLessThan(200);
    expect(addedIn).toBeLessThan(1500);
  });
});

describe('levels', () => {
  it('balcony-2-levels gives two model levels with their own bounds, and a draw of balcony draws no seat and no section of stalls', () => {
    const { model } = built(sample('balcony-2-levels'));
    expect(model.levels.map((level) => level.id)).toEqual(['stalls', 'balcony']);
    const stalls = levelOf(model, 'stalls');
    const balcony = levelOf(model, 'balcony');
    // The seats of the two lie on the same points; the stage is the stalls', the rail the balcony's.
    expect(stalls.bounds).not.toEqual(balcony.bounds);
    expect(stalls.bounds[1]).toBe(-200);
    expect(balcony.bounds[1]).toBe(40);
    // Every seat of the stalls is taken: a seat of the stalls drawn on the balcony would draw a taken mark.
    const takenStalls = { SL: new Set(stalls.sections[0]?.seats?.ids), SR: new Set(stalls.sections[1]?.seats?.ids) };
    const { counts, context } = drawn(balcony, fit(balcony, 412, 915), drawState({ taken: takenStalls }));
    expect(counts).toEqual({ sections: 2, seats: 24 });
    expect(context.of('stroke').filter((call) => call.strokeStyle === '#818B98')).toEqual([]);
    expect(balcony.places.map((place) => place.id)).toEqual(['BL', 'BR']);
    const { counts: under } = drawn(stalls, fit(stalls, 412, 915));
    expect(under).toEqual({ sections: 2, seats: 24 });
  });
});

describe('the samples', () => {
  const EIGHT = ['hall-50', 'club-12', 'club-12-fa', 'theatre-50', 'club-12-emoji', 'balcony-2-levels', 'mixed-floor', 'balcony-heights'];
  const OTHERS = ['edges', 'number-forms', 'duplicate-keys'];

  it('the eight and the three others are every valid sample of the format', () => {
    expect([...EIGHT, ...OTHERS].sort()).toEqual(validSampleNames().sort());
  });

  const drawsEveryLevel = (names: string[]): { rows: number; tables: number; areas: number; levels: number } => {
    const seen = { rows: 0, tables: 0, areas: 0, levels: 0 };
    for (const name of names) {
      const { model } = built(sample(name));
      for (const level of model.levels) {
        const viewport = fitPhone(level);
        expectFiniteViewport(viewport);
        const { counts, context } = drawn(level, viewport);
        expectSound(context, 20 * level.places.reduce((sum, place) => sum + (place.seats?.count ?? 0), 0) + 40 * (level.places.length + level.areas.length + level.shapes.length) + 20);
        expect(counts.sections, `${name} ${level.id}`).toBe(level.places.length);
        seen.levels += 1;
        if (level.sections.length > 0) seen.rows += 1;
        if (level.tables.length > 0) seen.tables += 1;
        // A standing area is drawn as its outline, filled.
        if (level.areas.length > 0) {
          expect(context.of('fill').length).toBeGreaterThan(level.places.length);
          seen.areas += 1;
        }
      }
    }
    return seen;
  };

  it('each of the eight valid samples builds a model and every one of its levels draws at fit zoom', () => {
    const seen = drawsEveryLevel(EIGHT);
    // Rows, tables, standing, the mixed floor and two levels, each drawn at least once.
    expect(seen.rows).toBeGreaterThan(0);
    expect(seen.tables).toBeGreaterThan(0);
    expect(seen.areas).toBeGreaterThan(0);
    expect(seen.levels).toBe(10);
    const mixed = levelOf(built(sample('mixed-floor')).model, 'floor');
    expect(drawn(mixed, fitPhone(mixed)).counts.seats).toBe(16 + 18);
  });

  it('the three other valid samples, which hold the edges of the format, build a model and every one of their levels draws at fit zoom', () => {
    const seen = drawsEveryLevel(OTHERS);
    // edges has three levels: one with a section, one of a table alone, one of an area alone.
    expect(seen.levels).toBe(5);
  });
});

describe('fit', () => {
  it('shows the whole level, centred, with the padding at the tighter edge', () => {
    const level = levelOf(arena().model, 'arena');
    const viewport = fit(level, 412, 915);
    const [minX, minY, maxX, maxY] = level.bounds;
    expect((minX - viewport.x) * viewport.scale).toBeCloseTo(24, 6);
    expect((maxX - viewport.x) * viewport.scale).toBeCloseTo(412 - 24, 6);
    expect(((minY + maxY) / 2 - viewport.y) * viewport.scale).toBeCloseTo(915 / 2, 6);
    expect(fit(level, 412, 915, 0).scale).toBeCloseTo(412 / (maxX - minX), 9);
  });

  it('bounds of no width or no height answer scale 1, centred on them, and a size that is no number answers finite numbers', () => {
    const level = { ...levelOf(built(sample('club-12')).model, 'ground') };
    level.bounds = [5, 7, 5, 7];
    expect(fit(level, 400, 200)).toEqual({ x: 5 - 200, y: 7 - 100, scale: 1, width: 400, height: 200 });
    level.bounds = [0, 7, 50, 7];
    expect(fit(level, 400, 200)).toEqual({ x: 25 - 200, y: 7 - 100, scale: 1, width: 400, height: 200 });
    level.bounds = [3, 0, 3, 90];
    expect(fit(level, 400, 200).scale).toBe(1);
    level.bounds = [0, 0, 10, 10];
    for (const [width, height, padding] of [
      [Number.NaN, 100, 24],
      [100, Infinity, 24],
      [0, 0, 24],
      [-5, 30, 24],
      [100, 100, Number.NaN],
      [100, 100, 1000],
    ] as const) {
      const viewport = fit(level, width, height, padding);
      for (const value of Object.values(viewport)) expect(Number.isFinite(value), `${width} ${height} ${padding}`).toBe(true);
      expect(viewport.scale).toBeGreaterThan(0);
    }
    level.bounds = [Number.NaN, 0, 1, 1];
    expectFiniteViewport(fit(level, 100, 100));
  });
});

describe('the hull and the pitch', () => {
  it('a hull of one point, of two, of points on one line and of a square is what it is', () => {
    expect(hull([3, 4, 3, 4, 3, 4])).toEqual([3, 4]);
    expect(hull([0, 0, 2, 0, 2, 0])).toEqual([0, 0, 2, 0]);
    expect(hull([0, 0, 1, 0, 2, 0])).toEqual([0, 0, 2, 0]);
    expect(hull([0, 0, 1, 1, 0, 1, 1, 0, 0.5, 0.5])).toEqual([0, 0, 1, 0, 1, 1, 0, 1]);
  });

  it("a section whose seats tell no pitch takes the chart's, and a chart whose seats tell none takes the default of its unit", () => {
    const together = chartOf([
      {
        id: 'L',
        name: 'Level',
        sections: [
          { id: 'S', name: 'Spread', defaultCategory: 'A', rows: [row('S-A', 'A', [seat('S-A-1', 0, 0), seat('S-A-2', 80, 0), seat('S-A-3', 160, 0)])] },
          { id: 'P', name: 'Point', defaultCategory: 'A', rows: [row('P-A', 'A', [seat('P-A-1', 500, 500), seat('P-A-2', 500, 500)])] },
        ],
      },
    ]);
    expect(built(together).model.levels[0]?.sections.map((section) => section.pitch)).toEqual([80, 80]);
    const alone = built(chartOf([sectionLevel([row('S-A', 'A', [seat('S-A-1', 3, 3)])])], 'm')).model.levels[0]?.sections[0];
    expect(alone?.pitch).toBe(DEFAULT_PITCH.m);
  });
});

describe('a place sparser than its level', () => {
  /** Six rows of ten seats 50 cm apart, and beside them a platform of two rows of two wheelchair spaces 4 m apart. */
  const sparse = (): ReturnType<typeof built> =>
    built({
      ...chartOf([
        {
          id: 'L',
          name: 'Level',
          sections: [
            { id: 'A', name: 'Tight', defaultCategory: 'A', rows: Array.from({ length: 6 }, (_, r) => row(`A-${r}`, String(r + 1), Array.from({ length: 10 }, (_, s) => seat(`A-${r}-${s}`, s * 50, r * 80)))) },
            { id: 'B', name: 'Platform', defaultCategory: 'A', rows: ['X', 'Y'].map((label, r) => row(`B-${r}`, label, [0, 1].map((s) => seat(`B-${r}-${s}`, 600 + 400 * s, 80 * r, ['wheelchair'])))) },
          ],
        },
      ]),
    });

  it(`a place's pitch is its own up to ${MARK_CAP} times its level's, so its marks, its wedge and the reach of a tap are sized by no more`, () => {
    const level = levelOf(sparse().model, 'L');
    expect(level.pitch).toBe(50);
    const [tight, platform] = level.sections as [ModelSection, ModelSection];
    expect(tight.pitch).toBe(50);
    expect(platform.pitch).toBe(MARK_CAP * 50);
    // The platform's wedge stays clear of the tight section's (their plates, 1.6 pitches past their rows, meet).
    const xs = (place: ModelSection): number[] => Array.from(place.outline).filter((_, at) => at % 2 === 0);
    expect(Math.min(...xs(platform))).toBeGreaterThan(Math.max(...xs(tight)));
    // Drawn at 10 CSS pixels from seat to seat in the tight section: the platform's marks are 1.5 times as large, no more.
    const viewport = around(500, 200, 10 / 50, 1200, 400);
    const { context } = drawn(level, viewport);
    // The circles of the seats (not the heads of the wheelchair figures, in the background's colour), and the wheelchair
    // spaces' rounded squares by their corners, 0.34 of the radius.
    const arcs = context.of('arc').filter((call) => (call.args[4] as number) - (call.args[3] as number) >= 2 * Math.PI && call.fillStyle !== defaultTheme.background).map((call) => call.args[2] as number);
    // (The plates' corners, under the seats at the plates' strength, are no mark's.)
    const squares = context.calls
      .flatMap((call, at) => (call.op === 'fill' && call.globalAlpha === 1 ? context.calls.slice(context.ops().lastIndexOf('beginPath', at), at).filter((one) => one.op === 'arcTo') : []))
      .map((call) => (call.args[4] as number) / 0.34);
    expect(arcs.length).toBe(60);
    expect(squares.length).toBe(4 * 4);
    expect(Math.max(...squares) / Math.max(...arcs)).toBeCloseTo(MARK_CAP, 6);
    // A tap 12 pixels from a platform seat, beyond its mark, is not its seat but within 22 of it, and the neighbour is farther.
    const [px, py] = onScreen(viewport, 600, 0);
    expect(hit(level, viewport, px - 12, py)).toBe('B-0-0');
    expect(hit(level, viewport, px + 23, py)).toBeNull();
  });
});

describe('the cap of a pitch', () => {
  it("a table is held to the cap as a section is", () => {
    const rows = Array.from({ length: 4 }, (_, r) => row(`A-${r}`, String(r + 1), Array.from({ length: 10 }, (_, s) => seat(`A-${r}-${s}`, s * 50, r * 80))));
    const table: Table = { id: 'T', name: 'Table', defaultCategory: 'A', seats: [0, 1, 2, 3].map((k) => seat(`T-${k + 1}`, 1500 + 400 * Math.cos((k * Math.PI) / 2), 400 * Math.sin((k * Math.PI) / 2))) };
    const level = levelOf(built(chartOf([{ ...sectionLevel(rows), tables: [table] }])).model, 'L');
    expect(level.pitch).toBe(50);
    expect(level.places.find((place) => place.id === 'T')?.pitch).toBe(MARK_CAP * 50);
  });

  it("the cap is the level's own pitch, not the chart's", () => {
    // Level one: many rows 50 cm apart. Level two: rows 200 cm apart and a platform of seats 1000 cm apart. The chart's
    // pitch is 50; level two's is 200, so its rows keep 200 and its platform is held to 300.
    const many = Array.from({ length: 9 }, (_, r) => row(`A-${r}`, String(r + 1), Array.from({ length: 6 }, (_, s) => seat(`A-${r}-${s}`, s * 50, r * 80))));
    const wide = Array.from({ length: 3 }, (_, r) => row(`B-${r}`, String(r + 1), Array.from({ length: 4 }, (_, s) => seat(`B-${r}-${s}`, s * 200, r * 300))));
    const platform = [row('P-0', 'P', [seat('P-0-1', 2000, 0), seat('P-0-2', 3000, 0)])];
    const { model } = built({
      ...chartOf([
        { id: 'one', name: 'One', sections: [{ id: 'A', name: 'A', defaultCategory: 'A', rows: many }] },
        { id: 'two', name: 'Two', sections: [{ id: 'B', name: 'B', defaultCategory: 'A', rows: wide }, { id: 'P', name: 'P', defaultCategory: 'A', rows: platform }] },
      ]),
    });
    const two = levelOf(model, 'two');
    expect(levelOf(model, 'one').pitch).toBe(50);
    expect(two.pitch).toBe(200);
    expect(two.sections.map((section) => section.pitch)).toEqual([200, MARK_CAP * 200]);
  });
});

describe('the classes of names', () => {
  it(`a class begins where a wedge is more than ${NAME_CLASS_RATIO} times the smallest of its class, not the one before it`, () => {
    // Sections of one row, from 1 to 16 seats: each wedge a little larger than the one before.
    const sections = [1, 2, 3, 4, 5, 6, 8, 10, 12, 16].map((count) => ({ id: `S${count}`, name: `S${count}`, defaultCategory: 'A', rows: [row(`S${count}-A`, 'A', Array.from({ length: count }, (_, k) => seat(`S${count}-A-${k + 1}`, 10000 * count + k * 50, 0)))] }));
    const level = levelOf(built(chartOf([{ id: 'L', name: 'Level', sections }])).model, 'L');
    const sorted = [...level.places].sort((a, b) => a.area - b.area);
    const expected: number[] = [];
    let smallest = 0;
    for (const place of sorted) {
      if (expected.length === 0 || place.area > NAME_CLASS_RATIO * smallest) {
        smallest = place.area;
        expected.push(expected.length === 0 ? 0 : (expected[expected.length - 1] as number) + 1);
      } else expected.push(expected[expected.length - 1] as number);
    }
    expect(sorted.map((place) => place.nameClass)).toEqual(expected);
    // The ratio itself, held by what it makes of these wedges (areas 7,071 to 82,071 in steps of 1.41 to 1.71 times):
    // a ratio under 1.475 or from 1.707 up classes them otherwise.
    expect(NAME_CLASS_RATIO).toBe(1.5);
    expect(sorted.map((place) => place.nameClass)).toEqual([0, 1, 1, 2, 2, 2, 3, 3, 3, 4]);
    // More than one class, and one with more than one place: the steps are smaller than the ratio and add up past it.
    expect(new Set(expected).size).toBeGreaterThan(2);
    expect(expected.length).toBeGreaterThan(new Set(expected).size);
    expect(level.nameClasses).toHaveLength(new Set(expected).size);
  });
});

/** A place of a level by its id. */
const sectionOf = (level: ModelLevel, id: string): ModelSection => {
  const found = level.places.find((place) => place.id === id);
  if (found === undefined) throw new Error(`no place ${id}`);
  return found;
};

/** The frame of a section's rows: `u` along its first row, from its first seat to its last, and `v` a quarter turn from it. */
function rowFrame(section: ModelSection): { u: [number, number]; v: [number, number] } {
  const [fx, fy, , , lx, ly] = (section.rows[0] as ModelSection['rows'][number]).span;
  const length = Math.hypot(lx - fx, ly - fy);
  const u: [number, number] = [(lx - fx) / length, (ly - fy) / length];
  return { u, v: [-u[1], u[0]] };
}

/** The points of a plate, or of a section's seats, in the frame of its rows: `[u, v]` each. */
function inFrame(points: ArrayLike<number>, section: ModelSection): [number, number][] {
  const { u, v } = rowFrame(section);
  const out: [number, number][] = [];
  for (let at = 0; at + 1 < points.length; at += 2) {
    const [x, y] = [points[at] as number, points[at + 1] as number];
    out.push([x * u[0] + y * u[1], x * v[0] + y * v[1]]);
  }
  return out;
}

/** The seats of a section as flat pairs, from its seat block. */
function seatPoints(section: ModelSection): number[] {
  const block = section.seats;
  if (block === null) throw new Error(`no seats in ${section.id}`);
  const flat: number[] = [];
  for (let at = 0; at < block.count; at += 1) flat.push(block.x[at] as number, block.y[at] as number);
  return flat;
}

/** The plate of a place, which must have one. */
function plateOf(section: ModelSection): Float64Array {
  if (section.plate === null) throw new Error(`no plate for ${section.id}`);
  return section.plate;
}

/** How far the plate's corners nearest the row ends reach past them along the rows: the least of every corner's reach. */
function minEndMargin(plate: Float64Array | null, section: ModelSection): number {
  const seats = inFrame(seatPoints(section), section).map(([u]) => u);
  const [first, last] = [Math.min(...seats), Math.max(...seats)];
  return Math.min(...inFrame(plate ?? [], section).map(([u]) => (u < first ? first - u : u - last)));
}

/** How far the plate reaches in front of the seats, across the rows, toward the stage (to smaller `v`). */
function frontMargin(plate: Float64Array | null, section: ModelSection): number {
  const seats = inFrame(seatPoints(section), section).map(([, v]) => v);
  return Math.min(...seats) - Math.min(...inFrame(plate ?? [], section).map(([, v]) => v));
}

/** How far the plate reaches behind the seats, across the rows, away from the stage. */
function backMargin(plate: Float64Array | null, section: ModelSection): number {
  const seats = inFrame(seatPoints(section), section).map(([, v]) => v);
  return Math.max(...inFrame(plate ?? [], section).map(([, v]) => v)) - Math.max(...seats);
}

const edgeLength = (plate: Float64Array | null, from: number, to: number): number => {
  const points = plate ?? new Float64Array(8);
  return Math.hypot((points[2 * to] as number) - (points[2 * from] as number), (points[2 * to + 1] as number) - (points[2 * from + 1] as number));
};
/** The length of a plate's front edge, its first two corners. */
const frontEdgeLength = (plate: Float64Array | null): number => edgeLength(plate, 0, 1);
/** The length of a plate's back edge, its last two corners. */
const backEdgeLength = (plate: Float64Array | null): number => edgeLength(plate, 2, 3);

describe('the plate of a place', () => {
  const theatre50 = levelOf(built(sample('theatre-50')).model, 'main');

  it("a section's plate is its seats' box in its own row frame: 1.6 pitch past the row ends, 0.8 in front and behind, the back flared 0.45 pitch a side away from the stage", () => {
    const stalls = sectionOf(theatre50, 'S1');
    expect(stalls.pitch).toBe(50);
    expect(plateOf(stalls)).toHaveLength(8);
    expect(minEndMargin(stalls.plate, stalls)).toBeCloseTo(1.6 * stalls.pitch, 6);
    expect(frontMargin(stalls.plate, stalls)).toBeCloseTo(0.8 * stalls.pitch, 6);
    expect(backMargin(stalls.plate, stalls)).toBeCloseTo(0.8 * stalls.pitch, 6);
    expect(backEdgeLength(stalls.plate) - frontEdgeLength(stalls.plate)).toBeCloseTo(0.9 * stalls.pitch, 6);
    // By hand, the stage above the stalls: the front edge from (70, 60) to (680, 60), the back from (702.5, 260) to (47.5, 260).
    expect(Array.from(plateOf(stalls))).toEqual([70, 60, 680, 60, 702.5, 260, 47.5, 260]);
    // The circle behind the stalls is flared the same way, and so is each section of the other samples with a stage.
    const circle = sectionOf(theatre50, 'S2');
    expect(backEdgeLength(circle.plate) - frontEdgeLength(circle.plate)).toBeCloseTo(0.9 * circle.pitch, 6);
    expect(frontMargin(circle.plate, circle)).toBeCloseTo(0.8 * circle.pitch, 6);
    // The back is the edge farthest from the stage, wherever the stage is. Behind the rows: the edge in front of row A
    // is the back, and the front edge is behind row C.
    const moved = (points: [number, number][]): ModelSection => {
      const chart = sample('theatre-50');
      return sectionOf(levelOf(built({ ...chart, levels: chart.levels.map((one) => ({ ...one, shapes: [{ kind: 'stage' as const, points }] })) }).model, 'main'), 'S1');
    };
    expect(Array.from(plateOf(moved([[100, 600], [650, 600], [650, 750], [100, 750]])))).toEqual([680, 260, 70, 260, 47.5, 60, 702.5, 60]);
    // Beside them, to the left: the stalls flare sideways, the end of the rows farthest from the stage the back.
    const beside = moved([[-400, 0], [-200, 0], [-200, 300], [-400, 300]]);
    expect(Array.from(plateOf(beside))).toEqual([70, 260, 70, 60, 680, 37.5, 680, 282.5]);
    expect(backEdgeLength(beside.plate) - frontEdgeLength(beside.plate)).toBeCloseTo(0.9 * beside.pitch, 6);
  });

  it("a plate's corners run front-left, front-right, back-right, back-left, left and right as its seats face out of the front edge: clockwise on the screen wherever the stage is and whichever way the seats are numbered", () => {
    const chart = sample('theatre-50');
    /** The stalls' plate with the stage as given (none for `null`), the seats of each row in the chart's order or reversed. */
    const stalls = (stage: [number, number][] | null, reversed = false): number[] => {
      const levels = chart.levels.map((one) => ({
        ...one,
        shapes: stage === null ? [] : [{ kind: 'stage' as const, points: stage }],
        sections: (one.sections ?? []).map((section) => (reversed ? { ...section, rows: section.rows.map((each) => ({ ...each, seats: [...each.seats].reverse() })) } : section)),
      }));
      return Array.from(plateOf(sectionOf(levelOf(built({ ...chart, levels }).model, 'main'), 'S1')));
    };
    const above: [number, number][] = [[100, -200], [650, -200], [650, -50], [100, -50]];
    // The stage above the stalls: the front edge from the plate's top-left corner to its top-right, then the back.
    expect(stalls(above)).toEqual([70, 60, 680, 60, 702.5, 260, 47.5, 260]);
    // The seats numbered from the right: the same plate, corner for corner.
    expect(stalls(above, true)).toEqual([70, 60, 680, 60, 702.5, 260, 47.5, 260]);
    // The stage below them: facing down, their left is the screen's right.
    expect(stalls([[100, 600], [650, 600], [650, 750], [100, 750]])).toEqual([680, 260, 70, 260, 47.5, 60, 702.5, 60]);
    // The stage to their left: facing left, their left is down; to their right: facing right, their left is up.
    expect(stalls([[-400, 0], [-200, 0], [-200, 300], [-400, 300]])).toEqual([70, 260, 70, 60, 680, 37.5, 680, 282.5]);
    expect(stalls([[900, 0], [1100, 0], [1100, 300], [900, 300]])).toEqual([680, 60, 680, 260, 70, 282.5, 70, 37.5]);
    // No stage: the front is the first row's side, facing up here, the seats numbered either way.
    expect(stalls(null)).toEqual([70, 60, 680, 60, 680, 260, 70, 260]);
    expect(stalls(null, true)).toEqual([70, 60, 680, 60, 680, 260, 70, 260]);
    // Every plate of the arena and of the samples: clockwise on the screen, whose y runs down (a positive shoelace sum),
    // and its first corner the front edge's end on the left as its seats face out of that edge, away from the back.
    const levels = [levelOf(arena().model, 'arena'), ...validSampleNames().flatMap((name) => built(sample(name)).model.levels)];
    let plates = 0;
    for (const level of levels) {
      for (const place of level.places) {
        if (place.plate === null) continue;
        plates += 1;
        const [ax, ay, bx, by, cx, cy, dx, dy] = Array.from(place.plate) as [number, number, number, number, number, number, number, number];
        expect(ax * by - bx * ay + bx * cy - cx * by + cx * dy - dx * cy + dx * ay - ax * dy, `${level.id} ${place.id}`).toBeGreaterThan(0);
        // The heading, from the back edge's middle to the front edge's; the left of a heading (x, y) on the screen is (y, -x).
        const [hx, hy] = [(ax + bx - cx - dx) / 2, (ay + by - cy - dy) / 2];
        expect((ax - bx) * hy - (ay - by) * hx, `${level.id} ${place.id}`).toBeGreaterThan(0);
      }
    }
    expect(plates).toBeGreaterThan(100);
  });

  it('an angled section of the arena gets a plate parallel to its front row, not an axis-aligned box', () => {
    const level = levelOf(arena().model, 'arena');
    let angled = 0;
    for (const section of level.sections) {
      const plate = plateOf(section);
      const { u, v } = rowFrame(section);
      const [ax, ay, bx, by, cx, cy, dx, dy] = Array.from(plate) as [number, number, number, number, number, number, number, number];
      // The front edge, and the back edge back the other way, run along the front row: their direction is the row's.
      for (const [x0, y0, x1, y1] of [[ax, ay, bx, by], [dx, dy, cx, cy]] as const) {
        const length = Math.hypot(x1 - x0, y1 - y0);
        expect(Math.abs((x1 - x0) / length - u[0]), section.id).toBeLessThan(1e-9);
        expect(Math.abs((y1 - y0) / length - u[1]), section.id).toBeLessThan(1e-9);
      }
      // Each side goes back across the rows by the plate's depth and out along them by the flare, 0.45 pitch.
      expect((dx - ax) * u[0] + (dy - ay) * u[1], section.id).toBeCloseTo(-0.45 * section.pitch, 6);
      expect((cx - bx) * u[0] + (cy - by) * u[1], section.id).toBeCloseTo(0.45 * section.pitch, 6);
      expect((dx - ax) * v[0] + (dy - ay) * v[1], section.id).toBeCloseTo((cx - bx) * v[0] + (cy - by) * v[1], 6);
      expect(minEndMargin(plate, section), section.id).toBeCloseTo(1.6 * section.pitch, 6);
      // A row more than 10 degrees from the axes: a box along the axes would not be parallel to it.
      const degrees = (Math.atan2(u[1], u[0]) * 180) / Math.PI;
      if (Math.abs(((degrees % 90) + 90) % 90 - 45) < 35) angled += 1;
    }
    expect(angled).toBeGreaterThan(20);
  });

  it('with no stage on the level, the plate is not flared', () => {
    const chart = sample('theatre-50');
    const bare = { ...chart, levels: chart.levels.map((one) => ({ ...one, shapes: [] })) };
    const level = levelOf(built(bare).model, 'main');
    expect(level.shapes).toEqual([]);
    for (const id of ['S1', 'S2']) {
      const section = sectionOf(level, id);
      expect(backEdgeLength(section.plate), id).toBeCloseTo(frontEdgeLength(section.plate), 9);
      expect(minEndMargin(section.plate, section), id).toBeCloseTo(1.6 * section.pitch, 6);
      expect(frontMargin(section.plate, section), id).toBeCloseTo(0.8 * section.pitch, 6);
      expect(backMargin(section.plate, section), id).toBeCloseTo(0.8 * section.pitch, 6);
    }
    // With no stage, the front edge is the first row's side: in front of row A, or of row C where the rows run C, B, A.
    expect(Array.from(plateOf(sectionOf(level, 'S1')))).toEqual([70, 60, 680, 60, 680, 260, 70, 260]);
    const reversed = { ...bare, levels: bare.levels.map((one) => ({ ...one, sections: (one.sections ?? []).map((section) => ({ ...section, rows: [...section.rows].reverse() })) })) };
    expect(Array.from(plateOf(sectionOf(levelOf(built(reversed).model, 'main'), 'S1')))).toEqual([680, 260, 70, 260, 70, 60, 680, 60]);
    // A wall or decor is no stage: no flare.
    const walled = { ...chart, levels: chart.levels.map((one) => ({ ...one, shapes: [{ kind: 'wall' as const, points: [[100, -200], [650, -200], [650, -50], [100, -50]] as [number, number][] }] })) };
    const stalls = sectionOf(levelOf(built(walled).model, 'main'), 'S1');
    expect(backEdgeLength(stalls.plate)).toBeCloseTo(frontEdgeLength(stalls.plate), 9);
  });

  it("the plate lies inside the section's bounds, so culling and the fit keep it", () => {
    const levels = [levelOf(arena().model, 'arena'), ...validSampleNames().flatMap((name) => built(sample(name)).model.levels)];
    // And before any section's seats are added: the index alone makes the plate and the bounds.
    levels.push(...built(sample('theatre-50'), false).model.levels, ...buildModel(splitChart(generateArena()).index).levels);
    let plates = 0;
    for (const level of levels) {
      for (const place of level.places) {
        if (place.plate === null) continue;
        plates += 1;
        const [minX, minY, maxX, maxY] = place.bounds;
        const [lx0, ly0, lx1, ly1] = level.bounds;
        for (let at = 0; at + 1 < place.plate.length; at += 2) {
          const [x, y] = [place.plate[at] as number, place.plate[at + 1] as number];
          expect(x >= minX && x <= maxX && y >= minY && y <= maxY, `${level.id} ${place.id}`).toBe(true);
          expect(x >= lx0 && x <= lx1 && y >= ly0 && y <= ly1, `${level.id} ${place.id} in the level`).toBe(true);
        }
      }
    }
    expect(plates).toBeGreaterThan(200);
    // Past the wedge: theatre-50's plate reaches 2.05 pitch beyond its last seat at the back, the wedge one pitch.
    const stalls = sectionOf(theatre50, 'S1');
    expect(stalls.bounds[2]).toBe(702.5);
    expect(Math.max(...Array.from(stalls.outline).filter((_, at) => at % 2 === 0))).toBeLessThan(702.5);
  });

  it('a place with no rows, and a table, have no plate; outline and sectionAt are as the wedge makes them', () => {
    const { model } = built(sample('mixed-floor'));
    const floor = levelOf(model, 'floor');
    expect(floor.places.filter((place) => place.kind === 'table').map((place) => place.plate)).toEqual([null, null, null]);
    expect(sectionOf(floor, 'S1').plate).not.toBeNull();
    // A section of no row, placed by its bounds alone, has a wedge and no plate.
    const index = splitChart(sample('theatre-50')).index;
    const made = JSON.parse(JSON.stringify(index)) as typeof index;
    const first = made.levels[0]!.sections![0]!;
    first.rows = [];
    const bare = sectionOf(buildModel(made).levels[0] as ModelLevel, 'S1');
    expect(bare.plate).toBeNull();
    expect(bare.outline.length).toBeGreaterThan(0);
  });
});

describe('what the canvas is made of', () => {
  it('the five files of the canvas name no document, no window and no timer', () => {
    const forbidden = /\b(?:document|window|globalThis|self|navigator|setTimeout|setInterval|clearTimeout|clearInterval|requestAnimationFrame|cancelAnimationFrame|requestIdleCallback|queueMicrotask|Date|performance|HTMLCanvasElement|OffscreenCanvas)\b/;
    for (const file of ['model', 'seat-index', 'viewport', 'lod', 'renderer']) {
      const text = readFileSync(new NodeUrl(`./${file}.ts`, import.meta.url), 'utf8');
      // Comments are prose; the code is what runs.
      const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/.*$/gm, '');
      expect(forbidden.exec(code)?.[0], file).toBeUndefined();
      // Nothing but the package's own modules: no canvas package, no page.
      expect(code, file).not.toMatch(/\bfrom '(?!\.)/);
    }
  });
});
