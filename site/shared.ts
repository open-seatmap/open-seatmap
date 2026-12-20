// What the pages of the site share: the chart a page shows, the mock
// seating service that sells it, and the switches of the page's address.
// Every page imports the package by its published names, as a host does
// (`vite.config.ts` points them at what `npm run build` wrote).
//
// The switches, all of them optional:
//
//   ?chart=balcony-2-levels   a sample of the format in place of the arena:
//                             theatre-50, balcony-2-levels, mixed-floor or
//                             club-12-fa
//   ?rename=<text>            the first section of the chart is called this
//   ?split=on                 the chart is served as an index and one document
//                             for each section
//   ?section-failures=<n>     with split=on: the next n reads of a section's
//                             document get no answer
//   ?others=on                other buyers take seats now and then, of the
//                             sections the picker read lately
//   ?view=list                the view a picker shows first: list or map (by
//                             default the map, where the browser can draw it)
//   ?theme=vars               with the demonstration: a theme of the page's
//                             custom properties, the category A in
//                             --demo-category (rgb(0, 128, 96)) and the font
//                             in --demo-font (Georgia, serif)
//
// The mock is `demo.service` in the browser's console, with the seats other
// buyers took in `demo.othersTook`.

import { createMockService, type MockService } from 'open-seatmap/mock';
import type { Picker, PickerTheme, SeatingAdapter } from 'open-seatmap/picker';
import type { Chart } from '../src/format/index';
import { generateArena } from '../src/samples/arena';
import balcony from '../spec/v1/samples/balcony-2-levels.chart.json';
import club from '../spec/v1/samples/club-12-fa.chart.json';
import mixed from '../spec/v1/samples/mixed-floor.chart.json';
import theatre from '../spec/v1/samples/theatre-50.chart.json';

declare global {
  interface Window {
    /** The page's mock service, its pickers, and the seats other buyers took, newest last: for the console. */
    demo?: { service: MockService; pickers: Picker[]; othersTook: string[] };
  }
}

/** The samples a page can show by name. The JSON of a file is a chart for the mock to validate. */
const SAMPLES: Record<string, unknown> = { 'theatre-50': theatre, 'balcony-2-levels': balcony, 'mixed-floor': mixed, 'club-12-fa': club };

export const params = new URLSearchParams(window.location.search);

/** The chart of the page: the arena, or the sample `?chart=` names, with its first section renamed by `?rename=`. */
export function chartOfPage(): Chart {
  const name = params.get('chart');
  const chart = name !== null && Object.prototype.hasOwnProperty.call(SAMPLES, name) ? structuredClone(SAMPLES[name] as Chart) : generateArena();
  const rename = params.get('rename');
  const first = chart.levels[0]?.sections?.[0];
  if (rename !== null && first !== undefined) first.name = rename;
  return chart;
}

/** The view `?view=` names, for a picker's `initialView`; nothing where it names none, and the picker chooses. */
export function viewOfPage(): { initialView?: 'list' | 'map' } {
  const view = params.get('view');
  return view === 'list' || view === 'map' ? { initialView: view } : {};
}

/**
 * The theme `?theme=` names, for a picker's `theme`: with `vars`, the page's
 * custom properties `--demo-category` and `--demo-font`, which it sets on its
 * root here; nothing where it names none, and the picker draws in its own.
 */
export function themeOfPage(): { theme?: Partial<PickerTheme> } {
  if (params.get('theme') !== 'vars') return {};
  document.documentElement.style.setProperty('--demo-category', 'rgb(0, 128, 96)');
  document.documentElement.style.setProperty('--demo-font', 'Georgia, serif');
  return { theme: { categoryColors: { A: 'var(--demo-category)' }, font: 'var(--demo-font)' } };
}

/** The ids of the seats of each section and table of a chart. */
function seatsOf(chart: Chart): Map<string, string[]> {
  const seats = new Map<string, string[]>();
  for (const level of chart.levels) {
    for (const section of level.sections ?? []) seats.set(section.id, section.rows.flatMap((row) => row.seats.map((seat) => seat.id)));
    for (const table of level.tables ?? []) seats.set(table.id, table.seats.map((seat) => seat.id));
  }
  return seats;
}

export interface Sale {
  service: MockService;
  /** An adapter for the buyer of the page: two of them are two windows of one buyer. */
  adapter: () => SeatingAdapter;
  othersTook: string[];
}

/**
 * The mock service of the page, selling `chart` on this device's clock, each
 * call answered after a little while as a service on a network is. With
 * `?others=on`, other buyers take a free seat every second and a half, of a
 * section or table the picker read the taken seats of in the last ten seconds,
 * or of any where it read none.
 */
export function saleOf(chart: Chart): Sale {
  const split = params.get('split') === 'on';
  const service = createMockService({ chart, now: () => Date.now(), split, latencyMs: 80 });
  const failures = Number(params.get('section-failures') ?? '0');
  if (split && Number.isInteger(failures)) for (let index = 0; index < Math.min(failures, 50); index += 1) service.failNext('readChartSection', { ok: false, code: 'NETWORK' });
  const othersTook: string[] = [];
  const looked = new Map<string, number>();
  const watched = (adapter: SeatingAdapter): SeatingAdapter => ({
    ...adapter,
    readSectionTaken: (sectionId) => {
      looked.set(sectionId, Date.now());
      return adapter.readSectionTaken(sectionId);
    },
  });
  if (params.get('others') === 'on') {
    const seats = seatsOf(chart);
    const all = [...seats.keys()];
    window.setInterval(() => {
      const lately = [...looked].filter(([, at]) => Date.now() - at < 10_000).map(([id]) => id);
      const places = lately.length > 0 ? lately : all;
      for (let tries = 0; tries < 20; tries += 1) {
        const place = places[Math.floor(Math.random() * places.length)];
        const ids = place === undefined ? [] : (seats.get(place) ?? []);
        const seatId = ids[Math.floor(Math.random() * ids.length)];
        if (seatId === undefined || othersTook.includes(seatId)) continue;
        try {
          // A seat that a buyer holds, or that is sold, is refused: another is tried.
          service.takeAsOther([seatId]);
          othersTook.push(seatId);
          return;
        } catch {
          // Not free: the next try.
        }
      }
    }, 1500);
  }
  return { service, adapter: () => watched(service.adapter('buyer')), othersTook };
}

/** A paragraph that says what the page did, in words the page shows: it is not a live region, so the picker's status region is the one there is. */
export function noteOf(element: HTMLElement): (text: string) => void {
  return (text) => {
    element.textContent = text;
  };
}

/**
 * The button that goes on to payment, as a host's does: with the hold that
 * `settle()` gives, and nothing else. An active hold is locked on the mock,
 * as a payment step would lock it.
 */
export function payWith(button: HTMLButtonElement, picker: () => Picker | undefined, service: MockService, note: (text: string) => void): void {
  button.addEventListener('click', () => {
    const current = picker();
    if (current === undefined) return;
    current.settle().then(
      (hold) => {
        if (hold === null) note('There is nothing to pay for: no seat is held.');
        else if (hold.state === 'locked') note('A payment for these seats has begun already.');
        else {
          service.lock(hold.holdId);
          note('The payment has begun: these seats are held for it, and cannot be changed now.');
        }
      },
      () => note('The seats could not be confirmed. Please try again.'),
    );
  });
}
