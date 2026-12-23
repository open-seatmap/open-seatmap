import { readdirSync, readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  CEILINGS,
  RULE_IDS,
  isTooLarge,
  parseChart,
  parseChartBytes,
  seatCategory,
  textProblem,
  validateChart,
  type Ceilings,
  type Chart,
  type Problem,
} from './index';

const SPEC = new URL('../../spec/v1/', import.meta.url);
const bytesOf = (path: string): Buffer => readFileSync(new URL(path, SPEC));
const read = (path: string): string => bytesOf(path).toString('utf8');
const json = (path: string) => JSON.parse(read(path));
/** The bytes as text, or `null` when they are not well-formed UTF-8. A leading mark is kept. */
const strict = (bytes: Uint8Array): string | null => {
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
};

const SCHEMA_ID = 'https://open-seatmap.github.io/open-seatmap/spec/v1/chart.schema.json';
const VALID = [
  'hall-50',
  'club-12',
  'club-12-fa',
  'theatre-50',
  'club-12-emoji',
  'balcony-2-levels',
  'mixed-floor',
  'edges',
  'number-forms',
  'duplicate-keys',
  'balcony-heights',
];
/** The fixtures that are not ASCII text: they are about the bytes of a file. */
const OF_BYTES = ['bytes-byte-order-mark', 'bytes-not-utf8', 'bytes-utf8-encoded-surrogate', 'bytes-utf8-encoded-surrogate-pair', 'bytes-utf8-overlong', 'bytes-utf-16'];

interface Fixture {
  file: string;
  base: string;
  rule: string;
  breaks: string;
}
interface CeilingEntry {
  sample: string;
  ceilings: Partial<Ceilings>;
  breaks: string;
}
interface Index {
  about: string;
  counts: { valid: number; fixtures: number; ceilings: number; seatCategories: number };
  valid: string[];
  rules: Record<string, string>;
  fixtures: Fixture[];
  ceilings: CeilingEntry[];
  seatCategories: { sample: string; seats: Record<string, string> }[];
}

const index: Index = json('samples/invalid/index.json');
const sample = (name: string): Chart => json(`samples/${name}.chart.json`);
/** A path of the index, which is written from the folder of the fixtures. */
const fromIndex = (path: string): string => new URL(path, new URL('samples/invalid/', SPEC)).pathname.slice(SPEC.pathname.length);

const sectionsOf = (chart: Chart) => chart.levels.flatMap((level) => level.sections ?? []);
const rowsOf = (chart: Chart) => sectionsOf(chart).flatMap((section) => section.rows);
const tablesOf = (chart: Chart) => chart.levels.flatMap((level) => level.tables ?? []);
const areasOf = (chart: Chart) => chart.levels.flatMap((level) => level.areas ?? []);
const shapesOf = (chart: Chart) => chart.levels.flatMap((level) => level.shapes ?? []);
const seatsOf = (chart: Chart) => [...rowsOf(chart), ...tablesOf(chart)].flatMap((unit) => unit.seats);
const codePoints = (text: string): number => [...text].length;

/** What a JSON Pointer names in a document, or `undefined` when it names nothing. */
function resolve(doc: unknown, pointer: string): unknown {
  let node = doc;
  for (const part of pointer.split('/').slice(1)) {
    const key = part.replace(/~1/g, '/').replace(/~0/g, '~');
    if (node === null || typeof node !== 'object' || !Object.prototype.hasOwnProperty.call(node, key)) return undefined;
    node = (node as Record<string, unknown>)[key];
  }
  return node;
}

