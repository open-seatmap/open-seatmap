// The words of the map, moved out of the map view: a seat, a place and what
// is free in it, said as the map's line says them, and a place's caption.
// Each case of the moved words is one the map view's tests held before the
// move, on the same chart and the same store.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Section } from '../format/index';
import type { PickerOptions } from './api';
import { buildModel } from './canvas/model';
import { THEATRE, HALL, MIXED, rig, type Rig } from './rig.test';
import { formatString, type PickerStrings, type StringKey } from './strings';
import { captionOf, freeWords, placeWords, seatName, type SeatInfo, type Words } from './words';

afterEach(() => {
  vi.useRealTimers();
});

const text = (key: StringKey, vars: Record<string, string | number> = {}): string => formatString(undefined, key, vars);
const join = (...parts: string[]): string => parts.join(text('text.separator'));

/** A rig whose store was made with these options of the picker, and the options as the map view is handed them. */
async function rigWith(picker: Partial<PickerOptions>, chart = THEATRE): Promise<{ r: Rig; options: PickerOptions }> {
  const r = await rig({ chart, picker });
  return { r, options: { adapter: r.window, ...picker } };
}

/** The words of a store's state as the map view hands them: its held seats, and the seats of every section it has read. */
function wordsOf(r: Rig, strings?: Partial<PickerStrings>): Words {
  const state = r.state();
  const say = (key: StringKey, vars: Record<string, string | number> = {}): string => formatString(strings, key, vars);
  const seats = new Map<string, SeatInfo>();
  for (const [id, section] of Object.entries(state.sections) as [string, Section][]) {
    const name = say('section.name', { name: section.name });
    for (const row of section.rows) for (const seat of row.seats) seats.set(seat.id, { placeId: id, name, row, seat, place: section });
  }
  return { state, held: new Set(state.hold?.seats.map((seat) => seat.seatId) ?? []), seats, text: say, join: (parts) => parts.join(say('text.separator')) };
}

describe('the words of the map', () => {
  it('freeWords: the free places of each category, by its name and the count', async () => {
    const r = await rig();
    const words = wordsOf(r);
    // As the map's line says a tapped wedge's: each category's name, then section.free.
    expect(freeWords(r.state().free.S1, words)).toEqual(['Band A', text('section.free', { count: 30 })]);
    expect(freeWords(undefined, words)).toEqual([]);
  });

  it("seatName: a seat by its section, row and seat, and its state", async () => {
    const r = await rig();
    r.store.openSection('S1');
    await r.settle();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    const words = wordsOf(r);
    // As the map's line says a tapped seat held.
    expect(seatName('S1-B-3', words)).toBe(join(text('section.name', { name: 'Stalls' }), text('row.name', { name: 'B' }), text('seat.name', { name: '3' }), text('seat.yours')));
    expect(seatName('S1-B-4', words)).toBe(join('Stalls', 'Row B', 'Seat 4', text('seat.free')));
    expect(seatName('NOPE', words)).toBeUndefined();
  });

  it('seatName: a seat on its way out of the hold is named as one, never as free, until the service answers', async () => {
    const r = await rig();
    r.store.openSection('S1');
    await r.settle();
    r.store.toggleSeat('S1-B-3');
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    r.store.toggleSeat('S1-B-4');
    expect(r.state().pending.remove).toEqual(['S1-B-4']);
    // As the map's line says a seat it draws as releasing.
    expect(seatName('S1-B-4', wordsOf(r))).toBe(join('Stalls', 'Row B', 'Seat 4', text('seat.releasing')));
    await r.settle();
    expect(seatName('S1-B-4', wordsOf(r))).toBe(join('Stalls', 'Row B', 'Seat 4', text('seat.free')));
  });

  it('placeWords: a place by its name and what is free in it', async () => {
    const r = await rig();
    const level = buildModel(r.state().index as NonNullable<ReturnType<Rig['state']>['index']>).levels[0];
    if (level === undefined) throw new Error('theatre-50 has no level');
    // As the map's line says a tapped wedge's: section.name, then freeWords.
    expect(placeWords(level, 'S1', wordsOf(r))).toBe(join(text('section.name', { name: 'Stalls' }), 'Band A', text('section.free', { count: 30 })));
    expect(placeWords(level, 'NOPE', wordsOf(r))).toBeUndefined();
  });
});

