// The store and accessible seats: the rule of the event in the state, the
// confirmation before a wheelchair space is asked for, a companion seat that
// goes with its wheelchair space, and a request for the best seats that asks
// for wheelchair spaces. Against the mock, whose rule is `reserved` unless a
// test says otherwise. What the store does with the refusal of a service is
// in `store.codes.test.ts`; the rules themselves in `accessible.test.ts`.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Hold, SeatingAdapter } from './adapter';
import { wheelchairSpacesFor } from './index';
import { HALL, MIXED, THEATRE, flagged, fresh, ids, noting, ok, rig, tampering, type Rig } from './rig.test';

afterEach(() => {
  vi.useRealTimers();
});

// theatre-50 as the sample has it: S1-A-1 is a wheelchair space and S1-A-2 its companion, in row A of S1.
// TWO adds a second row of accessible seats: S1-B-4 and S1-B-6 are wheelchair spaces, S1-B-5 a companion seat.
const TWO = flagged(THEATRE, { 'S1-B-4': ['wheelchair'], 'S1-B-5': ['companion'], 'S1-B-6': ['wheelchair'] });
// PLATFORM: S1-C-1 and S1-C-2 have both flags, and S1-C-4 is a companion seat whose only wheelchair spaces they are.
const PLATFORM = flagged(THEATRE, { 'S1-C-1': ['wheelchair', 'companion'], 'S1-C-2': ['wheelchair', 'companion'], 'S1-C-4': ['companion'] });

const RELEASED = { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'released' } as const;
const NONE = { add: [], remove: [] };
/** The hint about a free seat left on its own: S1-A-1, where S1-A-2 is wanted without it. No call is held back for it. */
const HINT = { key: 'hint.stranded' };
const SECOND = 1000;
/** How long until the store has read the map again by itself: every third poll, two seconds apart. */
const MAP_READ = 6 * SECOND;
const asks = (seatId: string): { kind: 'wheelchair'; seatId: string } => ({ kind: 'wheelchair', seatId });
const created = (r: Rig): unknown[] => r.calls('createHold').map((call) => call.args[0]);
const changed = (r: Rig): unknown[] => r.calls('changeHold').map((call) => call.args[1]);
/** What the changes asked for, without the version each named. */
const changes = (r: Rig): unknown[] => changed(r).map((body) => ({ ...(body as object), version: undefined }));
const add = (...seats: string[]): unknown => ({ add: { seats }, version: undefined });
const remove = (...seats: string[]): unknown => ({ remove: { seats }, version: undefined });

/** Taps a wheelchair space and says yes to the question. */
function take(r: Rig, seatId: string): void {
  r.store.toggleSeat(seatId);
  r.store.acceptConfirmation();
}

/** A rig whose buyer holds these seats, the wheelchair spaces confirmed, with the calls so far forgotten. */
async function holding(seats: string[], options: Parameters<typeof rig>[0] = {}): Promise<Rig> {
  const r = await rig(options);
  for (const seat of seats) {
    r.store.toggleSeat(seat);
    r.store.acceptConfirmation();
  }
  await r.advance(3 * (options.mock?.latencyMs ?? 0));
  expect(ids(r.state().hold)).toEqual([...seats].sort());
  expect(r.state().confirmation).toBeNull();
  r.forget();
  return r;
}

describe('the rule of the event in the state', () => {
  it('is reserved before a map is read, for a map that does not say, and for one that says reserved', async () => {
    const idle = await rig({ start: false });
    expect(idle.state().accessibleSeats).toBe('reserved');
    expect(idle.state().confirmation).toBeNull();
    vi.useRealTimers();
    const absent = await rig();
    expect(absent.state().map?.rules.accessibleSeats).toBeUndefined();
    expect(absent.state().accessibleSeats).toBe('reserved');
    vi.useRealTimers();
    const said = await rig({ mock: { rules: { holdSeconds: 600, maxSeatsPerOrder: 8, accessibleSeats: 'reserved' } } });
    expect(said.state().accessibleSeats).toBe('reserved');
  });

  it('is released for a map that says exactly that', async () => {
    const r = await rig({ mock: { rules: RELEASED } });
    expect(r.state().accessibleSeats).toBe('released');
  });

  it.each([['a word the store does not know', 'open'], ['released in other letters', 'Released'], ['true', true], ['a number', 1], ['null', null], ['a list', ['released']]])(
    'is reserved for %s',
    async (_name, value) => {
      const r = await rig({ wrap: tampering('readMap', (map) => ({ ...map, rules: { ...(map.rules as object), accessibleSeats: value } })) });
      expect(r.state().status).toBe('ready');
      expect(r.state().accessibleSeats).toBe('reserved');
      r.store.toggleSeat('S1-A-1');
      expect(r.state().confirmation).toEqual(asks('S1-A-1'));
    },
  );

  it('follows a map that changes between reads, both ways', async () => {
    const r = await rig();
    r.service.setAccessibleSeats('released');
    expect(r.state().accessibleSeats).toBe('reserved');
    await r.advance(MAP_READ);
    expect(r.state().accessibleSeats).toBe('released');
    r.service.setAccessibleSeats('reserved');
    await r.advance(MAP_READ);
    expect(r.state().accessibleSeats).toBe('reserved');
  });
});