describe('the index of the samples', () => {
  it('the counts block says how many there are of each', () => {
    expect(index.counts).toEqual({ valid: 11, fixtures: 130, ceilings: 23, seatCategories: 2 });
    expect(index.valid).toHaveLength(index.counts.valid);
    expect(index.fixtures).toHaveLength(index.counts.fixtures);
    expect(index.ceilings).toHaveLength(index.counts.ceilings);
    expect(index.seatCategories).toHaveLength(index.counts.seatCategories);
  });

  it('the lists name the files of the two folders, each once, and nothing else is there', () => {
    expect(index.valid).toEqual(VALID.map((name) => `../${name}.chart.json`));
    expect(readdirSync(new URL('samples/', SPEC)).sort()).toEqual([...VALID.map((name) => `${name}.chart.json`), 'invalid'].sort());
    const files = index.fixtures.map((fixture) => fixture.file);
    expect(new Set(files).size).toBe(files.length);
    expect(readdirSync(new URL('samples/invalid/', SPEC)).sort()).toEqual([...files, 'index.json'].sort());
  });

  it('every RuleId of RULE_IDS has a fixture, and ceiling an entry of the ceilings list for every ceiling', () => {
    expect(Object.keys(index.rules)).toEqual([...RULE_IDS]);
    for (const text of Object.values(index.rules)) expect(text).not.toBe('');
    const used = new Set(index.fixtures.map((fixture) => fixture.rule));
    for (const rule of RULE_IDS) expect(used, `no fixture for ${rule}`).toContain(rule);
    for (const rule of used) expect(RULE_IDS).toContain(rule);
    expect(index.ceilings.length).toBeGreaterThan(0);
  });

  it('every file of the format is ASCII with LF line ends and a last line end, but for the fixtures of bytes', () => {
    const folders = ['', 'samples/', 'samples/invalid/'];
    const files = folders.flatMap((folder) =>
      readdirSync(new URL(folder, SPEC), { withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => `${folder}${entry.name}`),
    );
    // The six files of the folder itself, then the samples, the fixtures and their index.
    const ofFolder = ['MANIFEST.json', 'SPEC.md', 'ceilings.json', 'chart.schema.json', 'split.vectors.json', 'text.json'];
    expect(files.filter((file) => !file.includes('/')).sort()).toEqual(ofFolder);
    expect(files.length).toBe(ofFolder.length + index.counts.valid + index.counts.fixtures + 1);
    const ofBytes = OF_BYTES.map((name) => `samples/invalid/${name}.chart.json`);
    for (const file of ofBytes) expect(files).toContain(file);
    for (const file of files) {
      if (ofBytes.includes(file)) continue;
      const text = bytesOf(file).toString('latin1');
      expect(/^[\n\x20-\x7E]*$/.test(text), `${file} holds something that is not printable ASCII or a line end`).toBe(true);
      expect(text.endsWith('\n'), `${file} does not end with a line end`).toBe(true);
    }
  });

  it('a fixture of bytes is its base with exactly the bytes its entry describes', () => {
    const base = bytesOf('samples/club-12.chart.json');
    const name = base.indexOf('Sample Club');
    expect(name).toBeGreaterThan(0);
    const fixture = (file: string): Buffer => bytesOf(`samples/invalid/${file}.chart.json`);
    const spliced = (at: number, remove: number, bytes: number[]): Buffer =>
      Buffer.concat([base.subarray(0, at), Buffer.from(bytes), base.subarray(at + remove)]);
    expect(fixture('bytes-byte-order-mark').equals(spliced(0, 0, [0xef, 0xbb, 0xbf]))).toBe(true);
    // The u of Club as the one byte Latin-1 has for a u with a diaeresis.
    expect(fixture('bytes-not-utf8').equals(spliced(name + 'Sample Cl'.length, 1, [0xfc]))).toBe(true);
    // U+D800 written as three bytes, at the end of the `$schema` string. A strict decoder refuses the bytes; a reader
    // that let them through as a surrogate would refuse the lone surrogate in `$schema`. So this file alone does not
    // tell the two apart: the next one does.
    const address = base.indexOf('chart.schema.json"');
    expect(address).toBeGreaterThan(0);
    expect(address).toBeLessThan(name);
    expect(fixture('bytes-utf8-encoded-surrogate').equals(spliced(address + 'chart.schema.json'.length, 0, [0xed, 0xa0, 0x80]))).toBe(true);
    // U+1F600 written as its two surrogates, three bytes each, at the end of the name. A reader that let the six bytes
    // through and holds strings as UTF-16 units would hold a well-formed name that every rule accepts, and so would
    // one that put U+FFFD in their place: for those readers nothing but the strict decode refuses this file. (A reader
    // that let them through and holds strings as code points would refuse the two lone surrogates in the name.)
    const pair = [0xed, 0xa0, 0xbd, 0xed, 0xb8, 0x80];
    expect(fixture('bytes-utf8-encoded-surrogate-pair').equals(spliced(name + 'Sample Club'.length, 0, pair))).toBe(true);
    const passedThrough = spliced(name + 'Sample Club'.length, 0, [...Buffer.from(String.fromCodePoint(0x1f600), 'utf8')]);
    expect(parseChartBytes(passedThrough).problems).toEqual([]);
    expect(parseChartBytes(passedThrough).chart?.name).toBe(`Sample Club${String.fromCodePoint(0x1f600)}`);
    const replaced = spliced(name + 'Sample Club'.length, 0, [...Buffer.from('\uFFFD\uFFFD', 'utf8')]);
    expect(parseChartBytes(replaced).problems).toEqual([]);
    expect(parseChartBytes(fixture('bytes-utf8-encoded-surrogate-pair')).problems).toEqual([{ rule: 'schema', path: '', message: 'the bytes are not well-formed UTF-8' }]);
    // The C of Club written in two bytes where one is the only form.
    expect(fixture('bytes-utf8-overlong').equals(spliced(name + 'Sample '.length, 1, [0xc1, 0x83]))).toBe(true);
    // The whole file in UTF-16, little end first, behind its mark.
    expect(fixture('bytes-utf-16').equals(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(base.toString('latin1'), 'utf16le')]))).toBe(true);
    for (const file of OF_BYTES) expect(strict(fixture(file)) === null, file).toBe(file !== 'bytes-byte-order-mark');
  });
});

