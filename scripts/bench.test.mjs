// The budget of the benchmark, on lists of frames: some written here, even,
// and some a browser recorded (`bench-frames.json`), with the jitter of real
// timestamps. The 95th percentile, intervals counted in frames of the run's
// own vsync, the share of intervals longer than one frame, the worst frame,
// the rules that make a run a measurement, and the median of the runs, which
// decides. The page and the browser are not run here; `npm run bench` runs
// them.

import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { aboutPoint, bandsOf, fitOf, lowerTier } from '../site/bench/driver.ts';
import { generateArena } from '../src/samples/arena.ts';
import { BUDGET, CORRECTIONS, CORRECTION_STEP, DRAWN_SHARE, EXTRA_LAUNCHES, FAST_SHARE, HEADLESS_VSYNC_MS, ONE_FRAME_SHARE, PHASE_MS, PROFILE, PROFILE_TOLERANCE, RECALIBRATIONS, REFERENCE, STEADY_BAND, STEADY_SHARE, STILL_INTERVALS, UNFINISHED, WORKLOAD_TIMEOUT_MS, CALIBRATE_PATH, calibrate, calibrateLaunch, correctedRate, decide, exitCodeOf, framesIn, graphicsFrom, intervalsOf, main, measuresOf, median, parseArguments, percentile, rateFor, verdictOf, vsyncOf, withPageErrors } from './bench.mjs';

/** Frames a browser recorded: see its `about`. */
const recorded = JSON.parse(readFileSync(new URL('./bench-frames.json', import.meta.url), 'utf8'));

/** The times of frames that follow one another by these intervals, from 0. */
const framesOf = (intervals) => {
  const frames = [0];
  for (const interval of intervals) frames.push((frames[frames.length - 1] ?? 0) + interval);
  return frames;
};

/** `count` intervals of `ms` each. */
const steady = (count, ms) => Array.from({ length: count }, () => ms);

/** 601 intervals of one frame at 60 Hz, the first `count` of which are `ms` long instead. */
const withSlow = (count, ms) => steady(601, 16.7).map((value, index) => (index < count ? ms : value));

/** A phase of ten seconds and a little more at 60 frames a second, the map drawn in each but the first and the last. */
const phase = (intervals = steady(601, 16.7)) => ({ frames: framesOf(intervals), draws: intervals.length - 1 });

/** A second in which nothing moved: the frames the vsync is read from. */
const still = (intervals = steady(61, 16.7)) => ({ frames: framesOf(intervals), draws: 0 });

/** A run within the budget everywhere, with what is given changed; `cdp: true` for one on a device. */
const run = (changes = {}) => ({
  load: { ms: 1200 },
  phases: { still: still(), panSections: phase(), panSeats: phase(), zoom: phase(), ...changes.phases },
  tap: { ms: 40, shown: true, ...changes.tap },
  ...(changes.load === undefined ? {} : { load: changes.load }),
  ...(changes.error === undefined ? {} : { error: changes.error }),
  ...(changes.cdp === undefined ? {} : { cdp: changes.cdp }),
});

/** A still second that is not steady: 40 of its 61 intervals near their median, where 41 must be. */
const unsteady = () => still([...steady(40, 16.7), ...steady(21, 25)]);

const failuresOf = (raw) => verdictOf(measuresOf(raw)).failures;