describe('the caption of a place', () => {
  it("is its name, its category's name and price from categoryText, and its free count in section.free", async () => {
    const { r, options } = await rigWith({ categoryText: { A: { name: 'Band A', price: '$25.00' } } });
    const strings = { 'section.free': 'Free: {count}' };
    const say = (key: StringKey, vars?: Record<string, string | number>): string => formatString(strings, key, vars);
    r.service.takeAsOther(['S1-C-1', 'S1-C-2', 'S1-C-3', 'S1-C-4', 'S1-C-5', 'S1-C-6', 'S1-C-7']);
    await r.advance(2_000);
    await r.settle();
    expect(captionOf('S1', r.state(), options, say)).toEqual({ title: 'Stalls', detail: 'Band A · $25.00', free: 'Free: 23' });
    // A category with no text of the host's: no detail, whatever the chart calls it.
    expect(captionOf('S2', r.state(), options, say)).toEqual({ title: 'Circle', detail: '', free: 'Free: 20' });
    // A place the index has not, and an index not read: none.
    expect(captionOf('NOPE', r.state(), options, say)).toBeNull();
    expect(captionOf('S1', { ...r.state(), index: null }, options, say)).toBeNull();
  });

  it("takes the host's words: section.name for a section, section.category for a name and a price, and either alone as it is", async () => {
    const { r, options } = await rigWith({ categoryText: { A: { name: 'A석', price: '₩25,000' }, B: { price: '₩15,000' } } });
    const strings = { 'section.name': '{name} 구역', 'section.category': '{name}, {price}', 'section.free': '남은 좌석 {count}' };
    const say = (key: StringKey, vars?: Record<string, string | number>): string => formatString(strings, key, vars);
    expect(captionOf('S1', r.state(), options, say)).toEqual({ title: 'Stalls 구역', detail: 'A석, ₩25,000', free: '남은 좌석 30' });
    expect(captionOf('S2', r.state(), options, say)?.detail).toBe('₩15,000');
    const named = await rigWith({ categoryText: { B: { name: 'Band B' } } });
    expect(captionOf('S2', named.r.state(), named.options, text)?.detail).toBe('Band B');
  });

  it("goes by what the map's overlay says a place is sold as, else by its default category; a table and a standing area by their own names", async () => {
    const { r, options } = await rigWith({ categoryText: { A: { name: 'Band A', price: '$25.00' }, B: { name: 'Band B', price: '$15.00' } } });
    expect(captionOf('S1', { ...r.state(), map: { ...(r.state().map as NonNullable<ReturnType<Rig['state']>['map']>), overlay: { sections: { S1: 'B' } } } }, options, text)?.detail).toBe('Band B · $15.00');
    const hall = await rigWith({ categoryText: { A: { name: 'Band A' } } }, HALL);
    expect(captionOf('GA1', hall.r.state(), hall.options, text)).toEqual({ title: 'Standing', detail: 'Band A', free: text('section.free', { count: 10 }) });
    const mixed = await rigWith({}, MIXED);
    const table = MIXED.levels[0]?.tables?.[0];
    expect(captionOf(table?.id ?? '', mixed.r.state(), mixed.options, text)?.title).toBe(table?.name);
    // Where availability says nothing of a place, no free count is told.
    expect(captionOf('S1', { ...r.state(), free: {} }, options, text)?.free).toBe('');
  });

  it('reads the free counts that are numbers from 0 up, and nothing else of them', async () => {
    const { r, options } = await rigWith({});
    const state = { ...r.state(), free: { S1: { A: 4, B: 3, C: -2, D: Number.NaN, E: Infinity, F: '9' as unknown as number } } };
    expect(captionOf('S1', state, options, text)?.free).toBe(text('section.free', { count: 7 }));
  });
});
