// The chart editor as a host uses it: `open-seatmap/editor/react` as it was built,
// under strict mode, with its styles from `editor.css`. It starts with a new
// chart, or with a sample of the format that `?chart=` names: theatre-50,
// balcony-2-levels or mixed-floor.

import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { ChartEditor } from 'open-seatmap/editor/react';
import type { Chart } from '../../src/format/index';
import balcony from '../../spec/v1/samples/balcony-2-levels.chart.json';
import mixed from '../../spec/v1/samples/mixed-floor.chart.json';
import theatre from '../../spec/v1/samples/theatre-50.chart.json';

const SAMPLES: Record<string, unknown> = { 'theatre-50': theatre, 'balcony-2-levels': balcony, 'mixed-floor': mixed };
const name = new URLSearchParams(window.location.search).get('chart');
const initialChart = name !== null && Object.prototype.hasOwnProperty.call(SAMPLES, name) ? (structuredClone(SAMPLES[name]) as Chart) : undefined;

createRoot(document.getElementById('editor') as HTMLElement).render(
  <StrictMode>
    <ChartEditor initialChart={initialChart} />
  </StrictMode>,
);
