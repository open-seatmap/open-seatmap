import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import { seatCategory, splitChart, type Chart, type ChartIndex } from '../format/index';
import type { MockService } from '../mock/index';
import { generateArena } from '../samples/arena';
import type { AdapterResult, AvailabilityDocument, Hold, MapDocument, MapState, SeatingAdapter, SectionTakenDocument } from './adapter';
import { clockBase, remainingAt, type ClockBase } from './countdown';
import { newIdempotencyKey } from './ids';
import { takenByOthers } from './list/key';
import { POLL_SECONDS, pollSecondsOf } from './polling';
import { BALCONY, FRESH, HALL, MIXED, T0S, THEATRE, copy, deferred, fresh, ids, ok, override, rig, tampering, without, wrapped, type Rig } from './rig.test';
import { READ_DEADLINE_MS, WRITE_DEADLINE_MS, type PickerState } from './store';
import { defaultTheme } from './theme';

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const SECOND = 1000;
const methods = (calls: { method: string }[]): string[] => calls.map((call) => call.method);

describe('loading: the map, the chart, availability', () => {
  it('it loads the map, the chart and the availability and is ready', async () => {
    const r = await rig({ start: false });
    expect(r.state().status).toBe('loading');
    expect(r.state().selectable).toBe(false);
    expect(r.calls()).toEqual([]);
    const shown: PickerState[] = [];
    r.store.subscribe(() => shown.push(r.state()));
    r.store.start();
    expect(r.state().status).toBe('loading');
    await r.settle();
    // Nobody is shown a map that is ready and has no chart, no map or no counts.
    expect(shown.filter((seen) => seen.status === 'ready').length).toBeGreaterThan(0);
    for (const seen of shown.filter((entry) => entry.status === 'ready')) {
      expect(seen.index).not.toBeNull();
      expect(seen.map).not.toBeNull();
      expect(Object.keys(seen.free)).toHaveLength(2);
      expect(Object.keys(seen.sections)).toHaveLength(2);
      expect(seen.level).toBe('main');
    }
    const state = r.state();
    expect(state.status).toBe('ready');
    expect(state.selectable).toBe(true);
    expect(state.map?.state).toBe('on_sale');
    expect(state.index?.kind).toBe('chart-index');
    expect(Object.keys(state.sections).sort()).toEqual(['S1', 'S2']);
    expect(state.sections.S1?.rows.map((row) => row.label)).toEqual(['A', 'B', 'C']);
    expect(state.free).toEqual({ S1: { A: 30 }, S2: { B: 20 } });
    expect(state.levels).toEqual([{ id: 'main', name: 'Auditorium' }]);
    expect(state.level).toBe('main');
    expect(state.hold).toBeNull();
    expect(state.pending).toEqual({ add: [], remove: [] });
    expect(state.otherHold).toBeNull();
    expect(state.remainingSeconds).toBeNull();
    expect(state.message).toBeNull();
    expect(state.stranded).toEqual([]);
    expect(state.maxSeats).toBe(8);
    expect(state.busy).toBe(false);
    // The map first: the chart is read with it. Then the chart and availability.
    expect(methods(r.calls())[0]).toBe('readMap');
    expect(methods(r.calls()).sort()).toEqual(['readAvailability', 'readChart', 'readMap']);
    expect(r.calls('readChart')[0]?.args[0]).toEqual(copy(state.map));
    expect(r.errors).toEqual([]);
  });

  it('a split chart loads a section only on openSection, and a whole chart never calls readChartSection', async () => {
    const split = await rig({ mock: { split: true } });
    expect(split.state().status).toBe('ready');
    expect(split.state().sections).toEqual({});
    expect(split.calls('readChartSection')).toEqual([]);
    split.store.openSection('S1');
    await split.settle();
    expect(split.calls('readChartSection').map((call) => call.args[1])).toEqual(['S1']);
    expect(split.state().sections.S1?.name).toBe('Stalls');
    expect(split.state().sections.S2).toBeUndefined();
    // What the store holds of the section is what a split of the chart gives.
    expect(split.state().sections.S1).toEqual(splitChart(THEATRE).sections[0]?.section);
    expect(split.state().index).toEqual(splitChart(THEATRE).index);

    const whole = await rig();
    whole.store.openSection('S1');
    whole.store.openSection('S2');
    await whole.settle();
    expect(whole.calls('readChartSection')).toEqual([]);
    expect(whole.calls('readSectionTaken').map((call) => call.args[0])).toEqual(['S1', 'S2']);
    // The model is the same in both cases: the index, and the sections loaded so far.
    expect(whole.state().index).toEqual(split.state().index);
    expect(whole.state().sections.S1).toEqual(split.state().sections.S1);

    vi.useRealTimers();
    // An adapter that can read a section, and answers the chart whole: no section is read one by one.
    const able = await rig({ mock: { split: true }, wrap: (inner) => override(inner, { readChart: () => Promise.resolve({ ok: true, value: THEATRE }) }) });
    expect(Object.keys(able.state().sections).sort()).toEqual(['S1', 'S2']);
    able.store.openSection('S1');
    await able.settle();
    expect(able.calls('readChartSection')).toEqual([]);
    expect(able.calls('readSectionTaken')).toHaveLength(1);
  });

  const index = (): ChartIndex => copy(splitChart(THEATRE).index);
  const hostile: [string, () => unknown][] = [
    ['nothing', () => undefined],
    ['null', () => null],
    ['a number', () => 42],
    ['a text', () => 'chart'],
    ['a list', () => []],
    ['an object that is no chart', () => ({ hello: 'world' })],
    ['a chart whose levels are a text', () => ({ ...copy(THEATRE), levels: 'all of them' })],
    ['a chart with a seat that has no id', () => {
      const chart = copy(THEATRE) as unknown as { levels: { sections: { rows: { seats: Record<string, unknown>[] }[] }[] }[] };
      delete chart.levels[0]?.sections[0]?.rows[0]?.seats[0]?.id;
      return chart;
    }],
    ['an object whose every read throws', () => new Proxy({}, { get: () => { throw new Error('no'); }, ownKeys: () => { throw new Error('no'); }, has: () => { throw new Error('no'); } })],
    ['an index of another version', () => ({ ...index(), schemaVersion: 2 })],
    ['an index whose levels are missing', () => without(index(), 'levels')],
    ['an index with a level that is null', () => ({ ...index(), levels: [null] })],
    ['an index with a section that has no id', () => { const made = index(); delete (made.levels[0]?.sections?.[0] as { id?: string }).id; return made; }],
    ['an index with a section count that is a text', () => { const made = index(); (made.levels[0]?.sections?.[0] as { seatCount: unknown }).seatCount = '30'; return made; }],
    ['an index whose categories are an object', () => ({ ...index(), categories: {} })],
    ['an index with one id twice', () => { const made = index(); const section = made.levels[0]?.sections?.[0]; if (section !== undefined) made.levels[0]?.sections?.push(copy(section)); return made; }],
  ];
  it.each(hostile)('a chart that is not a chart gives status unavailable and nothing is thrown: %s', async (_name, value) => {
    const r = await rig({ mock: { split: true }, wrap: (inner) => override(inner, { readChart: () => Promise.resolve({ ok: true, value: value() } as AdapterResult<Chart>) }) });
    expect(r.state().status).toBe('unavailable');
    expect(r.state().selectable).toBe(false);
    expect(r.state().index).toBeNull();
    expect(r.state().message).toEqual({ key: 'status.unavailable' });
    // It asks no more, and a tap does nothing.
    r.forget();
    r.store.toggleSeat('S1-B-3');
    r.store.openSection('S1');
    await r.advance(10 * SECOND);
    expect(r.calls()).toEqual([]);
  });

  it('an adapter that throws, or whose promise is rejected, is answered as no answer: nothing is thrown', async () => {
    const r = await rig({
      start: false,
      wrap: (inner) => override(inner, { readMap: () => { throw new Error('no'); }, readAvailability: () => Promise.reject(new Error('no')) }),
    });
    r.store.start();
    await r.advance(5 * SECOND);
    expect(r.state().status).toBe('loading');
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
  });

  it('a map answered NOT_FOUND gives status unavailable, and is asked for again five seconds after', async () => {
    const r = await rig({ start: false });
    r.service.failNext('readMap', { ok: false, code: 'NOT_FOUND' });
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    expect(r.state().message).toEqual({ key: 'code.NOT_FOUND' });
    await r.advance(5 * SECOND - 1);
    expect(methods(r.calls())).toEqual(['readMap']);
    await r.advance(1);
    expect(methods(r.calls()).slice(0, 2)).toEqual(['readMap', 'readMap']);
    expect(r.state().status).toBe('ready');
  });

  it('an index from an adapter that cannot read a section gives status unavailable', async () => {
    const r = await rig({ mock: { split: true }, wrap: (inner) => without(inner, 'readChartSection') });
    expect(r.state().status).toBe('unavailable');
  });

  it('a section document that is not that section is not shown, and the section can be asked for again', async () => {
    let answers = 0;
    const r = await rig({
      mock: { split: true },
      wrap: (inner) => override(inner, {
        readChartSection: async (map, sectionId) => {
          answers += 1;
          const result = await inner.readChartSection?.(map, answers === 1 ? 'S2' : sectionId);
          if (answers === 2 && result?.ok === true) return { ok: true, value: { ...result.value, section: { ...result.value.section, rows: 'none' } } } as unknown as typeof result;
          return result ?? { ok: false, code: 'NOT_FOUND' };
        },
      }),
    });
    // The document of another section.
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().sections.S1).toBeUndefined();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    // A document whose rows are no list.
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().sections.S1).toBeUndefined();
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().sections.S1?.id).toBe('S1');
    expect(r.state().status).toBe('ready');
  });

  it('while the documents cannot be had it keeps loading: three sends 400 ms and 1,200 ms apart, the message, then again more slowly', async () => {
    const r = await rig({ start: false });
    for (let count = 0; count < 5; count += 1) r.service.failNext('readMap', { ok: false, code: 'NETWORK' });
    r.store.start();
    await r.settle();
    expect(r.calls('readMap')).toHaveLength(1);
    await r.advance(399);
    expect(r.calls('readMap')).toHaveLength(1);
    await r.advance(1);
    expect(r.calls('readMap')).toHaveLength(2);
    expect(r.state().message).toBeNull();
    await r.advance(1199);
    expect(r.calls('readMap')).toHaveLength(2);
    await r.advance(1);
    expect(r.calls('readMap')).toHaveLength(3);
    expect(r.state().status).toBe('loading');
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    // Then at the interval of the polls, doubled each time and never above the longest.
    await r.advance(POLL_SECONDS.fallback * SECOND - 1);
    expect(r.calls('readMap')).toHaveLength(3);
    await r.advance(1);
    expect(r.calls('readMap')).toHaveLength(4);
    await r.advance(2 * POLL_SECONDS.fallback * SECOND);
    expect(r.calls('readMap')).toHaveLength(5);
    await r.advance(4 * POLL_SECONDS.fallback * SECOND);
    expect(r.calls('readMap')).toHaveLength(6);
    expect(r.state().status).toBe('ready');
    expect(r.state().message).toBeNull();
  });

  it('it is not ready before availability is read: while that cannot be had, it keeps loading', async () => {
    const r = await rig({ start: false });
    r.service.failNext('readAvailability', { ok: false, code: 'SEATING_BUSY' });
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('loading');
    expect(r.state().free).toEqual({});
    await r.advance(400);
    expect(r.state().status).toBe('ready');
    expect(r.state().free.S1).toEqual({ A: 30 });
    // What was read is not read again for it.
    expect(methods(r.calls()).sort()).toEqual(['readAvailability', 'readAvailability', 'readChart', 'readMap']);
  });

  it('a read that is not answered within the deadline counts as no answer, and the deadline is an option', async () => {
    expect(READ_DEADLINE_MS).toBe(10_000);
    const hung = deferred<AdapterResult<MapDocument>>();
    let reads = 0;
    const r = await rig({
      start: false,
      picker: { readDeadlineMs: 3000 },
      wrap: (inner) => override(inner, { readMap: () => ((reads += 1) === 1 ? hung.promise : inner.readMap()) }),
    });
    r.store.start();
    await r.advance(2999);
    expect(reads).toBe(1);
    await r.advance(1 + 400);
    expect(reads).toBe(2);
    expect(r.state().status).toBe('ready');
  });
});

describe('levels', () => {
  it('on balcony-2-levels the state has the two levels in order, with level stalls first', async () => {
    const r = await rig({ chart: BALCONY });
    expect(r.state().levels).toEqual([{ id: 'stalls', name: 'Stalls' }, { id: 'balcony', name: 'Balcony' }]);
    expect(r.state().level).toBe('stalls');
  });

  it('setLevel(\'balcony\') changes level and sends nothing; setLevel of an unknown id changes nothing', async () => {
    const r = await rig({ chart: BALCONY });
    r.forget();
    r.store.setLevel('balcony');
    expect(r.state().level).toBe('balcony');
    const before = r.state();
    r.store.setLevel('roof');
    r.store.setLevel('constructor');
    r.store.setLevel(7 as unknown as string);
    expect(r.state()).toBe(before);
    await r.settle();
    expect(r.calls()).toEqual([]);
  });

  it('a hold with a seat on each level survives setLevel', async () => {
    const r = await rig({ chart: BALCONY });
    r.store.toggleSeat('SL-A-3');
    r.store.toggleSeat('BL-A-1');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['BL-A-1', 'SL-A-3']);
    const hold = r.state().hold;
    r.forget();
    r.store.setLevel('balcony');
    r.store.setLevel('stalls');
    await r.settle();
    expect(r.state().hold).toBe(hold);
    expect(r.holdCalls()).toEqual([]);
  });
});

describe('the focused seat and the highlighted category', () => {
  it('focusSeat and setHighlight publish focused and highlight; a seat that joins the hold leaves focus', async () => {
    const r = await rig();
    // The store sets both from the start.
    expect(r.state().focused).toBeNull();
    expect(r.state().highlight).toBeNull();
    r.forget();
    const before = r.notified();
    r.store.focusSeat('S1-C-1');
    expect(r.state().focused).toBe('S1-C-1');
    r.store.setHighlight('A');
    expect(r.state().highlight).toBe('A');
    expect(r.notified()).toBe(before + 2);
    // What did not change is the same object as before.
    const focusedNow = r.state();
    r.store.focusSeat('S1-C-1');
    r.store.setHighlight('A');
    expect(r.state()).toBe(focusedNow);
    // A taken seat is focused too: a host shows what it is, and that it is taken.
    r.store.openSection('S1');
    await r.settle();
    r.service.takeAsOther(['S1-C-9']);
    await r.advance(2 * SECOND);
    await r.settle();
    expect(r.state().taken.S1?.has('S1-C-9')).toBe(true);
    r.store.focusSeat('S1-C-9');
    expect(r.state().focused).toBe('S1-C-9');
    r.store.focusSeat('S1-C-1');
    // Nothing of either is sent.
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    // The seat joins the hold: the focus goes with it, and the highlight stays.
    r.store.toggleSeat('S1-C-1');
    expect(r.state().pending.add).toEqual(['S1-C-1']);
    expect(r.state().focused).toBe('S1-C-1');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.state().focused).toBeNull();
    expect(r.state().highlight).toBe('A');
    // A seat already held keeps the focus it is given, and a seat held already does not take it from another.
    r.store.focusSeat('S1-C-1');
    expect(r.state().focused).toBe('S1-C-1');
    r.store.focusSeat('S1-C-2');
    r.store.toggleSeat('S1-C-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-C-1', 'S1-C-3']);
    expect(r.state().focused).toBe('S1-C-2');
    // null clears each.
    r.store.focusSeat(null);
    r.store.setHighlight(null);
    expect(r.state().focused).toBeNull();
    expect(r.state().highlight).toBeNull();
  });

  it('setHighlight of a category the map does not have changes nothing; stop() clears focus', async () => {
    const r = await rig();
    r.store.setHighlight('B');
    r.store.focusSeat('S2-D-1');
    expect(r.state().focused).toBe('S2-D-1');
    const before = r.state();
    for (const id of ['Z', 'constructor', '__proto__', '', 7 as unknown as string, undefined as unknown as string]) r.store.setHighlight(id);
    expect(r.state()).toBe(before);
    expect(r.state().highlight).toBe('B');
    r.store.stop();
    expect(r.state().focused).toBeNull();
  });

  it('focusSeat keeps only a seat of a loaded section, and a move to another level clears it', async () => {
    const split = await rig({ mock: { split: true } });
    // No section of a split chart is loaded until it is opened.
    const before = split.state();
    for (const id of ['S1-C-1', 'nowhere', 'constructor', 7 as unknown as string]) split.store.focusSeat(id);
    expect(split.state()).toBe(before);
    split.store.openSection('S1');
    await split.settle();
    split.store.focusSeat('S1-C-1');
    expect(split.state().focused).toBe('S1-C-1');
    const r = await rig({ chart: BALCONY });
    r.store.focusSeat('SL-A-3');
    expect(r.state().focused).toBe('SL-A-3');
    // The level shown again: the focus stays.
    r.store.setLevel('stalls');
    expect(r.state().focused).toBe('SL-A-3');
    r.store.setLevel('balcony');
    expect(r.state().level).toBe('balcony');
    expect(r.state().focused).toBeNull();
  });
});

