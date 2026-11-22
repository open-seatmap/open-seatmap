import { readFileSync } from 'node:fs';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { generateSchemaCode } from '../../scripts/build-schema.mjs';
import {
  CEILINGS,
  FORMAT_VERSION,
  RULE_IDS,
  SPEC_VERSION,
  isTooLarge,
  parseChart,
  parseChartBytes,
  seatCategory,
  validateChart,
  type Ceilings,
  type Problem,
} from './index';

/* eslint-disable @typescript-eslint/no-explicit-any -- these tests build charts that the types would refuse */

const clubText = readFileSync(new URL('../../spec/v1/samples/club-12.chart.json', import.meta.url), 'utf8');
const club = (): any => JSON.parse(clubText);
const rules = (problems: Problem[]): string[] => [...new Set(problems.map((problem) => problem.rule))];
const places = (problems: Problem[]): string[] => problems.map((problem) => `${problem.rule} ${problem.path}`);

const SQUARE = [
  [0, 0],
  [1, 0],
  [1, 1],
  [0, 1],
];
const seat = (id: string, label: string, more: object = {}): any => ({ id, label, x: 0, y: 0, rank: 1, flags: [], ...more });
const seats = (prefix: string, count: number): any[] => Array.from({ length: count }, (_, index) => seat(`${prefix}-${index + 1}`, String(index + 1)));
const row = (id: string, count: number): any => ({ id, label: id, seats: seats(id, count) });
/** A section whose rows hold `perRow` seats each, and the last one what is left of `count`. */
const section = (id: string, count: number, perRow = 500): any => ({
  id,
  name: id,
  defaultCategory: 'A',
  rows: Array.from({ length: Math.ceil(count / perRow) }, (_, index) => row(`${id}-r${index + 1}`, Math.min(perRow, count - index * perRow))),
});
const table = (id: string, count: number): any => ({ id, name: id, defaultCategory: 'A', seats: seats(id, count) });
const area = (id: string, capacity: number): any => ({ id, name: id, capacity, defaultCategory: 'A', shape: SQUARE });
const chartOf = (level: object, more: object = {}): any => ({
  schemaVersion: 1,
  name: 'Built in a test',
  units: 'm',
  categories: [{ id: 'A', name: 'All', color: '#1F6FEB' }],
  levels: [{ id: 'L1', name: 'Level', ...level }],
  ...more,
});
/** A chart of `count` seats, in sections of 5,000. */
const hall = (count: number): any =>
  chartOf({
    sections: Array.from({ length: Math.ceil(count / 5000) }, (_, index) => section(`s${index + 1}`, Math.min(5000, count - index * 5000))),
  });

/** The nine kinds of object of a chart, each with the way to one of them in the club sample. */
const KINDS: [string, (chart: any) => any, string][] = [
  ['the chart', (chart) => chart, ''],
  ['a category', (chart) => chart.categories[0], '/categories/0'],
  ['a level', (chart) => chart.levels[0], '/levels/0'],
  ['a section', (chart) => chart.levels[0].sections[0], '/levels/0/sections/0'],
  ['a row', (chart) => chart.levels[0].sections[0].rows[0], '/levels/0/sections/0/rows/0'],
  ['a seat', (chart) => chart.levels[0].sections[0].rows[0].seats[0], '/levels/0/sections/0/rows/0/seats/0'],
  ['an area', (chart) => chart.levels[0].areas[0], '/levels/0/areas/0'],
  ['a table', (chart) => chart.levels[0].tables[0], '/levels/0/tables/0'],
  ['a shape', (chart) => chart.levels[0].shapes[0], '/levels/0/shapes/0'],
];

afterEach(() => {
  vi.restoreAllMocks();
});

describe('what the module says of itself', () => {
  it('names the format, the specification and the rules', () => {
    expect(FORMAT_VERSION).toBe(1);
    expect(SPEC_VERSION).toBe('1.0.0');
    expect(RULE_IDS).toEqual([
      'schema',
      'id-safe',
      'id-unique',
      'category-id-unique',
      'category-known',
      'coordinate-finite',
      'seat-label-unique',
      'row-label-unique',
      'place-name-unique',
      'text-printable',
      'companion-needs-wheelchair',
      'capacity-range',
      'ext-bounds',
      'ceiling',
    ]);
  });
});

