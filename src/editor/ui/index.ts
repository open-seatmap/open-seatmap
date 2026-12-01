'use client';

// `open-seatmap/editor/react`: the chart editor's screen, a React component.
// The directive above is the first statement of the built file too, so that a
// framework that renders on the server takes the component for one of the
// browser's. The built file takes React from the host, and the model, the
// format and the builders from their own entries (`open-seatmap/editor`,
// `/format`, `/build`), so that a page that also uses the model has one
// copy of it. Its styles are `open-seatmap/editor.css`.

export { ChartEditor } from './ChartEditor';
export type { ChartEditorProps } from './ChartEditor';
