/** The rules of the budget, each a most: in milliseconds (`…Ms`), in frames (`…Frames`), or as a share (`…SlowShare`). */
export interface Budget {
  readonly loadMs: number;
  readonly panSectionsP95Frames: number;
  readonly panSectionsSlowShare: number;
  readonly panSeatsP95Frames: number;
  readonly panSeatsSlowShare: number;
  readonly zoomP95Frames: number;
  readonly zoomSlowShare: number;
  readonly zoomWorstMs: number;
  readonly tapMs: number;
}
export type Rule = keyof Budget;
/** The phases that are judged. */
export type PhaseName = 'panSections' | 'panSeats' | 'zoom';

/** A phase as the page records it: the time of each frame, from `requestAnimationFrame`, and the frames the map drew in. */
export interface RecordedPhase {
  frames: number[];
  draws: number;
}

/**
 * Why a launch's sequence did not finish: no answer from the page within its time limit, the page crashed, it or
 * its browser closed, it answered no result, or the launch failed otherwise (`UNFINISHED` of `scripts/bench.mjs`).
 */
export type Unfinished = 'timeout' | 'crashed' | 'closed' | 'no-result' | 'failed';

/** What the page records of a run: `window.__benchResult`. `still` is a second in which nothing moved, the vsync's. */
export interface RawRun {
  error?: string;
  /** The exceptions the page threw, where it threw: one its sequence's own handler caught, or one the browser reported. */
  pageErrors?: string[];
  /** Set by `scripts/bench.mjs`: whether the run was on a device (`--cdp`), why its profile was refused, and why its sequence did not finish, where so. */
  cdp?: boolean;
  profileRefused?: string;
  unfinished?: Unfinished;
  load?: { ms: number };
  phases?: Partial<Record<PhaseName | 'still', RecordedPhase>>;
  tap?: { ms?: number; shown: boolean };
}

export interface MeasuredPhase {
  frames: number;
  draws: number;
  lastedMs: number;
  p95Frames: number;
  slowShare: number;
  /** How many of its intervals are one frame, and how many are shorter than `FAST_RATIO` of the vsync. */
  oneFrame: number;
  fast: number;
  medianMs: number;
  p95Ms: number;
  worstMs: number;
  problem?: string;
}

/** How the still second's intervals spread: how many, how many within `STEADY_BAND` of their median, the median, the least and the most. */
export interface StillSpread {
  intervals: number;
  steady: number;
  medianMs: number;
  minMs: number;
  maxMs: number;
}

/** `threw`: the exceptions the page threw; `unfinished`: why its sequence did not finish; `judged`: whether the run is neither refused, thrown nor unfinished, and counts in the medians. */
export type Measures = Record<Rule, number> & { vsyncMs: number; still: StillSpread; phases: Record<PhaseName, MeasuredPhase>; problems: string[]; refused: string[]; threw: string[]; unfinished: string | undefined; judged: boolean };

export interface Verdict {
  pass: boolean;
  failures: Rule[];
}

export const BUDGET: Budget;
export const PHASE_MS: number;
export const DRAWN_SHARE: number;
export const STILL_INTERVALS: number;
export const STEADY_SHARE: number;
export const STEADY_BAND: number;
export const FAST_SHARE: number;
export const FAST_RATIO: number;
export const ONE_FRAME_SHARE: number;
export const HEADLESS_VSYNC_MS: number;
export const PHASES: readonly PhaseName[];
export function percentile(values: readonly number[], p: number): number;
export function intervalsOf(frames: readonly number[]): number[];
export function median(values: readonly number[]): number;
export function vsyncOf(frames: readonly number[]): number;
export function framesIn(interval: number, vsync: number): number;
export function phaseOf(name: string, recorded: RecordedPhase | undefined, vsync: number): MeasuredPhase;
export function measuresOf(raw: RawRun | undefined): Measures;
export function verdictOf(measures: Record<Rule, number>): Verdict;
export function decide(raws: readonly (RawRun | undefined)[]): { runs: Measures[]; judged: number[]; median: Record<Rule, number>; verdict: Verdict; refused: { run: number; reasons: string[] }[] };
export function exitCodeOf(raws: readonly (RawRun | undefined)[], options?: { runs?: number }): 0 | 1 | 2;