describe('a document that is not a chart', () => {
  it.each([{ doc: null }, { doc: [] }, { doc: 'x' }, { doc: {} }, { doc: undefined }, { doc: 42 }, { doc: true }])(
    'null, [], "x" and {} each give a schema problem and never throw: $doc',
    ({ doc }) => {
      const problems = validateChart(doc);
      expect(problems.length).toBeGreaterThan(0);
      expect(rules(problems)).toEqual(['schema']);
      for (const problem of problems) expect(problem.path).toBe('');
      // Only an object is asked for its version and handed to the schema.
      if (doc === null || typeof doc !== 'object' || Array.isArray(doc)) expect(problems).toEqual([{ rule: 'schema', path: '', message: 'a chart is an object' }]);
    },
  );

  it('a document that throws when it is read gives a schema problem', () => {
    const doc = club();
    Object.defineProperty(doc, 'levels', {
      enumerable: true,
      get() {
        throw new Error('this property cannot be read');
      },
    });
    expect(rules(validateChart(doc))).toEqual(['schema']);
  });

  it('schemaVersion 2 gives one schema problem that names 2', () => {
    const problems = validateChart({ ...club(), schemaVersion: 2, somethingNew: true });
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ rule: 'schema', path: '/schemaVersion' });
    expect(problems[0]?.message).toMatch(/\b2\b/);
    expect(validateChart({ ...club(), schemaVersion: '1' })).toHaveLength(1);
    // In some languages `true` equals 1. It is not the number 1.
    expect(places(validateChart({ ...club(), schemaVersion: true }))).toEqual(['schema /schemaVersion']);
    expect(places(parseChart(clubText.replace('"schemaVersion": 1,', '"schemaVersion": true,')).problems)).toEqual(['schema /schemaVersion']);
    expect(parseChart(clubText.replace('"schemaVersion": 1,', '"schemaVersion": 1.0,')).problems).toEqual([]);
    expect(validateChart({ ...club(), schemaVersion: { a: 1 } })).toHaveLength(1);
  });

  it('a $schema that holds a lone surrogate or a noncharacter is a schema problem, and every other string is accepted there', () => {
    // No rule reads the address, but a chart that holds half a pair cannot be written again in UTF-8, and one that
    // holds a noncharacter is not I-JSON, which a writer of the split's documents may insist on.
    const refused = ['x\ud800', '\udc00', 'a\udc00\ud800b', 'x\ufffe', '\ufdd0', `a${String.fromCodePoint(0x10ffff)}b`, String.fromCodePoint(0x8fffe)];
    for (const address of refused) {
      expect(places(validateChart({ ...club(), $schema: address })), JSON.stringify(address)).toEqual(['schema /$schema']);
    }
    const accepted = ['', 'x', 'not an address', '\ud83c\udfad', ' \u0000\u2028 ', '\ufffd\ue000\ufdcf\ufdf0', String.fromCodePoint(0x10fffd)];
    for (const address of accepted) {
      expect(validateChart({ ...club(), $schema: address }), JSON.stringify(address)).toEqual([]);
    }
    const written = clubText.replace('chart.schema.json"', 'chart.schema.json\\ud800"');
    expect(written).not.toBe(clubText);
    expect(places(parseChart(written).problems)).toEqual(['schema /$schema']);
    // Both at once are two problems of the one rule.
    expect(places(validateChart({ ...club(), $schema: '\ud800\uffff' }))).toEqual(['schema /$schema', 'schema /$schema']);
    const without: Record<string, unknown> = club();
    delete without.$schema;
    expect(Object.keys(without)).not.toContain('$schema');
    expect(validateChart(without)).toEqual([]);
  });

  it('a name or an id that is not a string is a schema problem, not a problem of its text or of its pattern', () => {
    const KEYS: [(chart: any) => any, string, string][] = [
      [(chart) => chart, 'name', '/name'],
      [(chart) => chart.categories[0], 'name', '/categories/0/name'],
      [(chart) => chart.levels[0].sections[0], 'entrance', '/levels/0/sections/0/entrance'],
      [(chart) => chart.levels[0].sections[0].rows[0].seats[0], 'label', '/levels/0/sections/0/rows/0/seats/0/label'],
      [(chart) => chart.levels[0], 'id', '/levels/0/id'],
      [(chart) => chart.categories[0], 'id', '/categories/0/id'],
      [(chart) => chart.levels[0].areas[0], 'defaultCategory', '/levels/0/areas/0/defaultCategory'],
      [(chart) => chart.levels[0].sections[0].rows[0], 'category', '/levels/0/sections/0/rows/0/category'],
    ];
    for (const [find, key, path] of KEYS) {
      for (const value of [5, true, null, ['A'], { a: 1 }]) {
        const chart = club();
        find(chart)[key] = value;
        expect(places(validateChart(chart))).toEqual([`schema ${path}`]);
      }
    }
  });

  it('a seat with a property the format does not know is a schema problem', () => {
    const chart = club();
    chart.levels[0].sections[0].rows[0].seats[2].status = 'sold';
    expect(places(validateChart(chart))).toEqual(['schema /levels/0/sections/0/rows/0/seats/2']);
    for (const path of ['sections', 'areas', 'tables']) {
      const other = club();
      other.levels[0][path][0].category = 'A';
      expect(places(validateChart(other))).toEqual([`schema /levels/0/${path}/0`]);
    }
  });

  it('a property the format does not know is a schema problem, on each kind of object', () => {
    for (const [, find, path] of KINDS) {
      const chart = club();
      find(chart).somethingNew = 1;
      expect(places(validateChart(chart))).toEqual([`schema ${path}`]);
    }
  });

  it('a level with no section, area or table is a schema problem', () => {
    const chart = club();
    chart.levels.push({ id: 'upper', name: 'Upper floor', shapes: chart.levels[0].shapes });
    expect(places(validateChart(chart))).toEqual(['schema /levels/1']);
    chart.levels[1].tables = [];
    expect(places(validateChart(chart))).toEqual(['schema /levels/1']);
  });

  it('a chart is not changed by being validated', () => {
    const freeze = (value: any): any => {
      if (value !== null && typeof value === 'object') Object.values(value).forEach(freeze);
      return Object.freeze(value);
    };
    expect(validateChart(freeze(club()))).toEqual([]);
  });
});

describe('ids', () => {
  it('an id of 64 characters is safe and one of 65 is id-safe', () => {
    const chart = club();
    chart.levels[0].id = 'a'.repeat(64);
    expect(validateChart(chart)).toEqual([]);
    chart.levels[0].id = 'a'.repeat(65);
    expect(places(validateChart(chart))).toEqual(['id-safe /levels/0/id']);
  });

  it('ids of every kind share one namespace, and categories have their own', () => {
    const chart = club();
    chart.levels[0].tables[0].id = 'ground';
    expect(places(validateChart(chart))).toEqual(['id-unique /levels/0/tables/0/id']);
    // The id of the level, given to one object of each other kind.
    for (const path of ['sections/1', 'sections/0/rows/1', 'sections/0/rows/1/seats/2', 'areas/0', 'tables/0', 'tables/0/seats/1']) {
      const each = club();
      const target = path.split('/').reduce((node, key) => node[key], each.levels[0]);
      target.id = 'ground';
      expect(places(validateChart(each))).toEqual([`id-unique /levels/0/${path}/id`]);
    }
    // An id is compared as it is written: two that differ by case are two ids.
    const cased = club();
    cased.levels[0].tables[0].id = 'GROUND';
    cased.levels[0].areas[0].id = 's1';
    expect(validateChart(cased)).toEqual([]);
    // And two levels with one id.
    const levels = club();
    levels.levels.push({ id: 'ground', name: 'Upper floor', areas: [area('GA2', 5)] });
    expect(places(validateChart(levels))).toEqual(['id-unique /levels/1/id']);
    const other = club();
    other.categories[0].id = 'S1';
    for (const place of [other.levels[0].sections[0], other.levels[0].sections[1], other.levels[0].tables[0]]) place.defaultCategory = 'S1';
    expect(validateChart(other)).toEqual([]);
  });

  it('a default category that no category has is category-known, on a section, an area and a table', () => {
    for (const path of ['sections', 'areas', 'tables']) {
      const chart = club();
      chart.levels[0][path][0].defaultCategory = 'Z';
      expect(places(validateChart(chart))).toEqual([`category-known /levels/0/${path}/0/defaultCategory`]);
    }
  });
});

