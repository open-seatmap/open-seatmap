import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { labelKey, textProblem, validateChart } from './index';

type Range = [number, number];

// The four lists of the printable-text rule, written out here on purpose:
// `spec/v1/text.json` cannot change without this file changing with it.
const SPACES: Range[] = [
  [0x0020, 0x0020],
  [0x00a0, 0x00a0],
  [0x1680, 0x1680],
  [0x180e, 0x180e],
  [0x2000, 0x200a],
  [0x202f, 0x202f],
  [0x205f, 0x205f],
  [0x3000, 0x3000],
];
const IGNORABLE: Range[] = [
  [0x180b, 0x180d],
  [0x180f, 0x180f],
  [0x200c, 0x200d],
  [0xfe00, 0xfe0f],
  [0xe0100, 0xe01ef],
];
const FORBIDDEN: Range[] = [
  [0x0000, 0x001f],
  [0x007f, 0x009f],
  [0x00ad, 0x00ad],
  [0x034f, 0x034f],
  [0x061c, 0x061c],
  [0x115f, 0x1160],
  [0x17b4, 0x17b5],
  [0x200b, 0x200b],
  [0x200e, 0x200f],
  [0x2028, 0x202e],
  [0x2060, 0x206f],
  [0x2800, 0x2800],
  [0x3164, 0x3164],
  [0xfeff, 0xfeff],
  [0xffa0, 0xffa0],
  [0xfff9, 0xfffc],
  [0x1d173, 0x1d17a],
  [0xe0000, 0xe007f],
];
// The 66 code points Unicode sets aside for good: a block of 32, and the last two of each of the 17 planes.
const NONCHARACTERS: Range[] = [
  [0xfdd0, 0xfdef],
  [0xfffe, 0xffff],
  [0x1fffe, 0x1ffff],
  [0x2fffe, 0x2ffff],
  [0x3fffe, 0x3ffff],
  [0x4fffe, 0x4ffff],
  [0x5fffe, 0x5ffff],
  [0x6fffe, 0x6ffff],
  [0x7fffe, 0x7ffff],
  [0x8fffe, 0x8ffff],
  [0x9fffe, 0x9ffff],
  [0xafffe, 0xaffff],
  [0xbfffe, 0xbffff],
  [0xcfffe, 0xcffff],
  [0xdfffe, 0xdffff],
  [0xefffe, 0xeffff],
  [0xffffe, 0xfffff],
  [0x10fffe, 0x10ffff],
];

