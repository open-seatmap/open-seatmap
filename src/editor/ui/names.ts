// The ids, names and numbers the editor proposes and reads: the first id and
// name a chart does not use yet, the decimals a chart's units make sensible,
// and the numbers and corners a person types into a form.

import { labelKey, type Chart, type Point } from '../../format/index';

/**
 * The decimals the editor rounds a coordinate to: a tenth of a centimetre,
 * or a millimetre in a chart in metres. A move, a tap and a seat list are
 * rounded to them, so that a chart in metres holds 1.65 and not
 * 1.6500000000000001.
 */
export const decimalsFor = (units: 'cm' | 'm'): number => (units === 'm' ? 3 : 1);

/** A number rounded to `decimals` places, as the builders round one, and never a negative zero. */
export function roundTo(value: number, decimals: number): number {
  const scale = 10 ** decimals;
  const result = Math.round(value * scale) / scale;
  return result === 0 ? 0 : result;
}

/** The lengths the forms start with, in the chart's units: a seat's pitch, a row's, a table's radius, a band of ranks. */
export function lengthsFor(units: 'cm' | 'm'): { seatPitch: number; rowPitch: number; radius: number; band: number; area: [number, number] } {
  return units === 'm' ? { seatPitch: 0.5, rowPitch: 0.8, radius: 0.8, band: 1, area: [4, 3] } : { seatPitch: 50, rowPitch: 80, radius: 80, band: 100, area: [400, 300] };
}

/** Every id of the chart: levels, sections, rows, seats, areas and tables. */
export function idsOf(chart: Chart): Set<string> {
  const ids = new Set<string>();
  for (const level of chart.levels) {
    ids.add(level.id);
    for (const section of level.sections ?? []) {
      ids.add(section.id);
      for (const row of section.rows) {
        ids.add(row.id);
        for (const seat of row.seats) ids.add(seat.id);
      }
    }
    for (const area of level.areas ?? []) ids.add(area.id);
    for (const table of level.tables ?? []) {
      ids.add(table.id);
      for (const seat of table.seats) ids.add(seat.id);
    }
  }
  return ids;
}

/**
 * The first of `${prefix}1`, `${prefix}2` … that no id uses, nor begins an
 * id followed by "-": the rows and seats an addition makes from it are free
 * too.
 */
export function freeId(used: ReadonlySet<string>, prefix: string): string {
  const starts = new Set<string>();
  for (const id of used) {
    const dash = id.indexOf('-');
    if (dash > 0) starts.add(id.slice(0, dash));
  }
  for (let n = 1; ; n += 1) {
    const id = `${prefix}${n}`;
    if (!used.has(id) && !starts.has(id)) return id;
  }
}

/** The label keys of the names of sections, areas and tables, which the format holds unique across the chart. */
export function placeNames(chart: Chart): Set<string> {
  const names = new Set<string>();
  for (const level of chart.levels) {
    for (const place of [...(level.sections ?? []), ...(level.areas ?? []), ...(level.tables ?? [])]) names.add(labelKey(place.name));
  }
  return names;
}

/** The first of `${base} 1`, `${base} 2` … whose label key is not in `taken`. */
export function freeName(taken: ReadonlySet<string>, base: string): string {
  for (let n = 1; ; n += 1) {
    const name = `${base} ${n}`;
    if (!taken.has(labelKey(name))) return name;
  }
}

/** `[minX, minY, maxX, maxY]` of what a level holds: its seats, and the corners of its areas and shapes; none for a level that holds nothing. */
export function boundsOfLevel(chart: Chart, levelId: string | undefined): [number, number, number, number] | undefined {
  const level = chart.levels.find((each) => each.id === levelId);
  if (level === undefined) return undefined;
  let bounds: [number, number, number, number] | undefined;
  const add = (x: number, y: number): void => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (bounds === undefined) bounds = [x, y, x, y];
    else bounds = [Math.min(bounds[0], x), Math.min(bounds[1], y), Math.max(bounds[2], x), Math.max(bounds[3], y)];
  };
  for (const section of level.sections ?? []) for (const row of section.rows) for (const seat of row.seats) add(seat.x, seat.y);
  for (const table of level.tables ?? []) for (const seat of table.seats) add(seat.x, seat.y);
  for (const area of level.areas ?? []) for (const [x, y] of area.shape) add(x, y);
  for (const shape of level.shapes ?? []) for (const [x, y] of shape.points) add(x, y);
  return bounds;
}

/** Where something new goes on a level: `gap` below what it holds, at its left edge; the origin on a level that holds nothing. */
export function belowContent(chart: Chart, levelId: string | undefined, gap: number, decimals: number): Point {
  const bounds = boundsOfLevel(chart, levelId);
  return bounds === undefined ? [0, 0] : [roundTo(bounds[0], decimals), roundTo(bounds[3] + gap, decimals)];
}

/** The middle of what a level holds; the origin on a level that holds nothing. */
export function middleOfLevel(chart: Chart, levelId: string | undefined, decimals: number): Point {
  const bounds = boundsOfLevel(chart, levelId);
  return bounds === undefined ? [0, 0] : [roundTo((bounds[0] + bounds[2]) / 2, decimals), roundTo((bounds[1] + bounds[3]) / 2, decimals)];
}

/** The corners of a rectangle at `at`, `size` across: a standing area or a shape a form starts with. */
export const rectangleAt = (at: Point, size: [number, number], decimals: number): Point[] => [
  [at[0], at[1]],
  [roundTo(at[0] + size[0], decimals), at[1]],
  [roundTo(at[0] + size[0], decimals), roundTo(at[1] + size[1], decimals)],
  [at[0], roundTo(at[1] + size[1], decimals)],
];

/** A number as a person typed it: `undefined` for nothing, or for what is not a finite number. */
export function parseNumber(text: string): number | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return undefined;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : undefined;
}

/** A number for a field to show: as JavaScript writes it, which `parseNumber` reads back as the same number. */
export const shownNumber = (value: number): string => String(value);

/**
 * The corners of an outline as a person typed them: a corner on each line, x
 * and y separated by a comma, spaces or both. The corners, or the number of
 * the first line that is not a corner.
 */
export function parseCorners(text: string): { corners: Point[] } | { line: number } {
  const corners: Point[] = [];
  const lines = text.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = (lines[index] as string).trim();
    if (line === '') continue;
    const parts = line.split(/\s*,\s*|\s+/);
    const x = parts.length === 2 ? parseNumber(parts[0] as string) : undefined;
    const y = parts.length === 2 ? parseNumber(parts[1] as string) : undefined;
    if (x === undefined || y === undefined) return { line: index + 1 };
    corners.push([x, y]);
  }
  return { corners };
}

/** Corners as the form shows them: "x, y" on each line. */
export const shownCorners = (corners: readonly Point[]): string => corners.map(([x, y]) => `${shownNumber(x)}, ${shownNumber(y)}`).join('\n');

/** A name of a file for a chart: its name in lower case, letters and digits joined by "-", and `.chart.json`. */
export function fileNameOf(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '');
  return `${slug === '' ? 'chart' : slug}.chart.json`;
}