describe('view-only: whenever the state of the map is not on_sale', () => {
  it('selectable is false for paused_holds and for an unknown state', async () => {
    for (const state of ['paused_holds', 'paused_admissions', 'paused_payments', 'closed', 'on_sale_soon', 'ON_SALE', 'constructor']) {
      const r = await rig({ start: false });
      r.service.setState(state as MapState);
      r.store.start();
      await r.settle();
      expect(r.state().status).toBe('ready');
      expect(r.state().map?.state).toBe(state);
      expect(r.state().selectable).toBe(false);
      // A tap makes no call.
      r.store.toggleSeat('S1-B-3');
      r.store.requestBestAvailable('A', 2);
      await r.settle();
      expect(r.holdCalls()).toEqual([]);
      vi.useRealTimers();
    }
  });

  it('each state has a message of its own, and a state the picker does not know has the general one', async () => {
    const texts: [string, string][] = [
      ['paused_admissions', 'state.paused_admissions'],
      ['paused_holds', 'state.paused_holds'],
      ['paused_payments', 'state.paused_payments'],
      ['closed', 'state.closed'],
      ['later', 'status.viewOnly'],
    ];
    for (const [state, key] of texts) {
      const r = await rig({ start: false });
      r.service.setState(state as MapState);
      r.store.start();
      await r.settle();
      expect(r.state().message).toEqual({ key });
      vi.useRealTimers();
    }
  });

  it('the map going off sale makes the picker view-only at the next read of the map, and a hold can still be released', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().hold).not.toBeNull();
    r.service.setState('paused_holds');
    await r.advance(3 * POLL_SECONDS.fallback * SECOND);
    expect(r.state().selectable).toBe(false);
    expect(r.state().message).toEqual({ key: 'state.paused_holds' });
    expect(r.state().hold).not.toBeNull();
    r.forget();
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    await r.store.releaseHold();
    expect(methods(r.holdCalls())).toEqual(['releaseHold']);
    expect(r.state().hold).toBeNull();
    // Back on sale: selectable again, and the message goes.
    r.service.setState('on_sale');
    await r.advance(3 * POLL_SECONDS.fallback * SECOND);
    expect(r.state().selectable).toBe(true);
    expect(r.state().message).toBeNull();
  });

  it('mode view makes no hold call', async () => {
    const r = await rig({
      picker: { mode: 'view' },
      setup: async (service) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S1-C-1'] }, fresh())).holdId }),
    });
    expect(r.state().status).toBe('ready');
    expect(r.state().selectable).toBe(false);
    r.forget();
    r.store.toggleSeat('S1-B-3');
    r.store.requestBestAvailable('A', 2);
    r.store.requestPlaces('GA1', 2);
    await r.store.releaseHold();
    await r.store.releaseOtherHold();
    await r.advance(10 * SECOND);
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    // It is a map all the same: it reads the documents.
    expect(r.calls('readAvailability').length).toBeGreaterThan(1);
  });
});

describe('polling', () => {
  it('POLL_SECONDS is 1, 30 and 2 and is what the clamp uses', () => {
    expect(POLL_SECONDS).toEqual({ min: 1, max: 30, fallback: 2 });
    expect(Object.isFrozen(POLL_SECONDS)).toBe(true);
    expect(pollSecondsOf(POLL_SECONDS.min)).toBe(1);
    expect(pollSecondsOf(POLL_SECONDS.max)).toBe(30);
    expect(pollSecondsOf(POLL_SECONDS.min - 0.001)).toBe(POLL_SECONDS.fallback);
    expect(pollSecondsOf(POLL_SECONDS.max + 0.001)).toBe(POLL_SECONDS.fallback);
    expect(pollSecondsOf(1.5)).toBe(1.5);
    for (const value of [undefined, null, 0, -5, 31, '2', '30', Number.NaN, Number.POSITIVE_INFINITY, [5], {}, true]) expect(pollSecondsOf(value)).toBe(2);
  });

  const withPoll = (pollSeconds: unknown) =>
    rig({
      wrap: (inner) => override(inner, {
        readMap: async () => {
          const result = await inner.readMap();
          if (!result.ok) return result;
          const rest = without(result.value, 'pollSeconds');
          return { ok: true, value: (pollSeconds === undefined ? rest : { ...rest, pollSeconds }) as MapDocument };
        },
      }),
    });

  it('pollSeconds of undefined, 0, 31 and "2" is 2, and 30 stays 30', async () => {
    for (const value of [undefined, 0, 31, '2', Number.NaN, -1, null]) {
      const r = await withPoll(value);
      expect(r.state().status).toBe('ready');
      r.forget();
      await r.advance(1999);
      expect(r.calls('readAvailability')).toHaveLength(0);
      await r.advance(1);
      expect(r.calls('readAvailability')).toHaveLength(1);
      await r.advance(2000);
      expect(r.calls('readAvailability')).toHaveLength(2);
      vi.useRealTimers();
    }
    const slow = await withPoll(30);
    slow.forget();
    await slow.advance(29_999);
    expect(slow.calls('readAvailability')).toHaveLength(0);
    await slow.advance(1);
    expect(slow.calls('readAvailability')).toHaveLength(1);
    vi.useRealTimers();
    const quick = await withPoll(1);
    quick.forget();
    await quick.advance(3000);
    expect(quick.calls('readAvailability')).toHaveLength(3);
  });

  it('availability is read every pollSeconds and the map every third poll', async () => {
    const r = await rig();
    r.forget();
    await r.advance(2000);
    expect(methods(r.calls())).toEqual(['readAvailability']);
    await r.advance(2000);
    expect(methods(r.calls())).toEqual(['readAvailability', 'readAvailability']);
    await r.advance(2000);
    expect(methods(r.calls()).sort()).toEqual(['readAvailability', 'readAvailability', 'readAvailability', 'readMap']);
    await r.advance(12_000);
    expect(r.calls('readAvailability')).toHaveLength(9);
    expect(r.calls('readMap')).toHaveLength(3);
    expect(r.calls('readChart')).toHaveLength(0);
    expect(r.holdCalls()).toEqual([]);
  });

  it('nothing is read while hidden and one read follows at once on visible', async () => {
    const r = await rig();
    r.store.openSection('S1');
    await r.settle();
    r.forget();
    r.store.setVisible(false);
    r.service.takeAsOther(['S1-C-9']);
    await r.advance(60 * SECOND);
    expect(r.calls()).toEqual([]);
    r.store.setVisible(true);
    await r.settle();
    // One read of availability, and one of the map: the sale may have closed while nobody looked.
    expect(methods(r.calls())[0]).toBe('readAvailability');
    expect(r.calls('readAvailability')).toHaveLength(1);
    expect(r.calls('readMap')).toHaveLength(1);
    // The section's v changed while it was hidden, so its document is read as soon as availability says so.
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    expect(r.state().taken.S1?.has('S1-C-9')).toBe(true);
    // The interval starts again from the moment it became visible.
    r.forget();
    await r.advance(1999);
    expect(r.calls()).toEqual([]);
    await r.advance(1);
    expect(r.calls('readAvailability')).toHaveLength(1);
    // Hidden twice, visible twice: one read each time, and still one timer.
    r.store.setVisible(true);
    r.store.setVisible(false);
    r.store.setVisible(false);
    r.forget();
    r.store.setVisible(true);
    r.store.setVisible(true);
    await r.advance(2000);
    expect(r.calls('readAvailability')).toHaveLength(2);
  });

  it('a store that is started while hidden reads nothing until it is visible', async () => {
    const r = await rig({ start: false });
    r.store.setVisible(false);
    r.store.start();
    await r.advance(30 * SECOND);
    expect(r.calls()).toEqual([]);
    expect(r.state().status).toBe('loading');
    r.store.setVisible(true);
    await r.settle();
    expect(r.state().status).toBe('ready');
  });

  it('a section is read again only after its v changed and pollSeconds passed, and without v only after its free counts changed', async () => {
    const r = await rig();
    await r.advance(1000);
    r.store.openSection('S1');
    await r.settle();
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    expect(r.state().taken.S1?.size).toBe(0);
    // Nothing changes: the section is not read again, however long.
    await r.advance(20 * SECOND);
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    // Its v changes 500 ms before a poll that comes 1,000 ms after the section's last read: too soon.
    r.forget();
    r.store.closeSection('S1');
    r.store.openSection('S1');
    await r.settle();
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    r.service.takeAsOther(['S1-B-5']);
    await r.advance(1000);
    expect(r.calls('readAvailability')).toHaveLength(1);
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(false);
    // The poll after: pollSeconds have passed since its last read.
    await r.advance(2000);
    expect(r.calls('readSectionTaken')).toHaveLength(2);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
    // A section that is not open is not read, whatever changes.
    r.forget();
    r.service.takeAsOther(['S2-D-5']);
    await r.advance(10 * SECOND);
    expect(r.calls('readSectionTaken')).toEqual([]);

    vi.useRealTimers();
    // One seat is given up and another taken between two polls: the free counts are what they were, and v is not.
    const swap = await rig();
    const theirs = ok(await swap.other.createHold({ seats: ['S1-B-5'] }, fresh()));
    await swap.advance(2000);
    swap.store.openSection('S1');
    await swap.settle();
    expect([...(swap.state().taken.S1 ?? [])]).toEqual(['S1-B-5']);
    ok(await swap.other.changeHold(theirs.holdId, { version: 0, add: { seats: ['S1-B-6'] } }, fresh()));
    ok(await swap.other.changeHold(theirs.holdId, { version: 1, remove: { seats: ['S1-B-5'] } }, fresh()));
    const counts = swap.state().free.S1;
    await swap.advance(2000);
    expect(swap.state().free.S1).toBe(counts);
    expect(swap.calls('readSectionTaken')).toHaveLength(2);
    expect([...(swap.state().taken.S1 ?? [])]).toEqual(['S1-B-6']);

    vi.useRealTimers();
    // Without v, in availability and in the section's document: only the free counts say that something changed.
    const strip = <T extends { v?: string }>(entry: T): T => without(entry, 'v') as T;
    const plain = await rig({
      wrap: (inner) => override(inner, {
        readAvailability: async () => {
          const result = await inner.readAvailability();
          return result.ok ? { ok: true, value: { sections: Object.fromEntries(Object.entries(result.value.sections).map(([id, entry]) => [id, strip(entry)])) } } : result;
        },
        readSectionTaken: async (sectionId) => {
          const result = await inner.readSectionTaken(sectionId);
          return result.ok ? { ok: true, value: strip(result.value) } : result;
        },
      }),
    });
    plain.store.openSection('S1');
    await plain.settle();
    expect(plain.calls('readSectionTaken')).toHaveLength(1);
    await plain.advance(20 * SECOND);
    expect(plain.calls('readSectionTaken')).toHaveLength(1);
    plain.service.takeAsOther(['S1-B-5']);
    await plain.advance(2000);
    expect(plain.calls('readSectionTaken')).toHaveLength(2);
    expect(plain.state().taken.S1?.has('S1-B-5')).toBe(true);
    await plain.advance(20 * SECOND);
    expect(plain.calls('readSectionTaken')).toHaveLength(2);
  });

  it("a section is read again where availability gives it a v other than its document's own: a document asked for while availability still said what it said before another buyer's hold, answered with that hold, is read again once the hold is given up and availability's v goes back to what it was when the document was asked for", async () => {
    const r = await rig({ mock: { lifetimesMs: FRESH } });
    r.store.openSection('S1');
    await r.settle();
    await r.advance(2 * SECOND);
    // Another buyer holds a seat, and the stalls are closed and opened again before the next poll: their document is
    // asked for while availability still gives the v of before that hold, and lists the seat.
    const theirs = ok(await r.direct(r.other.createHold({ seats: ['S1-B-3'] }, fresh())));
    r.store.closeSection('S1');
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    // The other buyer gives it up: availability's v is what it was when that document was asked for, and not the
    // document's own.
    ok(await r.direct(r.other.releaseHold(theirs.holdId, fresh())));
    r.forget();
    const shown: boolean[] = [];
    for (let k = 0; k < 10; k += 1) {
      await r.advance(2 * SECOND);
      shown.push(r.state().taken.S1?.has('S1-B-3') === true);
    }
    expect(shown).toEqual(shown.map(() => false));
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    ok(await r.direct(r.other.createHold({ seats: ['S1-B-3'] }, fresh())));
  });

  it('an availability answer that resolves after a newer one is dropped', async () => {
    const hung = deferred<AdapterResult<AvailabilityDocument>>();
    let reads = 0;
    const r = await rig({
      picker: { readDeadlineMs: 3000 },
      wrap: (inner) => override(inner, { readAvailability: () => ((reads += 1) === 2 ? hung.promise : inner.readAvailability()) }),
    });
    const old = ok(await r.other.readAvailability());
    expect(old.sections.S1?.free).toEqual({ A: 30 });
    // The second read hangs. While it does, no other is sent, until its deadline has passed.
    await r.advance(2000);
    expect(reads).toBe(2);
    r.service.takeAsOther(['S1-B-5']);
    await r.advance(2000);
    expect(reads).toBe(2);
    expect(r.state().free.S1).toEqual({ A: 30 });
    await r.advance(2000);
    expect(reads).toBe(3);
    expect(r.state().free.S1).toEqual({ A: 29 });
    const settled = r.state();
    // Now the old one arrives.
    hung.resolve({ ok: true, value: old });
    await r.settle();
    expect(r.state().free.S1).toEqual({ A: 29 });
    expect(r.state()).toBe(settled);
  });

  it('a late answer is taken when no newer one was applied: it is the newest there is', async () => {
    const hung = deferred<AdapterResult<AvailabilityDocument>>();
    let reads = 0;
    const r = await rig({
      picker: { readDeadlineMs: 3000 },
      wrap: (inner) => override(inner, { readAvailability: () => ((reads += 1) === 2 ? hung.promise : inner.readAvailability()) }),
    });
    await r.advance(2000);
    r.service.takeAsOther(['S1-B-5']);
    const newer = ok(await r.other.readAvailability());
    await r.advance(3000);
    hung.resolve({ ok: true, value: newer });
    await r.settle();
    expect(r.state().free.S1).toEqual({ A: 29 });
  });

  it('a section answer for a closed section is dropped', async () => {
    const taken = deferred<AdapterResult<SectionTakenDocument>>();
    const r = await rig({ wrap: (inner) => override(inner, { readSectionTaken: () => taken.promise }) });
    r.store.openSection('S1');
    r.store.closeSection('S1');
    const before = r.state();
    taken.resolve({ ok: true, value: { v: 'x', taken: ['S1-B-5'] } });
    await r.settle();
    expect(r.state().taken.S1).toBeUndefined();
    expect(r.state()).toBe(before);

    vi.useRealTimers();
    // A refusal for a section the buyer has left is dropped like any other answer for it.
    const refused = deferred<AdapterResult<SectionTakenDocument>>();
    const left = await rig({ wrap: (inner) => override(inner, { readSectionTaken: () => refused.promise }) });
    left.store.openSection('S1');
    left.store.closeSection('S1');
    refused.resolve({ ok: false, code: 'ORIGIN_REFUSED' });
    await left.settle();
    expect(left.state().status).toBe('ready');
    expect(left.errors).toEqual([]);

    vi.useRealTimers();
    // The same for the section of a split chart: the document of a section the buyer has left is not kept.
    const section = deferred<void>();
    const split = await rig({
      mock: { split: true },
      wrap: (inner) => override(inner, { readChartSection: async (map, id) => { await section.promise; return inner.readChartSection?.(map, id) ?? { ok: false, code: 'NOT_FOUND' }; } }),
    });
    split.store.openSection('S1');
    await split.settle();
    split.store.closeSection('S1');
    section.resolve();
    await split.settle();
    expect(split.state().sections.S1).toBeUndefined();
    expect(split.state().taken.S1).toBeUndefined();
    // And of two answers for one section, opened, closed and opened again, the older is dropped.
    split.store.openSection('S1');
    await split.settle();
    expect(split.state().sections.S1?.id).toBe('S1');
  });

  it('closeSection frees what openSection took, and a section that is opened again is read again', async () => {
    const r = await rig({ mock: { split: true } });
    const empty = r.state();
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().sections.S1).toBeDefined();
    expect(r.state().taken.S1).toBeDefined();
    r.store.closeSection('S1');
    expect(r.state().sections).toEqual({});
    expect(r.state().taken).toEqual({});
    expect(Object.keys(r.state().sections)).toEqual(Object.keys(empty.sections));
    // A seat of a section that is not loaded is no seat the store knows: a tap makes no call.
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    r.forget();
    r.store.openSection('S1');
    await r.settle();
    expect(methods(r.calls()).sort()).toEqual(['readChartSection', 'readSectionTaken']);
    // Closing what is not open, opening what is open, and an id the chart does not have: nothing.
    r.forget();
    r.store.openSection('S1');
    r.store.closeSection('S2');
    r.store.openSection('nowhere');
    r.store.openSection('constructor');
    r.store.closeSection('nowhere');
    await r.settle();
    expect(r.calls()).toEqual([]);
  });

  it('a standing area has no document of taken seats and is never asked for one; a table is', async () => {
    const r = await rig({ chart: MIXED });
    r.store.openSection('GA1');
    r.store.openSection('T2');
    await r.settle();
    expect(r.calls('readSectionTaken').map((call) => call.args[0])).toEqual(['T2']);
    expect(r.state().taken.T2?.size).toBe(0);
    expect(r.state().free.GA1).toEqual({ C: 150 });
  });

  it('availability that has not changed changes no state, and one changed section keeps the others as they were', async () => {
    const r = await rig();
    const before = r.state();
    await r.advance(10 * SECOND);
    expect(r.state()).toBe(before);
    r.service.takeAsOther(['S1-B-5']);
    await r.advance(2000);
    expect(r.state().free.S1).toEqual({ A: 29 });
    expect(r.state().free.S2).toBe(before.free.S2);
    expect(r.state().index).toBe(before.index);
    expect(r.state().sections).toBe(before.sections);
  });

  it('a new chartHash makes the picker read the chart again', async () => {
    const next = copy(THEATRE);
    next.name = 'Another Theatre';
    if (next.levels[0] !== undefined) next.levels[0].name = 'Hall';
    let changed = false;
    const r = await rig({
      wrap: (inner) => override(inner, {
        readMap: async () => {
          const result = await inner.readMap();
          return result.ok && changed ? { ok: true, value: { ...result.value, chartHash: 'f'.repeat(64) } } : result;
        },
        readChart: async (map) => {
          const result = await inner.readChart(map);
          return result.ok && changed ? { ok: true, value: next } : result;
        },
      }),
    });
    expect(r.state().levels[0]?.name).toBe('Auditorium');
    changed = true;
    await r.advance(6000);
    expect(r.calls('readChart')).toHaveLength(2);
    expect(r.state().index?.name).toBe('Another Theatre');
    expect(r.state().levels[0]?.name).toBe('Hall');
    expect(r.state().status).toBe('ready');
    // The same hash again: the chart is not read again.
    await r.advance(12_000);
    expect(r.calls('readChart')).toHaveLength(2);
  });
});

