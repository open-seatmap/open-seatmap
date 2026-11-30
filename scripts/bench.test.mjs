// The budget of the benchmark, on lists of frames written here: the 95th
// percentile, the worst frame, the rules that make a run a measurement, and
// the median of the runs, which decides. The page and the browser are not
// run here; `npm run bench` runs them.

import { describe, expect, it } from 'vitest';
import { BUDGET, DRAWN_SHARE, PHASE_MS, PROFILE, decide, exitCodeOf, intervalsOf, measuresOf, median, parseArguments, percentile, verdictOf } from './bench.mjs';

/** The times of frames that follow one another by these intervals, from 0. */
const framesOf = (intervals) => {
  const frames = [0];
  for (const interval of intervals) frames.push((frames[frames.length - 1] ?? 0) + interval);
  return frames;
};

/** `count` intervals of `ms` each. */
const steady = (count, ms) => Array.from({ length: count }, () => ms);

/** A phase of ten seconds and a little more at 60 frames a second, the map drawn in each but the first and the last. */
const phase = (intervals = steady(601, 16.7)) => ({ frames: framesOf(intervals), draws: intervals.length - 1 });

/** A run within the budget everywhere, with what is given changed. */
const run = (changes = {}) => ({
  load: { ms: 1200 },
  phases: { panSections: phase(), panSeats: phase(), zoom: phase(), ...changes.phases },
  tap: { ms: 40, shown: true, ...changes.tap },
  ...(changes.load === undefined ? {} : { load: changes.load }),
  ...(changes.error === undefined ? {} : { error: changes.error }),
});

const failuresOf = (raw) => verdictOf(measuresOf(raw)).failures;

