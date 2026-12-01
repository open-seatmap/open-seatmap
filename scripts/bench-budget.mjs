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
//
// The page records the still second before the picker is made, so that no
// code of the map's runs in it, and the vsync is the display's alone: a map
// that kept drawing while nothing moved, slowly, would otherwise halve it, and
// be judged in frames twice as long as the display's.
//
// That vsync is checked, and a run whose vsync cannot be trusted is refused:
// it is no measurement, and `scripts/bench.mjs` launches another in its place
// (it exits 2 when too few are left, never 0). A vsync read too long would
// make the rules lenient without a word, every interval of one frame and of
// two counted as one; one read too short would fail a map that keeps its
// frames. Only what the map cannot cause refuses a run. So:
//
//   the still second must have at least `STILL_INTERVALS` intervals, and be
//     steady: at least two thirds of its intervals within a tenth of their
//     median. A display's frames come within a fraction of a millisecond of
//     each other (16.5 to 16.8 ms at 60 Hz, 1% either way), so a tenth is
//     ten times that; a second in which more than a third of the frames came
//     elsewhere was a busy second, or one that dropped frames, and its median
//     is no display's period;
//   in a headless browser (every run but one on a device, `cdp: true`), the
//     vsync must be at most `HEADLESS_VSYNC_MS`, 20 ms. A headless browser
//     shows its frames at a fixed 60 Hz, and no display runs under 50 Hz: a
//     longer vsync is a display the profile does not assume.
//
// A headless browser's frames keep that fixed rate through the phases, so a
// phase's frames are judged as they came, against the still second. On a
// device, whose display may change its rate between the still second and the
// phases (a phone's screen slows down while nothing moves, or speeds up),
// two more checks, on each phase, refuse the run:
//
//   no more than a tenth of its intervals shorter than three quarters of the
//     vsync. At the display's true vsync none ever is (the shortest read is
//     0.99 of it): frames that come faster than the still second's came at
//     another rate, which the vsync was read too long for;
//   no fewer than one in twenty of its intervals at one frame. On a device a
//     phase in which the map almost never kept the vsync cannot tell a map
//     that slow from a vsync read too short. Headless it can: such a phase is
//     a map that slow, and fails its rule of a tenth.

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

/** The still second is steady when at least `STEADY_SHARE` of its intervals are within `STEADY_BAND` of their median. */
export const STEADY_SHARE = 2 / 3;
export const STEADY_BAND = 0.1;

/** The longest vsync of a headless browser's run, in milliseconds: a display at 50 Hz. A run with a longer one is refused. */
export const HEADLESS_VSYNC_MS = 20;

/** On a device, a phase is refused when more than `FAST_SHARE` of its intervals are shorter than `FAST_RATIO` of the vsync. */
export const FAST_SHARE = 0.1;
export const FAST_RATIO = 0.75;

/** On a device, a phase is refused when fewer than `ONE_FRAME_SHARE` of its intervals are one frame of the vsync. */
export const ONE_FRAME_SHARE = 0.05;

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
    oneFrame: counted.filter((count) => count === 1).length,
    fast: intervals.filter((interval) => interval < FAST_RATIO * vsync).length,
    medianMs: median(intervals),
    p95Ms: percentile(intervals, 95),
    worstMs: intervals.length > 0 ? Math.max(...intervals) : NaN,
  };
  if (!(lasted >= PHASE_MS)) return { ...measured, problem: `${name} lasted ${Math.round(lasted)} ms, less than ${PHASE_MS}` };
  if (!(draws >= DRAWN_SHARE * intervals.length)) return { ...measured, problem: `${name}: the map drew in ${draws} of ${intervals.length} frames, less than ${DRAWN_SHARE * 100}%` };
  return measured;
}

/** How the still second's intervals spread about their median, `vsync`: how many, the median, the least, the most, and the share within `STEADY_BAND` of it. */
function spreadOf(intervals, vsync) {
  const near = intervals.filter((interval) => Math.abs(interval - vsync) <= STEADY_BAND * vsync).length;
  return { intervals: intervals.length, medianMs: vsync, minMs: intervals.length > 0 ? Math.min(...intervals) : NaN, maxMs: intervals.length > 0 ? Math.max(...intervals) : NaN, steady: near };
}

/**
 * The measures of a run from what its page recorded, one for each rule of
 * `BUDGET`, with the vsync, the still second's spread, the phases in full,
 * the problems that made a measure count as over the budget (`Infinity`):
 * the page's error, a phase that measured nothing, a tap whose frame was not
 * seen to show the seat as pending; `refused`, why the run is no
 * measurement: its profile could not be set, or its vsync cannot be trusted;
 * `threw`, the exceptions its page threw, whether the page's own handler of
 * its sequence caught them or the browser reported them; `unfinished`, why
 * its sequence did not finish, where it did not (the cause its launch gives,
 * `raw.unfinished`, or `failed` for a record with an error that is no
 * exception of the page's); and whether the run is `judged`: neither
 * refused, thrown nor unfinished. A refused run has every rule in frames
 * over. A run whose page threw, or whose sequence did not finish, is a
 * fault the map can cause, never noise: it has no part in the medians, and
 * fails the bench (`exitCodeOf`). A run that finished its sequence and
 * measured nothing in a rule is judged, over in that rule. `raw.cdp` says
 * that the run was on a device, whose display may change its rate (see the
 * header).
 */
