// The heights of a venue in metres: the registered `ext` keys of the chart
// where it has them, in its own units, clamped to what a venue can be, and
// the defaults where it has none.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseChartBytes, splitChart, validateChart, type Chart, type Ext } from '../format/index';
import type { PickerState } from '../picker/index';
import { resolveHeights } from './heights';

const SPEC = new URL('../../spec/v1/', import.meta.url);

/** A sample chart of the format, read from its bytes as a reader reads a chart. */
function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new URL(`samples/${name}.chart.json`, SPEC)));
  if (read.chart === null) throw new Error(`${name} is not a valid chart`);
  return read.chart;
}

/** The state of a store that has read the whole chart: its index, and every section open. */
function stateOf(chart: Chart): PickerState {
  const { index, sections } = splitChart(chart);
  return {
    status: 'ready',
    selectable: true,
    map: null,
    index,
    levels: index.levels.map((level) => ({ id: level.id, name: level.name })),
    level: index.levels[0]?.id ?? null,
    sections: Object.fromEntries(sections.map((document) => [document.section.id, document.section])),
    free: {},
    taken: {},
    hold: null,
    pending: { add: [], remove: [] },
    otherHold: null,
    remainingSeconds: null,
    message: null,
    stranded: [],
    maxSeats: 10,
    busy: false,
    categories: {},
    holdFlags: {},
    holdSections: {},
    accessibleSeats: 'reserved',
    confirmation: null,
    awaitingHost: null,
  };
}

/** A copy of a chart that is still valid, changed by `change`. */
function changed(chart: Chart, change: (copy: Chart) => void): Chart {
  const copy = structuredClone(chart);
  change(copy);
  const problem = validateChart(copy)[0];
  if (problem !== undefined) throw new Error(`the changed chart is not valid: ${problem.rule} at ${problem.path}`);
  return copy;
}

/** The state of a chart with keys added to the `ext` of some of its levels and sections, by id. */
function withExt(chart: Chart, ext: { level?: Record<string, Ext>; section?: Record<string, Ext> }): PickerState {
  return stateOf(
    changed(chart, (copy) => {
      for (const level of copy.levels) {
        const own = ext.level?.[level.id];
        if (own !== undefined) level.ext = { ...level.ext, ...own };
        for (const section of level.sections ?? []) {
          const its = ext.section?.[section.id];
          if (its !== undefined) section.ext = { ...section.ext, ...its };
        }
      }
    }),
  );
}

/** The state of a chart with keys added to the `ext` of one shape, named by its level and its index in `level.shapes`. */
function withShapeExt(chart: Chart, levelId: string, index: number, ext: Ext): PickerState {
  return stateOf(
    changed(chart, (copy) => {
      const shape = copy.levels.find((level) => level.id === levelId)?.shapes?.[index];
      if (shape === undefined) throw new Error(`no shape ${index} on ${levelId}`);
      shape.ext = { ...shape.ext, ...ext };
    }),
  );
}

// theatre-50 is in centimetres, one level `main` with a stage: here, as a store holds it. balcony-2-levels is in
// centimetres: `stalls` (index 0) with the stage as its shape 0, and `balcony` (index 1) with a wall, "Rail", as its
// shape 0. mixed-floor is in metres, one level `floor` with a stage. edges has three levels and no stage at all.
const theatre50 = stateOf(sample('theatre-50'));
const balcony2Levels = sample('balcony-2-levels');
const mixedFloor = sample('mixed-floor');
const edges = sample('edges');