describe('the confirmation before a wheelchair space is asked for', () => {
  it('a tap on a wheelchair space sends nothing: the state shows a confirmation that names the seat', async () => {
    const r = await rig();
    r.forget();
    const before = r.notified();
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(r.state().confirmation).toEqual(asks('S1-A-1'));
    expect(r.notified()).toBe(before + 1);
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
  });

  it('acceptConfirmation sends the seat as any tap is sent', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    expect(r.state().confirmation).toBeNull();
    expect(r.state().pending).toEqual({ add: ['S1-A-1'], remove: [] });
    await r.settle();
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    expect(r.state().holdFlags).toEqual({ 'S1-A-1': ['wheelchair'] });
    expect(r.state().message).toBeNull();
  });

  it('declineConfirmation sends nothing and leaves no seat pending, and the next tap on a wheelchair space asks again', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-A-1');
    r.store.declineConfirmation();
    await r.settle();
    expect(r.state().confirmation).toBeNull();
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    expect(r.holdCalls()).toEqual([]);
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(r.state().confirmation).toEqual(asks('S1-A-1'));
    expect(r.holdCalls()).toEqual([]);
  });

  it('once the buyer has said yes, a later wheelchair space is added without the question', async () => {
    const r = await holding(['S1-A-1'], { chart: TWO });
    r.store.toggleSeat('S1-B-4');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(changes(r)).toEqual([add('S1-B-4')]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-B-4']);
    // Also one that was given up and is chosen again.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().confirmation).toBeNull();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-B-4']);
  });

  it('a no is no yes: after it the question comes again, and after a yes that could not be carried out it does not', async () => {
    const r = await rig({ chart: TWO });
    r.store.toggleSeat('S1-A-1');
    r.store.declineConfirmation();
    r.store.toggleSeat('S1-B-4');
    expect(r.state().confirmation).toEqual(asks('S1-B-4'));
    // The space is another buyer's by now: the yes is said, the seat is refused, and the buyer has said it all the same.
    await r.direct(r.other.createHold({ seats: ['S1-B-4'] }, fresh()));
    r.store.acceptConfirmation();
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    r.store.toggleSeat('S1-B-6');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-6']);
  });

  it('after stop() and a new start the question comes again', async () => {
    const r = await holding(['S1-A-1'], { chart: TWO });
    r.store.stop();
    r.store.start();
    for (let tries = 0; tries < 8; tries += 1) await r.settle();
    expect(r.state().status).toBe('ready');
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().confirmation).toEqual(asks('S1-B-4'));
    expect(r.holdCalls()).toEqual([]);
  });

  it('stop() closes a confirmation that is open, and neither answer does anything afterwards', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-A-1');
    r.store.stop();
    expect(r.state().confirmation).toBeNull();
    r.store.acceptConfirmation();
    r.store.declineConfirmation();
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
  });

  it('a tap that removes a wheelchair space asks nothing', async () => {
    const r = await holding(['S1-A-1', 'S1-B-1']);
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-A-1')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().message).toBeNull();
  });

  it('a tap on a wheelchair space that is being added takes it back, and asks nothing', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-1');
    r.forget();
    // The hold is being made: the space waits behind it, confirmed, and a second tap gives it up before it is sent.
    take(r, 'S1-A-1');
    expect(r.state().pending.add).toEqual(['S1-B-1', 'S1-A-1']);
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toBeNull();
    await r.advance(200);
    expect(changed(r)).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
  });

  it('while released there is no confirmation: the space is sent at the tap', async () => {
    const r = await rig({ mock: { rules: RELEASED } });
    r.forget();
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
  });

  it('the two answers do nothing where no confirmation is open: nothing is sent, and no subscriber is called', async () => {
    const r = await holding(['S1-B-1']);
    const before = r.notified();
    const state = r.state();
    r.store.acceptConfirmation();
    r.store.declineConfirmation();
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state()).toBe(state);
    expect(r.notified()).toBe(before);
  });

  it('no confirmation is opened for a tap that would not be sent: a taken space, a full order, a map that is not on sale, a view', async () => {
    const taken = await rig();
    taken.store.openSection('S1');
    await taken.direct(taken.other.createHold({ seats: ['S1-A-1'] }, fresh()));
    await taken.advance(MAP_READ);
    taken.forget();
    taken.store.toggleSeat('S1-A-1');
    expect(taken.state().confirmation).toBeNull();
    expect(taken.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    vi.useRealTimers();

    const full = await holding(['S1-B-1'], { picker: { maxSeats: 1 } });
    full.store.toggleSeat('S1-A-1');
    expect(full.state().confirmation).toBeNull();
    expect(full.state().message).toEqual({ key: 'limit.max', vars: { max: 1 } });
    vi.useRealTimers();

    const paused = await rig();
    paused.service.setState('paused_holds');
    await paused.advance(MAP_READ);
    paused.store.toggleSeat('S1-A-1');
    expect(paused.state().confirmation).toBeNull();
    vi.useRealTimers();

    const view = await rig({ picker: { mode: 'view' } });
    view.store.toggleSeat('S1-A-1');
    expect(view.state().confirmation).toBeNull();
    for (const r of [taken, full, paused, view]) expect(r.holdCalls()).toEqual([]);
  });

  it('with one category for a hold, a wheelchair space of another category is refused for that, and not asked about', async () => {
    const r = await holding(['S2-D-1'], { picker: { oneCategoryPerHold: true } });
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toBeNull();
    expect(r.state().message).toEqual({ key: 'limit.category' });
    expect(r.holdCalls()).toEqual([]);
  });

  it('a yes is held to what is so when it is said: a space that is shown as taken by then is not asked for', async () => {
    const r = await rig();
    r.store.openSection('S1');
    await r.advance(100);
    r.store.toggleSeat('S1-A-1');
    await r.direct(r.other.createHold({ seats: ['S1-A-1'] }, fresh()));
    await r.advance(MAP_READ);
    // Reading a document is nothing the buyer did: the question is still open.
    expect(r.state().confirmation).toEqual(asks('S1-A-1'));
    expect(r.state().taken.S1?.has('S1-A-1')).toBe(true);
    r.forget();
    r.store.acceptConfirmation();
    await r.settle();
    expect(r.state().confirmation).toBeNull();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
  });

  it('a yes to a map that is no longer on sale sends nothing and says why', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-A-1');
    r.service.setState('paused_holds');
    await r.advance(MAP_READ);
    r.forget();
    r.store.acceptConfirmation();
    await r.settle();
    expect(r.state().confirmation).toBeNull();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().message).toEqual({ key: 'state.paused_holds' });
  });

  it('a yes for a space that has become the buyer\'s meanwhile, in another window, changes nothing: it is not taken for a tap that removes', async () => {
    const r = await holding(['S1-B-1']);
    const hold = r.state().hold as Hold;
    r.store.toggleSeat('S1-A-1');
    ok(await r.direct(r.window.changeHold(hold.holdId, { version: hold.version, add: { seats: ['S1-A-1'] } }, fresh())));
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-B-1']);
    r.forget();
    r.store.acceptConfirmation();
    await r.settle();
    expect(r.state().confirmation).toBeNull();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-B-1']);
  });
});

describe('a second act while a confirmation is open: the question gives way to it', () => {
  it('a tap on another seat is carried out, and the question is gone with nothing sent of its seat', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-A-1');
    r.store.toggleSeat('S1-B-3');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(created(r)).toEqual([{ seats: ['S1-B-3'] }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    // It was no yes: the next wheelchair space is asked about.
    r.store.acceptConfirmation();
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toEqual(asks('S1-A-1'));
  });

  it('a tap on the same seat takes the tap back: the question is gone and nothing is sent', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-A-1');
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
    // And a third tap asks again.
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toEqual(asks('S1-A-1'));
  });

  it('a tap on another wheelchair space asks about that one in its place', async () => {
    const r = await rig({ chart: TWO });
    r.forget();
    r.store.toggleSeat('S1-A-1');
    r.store.toggleSeat('S1-B-4');
    expect(r.state().confirmation).toEqual(asks('S1-B-4'));
    r.store.acceptConfirmation();
    await r.settle();
    expect(created(r)).toEqual([{ seats: ['S1-B-4'] }]);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
  });

  it('a tap that is not sent still takes the question away: on a companion seat with no space, on a seat the chart does not have', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-A-1');
    r.store.toggleSeat('S1-A-2');
    expect(r.state().confirmation).toBeNull();
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toEqual(asks('S1-A-1'));
    r.store.toggleSeat('nowhere');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
  });

  it('a request for the best seats, a number of places and a release each take it away', async () => {
    const best = await rig();
    best.forget();
    best.store.toggleSeat('S1-A-1');
    best.store.requestBestAvailable('B', 1);
    expect(best.state().confirmation).toBeNull();
    await best.settle();
    expect(ids(best.state().hold)).toEqual(['S2-D-1']);
    vi.useRealTimers();

    const places = await rig();
    places.store.toggleSeat('S1-A-1');
    places.store.requestPlaces('nowhere', 1);
    expect(places.state().confirmation).toBeNull();
    vi.useRealTimers();

    const release = await holding(['S1-B-1']);
    release.store.toggleSeat('S1-A-1');
    const released = release.store.releaseHold();
    expect(release.state().confirmation).toBeNull();
    await release.settle();
    expect(await released).toBe(true);
    expect(release.calls('changeHold')).toEqual([]);
  });

  it('what is no act of the buyer on the hold leaves it open: a level, a section, a poll, the page hidden and shown', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-A-1');
    r.store.openSection('S1');
    r.store.setLevel('main');
    r.store.closeSection('S1');
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.advance(MAP_READ);
    expect(r.state().confirmation).toEqual(asks('S1-A-1'));
    r.forget();
    r.store.acceptConfirmation();
    await r.settle();
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }]);
  });
});

describe('a map that changes its rule while a confirmation is open', () => {
  it('reserved to released: the question is dropped and nothing is sent; the next tap on the space is sent at once', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-A-1');
    r.service.setAccessibleSeats('released');
    r.forget();
    await r.advance(MAP_READ);
    expect(r.state().accessibleSeats).toBe('released');
    expect(r.state().confirmation).toBeNull();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
    r.store.acceptConfirmation();
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }]);
  });

  it('released to reserved: taps on wheelchair spaces ask from then on, and a tap made while released was no yes', async () => {
    const r = await rig({ chart: TWO, mock: { rules: RELEASED } });
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    r.service.setAccessibleSeats('reserved');
    await r.advance(MAP_READ);
    r.forget();
    r.store.toggleSeat('S1-B-4');
    expect(r.state().confirmation).toEqual(asks('S1-B-4'));
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
  });

  it('a yes said while reserved holds through released and back: the question does not come again in this run', async () => {
    const r = await holding(['S1-A-1'], { chart: TWO });
    r.service.setAccessibleSeats('released');
    await r.advance(MAP_READ);
    r.service.setAccessibleSeats('reserved');
    await r.advance(MAP_READ);
    expect(r.state().accessibleSeats).toBe('reserved');
    r.store.toggleSeat('S1-B-4');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-B-4']);
  });
});

