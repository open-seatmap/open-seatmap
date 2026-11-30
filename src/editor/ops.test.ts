import { readFileSync, readdirSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateRows, generateTable, type RowsSpec } from '../build/index';
import { CEILINGS, parseChartBytes, seatCategory, validateChart, type Chart, type Ext, type Row, type Seat, type Section } from '../format/index';
import { generateArena } from '../samples/arena';
import {
  CATEGORY_COLORS,
  EditorError,
  addArea,
  addCategory,
  addLevel,
  addSection,
  addShape,
  addTable,
  chartFromSeatList,
  createHistory,
  emptyChart,
  moveItems,
  moveSeats,
  moveShape,
  relabel,
  removeCategory,
  removeItems,
  removeShape,
  rename,
  renameChart,
  setCapacity,
  setCategory,
  setEntrance,
  setFlags,
  setOwnCategory,
  setUnits,
  shapeRefs,
  updateCategory,
  type ShapeRef,
} from './index';

const SPEC = new URL('../../spec/v1/', import.meta.url);
/** The longest list of labels a chart holds, which `labels` of the builders refuses a count above. */
const MOST_LABELS = Math.max(CEILINGS.rowsPerSection, CEILINGS.seatsPerRow, CEILINGS.seatsPerTable);

function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new URL(`samples/${name}.chart.json`, SPEC)));
  if (read.chart === null) throw new Error(`the sample ${name} is not valid`);
  return read.chart;
}

/** The value, frozen at every depth, so that a write to any part of it throws. */
function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/** The error a call throws, so that its code can be read. */
function thrown(call: () => unknown, what = 'the call'): EditorError {
  try {
    call();
  } catch (error) {
    // Anything else is thrown on, for the test to fail by.
    if (error instanceof EditorError) return error;
    throw error;
  }
  throw new Error(`${what} did not throw`);
}

const seatsOf = (chart: Chart): Seat[] =>
  chart.levels.flatMap((level) => [
    ...(level.sections ?? []).flatMap((section) => section.rows.flatMap((row) => row.seats)),
    ...(level.tables ?? []).flatMap((table) => table.seats),
  ]);
const seat = (chart: Chart, id: string): Seat | undefined => seatsOf(chart).find((item) => item.id === id);
const rowsOf = (chart: Chart): Row[] => chart.levels.flatMap((level) => (level.sections ?? []).flatMap((section) => section.rows));
const sectionsOf = (chart: Chart): Section[] => chart.levels.flatMap((level) => level.sections ?? []);
/** Every id of the chart, in the order of the chart. */
const idsOf = (chart: Chart): string[] =>
  chart.levels.flatMap((level) => [
    level.id,
    ...(level.sections ?? []).flatMap((section) => [section.id, ...section.rows.flatMap((row) => [row.id, ...row.seats.map((item) => item.id)])]),
    ...(level.areas ?? []).map((area) => area.id),
    ...(level.tables ?? []).flatMap((table) => [table.id, ...table.seats.map((item) => item.id)]),
  ]);

/** The reference to a shape, as the model gives it: valid for the chart it was read from. */
const ref = (chart: Chart, levelId: string, index: number): ShapeRef => shapeRefs(chart, levelId)[index] as ShapeRef;

const ROWS: RowsSpec = {
  idPrefix: 'S9',
  origin: [1, 12],
  rows: 3,
  seatsPerRow: 10,
  seatPitch: 1,
  rowPitch: 1,
  angle: 0,
  curvature: 0,
  rowLabels: { kind: 'letter', start: 'A' },
  seatLabels: { kind: 'number', start: 1, step: 1 },
  rank: 2,
  decimals: 2,
};
const BALCONY = { id: 'S9', name: 'Balcony', defaultCategory: 'A' };
const TABLE = {
  id: 'T2',
  name: 'Table 2',
  entrance: 'Door 5',
  defaultCategory: 'A',
  centre: [12, 4] as [number, number],
  chairs: 4,
  radius: 1,
  seatLabels: { kind: 'number' as const, start: 1, step: 1 as const },
  rank: 1,
  decimals: 2,
};
const SQUARE: [number, number][] = [
  [0, 10],
  [4, 10],
  [4, 12],
  [0, 12],
];

