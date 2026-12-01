// The ceilings of the format: the largest of each thing a chart may hold.
// The numbers are `spec/v1/ceilings.json`, and this file holds none of its own.

import data from '../../spec/v1/ceilings.json';

export interface Ceilings {
  /** Price categories of a chart. */
  categories: number;
  /** Levels of a chart. */
  levels: number;
  /** Sections and tables of a chart, counted together. */
  sectionsAndTables: number;
  /** Standing areas of a chart. */
  areas: number;
  /** Rows of one section. */
  rowsPerSection: number;
  /** Seats of one row. */
  seatsPerRow: number;
  /** Seats at one table. */
  seatsPerTable: number;
  /** Seats of one section, over all its rows. */
  seatsPerSection: number;
  /** Seats of a chart, in rows and at tables. */
  seats: number;
  /** The capacity of one standing area. */
  placesPerArea: number;
  /** The capacities of all the standing areas of a chart, added up. */
  places: number;
  /** Shapes of one level. */
  shapesPerLevel: number;
  /** Corners of one shape, and of the outline of one standing area. */
  pointsPerShape: number;
  /** How far from zero a coordinate may be. */
  coordinateAbs: number;
  /** The largest rank of a seat. */
  rank: number;
  /** The UTF-8 bytes of the text of a chart. */
  chartBytes: number;
}

/** The ceilings of the format. */
export const CEILINGS: Readonly<Ceilings> = Object.freeze({ ...data });

const isCeiling = (name: string): name is keyof Ceilings => Object.prototype.hasOwnProperty.call(CEILINGS, name);

/**
 * The ceilings to validate by: the format's, each lowered to the override
 * when there is one. An override can only lower a ceiling, so that a chart
 * this reader accepts is one every reader of the format accepts.
 *
 * @throws {RangeError} when an override is above the format's ceiling, is not
 * a whole number from zero up, or names no ceiling.
 */
export function resolveCeilings(overrides: Partial<Ceilings> | undefined): Readonly<Ceilings> {
  if (overrides === undefined) return CEILINGS;
  if (overrides === null || typeof overrides !== 'object') throw new RangeError('ceilings is an object of ceilings and their numbers');
  const ceilings = { ...CEILINGS };
  for (const name of Object.keys(overrides)) {
    if (!isCeiling(name)) throw new RangeError(`${JSON.stringify(name)} is not a ceiling`);
    const value: unknown = overrides[name];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0) {
      throw new RangeError(`the ceiling ${name} is a whole number from zero up`);
    }
    if (value > CEILINGS[name]) {
      throw new RangeError(`the ceiling ${name} can only be lowered: ${value} is above ${CEILINGS[name]}`);
    }
    ceilings[name] = value;
  }
  return ceilings;
}
