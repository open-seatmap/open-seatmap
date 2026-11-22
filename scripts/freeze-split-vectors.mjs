#!/usr/bin/env node
// Writes spec/v1/split.vectors.json: what the split of a chart is, for every
// valid sample and for the small charts written out below, as JSON values and
// as the length and the SHA-256 of the bytes of every document.
//
//   node scripts/freeze-split-vectors.mjs
//
// The file is written from the implementation in `src/format`. It is a pin,
// not an output: a test holds it to this script, the expectations for the
// charts below are written a second time by hand in `src/format/split.test.ts`,
// and `spec/v1/MANIFEST.json` holds its hash. Writing it again because a test
// fails is how a pin stops being one. It changes when "Splitting a chart" in
// `spec/v1/SPEC.md` changes, and then the hand-written expectations change
// first.

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const SPEC = new URL('../spec/v1/', import.meta.url);
const OUTPUT = new URL('split.vectors.json', SPEC);

const ABOUT = [
  'What a splitter must give, as "Splitting a chart" in SPEC.md says.',
  'Every entry of `vectors` is a valid chart and its split. `chart` is either a string, the path of a sample from the folder of this file, which is read from its bytes as "Reading a chart" says, or an object, which is the chart itself.',
  '`index` and `sections` are the index and the section documents, in their order, as JSON values. `bytes` gives, for the index and for each section document in the same order, the number of bytes of the document and their SHA-256 in lower-case hexadecimal, where the bytes are the ones "The bytes of a document" defines.',
  'A splitter is right when its documents have those bytes. The values are there so that a difference can be found; in them a number may be written in another form of the same double.',
  'One vector is made from every sample that a validator must accept. The others are small charts, each for one rule: a level with only an area, and with only a table; a row of one seat and of four; two levels, whose section documents are in the order of the chart and not of their ids; negative and fractional coordinates, with the bounds of a section over all its rows; a section without an entrance beside one with; seats priced by their row and by themselves, counted under category ids that a writer ordering by number, by case or by a locale gets wrong; a section whose default category has no seat, and so is no key of its counts; lists and an ext that are empty and are kept; an ext on every kind of object; and strings and numbers that serializers write differently, with a letter in its decomposed form, which stays as it is.',
  'Every entry of `refused` is a value a splitter refuses, writing no document: `chart` is the value itself, never a path, and `rule` is the rule it breaks.',
  'Every entry of `canonical` holds the rules of "The bytes of a document" apart from any chart: `json` is a JSON text, and the value read from it, with its numbers read as doubles and a key written twice read as its last value, is written as the text `canonical`, whose UTF-8 bytes are the bytes. A negative zero is among them, which this file can hold only inside a text.',
  '`counts` says how many entries each list has.',
].join(' ');

const A = { id: 'A', name: 'Seated', color: '#1F6FEB' };
const seat = (id, label, x, y, more = {}) => ({ id, label, x, y, rank: 1, flags: [], ...more });
/** A chart of one level named `floor`. */
const floor = (name, level, more = {}) => ({ schemaVersion: 1, name, units: 'm', categories: [A], levels: [{ id: 'floor', name: 'Floor', ...level }], ...more });
const standing = { id: 'GA', name: 'Standing', capacity: 50, defaultCategory: 'A', shape: [[0, 0], [10, 0], [10, 5]] };

