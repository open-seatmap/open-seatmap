// The editor's model: edits of a chart, an undo history, the seat list (CSV)
// a chart is checked against and started from, and the text a chart is
// saved as. Every function is pure: no clock, no randomness, no network, and
// every id it makes comes from what it is given. A screen to edit charts
// with is built on it; this entry draws nothing.

export {
  EditorError,
  addArea,
  addCategory,
  addLevel,
  addSection,
  addShape,
  addTable,
  emptyChart,
  moveSeats,
  relabel,
  removeCategory,
  removeItems,
  setCategory,
  setFlags,
} from './ops';
export type { EditorErrorCode, TableToAdd } from './ops';
export { createHistory } from './history';
export type { History } from './history';
export { chartFromSeatList, compareWithSeatList, parseSeatList } from './csv';
export type { SeatListProblem, SeatListRow } from './csv';
export { serializeChart } from './serialize';