describe('the hold queue', () => {
  it('the first tap creates a hold of one seat with an idempotency key', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-B-3');
    expect(r.state().pending).toEqual({ add: ['S1-B-3'], remove: [] });
    expect(r.state().busy).toBe(true);
    await r.settle();
    expect(r.holdCalls()).toEqual([{ method: 'createHold', args: [{ seats: ['S1-B-3'] }, { idempotencyKey: 'key-1' }] }]);
    const hold = r.state().hold;
    expect(ids(hold)).toEqual(['S1-B-3']);
    expect(hold?.version).toBe(0);
    expect(hold?.seats[0]).toEqual({ seatId: 'S1-B-3', section: 'Stalls', row: 'B', seat: '3', category: 'A' });
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    expect(r.state().busy).toBe(false);
    expect(r.holds).toEqual([hold]);
    expect(r.state().remainingSeconds).toBe(600);
  });

  it('with a limit of 20, ten taps during one in-flight write make exactly one changeHold that adds all ten, and the hold equals the taps', async () => {
    const r = await rig({ mock: { latencyMs: 50, rules: { holdSeconds: 600, maxSeatsPerOrder: 20 } } });
    expect(r.state().maxSeats).toBe(20);
    const seats = ['S1-A-3', 'S1-A-4', 'S1-A-5', 'S1-A-6', 'S1-A-7', 'S1-A-8', 'S1-A-9', 'S1-A-10', 'S1-B-1', 'S1-B-2', 'S1-B-3'];
    r.forget();
    for (const seat of seats) r.store.toggleSeat(seat);
    expect(r.state().pending.add).toEqual(seats);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    await r.advance(50);
    expect(methods(r.holdCalls())).toEqual(['createHold', 'changeHold']);
    expect(r.calls('changeHold')[0]?.args[1]).toEqual({ version: 0, add: { seats: seats.slice(1) } });
    await r.advance(50);
    expect(ids(r.state().hold)).toEqual([...seats].sort());
    expect(r.state().hold?.version).toBe(1);
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    await r.advance(1000);
    expect(methods(r.holdCalls())).toEqual(['createHold', 'changeHold']);
    expect(r.state().message).toBeNull();
    expect(r.errors).toEqual([]);
  });

  it('two additions and one removal made during one write become one removing change and then one adding change', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-1');
    await r.advance(50);
    const holdId = r.state().hold?.holdId;
    r.forget();
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-1');
    expect(r.state().pending).toEqual({ add: ['S1-B-2', 'S1-B-3', 'S1-B-4'], remove: ['S1-B-1'] });
    await r.advance(150);
    expect(r.holdCalls().map((call) => [call.method, call.args[0], call.args[1]])).toEqual([
      ['changeHold', holdId, { version: 0, add: { seats: ['S1-B-2'] } }],
      ['changeHold', holdId, { version: 1, remove: { seats: ['S1-B-1'] } }],
      ['changeHold', holdId, { version: 2, add: { seats: ['S1-B-3', 'S1-B-4'] } }],
    ]);
    expect(ids(r.state().hold)).toEqual(['S1-B-2', 'S1-B-3', 'S1-B-4']);
    expect(r.state().hold?.version).toBe(3);
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    // Each write has a key of its own.
    const keys = r.holdCalls().map((call) => (call.args[2] as { idempotencyKey: string }).idempotencyKey);
    expect(new Set(keys).size).toBe(3);
  });

  it('removing the last seat releases', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    const holdId = r.state().hold?.holdId;
    r.forget();
    r.store.toggleSeat('S1-B-3');
    expect(r.state().pending).toEqual({ add: [], remove: ['S1-B-3'] });
    await r.settle();
    // The hold is read first, in case another window added to it; it is as it was, and so it is released.
    expect(r.holdCalls()).toEqual([
      { method: 'readHold', args: [holdId] },
      { method: 'releaseHold', args: [holdId, { idempotencyKey: 'key-2' }] },
    ]);
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(r.holds[r.holds.length - 1]).toBeNull();
    // The hold, and none: the read before the release changed nothing a host can show.
    expect(r.holds).toHaveLength(2);
  });

  it('a swap of the only seat adds the new one first, so that the hold is never empty', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-1');
    await r.advance(50);
    r.forget();
    r.store.toggleSeat('S1-B-1');
    // The release is on its way already: the new seat waits for it, and makes a new hold.
    r.store.toggleSeat('S1-B-2');
    await r.advance(150);
    expect(methods(r.holdCalls())).toEqual(['readHold', 'releaseHold', 'createHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-2']);
    // Both taps queued behind another write: the addition first, then the removal.
    r.store.toggleSeat('S1-B-3');
    r.forget();
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.advance(200);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 1, add: { seats: ['S1-B-4'] } }, { version: 2, remove: { seats: ['S1-B-2', 'S1-B-3'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
  });

  it('a seat tapped and tapped again before it is sent is never sent, and one tapped again while it is being added is removed after', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-2');
    expect(r.state().pending).toEqual({ add: ['S1-B-1'], remove: [] });
    await r.advance(100);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    // S1-B-3 is in flight when it is tapped again: it is added, and then removed.
    r.forget();
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-3');
    await r.advance(100);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 0, add: { seats: ['S1-B-3'] } }, { version: 1, remove: { seats: ['S1-B-3'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    // And a third tap in flight cancels the second: it stays.
    r.forget();
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-4');
    await r.advance(100);
    expect(r.calls('changeHold')).toHaveLength(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-4']);
  });

  it('a seat that is being removed and is tapped again is added again after', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-B-2');
    await r.advance(100);
    r.forget();
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-2');
    await r.advance(100);
    expect(r.calls('changeHold').map((call) => call.args[1])).toEqual([{ version: 1, remove: { seats: ['S1-B-2'] } }, { version: 2, add: { seats: ['S1-B-2'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2']);
  });

  it('a ninth seat makes no call and sets limit.max', async () => {
    const r = await rig();
    const seats = ['S1-B-1', 'S1-B-2', 'S1-B-3', 'S1-B-4', 'S1-B-5', 'S1-B-6', 'S1-B-7', 'S1-B-8'];
    for (const seat of seats) r.store.toggleSeat(seat);
    await r.settle();
    expect(ids(r.state().hold)).toHaveLength(8);
    r.forget();
    r.store.toggleSeat('S1-B-9');
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 8 } });
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    // Seats that are only waiting to be sent count too: the ninth of nine quick taps is not sent either.
    await r.store.releaseHold();
    r.forget();
    for (const seat of [...seats, 'S1-B-9']) r.store.toggleSeat(seat);
    await r.settle();
    expect(ids(r.state().hold)).toEqual([...seats].sort());
    // Removing one makes room for one.
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-B-9');
    await r.settle();
    expect(ids(r.state().hold)).toHaveLength(8);
    expect(ids(r.state().hold)).toContain('S1-B-9');
  });

  it('maxSeats is the smaller of the option and the map\'s rule, and an option that is no count is not used', async () => {
    expect((await rig({ picker: { maxSeats: 3 } })).state().maxSeats).toBe(3);
    vi.useRealTimers();
    expect((await rig({ picker: { maxSeats: 30 } })).state().maxSeats).toBe(8);
    vi.useRealTimers();
    for (const bad of [0, -1, 2.5, Number.NaN, '3']) {
      expect((await rig({ picker: { maxSeats: bad as number } })).state().maxSeats).toBe(8);
      vi.useRealTimers();
    }
    const r = await rig({ picker: { maxSeats: 2 } });
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2']);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 2 } });
  });

  it('with oneCategoryPerHold a seat of another category makes no call', async () => {
    const r = await rig({ picker: { oneCategoryPerHold: true } });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.forget();
    r.store.toggleSeat('S2-D-1');
    expect(r.state().message).toEqual({ key: 'limit.category' });
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    // The same category is taken, and so is the other one once the hold is given up.
    r.store.toggleSeat('S1-C-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-C-3']);
    expect(r.state().message).toBeNull();
    await r.store.releaseHold();
    r.store.toggleSeat('S2-D-1');
    // Before the first answer: the seat that is on its way says what the category is.
    r.store.toggleSeat('S1-B-3');
    expect(r.state().message).toEqual({ key: 'limit.category' });
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S2-D-1']);

    vi.useRealTimers();
    const free = await rig();
    free.store.toggleSeat('S1-B-3');
    free.store.toggleSeat('S2-D-1');
    await free.settle();
    expect(ids(free.state().hold)).toEqual(['S1-B-3', 'S2-D-1']);
  });

  it('with oneCategoryPerHold a seat is dimmed by the category it is sold in, which a seat or a row may have of its own', async () => {
    const r = await rig({ chart: MIXED, picker: { oneCategoryPerHold: true } });
    // S1-1-3 is in "Row 1", which is P; S1-1-8 in that row is A of its own; S1-2-1 is the section's A.
    r.store.toggleSeat('S1-1-3');
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-2-1');
    r.store.toggleSeat('S1-1-8');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    r.store.toggleSeat('T1-1');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-1-3', 'T1-1']);
  });

  it('where the seller\'s categories are not the chart\'s, the picker cannot tell and leaves the rule to the service', async () => {
    // The service answers a category the chart does not give that seat: what the picker would guess is not to be trusted.
    const r = await rig({
      picker: { oneCategoryPerHold: true },
      wrap: (inner) => {
        const renamed = async (result: Promise<AdapterResult<Hold>>): Promise<AdapterResult<Hold>> => {
          const answer = await result;
          return answer.ok ? { ok: true, value: { ...answer.value, seats: answer.value.seats.map((seat) => ({ ...seat, category: 'evening' })) } } : answer;
        };
        return override(inner, { createHold: (request, options) => renamed(inner.createHold(request, options)), changeHold: (id, request, options) => renamed(inner.changeHold(id, request, options)) });
      },
    });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.store.toggleSeat('S2-D-1');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S2-D-1']);
  });

  it('a seat a document lists as taken, a seat the chart does not have, and a seat of a section that is not loaded make no call', async () => {
    const r = await rig();
    r.service.takeAsOther(['S1-B-5']);
    r.store.openSection('S1');
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-B-5');
    r.store.toggleSeat('Z9');
    r.store.toggleSeat('constructor');
    r.store.toggleSeat(undefined as unknown as string);
    await r.settle();
    expect(r.calls()).toEqual([]);
    expect(r.state().pending).toEqual({ add: [], remove: [] });
  });

  it('requestBestAvailable makes a hold of the best seats, and adds to a hold there is', async () => {
    const r = await rig();
    r.forget();
    r.store.requestBestAvailable('A', 2);
    expect(r.state().busy).toBe(true);
    await r.settle();
    expect(r.holdCalls()).toEqual([{ method: 'createHold', args: [{ bestAvailable: { category: 'A', quantity: 2 } }, { idempotencyKey: 'key-1' }] }]);
    expect(r.state().hold?.seats).toHaveLength(2);
    r.forget();
    r.store.requestBestAvailable('B', 3);
    await r.settle();
    expect(r.calls('changeHold')[0]?.args[1]).toEqual({ version: 0, add: { bestAvailable: { category: 'B', quantity: 3 } } });
    expect(r.state().hold?.seats).toHaveLength(5);
    expect(r.state().busy).toBe(false);
  });

  it('requestBestAvailable asks for nothing above the limit, for no category the map does not sell, and never twice at once', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.forget();
    r.store.requestBestAvailable('A', 9);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 8 } });
    r.store.requestBestAvailable('Z', 2);
    r.store.requestBestAvailable('constructor', 2);
    r.store.requestBestAvailable('A', 0);
    r.store.requestBestAvailable('A', 1.5);
    r.store.requestBestAvailable('A', '2' as unknown as number);
    await r.advance(100);
    expect(r.holdCalls()).toEqual([]);
    // A second request while the first is on its way would double it: it is not taken.
    r.store.requestBestAvailable('A', 2);
    r.store.requestBestAvailable('A', 2);
    await r.advance(100);
    r.store.requestBestAvailable('A', 2);
    r.store.requestBestAvailable('A', 2);
    await r.advance(200);
    expect(methods(r.holdCalls())).toEqual(['createHold', 'changeHold']);
    expect(r.state().hold?.seats).toHaveLength(4);
    // Together with what is held: five more than four is above eight.
    r.store.requestBestAvailable('A', 5);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 8 } });
  });

  it('requestPlaces holds that many places of a standing area: the number is the number wanted, not one to add', async () => {
    const r = await rig({ chart: HALL });
    r.forget();
    r.store.requestPlaces('GA1', 2);
    await r.settle();
    expect(r.holdCalls()).toEqual([{ method: 'createHold', args: [{ places: { areaId: 'GA1', quantity: 2 } }, { idempotencyKey: 'key-1' }] }]);
    expect(r.state().hold?.places).toEqual([{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 2 }]);
    // The same number again: nothing to do. Never doubled.
    r.forget();
    r.store.requestPlaces('GA1', 2);
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    r.store.requestPlaces('GA1', 5);
    await r.settle();
    expect(r.calls('changeHold')[0]?.args[1]).toEqual({ version: 0, add: { places: { areaId: 'GA1', quantity: 3 } } });
    r.store.requestPlaces('GA1', 1);
    await r.settle();
    expect(r.calls('changeHold')[1]?.args[1]).toEqual({ version: 1, remove: { places: { areaId: 'GA1', quantity: 4 } } });
    expect(r.state().hold?.places?.[0]?.quantity).toBe(1);
    // With a seat beside them, none of the places is a removal; alone, giving up the last place is a release.
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.forget();
    r.store.requestPlaces('GA1', 0);
    await r.settle();
    expect(r.calls('changeHold')[0]?.args[1]).toEqual({ version: 3, remove: { places: { areaId: 'GA1', quantity: 1 } } });
    expect(r.state().hold?.places).toBeUndefined();
    r.store.requestPlaces('GA1', 3);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().hold?.places?.[0]?.quantity).toBe(3);
    expect(r.state().hold?.seats).toEqual([]);
    r.forget();
    r.store.requestPlaces('GA1', 0);
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['readHold', 'releaseHold']);
    expect(r.state().hold).toBeNull();
  });

  it('requestPlaces takes an area of the chart and a whole number from 0 up, and nothing else', async () => {
    const r = await rig({ chart: HALL });
    r.forget();
    r.store.requestPlaces('S1', 2);
    r.store.requestPlaces('nowhere', 2);
    r.store.requestPlaces('GA1', -1);
    r.store.requestPlaces('GA1', 1.5);
    r.store.requestPlaces('GA1', Number.NaN);
    r.store.requestPlaces('GA1', '2' as unknown as number);
    r.store.requestPlaces('GA1', 0);
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    r.store.requestPlaces('GA1', 9);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 8 } });
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
  });

  it('releaseHold gives up everything, what waits to be sent included, and resolves when it is done', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-1');
    await r.advance(50);
    const holdId = r.state().hold?.holdId;
    r.forget();
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-3');
    let done = false;
    const released = r.store.releaseHold().then(() => {
      done = true;
    });
    expect(r.state().pending.add).toEqual(['S1-B-2']);
    await r.advance(50);
    expect(done).toBe(false);
    await r.advance(50);
    await released;
    expect(done).toBe(true);
    // The write that was in flight is let land; what waited is dropped; then the release.
    expect(r.holdCalls().map((call) => [call.method, call.args[0]])).toEqual([['changeHold', holdId], ['releaseHold', holdId]]);
    expect(r.state().hold).toBeNull();
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    expect(r.state().busy).toBe(false);
    // With no hold it resolves at once and sends nothing.
    r.forget();
    await r.store.releaseHold();
    expect(r.holdCalls()).toEqual([]);
  });

  it('releaseHold while the first hold is being made releases that hold when it comes', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.forget();
    r.store.toggleSeat('S1-B-1');
    const released = r.store.releaseHold();
    await r.advance(100);
    await released;
    expect(methods(r.holdCalls())).toEqual(['createHold', 'releaseHold']);
    expect(r.state().hold).toBeNull();
    expect(ok(await r.direct(r.other.readSectionTaken('S1'))).taken).toEqual([]);
  });

  it('a write that is not answered within its deadline is given up and sent again with the same key, and its late answer changes nothing', async () => {
    expect(WRITE_DEADLINE_MS).toBe(15_000);
    const first = deferred<AdapterResult<Hold>>();
    const signals: (AbortSignal | undefined)[] = [];
    let sends = 0;
    const r = await rig({
      picker: { writeDeadlineMs: 5000 },
      wrap: (inner) => override(inner, {
        createHold: (request, options) => {
          signals.push(options.signal);
          return (sends += 1) === 1 ? first.promise : inner.createHold(request, options);
        },
      }),
    });
    r.store.toggleSeat('S1-B-3');
    await r.advance(4999);
    expect(sends).toBe(1);
    expect(signals[0]?.aborted).toBe(false);
    await r.advance(1);
    // Given up: the adapter is told through the signal, and the resend follows as after any answer that did not come.
    expect(signals[0]?.aborted).toBe(true);
    await r.advance(400);
    expect(sends).toBe(2);
    const hold = r.state().hold;
    expect(ids(hold)).toEqual(['S1-B-3']);
    // The first send's answer arrives at last, with another hold: an older answer does not overwrite a newer one.
    first.resolve({ ok: true, value: { holdId: 'late', state: 'active', version: 4, expiresAt: T0S + 900, now: T0S, seats: [] } });
    await r.settle();
    expect(r.state().hold).toBe(hold);
    expect(r.holds).toEqual([hold]);
  });
});

