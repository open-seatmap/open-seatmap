import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { generateArena } from '../samples/arena';
import { parseChart, parseChartBytes, validateChart, type Chart } from '../format/index';
import { EditorError, addSection, emptyChart, serializeChart } from './index';
import { ENUMS, EXT_BOUNDS, KEYS } from './ops';

const SPEC = new URL('../../spec/v1/', import.meta.url);
const textOf = (name: string): string => readFileSync(new URL(`samples/${name}.chart.json`, SPEC), 'utf8');

function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new URL(`samples/${name}.chart.json`, SPEC)));
  if (read.chart === null) throw new Error(`the sample ${name} is not valid`);
  return read.chart;
}

interface SchemaObject {
  type?: string;
  properties?: Record<string, unknown>;
}
const schema = JSON.parse(readFileSync(new URL('chart.schema.json', SPEC), 'utf8')) as SchemaObject & { $defs: Record<string, SchemaObject> };

/** A copy of a JSON value with the keys of every object in the reverse of their order. */
function reversed(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(reversed);
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).reverse().map(([key, item]) => [key, key === 'ext' ? item : reversed(item)]));
  return value;
}

/** Every object of a JSON value, with the path to it. */
function objects(value: unknown, path = ''): [string, Record<string, unknown>][] {
  if (Array.isArray(value)) return value.flatMap((item, index) => objects(item, `${path}/${index}`));
  if (value === null || typeof value !== 'object') return [];
  const record = value as Record<string, unknown>;
  return [[path, record], ...Object.entries(record).flatMap(([key, item]) => objects(item, `${path}/${key}`))];
}

describe('the order of keys', () => {
  it('is the order of the properties of each object in the schema, for every object of the format', () => {
    const fromSchema: Record<string, string[]> = { chart: Object.keys(schema.properties ?? {}) };
    for (const [name, def] of Object.entries(schema.$defs)) {
      if (def.type === 'object' && def.properties !== undefined) fromSchema[name] = Object.keys(def.properties);
    }
    expect(Object.keys(fromSchema).sort()).toEqual(['area', 'category', 'chart', 'level', 'row', 'seat', 'section', 'shape', 'table']);
    expect(KEYS).toEqual(fromSchema);
  });

  it('and the enumerations and the bounds of an ext that the edits hold values to are those of the schema', () => {
    const property = (def: string, key: string): Record<string, unknown> =>
      ((schema.$defs[def] as { properties: Record<string, Record<string, unknown>> }).properties[key] ?? {});
    expect(ENUMS.units).toEqual((schema.properties as Record<string, { enum: string[] }>).units?.enum);
    expect(ENUMS.kind).toEqual(property('shape', 'kind').enum);
    expect(ENUMS.flags).toEqual((property('seat', 'flags').items as { enum: string[] }).enum);
    const ext = schema.$defs.ext as { maxProperties: number; propertyNames: { pattern: string }; additionalProperties: { maxLength: number } };
    expect(EXT_BOUNDS.keys).toBe(ext.maxProperties);
    expect(EXT_BOUNDS.key.source).toBe(ext.propertyNames.pattern);
    expect(EXT_BOUNDS.stringCodePoints).toBe(ext.additionalProperties.maxLength);
  });
});

