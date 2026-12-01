import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { vectorsText } from '../../scripts/freeze-split-vectors.mjs';
import * as format from './index';
import {
  DocumentError,
  InvalidChartError,
  documentBytes,
  documentText,
  joinChart,
  parseChartBytes,
  seatCategory,
  splitChart,
  validateChart,
  type Area,
  type Category,
  type Chart,
  type ChartIndex,
  type Row,
  type Seat,
  type SectionDocument,
} from './index';

const SPEC = new URL('../../spec/v1/', import.meta.url);
const bytesOf = (path: string): Buffer => readFileSync(new URL(path, SPEC));
const json = (path: string) => JSON.parse(bytesOf(path).toString('utf8'));
const sha256 = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

interface Pinned {
  length: number;
  sha256: string;
}
interface Vector {
  name: string;
  /** A path from the folder of the vectors file, or the chart itself. */
  chart: string | Chart;
  index: ChartIndex;
  sections: SectionDocument[];
  bytes: { index: Pinned; sections: Pinned[] };
}
interface Vectors {
  about: string;
  counts: { vectors: number; refused: number; canonical: number };
  vectors: Vector[];
  refused: { name: string; chart: unknown; rule: string }[];
  canonical: { name: string; json: string; canonical: string }[];
}

const vectors: Vectors = json('split.vectors.json');
const vector = (name: string): Vector => {
  const found = vectors.vectors.find((entry) => entry.name === name);
  if (found === undefined) throw new Error(`no vector is named ${name}`);
  return found;
};

/** The chart of a vector, read the way a reader reads a chart: a sample from its bytes. */
function chartOf(entry: Vector): Chart {
  if (typeof entry.chart !== 'string') return entry.chart;
  const read = parseChartBytes(bytesOf(entry.chart));
  if (read.chart === null) throw new Error(`${entry.chart} is not a valid chart`);
  return read.chart;
}

/** The value as a JSON text gives it back: a negative zero is zero, as the format has it. */
const asJson = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object') {
    for (const item of Object.values(value)) deepFreeze(item);
    Object.freeze(value);
  }
  return value;
}

/** Every object and list a value holds, itself included. */
function objectsOf(value: unknown, found = new Set<object>()): Set<object> {
  if (value !== null && typeof value === 'object') {
    found.add(value);
    for (const item of Object.values(value)) objectsOf(item, found);
  }
  return found;
}

const fromSamples = vectors.vectors.filter((entry) => typeof entry.chart === 'string');
const inline = vectors.vectors.filter((entry) => typeof entry.chart !== 'string');

// ---------------------------------------------------------------------------
// What a person reading each inline chart writes down as its split. Nothing
// here is computed: the vectors file is held to these, and so is the code.
// ---------------------------------------------------------------------------

const A: Category = { id: 'A', name: 'Seated', color: '#1F6FEB' };
const seat = (id: string, label: string, x: number, y: number, more: Partial<Seat> = {}): Seat => ({ id, label, x, y, rank: 1, flags: [], ...more });
const top = { schemaVersion: 1, kind: 'chart-index' } as const;
const doc = { schemaVersion: 1, kind: 'chart-section' } as const;

const standing: Area = { id: 'GA', name: 'Standing', capacity: 50, defaultCategory: 'A', shape: [[0, 0], [10, 0], [10, 5]] };

const slopeRows: Row[] = [
  { id: 'S1-A', label: 'A', seats: [seat('a1', '1', -2.5, 0.25), seat('a2', '2', -10.125, -0.5), seat('a3', '3', 0.1, 3.75), seat('a4', '4', 7.5, -3.25), seat('a5', '5', 1.5, 1e-7)] },
  { id: 'S1-B', label: 'B', seats: [seat('b1', '1', -0.000001, 12.5), seat('b2', '2', 99.99, -20.75)] },
];

const pricedRows: Row[] = [
  { id: 'R1', label: '1', seats: [seat('a', '1', 0, 0), seat('b', '2', 1, 0, { category: '2' })] },
  { id: 'R2', label: '2', category: 'B-1', seats: [seat('c', '1', 0, 1), seat('d', '2', 1, 1, { category: 'B.1' }), seat('e', '3', 2, 1, { category: '10' })] },
  {
    id: 'R3',
    label: '3',
    category: 'constructor',
    seats: [seat('f', '1', 0, 2), seat('g', '2', 1, 2, { category: 'B1' }), seat('h', '3', 2, 2, { category: 'B_1' }), seat('i', '4', 3, 2, { category: 'Ba' })],
  },
];
const B: Category = { id: 'B', name: 'Balcony', color: '#D29922' };
const apartRows: Row[] = [
  { id: 'S1-A', label: 'A', category: 'B', seats: [seat('S1-A-1', '1', 0, 0), seat('S1-A-2', '2', 1, 0)] },
  { id: 'S1-B', label: 'B', seats: [seat('S1-B-1', '1', 0, 1, { category: 'B' })] },
];
const pricedCategories: Category[] = ['10', '2', 'B-1', 'B.1', 'B1', 'B_1', 'Ba', 'constructor', 'unused'].map((id) => ({ id, name: `Price ${id}`, color: '#1F6FEB' }));
const pricedTable = { id: 'T1', name: 'Table 1', defaultCategory: '2', seats: [seat('t1', '1', 10, 0), seat('t2', '2', 11, 0, { category: 'Ba' })] };

const extSection = {
  id: 'S1',
  name: 'Stalls',
  entrance: 'Door 1',
  defaultCategory: 'A',
  rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 0, 0, { ext: { of: 'seat' } })], ext: { of: 'row' } }],
  ext: { of: 'section' },
};

const byteSeatExt = {
  quote: '"\\/',
  controls: '\b\t\n\f\r\u0000\u001f\u007f',
  line_ends: '\u2028\u2029',
  letters: '\u00e9\ud55c\ud83d\ude00',
  decomposed: 'e\u0301',
  n1: 0.30000000000000004,
  n2: 123456789012345680000,
  n3: -1.5e-7,
  n4: 100,
  n5: 5e-324,
  n6: 1.7976931348623157e308,
};
const byteSection = { id: 'S1', name: 'Stalls', defaultCategory: 'A', rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 0, 0, { ext: byteSeatExt })] }] };