describe('the valid samples', () => {
  it.each(VALID)('every valid sample has no problem: %s', (name) => {
    const bytes = bytesOf(`samples/${name}.chart.json`);
    const fromBytes = parseChartBytes(bytes);
    expect(fromBytes.problems).toEqual([]);
    expect(fromBytes.chart).toEqual(sample(name));
    expect(parseChart(read(`samples/${name}.chart.json`))).toEqual(fromBytes);
    expect(validateChart(sample(name))).toEqual([]);
  });

  it('a sample that names a schema names this one', () => {
    for (const name of VALID) {
      const chart = sample(name);
      if (chart.$schema !== undefined) expect(chart.$schema).toBe(SCHEMA_ID);
      expect(chart.schemaVersion).toBe(1);
    }
    // One sample goes without, because the line is optional.
    expect(sample('hall-50').$schema).toBeUndefined();
  });

  it('club-12-emoji holds a name with U+267F followed by U+FE0F', () => {
    const chart = sample('club-12-emoji');
    const names = chart.levels.flatMap((level) => [...(level.sections ?? []), ...(level.areas ?? []), ...(level.tables ?? [])]).map((place) => place.name);
    expect(chart.name).not.toBe(sample('club-12').name);
    expect(names.some((name) => name.includes('\u267F\uFE0F'))).toBe(true);
    expect(seatsOf(chart)).toHaveLength(10);
  });

  it('balcony-2-levels has two levels and 48 seats', () => {
    const chart = sample('balcony-2-levels');
    expect(chart.levels.map((level) => [level.id, level.name])).toEqual([
      ['stalls', 'Stalls'],
      ['balcony', 'Balcony'],
    ]);
    for (const level of chart.levels) {
      expect(level.sections).toHaveLength(2);
      for (const section of level.sections ?? []) {
        expect(section.rows.map((row) => row.seats.length)).toEqual([6, 6]);
      }
      expect(level.tables ?? []).toEqual([]);
      expect(level.areas ?? []).toEqual([]);
      // One shape on each level, so that a ceiling of shapes is seen to count a level and not the chart.
      expect(level.shapes).toHaveLength(1);
    }
    expect(seatsOf(chart)).toHaveLength(48);
    expect(chart.levels[0]?.shapes?.[0]?.kind).toBe('stage');
    expect(chart.levels[0]?.sections?.map((section) => section.defaultCategory)).toEqual(['A', 'A']);
    expect(chart.levels[1]?.sections?.map((section) => section.defaultCategory)).toEqual(['B', 'B']);
    expect(chart.categories.map((category) => category.id)).toEqual(['A', 'B']);
    // Ranks run across the whole chart: the best seats are in the first row of the stalls.
    expect(chart.levels.map((level) => (level.sections ?? []).flatMap((section) => section.rows.map((row) => row.seats[0]?.rank)))).toEqual([
      [1, 2, 1, 2],
      [3, 4, 3, 4],
    ]);
  });

  it('mixed-floor has 34 seats, three tables and an area of 150', () => {
    const chart = sample('mixed-floor');
    expect(chart.levels).toHaveLength(1);
    const level = chart.levels[0]!;
    expect(level.sections).toHaveLength(1);
    expect(level.sections?.[0]?.rows.map((row) => row.seats.length)).toEqual([8, 8]);
    expect(level.tables?.map((table) => table.seats.length)).toEqual([6, 6, 6]);
    expect(level.tables?.filter((table) => table.entrance !== undefined)).toHaveLength(1);
    expect(level.areas).toHaveLength(1);
    expect(level.areas?.[0]?.capacity).toBe(150);
    expect(level.areas?.[0]?.entrance).toEqual(expect.any(String));
    expect(seatsOf(chart)).toHaveLength(34);
    expect(chart.ext).toEqual({ source: 'hand-drawn' });
    expect(seatsOf(chart).filter((seat) => seat.ext !== undefined).map((seat) => seat.ext)).toEqual([{ sightline: 0.8 }]);
    expect(level.areas?.[0]?.ext).toEqual({ covered: true });
    // The outline of the area has more corners than the stage, so that a ceiling of corners is seen to read it.
    expect(level.areas?.[0]?.shape.length).toBeGreaterThan(level.shapes?.[0]?.points.length ?? 0);
  });

  it('mixed-floor gives a row and two seats a category of their own, and its stage a label', () => {
    const chart = sample('mixed-floor');
    const level = chart.levels[0]!;
    const section = level.sections![0]!;
    const [first, second] = section.rows;
    expect(section.defaultCategory).toBe('A');
    expect(first?.category).toBe('P');
    expect(second?.category).toBeUndefined();
    // By the row, by the seat against its row, by the section, by the seat against its section.
    expect(first!.seats.map((seat) => seatCategory(seat, first, section))).toEqual(['P', 'P', 'P', 'P', 'P', 'P', 'P', 'A']);
    expect(second!.seats.map((seat) => seatCategory(seat, second, section))).toEqual(['A', 'A', 'A', 'A', 'A', 'A', 'A', 'R']);
    // At a table: by the seat, and by the table.
    const table = level.tables![0]!;
    expect(table.seats.map((seat) => seatCategory(seat, undefined, table))).toEqual(['P', 'B', 'B', 'B', 'B', 'B']);
    expect(chart.categories.map((category) => category.id)).toEqual(['A', 'B', 'C', 'P', 'R']);
    expect(level.shapes?.map((shape) => [shape.kind, shape.label])).toEqual([['stage', 'Stage']]);
  });

  it('edges holds each thing at its bound', () => {
    const chart = sample('edges');
    const seats = seatsOf(chart);
    const ids = [...chart.levels, ...sectionsOf(chart), ...rowsOf(chart), ...seats, ...areasOf(chart), ...tablesOf(chart)].map((one) => one.id);
    const texts = [chart.name, ...chart.levels.map((level) => level.name), ...sectionsOf(chart).map((section) => section.name)];
    // A text of 100 code points that are 200 code units.
    expect(codePoints(chart.name)).toBe(100);
    expect(chart.name).toHaveLength(200);
    // An ext of 16 keys, one of them 32 characters long, one string of 256 code points that are 512 code units.
    expect(Object.keys(chart.ext ?? {})).toHaveLength(16);
    expect(Object.keys(chart.ext ?? {}).map((key) => key.length)).toContain(32);
    const strings = Object.values(chart.ext ?? {}).filter((value): value is string => typeof value === 'string');
    expect(strings.map(codePoints)).toContain(256);
    expect(strings.map((value) => value.length)).toContain(512);
    expect(strings).toContain('');
    // Every kind of object carries an ext.
    const objects = [chart, ...chart.categories, ...chart.levels, ...sectionsOf(chart), ...rowsOf(chart), ...seats, ...areasOf(chart), ...tablesOf(chart), ...shapesOf(chart)];
    expect(new Set(objects.filter((one) => one.ext !== undefined).map((one) => objects.indexOf(one))).size).toBeGreaterThanOrEqual(9);
    for (const kind of [chart.categories, chart.levels, sectionsOf(chart), rowsOf(chart), seats, areasOf(chart), tablesOf(chart), shapesOf(chart)]) {
      expect(kind.some((one: { ext?: unknown }) => one.ext !== undefined)).toBe(true);
    }
    // Ids: 64 characters, one character, every character an id may hold; and a category with the id of a section.
    expect(ids.map((id) => id.length)).toContain(64);
    expect(ids.map((id) => id.length)).toContain(1);
    expect(ids.some((id) => /_/.test(id) && /\./.test(id) && /-/.test(id))).toBe(true);
    expect(chart.categories.map((category) => category.id).filter((id) => ids.includes(id))).not.toEqual([]);
    // What no list names is allowed: a private-use code point, an unassigned one, a format character.
    const places = [...sectionsOf(chart), ...areasOf(chart), ...tablesOf(chart)].map((place) => place.name);
    for (const codePoint of [0xe000, 0x0378, 0x0600]) {
      expect(places.some((name) => name.includes(String.fromCodePoint(codePoint))), codePoint.toString(16)).toBe(true);
    }
    // The names of levels and of categories need not be unique: two levels have one name, and two categories.
    expect(new Set(chart.levels.map((level) => level.name)).size).toBeLessThan(chart.levels.length);
    expect(new Set(chart.categories.map((category) => category.name)).size).toBeLessThan(chart.categories.length);
    // And a place may have the name of a level.
    expect(places.filter((name) => chart.levels.some((level) => level.name === name))).not.toEqual([]);
    // Texts: U+180E inside a name, an ignorable beyond the basic plane, labels that differ by case and by composition.
    expect(texts.some((text) => /.\u180E./.test(text))).toBe(true);
    expect(texts.some((text) => [...text].some((character) => character.codePointAt(0)! >= 0xe0100 && character.codePointAt(0)! <= 0xe01ef))).toBe(true);
    const labels = rowsOf(chart)[0]!.seats.map((seat) => seat.label);
    expect(labels).toEqual(expect.arrayContaining(['A', 'a', '\u00E9', 'e\u0301']));
    // Numbers at their ceilings, and two standing areas that add up to the ceiling of places.
    const coordinates = seats.flatMap((seat) => [seat.x, seat.y]);
    expect(Math.min(...coordinates)).toBe(-CEILINGS.coordinateAbs);
    // Only below zero, so that a ceiling of coordinates is seen to be of the distance from zero.
    expect(Math.max(...coordinates)).toBe(CEILINGS.coordinateAbs - 1);
    // Two ids that differ by case only.
    expect(ids).toEqual(expect.arrayContaining(['x', 'X']));
    expect(Math.max(...seats.map((seat) => seat.rank))).toBe(CEILINGS.rank);
    expect(areasOf(chart).map((area) => area.capacity)).toEqual([CEILINGS.places - 1, 1]);
    expect(chart.levels).toHaveLength(3);
    // A seat that is a companion seat and a wheelchair seat, beside another wheelchair seat.
    expect(seats.filter((seat) => seat.flags.includes('companion') && seat.flags.includes('wheelchair')).length).toBeGreaterThanOrEqual(2);
    // A level that holds a standing area and nothing else.
    expect(chart.levels.some((level) => level.sections === undefined && level.tables === undefined && level.areas?.length === 1)).toBe(true);
  });

  it('number-forms is club-12 with its numbers written in other ways', () => {
    const text = read('samples/number-forms.chart.json');
    for (const form of ['"schemaVersion": 1.0,', '"rank": 1.0,', '"rank": 1e0,', '"rank": 10e-1,', '"capacity": 2.00000000000000000001,', ' -0,', ' 0.0,', ' 0e0', '"x": 3.0000000000000000000000001,']) {
      expect(text, form).toContain(form);
    }
    const plain = (chart: Chart): unknown => JSON.parse(JSON.stringify({ ...chart, name: '' }));
    expect(plain(sample('number-forms'))).toEqual(plain(sample('club-12')));
    expect(sample('number-forms').name).not.toBe(sample('club-12').name);
  });

  it('balcony-heights is balcony-2-levels with the height keys registered in 1.1.0, in centimetres', () => {
    const chart = sample('balcony-heights');
    expect(chart.units).toBe('cm');
    const [stalls, balcony] = chart.levels;
    expect(balcony?.ext).toEqual({ elevation: 450 });
    expect(balcony?.sections?.map((section) => section.ext)).toEqual([{ rake: 30 }, { rake: 30 }]);
    expect(stalls?.shapes?.[0]).toMatchObject({ kind: 'stage', ext: { height: 100, depth: 300 } });
    // Without its name, and without the ext of its levels, its sections and its shapes.
    const plain = (chart: Chart): Chart => {
      const copy = structuredClone({ ...chart, name: '' });
      for (const level of copy.levels) {
        delete level.ext;
        for (const section of level.sections ?? []) delete section.ext;
        for (const shape of level.shapes ?? []) delete shape.ext;
      }
      return copy;
    };
    expect(plain(chart)).toEqual(plain(sample('balcony-2-levels')));
    expect(chart.name).not.toBe(sample('balcony-2-levels').name);
  });

  it('duplicate-keys holds keys twice, and is valid by the last value of each', () => {
    const text = read('samples/duplicate-keys.chart.json');
    expect(text.match(/^ {2}"units": /gm)).toHaveLength(2);
    expect(text).toContain('"units": "ft",\n  "units": "m",');
    expect(text).toMatch(/"label": "\\t",\n +"label": "3",/);
    const plain = (chart: Chart): unknown => ({ ...chart, name: '' });
    expect(plain(sample('duplicate-keys'))).toEqual(plain(sample('club-12')));
  });

  it('together the samples hold rows, tables, standing, the three mixed and two levels', () => {
    const charts = VALID.map(sample);
    expect(charts.some((chart) => rowsOf(chart).length > 0 && tablesOf(chart).length === 0 && areasOf(chart).length === 0)).toBe(true);
    expect(charts.some((chart) => tablesOf(chart).length > 0)).toBe(true);
    expect(charts.some((chart) => areasOf(chart).length > 0)).toBe(true);
    expect(charts.some((chart) => chart.levels.some((level) => level.sections?.length && level.tables?.length && level.areas?.length))).toBe(true);
    expect(charts.some((chart) => chart.levels.length === 2)).toBe(true);
  });
});

