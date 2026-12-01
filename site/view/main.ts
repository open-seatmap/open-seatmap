// A chart shown with no server: the example of "Display only, no server" in
// docs/picker.md. The chart is one the page already has (here a sample of the
// format), the mock seating service in the page stands in for a server, a few
// seats are shown as taken, and the picker is in its view mode, which makes
// no hold call of any kind.

import { createMockService } from 'open-seatmap/mock';
import { createPicker } from 'open-seatmap/picker';
import type { Chart } from '../../src/format/index';
import mixed from '../../spec/v1/samples/mixed-floor.chart.json';
import { viewOfPage } from '../shared';

/** The seats the page shows as taken. */
const TAKEN = ['S1-1-5', 'S1-1-6', 'T2-1', 'T2-2'];

const service = createMockService({ chart: structuredClone(mixed as unknown as Chart), now: Date.now });
service.takeAsOther(TAKEN);
const picker = createPicker(document.getElementById('picker') as HTMLElement, { adapter: service.adapter('viewer'), mode: 'view', ...viewOfPage() });
window.demo = { service, pickers: [picker], othersTook: [...TAKEN] };