describe('the budget', () => {
  it('is the one docs/benchmark.md states', () => {
    expect(BUDGET).toEqual({
      loadMs: 2000,
      panSectionsP95Frames: 2,
      panSectionsSlowShare: 0.1,
      panSeatsP95Frames: 2,
      panSeatsSlowShare: 0.1,
      zoomP95Frames: 2,
      zoomSlowShare: 0.1,
      zoomWorstMs: 150,
      tapMs: 100,
    });
    expect(PHASE_MS).toBe(10_000);
    expect(DRAWN_SHARE).toBe(0.9);
    expect(STILL_INTERVALS).toBe(30);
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

  it('the nearest rank rounds up where 95% of the list is no whole number', () => {
    // 111 values: 95% of them is 105.45, so the 95th percentile is the 106th in order, not the 105th.
    const values = Array.from({ length: 111 }, (_, index) => (index * 10) % 111);
    expect(percentile(values, 95)).toBe(105);
    expect(new Set(values).size).toBe(111);
    expect(values.indexOf(105)).not.toBe(105);
  });

  it('the time between frames is the difference of each frame from the one before', () => {
    expect(intervalsOf([100, 116.7, 150, 166.7])).toEqual([16.7, 33.3, 16.7]);
    // Two times 150 ms apart, which doubles subtract to a little less.
    expect(2_166.7 - 2_016.7).not.toBe(150);
    expect(intervalsOf([2_016.7, 2_166.7])).toEqual([150]);
    expect(intervalsOf([5])).toEqual([]);
  });

  it('the vsync is the median interval of the frames in which nothing moved, and an interval counts as the whole number of frames nearest it', () => {
    expect(vsyncOf(framesOf([16.6, 16.7, 16.8, 16.7, 33.3]))).toBe(16.7);
    expect(vsyncOf(framesOf([8.3, 8.4, 8.3]))).toBe(8.3);
    expect(vsyncOf([])).toBeNaN();
    const vsync = 16.7;
    expect([8, 16.5, 25, 25.1, 33.2, 33.5, 41.7, 41.8, 50.1].map((interval) => framesIn(interval, vsync))).toEqual([1, 1, 1, 2, 2, 2, 2, 3, 3]);
  });

  it('a run with one 200 ms frame fails the worst-frame budget and passes the percentile', () => {
    const intervals = steady(601, 16.7);
    intervals[300] = 200;
    const measures = measuresOf(run({ phases: { zoom: phase(intervals) } }));
    expect(measures.zoomP95Frames).toBe(1);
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

  it('a pan at the sections level: 30 intervals of three frames in 601 pass its 95th percentile, and 31 fail', () => {
    // The nearest rank of 95% of 601 intervals is the 571st: 31 slow ones reach it, 30 do not. Neither is over a tenth.
    expect(failuresOf(run({ phases: { panSections: phase(withSlow(30, 50)) } }))).toEqual([]);
    expect(failuresOf(run({ phases: { panSections: phase(withSlow(31, 50)) } }))).toEqual(['panSectionsP95Frames']);
  });

  it('a pan at the seats level is held to the same 95th percentile', () => {
    expect(failuresOf(run({ phases: { panSeats: phase(withSlow(30, 50)) } }))).toEqual([]);
    expect(failuresOf(run({ phases: { panSeats: phase(withSlow(31, 50)) } }))).toEqual(['panSeatsP95Frames']);
  });

  it('a zoom is held to the same 95th percentile, and its worst frame to 150 ms', () => {
    expect(failuresOf(run({ phases: { zoom: phase(withSlow(30, 50)) } }))).toEqual([]);
    expect(failuresOf(run({ phases: { zoom: phase(withSlow(31, 50)) } }))).toEqual(['zoomP95Frames']);
    const worst = steady(601, 16.7);
    worst[10] = 150;
    expect(failuresOf(run({ phases: { zoom: phase(worst) } }))).toEqual([]);
    worst[10] = 150.1;
    expect(failuresOf(run({ phases: { zoom: phase(worst) } }))).toEqual(['zoomWorstMs']);
  });

  it('a pan at the sections level: 60 intervals longer than one frame in 601 pass, and 61 fail', () => {
    // A tenth of 601 is 60.1. Two frames each: the 95th percentile stays within its rule.
    expect(failuresOf(run({ phases: { panSections: phase(withSlow(60, 33.3)) } }))).toEqual([]);
    expect(failuresOf(run({ phases: { panSections: phase(withSlow(61, 33.3)) } }))).toEqual(['panSectionsSlowShare']);
  });

  it('a pan at the seats level is held to the same share', () => {
    expect(failuresOf(run({ phases: { panSeats: phase(withSlow(60, 33.3)) } }))).toEqual([]);
    expect(failuresOf(run({ phases: { panSeats: phase(withSlow(61, 33.3)) } }))).toEqual(['panSeatsSlowShare']);
  });

  it('a zoom is held to the same share', () => {
    expect(failuresOf(run({ phases: { zoom: phase(withSlow(60, 33.3)) } }))).toEqual([]);
    expect(failuresOf(run({ phases: { zoom: phase(withSlow(61, 33.3)) } }))).toEqual(['zoomSlowShare']);
  });

  it('one slow frame in a pan passes: a pan has no rule for its worst frame', () => {
    const once = steady(601, 16.7);
    once[200] = 200;
    expect(failuresOf(run({ phases: { panSections: phase(once), panSeats: phase(once) } }))).toEqual([]);
  });

  it('a tap that shows the seat as pending 100 ms later passes, and 101 fails', () => {
    expect(failuresOf(run({ tap: { ms: 100 } }))).toEqual([]);
    expect(failuresOf(run({ tap: { ms: 101 } }))).toEqual(['tapMs']);
  });
});

describe('frames a browser recorded', () => {
  const real = (still, name, frames) => run({ phases: { still: { frames: still, draws: 0 }, [name]: { frames, draws: frames.length - 2 } } });

  it('the map as it is: one frame at the 95th percentile and none longer, at the jitter of real timestamps', () => {
    const { map } = recorded;
    const measures = measuresOf(real(map.still, 'panSeats', map.panSeats));
    expect(measures.vsyncMs).toBe(16.7);
    // Real intervals of one vsync read from 16.5 to 16.8 ms.
    expect(Math.min(...intervalsOf(map.panSeats))).toBeLessThan(16.7);
    expect(Math.max(...intervalsOf(map.panSeats))).toBeGreaterThan(16.7);
    expect(measures.panSeatsP95Frames).toBe(1);
    expect(measures.panSeatsSlowShare).toBe(0);
    expect(verdictOf(measures).failures).toEqual([]);
  });

  it('a map drawn 20 ms slower: two frames at the 95th percentile, which pass, read from 33.2 to 33.5 ms; and too many intervals longer than one frame, which fail', () => {
    const { slowMap } = recorded;
    const intervals = intervalsOf(slowMap.panSections);
    const two = intervals.filter((interval) => interval > 25);
    expect(Math.min(...two)).toBe(33.2);
    expect(Math.max(...two)).toBe(33.5);
    const measures = measuresOf(real(slowMap.still, 'panSections', slowMap.panSections));
    expect(measures.vsyncMs).toBe(16.7);
    expect(measures.panSectionsP95Frames).toBe(2);
    // Their 95th percentile in milliseconds is right at the edge of two frames, where jitter decided a rule of 33.4 ms.
    expect(measures.phases.panSections.p95Ms).toBe(33.4);
    expect(measures.panSectionsSlowShare).toBeCloseTo(231 / 371, 9);
    expect(verdictOf(measures).failures).toEqual(['panSectionsSlowShare']);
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
    expect(measures.panSeatsP95Frames).toBe(Infinity);
    expect(measures.problems).toEqual([expect.stringContaining('panSeats')]);
    expect(verdictOf(measures).failures).toEqual(['panSeatsP95Frames', 'panSeatsSlowShare']);
  });

  it('a phase with no count of draws measured nothing', () => {
    expect(failuresOf(run({ phases: { panSeats: { frames: framesOf(steady(601, 16.7)) } } }))).toEqual(['panSeatsP95Frames', 'panSeatsSlowShare']);
  });

  it('a phase of exactly ten seconds is measured, and one a millisecond shorter is not', () => {
    const exactly = steady(625, 16);
    expect(framesOf(exactly).at(-1)).toBe(10_000);
    expect(failuresOf(run({ phases: { panSections: phase(exactly) } }))).toEqual([]);
    const short = [...steady(624, 16), 15];
    expect(failuresOf(run({ phases: { panSections: phase(short) } }))).toEqual(['panSectionsP95Frames', 'panSectionsSlowShare']);
  });

  it('a phase shorter than ten seconds measured nothing, and fails', () => {
    const short = phase(steady(500, 16.7));
    const measures = measuresOf(run({ phases: { panSections: short } }));
    expect(measures.panSectionsP95Frames).toBe(Infinity);
    expect(verdictOf(measures).failures).toEqual(['panSectionsP95Frames', 'panSectionsSlowShare']);
    // A zoom too short fails each of its rules.
    expect(failuresOf(run({ phases: { zoom: short } }))).toEqual(['zoomP95Frames', 'zoomSlowShare', 'zoomWorstMs']);
  });

  it('the worst frame is found wherever it is, the first interval of the phase included', () => {
    const first = steady(601, 16.7);
    first[0] = 200;
    expect(measuresOf(run({ phases: { zoom: phase(first) } })).zoomWorstMs).toBe(200);
  });

  it('a run without a second of still frames is refused: its vsync was not read, and it measured no frame rule', () => {
    const none = measuresOf(run({ phases: { still: undefined } }));
    expect(none.refused).toEqual([expect.stringMatching(/^the vsync was not read: the still second has 0 intervals, fewer than 30/)]);
    expect(none.problems).toEqual([]);
    expect(verdictOf(none).failures).toEqual(['panSectionsP95Frames', 'panSectionsSlowShare', 'panSeatsP95Frames', 'panSeatsSlowShare', 'zoomP95Frames', 'zoomSlowShare']);
    // Thirty intervals are enough to read it, and 29 are not.
    expect(measuresOf(run({ phases: { still: still(steady(30, 16.7)) } })).refused).toEqual([]);
    expect(failuresOf(run({ phases: { still: still(steady(30, 16.7)) } }))).toEqual([]);
    expect(measuresOf(run({ phases: { still: still(steady(29, 16.7)) } })).refused).toEqual([expect.stringMatching(/29 intervals, fewer than 30/)]);
    expect(failuresOf(run({ phases: { still: still(steady(29, 16.7)) } }))).toHaveLength(6);
  });

  it('a tap whose frame was not seen to show the seat as pending measured nothing, and fails', () => {
    const measures = measuresOf(run({ tap: { ms: 30, shown: false } }));
    expect(measures.tapMs).toBe(Infinity);
    expect(verdictOf(measures).failures).toEqual(['tapMs']);
  });

  it('a tap with no word of being seen, or seen with no time, measured nothing', () => {
    expect(failuresOf({ ...run(), tap: { ms: 30 } })).toEqual(['tapMs']);
    expect(failuresOf({ ...run(), tap: { shown: true } })).toEqual(['tapMs']);
  });

  it('a run with no load measured counts its load as over', () => {
    const { load, ...rest } = run();
    expect(load.ms).toBe(1200);
    expect(failuresOf(rest)).toEqual(['loadMs']);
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

  it('the share of intervals longer than one frame is judged on the median of the runs', () => {
    const over = run({ phases: { zoom: phase(withSlow(90, 33.3)) } });
    expect(decide([over, run(), run()]).verdict.pass).toBe(true);
    expect(decide([over, over, run()]).verdict.failures).toEqual(['zoomSlowShare']);
  });

  it('each rule takes its own median: two runs each over in one rule are within the budget', () => {
    const slowLoad = run({ load: { ms: 2600 } });
    const slowTap = run({ tap: { ms: 140 } });
    expect(decide([slowLoad, slowTap, run()]).verdict.pass).toBe(true);
  });

  it('a run that finished its sequence and measured nothing in a rule counts as over in that rule, in the median', () => {
    // The tap's frame was never seen to show the seat: its rule is over, and the run is judged.
    const unseen = run({ tap: { shown: false } });
    expect(measuresOf(unseen)).toMatchObject({ tapMs: Infinity, judged: true });
    expect(exitCodeOf([unseen, run(), run()])).toBe(0);
    expect(decide([unseen, unseen, run()]).verdict.failures).toEqual(['tapMs']);
    expect(exitCodeOf([unseen, unseen, run()])).toBe(1);
    expect(exitCodeOf([])).toBe(1);
  });

  it('a launch whose sequence did not finish is never judged, and the bench exits 1 whatever the others measured', () => {
    for (const unfinished of ['timeout', 'crashed', 'closed']) {
      const cut = { error: 'the page did not finish', unfinished };
      expect(measuresOf(cut)).toMatchObject({ unfinished, judged: false, refused: [], threw: [] });
      // Three runs judged beside it, each within the budget: the median passes, and still the bench fails.
      expect(decide([run(), cut, run(), run()])).toMatchObject({ judged: [1, 3, 4], verdict: { pass: true } });
      expect(exitCodeOf([run(), cut, run(), run()], { runs: 3 })).toBe(1);
      // Ahead of too few runs judged, as an exception is.
      expect(exitCodeOf([cut, run()], { runs: 3 })).toBe(1);
    }
    // A record with an error and no other word of why did not finish either.
    expect(measuresOf({ error: 'the page did not answer' })).toMatchObject({ unfinished: 'failed', judged: false });
    expect(exitCodeOf([{ error: 'the page did not answer' }, run(), run()], { runs: 2 })).toBe(1);
    // A run that finished has no such word, and a refused one neither.
    expect(measuresOf(run()).unfinished).toBeUndefined();
    expect(measuresOf({ profileRefused: 'slower than the profile' }).unfinished).toBeUndefined();
  });

  it('an exception the page caught in its own sequence is one the page threw: its run is never judged, and the bench exits 1 whatever the others measured', () => {
    // As the page hands a run whose sequence threw, which its own handler caught (site/bench/main.ts).
    const caught = { device: {}, unbudgeted: {}, error: 'the picker threw', pageErrors: ['the picker threw'] };
    expect(measuresOf(caught)).toMatchObject({ threw: ['the picker threw'], judged: false, refused: [] });
    expect(measuresOf(run())).toMatchObject({ threw: [], judged: true });
    // One of three threw: the other two pass, and are the runs judged; it is not one of them, nor in their median.
    const decided = decide([run(), caught, run()]);
    expect(decided.judged).toEqual([1, 3]);
    expect(decided.refused).toEqual([]);
    expect(decided.verdict.pass).toBe(true);
    expect(exitCodeOf([run(), caught, run()], { runs: 2 })).toBe(1);
    expect(exitCodeOf([run(), caught, run(), run()], { runs: 3 })).toBe(1);
    // One the browser reported, which the page did not catch, is the same.
    const uncaught = withPageErrors(run(), ['TypeError: a is undefined']);
    expect(measuresOf(uncaught)).toMatchObject({ threw: ['TypeError: a is undefined'], judged: false });
    expect(decide([run(), uncaught, run()]).judged).toEqual([1, 3]);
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

describe('the record of a run', () => {
  it('says what the browser draws with, from what it answers of SystemInfo', () => {
    // Part of what Chromium as Playwright starts it answered on the machine of docs/benchmark.md.
    const info = {
      gpu: {
        featureStatus: { '2d_canvas': 'unavailable_software', gpu_compositing: 'disabled_software', rasterization: 'disabled_software', webgl: 'unavailable_software', multiple_raster_threads: 'enabled_on' },
        auxAttributes: { glRenderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver-5.0.0)' },
        devices: [],
      },
    };
    expect(graphicsFrom(info)).toEqual({
      canvas2d: 'unavailable_software',
      rasterization: 'disabled_software',
      compositing: 'disabled_software',
      renderer: 'ANGLE (Google, Vulkan 1.3.0 (SwiftShader Device (LLVM 10.0.0) (0x0000C0DE)), SwiftShader driver-5.0.0)',
    });
    // A browser on a graphics processor, where the canvas and the rest each say their own.
    const onGpu = { gpu: { featureStatus: { '2d_canvas': 'enabled', gpu_compositing: 'enabled_on', rasterization: 'enabled_force', webgl: 'unavailable_off' }, auxAttributes: { glRenderer: 'a renderer' } } };
    expect(graphicsFrom(onGpu)).toEqual({ canvas2d: 'enabled', rasterization: 'enabled_force', compositing: 'enabled_on', renderer: 'a renderer' });
    expect(graphicsFrom({})).toEqual({ canvas2d: null, rasterization: null, compositing: null, renderer: null });
  });
});

describe('the vsync is checked', () => {
  const real = (stillFrames, name, frames, cdp) => run({ phases: { still: { frames: stillFrames, draws: 0 }, [name]: { frames, draws: frames.length - 2 } }, cdp });
  /** Recorded frames at twice their rate: each interval halved. */
  const doubled = (frames) => framesOf(intervalsOf(frames).map((interval) => interval / 2));
  /** Recorded frames with a frame put halfway between each two. */
  const between = (frames) => frames.flatMap((time, index) => (index === 0 ? [time] : [(frames[index - 1] + time) / 2, time]));

  it('is refused where the still second is unsteady: fewer than two thirds of its intervals within a tenth of their median', () => {
    expect([STEADY_SHARE, STEADY_BAND]).toEqual([2 / 3, 0.1]);
    // 61 intervals: two thirds of them is 40.67, so 41 near the median are steady and 40 are not.
    const steadyEnough = still([...steady(41, 16.7), ...steady(20, 25)]);
    const unsteady = still([...steady(40, 16.7), ...steady(21, 25)]);
    expect(measuresOf(run({ phases: { still: steadyEnough } })).refused).toEqual([]);
    const refused = measuresOf(run({ phases: { still: unsteady } }));
    expect(refused.refused).toEqual([expect.stringMatching(/still second is unsteady: 40 of its 61 intervals/)]);
    expect(verdictOf(refused).failures).toEqual(['panSectionsP95Frames', 'panSectionsSlowShare', 'panSeatsP95Frames', 'panSeatsSlowShare', 'zoomP95Frames', 'zoomSlowShare']);
    // Half its frames dropped at random: the intervals are one and two frames, and no third of them is near the median.
    const dropping = still(steady(61, 16.7).map((value, index) => (index % 2 === 0 ? 33.4 : value)));
    expect(measuresOf(run({ phases: { still: dropping } })).refused).toHaveLength(1);
  });

  it('the vsync is the median of the still second, not a higher percentile of it', () => {
    // Steady: every interval within a tenth of 16.7. Their 75th percentile is 18.
    const measures = measuresOf(run({ phases: { still: still([...steady(41, 16.7), ...steady(20, 18)]) } }));
    expect(measures.refused).toEqual([]);
    expect(measures.vsyncMs).toBe(16.7);
  });

  it('a headless vsync over 20 ms is refused: no headless browser shows its frames at under 50 Hz', () => {
    expect(HEADLESS_VSYNC_MS).toBe(20);
    // A steady still second of 20 ms is a display at 50 Hz, and the frames of the phases are judged at it.
    expect(measuresOf(run({ phases: { still: still(steady(61, 20)) } })).refused).toEqual([]);
    const over = measuresOf(run({ phases: { still: still(steady(61, 20.1)) } }));
    expect(over.refused).toEqual([expect.stringMatching(/^the vsync is 20\.1 ms, longer than 20 ms/)]);
    expect(verdictOf(over).failures).toEqual(['panSectionsP95Frames', 'panSectionsSlowShare', 'panSeatsP95Frames', 'panSeatsSlowShare', 'zoomP95Frames', 'zoomSlowShare']);
    // A device's display may run that slowly: there, a vsync of 25 ms is read and judged by.
    const at40 = phase(steady(401, 25));
    const device = measuresOf(run({ cdp: true, phases: { still: still(steady(61, 25)), panSections: at40, panSeats: at40, zoom: at40 } }));
    expect(device.refused).toEqual([]);
    expect(verdictOf(device).pass).toBe(true);
  });

  it('a vsync read twice too long is refused: the recorded still second with every other frame dropped', () => {
    const { map, slowMap } = recorded;
    const halved = map.still.filter((_, index) => index % 2 === 0);
    expect(vsyncOf(halved)).toBeCloseTo(33.4, 0);
    // The slow map's pan, judged at that vsync, would pass every rule: its intervals of one frame are counted as none.
    const slow = measuresOf(real(halved, 'panSections', slowMap.panSections));
    expect(slow.refused).toEqual([expect.stringMatching(/^the vsync is 33\.\d ms, longer than 20 ms/)]);
    expect(verdictOf(slow).pass).toBe(false);
    // On a device, whose display may run slower while nothing moves, it is the phases' frames that give it away.
    const onDevice = measuresOf(real(halved, 'panSections', slowMap.panSections, true));
    expect(onDevice.refused).toEqual(expect.arrayContaining([expect.stringMatching(/^panSections: \d+ of its 371 intervals are shorter than three quarters of the vsync/)]));
    expect(verdictOf(onDevice).pass).toBe(false);
    expect(measuresOf(real(halved, 'panSeats', map.panSeats, true)).refused).toEqual(expect.arrayContaining([expect.stringMatching(/^panSeats: 601 of its 601 intervals are shorter/)]));
  });

  it('a vsync read twice too short: on a device it is refused; headless, where the display cannot change its rate, the phase is judged by it and fails', () => {
    const { map } = recorded;
    const halfway = between(map.still);
    expect(vsyncOf(halfway)).toBeCloseTo(8.35, 1);
    const onDevice = measuresOf(real(halfway, 'panSeats', map.panSeats, true));
    expect(onDevice.refused).toEqual(expect.arrayContaining([expect.stringMatching(/^panSeats: 0 of its 601 intervals are one frame/)]));
    expect(exitCodeOf([real(halfway, 'panSeats', map.panSeats, true), run({ cdp: true }), run({ cdp: true })])).toBe(2);
    // Headless, each frame of every phase counts as two: the safe side, a failure and not a pass.
    const headless = measuresOf(real(halfway, 'panSeats', map.panSeats));
    expect(headless.refused).toEqual([]);
    expect(headless.panSeatsSlowShare).toBe(1);
    expect(verdictOf(headless).failures).toEqual(['panSectionsSlowShare', 'panSeatsSlowShare', 'zoomSlowShare']);
  });

  it('120 Hz is read right: the recorded frames at twice their rate are counted in frames of 8.35 ms, and pass', () => {
    const { map } = recorded;
    // Twice as many intervals of half the length, so that the pan still lasts ten seconds.
    const fast = doubled([...map.panSeats, ...map.panSeats.slice(1).map((time) => time - map.panSeats[0] + map.panSeats.at(-1))]);
    const at120 = { frames: fast, draws: fast.length - 2 };
    for (const cdp of [undefined, true]) {
      const measures = measuresOf(run({ cdp, phases: { still: { frames: doubled(map.still), draws: 0 }, panSections: at120, panSeats: at120, zoom: at120 } }));
      expect(measures.vsyncMs).toBeCloseTo(8.35, 2);
      expect(measures.refused).toEqual([]);
      expect(measures.panSeatsP95Frames).toBe(1);
      expect(measures.panSeatsSlowShare).toBe(0);
      expect(verdictOf(measures).pass).toBe(true);
    }
  });

  it('on a device, a phase with more than a tenth of its intervals shorter than three quarters of the vsync is refused', () => {
    expect(FAST_SHARE).toBe(0.1);
    // Three quarters of 16.7 is 12.525. A tenth of 620 is 62; 620 intervals last ten seconds with 63 short ones.
    const fast = (count, ms) => phase(steady(620, 16.7).map((value, index) => (index < count ? ms : value)));
    expect(measuresOf(run({ cdp: true, phases: { zoom: fast(62, 12.5) } })).refused).toEqual([]);
    expect(measuresOf(run({ cdp: true, phases: { zoom: fast(63, 12.5) } })).refused).toEqual([expect.stringMatching(/^zoom: 63 of its 620 intervals are shorter/)]);
    expect(measuresOf(run({ cdp: true, phases: { zoom: fast(63, 12.6) } })).refused).toEqual([]);
    // Headless, the still second is the display's own, at a rate that does not change: the phase is judged as it came.
    expect(measuresOf(run({ phases: { zoom: fast(63, 12.5) } })).refused).toEqual([]);
  });

  it('on a device, a phase with fewer than one in twenty of its intervals at one frame is refused, and one at that share fails its rule of a tenth', () => {
    expect(ONE_FRAME_SHARE).toBe(0.05);
    // A twentieth of 601 is 30.05: 31 intervals of one frame are enough to read the vsync by, and 30 are not.
    const seen = measuresOf(run({ cdp: true, phases: { panSeats: phase(withSlow(570, 33.4)) } }));
    expect(seen.refused).toEqual([]);
    expect(verdictOf(seen).failures).toEqual(['panSeatsSlowShare']);
    const unseen = measuresOf(run({ cdp: true, phases: { panSeats: phase(withSlow(571, 33.4)) } }));
    expect(unseen.refused).toEqual([expect.stringMatching(/^panSeats: 30 of its 601 intervals are one frame/)]);
  });

  it('headless, a map too slow to keep any frame is judged, and fails: the bench exits 1, not 2', () => {
    // 50 ms a frame, 20 a second, as a map 40 ms slower a draw ran: no interval of one frame in any phase.
    const at20 = phase(steady(201, 50));
    const slow = run({ phases: { panSections: at20, panSeats: at20, zoom: at20 } });
    const measures = measuresOf(slow);
    expect(measures.refused).toEqual([]);
    expect(measures.phases.panSeats.oneFrame).toBe(0);
    expect(verdictOf(measures).failures).toEqual(['panSectionsP95Frames', 'panSectionsSlowShare', 'panSeatsP95Frames', 'panSeatsSlowShare', 'zoomP95Frames', 'zoomSlowShare']);
    expect(exitCodeOf([slow, slow, slow])).toBe(1);
    // And one in twenty-one at one frame, as before: judged, and failed.
    expect(measuresOf(run({ phases: { panSeats: phase(withSlow(571, 33.4)) } })).refused).toEqual([]);
    expect(failuresOf(run({ phases: { panSeats: phase(withSlow(571, 33.4)) } }))).toEqual(['panSeatsSlowShare']);
    // On a device, the same frames are no measurement.
    expect(exitCodeOf([{ ...slow, cdp: true }, { ...slow, cdp: true }, { ...slow, cdp: true }])).toBe(2);
  });

  it('a refused run is no verdict: fewer runs judged than were asked for exits 2, whatever the others measured', () => {
    const refused = run({ phases: { still: unsteady() } });
    expect(decide([refused, run(), run()]).refused).toEqual([{ run: 1, reasons: [expect.stringContaining('unsteady')] }]);
    expect(decide([refused, run(), run()]).judged).toEqual([2, 3]);
    expect(exitCodeOf([refused, run(), run()])).toBe(2);
    expect(exitCodeOf([refused, run(), run()], { runs: 2 })).toBe(0);
    expect(exitCodeOf([run(), run(), run()])).toBe(0);
  });

  it('the verdict is the median of the judged runs alone', () => {
    // Two refused runs over the budget in their load: counted, they would make the median 2,600 ms.
    const refused = run({ load: { ms: 2600 }, phases: { still: unsteady() } });
    const raws = [refused, run({ load: { ms: 1900 } }), refused, run({ load: { ms: 1500 } }), run({ load: { ms: 2600 } })];
    expect(decide(raws).median.loadMs).toBe(1900);
    expect(exitCodeOf(raws, { runs: 3 })).toBe(0);
  });
});

/** What the size budget measures, for `main` with no build. */
const sizes = async () => ({ picker: { bytes: 1, gzip: 1 }, listOnly: { bytes: 1, gzip: 1 }, entries: {} });
/** A server for `main` that serves nothing. */
const noServer = async () => ({ origin: 'http://127.0.0.1:1', close: async () => undefined });

/** What `main` prints and says, and its exit code, with no browser: each launch answered by `runOne`, or by the pages `open` makes. */
async function commandWith(argv, { runOne, open, pageLimitMs, workloadLimitMs, signals }) {
  const printed = [];
  const said = [];
  const code = await main(argv, { runOne, open, pageLimitMs, workloadLimitMs, signals, measure: sizes, serveSite: noServer, print: (line) => printed.push(JSON.parse(line)), say: (text) => said.push(text) });
  return { code, printed, said };
}

describe('the command', () => {
  /** `main` with each launch answered by the next of `answers`, the last over again once they are used up. */
  async function command(argv, answers) {
    let next = 0;
    return commandWith(argv, { runOne: async () => answers[Math.min(next++, answers.length - 1)] });
  }

  it('prints a line for each run and exits 0 when the median is within the budget', async () => {
    const { code, printed, said } = await command([], [{ raw: run(), errors: [] }]);
    expect(code).toBe(0);
    expect(printed.map((line) => [line.launch, line.launches, line.run, line.of, line.judged, line.withinBudget])).toEqual([
      [1, 5, 1, 3, true, true],
      [2, 5, 2, 3, true, true],
      [3, 5, 3, 3, true, true],
    ]);
    expect(said.at(-1)).toBe('bench: within the budget');
  });

  it('exits 1 when the median is over the budget', async () => {
    const { code, said } = await command(['--runs', '3'], [{ raw: run({ load: { ms: 2600 } }), errors: [] }]);
    expect(code).toBe(1);
    expect(said.at(-1)).toBe('bench: over the budget in loadMs');
  });

  it('exits 1 when the page threw, in a single run, whatever it measured', async () => {
    const { code, printed } = await command([], [{ raw: run(), errors: ['TypeError: a is undefined'] }, { raw: run(), errors: [] }]);
    expect(code).toBe(1);
    expect(printed[0].problems).toEqual(['the page threw: TypeError: a is undefined']);
    expect(printed[0].pageErrors).toEqual(['TypeError: a is undefined']);
    expect(printed[1].problems).toEqual([]);
  });

  it('exits 2 when no run is judged in the launches it may make, and says why', async () => {
    const { code, printed, said } = await command(['--runs', '1'], [{ raw: run({ phases: { still: unsteady() } }), errors: [] }]);
    expect(code).toBe(2);
    // One run asked for: at most three launches, every one refused.
    expect(printed).toHaveLength(1 + EXTRA_LAUNCHES);
    expect(printed.map((line) => [line.judged, line.run])).toEqual([[false, null], [false, null], [false, null]]);
    expect(printed[0].refused).toEqual([expect.stringContaining('unsteady')]);
    expect(said.some((text) => /^bench: launch 1 was refused: the still second is unsteady/.test(text))).toBe(true);
    expect(said.at(-1)).toMatch(/^bench: not judged: 0 of the 1 run asked for were valid measurements in 3 launches/);
  });

  it('a launch on a device is judged by the rules of a device, and one headless by those of a headless browser', async () => {
    // 50 ms a frame in every phase: headless, a map that slow, and failed; on a device, frames the vsync is not seen in.
    const at20 = phase(steady(201, 50));
    const slow = run({ phases: { panSections: at20, panSeats: at20, zoom: at20 } });
    const headless = await command(['--runs', '1'], [{ raw: slow, errors: [] }]);
    expect([headless.code, headless.printed.length, headless.printed[0].judged]).toEqual([1, 1, true]);
    const device = await command(['--runs', '1', '--cdp', 'http://127.0.0.1:9'], [{ raw: { ...slow }, errors: [] }]);
    expect([device.code, device.printed.length, device.printed[0].judged, device.printed[0].cdp]).toEqual([2, 3, false, true]);
    // What the page says of itself does not decide which it is.
    const claimed = await command(['--runs', '1'], [{ raw: { ...slow, cdp: true }, errors: [] }]);
    expect(claimed.code).toBe(1);
  });

  it('a launch that gave no answer did not finish: it is not judged, and the bench exits 1', async () => {
    const { code, printed } = await command(['--runs', '1'], [{ errors: [] }, { raw: run(), errors: [] }]);
    expect(printed.map((line) => [line.judged, line.unfinished])).toEqual([
      [false, 'no-result'],
      [true, null],
    ]);
    expect(printed[0].problems).toEqual(['the launch gave no answer']);
    expect(code).toBe(1);
  });

  it("the page threw: its error is kept as the run's error, and its exceptions with it", () => {
    expect(withPageErrors(run(), [])).toEqual(run());
    const threw = withPageErrors(run(), ['RangeError: x', 'TypeError: y']);
    expect(threw.error).toBe('the page threw: RangeError: x');
    expect(threw.pageErrors).toEqual(['RangeError: x', 'TypeError: y']);
    expect(withPageErrors({ error: 'the page made no result' }, ['TypeError: y']).error).toBe('the page made no result');
    // An exception the page caught itself, and one the browser reported: both are kept, the page's first.
    expect(withPageErrors({ error: 'RangeError: x', pageErrors: ['RangeError: x'] }, ['TypeError: y'])).toEqual({ error: 'RangeError: x', pageErrors: ['RangeError: x', 'TypeError: y'] });
  });
});

describe('where the fingers go', () => {
  it("the bench's tap points are inside the band the page reports", () => {
    // What the map reports on its element once it has fitted the level: the bands it keeps clear, in whole CSS pixels.
    const reported = { 'data-band-top': '128', 'data-band-bottom': '64' };
    const bands = bandsOf({ getAttribute: (name) => reported[name] ?? null });
    expect(bands).toEqual({ top: 128, bottom: 64 });
    const chart = generateArena();
    const tier = lowerTier(chart);
    expect(tier.length).toBeGreaterThan(12);
    for (const [width, height] of [
      [412, 915],
      [1200, 800],
      [1200, 400],
    ]) {
      const fit = fitOf(chart, width, height, bands);
      const what = `${width} by ${height}`;
      // The middle of each section of the lower tier, which the pinch and the pans aim at, and the points a tap tries.
      for (const middle of tier) {
        const { y } = fit.toCanvas(middle);
        expect(y, what).toBeGreaterThanOrEqual(128);
        expect(y, what).toBeLessThanOrEqual(height - 64);
      }
      for (const point of aboutPoint(fit.toCanvas(tier[0]), 4, 16)) {
        expect(point.y, what).toBeGreaterThanOrEqual(128);
        expect(point.y, what).toBeLessThanOrEqual(height - 64);
      }
    }
    // Where the height holds the fit, the level fills what lies between the bands, less the padding, as the map fits it.
    const held = fitOf(chart, 1200, 400, bands);
    const [level] = chart.levels;
    const tops = [
      ...level.sections.flatMap((section) => section.rows.flatMap((row) => row.seats.map((seat) => seat.y - 50))),
      ...level.areas.flatMap((area) => area.shape.map(([, y]) => y)),
      ...level.shapes.flatMap((shape) => shape.points.map(([, y]) => y)),
    ];
    const bottoms = [...level.sections.flatMap((section) => section.rows.flatMap((row) => row.seats.map((seat) => seat.y + 50))), ...tops];
    expect(held.toCanvas([0, Math.min(...tops)]).y).toBeCloseTo(128 + 24, 6);
    expect(held.toCanvas([0, Math.max(...bottoms)]).y).toBeCloseTo(400 - 64 - 24, 6);
    // The driver has no band of its own: a page that reports none fails the run.
    expect(() => bandsOf({ getAttribute: () => null })).toThrow(/band/);
    expect(() => bandsOf({ getAttribute: (name) => (name === 'data-band-top' ? '12.5' : '64') })).toThrow(/band/);
    expect(() => bandsOf(null)).toThrow(/band/);
    const source = readFileSync(new URL('../site/bench/driver.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/LINE_BAND_PX|\b32\b/);
  });
});

describe('the profile, set by the host', () => {
  /**
   * A host whose workload takes `hostMs` at full speed, and `hostMs * rate * gives` once the browser is slowed by
   * `rate`, with the rates it was set to.
   */
  function host(hostMs, gives = 1) {
    let rate = 1;
    const set = [];
    return {
      set,
      measure: async () => hostMs * rate * (rate === 1 ? 1 : gives),
      setRate: async (next) => {
        rate = next;
        set.push(next);
      },
    };
  }

  it('the reference is the one docs/benchmark.md states: the reference machine, its browser, the day and load it was recorded at, its time, and the workload it timed', () => {
    expect(REFERENCE).toEqual({
      machine: expect.stringContaining('Apple M6'),
      browser: '159.0.8154.6',
      recorded: '2026-11-30',
      loadAverage: [7.6, 10.1],
      workloadMs: 215,
      workloadSha256: '1fea6a889e74eae8657c74218d5b651490355e82f236a673cda02dc6d7a5805f',
    });
    expect([PROFILE_TOLERANCE, CORRECTIONS, CORRECTION_STEP, RECALIBRATIONS, EXTRA_LAUNCHES]).toEqual([0.15, 2, 1.5, 2, 2]);
  });

  it('the reference was timed on the workload as it is: a change to site/bench/workload.ts fails here until the reference is recorded again', () => {
    const bytes = readFileSync(new URL('../site/bench/workload.ts', import.meta.url));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(REFERENCE.workloadSha256);
  });

  it('the steps to record the reference again keep the load it was recorded at: a quieter machine would make the profile about 20% more lenient', () => {
    const docs = readFileSync(new URL('../docs/benchmark.md', import.meta.url), 'utf8');
    const steps = docs.slice(docs.indexOf('#### Recording the reference again'), docs.indexOf('## What is measured'));
    expect(steps).not.toMatch(/as quiet as it can be made/);
    expect(steps).toContain(`a load average of ${REFERENCE.loadAverage[0]} to ${REFERENCE.loadAverage[1]}`);
    expect(steps).toMatch(/about 20% more lenient/);
  });

  it('the rate is the profile times the reference over the host: about 4 here, about 2 on a host twice as slow', () => {
    expect(rateFor(4, 215, 215)).toBe(4);
    expect(rateFor(4, 215, 430)).toBe(2);
    expect(rateFor(4, 215, 107.5)).toBe(8);
    expect(rateFor(2, 100, 50)).toBe(4);
  });

  it('the reference is used as it is: a host of 430 ms is slowed by 2, and its 860 ms are the profile', async () => {
    const twice = host(430);
    const profile = await calibrate(4, twice);
    expect(twice.set).toEqual([2]);
    expect(profile).toEqual({ target: 4, referenceMs: 215, targetMs: 860, hostMs: 430, rates: [2], ratios: [1], rate: 2, verifiedMs: 860, ratio: 1, calibrated: true });
  });

  it('a verification within 15% of the profile is kept, and one outside is set again, the rate times the profile over the time measured', async () => {
    // A throttle that gives 10% more than it is set to: within the tolerance, kept.
    const over = host(430, 1.1);
    expect(await calibrate(4, over)).toMatchObject({ rates: [2], ratio: expect.closeTo(1.1, 9), calibrated: true });
    // One that gives 30% more: set again, to 2 * 860 / 1118, which gives the profile.
    const far = host(430, 1.3);
    const profile = await calibrate(4, far);
    expect(far.set).toEqual([2, expect.closeTo((2 * 860) / 1118, 9)]);
    expect(profile).toMatchObject({ verifiedMs: expect.closeTo(860, 6), ratio: expect.closeTo(1, 9), calibrated: true });
    // Each verification's ratio is kept, in the order of the rates.
    expect(profile.ratios).toEqual([expect.closeTo(1.3, 9), expect.closeTo(1, 9)]);
  });

  it('a correction changes the rate by at most 1.5 times either way', async () => {
    // A throttle that gives half what it is set to: 8 would be the whole correction, 6 is the step allowed, then 8.
    const half = host(215, 0.5);
    const up = await calibrate(4, half);
    expect(half.set).toEqual([4, 6, 8]);
    expect(up).toMatchObject({ ratios: [0.5, 0.75, 1], calibrated: true });
    // One that gives twice: 2 would be the whole correction, 4 / 1.5 is the step allowed, then 2.
    const twice = host(215, 2);
    const down = await calibrate(4, twice);
    expect(twice.set).toEqual([4, expect.closeTo(4 / 1.5, 9), expect.closeTo(2, 9)]);
    expect(down.calibrated).toBe(true);
    expect([correctedRate(4, 0.5), correctedRate(4, 2), correctedRate(4, 1.2)]).toEqual([6, 4 / 1.5, 4 / 1.2]);
  });

  it('a correction never sets a rate under 1, which is no slowing at all: the case of a host three times slower than the reference', async () => {
    // As CI's two-core runner: 700 ms at full speed, a rate of 4 × 215 / 700, and a throttle that then gives 40% more.
    const runner = host(700, 1.4);
    const profile = await calibrate(4, runner);
    // The correction would be 0.88: the rate is set to 1, the workload takes 700 ms at it, and the rate goes back up.
    expect(runner.set).toEqual([expect.closeTo(860 / 700, 9), 1, expect.closeTo(860 / 700, 9)]);
    expect(profile.ratios).toEqual([expect.closeTo(1.4, 9), expect.closeTo(700 / 860, 9), expect.closeTo(1.4, 9)]);
    expect(profile.refused).toMatch(/could not be set/);
    expect(correctedRate(1.2, 1.4)).toBe(1);
    expect(correctedRate(1, 2)).toBe(1);
  });

  it('a launch whose profile could not be set sets it again in the same browser, the host measured again at full speed, at most twice', async () => {
    expect(RECALIBRATIONS).toBe(2);
    // A host whose first verifications come out 30% over whatever the rate, and whose next one is right.
    const ratios = [1.3, 1.3, 1.3, 1];
    let rate = 1;
    const set = [];
    const io = { measure: async () => (rate === 1 ? 430 : 860 * (ratios.shift() ?? 1)), setRate: async (next) => set.push((rate = next)) };
    const profile = await calibrateLaunch(4, io);
    expect(profile.calibrated).toBe(true);
    expect(profile.attempts.map((attempt) => [attempt.hostMs, attempt.ratios.length, attempt.refused === undefined])).toEqual([
      [430, 3, false],
      [430, 1, true],
    ]);
    // The rate is taken off before the host is timed again: the second attempt begins from 1.
    expect(set[3]).toBe(1);
    expect(set[4]).toBe(2);
    // Every attempt refused: three in all, and the launch is refused with the last one's reason.
    const stuck = { measure: async () => 215, setRate: async () => undefined };
    const refused = await calibrateLaunch(4, stuck);
    expect(refused.attempts).toHaveLength(1 + RECALIBRATIONS);
    expect(refused.refused).toMatch(/^the profile could not be set/);
    // A host slower than the profile is measured again too, and refused when it stays so.
    const slow = await calibrateLaunch(4, { measure: async () => 900, setRate: async () => undefined });
    expect(slow.attempts.map((attempt) => attempt.refused)).toEqual([expect.stringMatching(/^slower than the profile/), expect.stringMatching(/^slower/), expect.stringMatching(/^slower/)]);
  });

  it('a verification that stays outside 15% is refused: the profile could not be set', async () => {
    // A throttle that does nothing whatever it is set to: every verification is a quarter of the profile.
    const stuck = { set: [], measure: async () => 215, setRate: async (rate) => stuck.set.push(rate) };
    const profile = await calibrate(4, stuck);
    expect(stuck.set).toHaveLength(1 + CORRECTIONS);
    expect(profile.calibrated).toBe(false);
    expect(profile.refused).toMatch(/^the profile could not be set: at a rate of [\d.]+, the workload took 215 ms, 0\.25 of the profile's 860 ms/);
    // 16% over the profile at every rate: refused; 14%: kept.
    const fixed = (factor) => ({ measure: async () => (fixed.rate === undefined ? 430 : 860 * factor), setRate: async (rate) => (fixed.rate = rate) });
    expect((await calibrate(4, fixed(1.16))).refused).toMatch(/could not be set/);
    fixed.rate = undefined;
    expect((await calibrate(4, fixed(1.14))).refused).toBeUndefined();
  });

  it('a host already slower than the profile is refused, and never slowed', async () => {
    const slow = host(861);
    const profile = await calibrate(4, slow);
    expect(slow.set).toEqual([]);
    expect(profile.refused).toBe("slower than the profile: the workload took 861 ms at full speed, more than the profile's 860 ms, 4 times the reference's 215 ms");
    // One at the profile exactly is set to 1, which it is already.
    expect((await calibrate(4, host(860))).refused).toBeUndefined();
  });

  it('with a throttle of 1, the host is measured as it is: not slowed, not verified, its time beside the reference', async () => {
    const asItIs = host(300);
    expect(await calibrate(1, asItIs)).toEqual({ target: 1, referenceMs: 215, targetMs: 215, hostMs: 300, rates: [], ratios: [], rate: 1, verifiedMs: null, ratio: 300 / 215, calibrated: false });
    expect(asItIs.set).toEqual([]);
  });

  it('a run whose profile was refused is refused: the bench exits 2, and its line says why', async () => {
    const refusal = "slower than the profile: the workload took 900 ms at full speed, more than the profile's 860 ms, 4 times the reference's 215 ms";
    const { code, printed } = await commandWith(['--runs', '1'], { runOne: async () => ({ raw: {}, errors: [], profile: { refused: refusal } }) });
    expect(code).toBe(2);
    expect(printed[0].refused).toEqual([refusal]);
    expect(printed[0].profile).toEqual({ refused: refusal });
    // Nothing else is said of a run that never ran: its refusal is all there is.
    expect(measuresOf({ profileRefused: refusal })).toMatchObject({ refused: [refusal], problems: [] });
  });
});

describe('the launches', () => {
  /**
   * Browsers for `main` with no browser, one for each launch, each as it is set up: a workload that takes `hostMs` at
   * full speed (430 by default), and slowed takes the profile's 860 ms times the next of `slowed` (1 once they are
   * used up), and a timing of it that never answers (`hangsAt`); a benchmark that answers `raw`, or what `bench()` gives where it is set; how the page ended, where it
   * did (`ended`); the exceptions `errors`; the browser's version; a browser that does not start (`fails`). `opened`
   * says what was done with each.
   */
  function browsers(setups) {
    const opened = [];
    const open = async (_origin, _options, errors) => {
      const setup = setups[opened.length] ?? {};
      const seen = { rates: [], benched: false, closed: false };
      opened.push(seen);
      if (setup.fails !== undefined) throw new Error(setup.fails);
      const slowed = [...(setup.slowed ?? [])];
      let rate = 1;
      let timed = 0;
      errors.push(...(setup.errors ?? []));
      return {
        version: setup.version ?? REFERENCE.browser,
        graphics: { canvas2d: 'unavailable_software', rasterization: 'disabled_software', compositing: 'disabled_software', renderer: 'SwiftShader' },
        // The timing numbered `hangsAt` (1 for the first) never answers.
        workload: () => ((timed += 1) === setup.hangsAt ? new Promise(() => undefined) : Promise.resolve(rate === 1 ? (setup.hostMs ?? 430) : 860 * (slowed.shift() ?? 1))),
        setRate: async (next) => {
          rate = next;
          seen.rates.push(next);
        },
        bench: async () => {
          seen.benched = true;
          return setup.bench === undefined ? (setup.raw ?? run()) : setup.bench();
        },
        ended: () => setup.ended,
        close: async () => {
          seen.closed = true;
        },
      };
    };
    return { open, opened };
  }

  /** A launch whose profile cannot be set: every verification of every attempt 30% over. */
  const unset = (more = {}) => ({ slowed: steady(3 * (1 + RECALIBRATIONS), 1.3), ...more });
  /** A launch whose still second is unsteady, with what is given. */
  const shaky = (changes = {}) => ({ raw: run({ ...changes, phases: { still: unsteady() } }) });

  it('three runs judged in three launches: no more are made, and each browser is closed', async () => {
    const { open, opened } = browsers([{}, {}, {}, {}]);
    const { code, printed, said } = await commandWith([], { open });
    expect(code).toBe(0);
    expect(opened).toHaveLength(3);
    expect(opened.every((seen) => seen.benched && seen.closed)).toBe(true);
    expect(printed.map((line) => [line.launch, line.run, line.judged])).toEqual([[1, 1, true], [2, 2, true], [3, 3, true]]);
    expect(printed[0].profile).toMatchObject({ target: 4, hostMs: 430, rates: [2], ratios: [1], calibrated: true, attempts: [{ hostMs: 430, rates: [2], ratios: [1] }] });
    expect(said).toContain('bench: 3 of the 3 runs asked for were judged, in 3 launches');
  });

  it('a refused launch is made again: three judged in five launches, and the verdict is the median of the three', async () => {
    // The refused launches are over the budget in their load: counted, the median would be 2,600 ms and over.
    const { open, opened } = browsers([shaky({ load: { ms: 2600 } }), { raw: run({ load: { ms: 1900 } }) }, shaky({ load: { ms: 2600 } }), { raw: run({ load: { ms: 1500 } }) }, { raw: run({ load: { ms: 2600 } }) }]);
    const { code, printed, said } = await commandWith([], { open });
    expect(opened).toHaveLength(5);
    expect(printed.map((line) => [line.launch, line.run, line.judged])).toEqual([
      [1, null, false],
      [2, 1, true],
      [3, null, false],
      [4, 2, true],
      [5, 3, true],
    ]);
    expect(said).toContain('bench: 3 of the 3 runs asked for were judged, in 5 launches');
    expect(said.filter((text) => /^bench: launch \d was refused: the still second is unsteady/.test(text))).toHaveLength(2);
    expect(said.some((text) => text.startsWith('bench: the median of the 3 judged runs at a throttle of 4: loadMs 1900 '))).toBe(true);
    expect(code).toBe(0);
  });

  it('two judged in five launches is no verdict: the bench exits 2 after the fifth, which fails the job as an over-budget run does', async () => {
    const { open, opened } = browsers([shaky(), {}, unset(), shaky(), {}, {}]);
    const { code, printed, said } = await commandWith([], { open });
    expect(opened).toHaveLength(5);
    expect(printed.map((line) => line.judged)).toEqual([false, true, false, false, true]);
    expect(code).toBe(2);
    expect(said.at(-1)).toMatch(/^bench: not judged: 2 of the 3 runs asked for were valid measurements in 5 launches/);
  });

  it('a launch whose profile could not be set is calibrated again in its own browser before it is refused', async () => {
    // Launch 1: its first calibration fails three times, and its second sets the profile. Launch 2: all three fail.
    const { open, opened } = browsers([{ slowed: [1.3, 1.3, 1.3, 1, 1] }, unset(), {}, {}]);
    const { code, printed } = await commandWith([], { open });
    expect(code).toBe(0);
    expect(opened).toHaveLength(4);
    // Launch 1 ran in the browser it calibrated in, twice over: the rate taken off, then set again from the host's new time.
    expect(printed[0].judged).toBe(true);
    expect(printed[0].profile.attempts).toEqual([
      { hostMs: 430, rates: [2, 1.538, 1.183], ratios: [1.3, 1.3, 1.3], refused: expect.stringMatching(/^the profile could not be set/) },
      { hostMs: 430, rates: [2], ratios: [1] },
    ]);
    expect(opened[0].rates.slice(3, 5)).toEqual([1, 2]);
    expect(opened[0].benched).toBe(true);
    // Launch 2 was refused after three attempts in its browser, and its benchmark never ran.
    expect(printed[1]).toMatchObject({ judged: false, run: null, refused: [expect.stringMatching(/^the profile could not be set/)] });
    expect(printed[1].profile.attempts).toHaveLength(1 + RECALIBRATIONS);
    expect([opened[1].benched, opened[1].closed]).toEqual([false, true]);
  });

  it('a page exception in any launch exits 1, a refused launch included', async () => {
    const threw = browsers([{}, { errors: ['TypeError: a is undefined'] }, {}, {}]);
    const reported = await commandWith([], { open: threw.open });
    expect(reported.code).toBe(1);
    // The launch whose page threw is not judged: another is made in its place.
    expect(reported.printed.map((line) => line.judged)).toEqual([true, false, true, true]);
    const refusedThrew = browsers([unset({ errors: ['RangeError: b'] }), {}, {}, {}]);
    const { code, printed } = await commandWith([], { open: refusedThrew.open });
    expect(printed.map((line) => line.judged)).toEqual([false, true, true, true]);
    expect(printed[0].pageErrors).toEqual(['RangeError: b']);
    expect(code).toBe(1);
    // Where too few runs were judged as well, the exception still decides: 1, not 2.
    const neither = browsers([unset({ errors: ['RangeError: c'] }), unset(), unset(), unset(), unset()]);
    expect((await commandWith([], { open: neither.open })).code).toBe(1);
  });

  it('a picker that throws in one launch of three exits 1: the page caught the exception in its sequence, the launch is not judged, and another is made in its place', async () => {
    // As the page hands a run whose sequence threw, which its own handler caught (site/bench/main.ts).
    const caught = { device: {}, unbudgeted: {}, error: 'TypeError: the picker threw', pageErrors: ['TypeError: the picker threw'] };
    const { open, opened } = browsers([{}, { raw: caught }, {}, {}, {}]);
    const { code, printed, said } = await commandWith([], { open });
    expect(opened).toHaveLength(4);
    expect(printed.map((line) => [line.launch, line.run, line.judged])).toEqual([
      [1, 1, true],
      [2, null, false],
      [3, 2, true],
      [4, 3, true],
    ]);
    expect(printed[1]).toMatchObject({ refused: [], pageErrors: ['TypeError: the picker threw'], problems: ['TypeError: the picker threw'] });
    expect(said).toContain('bench: 3 of the 3 runs asked for were judged, in 4 launches');
    expect(said).toContain('bench: the page threw, launch 2: TypeError: the picker threw');
    expect(said.at(-1)).toBe('bench: failed: the page threw an exception');
    expect(code).toBe(1);
  });

  it('a picker that never finishes in launch 1 of three exits 1: no answer within the time limit, the launch is not judged, and another is made in its place', { timeout: 5000 }, async () => {
    // The page's answer never comes, as where the map never draws, or `show()` threw before the answer was given.
    const { open, opened } = browsers([{ bench: () => new Promise(() => undefined) }, {}, {}, {}, {}]);
    const { code, printed, said } = await commandWith([], { open, pageLimitMs: 20 });
    expect(opened).toHaveLength(4);
    expect(printed.map((line) => [line.launch, line.run, line.judged, line.unfinished])).toEqual([
      [1, null, false, 'timeout'],
      [2, 1, true, null],
      [3, 2, true, null],
      [4, 3, true, null],
    ]);
    expect(printed[0]).toMatchObject({ refused: [], pageErrors: [], problems: ['the page took more than 0.02 s'] });
    expect(opened[0].closed).toBe(true);
    expect(said).toContain('bench: 3 of the 3 runs asked for were judged, in 4 launches');
    expect(said).toContain('bench: launch 1 did not finish (timeout): the page took more than 0.02 s');
    expect(said.at(-1)).toBe('bench: failed: a launch did not finish its sequence');
    expect(code).toBe(1);
  });

  it('a timing of the workload that never answers, in the calibration or after the sequence, reads timeout: the launch is not judged, another is made in its place, and the bench exits 1', { timeout: 5000 }, async () => {
    // Launch 1 hangs as its host is timed, before the benchmark; launch 2 as the drift is timed, after it.
    const { open, opened } = browsers([{ hangsAt: 1 }, { hangsAt: 3 }, {}, {}, {}]);
    const { code, printed, said } = await commandWith([], { open, workloadLimitMs: 20 });
    expect(WORKLOAD_TIMEOUT_MS).toBe(60_000);
    expect(printed.map((line) => [line.launch, line.run, line.judged, line.unfinished])).toEqual([
      [1, null, false, 'timeout'],
      [2, null, false, 'timeout'],
      [3, 1, true, null],
      [4, 2, true, null],
      [5, 3, true, null],
    ]);
    expect([opened[0].benched, opened[1].benched]).toEqual([false, true]);
    expect(opened.every((seen) => seen.closed)).toBe(true);
    expect(said).toContain('bench: launch 1 did not finish (timeout): the workload took more than 0.02 s');
    expect(said).toContain('bench: launch 2 did not finish (timeout): the workload after the sequence took more than 0.02 s');
    expect(said.at(-1)).toBe('bench: failed: a launch did not finish its sequence');
    expect(code).toBe(1);
  });

  it('SIGTERM stops the bench: no launch is made after the one it came in, the bench exits 1, and its listener is gone after', async () => {
    const signals = new EventEmitter();
    const { open, opened } = browsers([
      {
        bench: async () => {
          // As Playwright does on SIGTERM, this launch's browser is closed under it.
          signals.emit('SIGTERM');
          throw new Error('page.evaluate: Target page, context or browser has been closed');
        },
        ended: 'closed',
      },
      {},
      {},
    ]);
    const { code, printed, said } = await commandWith([], { open, signals });
    expect(opened).toHaveLength(1);
    expect(printed.map((line) => [line.launch, line.judged, line.unfinished])).toEqual([[1, false, 'closed']]);
    expect(said).toContain('bench: stopped by SIGTERM: no launch was made after launch 1');
    expect(said.at(-1)).toBe('bench: failed: stopped by SIGTERM');
    expect(code).toBe(1);
    expect([signals.listenerCount('SIGTERM'), signals.listenerCount('SIGHUP')]).toEqual([0, 0]);
    // A signal between launches stops the next one from being made, a SIGHUP as a SIGTERM.
    const between = new EventEmitter();
    const second = browsers([{ bench: async () => (between.emit('SIGHUP'), run()) }, {}, {}]);
    const stopped = await commandWith([], { open: second.open, signals: between });
    expect(second.opened).toHaveLength(1);
    expect(stopped.printed.map((line) => line.judged)).toEqual([true]);
    expect(stopped.said.at(-1)).toBe('bench: failed: stopped by SIGHUP');
    expect(stopped.code).toBe(1);
  });

  it('the page the workload is timed on imports the workload and nothing else, so that no code of the map runs there', () => {
    expect(CALIBRATE_PATH).toBe('/bench/calibrate/');
    const page = readFileSync(new URL('../site/bench/calibrate/main.ts', import.meta.url), 'utf8');
    const imports = [...page.matchAll(/^\s*(?:import|export)\s[^;]*?['"]([^'"]+)['"]/gm), ...page.matchAll(/\bimport\s*\(\s*['"]([^'"]+)['"]/g)].map((match) => match[1]);
    expect(imports).toEqual(['../workload']);
    // The workload itself imports nothing.
    const workload = readFileSync(new URL('../site/bench/workload.ts', import.meta.url), 'utf8');
    expect(workload).not.toMatch(/^\s*import\b|\bimport\s*\(/m);
    const html = readFileSync(new URL('../site/bench/calibrate/index.html', import.meta.url), 'utf8');
    expect([...html.matchAll(/<script\b[^>]*\bsrc="([^"]+)"/g)].map((match) => match[1])).toEqual(['./main.ts']);
    expect(html).not.toMatch(/<link\b/);
    // The page is built with the site, and the benchmark's page no longer offers the workload.
    expect(readFileSync(new URL('../site/vite.config.ts', import.meta.url), 'utf8')).toMatch(/here\('bench\/calibrate\/index\.html'\)/);
    expect(readFileSync(new URL('../site/bench/main.ts', import.meta.url), 'utf8')).not.toMatch(/__benchWorkload|from '\.\/workload'/);
  });

  it('a launch that did not finish says why: the page crashed, it or its browser closed, it gave no result, or the browser did not start', async () => {
    const throws = (message) => async () => {
      throw new Error(message);
    };
    const { open, opened } = browsers([
      { bench: throws('page.evaluate: Target crashed') },
      { bench: throws('page.evaluate: Target page, context or browser has been closed') },
      // What the page itself saw comes first, whatever the error says.
      { bench: throws('Protocol error (Runtime.callFunctionOn): Session closed'), ended: 'crashed' },
      { bench: async () => undefined },
      { fails: 'browserType.launch: Executable does not exist' },
    ]);
    const { code, printed, said } = await commandWith([], { open });
    expect(printed.map((line) => [line.judged, line.unfinished])).toEqual([
      [false, 'crashed'],
      [false, 'closed'],
      [false, 'crashed'],
      [false, 'no-result'],
      [false, 'failed'],
    ]);
    expect(printed[3].problems).toEqual(['the page made no result: it has no window.__benchDone']);
    expect(opened.slice(0, 4).every((seen) => seen.closed)).toBe(true);
    // No run judged in five launches, and still 1, not 2: a launch that did not finish decides first.
    expect(said.at(-1)).toBe('bench: failed: a launch did not finish its sequence');
    expect(code).toBe(1);
    // Each cause the docs name, and no other.
    expect(UNFINISHED).toEqual(['timeout', 'crashed', 'closed', 'no-result', 'failed']);
    const docs = readFileSync(new URL('../docs/benchmark.md', import.meta.url), 'utf8');
    for (const cause of UNFINISHED) expect(docs).toContain(`\`${cause}\``);
  });

  it("CI's bench job has time for the bench's worst case, five launches each calibrated three times, so that it ends in its exit code and reasons, not a cancelled job", () => {
    expect([3 + EXTRA_LAUNCHES, 1 + RECALIBRATIONS]).toEqual([5, 3]);
    const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8');
    const job = ci.slice(ci.indexOf('\n  bench:\n'));
    const minutes = /\n {4}timeout-minutes: (\d+)\n/.exec(job)?.[1];
    expect(Number(minutes)).toBeGreaterThanOrEqual(20);
  });

  it("a drift as low as CI's first runs read, 0.735 of the profile's time after the sequence, is recorded, as docs/benchmark.md says, and decides nothing", async () => {
    const { open } = browsers([{ slowed: [1, 0.735] }, {}, {}]);
    const { code, printed } = await commandWith([], { open });
    expect(printed[0].profile).toMatchObject({ ratio: 1, afterMs: 632.1, afterRatio: 0.735 });
    expect(printed.map((line) => line.judged)).toEqual([true, true, true]);
    expect(code).toBe(0);
    const docs = readFileSync(new URL('../docs/benchmark.md', import.meta.url), 'utf8');
    const drift = docs.slice(docs.indexOf('5. **The drift**'), docs.indexOf('#### Recording the reference again'));
    expect(drift).toMatch(/as low as 0\.735/);
    expect(drift).toMatch(/recorded, not gated/);
  });

  it('the workload is timed again after the sequence, at the rate the run ran at, and its ratio is recorded and decides nothing', async () => {
    // Set at 1.0 of the profile; after the sequence, 1.4 of it, outside the tolerance.
    const { open } = browsers([{ slowed: [1, 1.4] }, {}, {}]);
    const { code, printed } = await commandWith([], { open });
    expect(printed[0].profile).toMatchObject({ ratio: 1, afterMs: 1204, afterRatio: 1.4 });
    expect(printed[1].profile).toMatchObject({ afterMs: 860, afterRatio: 1 });
    expect(code).toBe(0);
  });

  it('each line holds the browser and the load average, and a browser other than the reference was recorded in is warned of, not refused', async () => {
    const { open } = browsers([{ version: '160.0.7000.1' }, {}, {}]);
    const { code, printed, said } = await commandWith([], { open });
    expect(code).toBe(0);
    expect(printed[0].browser).toBe('160.0.7000.1');
    expect(printed[0].warnings).toEqual([expect.stringMatching(/^the browser is 160\.0\.7000\.1, not 159\.0\.8154\.6, the one the reference was recorded in/)]);
    expect(printed[0].judged).toBe(true);
    expect(printed[1].warnings).toEqual([]);
    for (const line of printed) expect(line.loadAverage).toEqual({ before: [expect.any(Number), expect.any(Number), expect.any(Number)], after: [expect.any(Number), expect.any(Number), expect.any(Number)] });
    expect(said.some((text) => /^bench: warning: the browser is 160\.0\.7000\.1/.test(text))).toBe(true);
  });
});