describe('a companion seat is taken with a wheelchair space of its row or table', () => {
  it('a tap on a companion seat while no wheelchair space of its row is wanted sends nothing and says so', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-A-2');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    expect(r.state().confirmation).toBeNull();
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    // With other seats held it is the same: they are no wheelchair space.
    r.store.toggleSeat('S1-A-3');
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-A-2');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
  });

  it('with the space held, the companion seat is added', async () => {
    const r = await holding(['S1-A-1']);
    r.store.toggleSeat('S1-A-2');
    await r.settle();
    expect(changes(r)).toEqual([add('S1-A-2')]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
    expect(r.state().message).toBeNull();
  });

  it('with the space only on its way, confirmed and not answered, the companion seat is taken, and the two go without a refusal', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.forget();
    take(r, 'S1-A-1');
    r.store.toggleSeat('S1-A-2');
    expect(r.state().message).toBeNull();
    expect(r.state().pending).toEqual({ add: ['S1-A-1', 'S1-A-2'], remove: [] });
    await r.advance(200);
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }]);
    expect(changed(r)).toEqual([{ version: 0, add: { seats: ['S1-A-2'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
    expect(r.state().message).toBeNull();
  });

  it('with both waiting behind another write, they go in one request', async () => {
    const r = await rig({ mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-1');
    r.forget();
    take(r, 'S1-A-1');
    r.store.toggleSeat('S1-A-2');
    await r.advance(200);
    expect(changed(r)).toEqual([{ version: 0, add: { seats: ['S1-A-1', 'S1-A-2'] } }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-B-1']);
  });

  it('a space that is asked about and not confirmed is not wanted: the companion seat is not taken on the strength of it', async () => {
    const r = await rig();
    r.forget();
    r.store.toggleSeat('S1-A-1');
    r.store.toggleSeat('S1-A-2');
    await r.settle();
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    expect(r.holdCalls()).toEqual([]);
  });

  it('a wheelchair space of another row does not count, and one being given up does not either', async () => {
    const r = await holding(['S1-B-4', 'S1-B-1'], { chart: TWO, mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-A-2');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    // The space of its own row is held, and is on its way out: it is not wanted any more.
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-5');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    await r.advance(200);
    expect(changes(r)).toEqual([remove('S1-B-4')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
  });

  it('where every wheelchair space of the row is shown as taken, the buyer is not told to choose one', async () => {
    const r = await rig({ chart: TWO });
    r.store.openSection('S1');
    r.service.takeAsOther(['S1-A-1', 'S1-B-4']);
    await r.advance(MAP_READ);
    expect(r.state().taken.S1?.has('S1-A-1')).toBe(true);
    r.forget();
    // Row A has one space, and it is another buyer's.
    r.store.toggleSeat('S1-A-2');
    expect(r.state().message).toEqual({ key: 'companion.noWheelchairFree' });
    // Row B has two, and one of them is free: the buyer can choose it.
    r.store.toggleSeat('S1-B-5');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    r.service.takeAsOther(['S1-B-6']);
    await r.advance(MAP_READ);
    r.store.toggleSeat('S1-B-5');
    expect(r.state().message).toEqual({ key: 'companion.noWheelchairFree' });
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
  });

  it('a space a refusal marked as gone counts as taken for that; a space the buyer holds and is giving up does not', async () => {
    const r = await holding(['S1-B-1'], { mock: { latencyMs: 50 } });
    r.service.takeAsOther(['S1-A-1']);
    take(r, 'S1-A-1');
    await r.advance(200);
    // The refusal named the space: no document was read, and the store knows it is gone.
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    r.store.toggleSeat('S1-A-2');
    expect(r.state().message).toEqual({ key: 'companion.noWheelchairFree' });
    vi.useRealTimers();

    // The section's document lists the buyer's own space as taken, as every document does. It is theirs, and on its
    // way out: it can be chosen again.
    const own = await holding(['S1-A-1', 'S1-B-1'], { mock: { latencyMs: 50 } });
    own.store.openSection('S1');
    await own.advance(200);
    expect(own.state().taken.S1?.has('S1-A-1')).toBe(true);
    own.store.toggleSeat('S1-A-1');
    own.store.toggleSeat('S1-A-2');
    expect(own.state().message).toEqual({ key: 'companion.needsWheelchair' });
  });

  it.each([['whole', false], ['split', true]])('at a table, on a chart that came %s: the table counts as the row, for the gate, the helper and the removal', async (_name, split) => {
    const chart = flagged(MIXED, { 'T2-3': ['wheelchair'], 'T2-4': ['companion'], 'T3-1': ['wheelchair', 'companion'], 'T3-2': ['wheelchair', 'companion'], 'T3-3': ['companion'] });
    const r = await rig({ chart, mock: { split } });
    r.store.openSection('S1');
    await r.advance(100);
    r.forget();
    r.store.toggleSeat('T2-4');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    expect(wheelchairSpacesFor('T2-4', r.state())).toEqual(['T2-3']);
    expect(wheelchairSpacesFor('T3-3', r.state())).toEqual(['T3-1', 'T3-2']);
    // The wheelchair space of a row is none for a seat at a table.
    take(r, 'S1-1-1');
    await r.settle();
    r.store.toggleSeat('T2-4');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-1-1']);
    // With the space of its own table: taken, and it goes with the space when that is given up.
    r.store.toggleSeat('T2-3');
    r.store.toggleSeat('T2-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-1-1', 'T2-3', 'T2-4']);
    r.forget();
    r.store.toggleSeat('T2-3');
    await r.settle();
    expect(changes(r)).toEqual([remove('T2-3', 'T2-4')]);
    expect(ids(r.state().hold)).toEqual(['S1-1-1']);
    // A seat with both flags at a table is the space of that table's companion seat.
    r.store.toggleSeat('T3-3');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    r.store.toggleSeat('T3-1');
    r.store.toggleSeat('T3-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-1-1', 'T3-1', 'T3-3']);
  });

  it('while released a companion seat is taken alone', async () => {
    const r = await rig({ mock: { rules: RELEASED } });
    r.forget();
    r.store.toggleSeat('S1-A-2');
    await r.settle();
    expect(created(r)).toEqual([{ seats: ['S1-A-2'] }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-2']);
    // All that is said is the hint about the single seat it leaves at the end of the row.
    expect(r.state().message).toEqual(HINT);
  });

  it('a seat with both flags is a wheelchair space: it is asked about, never refused as a companion seat, and held alone', async () => {
    const r = await rig({ chart: PLATFORM });
    r.forget();
    r.store.toggleSeat('S1-C-1');
    expect(r.state().message).toBeNull();
    expect(r.state().confirmation).toEqual(asks('S1-C-1'));
    r.store.acceptConfirmation();
    await r.settle();
    expect(created(r)).toEqual([{ seats: ['S1-C-1'] }]);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.state().holdFlags).toEqual({ 'S1-C-1': ['wheelchair', 'companion'] });
    expect(r.state().message).toBeNull();
    // The second of the pair is added like any wheelchair space after a yes.
    r.store.toggleSeat('S1-C-2');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-C-1', 'S1-C-2']);
  });

  it('a seat with both flags is a wheelchair space for a companion seat of its row', async () => {
    const r = await rig({ chart: PLATFORM });
    r.store.toggleSeat('S1-C-4');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    take(r, 'S1-C-1');
    r.store.toggleSeat('S1-C-4');
    expect(r.state().message).toBeNull();
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-C-1', 'S1-C-4']);
    expect(r.state().message).toBeNull();
  });
});

describe('removing a wheelchair space takes its companion seats with it', () => {
  it('in one remove request, with a message that says so', async () => {
    const r = await holding(['S1-A-1', 'S1-A-2', 'S1-B-1']);
    r.store.toggleSeat('S1-A-1');
    expect(r.state().pending).toEqual({ add: [], remove: ['S1-A-1', 'S1-A-2'] });
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 1 } });
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-A-1', 'S1-A-2')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 1 } });
  });

  it('every companion seat that would be left alone goes, and the message says how many', async () => {
    const r = await holding(['S1-A-1', 'S1-A-2', 'S1-A-3', 'S1-B-1'], { chart: flagged(THEATRE, { 'S1-A-3': ['companion'] }) });
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-A-1', 'S1-A-2', 'S1-A-3')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 2 } });
  });

  it('a tap that removes a companion seat, or a seat with no flag, takes nothing with it', async () => {
    const r = await holding(['S1-A-1', 'S1-A-2', 'S1-A-3']);
    r.store.toggleSeat('S1-A-3');
    r.store.toggleSeat('S1-A-2');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-A-3'), remove('S1-A-2')]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    expect(r.state().message).toBeNull();
  });

  it('where the two are all the hold has, the hold is released', async () => {
    const r = await holding(['S1-A-1', 'S1-A-2']);
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(r.calls('releaseHold')).toHaveLength(1);
    expect(changed(r)).toEqual([]);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 1 } });
  });

  it('with two wheelchair spaces of the row wanted, the companion seat stays with the other, and goes with the last', async () => {
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-B-6', 'S1-C-1'], { chart: TWO });
    r.store.toggleSeat('S1-B-4');
    expect(r.state().message).toBeNull();
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-B-4')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-5', 'S1-B-6', 'S1-C-1']);
    r.forget();
    r.store.toggleSeat('S1-B-6');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-B-6', 'S1-B-5')]);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 1 } });
  });

  it('a companion seat that is still being added goes too, once its addition has landed', async () => {
    const r = await holding(['S1-A-1', 'S1-B-1'], { mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-A-2');
    await r.advance(10);
    r.store.toggleSeat('S1-A-1');
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 1 } });
    await r.advance(300);
    expect(changes(r)).toEqual([add('S1-A-2'), remove('S1-A-1', 'S1-A-2')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
  });

  it('a companion seat that only waited to be sent is not sent', async () => {
    const r = await holding(['S1-A-1', 'S1-B-1'], { mock: { latencyMs: 50 } });
    r.store.toggleSeat('S1-B-2');
    await r.advance(10);
    r.store.toggleSeat('S1-A-2');
    r.store.toggleSeat('S1-A-1');
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 1 } });
    await r.advance(300);
    expect(changes(r)).toEqual([add('S1-B-2'), remove('S1-A-1')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2']);
  });

  it('a seat with both flags is never taken with another: one of a pair goes alone', async () => {
    const r = await holding(['S1-C-1', 'S1-C-2', 'S1-B-1'], { chart: PLATFORM });
    r.store.toggleSeat('S1-C-2');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-C-2')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-C-1']);
    expect(r.state().message).toBeNull();
  });

  it('a seat with both flags takes with it the companion seat it leaves alone, and not while the other of the pair is wanted', async () => {
    const r = await holding(['S1-C-1', 'S1-C-2', 'S1-C-4', 'S1-B-1'], { chart: PLATFORM });
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-C-1')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-C-2', 'S1-C-4']);
    // Nothing is said of a companion seat: only the hint about the single seats this selection leaves in row C.
    expect(r.state().message).toEqual(HINT);
    r.forget();
    r.store.toggleSeat('S1-C-2');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-C-2', 'S1-C-4')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 1 } });
  });

  it('while released the wheelchair space goes alone', async () => {
    const r = await rig({ mock: { rules: RELEASED } });
    for (const seat of ['S1-A-1', 'S1-A-2', 'S1-B-1']) r.store.toggleSeat(seat);
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-A-1')]);
    expect(ids(r.state().hold)).toEqual(['S1-A-2', 'S1-B-1']);
    expect(r.state().message).toEqual(HINT);
  });
});

