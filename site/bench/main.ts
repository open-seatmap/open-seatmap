// The benchmark: the picker's map on the sample arena of 30,000 seats, sold
// by the mock in this page, and a scripted sequence the page runs by itself
// once it has loaded. It shows its numbers on the page, against the budget,
// and hands what it recorded to `window.__benchResult` (and to the promise
// `window.__benchDone`), which `scripts/bench.mjs` measures again and holds to
// the budget. `docs/benchmark.md` says what each number is.
//
// The sequence:
//
//   still     a second in which nothing moves, before the picker is made, so
//             that no code of the map's runs in it: the run's vsync is the
//             median of its intervals, the display's alone, and a frame of a
//             phase is counted in it
//   load      the chart's text in hand, the picker made on an adapter that
//             parses it when the store asks for the chart; the store splits
//             it, the map builds its model and draws. Timed to the frame
//             after the first draw.
//   pan       ten seconds at the fit, the sections level, in strokes round
//             a circle and back
//   zoom      ten seconds of a pinch from the fit to the seats and back, twice
//   pan       ten seconds at the seats level, along the lower tier
//   tap       a click of a mouse on a seat of the middle of the lower tier,
//             after a short zoom in past 20 px from seat to seat (below that
//             a click zooms and holds nothing), timed from the release of the
//             button to the frame after the draw that shows it pending
//
// The mock answers at once, so that what is timed is the page's own work;
// only its answer to a hold is kept back, for a second, so that the frame
// that shows the seat pending can be told from the one that shows it held.

import { createMockService } from 'open-seatmap/mock';
import { createPicker, defaultTheme, formatString, type SeatingAdapter } from 'open-seatmap/picker';
import { BUDGET, measuresOf, median, percentile, verdictOf, type RawRun, type RecordedPhase, type Rule } from '../../scripts/bench-budget.mjs';
import type { Chart } from '../../src/format/index';
import { arenaText, generateArena } from '../../src/samples/arena';
import { NO_DRAWS, PHASE_MS, SEATS_PITCH_PX, SEAT_PITCH, TAP_PITCH_PX, aboutPoint, along, bandsOf, fitOf, idle, inAndOut, lowerTier, nextFrame, pan, pinch, pixelsOf, record, tap, watchDraws, zoomIn, type Point } from './driver';

/** What the page records beside what the budget holds. */
interface Unbudgeted {
  /** The time of the chart's parse alone, in milliseconds. */
  parseMs?: number;
  /** From the picker's making to the start of the first draw. */
  firstDrawMs?: number;
  /** The JavaScript heap in use before the picker was made and after its first frame, each after a collection where the page can ask for one. */
  heapBefore?: number;
  heapAfter?: number;
  /** Whether the heap was read after a collection. */
  collected?: boolean;
  /** How many taps it took to find a seat. */
  tapAttempts?: number;
  /**
   * For each phase, the map's work in a frame it drew in (`DrawWatch.work`):
   * to the end of its call of the frame, and to the end of the frame's
   * rendering, each as its median, 95th percentile and most, in milliseconds.
   */
  mapWork?: Record<string, Record<'inCall' | 'toRendered', { medianMs: number; p95Ms: number; worstMs: number }>>;
}

interface Result extends RawRun {
  device: Record<string, unknown>;
  unbudgeted: Unbudgeted;
}

declare global {
  interface Window {
    __benchResult?: Result;
    __benchDone?: Promise<Result>;
    /** The collector, where the browser was started with `--js-flags=--expose-gc`. */
    gc?: () => void;
  }
  interface Performance {
    /** Chromium's figures of the JavaScript heap. */
    memory?: { usedJSHeapSize: number };
  }
}

/** How long the mock keeps back its answer to a hold, in milliseconds. */
const HOLD_ANSWER_MS = 1000;

const container = document.getElementById('picker') as HTMLElement;
const status = document.getElementById('status') as HTMLElement;
const table = document.getElementById('numbers') as HTMLTableSectionElement;

