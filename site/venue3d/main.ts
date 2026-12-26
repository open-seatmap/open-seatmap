// The venue in 3D: the picker on a chart the page's address names, sold by
// the mock, with the 3D view of the venue as its third view, loaded the first
// time it is needed, and on a window at least 1024 px wide beside the map, in
// a panel of the page. The chairs of each category take the colour the chart
// gives it.
//
//   ?chart=theatre-50   the chart: theatre-50 (the default), balcony-heights,
//                       mixed-floor, club-12, house-3200 (3,200 seats close
//                       together), or arena (30,000 seats)
//   ?tier=lite          the tier the 3D view is drawn at, full or lite; by
//                       default the one the device can draw (probeVenueTier)
//   ?view=venue3d       the view shown first: map (the default), venue3d or
//                       list
//   ?taken=S1-C-5,...   seats other buyers have taken already
//
// In the browser's console, `demo.view()` is the 3D view the picker mounted,
// with its `project` and `inspect`, and `demo.mounted()` when it was mounted;
// `demo.statuses` is what the picker told of it, each with when, and
// `demo.views` the views it showed since it was made.

import { createPicker, type PickerView, type Venue3dModule, type VenueFailureCode, type VenueStatus, type VenueView } from 'open-seatmap/picker';
import type { Chart } from '../../src/format/index';
import { generateArena } from '../../src/samples/arena';
import balcony from '../../spec/v1/samples/balcony-heights.chart.json';
import club from '../../spec/v1/samples/club-12.chart.json';
import mixed from '../../spec/v1/samples/mixed-floor.chart.json';
import theatre from '../../spec/v1/samples/theatre-50.chart.json';
import { noteOf, params, saleOf } from '../shared';

/**
 * A house of 3,200 seats close together, before a stage 12 m wide: 40 rows of a block of 20 seats, an aisle, a block of
 * 40 and another of 20, the seats 48 cm apart and the rows 80 cm, the middle block in one category and the sides in
 * another. Its seats are `<block>-<row>-<seat>`, the blocks `L`, `C` and `R`.
 */
function denseHouse(): Chart {
  const [rows, side, centre, pitch, rowPitch] = [40, 20, 40, 48, 80];
  const blocks = [
    { id: 'L', x0: -150 - side * pitch - 600, n: side, category: 'B' },
    { id: 'C', x0: -((centre - 1) * pitch) / 2, n: centre, category: 'A' },
    { id: 'R', x0: 150 + 600 + pitch, n: side, category: 'B' },
  ];
  const chart = {
    schemaVersion: 1,
    name: 'A house of 3,200 seats',
    units: 'cm',
    categories: [
      { id: 'A', name: 'Middle', color: '#1F6FEB' },
      { id: 'B', name: 'Sides', color: '#D29922' },
    ],
    levels: [
      {
        id: 'main',
        name: 'Main floor',
        shapes: [{ kind: 'stage', points: [[-600, -650], [600, -650], [600, -50], [-600, -50]] }],
        sections: blocks.map((block) => ({
          id: block.id,
          name: block.id,
          defaultCategory: block.category,
          rows: Array.from({ length: rows }, (_, r) => ({
            id: `${block.id}-${r + 1}`,
            label: String(r + 1),
            seats: Array.from({ length: block.n }, (_, k) => ({ id: `${block.id}-${r + 1}-${k + 1}`, label: String(k + 1), x: Math.round(block.x0 + k * pitch), y: 150 + r * rowPitch, rank: 1, flags: [] })),
          })),
        })),
      },
    ],
  };
  return chart as unknown as Chart;
}

/** The charts the page shows, by the name `?chart=` gives, in the order of the chooser, with the words of its link. */
const CHARTS: readonly (readonly [string, string, () => Chart])[] = [
  ['theatre-50', 'a theatre', () => structuredClone(theatre as unknown as Chart)],
  ['balcony-heights', 'a balcony over the stalls', () => structuredClone(balcony as unknown as Chart)],
  ['mixed-floor', 'rows, tables and a standing area', () => structuredClone(mixed as unknown as Chart)],
  ['club-12', 'a club', () => structuredClone(club as unknown as Chart)],
  ['house-3200', 'a house of 3,200 seats close together', denseHouse],
  ['arena', 'the arena of 30,000 seats', generateArena],
];