describe('the fixtures', () => {
  it.each(index.fixtures)('every fixture is refused and one problem carries its rule: $file', (fixture) => {
    const bytes = bytesOf(`samples/invalid/${fixture.file}`);
    const { chart, problems } = parseChartBytes(bytes);
    expect(chart).toBeNull();
    expect(problems.length).toBeGreaterThan(0);
    // A fixture breaks one rule, so no problem carries another.
    expect([...new Set(problems.map((problem) => problem.rule))]).toEqual([fixture.rule]);
    // A file above a ceiling of the format is too large, and nothing else.
    expect(isTooLarge(problems)).toBe(fixture.rule === 'ceiling');
    // The reader gives one answer however it is handed the file.
    const text = strict(bytes);
    expect(text === null).toBe(OF_BYTES.filter((name) => name !== 'bytes-byte-order-mark').includes(fixture.file.replace('.chart.json', '')));
    if (text !== null) expect(parseChart(text)).toEqual({ chart, problems });
  });

  it.each(index.fixtures)('a fixture is a valid sample with a change, and its problems say where: $file', (fixture) => {
    expect(index.valid).toContain(fixture.base);
    expect(fixture.breaks).not.toBe('');
    const bytes = bytesOf(`samples/invalid/${fixture.file}`);
    expect(bytes.equals(bytesOf(fromIndex(fixture.base)))).toBe(false);
    let doc: unknown;
    try {
      doc = JSON.parse(strict(bytes) ?? '');
    } catch {
      // Not UTF-8, or not JSON: the one problem is about the whole text.
      expect(parseChartBytes(bytes).problems.map((problem) => problem.path)).toEqual(['']);
      expect(fixture.file).toMatch(/^(bytes|json)-/);
      return;
    }
    expect(fixture.file).not.toMatch(/^(bytes|json)-/);
    for (const problem of parseChartBytes(bytes).problems) {
      expect(problem.message).not.toBe('');
      expect(resolve(doc, problem.path), `${problem.path} names nothing in ${fixture.file}`).not.toBeUndefined();
    }
  });
});