/** The small charts, each written out by hand for one rule of the split. */
const INLINE = [
  { name: 'level-with-only-an-area', chart: floor('Standing only', { areas: [standing] }) },
  {
    name: 'level-with-only-a-table',
    chart: floor('Tables only', { tables: [{ id: 'T1', name: 'Table 1', defaultCategory: 'A', seats: [seat('T1-1', '1', 1, 1), seat('T1-2', '2', 2, 1)] }] }),
  },
  {
    name: 'row-of-one-seat',
    chart: floor('One seat', { sections: [{ id: 'S1', name: 'Box', defaultCategory: 'A', rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 3, 7)] }] }] }),
  },
  {
    name: 'row-of-four-seats',
    chart: floor('Four seats', {
      sections: [
        {
          id: 'S1',
          name: 'Bench',
          defaultCategory: 'A',
          rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 1, 5), seat('S1-A-2', '2', 2, 6), seat('S1-A-3', '3', 3, 7), seat('S1-A-4', '4', 4, 8)] }],
        },
      ],
    }),
  },
  {
    name: 'two-levels',
    chart: {
      schemaVersion: 1,
      name: 'Two levels',
      units: 'm',
      categories: [A],
      levels: [
        {
          id: 'upper',
          name: 'Upper',
          sections: [{ id: 'Z', name: 'Circle', defaultCategory: 'A', rows: [{ id: 'Z-1', label: '1', seats: [seat('Z-1-1', '1', 0, 0), seat('Z-1-2', '2', 1, 0)] }] }],
        },
        {
          id: 'lower',
          name: 'Lower',
          sections: [
            { id: 'M', name: 'Stalls left', defaultCategory: 'A', rows: [{ id: 'M-1', label: '1', seats: [seat('M-1-1', '1', 0, 10)] }] },
            { id: 'B', name: 'Stalls right', defaultCategory: 'A', rows: [{ id: 'B-1', label: '1', seats: [seat('B-1-1', '1', 5, 10)] }] },
          ],
        },
      ],
    },
  },
  {
    name: 'negative-and-fractional-coordinates',
    chart: floor('Slope hall', {
      sections: [
        {
          id: 'S1',
          name: 'Slope',
          defaultCategory: 'A',
          rows: [
            {
              id: 'S1-A',
              label: 'A',
              seats: [seat('a1', '1', -2.5, 0.25), seat('a2', '2', -10.125, -0.5), seat('a3', '3', 0.1, 3.75), seat('a4', '4', 7.5, -3.25), seat('a5', '5', 1.5, 1e-7)],
            },
            { id: 'S1-B', label: 'B', seats: [seat('b1', '1', -0.000001, 12.5), seat('b2', '2', 99.99, -20.75)] },
          ],
        },
      ],
    }),
  },
  {
    name: 'section-without-entrance',
    chart: floor('Doors', {
      sections: [
        { id: 'S1', name: 'Stalls', entrance: 'Door 1', defaultCategory: 'A', rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 0, 0)] }] },
        { id: 'S2', name: 'Circle', defaultCategory: 'A', rows: [{ id: 'S2-A', label: 'A', seats: [seat('S2-A-1', '1', 0, 5)] }] },
      ],
    }),
  },
  {
    name: 'seat-categories',
    chart: {
      schemaVersion: 1,
      name: 'Prices',
      units: 'm',
      categories: ['10', '2', 'B-1', 'B.1', 'B1', 'B_1', 'Ba', 'constructor', 'unused'].map((id) => ({ id, name: `Price ${id}`, color: '#1F6FEB' })),
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Stalls',
              defaultCategory: '10',
              rows: [
                { id: 'R1', label: '1', seats: [seat('a', '1', 0, 0), seat('b', '2', 1, 0, { category: '2' })] },
                { id: 'R2', label: '2', category: 'B-1', seats: [seat('c', '1', 0, 1), seat('d', '2', 1, 1, { category: 'B.1' }), seat('e', '3', 2, 1, { category: '10' })] },
                {
                  id: 'R3',
                  label: '3',
                  category: 'constructor',
                  seats: [
                    seat('f', '1', 0, 2),
                    seat('g', '2', 1, 2, { category: 'B1' }),
                    seat('h', '3', 2, 2, { category: 'B_1' }),
                    seat('i', '4', 3, 2, { category: 'Ba' }),
                  ],
                },
              ],
            },
          ],
          tables: [{ id: 'T1', name: 'Table 1', defaultCategory: '2', seats: [seat('t1', '1', 10, 0), seat('t2', '2', 11, 0, { category: 'Ba' })] }],
        },
      ],
    },
  },
  {
    name: 'default-category-without-a-seat',
    chart: {
      schemaVersion: 1,
      name: 'Priced apart',
      units: 'm',
      categories: [A, { id: 'B', name: 'Balcony', color: '#D29922' }],
      levels: [
        {
          id: 'floor',
          name: 'Floor',
          sections: [
            {
              id: 'S1',
              name: 'Stalls',
              defaultCategory: 'A',
              rows: [
                { id: 'S1-A', label: 'A', category: 'B', seats: [seat('S1-A-1', '1', 0, 0), seat('S1-A-2', '2', 1, 0)] },
                { id: 'S1-B', label: 'B', seats: [seat('S1-B-1', '1', 0, 1, { category: 'B' })] },
              ],
            },
          ],
        },
      ],
    },
  },
  { name: 'empty-lists-are-kept', chart: floor('Empty lists', { sections: [], areas: [standing], tables: [], shapes: [], ext: {} }, { ext: {} }) },
  {
    name: 'ext-on-every-object',
    chart: {
      schemaVersion: 1,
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
              rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 0, 0, { ext: { of: 'seat' } })], ext: { of: 'row' } }],
              ext: { of: 'section' },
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
  },
  {
    name: 'strings-and-numbers',
    chart: floor(
      'Bytes',
      {
        sections: [
          {
            id: 'S1',
            name: 'Stalls',
            defaultCategory: 'A',
            rows: [
              {
                id: 'S1-A',
                label: 'A',
                seats: [
                  seat('S1-A-1', '1', 0, 0, {
                    ext: {
                      quote: '"\\/',
                      controls: '\b\t\n\f\r\0' + String.fromCodePoint(0x1f, 0x7f),
                      line_ends: String.fromCodePoint(0x2028, 0x2029),
                      letters: String.fromCodePoint(0xe9, 0xd55c, 0x1f600),
                      // An e and a combining accent: two code points, which stay two.
                      decomposed: String.fromCodePoint(0x65, 0x301),
                      n1: 0.30000000000000004,
                      n2: 123456789012345680000,
                      n3: -1.5e-7,
                      n4: 100,
                      n5: 5e-324,
                      n6: 1.7976931348623157e308,
                    },
                  }),
                ],
              },
            ],
          },
        ],
      },
      { ext: { z: true, aa: false, a_b: 1e21, a1: 1e-7, a: '' } },
    ),
  },
];

