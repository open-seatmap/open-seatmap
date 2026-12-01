// What the builders check before they make anything. What they make is a part
// of a chart of the format, so every id, name, count, rank and coordinate in
// it is one the format accepts, and a value that would make it otherwise is
// refused with a RangeError that says which value and why.

import { CEILINGS } from '../format/ceilings';
import type { Seat } from '../format/model';
import { textProblem } from '../format/text';

/** An id of the format, as a whole string: `$defs/id` of `spec/v1/chart.schema.json`, which a test holds this to. */
export const ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$/;

const ID_RULE = 'a letter or a digit, then letters, digits, "_", "." and "-", 64 characters at most';

/** A value as a message shows it: short, and never read deeper than itself. */
export function shown(value: unknown): string {
  if (typeof value === 'string') return JSON.stringify(value.length > 40 ? `${value.slice(0, 40)}...` : value);
  if (typeof value === 'number' || typeof value === 'boolean' || value === null || value === undefined) return String(value);
  return Array.isArray(value) ? 'a list' : 'an object';
}

/** Refuses a spec that is not an object, with a TypeError. */
export function checkSpec(value: unknown, what: string): void {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new TypeError(`${what} is an object`);
}

/** Refuses a value that is not an id of the format. */
export function checkId(value: unknown, what: string): void {
  if (typeof value !== 'string' || !ID_PATTERN.test(value)) throw new RangeError(`${what} ${shown(value)} is not an id of the format: ${ID_RULE}`);
}

/** Refuses an id a builder made from what it was given (`madeBy`, such as a prefix), when it is not an id of the format. */
export function checkMadeId(id: string, madeBy: string): void {
  if (!ID_PATTERN.test(id)) throw new RangeError(`${madeBy} makes the id ${shown(id)}, which is not an id of the format: ${ID_RULE}`);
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

/** 10 to the power of each number of decimal places a builder takes, written out so that each is exact. */
const SCALES = [1, 10, 100, 1000];

/**
 * The decimal places of a spec's coordinates: 0 when the spec says nothing,
 * otherwise a whole number from 0 to 3.
 *
 * @throws {RangeError} for any other value.
 */
export function decimalsOf(value: unknown): number {
  if (value === undefined) return 0;
  checkWhole(value, 0, SCALES.length - 1, 'decimals, the places a coordinate is rounded to,');
  return value as number;
}

/**
 * A coordinate as a builder writes it: Math.round(value * 10^decimals) /
 * 10^decimals, worked in doubles. That is the nearest multiple of
 * 10^-decimals, a half rounded up toward +infinity as `Math.round` rounds it
 * (so -0.5 goes to 0 and 2.5 to 3 at 0 decimals), and 0 where it would be a
 * negative zero. The answer is the double nearest that decimal, so it is
 * written with at most `decimals` places. (`toFixed` would round a negative
 * half away from zero, and at 0 decimals would change what the builders
 * write.)
 *
 * @throws {RangeError} when it is farther from zero than the format allows.
 */
export function rounded(value: number, decimals: number, what: string): number {
  const scale = SCALES[decimals] as number;
  const result = Math.round(value * scale) / scale;
  if (!(Math.abs(result) <= CEILINGS.coordinateAbs)) {
    throw new RangeError(`${what} would be at ${String(result)}, farther from zero than the ${CEILINGS.coordinateAbs} the format allows`);
  }
  return result === 0 ? 0 : result;
}

/**
 * A check that no two seats a builder makes stand on one point. It is given
 * each seat once its coordinates are rounded.
 *
 * @throws {RangeError} at the first seat that stands where an earlier one
 * does, naming both and the precision.
 */
export function onePointEach(decimals: number): (seat: Seat) => void {
  const taken = new Map<string, string>();
  return (seat) => {
    // A number is written in one way only, and -0 never reaches here, so equal points give equal keys.
    const key = `${seat.x} ${seat.y}`;
    const other = taken.get(key);
    if (other !== undefined) {
      const places = `${decimals} decimal place${decimals === 1 ? '' : 's'}`;
      throw new RangeError(
        `the seats ${JSON.stringify(other)} and ${JSON.stringify(seat.id)} would both be at (${seat.x}, ${seat.y}) with coordinates rounded to ${places}: give the seats more room, or the coordinates more decimals`,
      );
    }
    taken.set(key, seat.id);
  };
}