const HAND: Record<string, { index: ChartIndex; sections: SectionDocument[] }> = {
  'level-with-only-an-area': {
    index: { ...top, name: 'Standing only', units: 'm', categories: [A], levels: [{ id: 'floor', name: 'Floor', areas: [standing] }] },
    sections: [],
  },
  'level-with-only-a-table': {
    index: {
      ...top,
      name: 'Tables only',
      units: 'm',
      categories: [A],
      levels: [{ id: 'floor', name: 'Floor', tables: [{ id: 'T1', name: 'Table 1', defaultCategory: 'A', seats: [seat('T1-1', '1', 1, 1), seat('T1-2', '2', 2, 1)] }] }],
    },
    sections: [],
  },
  'row-of-one-seat': {
    index: {
      ...top,
      name: 'One seat',
      units: 'm',
      categories: [A],
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Box',
              defaultCategory: 'A',
              seatCount: 1,
              seatsByCategory: { A: 1 },
              bounds: [3, 7, 3, 7],
              rows: [{ id: 'S1-A', label: 'A', seatCount: 1, span: [3, 7, 3, 7, 3, 7] }],
            },
          ],
        },
      ],
    },
    sections: [{ ...doc, levelId: 'floor', section: { id: 'S1', name: 'Box', defaultCategory: 'A', rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 3, 7)] }] } }],
  },
  'row-of-four-seats': {
    index: {
      ...top,
      name: 'Four seats',
      units: 'm',
      categories: [A],
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Bench',
              defaultCategory: 'A',
              seatCount: 4,
              seatsByCategory: { A: 4 },
              bounds: [1, 5, 4, 8],
              rows: [{ id: 'S1-A', label: 'A', seatCount: 4, span: [1, 5, 3, 7, 4, 8] }],
            },
          ],
        },
      ],
    },
    sections: [
      {
        ...doc,
        levelId: 'floor',
        section: {
          id: 'S1',
          name: 'Bench',
          defaultCategory: 'A',
          rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 1, 5), seat('S1-A-2', '2', 2, 6), seat('S1-A-3', '3', 3, 7), seat('S1-A-4', '4', 4, 8)] }],
        },
      },
    ],
  },
  'two-levels': {
    index: {
      ...top,
      name: 'Two levels',
      units: 'm',
      categories: [A],
      levels: [
        {
          id: 'upper',
          name: 'Upper',
          sections: [
            {
              id: 'Z',
              name: 'Circle',
              defaultCategory: 'A',
              seatCount: 2,
              seatsByCategory: { A: 2 },
              bounds: [0, 0, 1, 0],
              rows: [{ id: 'Z-1', label: '1', seatCount: 2, span: [0, 0, 1, 0, 1, 0] }],
            },
          ],
        },
        {
          id: 'lower',
          name: 'Lower',
          sections: [
            {
              id: 'M',
              name: 'Stalls left',
              defaultCategory: 'A',
              seatCount: 1,
              seatsByCategory: { A: 1 },
              bounds: [0, 10, 0, 10],
              rows: [{ id: 'M-1', label: '1', seatCount: 1, span: [0, 10, 0, 10, 0, 10] }],
            },
            {
              id: 'B',
              name: 'Stalls right',
              defaultCategory: 'A',
              seatCount: 1,
              seatsByCategory: { A: 1 },
              bounds: [5, 10, 5, 10],
              rows: [{ id: 'B-1', label: '1', seatCount: 1, span: [5, 10, 5, 10, 5, 10] }],
            },
          ],
        },
      ],
    },
    sections: [
      {
        ...doc,
        levelId: 'upper',
        section: { id: 'Z', name: 'Circle', defaultCategory: 'A', rows: [{ id: 'Z-1', label: '1', seats: [seat('Z-1-1', '1', 0, 0), seat('Z-1-2', '2', 1, 0)] }] },
      },
      { ...doc, levelId: 'lower', section: { id: 'M', name: 'Stalls left', defaultCategory: 'A', rows: [{ id: 'M-1', label: '1', seats: [seat('M-1-1', '1', 0, 10)] }] } },
      { ...doc, levelId: 'lower', section: { id: 'B', name: 'Stalls right', defaultCategory: 'A', rows: [{ id: 'B-1', label: '1', seats: [seat('B-1-1', '1', 5, 10)] }] } },
    ],
  },
  'negative-and-fractional-coordinates': {
    index: {
      ...top,
      name: 'Slope hall',
      units: 'm',
      categories: [A],
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Slope',
              defaultCategory: 'A',
              seatCount: 7,
              seatsByCategory: { A: 7 },
              bounds: [-10.125, -20.75, 99.99, 12.5],
              rows: [
                { id: 'S1-A', label: 'A', seatCount: 5, span: [-2.5, 0.25, 0.1, 3.75, 1.5, 1e-7] },
                { id: 'S1-B', label: 'B', seatCount: 2, span: [-0.000001, 12.5, 99.99, -20.75, 99.99, -20.75] },
              ],
            },
          ],
        },
      ],
    },
    sections: [{ ...doc, levelId: 'floor', section: { id: 'S1', name: 'Slope', defaultCategory: 'A', rows: slopeRows } }],
  },
  'section-without-entrance': {
    index: {
      ...top,
      name: 'Doors',
      units: 'm',
      categories: [A],
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Stalls',
              entrance: 'Door 1',
              defaultCategory: 'A',
              seatCount: 1,
              seatsByCategory: { A: 1 },
              bounds: [0, 0, 0, 0],
              rows: [{ id: 'S1-A', label: 'A', seatCount: 1, span: [0, 0, 0, 0, 0, 0] }],
            },
            {
              id: 'S2',
              name: 'Circle',
              defaultCategory: 'A',
              seatCount: 1,
              seatsByCategory: { A: 1 },
              bounds: [0, 5, 0, 5],
              rows: [{ id: 'S2-A', label: 'A', seatCount: 1, span: [0, 5, 0, 5, 0, 5] }],
            },
          ],
        },
      ],
    },
    sections: [
      {
        ...doc,
        levelId: 'floor',
        section: { id: 'S1', name: 'Stalls', entrance: 'Door 1', defaultCategory: 'A', rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 0, 0)] }] },
      },
      { ...doc, levelId: 'floor', section: { id: 'S2', name: 'Circle', defaultCategory: 'A', rows: [{ id: 'S2-A', label: 'A', seats: [seat('S2-A-1', '1', 0, 5)] }] } },
    ],
  },
  'seat-categories': {
    index: {
      ...top,
      name: 'Prices',
      units: 'm',
      categories: pricedCategories,
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Stalls',
              defaultCategory: '10',
              seatCount: 9,
              seatsByCategory: { '10': 2, '2': 1, 'B-1': 1, 'B.1': 1, B1: 1, B_1: 1, Ba: 1, constructor: 1 },
              bounds: [0, 0, 3, 2],
              rows: [
                { id: 'R1', label: '1', seatCount: 2, span: [0, 0, 1, 0, 1, 0] },
                { id: 'R2', label: '2', seatCount: 3, span: [0, 1, 1, 1, 2, 1] },
                { id: 'R3', label: '3', seatCount: 4, span: [0, 2, 2, 2, 3, 2] },
              ],
            },
          ],
          tables: [pricedTable],
        },
      ],
    },
    sections: [{ ...doc, levelId: 'floor', section: { id: 'S1', name: 'Stalls', defaultCategory: '10', rows: pricedRows } }],
  },
  'default-category-without-a-seat': {
    index: {
      ...top,
      name: 'Priced apart',
      units: 'm',
      categories: [A, B],
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Stalls',
              defaultCategory: 'A',
              seatCount: 3,
              // Every seat is priced by its row or by itself: the default of the section has no seat, and is no key.
              seatsByCategory: { B: 3 },
              bounds: [0, 0, 1, 1],
              rows: [
                { id: 'S1-A', label: 'A', seatCount: 2, span: [0, 0, 1, 0, 1, 0] },
                { id: 'S1-B', label: 'B', seatCount: 1, span: [0, 1, 0, 1, 0, 1] },
              ],
            },
          ],
        },
      ],
    },
    sections: [{ ...doc, levelId: 'floor', section: { id: 'S1', name: 'Stalls', defaultCategory: 'A', rows: apartRows } }],
  },
  'empty-lists-are-kept': {
    index: { ...top, name: 'Empty lists', units: 'm', categories: [A], levels: [{ id: 'floor', name: 'Floor', sections: [], areas: [standing], tables: [], shapes: [], ext: {} }], ext: {} },
    sections: [],
  },
  'ext-on-every-object': {
    index: {
      ...top,
      name: 'Ext',
      units: 'cm',
      categories: [{ ...A, ext: { of: 'category' } }],
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Stalls',
              entrance: 'Door 1',
              defaultCategory: 'A',
              seatCount: 1,
              seatsByCategory: { A: 1 },
              bounds: [0, 0, 0, 0],
              rows: [{ id: 'S1-A', label: 'A', seatCount: 1, span: [0, 0, 0, 0, 0, 0] }],
            },
          ],
          areas: [{ id: 'GA', name: 'Standing', entrance: 'Door 2', capacity: 10, defaultCategory: 'A', shape: [[0, 10], [10, 10], [10, 20]], ext: { of: 'area' } }],
          tables: [{ id: 'T1', name: 'Table 1', entrance: 'Door 3', defaultCategory: 'A', seats: [seat('T1-1', '1', 20, 0, { ext: { of: 'table seat' } })], ext: { of: 'table' } }],
          shapes: [{ kind: 'stage', label: 'Stage', points: [[0, -10], [10, -10], [10, -5]], ext: { of: 'shape' } }],
          ext: { of: 'level' },
        },
      ],
      ext: { of: 'chart' },
    },
    sections: [{ ...doc, levelId: 'floor', section: extSection }],
  },
  'strings-and-numbers': {
    index: {
      ...top,
      name: 'Bytes',
      units: 'm',
      categories: [A],
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Stalls',
              defaultCategory: 'A',
              seatCount: 1,
              seatsByCategory: { A: 1 },
              bounds: [0, 0, 0, 0],
              rows: [{ id: 'S1-A', label: 'A', seatCount: 1, span: [0, 0, 0, 0, 0, 0] }],
            },
          ],
        },
      ],
      ext: { z: true, aa: false, a_b: 1e21, a1: 1e-7, a: '' },
    },
    sections: [{ ...doc, levelId: 'floor', section: byteSection }],
  },
};

