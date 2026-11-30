// The budget of the benchmark, on lists of frames: some written here, even,
// and some a browser recorded (`bench-frames.json`), with the jitter of real
// timestamps. The 95th percentile, intervals counted in frames of the run's
// own vsync, the share of intervals longer than one frame, the worst frame,
// the rules that make a run a measurement, and the median of the runs, which
// decides. The page and the browser are not run here; `npm run bench` runs
// them.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BUDGET, CORRECTIONS, DRAWN_SHARE, FAST_SHARE, ONE_FRAME_SHARE, PHASE_MS, PROFILE, PROFILE_TOLERANCE, REFERENCE, STEADY_BAND, STEADY_SHARE, STILL_INTERVALS, calibrate, decide, exitCodeOf, framesIn, graphicsFrom, intervalsOf, main, measuresOf, median, parseArguments, percentile, rateFor, verdictOf, vsyncOf, withPageErrors } from './bench.mjs';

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
  const real = (stillFrames, name, frames) => run({ phases: { still: { frames: stillFrames, draws: 0 }, [name]: { frames, draws: frames.length - 2 } } });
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

  it('a vsync read twice too long is refused: the recorded still second with every other frame dropped', () => {
    const { map, slowMap } = recorded;
    const halved = map.still.filter((_, index) => index % 2 === 0);
    expect(vsyncOf(halved)).toBeCloseTo(33.4, 0);
    // The slow map's pan, judged at that vsync, would pass every rule: its intervals of one frame are counted as none.
    const slow = measuresOf(real(halved, 'panSections', slowMap.panSections));
    expect(slow.refused).toEqual(expect.arrayContaining([expect.stringMatching(/^panSections: \d+ of its 371 intervals are shorter than three quarters of the vsync/)]));
    expect(verdictOf(slow).pass).toBe(false);
    expect(measuresOf(real(halved, 'panSeats', map.panSeats)).refused).toEqual(expect.arrayContaining([expect.stringMatching(/^panSeats: 601 of its 601 intervals are shorter/)]));
  });

  it('a vsync read twice too short is refused: the recorded still second with a frame put between each two', () => {
    const { map } = recorded;
    const halfway = between(map.still);
    expect(vsyncOf(halfway)).toBeCloseTo(8.35, 1);
    const measures = measuresOf(real(halfway, 'panSeats', map.panSeats));
    expect(measures.refused).toEqual(expect.arrayContaining([expect.stringMatching(/^panSeats: 0 of its 601 intervals are one frame/)]));
    expect(exitCodeOf([real(halfway, 'panSeats', map.panSeats), run(), run()])).toBe(2);
  });

  it('120 Hz is read right: the recorded frames at twice their rate are counted in frames of 8.35 ms, and pass', () => {
    const { map } = recorded;
    // Twice as many intervals of half the length, so that the pan still lasts ten seconds.
    const fast = doubled([...map.panSeats, ...map.panSeats.slice(1).map((time) => time - map.panSeats[0] + map.panSeats.at(-1))]);
    const at120 = { frames: fast, draws: fast.length - 2 };
    const measures = measuresOf(run({ phases: { still: { frames: doubled(map.still), draws: 0 }, panSections: at120, panSeats: at120, zoom: at120 } }));
    expect(measures.vsyncMs).toBeCloseTo(8.35, 2);
    expect(measures.refused).toEqual([]);
    expect(measures.panSeatsP95Frames).toBe(1);
    expect(measures.panSeatsSlowShare).toBe(0);
    expect(verdictOf(measures).pass).toBe(true);
  });

  it('a phase with more than a tenth of its intervals shorter than three quarters of the vsync is refused', () => {
    expect(FAST_SHARE).toBe(0.1);
    // Three quarters of 16.7 is 12.525. A tenth of 620 is 62; 620 intervals last ten seconds with 63 short ones.
    const fast = (count, ms) => phase(steady(620, 16.7).map((value, index) => (index < count ? ms : value)));
    expect(measuresOf(run({ phases: { zoom: fast(62, 12.5) } })).refused).toEqual([]);
    expect(measuresOf(run({ phases: { zoom: fast(63, 12.5) } })).refused).toEqual([expect.stringMatching(/^zoom: 63 of its 620 intervals are shorter/)]);
    expect(measuresOf(run({ phases: { zoom: fast(63, 12.6) } })).refused).toEqual([]);
  });

  it('a phase with fewer than one in twenty of its intervals at one frame is refused, and one at that share fails its rule of a tenth', () => {
    expect(ONE_FRAME_SHARE).toBe(0.05);
    // A twentieth of 601 is 30.05: 31 intervals of one frame are enough to read the vsync by, and 30 are not.
    const seen = measuresOf(run({ phases: { panSeats: phase(withSlow(570, 33.4)) } }));
    expect(seen.refused).toEqual([]);
    expect(verdictOf(seen).failures).toEqual(['panSeatsSlowShare']);
    const unseen = measuresOf(run({ phases: { panSeats: phase(withSlow(571, 33.4)) } }));
    expect(unseen.refused).toEqual([expect.stringMatching(/^panSeats: 30 of its 601 intervals are one frame/)]);
  });

  it('a refused run is never a pass: the bench exits 2, whatever the other runs measured', () => {
    const refused = run({ phases: { still: still([...steady(40, 16.7), ...steady(21, 25)]) } });
    expect(decide([refused, run(), run()]).refused).toEqual([{ run: 1, reasons: [expect.stringContaining('unsteady')] }]);
    expect(exitCodeOf([refused, run(), run()])).toBe(2);
    expect(exitCodeOf([run(), run(), run()])).toBe(0);
  });
});

