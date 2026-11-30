/** The rules of the budget, each a most in milliseconds. */
export interface Budget {
  readonly loadMs: number;
  readonly panSectionsP95Ms: number;
  readonly panSeatsP95Ms: number;
  readonly zoomP95Ms: number;
  readonly zoomWorstMs: number;
  readonly tapMs: number;
}
export type Rule = keyof Budget;
export type PhaseName = 'panSections' | 'panSeats' | 'zoom';

/** A phase as the page records it: the time of each frame, from `requestAnimationFrame`, and the draws of the map in it. */
export interface RecordedPhase {
  frames: number[];
  draws: number;
}

/** What the page records of a run: `window.__benchResult`. */
export interface RawRun {
  error?: string;
  load?: { ms: number };
  phases?: Partial<Record<PhaseName, RecordedPhase>>;
  tap?: { ms?: number; shown: boolean };
}

export interface MeasuredPhase {
  frames: number;
  draws: number;
  lastedMs: number;
  p95Ms: number;
  worstMs: number;
  problem?: string;
}

export type Measures = Record<Rule, number> & { phases: Record<PhaseName, MeasuredPhase>; problems: string[] };

export interface Verdict {
  pass: boolean;
  failures: Rule[];
}

export const BUDGET: Budget;
export const PHASE_MS: number;
export const DRAWN_SHARE: number;
export const PHASES: readonly PhaseName[];
export function percentile(values: readonly number[], p: number): number;
export function intervalsOf(frames: readonly number[]): number[];
export function phaseOf(name: string, recorded: RecordedPhase | undefined): MeasuredPhase;
export function measuresOf(raw: RawRun | undefined): Measures;
export function verdictOf(measures: Record<Rule, number>): Verdict;
export function median(values: readonly number[]): number;
export function decide(raws: readonly (RawRun | undefined)[]): { runs: Measures[]; median: Record<Rule, number>; verdict: Verdict };