describe('the countdown', () => {
  it('the countdown reads 600 when this device\'s clock is 90 s ahead of the server\'s', async () => {
    const ahead = await rig({ skewMs: 90 * SECOND });
    ahead.store.toggleSeat('S1-B-3');
    await ahead.settle();
    expect(ahead.state().hold?.expiresAt).toBe(T0S + 600);
    expect(ahead.state().remainingSeconds).toBe(600);
    vi.useRealTimers();
    const behind = await rig({ skewMs: -3600 * SECOND });
    behind.store.toggleSeat('S1-B-3');
    await behind.settle();
    expect(behind.state().remainingSeconds).toBe(600);
  });

  it('it is recomputed from the clock at every tick: a second later it reads 599, and a tick that comes late reads what is left', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    await r.advance(999);
    expect(r.state().remainingSeconds).toBe(600);
    await r.advance(1);
    expect(r.state().remainingSeconds).toBe(599);
    await r.advance(59 * SECOND);
    expect(r.state().remainingSeconds).toBe(540);
    // The device sleeps for 100 s: no timer fires. The next tick does not count one second down.
    vi.setSystemTime(Date.now() + 100 * SECOND);
    await r.advance(1000);
    expect(r.state().remainingSeconds).toBe(439);
  });

  it('after one jump of twelve minutes remainingSeconds is 0, the hold is null, onHoldChange(null) was called once and no release was sent', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    const hold = r.state().hold;
    r.forget();
    vi.setSystemTime(Date.now() + 12 * 60 * SECOND);
    await r.advance(1000);
    expect(r.state().remainingSeconds).toBe(0);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'countdown.ended' });
    expect(r.holds).toEqual([hold, null]);
    await r.advance(10 * SECOND);
    expect(r.holds).toEqual([hold, null]);
    // The service was asked once whether the time is up, and said so. Nothing was released.
    expect(methods(r.holdCalls())).toEqual(['readHold']);
    expect(r.state().remainingSeconds).toBe(0);
    // A new hold has a countdown of its own.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().remainingSeconds).toBe(600);
    expect(methods(r.holdCalls())).toEqual(['readHold', 'createHold']);
  });

  it('the hold ends when its time does, to the second, and not a second before', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    await r.advance(599 * SECOND);
    expect(r.state().remainingSeconds).toBe(1);
    expect(r.state().hold).not.toBeNull();
    await r.advance(999);
    // Whatever makes the state be worked out again in the last second, it reads 1 and the hold is there.
    r.store.setLevel('main');
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().remainingSeconds).toBe(1);
    expect(r.state().hold).not.toBeNull();
    await r.advance(1);
    expect(r.state().remainingSeconds).toBe(0);
    expect(r.state().hold).toBeNull();
    expect(r.state().pending).toEqual({ add: [], remove: [] });
  });

  it('a change that waits to be sent again when the count reaches zero is sent, and the service decides: a removal of a hold that ended drops it, an addition makes a new hold', async () => {
    const removal = await rig();
    removal.store.toggleSeat('S1-B-3');
    removal.store.toggleSeat('S1-B-4');
    await removal.settle();
    await removal.advance(599_700);
    removal.forget();
    removal.service.failNext('changeHold', { ok: false, code: 'SEATING_BUSY' });
    removal.store.toggleSeat('S1-B-4');
    // Refused at 599.7 s, to be sent again at 600.1 s; the count is at zero at 600 s, and the service says the same.
    await removal.advance(1000);
    expect(methods(removal.holdCalls())).toEqual(['changeHold', 'changeHold']);
    expect(removal.state().hold).toBeNull();
    expect(removal.state().pending).toEqual({ add: [], remove: [] });
    expect(removal.state().busy).toBe(false);
    expect(removal.state().message).toEqual({ key: 'code.HOLD_ENDED' });

    vi.useRealTimers();
    const addition = await rig();
    addition.store.toggleSeat('S1-B-3');
    await addition.settle();
    await addition.advance(599_700);
    addition.forget();
    addition.service.failNext('changeHold', { ok: false, code: 'SEATING_BUSY' });
    addition.store.toggleSeat('S1-C-1');
    await addition.advance(1000);
    expect(methods(addition.holdCalls())).toEqual(['changeHold', 'changeHold', 'createHold']);
    expect(ids(addition.state().hold)).toEqual(['S1-C-1']);
    expect(addition.state().remainingSeconds).toBe(600);
    expect(addition.holds.slice(-2)).toEqual([null, addition.state().hold]);
  });

  it('an added seat keeps the first expiry', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    await r.advance(30 * SECOND);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().hold?.expiresAt).toBe(T0S + 600);
    expect(r.state().remainingSeconds).toBe(570);
  });

  it('while hidden the polling stops and the hold\'s countdown still ends on time', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.store.setVisible(false);
    r.forget();
    await r.advance(300 * SECOND);
    expect(r.state().remainingSeconds).toBe(300);
    await r.advance(300 * SECOND);
    expect(r.state().remainingSeconds).toBe(0);
    expect(r.state().hold).toBeNull();
    expect(r.holds[r.holds.length - 1]).toBeNull();
    // No document was read. The hold was, once, when its count was at zero.
    expect(methods(r.calls())).toEqual(['readHold']);
  });

  it('remainingAt goes by the service\'s clock and what has passed on this device since the request was sent, and never below zero', () => {
    const base = (): ClockBase => clockBase(T0S + 600, T0S, 5000);
    expect(remainingAt(base(), 5000)).toBe(600);
    expect(remainingAt(base(), 5999)).toBe(600);
    expect(remainingAt(base(), 6000)).toBe(599);
    expect(remainingAt(base(), 6001)).toBe(599);
    // The last second reads 1 until it is over, and 0 exactly when no time is left.
    expect(remainingAt(base(), 5000 + 599_000)).toBe(1);
    expect(remainingAt(base(), 5000 + 599_999)).toBe(1);
    expect(remainingAt(base(), 5000 + 600_000)).toBe(0);
    expect(remainingAt(base(), 5000 + 9_000_000)).toBe(0);
    // A device clock that reads earlier than when the request was sent shows no more than the answer gave.
    expect(remainingAt(base(), 0)).toBe(600);
    expect(remainingAt(clockBase(T0S - 5, T0S, 0), 0)).toBe(0);
  });

  it('the time that passed never goes down, and the steady clock counts where the device\'s clock was set back', () => {
    const one = clockBase(T0S + 600, T0S, 5000);
    expect(remainingAt(one, 5000 + 300_000)).toBe(300);
    // Set back an hour: no time comes back.
    expect(remainingAt(one, 5000 + 300_000 - 3_600_000)).toBe(300);
    expect(remainingAt(one, 5000 + 100_000)).toBe(300);
    expect(remainingAt(one, 5000 + 301_000)).toBe(299);
    // With a steady clock read beside it, the count goes on through the step.
    const two = clockBase(T0S + 600, T0S, 5000, 70);
    expect(remainingAt(two, 5000 + 300_000, 70 + 300_000)).toBe(300);
    expect(remainingAt(two, 5000 + 400_000 - 3_600_000, 70 + 400_000)).toBe(200);
    // And the larger of the two counts: a steady clock that stood still while the device slept loses nothing.
    expect(remainingAt(two, 5000 + 500_000, 70 + 400_000)).toBe(100);
    // A base without a steady reading takes none.
    expect(remainingAt(clockBase(T0S + 600, T0S, 5000), 5000, 9_000_000)).toBe(600);
  });
});

describe('stop and start', () => {
  it('stop() leaves no timer and sends no release', async () => {
    const r = await rig();
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(vi.getTimerCount()).toBeGreaterThan(0);
    r.forget();
    r.store.stop();
    expect(vi.getTimerCount()).toBe(0);
    const stopped = r.state();
    const notified = r.notified();
    await r.advance(20 * 60 * SECOND);
    expect(r.calls()).toEqual([]);
    expect(r.state()).toBe(stopped);
    expect(r.notified()).toBe(notified);
    // The purchase goes on with the hold: the host still has it.
    expect(stopped.hold).not.toBeNull();
    expect(r.holds[r.holds.length - 1]).toBe(stopped.hold);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('after stop() nothing is fired: not an answer that was on its way, not a resend, not a tap', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-1');
    await r.advance(50);
    // A write in flight, another waiting, a poll in flight, and a resend due.
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-3');
    r.store.openSection('S1');
    r.store.stop();
    const stopped = r.state();
    const notified = r.notified();
    const sent = r.calls().length;
    await r.advance(60 * SECOND);
    r.store.toggleSeat('S1-B-4');
    r.store.requestBestAvailable('A', 1);
    r.store.openSection('S2');
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.advance(60 * SECOND);
    expect(r.calls()).toHaveLength(sent);
    expect(r.state()).toBe(stopped);
    expect(r.notified()).toBe(notified);
    expect(vi.getTimerCount()).toBe(0);
    r.store.stop();
    expect(r.state()).toBe(stopped);
  });

  it('stop() gives up the write that is in flight through its signal, and a release that waits is resolved', async () => {
    const signals: AbortSignal[] = [];
    const r = await rig({
      mock: { latencyMs: 50 },
      wrap: (inner) => override(inner, { createHold: (request, options) => { if (options.signal !== undefined) signals.push(options.signal); return inner.createHold(request, options); } }),
    });
    r.store.toggleSeat('S1-B-1');
    let done = false;
    void r.store.releaseHold().then(() => {
      done = true;
    });
    r.store.stop();
    await r.advance(1000);
    expect(signals.map((signal) => signal.aborted)).toEqual([true]);
    expect(done).toBe(true);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    // The service never carried the call out: it was given up before it arrived.
    expect(ok(await r.direct(r.other.readSectionTaken('S1'))).taken).toEqual([]);
  });

  it('a second start() works: it loads again, polls again, and reads the hold it had', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    const holdId = r.state().hold?.holdId;
    r.store.stop();
    await r.advance(30 * SECOND);
    r.forget();
    r.store.start();
    expect(r.state().status).toBe('loading');
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(methods(r.calls()).sort()).toEqual(['readAvailability', 'readChart', 'readHold', 'readMap']);
    expect(r.state().hold?.holdId).toBe(holdId);
    expect(r.state().remainingSeconds).toBe(570);
    r.forget();
    await r.advance(2000);
    expect(methods(r.calls())).toEqual(['readAvailability']);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    // start() of a store that runs changes nothing.
    r.forget();
    r.store.start();
    await r.settle();
    expect(r.calls()).toEqual([]);
  });

  it('a host that stopped the picker to take payment can still release the hold', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    const holdId = r.state().hold?.holdId;
    r.store.stop();
    r.forget();
    await r.store.releaseHold();
    expect(r.calls()).toEqual([{ method: 'releaseHold', args: [holdId, { idempotencyKey: 'key-2' }] }]);
    expect(r.state().hold).toBeNull();
    expect(r.holds[r.holds.length - 1]).toBeNull();
    expect(vi.getTimerCount()).toBe(0);
    await r.advance(60 * SECOND);
    expect(r.calls()).toHaveLength(1);
  });

  it('a release after stop() that gets no answer is sent three times, reads the hold, and leaves no timer behind', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.store.stop();
    r.forget();
    for (let count = 0; count < 3; count += 1) r.service.failNext('releaseHold', { ok: false, code: 'NETWORK' });
    let done = false;
    void r.store.releaseHold().then(() => {
      done = true;
    });
    await r.advance(1600);
    expect(done).toBe(true);
    expect(methods(r.calls())).toEqual(['releaseHold', 'releaseHold', 'releaseHold', 'readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    // The hold is still the buyer's, and the store is stopped: nothing counts down and nothing is read.
    expect(vi.getTimerCount()).toBe(0);
    await r.advance(60 * SECOND);
    expect(r.calls()).toHaveLength(4);
    await r.store.releaseHold();
    expect(r.state().hold).toBeNull();
  });

  describe('a call a stopped store began, and start() before its answer came', () => {
    /** What a promise settled with, or `pending` while it has not. */
    function seen<T>(promise: Promise<T>): { value: T | 'pending' } {
      const got: { value: T | 'pending' } = { value: 'pending' };
      void promise.then((value) => {
        got.value = value;
      });
      return got;
    }

    /** A store on a service whose every answer takes 100 ms, started and stopped while it still loaded. */
    async function stoppedLoading(before?: (r: Rig) => Promise<void>): Promise<Rig> {
      const r = await rig({ current: true, mock: { latencyMs: 100 }, start: false });
      await before?.(r);
      r.forget();
      r.store.start();
      await r.advance(150);
      expect(r.state().status).toBe('loading');
      r.store.stop();
      return r;
    }

    /** The store goes on: a tap is sent and held, and `settle()` hands that hold over. */
    async function goesOn(r: Rig, seat: string): Promise<void> {
      const creates = r.calls('createHold').length;
      r.store.toggleSeat(seat);
      await r.advance(SECOND);
      expect(ids(r.state().hold)).toEqual([seat]);
      expect(r.calls('createHold')).toHaveLength(creates + 1);
      const settled = seen(r.store.settle());
      await r.advance(SECOND);
      expect(settled.value).not.toBe('pending');
      expect(ids(settled.value === 'pending' ? null : settled.value)).toEqual([seat]);
      expect(r.state().busy).toBe(false);
    }

    it('a release asked while it loaded: the look for the live hold is made again in the new run, and the release resolves', async () => {
      const r = await stoppedLoading();
      const released = seen(r.store.releaseHold());
      r.store.start();
      await r.advance(5 * SECOND);
      expect(released.value).toBe(true);
      expect(r.state()).toMatchObject({ status: 'ready', hold: null, busy: false });
      // The look the stopped store sent, and the one of the new run: the answer of the first belonged to a run that had ended.
      expect(methods(r.holdCalls())).toEqual(['readCurrentHold', 'readCurrentHold']);
      await goesOn(r, 'S1-B-3');
    });

    it('a release asked while it loaded, of a live hold made in another window: the new run finds it and releases it', async () => {
      let theirs = '';
      const r = await stoppedLoading(async (rigged) => {
        theirs = ok(await rigged.direct(rigged.window.createHold({ seats: ['S1-B-3'] }, fresh()))).holdId;
      });
      const released = seen(r.store.releaseHold());
      r.store.start();
      await r.advance(5 * SECOND);
      expect(released.value).toBe(true);
      expect(r.calls('releaseHold').map((call) => call.args[0])).toEqual([theirs]);
      expect(ok(await r.direct(r.window.readHold(theirs))).state).toBe('released');
      expect(r.state()).toMatchObject({ status: 'ready', hold: null, busy: false });
      await goesOn(r, 'S1-B-4');
    });

    /** A store on a service whose every answer takes 100 ms, whose buyer holds a seat, stopped; and the id of that hold. */
    async function stoppedHolding(): Promise<{ r: Rig; holdId: string }> {
      const r = await rig({ mock: { latencyMs: 100 } });
      r.store.toggleSeat('S1-B-3');
      await r.advance(SECOND);
      const holdId = r.state().hold?.holdId ?? '';
      expect(holdId).not.toBe('');
      r.store.stop();
      r.forget();
      return { r, holdId };
    }

    it('a release of the hold it had, in flight: the release is sent again in the new run and resolves, and a later tap makes a new hold', async () => {
      const { r, holdId } = await stoppedHolding();
      const released = seen(r.store.releaseHold());
      r.store.start();
      await r.advance(5 * SECOND);
      expect(released.value).toBe(true);
      expect(r.state()).toMatchObject({ status: 'ready', hold: null, busy: false });
      // The answer of the first send belonged to the run that had ended: the release is sent again, and is answered.
      expect(r.calls('releaseHold').map((call) => call.args[0])).toEqual([holdId, holdId]);
      expect(ok(await r.direct(r.window.readHold(holdId))).state).toBe('released');
      await goesOn(r, 'S1-B-4');
    });

    it('a release of the hold it had that got no answer, and start() while it waits to send it again: the new run sends it, and it resolves', async () => {
      const { r, holdId } = await stoppedHolding();
      r.service.failNext('releaseHold', { ok: false, code: 'NETWORK' });
      const released = seen(r.store.releaseHold());
      // The answer that did not come is in, and the store waits to send the release again.
      await r.advance(150);
      expect(r.calls('releaseHold')).toHaveLength(1);
      r.store.start();
      await r.advance(5 * SECOND);
      expect(released.value).toBe(true);
      expect(r.state()).toMatchObject({ status: 'ready', hold: null, busy: false });
      expect(r.calls('releaseHold').map((call) => call.args[0])).toEqual([holdId, holdId]);
      expect(ok(await r.direct(r.window.readHold(holdId))).state).toBe('released');
      await goesOn(r, 'S1-B-4');
    });

    it('settle() asked while it loaded: its read is made again in the new run, and it resolves', async () => {
      const r = await stoppedLoading();
      const settled = seen(r.store.settle());
      r.store.start();
      await r.advance(5 * SECOND);
      expect(settled.value).toBeNull();
      expect(r.state()).toMatchObject({ status: 'ready', hold: null, busy: false });
      await goesOn(r, 'S1-B-3');
    });

    it('a call that a second stop() gave up, answered after another call took its place, leaves that call alone: each release is sent once', async () => {
      const { r, holdId } = await stoppedHolding();
      const first = seen(r.store.releaseHold());
      r.store.stop();
      const second = seen(r.store.releaseHold());
      await r.advance(5 * SECOND);
      expect(first.value).toBe(false);
      expect(second.value).toBe(true);
      expect(r.calls('releaseHold').map((call) => call.args[0])).toEqual([holdId, holdId]);
      expect(r.state()).toMatchObject({ hold: null, busy: false });
    });
  });

  it('subscribe answers a function that ends the subscription, and a subscriber that throws stops nothing', async () => {
    const reported = vi.fn();
    // A page: a document, and its reportError.
    vi.stubGlobal('reportError', reported);
    vi.stubGlobal('document', {});
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const r = await rig({ start: false });
    let calls = 0;
    const end = r.store.subscribe(() => {
      calls += 1;
    });
    r.store.subscribe(() => {
      throw new Error('a subscriber of the host');
    });
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(calls).toBeGreaterThan(0);
    const seen = calls;
    end();
    end();
    r.store.setLevel('main');
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(calls).toBe(seen);
    expect(r.state().hold).not.toBeNull();
    // Each throw is reported, as a browser reports an exception of an event's listener, and none is lost in silence.
    expect(reported.mock.calls.length).toBeGreaterThan(0);
    expect(reported.mock.calls.every(([error]) => error instanceof Error && error.message === 'a subscriber of the host')).toBe(true);
  });

  it('outside a page, where a reportError would end the process (as on Deno), what a host throws is said on the console', async () => {
    const reported = vi.fn();
    vi.stubGlobal('reportError', reported);
    vi.stubGlobal('document', undefined);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => {
      vi.unstubAllGlobals();
      said.mockRestore();
    });
    const r = await rig();
    r.store.subscribe(() => {
      throw new Error('the subscriber of the host');
    });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(reported).not.toHaveBeenCalled();
    expect(said.mock.calls.some(([error]) => error instanceof Error && error.message === 'the subscriber of the host')).toBe(true);
  });

  it('where the platform has no reportError, what a host throws is said on the console, and stops nothing', async () => {
    vi.stubGlobal('reportError', undefined);
    const said = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => {
      vi.unstubAllGlobals();
      said.mockRestore();
    });
    const r = await rig({ picker: { onHoldChange: () => { throw new Error('the hold of the host'); } } });
    r.store.subscribe(() => {
      throw new Error('the subscriber of the host');
    });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    const messages = new Set(said.mock.calls.map(([error]) => (error instanceof Error ? error.message : String(error))));
    expect([...messages].sort()).toEqual(['the hold of the host', 'the subscriber of the host']);
  });

  it('a host callback that throws stops nothing, and what it threw is reported', async () => {
    const reported = vi.fn();
    // A page: a document, and its reportError.
    vi.stubGlobal('reportError', reported);
    vi.stubGlobal('document', {});
    onTestFinished(() => {
      vi.unstubAllGlobals();
    });
    const r = await rig({ picker: { onHoldChange: () => { throw new Error('the hold of the host'); }, onError: () => { throw new Error('the error of the host'); } } });
    r.service.failNext('createHold', { ok: false, code: 'BAD_REQUEST' });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().message).toEqual({ key: 'code.BAD_REQUEST' });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // And the store goes on: the next tap is sent, and the hold can be given up.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    await r.store.releaseHold();
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    // The host's onHoldChange and onError each threw, and each throw was reported.
    expect([...new Set(reported.mock.calls.map(([error]) => (error instanceof Error ? error.message : String(error))))].sort()).toEqual(['the error of the host', 'the hold of the host']);
  });
});