describe('resolveHeights', () => {
  it('defaults: level 0 at 0 m, level n at 3.2n m; rake 0.12 with a stage on level 0, 0 without, 0.35 above; stage 0.9 m high and 1.5 m deep; walls 2.4 m', () => {
    const theatre = resolveHeights(theatre50);
    expect(theatre.metresPerUnit).toBe(0.01);
    expect(theatre.floor('main', null)).toEqual({ elevation: 0, rake: 0.12 });
    expect(theatre.floor('main', 'S2')).toEqual({ elevation: 0, rake: 0.12 });
    expect(theatre.stage('main', 0)).toEqual({ height: 0.9, depth: 1.5 });

    const balcony = resolveHeights(stateOf(balcony2Levels));
    expect(balcony.floor('stalls', null)).toEqual({ elevation: 0, rake: 0.12 });
    expect(balcony.floor('stalls', 'SL')).toEqual({ elevation: 0, rake: 0.12 });
    expect(balcony.floor('balcony', null)).toEqual({ elevation: 3.2, rake: 0.35 });
    expect(balcony.floor('balcony', 'BR')).toEqual({ elevation: 3.2, rake: 0.35 });
    expect(balcony.stage('stalls', 0)).toEqual({ height: 0.9, depth: 1.5 });
    expect(balcony.wall('balcony', 0)).toBe(2.4);

    const mixed = resolveHeights(stateOf(mixedFloor));
    expect(mixed.metresPerUnit).toBe(1);
    expect(mixed.floor('floor', null)).toEqual({ elevation: 0, rake: 0.12 });
    expect(mixed.stage('floor', 0)).toEqual({ height: 0.9, depth: 1.5 });

    // No stage on level 0: no rake there. Above it, 3.2 m a level and 0.35 m a row, stage or none.
    const [first, second, third] = edges.levels.map((level) => level.id);
    const bare = resolveHeights(stateOf(edges));
    expect(bare.floor(first ?? '', null)).toEqual({ elevation: 0, rake: 0 });
    expect(bare.floor(second ?? '', null)).toEqual({ elevation: 3.2, rake: 0.35 });
    expect(bare.floor(third ?? '', null).elevation).toBeCloseTo(6.4, 9);
    expect(bare.floor(third ?? '', null).rake).toBe(0.35);
  });

  it('registered keys in a chart in centimetres are read as metres and clamped to their ranges; a string value is ignored', () => {
    // balcony-2-levels is in cm; its levels are 'stalls' (index 0) and 'balcony' (index 1)
    const h = resolveHeights(withExt(balcony2Levels, { level: { balcony: { elevation: 450, rake: 90 } } }));
    expect(h.floor('balcony', null)).toEqual({ elevation: 4.5, rake: 0.6 });
    expect(resolveHeights(withExt(balcony2Levels, { level: { balcony: { elevation: 'high' } } })).floor('balcony', null).elevation).toBe(3.2);
    // Below a range is clamped as above it; true is no number either.
    expect(resolveHeights(withExt(balcony2Levels, { level: { stalls: { elevation: -50, rake: true } } })).floor('stalls', null)).toEqual({ elevation: 0, rake: 0.12 });
    expect(resolveHeights(withExt(balcony2Levels, { level: { balcony: { elevation: 4000 } } })).floor('balcony', null).elevation).toBe(30);
    expect(resolveHeights(withShapeExt(balcony2Levels, 'stalls', 0, { height: 400, depth: 5000 })).stage('stalls', 0)).toEqual({ height: 2.5, depth: 20 });
    expect(resolveHeights(withShapeExt(balcony2Levels, 'balcony', 0, { height: 2500 })).wall('balcony', 0)).toBe(20);
    // In a chart in metres a value is metres as it is.
    expect(resolveHeights(withExt(mixedFloor, { level: { floor: { rake: 0.25 } } })).floor('floor', null)).toEqual({ elevation: 0, rake: 0.25 });
  });

  it('a section key wins over its level', () => {
    const h = resolveHeights(withExt(balcony2Levels, { level: { balcony: { rake: 30 } }, section: { BL: { rake: 20 } } }));
    expect(h.floor('balcony', 'BL').rake).toBeCloseTo(0.2, 9);
    expect(h.floor('balcony', 'BR').rake).toBeCloseTo(0.3, 9);
    // A section's elevation stands in for its level's in the same way, and leaves the level and its other sections as they were.
    const raised = resolveHeights(withExt(balcony2Levels, { section: { BR: { elevation: 500 } } }));
    expect(raised.floor('balcony', 'BR')).toEqual({ elevation: 5, rake: 0.35 });
    expect(raised.floor('balcony', 'BL')).toEqual({ elevation: 3.2, rake: 0.35 });
    expect(raised.floor('balcony', null)).toEqual({ elevation: 3.2, rake: 0.35 });
  });

  it("a stage's and a wall's heights come from that shape's own ext, named by its level and its index in level.shapes", () => {
    const h = resolveHeights(withShapeExt(balcony2Levels, 'stalls', 0, { height: 100, depth: 300 }));
    expect(h.stage('stalls', 0)).toEqual({ height: 1, depth: 3 });
    expect(h.wall('balcony', 0)).toBe(2.4); // the balcony's wall, no ext: the default
    expect(resolveHeights(theatre50).stage('main', 0)).toEqual({ height: 0.9, depth: 1.5 }); // theatre-50's one level is 'main'
    // A level's own keys are not a shape's.
    expect(resolveHeights(withExt(balcony2Levels, { level: { stalls: { height: 200, depth: 900 } } })).stage('stalls', 0)).toEqual({ height: 0.9, depth: 1.5 });
  });
});
