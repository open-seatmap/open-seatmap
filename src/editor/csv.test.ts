import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { parseChartBytes, seatCategory, validateChart, type Chart } from '../format/index';
import { EditorError, chartFromSeatList, compareWithSeatList, parseSeatList, type SeatListRow } from './index';

const SPEC = new URL('../../spec/v1/', import.meta.url);

function sample(name: string): Chart {
  const read = parseChartBytes(readFileSync(new URL(`samples/${name}.chart.json`, SPEC)));
  if (read.chart === null) throw new Error(`the sample ${name} is not valid`);
  return read.chart;
}

/** The seat list of a chart's sections, as a box office would write it: one line for each seat, with the name of its category. */
function listOf(chart: Chart): string[] {
  const names = new Map(chart.categories.map((category) => [category.id, category.name]));
  const lines = ['section,row,seat,category'];
  for (const level of chart.levels) {
    for (const section of level.sections ?? []) {
      for (const row of section.rows) for (const seat of row.seats) lines.push([section.name, row.label, seat.label, names.get(seatCategory(seat, row, section))].join(','));
    }
  }
  return lines;
}

const read = (lines: string[]): SeatListRow[] => {
  const parsed = parseSeatList(`${lines.join('\n')}\n`);
  expect(parsed.problems).toEqual([]);
  return parsed.rows;
};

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

describe('parseSeatList', () => {
  it('reads a literal four-line text', () => {
    expect(parseSeatList('section,row,seat,category\nStalls,A,1,Band A\nStalls,A,2,Band A\nCircle,D,10,Band B')).toEqual({
      rows: [
        { section: 'Stalls', row: 'A', seat: '1', category: 'Band A' },
        { section: 'Stalls', row: 'A', seat: '2', category: 'Band A' },
        { section: 'Circle', row: 'D', seat: '10', category: 'Band B' },
      ],
      problems: [],
    });
  });

  it('reads a quoted field that holds a comma, and a doubled quote inside one', () => {
    const parsed = parseSeatList('section,row,seat\n"Circle, upper",A,1\n"The ""Gods""",B,"2"\n');
    expect(parsed.rows).toStrictEqual([
      { section: 'Circle, upper', row: 'A', seat: '1' },
      { section: 'The "Gods"', row: 'B', seat: '2' },
    ]);
    expect(parsed.problems).toEqual([]);
  });

  it('a line of two fields is a problem naming line 3, and the other lines are read', () => {
    const parsed = parseSeatList('section,row,seat\nStalls,A,1\nStalls,A\nStalls,A,3\n');
    expect(parsed.rows).toEqual([
      { section: 'Stalls', row: 'A', seat: '1' },
      { section: 'Stalls', row: 'A', seat: '3' },
    ]);
    expect(parsed.problems).toHaveLength(1);
    expect(parsed.problems[0]?.line).toBe(3);
    expect(parsed.problems[0]?.message).toMatch(/2 fields/);
  });

  it('takes CRLF or LF line ends, a byte order mark, and one final empty line', () => {
    const rows = [
      { section: 'Stalls', row: 'A', seat: '1' },
      { section: 'Stalls', row: 'A', seat: '2' },
    ];
    for (const text of [
      '\uFEFFsection,row,seat\r\nStalls,A,1\r\nStalls,A,2\r\n',
      'section,row,seat\r\nStalls,A,1\nStalls,A,2',
      'section,row,seat\nStalls,A,1\nStalls,A,2\n',
    ]) {
      expect(parseSeatList(text), JSON.stringify(text)).toEqual({ rows, problems: [] });
    }
  });

  it('an empty line that is not the last is a problem', () => {
    expect(parseSeatList('section,row,seat\nStalls,A,1\n\nStalls,A,2\n').problems.map((problem) => problem.line)).toEqual([3]);
    expect(parseSeatList('section,row,seat\nStalls,A,1\n\n').problems.map((problem) => problem.line)).toEqual([3]);
  });

  it('a header that is not section,row,seat with an optional category is a problem on line 1, and no row is read', () => {
    for (const header of ['Section,Row,Seat', 'section,row', 'section,row,seat,price', 'row,section,seat', 'section,row,seat,category,', '"section,row,seat"', '']) {
      const parsed = parseSeatList(`${header}\nStalls,A,1\n`);
      expect(parsed.rows, header).toEqual([]);
      expect(parsed.problems.map((problem) => problem.line), header).toEqual([1]);
    }
    expect(parseSeatList('').problems.map((problem) => problem.line)).toEqual([1]);
    expect(parseSeatList('"section",row,"seat"\nStalls,A,1').rows).toHaveLength(1);
  });

  it('counts the lines of a quoted field that holds a line end, and such a value is no label', () => {
    const parsed = parseSeatList('section,row,seat\n"Stalls\nEast",A,1\nStalls,A,2\nStalls,A\n');
    expect(parsed.rows).toEqual([{ section: 'Stalls', row: 'A', seat: '2' }]);
    expect(parsed.problems.map((problem) => problem.line)).toEqual([2, 5]);
  });

  it('a quote that is not closed, a quote inside a field, and text after a closing quote are problems', () => {
    const open = parseSeatList('section,row,seat\nStalls,A,1\n"Stalls,A,2\nStalls,A,3\n');
    expect(open.rows).toEqual([{ section: 'Stalls', row: 'A', seat: '1' }]);
    expect(open.problems.map((problem) => problem.line)).toEqual([3]);
    // The last field of the last line, with the fields the header asks for: only the quote is wrong.
    const last = parseSeatList('section,row,seat\nStalls,A,1\nStalls,A,"2');
    expect(last.rows).toEqual([{ section: 'Stalls', row: 'A', seat: '1' }]);
    expect(last.problems).toEqual([{ line: 3, message: 'a field that starts with a double quote has no closing quote' }]);
    const stray = parseSeatList('section,row,seat\nSta"lls,A,1\n"Stalls"x,A,2\nStalls,A,3');
    expect(stray.rows).toEqual([{ section: 'Stalls', row: 'A', seat: '3' }]);
    expect(stray.problems.map((problem) => problem.line)).toEqual([2, 3]);
  });

  it('a value that is not printable text is a problem; an empty category is no category', () => {
    const parsed = parseSeatList('section,row,seat,category\nStalls,,1,Band A\nStalls,A,1,\n Stalls,A,2,Band A\nStalls,A,3,Band\tA\n');
    expect(parsed.rows).toStrictEqual([{ section: 'Stalls', row: 'A', seat: '1' }]);
    expect(parsed.problems.map((problem) => problem.line)).toEqual([2, 4, 5]);
  });

  it('a seat named twice, by its label keys, is a problem naming the line that named it first', () => {
    const parsed = parseSeatList('section,row,seat\nStalls,A,1\nStalls,A,1\nStalls,A\u200D,1\nStalls,A,2\n');
    expect(parsed.rows).toEqual([
      { section: 'Stalls', row: 'A', seat: '1' },
      { section: 'Stalls', row: 'A', seat: '2' },
    ]);
    expect(parsed.problems.map((problem) => problem.line)).toEqual([3, 4]);
    expect(parsed.problems[0]?.message).toMatch(/line 2/);
  });
});