describe('the ceiling entries', () => {
  const check = (entry: CeilingEntry, ceilings: Partial<Ceilings>): Problem[] => {
    const bytes = bytesOf(fromIndex(entry.sample));
    return 'chartBytes' in entry.ceilings ? parseChartBytes(bytes, { ceilings }).problems : validateChart(JSON.parse(bytes.toString('utf8')), { ceilings });
  };

  it('every ceiling has an entry', () => {
    expect([...new Set(index.ceilings.flatMap((entry) => Object.keys(entry.ceilings)))].sort()).toEqual(Object.keys(CEILINGS).sort());
    for (const entry of index.ceilings) {
      expect(Object.keys(entry.ceilings)).toHaveLength(1);
      expect(index.valid).toContain(entry.sample);
      expect(entry.breaks).not.toBe('');
    }
    const pairs = index.ceilings.map((entry) => `${Object.keys(entry.ceilings)[0]} ${entry.sample}`);
    expect(new Set(pairs).size).toBe(pairs.length);
  });

  it.each(index.ceilings)('every ceiling entry is refused with rule ceiling, and passes with the override raised by one: $ceilings $sample', (entry) => {
    const [name, value] = Object.entries(entry.ceilings)[0] as [keyof Ceilings, number];
    const problems = check(entry, { [name]: value });
    expect(problems.length).toBeGreaterThan(0);
    expect([...new Set(problems.map((problem) => problem.rule))]).toEqual(['ceiling']);
    expect(check(entry, { [name]: value + 1 })).toEqual([]);
  });
});