const say = (text: string): void => {
  status.textContent = text;
};

/** The heap in use, after a collection where the page can ask for one; `undefined` where the browser tells none. */
function heapNow(): number | undefined {
  window.gc?.();
  return performance.memory?.usedJSHeapSize;
}

/** What the page knows of the device it runs on. */
async function deviceOf(canvas: HTMLCanvasElement): Promise<Record<string, unknown>> {
  const device: Record<string, unknown> = {
    userAgent: navigator.userAgent,
    width: window.innerWidth,
    height: window.innerHeight,
    devicePixelRatio: window.devicePixelRatio,
    canvas: { width: canvas.clientWidth, height: canvas.clientHeight, pixelWidth: canvas.width, pixelHeight: canvas.height },
    processors: navigator.hardwareConcurrency,
  };
  // A phone's Chrome tells its model only when asked.
  const data = (navigator as Navigator & { userAgentData?: { getHighEntropyValues(hints: string[]): Promise<Record<string, unknown>> } }).userAgentData;
  if (data !== undefined) {
    try {
      const values = await data.getHighEntropyValues(['model', 'platform', 'platformVersion']);
      device.model = values.model;
      device.platform = `${String(values.platform)} ${String(values.platformVersion)}`;
    } catch {
      // Not told.
    }
  }
  return device;
}

/** The mock's adapter for the buyer, with the chart parsed from its text when the store asks for it, and the answers to a hold kept back. */
function adapterOf(inner: SeatingAdapter, text: string, unbudgeted: Unbudgeted): SeatingAdapter {
  const later = <T>(answer: Promise<T>): Promise<T> => new Promise((resolve) => setTimeout(() => resolve(answer), HOLD_ANSWER_MS));
  return {
    ...inner,
    readChart: async (map) => {
      const answer = await inner.readChart(map);
      if (!answer.ok) return answer;
      const started = performance.now();
      const value = JSON.parse(text) as Chart;
      unbudgeted.parseMs = performance.now() - started;
      return { ok: true, value };
    },
    createHold: (request, options) => later(inner.createHold(request, options)),
    changeHold: (holdId, request, options) => later(inner.changeHold(holdId, request, options)),
  };
}

const rows: [Rule, string][] = [
  ['loadMs', "From the chart's text to the first frame of the whole venue"],
  ['panSectionsP95Frames', 'Pan at the sections level: 95th percentile between frames'],
  ['panSectionsSlowShare', 'The same pan: intervals longer than one frame'],
  ['panSeatsP95Frames', 'Pan at the seats level: 95th percentile between frames'],
  ['panSeatsSlowShare', 'The same pan: intervals longer than one frame'],
  ['zoomP95Frames', 'Zoom from the fit to the seats and back: 95th percentile'],
  ['zoomSlowShare', 'The same zoom: intervals longer than one frame'],
  ['zoomWorstMs', 'The same zoom: the worst frame'],
  ['tapMs', 'From a tap to the frame that shows the seat pending'],
];

/** A measure or a budget in its unit: milliseconds, frames or a share. */
function inUnit(rule: Rule, value: number): string {
  if (!Number.isFinite(value)) return 'not measured';
  if (rule.endsWith('Frames')) return `${value} frame${value === 1 ? '' : 's'}`;
  if (rule.endsWith('Share')) return `${(value * 100).toFixed(1)}%`;
  return `${value.toFixed(1)} ms`;
}

