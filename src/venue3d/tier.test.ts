// The frame watch: a device too slow for its tier is moved down, by the
// median time of the first frames it draws while something moves.

import { describe, expect, it } from 'vitest';
import { createFrameWatch } from './tier';

/** Hands a watch frames of these times, each while moving. */
function moving(watch: { frame(ms: number, moving: boolean): void }, times: readonly number[]): void {
  for (const ms of times) watch.frame(ms, true);
}
const many = (count: number, ms: number): number[] => Array.from({ length: count }, () => ms);

describe('the frame watch', () => {
  it('the median of the first 60 moving frames over 24 ms moves full to lite; over 40 ms on lite says off', () => {
    const changes: string[] = [];
    const watch = createFrameWatch((to) => changes.push(to));
    expect(watch.tier()).toBe('full');
    // Frames while nothing moves count for nothing, however slow.
    for (let k = 0; k < 200; k += 1) watch.frame(100, false);
    // 59 moving frames: no judgement yet. The 60th makes 30 of 20 ms and 30 of 30 ms: a median of 25 ms.
    moving(watch, [...many(30, 20), ...many(29, 30)]);
    expect(changes).toEqual([]);
    moving(watch, [30]);
    expect(changes).toEqual(['lite']);
    expect(watch.tier()).toBe('lite');
    // On lite, the next 60 moving frames are judged by 40 ms: a median of 45 ms says off, once.
    moving(watch, [...many(30, 40), ...many(29, 50)]);
    expect(changes).toEqual(['lite']);
    moving(watch, [50]);
    expect(changes).toEqual(['lite', 'off']);
    moving(watch, many(120, 100));
    expect(changes).toEqual(['lite', 'off']);

    // A median of exactly 24 ms keeps full, and nothing is judged after the first 60.
    const steady: string[] = [];
    const fast = createFrameWatch((to) => steady.push(to));
    moving(fast, many(60, 24));
    moving(fast, many(600, 100));
    expect(steady).toEqual([]);
    expect(fast.tier()).toBe('full');

    // A watch that starts on lite judges its first 60 frames by 40 ms: exactly 40 keeps it, 41 says off.
    const kept: string[] = [];
    moving(createFrameWatch((to) => kept.push(to), 'lite'), many(60, 40));
    expect(kept).toEqual([]);
    const off: string[] = [];
    const slow = createFrameWatch((to) => off.push(to), 'lite');
    expect(slow.tier()).toBe('lite');
    moving(slow, many(60, 41));
    expect(off).toEqual(['off']);
  });

  it('says whether it still judges: until a tier is kept or 3D is off, and again on lite after a move from full', () => {
    const kept = createFrameWatch(() => undefined);
    expect(kept.judging()).toBe(true);
    kept.frame(100, false);
    moving(kept, many(59, 16));
    expect(kept.judging()).toBe(true);
    moving(kept, [16]);
    expect(kept.judging()).toBe(false);

    const down = createFrameWatch(() => undefined);
    moving(down, many(60, 30));
    expect([down.tier(), down.judging()]).toEqual(['lite', true]);
    moving(down, many(60, 30));
    expect([down.tier(), down.judging()]).toEqual(['lite', false]);
    const off = createFrameWatch(() => undefined, 'lite');
    moving(off, many(60, 50));
    expect(off.judging()).toBe(false);
  });
});