/** Writes down the code of every refusal the store's own hold writes meet. */
const refusals = (codes: string[]) => (inner: SeatingAdapter): SeatingAdapter => ({
  ...inner,
  createHold: async (request, options) => {
    const answer = await inner.createHold(request, options);
    if (!answer.ok) codes.push(answer.code);
    return answer;
  },
  changeHold: async (holdId, request, options) => {
    const answer = await inner.changeHold(holdId, request, options);
    if (!answer.ok) codes.push(answer.code);
    return answer;
  },
});

describe('no request leaves the store that would leave a companion seat without a wheelchair space', () => {
  const TAKEN = { key: 'code.SEAT_NOT_AVAILABLE' };

  it('one wheelchair space swapped for another of the row: the new one is added first, and the old one removed after it', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-C-1'], { chart: TWO, mock: { latencyMs: 50 }, wrap: refusals(codes) });
    r.store.toggleSeat('S1-C-2');
    await r.advance(10);
    // A write is in flight. The other space waits to be added, and then the first is given up: the companion seat
    // stays, because a space of its row is wanted.
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-4');
    expect(r.state().pending).toEqual({ add: ['S1-C-2', 'S1-B-6'], remove: ['S1-B-4'] });
    expect(r.state().message).toBeNull();
    await r.advance(500);
    expect(changes(r)).toEqual([add('S1-C-2'), add('S1-B-6'), remove('S1-B-4')]);
    expect(codes).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-B-5', 'S1-B-6', 'S1-C-1', 'S1-C-2']);
    expect(r.state().message).toBeNull();
    expect(r.state().pending).toEqual(NONE);
  });

  it('a removal that needs nothing goes first all the same, and only the one that needs the addition waits behind it', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-C-1'], { chart: TWO, mock: { latencyMs: 50 }, wrap: refusals(codes) });
    r.store.toggleSeat('S1-C-2');
    await r.advance(10);
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-C-1');
    await r.advance(500);
    expect(changes(r)).toEqual([add('S1-C-2'), remove('S1-C-1'), add('S1-B-6'), remove('S1-B-4')]);
    expect(codes).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-B-5', 'S1-B-6', 'S1-C-2']);
  });

  it('where the space that was to take its place is refused, the removal that waited for it is dropped: the buyer keeps what they had', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-C-1'], { chart: TWO, mock: { latencyMs: 50 }, wrap: refusals(codes) });
    r.service.takeAsOther(['S1-B-6']);
    r.store.toggleSeat('S1-C-2');
    await r.advance(10);
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-4');
    await r.advance(500);
    expect(changes(r)).toEqual([add('S1-C-2'), add('S1-B-6')]);
    expect(codes).toEqual(['SEAT_NOT_AVAILABLE']);
    expect(ids(r.state().hold)).toEqual(['S1-B-4', 'S1-B-5', 'S1-C-1', 'S1-C-2']);
    expect(r.state().message).toEqual(TAKEN);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
  });

  it('the replacement is refused while it is in flight, and the removal waits behind it: the removal is not sent', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-C-1'], { chart: TWO, mock: { latencyMs: 50 }, wrap: refusals(codes) });
    r.service.takeAsOther(['S1-B-6']);
    r.store.toggleSeat('S1-B-6');
    await r.advance(10);
    r.store.toggleSeat('S1-B-4');
    expect(r.state().pending).toEqual({ add: ['S1-B-6'], remove: ['S1-B-4'] });
    await r.advance(500);
    expect(changes(r)).toEqual([add('S1-B-6')]);
    expect(codes).toEqual(['SEAT_NOT_AVAILABLE']);
    expect(ids(r.state().hold)).toEqual(['S1-B-4', 'S1-B-5', 'S1-C-1']);
    // The buyer is told once, by the refusal that came, and the tap that could not be carried out is undone.
    expect(r.state().message).toEqual(TAKEN);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    // Nothing is marked that is not taken: the space the buyer keeps can still be given up, with its companion seat.
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.advance(500);
    expect(changes(r)).toEqual([remove('S1-B-4', 'S1-B-5')]);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
  });

  it('of a removal that waits, only what would leave a companion seat alone is dropped: another seat of it is still removed', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-C-1', 'S1-C-2'], { chart: TWO, mock: { latencyMs: 50 }, wrap: refusals(codes) });
    r.service.takeAsOther(['S1-B-6']);
    r.store.toggleSeat('S1-B-6');
    await r.advance(10);
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-C-2');
    // The addition is refused 50 ms after it was sent, and what is left of the removal goes. While that is in
    // flight, the space that stays is no longer shown as on its way out.
    await r.advance(60);
    expect(r.state().pending).toEqual({ add: [], remove: ['S1-C-2'] });
    await r.advance(500);
    expect(changes(r)).toEqual([add('S1-B-6'), remove('S1-C-2')]);
    expect(codes).toEqual(['SEAT_NOT_AVAILABLE']);
    expect(ids(r.state().hold)).toEqual(['S1-B-4', 'S1-B-5', 'S1-C-1']);
    expect(r.state().message).toEqual(TAKEN);
    expect(r.state().pending).toEqual(NONE);
  });

  it.each([
    ['a wheelchair space', THEATRE, 'S1-A-1', 'S1-A-2'],
    ['a seat with both flags', PLATFORM, 'S1-C-1', 'S1-C-4'],
  ])('a companion seat waits behind %s whose new hold is refused as taken: it is not sent, and the first refusal is what the buyer reads', async (_name, chart, space, companion) => {
    const codes: string[] = [];
    const messages: unknown[] = [];
    const r = await rig({ chart, mock: { latencyMs: 50 }, wrap: refusals(codes) });
    r.store.subscribe(() => {
      const message = r.state().message;
      if (message !== null && JSON.stringify(messages[messages.length - 1]) !== JSON.stringify(message)) messages.push(message);
    });
    r.service.takeAsOther([space]);
    r.forget();
    take(r, space);
    r.store.toggleSeat(companion);
    expect(r.state().pending).toEqual({ add: [space, companion], remove: [] });
    await r.advance(500);
    expect(created(r)).toEqual([{ seats: [space] }]);
    expect(changed(r)).toEqual([]);
    expect(codes).toEqual(['SEAT_NOT_AVAILABLE']);
    expect(r.state().hold).toBeNull();
    expect(messages).toEqual([TAKEN]);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    // The companion seat was never refused by anybody: it is not shown as taken.
    r.store.openSection('S1');
    await r.advance(200);
    expect(r.state().taken.S1?.has(companion)).toBe(false);
    expect(r.state().taken.S1?.has(space)).toBe(true);
  });

  it('of what waits behind a refused space, the companion seat is dropped and another seat is still sent', async () => {
    const codes: string[] = [];
    const r = await rig({ mock: { latencyMs: 50 }, wrap: refusals(codes) });
    r.service.takeAsOther(['S1-A-1']);
    r.forget();
    take(r, 'S1-A-1');
    r.store.toggleSeat('S1-A-2');
    r.store.toggleSeat('S1-B-2');
    // The space is refused after 50 ms, and what is left of what waited is sent. While that is in flight, the
    // companion seat is no longer shown as on its way.
    await r.advance(70);
    expect(r.state().pending).toEqual({ add: ['S1-B-2'], remove: [] });
    await r.advance(500);
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }, { seats: ['S1-B-2'] }]);
    expect(codes).toEqual(['SEAT_NOT_AVAILABLE']);
    expect(ids(r.state().hold)).toEqual(['S1-B-2']);
    expect(r.state().message).toEqual(TAKEN);
    expect(r.state().pending).toEqual(NONE);
  });

  it.each([
    ['cannot say what the live hold is', false],
    ['can say what the live hold is', true],
  ])('the hold with the wheelchair space has ended somewhere else, and the adapter %s: the companion seat is not made a hold of its own', async (_name, current) => {
    const codes: string[] = [];
    const r = await holding(['S1-A-1'], { wrap: refusals(codes), current });
    ok(await r.direct(r.window.releaseHold(r.state().hold?.holdId ?? '', fresh())));
    r.forget();
    r.store.toggleSeat('S1-A-2');
    await r.advance(100);
    expect(changes(r)).toEqual([add('S1-A-2')]);
    expect(created(r)).toEqual([]);
    expect(codes).toEqual(['HOLD_ENDED']);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
  });

  it('a hold that ended somewhere else, with a companion seat and another seat tapped: the other seat makes the new hold alone', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-A-1'], { mock: { latencyMs: 50 }, wrap: refusals(codes) });
    ok(await r.direct(r.window.releaseHold(r.state().hold?.holdId ?? '', fresh())));
    r.store.toggleSeat('S1-B-1');
    await r.advance(10);
    r.store.toggleSeat('S1-A-2');
    r.store.toggleSeat('S1-B-2');
    await r.advance(800);
    expect(codes.filter((code) => code === 'COMPANION_NEEDS_WHEELCHAIR')).toEqual([]);
    expect(ids(r.state().hold)).not.toContain('S1-A-2');
    expect(r.state().pending).toEqual(NONE);
  });

  it('the hold was changed in another window: the change is made again at the version read only as far as it keeps the rule', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-A-1', 'S1-B-1'], { wrap: refusals(codes) });
    const hold = r.state().hold as Hold;
    ok(await r.direct(r.window.changeHold(hold.holdId, { version: hold.version, remove: { seats: ['S1-A-1'] } }, fresh())));
    r.forget();
    // As this window knows the hold, the companion seat goes with a space that is held. The service says the hold
    // changed; it is read, and has no space any more.
    r.store.toggleSeat('S1-A-2');
    await r.settle();
    expect(changes(r)).toEqual([add('S1-A-2')]);
    expect(r.calls('readHold')).toHaveLength(1);
    expect(codes).toEqual(['HOLD_CHANGED']);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    // No refusal said anything, so the store says why the seat is not in the hold.
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
  });

  it('a removal that is held back where no refusal said anything: the buyer reads that their seats were changed somewhere else', async () => {
    // The other window gives up the other space of the row. This window thinks the companion seat has it still.
    const codes: string[] = [];
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-B-6', 'S1-C-1'], { chart: TWO, wrap: refusals(codes) });
    const hold = r.state().hold as Hold;
    ok(await r.direct(r.window.changeHold(hold.holdId, { version: hold.version, remove: { seats: ['S1-B-6'] } }, fresh())));
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-B-4')]);
    expect(codes).toEqual(['HOLD_CHANGED']);
    expect(ids(r.state().hold)).toEqual(['S1-B-4', 'S1-B-5', 'S1-C-1']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
    // Not a word about choosing a wheelchair space: the buyer holds one. The hold is not what they thought it was.
    expect(r.state().message).toEqual({ key: 'code.HOLD_CHANGED' });
    // With the hold as it is now, the same tap takes the companion seat with the space.
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-B-4', 'S1-B-5')]);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
  });

  it('the same where the other window added the companion seat, and where the space was all this window knew of the hold', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-A-1', 'S1-B-1'], { wrap: refusals(codes) });
    const hold = r.state().hold as Hold;
    ok(await r.direct(r.window.changeHold(hold.holdId, { version: hold.version, add: { seats: ['S1-A-2'] } }, fresh())));
    r.forget();
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-A-1')]);
    expect(codes).toEqual(['HOLD_CHANGED']);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-B-1']);
    expect(r.state().message).toEqual({ key: 'code.HOLD_CHANGED' });
    expect(r.state().pending).toEqual(NONE);
    vi.useRealTimers();

    // The space is the whole hold, as this window knows it: giving it up is a release, before which the hold is
    // read. It has a companion seat now. No refusal came at all, and the text is the same.
    const one = await holding(['S1-A-1'], { wrap: refusals(codes) });
    const known = one.state().hold as Hold;
    ok(await one.direct(one.window.changeHold(known.holdId, { version: known.version, add: { seats: ['S1-A-2'] } }, fresh())));
    one.forget();
    codes.length = 0;
    one.store.toggleSeat('S1-A-1');
    await one.settle();
    expect(one.calls('readHold')).toHaveLength(1);
    expect(changed(one)).toEqual([]);
    expect(one.calls('releaseHold')).toEqual([]);
    expect(codes).toEqual([]);
    expect(ids(one.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
    expect(one.state().message).toEqual({ key: 'code.HOLD_CHANGED' });
    expect(one.state().pending).toEqual(NONE);
    expect(one.state().busy).toBe(false);
  });

  it('a change that is made again at the version read, and cut down for the rule: what is cut is undone at once, and the rest is sent', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-A-1', 'S1-B-1'], { mock: { latencyMs: 50 }, wrap: refusals(codes) });
    const hold = r.state().hold as Hold;
    ok(await r.direct(r.window.changeHold(hold.holdId, { version: hold.version, remove: { seats: ['S1-A-1'] } }, fresh())));
    r.forget();
    // The first addition is told to wait a second, so that three seats come to be sent as one change.
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 1 });
    r.store.toggleSeat('S1-B-3');
    await r.advance(60);
    r.store.toggleSeat('S1-A-2');
    r.store.toggleSeat('S1-B-2');
    expect(r.state().pending.add).toEqual(['S1-B-3', 'S1-A-2', 'S1-B-2']);
    // The wait ends a second after the refusal. Then, 50 ms each: the change, refused because the hold changed; the
    // read of the hold; and the change again, which is in flight 110 ms after the wait.
    await r.advance(1000 + 110);
    expect(codes).toEqual(['HOLD_RATE_LIMITED', 'HOLD_CHANGED']);
    expect(r.state().pending).toEqual({ add: ['S1-B-3', 'S1-B-2'], remove: [] });
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    await r.advance(200);
    expect(changes(r)).toEqual([add('S1-B-3'), add('S1-B-3', 'S1-A-2', 'S1-B-2'), add('S1-B-3', 'S1-B-2')]);
    expect(codes).toEqual(['HOLD_RATE_LIMITED', 'HOLD_CHANGED']);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2', 'S1-B-3']);
    expect(r.state().pending).toEqual(NONE);
  });

  it('a request that is cut down between two sends is another request, with a key of its own', async () => {
    // The picker reads released and the service keeps reserved only after the first send: the rule turns while the
    // change waits to be sent again.
    const r = await rig({ mock: { rules: RELEASED, latencyMs: 50 } });
    for (const seat of ['S1-B-1']) r.store.toggleSeat(seat);
    await r.advance(100);
    r.store.toggleSeat('S1-B-2');
    await r.advance(10);
    r.forget();
    r.service.failNext('changeHold', { ok: false, code: 'SEATING_BUSY' });
    r.store.toggleSeat('S1-A-2');
    r.store.toggleSeat('S1-B-3');
    // 40 ms on the first change lands and the second is sent; 50 ms later it is told the service is busy.
    await r.advance(100);
    r.service.setAccessibleSeats('reserved');
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.advance(1000);
    expect(r.state().accessibleSeats).toBe('reserved');
    const adds = r.calls('changeHold').filter((call) => (call.args[1] as { add?: unknown }).add !== undefined);
    expect(adds.map((call) => (call.args[1] as { add: unknown }).add)).toEqual([{ seats: ['S1-A-2', 'S1-B-3'] }, { seats: ['S1-B-3'] }]);
    const keys = adds.map((call) => (call.args[2] as { idempotencyKey: string }).idempotencyKey);
    expect(keys[0]).not.toBe(keys[1]);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2', 'S1-B-3']);
  });

  it('while released nothing is held back or reordered: the removal goes first, as it always did', async () => {
    const r = await rig({ chart: TWO, mock: { rules: RELEASED, latencyMs: 50 } });
    for (const seat of ['S1-B-4', 'S1-B-5', 'S1-C-1']) r.store.toggleSeat(seat);
    await r.advance(200);
    r.forget();
    r.store.toggleSeat('S1-C-2');
    await r.advance(10);
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-4');
    await r.advance(500);
    expect(changes(r)).toEqual([add('S1-C-2'), remove('S1-B-4'), add('S1-B-6')]);
    expect(ids(r.state().hold)).toEqual(['S1-B-5', 'S1-B-6', 'S1-C-1', 'S1-C-2']);
  });
});