describe('each operation, on club-12', () => {
  it('emptyChart makes one level and one category, and is not valid until something is on the level', () => {
    const chart = emptyChart('New venue', 'cm');
    expect(chart).toEqual({
      schemaVersion: 1,
      name: 'New venue',
      units: 'cm',
      categories: [{ id: 'C1', name: 'Standard', color: '#1F6FEB' }],
      levels: [{ id: 'L1', name: 'Level 1' }],
    });
    expect(validateChart(chart).map((problem) => problem.path)).toEqual(['/levels/0']);
    const filled = addSection(chart, 'L1', { id: 'S1', name: 'Stalls', defaultCategory: 'C1' }, { ...ROWS, idPrefix: 'S1', decimals: 0 });
    expect(validateChart(filled)).toEqual([]);
  });

  it('addLevel adds a second level, and a section added to it validates', () => {
    const club = sample('club-12');
    const two = addLevel(club, { id: 'balcony', name: 'Balcony level' });
    expect(two.levels.map((level) => level.id)).toEqual(['ground', 'balcony']);
    expect(validateChart(two).map((problem) => problem.path)).toEqual(['/levels/1']);
    const filled = addSection(two, 'balcony', BALCONY, ROWS);
    expect(validateChart(filled)).toEqual([]);
    expect(filled.levels[1]?.sections?.[0]?.id).toBe('S9');
  });

  it('addCategory adds a category at the end', () => {
    const chart = addCategory(sample('club-12'), { id: 'C', name: 'Box', color: '#8250DF' });
    expect(validateChart(chart)).toEqual([]);
    expect(chart.categories.map((category) => category.id)).toEqual(['A', 'B', 'C']);
  });

  it('removeCategory removes a category nothing names, and refuses one in use', () => {
    const club = sample('club-12');
    const chart = removeCategory(addCategory(club, { id: 'C', name: 'Box', color: '#8250DF' }), 'C');
    expect(validateChart(chart)).toEqual([]);
    expect(chart.categories.map((category) => category.id)).toEqual(['A', 'B']);
    expect(thrown(() => removeCategory(club, 'A')).code).toBe('in_use');
    // B is named by the standing area alone, A by sections, a table, and nothing else.
    expect(thrown(() => removeCategory(club, 'B')).code).toBe('in_use');
  });

  it('addSection of 3 rows of 10 with idPrefix S9 adds 30 seats with ids S9-R1-1 to S9-R3-10', () => {
    const club = sample('club-12');
    const chart = addSection(club, 'ground', BALCONY, ROWS);
    expect(validateChart(chart)).toEqual([]);
    const added = chart.levels[0]?.sections?.[2];
    const ids = added?.rows.flatMap((row) => row.seats.map((item) => item.id)) ?? [];
    expect(ids).toHaveLength(30);
    expect(ids[0]).toBe('S9-R1-1');
    expect(ids[29]).toBe('S9-R3-10');
    expect(added?.rows.map((row) => row.label)).toEqual(['A', 'B', 'C']);
    expect(seatsOf(chart)).toHaveLength(seatsOf(club).length + 30);
  });

  it('addArea adds a standing area and keeps its entrance', () => {
    const chart = addArea(sample('club-12'), 'ground', { id: 'GA2', name: 'Terrace', entrance: 'Door 4', capacity: 40, defaultCategory: 'B', shape: SQUARE });
    expect(validateChart(chart)).toEqual([]);
    expect(chart.levels[0]?.areas?.[1]).toEqual({ id: 'GA2', name: 'Terrace', entrance: 'Door 4', capacity: 40, defaultCategory: 'B', shape: SQUARE });
  });

  it('addTable adds a round table and keeps its entrance', () => {
    const chart = addTable(sample('club-12'), 'ground', TABLE);
    expect(validateChart(chart)).toEqual([]);
    const table = chart.levels[0]?.tables?.[1];
    expect(table?.entrance).toBe('Door 5');
    expect(table?.seats.map((item) => item.id)).toEqual(['T2-1', 'T2-2', 'T2-3', 'T2-4']);
    expect(table?.seats.map((item) => [item.x, item.y])).toEqual([
      [12, 3],
      [13, 4],
      [12, 5],
      [11, 4],
    ]);
  });

  it('addShape adds a shape to the level', () => {
    const chart = addShape(sample('club-12'), 'ground', { kind: 'wall', label: 'Bar', points: SQUARE });
    expect(validateChart(chart)).toEqual([]);
    expect(chart.levels[0]?.shapes?.map((shape) => shape.kind)).toEqual(['stage', 'wall']);
  });

  it('setCategory sets the category of a section, an area and a table', () => {
    const club = sample('club-12');
    const chart = setCategory(setCategory(setCategory(club, 'S1', 'B'), 'GA1', 'A'), 'T1', 'B');
    expect(validateChart(chart)).toEqual([]);
    const level = chart.levels[0];
    const stalls = level?.sections?.[0] as Section;
    expect(stalls.defaultCategory).toBe('B');
    expect(seatCategory(stalls.rows[0]?.seats[2] as Seat, stalls.rows[0], stalls)).toBe('B');
    expect(level?.areas?.[0]?.defaultCategory).toBe('A');
    expect(level?.tables?.[0]?.defaultCategory).toBe('B');
  });

  it('setFlags sets the flags of seats in a row and at a table', () => {
    const chart = setFlags(sample('club-12'), ['S1-B-1', 'T1-2'], ['restricted_view']);
    expect(validateChart(chart)).toEqual([]);
    expect(seat(chart, 'S1-B-1')?.flags).toEqual(['restricted_view']);
    expect(seat(chart, 'T1-2')?.flags).toEqual(['restricted_view']);
    expect(seat(chart, 'S1-B-2')?.flags).toEqual([]);
    expect(seat(setFlags(chart, ['S1-B-1'], ['companion', 'wheelchair', 'companion']), 'S1-B-1')?.flags).toEqual(['companion', 'wheelchair']);
  });

  it('relabel changes the label of a row and of a seat, and leaves every id as it was', () => {
    const club = sample('club-12');
    const chart = relabel(relabel(relabel(club, 'S1-A', 'AA'), 'S1-A-1', 'One'), 'T1-2', 'Two');
    expect(validateChart(chart)).toEqual([]);
    expect(rowsOf(chart)[0]?.label).toBe('AA');
    expect(seat(chart, 'S1-A-1')?.label).toBe('One');
    expect(seat(chart, 'T1-2')?.label).toBe('Two');
    expect(idsOf(chart)).toEqual(idsOf(club));
  });

  it('moveSeats moves seats by dx and dy, and no other seat', () => {
    const chart = moveSeats(sample('club-12'), ['S2-A-1', 'S2-A-2', 'T1-1'], 0.5, -1);
    expect(validateChart(chart)).toEqual([]);
    expect([seat(chart, 'S2-A-1'), seat(chart, 'S2-A-2'), seat(chart, 'T1-1')].map((item) => [item?.x, item?.y])).toEqual([
      [6.5, 3],
      [7.5, 3],
      [9.5, 3],
    ]);
    expect([seat(chart, 'T1-2')?.x, seat(chart, 'T1-2')?.y]).toEqual([10, 4]);
  });

  it('removeItems removes a seat and a table, and a list it empties goes with them', () => {
    const club = sample('club-12');
    const chart = removeItems(club, ['S1-B-3', 'T1']);
    expect(validateChart(chart)).toEqual([]);
    expect(seatsOf(chart).map((item) => item.id)).toEqual(['S1-A-1', 'S1-A-2', 'S1-A-3', 'S1-B-1', 'S1-B-2', 'S2-A-1', 'S2-A-2']);
    expect(Object.keys(chart.levels[0] ?? {})).toEqual(['id', 'name', 'sections', 'areas', 'shapes']);
  });

  it('removeItems removes a row, a section, an area and a level', () => {
    const club = addSection(addLevel(sample('club-12'), { id: 'balcony', name: 'Balcony level' }), 'balcony', BALCONY, ROWS);
    expect(sectionsOf(removeItems(club, ['S1-B'])).flatMap((section) => section.rows.map((row) => row.id))).toEqual(['S1-A', 'S2-A', 'S9-R1', 'S9-R2', 'S9-R3']);
    expect(sectionsOf(removeItems(club, ['S2'])).map((section) => section.id)).toEqual(['S1', 'S9']);
    expect(removeItems(club, ['GA1']).levels[0]?.areas).toBeUndefined();
    const one = removeItems(club, ['balcony']);
    expect(one.levels.map((level) => level.id)).toEqual(['ground']);
    expect(validateChart(one)).toEqual([]);
  });

  it('moveItems moves a section, a row, a seat, an area and a table, and a seat once when its section is moved too', () => {
    const club = sample('club-12');
    const chart = moveItems(club, ['S2', 'S2-A-1', 'S1-B', 'S1-A-1', 'GA1', 'T1'], 1, 0.5);
    expect(validateChart(chart)).toEqual([]);
    const at = (id: string): [number | undefined, number | undefined] => [seat(chart, id)?.x, seat(chart, id)?.y];
    expect(['S2-A-1', 'S2-A-2', 'S1-B-1', 'S1-B-3', 'S1-A-1', 'T1-1', 'T1-2'].map(at)).toEqual([
      [7, 4.5],
      [8, 4.5],
      [2, 5.5],
      [4, 5.5],
      [2, 4.5],
      [10, 4.5],
      [11, 4.5],
    ]);
    expect(at('S1-A-2')).toEqual([2, 4]);
    expect(chart.levels[0]?.areas?.[0]?.shape).toEqual([
      [1, 6.5],
      [9, 6.5],
      [9, 9.5],
      [1, 9.5],
    ]);
    expect(chart.levels[0]?.shapes).toBe(club.levels[0]?.shapes);
  });

  it('moveItems and moveSeats round what they move to the decimals asked for, and round nothing without them', () => {
    let rounded = sample('club-12');
    let exact = rounded;
    for (let step = 0; step < 3; step += 1) {
      rounded = moveItems(rounded, ['S1-A-1', 'GA1'], 0.1, 0, { decimals: 2 });
      exact = moveSeats(exact, ['S1-A-1'], 0.1, 0);
    }
    expect(seat(rounded, 'S1-A-1')?.x).toBe(1.3);
    expect(rounded.levels[0]?.areas?.[0]?.shape[0]).toEqual([0.3, 6]);
    expect(seat(exact, 'S1-A-1')?.x).toBe(1 + 0.1 + 0.1 + 0.1);
    expect(seat(exact, 'S1-A-1')?.x).not.toBe(1.3);
    expect(seat(moveSeats(sample('club-12'), ['S1-A-1'], 0.123, 0.456, { decimals: 1 }), 'S1-A-1')).toMatchObject({ x: 1.1, y: 4.5 });
  });

  it('moveShape moves a shape, and removeShape removes one, addressed by its level and its place in the list', () => {
    const club = addShape(sample('club-12'), 'ground', { kind: 'wall', points: SQUARE });
    const moved = moveShape(club, ref(club, 'ground', 1), 2, -1);
    expect(validateChart(moved)).toEqual([]);
    expect(moved.levels[0]?.shapes?.[1]?.points).toEqual([
      [2, 9],
      [6, 9],
      [6, 11],
      [2, 11],
    ]);
    expect(moved.levels[0]?.shapes?.[0]).toBe(club.levels[0]?.shapes?.[0]);
    expect(moveShape(club, ref(club, 'ground', 0), 0.05, 0, { decimals: 1 }).levels[0]?.shapes?.[0]?.points[0]).toEqual([0.1, 0]);
    const removed = removeShape(club, ref(club, 'ground', 0));
    expect(validateChart(removed)).toEqual([]);
    expect(removed.levels[0]?.shapes?.map((shape) => shape.kind)).toEqual(['wall']);
    expect(removeShape(club, ref(club, 'ground', 1)).levels[0]?.shapes?.map((shape) => shape.kind)).toEqual(['stage']);
    expect(Object.keys(removeShape(removed, ref(removed, 'ground', 0)).levels[0] ?? {})).toEqual(['id', 'name', 'sections', 'areas', 'tables']);
  });

  it('rename renames a section, an area and a table', () => {
    const chart = rename(rename(rename(sample('club-12'), 'S1', 'Pit'), 'GA1', 'Standing'), 'T1', 'Table One');
    expect(validateChart(chart)).toEqual([]);
    expect([sectionsOf(chart)[0]?.name, chart.levels[0]?.areas?.[0]?.name, chart.levels[0]?.tables?.[0]?.name]).toEqual(['Pit', 'Standing', 'Table One']);
  });

  it('setEntrance sets the entrance of a section, an area and a table, and null takes one away', () => {
    const club = sample('club-12');
    const chart = setEntrance(setEntrance(setEntrance(club, 'T1', 'Door 9'), 'GA1', 'Door 3'), 'S1', null);
    expect(validateChart(chart)).toEqual([]);
    expect(chart.levels[0]?.tables?.[0]?.entrance).toBe('Door 9');
    expect(chart.levels[0]?.areas?.[0]?.entrance).toBe('Door 3');
    expect(Object.keys(sectionsOf(chart)[0] ?? {})).not.toContain('entrance');
    expect(sectionsOf(setEntrance(club, 'S2', 'Stair B'))[1]?.entrance).toBe('Stair B');
  });

  it('setCapacity sets the capacity of a standing area', () => {
    const chart = setCapacity(sample('club-12'), 'GA1', 120);
    expect(validateChart(chart)).toEqual([]);
    expect(chart.levels[0]?.areas?.[0]?.capacity).toBe(120);
  });

  it('updateCategory changes the name and the colour of a category, or one of them', () => {
    const club = sample('club-12');
    const both = updateCategory(club, 'A', { name: 'Seated, front', color: '#0A0B0C' });
    expect(validateChart(both)).toEqual([]);
    expect(both.categories[0]).toEqual({ id: 'A', name: 'Seated, front', color: '#0A0B0C' });
    expect(updateCategory(club, 'B', { color: '#111111' }).categories[1]).toEqual({ id: 'B', name: 'Standing', color: '#111111' });
    expect(updateCategory(club, 'B', { name: 'Floor' }).categories[1]).toEqual({ id: 'B', name: 'Floor', color: '#D29922' });
  });

  it('renameChart renames the chart, and setUnits changes its units and no coordinate', () => {
    const club = sample('club-12');
    const named = renameChart(club, 'The Club');
    expect(validateChart(named)).toEqual([]);
    expect(named.name).toBe('The Club');
    const centimetres = setUnits(club, 'cm');
    expect(validateChart(centimetres)).toEqual([]);
    expect(centimetres.units).toBe('cm');
    expect(centimetres.levels).toBe(club.levels);
    expect(seat(centimetres, 'S1-A-1')).toMatchObject({ x: 1, y: 4 });
  });

  it('shapeRefs gives a reference to each shape of a level, and a reference names the shape it was read from, never the one now in its place', () => {
    const square = (label: string) => ({ kind: 'decor' as const, label, points: SQUARE });
    let chart = sample('club-12');
    for (const label of ['Bar', 'Plant', 'Bar']) chart = addShape(chart, 'ground', square(label));
    const refs = shapeRefs(chart, 'ground');
    expect(refs.map((item) => [item.levelId, item.index, item.shape.label ?? item.shape.kind])).toEqual([
      ['ground', 0, 'stage'],
      ['ground', 1, 'Bar'],
      ['ground', 2, 'Plant'],
      ['ground', 3, 'Bar'],
    ]);
    for (const [index, item] of refs.entries()) expect(item.shape).toBe(chart.levels[0]?.shapes?.[index]);
    const bar = refs[1] as ShapeRef;
    const withoutStage = removeShape(chart, refs[0] as ShapeRef);
    // The held reference's place now holds Plant: using it is refused, and Plant stays.
    expect(thrown(() => removeShape(withoutStage, bar), 'removeShape of a reference read before').code).toBe('not_found');
    expect(thrown(() => moveShape(withoutStage, bar, 1, 1), 'moveShape of a reference read before').code).toBe('not_found');
    expect(withoutStage.levels[0]?.shapes?.map((shape) => shape.label)).toEqual(['Bar', 'Plant', 'Bar']);
    // Read again, the references name what is there now; an edit of something else keeps a reference good.
    const again = shapeRefs(withoutStage, 'ground');
    expect(removeShape(withoutStage, again[0] as ShapeRef).levels[0]?.shapes?.map((shape) => shape.label)).toEqual(['Plant', 'Bar']);
    expect(moveShape(relabel(withoutStage, 'S1-A', 'AA'), again[1] as ShapeRef, 0, 1).levels[0]?.shapes?.[1]?.points[0]).toEqual([0, 11]);
    // A moved shape is a new object: the reference read before the move names the shape of the chart before it, as an undo brings back.
    const moved = moveShape(chart, bar, 1, 0);
    expect(thrown(() => moveShape(moved, bar, 1, 0)).code).toBe('not_found');
    expect(moveShape(moved, ref(moved, 'ground', 1), 1, 0).levels[0]?.shapes?.[1]?.points[0]).toEqual([2, 10]);
    expect(moveShape(chart, bar, 1, 0).levels[0]?.shapes?.[1]?.points[0]).toEqual([1, 10]);
    expect(shapeRefs(addLevel(chart, { id: 'upper', name: 'Upper' }), 'upper')).toEqual([]);
  });

  it('setOwnCategory gives rows and seats a category of their own, and null takes it away so that they inherit again', () => {
    const club = sample('club-12');
    const chart = setOwnCategory(club, ['S1-A', 'S1-B-1', 'T1-2'], 'B');
    expect(validateChart(chart)).toEqual([]);
    const stalls = sectionsOf(chart)[0] as Section;
    expect(stalls.rows[0]?.category).toBe('B');
    expect(seatCategory(stalls.rows[0]?.seats[2] as Seat, stalls.rows[0], stalls)).toBe('B');
    expect(seat(chart, 'S1-B-1')?.category).toBe('B');
    expect(seat(chart, 'T1-2')?.category).toBe('B');
    expect(seat(chart, 'S1-B-2')?.category).toBeUndefined();
    const cleared = setOwnCategory(chart, ['S1-A', 'S1-B-1', 'T1-2'], null);
    expect(validateChart(cleared)).toEqual([]);
    expect(Object.keys(sectionsOf(cleared)[0]?.rows[0] ?? {})).not.toContain('category');
    expect(Object.keys(seat(cleared, 'S1-B-1') ?? {})).not.toContain('category');
    expect(Object.keys(seat(cleared, 'T1-2') ?? {})).not.toContain('category');
    expect(cleared).toEqual(club);
  });

  it('a seat given its own category by an import can be given back to its section, and the category removed', () => {
    const list = [
      { section: 'Stalls', row: 'A', seat: '1', category: 'Front' },
      { section: 'Stalls', row: 'A', seat: '2', category: 'Back' },
    ];
    const imported = chartFromSeatList('Hall', list, { seatPitch: 1, rowPitch: 1 });
    expect(seat(imported, 'S1-R1-2')?.category).toBe('C2');
    expect(thrown(() => removeCategory(imported, 'C2')).code).toBe('in_use');
    expect(thrown(() => setCategory(imported, 'S1-R1-2', 'C1')).code).toBe('invalid');
    const inherited = setOwnCategory(imported, ['S1-R1-2'], null);
    const removed = removeCategory(inherited, 'C2');
    expect(validateChart(removed)).toEqual([]);
    expect(removed.categories.map((category) => category.id)).toEqual(['C1']);
    expect(seatsOf(removed).map((item) => item.category)).toEqual([undefined, undefined]);
  });

  it('moves along y alone: seats, areas and shapes', () => {
    const club = sample('club-12');
    expect(seat(moveSeats(club, ['S1-A-1'], 0, 1), 'S1-A-1')).toMatchObject({ x: 1, y: 5 });
    expect(seat(moveItems(club, ['S1-A-1'], 0, -0.5), 'S1-A-1')).toMatchObject({ x: 1, y: 3.5 });
    expect(moveItems(club, ['GA1'], 0, 1).levels[0]?.areas?.[0]?.shape).toEqual([
      [0, 7],
      [8, 7],
      [8, 10],
      [0, 10],
    ]);
    expect(moveShape(club, ref(club, 'ground', 0), 0, 1).levels[0]?.shapes?.[0]?.points).toEqual([
      [0, 1],
      [8, 1],
      [8, 3],
      [0, 3],
    ]);
  });

  it('options with no decimals round nothing', () => {
    for (const options of [{}, { decimals: undefined }]) {
      expect(seat(moveSeats(sample('club-12'), ['S1-A-1'], 0.123, 0.456, options), 'S1-A-1'), JSON.stringify(options)).toMatchObject({ x: 1.123, y: 4.456 });
      expect(moveItems(sample('club-12'), ['GA1'], 0.123, 0, options).levels[0]?.areas?.[0]?.shape[0]).toEqual([0.123, 6]);
    }
  });

  it('a rows spec or a numbering with a misspelt key is refused, not read as if the key were absent', () => {
    const club = sample('club-12');
    const spec = { ...ROWS, origin: [1.3, 12.4] as [number, number], rows: 1, seatsPerRow: 3, seatPitch: 1.25 };
    const misspelt = { ...spec, decimals: undefined, decimal: 2 } as unknown as RowsSpec;
    const error = thrown(() => addSection(club, 'ground', BALCONY, misspelt), 'a misspelt decimals');
    expect(error.code).toBe('invalid');
    expect(error.message).toMatch(/"decimal"/);
    expect(addSection(club, 'ground', BALCONY, { ...spec, decimals: 2 }).levels[0]?.sections?.[2]?.rows[0]?.seats.map((item) => item.x)).toEqual([1.3, 2.55, 3.8]);
    const lettered = { ...spec, rows: 2, rowLabels: { kind: 'letter', start: 'H', skips: ['I'] } } as unknown as RowsSpec;
    const skip = thrown(() => addSection(club, 'ground', BALCONY, lettered), 'a misspelt skip');
    expect(skip.code).toBe('invalid');
    expect(skip.message).toMatch(/"skips"/);
    const rows = addSection(club, 'ground', BALCONY, { ...spec, rows: 2, rowLabels: { kind: 'letter', start: 'H', skip: ['I'] } }).levels[0]?.sections?.[2]?.rows;
    expect(rows?.map((row) => row.label)).toEqual(['H', 'J']);
  });
});

