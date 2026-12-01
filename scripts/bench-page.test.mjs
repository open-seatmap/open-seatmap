// How the benchmark's page counts the map's draws and times their work
// (`site/bench/driver.ts`), on a stand-in canvas: a draw counts once in its
// frame, by the call each draw of the map begins with, and nothing else
// counts. The page itself runs in a browser under `npm run bench`.

import { afterEach, describe, expect, it } from 'vitest';
import { isDrawStart, watchDraws } from '../site/bench/driver.ts';

/** A canvas of 378 CSS pixels at a ratio of 2.625, whose context records the transforms it is set. */
function standIn() {
  const calls = [];
  const context = {
    setTransform(...args) {
      calls.push(args);
    },
  };
  const canvas = { width: 992, height: 1507, clientWidth: 378, clientHeight: 574, getContext: () => context };
  return { canvas, context, calls };
}

const RATIO = 992 / 378;
const watches = [];
afterEach(() => {
  for (const watch of watches.splice(0)) watch.stop();
});

/** A watch on a stand-in canvas, with the frame it is in set by hand. */
function watched() {
  const made = standIn();
  const clock = { frame: 0 };
  const watch = watchDraws(made.canvas, () => clock.frame);
  watches.push(watch);
  return { ...made, clock, watch };
}

describe('the draws of the map', () => {
  it('the draw is the call that scales by the canvas pixel ratio, and nothing else', () => {
    expect(isDrawStart([RATIO, 0, 0, RATIO, 0, 0], RATIO)).toBe(true);
    // The map's ratio is that of its box, which may be a fraction of a pixel from the canvas's own.
    expect(isDrawStart([991 / 377.6, 0, 0, 991 / 377.6, 0, 0], RATIO)).toBe(true);
    expect(isDrawStart([1, 0, 0, 1, 0, 0], RATIO)).toBe(false);
    // Within 2% of the ratio, and no further.
    expect(isDrawStart([RATIO * 1.019, 0, 0, RATIO * 1.019, 0, 0], RATIO)).toBe(true);
    expect(isDrawStart([RATIO * 0.981, 0, 0, RATIO * 0.981, 0, 0], RATIO)).toBe(true);
    expect(isDrawStart([RATIO * 1.021, 0, 0, RATIO * 1.021, 0, 0], RATIO)).toBe(false);
    expect(isDrawStart([RATIO * 1.1, 0, 0, RATIO * 1.1, 0, 0], RATIO)).toBe(false);
    expect(isDrawStart([RATIO, 0, 0, RATIO, 10, 0], RATIO)).toBe(false);
    expect(isDrawStart([RATIO, 0, 0, RATIO * 1.5, 0, 0], RATIO)).toBe(false);
    expect(isDrawStart([RATIO, 0.1, 0, RATIO, 0, 0], RATIO)).toBe(false);
    expect(isDrawStart([{ a: RATIO, d: RATIO }], RATIO)).toBe(false);
  });

  it('a draw counts once in its frame, however many times the transform is set in it', () => {
    const { context, calls, clock, watch } = watched();
    clock.frame = 1;
    context.setTransform(RATIO, 0, 0, RATIO, 0, 0);
    context.setTransform(RATIO, 0, 0, RATIO, 0, 0);
    expect(watch.count()).toBe(1);
    clock.frame = 2;
    context.setTransform(RATIO, 0, 0, RATIO, 0, 0);
    expect(watch.count()).toBe(2);
    // Each call still reaches the context.
    expect(calls).toHaveLength(3);
  });

  it('a transform set by anything but a draw does not count', () => {
    const { context, calls, clock, watch } = watched();
    clock.frame = 1;
    context.setTransform(1, 0, 0, 1, 0, 0);
    clock.frame = 2;
    context.setTransform(RATIO, 0, 0, RATIO, 12, 4);
    expect(watch.count()).toBe(0);
    expect(calls).toHaveLength(2);
  });

  it('the work of a drawn frame is timed to the end of its call, and to the first message after it', async () => {
    const { context, clock, watch } = watched();
    const busy = (ms) => {
      const until = performance.now() + ms;
      while (performance.now() < until) {
        // Work.
      }
    };
    clock.frame = 1;
    context.setTransform(RATIO, 0, 0, RATIO, 0, 0);
    // Work in the same call, after the draw began.
    busy(3);
    // The call ends; work after it and before the next message, as a browser renders a frame after its calls.
    await Promise.resolve();
    busy(20);
    await new Promise((resolve) => setTimeout(resolve, 30));
    const { inCall, toRendered } = watch.work(0);
    expect(inCall).toHaveLength(1);
    expect(toRendered).toHaveLength(1);
    expect(inCall[0]).toBeGreaterThanOrEqual(2.9);
    // The work after the call is in the second and not in the first, however late the machine ran either.
    expect(toRendered[0]).toBeGreaterThanOrEqual(inCall[0] + 19.9);
    // From a count on: only the frames drawn since.
    expect(watch.work(1)).toEqual({ inCall: [], toRendered: [] });
  });
});