describe('the budget', () => {
  it('is the one docs/benchmark.md states', () => {
    expect(BUDGET).toEqual({ loadMs: 2000, panSectionsP95Ms: 33.4, panSeatsP95Ms: 33.4, zoomP95Ms: 33.4, zoomWorstMs: 150, tapMs: 100 });
    expect(PHASE_MS).toBe(10_000);
    expect(DRAWN_SHARE).toBe(0.9);
  });

  it('the 95th percentile of a literal list of 100 intervals', () => {
    // Ninety frames of one vsync at 60 Hz, five of two, four of three, and one of a fifth of a second, out of order.
    const intervals = [
      16.7, 16.7, 33.3, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7,
      16.7, 16.7, 16.7, 50, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7,
      16.7, 16.7, 16.7, 16.7, 16.7, 33.3, 16.7, 16.7, 16.7, 16.7,
      16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 200, 16.7, 16.7,
      16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 33.3, 16.7, 16.7, 16.7,
      16.7, 16.7, 16.7, 16.7, 50, 16.7, 16.7, 16.7, 16.7, 16.7,
      16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 33.3, 16.7,
      16.7, 16.7, 16.7, 50, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7,
      16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 33.3,
      16.7, 16.7, 50, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7, 16.7,
    ];
    expect(intervals).toHaveLength(100);
    // By the nearest rank: the 95th of the hundred in order, which is the last of the five of 33.3.
    expect(percentile(intervals, 95)).toBe(33.3);
    // One more slow frame in place of a fast one, and the 95th is one of the four of 50.
    expect(percentile(intervals.map((value, index) => (index === 0 ? 50 : value)), 95)).toBe(50);
    expect(percentile([7], 95)).toBe(7);
    expect(percentile([], 95)).toBeNaN();
    // The list is not sorted in place: its slow frames are where they were.
    expect([intervals[2], intervals[13], intervals[37]]).toEqual([33.3, 50, 200]);
  });

  it('the time between frames is the difference of each frame from the one before', () => {
    expect(intervalsOf([100, 116.7, 150, 166.7])).toEqual([16.7, 33.3, 16.7]);
    // Two times 150 ms apart, which doubles subtract to a little less.
    expect(2_166.7 - 2_016.7).not.toBe(150);
    expect(intervalsOf([2_016.7, 2_166.7])).toEqual([150]);
    expect(intervalsOf([5])).toEqual([]);
  });

  it('a run with one 200 ms frame fails the worst-frame budget and passes the percentile', () => {
    const intervals = steady(601, 16.7);
    intervals[300] = 200;
    const measures = measuresOf(run({ phases: { zoom: phase(intervals) } }));
    expect(measures.zoomP95Ms).toBeCloseTo(16.7, 9);
    expect(measures.zoomWorstMs).toBe(200);
    expect(verdictOf(measures).failures).toEqual(['zoomWorstMs']);
    expect(verdictOf(measures).pass).toBe(false);
  });

  it('a run within the budget everywhere passes', () => {
    expect(verdictOf(measuresOf(run()))).toEqual({ pass: true, failures: [] });
  });

  it('a load of 2,000 ms passes and one of 2,001 fails', () => {
    expect(failuresOf(run({ load: { ms: 2000 } }))).toEqual([]);
    expect(failuresOf(run({ load: { ms: 2001 } }))).toEqual(['loadMs']);
  });

  it('a pan at the sections level whose 95th percentile is two frames at 60 Hz passes, and three fails', () => {
    // Six frames in a hundred at 33.3 ms: the 95th percentile is 33.3.
    const two = steady(601, 16.7).map((value, index) => (index % 100 < 6 ? 33.3 : value));
    const three = steady(601, 16.7).map((value, index) => (index % 100 < 6 ? 50 : value));
    expect(failuresOf(run({ phases: { panSections: phase(two) } }))).toEqual([]);
    expect(failuresOf(run({ phases: { panSections: phase(three) } }))).toEqual(['panSectionsP95Ms']);
  });

  it('a pan at the seats level is held to the same percentile', () => {
    const three = steady(601, 16.7).map((value, index) => (index % 100 < 6 ? 50 : value));
    expect(failuresOf(run({ phases: { panSeats: phase(three) } }))).toEqual(['panSeatsP95Ms']);
  });

  it('a zoom is held to the same percentile, and its worst frame to 150 ms', () => {
    const three = steady(601, 16.7).map((value, index) => (index % 100 < 6 ? 50 : value));
    expect(failuresOf(run({ phases: { zoom: phase(three) } }))).toEqual(['zoomP95Ms']);
    const worst = steady(601, 16.7);
    worst[10] = 150;
    expect(failuresOf(run({ phases: { zoom: phase(worst) } }))).toEqual([]);
    worst[10] = 150.1;
    expect(failuresOf(run({ phases: { zoom: phase(worst) } }))).toEqual(['zoomWorstMs']);
  });

  it('a tap that shows the seat as pending 100 ms later passes, and 101 fails', () => {
    expect(failuresOf(run({ tap: { ms: 100 } }))).toEqual([]);
    expect(failuresOf(run({ tap: { ms: 101 } }))).toEqual(['tapMs']);
  });
});

describe('what makes a run a measurement', () => {
  it('a phase in which the map drew in fewer than nine frames of ten measured nothing, and fails', () => {
    // 601 frames: nine tenths of them is 540.9, so 541 draws are enough and 540 are not.
    const intervals = steady(601, 16.7);
    const drawn = { frames: framesOf(intervals), draws: 541 };
    const idle = { frames: framesOf(intervals), draws: 540 };
    expect(failuresOf(run({ phases: { panSeats: drawn } }))).toEqual([]);
    const measures = measuresOf(run({ phases: { panSeats: idle } }));
    expect(measures.panSeatsP95Ms).toBe(Infinity);
    expect(measures.problems).toEqual([expect.stringContaining('panSeats')]);
    expect(verdictOf(measures).failures).toEqual(['panSeatsP95Ms']);
  });

  it('a phase shorter than ten seconds measured nothing, and fails', () => {
    const short = phase(steady(500, 16.7));
    const measures = measuresOf(run({ phases: { panSections: short } }));
    expect(measures.panSectionsP95Ms).toBe(Infinity);
    expect(verdictOf(measures).failures).toEqual(['panSectionsP95Ms']);
    // A zoom too short fails both of its rules.
    expect(failuresOf(run({ phases: { zoom: short } }))).toEqual(['zoomP95Ms', 'zoomWorstMs']);
  });

  it('a tap whose frame was not seen to show the seat as pending measured nothing, and fails', () => {
    const measures = measuresOf(run({ tap: { ms: 30, shown: false } }));
    expect(measures.tapMs).toBe(Infinity);
    expect(verdictOf(measures).failures).toEqual(['tapMs']);
  });

  it('a page that failed fails every rule, and says why', () => {
    const measures = measuresOf({ error: 'the map view has no canvas' });
    expect(measures.problems).toContain('the map view has no canvas');
    expect(verdictOf(measures).failures).toEqual(Object.keys(BUDGET));
  });
});