describe('what an operation refuses', () => {
  const club = sample('club-12');

  it('a target that does not exist is not_found', () => {
    const calls: [string, () => unknown][] = [
      ['addSection to a level', () => addSection(club, 'nowhere', BALCONY, ROWS)],
      ['addArea to a level', () => addArea(club, 'nowhere', { id: 'GA2', name: 'Terrace', capacity: 4, defaultCategory: 'B', shape: SQUARE })],
      ['addTable to a level', () => addTable(club, 'nowhere', TABLE)],
      ['addShape to a level', () => addShape(club, 'nowhere', { kind: 'decor', points: SQUARE })],
      ['addSection naming a category', () => addSection(club, 'ground', { ...BALCONY, defaultCategory: 'Z' }, ROWS)],
      ['addArea naming a category', () => addArea(club, 'ground', { id: 'GA2', name: 'Terrace', capacity: 4, defaultCategory: 'Z', shape: SQUARE })],
      ['addTable naming a category', () => addTable(club, 'ground', { ...TABLE, defaultCategory: 'Z' })],
      ['removeCategory', () => removeCategory(club, 'Z')],
      ['setCategory of a place', () => setCategory(club, 'S7', 'A')],
      ['setCategory to a category', () => setCategory(club, 'S1', 'Z')],
      ['setFlags', () => setFlags(club, ['S1-A-3', 'S1-A-9'], [])],
      ['relabel', () => relabel(club, 'S1-Z', 'Z')],
      ['moveSeats', () => moveSeats(club, ['S1-A-9'], 1, 1)],
      ['removeItems', () => removeItems(club, ['S1-A-1', 'S1-A-9'])],
      ['moveItems', () => moveItems(club, ['S1', 'S1-A-9'], 1, 1)],
      ['moveShape on a level', () => moveShape(club, { ...ref(club, 'ground', 0), levelId: 'nowhere' }, 1, 1)],
      ['moveShape past the last shape', () => moveShape(club, { ...ref(club, 'ground', 0), index: 1 }, 1, 1)],
      ['removeShape past the last shape', () => removeShape(club, { ...ref(club, 'ground', 0), index: 5 })],
      ['removeShape on a level with no shape', () => removeShape(addLevel(club, { id: 'upper', name: 'Upper' }), { ...ref(club, 'ground', 0), levelId: 'upper' })],
      ['rename', () => rename(club, 'S7', 'Pit')],
      ['setEntrance', () => setEntrance(club, 'S7', 'Door 7')],
      ['setCapacity', () => setCapacity(club, 'GA7', 10)],
      ['updateCategory', () => updateCategory(club, 'Z', { name: 'Box' })],
      ['setOwnCategory of an id nothing has', () => setOwnCategory(club, ['S1-A', 'S1-Z'], 'B')],
      ['setOwnCategory to a category the chart does not have', () => setOwnCategory(club, ['S1-A'], 'Z')],
      ['moveShape of a reference whose shape is not the one in its place', () => moveShape(club, { ...ref(club, 'ground', 0), shape: { kind: 'stage', points: SQUARE } }, 1, 1)],
    ];
    for (const [name, call] of calls) expect(thrown(call, name).code, name).toBe('not_found');
    // A place past the last shape says so, and one that holds another shape says that.
    expect(thrown(() => removeShape(club, { ...ref(club, 'ground', 0), index: 5 })).message).toMatch(/none at the place 5/);
    expect(thrown(() => removeShape(club, { ...ref(club, 'ground', 0), shape: { kind: 'wall', points: SQUARE } })).message).toMatch(/another shape/);
    // It says to find the reference by its shape object: one read again at the same place may name another shape.
    expect(thrown(() => moveShape(club, { ...ref(club, 'ground', 0), shape: { kind: 'wall', points: SQUARE } }, 1, 1)).message).toMatch(/by its shape object .*not by its place$/);
  });

  it('an id the chart uses already is in_use, and so is a category id', () => {
    const withS9 = addSection(club, 'ground', BALCONY, ROWS);
    // The table T1 under another id: its seats keep the ids T1-1 and T1-2, and T1 is free.
    const renamed = structuredClone(club) as Chart;
    const table = renamed.levels[0]?.tables?.[0];
    if (table) table.id = 'TT';
    const calls: [string, () => unknown][] = [
      ['addLevel', () => addLevel(club, { id: 'S1', name: 'Upper' })],
      ['addCategory', () => addCategory(club, { id: 'B', name: 'Box', color: '#8250DF' })],
      ['addSection of a table id', () => addSection(club, 'ground', { ...BALCONY, id: 'T1' }, ROWS)],
      ['addSection whose rows take ids in use', () => addSection(withS9, 'ground', { ...BALCONY, id: 'S10', name: 'Gallery' }, ROWS)],
      ['addSection whose rows take its own id', () => addSection(club, 'ground', { ...BALCONY, id: 'S9-R2' }, ROWS)],
      ['addArea', () => addArea(club, 'ground', { id: 'ground', name: 'Terrace', capacity: 4, defaultCategory: 'B', shape: SQUARE })],
      ['addTable of an area id', () => addTable(club, 'ground', { ...TABLE, id: 'GA1' })],
      ['addTable whose seats take ids in use', () => addTable(renamed, 'ground', { ...TABLE, id: 'T1', chairs: 2 })],
    ];
    for (const [name, call] of calls) expect(thrown(call, name).code, name).toBe('in_use');
    expect(thrown(() => addTable(renamed, 'ground', { ...TABLE, id: 'T1', chairs: 2 })).message).toMatch(/"T1-1"/);
    expect(thrown(() => addSection(withS9, 'ground', { ...BALCONY, id: 'S10', name: 'Gallery' }, ROWS)).message).toMatch(/"S9-R1"/);
  });

  it('a category is in use while a row, a seat in a row, a table or a seat at a table names it, each alone', () => {
    /** club-12 with a category Z, which only what `name` changes names. */
    const namedBy = (name: (chart: Chart) => void): Chart => {
      const chart = structuredClone(addCategory(club, { id: 'Z', name: 'Box', color: '#8250DF' })) as Chart;
      name(chart);
      expect(validateChart(chart)).toEqual([]);
      return chart;
    };
    const level = (chart: Chart) => chart.levels[0] as Chart['levels'][number];
    const users: [string, Chart][] = [
      ['a row', namedBy((chart) => Object.assign(level(chart).sections?.[0]?.rows[0] ?? {}, { category: 'Z' }))],
      ['a seat in a row', namedBy((chart) => Object.assign(level(chart).sections?.[0]?.rows[0]?.seats[0] ?? {}, { category: 'Z' }))],
      ['a table', namedBy((chart) => Object.assign(level(chart).tables?.[0] ?? {}, { defaultCategory: 'Z' }))],
      ['a seat at a table', namedBy((chart) => Object.assign(level(chart).tables?.[0]?.seats[0] ?? {}, { category: 'Z' }))],
    ];
    for (const [name, chart] of users) {
      const error = thrown(() => removeCategory(chart, 'Z'), name);
      expect(error.code, name).toBe('in_use');
      expect(error.message, name).toMatch(name.startsWith('a seat') ? /seat/ : new RegExp(name.slice(2)));
    }
    expect(removeCategory(namedBy(() => undefined), 'Z').categories.map((category) => category.id)).toEqual(['A', 'B']);
  });

  it('a value the format does not take is invalid, and so is a target of the wrong kind', () => {
    const calls: [string, () => unknown][] = [
      ['emptyChart of a name that is not printable', () => emptyChart(' Venue', 'cm')],
      ['emptyChart of units', () => emptyChart('Venue', 'mm' as 'cm')],
      ['addLevel of an id', () => addLevel(club, { id: 'up stairs', name: 'Upper' })],
      ['addLevel of a key the format does not know', () => addLevel(club, { id: 'upper', name: 'Upper', sections: [] } as { id: string; name: string })],
      ['addCategory of a colour', () => addCategory(club, { id: 'C', name: 'Box', color: 'purple' })],
      ['addCategory of an ext', () => addCategory(club, { id: 'C', name: 'Box', color: '#8250DF', ext: { Note: 'x' } })],
      ['addSection of a name', () => addSection(club, 'ground', { ...BALCONY, name: '' }, ROWS)],
      ['addSection of an entrance', () => addSection(club, 'ground', { ...BALCONY, entrance: 'Door\n4' }, ROWS)],
      ['addSection of rows', () => addSection(club, 'ground', BALCONY, { ...ROWS, rows: 0 })],
      ['addArea of a capacity', () => addArea(club, 'ground', { id: 'GA2', name: 'Terrace', capacity: 0, defaultCategory: 'B', shape: SQUARE })],
      ['addArea of an outline', () => addArea(club, 'ground', { id: 'GA2', name: 'Terrace', capacity: 4, defaultCategory: 'B', shape: SQUARE.slice(0, 2) })],
      ['addTable of chairs', () => addTable(club, 'ground', { ...TABLE, chairs: 0 })],
      ['addTable of an entrance', () => addTable(club, 'ground', { ...TABLE, entrance: ' ' })],
      ['addShape of a kind', () => addShape(club, 'ground', { kind: 'door' as 'wall', points: SQUARE })],
      ['addShape of a point', () => addShape(club, 'ground', { kind: 'wall', points: [[0, 0], [1, Number.NaN], [1, 1]] })],
      ['setCategory of a row', () => setCategory(club, 'S1-A', 'A')],
      ['setFlags of a flag', () => setFlags(club, ['S1-A-3'], ['aisle' as 'companion'])],
      ['setFlags of a row', () => setFlags(club, ['S1-A'], [])],
      ['relabel of a label', () => relabel(club, 'S1-A-3', '3 ')],
      ['relabel of a section', () => relabel(club, 'S1', 'Pit')],
      ['moveSeats by a number that is not finite', () => moveSeats(club, ['S1-A-3'], Number.POSITIVE_INFINITY, 0)],
      // A string would be joined to the coordinate, not added to it.
      ['moveSeats by a dx that is not a number', () => moveSeats(club, ['S1-A-3'], '1' as unknown as number, 0)],
      ['moveSeats by a dy that is not a number', () => moveSeats(club, ['S1-A-3'], 0, '1' as unknown as number)],
      ['moveSeats past the coordinate ceiling', () => moveSeats(club, ['S1-A-3'], 10_000_000, 0)],
      ['moveSeats past the coordinate ceiling on y', () => moveSeats(club, ['S1-A-3'], 0, -10_000_005)],
      ['moveSeats of a table', () => moveSeats(club, ['T1'], 1, 1)],
      ['moveSeats to decimals the builders do not take', () => moveSeats(club, ['S1-A-3'], 1, 1, { decimals: 4 })],
      ['addLevel of a name', () => addLevel(club, { id: 'upper', name: '' })],
      ['addLevel of an ext', () => addLevel(club, { id: 'upper', name: 'Upper', ext: { 'two words': 1 } })],
      ['addCategory of a name', () => addCategory(club, { id: 'C', name: '', color: '#8250DF' })],
      ['addCategory of an ext string of 257 code points', () => addCategory(club, { id: 'C', name: 'Box', color: '#8250DF', ext: { note: '\u{1F600}'.repeat(257) } })],
      ['addSection of an ext', () => addSection(club, 'ground', { ...BALCONY, ext: { side: Number.NaN } }, ROWS)],
      ['addArea of an entrance', () => addArea(club, 'ground', { id: 'GA2', name: 'Terrace', entrance: ' Door', capacity: 4, defaultCategory: 'B', shape: SQUARE })],
      ['addTable of an ext', () => addTable(club, 'ground', { ...TABLE, ext: { list: [1] as unknown as string } })],
      ['addTable of a key it does not know', () => addTable(club, 'ground', { ...TABLE, entrnace: 'Door 6' } as typeof TABLE)],
      ['addShape of a label', () => addShape(club, 'ground', { kind: 'wall', label: '', points: SQUARE })],
      ['addShape of an ext', () => addShape(club, 'ground', { kind: 'wall', points: SQUARE, ext: { Plant: true } })],
      ['addShape of a key the format does not know', () => addShape(club, 'ground', { kind: 'wall', points: SQUARE, id: 'W1' } as unknown as Parameters<typeof addShape>[2])],
      ['setFlags of an id that is not a string', () => setFlags(club, [1 as unknown as string], [])],
      ['moveItems of a level', () => moveItems(club, ['ground'], 1, 1)],
      ['moveItems by a dx that is not a number', () => moveItems(club, ['GA1'], '1' as unknown as number, 0)],
      ['moveItems of an area past the coordinate ceiling', () => moveItems(club, ['GA1'], 0, 10_000_000)],
      ['moveItems to decimals the builders do not take', () => moveItems(club, ['S1'], 1, 1, { decimals: 1.5 })],
      // A misspelt option would otherwise round nothing, and say nothing.
      ['moveItems with an option it does not know', () => moveItems(club, ['S1'], 1, 1, { decimal: 2 } as unknown as { decimals?: number })],
      ['moveShape to a place that is not a whole number', () => moveShape(club, { ...ref(club, 'ground', 0), index: 0.5 }, 1, 1)],
      ['moveShape to a place below 0', () => moveShape(club, { ...ref(club, 'ground', 0), index: -1 }, 1, 1)],
      ['moveShape past the coordinate ceiling', () => moveShape(club, ref(club, 'ground', 0), -10_000_001, 0)],
      // A string would be joined to the coordinate, not added to it.
      ['moveShape by a dy that is not a number', () => moveShape(club, ref(club, 'ground', 0), 0, '1' as unknown as number)],
      ['removeShape of a reference that is not one', () => removeShape(club, null as unknown as ShapeRef)],
      ['removeShape of a reference without its shape', () => removeShape(club, { levelId: 'ground', index: 0 } as ShapeRef)],
      ['setOwnCategory of a section', () => setOwnCategory(club, ['S1'], 'B')],
      ['setOwnCategory of a table', () => setOwnCategory(club, ['T1'], 'B')],
      ['setOwnCategory to undefined, where null takes it away', () => setOwnCategory(club, ['S1-A'], undefined as unknown as null)],
      ['setOwnCategory of an id that is not a string', () => setOwnCategory(club, [7 as unknown as string], 'B')],
      ['addSection of a rows spec that is not an object', () => addSection(club, 'ground', BALCONY, null as unknown as RowsSpec)],
      ['addSection of seat numbering with a key it does not know', () => addSection(club, 'ground', BALCONY, { ...ROWS, seatLabels: { kind: 'number', start: 1, step: 1, skip: ['I'] } as unknown as RowsSpec['seatLabels'] })],
      ['addTable of chair numbering with a key it does not know', () => addTable(club, 'ground', { ...TABLE, seatLabels: { kind: 'number', start: 1, step: 1, steps: 2 } as unknown as typeof TABLE.seatLabels })],
      ['rename to a name that is not printable', () => rename(club, 'S1', '')],
      ['rename of a row', () => rename(club, 'S1-A', 'Front')],
      ['rename of a level', () => rename(club, 'ground', 'Floor')],
      ['setEntrance to an entrance that is not printable', () => setEntrance(club, 'S1', 'Door 1 ')],
      ['setEntrance to undefined, where null takes it away', () => setEntrance(club, 'S1', undefined as unknown as null)],
      ['setEntrance of a seat', () => setEntrance(club, 'S1-A-1', 'Door 1')],
      ['setCapacity of 0', () => setCapacity(club, 'GA1', 0)],
      ['setCapacity that is not whole', () => setCapacity(club, 'GA1', 1.5)],
      ['setCapacity above the ceiling of an area', () => setCapacity(club, 'GA1', 100_001)],
      ['setCapacity of a section', () => setCapacity(club, 'S1', 10)],
      ['updateCategory of a colour', () => updateCategory(club, 'A', { color: 'red' })],
      ['updateCategory of a name', () => updateCategory(club, 'A', { name: ' Seated' })],
      ['updateCategory of a key it does not change', () => updateCategory(club, 'A', { id: 'Q' } as unknown as { name?: string })],
      ['renameChart to a name that is not printable', () => renameChart(club, 'Club\n')],
      ['setUnits to units the format does not know', () => setUnits(club, 'mm' as 'cm')],
    ];
    for (const [name, call] of calls) expect(thrown(call, name).code, name).toBe('invalid');
    // Decimals the builders do not take are refused for what they are, and not for the coordinates they would give.
    expect(thrown(() => moveItems(club, ['S1'], 1, 1, { decimals: 4 })).message).toMatch(/^decimals/);
  });

  it('an ext string of 256 code points is taken, counted by code point and not by UTF-16 unit', () => {
    const chart = addCategory(club, { id: 'C', name: 'Box', color: '#8250DF', ext: { note: '\u{1F600}'.repeat(256) } });
    expect(validateChart(chart)).toEqual([]);
  });

  it('an EditorError is an Error with a name, a code and a message', () => {
    const error = thrown(() => removeCategory(club, 'A'));
    expect(error).toBeInstanceOf(Error);
    expect(error.name).toBe('EditorError');
    expect(error.message).toMatch(/S1/);
  });
});

