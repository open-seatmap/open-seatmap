// What the editor has selected, across the changes of its chart: items by
// their ids, and a shape by its object, as `ShapeRef` asks; and what the path
// of a problem names.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Chart, Shape } from '../../format/index';
import { moveShape, relabel, removeItems, removeShape, shapeRefs } from '../index';
import { itemsOf, reselect, seatsOf, targetOf, type Selection } from './selection';

const sample = (name: string): Chart => JSON.parse(readFileSync(new URL(`../../../spec/v1/samples/${name}.chart.json`, import.meta.url), 'utf8')) as Chart;

const SHAPES: Shape[] = [
  { kind: 'stage', label: 'Main stage', points: [[0, -6], [4, -6], [4, -4], [0, -4]] },
  { kind: 'decor', label: 'Bar', points: [[6, -6], [8, -6], [8, -5], [6, -5]] },
  { kind: 'decor', label: 'Plant', points: [[10, -6], [11, -6], [11, -5], [10, -5]] },
];

function withShapes(): Chart {
  const chart = sample('club-12');
  (chart.levels[0] as { shapes?: Shape[] }).shapes = structuredClone(SHAPES);
  return chart;
}

const ref = (chart: Chart, index: number) => {
  const found = shapeRefs(chart, 'ground')[index];
  if (found === undefined) throw new Error(`no shape at ${index}`);
  return found;
};

describe('reselect', () => {
  it('keeps the ids still in the chart, and holds none when none is', () => {
    const chart = sample('club-12');
    const selection: Selection = { kind: 'items', ids: ['S1', 'S1-A-1', 'T1'] };
    const without = removeItems(chart, ['T1']);
    expect(reselect(selection, without, itemsOf(without))).toEqual({ kind: 'items', ids: ['S1', 'S1-A-1'] });
    const gone = removeItems(chart, ['S1', 'T1']);
    expect(reselect(selection, gone, itemsOf(gone))).toBeNull();
    expect(reselect(null, chart, itemsOf(chart))).toBeNull();
  });

  it('finds a shape by its object after a change it did not make by moving it, never by its place', () => {
    const chart = withShapes();
    const bar: Selection = { kind: 'shape', ref: ref(chart, 1) };
    // The stage goes: Bar is at place 0, and place 1 holds Plant.
    const without = removeShape(chart, ref(chart, 0));
    const after = reselect(bar, without, itemsOf(without));
    expect(after).toEqual({ kind: 'shape', ref: { levelId: 'ground', index: 0, shape: SHAPES[1] } });
    expect(after?.kind === 'shape' && after.ref.shape).toBe(without.levels[0]?.shapes?.[0]);
    // An undo back to the chart with the stage: Bar at place 1 again.
    expect(reselect(after, chart, itemsOf(chart))).toEqual(bar);
    // An edit of something else keeps the object, and the reference.
    const relabelled = relabel(chart, 'S1-A-1', '9');
    expect(reselect(bar, relabelled, itemsOf(relabelled))).toEqual(bar);
    // The shape itself gone: nothing is selected, though place 1 still holds a shape.
    const barGone = removeShape(chart, ref(chart, 1));
    expect(reselect(bar, barGone, itemsOf(barGone))).toBeNull();
  });

  it("after the editor's own move of the shape, takes the reference at the same place", () => {
    const chart = withShapes();
    const held = ref(chart, 1);
    const moved = moveShape(chart, held, 1, 0);
    const after = reselect({ kind: 'shape', ref: held }, moved, itemsOf(moved), held);
    expect(after).toEqual({ kind: 'shape', ref: ref(moved, 1) });
    // Without saying that it moved it, the moved shape is another object: none is selected.
    expect(reselect({ kind: 'shape', ref: held }, moved, itemsOf(moved))).toBeNull();
    // A level that has gone takes the shape with it.
    const noLevel = removeItems(chart, ['ground']);
    expect(reselect({ kind: 'shape', ref: held }, noLevel, itemsOf(noLevel))).toBeNull();
  });
});

describe('targetOf', () => {
  it('names the seat, the row, the section, the area, the table, the shape, the level, the category or the chart a path is in', () => {
    const chart = withShapes();
    const items = itemsOf(chart);
    expect(targetOf(chart, '/levels/0/sections/0/rows/1/seats/2/label', items)).toEqual({ kind: 'select', levelId: 'ground', selection: { kind: 'items', ids: ['S1-B-3'] } });
    expect(targetOf(chart, '/levels/0/sections/0/rows/1', items)).toEqual({ kind: 'select', levelId: 'ground', selection: { kind: 'items', ids: ['S1-B'] } });
    expect(targetOf(chart, '/levels/0/sections/1/name', items)).toEqual({ kind: 'select', levelId: 'ground', selection: { kind: 'items', ids: ['S2'] } });
    expect(targetOf(chart, '/levels/0/areas/0/capacity', items)).toEqual({ kind: 'select', levelId: 'ground', selection: { kind: 'items', ids: ['GA1'] } });
    expect(targetOf(chart, '/levels/0/tables/0/seats/1/flags', items)).toEqual({ kind: 'select', levelId: 'ground', selection: { kind: 'items', ids: ['T1-2'] } });
    expect(targetOf(chart, '/levels/0/shapes/2/points/0/1', items)).toEqual({ kind: 'select', levelId: 'ground', selection: { kind: 'shape', ref: ref(chart, 2) } });
    expect(targetOf(chart, '/levels/0', items)).toEqual({ kind: 'level', levelId: 'ground' });
    expect(targetOf(chart, '/categories/1/color', items)).toEqual({ kind: 'category', id: 'B' });
    expect(targetOf(chart, '', items)).toEqual({ kind: 'chart' });
    expect(targetOf(chart, '/levels', items)).toEqual({ kind: 'chart' });
    // A path past what the chart holds names the deepest thing it reaches.
    expect(targetOf(chart, '/levels/0/sections/9', items)).toEqual({ kind: 'level', levelId: 'ground' });
    expect(targetOf(chart, '/levels/7', items)).toEqual({ kind: 'chart' });
  });
});

describe('seatsOf', () => {
  it('is the seats of a selection: seats named, and those of rows, sections and tables named', () => {
    const chart = sample('club-12');
    const items = itemsOf(chart);
    expect(seatsOf(chart, { kind: 'items', ids: ['S1-A-1'] }, items)).toEqual(['S1-A-1']);
    expect(seatsOf(chart, { kind: 'items', ids: ['S1-B', 'T1', 'S1-B-2'] }, items)).toEqual(['S1-B-1', 'S1-B-2', 'S1-B-3', 'T1-1', 'T1-2']);
    expect(seatsOf(chart, { kind: 'items', ids: ['S2', 'GA1'] }, items)).toEqual(['S2-A-1', 'S2-A-2']);
    expect(seatsOf(chart, null, items)).toEqual([]);
  });
});