describe('the command', () => {
  /** What `main` prints and says, and its exit code, with each run answered by `answers` and no browser. */
  async function command(argv, answers) {
    const printed = [];
    const said = [];
    let next = 0;
    const code = await main(argv, {
      runOne: async () => answers[Math.min(next++, answers.length - 1)],
      measure: async () => ({ picker: { bytes: 1, gzip: 1 }, listOnly: { bytes: 1, gzip: 1 }, entries: {} }),
      serveSite: async () => ({ origin: 'http://127.0.0.1:1', close: async () => undefined }),
      print: (line) => printed.push(JSON.parse(line)),
      say: (text) => said.push(text),
    });
    return { code, printed, said };
  }

  it('prints a line for each run and exits 0 when the median is within the budget', async () => {
    const { code, printed, said } = await command([], [{ raw: run(), errors: [] }]);
    expect(code).toBe(0);
    expect(printed.map((line) => [line.run, line.of, line.withinBudget])).toEqual([[1, 3, true], [2, 3, true], [3, 3, true]]);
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

  it('exits 2 when a run is refused, and says why', async () => {
    const refused = run({ phases: { still: still([...steady(40, 16.7), ...steady(21, 25)]) } });
    const { code, printed, said } = await command(['--runs', '1'], [{ raw: refused, errors: [] }]);
    expect(code).toBe(2);
    expect(printed[0].refused).toEqual([expect.stringContaining('unsteady')]);
    expect(said.some((text) => /not a valid measurement/.test(text))).toBe(true);
  });

  it("the page threw: its error is kept as the run's error, and its exceptions with it", () => {
    expect(withPageErrors(run(), [])).toEqual(run());
    const threw = withPageErrors(run(), ['RangeError: x', 'TypeError: y']);
    expect(threw.error).toBe('the page threw: RangeError: x');
    expect(threw.pageErrors).toEqual(['RangeError: x', 'TypeError: y']);
    expect(withPageErrors({ error: 'the page made no result' }, ['TypeError: y']).error).toBe('the page made no result');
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

  it('the reference is the one docs/benchmark.md states: the reference machine, the day it was recorded, and its time', () => {
    expect(REFERENCE).toEqual({ machine: expect.stringContaining('Apple M6'), recorded: '2026-11-30', workloadMs: 215 });
    expect(PROFILE_TOLERANCE).toBe(0.15);
    expect(CORRECTIONS).toBe(2);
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
    expect(profile).toEqual({ target: 4, referenceMs: 215, targetMs: 860, hostMs: 430, rates: [2], rate: 2, verifiedMs: 860, ratio: 1, calibrated: true });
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
    expect(await calibrate(1, asItIs)).toEqual({ target: 1, referenceMs: 215, targetMs: 215, hostMs: 300, rates: [], rate: 1, verifiedMs: null, ratio: 300 / 215, calibrated: false });
    expect(asItIs.set).toEqual([]);
  });

  it('a run whose profile was refused is refused: the bench exits 2, and its line says why', async () => {
    const printed = [];
    const said = [];
    const refusal = "slower than the profile: the workload took 900 ms at full speed, more than the profile's 860 ms, 4 times the reference's 215 ms";
    const code = await main(['--runs', '1'], {
      runOne: async () => ({ raw: {}, errors: [], profile: { refused: refusal } }),
      measure: async () => ({ picker: { bytes: 1, gzip: 1 }, listOnly: { bytes: 1, gzip: 1 }, entries: {} }),
      serveSite: async () => ({ origin: 'http://127.0.0.1:1', close: async () => undefined }),
      print: (line) => printed.push(JSON.parse(line)),
      say: (text) => said.push(text),
    });
    expect(code).toBe(2);
    expect(printed[0].refused).toEqual([refusal]);
    expect(printed[0].profile).toEqual({ refused: refusal });
    expect(measuresOf({ profileRefused: refusal }).refused).toEqual([refusal]);
  });
});