/** The text of three documents, written out by hand from the rules of "The bytes of a document". */
const HAND_TEXT = {
  // Coordinates: a fraction, a negative number, 0.000001 written plainly and 1e-7 with an exponent.
  slopeIndex:
    '{"categories":[{"color":"#1F6FEB","id":"A","name":"Seated"}],"kind":"chart-index","levels":[{"id":"floor","name":"Floor","sections":[{"bounds":[-10.125,-20.75,99.99,12.5],"defaultCategory":"A","id":"S1","name":"Slope","rows":[{"id":"S1-A","label":"A","seatCount":5,"span":[-2.5,0.25,0.1,3.75,1.5,1e-7]},{"id":"S1-B","label":"B","seatCount":2,"span":[-0.000001,12.5,99.99,-20.75,99.99,-20.75]}],"seatCount":7,"seatsByCategory":{"A":7}}]}],"name":"Slope hall","schemaVersion":1,"units":"m"}',
  // The keys of an ext in order, and 1e21 with its sign.
  bytesIndex:
    '{"categories":[{"color":"#1F6FEB","id":"A","name":"Seated"}],"ext":{"a":"","a1":1e-7,"a_b":1e+21,"aa":false,"z":true},"kind":"chart-index","levels":[{"id":"floor","name":"Floor","sections":[{"bounds":[0,0,0,0],"defaultCategory":"A","id":"S1","name":"Stalls","rows":[{"id":"S1-A","label":"A","seatCount":1,"span":[0,0,0,0,0,0]}],"seatCount":1,"seatsByCategory":{"A":1}}]}],"name":"Bytes","schemaVersion":1,"units":"m"}',
  // Strings: the two escapes with a backslash, the five short escapes, \u00XX in lower case for the other controls, and everything else as itself.
  bytesSection:
    '{"kind":"chart-section","levelId":"floor","schemaVersion":1,"section":{"defaultCategory":"A","id":"S1","name":"Stalls","rows":[{"id":"S1-A","label":"A","seats":[{"ext":{"controls":"\\b\\t\\n\\f\\r\\u0000\\u001f\u007f","decomposed":"e\u0301","letters":"\u00e9\ud55c\ud83d\ude00","line_ends":"\u2028\u2029","n1":0.30000000000000004,"n2":123456789012345680000,"n3":-1.5e-7,"n4":100,"n5":5e-324,"n6":1.7976931348623157e+308,"quote":"\\"\\\\/"},"flags":[],"id":"S1-A-1","label":"1","rank":1,"x":0,"y":0}]}]}}',
};

