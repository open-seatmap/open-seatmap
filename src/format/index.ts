// The format: the shape of a chart, its ceilings, the printable-text rule, the
// reference validator, and the split of a chart into an index and one
// document for each section. `spec/v1` is the format itself; this is the code
// that reads it.

export { FORMAT_VERSION, SPEC_VERSION, seatCategory } from './model';
export type { Area, Category, Chart, Ext, Level, Point, Row, Seat, SeatFlag, Section, Shape, Table } from './model';
export { CEILINGS } from './ceilings';
export type { Ceilings } from './ceilings';
export { labelKey, textProblem } from './text';
export { RULE_IDS, isTooLarge, parseChart, parseChartBytes, validateChart } from './validate';
export type { Problem, RuleId, ValidateOptions } from './validate';
export { DocumentError, InvalidChartError, documentBytes, documentText, joinChart, splitChart } from './split';
export type { ChartIndex, IndexLevel, IndexRow, IndexSection, SectionDocument } from './split';
