// @vitest-environment jsdom
// The benchmark's page (`site/bench/main.ts`) when the picker throws in its
// sequence: the page's own handler catches the exception, and hands it on as
// an exception the page threw, which fails the bench whatever the other
// launches measured. The page runs here as it is, on the built picker, but
// for `createPicker`, which throws; its waits and its frames are stood in for,
// so that nothing waits in real time. The page itself runs in a browser under
// `npm run bench`.

import { expect, it, vi } from 'vitest';
import { decide, exitCodeOf, measuresOf } from './bench-budget.mjs';

const THROWN = 'the picker threw';

vi.mock('open-seatmap/picker', async (importOriginal) => ({
  ...(await importOriginal()),
  createPicker: () => {
    throw new TypeError(THROWN);
  },
}));

vi.mock('../site/bench/driver.ts', async (importOriginal) => ({
  ...(await importOriginal()),
  nextFrame: async () => 0,
  idle: async () => undefined,
  record: async () => ({ frames: [], draws: 0 }),
}));

/** The times of frames that follow one another by `count` intervals of 16.7 ms, from 0. */
const frames = (count) => Array.from({ length: count + 1 }, (_, index) => index * 16.7);

/** A run within the budget everywhere: a still second, three phases of ten seconds at 60 frames a second, a load and a tap. */
const passing = () => {
  const phase = { frames: frames(601), draws: 600 };
  return { load: { ms: 1200 }, phases: { still: { frames: frames(61), draws: 0 }, panSections: phase, panSeats: phase, zoom: phase }, tap: { ms: 40, shown: true } };
};

it('a picker that throws in one launch of three: the page hands the exception it caught as one it threw, its run is not judged, and the bench exits 1', async () => {
  document.body.innerHTML = '<div id="picker"></div><p id="status"></p><table><tbody id="numbers"></tbody></table>';
  await import('../site/bench/main.ts');
  if (document.readyState !== 'complete') window.dispatchEvent(new Event('load'));
  const handed = await window.__benchDone;
  expect(handed).toMatchObject({ error: THROWN, pageErrors: [THROWN] });
  expect(document.getElementById('status')?.textContent).toBe(`The benchmark failed: ${THROWN}`);

  // As the second of four launches, the others within the budget: three runs judged, and none of them is it.
  const raws = [passing(), handed, passing(), passing()];
  expect(measuresOf(handed)).toMatchObject({ threw: [THROWN], judged: false, refused: [] });
  expect(decide(raws)).toMatchObject({ judged: [1, 3, 4], refused: [], verdict: { pass: true, failures: [] } });
  expect(exitCodeOf(raws, { runs: 3 })).toBe(1);
});
