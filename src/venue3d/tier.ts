// The frame watch: whether the device keeps up with the tier the view draws
// at, judged by the median time of the first 60 frames it draws while
// something moves (the opening flight or the buyer's first drag). Over 24 ms
// on the full tier moves the view to lite, and the next 60 moving frames are
// judged again; over 40 ms on lite turns 3D off. A frame drawn while nothing
// moves says nothing of the device and is not counted, and once a tier has
// been judged and kept, nothing more is: `judging()` says whether it still
// judges.

/** How many moving frames a tier is judged by, and the median frame time each tier may take, in milliseconds. */
const FRAMES = 60;
const MOST = { full: 24, lite: 40 } as const;

/** A watch of the frames a view draws, from the tier it starts on, which says once when the device is too slow for it. */
export function createFrameWatch(onChange: (to: 'lite' | 'off') => void, start: 'full' | 'lite' = 'full'): { frame(ms: number, moving: boolean): void; tier(): 'full' | 'lite'; judging(): boolean } {
  let tier = start;
  let times: number[] | null = [];
  return {
    frame(ms, moving) {
      if (times === null || !moving || !Number.isFinite(ms)) return;
      times.push(ms);
      if (times.length < FRAMES) return;
      times.sort((a, b) => a - b);
      const median = ((times[FRAMES / 2 - 1] ?? 0) + (times[FRAMES / 2] ?? 0)) / 2;
      times = null;
      if (median <= MOST[tier]) return;
      if (tier === 'full') {
        tier = 'lite';
        times = [];
        onChange('lite');
      } else onChange('off');
    },
    tier: () => tier,
    judging: () => times !== null,
  };
}
