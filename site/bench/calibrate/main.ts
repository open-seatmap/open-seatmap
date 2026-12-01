// The page the benchmark sets its profile on: the workload, and nothing else.
// `scripts/bench.mjs` times `window.__benchWorkload` here before the browser
// is slowed and after, and again after the sequence of the benchmark's own
// page (`site/bench/`). No module of the picker, the mock or the samples is
// imported, so no code of the map's runs here: what it might do as it loads
// cannot move the profile, nor hang its timing.

import { workload } from '../workload';

declare global {
  interface Window {
    /** The workload the profile is set by, run `runs` times, its times in milliseconds. */
    __benchWorkload?: (runs: number) => number[];
  }
}

window.__benchWorkload = workload;