describe('the most seats, at every moment of the order the requests are sent in', () => {
  const limit = (max: number): { holdSeconds: number; maxSeatsPerOrder: number } => ({ holdSeconds: 600, maxSeatsPerOrder: max });

  it('a swap of wheelchair spaces at the limit goes; a further seat tapped meanwhile is refused at the tap, because the old space is still held while the new one is added', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-C-1', 'S1-C-2'], { chart: TWO, mock: { latencyMs: 50, rules: limit(4) }, wrap: refusals(codes) });
    expect(r.state().maxSeats).toBe(4);
    r.store.toggleSeat('S1-C-2');
    await r.advance(10);
    // A seat is on its way out, so there is room for one: the other space. The first space waits behind it.
    r.store.toggleSeat('S1-B-6');
    r.store.toggleSeat('S1-B-4');
    expect(r.state().message).toBeNull();
    // The buyer wants three seats now, and a fourth would be allowed in the end. But it would be sent with the new
    // space, to a hold that still has the old one: five seats. It is refused here, and nothing of it is sent.
    r.store.toggleSeat('S1-C-3');
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 4 } });
    expect(r.state().pending).toEqual({ add: ['S1-B-6'], remove: ['S1-C-2', 'S1-B-4'] });
    await r.advance(800);
    expect(changes(r)).toEqual([remove('S1-C-2'), add('S1-B-6'), remove('S1-B-4')]);
    expect(codes).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-B-5', 'S1-B-6', 'S1-C-1']);
    // The old space is gone: the seat is taken now.
    r.store.toggleSeat('S1-C-3');
    await r.advance(200);
    expect(codes).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-B-5', 'S1-B-6', 'S1-C-1', 'S1-C-3']);
  });

  it('every seat of the hold waits to be given up, at the limit: a seat tapped then would be added first, to a full hold, and is refused at the tap', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-1', 'S1-B-2'], { mock: { latencyMs: 50, rules: limit(2) }, wrap: refusals(codes) });
    // The first removal is told to wait a second, so that both removals come to wait together.
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 1 });
    r.store.toggleSeat('S1-B-1');
    await r.advance(60);
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-C-1');
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 2 } });
    r.store.toggleSeat('S1-C-2');
    expect(r.state().pending).toEqual({ add: [], remove: ['S1-B-1', 'S1-B-2'] });
    await r.advance(1500);
    expect(codes).toEqual(['HOLD_RATE_LIMITED']);
    expect(r.calls('releaseHold')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    // With the hold given up, the seat is taken.
    r.store.toggleSeat('S1-C-1');
    await r.advance(200);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(codes).toEqual(['HOLD_RATE_LIMITED']);
  });

  it('below the limit, a swap of every seat is as it was: the new seat first, to a hold that has room for it, then the old ones', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-1', 'S1-B-2'], { mock: { latencyMs: 50, rules: limit(3) }, wrap: refusals(codes) });
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 1 });
    r.store.toggleSeat('S1-B-1');
    await r.advance(60);
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-C-1');
    expect(r.state().message).toBeNull();
    // A second new seat would make four while the old two are still held.
    r.store.toggleSeat('S1-C-2');
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 3 } });
    await r.advance(1500);
    expect(changes(r)).toEqual([remove('S1-B-1'), add('S1-C-1'), remove('S1-B-1', 'S1-B-2')]);
    expect(codes).toEqual(['HOLD_RATE_LIMITED']);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
  });

  it('where the hold has places too, its seats can all go before the new seat comes, and are not counted: the hold is not left empty', async () => {
    const codes: string[] = [];
    const r = await rig({ chart: HALL, mock: { latencyMs: 50 }, picker: { maxSeats: 2 }, wrap: refusals(codes) });
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-B-2');
    r.store.requestPlaces('GA1', 1);
    await r.advance(300);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2']);
    expect(r.state().hold?.places?.[0]?.quantity).toBe(1);
    r.forget();
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 1 });
    r.store.toggleSeat('S1-B-1');
    await r.advance(60);
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S2-B-1');
    expect(r.state().message).toBeNull();
    await r.advance(1500);
    expect(changes(r)).toEqual([remove('S1-B-1'), remove('S1-B-1', 'S1-B-2'), add('S2-B-1')]);
    expect(codes).toEqual(['HOLD_RATE_LIMITED']);
    expect(ids(r.state().hold)).toEqual(['S2-B-1']);
  });

  it('a request for the best seats is held to the same count while every seat of the hold waits to be given up', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-1', 'S1-B-2'], { mock: { latencyMs: 50, rules: limit(3) }, wrap: refusals(codes) });
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 1 });
    r.store.toggleSeat('S1-B-1');
    await r.advance(60);
    r.store.toggleSeat('S1-B-2');
    r.store.requestBestAvailable('A', 2);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 3 } });
    r.store.requestBestAvailable('A', 1);
    expect(r.state().message).toBeNull();
    await r.advance(1500);
    expect(codes).toEqual(['HOLD_RATE_LIMITED']);
    expect(r.state().hold?.seats).toHaveLength(1);
  });

  it('the hold grew in another window: the addition is made again only where the hold still has room, and is not sent where it has none', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-1'], { mock: { rules: limit(3) }, wrap: refusals(codes) });
    const hold = r.state().hold as Hold;
    ok(await r.direct(r.window.changeHold(hold.holdId, { version: hold.version, add: { seats: ['S1-B-2', 'S1-B-3'] } }, fresh())));
    r.forget();
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(changes(r)).toEqual([add('S1-C-1')]);
    expect(r.calls('readHold')).toHaveLength(1);
    expect(codes).toEqual(['HOLD_CHANGED']);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2', 'S1-B-3']);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 3 } });
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
  });

  it('the same for a request for the best seats, and it is sent again where the hold has room for it', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-1'], { mock: { rules: limit(3) }, wrap: refusals(codes) });
    const hold = r.state().hold as Hold;
    ok(await r.direct(r.window.changeHold(hold.holdId, { version: hold.version, add: { seats: ['S1-B-2'] } }, fresh())));
    r.forget();
    r.store.requestBestAvailable('A', 2);
    await r.settle();
    expect(changed(r)).toEqual([{ version: 0, add: { bestAvailable: { category: 'A', quantity: 2 } } }]);
    expect(codes).toEqual(['HOLD_CHANGED']);
    expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2']);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 3 } });
    expect(r.state().busy).toBe(false);
    // One seat fits: the request is made again at the version read.
    const second = await holding(['S1-B-1'], { mock: { rules: limit(3) }, wrap: refusals(codes) });
    const known = second.state().hold as Hold;
    ok(await second.direct(second.window.changeHold(known.holdId, { version: known.version, add: { seats: ['S1-B-2'] } }, fresh())));
    second.forget();
    second.store.requestBestAvailable('A', 1);
    await second.settle();
    expect(second.state().hold?.seats).toHaveLength(3);
    expect(second.state().message).toBeNull();
  });

  it('a removal that made room is refused: the addition that counted on the room is not sent, and the refusal is what the buyer reads', async () => {
    const codes: string[] = [];
    const r = await holding(['S1-B-4', 'S1-B-5', 'S1-C-1', 'S1-C-2'], { chart: TWO, mock: { latencyMs: 50, rules: limit(4) }, wrap: refusals(codes) });
    r.service.failNext('changeHold', { ok: false, code: 'SEAT_NOT_AVAILABLE' });
    r.store.toggleSeat('S1-C-2');
    await r.advance(10);
    r.store.toggleSeat('S1-B-6');
    await r.advance(800);
    expect(changes(r)).toEqual([remove('S1-C-2')]);
    expect(codes).toEqual(['SEAT_NOT_AVAILABLE']);
    expect(ids(r.state().hold)).toEqual(['S1-B-4', 'S1-B-5', 'S1-C-1', 'S1-C-2']);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(false);
  });
});