describe('a hold that is read: after the page was loaded again', () => {
  /** Options for a rig whose buyer has a hold before the store is made. */
  const seated = (seats: string[], after?: (service: MockService, hold: Hold) => Promise<unknown> | void) => ({
    setup: async (service: MockService) => {
      const hold = ok(await service.adapter('buyer-1').createHold({ seats }, fresh()));
      await after?.(service, hold);
      return { resumeHoldId: hold.holdId };
    },
  });

  it('resumeHoldId shows that hold, read with readHold', async () => {
    const r = await rig(seated(['S1-B-3', 'S1-B-4'], () => { vi.setSystemTime(Date.now() + 100 * SECOND); }));
    await r.settle();
    const hold = r.state().hold;
    expect(r.calls('readHold')).toHaveLength(1);
    expect(r.calls('readHold')[0]?.args).toEqual([hold?.holdId]);
    // The hold is read once the chart is loaded.
    expect(methods(r.calls()).indexOf('readHold')).toBeGreaterThan(methods(r.calls()).indexOf('readChart'));
    expect(ids(hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().remainingSeconds).toBe(500);
    expect(r.state().message).toBeNull();
    expect(r.holds).toEqual([hold]);
    // And it is the buyer's to change, at the version that was read.
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(r.calls('changeHold')[0]?.args.slice(0, 2)).toEqual([hold?.holdId, { version: 0, add: { seats: ['S1-B-5'] } }]);
    expect(methods(r.holdCalls())).toEqual(['readHold', 'changeHold']);
  });

  it('with resumeHoldId the level is the level of the hold\'s first seat, unless the buyer chose one meanwhile', async () => {
    const whole = await rig({ chart: BALCONY, ...seated(['BL-A-1', 'BR-A-1']) });
    await whole.settle();
    expect(whole.state().level).toBe('balcony');
    vi.useRealTimers();
    const split = await rig({ chart: BALCONY, mock: { split: true }, ...seated(['BR-A-2']) });
    await split.settle();
    expect(split.state().level).toBe('balcony');
    vi.useRealTimers();
    const chosen = await rig({ chart: BALCONY, mock: { latencyMs: 50 }, ...seated(['BR-A-2']) });
    chosen.store.setLevel('balcony');
    chosen.store.setLevel('stalls');
    await chosen.advance(200);
    expect(chosen.state().hold).not.toBeNull();
    expect(chosen.state().level).toBe('stalls');
  });

  it('resumeHoldId of a hold that is not found leaves no hold and no message', async () => {
    const r = await rig({ picker: { resumeHoldId: 'no-such-hold' } });
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(r.calls('readHold').map((call) => call.args)).toEqual([['no-such-hold']]);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    // The host is told that the id it kept is of no use.
    expect(r.holds).toEqual([null]);
    expect(r.errors).toEqual([]);
    // It is read once: not at the next poll, and not when the buyer taps.
    await r.advance(10 * SECOND);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.calls('readHold')).toHaveLength(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // Nor when the store is stopped and started again with no hold: the id is of a page that was loaded once.
    await r.store.releaseHold();
    r.store.stop();
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(r.calls('readHold')).toHaveLength(1);
  });

  it('resumeHoldId of another buyer\'s hold leaves no hold and no message', async () => {
    const r = await rig({ setup: async (service) => ({ resumeHoldId: ok(await service.adapter('buyer-2').createHold({ seats: ['S1-B-3'] }, fresh())).holdId }) });
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    expect(r.holds).toEqual([null]);
  });

  it('a hold that is read as released leaves no hold and no message, and the host is told', async () => {
    const r = await rig(seated(['S1-B-3'], (service, hold) => service.adapter('buyer-1').releaseHold(hold.holdId, fresh())));
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(r.state().message).toBeNull();
    expect(r.holds).toEqual([null]);
    expect(methods(r.holdCalls())).toEqual(['readHold']);
  });

  it('a hold that is read as lapsed leaves no hold, says that the time ran out, and the host is told', async () => {
    const r = await rig(seated(['S1-B-3'], () => { vi.setSystemTime(Date.now() + 601 * SECOND); }));
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'countdown.ended' });
    expect(r.holds).toEqual([null]);
    // Nothing is released and nothing read again.
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['readHold']);
  });

  it('a hold that is read as booked leaves no hold: the host is told null, the message says the seats are bought, and they are not shown as free', async () => {
    const r = await rig({
      ...seated(['S1-B-3', 'S1-B-4'], (service, hold) => service.book(hold.holdId)),
      // A document that is behind: it lists nothing as taken.
      wrap: tampering('readSectionTaken', (value) => ({ ...value, taken: [] })),
    });
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(r.state().message).toEqual({ key: 'hold.booked' });
    expect(r.holds).toEqual([null]);
    expect([...(r.state().taken.S1 ?? [])].sort()).toEqual(['S1-B-3', 'S1-B-4']);
    // A tap on one of them asks for nothing.
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
  });

  it('a hold that is read in a state the picker does not know is no hold', async () => {
    const r = await rig({ ...seated(['S1-B-3']), wrap: tampering('readHold', (value) => ({ ...value, state: 'archived' })) });
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    expect(r.holds).toEqual([null]);
  });

  it('a hold that is read as locked is shown and cannot be changed, and can be released', async () => {
    const r = await rig(seated(['S1-B-3'], (service, hold) => service.lock(hold.holdId)));
    await r.settle();
    expect(r.state().hold?.state).toBe('locked');
    expect(r.state().remainingSeconds).toBe(600);
    r.forget();
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-3');
    r.store.requestBestAvailable('A', 1);
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().message).toEqual({ key: 'code.HOLD_LOCKED' });
    await r.store.releaseHold();
    expect(r.state().hold).toBeNull();
  });

  it('while the hold that is to be read cannot be had, no tap makes another hold in its place', async () => {
    const r = await rig({
      ...seated(['S1-B-3']),
      start: false,
    });
    for (let count = 0; count < 3; count += 1) r.service.failNext('readHold', { ok: false, code: 'NETWORK' });
    r.store.start();
    await r.advance(1600);
    expect(r.calls('readHold')).toHaveLength(3);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    // The host is not told that the hold is gone: nobody knows that.
    expect(r.holds).toEqual([]);
    // A tap asks for the hold again first, and then changes it.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls()).slice(3)).toEqual(['readHold', 'changeHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it('the hold that could not be read is asked for again at a poll', async () => {
    const r = await rig({ ...seated(['S1-B-3']), start: false });
    for (let count = 0; count < 3; count += 1) r.service.failNext('readHold', { ok: false, code: 'SEATING_BUSY' });
    r.store.start();
    await r.advance(1600);
    expect(r.state().hold).toBeNull();
    await r.advance(400);
    expect(r.calls('readHold')).toHaveLength(4);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().message).toBeNull();
  });
});