describe('the category of a seat', () => {
  const WAYS: [string, (chart: any) => any, string][] = [
    ['a row', (chart) => chart.levels[0].sections[0].rows[1], '/levels/0/sections/0/rows/1/category'],
    ['a seat of a row', (chart) => chart.levels[0].sections[0].rows[1].seats[2], '/levels/0/sections/0/rows/1/seats/2/category'],
    ['a seat at a table', (chart) => chart.levels[0].tables[0].seats[1], '/levels/0/tables/0/seats/1/category'],
  ];

  it.each(WAYS)('%s may name a category of the chart', (_what, find) => {
    const chart = club();
    find(chart).category = 'B';
    expect(validateChart(chart)).toEqual([]);
  });

  it.each(WAYS)('%s that names a category the chart does not have is category-known', (_what, find, path) => {
    const chart = club();
    find(chart).category = 'Z';
    expect(places(validateChart(chart))).toEqual([`category-known ${path}`]);
  });

  it.each(WAYS)('the category of %s is an id: one that is not safe is id-safe', (_what, find, path) => {
    for (const value of ['A\n', 'A\r', `A${String.fromCodePoint(0x85)}`, `A${String.fromCodePoint(0x2029)}`, '', 'a b', 'x'.repeat(65)]) {
      const chart = club();
      find(chart).category = value;
      expect(places(validateChart(chart))).toEqual([`id-safe ${path}`]);
    }
  });

  it('seatCategory is the seat\'s own category, else its row\'s, else the default of its section or table', () => {
    const section: any = { id: 'S', name: 'S', defaultCategory: 'A', rows: [] };
    const table: any = { id: 'T', name: 'T', defaultCategory: 'D', seats: [] };
    const plain: any = seat('s1', '1');
    const own: any = seat('s2', '2', { category: 'C' });
    const row: any = { id: 'r', label: 'r', seats: [plain, own] };
    const priced: any = { ...row, category: 'B' };
    expect(seatCategory(plain, row, section)).toBe('A');
    expect(seatCategory(plain, priced, section)).toBe('B');
    expect(seatCategory(own, row, section)).toBe('C');
    expect(seatCategory(own, priced, section)).toBe('C');
    expect(seatCategory(plain, undefined, table)).toBe('D');
    expect(seatCategory(own, undefined, table)).toBe('C');
  });
});

describe('numbers', () => {
  it('a rank is a whole number from 1 up, however it is written', () => {
    for (const [written, valid] of [['1.0', true], ['1e0', true], ['10e-1', true], ['1.5', false], ['0', false], ['-0', false], ['1e999', false], ['"1"', false]] as const) {
      const { problems } = parseChart(clubText.replace('"rank": 1,', `"rank": ${written},`));
      expect(places(problems), written).toEqual(valid ? [] : ['schema /levels/0/sections/0/rows/0/seats/0/rank']);
    }
  });

  it('a number that is not finite is never a ceiling: a rank is a schema problem, a capacity capacity-range', () => {
    for (const written of ['1e999', `1${'0'.repeat(400)}`]) {
      expect(places(parseChart(clubText.replace('"rank": 1,', `"rank": ${written},`)).problems)).toEqual(['schema /levels/0/sections/0/rows/0/seats/0/rank']);
      expect(places(parseChart(clubText.replace('"capacity": 2,', `"capacity": ${written},`)).problems)).toEqual(['capacity-range /levels/0/areas/0/capacity']);
    }
    for (const value of [Infinity, -Infinity, NaN]) {
      const chart = club();
      chart.levels[0].sections[0].rows[0].seats[0].rank = value;
      chart.levels[0].areas[0].capacity = value;
      const problems = validateChart(chart);
      expect(isTooLarge(problems)).toBe(false);
      expect(rules(problems)).not.toContain('ceiling');
    }
  });

  it('a number is the double it reads as: a little more than a whole number is that whole number', () => {
    expect(parseChart(clubText.replace('"capacity": 2,', '"capacity": 2.00000000000000000001,')).chart?.levels[0]?.areas?.[0]?.capacity).toBe(2);
    expect(parseChart(clubText.replace('"x": 3,', '"x": -0,')).problems).toEqual([]);
    expect(parseChart(clubText.replace('"x": 3,', '"x": 10000000.0000000001,')).problems).toEqual([]);
  });

  it('a whole number too long to be a finite double is refused where it stands', () => {
    const long = `1${'0'.repeat(400)}`;
    expect(places(parseChart(clubText.replace('"x": 3,', `"x": ${long},`)).problems)).toEqual(['coordinate-finite /levels/0/sections/0/rows/0/seats/2/x']);
    expect(places(parseChart(clubText.replace('"schemaVersion": 1,', `"schemaVersion": 1, "ext": {"gain": ${long}},`)).problems)).toEqual(['ext-bounds /ext/gain']);
    expect(places(parseChart(clubText.replace('"capacity": 2,', `"capacity": ${long},`)).problems)).toEqual(['capacity-range /levels/0/areas/0/capacity']);
  });
});

describe('coordinates', () => {
  it('x = 1e999 is coordinate-finite', () => {
    const { chart, problems } = parseChart(clubText.replace('"x": 3,', '"x": 1e999,'));
    expect(chart).toBeNull();
    expect(places(problems)).toEqual(['coordinate-finite /levels/0/sections/0/rows/0/seats/2/x']);
  });

  it.each([[Infinity], [-Infinity], [NaN]])('%d is coordinate-finite on a seat, on a shape and on the outline of an area', (value) => {
    const onSeat = club();
    onSeat.levels[0].tables[0].seats[1].y = value;
    expect(places(validateChart(onSeat))).toEqual(['coordinate-finite /levels/0/tables/0/seats/1/y']);
    const onShape = club();
    onShape.levels[0].shapes[0].points[2][0] = value;
    expect(places(validateChart(onShape))).toEqual(['coordinate-finite /levels/0/shapes/0/points/2/0']);
    const onArea = club();
    onArea.levels[0].areas[0].shape[1][1] = value;
    expect(places(validateChart(onArea))).toEqual(['coordinate-finite /levels/0/areas/0/shape/1/1']);
  });

  it('a coordinate that is not a number is a schema problem, and so is a rank that is not finite', () => {
    const chart = club();
    chart.levels[0].sections[0].rows[0].seats[0].x = '1';
    expect(rules(validateChart(chart))).toEqual(['schema']);
    const other = club();
    other.levels[0].sections[0].rows[0].seats[0].rank = Infinity;
    expect(rules(validateChart(other))).toEqual(['schema']);
  });
});