describe('serializeChart', () => {
  it('writes the samples that are in the schema order byte for byte: two spaces, the schema order, a final line end', () => {
    for (const name of ['club-12', 'theatre-50', 'mixed-floor', 'balcony-2-levels', 'hall-50']) {
      expect(serializeChart(sample(name)), name).toBe(textOf(name));
    }
    expect(serializeChart(sample('club-12'))).toMatch(/^\{\n {2}"\$schema": /);
    expect(serializeChart(sample('club-12')).endsWith('}\n')).toBe(true);
  });

  it('puts the keys in the schema order whatever order the chart holds them in, and keeps the order of the keys of an ext', () => {
    for (const name of ['club-12', 'mixed-floor', 'balcony-2-levels']) {
      const chart = sample(name);
      expect(serializeChart(reversed(chart) as Chart), name).toBe(serializeChart(chart));
    }
    const chart: Chart = { ...sample('club-12'), ext: { zeta: 1, alpha: 'a', mid: true } };
    const text = serializeChart(reversed(chart) as Chart);
    expect(text).toMatch(/"ext": \{\n {4}"zeta": 1,\n {4}"alpha": "a",\n {4}"mid": true\n {2}\}\n\}\n$/);
  });

  it('writes the keys of every object in the order of the schema', () => {
    const order = new Map(Object.entries(KEYS));
    const parent = (path: string): string => path.split('/').slice(-2, -1)[0] ?? '';
    // The kind of an object by the list that holds it; an ext, which is held by an object, has none.
    const kindOf = (path: string): string | undefined => {
      if (path === '') return 'chart';
      const holder = parent(path);
      if (holder === 'categories') return 'category';
      if (holder === 'levels') return 'level';
      if (holder === 'sections') return 'section';
      if (holder === 'rows') return 'row';
      if (holder === 'seats') return 'seat';
      if (holder === 'areas') return 'area';
      if (holder === 'tables') return 'table';
      if (holder === 'shapes') return 'shape';
      return undefined;
    };
    let checked = 0;
    const chart = reversed(sample('mixed-floor')) as Chart;
    for (const [path, record] of objects(JSON.parse(serializeChart(chart)))) {
      const kind = kindOf(path);
      if (kind === undefined) continue;
      const keys = order.get(kind) ?? [];
      expect(Object.keys(record), path).toEqual(keys.filter((key) => key in record));
      checked += 1;
    }
    // The chart, 5 categories, the level, the section, its 2 rows and their 16 seats, the area, 3 tables and their 18 seats, the shape.
    expect(checked).toBe(49);
  });

  it('serializeChart(parse(serializeChart(c))) is serializeChart(c)', () => {
    const made = addSection(emptyChart('Venue', 'm'), 'L1', { id: 'S1', name: 'Stalls', defaultCategory: 'C1' }, {
      idPrefix: 'S1',
      origin: [0.5, 1.25],
      rows: 2,
      seatsPerRow: 3,
      seatPitch: 0.55,
      rowPitch: 0.9,
      angle: 15,
      curvature: 0,
      rowLabels: { kind: 'letter', start: 'A' },
      seatLabels: { kind: 'number', start: 1, step: 1 },
      rank: 1,
      decimals: 2,
    });
    for (const chart of [made, sample('mixed-floor'), sample('number-forms'), sample('edges'), sample('club-12-fa'), generateArena()]) {
      const text = serializeChart(chart);
      const again = parseChart(text);
      expect(again.problems).toEqual([]);
      expect(serializeChart(again.chart as Chart)).toBe(text);
      expect(validateChart(JSON.parse(text))).toEqual([]);
    }
  });

  it('writes no key the chart does not have, and keeps a key the format does not know after the ones it does', () => {
    const chart = { ...emptyChart('Venue', 'cm'), extra: { a: 1 } } as Chart;
    const text = serializeChart(chart);
    expect(text).not.toMatch(/null|"ext"|"\$schema"/);
    expect(Object.keys(JSON.parse(text))).toEqual(['schemaVersion', 'name', 'units', 'categories', 'levels', 'extra']);
  });

  it('refuses a number that is not finite, which JSON would write as null', () => {
    const chart = sample('club-12');
    const seat = chart.levels[0]?.sections?.[0]?.rows[0]?.seats[0];
    if (seat) seat.x = Number.NaN;
    let error: unknown;
    try {
      serializeChart(chart);
    } catch (caught) {
      error = caught;
    }
    expect(error).toBeInstanceOf(EditorError);
    expect((error as EditorError).code).toBe('invalid');
  });
});