describe('whatever the buyer taps, and whatever is refused meanwhile, the service never has to say the companion rule', () => {
  // Row B with two wheelchair spaces and a companion seat between them; row C with a pair of seats that have both
  // flags and a companion seat of theirs.
  const CHART = flagged(THEATRE, {
    'S1-A-1': [],
    'S1-A-2': [],
    'S1-B-4': ['wheelchair'],
    'S1-B-5': ['companion'],
    'S1-B-6': ['wheelchair'],
    'S1-C-1': ['wheelchair', 'companion'],
    'S1-C-2': ['wheelchair', 'companion'],
    'S1-C-4': ['companion'],
  });
  const POOL = ['S1-B-3', 'S1-B-4', 'S1-B-5', 'S1-B-6', 'S1-C-1', 'S1-C-2', 'S1-C-4', 'S1-C-6'];
  const CODES = ['SEAT_NOT_AVAILABLE', 'HOLD_LIMIT_REACHED', 'SEATING_BUSY', 'HOLD_CHANGED', 'HOLD_ENDED', 'INTERNAL_ERROR', 'NETWORK', 'BAD_REQUEST'];
  const STEPS = 16;
  const SEEDS = Array.from({ length: 150 }, (_, i) => i + 1);

  /** Numbers from 0 up to 1 that are the same from run to run for one seed. */
  function random(seed: number): () => number {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6d2b79f5) >>> 0;
      let mixed = Math.imul(state ^ (state >>> 15), state | 1);
      mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
      return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
    };
  }

  /** One run: random taps, waits, refusals, another buyer and another window. Answers the codes the store's writes met, and what was done. */
  async function run(seed: number): Promise<{ codes: string[]; trace: string[] }> {
    const next = random(seed);
    const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
    const codes: string[] = [];
    const trace: string[] = [];
    const r = await rig({ chart: CHART, mock: { latencyMs: 30 }, wrap: refusals(codes), current: next() < 0.5 });
    for (let step = 0; step < STEPS; step += 1) {
      const dice = next();
      if (dice < 0.45) {
        const seat = pick(POOL);
        r.store.toggleSeat(seat);
        const asked = r.state().confirmation !== null;
        const yes = asked && next() < 0.8;
        if (yes) r.store.acceptConfirmation();
        trace.push(`tap ${seat}${asked ? (yes ? ' yes' : ' unanswered') : ''}`);
      } else if (dice < 0.65) {
        const ms = pick([0, 10, 30, 60, 120]);
        await r.advance(ms);
        trace.push(`wait ${ms}`);
      } else if (dice < 0.75) {
        const seat = pick(POOL);
        void r.other.createHold({ seats: [seat] }, fresh());
        trace.push(`other buyer asks for ${seat}`);
      } else if (dice < 0.85) {
        const method = pick(['createHold', 'changeHold'] as const);
        const code = pick(CODES);
        r.service.failNext(method, code === 'SEAT_NOT_AVAILABLE' ? { ok: false, code, seats: [pick(POOL)] } : { ok: false, code });
        trace.push(`next ${method} answers ${code}`);
      } else if (dice < 0.92) {
        const hold = r.state().hold;
        if (hold === null) continue;
        if (next() < 0.5) {
          void r.window.releaseHold(hold.holdId, fresh());
          trace.push('other window releases');
        } else {
          const seat = pick(hold.seats).seatId;
          void r.window.changeHold(hold.holdId, { version: hold.version, remove: { seats: [seat] } }, fresh());
          trace.push(`other window removes ${seat}`);
        }
      } else if (dice < 0.97) {
        const spaces = next() < 0.5;
        r.store.requestBestAvailable('A', 2, spaces ? { wheelchair: 1 } : undefined);
        trace.push(`best 2${spaces ? ' with a space' : ''}`);
      } else {
        void r.store.releaseHold();
        trace.push('release');
      }
    }
    await r.advance(5 * SECOND);
    r.store.stop();
    vi.useRealTimers();
    return { codes, trace };
  }

  it(`${SEEDS.length} runs of ${STEPS} random steps: no write of the store is refused with COMPANION_NEEDS_WHEELCHAIR`, async () => {
    const met = new Set<string>();
    for (const seed of SEEDS) {
      const { codes, trace } = await run(seed);
      expect(codes.filter((code) => code === 'COMPANION_NEEDS_WHEELCHAIR'), `seed ${seed}: ${trace.join('; ')}`).toEqual([]);
      for (const code of codes) met.add(code);
    }
    // The runs are worth something: the store's writes did meet the refusals that set these paths off.
    for (const code of ['SEAT_NOT_AVAILABLE', 'HOLD_CHANGED', 'HOLD_ENDED']) expect([...met]).toContain(code);
  });

  // Few random runs swap one wheelchair space for the other while a write flies, so these runs do it by
  // construction: a hold of a space and its companion seat, a write in flight, the other space tapped and the first
  // given up, with taps on seats that have no flag and short waits between. Nothing is refused, nothing is said but
  // the hint, and the buyer has what they asked for.
  it('200 runs of a swap of the two wheelchair spaces of a row, with random taps and waits around it: no refusal, and the hold is what was wanted', async () => {
    const PLAIN = ['S1-A-1', 'S1-A-2', 'S1-A-3', 'S1-B-1', 'S1-C-3', 'S1-C-6', 'S1-C-7'];
    let waited = 0;
    for (let seed = 1; seed <= 200; seed += 1) {
      const next = random(seed);
      const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
      const codes: string[] = [];
      const trace: string[] = [];
      const r = await rig({ chart: CHART, mock: { latencyMs: 30 }, wrap: refusals(codes) });
      const wanted = new Set(['S1-B-4', 'S1-B-5']);
      const tapPlain = (): void => {
        const seat = pick(PLAIN);
        r.store.toggleSeat(seat);
        if (!wanted.delete(seat)) wanted.add(seat);
        trace.push(`tap ${seat}`);
      };
      const perhapsWait = async (): Promise<void> => {
        if (next() >= 0.4) return;
        const ms = pick([5, 10, 20, 40]);
        await r.advance(ms);
        trace.push(`wait ${ms}`);
      };
      take(r, 'S1-B-4');
      r.store.toggleSeat('S1-B-5');
      tapPlain();
      await r.advance(200);
      expect(ids(r.state().hold), `seed ${seed}`).toEqual([...wanted].sort());
      // A write in flight, then the swap.
      tapPlain();
      await perhapsWait();
      if (next() < 0.5) tapPlain();
      r.store.toggleSeat('S1-B-6');
      trace.push('tap S1-B-6');
      await perhapsWait();
      if (next() < 0.5) tapPlain();
      const onItsWay = r.state().pending.add.includes('S1-B-6');
      r.store.toggleSeat('S1-B-4');
      trace.push('tap S1-B-4');
      if (onItsWay && r.state().pending.remove.includes('S1-B-4')) waited += 1;
      await perhapsWait();
      if (next() < 0.5) tapPlain();
      wanted.delete('S1-B-4');
      wanted.add('S1-B-6');
      await r.advance(600);
      const where = `seed ${seed}: ${trace.join('; ')}`;
      expect(codes, where).toEqual([]);
      expect(r.state().message === null ? null : r.state().message?.key, where).toSatisfy((key: unknown) => key === null || key === 'hint.stranded');
      expect(ids(r.state().hold), where).toEqual([...wanted].sort());
      expect(r.state().pending, where).toEqual(NONE);
      r.store.stop();
      vi.useRealTimers();
    }
    // In most of the runs the removal did wait while the other space was still on its way: that is the case meant.
    expect(waited).toBeGreaterThan(150);
  });
});