/** The numbers of a run, on the page. */
function show(result: Result): void {
  const measures = measuresOf(result);
  const { failures } = verdictOf(measures);
  const cell = (text: string): HTMLTableCellElement => {
    const made = document.createElement('td');
    made.textContent = text;
    return made;
  };
  table.replaceChildren(
    ...rows.map(([rule, words]) => {
      const row = document.createElement('tr');
      row.append(cell(words), cell(inUnit(rule, measures[rule])), cell(inUnit(rule, BUDGET[rule])), cell(failures.includes(rule) ? 'over' : 'within'));
      return row;
    }),
  );
  const heap = result.unbudgeted.heapAfter !== undefined && result.unbudgeted.heapBefore !== undefined ? `, the picker's heap ${((result.unbudgeted.heapAfter - result.unbudgeted.heapBefore) / 2 ** 20).toFixed(1)} MiB` : '';
  const problems = measures.problems.length > 0 ? ` ${measures.problems.join('; ')}.` : '';
  const verdict = measures.refused.length > 0 ? `Not a valid measurement: ${measures.refused.join('; ')}` : failures.length === 0 ? 'Within the budget' : `Over the budget in ${failures.length} of ${rows.length}`;
  say(`${verdict}${heap}.${problems}`);
}

async function run(): Promise<Result> {
  const unbudgeted: Unbudgeted = {};
  const result: Result = { device: {}, unbudgeted, phases: {} };
  say('Making the chart of 30,000 seats…');
  await nextFrame();
  const text = arenaText(generateArena());
  const chart = JSON.parse(text) as Chart;
  // Sold whole, so that the store splits it; every answer at once.
  const service = createMockService({ chart, now: () => Date.now(), latencyMs: 0 });
  const adapter = adapterOf(service.adapter('buyer'), text, unbudgeted);
  await idle(300);
  // A second in which nothing moves, and no picker is there yet: the run's vsync is the median of its intervals. A map
  // that kept drawing while nothing moved would slow these frames, and make the vsync its own; before it is made, no
  // code of the map's runs. The garbage of the chart's making is collected first, where the page can ask for it.
  say('Reading the frame rate…');
  window.gc?.();
  const still = await record(1000, NO_DRAWS, () => undefined);
  say('Loading…');
  unbudgeted.heapBefore = heapNow();
  unbudgeted.collected = typeof window.gc === 'function';

  // ——— The load.
  const started = performance.now();
  createPicker(container, { adapter, initialView: 'map' });
  const canvas = container.querySelector('canvas');
  if (!(canvas instanceof HTMLCanvasElement)) throw new Error('the picker shows no canvas: the page has no 2D context');
  const draws = watchDraws(canvas);
  const first = await draws.next();
  result.load = { ms: first.shownAt - started };
  unbudgeted.firstDrawMs = first.drawnAt - started;
  unbudgeted.heapAfter = heapNow();
  result.device = await deviceOf(canvas);
  await idle(500);

  // ——— Where the fingers go: the fit, inside the bands the map reports, the lower tier, the middle of its first section.
  const fit = fitOf(chart, canvas.clientWidth, canvas.clientHeight, bandsOf(container.querySelector('.sp-map')));
  const tier = lowerTier(chart);
  const middle = tier[0];
  if (middle === undefined) throw new Error('the arena has no lower tier');
  const aim = fit.toCanvas(middle);
  const factor = SEATS_PITCH_PX / SEAT_PITCH / fit.scale;

  // The map's work in the frames of a phase, read once the messages of its last frames have come.
  const mapWork: NonNullable<Unbudgeted['mapWork']> = {};
  unbudgeted.mapWork = mapWork;
  const spread = (values: number[]): { medianMs: number; p95Ms: number; worstMs: number } => ({ medianMs: median(values), p95Ms: percentile(values, 95), worstMs: values.length > 0 ? Math.max(...values) : NaN });
  const timed = async (name: string, phase: () => Promise<RecordedPhase>): Promise<RecordedPhase> => {
    const from = draws.count();
    const recorded = await phase();
    const to = draws.count();
    await idle(100);
    const work = draws.work(from, to);
    mapWork[name] = { inCall: spread(work.inCall), toRendered: spread(work.toRendered) };
    return recorded;
  };

  // ——— A pan at the sections level: round a circle a quarter of the canvas across, four times, and back where it began.
  say('Panning at the sections level…');
  const radius = Math.min(canvas.clientWidth, canvas.clientHeight) / 4;
  const round = (t: number): Point => ({ x: radius * (Math.cos((2 * Math.PI * t) / 2500) - 1), y: radius * Math.sin((2 * Math.PI * t) / 2500) });
  result.phases = { still, panSections: await timed('panSections', () => pan(canvas, draws, PHASE_MS, round)) };
  await idle(500);

  // ——— A zoom from the fit to the seats and back, twice, about the middle of the first section of the lower tier.
  say('Zooming…');
  result.phases.zoom = await timed('zoom', () => pinch(canvas, draws, PHASE_MS, aim, inAndOut(factor, PHASE_MS / 2)));
  await idle(500);

  // ——— A pan at the seats level along the lower tier, a section's middle to a section's middle, twelve of them.
  say('Panning at the seats level…');
  await pinch(canvas, draws, 600, aim, zoomIn(factor, 600));
  await idle(800);
  const scale = fit.scale * factor;
  const path = along(tier.slice(0, 13));
  const [x0, y0] = path(0);
  const alongTier = (t: number): Point => {
    const [x, y] = path(t / PHASE_MS);
    return { x: -(x - x0) * scale, y: -(y - y0) * scale };
  };
  result.phases.panSeats = await timed('panSeats', () => pan(canvas, draws, PHASE_MS, alongTier));
  await idle(800);

  // ——— A click of a mouse on a seat of the middle of the section the pan ended at. A finger there would only zoom in to a
  // pitch of 44 px, and a mouse below 20 px to 20 px: first a short zoom in, not recorded, past 20 px, which the fit
  // worked out from the chart lands near and may land a little short of.
  say(`Clicking a seat with a mouse, at a pitch of ${TAP_PITCH_PX} px…`);
  await pinch(canvas, draws, 300, aim, zoomIn(TAP_PITCH_PX / SEATS_PITCH_PX, 300));
  await idle(800);
  const line = container.querySelector('.sp-map-line');
  const pending = formatString(undefined, 'seat.pending');
  // Nothing is drawn pending before the tap, anywhere a tap below may try and look.
  const [step, reach, look] = [4, 16, 12];
  const already = pixelsOf(canvas, aim, reach + look, defaultTheme.seatPending);
  let attempts = 0;
  for (const point of aboutPoint(aim, step, reach)) {
    attempts += 1;
    let lifted = 0;
    let drawn: Promise<{ shownAt: number }> | undefined;
    await tap(
      canvas,
      point,
      () => {
        drawn = draws.next();
        lifted = performance.now();
      },
      'mouse',
    );
    // The store answers a tap at once: the line over the map says the seat and how it is.
    await Promise.resolve();
    if (!(line?.textContent ?? '').endsWith(pending)) {
      await idle(350);
      continue;
    }
    const at = drawn === undefined ? Infinity : (await drawn).shownAt;
    const seen = pixelsOf(canvas, point, look, defaultTheme.seatPending);
    result.tap = { ms: at - lifted, shown: already === 0 && seen > 0 };
    unbudgeted.tapAttempts = attempts;
    break;
  }
  if (result.tap === undefined) {
    result.tap = { shown: false };
    unbudgeted.tapAttempts = attempts;
  }
  return result;
}

// The workload that sets the profile is timed on a page of its own, `site/bench/calibrate/`, which imports nothing of
// the picker's.
window.__benchDone = new Promise<Result>((resolve) => {
  const start = (): void => {
    run().then(
      (result) => {
        window.__benchResult = result;
        show(result);
        resolve(result);
      },
      (error: unknown) => {
        // An exception of the sequence, caught here, is one the page threw, as one it did not catch is: it fails the
        // bench, and its run is never judged (`measuresOf` and `exitCodeOf` of scripts/bench-budget.mjs).
        const message = error instanceof Error ? error.message : String(error);
        const failed: Result = { device: {}, unbudgeted: {}, error: message, pageErrors: [message] };
        window.__benchResult = failed;
        say(`The benchmark failed: ${failed.error ?? ''}`);
        resolve(failed);
      },
    );
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
});