describe('capacity', () => {
  it.each([[0], [-1], [1.5], [Infinity], ['2']])('a capacity of %j is capacity-range', (capacity) => {
    const chart = club();
    chart.levels[0].areas[0].capacity = capacity;
    expect(places(validateChart(chart))).toEqual(['capacity-range /levels/0/areas/0/capacity']);
  });
});

describe('ext', () => {
  const sixteen = (): Record<string, string | number | boolean> => {
    const ext: Record<string, string | number | boolean> = { note: 'kept as it is', sightline: 0.8, covered: true };
    for (let index = 4; index <= 16; index += 1) ext[`key_${index}`] = index;
    return ext;
  };

  it.each(KINDS)('an ext of sixteen keys with a string, a number and a boolean is accepted on %s', (_kind, find) => {
    const chart = club();
    find(chart).ext = sixteen();
    expect(Object.keys(find(chart).ext)).toHaveLength(16);
    expect(validateChart(chart)).toEqual([]);
  });

  const astral = String.fromCodePoint(0x1f600);
  const BAD: [string, () => unknown][] = [
    ['a seventeenth key', () => ({ ...sixteen(), one_more: 1 })],
    ['an upper-case key', () => ({ Source: 'x' })],
    ['a null', () => ({ source: null })],
    ['a nested object', () => ({ source: { name: 'x' } })],
    ['an array', () => ({ source: ['x'] })],
    ['a string of 257 code points', () => ({ source: astral.repeat(257) })],
    ['a lone surrogate', () => ({ source: 'a\uD800' })],
    ['a noncharacter', () => ({ source: 'a\uFDD0' })],
    ['a noncharacter at the end of a plane', () => ({ source: String.fromCodePoint(0x1fffe) })],
    ['1e999', () => ({ source: Infinity })],
    ['a number that is not one', () => ({ source: NaN })],
    ['a key of 33 characters', () => ({ ['k'.repeat(33)]: 1 })],
    ['a key that starts with a digit', () => ({ '1st': 1 })],
    ['a key that ends with a line feed', () => ({ 'note\n': 1 })],
    ['a key that holds a line feed', () => ({ 'no\nte': 1 })],
    ['a key that ends with a carriage return', () => ({ 'note\r': 1 })],
    ['a key that ends with a line separator', () => ({ [`note${String.fromCodePoint(0x2028)}`]: 1 })],
    ['an empty key', () => ({ '': 1 })],
    ['a list in its place', () => ['x']],
    ['a string in its place', () => 'x'],
    ['null in its place', () => null],
  ];

  it.each(BAD)('an ext with %s is ext-bounds, on each of the nine kinds of object', (_what, make) => {
    for (const [, find, path] of KINDS) {
      const chart = club();
      find(chart).ext = make();
      const problems = validateChart(chart);
      expect(rules(problems)).toEqual(['ext-bounds']);
      for (const problem of problems) expect(problem.path.startsWith(`${path}/ext`)).toBe(true);
    }
  });

  it('an ext at its bounds is accepted: 256 astral code points, a key of 32 characters, an empty ext', () => {
    const chart = club();
    chart.ext = { ['k'.repeat(32)]: astral.repeat(256), k2_: '', zero: 0, no: false };
    chart.levels[0].ext = {};
    expect(validateChart(chart)).toEqual([]);
  });

  it('an ext read from JSON with 1e999 or a key __proto__ is ext-bounds', () => {
    const withNumber = parseChart(clubText.replace('"schemaVersion": 1,', '"schemaVersion": 1, "ext": {"gain": 1e999},'));
    expect(places(withNumber.problems)).toEqual(['ext-bounds /ext/gain']);
    const withProto = parseChart(clubText.replace('"schemaVersion": 1,', '"schemaVersion": 1, "ext": {"__proto__": 1},'));
    expect(rules(withProto.problems)).toEqual(['ext-bounds']);
  });

  it('two seats that differ only in ext are still one label twice', () => {
    const chart = club();
    const [first, second] = chart.levels[0].sections[0].rows[0].seats;
    second.label = first.label;
    first.ext = { label: 'one' };
    second.ext = { label: 'two' };
    expect(places(validateChart(chart))).toEqual(['seat-label-unique /levels/0/sections/0/rows/0/seats/1/label']);
  });

  it('no other rule reads ext: not a row label, a name, an id or a category', () => {
    const chart = club();
    const [stalls, circle] = chart.levels[0].sections;
    stalls.rows[1].label = stalls.rows[0].label;
    stalls.rows[0].ext = { label: 'one' };
    stalls.rows[1].ext = { label: 'two' };
    circle.name = stalls.name;
    stalls.ext = { name: 'one' };
    circle.ext = { name: 'two', id: 'S1', default_category: 'Z' };
    expect(places(validateChart(chart)).sort()).toEqual(['place-name-unique /levels/0/sections/1/name', 'row-label-unique /levels/0/sections/0/rows/1/label']);
  });
});