describe('the runs', () => {
  it('the median of an odd number of runs is the middle one, of an even number the mean of the two middle ones', () => {
    expect(median([3, 1, 2])).toBe(2);
    expect(median([4, 1, 3, 2])).toBe(2.5);
    expect(median([Infinity, 1, 2])).toBe(2);
    expect(median([5])).toBe(5);
  });

  it('the median of three runs decides', () => {
    const slow = run({ load: { ms: 2600 } });
    const fast = run({ load: { ms: 1500 } });
    const fine = run({ load: { ms: 1900 } });
    // One run over the budget of three: the median is within it.
    const once = decide([slow, fast, fine]);
    expect(once.median.loadMs).toBe(1900);
    expect(once.verdict).toEqual({ pass: true, failures: [] });
    expect(exitCodeOf([slow, fast, fine])).toBe(0);
    // Two of three: the median is over it.
    const twice = decide([slow, fast, run({ load: { ms: 2100 } })]);
    expect(twice.median.loadMs).toBe(2100);
    expect(twice.verdict).toEqual({ pass: false, failures: ['loadMs'] });
    expect(exitCodeOf([slow, fast, run({ load: { ms: 2100 } })])).toBe(1);
  });

  it('each rule takes its own median: two runs each over in one rule are within the budget', () => {
    const slowLoad = run({ load: { ms: 2600 } });
    const slowTap = run({ tap: { ms: 140 } });
    expect(decide([slowLoad, slowTap, run()]).verdict.pass).toBe(true);
  });

  it('a run that measured nothing counts as over the budget in the median', () => {
    const broken = { error: 'the page did not answer' };
    expect(exitCodeOf([broken, run(), run()])).toBe(0);
    expect(exitCodeOf([broken, broken, run()])).toBe(1);
    expect(exitCodeOf([])).toBe(1);
  });
});

describe('the command line', () => {
  it('runs the scripted profile: a viewport of 412 by 915 at a device pixel ratio of 2.625', () => {
    expect(PROFILE).toEqual({ viewport: { width: 412, height: 915 }, deviceScaleFactor: 2.625 });
  });

  it('slows the processor four times, three runs, and a browser handed to it by --cdp not at all unless told', () => {
    const cdp = 'http://127.0.0.1:9222';
    expect(parseArguments([])).toEqual({ throttle: 4, runs: 3, cdp: undefined });
    expect(parseArguments(['--cdp', cdp])).toEqual({ throttle: 1, runs: 3, cdp });
    expect(parseArguments(['--cdp', cdp, '--throttle', '2', '--runs', '1'])).toEqual({ throttle: 2, runs: 1, cdp });
  });

  it('refuses what it does not know', () => {
    expect(() => parseArguments(['--runs', '0'])).toThrow(/--runs is a whole number/);
    expect(() => parseArguments(['--runs', '2.5'])).toThrow(/--runs is a whole number/);
    expect(() => parseArguments(['--throttle', '0.5'])).toThrow(/--throttle is a number from 1 up/);
    expect(() => parseArguments(['--fast'])).toThrow(/unknown option --fast/);
    expect(() => parseArguments(['--runs'])).toThrow(/--runs needs a value/);
  });
});