describe('the service keeps reserved while the picker still reads released: the refusal is the service\'s own', () => {
  it('a removal of the wheelchair space is refused: undone, the map read again, and the next tap takes the companion seat with it', async () => {
    const codes: string[] = [];
    const r = await rig({ mock: { rules: RELEASED }, wrap: refusals(codes) });
    for (const seat of ['S1-A-1', 'S1-A-2', 'S1-B-1']) r.store.toggleSeat(seat);
    await r.settle();
    r.service.setAccessibleSeats('reserved');
    r.forget();
    // The picker reads released: the space goes alone. The service says no, and names the companion seat.
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-A-1')]);
    expect(codes).toEqual(['COMPANION_NEEDS_WHEELCHAIR']);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-B-1']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.COMPANION_NEEDS_WHEELCHAIR' });
    expect(r.calls('readMap')).toHaveLength(1);
    expect(r.state().accessibleSeats).toBe('reserved');
    // The rule is fresh: the same tap now takes the companion seat too, and the service agrees.
    r.forget();
    r.store.toggleSeat('S1-A-1');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-A-1', 'S1-A-2')]);
    expect(codes).toEqual(['COMPANION_NEEDS_WHEELCHAIR']);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().message).toEqual({ key: 'companion.removedWith', vars: { count: 1 } });
  });

  it('a companion seat alone is refused as a new hold, and what waited behind it is still sent', async () => {
    const codes: string[] = [];
    const r = await rig({ mock: { rules: RELEASED, latencyMs: 50 }, wrap: refusals(codes) });
    r.service.setAccessibleSeats('reserved');
    r.forget();
    r.store.toggleSeat('S1-A-2');
    await r.advance(10);
    r.store.toggleSeat('S1-B-1');
    await r.advance(500);
    expect(created(r)).toEqual([{ seats: ['S1-A-2'] }, { seats: ['S1-B-1'] }]);
    expect(codes).toEqual(['COMPANION_NEEDS_WHEELCHAIR']);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().accessibleSeats).toBe('reserved');
    // The seat it named is nobody else's: with the rule fresh, the tap is refused by the store, for the rule.
    r.forget();
    r.store.toggleSeat('S1-A-2');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    await r.advance(200);
    expect(r.holdCalls()).toEqual([]);
  });
});

