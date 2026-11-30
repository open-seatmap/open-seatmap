// The budget of the benchmark and its arithmetic, in one place for the two
// that use it: the page `site/bench/`, which shows the numbers of its run,
// and `scripts/bench.mjs`, which works them out again from the frames the
// page recorded, takes the median of its runs and decides. Nothing here reads
// a clock, a page or a file. `docs/benchmark.md` says what each measure is.
//
// The frames of a pan or a zoom are judged in frames, not in milliseconds. A
// browser starts its frames on the display's vsync, and the times it hands
// carry a jitter of a tenth of a millisecond or two either way: two vsyncs at
// 60 Hz read from 33.2 to 33.5 ms. So each interval counts as the whole number
// of frames nearest it, the frame being the run's own vsync: the median
// interval of a second the page recorded with nothing moving. A phase's own
// median would not do: once the map is slow enough, most of its intervals are
// two vsyncs long.

/**
 * The budget, for Chromium with the processor slowed four times, a viewport
 * of 412 by 915 CSS pixels at a device pixel ratio of 2.625, on the sample
 * arena of 30,000 seats. Each a most: in milliseconds (`…Ms`), in frames of
 * the run's vsync (`…Frames`), or as a share of a phase's intervals
 * (`…SlowShare`).
 */
export const BUDGET = Object.freeze({
  /** From the chart's text in hand to the frame after the first draw of the whole venue: parse, split, model, draw. */
  loadMs: 2000,
  /** A pan of ten seconds at the sections level: the 95th percentile of the time between frames, in frames. */
  panSectionsP95Frames: 2,
  /** The same pan: the share of its intervals longer than one frame. */
  panSectionsSlowShare: 0.1,
  /** A pan of ten seconds at the seats level: the same two. */
  panSeatsP95Frames: 2,
  panSeatsSlowShare: 0.1,
  /** A zoom from the fit to the seats and back for ten seconds: the same two, */
  zoomP95Frames: 2,
  zoomSlowShare: 0.1,
  /** and its worst frame, in milliseconds. */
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

/** The fewest intervals of still frames the vsync is read from. */
export const STILL_INTERVALS = 30;

/** The phases of frames that are judged, by the names the page records them under. */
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

/** The median of a list of numbers: the middle one, or the mean of the two middle ones. `NaN` for an empty list. */
export function median(values) {
  if (values.length === 0) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

/** The vsync, in milliseconds: the median interval of frames in which nothing moved. `NaN` for fewer than two frames. */
export function vsyncOf(frames) {
  return median(intervalsOf(frames));
}

/** How many frames of the vsync an interval is: the whole number nearest it, and at least one. */
export function framesIn(interval, vsync) {
  return Math.max(1, Math.round(interval / vsync));
}

/**
 * What a phase measured, at the vsync `vsync`: its intervals, the draws of
 * the map in it, how long it lasted, the 95th percentile of its intervals in
 * frames and the share of them longer than one frame, and, in milliseconds,
 * their median, 95th percentile and worst. `problem` says why the phase
 * measured nothing, when it did not: it lasted less than `PHASE_MS`, or the
 * map drew in less than `DRAWN_SHARE` of its frames.
 */
export function phaseOf(name, recorded, vsync) {
  const frames = Array.isArray(recorded?.frames) ? recorded.frames : [];
  const draws = typeof recorded?.draws === 'number' ? recorded.draws : 0;
  const intervals = intervalsOf(frames);
  const lasted = frames.length > 1 ? frames[frames.length - 1] - frames[0] : 0;
  const counted = intervals.map((interval) => framesIn(interval, vsync));
  const measured = {
    frames: intervals.length,
    draws,
    lastedMs: lasted,
    p95Frames: percentile(counted, 95),
    slowShare: intervals.length > 0 ? counted.filter((count) => count > 1).length / intervals.length : NaN,
    medianMs: median(intervals),
    p95Ms: percentile(intervals, 95),
    worstMs: intervals.length > 0 ? Math.max(...intervals) : NaN,
  };
  if (!(lasted >= PHASE_MS)) return { ...measured, problem: `${name} lasted ${Math.round(lasted)} ms, less than ${PHASE_MS}` };
  if (!(draws >= DRAWN_SHARE * intervals.length)) return { ...measured, problem: `${name}: the map drew in ${draws} of ${intervals.length} frames, less than ${DRAWN_SHARE * 100}%` };
  return measured;
}

/**
 * The measures of a run from what its page recorded, one for each rule of
 * `BUDGET`, with the vsync, the phases in full and the problems that made a
 * measure count as over the budget (`Infinity`): the page's error, still
 * frames too few to read the vsync from (every rule in frames), a phase that
 * measured nothing, a tap whose frame was not seen to show the seat as
 * pending.
 */
export function measuresOf(raw) {
  const problems = [];
  const failed = typeof raw?.error === 'string';
  if (failed) problems.push(raw.error);
  const still = Array.isArray(raw?.phases?.still?.frames) ? raw.phases.still.frames : [];
  const vsyncMs = still.length > STILL_INTERVALS ? vsyncOf(still) : NaN;
  const timed = vsyncMs > 0;
  if (!failed && !timed) problems.push(`the vsync was not measured: fewer than ${STILL_INTERVALS} intervals of still frames`);
  const phases = {};
  for (const name of PHASES) {
    const measured = phaseOf(name, raw?.phases?.[name], timed ? vsyncMs : NaN);
    phases[name] = measured;
    if (!failed && measured.problem !== undefined) problems.push(measured.problem);
  }
  const valid = (name) => !failed && phases[name].problem === undefined;
  const inFrames = (name, value) => (timed && valid(name) ? value : Infinity);
  const loadMs = !failed && typeof raw?.load?.ms === 'number' ? raw.load.ms : Infinity;
  if (!failed && loadMs === Infinity) problems.push('the load was not measured');
  let tapMs = Infinity;
  if (!failed) {
    if (raw?.tap?.shown !== true) problems.push('no frame was seen to show the tapped seat as pending');
    else if (typeof raw.tap.ms === 'number') tapMs = raw.tap.ms;
    else problems.push('the tap was not measured');
  }
  return {
    loadMs,
    panSectionsP95Frames: inFrames('panSections', phases.panSections.p95Frames),
    panSectionsSlowShare: inFrames('panSections', phases.panSections.slowShare),
    panSeatsP95Frames: inFrames('panSeats', phases.panSeats.p95Frames),
    panSeatsSlowShare: inFrames('panSeats', phases.panSeats.slowShare),
    zoomP95Frames: inFrames('zoom', phases.zoom.p95Frames),
    zoomSlowShare: inFrames('zoom', phases.zoom.slowShare),
    zoomWorstMs: valid('zoom') ? phases.zoom.worstMs : Infinity,
    tapMs,
    vsyncMs,
    phases,
    problems,
  };
}

/** Whether measures are within the budget, and the rules they are over, in the order of `BUDGET`. */
export function verdictOf(measures) {
  const failures = Object.keys(BUDGET).filter((rule) => !(measures[rule] <= BUDGET[rule]));
  return { pass: failures.length === 0, failures };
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