describe('the release\'s two answers', () => {
  it('released: true ends the hold, also when the hold had already ended', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    const holdId = r.state().hold?.holdId ?? '';
    ok(await r.window.releaseHold(holdId, fresh()));
    r.forget();
    await r.store.releaseHold();
    expect(methods(r.holdCalls())).toEqual(['releaseHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    expect(r.holds[r.holds.length - 1]).toBeNull();
  });

  it('released: false with state booked means the seats are sold: no hold, the host is told, and the seats are not shown as free', async () => {
    const r = await rig({ wrap: tampering('readSectionTaken', (value) => ({ ...value, taken: [] })) });
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.service.book(r.state().hold?.holdId ?? '');
    r.forget();
    await r.store.releaseHold();
    expect(methods(r.holdCalls())).toEqual(['releaseHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'hold.booked' });
    expect(r.holds[r.holds.length - 1]).toBeNull();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['releaseHold']);
  });

  it('a seat the buyer gave up is shown as free at once, though the document read before still lists it', async () => {
    const r = await rig({ mock: { lifetimesMs: { map: 0, availability: 0, section: 60_000 } } });
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
    await r.store.releaseHold();
    expect(r.state().taken.S1?.has('S1-B-4')).toBe(false);
  });

  it("a seat the buyer gave up is free only until the next document of its section, which is read once, at the next poll after the release: another buyer takes it before that poll, and it is taken from it, though its section's v is what it was when its document listed the buyer's seat; one nobody takes is free after it", async () => {
    /** A store with S1-B-3 held, whose section was read while it was held: its document lists the seat, as every one does. */
    const given = async (): Promise<Rig> => {
      const r = await rig();
      r.store.openSection('S1');
      r.store.toggleSeat('S1-B-3');
      await r.advance(6 * SECOND);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(r.state().hold).toBeNull();
      expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
      r.forget();
      return r;
    };
    const r = await given();
    r.service.takeAsOther(['S1-B-3']);
    await r.advance(2 * SECOND);
    expect(methods(r.calls())).toContain('readAvailability');
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    await r.advance(10 * SECOND);
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    // Nobody takes it: its v changed, the section is read again, and its document says it is free.
    const plain = await given();
    await plain.advance(2 * SECOND);
    expect(methods(plain.calls())).toContain('readAvailability');
    expect(plain.state().taken.S1?.has('S1-B-3')).toBe(false);
    await plain.advance(10 * SECOND);
    expect(plain.calls('readSectionTaken').length).toBeGreaterThan(0);
    expect(plain.state().taken.S1?.has('S1-B-3')).toBe(false);
    // The same for a seat a change removes from a hold that keeps another.
    const removed = await rig();
    removed.store.openSection('S1');
    removed.store.toggleSeat('S1-B-3');
    removed.store.toggleSeat('S1-B-4');
    await removed.advance(6 * SECOND);
    expect([...(removed.state().taken.S1 ?? [])].sort()).toEqual(['S1-B-3', 'S1-B-4']);
    removed.store.toggleSeat('S1-B-3');
    await removed.settle();
    expect(ids(removed.state().hold)).toEqual(['S1-B-4']);
    expect(removed.state().taken.S1?.has('S1-B-3')).toBe(false);
    removed.service.takeAsOther(['S1-B-3']);
    removed.forget();
    await removed.advance(2 * SECOND);
    expect(removed.calls('readSectionTaken')).toHaveLength(1);
    expect(removed.state().taken.S1?.has('S1-B-3')).toBe(true);
  });

  it('a seat the buyer gave up is what the next document of its section says, and a read of availability asked for before it was given up leaves it free', async () => {
    /** While set, answers of readAvailability wait for it: the service reads availability when asked, as ever. */
    let gate: Promise<unknown> | undefined;
    const wrap = (inner: SeatingAdapter): SeatingAdapter =>
      override(inner, {
        readAvailability: async () => {
          const answer = await inner.readAvailability();
          await gate;
          return answer;
        },
      });
    const r = await rig({ wrap });
    /** The reads of availability and of the taken seats made since the calls were last forgotten. */
    const reads = (): string[] => methods(r.calls()).filter((method) => method === 'readAvailability' || method === 'readSectionTaken');
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    await r.advance(6 * SECOND);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    // Availability is read while the seat is held, and answered once it is given up: it is no read since, and the seat
    // stays free though the section's v is what it was when its document listed the buyer's seat.
    const late = deferred<undefined>();
    gate = late.promise;
    r.forget();
    await r.advance(2 * SECOND);
    expect(reads()).toEqual(['readAvailability']);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().hold).toBeNull();
    gate = undefined;
    late.resolve(undefined);
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
    // The read of the stalls owed since the release is made once that answer comes, and their document lists the seat
    // free; the next poll's availability gives that document's own v, and they are not read again.
    expect(reads()).toEqual(['readAvailability', 'readSectionTaken']);
    r.forget();
    await r.advance(2 * SECOND);
    expect(reads()).toEqual(['readAvailability']);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
    // Another buyer takes it: the v changes again, and the next document lists it.
    r.service.takeAsOther(['S1-B-3']);
    r.forget();
    await r.advance(2 * SECOND);
    expect(reads()).toEqual(['readAvailability', 'readSectionTaken']);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
  });

  /** Whether S1-B-3 is shown taken at each of `polls` polls of 2 s. */
  const watched = async (r: Rig, polls: number, seat = 'S1-B-3'): Promise<boolean[]> => {
    const shown: boolean[] = [];
    for (let k = 0; k < polls; k += 1) {
      await r.advance(2 * SECOND);
      shown.push(r.state().taken.S1?.has(seat) === true);
    }
    return shown;
  };

  /**
   * A store whose stalls were read before S1-B-3 was held, and closed and opened again while it was, as a view does
   * that moves: their document, asked for while availability still said what it said before the hold, lists the
   * buyer's seat, with the v of the taken set that has it. The seat is given up before the next poll.
   */
  const reopened = async (): Promise<Rig> => {
    const r = await rig();
    r.store.openSection('S1');
    await r.settle();
    await r.advance(2 * SECOND);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    r.store.closeSection('S1');
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
    r.forget();
    return r;
  };

  it("a seat the buyer gave up stays free where its section's document was asked for while availability said what it said before the hold, and nobody took it: availability's v goes back to that after the release, and the document read at the next poll lists the seat free", async () => {
    const r = await reopened();
    const shown = await watched(r, 15);
    expect(shown).toEqual(shown.map(() => false));
    expect(methods(r.calls())).toContain('readAvailability');
    // It is free at the service: another buyer can hold it.
    ok(await r.direct(r.other.createHold({ seats: ['S1-B-3'] }, fresh())));
  });

  it('a seat the buyer gave up, its section closed and opened again while it was held, is held again by a tap after the next poll', async () => {
    const r = await reopened();
    await r.advance(2 * SECOND);
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.calls('createHold')).toHaveLength(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it("a seat the buyer gave up stays free where availability was read before the hold landed and answered after it, and the document read for its answer lists the seat: the document read at the next poll after the release lists it free", async () => {
    /** While set, answers of readAvailability wait for it: the service reads availability when asked, as ever. */
    let gate: Promise<unknown> | undefined;
    const wrap = (inner: SeatingAdapter): SeatingAdapter =>
      override(inner, {
        readAvailability: async () => {
          const answer = await inner.readAvailability();
          await gate;
          return answer;
        },
      });
    const r = await rig({ wrap });
    r.store.openSection('S1');
    await r.settle();
    await r.advance(2 * SECOND);
    // Another buyer takes a seat of the stalls, so that the next read of availability finds them changed.
    r.service.takeAsOther(['S1-C-1']);
    const late = deferred<undefined>();
    gate = late.promise;
    await r.advance(2 * SECOND);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    gate = undefined;
    late.resolve(undefined);
    await r.settle();
    // The stalls are read for that answer, after the hold landed: their document lists S1-C-1 and the buyer's seat.
    expect([...(r.state().taken.S1 ?? [])].sort()).toEqual(['S1-B-3', 'S1-C-1']);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().hold).toBeNull();
    r.forget();
    const shown = await watched(r, 15);
    expect(shown).toEqual(shown.map(() => false));
    expect(r.state().taken.S1?.has('S1-C-1')).toBe(true);
    ok(await r.direct(r.other.createHold({ seats: ['S1-B-3'] }, fresh())));
  });

  it("a seat the buyer gave up that another buyer takes is taken from the next poll though this device's clock steps back 60 s right after the release: the poll reads its section, though by the clock set back pollSeconds have not passed since it was last read", async () => {
    let skew = 0;
    const r = await rig({ picker: { now: () => Date.now() + skew } });
    r.store.openSection('S1');
    await r.settle();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    await r.advance(2 * SECOND);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
    r.service.takeAsOther(['S1-B-3']);
    skew = -60 * SECOND;
    r.forget();
    const shown = await watched(r, 35);
    expect(shown).toEqual(shown.map(() => true));
    expect(r.calls('readSectionTaken')).toHaveLength(1);
  });

  it("the seat of a hold that lapses is free from the answer that says so, as a released seat is: no state has it taken once the hold is gone, so that no key counts it as another's, and where another buyer takes it as it lapses it is taken from the next poll, which reads its section", async () => {
    /**
     * A store whose hold of S1-B-3, read while held, lapses between two polls: its count reaches zero and the
     * service's answer, 50 ms later, says its time is up, while the stalls' document still lists the seat. `then` runs
     * in the state that drops it. Every place a key would have counted Taken is written down, with its seats.
     */
    const lapsed = async (then: (r: Rig) => void): Promise<{ r: Rig; keyed: string[] }> => {
      const r = await rig({ mock: { latencyMs: 50, rules: { holdSeconds: 30, maxSeatsPerOrder: 8 } } });
      const keyed: string[] = [];
      let had = false;
      r.store.subscribe(() => {
        const state = r.state();
        const held = new Set((state.hold?.seats ?? []).map((seat) => seat.seatId));
        for (const [place, seats] of Object.entries(state.taken)) if (takenByOthers(seats, held, state.pending.add)) keyed.push(`${place}: ${[...(seats ?? [])].join(' ')}`);
        if (state.hold !== null) had = true;
        else if (had) {
          had = false;
          then(r);
        }
      });
      r.store.openSection('S1');
      await r.advance(SECOND);
      r.store.toggleSeat('S1-B-3');
      await r.advance(6 * SECOND);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
      for (let k = 0; k < 400 && r.state().hold !== null; k += 1) await r.advance(100);
      expect(r.state().hold).toBeNull();
      expect(r.state().message).toEqual({ key: 'countdown.ended' });
      return { r, keyed };
    };
    const free = await lapsed((r) => {
      expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
      r.forget();
    });
    const shown = await watched(free.r, 5);
    expect(shown).toEqual(shown.map(() => false));
    expect(free.keyed).toEqual([]);
    // Nobody takes it: the stalls' v changed, and they are read again.
    expect(free.r.calls('readSectionTaken').length).toBeGreaterThan(0);
    const taken = await lapsed((r) => {
      expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
      r.service.takeAsOther(['S1-B-3']);
      r.forget();
    });
    expect(taken.r.calls('readAvailability')).toEqual([]);
    expect(taken.keyed).toEqual([]);
    await taken.r.advance(2 * SECOND);
    // The next poll reads the stalls, once, as after every seat given up, and their document lists the seat.
    expect(taken.r.calls('readSectionTaken')).toHaveLength(1);
    expect(taken.r.state().taken.S1?.has('S1-B-3')).toBe(true);
    expect(new Set(taken.keyed)).toEqual(new Set(['S1: S1-B-3']));
  });

  it('the seat of a hold read as booked is never shown free: it is sold, and the hold that ends so frees nothing', async () => {
    const r = await rig({ picker: { holdPollSeconds: undefined } });
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    await r.advance(6 * SECOND);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    /** Every state in which the seat is neither the buyer's nor taken. */
    const free: PickerState[] = [];
    r.store.subscribe(() => {
      const state = r.state();
      if (state.hold?.seats.some((seat) => seat.seatId === 'S1-B-3') !== true && state.taken.S1?.has('S1-B-3') !== true) free.push(state);
    });
    r.service.book(r.state().hold?.holdId ?? '');
    r.forget();
    for (let k = 0; k < 60 && r.state().hold !== null; k += 1) await r.advance(SECOND);
    expect(methods(r.holdCalls())).toContain('readHold');
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'hold.booked' });
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    expect(free).toEqual([]);
  });

  it('a seat the buyer gave up stays free until the next document of its section where the service gives no v, though the free counts are what they were when that document was asked for', async () => {
    const strip = (value: Record<string, unknown>): unknown => {
      const sections = value.sections as Record<string, Record<string, unknown>> | undefined;
      if (sections !== undefined) for (const entry of Object.values(sections)) delete entry.v;
      delete value.v;
      return value;
    };
    const r = await rig({ wrap: wrapped(tampering('readAvailability', strip), tampering('readSectionTaken', strip)) });
    r.store.openSection('S1');
    await r.settle();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    // The poll reads the stalls while the seat is held.
    await r.advance(2 * SECOND);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
    // Another buyer takes a seat of the same category: the stalls' free counts are what they were while it was held.
    r.service.takeAsOther(['S1-C-5']);
    r.forget();
    const shown = await watched(r, 10);
    expect(shown).toEqual(shown.map(() => false));
    expect(methods(r.calls())).toContain('readAvailability');
    ok(await r.direct(r.other.createHold({ seats: ['S1-B-3'] }, fresh())));
  });

  it("a seat the buyer gave up that nobody takes stays free where availability is served from a document built while it was held, which gives the section the v of the document that listed it: no state has it taken, so that no key counts it as another's, for a release and for a hold that lapses", async () => {
    /** Every place a key would count Taken at some state, with its seats; and whether the seat is held, taken or free at each of `polls` polls. */
    const keyed = (r: Rig): string[] => {
      const seen: string[] = [];
      r.store.subscribe(() => {
        const state = r.state();
        const held = new Set((state.hold?.seats ?? []).map((seat) => seat.seatId));
        for (const [place, seats] of Object.entries(state.taken)) if (takenByOthers(seats, held, state.pending.add)) seen.push(`${place}: ${[...(seats ?? [])].join(' ')}`);
      });
      return seen;
    };
    const marks = async (r: Rig, polls: number): Promise<string> => {
      let out = '';
      for (let k = 0; k < polls; k += 1) {
        await r.advance(2 * SECOND);
        const state = r.state();
        out += state.hold?.seats.some((seat) => seat.seatId === 'S1-B-3') === true ? 'h' : state.taken.S1?.has('S1-B-3') === true ? 'T' : 'f';
      }
      return out;
    };
    // Availability lives 4 s, two polls: the read after the release may be the document built while the seat was held.
    for (const offset of [0, 500, 1500]) {
      const r = await rig({ mock: { lifetimesMs: { map: 5000, availability: 4000, section: 2000 } } });
      const seen = keyed(r);
      r.store.openSection('S1');
      await r.settle();
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      for (let k = 0; k < 4 && r.state().taken.S1?.has('S1-B-3') !== true; k += 1) await r.advance(2 * SECOND);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      await r.advance(offset);
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(await marks(r, 8), `released ${offset} ms after a poll`).toBe('ffffffff');
      expect(seen).toEqual([]);
      r.store.stop();
      vi.useRealTimers();
    }
    // A hold of 30 s that lapses.
    const r = await rig({ mock: { lifetimesMs: { map: 5000, availability: 4000, section: 2000 }, rules: { holdSeconds: 30, maxSeatsPerOrder: 8 } } });
    const seen = keyed(r);
    r.store.openSection('S1');
    await r.advance(SECOND);
    r.store.toggleSeat('S1-B-3');
    await r.advance(3 * SECOND);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(await marks(r, 20)).toMatch(/^h+f+$/);
    expect(seen).toEqual([]);
  });

  it('where the service gives no v, a seat the buyer gave up that another buyer takes before the next poll is taken from that poll: its section is read at the next poll after the release, whatever the free counts say', async () => {
    const strip = (value: Record<string, unknown>): unknown => {
      const sections = value.sections as Record<string, Record<string, unknown>> | undefined;
      if (sections !== undefined) for (const entry of Object.values(sections)) delete entry.v;
      delete value.v;
      return value;
    };
    const r = await rig({ wrap: wrapped(tampering('readAvailability', strip), tampering('readSectionTaken', strip)) });
    r.store.openSection('S1');
    await r.settle();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    await r.advance(2 * SECOND);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
    // The free counts after the other buyer's take are those of the document read while the buyer held it.
    r.service.takeAsOther(['S1-B-3']);
    r.forget();
    const shown = await watched(r, 30);
    expect(shown).toEqual(shown.map(() => true));
    expect(r.calls('readSectionTaken')).toHaveLength(1);
    // A tap on it sends nothing: it is shown taken.
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.calls('createHold')).toEqual([]);
  });

  it("a seat the buyer gave up stays free in every state where a document of its section asked for before the release is answered after it, listing the seat: no key counts it as another's, it is free at each of 15 polls and a tap holds it again; with its stalls closed and opened again while it was held, and with availability read before the hold and answered after it, the stalls' document asked for then", async () => {
    /**
     * A store whose answers of the stalls' document and of availability wait while their gates are set, each the gate
     * as it was when it was asked for; every place a key would count Taken for the seat from the release on, with its seats.
     */
    const gated = async (): Promise<{ r: Rig; gates: { taken?: Promise<unknown>; availability?: Promise<unknown> }; keyed: string[]; release: () => Promise<void> }> => {
      const gates: { taken?: Promise<unknown>; availability?: Promise<unknown> } = {};
      const r = await rig({
        wrap: (inner) =>
          override(inner, {
            readSectionTaken: async (id) => {
              const gate = gates.taken;
              const answer = await inner.readSectionTaken(id);
              await gate;
              return answer;
            },
            readAvailability: async () => {
              const gate = gates.availability;
              const answer = await inner.readAvailability();
              await gate;
              return answer;
            },
          }),
      });
      const keyed: string[] = [];
      let released = false;
      r.store.subscribe(() => {
        const state = r.state();
        const held = new Set((state.hold?.seats ?? []).map((seat) => seat.seatId));
        if (released && state.taken.S1?.has('S1-B-3') === true && takenByOthers(new Set(['S1-B-3']), held, state.pending.add)) keyed.push(`S1: ${[...state.taken.S1].join(' ')}`);
      });
      const release = async (): Promise<void> => {
        released = true;
        r.store.toggleSeat('S1-B-3');
        await r.settle();
        expect(r.state().hold).toBeNull();
        expect(r.state().taken.S1?.has('S1-B-3') === true).toBe(false);
      };
      return { r, gates, keyed, release };
    };
    const after = async (r: Rig, keyed: string[]): Promise<void> => {
      expect(r.state().taken.S1?.has('S1-B-3')).toBe(false);
      const shown = await watched(r, 15);
      expect(shown).toEqual(shown.map(() => false));
      expect(keyed).toEqual([]);
      r.forget();
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(r.calls('createHold')).toHaveLength(1);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    };
    // The stalls closed and opened again while the seat is held, their document held back until after the release.
    const reopened = await gated();
    reopened.r.store.openSection('S1');
    await reopened.r.settle();
    await reopened.r.advance(2 * SECOND);
    reopened.r.store.toggleSeat('S1-B-3');
    await reopened.r.settle();
    expect(ids(reopened.r.state().hold)).toEqual(['S1-B-3']);
    const late = deferred<undefined>();
    reopened.gates.taken = late.promise;
    reopened.r.store.closeSection('S1');
    reopened.r.store.openSection('S1');
    await reopened.r.settle();
    reopened.gates.taken = undefined;
    await reopened.release();
    late.resolve(undefined);
    await reopened.r.settle();
    await after(reopened.r, reopened.keyed);
    vi.useRealTimers();
    // Availability read before the hold and answered after it, finding the stalls changed by another buyer: their
    // document is asked for then, while the seat is held, and answered after the release.
    const crossed = await gated();
    crossed.r.store.openSection('S1');
    await crossed.r.settle();
    await crossed.r.advance(2 * SECOND);
    crossed.r.service.takeAsOther(['S1-C-1']);
    const lateAvailability = deferred<undefined>();
    crossed.gates.availability = lateAvailability.promise;
    await crossed.r.advance(2 * SECOND);
    crossed.r.store.toggleSeat('S1-B-3');
    await crossed.r.settle();
    expect(ids(crossed.r.state().hold)).toEqual(['S1-B-3']);
    const lateTaken = deferred<undefined>();
    crossed.gates.taken = lateTaken.promise;
    crossed.gates.availability = undefined;
    lateAvailability.resolve(undefined);
    await crossed.r.settle();
    crossed.gates.taken = undefined;
    await crossed.release();
    lateTaken.resolve(undefined);
    await crossed.r.settle();
    expect(crossed.r.state().taken.S1?.has('S1-C-1')).toBe(true);
    await after(crossed.r, crossed.keyed);
  });

  it("on a split chart, a seat the buyer gave up while its section, closed and opened again, waited for its document of the chart is free in every state from the release and at each of 15 polls, with the service's v and without it, and a tap holds it again: the section's taken seats, asked for while the seat was held, list it, and the release finds the section through the hold", async () => {
    const strip = (value: Record<string, unknown>): unknown => {
      const sections = value.sections as Record<string, Record<string, unknown>> | undefined;
      if (sections !== undefined) for (const entry of Object.values(sections)) delete entry.v;
      delete value.v;
      return value;
    };
    for (const versioned of [true, false]) {
      /** While set, the answers of the stalls' document of the chart wait for it, each the gate as it was when it was asked for. */
      const gates: { section?: Promise<unknown> } = {};
      const gated = (inner: SeatingAdapter): SeatingAdapter =>
        override(inner, {
          readChartSection: async (map, id) => {
            const gate = gates.section;
            const answer = (await inner.readChartSection?.(map, id)) ?? { ok: false, code: 'NOT_FOUND' };
            await gate;
            return answer;
          },
        });
      const r = await rig({ mock: { split: true }, wrap: versioned ? gated : wrapped(gated, tampering('readAvailability', strip), tampering('readSectionTaken', strip)) });
      const what = versioned ? 'with the v' : 'without the v';
      r.store.openSection('S1');
      await r.settle();
      await r.advance(2 * SECOND);
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(ids(r.state().hold), what).toEqual(['S1-B-3']);
      // The stalls closed and opened again while the seat is held, their document of the chart held back until after
      // the release: their taken seats, read now, list the buyer's seat.
      const late = deferred<undefined>();
      gates.section = late.promise;
      r.store.closeSection('S1');
      r.store.openSection('S1');
      await r.settle();
      gates.section = undefined;
      expect(r.state().sections.S1, what).toBeUndefined();
      expect(r.state().taken.S1?.has('S1-B-3'), what).toBe(true);
      const shownTaken: number[] = [];
      r.store.subscribe(() => {
        if (r.state().hold === null && r.state().taken.S1?.has('S1-B-3') === true) shownTaken.push(Date.now());
      });
      expect(await r.direct(r.store.releaseHold()), what).toBe(true);
      expect(r.state().hold, what).toBeNull();
      late.resolve(undefined);
      await r.settle();
      expect(r.state().sections.S1, what).toBeDefined();
      expect(r.state().taken.S1?.has('S1-B-3'), what).toBe(false);
      const shown = await watched(r, 15);
      expect(shown, what).toEqual(shown.map(() => false));
      expect(shownTaken, what).toEqual([]);
      r.forget();
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(r.calls('createHold'), what).toHaveLength(1);
      expect(ids(r.state().hold), what).toEqual(['S1-B-3']);
      r.store.stop();
      vi.useRealTimers();
    }
  });
});