describe('every operation', () => {
  /** Each operation once, with its arguments, on a chart of the shape of club-12 or mixed-floor. */
  const edits: [string, (chart: Chart) => Chart][] = [
    ['addLevel', (chart) => addLevel(chart, deepFreeze({ id: 'balcony', name: 'Balcony level', ext: { note: 'upstairs' } }))],
    ['addCategory', (chart) => addCategory(chart, deepFreeze({ id: 'Z', name: 'Box', color: '#8250DF', ext: { tier: 3 } }))],
    ['removeCategory', (chart) => removeCategory(addCategory(chart, { id: 'Z', name: 'Box', color: '#8250DF' }), 'Z')],
    ['addSection', (chart) => addSection(chart, chart.levels[0]?.id ?? '', deepFreeze({ ...BALCONY, entrance: 'Door 9', ext: { side: 'left' } }), deepFreeze({ ...ROWS }))],
    ['addArea', (chart) => addArea(chart, chart.levels[0]?.id ?? '', deepFreeze({ id: 'GA9', name: 'Terrace', capacity: 4, defaultCategory: 'A', shape: SQUARE, ext: { roof: false } }))],
    ['addTable', (chart) => addTable(chart, chart.levels[0]?.id ?? '', deepFreeze({ ...TABLE, id: 'T9', name: 'Table 9', ext: { fixed: true } }))],
    ['addShape', (chart) => addShape(chart, chart.levels[0]?.id ?? '', deepFreeze({ kind: 'decor' as const, points: SQUARE, ext: { plant: true } }))],
    ['setCategory of a section', (chart) => setCategory(chart, 'S1', 'B')],
    ['setCategory of an area', (chart) => setCategory(chart, 'GA1', 'A')],
    ['setCategory of a table', (chart) => setCategory(chart, 'T1', chart.levels[0]?.tables?.[0]?.defaultCategory === 'A' ? 'B' : 'A')],
    ['setFlags', (chart) => setFlags(chart, deepFreeze(seatsOf(chart).slice(-3).map((item) => item.id)), deepFreeze(['restricted_view' as const]))],
    ['relabel of a row', (chart) => relabel(chart, rowsOf(chart)[1]?.id ?? '', 'Second')],
    ['relabel of a seat', (chart) => relabel(chart, seatsOf(chart)[3]?.id ?? '', 'Fourth')],
    ['moveSeats', (chart) => moveSeats(chart, deepFreeze(seatsOf(chart).map((item) => item.id)), 1, 2)],
    ['removeItems', (chart) => removeItems(chart, deepFreeze([seatsOf(chart)[2]?.id ?? '', 'T1-1']))],
    ['moveItems', (chart) => moveItems(chart, deepFreeze(['S1', 'GA1', 'T1']), 1, 2, deepFreeze({ decimals: 2 }))],
    ['moveShape', (chart) => moveShape(chart, deepFreeze(ref(chart, chart.levels[0]?.id ?? '', 0)), 1, 1)],
    ['removeShape', (chart) => removeShape(chart, deepFreeze(ref(chart, chart.levels[0]?.id ?? '', 0)))],
    ['rename', (chart) => rename(chart, 'S1', 'Renamed')],
    ['setEntrance', (chart) => setEntrance(chart, 'GA1', 'Gate 9')],
    ['setEntrance to none', (chart) => setEntrance(chart, 'S1', null)],
    ['setCapacity', (chart) => setCapacity(chart, 'GA1', 77)],
    ['updateCategory', (chart) => updateCategory(chart, 'A', deepFreeze({ name: 'Renamed', color: '#000000' }))],
    ['renameChart', (chart) => renameChart(chart, 'Renamed')],
    ['setUnits', (chart) => setUnits(chart, chart.units === 'm' ? 'cm' : 'm')],
    ['setOwnCategory', (chart) => setOwnCategory(chart, deepFreeze([rowsOf(chart)[0]?.id ?? '', seatsOf(chart)[0]?.id ?? '']), 'B')],
  ];

  it('changes none of its arguments: each is frozen at every depth', () => {
    for (const name of ['club-12', 'mixed-floor']) {
      const original = sample(name);
      const frozen = deepFreeze(sample(name));
      for (const [label, edit] of edits) {
        const next = edit(frozen);
        expect(next, label).not.toBe(frozen);
        expect(frozen, label).toEqual(original);
      }
    }
  });

  /** Every `ext` of a chart, by the object that holds it. */
  function extsOf(chart: Chart): Map<string, Ext | undefined> {
    const found = new Map<string, Ext | undefined>([['chart', chart.ext]]);
    for (const category of chart.categories) found.set(`category ${category.id}`, category.ext);
    for (const level of chart.levels) {
      found.set(`level ${level.id}`, level.ext);
      for (const section of level.sections ?? []) {
        found.set(`section ${section.id}`, section.ext);
        for (const row of section.rows) {
          found.set(`row ${row.id}`, row.ext);
          for (const item of row.seats) found.set(`seat ${item.id}`, item.ext);
        }
      }
      for (const area of level.areas ?? []) found.set(`area ${area.id}`, area.ext);
      for (const table of level.tables ?? []) {
        found.set(`table ${table.id}`, table.ext);
        for (const item of table.seats) found.set(`seat ${item.id}`, item.ext);
      }
      (level.shapes ?? []).forEach((shape, index) => found.set(`shape ${level.id} ${index}`, shape.ext));
    }
    return found;
  }

  /** mixed-floor, with an ext on every kind of object, beside the ones of the chart, a seat and the area that it has. */
  function everywhere(): Chart {
    const chart = structuredClone(sample('mixed-floor')) as Chart;
    const level = chart.levels[0];
    const section = level?.sections?.[0];
    const table = level?.tables?.[0];
    const shape = level?.shapes?.[0];
    if (!level || !section || !table || !shape || !chart.categories[0] || !section.rows[0] || !table.seats[0]) throw new Error('mixed-floor is not what it was');
    chart.categories[0].ext = { kind: 'category' };
    level.ext = { kind: 'level' };
    section.ext = { kind: 'section' };
    section.rows[0].ext = { kind: 'row' };
    table.ext = { kind: 'table' };
    table.seats[0].ext = { kind: 'seat at a table' };
    shape.ext = { kind: 'shape' };
    return chart;
  }

  it('drops no ext it did not edit, at any depth', () => {
    const plain = sample('mixed-floor');
    expect(plain.ext).toEqual({ source: 'hand-drawn' });
    expect(plain.levels[0]?.areas?.[0]?.ext).toEqual({ covered: true });
    expect(seat(plain, 'S1-2-8')?.ext).toEqual({ sightline: 0.8 });
    const chart = everywhere();
    expect(validateChart(chart)).toEqual([]);
    const before = extsOf(chart);
    expect([...before.values()].filter((ext) => ext !== undefined)).toHaveLength(10);
    for (const [label, edit] of edits) {
      const after = extsOf(edit(chart));
      for (const [holder, ext] of before) if (after.has(holder)) expect(after.get(holder), `${label}: ${holder}`).toEqual(ext);
    }
  });

  it('keeps the ext of the seat it edits, and the ext it is given with what it adds', () => {
    const chart = everywhere();
    expect(seat(setFlags(chart, ['S1-2-8'], []), 'S1-2-8')?.ext).toEqual({ sightline: 0.8 });
    expect(seat(relabel(chart, 'S1-2-8', 'Eight'), 'S1-2-8')?.ext).toEqual({ sightline: 0.8 });
    expect(seat(moveSeats(chart, ['T1-1'], 1, 1), 'T1-1')?.ext).toEqual({ kind: 'seat at a table' });
    expect(relabel(chart, 'S1-1', 'Front').levels[0]?.sections?.[0]?.rows[0]?.ext).toEqual({ kind: 'row' });
    expect(setCategory(chart, 'T1', 'A').levels[0]?.tables?.[0]?.ext).toEqual({ kind: 'table' });
    expect(moveItems(chart, ['GA1'], 1, 1).levels[0]?.areas?.[0]?.ext).toEqual({ covered: true });
    expect(moveShape(chart, ref(chart, 'floor', 0), 1, 1).levels[0]?.shapes?.[0]?.ext).toEqual({ kind: 'shape' });
    expect(rename(chart, 'S1', 'Pit').levels[0]?.sections?.[0]?.ext).toEqual({ kind: 'section' });
    expect(setEntrance(chart, 'T1', 'Door 8').levels[0]?.tables?.[0]?.ext).toEqual({ kind: 'table' });
    expect(setCapacity(chart, 'GA1', 9).levels[0]?.areas?.[0]?.ext).toEqual({ covered: true });
    expect(updateCategory(chart, 'A', { color: '#000000' }).categories[0]?.ext).toEqual({ kind: 'category' });
    expect(renameChart(chart, 'Renamed').ext).toEqual({ source: 'hand-drawn' });
    expect(setUnits(chart, 'cm').ext).toEqual({ source: 'hand-drawn' });
    expect(seat(setOwnCategory(chart, ['S1-2-8'], null), 'S1-2-8')?.ext).toEqual({ sightline: 0.8 });
    expect(setOwnCategory(chart, ['S1-1'], 'A').levels[0]?.sections?.[0]?.rows[0]?.ext).toEqual({ kind: 'row' });
    for (const [label, edit] of edits.slice(0, 7)) {
      const added = [...extsOf(edit(chart))].filter(([holder]) => !extsOf(chart).has(holder) && !holder.startsWith('row') && !holder.startsWith('seat'));
      expect(added.map(([, ext]) => ext), label).not.toContain(undefined);
    }
  });

  it('keeps a copy of an ext it is given, which a later change to the object of the caller does not reach', () => {
    const ext: Ext = { tier: 1 };
    const chart = addCategory(sample('club-12'), { id: 'Z', name: 'Box', color: '#8250DF', ext });
    ext.tier = 2;
    expect(chart.categories[2]?.ext).toEqual({ tier: 1 });
  });

  it('gives back the chart it was given when there is nothing to do', () => {
    const club = sample('club-12');
    expect(setFlags(club, [], ['wheelchair'])).toBe(club);
    expect(moveSeats(club, [], 1, 1)).toBe(club);
    expect(removeItems(club, [])).toBe(club);
    expect(moveItems(club, [], 1, 1)).toBe(club);
  });

  it('gives back the chart it was given when it would change no value, so that a history gets no empty step', () => {
    const club = sample('club-12');
    const same: [string, Chart][] = [
      ['setCategory to the category it has', setCategory(club, 'S1', 'A')],
      ['setFlags to the flags it has', setFlags(club, ['S1-A-1'], ['wheelchair'])],
      ['relabel to the label it has', relabel(club, 'S1-A', 'A')],
      ['moveSeats by nothing', moveSeats(club, ['S1-A-1'], 0, 0)],
      ['moveItems by nothing', moveItems(club, ['S1', 'GA1', 'T1'], 0, 0)],
      ['moveItems by less than its decimals round to', moveItems(club, ['S1-A-1', 'GA1'], 0.001, -0.001, { decimals: 2 })],
      ['moveShape by nothing', moveShape(club, ref(club, 'ground', 0), 0, 0)],
      ['rename to the name it has', rename(club, 'T1', 'Table 1')],
      ['setEntrance to the entrance it has', setEntrance(club, 'S1', 'Door 1')],
      ['setEntrance to none where there is none', setEntrance(club, 'T1', null)],
      ['setCapacity to the capacity it has', setCapacity(club, 'GA1', 2)],
      ['updateCategory to what it is', updateCategory(club, 'A', { name: 'Seated', color: '#1F6FEB' })],
      ['updateCategory of nothing', updateCategory(club, 'A', {})],
      ['renameChart to the name it has', renameChart(club, 'Sample Club')],
      ['setUnits to the units it has', setUnits(club, 'm')],
      ['setOwnCategory to none where there is none', setOwnCategory(club, ['S1-A', 'S1-A-1', 'T1-1'], null)],
    ];
    for (const [name, next] of same) expect(next, name).toBe(club);
    const owned = setOwnCategory(club, ['S1-A', 'T1-1'], 'B');
    expect(setOwnCategory(owned, ['S1-A', 'T1-1'], 'B'), 'setOwnCategory to the category it has').toBe(owned);
    // The flags of S1-B-1 are none, and of S1-A-1 the wheelchair: only the seat whose flags change is a new object.
    const flagged = setFlags(club, ['S1-A-1', 'S1-B-1'], ['wheelchair']);
    expect(seat(flagged, 'S1-A-1')).toBe(seat(club, 'S1-A-1'));
    expect(seat(flagged, 'S1-B-1')).not.toBe(seat(club, 'S1-B-1'));
    expect(setFlags(club, ['S1-B-1', 'S1-B-2'], [])).toBe(club);
  });
});