/** A window this wide or wider shows the 3D view beside the map. */
const WIDE = '(min-width: 1024px)';

const note = noteOf(document.getElementById('note') as HTMLElement);
const panel = document.getElementById('panel') as HTMLElement;
const named = params.get('chart');
const [chosen, , makeChart] = CHARTS.find(([name]) => name === named) ?? (CHARTS[0] as (typeof CHARTS)[number]);

/** The chooser of charts, as links that keep the rest of the address. */
function showCharts(element: HTMLElement): void {
  element.append('The chart: ');
  CHARTS.forEach(([name, words], index) => {
    if (index > 0) element.append(index === CHARTS.length - 1 ? ', or ' : ', ');
    if (name === chosen) {
      element.append(words);
      return;
    }
    const next = new URLSearchParams(params);
    next.set('chart', name);
    const anchor = document.createElement('a');
    anchor.href = `?${next.toString()}`;
    anchor.textContent = words;
    element.append(anchor);
  });
  element.append('.');
}

/** The tier `?tier=` names, for the picker's `venue3d`; none where it names neither, and the device's own is drawn. */
function tierOfPage(): { tier?: 'full' | 'lite' } {
  const tier = params.get('tier');
  return tier === 'full' || tier === 'lite' ? { tier } : {};
}

/** The view `?view=` names, for the picker's `initialView`. */
function viewOfPage(): { initialView?: PickerView } {
  const view = params.get('view');
  return view === 'map' || view === 'venue3d' || view === 'list' ? { initialView: view } : {};
}

showCharts(document.getElementById('charts') as HTMLElement);
let shown: VenueView | undefined;
/** When the picker began to mount the 3D view and when the mount returned, on the page's clock (`performance.now()`). */
let mounted: { start: number; end: number } | undefined;
const statuses: [VenueStatus, VenueFailureCode | undefined, number][] = [];
const views: PickerView[] = [];
// The loader the picker is handed: the package's own entry, through a module that keeps the view the picker mounts, so
// that the console and the page's tests can ask it where a seat is drawn and what it draws.
const load = async (): Promise<Venue3dModule> => {
  const module = await import('open-seatmap/venue3d');
  return {
    mountVenueView: (element, store, options) => {
      const start = performance.now();
      const view = module.mountVenueView(element, store, options);
      mounted = { start, end: performance.now() };
      shown = view;
      return view;
    },
  };
};
try {
  const chart = makeChart();
  const sale = saleOf(chart);
  const taken = (params.get('taken') ?? '').split(',').filter((id) => id !== '');
  if (taken.length > 0) {
    sale.service.takeAsOther(taken);
    sale.othersTook.push(...taken);
  }
  const venueColors = Object.fromEntries(chart.categories.flatMap((category) => (category.color === undefined ? [] : [[category.id, category.color] as const])));
  const picker = createPicker(document.getElementById('picker') as HTMLElement, {
    adapter: sale.adapter(),
    holdPollSeconds: 5,
    touchPreview: true,
    venue3d: { load, ...tierOfPage() },
    theme: { venueColors },
    onVenueStatus: (status, code) => statuses.push([status, code, performance.now()]),
    onViewChange: (view) => views.push(view),
    ...viewOfPage(),
  });
  // Beside the map on a wide window; on a narrower one the 3D view is a view of its own only.
  const wide = window.matchMedia(WIDE);
  const place = (): void => picker.setVenuePanel(wide.matches ? panel : null);
  wide.addEventListener('change', place);
  place();
  const demo = { service: sale.service, pickers: [picker], othersTook: sale.othersTook, view: (): VenueView | undefined => shown, mounted: (): { start: number; end: number } | undefined => mounted, statuses, views };
  window.demo = demo;
} catch (error) {
  // A chart the mock refuses.
  note(`This chart cannot be shown: ${error instanceof Error ? error.message : String(error)}`);
}
