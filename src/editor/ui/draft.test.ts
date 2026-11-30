// The editor's draft: written a while after the last change, through timers
// and a storage it is handed, read back leniently, and never a cause of an
// error, whatever the storage does.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { Chart } from '../../format/index';
import { emptyChart, serializeChart } from '../index';
import { DRAFT_DELAY_MS, DRAFT_KEY, createDraftKeeper, readDraft, storageStore, type DraftTimers } from './draft';

const sample = (name: string): Chart => JSON.parse(readFileSync(new URL(`../../../spec/v1/samples/${name}.chart.json`, import.meta.url), 'utf8')) as Chart;

/** Timers a test moves by hand: each is a callback and when it is due. */
function handTimers(): DraftTimers & { now: number; pending: () => number; advance: (ms: number) => void } {
  let next = 1;
  const due = new Map<number, { at: number; callback: () => void }>();
  const timers = {
    now: 0,
    set(callback: () => void, ms: number): unknown {
      const id = next;
      next += 1;
      due.set(id, { at: timers.now + ms, callback });
      return id;
    },
    clear(handle: unknown): void {
      due.delete(handle as number);
    },
    pending: () => due.size,
    advance(ms: number): void {
      timers.now += ms;
      for (const [id, entry] of [...due]) {
        if (entry.at > timers.now) continue;
        due.delete(id);
        entry.callback();
      }
    },
  };
  return timers;
}

/** A storage in memory, which can be made to throw at each of its calls. */
function memory(throwing: Partial<Record<'getItem' | 'setItem' | 'removeItem', boolean>> = {}): Storage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  const refuse = (): never => {
    throw new DOMException('the storage is not available', 'SecurityError');
  };
  return {
    values,
    get length() {
      return values.size;
    },
    key: (index: number) => [...values.keys()][index] ?? null,
    clear: () => values.clear(),
    getItem: (key: string) => (throwing.getItem === true ? refuse() : (values.get(key) ?? null)),
    setItem: (key: string, value: string) => (throwing.setItem === true ? refuse() : void values.set(key, value)),
    removeItem: (key: string) => (throwing.removeItem === true ? refuse() : void values.delete(key)),
  };
}

describe('the draft keeper', () => {
  it('writes the last chart once, the delay after the last change, under the key', () => {
    const storage = memory();
    const timers = handTimers();
    const keeper = createDraftKeeper(storageStore(() => storage), timers);
    const a = emptyChart('A', 'cm');
    const b = emptyChart('B', 'cm');
    keeper.schedule(a);
    timers.advance(DRAFT_DELAY_MS - 1);
    keeper.schedule(b);
    timers.advance(DRAFT_DELAY_MS - 1);
    expect(storage.values.size).toBe(0);
    timers.advance(1);
    expect([...storage.values]).toEqual([[DRAFT_KEY, serializeChart(b)]]);
    expect(timers.pending()).toBe(0);
  });

  it('writes at once on flush, and nothing on cancel', () => {
    const storage = memory();
    const timers = handTimers();
    const keeper = createDraftKeeper(storageStore(() => storage), timers);
    keeper.schedule(sample('theatre-50'));
    keeper.flush();
    expect(storage.values.get(DRAFT_KEY)).toBe(serializeChart(sample('theatre-50')));
    expect(timers.pending()).toBe(0);
    keeper.schedule(emptyChart('Later', 'cm'));
    keeper.cancel();
    timers.advance(DRAFT_DELAY_MS * 2);
    keeper.flush();
    expect(storage.values.get(DRAFT_KEY)).toBe(serializeChart(sample('theatre-50')));
  });

  it('throws nothing where the storage throws, or cannot be reached', () => {
    const timers = handTimers();
    for (const store of [
      storageStore(() => memory({ getItem: true, setItem: true, removeItem: true })),
      storageStore(() => {
        throw new DOMException('the storage is not available', 'SecurityError');
      }),
      storageStore(() => null),
    ]) {
      expect(store.read()).toBeNull();
      expect(store.write('text')).toBe(false);
      expect(() => store.clear()).not.toThrow();
      const keeper = createDraftKeeper(store, timers);
      keeper.schedule(emptyChart('A', 'cm'));
      expect(() => timers.advance(DRAFT_DELAY_MS)).not.toThrow();
      keeper.schedule(emptyChart('B', 'cm'));
      expect(() => keeper.flush()).not.toThrow();
    }
  });
});