describe('compareWithSeatList', () => {
  const theatre = sample('theatre-50');
  const lines = listOf(theatre);

  it('of theatre-50 against its own list is empty three times', () => {
    expect(lines).toHaveLength(51);
    expect(compareWithSeatList(theatre, read(lines))).toEqual({ missingInChart: [], extraInChart: [], categoryDiffers: [] });
  });

  it('with one line removed and one added names both', () => {
    const removed = 'Stalls,B,4,Band A';
    expect(lines).toContain(removed);
    const list = read([...lines.filter((line) => line !== removed), 'Stalls,B,11,Band A']);
    expect(compareWithSeatList(theatre, list)).toEqual({
      missingInChart: [{ section: 'Stalls', row: 'B', seat: '11', category: 'Band A' }],
      extraInChart: [{ section: 'Stalls', row: 'B', seat: '4', category: 'Band A' }],
      categoryDiffers: [],
    });
  });

  it('a row whose section is unknown is missing in the chart, and a category that differs is named', () => {
    const list = read([...lines, 'Gallery,A,1,Band A']).map((row) => (row.section === 'Circle' && row.row === 'D' && row.seat === '1' ? { ...row, category: 'Band A' } : row));
    const result = compareWithSeatList(theatre, list);
    expect(result.missingInChart).toEqual([{ section: 'Gallery', row: 'A', seat: '1', category: 'Band A' }]);
    expect(result.extraInChart).toEqual([]);
    expect(result.categoryDiffers).toEqual([{ section: 'Circle', row: 'D', seat: '1', category: 'Band A' }]);
  });

  it('compares by label keys, and a row without a category is not compared by category', () => {
    const list = read(lines).map((row) => ({ section: row.section, row: `${row.row}\u200D`, seat: row.seat, category: row.category?.replace(' ', '\u00A0') }));
    expect(compareWithSeatList(theatre, list)).toEqual({ missingInChart: [], extraInChart: [], categoryDiffers: [] });
    const without = read(lines).map((row) => ({ section: row.section, row: row.row, seat: row.seat }));
    expect(compareWithSeatList(theatre, without).categoryDiffers).toEqual([]);
  });

  it('holds the seats of the rows of sections; a seat at a table is in no seat list', () => {
    const club = sample('club-12');
    const result = compareWithSeatList(club, read([...listOf(club), 'Table 1,1,1,Seated']));
    expect(result.extraInChart).toEqual([]);
    expect(result.missingInChart).toEqual([{ section: 'Table 1', row: '1', seat: '1', category: 'Seated' }]);
  });
});

