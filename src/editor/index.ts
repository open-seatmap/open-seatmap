// The chart editor: its model and its screen. The model is edits of a
// chart, an undo history, the seat list (CSV) a chart is checked against and
// started from, and the text a chart is saved as. Every function of it is
// pure: no clock, no randomness, no network, and every id it makes comes from
// what it is given. The screen is `ChartEditor`, a React component (React is
// a peer dependency of this entry), whose styles are `editor.css`.

export {
  EditorError,
  addArea,
  addCategory,
  addLevel,
  addSection,
  addShape,
  addTable,
  emptyChart,
  moveItems,
  moveSeats,
  moveShape,
  relabel,
  removeCategory,
  removeItems,
  removeShape,
  rename,
  renameChart,
  setCapacity,
  setCategory,
  setEntrance,
  setFlags,
  setOwnCategory,
  setUnits,
  shapeRefs,
  updateCategory,
} from './ops';
export type { CategoryPatch, EditorErrorCode, Rounding, ShapeRef, TableToAdd } from './ops';
export { createHistory } from './history';
export type { History, HistoryOptions } from './history';
export { chartFromSeatList, compareWithSeatList, parseSeatList } from './csv';
export type { SeatListMatch, SeatListProblem, SeatListRow } from './csv';
export { serializeChart } from './serialize';
export { ChartEditor } from './ui/ChartEditor';
export type { ChartEditorProps } from './ui/ChartEditor';