describe('the idempotency key is sent and never relied on', () => {
  /** An adapter whose first call of a method is carried out and answered as if no answer had come. */
  const lost = (method: 'createHold' | 'changeHold', answers: AdapterResult<Hold>[], armed: () => boolean = () => true) => (inner: SeatingAdapter): SeatingAdapter => {
    const seen = async (result: Promise<AdapterResult<Hold>>): Promise<AdapterResult<Hold>> => {
      if (!armed()) return result;
      const answer = await result;
      answers.push(answer);
      return answers.length === 1 ? { ok: false, code: 'NETWORK' } : answer;
    };
    return method === 'createHold'
      ? override(inner, { createHold: (request, options) => seen(inner.createHold(request, options)) })
      : override(inner, { changeHold: (id, request, options) => seen(inner.changeHold(id, request, options)) });
  };
  const keyOf = (call: { args: unknown[] } | undefined): unknown => (call?.args[call.args.length - 1] as { idempotencyKey?: string } | undefined)?.idempotencyKey;

  it('a resent createHold whose first send had landed ends with one hold, the second answer\'s', async () => {
    const answers: AdapterResult<Hold>[] = [];
    const r = await rig({ wrap: lost('createHold', answers) });
    r.store.toggleSeat('S1-B-3');
    await r.advance(400);
    expect(r.calls('createHold')).toHaveLength(2);
    expect(keyOf(r.calls('createHold')[0])).toBe('key-1');
    expect(keyOf(r.calls('createHold')[1])).toBe('key-1');
    const [first, second] = [ok(answers[0] as AdapterResult<Hold>), ok(answers[1] as AdapterResult<Hold>)];
    expect(second.holdId).not.toBe(first.holdId);
    expect(r.state().hold).toEqual(second);
    expect(r.holds).toEqual([second]);
    // The service kept one live hold for the buyer: the first is ended.
    expect(ok(await r.window.readHold(first.holdId)).state).toBe('released');
    expect(ok(await r.other.readSectionTaken('S1')).taken).toEqual(['S1-B-3']);
  });

  it('a resent add whose first send had landed meets HOLD_CHANGED, reads the hold and sends nothing more', async () => {
    const answers: AdapterResult<Hold>[] = [];
    const r = await rig({ wrap: lost('changeHold', answers) });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.advance(400);
    expect(answers.map((answer) => (answer.ok ? 'ok' : answer.code))).toEqual(['ok', 'HOLD_CHANGED']);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'changeHold', 'readHold']);
    expect(keyOf(r.calls('changeHold')[0])).toBe(keyOf(r.calls('changeHold')[1]));
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().hold?.version).toBe(1);
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    expect(r.state().message).toBeNull();
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'changeHold', 'readHold']);
  });

  it('a resent removal whose first send had landed reads the hold and sends nothing more', async () => {
    const answers: AdapterResult<Hold>[] = [];
    let armed = false;
    const r = await rig({ wrap: lost('changeHold', answers, () => armed) });
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    armed = true;
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.advance(400);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'changeHold', 'readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().message).toBeNull();
  });

  it('a resent request for the best seats whose first send had landed is not sent a third time: the seats are not doubled', async () => {
    const answers: AdapterResult<Hold>[] = [];
    const r = await rig({ wrap: lost('changeHold', answers) });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.forget();
    r.store.requestBestAvailable('B', 2);
    await r.advance(400);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'changeHold', 'readHold']);
    expect(r.state().hold?.seats).toHaveLength(3);
  });

  it('with a service that acts on the key, the resend is answered as the first send was: one hold', async () => {
    const answers: AdapterResult<Hold>[] = [];
    const r = await rig({ mock: { honourIdempotencyKey: true }, wrap: lost('createHold', answers) });
    r.store.toggleSeat('S1-B-3');
    await r.advance(400);
    expect(r.calls('createHold')).toHaveLength(2);
    expect(r.state().hold).toEqual(ok(answers[0] as AdapterResult<Hold>));
    expect(ok(answers[1] as AdapterResult<Hold>).holdId).toBe(ok(answers[0] as AdapterResult<Hold>).holdId);
  });

  it('newIdempotencyKey makes a key of letters, digits and hyphens, at most 64 long, and never the same twice', () => {
    const keys = Array.from({ length: 200 }, () => newIdempotencyKey());
    for (const key of keys) expect(key).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{4}[0-9a-f]{8}$/);
    expect(new Set(keys).size).toBe(200);
  });

  it('where the platform has no source of random numbers the key says that it is a weaker one, and is still of that form', () => {
    for (const none of [undefined, {}, { getRandomValues: 'no' }]) {
      vi.stubGlobal('crypto', none);
      const keys = Array.from({ length: 50 }, () => newIdempotencyKey());
      for (const key of keys) {
        expect(key).toMatch(/^weak-[0-9a-z-]+$/);
        expect(key.length).toBeLessThanOrEqual(64);
      }
      expect(new Set(keys).size).toBe(50);
    }
    vi.stubGlobal('crypto', { getRandomValues: () => { throw new Error('no'); } });
    expect(newIdempotencyKey()).toMatch(/^weak-/);
  });

  it('the store makes its keys with newIdempotencyKey unless it is handed another way', async () => {
    const r = await rig({ picker: { newIdempotencyKey: undefined } });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(keyOf(r.calls('createHold')[0])).toMatch(/^[0-9a-f-]{36}$/);
  });

  it("a host's key is sent when it is 1 to 255 printable ASCII characters, ! to ~; any other is refused with one clear error, and the store's own key is sent", async () => {
    const good = ['k', '!~', 'host-key_01.ABC:/+=', 'a'.repeat(255)];
    const bad: unknown[] = ['', 'a'.repeat(256), 'has space', ' lead', 'tab\there', 'line\nfeed', 'é', 'key\u0000', '\u007f', 42, null];
    for (const key of good) {
      const r = await rig({ picker: { newIdempotencyKey: () => key } });
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect([key.length, keyOf(r.calls('createHold')[0])]).toEqual([key.length, key]);
      r.store.stop();
    }
    for (const key of bad) {
      const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
      const r = await rig({ picker: { newIdempotencyKey: () => key as string } });
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      r.store.toggleSeat('S1-B-4');
      await r.settle();
      const sent = r.holdCalls().map(keyOf);
      expect([JSON.stringify(key), sent.length]).toEqual([JSON.stringify(key), 2]);
      for (const one of sent) expect([JSON.stringify(key), one]).toEqual([JSON.stringify(key), expect.stringMatching(/^[0-9a-f-]{36}$/)]);
      // Once for the store, however many keys it refuses: a TypeError that says what a key must be.
      expect(reported).toHaveBeenCalledTimes(1);
      const error = reported.mock.calls[0]?.[0];
      expect(error).toBeInstanceOf(TypeError);
      expect((error as TypeError).message).toBe('newIdempotencyKey answered a key that is not 1 to 255 printable ASCII characters (! to ~): the store sent a key of its own');
      reported.mockRestore();
      r.store.stop();
    }
  });

  it("a host's newIdempotencyKey that throws: the store sends a key of its own, and what it threw is reported once for the store", async () => {
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    onTestFinished(() => {
      reported.mockRestore();
    });
    const thrown = new Error('the key of the host');
    let made = 0;
    // It throws twice, then answers a key of the wrong shape twice: each is reported once, and apart.
    const r = await rig({
      picker: {
        newIdempotencyKey: () => {
          made += 1;
          if (made <= 2) throw thrown;
          return 'has space';
        },
      },
    });
    for (const seat of ['S1-B-3', 'S1-B-4', 'S1-B-5', 'S1-B-6']) {
      r.store.toggleSeat(seat);
      await r.settle();
    }
    expect(made).toBe(4);
    const sent = r.holdCalls().map(keyOf);
    expect(sent).toHaveLength(4);
    for (const one of sent) expect(one).toMatch(/^[0-9a-f-]{36}$/);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4', 'S1-B-5', 'S1-B-6']);
    expect(reported.mock.calls.map(([error]) => error)).toEqual([thrown, expect.any(TypeError)]);
  });
});

describe('a selection that leaves a single seat', () => {
  it('a stranding selection sets stranded and hint.stranded and still sends the hold', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-B-2');
    expect(r.state().stranded).toEqual(['S1-B-1']);
    expect(r.state().message).toEqual({ key: 'hint.stranded' });
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-2']);
    expect(r.state().stranded).toEqual(['S1-B-1']);
    // Taking the stranded seat too leaves none, and the hint goes.
    r.store.toggleSeat('S1-B-1');
    await r.settle();
    expect(r.state().stranded).toEqual([]);
    expect(r.state().message).toBeNull();
  });

  it('a seat between the buyer\'s seat and a taken one is stranded once the section\'s document says which are taken', async () => {
    const r = await rig();
    r.service.takeAsOther(['S1-B-6']);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().stranded).toEqual([]);
    r.store.openSection('S1');
    await r.settle();
    expect(r.state().stranded).toEqual(['S1-B-5']);
    // A seat at a table has no neighbour in a row: tables are not looked at.
    vi.useRealTimers();
    const tables = await rig({ chart: MIXED });
    tables.store.toggleSeat('T1-2');
    await tables.settle();
    expect(tables.state().stranded).toEqual([]);
  });
});

describe('what a category is called, and its colour', () => {
  it('the name and the price come from the host, by the seller\'s category id; the colour, and a name the host gives none for, from the chart', async () => {
    const r = await rig({ picker: { categoryText: { A: { name: 'Evening stalls', price: 'what A costs' }, B: { price: 'what B costs' }, unsold: { name: 'Nothing' } } } });
    expect(r.state().categories).toEqual({
      A: { name: 'Evening stalls', price: 'what A costs', color: '#1F6FEB' },
      B: { name: 'Band B', price: 'what B costs', color: '#D29922' },
    });
    vi.useRealTimers();
    const plain = await rig();
    expect(plain.state().categories).toEqual({ A: { name: 'Band A', color: '#1F6FEB' }, B: { name: 'Band B', color: '#D29922' } });
  });

  it('a category the seller sells and the chart does not have has what the host gives and nothing made up', async () => {
    const r = await rig({
      picker: { categoryText: { evening: { name: 'Evening', price: 'what it costs' } }, theme: { categoryColors: { A: '#000000', late: '#111111' } } },
      wrap: tampering('readMap', (value) => ({ ...value, categories: { A: { priceRef: 'a' }, evening: { priceRef: 'e' }, late: { priceRef: 'l' }, constructor: { priceRef: 'c' } } })),
    });
    expect(r.state().categories).toEqual({
      A: { name: 'Band A', color: '#000000' },
      evening: { name: 'Evening', price: 'what it costs' },
      late: { color: '#111111' },
      constructor: {},
    });
    expect(defaultTheme.categoryColors).toBeUndefined();
  });

  it('host text that is no text is not shown', async () => {
    const r = await rig({ picker: { categoryText: { A: { name: 7, price: {} }, B: null } as unknown as Record<string, { name?: string; price?: string }> } });
    expect(r.state().categories).toEqual({ A: { name: 'Band A', color: '#1F6FEB' }, B: { name: 'Band B', color: '#D29922' } });
  });
});

describe('the flags of the seats of a hold', () => {
  it('a seat asked for by its id shows its flags, and a seat without any shows none', async () => {
    const r = await rig({ chart: BALCONY });
    // SL-A-1 is a wheelchair space: the store asks about it, and the buyer says yes.
    r.store.toggleSeat('SL-A-1');
    r.store.acceptConfirmation();
    r.store.toggleSeat('SL-A-2');
    r.store.toggleSeat('BL-B-6');
    r.store.toggleSeat('SR-A-3');
    await r.settle();
    expect(r.state().holdFlags).toEqual({ 'SL-A-1': ['wheelchair'], 'SL-A-2': ['companion'], 'BL-B-6': ['restricted_view'], 'SR-A-3': [] });
    // Beside the flags, the section of each seat, by the store's own lookup.
    expect(r.state().holdSections).toEqual({ 'SL-A-1': 'SL', 'SL-A-2': 'SL', 'BL-B-6': 'BL', 'SR-A-3': 'SR' });
    r.store.toggleSeat('SL-A-2');
    await r.settle();
    expect(Object.keys(r.state().holdFlags).sort()).toEqual(['BL-B-6', 'SL-A-1', 'SR-A-3']);
    expect(Object.keys(r.state().holdSections).sort()).toEqual(['BL-B-6', 'SL-A-1', 'SR-A-3']);
    await r.store.releaseHold();
    expect(r.state().holdFlags).toEqual({});
    expect(r.state().holdSections).toEqual({});
  });

  it('the section of a seat at a table is the table, and a state that did not change keeps the same record', async () => {
    const r = await rig({ chart: MIXED });
    r.store.toggleSeat('T1-2');
    r.store.toggleSeat('S1-2-3');
    await r.settle();
    expect(r.state().holdSections).toEqual({ 'T1-2': 'T1', 'S1-2-3': 'S1' });
    const before = r.state().holdSections;
    await r.advance(2000);
    expect(r.state().holdSections).toBe(before);
  });

  /** Every seat of S1 but the wheelchair seat and its companion is taken: the best two of A are those two. */
  const others = THEATRE.levels[0]?.sections?.[0]?.rows.flatMap((row) => row.seats.map((seat) => seat.id)).filter((id) => id !== 'S1-A-1' && id !== 'S1-A-2') ?? [];

  it('a seat chosen by a request for the best seats shows its flags too', async () => {
    const r = await rig({ mock: { rules: { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'released' } } });
    r.service.takeAsOther(others);
    r.store.requestBestAvailable('A', 2);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
    expect(r.state().holdFlags).toEqual({ 'S1-A-1': ['wheelchair'], 'S1-A-2': ['companion'] });
  });

  it('on a split chart the section of a chosen seat is read for its flags, though the buyer never opened it', async () => {
    const r = await rig({ mock: { split: true, rules: { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'released' } } });
    r.service.takeAsOther(others);
    r.forget();
    r.store.requestBestAvailable('A', 2);
    await r.settle();
    expect(r.state().holdFlags).toEqual({ 'S1-A-1': ['wheelchair'], 'S1-A-2': ['companion'] });
    // One read, of the section the hold names, and the section is not kept: the buyer did not open it.
    expect(r.calls('readChartSection').map((call) => call.args[1])).toEqual(['S1']);
    expect(r.state().sections).toEqual({});
    // Where the seats are is known all the same.
    expect(r.state().holdSections).toEqual({ 'S1-A-1': 'S1', 'S1-A-2': 'S1' });
    // The same hold again asks for nothing.
    r.store.requestBestAvailable('B', 1);
    await r.settle();
    expect(r.calls('readChartSection').map((call) => call.args[1])).toEqual(['S1', 'S2']);
    expect(Object.keys(r.state().holdFlags)).toHaveLength(3);
  });

  it('where the printed name leads nowhere the sections are read one by one until the seat is found, and a seat no section has is looked for once', async () => {
    const renamed = (inner: SeatingAdapter): SeatingAdapter => {
      const answer = async (result: Promise<AdapterResult<Hold>>): Promise<AdapterResult<Hold>> => {
        const made = await result;
        return made.ok ? { ok: true, value: { ...made.value, seats: [...made.value.seats.map((seat) => ({ ...seat, section: 'Parterre' })), { seatId: 'ghost', section: 'Parterre', seat: '1', category: 'B' }] } } : made;
      };
      return override(inner, { createHold: (request, options) => answer(inner.createHold(request, options)), changeHold: (id, request, options) => answer(inner.changeHold(id, request, options)) });
    };
    const r = await rig({ mock: { split: true }, wrap: renamed });
    r.forget();
    r.store.requestBestAvailable('B', 1);
    await r.settle();
    expect(r.calls('readChartSection').map((call) => call.args[1])).toEqual(['S1', 'S2']);
    expect(Object.keys(r.state().holdFlags)).toHaveLength(1);
    // The section of the seat is the one that has it, whatever the hold prints; the seat no section has has none.
    const found = r.state().hold?.seats.find((seat) => seat.seatId !== 'ghost')?.seatId ?? '';
    expect(r.state().holdSections).toEqual({ [found]: 'S2' });
    r.forget();
    r.store.requestBestAvailable('B', 1);
    await r.settle();
    // The new seat is in S2 again: one read. The seat nobody has is not looked for a second time.
    expect(r.calls('readChartSection').map((call) => call.args[1])).toEqual(['S2']);
    expect(Object.keys(r.state().holdFlags)).toHaveLength(2);
  });
});

