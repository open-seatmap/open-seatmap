// The chart builders: numbering rules, rows and round tables made from a few
// numbers, and ranks by distance. Each makes a part of a chart of the format
// and refuses what would make that part invalid. What a chart needs across
// its parts is the caller's: unique ids and names, and categories the chart
// has.

export { labels } from './numbering';
export type { Numbering } from './numbering';
export { generateRows, originFor } from './rows';
export type { RowsSpec } from './rows';
export { generateTable } from './table';
export type { TableSpec } from './table';
export { rankByDistance } from './rank';
