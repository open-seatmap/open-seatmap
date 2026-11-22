// What the builders check before they make anything. What they make is a part
// of a chart of the format, so every id, name, count, rank and coordinate in
// it is one the format accepts, and a value that would make it otherwise is
// refused with a RangeError that says which value and why.

import { CEILINGS } from '../format/ceilings';
import { textProblem } from '../format/text';

/** An id of the format, as a whole string: `$defs/id` of `spec/v1/chart.schema.json`, which a test holds this to. */
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

/** A value as a message shows it: short, and never read deeper than itself. */
export function shown(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) return String(value);
  return Array.isArray(value) ? 'a list' : 'an object';
}

/** Refuses a value that is not an id of the format. */
export function checkId(value: unknown, what: string): void {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) {
    throw new RangeError(`${what} ${shown(value)} is not an id of the format: a letter or a digit, then letters, digits, "_", "." and "-", 64 characters at most`);
  }
}

/** Refuses a value that is not printable text, which every name and label of a chart is. */
export function checkText(value: unknown, what: string): void {
  if (typeof value !== 'string') throw new RangeError(`${what} is a string: ${shown(value)}`);
  const problem = textProblem(value);
  if (problem !== null) throw new RangeError(`${what} ${shown(value)} is not printable text: ${problem}`);
}

/** Refuses a value that is not a whole number from `min` to `max`. */
export function checkWhole(value: unknown, min: number, max: number, what: string): void {
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${what} is a whole number from ${min} to ${max}: ${shown(value)}`);
  }
}

/** Refuses a value that is not a finite number. */
export function checkFinite(value: unknown, what: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new RangeError(`${what} is a finite number: ${shown(value)}`);
}

/** Refuses a value that is not a finite number above 0. */
export function checkPositive(value: unknown, what: string): void {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) throw new RangeError(`${what} is a finite number above 0: ${shown(value)}`);
}

/** Refuses a value that is not an x and a y, each a finite number. */
export function checkPoint(value: unknown, what: string): void {
  if (!Array.isArray(value) || value.length !== 2 || !value.every((item) => typeof item === 'number' && Number.isFinite(item))) {
    throw new RangeError(`${what} is an x and a y, each a finite number`);
  }
}

/**
 * A coordinate as a builder writes it: rounded to the nearest whole unit, a
 * half up (`Math.round`), and 0 where rounding gives a negative zero.
 *
 * @throws {RangeError} when it is farther from zero than the format allows.
 */
export function whole(value: number, what: string): number {
  const rounded = Math.round(value);
  if (!(Math.abs(rounded) <= CEILINGS.coordinateAbs)) {
    throw new RangeError(`${what} would be at ${String(rounded)}, farther from zero than the ${CEILINGS.coordinateAbs} the format allows`);
  }
  return rounded === 0 ? 0 : rounded;
}
