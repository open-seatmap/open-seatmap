import { describe, expect, it } from 'vitest';
import { textProblem } from '../format/index';
import { labels, type Numbering } from './index';

const letters = (start: string, count: number, skip?: string[]): string[] =>
  labels(skip === undefined ? { kind: 'letter', start } : { kind: 'letter', start, skip }, count);

describe('labels by letter', () => {
  it('skips the letters the rule names', () => {
    expect(letters('A', 10, ['I', 'O'])).toEqual(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K']);
  });

  it('passes Z to AA, AZ to BA and ZZ to AAA', () => {
    expect(letters('Y', 4)).toEqual(['Y', 'Z', 'AA', 'AB']);
    expect(letters('AY', 4)).toEqual(['AY', 'AZ', 'BA', 'BB']);
    expect(letters('ZY', 3)).toEqual(['ZY', 'ZZ', 'AAA']);
  });

  it('gives the 26 letters, then the pairs in order', () => {
    const all = letters('A', 26 + 26 * 26 + 1);
    expect(all.slice(0, 26).join('')).toBe('ABCDEFGHIJKLMNOPQRSTUVWXYZ');
    expect(all.slice(26, 29)).toEqual(['AA', 'AB', 'AC']);
    expect(all[26 + 26 * 26 - 1]).toBe('ZZ');
    expect(all[26 + 26 * 26]).toBe('AAA');
  });

  it('skips a letter wherever it would stand, in a label of two letters too', () => {
    expect(letters('X', 4, ['I', 'O'])).toEqual(['X', 'Y', 'Z', 'AA']);
    expect(letters('AG', 3, ['I', 'O'])).toEqual(['AG', 'AH', 'AJ']);
    expect(letters('HZ', 2, ['I', 'O'])).toEqual(['HZ', 'JA']);
    expect(letters('NZ', 2, ['I', 'O'])).toEqual(['NZ', 'PA']);
    // 24 letters are left, so the 25th label is the first pair.
    expect(letters('A', 25, ['I', 'O'])[24]).toBe('AA');
  });

  it('never gives a skipped letter, never gives a label twice, and gives them shortest first', () => {
    const made = letters('A', 1000, ['I', 'O', 'Q']);
    expect(made.filter((label) => /[IOQ]/.test(label))).toEqual([]);
    expect(new Set(made).size).toBe(made.length);
    for (let index = 1; index < made.length; index += 1) {
      const [before, after] = [made[index - 1] as string, made[index] as string];
      expect(before.length < after.length || (before.length === after.length && before < after)).toBe(true);
    }
  });

  it('counts in small letters when the rule starts with one, and skips a letter given in either case', () => {
    expect(letters('y', 3)).toEqual(['y', 'z', 'aa']);
    expect(letters('h', 2, ['i'])).toEqual(['h', 'j']);
    expect(letters('h', 2, ['I'])).toEqual(['h', 'j']);
    expect(letters('H', 2, ['i'])).toEqual(['H', 'J']);
  });

  it('with one letter left, counts in that letter', () => {
    const others = 'BCDEFGHIJKLMNOPQRSTUVWXYZ'.split('');
    expect(letters('A', 3, others)).toEqual(['A', 'AA', 'AAA']);
  });

  it('refuses a start that holds a letter the rule skips', () => {
    expect(() => letters('I', 1, ['I', 'O'])).toThrow(RangeError);
    expect(() => letters('I', 1, ['I', 'O'])).toThrow(/skips/);
    expect(() => letters('AI', 1, ['I'])).toThrow(RangeError);
    expect(() => letters('i', 1, ['I'])).toThrow(RangeError);
  });

  it('refuses a start that is not letters A to Z of one case', () => {
    for (const start of ['', 'Ab', 'aB', 'A1', '1', 'É', ' A', 'A ', 'A-B']) {
      expect(() => letters(start, 1), JSON.stringify(start)).toThrow(RangeError);
      expect(() => letters(start, 1), JSON.stringify(start)).toThrow(/all capitals or all small/);
    }
  });

  it('refuses a letter to skip that is not one letter, a list of them that is not a list, and a rule that skips every letter', () => {
    for (const entry of ['', 'IJ', '1', 'É', ' ']) expect(() => letters('A', 1, [entry]), JSON.stringify(entry)).toThrow(RangeError);
    expect(() => labels({ kind: 'letter', start: 'A', skip: 'IO' as unknown as string[] }, 1)).toThrow(/a list/);
    expect(() => letters('A', 1, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''))).toThrow(RangeError);
    expect(() => letters('A', 1, 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'.split(''))).toThrow(/skips every letter/);
  });

  it('refuses a label longer than printable text allows, and gives one of exactly that length', () => {
    expect(letters('A'.repeat(100), 1)).toEqual(['A'.repeat(100)]);
    expect(textProblem('A'.repeat(100))).toBeNull();
    expect(() => letters('Z'.repeat(100), 2)).toThrow(RangeError);
  });
});

describe('labels by number', () => {
  it('counts by two, up and down', () => {
    expect(labels({ kind: 'number', start: 1, step: 2 }, 4)).toEqual(['1', '3', '5', '7']);
    expect(labels({ kind: 'number', start: 8, step: -2 }, 4)).toEqual(['8', '6', '4', '2']);
    expect(labels({ kind: 'number', start: 5, step: -1 }, 5)).toEqual(['5', '4', '3', '2', '1']);
  });

  it('throws when a number would fall below 1', () => {
    expect(() => labels({ kind: 'number', start: 2, step: -2 }, 3)).toThrow(RangeError);
    expect(() => labels({ kind: 'number', start: 2, step: -2 }, 3)).toThrow(/below 1/);
    expect(() => labels({ kind: 'number', start: 8, step: -2 }, 5)).toThrow(RangeError);
    expect(labels({ kind: 'number', start: 2, step: -2 }, 1)).toEqual(['2']);
  });

  it('writes digits only, with no separator, whatever the locale', () => {
    expect(labels({ kind: 'number', start: 998, step: 1 }, 4)).toEqual(['998', '999', '1000', '1001']);
    expect(labels({ kind: 'number', start: 123456, step: 2 }, 1)).toEqual(['123456']);
  });

  it('refuses a start that is not a whole number from 1 up, and a step it does not know', () => {
    for (const start of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_SAFE_INTEGER + 1]) {
      expect(() => labels({ kind: 'number', start, step: 1 }, 1), String(start)).toThrow(RangeError);
    }
    for (const step of [0, 3, -3, 1.5]) {
      expect(() => labels({ kind: 'number', start: 1, step } as unknown as Numbering, 1), String(step)).toThrow(RangeError);
    }
  });

  it('refuses a number beyond the whole numbers a double holds exactly', () => {
    expect(() => labels({ kind: 'number', start: Number.MAX_SAFE_INTEGER, step: 1 }, 2)).toThrow(RangeError);
    expect(labels({ kind: 'number', start: Number.MAX_SAFE_INTEGER, step: 1 }, 1)).toEqual([String(Number.MAX_SAFE_INTEGER)]);
  });
});

describe('the count', () => {
  it('gives no label for a count of 0', () => {
    expect(labels({ kind: 'number', start: 1, step: 1 }, 0)).toEqual([]);
    expect(labels({ kind: 'letter', start: 'A' }, 0)).toEqual([]);
    expect(labels({ kind: 'letter', start: 'A', skip: ['I'] }, 0)).toEqual([]);
  });

  it('checks the rule whatever the count, so a rule that is wrong is wrong for 0 labels too', () => {
    expect(() => labels({ kind: 'number', start: 0, step: 1 }, 0)).toThrow(RangeError);
    expect(() => labels({ kind: 'letter', start: 'I', skip: ['I'] }, 0)).toThrow(RangeError);
  });

  it('refuses a count that is not a whole number from 0 up', () => {
    for (const count of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => labels({ kind: 'number', start: 1, step: 1 }, count), String(count)).toThrow(RangeError);
    }
  });

  it('refuses a rule of a kind it does not know', () => {
    expect(() => labels({ kind: 'roman', start: 1 } as unknown as Numbering, 1)).toThrow(TypeError);
    expect(() => labels(null as unknown as Numbering, 1)).toThrow(TypeError);
    expect(() => labels(null as unknown as Numbering, 1)).toThrow(/a numbering rule/);
  });
});
