// The budget of the benchmark, on lists of frames: some written here, even,
// and some a browser recorded (`bench-frames.json`), with the jitter of real
// timestamps. The 95th percentile, intervals counted in frames of the run's
// own vsync, the share of intervals longer than one frame, the worst frame,
// the rules that make a run a measurement, and the median of the runs, which
// decides. The page and the browser are not run here; `npm run bench` runs
// them.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUDGET, DRAWN_SHARE, PHASE_MS, PROFILE, STILL_INTERVALS, decide, exitCodeOf, framesIn, graphicsFrom, intervalsOf, measuresOf, median, parseArguments, percentile, throttleProblem, verdictOf, vsyncOf } from './bench.mjs';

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

/** A run within the budget everywhere, with what is given changed. */
const run = (changes = {}) => ({
  load: { ms: 1200 },
  phases: { still: still(), panSections: phase(), panSeats: phase(), zoom: phase(), ...changes.phases },
  tap: { ms: 40, shown: true, ...changes.tap },
  ...(changes.load === undefined ? {} : { load: changes.load }),
  ...(changes.error === undefined ? {} : { error: changes.error }),
});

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

  it('a run without a second of still frames measured no frame rule', () => {
    const none = measuresOf(run({ phases: { still: undefined } }));
    expect(none.problems).toEqual([expect.stringContaining('vsync')]);
    expect(verdictOf(none).failures).toEqual(['panSectionsP95Frames', 'panSectionsSlowShare', 'panSeatsP95Frames', 'panSeatsSlowShare', 'zoomP95Frames', 'zoomSlowShare']);
    // Thirty intervals are enough to read it, and 29 are not.
    expect(failuresOf(run({ phases: { still: still(steady(30, 16.7)) } }))).toEqual([]);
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

describe('the record of a run', () => {
  it('a throttle asked for and not seen fails the run: a fixed loop must take at least half as many times longer', () => {
    expect(throttleProblem(4, 9, 36)).toBeUndefined();
    expect(throttleProblem(4, 9, 18)).toBeUndefined();
    expect(throttleProblem(4, 9, 17.9)).toMatch(/throttle of 4 was asked for, and a loop took 2\.0 times as long/);
    expect(throttleProblem(4, 9, 9.5)).toMatch(/throttle/);
    // Nothing is asked of a browser that is not slowed.
    expect(throttleProblem(1, 9, 9)).toBeUndefined();
    expect(throttleProblem(4, 0, 36)).toMatch(/throttle/);
  });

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