export function measuresOf(raw) {
  const problems = [];
  const failed = typeof raw?.error === 'string';
  if (failed) problems.push(raw.error);
  const threw = Array.isArray(raw?.pageErrors) ? [...raw.pageErrors] : [];
  const unfinished = typeof raw?.unfinished === 'string' ? raw.unfinished : failed && threw.length === 0 ? 'failed' : undefined;
  const onDevice = raw?.cdp === true;
  // A run on a profile that could not be set ran nothing: its refusal is all there is to say of it.
  const profileRefused = typeof raw?.profileRefused === 'string';
  const ran = !failed && !profileRefused;
  const stillFrames = Array.isArray(raw?.phases?.still?.frames) ? raw.phases.still.frames : [];
  const still = intervalsOf(stillFrames);
  const enough = still.length >= STILL_INTERVALS;
  const vsyncMs = enough ? vsyncOf(stillFrames) : NaN;
  const timed = vsyncMs > 0;
  const stillSpread = spreadOf(still, vsyncMs);
  const refused = [];
  if (profileRefused) refused.push(raw.profileRefused);
  if (ran) {
    if (!enough) refused.push(`the vsync was not read: the still second has ${still.length} intervals, fewer than ${STILL_INTERVALS}`);
    else if (!timed) refused.push(`the vsync was not read: the still second's frames are ${vsyncMs} ms apart`);
    else if (stillSpread.steady < STEADY_SHARE * stillSpread.intervals) {
      refused.push(`the still second is unsteady: ${stillSpread.steady} of its ${stillSpread.intervals} intervals are within a tenth of their median, ${vsyncMs} ms, where two thirds must be`);
    } else if (!onDevice && vsyncMs > HEADLESS_VSYNC_MS) {
      refused.push(`the vsync is ${vsyncMs} ms, longer than ${HEADLESS_VSYNC_MS} ms: a headless browser shows its frames at 60 Hz and no display runs under 50 Hz, so this display is not the one the profile assumes`);
    }
  }
  const phases = {};
  for (const name of PHASES) {
    const measured = phaseOf(name, raw?.phases?.[name], timed ? vsyncMs : NaN);
    phases[name] = measured;
    if (ran && measured.problem !== undefined) problems.push(measured.problem);
  }
  const valid = (name) => !failed && phases[name].problem === undefined;
  if (ran && onDevice && refused.length === 0) {
    for (const name of PHASES) {
      const { frames, fast, oneFrame } = phases[name];
      if (!valid(name)) continue;
      if (fast > FAST_SHARE * frames) refused.push(`${name}: ${fast} of its ${frames} intervals are shorter than three quarters of the vsync, ${vsyncMs} ms: its frames came faster than the still second's`);
      if (oneFrame < ONE_FRAME_SHARE * frames) refused.push(`${name}: ${oneFrame} of its ${frames} intervals are one frame of the vsync, ${vsyncMs} ms, fewer than one in twenty: the vsync is not seen in its frames`);
    }
  }
  const inFrames = (name, value) => (timed && refused.length === 0 && valid(name) ? value : Infinity);
  const loadMs = !failed && typeof raw?.load?.ms === 'number' ? raw.load.ms : Infinity;
  if (ran && loadMs === Infinity) problems.push('the load was not measured');
  let tapMs = Infinity;
  if (!failed) {
    if (raw?.tap?.shown !== true) {
      if (ran) problems.push('no frame was seen to show the tapped seat as pending');
    } else if (typeof raw.tap.ms === 'number') tapMs = raw.tap.ms;
    else if (ran) problems.push('the tap was not measured');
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
    still: stillSpread,
    phases,
    problems,
    refused,
    threw,
    unfinished,
    judged: refused.length === 0 && threw.length === 0 && unfinished === undefined,
  };
}

/** Whether measures are within the budget, and the rules they are over, in the order of `BUDGET`. */
export function verdictOf(measures) {
  const failures = Object.keys(BUDGET).filter((rule) => !(measures[rule] <= BUDGET[rule]));
  return { pass: failures.length === 0, failures };
}

/**
 * The runs decided: the measures of each; the runs judged, which are those
 * neither refused, thrown nor unfinished (`measuresOf`), and the runs
 * refused with why, each by its number from 1; the median of each rule
 * across the runs judged, and the verdict on the medians. A refused run is
 * no measurement, and a run whose page threw or whose sequence did not
 * finish is a fault, not a measurement: none has a part in the medians. A
 * run judged that measured nothing counts as over the budget in each rule it
 * did not measure.
 */
export function decide(raws) {
  const runs = raws.map((raw) => measuresOf(raw));
  const judged = runs.flatMap((measures, index) => (measures.judged ? [index + 1] : []));
  const medians = {};
  for (const rule of Object.keys(BUDGET)) medians[rule] = median(judged.map((number) => runs[number - 1][rule]));
  const refused = runs.flatMap((measures, index) => (measures.refused.length > 0 ? [{ run: index + 1, reasons: measures.refused }] : []));
  return { runs, judged, median: medians, verdict: verdictOf(medians), refused };
}

/**
 * The exit code of runs, of which `runs` were to be judged (all of them,
 * unless told): 1 when the page threw in any of them, refused or not, caught
 * by its own handler or not, or when the sequence of any of them did not
 * finish, whatever was measured (an exception, a hang or a crash is a fault
 * the map can cause, not noise, which the median is to absorb);
 * else 2 when fewer than `runs` were judged, which is no verdict; else 0 when
 * the median of each rule over the runs judged is within the budget, and 1
 * when one is over.
 */
export function exitCodeOf(raws, { runs = raws.length } = {}) {
  const decided = decide(raws);
  if (decided.runs.some((measures) => measures.threw.length > 0 || measures.unfinished !== undefined)) return 1;
  if (decided.judged.length < runs) return 2;
  return decided.verdict.pass ? 0 : 1;
}
