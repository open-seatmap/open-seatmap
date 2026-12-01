// What the editor's canvas is drawn from: an index of the chart in the shape
// `splitChart` gives, made also of a chart that is not valid yet, and the
// picker's model of it.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { splitChart, type Chart } from '../../format/index';
import { addLevel, addSection, emptyChart, removeItems } from '../index';
import { drawingOf, indexOf } from './drawing';

const sample = (name: string): Chart => JSON.parse(readFileSync(new URL(`../../../spec/v1/samples/${name}.chart.json`, import.meta.url), 'utf8')) as Chart;

const ROWS = {
  idPrefix: 'S1',
  origin: [0, 0] as [number, number],
  rows: 2,
  seatsPerRow: 3,
  seatPitch: 50,
  rowPitch: 80,
  angle: 0,
  curvature: 0,
  rowLabels: { kind: 'letter', start: 'A' } as const,
  seatLabels: { kind: 'number', start: 1, step: 1 } as const,
  rank: 1,
};

describe('the drawing of a chart', () => {
  it("the index of a valid chart is splitChart's", () => {
    for (const name of ['club-12', 'club-12-fa', 'theatre-50', 'mixed-floor', 'balcony-2-levels', 'hall-50', 'edges', 'number-forms']) {
      const chart = sample(name);
      expect(indexOf(chart), name).toEqual(splitChart(chart).index);
    }
  });

  it('every place of a level is drawn with its seats, and each has a known set of taken seats', () => {
    const { model, taken } = drawingOf(sample('mixed-floor'));
    const level = model.levels[0];
    expect(level?.places.map((place) => [place.id, place.seats?.count])).toEqual([
      ['S1', 16],
      ['T1', 6],
      ['T2', 6],
      ['T3', 6],
    ]);
    expect(Object.keys(taken).sort()).toEqual(['S1', 'T1', 'T2', 'T3']);
    for (const set of Object.values(taken)) expect(set.size).toBe(0);
  });

  it('a chart that is being made is drawn: no level, an empty level, a section without rows, a row without seats', () => {
    const empty = emptyChart('New', 'cm');
    expect(drawingOf(empty).model.levels.map((level) => [level.id, level.places.length])).toEqual([['L1', 0]]);
    expect(drawingOf(removeItems(empty, ['L1'])).model.levels).toEqual([]);
    const one = addSection(addLevel(empty, { id: 'L2', name: 'Upper' }), 'L1', { id: 'S1', name: 'Stalls', defaultCategory: 'C1' }, ROWS);
    // The last row loses its seats, and then the section its rows.
    const noSeats = removeItems(one, ['S1-R2-1', 'S1-R2-2', 'S1-R2-3']);
    expect(drawingOf(noSeats).model.levels[0]?.places[0]?.seats?.count).toBe(3);
    expect(drawingOf(noSeats).model.levels[0]?.places[0]?.rows.map((row) => row.label)).toEqual(['A']);
    const noRows = removeItems(one, ['S1-R1', 'S1-R2']);
    expect(drawingOf(noRows).model.levels[0]?.places).toEqual([]);
    expect(drawingOf(noRows).model.levels.map((level) => level.id)).toEqual(['L1', 'L2']);
  });

  it('what is no list or no object is left out, and nothing is thrown', () => {
    const odd = { name: 'Odd', units: 'cm', categories: null, levels: [null, { id: 'L1', name: 'One', sections: [{ id: 'S1', name: 'S', defaultCategory: 'C1', rows: [{ id: 'R', label: 'A', seats: [null, { id: 'X', label: '1', x: 'a', y: 0 }] }] }] }] };
    expect(() => drawingOf(odd as unknown as Chart)).not.toThrow();
  });
});