/** What each text of the `canonical` list is written as, by hand. */
const HAND_CANONICAL: Record<string, string> = {
  'a whole number has no fraction and no exponent': '[1,1,1,2,100,-7,3]',
  'negative zero is written as zero': '[0,0,0,0]',
  'a fraction is the fewest digits that read back as the same double': '[0.1,0.5,-2.5,0.30000000000000004,1.1,333333333.3333333,4.35,0.1,1424953923781206.2]',
  'a small number is plain down to 0.000001 and has an exponent below it': '[0.000001,0.000001,1e-7,1e-7,1.5e-7,-1e-7,0.00001234,5e-324,1.23e-18]',
  'a large number is plain below 1e21 and has an exponent from there':
    '[100000000000000000000,123456789012345680000,999999999999999900000,1e+21,1e+21,1.5e+21,1e+22,1e+23,1.7976931348623157e+308,9007199254740992]',
  'a string escapes the quote, the backslash and the controls, and nothing else':
    '["\\"\\\\/","\\b\\t\\n\\f\\r","\\u0000\\u000b\\u001f\u007f","\u2028\u2029","\u00e9\ud55c","e\u0301","\ud83d\ude00","<>&\'",""]',
  'keys are in order at every depth, and lists keep their order':
    '{"10":7,"2":8,"A":11,"B":6,"a":2,"a-b":9,"a.b":10,"a1":5,"a_b":4,"aa":3,"b":1,"y":{"a":false,"b":true},"z":[3,1,2]}',
  'no space and no line end is written': '{"a":[1,2],"b":{},"c":[]}',
  'a key written twice is read as its last value': '{"a":2,"b":1}',
  // The seven keys of the sample RFC 8785 gives for sorting. U+1F600 is the units D83D DE00, which are before FB33: by
  // code point it would be the other way round. The first key is a carriage return, which is written as an escape.
  'keys beyond ASCII are in the order of their UTF-16 code units: the keys of the sorting sample of RFC 8785':
    '{"\\r":2,"1":4,"\u0080":6,"\u00f6":7,"\u20ac":1,"\ud83d\ude00":5,"\ufb33":3}',
};

// ---------------------------------------------------------------------------