describe('labels and names', () => {
  it('two seat labels that differ by a variation selector, or by a kind of space, are one label twice', () => {
    for (const [first, second] of [
      ['2', '2\uFE0F'],
      ['A 1', 'A\u00A01'],
      ['A 1', 'A  1'],
      ['A1', 'A\u200D1'],
    ] as const) {
      const chart = club();
      chart.levels[0].tables[0].seats[0].label = first;
      chart.levels[0].tables[0].seats[1].label = second;
      expect(places(validateChart(chart))).toEqual(['seat-label-unique /levels/0/tables/0/seats/1/label']);
    }
  });

  it('a seat label may be used again in another row, and a row label in another section', () => {
    const chart = club();
    expect(chart.levels[0].sections[0].rows[0].label).toBe(chart.levels[0].sections[1].rows[0].label);
    expect(chart.levels[0].sections[0].rows[0].seats[0].label).toBe(chart.levels[0].sections[0].rows[1].seats[0].label);
    expect(validateChart(chart)).toEqual([]);
  });

  it('the names of sections, areas and tables are one set, across levels', () => {
    const chart = club();
    chart.levels.push({ id: 'upper', name: 'Upper floor', areas: [{ ...area('GA2', 5), name: 'Table 1' }] });
    expect(places(validateChart(chart))).toEqual(['place-name-unique /levels/1/areas/0/name']);
  });

  it('a shape may carry a label, which is printable text', () => {
    const chart = club();
    chart.levels[0].shapes[0].label = 'Stage';
    expect(validateChart(chart)).toEqual([]);
    chart.levels[0].shapes[0].label = 'Table 1';
    expect(validateChart(chart)).toEqual([]);
    chart.levels[0].shapes[0].label = 'Main\tstage';
    expect(places(validateChart(chart))).toEqual(['text-printable /levels/0/shapes/0/label']);
    chart.levels[0].shapes[0].label = '';
    expect(places(validateChart(chart))).toEqual(['text-printable /levels/0/shapes/0/label']);
  });

  it('an area and a table with an entrance are valid', () => {
    const chart = club();
    chart.levels[0].areas[0].entrance = 'Door 3';
    chart.levels[0].tables[0].entrance = 'Door 3';
    expect(validateChart(chart)).toEqual([]);
  });

  it('an entrance is printable text on a section, an area and a table', () => {
    for (const path of ['sections', 'areas', 'tables']) {
      const viaSchema = club();
      viaSchema.levels[0][path][0].entrance = 'Door\t3';
      expect(places(validateChart(viaSchema))).toEqual([`text-printable /levels/0/${path}/0/entrance`]);
      const viaCode = club();
      viaCode.levels[0][path][0].entrance = `Door ${String.fromCodePoint(0xe0001)}3`;
      expect(places(validateChart(viaCode))).toEqual([`text-printable /levels/0/${path}/0/entrance`]);
    }
  });

  it('every name and label of a chart is held to the rule in code as well as by the schema', () => {
    const tag = String.fromCodePoint(0xe0001);
    const texts: [(chart: any) => any, string, string][] = [
      [(chart) => chart, 'name', '/name'],
      [(chart) => chart.categories[1], 'name', '/categories/1/name'],
      [(chart) => chart.levels[0], 'name', '/levels/0/name'],
      [(chart) => chart.levels[0].sections[1], 'name', '/levels/0/sections/1/name'],
      [(chart) => chart.levels[0].sections[0].rows[1], 'label', '/levels/0/sections/0/rows/1/label'],
      [(chart) => chart.levels[0].sections[0].rows[1].seats[2], 'label', '/levels/0/sections/0/rows/1/seats/2/label'],
      [(chart) => chart.levels[0].areas[0], 'name', '/levels/0/areas/0/name'],
      [(chart) => chart.levels[0].tables[0], 'name', '/levels/0/tables/0/name'],
      [(chart) => chart.levels[0].tables[0].seats[1], 'label', '/levels/0/tables/0/seats/1/label'],
      [(chart) => chart.levels[0].shapes[0], 'label', '/levels/0/shapes/0/label'],
    ];
    for (const [find, key, path] of texts) {
      const chart = club();
      find(chart)[key] = `X${tag}`;
      expect(places(validateChart(chart))).toEqual([`text-printable ${path}`]);
    }
  });
});

describe('companion seats', () => {
  it('a seat that is companion and wheelchair, alone in its row, is companion-needs-wheelchair', () => {
    const chart = club();
    chart.levels[0].sections[0].rows[1].seats[0].flags = ['wheelchair', 'companion'];
    expect(places(validateChart(chart))).toEqual(['companion-needs-wheelchair /levels/0/sections/0/rows/1/seats/0/flags']);
  });

  it('the same seat beside another wheelchair seat is valid', () => {
    const chart = club();
    chart.levels[0].sections[0].rows[1].seats[0].flags = ['wheelchair', 'companion'];
    chart.levels[0].sections[0].rows[1].seats[2].flags = ['wheelchair'];
    expect(validateChart(chart)).toEqual([]);
  });

  it('a table counts as the row, and a wheelchair seat in another row does not count', () => {
    const chart = club();
    chart.levels[0].tables[0].seats[0].flags = ['companion', 'wheelchair'];
    expect(places(validateChart(chart))).toEqual(['companion-needs-wheelchair /levels/0/tables/0/seats/0/flags']);
    chart.levels[0].tables[0].seats[1].flags = ['companion', 'wheelchair'];
    expect(validateChart(chart)).toEqual([]);
    const other = club();
    other.levels[0].sections[0].rows[1].seats[0].flags = ['companion'];
    expect(places(validateChart(other))).toEqual(['companion-needs-wheelchair /levels/0/sections/0/rows/1/seats']);
  });
});

