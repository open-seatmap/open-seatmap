/**
 * The text of spec/v1/split.vectors.json, written from an implementation of
 * the format: the exports of `src/format` that read a chart, split it and
 * give the bytes of a document.
 */
export function vectorsText(format: {
  parseChartBytes(bytes: Uint8Array): { chart: unknown; problems: unknown[] };
  splitChart(chart: unknown): { index: unknown; sections: unknown[] };
  documentBytes(document: unknown): Uint8Array;
  documentText(document: unknown): string;
}): string;