describe('the code of the editor', () => {
  it('reads no clock, no randomness and no network', () => {
    const folder = new URL('./', import.meta.url);
    const sources = readdirSync(folder).filter((name) => name.endsWith('.ts') && !name.endsWith('.test.ts'));
    expect(sources.sort()).toEqual(['csv.ts', 'history.ts', 'index.ts', 'ops.ts', 'serialize.ts']);
    for (const name of sources) {
      const text = readFileSync(new URL(name, folder), 'utf8');
      expect(text, name).not.toMatch(/\bDate\b|Math\.random|performance|crypto|fetch\(|XMLHttpRequest|WebSocket|setTimeout|setInterval|import\(/);
    }
  });
});

describe('a chart of 30,000 seats', () => {
  const arena = deepFreeze(generateArena());
  const sections = arena.levels[0]?.sections ?? [];
  const first = sections[0] as Section;
  const seatId = first.rows[3]?.seats[7]?.id ?? '';

  it('an edit of one seat leaves every other section, row, area and shape the object it was', () => {
    const edited = [setFlags(arena, [seatId], ['restricted_view']), relabel(arena, seatId, '99'), moveSeats(arena, [seatId], 10, 0), setOwnCategory(arena, [seatId], 'UPPER')];
    for (const next of edited) {
      const level = next.levels[0];
      const after = level?.sections ?? [];
      expect(after).toHaveLength(100);
      expect(after[0]).not.toBe(first);
      for (let index = 1; index < after.length; index += 1) expect(after[index]).toBe(sections[index]);
      after[0]?.rows.forEach((row, index) => (index === 3 ? expect(row).not.toBe(first.rows[3]) : expect(row).toBe(first.rows[index])));
      after[0]?.rows[3]?.seats.forEach((item, index) => (index === 7 ? expect(item).not.toBe(first.rows[3]?.seats[7]) : expect(item).toBe(first.rows[3]?.seats[index])));
      expect(level?.areas).toBe(arena.levels[0]?.areas);
      expect(level?.shapes).toBe(arena.levels[0]?.shapes);
      expect(next.categories).toBe(arena.categories);
    }
  });

  it('an edit of one section leaves every other section, the area, the shapes and the categories the objects they were', () => {
    expect(first.defaultCategory).toBe('LOWER');
    const edited = [
      setCategory(arena, first.id, 'UPPER'),
      rename(arena, first.id, 'One'),
      setEntrance(arena, first.id, 'Gate 1'),
      moveItems(arena, [first.id], 10, 0),
    ];
    for (const next of edited) {
      const level = next.levels[0];
      const after = level?.sections ?? [];
      expect(after[0]).not.toBe(first);
      for (let index = 1; index < after.length; index += 1) expect(after[index]).toBe(sections[index]);
      expect(level?.areas).toBe(arena.levels[0]?.areas);
      expect(level?.shapes).toBe(arena.levels[0]?.shapes);
      expect(next.categories).toBe(arena.categories);
    }
  });

  it('a removal of one seat, and a move of the area or of a shape, leave what they did not touch the objects they were', () => {
    const removed = removeItems(arena, [seatId]);
    const after = removed.levels[0]?.sections ?? [];
    for (let index = 1; index < after.length; index += 1) expect(after[index]).toBe(sections[index]);
    after[0]?.rows.forEach((row, index) => (index === 3 ? expect(row.seats).toHaveLength(19) : expect(row).toBe(first.rows[index])));
    const kept = first.rows[3]?.seats.filter((item) => item.id !== seatId) ?? [];
    after[0]?.rows[3]?.seats.forEach((item, index) => expect(item).toBe(kept[index]));
    for (const next of [moveItems(arena, ['floor'], 1, 1), moveShape(arena, ref(arena, 'arena', 0), 1, 1)]) {
      expect(next.levels[0]?.sections).toBe(sections);
      expect(next.categories).toBe(arena.categories);
    }
    expect(moveItems(arena, ['floor'], 1, 1).levels[0]?.shapes).toBe(arena.levels[0]?.shapes);
    expect(moveShape(arena, ref(arena, 'arena', 0), 1, 1).levels[0]?.areas).toBe(arena.levels[0]?.areas);
  });

  it('a section added to it leaves the sections that were there the objects they were', () => {
    const next = addSection(arena, 'arena', { id: 'S999', name: 'Extra', defaultCategory: 'FLOOR' }, { ...ROWS, idPrefix: 'S999', rows: 1, seatsPerRow: 1, decimals: 0 });
    const after = next.levels[0]?.sections ?? [];
    expect(after).toHaveLength(101);
    for (let index = 0; index < 100; index += 1) expect(after[index]).toBe(sections[index]);
  });
});

describe('a refusal names the argument it refuses', () => {
  const club = sample('club-12');
  const LETTERS = { kind: 'letter', start: 'A' } as const;
  const NUMBERS = { kind: 'number', start: 1, step: 1 } as const;
  const rows = (change: Record<string, unknown>): RowsSpec => ({ ...ROWS, ...change }) as RowsSpec;
  const withS9 = addSection(club, 'ground', BALCONY, ROWS);
  const list = [{ section: 'Stalls', row: 'A', seat: '1' }];

  it('by its path in the arguments of the edit, where the edit knows which one it is', () => {
    const calls: [string, () => unknown, string][] = [
      ['emptyChart, name', () => emptyChart('', 'cm'), 'name'],
      ['emptyChart, units', () => emptyChart('Hall', 'ft' as 'cm'), 'units'],
      ['renameChart', () => renameChart(club, ''), 'name'],
      ['setUnits', () => setUnits(club, 'ft' as 'cm'), 'units'],
      ['addLevel, an id in use', () => addLevel(club, { id: 'S1', name: 'Upper' }), 'level.id'],
      ['addLevel, an id that is none', () => addLevel(club, { id: 'a b', name: 'Upper' }), 'level.id'],
      ['addLevel, a name', () => addLevel(club, { id: 'L9', name: '' }), 'level.name'],
      ['addLevel, a key it does not take', () => addLevel(club, { id: 'L9', name: 'Upper', floor: 2 } as never), 'level.floor'],
      ['addCategory, an id in use', () => addCategory(club, { id: 'A', name: 'Again', color: '#000000' }), 'category.id'],
      ['addCategory, a name', () => addCategory(club, { id: 'Z', name: '', color: '#000000' }), 'category.name'],
      ['addCategory, a colour', () => addCategory(club, { id: 'Z', name: 'Box', color: 'red' }), 'category.color'],
      ['updateCategory, a colour', () => updateCategory(club, 'A', { color: 'red' }), 'patch.color'],
      ['updateCategory, a key it does not take', () => updateCategory(club, 'A', { colour: '#000000' } as never), 'patch.colour'],
      ['updateCategory, a category the chart has not', () => updateCategory(club, 'Z', { name: 'Box' }), 'id'],
      ['removeCategory, one in use', () => removeCategory(club, 'A'), 'id'],
      ['addSection, a level the chart has not', () => addSection(club, 'roof', BALCONY, ROWS), 'levelId'],
      ['addSection, an id in use', () => addSection(club, 'ground', { ...BALCONY, id: 'S1' }, ROWS), 'section.id'],
      ['addSection, a name', () => addSection(club, 'ground', { ...BALCONY, name: '' }, ROWS), 'section.name'],
      ['addSection, an entrance', () => addSection(club, 'ground', { ...BALCONY, entrance: ' ' }, ROWS), 'section.entrance'],
      ['addSection, a category the chart has not', () => addSection(club, 'ground', { ...BALCONY, defaultCategory: 'Z' }, ROWS), 'section.defaultCategory'],
      ['addSection, a key of the rows it does not take', () => addSection(club, 'ground', BALCONY, rows({ decimal: 2 })), 'rows.decimal'],
      ['addSection, a key of a numbering it does not take', () => addSection(club, 'ground', BALCONY, rows({ rowLabels: { ...LETTERS, skips: ['I'] } })), 'rows.rowLabels.skips'],
      ['addSection, a letter to skip that is two', () => addSection(club, 'ground', BALCONY, rows({ rowLabels: { ...LETTERS, skip: ['AB'] } })), 'rows.rowLabels.skip'],
      ['addSection, a step of 3', () => addSection(club, 'ground', BALCONY, rows({ seatLabels: { ...NUMBERS, step: 3 } })), 'rows.seatLabels.step'],
      ['addSection, a letter rule from 1', () => addSection(club, 'ground', BALCONY, rows({ rowLabels: { kind: 'letter', start: '1' } })), 'rows.rowLabels.start'],
      ['addSection, a number rule from 0', () => addSection(club, 'ground', BALCONY, rows({ seatLabels: { ...NUMBERS, start: 0 } })), 'rows.seatLabels.start'],
      ['addSection, ids the prefix makes that the chart has', () => addSection(withS9, 'ground', { ...BALCONY, id: 'S10', name: 'Gallery' }, ROWS), 'rows.idPrefix'],
      ['addSection, a number of rows', () => addSection(club, 'ground', BALCONY, rows({ rows: 0 })), 'rows.rows'],
      ['addSection, seats in a row', () => addSection(club, 'ground', BALCONY, rows({ seatsPerRow: 1.5 })), 'rows.seatsPerRow'],
      ['addSection, a seat pitch', () => addSection(club, 'ground', BALCONY, rows({ seatPitch: 0 })), 'rows.seatPitch'],
      ['addSection, a row pitch', () => addSection(club, 'ground', BALCONY, rows({ rowPitch: -1 })), 'rows.rowPitch'],
      ['addSection, an angle', () => addSection(club, 'ground', BALCONY, rows({ angle: Number.NaN })), 'rows.angle'],
      ['addSection, an origin', () => addSection(club, 'ground', BALCONY, rows({ origin: [0] })), 'rows.origin'],
      ['addSection, a rank', () => addSection(club, 'ground', BALCONY, rows({ rank: 0 })), 'rows.rank'],
      ['addSection, decimals', () => addSection(club, 'ground', BALCONY, rows({ decimals: 4 })), 'rows.decimals'],
      ['addSection, a prefix that makes no id', () => addSection(club, 'ground', BALCONY, rows({ idPrefix: 'a b' })), 'rows.idPrefix'],
      ['addSection, a refusal of the spec as a whole', () => addSection(club, 'ground', BALCONY, rows({ rows: 500, seatsPerRow: 500 })), 'rows'],
      // A numbering rule refused as a whole, by its count and not by one part: it is the rule that is named.
      ['addSection, a count-down of the seats that falls below 1', () => addSection(club, 'ground', BALCONY, rows({ seatLabels: { kind: 'number', start: 3, step: -1 } })), 'rows.seatLabels'],
      ['addSection, a count-down of the rows that falls below 1', () => addSection(club, 'ground', BALCONY, rows({ rowLabels: { kind: 'number', start: 2, step: -2 } })), 'rows.rowLabels'],
      // A count above every list of labels a chart holds is the count's fault, not the rule's.
      ['addSection, more rows than any list of labels', () => addSection(club, 'ground', BALCONY, rows({ rows: MOST_LABELS + 1 })), 'rows.rows'],
      ['addSection, more seats in a row than any list of labels', () => addSection(club, 'ground', BALCONY, rows({ seatsPerRow: MOST_LABELS + 1 })), 'rows.seatsPerRow'],
      ['addArea, a capacity', () => addArea(club, 'ground', { id: 'GA9', name: 'Pit', capacity: 0, defaultCategory: 'B', shape: SQUARE }), 'area.capacity'],
      ['addArea, an outline of two corners', () => addArea(club, 'ground', { id: 'GA9', name: 'Pit', capacity: 5, defaultCategory: 'B', shape: SQUARE.slice(0, 2) }), 'area.shape'],
      ['addArea, a corner that is none', () => addArea(club, 'ground', { id: 'GA9', name: 'Pit', capacity: 5, defaultCategory: 'B', shape: [[0, 0], [1, Number.NaN], [1, 1]] }), 'area.shape.1'],
      ['addTable, a key it does not take', () => addTable(club, 'ground', { id: 'T9', name: 'Nine', defaultCategory: 'A', centre: [0, 0], chairs: 4, radius: 1, seatLabels: NUMBERS, rank: 1, seats: 4 } as never), 'table.seats'],
      ['addTable, a step of 3', () => addTable(club, 'ground', { id: 'T9', name: 'Nine', defaultCategory: 'A', centre: [0, 0], chairs: 4, radius: 1, seatLabels: { ...NUMBERS, step: 3 }, rank: 1 } as never), 'table.seatLabels.step'],
      ['addTable, an entrance', () => addTable(club, 'ground', { id: 'T9', name: 'Nine', defaultCategory: 'A', centre: [0, 0], chairs: 4, radius: 1, seatLabels: NUMBERS, rank: 1, entrance: ' ' }), 'table.entrance'],
      ['addTable, chairs', () => addTable(club, 'ground', { id: 'T9', name: 'Nine', defaultCategory: 'A', centre: [0, 0], chairs: 0, radius: 1, seatLabels: NUMBERS, rank: 1 }), 'table.chairs'],
      ['addTable, a radius', () => addTable(club, 'ground', { id: 'T9', name: 'Nine', defaultCategory: 'A', centre: [0, 0], chairs: 4, radius: 0, seatLabels: NUMBERS, rank: 1 }), 'table.radius'],
      ['addTable, a centre', () => addTable(club, 'ground', { id: 'T9', name: 'Nine', defaultCategory: 'A', centre: [0, Number.NaN], chairs: 4, radius: 1, seatLabels: NUMBERS, rank: 1 }), 'table.centre'],
      ['addTable, a name', () => addTable(club, 'ground', { id: 'T9', name: '', defaultCategory: 'A', centre: [0, 0], chairs: 4, radius: 1, seatLabels: NUMBERS, rank: 1 }), 'table.name'],
      ['addTable, an id that is none', () => addTable(club, 'ground', { id: 'a b', name: 'Nine', defaultCategory: 'A', centre: [0, 0], chairs: 4, radius: 1, seatLabels: NUMBERS, rank: 1 }), 'table.id'],
      ['addTable, an id in use', () => addTable(club, 'ground', { id: 'T1', name: 'Nine', defaultCategory: 'A', centre: [0, 0], chairs: 4, radius: 1, seatLabels: NUMBERS, rank: 1 }), 'table.id'],
      ['addShape, a kind', () => addShape(club, 'ground', { kind: 'pillar' as 'stage', points: SQUARE }), 'shape.kind'],
      ['addShape, a label', () => addShape(club, 'ground', { kind: 'stage', label: ' ', points: SQUARE }), 'shape.label'],
      ['rename, a name', () => rename(club, 'S1', ''), 'name'],
      ['rename, a target the chart has not', () => rename(club, 'S99', 'Gallery'), 'targetId'],
      ['rename, a target of another kind', () => rename(club, 'S1-A', 'Gallery'), 'targetId'],
      ['setEntrance', () => setEntrance(club, 'S1', ' '), 'entrance'],
      ['setCapacity', () => setCapacity(club, 'GA1', 0), 'capacity'],
      ['setCategory', () => setCategory(club, 'S1', 'Z'), 'categoryId'],
      ['setOwnCategory, a category', () => setOwnCategory(club, ['S1-A-1'], 'Z'), 'categoryId'],
      ['setOwnCategory, an id', () => setOwnCategory(club, ['S1-A-9'], 'A'), 'ids'],
      ['setFlags, a flag', () => setFlags(club, ['S1-A-1'], ['loud' as 'wheelchair']), 'flags'],
      ['setFlags, a seat', () => setFlags(club, ['S1'], ['wheelchair']), 'seatIds'],
      ['relabel, a label', () => relabel(club, 'S1-A-1', ''), 'label'],
      ['moveItems, dx', () => moveItems(club, ['S1'], Number.NaN, 0), 'dx'],
      ['moveItems, dy', () => moveItems(club, ['S1'], 0, Number.POSITIVE_INFINITY), 'dy'],
      ['moveItems, decimals', () => moveItems(club, ['S1'], 1, 0, { decimals: 9 }), 'options.decimals'],
      ['moveSeats, an id', () => moveSeats(club, ['S1'], 1, 0), 'seatIds'],
      ['moveShape, a reference', () => moveShape(club, { ...ref(club, 'ground', 0), index: 5 }, 1, 0), 'ref'],
      ['removeItems', () => removeItems(club, ['S99']), 'ids'],
      ['removeShape', () => removeShape(club, { ...ref(club, 'ground', 0), shape: { kind: 'wall', points: SQUARE } }), 'ref'],
      ['createHistory, a key', () => createHistory(club, { limt: 1 } as never), 'options.limt'],
      ['createHistory, a limit', () => createHistory(club, { limit: 0 }), 'options.limit'],
      ['chartFromSeatList, a name', () => chartFromSeatList('', list, { seatPitch: 1, rowPitch: 1 }), 'name'],
      ['chartFromSeatList, a pitch', () => chartFromSeatList('Hall', list, { seatPitch: 0, rowPitch: 1 }), 'layout.seatPitch'],
      ['chartFromSeatList, an empty list', () => chartFromSeatList('Hall', [], { seatPitch: 1, rowPitch: 1 }), 'list'],
      ['chartFromSeatList, an item', () => chartFromSeatList('Hall', [{ section: '', row: 'A', seat: '1' }], { seatPitch: 1, rowPitch: 1 }), 'list.0.section'],
      ['chartFromSeatList, decimals', () => chartFromSeatList('Hall', list, { seatPitch: 1, rowPitch: 1 }, { decimals: 9 }), 'options.decimals'],
    ];
    const found = calls.map(([name, call]) => [name, thrown(call, name).field]);
    expect(found).toEqual(calls.map(([name, , field]) => [name, field]));
  });

  it('keeps its code and message, and has no field where no one argument is at fault', () => {
    const error = thrown(() => addSection(club, 'ground', BALCONY, rows({ rowLabels: { ...LETTERS, skip: ['AB'] } })));
    expect(error.code).toBe('invalid');
    expect(error.message).toBe('a letter to skip is one letter A to Z: "AB"');
    expect(new EditorError('invalid', 'a message').field).toBeUndefined();
    expect(Object.keys(new EditorError('invalid', 'a message'))).not.toContain('field');
  });

  it('exports the colours it gives the categories it makes as CATEGORY_COLORS, frozen', async () => {
    expect(CATEGORY_COLORS[0]).toBe(emptyChart('Hall', 'cm').categories[0]?.color);
    expect(Object.isFrozen(CATEGORY_COLORS)).toBe(true);
    expect('PALETTE' in (await import('./index'))).toBe(false);
  });
});

describe('the model refuses a spec of rows or of a table exactly where the builders refuse it', () => {
  // The model holds each field by the builders' own checks before it calls them, so that a refusal names the field.
  // Were a check of the builders loosened and the model's not, the editor would refuse what the format takes; were the
  // model's loosened, it would name the spec as a whole. So each field is taken to its bounds, the others valid, on
  // an empty chart, and the two must agree on every value. Keys are not varied: a key a builder does not read is
  // refused by the model alone, on purpose (a misspelt `decimals` is not lost).
  const C = CEILINGS;
  const far = C.coordinateAbs;
  const numbering: unknown[] = [
    { kind: 'letter', start: 'A' },
    { kind: 'letter', start: 'Z' },
    { kind: 'letter', start: 'ZZ' },
    { kind: 'letter', start: 'a' },
    { kind: 'letter', start: 'Aa' },
    { kind: 'letter', start: '1' },
    { kind: 'letter', start: '' },
    { kind: 'letter', start: 'A', skip: [] },
    { kind: 'letter', start: 'A', skip: ['I', 'o'] },
    { kind: 'letter', start: 'I', skip: ['I'] },
    { kind: 'letter', start: 'A', skip: ['AB'] },
    { kind: 'letter', start: 'A', skip: 'I' },
    { kind: 'letter', start: 'A', skip: [...'ABCDEFGHIJKLMNOPQRSTUVWXYZ'] },
    { kind: 'letter' },
    { kind: 'number', start: 1, step: 1 },
    { kind: 'number', start: 1, step: 2 },
    { kind: 'number', start: 10, step: -1 },
    { kind: 'number', start: 9, step: -1 },
    { kind: 'number', start: 20, step: -2 },
    { kind: 'number', start: 19, step: -2 },
    { kind: 'number', start: 0, step: 1 },
    { kind: 'number', start: 1.5, step: 1 },
    { kind: 'number', start: 1, step: 3 },
    { kind: 'number', start: 1, step: 0 },
    { kind: 'number', start: Number.MAX_SAFE_INTEGER, step: 1 },
    { kind: 'number', start: Number.MAX_SAFE_INTEGER - 20, step: 1 },
    { kind: 'number', start: '1', step: 1 },
    { kind: 'roman', start: 1 },
    'A',
    null,
  ];
  const count = (most: number): unknown[] => [0, 1, 2, most, most + 1, MOST_LABELS + 1, 1.5, -1, Number.NaN, Number.POSITIVE_INFINITY, '3', null, undefined];
  const length = [0, -1, Number.MIN_VALUE, 0.01, 1, 2, far, far * 2, Number.NaN, Number.POSITIVE_INFINITY, '1', null, undefined];
  const point = [[0, 0], [far, 0], [far + 1, 0], [-far, -far], [0, -far - 1], [0], [0, 0, 0], [0, Number.NaN], ['0', 0], 'x', null, undefined];
  const whole = (most: number): unknown[] => [0, 1, most, most + 1, 1.5, -1, Number.NaN, '1', null, undefined];
  const decimals = [undefined, 0, 1, 2, 3, 4, -1, 1.5, Number.NaN, '2', null];

  const ROWS_FIELDS: Record<keyof RowsSpec, unknown[]> = {
    idPrefix: ['', 'S', 'S9', 'S9.x', 'a b', 'x'.repeat(200), 'é', 1, null, undefined],
    origin: point,
    rows: count(C.rowsPerSection),
    seatsPerRow: count(C.seatsPerRow),
    seatPitch: length,
    rowPitch: length,
    angle: [0, -360, -1, 90, 359.9, 360, 720, Number.NaN, Number.POSITIVE_INFINITY, '0', null, undefined],
    curvature: [0, 0.4, 0.5, 1, 1000, 1000 * far, 1000 * far + 1, -1, Number.NaN, Number.POSITIVE_INFINITY, '0', null, undefined],
    rowLabels: numbering,
    seatLabels: numbering,
    rank: whole(C.rank),
    decimals,
  };
  // Without the entrance and the ext of `TABLE`, which only the model takes.
  const TABLE_SPEC = { id: 'T2', name: 'Table 2', defaultCategory: 'A', centre: [12, 4], chairs: 4, radius: 1, seatLabels: { kind: 'number', start: 1, step: 1 }, rank: 1, decimals: 2 };
  const TABLE_FIELDS: Record<keyof typeof TABLE_SPEC, unknown[]> = {
    id: ['T2', 'T', 'a b', '', 'x'.repeat(200), 1, null, undefined],
    name: ['Table 2', '', ' ', 'x'.repeat(200), 'a\u0000b', 1, null, undefined],
    // A category the chart has, or none that is an id at all: a well-formed id the chart lacks is refused by the model alone, as `not_found`.
    defaultCategory: ['A', 'a b', '', 1, null, undefined],
    centre: point,
    chairs: count(C.seatsPerTable),
    radius: length,
    seatLabels: numbering,
    rank: whole(C.rank),
    decimals,
  };

  const empty = addCategory(emptyChart('Hall', 'cm'), { id: 'A', name: 'Stalls', color: '#336699' });
  const level = empty.levels[0]?.id ?? 'none';
  const refuses = (call: () => unknown): boolean => {
    try {
      call();
      return false;
    } catch (error) {
      if (!(error instanceof EditorError) && !(error instanceof RangeError) && !(error instanceof TypeError)) throw error;
      return true;
    }
  };
  const shownValue = (value: unknown): string => (value === undefined ? 'undefined' : typeof value === 'number' && !Number.isFinite(value) ? String(value) : JSON.stringify(value));

  /** Each field at each of its values, the others as in `base`: where the model and the builder disagree, and how many of each answer there were. */
  function compare<Spec extends Record<string, unknown>>(base: Spec, fields: Record<string, unknown[]>, model: (spec: Spec) => unknown, builder: (spec: Spec) => unknown) {
    const differ: string[] = [];
    let refused = 0;
    let taken = 0;
    for (const [field, values] of Object.entries(fields)) {
      for (const value of values) {
        const spec = { ...base };
        if (value === undefined) delete spec[field];
        else (spec as Record<string, unknown>)[field] = value;
        const byModel = refuses(() => model(spec));
        const byBuilder = refuses(() => builder(spec));
        if (byModel !== byBuilder) differ.push(`${field} = ${shownValue(value)}: the model ${byModel ? 'refuses' : 'takes'} it, the builder ${byBuilder ? 'refuses' : 'takes'} it`);
        if (byBuilder) refused += 1;
        else taken += 1;
      }
    }
    return { differ, refused, taken };
  }

  it('addSection and generateRows, field by field', () => {
    const { differ, refused, taken } = compare(
      { ...ROWS } as unknown as Record<string, unknown>,
      ROWS_FIELDS,
      (spec) => addSection(empty, level, { id: 'S1', name: 'Stalls', defaultCategory: 'A' }, spec as unknown as RowsSpec),
      (spec) => generateRows(spec as unknown as RowsSpec),
    );
    expect(differ).toEqual([]);
    // Both answers were met, many times: the comparison is not of one side only.
    expect(refused).toBeGreaterThan(80);
    expect(taken).toBeGreaterThan(40);
  });

  it('addTable and generateTable, field by field', () => {
    const { differ, refused, taken } = compare(
      { ...TABLE_SPEC } as Record<string, unknown>,
      TABLE_FIELDS,
      (spec) => addTable(empty, level, spec as never),
      (spec) => generateTable(spec as never),
    );
    expect(differ).toEqual([]);
    expect(refused).toBeGreaterThan(60);
    expect(taken).toBeGreaterThan(30);
  });
});