describe('the seat category entries', () => {
  it.each(index.seatCategories)('every seat of an entry has the category the entry says: $sample', (entry) => {
    expect(index.valid).toContain(entry.sample);
    const chart: Chart = json(fromIndex(entry.sample));
    const found: Record<string, string> = {};
    for (const level of chart.levels) {
      for (const section of level.sections ?? []) for (const row of section.rows) for (const seat of row.seats) found[seat.id] = seatCategory(seat, row, section);
      for (const table of level.tables ?? []) for (const seat of table.seats) found[seat.id] = seatCategory(seat, undefined, table);
    }
    expect(found).toEqual(entry.seats);
    expect(Object.keys(entry.seats)).toHaveLength(seatsOf(chart).length);
    for (const category of Object.values(entry.seats)) expect(chart.categories.map((one) => one.id)).toContain(category);
  });

  it('one entry holds every way a category is resolved', () => {
    const seats = index.seatCategories.find((entry) => entry.sample === '../mixed-floor.chart.json')?.seats ?? {};
    // By the row, by the seat against its row, by the section, by the seat against its section, at a table by the seat and by the table.
    expect([seats['S1-1-1'], seats['S1-1-8'], seats['S1-2-1'], seats['S1-2-8'], seats['T1-1'], seats['T1-2']]).toEqual(['P', 'A', 'A', 'R', 'P', 'B']);
  });
});

