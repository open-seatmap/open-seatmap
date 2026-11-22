// The objects of a chart, field for field as `spec/v1/chart.schema.json` has
// them. A chart that `validateChart` accepts has this shape.

/** The major version of the format: the `schemaVersion` every chart carries. */
export const FORMAT_VERSION = 1;

/** The version of the specification under `spec/v1` that this code implements. */
export const SPEC_VERSION = '1.0.0';

/**
 * Fields that are not the format's own. Flat, at most 16 keys; the format
 * gives them no meaning and no rule reads them.
 */
export type Ext = Record<string, string | number | boolean>;

export type SeatFlag = 'wheelchair' | 'companion' | 'restricted_view';

/** An x and a y, in the units of the chart. */
export type Point = [number, number];

export interface Category {
  id: string;
  name: string;
  /** `#RRGGBB`. */
  color: string;
  ext?: Ext;
}

export interface Seat {
  id: string;
  label: string;
  /** The id of a category, when the seat has one of its own. `seatCategory` resolves it. */
  category?: string;
  x: number;
  y: number;
  /**
   * A whole number from 1 up. A lower rank is a better seat: 1 is the best.
   * Ranks compare across the whole chart, and seats may share one.
   */
  rank: number;
  flags: SeatFlag[];
  ext?: Ext;
}

export interface Row {
  id: string;
  label: string;
  /** The id of a category for the seats of the row that have none of their own. */
  category?: string;
  seats: Seat[];
  ext?: Ext;
}

export interface Section {
  id: string;
  name: string;
  entrance?: string;
  defaultCategory: string;
  rows: Row[];
  ext?: Ext;
}

/** A standing area: places that are counted and have no seat. */
export interface Area {
  id: string;
  name: string;
  entrance?: string;
  capacity: number;
  defaultCategory: string;
  shape: Point[];
  ext?: Ext;
}

export interface Table {
  id: string;
  name: string;
  entrance?: string;
  defaultCategory: string;
  seats: Seat[];
  ext?: Ext;
}

/** Something that is only drawn. */
export interface Shape {
  kind: 'stage' | 'wall' | 'decor';
  /** What the shape is, in words: "Stage", "Bar", "Exit". No rule reads it. */
  label?: string;
  points: Point[];
  ext?: Ext;
}

/** A level holds at least one section, area or table. */
export interface Level {
  id: string;
  name: string;
  sections?: Section[];
  areas?: Area[];
  tables?: Table[];
  shapes?: Shape[];
  ext?: Ext;
}

export interface Chart {
  /** The address of the schema, for editors. It is not read. Any string that holds no lone surrogate and no noncharacter. */
  $schema?: string;
  schemaVersion: 1;
  name: string;
  units: 'cm' | 'm';
  categories: Category[];
  levels: Level[];
  ext?: Ext;
}

/**
 * The category of a seat: its own `category` when it has one, else the
 * `category` of its row when the row has one, else the `defaultCategory` of
 * its section or of its table. Every reader of the format resolves it this
 * way. A seat at a table has no row: pass `undefined` for it.
 */
export function seatCategory(seat: Seat, row: Row | undefined, place: Section | Table): string {
  return seat.category ?? row?.category ?? place.defaultCategory;
}