describe('a hold that breaks the companion rule as it is read', () => {
  /** A rig whose buyer holds a companion seat with no wheelchair space, made while released, under a rule that is reserved again. */
  async function broken(seats: string[], options: Parameters<typeof rig>[0] = {}): Promise<Rig> {
    const r = await rig({ ...options, mock: { ...options.mock, rules: RELEASED } });
    for (const seat of seats) r.store.toggleSeat(seat);
    await r.settle();
    r.service.setAccessibleSeats('reserved');
    await r.advance(MAP_READ);
    expect(r.state().accessibleSeats).toBe('reserved');
    expect(ids(r.state().hold)).toEqual([...seats].sort());
    r.forget();
    return r;
  }

  it('is shown as it is, with its flags, and nothing is said of it', async () => {
    const r = await broken(['S1-A-2', 'S1-B-1']);
    expect(r.state().holdFlags).toEqual({ 'S1-A-2': ['companion'], 'S1-B-1': [] });
    // Nothing but the hint about the single seat beside it, which any such selection gets.
    expect(r.state().message).toEqual(HINT);
    expect(r.state().busy).toBe(false);
    expect(await r.store.settle()).toBe(r.state().hold);
  });

  it.each([['the companion seat', 'S1-A-2', ['S1-B-1', 'S1-B-2']], ['another seat', 'S1-B-1', ['S1-A-2', 'S1-B-2']]])('%s can be removed', async (_name, seat, left) => {
    const r = await broken(['S1-A-2', 'S1-B-1', 'S1-B-2']);
    r.store.toggleSeat(seat);
    await r.settle();
    expect(changes(r)).toEqual([remove(seat)]);
    expect(ids(r.state().hold)).toEqual(left);
    expect(r.state().message).toEqual(left.includes('S1-A-2') ? HINT : null);
  });

  it('every seat of it can be removed, one after the other, down to a release', async () => {
    const r = await broken(['S1-A-2', 'S1-B-1']);
    r.store.toggleSeat('S1-B-1');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-2']);
    r.store.toggleSeat('S1-A-2');
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.calls('releaseHold')).toHaveLength(1);
  });

  it('it can be added to, and its wheelchair space can be added, which mends it', async () => {
    const r = await broken(['S1-A-2', 'S1-B-1']);
    r.store.toggleSeat('S1-B-2');
    await r.settle();
    expect(changes(r)).toEqual([add('S1-B-2')]);
    expect(ids(r.state().hold)).toEqual(['S1-A-2', 'S1-B-1', 'S1-B-2']);
    // The seat that was alone already is not held against the addition: nothing is said but the hint.
    expect(r.state().message).toEqual(HINT);
    take(r, 'S1-A-1');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-B-1', 'S1-B-2']);
    expect(r.state().message).toBeNull();
  });

  it('a wheelchair space of another row goes without the companion seat that was alone already', async () => {
    const r = await broken(['S1-A-2', 'S1-B-4', 'S1-B-5'], { chart: TWO });
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-B-4', 'S1-B-5')]);
    expect(ids(r.state().hold)).toEqual(['S1-A-2']);
  });

  it('read back after the page was loaded again, it is shown and its seats can be removed', async () => {
    const r = await rig({
      mock: { rules: RELEASED },
      setup: async (service) => {
        const hold = ok(await service.adapter('buyer-1').createHold({ seats: ['S1-A-2', 'S1-B-1'] }, fresh()));
        service.setAccessibleSeats('reserved');
        return { resumeHoldId: hold.holdId };
      },
    });
    await r.settle();
    expect(r.state().accessibleSeats).toBe('reserved');
    expect(ids(r.state().hold)).toEqual(['S1-A-2', 'S1-B-1']);
    expect(r.state().holdFlags).toEqual({ 'S1-A-2': ['companion'], 'S1-B-1': [] });
    r.forget();
    r.store.toggleSeat('S1-B-1');
    await r.settle();
    expect(changes(r)).toEqual([remove('S1-B-1')]);
    expect(ids(r.state().hold)).toEqual(['S1-A-2']);
  });
});

describe('requestBestAvailable with wheelchair spaces', () => {
  it('sends accessible on a new hold, asks for no confirmation, and the buyer has confirmed once it is answered', async () => {
    const r = await rig({ chart: TWO });
    r.forget();
    r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(created(r)).toEqual([{ bestAvailable: { category: 'A', quantity: 2, accessible: { wheelchair: 1 } } }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
    expect(r.state().holdFlags).toEqual({ 'S1-A-1': ['wheelchair'], 'S1-A-2': ['companion'] });
    r.store.toggleSeat('S1-B-4');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-B-4']);
  });

  it('sends accessible on an add, and the buyer has confirmed once that is answered', async () => {
    const r = await holding(['S1-B-1'], { chart: TWO });
    r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
    await r.settle();
    expect(changed(r)).toEqual([{ version: 0, add: { bestAvailable: { category: 'A', quantity: 2, accessible: { wheelchair: 1 } } } }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-B-1']);
    r.store.toggleSeat('S1-B-4');
    expect(r.state().confirmation).toBeNull();
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-B-1', 'S1-B-4']);
  });

  it('sends exactly the number of wheelchair spaces, whatever else the caller put beside it', async () => {
    const r = await rig();
    r.forget();
    r.store.requestBestAvailable('A', 1, { wheelchair: 1, companion: 1 } as { wheelchair: number });
    await r.settle();
    expect(created(r)).toEqual([{ bestAvailable: { category: 'A', quantity: 1, accessible: { wheelchair: 1 } } }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
  });

  it('without the third argument the request carries no accessible, as before: not even a key with nothing in it', async () => {
    // What the adapter is handed, before anything writes it as JSON, which would drop such a key.
    const handed: unknown[][] = [];
    const r = await rig({ wrap: noting('createHold', handed) });
    r.forget();
    r.store.requestBestAvailable('A', 2);
    r.store.requestBestAvailable('A', 2, undefined);
    await r.settle();
    expect(created(r)).toEqual([{ bestAvailable: { category: 'A', quantity: 2 } }]);
    expect(handed).toHaveLength(1);
    expect(Object.keys((handed[0]?.[0] as { bestAvailable: object }).bestAvailable)).toEqual(['category', 'quantity']);
  });

  it.each([
    ['no wheelchair space', { wheelchair: 0 }],
    ['more than the quantity', { wheelchair: 3 }],
    ['a number that is not whole', { wheelchair: 1.5 }],
    ['a text', { wheelchair: '1' }],
    ['nothing in it', {}],
    ['null', null],
    ['a number', 1],
    ['true', true],
  ])('a third argument with %s is the caller\'s error: nothing is sent', async (_name, accessible) => {
    const r = await rig();
    r.forget();
    r.store.requestBestAvailable('A', 2, accessible as { wheelchair: number });
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().busy).toBe(false);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
  });

  it('a request that the service cannot meet is no yes: the next wheelchair space is asked about', async () => {
    const r = await rig({ chart: TWO });
    r.store.requestBestAvailable('B', 1, { wheelchair: 1 });
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    r.store.toggleSeat('S1-B-4');
    expect(r.state().confirmation).toEqual(asks('S1-B-4'));
  });

  it('a request for the best seats without wheelchair spaces is no yes either', async () => {
    const r = await rig();
    r.store.requestBestAvailable('A', 2);
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-A-3', 'S1-A-4']);
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toEqual(asks('S1-A-1'));
  });

  it('is sent while released too', async () => {
    const r = await rig({ mock: { rules: RELEASED } });
    r.forget();
    r.store.requestBestAvailable('A', 3, { wheelchair: 1 });
    await r.settle();
    expect(created(r)).toEqual([{ bestAvailable: { category: 'A', quantity: 3, accessible: { wheelchair: 1 } } }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-A-3']);
  });

  it('counts toward the most seats like any request for the best seats', async () => {
    const r = await holding(['S1-B-1'], { picker: { maxSeats: 2 } });
    r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 2 } });
  });
});