const read = (path: string): string => readFileSync(new URL(`../../spec/v1/${path}`, import.meta.url), 'utf8');
const char = (codePoint: number): string => String.fromCodePoint(codePoint);
const name = (codePoint: number): string => `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;
const within = (codePoint: number, ranges: Range[]): boolean => ranges.some(([low, high]) => low <= codePoint && codePoint <= high);

/** The rules a chart breaks when its name is `text` and nothing else is wrong with it. */
function rulesOfName(text: string): string[] {
  const chart = JSON.parse(read('samples/club-12.chart.json'));
  chart.name = text;
  return validateChart(chart).map((problem) => `${problem.rule} ${problem.path}`);
}

describe('the lists of code points', () => {
  it('text.json equals those literals', () => {
    expect(JSON.parse(read('text.json'))).toEqual({
      maxCodePoints: 100,
      spaces: SPACES,
      ignorable: IGNORABLE,
      forbidden: FORBIDDEN,
      noncharacters: NONCHARACTERS,
    });
  });

  it('the lists are sorted, and no code point is in two of them', () => {
    const all = [...SPACES, ...IGNORABLE, ...FORBIDDEN, ...NONCHARACTERS].sort((a, b) => a[0] - b[0]);
    for (const [index, [low, high]] of all.entries()) {
      expect(low).toBeLessThanOrEqual(high);
      if (index > 0) expect(low).toBeGreaterThan(all[index - 1]![1]);
    }
    for (const list of [SPACES, IGNORABLE, FORBIDDEN, NONCHARACTERS]) {
      expect(list).toEqual([...list].sort((a, b) => a[0] - b[0]));
    }
  });
});

describe('forbidden code points', () => {
  it.each(FORBIDDEN)('every forbidden range is refused at its first and last code point: %i to %i', (low, high) => {
    for (const codePoint of [low, high]) {
      expect(textProblem(`A${char(codePoint)}B`)).toBe(`it holds the forbidden code point ${name(codePoint)}`);
      expect(rulesOfName(`A${char(codePoint)}B`)).toEqual(['text-printable /name']);
    }
  });

  it.each(FORBIDDEN)('the code points beside the range %i to %i are not refused inside a text', (low, high) => {
    for (const codePoint of [low - 1, high + 1]) {
      if (codePoint < 0 || within(codePoint, FORBIDDEN) || within(codePoint, NONCHARACTERS)) continue;
      expect(textProblem(`A${char(codePoint)}B`)).toBeNull();
      expect(rulesOfName(`A${char(codePoint)}B`)).toEqual([]);
    }
  });

  it('a private-use and an unassigned code point are accepted', () => {
    expect(textProblem('\uE000')).toBeNull();
    expect(textProblem('\u0378')).toBeNull();
    // The last private-use code point, which is the last code point that is not a noncharacter.
    expect(textProblem(char(0x10fffd))).toBeNull();
    expect(rulesOfName(char(0x10fffd))).toEqual([]);
  });
});

describe('noncharacters', () => {
  it('there are 66 of them: 32 in one block, and the last two code points of each of the 17 planes', () => {
    expect(NONCHARACTERS.reduce((sum, [low, high]) => sum + high - low + 1, 0)).toBe(66);
    expect(NONCHARACTERS[0]).toEqual([0xfdd0, 0xfdef]);
    expect(NONCHARACTERS.slice(1)).toEqual(Array.from({ length: 17 }, (_, plane) => [plane * 0x10000 + 0xfffe, plane * 0x10000 + 0xffff]));
  });

  it.each(NONCHARACTERS)('every noncharacter range is refused at its first and last code point: %i to %i', (low, high) => {
    for (const codePoint of [low, high]) {
      expect(textProblem(`A${char(codePoint)}B`)).toBe(`it holds the noncharacter ${name(codePoint)}`);
      expect(rulesOfName(`A${char(codePoint)}B`)).toEqual(['text-printable /name']);
      expect(rulesOfName(char(codePoint))).toEqual(['text-printable /name']);
    }
  });

  it.each(NONCHARACTERS)('the code points beside the range %i to %i are not refused inside a text', (low, high) => {
    for (const codePoint of [low - 1, high + 1]) {
      if (codePoint > 0x10ffff || within(codePoint, FORBIDDEN)) continue;
      expect(textProblem(`A${char(codePoint)}B`), name(codePoint)).toBeNull();
      expect(rulesOfName(`A${char(codePoint)}B`), name(codePoint)).toEqual([]);
    }
  });

  it('a noncharacter does not change a label key: it is refused, not ignored', () => {
    expect(labelKey(`A${char(0xfdd0)}`)).toBe(`A${char(0xfdd0)}`);
  });
});

describe('ignorable code points', () => {
  it.each(IGNORABLE)('an ignorable is allowed inside a text, and at its edges: %i to %i', (low, high) => {
    for (const codePoint of [low, high]) {
      expect(textProblem(`A${char(codePoint)}B`)).toBeNull();
      expect(textProblem(`${char(codePoint)}A${char(codePoint)}`)).toBeNull();
      expect(rulesOfName(`A${char(codePoint)}B`)).toEqual([]);
      expect(rulesOfName(`${char(codePoint)}A${char(codePoint)}`)).toEqual([]);
    }
  });

  it.each(IGNORABLE)('an ignorable is not the one visible code point a text needs: %i to %i', (low, high) => {
    for (const codePoint of [low, high]) {
      expect(textProblem(char(codePoint))).toMatch(/nothing visible/);
      expect(rulesOfName(char(codePoint))).toEqual(['text-printable /name']);
    }
  });

  it('a text of ignorables alone is refused for nothing visible', () => {
    expect(textProblem('\uFE0F\u200D')).toMatch(/nothing visible/);
    expect(rulesOfName('\uFE0F\u200D')).toEqual(['text-printable /name']);
  });
});

describe('spaces', () => {
  it.each(SPACES)('a space is allowed inside a text and refused at either end: %i to %i', (low, high) => {
    for (const codePoint of [low, high]) {
      expect(textProblem(`A${char(codePoint)}B`)).toBeNull();
      expect(textProblem(`${char(codePoint)}A`)).toMatch(/starts or ends with a space/);
      expect(textProblem(`A${char(codePoint)}`)).toMatch(/starts or ends with a space/);
      expect(textProblem(char(codePoint))).toMatch(/nothing visible/);
      expect(rulesOfName(`A${char(codePoint)}B`)).toEqual([]);
      expect(rulesOfName(`${char(codePoint)}A`)).toEqual(['text-printable /name']);
      expect(rulesOfName(`A${char(codePoint)}`)).toEqual(['text-printable /name']);
    }
  });

  it('U+180E is a space: allowed inside a text, refused at an edge, and read as U+0020 in a label key', () => {
    const separator = char(0x180e);
    expect(textProblem(`A${separator}B`)).toBeNull();
    expect(textProblem(`A${separator}`)).toMatch(/starts or ends with a space/);
    expect(textProblem(`${separator}A`)).toMatch(/starts or ends with a space/);
    expect(labelKey(`A${separator}B`)).toBe('A B');
    expect(rulesOfName(`A${separator}B`)).toEqual([]);
    expect(rulesOfName(`A${separator}`)).toEqual(['text-printable /name']);
  });

  it('an ignorable at the edge does not hide a space', () => {
    for (const text of ['\u200D 1', '\uFE0F 1', '1 \u200D', '1 \uFE0F', `${char(0xe0100)} 1`, `1 ${char(0xe01ef)}`]) {
      expect(textProblem(text)).toMatch(/starts or ends with a space/);
      expect(rulesOfName(text)).toEqual(['text-printable /name']);
    }
  });
});

describe('a line feed', () => {
  it('a text that ends with a line feed is refused, and so is one that holds one', () => {
    expect(textProblem('A\n')).toBe('it holds the forbidden code point U+000A');
    expect(rulesOfName('A\n')).toEqual(['text-printable /name']);
    expect(rulesOfName('A\nB')).toEqual(['text-printable /name']);
  });
});

describe('well-formed text', () => {
  it('a lone surrogate is refused', () => {
    expect(textProblem('\uD800')).toBe('it holds a lone surrogate, U+D800');
    expect(textProblem('\uDC00')).toBe('it holds a lone surrogate, U+DC00');
    expect(textProblem('A\uD83D')).toBe('it holds a lone surrogate, U+D83D');
    expect(textProblem('\uD83DA')).toBe('it holds a lone surrogate, U+D83D');
    expect(textProblem('\uDE00\uD83D')).toBe('it holds a lone surrogate, U+DE00');
    for (const text of ['\uD800', '\uDC00', 'A\uD83D', '\uD83DA', '\uDE00\uD83D']) {
      expect(rulesOfName(text)).toEqual(['text-printable /name']);
    }
  });

  it('a pair of surrogates is one code point', () => {
    expect(textProblem('\uD83D\uDE00')).toBeNull();
    expect(rulesOfName('\uD83D\uDE00')).toEqual([]);
  });
});

describe('the length of a text', () => {
  it('a text of 101 code points is refused by the schema and one of 100 astral code points is accepted', () => {
    const astral = char(0x1f600);
    expect(astral.repeat(100)).toHaveLength(200);
    expect(rulesOfName('A'.repeat(100))).toEqual([]);
    expect(rulesOfName('A'.repeat(101))).toEqual(['text-printable /name']);
    expect(rulesOfName(astral.repeat(100))).toEqual([]);
    expect(rulesOfName(astral.repeat(101))).toEqual(['text-printable /name']);
    expect(textProblem(astral.repeat(100))).toBeNull();
    expect(textProblem(astral.repeat(101))).toBe('it has more than 100 code points');
  });

  it('an empty text is refused', () => {
    expect(textProblem('')).toBe('it is empty');
    expect(rulesOfName('')).toEqual(['text-printable /name']);
  });
});

describe('labelKey', () => {
  it('removes a variation selector', () => {
    expect(labelKey('1\uFE0F')).toBe('1');
  });

  it('reads a run of spaces of any kind as one space', () => {
    expect(labelKey('A\u00A0\u00A01')).toBe('A 1');
  });

  it('removes a joiner', () => {
    expect(labelKey('\u0646\u200C\u0637')).toBe('\u0646\u0637');
  });

  it.each(IGNORABLE)('removes every ignorable: %i to %i', (low, high) => {
    expect(labelKey(`A${char(low)}1${char(high)}`)).toBe('A1');
  });

  it.each(SPACES)('reads every space as U+0020: %i to %i', (low, high) => {
    expect(labelKey(`A${char(low)}1`)).toBe('A 1');
    expect(labelKey(`A${char(high)}${char(low)} 1`)).toBe('A 1');
  });

  it('folds the spaces that an ignorable stood between', () => {
    expect(labelKey('A \uFE0F 1')).toBe('A 1');
  });

  it('changes nothing else: no case folding and no normalization', () => {
    expect(labelKey('a')).not.toBe(labelKey('A'));
    expect(labelKey('\u00E9')).not.toBe(labelKey('e\u0301'));
    expect(labelKey('Row 12')).toBe('Row 12');
  });
});