describe('ceilings', () => {
  it('a chart of 30,001 seats is refused with rule ceiling at /levels and one of 30,000 is accepted', () => {
    expect(validateChart(hall(30000))).toEqual([]);
    expect(places(validateChart(hall(30001)))).toEqual(['ceiling /levels']);
  });

  it('an override larger than the ceiling throws RangeError', () => {
    const chart = club();
    expect(() => validateChart(chart, { ceilings: { seats: 30001 } })).toThrow(RangeError);
    expect(() => parseChart(clubText, { ceilings: { chartBytes: CEILINGS.chartBytes + 1 } })).toThrow(RangeError);
    for (const name of Object.keys(CEILINGS) as (keyof Ceilings)[]) {
      expect(() => validateChart(chart, { ceilings: { [name]: CEILINGS[name] + 1 } })).toThrow(RangeError);
      expect(validateChart(chart, { ceilings: { [name]: CEILINGS[name] } })).toEqual([]);
    }
  });

  it('an override that is not a whole number from zero up, or that names no ceiling, throws RangeError', () => {
    const chart = club();
    for (const value of [-1, 1.5, NaN, Infinity, '5', null]) {
      expect(() => validateChart(chart, { ceilings: { seats: value as number } })).toThrow(RangeError);
    }
    expect(() => validateChart(chart, { ceilings: { seat: 5 } as Partial<Ceilings> })).toThrow(RangeError);
    expect(validateChart(chart, { ceilings: { seats: undefined } })).toEqual([]);
    expect(validateChart(chart, { ceilings: {} })).toEqual([]);
    expect(validateChart(chart, {})).toEqual([]);
  });

  it('an override of zero refuses the first one', () => {
    expect(places(validateChart(club(), { ceilings: { areas: 0 } }))).toEqual(['ceiling /levels']);
  });

  const many = (count: number, make: (index: number) => any): any[] => Array.from({ length: count }, (_, index) => make(index + 1));
  const shape = (points: number): any => ({ kind: 'decor', points: many(points, (index) => [index, index % 7]) });
  /** For each ceiling of a chart, a chart that holds `n` of what it bounds, and where the refusal is. */
  const AT: [keyof Ceilings, (n: number) => any, string][] = [
    ['categories', (n) => chartOf({ areas: [area('GA', 1)] }, { categories: many(n, (index) => ({ id: index === 1 ? 'A' : `C${index}`, name: 'Band', color: '#000000' })) }), '/categories'],
    ['levels', (n) => ({ ...chartOf({}), levels: many(n, (index) => ({ id: `L${index}`, name: 'Level', areas: [area(`GA${index}`, 1)] })) }), '/levels'],
    ['sectionsAndTables', (n) => chartOf({ sections: many(Math.ceil(n / 2), (index) => section(`s${index}`, 1)), tables: many(Math.floor(n / 2), (index) => table(`t${index}`, 1)) }), '/levels'],
    ['areas', (n) => chartOf({ areas: many(n, (index) => area(`GA${index}`, 1)) }), '/levels'],
    ['rowsPerSection', (n) => chartOf({ sections: [section('s1', n, 1)] }), '/levels/0/sections/0/rows'],
    ['seatsPerRow', (n) => chartOf({ sections: [section('s1', n, n)] }), '/levels/0/sections/0/rows/0/seats'],
    ['seatsPerTable', (n) => chartOf({ tables: [table('t1', n)] }), '/levels/0/tables/0/seats'],
    ['seatsPerSection', (n) => chartOf({ sections: [section('s1', n)] }), '/levels/0/sections/0'],
    ['seats', (n) => hall(n), '/levels'],
    ['placesPerArea', (n) => chartOf({ areas: [area('GA', n)] }), '/levels/0/areas/0/capacity'],
    ['places', (n) => chartOf({ areas: [area('GA1', n - 1), area('GA2', 1)] }), '/levels'],
    ['shapesPerLevel', (n) => chartOf({ areas: [area('GA', 1)], shapes: many(n, () => shape(3)) }), '/levels/0/shapes'],
    ['pointsPerShape', (n) => chartOf({ areas: [area('GA', 1)], shapes: [shape(n)] }), '/levels/0/shapes/0/points'],
    ['pointsPerShape', (n) => chartOf({ areas: [{ ...area('GA', 1), shape: shape(n).points }] }), '/levels/0/areas/0/shape'],
    ['coordinateAbs', (n) => chartOf({ tables: [{ ...table('t1', 1), seats: [seat('t1-1', '1', { x: n })] }] }), '/levels/0/tables/0/seats/0/x'],
    ['coordinateAbs', (n) => chartOf({ tables: [{ ...table('t1', 1), seats: [seat('t1-1', '1', { y: -n })] }] }), '/levels/0/tables/0/seats/0/y'],
    ['coordinateAbs', (n) => chartOf({ areas: [area('GA', 1)], shapes: [{ kind: 'wall', points: [[0, 0], [1, -n], [2, 2]] }] }), '/levels/0/shapes/0/points/1/1'],
    ['coordinateAbs', (n) => chartOf({ areas: [{ ...area('GA', 1), shape: [[0, 0], [n, 1], [2, 2]] }] }), '/levels/0/areas/0/shape/1/0'],
    ['rank', (n) => chartOf({ tables: [{ ...table('t1', 1), seats: [seat('t1-1', '1', { rank: n })] }] }), '/levels/0/tables/0/seats/0/rank'],
  ];

  it.each(AT)('the ceiling %s takes its own number and refuses one more', (name, make, path) => {
    expect(validateChart(make(CEILINGS[name]))).toEqual([]);
    expect(places(validateChart(make(CEILINGS[name] + 1)))).toEqual([`ceiling ${path}`]);
  });

  it.each(AT)('the ceiling %s, lowered, takes its new number and refuses one more', (name, make, path) => {
    const lowered = 5;
    expect(validateChart(make(lowered), { ceilings: { [name]: lowered } })).toEqual([]);
    expect(places(validateChart(make(lowered + 1), { ceilings: { [name]: lowered } }))).toEqual([`ceiling ${path}`]);
  });

  it('isTooLarge is true for a chart refused only by a lowered ceiling and false for one that also has a duplicate id', () => {
    const chart = club();
    const tooLarge = validateChart(chart, { ceilings: { seats: 9 } });
    expect(tooLarge).toHaveLength(1);
    expect(isTooLarge(tooLarge)).toBe(true);
    chart.levels[0].sections[1].rows[0].seats[0].id = 'S1-A-3';
    const both = validateChart(chart, { ceilings: { seats: 9 } });
    expect(rules(both).sort()).toEqual(['ceiling', 'id-unique']);
    expect(isTooLarge(both)).toBe(false);
    expect(isTooLarge([])).toBe(false);
    expect(isTooLarge(validateChart(null))).toBe(false);
    expect(isTooLarge(validateChart(hall(30001)))).toBe(true);
    expect(isTooLarge(parseChart(clubText, { ceilings: { chartBytes: 10 } }).problems)).toBe(true);
  });
});