describe('chartFromSeatList', () => {
  it('of the list of theatre-50 is a valid chart of 50 seats, which the list holds exactly', () => {
    const list = read(listOf(sample('theatre-50')));
    const chart = chartFromSeatList('Theatre', list, { seatPitch: 50, rowPitch: 80 });
    expect(validateChart(chart)).toEqual([]);
    expect(chart.levels.flatMap((level) => (level.sections ?? []).flatMap((section) => section.rows.flatMap((row) => row.seats)))).toHaveLength(50);
    expect(compareWithSeatList(chart, list)).toEqual({ missingInChart: [], extraInChart: [], categoryDiffers: [] });
  });

  it('lays each section out as a plain grid, one under the other with a row left empty between', () => {
    const list = read(['section,row,seat', 'Stalls,A,1', 'Stalls,A,2', 'Circle,A,1', 'Stalls,A,3', 'Stalls,B,1', 'Stalls,B,2', 'Circle,A,2']);
    const seat = (id: string, label: string, x: number, y: number) => ({ id, label, x, y, rank: 1, flags: [] });
    expect(chartFromSeatList('Hall', list, { seatPitch: 50, rowPitch: 80 })).toStrictEqual({
      schemaVersion: 1,
      name: 'Hall',
      units: 'cm',
      categories: [{ id: 'C1', name: 'Standard', color: '#1F6FEB' }],
      levels: [
        {
          id: 'L1',
          name: 'Level 1',
          sections: [
            {
              id: 'S1',
              name: 'Stalls',
              defaultCategory: 'C1',
              rows: [
                { id: 'S1-R1', label: 'A', seats: [seat('S1-R1-1', '1', 0, 0), seat('S1-R1-2', '2', 50, 0), seat('S1-R1-3', '3', 100, 0)] },
                { id: 'S1-R2', label: 'B', seats: [seat('S1-R2-1', '1', 0, 80), seat('S1-R2-2', '2', 50, 80)] },
              ],
            },
            {
              id: 'S2',
              name: 'Circle',
              defaultCategory: 'C1',
              rows: [{ id: 'S2-R1', label: 'A', seats: [seat('S2-R1-1', '1', 0, 240), seat('S2-R1-2', '2', 50, 240)] }],
            },
          ],
        },
      ],
    });
  });

  it('makes a category of each name, in the order they come; a section takes the category of its first seat', () => {
    const list = read(['section,row,seat,category', 'Stalls,A,1,Back', 'Stalls,A,2,Front', 'Stalls,A,3,', 'Circle,A,1,Front']);
    const chart = chartFromSeatList('Hall', list, { seatPitch: 1, rowPitch: 1 });
    expect(validateChart(chart)).toEqual([]);
    expect(chart.categories).toEqual([
      { id: 'C1', name: 'Back', color: '#1F6FEB' },
      { id: 'C2', name: 'Front', color: '#D29922' },
      { id: 'C3', name: 'Standard', color: '#8250DF' },
    ]);
    const [stalls, circle] = chart.levels[0]?.sections ?? [];
    expect(stalls?.defaultCategory).toBe('C1');
    expect(stalls?.rows[0]?.seats.map((seat) => seat.category)).toEqual([undefined, 'C2', 'C3']);
    expect(Object.keys(stalls?.rows[0]?.seats[0] ?? {})).not.toContain('category');
    expect(circle?.defaultCategory).toBe('C2');
    expect(compareWithSeatList(chart, list)).toEqual({ missingInChart: [], extraInChart: [], categoryDiffers: [] });
  });

  it('refuses what cannot be a chart: no seat, a seat twice, a value that is no label, a pitch, a name', () => {
    const one = [{ section: 'Stalls', row: 'A', seat: '1' }];
    const layout = { seatPitch: 50, rowPitch: 80 };
    const calls: [string, () => unknown][] = [
      ['no seat', () => chartFromSeatList('Hall', [], layout)],
      ['a seat twice', () => chartFromSeatList('Hall', [...one, { section: 'Stalls', row: 'A\u200D', seat: '1' }], layout)],
      ['a label', () => chartFromSeatList('Hall', [{ section: 'Stalls', row: 'A', seat: '' }], layout)],
      ['a category', () => chartFromSeatList('Hall', [{ ...one[0], category: ' ' } as SeatListRow], layout)],
      ['a seat pitch', () => chartFromSeatList('Hall', one, { seatPitch: 0, rowPitch: 80 })],
      ['a row pitch', () => chartFromSeatList('Hall', one, { seatPitch: 50, rowPitch: Number.NaN })],
      ['a name', () => chartFromSeatList('', one, layout)],
    ];
    for (const [name, call] of calls) expect(thrown(call, name).code, name).toBe('invalid');
  });

  it('changes nothing it is given', () => {
    const list = Object.freeze(read(listOf(sample('theatre-50'))).map((row) => Object.freeze(row)));
    expect(() => chartFromSeatList('Theatre', list as SeatListRow[], Object.freeze({ seatPitch: 50, rowPitch: 80 }))).not.toThrow();
  });
});
