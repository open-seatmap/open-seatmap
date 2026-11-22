// Numbering rules: how the rows of a section, and the seats of a row or of a
// table, are labelled. A rule and a count give the labels in order.

import { CEILINGS } from '../format/ceilings';
import { checkText, shown } from './checks';

/**
 * How labels are counted.
 *
 * `number`: whole numbers from `start`, `step` apart, so 1 3 5 7 or 8 6 4 2.
 * They are written in plain digits with no separator, whatever the locale.
 * `start` is a whole number from 1 up, and no label is below 1.
 *
 * `letter`: letters from `start`, counted as the columns of a spreadsheet
 * are: A to Z, then AA to AZ, BA and on to ZZ, then AAA. `start` is letters A
 * to Z, all capitals or all small, and the labels are in its case. `skip`
 * names letters that never appear in a label, often I and O, which read as 1
 * and 0. They are taken out of the alphabet, so H is followed by J, AH by
 * AJ, and HZ by JA. A letter to skip is one letter A to Z, of either case,
 * and is skipped in both. `start` itself holds no letter that is skipped.
 */
export type Numbering = { kind: 'number'; start: number; step: 1 | -1 | 2 | -2 } | { kind: 'letter'; start: string; skip?: string[] };

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ';

/** The longest list of labels a chart holds, by its ceilings: the rows of a section, the seats of a row, the seats of a table. */
const MOST_LABELS = Math.max(CEILINGS.rowsPerSection, CEILINGS.seatsPerRow, CEILINGS.seatsPerTable);

function numbers(start: unknown, step: unknown, count: number): string[] {
  if (typeof start !== 'number' || !Number.isSafeInteger(start) || start < 1) {
    throw new RangeError(`a number rule starts at a whole number from 1 up: ${shown(start)}`);
  }
  if (step !== 1 && step !== -1 && step !== 2 && step !== -2) throw new RangeError(`the step of a number rule is 1, -1, 2 or -2: ${shown(step)}`);
  const made: string[] = [];
  for (let index = 0; index < count; index += 1) {
    const value = start + step * index;
    if (value < 1) throw new RangeError(`the number rule from ${start} by ${step} falls below 1 at label ${index + 1} of ${count}`);
    if (!Number.isSafeInteger(value)) throw new RangeError(`the number rule from ${start} by ${step} passes the largest whole number a double holds exactly`);
    // `String` of a whole number is its digits: no separator, no exponent below 10 to the 21. A safe whole number has
    // at most 16 digits, so a number label is always printable text, and no check of it could fail.
    made.push(String(value));
  }
  return made;
}

/** One step of the count: the digits of a label in an alphabet of `base` letters, with no zero (bijective numeration). */
function next(digits: number[], base: number): void {
  let place = digits.length - 1;
  while (place >= 0 && digits[place] === base - 1) {
    digits[place] = 0;
    place -= 1;
  }
  if (place < 0) digits.unshift(0);
  else digits[place] = (digits[place] as number) + 1;
}

function letters(start: unknown, skip: unknown, count: number): string[] {
  if (typeof start !== 'string' || !/^(?:[A-Z]+|[a-z]+)$/.test(start)) {
    throw new RangeError(`a letter rule starts at letters A to Z, all capitals or all small: ${shown(start)}`);
  }
  // The start is a label, the first one: it is printable text whatever the count.
  checkText(start, 'the start of the letter rule');
  if (!Array.isArray(skip)) throw new RangeError('the letters a rule skips are a list');
  const skipped = new Set<string>();
  for (const entry of skip) {
    if (typeof entry !== 'string' || !/^[A-Za-z]$/.test(entry)) throw new RangeError(`a letter to skip is one letter A to Z: ${shown(entry)}`);
    skipped.add(entry.toUpperCase());
  }
  let alphabet = '';
  for (const letter of ALPHABET) if (!skipped.has(letter)) alphabet += letter;
  if (alphabet.length === 0) throw new RangeError('a letter rule that skips every letter has no label to give');
  if (/^[a-z]/.test(start)) alphabet = alphabet.toLowerCase();

  const digits: number[] = [];
  for (const letter of start) {
    const digit = alphabet.indexOf(letter);
    if (digit === -1) throw new RangeError(`the letter rule starts at ${shown(start)}, which holds ${letter}, a letter the rule skips`);
    digits.push(digit);
  }
  const made: string[] = [];
  for (let index = 0; index < count; index += 1) {
    if (index > 0) next(digits, alphabet.length);
    let label = '';
    for (const digit of digits) label += alphabet.charAt(digit);
    // Checked as it is made, so that a rule whose labels grow too long stops at the first that does.
    checkText(label, `the label ${index + 1} of ${count}`);
    made.push(label);
  }
  return made;
}

/**
 * The first `count` labels of a rule, in order. `count` is a whole number
 * from 0 to the longest list of labels a chart holds by the format's
 * ceilings, the most of `rowsPerSection`, `seatsPerRow` and `seatsPerTable`
 * (500 in version 1). A count of 0 gives none; the rule, its start included,
 * is checked whatever the count. Each letter label is checked as it is
 * made; a number label is digits only, and always printable text.
 *
 * @throws {RangeError} when the rule or the count is not one this function
 * takes, when a number would fall below 1, and when a label would not be
 * printable text (a letter label of more than 100 letters), at the first
 * such label.
 * @throws {TypeError} for a rule of a kind it does not know.
 */
export function labels(rule: Numbering, count: number): string[] {
  if (rule === null || typeof rule !== 'object') throw new TypeError('a numbering rule is an object with a kind');
  if (typeof count !== 'number' || !Number.isInteger(count) || count < 0 || count > MOST_LABELS) {
    throw new RangeError(
      `the count of labels is a whole number from 0 to ${MOST_LABELS}, the longest list of labels a chart holds (the rows of a section, the seats of a row or of a table): ${shown(count)}`,
    );
  }
  if (rule.kind === 'number') return numbers(rule.start, rule.step, count);
  if (rule.kind === 'letter') return letters(rule.start, rule.skip ?? [], count);
  throw new TypeError(`a numbering rule is of the kind number or letter: ${shown((rule as { kind?: unknown }).kind)}`);
}