describe('parseChart', () => {
  const bytes = clubText.length;

  it('answers the chart when it is valid, and no chart when it is not', () => {
    expect(parseChart(clubText)).toEqual({ chart: club(), problems: [] });
    const refused = parseChart(clubText.replace('"units": "m"', '"units": "ft"'));
    expect(refused.chart).toBeNull();
    expect(places(refused.problems)).toEqual(['schema /units']);
  });

  it('a text that is not JSON, or not a text, gives one schema problem', () => {
    for (const text of ['', '{', 'not json', undefined, null, 42, {}]) {
      const { chart, problems } = parseChart(text as string);
      expect(chart).toBeNull();
      expect(places(problems)).toEqual(['schema ']);
    }
  });

  it('a text that starts with a byte order mark is refused, though the rest is a valid chart', () => {
    const mark = String.fromCharCode(0xfeff);
    expect(parseChart(clubText).problems).toEqual([]);
    expect(parseChart(`${mark}${clubText}`)).toEqual({
      chart: null,
      problems: [{ rule: 'schema', path: '', message: 'the text starts with a byte order mark, which is not JSON' }],
    });
  });

  it('what JSON does not have is refused: NaN, Infinity, a comment, a trailing comma, a single quote', () => {
    const texts = [
      clubText.replace('"x": 3,', '"x": NaN,'),
      clubText.replace('"x": 3,', '"x": Infinity,'),
      clubText.replace('"x": 3,', '"x": -Infinity,'),
      clubText.replace('"schemaVersion": 1,', '"schemaVersion": 1, "ext": {"gain": NaN},'),
      clubText.replace('"schemaVersion": 1,', '"schemaVersion": 1, // the version'),
      clubText.replace('"schemaVersion": 1,', '"schemaVersion": 1, /* the version */'),
      clubText.replace(/\}\n$/, ',}\n'),
      clubText.replace('"flags": []', '"flags": [,]'),
      clubText.replace('"units": "m"', "'units': 'm'"),
    ];
    for (const text of texts) {
      expect(text).not.toBe(clubText);
      expect(places(parseChart(text).problems)).toEqual(['schema ']);
    }
  });

  it('parseChart of a text above chartBytes answers ceiling and JSON.parse is not called', () => {
    const parse = vi.spyOn(JSON, 'parse');
    expect(clubText).toMatch(/^[\x20-\x7E\n]+$/);
    expect(places(parseChart(clubText, { ceilings: { chartBytes: bytes - 1 } }).problems)).toEqual(['ceiling ']);
    expect(places(parseChart(' '.repeat(CEILINGS.chartBytes + 1)).problems)).toEqual(['ceiling ']);
    expect(parse).not.toHaveBeenCalled();
    expect(parseChart(clubText, { ceilings: { chartBytes: bytes } }).problems).toEqual([]);
    expect(parse).toHaveBeenCalledTimes(1);
  });

  it('counts the text in UTF-8 bytes', () => {
    const parse = vi.spyOn(JSON, 'parse');
    // One character more of two, of three and of four bytes: the same count of characters as bytes would miss each.
    const grown: [string, number][] = [
      ['\u00E9', 2],
      ['\u20AC', 3],
      [String.fromCodePoint(0x1f600), 4],
    ];
    for (const [character, size] of grown) {
      const text = clubText.replace('Sample Club', `Sample Club${character}`);
      expect(places(parseChart(text, { ceilings: { chartBytes: bytes + size - 1 } }).problems)).toEqual(['ceiling ']);
      expect(parse).not.toHaveBeenCalled();
      expect(parseChart(text, { ceilings: { chartBytes: bytes + size } }).problems).toEqual([]);
      parse.mockClear();
    }
  });

  it('a duplicate key is read as its last value', () => {
    const text = clubText.replace('"schemaVersion": 1,', '"schemaVersion": 2, "schemaVersion": 1, "units": "ft",');
    expect(parseChart(text).problems).toEqual([]);
    expect(parseChart(text).chart?.units).toBe('m');
  });
});

describe('parseChartBytes', () => {
  const bytes = (): Uint8Array => new Uint8Array(Buffer.from(clubText, 'utf8'));
  const withBytes = (at: number, remove: number, put: number[]): Uint8Array => {
    const from = bytes();
    return new Uint8Array([...from.subarray(0, at), ...put, ...from.subarray(at + remove)]);
  };
  const name = clubText.indexOf('Sample Club');

  it('answers what parseChart answers of the text, when the bytes are UTF-8', () => {
    expect(parseChartBytes(bytes())).toEqual(parseChart(clubText));
    expect(parseChartBytes(Buffer.from(clubText, 'utf8'))).toEqual(parseChart(clubText));
    const accented = clubText.replace('Sample Club', `Sample Cl${String.fromCharCode(0xfc)}b ${String.fromCodePoint(0x1f600)}`);
    expect(parseChartBytes(Buffer.from(accented, 'utf8'))).toEqual(parseChart(accented));
    expect(parseChartBytes(Buffer.from(accented, 'utf8')).problems).toEqual([]);
    const refused = clubText.replace('"units": "m"', '"units": "ft"');
    expect(parseChartBytes(Buffer.from(refused, 'utf8'))).toEqual(parseChart(refused));
    expect(parseChartBytes(Buffer.from(refused, 'utf8')).chart).toBeNull();
  });

  it.each([
    ['a byte that is no UTF-8 at all', withBytes(name + 9, 1, [0xfc])],
    ['a byte of a sequence without its start', withBytes(name, 0, [0x80])],
    ['a sequence cut short', withBytes(name, 0, [0xe2, 0x82])],
    ['a surrogate written as three bytes', withBytes(name, 0, [0xed, 0xa0, 0x80])],
    ['a pair of surrogates written as six bytes', withBytes(name, 0, [0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80])],
    ['a letter in two bytes where one is the only form', withBytes(name + 7, 1, [0xc1, 0x83])],
    ['a code point above U+10FFFF', withBytes(name, 0, [0xf4, 0x90, 0x80, 0x80])],
    ['UTF-16 behind its mark', new Uint8Array([0xff, 0xfe, ...Buffer.from(clubText, 'utf16le')])],
  ])('bytes that are not well-formed UTF-8 are one schema problem: %s', (_what, data) => {
    expect(parseChartBytes(data)).toEqual({
      chart: null,
      problems: [{ rule: 'schema', path: '', message: 'the bytes are not well-formed UTF-8' }],
    });
  });

  it('UTF-16 without a mark is bytes of UTF-8 that are not JSON: one schema problem all the same', () => {
    expect(places(parseChartBytes(new Uint8Array(Buffer.from(clubText, 'utf16le'))).problems)).toEqual(['schema ']);
  });

  it('a byte order mark is refused, as it is in a text', () => {
    const marked = new Uint8Array([0xef, 0xbb, 0xbf, ...bytes()]);
    expect(parseChartBytes(marked)).toEqual(parseChart(`${String.fromCharCode(0xfeff)}${clubText}`));
    expect(parseChartBytes(marked).problems[0]?.message).toMatch(/byte order mark/);
  });

  it('counts the bytes it is handed, before it reads them', () => {
    const decode = vi.spyOn(TextDecoder.prototype, 'decode');
    const size = bytes().length;
    expect(places(parseChartBytes(bytes(), { ceilings: { chartBytes: size - 1 } }).problems)).toEqual(['ceiling ']);
    expect(decode).not.toHaveBeenCalled();
    expect(parseChartBytes(bytes(), { ceilings: { chartBytes: size } }).problems).toEqual([]);
    expect(decode).toHaveBeenCalledTimes(1);
    expect(() => parseChartBytes(bytes(), { ceilings: { chartBytes: CEILINGS.chartBytes + 1 } })).toThrow(RangeError);
  });

  it('something that is not bytes gives one schema problem', () => {
    for (const data of [clubText, undefined, null, 42, {}, [1, 2], new ArrayBuffer(4), new Uint16Array(4)]) {
      expect(parseChartBytes(data as Uint8Array)).toEqual({
        chart: null,
        problems: [{ rule: 'schema', path: '', message: 'the bytes of a chart are a Uint8Array' }],
      });
    }
  });
});

