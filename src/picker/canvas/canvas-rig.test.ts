// What the tests of the canvas share: the samples of the format read as a
// reader reads them, a model with every section added, a draw state with
// nothing in it, small charts made for a test, and checks of what a
// recording context holds. A test file by its name, so that no build carries
// it; the one test at its end runs only when this file is the one being run.

import { readFileSync } from 'node:fs';
import { URL as NodeUrl, fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { parseChartBytes, splitChart, type Chart, type ChartIndex, type Level, type Row, type Seat, type SectionDocument } from '../../format/index';
import { generateArena } from '../../samples/arena';
import { defaultTheme } from '../theme';
import { addSection, buildModel, type CanvasModel, type ModelLevel } from './model';
import { RecordingContext } from './recording-context';
import { draw, type DrawCounts, type DrawState } from './renderer';
import { seatAt } from './seat-index';
import { fit, type Viewport } from './viewport';

const SPEC = new NodeUrl('../../../spec/v1/', import.meta.url);

/** A sample chart of the format, read from its bytes. */
export function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new NodeUrl(`samples/${name}.chart.json`, SPEC)));
  if (read.chart === null) throw new Error(`${name} is not a valid chart`);
  return read.chart;
}

/** The names of the samples a reader must accept, as the format lists them. */
export function validSampleNames(): string[] {
  const listed = JSON.parse(readFileSync(new NodeUrl('samples/invalid/index.json', SPEC), 'utf8')) as { valid: string[] };
  return listed.valid.map((path) => path.replace('../', '').replace('.chart.json', ''));
}

export interface Built {
  index: ChartIndex;
  sections: SectionDocument[];
  model: CanvasModel;
}

/** A chart split, its model built, and every section added. */
export function built(chart: Chart, add = true): Built {
  const { index, sections } = splitChart(chart);
  const model = buildModel(index);
  if (add) for (const part of sections) addSection(model, part);
  return { index, sections, model };
}

/** The model level of an id. */
export function levelOf(model: CanvasModel, id: string): ModelLevel {
  const level = model.levels.find((candidate) => candidate.id === id);
  if (level === undefined) throw new Error(`no level ${id}`);
  return level;
}

let arenaMade: Built | undefined;
/** The sample arena of 30,000 seats, made once for every test of a file, with every section added. */
export function arena(): Built {
  arenaMade ??= built(generateArena());
  return arenaMade;
}

/** A draw state with nothing held, nothing taken and no counts, in the default theme at a ratio of 1. */
export function drawState(change: Partial<DrawState> = {}): DrawState {
  return { free: {}, taken: {}, yours: new Set(), pending: new Set(), releasing: new Set(), categoryColors: {}, theme: defaultTheme, dpr: 1, ...change };
}

/** The taken seats of every place of a level known, and none of them taken: what the store has once every place is open. */
export function knownTaken(level: ModelLevel): Record<string, ReadonlySet<string>> {
  return Object.fromEntries(level.places.map((place) => [place.id, new Set<string>()]));
}

/**
 * A draw onto a recording context: what it answered, and what it recorded. The state is `drawState` with `change`
 * over it, and every place of the level has its taken seats known (none, unless `change.taken` names some), unless
 * `known` is false: then `change.taken` is all that is known.
 */
export function drawn(level: ModelLevel, viewport: Viewport, change: Partial<DrawState> = {}, known = true): { counts: DrawCounts; context: RecordingContext } {
  const context = new RecordingContext();
  const taken = known ? { ...knownTaken(level), ...change.taken } : (change.taken ?? {});
  const counts = draw(context, level, viewport, drawState({ ...change, taken }));
  return { counts, context };
}

/** `seatAt` with every place of the level known, as `drawn` draws it. */
export const hit = (level: ModelLevel, viewport: Viewport, px: number, py: number, reachPx?: number): string | null =>
  seatAt(level, viewport, px, py, { taken: knownTaken(level) }, reachPx);

/** The viewport at a scale, its middle on a point of the chart. */
export function around(x: number, y: number, scale: number, width = 412, height = 915): Viewport {
  return { x: x - width / 2 / scale, y: y - height / 2 / scale, scale, width, height };
}

/** Where a point of the chart is on the canvas of a viewport. */
export const onScreen = (viewport: Viewport, x: number, y: number): [number, number] => [(x - viewport.x) * viewport.scale, (y - viewport.y) * viewport.scale];

/** That every number a context was handed is finite, and that there were no more calls than `most`. */
export function expectSound(context: RecordingContext, most: number): void {
  const numbers = context.numbers();
  const bad = numbers.filter((value) => !Number.isFinite(value));
  expect(bad, 'numbers that are not finite').toEqual([]);
  expect(context.calls.length).toBeGreaterThan(0);
  expect(context.calls.length).toBeLessThanOrEqual(most);
}

/** That a viewport is all finite numbers. */
export function expectFiniteViewport(viewport: Viewport): void {
  for (const value of [viewport.x, viewport.y, viewport.scale, viewport.width, viewport.height]) expect(Number.isFinite(value), String(value)).toBe(true);
  expect(viewport.scale).toBeGreaterThan(0);
}

/** A seat of a made chart. */
export const seat = (id: string, x: number, y: number, flags: Seat['flags'] = []): Seat => ({ id, label: id.split('-').pop() ?? id, x, y, rank: 1, flags });

/** A row of a made chart. */
export const row = (id: string, label: string, seats: Seat[]): Row => ({ id, label, seats });

/** A chart of one category, `A`, in centimetres unless it says otherwise, with these levels. */
export function chartOf(levels: Level[], units: 'cm' | 'm' = 'cm'): Chart {
  return { schemaVersion: 1, name: 'Made', units, categories: [{ id: 'A', name: 'A', color: '#1F6FEB' }], levels };
}

/** A level of one section of these rows. */
export function sectionLevel(rows: Row[], name = 'S'): Level {
  return { id: 'L', name: 'Level', sections: [{ id: 'S', name, defaultCategory: 'A', rows }] };
}

/** Fits a level to the phone-sized viewport the tests use. */
export const fitPhone = (level: ModelLevel): Viewport => fit(level, 412, 915);

// Only when this file is the one being run: a file that imports the rig does not get this test with it.
if (expect.getState().testPath === fileURLToPath(import.meta.url)) {
  it('the canvas rig builds a sample with every section added and draws it at fit', () => {
    const { model } = built(sample('club-12'));
    const level = levelOf(model, 'ground');
    expect(level.sections.every((section) => section.seats !== null)).toBe(true);
    const { counts, context } = drawn(level, fitPhone(level));
    expect(counts.seats).toBeGreaterThan(0);
    expectSound(context, 10_000);
  });
}