describe('the draft keeper, held and refused', () => {
  it('writes nothing while held, not even on flush, and on resume writes the last chart it was given', () => {
    const storage = memory();
    const timers = handTimers();
    const keeper = createDraftKeeper(storageStore(() => storage), timers);
    keeper.hold();
    keeper.schedule(emptyChart('A', 'cm'));
    timers.advance(DRAFT_DELAY_MS * 2);
    keeper.flush();
    expect(storage.values.size).toBe(0);
    keeper.schedule(emptyChart('B', 'cm'));
    keeper.resume();
    expect(storage.values.size).toBe(0);
    timers.advance(DRAFT_DELAY_MS);
    expect(storage.values.get(DRAFT_KEY)).toBe(serializeChart(emptyChart('B', 'cm')));
    // Resumed with nothing waiting, it writes nothing.
    keeper.hold();
    keeper.resume();
    timers.advance(DRAFT_DELAY_MS);
    expect(storage.values.get(DRAFT_KEY)).toBe(serializeChart(emptyChart('B', 'cm')));
  });

  it('a write refused takes the older draft away and is told, once until a write is kept again', () => {
    const storage = memory();
    const timers = handTimers();
    let refusals = 0;
    const keeper = createDraftKeeper(storageStore(() => storage), timers, { onRefused: () => (refusals += 1) });
    keeper.schedule(emptyChart('Early', 'cm'));
    keeper.flush();
    expect(storage.values.has(DRAFT_KEY)).toBe(true);
    const rules = { setItem: true };
    const full = memory(rules);
    full.values.set(DRAFT_KEY, 'older');
    const refusing = createDraftKeeper(storageStore(() => full), timers, { onRefused: () => (refusals += 1) });
    refusing.schedule(emptyChart('Large', 'cm'));
    refusing.flush();
    expect(full.values.has(DRAFT_KEY)).toBe(false);
    expect(refusals).toBe(1);
    refusing.schedule(emptyChart('Larger', 'cm'));
    refusing.flush();
    expect(refusals).toBe(1);
    // Kept once more, and refused again: told again.
    rules.setItem = false;
    refusing.schedule(emptyChart('Small', 'cm'));
    refusing.flush();
    expect(full.values.has(DRAFT_KEY)).toBe(true);
    rules.setItem = true;
    refusing.schedule(emptyChart('Large again', 'cm'));
    refusing.flush();
    expect(refusals).toBe(2);
    expect(full.values.has(DRAFT_KEY)).toBe(false);
    // A storage that cannot even be reached refuses as well.
    const unreachable = createDraftKeeper(storageStore(() => null), timers, { onRefused: () => (refusals += 1) });
    unreachable.schedule(emptyChart('A', 'cm'));
    unreachable.flush();
    expect(refusals).toBe(3);
  });
});

describe('readDraft', () => {
  it('reads a chart, and one that is still being made', () => {
    expect(readDraft(serializeChart(sample('mixed-floor')))).toEqual(sample('mixed-floor'));
    expect(readDraft(serializeChart(emptyChart('New', 'm')))).toEqual(emptyChart('New', 'm'));
  });

  it('reads nothing from what is not a chart an editor could have made', () => {
    const chart = sample('club-12');
    const broken = (change: (doc: Record<string, unknown>) => void): string => {
      const doc = structuredClone(chart) as unknown as Record<string, unknown>;
      change(doc);
      return JSON.stringify(doc);
    };
    for (const text of [
      null,
      '',
      '{',
      'null',
      '[]',
      '"text"',
      broken((doc) => delete doc.levels),
      broken((doc) => (doc.units = 'ft')),
      broken((doc) => (doc.name = 5)),
      broken((doc) => (doc.categories = [{ id: 'A' }])),
      broken((doc) => ((doc.levels as Record<string, unknown>[])[0] = { id: 'L', name: 'L', sections: [{ id: 'S', name: 'S', defaultCategory: 'A', rows: 'none' }] })),
      broken((doc) => ((doc.levels as Record<string, unknown>[])[0] = { id: 'L', name: 'L', sections: [{ id: 'S', name: 'S', defaultCategory: 'A', rows: [{ id: 'R', label: 'A', seats: [{ id: 'X', label: '1', x: Infinity, y: 0, rank: 1, flags: [] }] }] }] })),
      broken((doc) => ((doc.levels as Record<string, unknown>[])[0] = { id: 'L', name: 'L', shapes: [{ kind: 'stage', points: [[0, 0], [1]] }] })),
      broken((doc) => ((doc.levels as Record<string, unknown>[])[0] = { id: 'L', name: 'L', tables: [{ id: 'T', name: 'T', defaultCategory: 'A', seats: [{ id: 'X', label: '1', x: 0, y: 0, rank: 1 }] }] })),
      broken((doc) => ((doc.levels as Record<string, unknown>[])[0] = { id: 'L', name: 'L', areas: [{ id: 'G', name: 'G', defaultCategory: 'A', capacity: '9', shape: [] }] })),
    ]) {
      expect(readDraft(text), String(text).slice(0, 80)).toBeNull();
    }
  });
});