describe('a chart that is valid JSON and hostile', () => {
  it('parseChart of 200,000 opening brackets answers one schema problem', () => {
    expect(places(parseChart('['.repeat(200000)).problems)).toEqual(['schema ']);
    expect(places(parseChart('{"a":'.repeat(200000)).problems)).toEqual(['schema ']);
  });

  it('megabytes of nesting, closed, give one schema problem wherever they stand', () => {
    const depth = 1000000;
    const nest = `${'['.repeat(depth)}${']'.repeat(depth)}`;
    expect(parseChart(nest).problems).toHaveLength(1);
    expect(rules(parseChart(nest).problems)).toEqual(['schema']);
    const inLevels = parseChart(clubText.replace('"units": "m",', `"units": ${nest},`));
    expect(inLevels.problems).toHaveLength(1);
    expect(rules(inLevels.problems)).toEqual(['schema']);
    // The same without a parser: an object as deep, handed to the validator.
    let deep: unknown = [];
    for (let index = 0; index < depth; index += 1) deep = [deep];
    expect(rules(validateChart(deep))).toEqual(['schema']);
    expect(places(validateChart({ ...club(), levels: deep }))).toEqual(['schema /levels/0']);
    expect(places(validateChart({ ...club(), ext: { deep } }))).toEqual(['ext-bounds /ext/deep']);
  });

  it('a root key __proto__ is a schema problem and Object.prototype is unchanged', () => {
    const before = Object.getOwnPropertyNames(Object.prototype).sort();
    const text = clubText.replace('"schemaVersion": 1,', '"schemaVersion": 1, "__proto__": {"polluted": true},');
    const { chart, problems } = parseChart(text);
    expect(chart).toBeNull();
    expect(places(problems)).toEqual(['schema ']);
    expect(problems[0]?.message).toContain('__proto__');
    const inside = clubText.replace('"id": "S1",', '"id": "S1", "__proto__": {"polluted": true}, "constructor": {"prototype": {"polluted": true}},');
    expect(places(parseChart(inside).problems)).toEqual(['schema /levels/0/sections/0']);
    expect(({} as any).polluted).toBeUndefined();
    expect(Object.getOwnPropertyNames(Object.prototype).sort()).toEqual(before);
  });

  it('a row of 200,000 seats is refused by the schema in under 5,000 ms', { timeout: 5000 }, () => {
    const chart = chartOf({ sections: [section('s1', 200000, 200000)] });
    expect(places(validateChart(chart))).toEqual(['ceiling /levels/0/sections/0/rows/0/seats']);
  });

  it('200,000 of anything else a chart lists is refused in under 5,000 ms', { timeout: 5000 }, () => {
    const count = 200000;
    const flags = chartOf({ tables: [{ ...table('t1', 1), seats: [seat('t1-1', '1', { flags: Array.from({ length: count }, (_, index) => `flag-${index}`) })] }] });
    expect(places(validateChart(flags))).toEqual(['schema /levels/0/tables/0/seats/0/flags/0']);
    // The same count of flags the format knows: the list is refused for holding one twice.
    const known = ['wheelchair', 'companion', 'restricted_view'];
    flags.levels[0].tables[0].seats[0].flags = Array.from({ length: count }, (_, index) => known[index === count - 1 ? 2 : index === count - 2 ? 1 : 0]);
    expect(places(validateChart(flags))).toEqual(['schema /levels/0/tables/0/seats/0/flags']);
    const keys = chartOf({ areas: [area('GA', 1)] }, { ext: Object.fromEntries(Array.from({ length: count }, (_, index) => [`k${index}`, index])) });
    expect(places(validateChart(keys))).toEqual(['ext-bounds /ext']);
    const ids = hall(30000);
    for (const [index, each] of ids.levels[0].sections[0].rows[0].seats.entries()) each.id = index % 2 === 0 ? 'twice' : each.id;
    expect(rules(validateChart(ids))).toEqual(['id-unique']);
    const labels = hall(30000);
    for (const part of labels.levels[0].sections) for (const each of part.rows) for (const one of each.seats) one.label = '1';
    expect(rules(validateChart(labels))).toEqual(['seat-label-unique']);
  });
});

describe('the generated schema code', () => {
  it('the generated schema code is what the build script writes', () => {
    const committed = readFileSync(new URL('./schema.generated.js', import.meta.url), 'utf8');
    expect(generateSchemaCode()).toBe(committed);
  });

  it('the generated code needs nothing at run time: no import, no require, no code made from text', () => {
    const committed = readFileSync(new URL('./schema.generated.js', import.meta.url), 'utf8');
    expect(committed).not.toMatch(/\brequire\s*\(/);
    expect(committed).not.toMatch(/^\s*import\b/m);
    expect(committed).not.toMatch(/\bimport\s*\(/);
    expect(committed).not.toMatch(/\beval\s*\(|\bnew\s+Function\b|\bFunction\s*\(/);
  });
});
