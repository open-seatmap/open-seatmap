// @vitest-environment jsdom
// A rig for the tests of the list: the rig of the store (`../rig.test.ts`), a
// document, and the list mounted in it. A test file by its name, so that no
// build carries it; the one test at its end runs only when this file is the
// one being run.

import { fileURLToPath } from 'node:url';
import { userEvent, type UserEvent } from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';
import { validateChart, type Chart } from '../../format/index';
import { defaultStrings, STRING_KEYS, type PickerStrings } from '../strings';
import { rig, type Rig, type RigOptions } from '../rig.test';
import { mountListView } from './list-view';

export interface ListRig extends Rig {
  container: HTMLElement;
  unmount: () => void;
  user: UserEvent;
  /** What the status region holds. */
  status: () => string;
  /** The button of a seat, by its id. */
  seat: (seatId: string) => HTMLButtonElement;
  /** The button that opens a section, a table, by the start of its name. */
  toggle: (name: string) => HTMLButtonElement;
  /** Opens a section or a table with a click on its heading, and lets its taken seats arrive. */
  open: (name: string) => Promise<void>;
}

const mounted: (() => void)[] = [];

/** A store on the mock, started unless `start` is false, and the list mounted on it in a container of the document. */
export async function listRig(options: RigOptions = {}): Promise<ListRig> {
  const r = await rig(options);
  const container = document.createElement('div');
  document.body.append(container);
  const unmount = mountListView(container, r.store, { adapter: r.window, ...options.picker });
  mounted.push(unmount);
  const user = userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTimeAsync(ms) });
  const seat = (seatId: string): HTMLButtonElement => {
    const found = container.querySelector<HTMLButtonElement>(`button[data-seat="${seatId}"]`);
    if (found === null) throw new Error(`no button for the seat ${seatId}`);
    return found;
  };
  const toggle = (name: string): HTMLButtonElement => {
    const found = [...container.querySelectorAll<HTMLButtonElement>('button[aria-expanded]')].find((button) => (button.getAttribute('aria-label') ?? '').startsWith(name));
    if (found === undefined) throw new Error(`no heading button for ${name}`);
    return found;
  };
  return {
    ...r,
    container,
    unmount,
    user,
    status: () => container.querySelector('[role="status"]')?.textContent ?? '',
    seat,
    toggle,
    open: async (name: string) => {
      await user.click(toggle(name));
      await r.settle();
    },
  };
}

/**
 * The text of an element that is shown: the text of whatever is hidden inside it is left out, and of what is hidden
 * from a screen reader (`aria-hidden`), which the list also hides from the eye.
 */
export function shown(element: Element): string {
  if (element instanceof HTMLElement && (element.hidden || element.getAttribute('aria-hidden') === 'true')) return '';
  return [...element.childNodes].map((node) => (node.nodeType === Node.TEXT_NODE ? (node.textContent ?? '') : node instanceof Element ? shown(node) : '')).join('');
}

/** What the list itself last said in the status region, beside the store's message: each utterance, in order. */
export const said = (r: ListRig): string[] => [...r.container.querySelectorAll('[role="status"] .sp-said > *')].map((line) => line.textContent ?? '');

/**
 * Counts the changes of the status region from now: a screen reader speaks a
 * live region when its content changes, also when a text is put in again.
 */
export function regionChanges(r: ListRig): () => number {
  const region = r.container.querySelector('[role="status"]');
  if (region === null) throw new Error('no status region');
  let count = 0;
  const observer = new MutationObserver((records) => {
    count += records.length;
  });
  observer.observe(region, { childList: true, characterData: true, subtree: true });
  return () => {
    count += observer.takeRecords().length;
    return count;
  };
}

/** Everything the list says beside the store's message from now on, in order, as a screen reader would hear it. */
export function heard(r: ListRig): () => string[] {
  const region = r.container.querySelector('[role="status"]');
  if (region === null) throw new Error('no status region');
  const lines: string[] = [];
  const take = (records: MutationRecord[]): void => {
    for (const record of records) {
      // By the container the lines were put into: a line replaced at once by the next saying is still one heard.
      if (!(record.target instanceof Element) || !record.target.classList.contains('sp-said')) continue;
      for (const node of record.addedNodes) if (node instanceof Element) lines.push(node.textContent ?? '');
    }
  };
  const observer = new MutationObserver(take);
  observer.observe(region, { childList: true, subtree: true });
  return () => {
    take(observer.takeRecords());
    return [...lines];
  };
}

/** The live regions of the list: elements a screen reader speaks of itself. */
export const liveRegions = (container: Element): Element[] => [...container.querySelectorAll('[role="status"], [role="alert"], [role="log"], [aria-live]:not([aria-live="off"])')];

/** Unmounts every list a test mounted, and empties the document. For `afterEach`. */
export function cleanUp(): void {
  for (const unmount of mounted.splice(0)) unmount();
  document.body.replaceChildren();
  vi.useRealTimers();
}

/** A copy of a chart with one row cut to its first seats, for rows of different lengths. The copy is valid, or this throws. */
export function shortened(chart: Chart, rowId: string, seats: number): Chart {
  const made = structuredClone(chart);
  for (const level of made.levels) for (const section of level.sections ?? []) for (const row of section.rows) if (row.id === rowId) row.seats = row.seats.slice(0, seats);
  const problem = validateChart(made)[0];
  if (problem !== undefined) throw new Error(`the shortened chart is not valid: ${problem.rule} at ${problem.path}`);
  return made;
}

/** The text of a key in brackets, followed by the placeholders of its default: no word of the defaults, and every value still shown. */
export function bracketed(): PickerStrings {
  const strings: Record<string, string> = {};
  for (const key of STRING_KEYS) {
    const fallback = defaultStrings[key];
    const holes = typeof fallback === 'string' ? (fallback.match(/\{[A-Za-z0-9_]+\}/g) ?? []) : [];
    strings[key] = [`[${key}]`, ...holes].join(' ');
  }
  return strings as PickerStrings;
}

// Only when this file is the one being run: a file that imports the rig does not get this test with it.
if (expect.getState().testPath === fileURLToPath(import.meta.url)) {
  it('the list rig mounts the list on a started store and unmounts it', async () => {
    const r = await listRig();
    expect(r.container.childElementCount).toBe(1);
    cleanUp();
    expect(r.container.childElementCount).toBe(0);
  });
}
