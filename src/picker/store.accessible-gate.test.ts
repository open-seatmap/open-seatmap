// The store and a question of the host's own before an accessible seat is
// held: a tap that would add a seat flagged `wheelchair` or `companion`
// while the map keeps those seats reserved, and a request for the best
// seats with wheelchair spaces under either rule, wait for the host's
// answer, and only a yes that is still the answer to the last thing the
// buyer did sends anything.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AccessibleRequest } from './index';
import { THEATRE, deferred, flagged, fresh, ids, ok, rig, type Rig } from './rig.test';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

const created = (r: Rig): unknown[] => r.calls('createHold').map((call) => call.args[0]);
const holdArgs = (r: Rig): string => JSON.stringify(r.holdCalls().map((call) => call.args));
const gated = () => {
  const answer = deferred<boolean>();
  const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => answer.promise);
  return { answer, gate };
};
const SPACE: AccessibleRequest = { kind: 'seat', seatId: 'S1-A-1', flags: ['wheelchair'], rule: 'reserved' };
const BEST: AccessibleRequest = { kind: 'bestAvailable', category: 'A', quantity: 2, wheelchair: 1 };

describe('a question of the host before an accessible seat is sent', () => {
  it('without a gate, the yes sends the wheelchair space at once, as before', async () => {
    const r = await rig();
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    await r.advance(0);
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }]);
    expect(r.state().awaitingHost).toBeNull();
  });

  it("the picker's yes waits for the gate: nothing is sent until it answers true, then the space is", async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toEqual({ kind: 'wheelchair', seatId: 'S1-A-1' });
    expect(gate).not.toHaveBeenCalled();
    r.store.acceptConfirmation();
    expect(gate).toHaveBeenCalledTimes(1);
    expect(gate).toHaveBeenCalledWith(SPACE);
    expect(r.state().confirmation).toBeNull();
    expect(r.state().awaitingHost).toEqual(SPACE);
    await r.advance(1000);
    expect(created(r)).toEqual([]);
    answer.resolve(true);
    await r.advance(0);
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    expect(r.state().awaitingHost).toBeNull();
  });

  it("a gate that answers false sends nothing; the next tap on the space asks the gate again, and not the picker's question", async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    answer.resolve(false);
    await r.advance(0);
    expect(created(r)).toEqual([]);
    expect(r.state().hold).toBeNull();
    expect(r.state().awaitingHost).toBeNull();
    r.store.toggleSeat('S1-A-1');
    expect(r.state().confirmation).toBeNull();
    expect(gate).toHaveBeenCalledTimes(2);
    expect(r.state().awaitingHost).toEqual(SPACE);
  });

  it('after a yes of the gate, the run asks neither the question nor the gate again: a second space and a companion seat go at once', async () => {
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => Promise.resolve(true));
    const r = await rig({ chart: flagged(THEATRE, { 'S1-B-4': ['wheelchair'] }), picker: { confirmAccessibleRequest: gate } });
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    await r.advance(0);
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-A-2');
    expect(r.state().confirmation).toBeNull();
    expect(r.state().awaitingHost).toBeNull();
    await r.advance(0);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2', 'S1-B-4']);
    expect(gate).toHaveBeenCalledTimes(1);
  });

  it('under released, a tap on a companion seat or a wheelchair space is sent at once and the gate is not asked; a request for the best seats with wheelchair spaces still waits for it', async () => {
    const { answer, gate } = gated();
    const r = await rig({ setup: (service) => { service.setAccessibleSeats('released'); return {}; }, picker: { confirmAccessibleRequest: gate } });
    expect(r.state().accessibleSeats).toBe('released');
    r.store.toggleSeat('S1-A-2');
    r.store.toggleSeat('S1-A-1');
    await r.advance(0);
    expect(r.state().confirmation).toBeNull();
    expect(r.state().awaitingHost).toBeNull();
    expect(gate).not.toHaveBeenCalled();
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
    r.store.requestBestAvailable('A', 1, { wheelchair: 1 });
    expect(gate).toHaveBeenCalledWith({ kind: 'bestAvailable', category: 'A', quantity: 1, wheelchair: 1 });
    expect(r.state().awaitingHost).toEqual({ kind: 'bestAvailable', category: 'A', quantity: 1, wheelchair: 1 });
    await r.advance(1000);
    expect(holdArgs(r)).not.toContain('"wheelchair":1');
    answer.resolve(false);
    await r.advance(0);
    expect(holdArgs(r)).not.toContain('"wheelchair":1');
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
  });

  it('a request for the best seats with wheelchair spaces waits for the gate; one without them does not ask it', async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
    expect(gate).toHaveBeenCalledWith(BEST);
    expect(r.state().awaitingHost).toEqual(BEST);
    await r.advance(0);
    expect(created(r)).toEqual([]);
    answer.resolve(true);
    await r.advance(0);
    expect(created(r)).toEqual([{ bestAvailable: { category: 'A', quantity: 2, accessible: { wheelchair: 1 } } }]);
    vi.useRealTimers();
    const plain = await rig({ picker: { confirmAccessibleRequest: gate } });
    plain.store.requestBestAvailable('A', 1);
    await plain.advance(0);
    expect(gate).toHaveBeenCalledTimes(1);
    expect(created(plain)).toEqual([{ bestAvailable: { category: 'A', quantity: 1 } }]);
  });

  it('the yes is held to what is so when it comes: a map gone off sale meanwhile sends nothing', async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
    r.service.setState('paused_holds');
    await r.advance(6000);
    expect(r.state().selectable).toBe(false);
    answer.resolve(true);
    await r.advance(0);
    expect(created(r)).toEqual([]);
    expect(r.state().message).toEqual({ key: 'state.paused_holds' });
  });

  it.each(['tap', 'releaseHold', 'settle', 'stop and start'] as const)('an act of the buyer, settle() or stop() while the gate is open takes its place: its late yes sends nothing (%s)', async (act) => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
    if (act === 'tap') r.store.toggleSeat('S1-B-3');
    if (act === 'releaseHold') void r.store.releaseHold();
    if (act === 'settle') void r.store.settle().catch(() => undefined);
    if (act === 'stop and start') {
      // A store started again must not take the yes of the run before.
      r.store.stop();
      r.store.start();
    }
    await r.advance(0);
    expect(r.state().awaitingHost).toBeNull();
    answer.resolve(true);
    await r.advance(0);
    expect(holdArgs(r)).not.toContain('"wheelchair":1');
    if (act === 'tap') expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('a gate that throws or rejects is a no, and what it threw is reported', async () => {
    const error = new Error('the host gate broke');
    const reported = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    for (const gate of [() => { throw error; }, () => Promise.reject(error)]) {
      const r = await rig({ picker: { confirmAccessibleRequest: gate } });
      r.store.toggleSeat('S1-A-1');
      r.store.acceptConfirmation();
      await r.advance(0);
      expect(created(r)).toEqual([]);
      expect(r.state().awaitingHost).toBeNull();
      vi.useRealTimers();
    }
    expect(reported.mock.calls.filter(([thrown]) => thrown === error)).toHaveLength(2);
  });

  it('only exactly true is a yes: any other answer sends nothing', async () => {
    for (const answer of ['true', 1, {}, undefined, null]) {
      const r = await rig({ picker: { confirmAccessibleRequest: () => answer as unknown as boolean } });
      r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
      await r.advance(0);
      expect(created(r)).toEqual([]);
      expect(r.state().awaitingHost).toBeNull();
      vi.useRealTimers();
    }
  });

  it('a yes holds until stop(): a store started again asks the gate again', async () => {
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => Promise.resolve(true));
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
    await r.advance(0);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-A-2']);
    r.store.stop();
    r.store.start();
    await r.advance(0);
    expect(r.state().selectable).toBe(true);
    r.store.requestBestAvailable('A', 1, { wheelchair: 1 });
    expect(gate).toHaveBeenCalledTimes(2);
    expect(r.state().awaitingHost).toEqual({ kind: 'bestAvailable', category: 'A', quantity: 1, wheelchair: 1 });
  });

  it('a companion seat waits for the gate too, beside a space that is held already: a run begun again asks about it', async () => {
    const answers = [Promise.resolve(true), Promise.resolve(false)];
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => answers.shift() ?? Promise.resolve(false));
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    await r.advance(0);
    r.store.stop();
    r.store.start();
    await r.advance(0);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
    r.store.toggleSeat('S1-A-2');
    expect(r.state().confirmation).toBeNull();
    expect(gate).toHaveBeenCalledTimes(2);
    expect(gate).toHaveBeenLastCalledWith({ kind: 'seat', seatId: 'S1-A-2', flags: ['companion'], rule: 'reserved' });
    await r.advance(0);
    expect(ids(r.state().hold)).toEqual(['S1-A-1']);
  });

  it('a map that turns released while the gate is open leaves it open, and its yes sends the space', async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    r.service.setAccessibleSeats('released');
    await r.advance(6000);
    expect(r.state().accessibleSeats).toBe('released');
    expect(r.state().awaitingHost).toEqual(SPACE);
    expect(created(r)).toEqual([]);
    answer.resolve(true);
    await r.advance(0);
    expect(created(r)).toEqual([{ seats: ['S1-A-1'] }]);
  });

  it("a yes for a space that has become the buyer's meanwhile, in another window, is not taken for a tap that gives it up", async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.toggleSeat('S1-B-1');
    await r.advance(0);
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    const hold = r.state().hold;
    if (hold === null) throw new Error('no hold');
    ok(await r.direct(r.window.changeHold(hold.holdId, { version: hold.version, add: { seats: ['S1-A-1'] } }, fresh())));
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.advance(0);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-B-1']);
    expect(r.state().awaitingHost).toEqual(SPACE);
    r.forget();
    answer.resolve(true);
    await r.advance(0);
    expect(r.calls('changeHold')).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-A-1', 'S1-B-1']);
  });

  it('a number of places and a no to the question of the picker take its place too; a tap on the same space asks the gate anew', async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    const ask = (): void => r.store.requestBestAvailable('A', 2, { wheelchair: 1 });
    ask();
    r.store.requestPlaces('no-such-area', 1);
    expect(r.state().awaitingHost).toBeNull();
    ask();
    r.store.declineConfirmation();
    expect(r.state().awaitingHost).toBeNull();
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    const first = r.state().awaitingHost;
    r.store.toggleSeat('S1-A-1');
    expect(gate).toHaveBeenCalledTimes(4);
    expect(r.state().awaitingHost).toEqual(SPACE);
    expect(r.state().awaitingHost).not.toBe(first);
    answer.resolve(false);
    await r.advance(0);
    expect(created(r)).toEqual([]);
  });

  it("with no question of the picker's open, acceptConfirmation() leaves the host's question open, and declineConfirmation() withdraws it: the late yes sends nothing", async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    expect(r.state().confirmation).toBeNull();
    r.store.acceptConfirmation();
    expect(r.state().awaitingHost).toEqual(SPACE);
    r.store.declineConfirmation();
    expect(r.state().awaitingHost).toBeNull();
    answer.resolve(true);
    await r.advance(0);
    expect(created(r)).toEqual([]);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    expect(gate).toHaveBeenCalledTimes(1);
  });

  it('the host is asked only about what would be sent: not about the best seats beyond maxSeats, nor about a companion seat while no wheelchair space is wanted', async () => {
    const { gate } = gated();
    const r = await rig({ picker: { maxSeats: 2, confirmAccessibleRequest: gate } });
    r.store.requestBestAvailable('A', 3, { wheelchair: 1 });
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 2 } });
    expect(r.state().awaitingHost).toBeNull();
    r.store.toggleSeat('S1-A-2');
    expect(r.state().message).toEqual({ key: 'companion.needsWheelchair' });
    expect(r.state().awaitingHost).toBeNull();
    expect(gate).not.toHaveBeenCalled();
  });

  it.each([
    ['one shown as taken', {}, null, { key: 'code.SEAT_NOT_AVAILABLE' }],
    ['one beyond maxSeats', { maxSeats: 1 }, 'S1-B-1', { key: 'limit.max', vars: { max: 1 } }],
    ['one of another category', { oneCategoryPerHold: true }, 'S2-D-1', { key: 'limit.category' }],
  ] as const)("nor about a wheelchair space that the picker asks about no more and another check refuses: %s", async (_, picker, held, message) => {
    const gate = vi.fn<(request: AccessibleRequest) => Promise<boolean>>(() => Promise.resolve(false));
    const r = await rig({ picker: { ...picker, confirmAccessibleRequest: gate } });
    r.store.openSection('S1');
    // The buyer's yes to the picker, and the host's no: from here on only the host is asked about a wheelchair space.
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    await r.advance(0);
    expect(gate).toHaveBeenCalledTimes(1);
    if (held === null) r.service.takeAsOther(['S1-A-1']);
    else r.store.toggleSeat(held);
    await r.advance(6000);
    expect(ids(r.state().hold)).toEqual(held === null ? [] : [held]);
    r.store.toggleSeat('S1-A-1');
    expect(r.state().message).toEqual(message);
    expect(r.state().awaitingHost).toBeNull();
    expect(gate).toHaveBeenCalledTimes(1);
  });

  it('a subscriber that gives the hold up on first seeing the question withdraws it before the host is asked: the gate is not called', async () => {
    const { gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    let released: Promise<boolean> | undefined;
    r.store.subscribe(() => {
      if (released === undefined && r.state().awaitingHost !== null) released = r.store.releaseHold();
    });
    r.store.toggleSeat('S1-A-1');
    r.store.acceptConfirmation();
    expect(released).toBeDefined();
    expect(gate).not.toHaveBeenCalled();
    expect(r.state().awaitingHost).toBeNull();
    await r.advance(0);
    await expect(released).resolves.toBe(true);
    expect(created(r)).toEqual([]);
  });

  it('the yes sends the request the host was asked about, though the object of wheelchair spaces the caller handed over has changed since', async () => {
    const { answer, gate } = gated();
    const r = await rig({ picker: { confirmAccessibleRequest: gate } });
    const accessible = { wheelchair: 1 };
    r.store.requestBestAvailable('A', 2, accessible);
    expect(gate).toHaveBeenCalledWith(BEST);
    accessible.wheelchair = 2;
    answer.resolve(true);
    await r.advance(0);
    expect(created(r)).toEqual([{ bestAvailable: { category: 'A', quantity: 2, accessible: { wheelchair: 1 } } }]);
  });
});