describe('the schema and the two data files', () => {
  const schema = json('chart.schema.json');
  const text = json('text.json') as { maxCodePoints: number; spaces: [number, number][]; ignorable: [number, number][]; forbidden: [number, number][]; noncharacters: [number, number][] };

  it('the schema says which format it is', () => {
    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.$id).toBe(SCHEMA_ID);
    expect(schema.title).toBe('Venue seating chart, format version 1');
    expect(schema.properties.schemaVersion).toEqual({ const: 1 });
  });

  it("the schema's description of $defs/text lists the same code points as text.json", () => {
    const description: string = schema.$defs.text.description;
    const listed = (heading: string): [number, number][] => {
      const start = description.indexOf(`${heading}: `);
      expect(start, heading).toBeGreaterThan(-1);
      const items = description.slice(start + heading.length + 2, description.indexOf('.', start)).split(', ');
      return items.map((item) => {
        const match = /^U\+([0-9A-F]{4,6})(?: to U\+([0-9A-F]{4,6}))?$/.exec(item);
        expect(match, `${heading}: ${item}`).not.toBeNull();
        return [parseInt(match![1]!, 16), parseInt(match![2] ?? match![1]!, 16)];
      });
    };
    expect(listed('Spaces')).toEqual(text.spaces);
    expect(listed('Ignorable')).toEqual(text.ignorable);
    expect(listed('Forbidden')).toEqual(text.forbidden);
    expect(listed('Noncharacters')).toEqual(text.noncharacters);
    expect(description).toContain(`1 to ${text.maxCodePoints} code points`);
    expect(schema.$defs.text.minLength).toBe(1);
    expect(schema.$defs.text.maxLength).toBe(text.maxCodePoints);
  });

  it("the schema's pattern is the one derived from text.json for the basic plane", () => {
    const escape = (codePoint: number): string => `\\u${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
    const basic = (ranges: [number, number][]): string =>
      ranges
        .filter(([low]) => low <= 0xffff)
        .map(([low, high]) => (low === high ? escape(low) : `${escape(low)}-${escape(Math.min(high, 0xffff))}`))
        .join('');
    // A noncharacter is refused wherever a forbidden code point is, so the pattern holds the two lists as one.
    const [spaces, ignorable, forbidden] = [basic(text.spaces), basic(text.ignorable), basic(text.forbidden) + basic(text.noncharacters)];
    const visible = `[^${forbidden}${spaces}${ignorable}]`;
    expect(schema.$defs.text.pattern).toBe(`^[${ignorable}]*${visible}(?:[^${forbidden}]*${visible})?[${ignorable}]*$`);
  });

  it('the pattern gives the same answer with and without the Unicode flag', () => {
    const plain = new RegExp(schema.$defs.text.pattern);
    const unicode = new RegExp(schema.$defs.text.pattern, 'u');
    const edge = (list: [number, number][]) => list.flatMap(([low, high]) => [low, high]).filter((codePoint) => codePoint <= 0xffff);
    const marks = [...edge(text.spaces), ...edge(text.ignorable), ...edge(text.forbidden), ...edge(text.noncharacters)].map((codePoint) => String.fromCodePoint(codePoint));
    const texts = ['', 'A', 'AB', 'A B', String.fromCodePoint(0x1f600), `A${String.fromCodePoint(0x1f600)}`];
    for (const mark of marks) texts.push(mark, `${mark}A`, `A${mark}`, `A${mark}B`, `${mark}A${mark}`, `${mark} A`, `A ${mark}`);
    for (const value of texts) expect(plain.test(value), JSON.stringify(value)).toBe(unicode.test(value));
  });

  it('the schema and textProblem give one answer for every text of the basic plane', () => {
    const pattern = new RegExp(schema.$defs.text.pattern, 'u');
    const refused = new RegExp(schema.$defs.text.not.pattern, 'u');
    // A letter, a line feed, and code points of each of the four lists.
    const alphabet = [0x41, 0x0a, 0x20, 0xa0, 0x180e, 0x200d, 0xfe0f, 0x180b, 0x00ad, 0x3164, 0xfdd0, 0xffff].map((codePoint) => String.fromCodePoint(codePoint));
    let texts = [''];
    let count = 0;
    for (let length = 1; length <= 3; length += 1) {
      texts = texts.flatMap((start) => alphabet.map((next) => start + next));
      for (const value of texts) {
        expect(pattern.test(value) && !refused.test(value), JSON.stringify(value)).toBe(textProblem(value) === null);
        count += 1;
      }
    }
    expect(count).toBe(12 + 144 + 1728);
  });

  it('a pattern that ends with $ does not rest on what $ means: a line end is refused beside it, or the length is fixed', () => {
    // In some regex dialects `$` also matches before a final line end, and in some at the end of every line. The five
    // code points a dialect may take for a line end: U+000A, U+000D, U+0085, U+2028, U+2029.
    const lineEnd = `[\\n\\r${[0x85, 0x2028, 0x2029].map((codePoint) => `\\u${codePoint.toString(16).toUpperCase().padStart(4, '0')}`).join('')}]`;
    expect(lineEnd).toHaveLength(24);
    const found: string[] = [];
    const walk = (node: unknown, path: string): void => {
      if (node === null || typeof node !== 'object') return;
      const one = node as Record<string, unknown>;
      if (typeof one.pattern === 'string' && one.pattern.endsWith('$')) {
        found.push(path);
        const fixedLength = typeof one.minLength === 'number' && one.minLength === one.maxLength;
        // The `type` is there so that a value that is not a string is refused for its type, and not by this keyword.
        const refusesLineEnd = JSON.stringify(one.not) === JSON.stringify({ type: 'string', pattern: lineEnd });
        expect(fixedLength || refusesLineEnd, path).toBe(true);
      }
      for (const [key, value] of Object.entries(one)) walk(value, `${path}/${key}`);
    };
    walk(schema, '');
    expect(found.sort()).toEqual(['/$defs/category/properties/color', '/$defs/ext/propertyNames', '/$defs/id', '/$defs/text']);
    for (const flags of ['', 'u']) {
      const refused = new RegExp(lineEnd, flags);
      for (const codePoint of [0x0a, 0x0d, 0x85, 0x2028, 0x2029]) expect(refused.test(`a${String.fromCodePoint(codePoint)}`), codePoint.toString(16)).toBe(true);
      for (const text of ['a', 'n', 'r', 'u', '\\', ' ', '\t', String.fromCodePoint(0x2027), String.fromCodePoint(0x202a)]) expect(refused.test(text), text).toBe(false);
    }
  });

  it('ceilings.json holds the sixteen numbers, and CEILINGS is that file', () => {
    expect(json('ceilings.json')).toEqual({
      categories: 64,
      levels: 32,
      sectionsAndTables: 1000,
      areas: 100,
      rowsPerSection: 500,
      seatsPerRow: 500,
      seatsPerTable: 100,
      seatsPerSection: 5000,
      seats: 30000,
      placesPerArea: 100000,
      places: 100000,
      shapesPerLevel: 500,
      pointsPerShape: 1000,
      coordinateAbs: 10000000,
      rank: 1000000,
      chartBytes: 16777216,
    });
    expect(CEILINGS).toEqual(json('ceilings.json'));
    expect(Object.isFrozen(CEILINGS)).toBe(true);
  });

  it('what the schema states of a ceiling is the number of ceilings.json', () => {
    const ceilings: Ceilings = json('ceilings.json');
    expect(schema.properties.categories.maxItems).toBe(ceilings.categories);
    expect(schema.properties.levels.maxItems).toBe(ceilings.levels);
    expect(schema.$defs.section.properties.rows.maxItems).toBe(ceilings.rowsPerSection);
    expect(schema.$defs.seatList.maxItems).toBe(ceilings.seatsPerRow);
    expect(schema.$defs.level.properties.shapes.maxItems).toBe(ceilings.shapesPerLevel);
    expect(schema.$defs.outline.maxItems).toBe(ceilings.pointsPerShape);
    expect(schema.$defs.coordinate.maximum).toBe(ceilings.coordinateAbs);
    expect(schema.$defs.coordinate.minimum).toBe(-ceilings.coordinateAbs);
    expect(schema.$defs.seat.properties.rank.maximum).toBe(ceilings.rank);
    expect(schema.$defs.area.properties.capacity.maximum).toBe(ceilings.placesPerArea);
  });

  it('every object of a chart may carry ext; a section, an area and a table an entrance; a row and a seat a category; a shape a label', () => {
    const objects = [
      schema,
      schema.$defs.category,
      schema.$defs.level,
      schema.$defs.section,
      schema.$defs.row,
      schema.$defs.seat,
      schema.$defs.area,
      schema.$defs.table,
      schema.$defs.shape,
    ];
    for (const object of objects) {
      expect(object.additionalProperties).toBe(false);
      expect(object.properties.ext).toEqual({ $ref: '#/$defs/ext' });
      expect(object.required).not.toContain('ext');
    }
    for (const place of [schema.$defs.section, schema.$defs.area, schema.$defs.table]) {
      expect(place.properties.entrance).toEqual({ $ref: '#/$defs/text' });
      expect(place.required).not.toContain('entrance');
      expect(place.required).toContain('defaultCategory');
      expect(place.properties.category).toBeUndefined();
    }
    for (const part of [schema.$defs.row, schema.$defs.seat]) {
      expect(part.properties.category).toEqual({ $ref: '#/$defs/id' });
      expect(part.required).not.toContain('category');
    }
    expect(schema.$defs.shape.properties.label).toEqual({ $ref: '#/$defs/text' });
    expect(schema.$defs.shape.required).toEqual(['kind', 'points']);
    expect(schema.$defs.ext).toMatchObject({
      type: 'object',
      maxProperties: 16,
      propertyNames: { pattern: '^[a-z][a-z0-9_]{0,31}$', not: { type: 'string' } },
      additionalProperties: { type: ['string', 'number', 'boolean'], maxLength: 256 },
    });
  });
});