const REFUSED = [
  {
    name: 'duplicate-seat-id',
    chart: floor('Twice', { sections: [{ id: 'S1', name: 'Stalls', defaultCategory: 'A', rows: [{ id: 'S1-A', label: 'A', seats: [seat('S1-A-1', '1', 0, 0), seat('S1-A-1', '2', 1, 0)] }] }] }),
    rule: 'id-unique',
  },
  { name: 'not-a-chart', chart: 'chart', rule: 'schema' },
];

/** JSON texts, each for one rule of "The bytes of a document". `String.raw` keeps every backslash as it is written. */
const CANONICAL = [
  { name: 'a whole number has no fraction and no exponent', json: '[1.0,1e0,100e-2,2.00000000000000000001,1e2,-7.0,3.0000000000000000000000001]' },
  { name: 'negative zero is written as zero', json: '[-0,-0.0,0.0,-0e0]' },
  {
    name: 'a fraction is the fewest digits that read back as the same double',
    json: '[0.1,0.5,-2.5,0.30000000000000004,1.10,333333333.33333329,4.35,0.1000000000000000055511151231257827,1424953923781206.25]',
  },
  { name: 'a small number is plain down to 0.000001 and has an exponent below it', json: '[0.000001,1e-6,0.0000001,1e-7,1.5E-7,-1e-7,0.00001234,5e-324,123e-20]' },
  {
    name: 'a large number is plain below 1e21 and has an exponent from there',
    json: '[1e20,123456789012345680000,999999999999999900000,1e21,1E+21,1.5e21,1e22,1e23,1.7976931348623157e308,9007199254740993]',
  },
  {
    name: 'a string escapes the quote, the backslash and the controls, and nothing else',
    json: String.raw`["\u0022\u005c\/","\b\t\n\f\r","\u0000\u000B\u001F\u007f","\u2028\u2029","\u00e9\ud55c","e\u0301","\ud83d\ude00","<>&'",""]`,
  },
  {
    name: 'keys are in order at every depth, and lists keep their order',
    json: '{"b":1,"a":2,"aa":3,"a_b":4,"a1":5,"B":6,"10":7,"2":8,"a-b":9,"a.b":10,"A":11,"z":[3,1,2],"y":{"b":true,"a":false}}',
  },
  { name: 'no space and no line end is written', json: '{ "a" : [ 1 , 2 ] ,\n\t"b" : { } ,\r\n "c": [ ]\n}\n' },
  { name: 'a key written twice is read as its last value', json: '{"a":1,"b":1,"a":2}' },
  // No document has such a key. The entry is here so that the order of keys is seen to be the one of RFC 8785, by UTF-16
  // code unit. Its keys are the seven of the sample that standard gives for sorting, numbered in the order the sample
  // writes them: a writer that orders by code point puts the key U+FB33 before the key U+1F600.
  {
    name: 'keys beyond ASCII are in the order of their UTF-16 code units: the keys of the sorting sample of RFC 8785',
    json: String.raw`{"\u20ac":1,"\r":2,"\ufb33":3,"1":4,"\ud83d\ude00":5,"\u0080":6,"\u00f6":7}`,
  },
];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** The file as text: two spaces of indent, a list of plain values on one line, ASCII only, a line end at the end. */
function render(data) {
  const text = JSON.stringify(data, null, 2)
    // A list that holds no list and no object is one line: a point, the flags of a seat, a span.
    .replace(/\[\n\s+([^[\]{}]*?)\n\s+\]/g, (_, inner) => `[${inner.split(/,\n\s+/).join(', ')}]`)
    .replace(/[\u007f-\uffff]/g, (unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`);
  if (JSON.stringify(JSON.parse(text)) !== JSON.stringify(data)) throw new Error('the vectors file would not read back as what it was written from');
  return `${text}\n`;
}

/**
 * The text of spec/v1/split.vectors.json, from an implementation of the
 * format: `parseChartBytes`, `splitChart` and `documentBytes` of `src/format`.
 */
export function vectorsText(format) {
  const pinned = (document) => {
    const bytes = format.documentBytes(document);
    return { length: bytes.length, sha256: sha256(bytes) };
  };
  const vector = (name, chart, value) => {
    const { index, sections } = format.splitChart(value);
    return { name, chart, index, sections, bytes: { index: pinned(index), sections: sections.map(pinned) } };
  };

  // One vector for every sample a validator must accept, in the order of that list.
  const samples = JSON.parse(readFileSync(new URL('samples/invalid/index.json', SPEC), 'utf8')).valid.map((path) => path.replace(/^\.\.\//, 'samples/'));
  const fromSamples = samples.map((path) => {
    const read = format.parseChartBytes(readFileSync(new URL(path, SPEC)));
    if (read.chart === null) throw new Error(`${path} is not a valid chart`);
    return vector(path.replace(/^samples\/(.*)\.chart\.json$/, '$1'), path, read.chart);
  });
  const vectors = [...fromSamples, ...INLINE.map(({ name, chart }) => vector(name, chart, chart))];

  for (const { name, chart, rule } of REFUSED) {
    let problems;
    try {
      format.splitChart(chart);
    } catch (error) {
      problems = error.problems;
    }
    if (!Array.isArray(problems) || !problems.some((problem) => problem.rule === rule)) throw new Error(`${name} is not refused for ${rule}`);
  }
  const canonical = CANONICAL.map(({ name, json }) => ({ name, json, canonical: format.documentText(JSON.parse(json)) }));

  return render({
    about: ABOUT,
    counts: { vectors: vectors.length, refused: REFUSED.length, canonical: canonical.length },
    vectors,
    refused: REFUSED,
    canonical,
  });
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  // The implementation is TypeScript; Vite, which the tests run on, loads it.
  const { runnerImport } = await import('vite');
  const { module } = await runnerImport(fileURLToPath(new URL('../src/format/index.ts', import.meta.url)), { configFile: false, logLevel: 'silent' });
  writeFileSync(OUTPUT, vectorsText(module));
}