describe('the store checks the type of every document it reads', () => {
  type Change = (value: Record<string, unknown>) => unknown;
  const lacking = (key: string): Change => (value) => without(value, key);
  const having = (key: string, item: unknown): Change => (value) => ({ ...value, [key]: item });
  const rules = (item: unknown): Change => (value) => ({ ...value, rules: { ...(value.rules as object), ...(item as object) } });

  const maps: [string, Change][] = [
    ['no state', lacking('state')],
    ['a state that is a number', having('state', 1)],
    ['no chartHash', lacking('chartHash')],
    ['no chartPath', lacking('chartPath')],
    ['categories that are a list', having('categories', [])],
    ['a category that is a text', having('categories', { A: 'a' })],
    ['no rules', lacking('rules')],
    ['maxSeatsPerOrder as a text', rules({ maxSeatsPerOrder: '8' })],
    ['maxSeatsPerOrder that is no number', rules({ maxSeatsPerOrder: Number.NaN })],
    ['maxSeatsPerOrder of 0', rules({ maxSeatsPerOrder: 0 })],
    ['holdSeconds as a text', rules({ holdSeconds: '600' })],
    ['a list', () => []],
    ['null', () => null],
  ];
  it.each(maps)('a map with %s is an answer that cannot be read: at the start no map is shown, and nothing is asked again', async (_name, change) => {
    const r = await rig({ wrap: tampering('readMap', change) });
    expect(r.state().status).toBe('unavailable');
    expect(r.state().map).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().maxSeats).toBe(0);
    await r.advance(60 * SECOND);
    expect(methods(r.calls())).toEqual(['readMap']);
  });

  it.each(maps)('a map with %s at a poll keeps the map there was, and says so once', async (_name, change) => {
    let on = false;
    const r = await rig({ wrap: tampering('readMap', change, () => on) });
    const map = r.state().map;
    on = true;
    r.service.setState('closed');
    await r.advance(6000);
    expect(r.state().map).toBe(map);
    expect(r.state().selectable).toBe(true);
    expect(r.state().maxSeats).toBe(8);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    // It is read again at its interval and no sooner, and a map that can be read again is taken.
    expect(r.calls('readMap')).toHaveLength(2);
    on = false;
    await r.advance(6000);
    expect(r.calls('readMap')).toHaveLength(3);
    expect(r.state().map?.state).toBe('closed');
    expect(r.state().message).toEqual({ key: 'state.closed' });
  });

  it('a malformed overlay is not required of a map: the map is taken without it', async () => {
    const r = await rig({ picker: { oneCategoryPerHold: true }, wrap: tampering('readMap', (value) => ({ ...value, overlay: { sections: 'all', seats: [1] } })) });
    expect(r.state().status).toBe('ready');
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it('an overlay says what a section and a seat are sold as, a seat before its section', async () => {
    const r = await rig({
      picker: { oneCategoryPerHold: true },
      wrap: (inner) => tampering('createHold', (value) => ({ ...value, seats: (value.seats as { seatId: string }[]).map((seat) => ({ ...seat, category: 'B' })) }))(
        tampering('readMap', (value) => ({ ...value, overlay: { sections: { S1: 'B' }, seats: { 'S1-B-4': 'A' } } }))(inner),
      ),
    });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.forget();
    // S1-B-4 is sold as A by the overlay, though its section is sold as B.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().message).toEqual({ key: 'limit.category' });
    r.store.toggleSeat('S2-D-1');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
  });

  const availabilities: [string, Change][] = [
    ['no sections', lacking('sections')],
    ['sections that are a list', having('sections', [])],
    ['a section that is null', (value) => ({ sections: { ...(value.sections as object), S1: null } })],
    ['a section with no free', (value) => ({ sections: { ...(value.sections as object), S1: { v: 'x' } } })],
    ['a free count as a text', (value) => ({ sections: { ...(value.sections as object), S1: { v: 'x', free: { A: '29' } } } })],
    ['a free count that is no number', (value) => ({ sections: { ...(value.sections as object), S1: { v: 'x', free: { A: Number.NaN } } } })],
    ['a free count below zero', (value) => ({ sections: { ...(value.sections as object), S1: { v: 'x', free: { A: -1 } } } })],
    ['a v that is a number', (value) => ({ sections: { ...(value.sections as object), S1: { v: 5, free: { A: 29 } } } })],
  ];
  it.each(availabilities)('availability with %s keeps the counts there were, and reads again at the next poll', async (_name, change) => {
    let on = false;
    const r = await rig({ wrap: tampering('readAvailability', change, () => on) });
    const free = r.state().free;
    on = true;
    r.service.takeAsOther(['S1-B-5']);
    await r.advance(2000);
    expect(r.state().free).toBe(free);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.calls('readAvailability')).toHaveLength(2);
    on = false;
    await r.advance(2000);
    expect(r.calls('readAvailability')).toHaveLength(3);
    expect(r.state().free.S1).toEqual({ A: 29 });
    expect(r.state().message).toBeNull();
  });

  it.each(availabilities)('availability with %s at the start is not shown', async (_name, change) => {
    const r = await rig({ wrap: tampering('readAvailability', change) });
    expect(r.state().status).toBe('unavailable');
    expect(r.state().free).toEqual({});
    await r.advance(30 * SECOND);
    expect(r.calls('readAvailability')).toHaveLength(1);
  });

  const takens: [string, Change][] = [
    ['taken that is a text', having('taken', 'S1-B-5')],
    ['no taken', lacking('taken')],
    ['a taken seat that is a number', having('taken', ['S1-B-5', 5])],
    ['a v that is a number', having('v', 5)],
  ];
  it.each(takens)('a section document with %s keeps what was known of the section, and is not asked again until the section changes', async (_name, change) => {
    let on = false;
    const r = await rig({ wrap: tampering('readSectionTaken', change, () => on) });
    r.service.takeAsOther(['S1-B-5']);
    r.store.openSection('S1');
    await r.settle();
    const taken = r.state().taken.S1;
    expect([...(taken ?? [])]).toEqual(['S1-B-5']);
    on = true;
    r.service.takeAsOther(['S1-B-6']);
    await r.advance(2000);
    expect(r.calls('readSectionTaken')).toHaveLength(2);
    expect(r.state().taken.S1).toBe(taken);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    await r.advance(20 * SECOND);
    expect(r.calls('readSectionTaken')).toHaveLength(2);
    on = false;
    r.service.takeAsOther(['S1-B-7']);
    await r.advance(2000);
    expect(r.calls('readSectionTaken')).toHaveLength(3);
    expect(r.state().taken.S1?.size).toBe(3);
  });

  const holds: [string, Change][] = [
    ['seats that are no list', having('seats', 'S1-B-3')],
    ['no seats', lacking('seats')],
    ['a seat with no seatId', (value) => ({ ...value, seats: [{ section: 'Stalls', seat: '3', category: 'A' }] })],
    ['a seat that is a text', having('seats', ['S1-B-3'])],
    ['a seat whose row is a number', (value) => ({ ...value, seats: [{ seatId: 'S1-B-3', section: 'Stalls', row: 2, seat: '3', category: 'A' }] })],
    ['a seat with no category', (value) => ({ ...value, seats: [{ seatId: 'S1-B-3', section: 'Stalls', seat: '3' }] })],
    ['a version as a text', having('version', '0')],
    ['a version that is no number', having('version', Number.NaN)],
    ['a version below zero', having('version', -1)],
    ['a version that is not whole', having('version', 0.5)],
    ['an expiresAt as a text', having('expiresAt', String(T0S + 600))],
    ['an expiresAt that is no number', having('expiresAt', Number.POSITIVE_INFINITY)],
    ['no now', lacking('now')],
    ['a now as a text', having('now', String(T0S))],
    ['no holdId', lacking('holdId')],
    ['an empty holdId', having('holdId', '')],
    ['no state', lacking('state')],
    ['places that are no list', having('places', { areaId: 'GA1' })],
    ['places with a quantity as a text', having('places', [{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: '2' }])],
    ['null', () => null],
  ];
  it.each(holds)('a new hold answered with %s is not shown: the tap is undone, the general message, and nothing more is sent', async (_name, change) => {
    const r = await rig({ wrap: tampering('createHold', change) });
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.holds).toEqual([]);
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['createHold']);
  });

  it.each(holds)('a change answered with %s keeps the hold there was, and reads the hold once to learn what became of it', async (_name, change) => {
    const r = await rig({ wrap: tampering('changeHold', change) });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    // The change had landed: the read says so, and the cart is true.
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().hold?.version).toBe(1);
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
  });

  it.each(holds)('a read of the hold answered with %s says nothing of the hold: it stays to be read, at the polls and no faster, and no tap makes a hold in its place', async (_name, change) => {
    let on = true;
    const r = await rig({
      setup: async (service) => ({ resumeHoldId: ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())).holdId }),
      wrap: tampering('readHold', change, () => on),
    });
    await r.advance(1999);
    expect(r.calls('readHold')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(true);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.holds).toEqual([]);
    await r.advance(1 + 8 * SECOND);
    // No loop, and less often each time: after 2 s, then after 4 s more.
    expect(r.calls('readHold')).toHaveLength(3);
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    // The tap asks for the hold once more, and is not sent.
    expect(methods(r.holdCalls())).toEqual(['readHold']);
    expect(r.state().pending).toEqual({ add: [], remove: [] });
    on = false;
    await r.advance(16 * SECOND);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().busy).toBe(false);
  });

  it.each([['a text', 'yes'], ['a number', 1], ['nothing', undefined]])('a release answered with released as %s keeps the hold and reads it once', async (_name, released) => {
    const r = await rig({ wrap: tampering('releaseHold', () => ({ released })) });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.forget();
    // An answer that cannot be read: nobody can say that it was released.
    expect(await r.store.releaseHold()).toBe(false);
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['releaseHold', 'readHold']);
    // The release had landed, and the read says so: the hold is gone, as the buyer asked, and there is nothing to say.
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    expect(r.holds[r.holds.length - 1]).toBeNull();
  });

  it('a release answered released: false with a state the picker does not know keeps the hold and reads it', async () => {
    let on = true;
    const r = await rig({ wrap: (inner) => override(inner, { releaseHold: (id, options) => (on ? Promise.resolve({ ok: true, value: { released: false, state: 'frozen' } }) : inner.releaseHold(id, options)) }) });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.forget();
    await r.store.releaseHold();
    await r.settle();
    // The release is the test's own answer, which the service never saw: then the read.
    expect(methods(r.holdCalls())).toEqual(['readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    on = false;
    await r.store.releaseHold();
    expect(r.state().hold).toBeNull();
  });
});

describe('30,000 seats', () => {
  it('the sample arena, split: it loads, sections open and close, holds are made and released, and a tap copies no seat', { timeout: 60_000 }, async () => {
    const arena = generateArena();
    const r = await rig({ chart: arena, mock: { split: true, rules: { holdSeconds: 600, maxSeatsPerOrder: 8 } } });
    expect(r.state().status).toBe('ready');
    expect(r.state().index?.levels[0]?.sections).toHaveLength(100);
    expect(r.state().sections).toEqual({});
    expect(Object.keys(r.state().free)).toHaveLength(101);
    expect(r.calls('readChartSection')).toEqual([]);

    for (const id of ['S101', 'S102', 'S201']) r.store.openSection(id);
    await r.settle();
    expect(Object.keys(r.state().sections).sort()).toEqual(['S101', 'S102', 'S201']);
    expect(r.state().sections.S101?.rows).toHaveLength(15);

    // A tap, its answer, a second tap, a removal and a release: none of them makes a new index, a new record of
    // sections or a new section, and the taken sets are the ones there were.
    const seat = (section: string, row: number, index: number): string => r.state().sections[section]?.rows[row]?.seats[index]?.id ?? '';
    const before = r.state();
    const sections = { ...before.sections };
    const kept = (): void => {
      const now = r.state();
      expect(now.index).toBe(before.index);
      expect(now.sections).toBe(before.sections);
      expect(now.free).toBe(before.free);
      expect(now.taken).toBe(before.taken);
      expect(now.levels).toBe(before.levels);
      expect(now.categories).toBe(before.categories);
      for (const [id, section] of Object.entries(sections)) expect(now.sections[id]).toBe(section);
    };
    const [first, second, third] = [seat('S101', 0, 5), seat('S101', 0, 6), seat('S201', 3, 9)];
    r.store.toggleSeat(first);
    kept();
    await r.settle();
    kept();
    r.store.toggleSeat(second);
    r.store.toggleSeat(third);
    await r.settle();
    kept();
    expect(ids(r.state().hold)).toEqual([first, second, third].sort());
    expect(seatCategory(arena.levels[0]?.sections?.[0]?.rows[0]?.seats[5] ?? { id: '', label: '', x: 0, y: 0, rank: 1, flags: [] }, undefined, { id: '', name: '', defaultCategory: 'LOWER', rows: [] })).toBe('LOWER');
    r.store.toggleSeat(second);
    await r.settle();
    kept();
    await r.store.releaseHold();
    expect(r.state().hold).toBeNull();

    // The best seats, in a section nobody opened: the hold shows their flags, and the section is not kept.
    r.store.requestBestAvailable('UPPER', 4);
    await r.settle();
    expect(r.state().hold?.seats).toHaveLength(4);
    expect(Object.keys(r.state().holdFlags)).toHaveLength(4);
    expect(Object.keys(r.state().sections).sort()).toEqual(['S101', 'S102', 'S201']);
    await r.store.releaseHold();

    // closeSection frees what openSection took.
    for (const id of ['S101', 'S102', 'S201']) r.store.closeSection(id);
    expect(r.state().sections).toEqual({});
    expect(r.state().taken).toEqual({});
    r.forget();
    r.store.toggleSeat(first);
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    // At the interval it reads availability and nothing of a section.
    await r.advance(6000);
    expect(r.calls('readSectionTaken')).toEqual([]);
    expect(r.calls('readChartSection')).toEqual([]);
  });

  it('the sample arena, whole: every section is loaded once, and a tap copies no seat', { timeout: 60_000 }, async () => {
    const r = await rig({ chart: generateArena() });
    expect(r.state().status).toBe('ready');
    expect(Object.keys(r.state().sections)).toHaveLength(100);
    const before = r.state();
    const id = before.sections.S140?.rows[14]?.seats[0]?.id ?? '';
    // A wheelchair space: asked about, and confirmed.
    r.store.toggleSeat(id);
    expect(r.state().confirmation).toEqual({ kind: 'wheelchair', seatId: id });
    r.store.acceptConfirmation();
    await r.settle();
    expect(ids(r.state().hold)).toEqual([id]);
    expect(r.state().holdFlags[id]).toEqual(['wheelchair']);
    expect(r.state().sections).toBe(before.sections);
    expect(r.state().index).toBe(before.index);
    expect(r.calls('readChart')).toHaveLength(1);
  });
});
