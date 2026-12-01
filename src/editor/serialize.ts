// A chart as the text of a file: the form of the samples of the format.

import type { Chart } from '../format/model';
import { EditorError, KEYS, type ObjectKind } from './ops';

/** What each list of the format holds, by the key of the list. */
const ITEMS: Readonly<Record<string, ObjectKind>> = Object.freeze({
  categories: 'category',
  levels: 'level',
  sections: 'section',
  rows: 'row',
  seats: 'seat',
  areas: 'area',
  tables: 'table',
  shapes: 'shape',
});

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/**
 * A copy of an object of the format with its keys in the order of the
 * schema, and the objects of its lists too. An `ext` is copied as it is, its
 * keys in the order they were added. A key the format does not know is kept,
 * after the ones it knows, in the order it had.
 */
function ordered(value: unknown, kind: ObjectKind): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return value;
  const record = value as Record<string, unknown>;
  // With no prototype, so that a key named `__proto__` that a parser made is written as a key.
  const copy = Object.create(null) as Record<string, unknown>;
  const keys: readonly string[] = KEYS[kind];
  for (const key of keys) {
    if (!own(record, key)) continue;
    const item = record[key];
    const holds = key === 'ext' ? undefined : ITEMS[key];
    copy[key] = holds !== undefined && Array.isArray(item) ? item.map((entry: unknown) => ordered(entry, holds)) : item;
  }
  for (const key of Object.keys(record)) if (!keys.includes(key)) copy[key] = record[key];
  return copy;
}

/** Refuses a number JSON cannot hold, which `JSON.stringify` would write as `null`. */
function finite(key: string, value: unknown): unknown {
  if (typeof value === 'number' && !Number.isFinite(value)) {
    throw new EditorError('invalid', `the value of ${JSON.stringify(key)} is ${String(value)}, a number that is not finite, which a chart cannot hold`);
  }
  return value;
}

/**
 * The text of a chart as a file holds it: JSON indented by two spaces, the
 * keys of every object in the order of the schema (`spec/v1/chart.schema.json`),
 * and one line end (U+000A) after the last brace. The keys of an `ext` keep
 * the order they were added in. A key that is not in the chart is not
 * written, and no value is written as `null`. A sample of the format whose
 * keys are in the order of the schema is written byte for byte as its file.
 *
 * @throws {EditorError} `invalid` for a number that is not finite.
 */
export function serializeChart(chart: Chart): string {
  return `${JSON.stringify(ordered(chart, 'chart'), finite, 2)}\n`;
}