describe('the vectors file', () => {
  it("the vectors file's counts are what it holds, with one vector for every valid sample", () => {
    expect(vectors.counts).toEqual({ vectors: vectors.vectors.length, refused: vectors.refused.length, canonical: vectors.canonical.length });

    // The samples are counted in their folder, and against the list a validator accepts: no number is typed here.
    const inFolder = readdirSync(new URL('samples/', SPEC))
      .filter((file) => file.endsWith('.chart.json'))
      .map((file) => `samples/${file}`)
      .sort();
    const accepted = (json('samples/invalid/index.json').valid as string[]).map((path) => path.replace(/^\.\.\//, 'samples/')).sort();
    expect(inFolder).toEqual(accepted);
    expect(fromSamples.map((entry) => entry.chart).sort()).toEqual(inFolder);
    for (const entry of fromSamples) expect(entry.chart).toBe(`samples/${entry.name}.chart.json`);

    // The others are the charts this file has an expectation for, written by hand.
    expect(inline.map((entry) => entry.name).sort()).toEqual(Object.keys(HAND).sort());
    expect(vectors.vectors.length).toBe(inFolder.length + Object.keys(HAND).length);
    expect(new Set(vectors.vectors.map((entry) => entry.name)).size).toBe(vectors.vectors.length);

    expect(vectors.refused.map((entry) => [entry.name, entry.rule])).toEqual([
      ['duplicate-seat-id', 'id-unique'],
      ['not-a-chart', 'schema'],
    ]);
    expect(vectors.refused[1]?.chart).toBe('chart');
    expect(vectors.canonical.map((entry) => entry.name)).toEqual(Object.keys(HAND_CANONICAL));
  });

  it('the vectors file is what the freezing script writes from this implementation', () => {
    expect(bytesOf('split.vectors.json').toString('utf8')).toBe(vectorsText(format));
  });

  it('the vectors file is ASCII, with LF line ends and one at its end', () => {
    const text = bytesOf('split.vectors.json').toString('latin1');
    expect(/^[\n\x20-\x7e]*$/.test(text)).toBe(true);
    expect(text.endsWith('}\n')).toBe(true);
  });

  it('every chart of a vector is a valid chart', () => {
    for (const entry of vectors.vectors) expect(validateChart(chartOf(entry)), entry.name).toEqual([]);
  });
});

describe('splitChart', () => {
  it.each(vectors.vectors.map((entry) => [entry.name, entry] as const))('every vector: splitChart(chart) deep-equals { index, sections }: %s', (_name, entry) => {
    const split = splitChart(chartOf(entry));
    expect(asJson(split)).toStrictEqual({ index: entry.index, sections: entry.sections });
    // The same question asked of the bytes, where a key with no value and a negative zero cannot hide.
    expect(documentText(split.index)).toBe(documentText(entry.index));
    expect(split.sections.map((section) => documentText(section))).toEqual(entry.sections.map((section) => documentText(section)));
  });

  it.each(vectors.refused.map((entry) => [entry.name, entry] as const))('every refused vector throws InvalidChartError with a problem of its rule: %s', (_name, entry) => {
    let thrown: unknown;
    try {
      splitChart(entry.chart);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidChartError);
    expect(thrown).toBeInstanceOf(Error);
    const { problems, name, message } = thrown as InvalidChartError;
    expect(name).toBe('InvalidChartError');
    expect(problems).toEqual(validateChart(entry.chart));
    expect(problems.map((problem) => problem.rule)).toContain(entry.rule);
    expect(message).toContain(entry.rule);
  });

  it('every fixture a validator refuses and a JSON parser reads is refused by splitChart', () => {
    const fixtures = json('samples/invalid/index.json').fixtures as { file: string }[];
    let read = 0;
    for (const { file } of fixtures) {
      let value: unknown;
      try {
        value = JSON.parse(bytesOf(`samples/invalid/${file}`).toString('utf8'));
      } catch {
        continue;
      }
      if (validateChart(value).length === 0) continue; // refused for its bytes, not for what it holds
      read += 1;
      expect(() => splitChart(value), file).toThrow(InvalidChartError);
    }
    expect(read).toBeGreaterThan(90);
  });

  it.each(Object.keys(HAND))('the split of an inline chart is what a person reading it writes down: %s', (name) => {
    const entry = vector(name);
    const hand = HAND[name];
    // The code against the person, then the file against the person.
    expect(splitChart(entry.chart)).toStrictEqual(hand);
    expect({ index: entry.index, sections: entry.sections }).toStrictEqual(hand);
  });

  it('a row of four seats has the span of seats 0, 2 and 3', () => {
    const { index } = splitChart(vector('row-of-four-seats').chart);
    expect(index.levels[0]?.sections?.[0]?.rows[0]?.span).toEqual([1, 5, 3, 7, 4, 8]);
  });

  it('a row of one seat names it three times, a row of two its second seat twice, a row of three and of five the one in the middle', () => {
    const rows = (name: string) => splitChart(vector(name).chart).index.levels.flatMap((level) => level.sections ?? []).flatMap((section) => section.rows);
    expect(rows('row-of-one-seat')[0]?.span).toEqual([3, 7, 3, 7, 3, 7]);
    expect(rows('seat-categories').map((row) => row.span)).toEqual([
      [0, 0, 1, 0, 1, 0],
      [0, 1, 1, 1, 2, 1],
      [0, 2, 2, 2, 3, 2],
    ]);
    expect(rows('negative-and-fractional-coordinates')[0]?.span).toEqual([-2.5, 0.25, 0.1, 3.75, 1.5, 1e-7]);
  });

  it('bounds are over every seat of the section, not over its first row or the ends of its rows', () => {
    const { index } = splitChart(vector('negative-and-fractional-coordinates').chart);
    // The smallest x is the second seat of the first row; the smallest y and the largest x and y are in the second row.
    expect(index.levels[0]?.sections?.[0]?.bounds).toEqual([-10.125, -20.75, 99.99, 12.5]);
  });

  it('a level without tables has no tables key in the index', () => {
    const { index } = splitChart(vector('row-of-one-seat').chart);
    expect(Object.keys(index.levels[0] ?? {}).sort()).toEqual(['id', 'name', 'sections']);
    const onlyArea = splitChart(vector('level-with-only-an-area').chart).index;
    expect(Object.keys(onlyArea.levels[0] ?? {}).sort()).toEqual(['areas', 'id', 'name']);
    expect(Object.keys(onlyArea).sort()).toEqual(['categories', 'kind', 'levels', 'name', 'schemaVersion', 'units']);
  });

  it('a list and an ext the chart has empty are empty in the index, and a section without an entrance has no entrance key', () => {
    const emptied = splitChart(vector('empty-lists-are-kept').chart).index;
    const kept = emptied.levels[0];
    expect(kept).toStrictEqual({ id: 'floor', name: 'Floor', sections: [], areas: [standing], tables: [], shapes: [], ext: {} });
    expect(emptied.ext).toStrictEqual({});
    expect(documentText(emptied)).toContain('"ext":{},"kind":"chart-index"');
    const [first, second] = splitChart(vector('section-without-entrance').chart).index.levels[0]?.sections ?? [];
    expect(first?.entrance).toBe('Door 1');
    expect(Object.keys(second ?? {})).not.toContain('entrance');
  });

  it("in mixed-floor's vector the chart's and the area's ext are in the index and the seat's is only in its section document", () => {
    const entry = vector('mixed-floor');
    const chart = chartOf(entry);
    const { index, sections } = splitChart(chart);
    const area = chart.levels.flatMap((level) => level.areas ?? []).find((candidate) => candidate.ext !== undefined);
    const seatWithExt = chart.levels
      .flatMap((level) => level.sections ?? [])
      .flatMap((section) => section.rows)
      .flatMap((row) => row.seats)
      .find((candidate) => candidate.ext !== undefined);
    expect(chart.ext).toBeDefined();
    expect(area?.ext).toBeDefined();
    expect(seatWithExt?.ext).toBeDefined();

    expect(index.ext).toEqual(chart.ext);
    expect(index.levels.flatMap((level) => level.areas ?? []).find((candidate) => candidate.id === area?.id)?.ext).toEqual(area?.ext);
    const inDocuments = sections.flatMap((section) => section.section.rows).flatMap((row) => row.seats);
    expect(inDocuments.find((candidate) => candidate.id === seatWithExt?.id)?.ext).toEqual(seatWithExt?.ext);
    // The index holds two ext objects, the chart's and the area's, and no seat of a section.
    const text = documentText(index);
    expect(text.split('"ext":').length - 1).toBe(2);
    expect(text).not.toContain(`"${String(seatWithExt?.id)}"`);
    expect(entry.index.ext).toEqual(chart.ext);
  });

  it('every ext is in one document: of the chart, a category, a level, an area, a table, a seat at a table and a shape in the index, of a section, a row and a seat of a row in the section document', () => {
    const { index, sections } = splitChart(vector('ext-on-every-object').chart);
    const found = (text: string): string[] => [...text.matchAll(/"ext":\{"of":"([a-z ]+)"\}/g)].map((match) => match[1] as string).sort();
    expect(found(documentText(index))).toEqual(['area', 'category', 'chart', 'level', 'shape', 'table', 'table seat']);
    expect(sections).toHaveLength(1);
    expect(found(documentText(sections[0]))).toEqual(['row', 'seat', 'section']);
  });

  it('balcony-2-levels gives four section documents, two for each levelId', () => {
    const chart = chartOf(vector('balcony-2-levels'));
    const { sections } = splitChart(chart);
    expect(sections).toHaveLength(4);
    const levelIds = chart.levels.map((level) => level.id);
    expect(levelIds).toHaveLength(2);
    expect(sections.map((section) => section.levelId)).toEqual([levelIds[0], levelIds[0], levelIds[1], levelIds[1]]);
    expect(sections.every((section) => section.kind === 'chart-section' && section.schemaVersion === 1)).toBe(true);
  });

  it('the section documents are in the order of the chart, levels first, and each holds its section whole', () => {
    for (const entry of vectors.vectors) {
      const chart = chartOf(entry);
      const expected = chart.levels.flatMap((level) => (level.sections ?? []).map((section) => ({ schemaVersion: 1, kind: 'chart-section', levelId: level.id, section })));
      expect(splitChart(chart).sections, entry.name).toStrictEqual(expected);
    }
    expect(splitChart(vector('two-levels').chart).sections.map((section) => `${section.levelId}/${section.section.id}`)).toEqual(['upper/Z', 'lower/M', 'lower/B']);
  });

  it('no index of any sample holds a key named seats outside a table', () => {
    const seatsKeys = (value: unknown, path: string[] = []): string[][] => {
      if (value === null || typeof value !== 'object') return [];
      return Object.entries(value).flatMap(([key, item]) => [...(key === 'seats' ? [[...path, key]] : []), ...seatsKeys(item, [...path, key])]);
    };
    let atTables = 0;
    for (const entry of fromSamples) {
      for (const path of seatsKeys(splitChart(chartOf(entry)).index)) {
        // levels / n / tables / n / seats
        expect(path.length, `${entry.name}: ${path.join('/')}`).toBe(5);
        expect(path[2], `${entry.name}: ${path.join('/')}`).toBe('tables');
        atTables += 1;
      }
    }
    expect(atTables).toBeGreaterThan(0);
  });

  it('the index names the chart schema as chartSchema, and has no $schema of its own', () => {
    const withSchema = chartOf(vector('club-12'));
    expect(withSchema.$schema).toBeDefined();
    const { index } = splitChart(withSchema);
    expect(index.chartSchema).toBe(withSchema.$schema);
    expect(Object.keys(index)).not.toContain('$schema');
    const without = chartOf(vector('hall-50'));
    expect(without.$schema).toBeUndefined();
    expect(Object.keys(splitChart(without).index)).not.toContain('chartSchema');
  });

  it('seatsByCategory counts each seat under the category the format resolves for it', () => {
    // Against the entries the validator's samples carry: the category of every seat, by its id.
    const entries = json('samples/invalid/index.json').seatCategories as { sample: string; seats: Record<string, string> }[];
    expect(entries.length).toBeGreaterThan(0);
    for (const { sample, seats } of entries) {
      const chart = chartOf(vector(sample.replace(/^\.\.\/(.*)\.chart\.json$/, '$1')));
      const { index } = splitChart(chart);
      for (const level of chart.levels) {
        for (const section of level.sections ?? []) {
          const expected: Record<string, number> = {};
          for (const row of section.rows) for (const one of row.seats) expected[seats[one.id] as string] = (expected[seats[one.id] as string] ?? 0) + 1;
          const entry = index.levels.flatMap((candidate) => candidate.sections ?? []).find((candidate) => candidate.id === section.id);
          expect(entry?.seatsByCategory, `${sample} ${section.id}`).toEqual(expected);
        }
      }
    }
    // mixed-floor prices a row and two seats apart: its one section has three categories.
    expect(splitChart(chartOf(vector('mixed-floor'))).index.levels[0]?.sections?.[0]?.seatsByCategory).toEqual({ P: 7, A: 8, R: 1 });
  });

  it('seatsByCategory, seatCount and bounds are what the seats of the section give, for every vector', () => {
    for (const entry of vectors.vectors) {
      const chart = chartOf(entry);
      const entries = splitChart(chart).index.levels.flatMap((level) => level.sections ?? []);
      const sections = chart.levels.flatMap((level) => level.sections ?? []);
      expect(entries.map((one) => one.id)).toEqual(sections.map((one) => one.id));
      sections.forEach((section, at) => {
        const seats = section.rows.flatMap((row) => row.seats.map((one) => ({ one, row })));
        const counted = new Map<string, number>();
        for (const { one, row } of seats) counted.set(seatCategory(one, row, section), (counted.get(seatCategory(one, row, section)) ?? 0) + 1);
        const found = entries[at];
        expect(found?.seatCount, entry.name).toBe(seats.length);
        expect(new Map(Object.entries(found?.seatsByCategory ?? {})), entry.name).toEqual(counted);
        expect(Object.values(found?.seatsByCategory ?? {}).reduce((sum, count) => sum + count, 0)).toBe(seats.length);
        const xs = seats.map(({ one }) => one.x);
        const ys = seats.map(({ one }) => one.y);
        expect(asJson(found?.bounds), entry.name).toEqual(asJson([Math.min(...xs), Math.min(...ys), Math.max(...xs), Math.max(...ys)]));
        expect(found?.rows.map((row) => row.seatCount)).toEqual(section.rows.map((row) => row.seats.length));
      });
    }
  });

  it('a category id that is the name of something every object has is counted like any other', () => {
    const { index } = splitChart(vector('seat-categories').chart);
    const counts = index.levels[0]?.sections?.[0]?.seatsByCategory ?? {};
    expect(Object.prototype.hasOwnProperty.call(counts, 'constructor')).toBe(true);
    expect(counts['constructor']).toBe(1);
    expect(Object.keys(counts)).not.toContain('unused');
  });

  it('a category that no seat of the section has is not a key of seatsByCategory, though it is the default of the section', () => {
    const entry = vector('default-category-without-a-seat');
    const section = splitChart(entry.chart).index.levels[0]?.sections?.[0];
    expect(section?.defaultCategory).toBe('A');
    expect(section?.seatsByCategory).toStrictEqual({ B: 3 });
    expect(documentText(splitChart(entry.chart).index)).toContain('"seatsByCategory":{"B":3}');
  });

  it('no string of a valid chart can hold a lone surrogate or a noncharacter: every string of every chart, a key or a value, is refused when it holds one', () => {
    /** Every copy of a JSON value in which one string, a value or a key, is changed. */
    function* changed(value: unknown, change: (text: string) => string, path = ''): Generator<[string, unknown]> {
      if (typeof value === 'string') {
        yield [path, change(value)];
      } else if (Array.isArray(value)) {
        for (let at = 0; at < value.length; at += 1) {
          for (const [where, item] of changed(value[at], change, `${path}/${at}`)) yield [where, value.map((old: unknown, other) => (other === at ? item : old))];
        }
      } else if (value !== null && typeof value === 'object') {
        const entries = Object.entries(value);
        for (const [key, item] of entries) {
          yield [`${path}/${key} (the key)`, Object.fromEntries(entries.map(([name, kept]) => [name === key ? change(name) : name, kept]))];
          for (const [where, inner] of changed(item, change, `${path}/${key}`)) yield [where, { ...value, [key]: inner }];
        }
      }
    }
    const kinds = new Set<string>();
    let places = 0;
    for (const entry of vectors.vectors) {
      const chart = chartOf(entry);
      const changes = [
        (text: string) => `${text}\ud800`,
        (text: string) => `\udc00${text}`,
        // A noncharacter of the block, the last of the basic plane, and the last code point there is.
        (text: string) => `${text}\ufdd0`,
        (text: string) => `\uffff${text}`,
        (text: string) => `${text}\udbff\udfff`,
      ];
      for (const change of changes) {
        for (const [where, broken] of changed(chart, change)) {
          places += 1;
          kinds.add(where.replace(/\/\d+/g, '/n'));
          // `splitChart` validates first: what it refuses, the validator refused.
          let thrown: unknown;
          try {
            splitChart(broken);
          } catch (error) {
            thrown = error;
          }
          if (!(thrown instanceof InvalidChartError) || thrown.problems.length === 0) expect.fail(`${entry.name} ${where} is not refused`);
        }
      }
    }
    // The address of the schema, the keys and values of an ext on every kind of object, and every id, name, label and category.
    for (const kind of ['/$schema', '/ext/of', '/ext/of (the key)', '/categories/n/id', '/levels/n/sections/n/rows/n/seats/n/category', '/levels/n/tables/n/seats/n/ext/of', '/levels/n/shapes/n/kind', '/levels/n/sections/n/rows/n/seats/n/flags/n', '/units', '/categories/n/color']) {
      expect(kinds, kind).toContain(kind);
    }
    expect(places).toBeGreaterThan(12000);
    // Some tens of thousands of charts are validated: more than the few seconds a test is given by default.
  }, 120_000);

  it('every valid chart is I-JSON, and so is every document of its split: no string and no key holds half a pair or a noncharacter', () => {
    const faults = (text: string): string[] => {
      const found: string[] = [];
      for (let index = 0; index < text.length; index += 1) {
        const unit = text.charCodeAt(index);
        const next = text.charCodeAt(index + 1);
        let codePoint = unit;
        if (unit >= 0xd800 && unit <= 0xdbff && next >= 0xdc00 && next <= 0xdfff) {
          codePoint = (unit - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000;
          index += 1;
        } else if (unit >= 0xd800 && unit <= 0xdfff) found.push(`a lone surrogate ${unit.toString(16)}`);
        if ((codePoint >= 0xfdd0 && codePoint <= 0xfdef) || (codePoint & 0xfffe) === 0xfffe) found.push(`the noncharacter ${codePoint.toString(16)}`);
      }
      return found;
    };
    const strings = (value: unknown): string[] => {
      if (typeof value === 'string') return [value];
      if (value === null || typeof value !== 'object') return [];
      return Object.entries(value).flatMap(([key, item]) => (Array.isArray(value) ? strings(item) : [key, ...strings(item)]));
    };
    expect(faults('a\ud800')).toHaveLength(1);
    expect(faults('\ufdef\udbff\udfff\ufffe')).toHaveLength(3);
    expect(faults('\ufdcf\ufdf0\ufffd\ue000\ud83d\ude00')).toEqual([]);
    let read = 0;
    for (const entry of vectors.vectors) {
      const chart = chartOf(entry);
      const { index, sections } = splitChart(chart);
      for (const text of [...strings(chart), ...strings(index), ...strings(sections)]) {
        read += 1;
        expect(faults(text), `${entry.name}: ${JSON.stringify(text)}`).toEqual([]);
      }
    }
    expect(read).toBeGreaterThan(8000);
  });

  it('a chart whose $schema holds a lone surrogate is refused, so that no index is left without bytes', () => {
    const chart = { ...chartOf(vector('club-12')), $schema: 'x\ud800' };
    let thrown: unknown;
    try {
      splitChart(chart);
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(InvalidChartError);
    expect((thrown as InvalidChartError).problems.map((problem) => `${problem.rule} ${problem.path}`)).toEqual(['schema /$schema']);
  });

  it('every document of every vector has bytes', () => {
    for (const entry of vectors.vectors) {
      const { index, sections } = splitChart(chartOf(entry));
      for (const one of [index, ...sections]) expect(() => documentBytes(one), entry.name).not.toThrow();
    }
  });

  it('splitChart does not change its argument', () => {
    for (const entry of vectors.vectors) {
      const chart = deepFreeze(chartOf(entry));
      const before = JSON.stringify(chart);
      const { index, sections } = splitChart(chart);
      expect(JSON.stringify(chart), entry.name).toBe(before);
      // Nothing of the answer is an object of the argument: changing one cannot change the other.
      const given = objectsOf(chart);
      for (const made of objectsOf([index, sections])) expect(given.has(made), entry.name).toBe(false);
      expect(Object.isFrozen(index)).toBe(false);
    }
  });

  it('splitChart refuses a chart above a ceiling as it refuses any other', () => {
    const chart = chartOf(vector('club-12'));
    const extra = { id: 'X', name: 'Extra', color: '#000000' };
    const many = { ...chart, categories: [...chart.categories, ...Array.from({ length: 64 }, (_, at) => ({ ...extra, id: `X${at}` }))] };
    expect(() => splitChart(many)).toThrow(InvalidChartError);
  });
});

describe('joinChart', () => {
  it('joinChart(splitChart(c)) deep-equals c for every sample and every inline chart', () => {
    for (const entry of vectors.vectors) {
      const chart = chartOf(entry);
      const { index, sections } = splitChart(chart);
      expect(joinChart(index, sections), entry.name).toStrictEqual(chart);
      // And from the documents as the vectors file holds them.
      expect(joinChart(entry.index, entry.sections), entry.name).toStrictEqual(asJson(chart));
    }
  });

  it('joinChart shares no object with the documents it was handed', () => {
    const { index, sections } = splitChart(chartOf(vector('mixed-floor')));
    const given = objectsOf([index, sections]);
    for (const made of objectsOf(joinChart(deepFreeze(index), deepFreeze(sections)))) expect(given.has(made)).toBe(false);
  });

  it('joinChart refuses a missing section and an extra one', () => {
    const { index, sections } = splitChart(chartOf(vector('balcony-2-levels')));
    const [first, second, ...rest] = sections as [SectionDocument, SectionDocument, ...SectionDocument[]];
    expect(() => joinChart(index, [second, ...rest])).toThrow(`no document for the section "${first.section.id}"`);
    expect(() => joinChart(index, [])).toThrow('no document for the section');

    const other = splitChart(vector('row-of-one-seat').chart).sections[0] as SectionDocument;
    expect(() => joinChart(index, [...sections, other])).toThrow('a section document that the index does not name: "S1"');
    expect(() => joinChart(splitChart(vector('level-with-only-an-area').chart).index, [other])).toThrow('a section document that the index does not name: "S1"');
  });

  it('joinChart refuses a section twice, and a document under another level than the index has it on', () => {
    const { index, sections } = splitChart(chartOf(vector('balcony-2-levels')));
    const [first, ...rest] = sections as [SectionDocument, ...SectionDocument[]];
    expect(() => joinChart(index, [first, ...sections])).toThrow(`two documents for the section "${first.section.id}"`);
    const moved = { ...first, levelId: index.levels[1]?.id as string };
    expect(() => joinChart(index, [moved, ...rest])).toThrow(`no document for the section "${first.section.id}" of the level "${first.levelId}"`);
  });

  it('joinChart takes the documents in any order', () => {
    const chart = chartOf(vector('balcony-2-levels'));
    const { index, sections } = splitChart(chart);
    expect(joinChart(index, [...sections].reverse())).toStrictEqual(chart);
  });
});

describe('the bytes of a document', () => {
  it.each(vectors.vectors.map((entry) => [entry.name, entry] as const))('every document has the length and the SHA-256 its vector gives: %s', (_name, entry) => {
    const { index, sections } = splitChart(chartOf(entry));
    const pinned = (bytes: Uint8Array): Pinned => ({ length: bytes.length, sha256: sha256(bytes) });
    expect(pinned(documentBytes(index))).toEqual(entry.bytes.index);
    expect(sections.map((section) => pinned(documentBytes(section)))).toEqual(entry.bytes.sections);
    // The documents as the file holds them are written to the same bytes.
    expect(pinned(documentBytes(entry.index))).toEqual(entry.bytes.index);
    expect(entry.sections.map((section) => pinned(documentBytes(section)))).toEqual(entry.bytes.sections);
    for (const one of [entry.bytes.index, ...entry.bytes.sections]) expect(one.sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it('three documents are, byte for byte, what the rules give when followed by hand', () => {
    const slope = splitChart(vector('negative-and-fractional-coordinates').chart);
    expect(documentText(slope.index)).toBe(HAND_TEXT.slopeIndex);
    const bytes = splitChart(vector('strings-and-numbers').chart);
    expect(documentText(bytes.index)).toBe(HAND_TEXT.bytesIndex);
    expect(documentText(bytes.sections[0])).toBe(HAND_TEXT.bytesSection);
    // And the vectors pin those bytes.
    expect(vector('negative-and-fractional-coordinates').bytes.index).toEqual({
      length: Buffer.byteLength(HAND_TEXT.slopeIndex, 'utf8'),
      sha256: sha256(Buffer.from(HAND_TEXT.slopeIndex, 'utf8')),
    });
    expect(vector('strings-and-numbers').bytes.sections[0]).toEqual({
      length: Buffer.byteLength(HAND_TEXT.bytesSection, 'utf8'),
      sha256: sha256(Buffer.from(HAND_TEXT.bytesSection, 'utf8')),
    });
  });

  it('the keys of seatsByCategory are written in the order of their code units, not in the order a language keeps them', () => {
    const { index } = splitChart(vector('seat-categories').chart);
    expect(documentText(index)).toContain('"seatsByCategory":{"10":2,"2":1,"B-1":1,"B.1":1,"B1":1,"B_1":1,"Ba":1,"constructor":1}');
  });

  it.each(vectors.canonical.map((entry) => [entry.name, entry] as const))('a text of the canonical list is written as a person following the rules writes it: %s', (name, entry) => {
    expect(entry.canonical).toBe(HAND_CANONICAL[name]);
    expect(documentText(JSON.parse(entry.json))).toBe(entry.canonical);
    // Writing it again changes nothing.
    expect(documentText(JSON.parse(entry.canonical))).toBe(entry.canonical);
  });

  it('keys are compared by UTF-16 code unit, as RFC 8785 orders them: a key beyond the basic plane is before U+E000 to U+FFFD', () => {
    const value = { '\ud800\udc00': 1, '\ufb33': 2, '\ue000': 3, '\ud83d\ude00': 4, a: 5, ab: 6, '': 7, '\ud7ff': 8, '\ufffd': 9 };
    // The empty key, a key before the key it begins, U+D7FF, then the two pairs by their first unit (D800, D83D), then E000, FB33 and FFFD.
    expect(documentText(value)).toBe(
      '{"":7,"a":5,"ab":6,"\ud7ff":8,"\ud800\udc00":1,"\ud83d\ude00":4,"\ue000":3,"\ufb33":2,"\ufffd":9}',
    );
  });

  it('the bytes are the UTF-8 of the text, with no mark and no line end', () => {
    expect([...documentBytes(['\u00e9\ud55c\ud83d\ude00\u2028'])]).toEqual([
      0x5b, 0x22, 0xc3, 0xa9, 0xed, 0x95, 0x9c, 0xf0, 0x9f, 0x98, 0x80, 0xe2, 0x80, 0xa8, 0x22, 0x5d,
    ]);
    for (const entry of vectors.vectors) {
      const { index, sections } = splitChart(chartOf(entry));
      for (const one of [index, ...sections]) {
        const bytes = documentBytes(one);
        expect(Buffer.from(bytes).toString('utf8')).toBe(documentText(one));
        expect(bytes[0]).toBe(0x7b);
        expect(bytes[bytes.length - 1]).toBe(0x7d);
        expect(bytes.includes(0x0a)).toBe(false);
      }
    }
  });

  it('a negative zero is written as 0, in a copied coordinate and in bounds', () => {
    const chart = chartOf(vector('number-forms'));
    const shape = chart.levels[0]?.areas?.[0]?.shape ?? [];
    expect(Object.is(shape[0]?.[0], -0)).toBe(true);
    const text = documentText(splitChart(chart).index);
    expect(text).not.toContain('-0');
    expect(text).toContain('"shape":[[0,6],[8,6],[8,9],[0,9]]');

    const zero = asJson(vector('row-of-one-seat').chart as Chart);
    const only = zero.levels[0]?.sections?.[0]?.rows[0]?.seats[0] as Seat;
    only.x = -0;
    only.y = 0;
    expect(documentText(splitChart(zero).index)).toContain('"bounds":[0,0,0,0]');
    expect(documentText(splitChart(zero).sections[0])).toContain('"x":0,"y":0');
  });

  it('documentText and documentBytes refuse what no document holds, with an error of their own', () => {
    const refused: unknown[] = [{ a: null }, { a: undefined }, [Number.NaN], [Number.POSITIVE_INFINITY], ['\ud800'], { '\udc00': 1 }, undefined, null, [() => 1]];
    for (const value of refused) {
      for (const write of [documentText, documentBytes]) {
        let thrown: unknown;
        try {
          write(value);
        } catch (error) {
          thrown = error;
        }
        expect(thrown).toBeInstanceOf(DocumentError);
        expect((thrown as DocumentError).name).toBe('DocumentError');
        expect((thrown as DocumentError).message).toMatch(/^a document holds no /);
      }
    }
    // A string that holds a whole pair is written.
    expect(documentText(['\ud83c\udfad'])).toBe('["\ud83c\udfad"]');
  });
});
