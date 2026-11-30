// The budget of the benchmark and its arithmetic, in one place for the two
// that use it: the page `site/bench/`, which shows the numbers of its run,
// and `scripts/bench.mjs`, which works them out again from the frames the
// page recorded, takes the median of its runs and decides. Nothing here reads
// a clock, a page or a file. `docs/benchmark.md` says what each measure is.

/**
 * The budget, for Chromium with the processor slowed four times, a viewport
 * of 412 by 915 CSS pixels at a device pixel ratio of 2.625, on the sample
 * arena of 30,000 seats. Milliseconds, each a most.
 */
export const BUDGET = Object.freeze({
  /** From the chart's text in hand to the frame after the first draw of the whole venue: parse, split, model, draw. */
  loadMs: 2000,
  /** A pan of ten seconds at the sections level: the 95th percentile of the time between frames. */
  panSectionsP95Ms: 33.4,
  /** A pan of ten seconds at the seats level: the same. */
  panSeatsP95Ms: 33.4,
  /** A zoom from the fit to the seats and back for ten seconds: the same, */
  zoomP95Ms: 33.4,
  /** and its worst frame. */
  zoomWorstMs: 150,
  /** From a tap on a seat to the frame after the draw that shows it as pending. */
  tapMs: 100,
});

/** How long each phase of frames lasts, at least, in milliseconds. */
export const PHASE_MS = 10_000;

/**
 * The least share of a phase's frames in which the map drew: a phase in
 * which it drew less measured something else than the map, and counts as
 * over the budget.
 */
export const DRAWN_SHARE = 0.9;

/** The phases of frames, by the names the page records them under. */
export const PHASES = Object.freeze(['panSections', 'panSeats', 'zoom']);

/**
 * The `p`th percentile of a list of numbers by the nearest rank: the
 * smallest value that at least `p` percent of the list is at or below. `NaN`
 * for an empty list. The list is left as it was.
 */
export function percentile(values, p) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.ceil((p / 100) * sorted.length);
  return sorted[Math.min(sorted.length, Math.max(1, rank)) - 1];
}

/**
 * The time between each frame and the one before it, from the times of the
 * frames, to the microsecond: a browser's clock tells no finer, and a
 * difference of two large times in doubles is off by less.
 */
export function intervalsOf(frames) {
  const intervals = [];
  for (let index = 1; index < frames.length; index += 1) intervals.push(Math.round((frames[index] - frames[index - 1]) * 1000) / 1000);
  return intervals;
}

/**
 * What a phase measured: its frames, the draws of the map in it, how long it
 * lasted, the 95th percentile of the time between frames and the worst.
 * `problem` says why the phase measured nothing, when it did not: it lasted
 * less than `PHASE_MS`, or the map drew in less than `DRAWN_SHARE` of its
 * frames.
 */
export function phaseOf(name, recorded) {
  const frames = Array.isArray(recorded?.frames) ? recorded.frames : [];
  const draws = typeof recorded?.draws === 'number' ? recorded.draws : 0;
  const intervals = intervalsOf(frames);
  const lasted = frames.length > 1 ? frames[frames.length - 1] - frames[0] : 0;
  const measured = { frames: intervals.length, draws, lastedMs: lasted, p95Ms: percentile(intervals, 95), worstMs: intervals.length > 0 ? Math.max(...intervals) : NaN };
  if (!(lasted >= PHASE_MS)) return { ...measured, problem: `${name} lasted ${Math.round(lasted)} ms, less than ${PHASE_MS}` };
  if (!(draws >= DRAWN_SHARE * intervals.length)) return { ...measured, problem: `${name}: the map drew in ${draws} of ${intervals.length} frames, less than ${DRAWN_SHARE * 100}%` };
  return measured;
}

/**
 * The measures of a run from what its page recorded, one for each rule of
 * `BUDGET`, with the phases in full and the problems that made a measure
 * count as over the budget (`Infinity`): the page's error, a phase that
 * measured nothing, a tap whose frame was not seen to show the seat as
 * pending.
 */
export function measuresOf(raw) {
  const problems = [];
  if (typeof raw?.error === 'string') problems.push(raw.error);
  const phases = {};
  for (const name of PHASES) {
    const measured = phaseOf(name, raw?.phases?.[name]);
    phases[name] = measured;
    if (measured.problem !== undefined) problems.push(measured.problem);
  }
  const valid = (name) => raw?.error === undefined && phases[name].problem === undefined;
  const loadMs = raw?.error === undefined && typeof raw?.load?.ms === 'number' ? raw.load.ms : Infinity;
  if (raw?.error === undefined && loadMs === Infinity) problems.push('the load was not measured');
  let tapMs = Infinity;
  if (raw?.error === undefined) {
    if (raw?.tap?.shown !== true) problems.push('no frame was seen to show the tapped seat as pending');
    else if (typeof raw.tap.ms === 'number') tapMs = raw.tap.ms;
    else problems.push('the tap was not measured');
  }
  return {
    loadMs,
    panSectionsP95Ms: valid('panSections') ? phases.panSections.p95Ms : Infinity,
    panSeatsP95Ms: valid('panSeats') ? phases.panSeats.p95Ms : Infinity,
    zoomP95Ms: valid('zoom') ? phases.zoom.p95Ms : Infinity,
    zoomWorstMs: valid('zoom') ? phases.zoom.worstMs : Infinity,
    tapMs,
    phases,
    problems,
  };
}

/** Whether measures are within the budget, and the rules they are over, in the order of `BUDGET`. */
export function verdictOf(measures) {
  const failures = Object.keys(BUDGET).filter((rule) => !(measures[rule] <= BUDGET[rule]));
  return { pass: failures.length === 0, failures };
}

/** The median of a list of numbers: the middle one, or the mean of the two middle ones. `NaN` for an empty list. */
export function median(values) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/**
 * The runs decided: the measures of each, the median of each rule across
 * them, and the verdict on the medians. A run that measured nothing counts
 * as over the budget in each rule it did not measure.
 */
export function decide(raws) {
  const runs = raws.map((raw) => measuresOf(raw));
  const medians = {};
  for (const rule of Object.keys(BUDGET)) medians[rule] = median(runs.map((measures) => measures[rule]));
  return { runs, median: medians, verdict: verdictOf(medians) };
}
