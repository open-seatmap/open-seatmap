// The hold kept true: what the store does so that the hold it shows is the
// hold the service has, and what a host is handed when the buyer goes on to
// pay.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MockService } from '../mock/index';
import type { AdapterResult, AvailabilityDocument, Hold, SeatingAdapter, SectionTakenDocument } from './adapter';
import { BALCONY, T0S, deferred, failing, fresh, ids, noting, ok, override, publicTaken, refusing, rig, tampering, wrapped, type Rig } from './rig.test';
import { CURRENT_HOLD_DEADLINE_MS, HAND_OVER_MAX_AGE_SECONDS, HOLD_POLL_SECONDS, HOLD_POLL_SECONDS_MIN, SettleError } from './store';

afterEach(() => {
  vi.useRealTimers();
});

const SECOND = 1000;
const NONE = { add: [], remove: [] };
const methods = (calls: { method: string }[]): string[] => calls.map((call) => call.method);
const last = <T>(list: T[]): T | undefined => list[list.length - 1];
/** The writes the service was sent, by method. */
const writes = (r: Rig): string[] => methods(r.calls()).filter((method) => ['createHold', 'changeHold', 'releaseHold'].includes(method));
/** The store's own number for the slow read of the hold, in place of the rig's. */
const SLOW_READ = { holdPollSeconds: undefined };

/** A rig whose buyer holds these seats, with the calls so far forgotten. */
async function holding(seats: string[], options: Parameters<typeof rig>[0] = {}): Promise<Rig> {
  const r = await rig(options);
  for (const seat of seats) r.store.toggleSeat(seat);
  await r.advance(2 * (options.mock?.latencyMs ?? 0));
  expect(ids(r.state().hold)).toEqual([...seats].sort());
  r.forget();
  return r;
}

/** A hold of the rig's buyer that exists before the store is made, handed over to be resumed. */
const seated = (seats: string[], after?: (service: MockService, hold: Hold) => Promise<unknown> | void) => ({
  setup: async (service: MockService) => {
    const hold = ok(await service.adapter('buyer-1').createHold({ seats }, fresh()));
    await after?.(service, hold);
    return { resumeHoldId: hold.holdId };
  },
});

describe('a hold that ended or changed somewhere else', () => {
  it('is read on a slow turn of its own while it is shown, and a hold that ended is dropped: half a minute at most, not the life of the hold', async () => {
    expect(HOLD_POLL_SECONDS).toBe(30);
    const r = await holding(['S1-B-3'], { picker: SLOW_READ });
    // Another window of the buyer makes a hold: the service keeps one, and ends this one. Another buyer takes the seat.
    ok(await r.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    ok(await r.other.createHold({ seats: ['S1-B-3'] }, fresh()));
    r.forget();
    await r.advance(28 * SECOND);
    expect(r.calls('readHold')).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    await r.advance(2 * SECOND);
    expect(r.calls('readHold')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
    expect(last(r.holds)).toBeNull();
    // Nothing is released, and with no hold nothing is read on that turn any more.
    await r.advance(120 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['readHold']);
  });

  it('the slow read comes every holdPollSeconds from the last answer about the hold, and never faster than the polls', async () => {
    const r = await holding(['S1-B-3'], { picker: { holdPollSeconds: 10 } });
    await r.advance(9 * SECOND);
    expect(r.calls('readHold')).toHaveLength(0);
    await r.advance(1 * SECOND);
    expect(r.calls('readHold')).toHaveLength(1);
    // A change is answered with the hold: the turn is counted from that answer.
    await r.advance(6 * SECOND);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    await r.advance(8 * SECOND);
    expect(r.calls('readHold')).toHaveLength(1);
    await r.advance(2 * SECOND);
    expect(r.calls('readHold')).toHaveLength(2);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().message).toBeNull();

    vi.useRealTimers();
    // A number above the floor and between two polls is the poll at or after it: 7 s at a poll every 2 s is 8 s.
    const between = await holding(['S1-B-3'], { picker: { holdPollSeconds: 7 } });
    await between.advance(6 * SECOND);
    expect(between.calls('readHold')).toHaveLength(0);
    await between.advance(2 * SECOND);
    expect(between.calls('readHold')).toHaveLength(1);
    vi.useRealTimers();
    for (const bad of [0, -5, Number.NaN, '10', null]) {
      const usual = await holding(['S1-B-3'], { picker: { holdPollSeconds: bad as number } });
      await usual.advance(29 * SECOND);
      expect(usual.calls('readHold')).toHaveLength(0);
      await usual.advance(1 * SECOND);
      expect(usual.calls('readHold')).toHaveLength(1);
      vi.useRealTimers();
    }
  });

  it('the slow read stops while the picker is hidden, and one read of the hold follows at once on visible', async () => {
    const r = await holding(['S1-B-3'], { picker: SLOW_READ });
    r.store.setVisible(false);
    ok(await r.window.changeHold(r.state().hold?.holdId ?? '', { version: 0, add: { seats: ['S1-C-1'] } }, fresh()));
    r.forget();
    await r.advance(120 * SECOND);
    expect(r.calls()).toEqual([]);
    r.store.setVisible(true);
    await r.settle();
    expect(r.calls('readHold')).toHaveLength(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-C-1']);
    expect(r.state().hold?.version).toBe(1);
    // The turn is counted from that read.
    await r.advance(29 * SECOND);
    expect(r.calls('readHold')).toHaveLength(1);
    await r.advance(1 * SECOND);
    expect(r.calls('readHold')).toHaveLength(2);
  });

  it('on visible, a hold that ended meanwhile is dropped by the read; a tap in the same moment does not wait for it, and the refusal of its change says the same', async () => {
    const gone = await holding(['S1-B-3']);
    gone.store.setVisible(false);
    ok(await gone.window.releaseHold(gone.state().hold?.holdId ?? '', fresh()));
    gone.forget();
    gone.store.setVisible(true);
    await gone.settle();
    expect(methods(gone.holdCalls())).toEqual(['readHold']);
    expect(gone.state().hold).toBeNull();
    expect(gone.state().message).toEqual({ key: 'code.HOLD_ENDED' });

    vi.useRealTimers();
    const r = await holding(['S1-B-3']);
    r.store.setVisible(false);
    ok(await r.window.releaseHold(r.state().hold?.holdId ?? '', fresh()));
    r.forget();
    r.store.setVisible(true);
    // The tap is sent as a change of the hold that is shown. The hold has ended: the seat makes a new one.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['readHold', 'changeHold', 'createHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
    // With no hold, becoming visible reads none.
    await r.store.releaseHold();
    r.store.setVisible(false);
    r.forget();
    r.store.setVisible(true);
    await r.settle();
    expect(r.calls('readHold')).toEqual([]);
  });

  it('a removal that would become a release reads the hold first: a seat another window added stays held', async () => {
    const r = await holding(['S1-B-3']);
    const holdId = r.state().hold?.holdId ?? '';
    ok(await r.window.changeHold(holdId, { version: 0, add: { seats: ['S1-B-4'] } }, fresh()));
    r.forget();
    // "Remove my only seat."
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.holdCalls().map((call) => [call.method, call.args[1]])).toEqual([
      ['readHold', undefined],
      ['changeHold', { version: 1, remove: { seats: ['S1-B-3'] } }],
    ]);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
    expect(r.state().pending).toEqual(NONE);
    expect(ok(await r.window.readHold(holdId)).state).toBe('active');
  });

  it('when the hold is as this window knew it, the removal of the last seat is a release after that read', async () => {
    const r = await holding(['S1-B-3']);
    r.store.toggleSeat('S1-B-3');
    expect(r.state().pending).toEqual({ add: [], remove: ['S1-B-3'] });
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['readHold', 'releaseHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
  });

  it('when that read finds the hold ended, nothing is released; when it cannot be read, the seat stays and the buyer is told', async () => {
    const ended = await holding(['S1-B-3']);
    ok(await ended.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    ended.forget();
    ended.store.toggleSeat('S1-B-3');
    await ended.settle();
    expect(methods(ended.holdCalls())).toEqual(['readHold']);
    expect(ended.state().hold).toBeNull();
    expect(ended.state().message).toEqual({ key: 'code.HOLD_ENDED' });

    vi.useRealTimers();
    let blind = true;
    const r = await holding(['S1-B-3'], { wrap: failing('readHold', 'NETWORK', () => blind) });
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    expect(r.calls('releaseHold')).toEqual([]);
    // "Give up all seats" needs no read: it is what it says.
    blind = false;
    expect(await r.store.releaseHold()).toBe(true);
    expect(r.state().hold).toBeNull();
  });

  it('two windows of one buyer: the window whose hold was ended learns it, and does not show the seat as its own for the life of the hold', async () => {
    const r = await holding(['S1-B-3'], { picker: SLOW_READ });
    const b = r.twin(SLOW_READ);
    b.store.start();
    await r.settle();
    b.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(b.state().hold)).toEqual(['S1-B-4']);
    ok(await r.other.createHold({ seats: ['S1-B-3'] }, fresh()));
    await r.advance(30 * SECOND);
    expect(r.state().hold).toBeNull();
    expect(ids(b.state().hold)).toEqual(['S1-B-4']);
    b.store.stop();
  });
});

describe('busy: a read of the hold that is owed', () => {
  it('after an add that landed and was answered as no answer, with the read failing too, busy stays true until the hold is read', async () => {
    let lose = true;
    let blind = true;
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { wrap: wrapped(failing('changeHold', 'NETWORK', () => lose, true), failing('readHold', 'NETWORK', () => blind), noting('readHold', reads)) });
    r.store.toggleSeat('S1-B-4');
    await r.advance(1700);
    expect(r.calls('changeHold')).toHaveLength(3);
    expect(r.state().busy).toBe(true);
    await r.advance(1700);
    // Three sends of the change, undone; three reads, none answered. The service holds two seats.
    expect(reads).toHaveLength(3);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    expect(r.state().busy).toBe(true);
    expect(ids(ok(await r.window.readHold(r.state().hold?.holdId ?? '')))).toEqual(['S1-B-3', 'S1-B-4']);
    // A host that waits for the store is not handed a hold that is not the one shown.
    lose = false;
    const settled = r.store.settle().then(
      (hold) => ids(hold),
      (error: unknown) => error,
    );
    await r.advance(1700);
    const failed = await settled;
    expect(failed).toBeInstanceOf(SettleError);
    expect((failed as SettleError).code).toBe('NETWORK');
    expect(r.state().busy).toBe(true);
    // It is asked for again at the polls, and once it is read the store is done.
    blind = false;
    await r.advance(2000);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().busy).toBe(false);
    expect(ids(await r.store.settle())).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it('after stop() the read stays owed: busy stays true, and settle() says that the hold cannot be confirmed', async () => {
    const r = await holding(['S1-B-3'], { wrap: wrapped(failing('changeHold', 'NETWORK', () => true, true), failing('readHold', 'NETWORK')) });
    r.store.toggleSeat('S1-B-4');
    await r.advance(3400);
    r.store.stop();
    await r.advance(60 * SECOND);
    expect(r.state().busy).toBe(true);
    const settled = r.store.settle().catch((error: unknown) => error);
    await r.advance(1700);
    expect(await settled).toBeInstanceOf(SettleError);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('a release whose answers are lost, with the read failing too: releaseHold() says it was not released, and busy stays true', async () => {
    let blind = true;
    const r = await holding(['S1-B-1'], { wrap: wrapped(failing('releaseHold', 'NETWORK', () => true, true), failing('readHold', 'NETWORK', () => blind)) });
    const released = r.store.releaseHold();
    await r.advance(3400);
    expect(await released).toBe(false);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().busy).toBe(true);
    blind = false;
    await r.advance(2000);
    // The release had landed.
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(last(r.holds)).toBeNull();
  });

  it('after HOLD_CHANGED, a read that is answered with a code no read should meet stays owed: the store knows the version moved', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_CHANGED' });
    r.service.failNext('readHold', { ok: false, code: 'SOMETHING_NEW' });
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(r.state().busy).toBe(true);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    // Read again at the next poll and no sooner: a poll is no loop.
    await r.advance(1999);
    expect(r.calls('readHold')).toHaveLength(1);
    await r.advance(1);
    expect(r.calls('readHold')).toHaveLength(2);
    expect(r.state().busy).toBe(false);
    expect(r.calls('changeHold')).toHaveLength(1);
  });

  it('busy is true during a wait the service asked for, and pending names every seat of a release that is in flight', async () => {
    const r = await holding(['S1-B-3', 'S1-B-4'], { mock: { latencyMs: 50 } });
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 5 });
    r.store.toggleSeat('S1-B-5');
    await r.advance(50);
    r.store.toggleSeat('S1-B-5');
    // Nothing waits to be sent and nothing is in flight: the store is waiting all the same.
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().busy).toBe(true);
    await r.advance(5000);
    expect(r.state().busy).toBe(false);
    void r.store.releaseHold();
    expect(r.state().pending).toEqual({ add: [], remove: ['S1-B-3', 'S1-B-4'] });
    await r.advance(50);
    expect(r.state().hold).toBeNull();
  });
});

describe('a new hold whose three sends got no answer', () => {
  const lost = (on: () => boolean = () => true) => failing('createHold', 'NETWORK', on, true);

  it('without readCurrentHold: the seat that was asked for is shown as taken by the documents, and a tap on it is sent all the same', async () => {
    let lose = true;
    const r = await rig({ wrap: (inner, service) => lost(() => lose)(publicTaken(inner, service)) });
    r.store.openSection('S1');
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    expect(r.calls('createHold')).toHaveLength(3);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    expect(r.state().busy).toBe(false);
    // The service has a hold of this buyer with the seat, and nothing can read it.
    await r.advance(4000);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    expect(r.calls('readHold')).toEqual([]);
    lose = false;
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    // A service that keeps one live hold for a buyer answers the seat: the new hold takes the place of the unseen one.
    expect(r.holdCalls().map((call) => [call.method, call.args[0]])).toEqual([['createHold', { seats: ['S1-B-3'] }]]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().message).toBeNull();
  });

  it('without readCurrentHold: where the seat is another buyer\'s, the tap is sent once, answered, and the seat is then a taken seat like any other', async () => {
    const r = await rig();
    for (let count = 0; count < 3; count += 1) r.service.failNext('createHold', { ok: false, code: 'NETWORK' });
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    ok(await r.other.createHold({ seats: ['S1-B-3'] }, fresh()));
    await r.advance(4000);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
  });

  it('without readCurrentHold: the seat is remembered for as long as a hold made then could live, and no longer', async () => {
    const r = await rig();
    for (let count = 0; count < 3; count += 1) r.service.failNext('createHold', { ok: false, code: 'NETWORK' });
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    r.service.takeAsOther(['S1-B-3']);
    await r.advance(600 * SECOND);
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
  });

  it('a new hold whose answer cannot be read may have been made too: its seat is one that may be the buyer\'s, and the live hold is read where it can be', async () => {
    let on = true;
    const r = await rig({ wrap: (inner, service) => tampering('createHold', (value) => ({ ...value, version: 'none' }), () => on)(publicTaken(inner, service)) });
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    await r.advance(4000);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    on = false;
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);

    vi.useRealTimers();
    const able = await rig({ current: true, wrap: tampering('createHold', (value) => ({ ...value, version: 'none' })) });
    await able.settle();
    able.forget();
    able.store.toggleSeat('S1-B-3');
    await able.settle();
    expect(methods(able.holdCalls())).toEqual(['createHold', 'readCurrentHold']);
    expect(ids(able.state().hold)).toEqual(['S1-B-3']);
  });

  it('a tap that is not sent says why: a seat that is shown as taken', async () => {
    const r = await rig();
    r.service.takeAsOther(['S1-B-5']);
    r.store.openSection('S1');
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-B-5');
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    await r.settle();
    expect(r.calls()).toEqual([]);
  });

  it('a tap that is not sent says why: a map that is not on sale', async () => {
    const r = await holding(['S1-B-3']);
    r.service.setState('paused_holds');
    await r.advance(6000);
    // Something else is being said; the tap brings back why nothing can be chosen.
    r.service.failNext('releaseHold', { ok: false, code: 'INTERNAL_ERROR' });
    await r.store.releaseHold();
    expect(r.state().message).toEqual({ key: 'code.INTERNAL_ERROR' });
    r.forget();
    r.store.toggleSeat('S1-B-4');
    expect(r.state().message).toEqual({ key: 'state.paused_holds' });
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
  });

  it('with readCurrentHold: the buyer\'s live hold is read and taken, and the seat is the buyer\'s', async () => {
    const r = await rig({ current: true, wrap: lost() });
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    expect(methods(r.holdCalls())).toEqual(['createHold', 'createHold', 'createHold', 'readCurrentHold']);
    expect(r.calls('readCurrentHold')[0]?.args).toEqual([]);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().remainingSeconds).toBe(600);
    expect(r.state().busy).toBe(false);
    expect(r.holds).toEqual([r.state().hold]);
    // It is a hold like any other: the next tap changes it at its version.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it('with readCurrentHold: when it answers null no hold was made, and the buyer chooses again', async () => {
    const r = await rig({ current: true });
    for (let count = 0; count < 3; count += 1) r.service.failNext('createHold', { ok: false, code: 'NETWORK' });
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    expect(methods(r.holdCalls())).toEqual(['createHold', 'createHold', 'createHold', 'readCurrentHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    expect(r.holds).toEqual([]);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('with readCurrentHold: while that read gets no answer it stays owed, nothing else is sent, and it is given up when no hold made then could still live', async () => {
    let blind = false;
    const reads: unknown[][] = [];
    const r = await rig({ current: true, wrap: wrapped(lost(), failing('readCurrentHold', 'NETWORK', () => blind), noting('readCurrentHold', reads)) });
    await r.settle();
    blind = true;
    reads.length = 0;
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(3400);
    expect(reads).toHaveLength(3);
    expect(r.state().busy).toBe(true);
    expect(r.state().hold).toBeNull();
    // A tap asks for the live hold first, and is not sent while that cannot be had.
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.advance(1700);
    expect(r.calls('createHold')).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
    blind = false;
    await r.advance(2000);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().busy).toBe(false);

    vi.useRealTimers();
    const asked: unknown[][] = [];
    const never = await rig({ current: true, wrap: wrapped(lost(), failing('readCurrentHold', 'NETWORK'), noting('readCurrentHold', asked)) });
    never.store.toggleSeat('S1-B-3');
    // The last of the three sends went at about 3 s: a hold made by it ends at about 603 s.
    await never.advance(599 * SECOND);
    expect(never.state().busy).toBe(true);
    await never.advance(6 * SECOND);
    expect(never.state().busy).toBe(false);
    expect(never.state().message).toEqual({ key: 'code.NETWORK' });
    // There was no hold to tell the host of, and there is none now: it is told nothing.
    expect(never.holds).toEqual([]);
    asked.length = 0;
    await never.advance(10 * SECOND);
    expect(asked).toEqual([]);
  });

  it('with readCurrentHold: an answer of it that cannot be read is given up at once, and the picker goes on as one without it', async () => {
    const r = await rig({ current: true, wrap: wrapped(lost(), tampering('readCurrentHold', (value) => ({ ...value, seats: 'none' }))) });
    await r.settle();
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    expect(r.calls('readCurrentHold')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    await r.advance(10 * SECOND);
    expect(r.calls('readCurrentHold')).toHaveLength(1);
  });
});

describe('readCurrentHold at the start, and where another window may have a hold', () => {
  it('at the start, with no hold to resume, the buyer\'s live hold is read once the chart is loaded, and taken', async () => {
    const r = await rig({ current: true, chart: BALCONY, setup: async (service) => { ok(await service.adapter('buyer-1').createHold({ seats: ['BL-A-1'] }, fresh())); return {}; } });
    await r.settle();
    expect(methods(r.calls()).sort()).toEqual(['readAvailability', 'readChart', 'readCurrentHold', 'readMap']);
    expect(r.calls('readCurrentHold')).toHaveLength(1);
    expect(methods(r.calls()).indexOf('readCurrentHold')).toBeGreaterThan(methods(r.calls()).indexOf('readChart'));
    expect(ids(r.state().hold)).toEqual(['BL-A-1']);
    expect(r.state().level).toBe('balcony');
    expect(r.holds).toEqual([r.state().hold]);
    expect(r.state().message).toBeNull();
  });

  it('a second window of the buyer takes the hold the first has, so that its first tap changes that hold and does not end it', async () => {
    const r = await holding(['S1-B-3'], { current: true });
    const b = r.twin();
    b.store.start();
    await r.settle();
    expect(ids(b.state().hold)).toEqual(['S1-B-3']);
    r.forget();
    b.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(ids(b.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    b.store.stop();
  });

  it('a tap made while the live hold is being looked for waits for the answer, and is sent after it: as a change of the hold there is', async () => {
    const r = await rig({ current: true, mock: { latencyMs: 100 }, start: false, setup: async (service) => { ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())); return {}; } });
    r.store.start();
    await r.advance(200);
    expect(r.state().status).toBe('ready');
    expect(r.state().hold).toBeNull();
    r.forget();
    r.store.toggleSeat('S1-B-4');
    expect(r.state().pending).toEqual({ add: ['S1-B-4'], remove: [] });
    await r.advance(300);
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it('with no live hold it says nothing and tells the host nothing; in view mode it is not asked; with a hold to resume it is not asked', async () => {
    const none = await rig({ current: true });
    await none.settle();
    expect(none.calls('readCurrentHold')).toHaveLength(1);
    expect(none.state().hold).toBeNull();
    expect(none.state().busy).toBe(false);
    expect(none.holds).toEqual([]);
    expect(none.state().message).toBeNull();
    vi.useRealTimers();
    const view = await rig({ current: true, picker: { mode: 'view' } });
    await view.advance(10 * SECOND);
    expect(view.calls('readCurrentHold')).toEqual([]);
    vi.useRealTimers();
    const resumed = await rig({ current: true, ...seated(['S1-B-3']) });
    await resumed.settle();
    expect(resumed.calls('readCurrentHold')).toEqual([]);
    expect(methods(resumed.holdCalls())).toEqual(['readHold']);
  });

  it.each(['NETWORK', 'SEATING_BUSY', 'INTERNAL_ERROR', 'NOT_FOUND', 'BAD_REQUEST', 'UNREADABLE', 'SOMETHING_NEW'])('at the start it is worth one try: answered %s, it is let be, and the buyer can choose', async (code) => {
    const r = await rig({ current: true, start: false });
    for (let count = 0; count < 3; count += 1) r.service.failNext('readCurrentHold', { ok: false, code });
    r.store.start();
    await r.advance(1600);
    // One try, not three: the buyer's first tap waits behind this read.
    expect(r.calls('readCurrentHold')).toHaveLength(1);
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toBeNull();
    expect(r.errors).toEqual([]);
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('a hold to resume that is gone: the buyer\'s live hold is looked for, which another window may have made', async () => {
    const r = await rig({
      current: true,
      ...seated(['S1-B-3'], async (service) => {
        ok(await service.adapter('buyer-1').createHold({ seats: ['S1-C-1'] }, fresh()));
      }),
    });
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['readHold', 'readCurrentHold']);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    // The host is told that the id it kept is of no use, and then of the hold there is.
    expect(r.holds).toEqual([null, r.state().hold]);
    expect(r.state().message).toBeNull();
  });

  it('a hold to resume that the service does not know: the buyer\'s live hold is looked for too', async () => {
    const r = await rig({ current: true, picker: { resumeHoldId: 'no-such-hold' }, setup: async (service) => { ok(await service.adapter('buyer-1').createHold({ seats: ['S1-C-1'] }, fresh())); return {}; } });
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['readHold', 'readCurrentHold']);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.holds).toEqual([null, r.state().hold]);
  });

  it('HOLD_ENDED on a new hold: nothing is sent again, and the live hold another window made is read and taken', async () => {
    const r = await rig({ current: true });
    await r.settle();
    ok(await r.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    r.service.failNext('createHold', { ok: false, code: 'HOLD_ENDED' });
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['createHold', 'readCurrentHold']);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
  });
});

describe('a hold to resume whose read cannot be read', () => {
  const answers: [string, Record<string, unknown>][] = [
    ['UNREADABLE', { ok: false, code: 'UNREADABLE' }],
    ['BAD_REQUEST', { ok: false, code: 'BAD_REQUEST' }],
    ['NOT_FOUND', { ok: false, code: 'NOT_FOUND' }],
    ['a code the table does not have', { ok: false, code: 'SOMETHING_NEW' }],
    ['a refusal with no code', { ok: false }],
  ];

  it.each(answers)('answered %s: the id is kept, the buyer is told, no tap makes a hold in its place, and it is read again', async (name, answer) => {
    let on = true;
    const r = await rig({
      ...seated(['S1-B-3', 'S1-B-4']),
      wrap: (inner) => override(inner, { readHold: (holdId) => (on ? Promise.resolve(answer as never) : inner.readHold(holdId)) }),
    });
    await r.advance(1000);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: name === 'BAD_REQUEST' || name === 'NOT_FOUND' ? `code.${name}` : 'code.unknown' });
    expect(r.state().busy).toBe(true);
    // Nobody said the hold is gone: the host is not told that it is.
    expect(r.holds).toEqual([]);
    r.forget();
    r.store.toggleSeat('S1-B-5');
    await r.advance(10 * SECOND);
    expect(r.calls('createHold')).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
    on = false;
    await r.advance(2000);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().busy).toBe(false);
    expect(r.holds).toEqual([r.state().hold]);
    // The tap that was not sent is still said to have come to nothing, until the buyer acts.
    expect(r.state().message).not.toBeNull();
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4', 'S1-B-5']);
    expect(r.state().message).toBeNull();
  });

  it('with nothing tapped meanwhile, the message goes when the hold is read', async () => {
    let on = true;
    const r = await rig({ ...seated(['S1-B-3']), wrap: failing('readHold', 'UNREADABLE', () => on) });
    await r.advance(1000);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    on = false;
    await r.advance(1000);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().message).toBeNull();
  });

  it('only an answer that says the hold is gone forgets it: HOLD_ENDED on a read does, though no read should be refused with it', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_CHANGED' });
    r.service.failNext('readHold', { ok: false, code: 'HOLD_ENDED' });
    r.store.toggleSeat('S1-B-4');
    await r.advance(10 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
    expect(last(r.holds)).toBeNull();
  });

  it('it is read again at the polls and no faster, and the buyer can give the hold up by its id', async () => {
    const reads: unknown[][] = [];
    const r = await rig({ ...seated(['S1-B-3']), wrap: wrapped(failing('readHold', 'UNREADABLE'), noting('readHold', reads)) });
    await r.settle();
    expect(reads).toHaveLength(1);
    await r.advance(1999);
    expect(reads).toHaveLength(1);
    await r.advance(1);
    expect(reads).toHaveLength(2);
    // Less often each time: after 2 s, then after 4 s more.
    await r.advance(8 * SECOND);
    expect(reads).toHaveLength(3);
    r.forget();
    expect(await r.store.releaseHold()).toBe(true);
    expect(r.holdCalls().map((call) => call.method)).toEqual(['releaseHold']);
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toBeNull();
    expect(r.holds).toEqual([null]);
    expect(ok(await r.other.readSectionTaken('S1')).taken).toEqual([]);
    // Nothing is owed any more.
    r.forget();
    await r.advance(10 * SECOND);
    expect(r.holdCalls()).toEqual([]);
  });

  it('releaseHold() while the read to resume is in flight releases that hold when it is read', async () => {
    const r = await rig({ mock: { latencyMs: 100 }, ...seated(['S1-B-3']) });
    expect(r.state().hold).toBeNull();
    const released = r.store.releaseHold();
    await r.advance(300);
    expect(await released).toBe(true);
    expect(r.state().hold).toBeNull();
    expect(methods(r.holdCalls())).toEqual(['readHold', 'releaseHold']);
    expect(ok(await r.direct(r.other.readSectionTaken('S1'))).taken).toEqual([]);
  });
});

describe('a polled read that never answers', () => {
  it('availability that hangs is counted as no answer at its deadline: after three in a row the buyer is told', async () => {
    let hang = false;
    const never = deferred<AdapterResult<AvailabilityDocument>>();
    const reads: unknown[][] = [];
    const r = await rig({ picker: { readDeadlineMs: 1000 }, wrap: wrapped((inner) => override(inner, { readAvailability: () => (hang ? never.promise : inner.readAvailability()) }), noting('readAvailability', reads)) });
    hang = true;
    reads.length = 0;
    // Asked at 2 s, 4 s and 6 s; given up at 3 s and 5 s: two in a row.
    await r.advance(6000);
    expect(reads).toHaveLength(3);
    expect(r.state().message).toBeNull();
    // The third is given up at 7 s.
    await r.advance(999);
    expect(r.state().message).toBeNull();
    await r.advance(1);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    expect(r.state().status).toBe('ready');
    hang = false;
    await r.advance(1000);
    expect(reads).toHaveLength(4);
    expect(r.state().message).toBeNull();
  });

  it('the first read of an opened section\'s taken seats that hangs is asked again at the poll after its deadline', async () => {
    let hang = true;
    const never = deferred<AdapterResult<SectionTakenDocument>>();
    const reads: unknown[][] = [];
    const r = await rig({ picker: { readDeadlineMs: 1000 }, wrap: wrapped((inner) => override(inner, { readSectionTaken: (id) => (hang ? never.promise : inner.readSectionTaken(id)) }), noting('readSectionTaken', reads)) });
    r.service.takeAsOther(['S1-B-5']);
    r.store.openSection('S1');
    await r.advance(1999);
    expect(reads).toHaveLength(1);
    await r.advance(1);
    expect(reads).toHaveLength(2);
    hang = false;
    await r.advance(2000);
    expect(reads).toHaveLength(3);
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
    // And then only when the section changes.
    await r.advance(20 * SECOND);
    expect(reads).toHaveLength(3);
  });

  it('an answer that comes after its deadline is still taken when no newer one was', async () => {
    const slow = deferred<AdapterResult<AvailabilityDocument>>();
    let reads = 0;
    const r = await rig({ picker: { readDeadlineMs: 1000 }, wrap: (inner) => override(inner, { readAvailability: () => ((reads += 1) === 2 ? slow.promise : inner.readAvailability()) }) });
    await r.advance(2000);
    r.service.takeAsOther(['S1-B-5']);
    const newer = ok(await r.other.readAvailability());
    await r.advance(1500);
    slow.resolve({ ok: true, value: newer });
    await r.settle();
    expect(r.state().free.S1).toEqual({ A: 29 });
  });
});

describe('seats swapped while a write is in flight', () => {
  it('a seat given up by a release goes from on its way to free, and is never shown as the buyer\'s or as taken after the press, though the document read while it was held lists it', async () => {
    const r = await rig({ mock: { latencyMs: 100, rules: { holdSeconds: 600, maxSeatsPerOrder: 1 } }, wrap: publicTaken });
    r.store.openSection('S1');
    /** What one seat is in each state the store publishes from now on, as a picker draws it, a run of the same once. */
    const following = (seat: string): (() => string[]) => {
      const seen: string[] = [];
      const end = r.store.subscribe(() => {
        const state = r.state();
        const now = state.pending.add.includes(seat)
          ? 'on its way'
          : state.pending.remove.includes(seat)
            ? 'being given up'
            : state.hold?.seats.some((held) => held.seatId === seat) === true
              ? 'yours'
              : state.taken['S1']?.has(seat) === true
                ? 'taken'
                : 'free';
        if (seen[seen.length - 1] !== now) seen.push(now);
      });
      return () => {
        end();
        return seen;
      };
    };
    r.store.toggleSeat('S1-B-1');
    await r.advance(SECOND);
    // Older than a poll: the section was read again while B-1 was held, and its document lists it, as every one does.
    await r.advance(5 * SECOND);
    expect(r.state().taken['S1']?.has('S1-B-1')).toBe(true);
    // At a limit of one, B-5 in place of B-1: the hold is released, then B-5 makes a new one.
    const swap = following('S1-B-1');
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-B-5');
    await r.advance(3 * SECOND);
    expect(writes(r)).toEqual(['createHold', 'releaseHold', 'createHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-5']);
    expect(swap()).toEqual(['being given up', 'free']);
    // And a release the buyer asks for.
    await r.advance(5 * SECOND);
    expect(r.state().taken['S1']?.has('S1-B-5')).toBe(true);
    const release = following('S1-B-5');
    void r.store.releaseHold();
    await r.advance(SECOND);
    expect(r.state().hold).toBeNull();
    expect(release()).toEqual(['being given up', 'free']);
  });

  it('at the seat limit, a seat tapped in place of the whole hold: the hold is released first and the seat makes a new hold, because it would not fit beside the old one', async () => {
    const r = await rig({ mock: { latencyMs: 300, rules: { holdSeconds: 600, maxSeatsPerOrder: 1 } } });
    r.forget();
    r.store.toggleSeat('S1-B-1');
    await r.advance(100);
    // The buyer wants B-5 instead, while B-1 is still being held for them. Neither tap is refused.
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-B-5');
    expect(r.state().message).toBeNull();
    expect(r.state().pending).toEqual({ add: ['S1-B-1', 'S1-B-5'], remove: ['S1-B-1'] });
    await r.advance(3000);
    // Nothing is asked of the service that it would refuse: the hold of B-1, its release, the hold of B-5.
    expect(r.holdCalls().map((call) => [call.method, call.method === 'createHold' ? call.args[0] : undefined])).toEqual([
      ['createHold', { seats: ['S1-B-1'] }],
      ['readHold', undefined],
      ['releaseHold', undefined],
      ['createHold', { seats: ['S1-B-5'] }],
    ]);
    expect(ids(r.state().hold)).toEqual(['S1-B-5']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.errors).toEqual([]);
  });

  it('two seats swapped for two at a limit of two, and both tapped away for one: the release first, then the new hold; and a swap to a seat that is taken', async () => {
    const r = await holding(['S1-B-1', 'S1-B-2'], { mock: { latencyMs: 100, rules: { holdSeconds: 600, maxSeatsPerOrder: 2 } } });
    // A write in flight, so that what follows is folded behind it.
    r.service.failNext('changeHold', { ok: false, code: 'SEATING_BUSY' });
    r.store.toggleSeat('S1-B-2');
    await r.advance(10);
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-C-1');
    r.store.toggleSeat('S1-C-2');
    expect(r.state().message).toBeNull();
    await r.advance(3000);
    expect(r.calls('releaseHold')).toHaveLength(1);
    expect(r.calls('createHold').map((call) => call.args[0])).toEqual([{ seats: ['S1-C-1', 'S1-C-2'] }]);
    expect(ids(r.state().hold)).toEqual(['S1-C-1', 'S1-C-2']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toBeNull();
    vi.useRealTimers();

    // Both seats are tapped away while one of them is being added again, and a third is tapped: one seat wanted, two
    // held, two allowed.
    const both = await rig({ mock: { latencyMs: 50, rules: { holdSeconds: 600, maxSeatsPerOrder: 2 } } });
    both.store.toggleSeat('S1-B-1');
    both.store.toggleSeat('S1-B-2');
    await both.advance(300);
    both.store.toggleSeat('S1-B-2');
    await both.advance(100);
    expect(ids(both.state().hold)).toEqual(['S1-B-1']);
    both.store.toggleSeat('S1-B-2');
    await both.advance(10);
    both.forget();
    both.store.toggleSeat('S1-B-1');
    both.store.toggleSeat('S1-B-2');
    both.store.toggleSeat('S1-C-1');
    expect(both.state().message).toBeNull();
    await both.advance(3000);
    expect(methods(both.holdCalls())).toEqual(['readHold', 'releaseHold', 'createHold']);
    expect(ids(both.state().hold)).toEqual(['S1-C-1']);
    expect(both.state().message).toBeNull();
    expect(both.state().pending).toEqual(NONE);

    vi.useRealTimers();
    const taken = await holding(['S1-B-1'], { mock: { latencyMs: 100 } });
    taken.service.takeAsOther(['S1-B-5']);
    taken.store.toggleSeat('S1-B-2');
    await taken.advance(10);
    taken.store.toggleSeat('S1-B-2');
    await taken.advance(100);
    // The hold is B-1 again. Now: B-5 instead of B-1, folded behind a write.
    taken.store.toggleSeat('S1-B-3');
    await taken.advance(10);
    taken.store.toggleSeat('S1-B-3');
    taken.store.toggleSeat('S1-B-1');
    taken.store.toggleSeat('S1-B-5');
    await taken.advance(3000);
    expect(taken.calls('releaseHold')).toEqual([]);
    expect(ids(taken.state().hold)).toContain('S1-B-1');
    expect(taken.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
  });

  it('when the addition is accepted the removal follows, as before', async () => {
    const r = await holding(['S1-B-1'], { mock: { latencyMs: 100 } });
    r.store.toggleSeat('S1-B-2');
    await r.advance(10);
    r.store.toggleSeat('S1-B-2');
    r.store.toggleSeat('S1-B-1');
    r.store.toggleSeat('S1-B-4');
    await r.advance(3000);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
  });
});

describe('the countdown never shows time that is not there', () => {
  it('it counts from when the request was sent: an answer that took five seconds to come shows what the service has left, not five seconds more', async () => {
    const r = await rig({
      wrap: (inner) => override(inner, {
        createHold: async (request, options) => {
          const answer = await inner.createHold(request, options);
          await new Promise((resolve) => setTimeout(resolve, 5000));
          return answer;
        },
      }),
    });
    r.store.toggleSeat('S1-B-1');
    await r.advance(5000);
    expect(r.state().hold?.now).toBe(T0S);
    expect(r.state().remainingSeconds).toBe(595);
    await r.advance(594 * SECOND);
    expect(r.state().remainingSeconds).toBe(1);

    vi.useRealTimers();
    // Where the request is the slow leg, the count is early by that much, never late.
    const slow = await rig({ mock: { latencyMs: 2000 } });
    slow.store.toggleSeat('S1-B-1');
    await slow.advance(2000);
    expect(slow.state().remainingSeconds).toBe(598);
  });

  it('the other hold\'s countdown counts from when the refused request was sent', async () => {
    const r = await rig({
      mock: { latencyMs: 3000 },
      setup: async (service) => {
        service.lock(ok(await service.adapter('buyer-1').createHold({ seats: ['S1-C-1'] }, fresh())).holdId);
        return {};
      },
    });
    r.store.toggleSeat('S1-B-3');
    await r.advance(3000);
    const shown = r.state().otherHold?.remainingSeconds ?? 0;
    const service = (r.state().otherHold?.expiresAt ?? 0) - Math.floor(Date.now() / 1000);
    expect(shown).toBeLessThanOrEqual(service);
    expect(shown).toBe(service - 3);
  });

  it('a device clock that is set back shows no time that is not there: the count never goes up', async () => {
    const r = await holding(['S1-B-1']);
    await r.advance(300 * SECOND);
    expect(r.state().remainingSeconds).toBe(300);
    vi.setSystemTime(Date.now() - 3600 * SECOND);
    await r.advance(5 * SECOND);
    expect(r.state().remainingSeconds).toBeLessThanOrEqual(300);
    expect(r.state().hold).not.toBeNull();
  });

  it('with the platform\'s steady clock, a device clock that is set back changes nothing: the count goes on and ends on time', async () => {
    // No clock is handed to the store: it reads the device's, and the steady one beside it.
    const r = await holding(['S1-B-1'], { picker: { now: undefined } });
    await r.advance(300 * SECOND);
    expect(r.state().remainingSeconds).toBe(300);
    vi.setSystemTime(Date.now() - 3600 * SECOND);
    await r.advance(100 * SECOND);
    expect(r.state().remainingSeconds).toBe(200);
    await r.advance(199 * SECOND);
    expect(r.state().remainingSeconds).toBe(1);
  });

  it('a device clock that leaps forward does not drop a live hold: at zero the hold is read once, and the answer decides', async () => {
    let ahead = 0;
    const r = await holding(['S1-B-1'], { picker: { now: () => Date.now() + ahead } });
    await r.advance(10 * SECOND);
    // The clock of this device leaps ten minutes. No time has passed for the service.
    ahead = 600 * SECOND;
    await r.advance(1 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['readHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    expect(r.state().remainingSeconds).toBe(589);
    expect(r.state().message).toBeNull();
    // The host was told of the hold once. The read changed nothing a host can show, and it is never told that the hold is gone.
    expect(r.holds).toHaveLength(1);
    expect(r.holds.every((hold) => hold !== null)).toBe(true);
    // Once: the count goes on from the answer.
    await r.advance(10 * SECOND);
    expect(r.calls('readHold')).toHaveLength(1);
    expect(r.state().remainingSeconds).toBe(579);
  });

  it('at zero, a hold the service says has lapsed is dropped; one that cannot be read is dropped too, as before', async () => {
    const r = await holding(['S1-B-1']);
    await r.advance(600 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['readHold']);
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBe(0);
    expect(r.state().message).toEqual({ key: 'countdown.ended' });
    expect(last(r.holds)).toBeNull();

    vi.useRealTimers();
    const reads: unknown[][] = [];
    const blind = await holding(['S1-B-1'], { wrap: wrapped(failing('readHold', 'NETWORK'), noting('readHold', reads)) });
    await blind.advance(600 * SECOND);
    expect(blind.state().remainingSeconds).toBe(0);
    expect(blind.state().hold).not.toBeNull();
    await blind.advance(1600);
    expect(reads).toHaveLength(3);
    expect(blind.state().hold).toBeNull();
    expect(blind.state().message).toEqual({ key: 'countdown.ended' });
    expect(blind.state().busy).toBe(false);
    expect(blind.calls('releaseHold')).toEqual([]);
  });
});

describe('settle(): what a host goes to payment with', () => {
  it('with a hold and nothing on its way, it reads the hold once and resolves with what the service answered', async () => {
    const r = await holding(['S1-B-3']);
    await r.advance(100 * SECOND);
    r.forget();
    const hold = await r.store.settle();
    expect(methods(r.calls())).toEqual(['readHold']);
    expect(ids(hold)).toEqual(['S1-B-3']);
    expect(hold).toBe(r.state().hold);
    expect(hold?.now).toBe(T0S + 100);
    expect(r.state().busy).toBe(false);
  });

  it('it waits for what is in flight and what waits to be sent, and resolves with the hold that has all of it', async () => {
    const r = await holding(['S1-B-3'], { mock: { latencyMs: 100 } });
    r.store.toggleSeat('S1-B-4');
    r.store.toggleSeat('S1-B-5');
    r.store.toggleSeat('S1-B-3');
    let done: Hold | null | undefined;
    void r.store.settle().then((hold) => {
      done = hold;
    });
    await r.advance(250);
    expect(done).toBeUndefined();
    await r.advance(500);
    expect(ids(done ?? null)).toEqual(['S1-B-4', 'S1-B-5']);
    expect(r.state().busy).toBe(false);
    // The last answer of the service was the hold itself: no read was needed beside it.
    expect(last(r.holdCalls())?.method).toBe('changeHold');
  });

  it('it waits out a wait the service asked for, and a release that was asked for', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 5 });
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    let done: Hold | null | undefined;
    void r.store.settle().then((hold) => {
      done = hold;
    });
    await r.advance(4999);
    expect(done).toBeUndefined();
    await r.advance(1);
    expect(ids(done ?? null)).toEqual(['S1-B-3', 'S1-B-4']);

    // The same with no hold yet: a new hold that waits to be sent is not "no hold".
    vi.useRealTimers();
    const first = await rig();
    first.service.failNext('createHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 5 });
    first.store.toggleSeat('S1-B-3');
    await first.settle();
    let made: Hold | null | undefined;
    void first.store.settle().then((hold) => {
      made = hold;
    });
    await first.advance(4999);
    expect(made).toBeUndefined();
    await first.advance(1);
    expect(ids(made ?? null)).toEqual(['S1-B-3']);

    vi.useRealTimers();
    const released = await holding(['S1-B-3'], { mock: { latencyMs: 100 } });
    void released.store.releaseHold();
    let after: Hold | null | undefined;
    void released.store.settle().then((hold) => {
      after = hold;
    });
    await released.advance(50);
    expect(after).toBeUndefined();
    await released.advance(50);
    expect(after).toBeNull();
  });

  it('with no hold it resolves null and sends nothing; a hold that ended somewhere else is null too, and the buyer is told', async () => {
    const r = await rig();
    r.forget();
    expect(await r.store.settle()).toBeNull();
    expect(r.calls()).toEqual([]);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    ok(await r.window.createHold({ seats: ['S1-C-1'] }, fresh()));
    expect(await r.store.settle()).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
    expect(last(r.holds)).toBeNull();
  });

  it('a hold that another window changed is handed over as the service has it', async () => {
    const r = await holding(['S1-B-3']);
    ok(await r.window.changeHold(r.state().hold?.holdId ?? '', { version: 0, add: { seats: ['S1-C-1'] } }, fresh()));
    const hold = await r.store.settle();
    expect(ids(hold)).toEqual(['S1-B-3', 'S1-C-1']);
    expect(hold?.version).toBe(1);
  });

  it('when the hold cannot be confirmed it rejects, so that no host mistakes it for no hold; the message says why', async () => {
    let blind = true;
    // A fault of the service is an answer, and no "no answer": what `settle()` does where none comes is further down.
    const r = await holding(['S1-B-3'], { wrap: failing('readHold', 'INTERNAL_ERROR', () => blind) });
    const settled = r.store.settle().then(
      () => 'resolved',
      (error: unknown) => error,
    );
    await r.advance(1600);
    const failed = await settled;
    expect(failed).toBeInstanceOf(SettleError);
    expect(failed).toBeInstanceOf(Error);
    expect((failed as SettleError).code).toBe('INTERNAL_ERROR');
    expect(r.state().message).toEqual({ key: 'code.INTERNAL_ERROR' });
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    blind = false;
    expect(ids(await r.store.settle())).toEqual(['S1-B-3']);
    expect(r.state().message).toBeNull();
  });

  it('the hand-off: settle, then stop; and after stop() it still answers', async () => {
    const r = await holding(['S1-B-3'], { mock: { latencyMs: 100 } });
    r.store.toggleSeat('S1-B-4');
    const [hold] = await Promise.all([r.store.settle(), r.advance(300)]);
    r.store.stop();
    expect(ids(hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(vi.getTimerCount()).toBe(0);
    const [again] = await Promise.all([r.store.settle(), r.advance(300)]);
    expect(ids(again)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('stop() while settle() waits rejects it: what was in flight was given up, and nobody knows what became of it', async () => {
    const r = await holding(['S1-B-3'], { mock: { latencyMs: 100 } });
    r.store.toggleSeat('S1-B-4');
    const settled = r.store.settle().catch((error: unknown) => error);
    r.store.stop();
    const failed = await settled;
    expect(failed).toBeInstanceOf(SettleError);
    expect((failed as SettleError).code).toBe('STOPPED');
    // A change was on its way, and nobody will read what became of it: something rests on the read that is owed now.
    expect((failed as SettleError).readOwed).toBe(true);
    expect(ids((failed as SettleError).hold)).toEqual(['S1-B-3']);
  });

  it('in view mode it resolves null and sends nothing', async () => {
    const r = await rig({ picker: { mode: 'view' }, ...seated(['S1-B-3']) });
    r.forget();
    expect(await r.store.settle()).toBeNull();
    expect(await r.store.releaseHold()).toBe(false);
    expect(r.calls()).toEqual([]);
  });

  it('releaseHold() resolves with whether the buyer holds nothing now', async () => {
    const r = await rig();
    expect(await r.store.releaseHold()).toBe(true);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(await r.store.releaseHold()).toBe(true);
    for (const code of ['INTERNAL_ERROR', 'BAD_REQUEST', 'SOMETHING_NEW']) {
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      r.service.failNext('releaseHold', { ok: false, code });
      expect(await r.store.releaseHold()).toBe(false);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      expect(await r.store.releaseHold()).toBe(true);
    }
    // A hold the service no longer knows is gone all the same; one whose seats are sold was not released.
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    r.service.failNext('releaseHold', { ok: false, code: 'HOLD_NOT_FOUND' });
    expect(await r.store.releaseHold()).toBe(true);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    r.service.book(r.state().hold?.holdId ?? '');
    expect(await r.store.releaseHold()).toBe(false);
    expect(r.state().hold).toBeNull();
  });
});

describe('settle() while the read of the hold gets no answer', () => {
  /**
   * What a promise has come to by now: its value, or `unanswered`. A test that
   * awaited a `settle()` that is not answered would end only by its time
   * limit, a minute later and with no word of what went wrong.
   */
  const now = <T>(promise: Promise<T>): Promise<T | 'unanswered'> =>
    Promise.race([
      promise,
      Promise.resolve()
        .then(() => undefined)
        .then(() => 'unanswered' as const),
    ]);
  /** The outcome of `settle()` once the clock was moved by that much, and no more: the hold, `null`, the error it was rejected with, or `unanswered`. */
  const outcome = async (r: Rig, ms = 1600): Promise<Hold | null | SettleError | 'unanswered'> => {
    const settled = r.store.settle().catch((error: unknown) => error as SettleError);
    await r.advance(ms);
    return now(settled);
  };
  /** An adapter whose reads of the hold never answer while `on()` is true. */
  const hanging = (on: () => boolean) => (inner: SeatingAdapter): SeatingAdapter =>
    override(inner, { readHold: (holdId) => (on() ? new Promise<AdapterResult<Hold>>(() => undefined) : inner.readHold(holdId)) });
  /** A store whose slow read of the hold comes at 8 s, with an interval of 7 s: between the two, an answer can be too old and no read owed. */
  const SEVEN = { holdPollSeconds: 7 };

  it('straight after a change that was answered, with the read route down: it hands over the hold as the change answered it, and the buyer is shown no error for it', async () => {
    let down = false;
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { wrap: wrapped(failing('readHold', 'NETWORK', () => down), noting('readHold', reads)) });
    down = true;
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    const answered = r.state().hold;
    expect(ids(answered)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(await outcome(r, 0)).toBe(answered);
    // It did ask: the read was made, once. Nothing rests on a read that only confirms, so it is not sent again.
    expect(reads).toHaveLength(1);
    expect(r.state().message).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.errors).toEqual([]);
    expect(r.holds).toHaveLength(2);
    // And again, as often as the host asks.
    expect(await outcome(r)).toBe(answered);
  });

  it.each([
    ['NETWORK', failing('readHold', 'NETWORK'), 1600],
    ['SEATING_BUSY', failing('readHold', 'SEATING_BUSY'), 1600],
    ['an answer that cannot be read, by the adapter\'s word', failing('readHold', 'UNREADABLE'), 0],
    ['an answer that cannot be read, by the store\'s reading', tampering('readHold', (value) => ({ ...value, version: 'one' })), 0],
    ['nothing by the read\'s deadline', hanging(() => true), 10_000],
  ] as const)('each kind of no answer: %s', async (_name, wrap, ms) => {
    const r = await holding(['S1-B-3'], { wrap });
    const answered = r.state().hold;
    expect(await outcome(r, ms)).toBe(answered);
    expect(r.state().message).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.errors).toEqual([]);
  });

  it.each(['INTERNAL_ERROR', 'HOLD_RATE_LIMITED', 'BAD_REQUEST', 'SOMETHING_NEW'])('a read that is refused %s is no "no answer": it is rejected as before, however young the last answer', async (code) => {
    const r = await holding(['S1-B-3'], { wrap: failing('readHold', code) });
    const answered = r.state().hold;
    const failed = await outcome(r);
    expect(failed).toBeInstanceOf(SettleError);
    expect((failed as SettleError).code).toBe(code);
    expect((failed as SettleError).hold).toBe(answered);
    expect((failed as SettleError).readOwed).toBe(false);
    expect(r.state().busy).toBe(true);
    expect(r.state().message).not.toBeNull();
  });

  it('a read that is refused HOLD_ENDED says that the hold has ended: null, whatever the age of the last answer', async () => {
    for (const wait of [0, 100 * SECOND]) {
      const r = await holding(['S1-B-3'], { wrap: failing('readHold', 'HOLD_ENDED') });
      await r.advance(wait);
      expect(await outcome(r)).toBeNull();
      expect(r.state().hold).toBeNull();
      expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
      expect(last(r.holds)).toBeNull();
      vi.useRealTimers();
    }
  });

  it('the last answer exactly the interval old is young enough; one millisecond older is not, and the error says what the store knows', async () => {
    const r = await holding(['S1-B-3'], { picker: SEVEN, wrap: failing('readHold', 'NETWORK') });
    const answered = r.state().hold;
    await r.advance(7000);
    expect(await outcome(r, 0)).toBe(answered);
    expect(r.state().busy).toBe(false);

    vi.useRealTimers();
    const old = await holding(['S1-B-3'], { picker: SEVEN, wrap: failing('readHold', 'NETWORK') });
    const shown = old.state().hold;
    await old.advance(7001);
    const failed = await outcome(old);
    expect(failed).toBeInstanceOf(SettleError);
    const error = failed as SettleError;
    expect(error.code).toBe('NETWORK');
    expect(error.hold).toBe(shown);
    // The age is of the moment the error is made, which is the moment of the call here: the read is one send.
    expect(error.ageMs).toBe(7001);
    expect(error.readOwed).toBe(false);
    expect(old.state().busy).toBe(true);
    expect(old.state().message).toEqual({ key: 'code.NETWORK' });
  });

  it('how young the last answer is, is asked at each call: a second call after the interval is rejected though the first was in time', async () => {
    let code = 'INTERNAL_ERROR';
    const r = await holding(['S1-B-3'], { picker: SEVEN, wrap: (inner) => override(inner, { readHold: () => Promise.resolve({ ok: false, code }) }) });
    await r.advance(1000);
    expect(await outcome(r, 0)).toBeInstanceOf(SettleError);
    await r.advance(6500);
    code = 'NETWORK';
    const failed = await outcome(r, 0);
    expect(failed).toBeInstanceOf(SettleError);
    expect((failed as SettleError).ageMs).toBe(7500);
    expect((failed as SettleError).readOwed).toBe(false);
  });

  it('a call that is rejected for a fault, and one after it that gets no answer while the last answer is young: the second is handed the hold, and what was said goes', async () => {
    let code = 'INTERNAL_ERROR';
    const r = await holding(['S1-B-3'], { wrap: (inner) => override(inner, { readHold: () => Promise.resolve({ ok: false, code }) }) });
    expect(await outcome(r, 0)).toBeInstanceOf(SettleError);
    expect(r.state().message).toEqual({ key: 'code.INTERNAL_ERROR' });
    expect(r.state().busy).toBe(true);
    code = 'NETWORK';
    expect(await outcome(r, 0)).toBe(r.state().hold);
    expect(r.state().message).toBeNull();
    expect(r.state().busy).toBe(false);
  });

  it('a read that was owed before the call, after a change whose answer was lost: rejected with readOwed, however young the last answer', async () => {
    let lose = false;
    const r = await holding(['S1-B-3'], { wrap: wrapped(failing('changeHold', 'NETWORK', () => lose, true), failing('readHold', 'NETWORK', () => lose)) });
    const shown = r.state().hold;
    lose = true;
    r.store.toggleSeat('S1-B-4');
    await r.advance(3400);
    expect(r.state().busy).toBe(true);
    const failed = await outcome(r, 0);
    expect(failed).toBeInstanceOf(SettleError);
    const error = failed as SettleError;
    expect(error.code).toBe('NETWORK');
    expect(error.readOwed).toBe(true);
    // What the store was last answered, which is not what the service has: that is why it is not handed over.
    expect(error.hold).toBe(shown);
    expect(ids(error.hold)).toEqual(['S1-B-3']);
    expect(error.ageMs).toBe(3400);
  });

  it('a change whose answer is lost after settle() was called: rejected with readOwed, whether the tap came before the call or after it', async () => {
    // The tap first, and settle() while the addition is on its way.
    let lose = false;
    const before = await holding(['S1-B-3'], { wrap: wrapped(failing('changeHold', 'NETWORK', () => lose, true), failing('readHold', 'NETWORK', () => lose)) });
    lose = true;
    before.store.toggleSeat('S1-B-4');
    const first = (await outcome(before, 3400)) as SettleError;
    expect(first).toBeInstanceOf(SettleError);
    expect(first.readOwed).toBe(true);
    expect(ids(first.hold)).toEqual(['S1-B-3']);
    // The service holds two seats: that is what the flag is for.
    expect([...ok(await before.direct(before.other.readSectionTaken('S1'))).taken].sort()).toEqual(['S1-B-3', 'S1-B-4']);

    // settle() first, its read under way; then the tap.
    vi.useRealTimers();
    let hang = false;
    let drop = false;
    const after = await holding(['S1-B-3'], { wrap: wrapped(hanging(() => hang), failing('changeHold', 'NETWORK', () => drop, true), failing('readHold', 'NETWORK', () => drop)) });
    hang = true;
    const settled = after.store.settle().catch((error: unknown) => error as SettleError);
    await after.advance(100);
    hang = false;
    drop = true;
    after.store.toggleSeat('S1-B-4');
    await after.advance(3400);
    const second = (await now(settled)) as SettleError;
    expect(second).toBeInstanceOf(SettleError);
    expect(second.readOwed).toBe(true);
    expect(ids(second.hold)).toEqual(['S1-B-3']);
  });

  it('a routine check that got no answer is no read that anything rests on: back in the tab with a young answer, the hold is handed over', async () => {
    const r = await holding(['S1-B-3'], { picker: SEVEN, wrap: failing('readHold', 'NETWORK') });
    const answered = r.state().hold;
    await r.advance(1000);
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    // The check on becoming visible failed: it is owed, and the buyer reads why.
    expect(r.state().busy).toBe(true);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
    expect(await outcome(r, 0)).toBe(answered);
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toBeNull();

    // The same with the last answer too old: rejected, and nothing rests on the read that stood in the way.
    vi.useRealTimers();
    const old = await holding(['S1-B-3'], { picker: SEVEN, wrap: failing('readHold', 'NETWORK') });
    await old.advance(7500);
    old.store.setVisible(false);
    old.store.setVisible(true);
    await old.settle();
    const failed = (await outcome(old, 0)) as SettleError;
    expect(failed).toBeInstanceOf(SettleError);
    expect(failed.readOwed).toBe(false);
    expect(failed.ageMs).toBe(7500);
  });

  it('a check that is under way when settle() is called confirms for it: no second read is made', async () => {
    let hang = true;
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { wrap: wrapped(hanging(() => hang), noting('readHold', reads)) });
    const answered = r.state().hold;
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    expect(reads).toHaveLength(1);
    expect(await outcome(r, 10_000)).toBe(answered);
    expect(reads).toHaveLength(1);
    hang = false;
  });

  it('a check that comes to be owed while settle() waits behind a change confirms for it too', async () => {
    let down = false;
    const r = await holding(['S1-B-3'], { picker: SEVEN, wrap: wrapped(failing('readHold', 'NETWORK', () => down), failing('changeHold', 'SEAT_NOT_AVAILABLE', () => down)) });
    const answered = r.state().hold;
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 3 });
    r.store.toggleSeat('S1-B-4');
    await r.advance(1000);
    down = true;
    const settled = r.store.settle().catch((error: unknown) => error as SettleError);
    // Back in the tab while the change waits: a check of the hold is owed. Then the change is refused for its seat,
    // which says nothing of the hold, and the check gets no answer.
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.advance(2000);
    expect(await now(settled)).toBe(answered);
    expect(r.state().busy).toBe(false);
  });

  it('a later call never changes what an earlier one is answered: asked while the answer was young, it is handed the hold though another call came when it was old', async () => {
    const r = await holding(['S1-B-3'], { picker: SEVEN, wrap: hanging(() => true) });
    const answered = r.state().hold;
    await r.advance(5000);
    const first = r.store.settle().catch((error: unknown) => error as SettleError);
    await r.advance(2500);
    const second = r.store.settle().catch((error: unknown) => error as SettleError);
    await r.advance(7500);
    expect(await now(first)).toBe(answered);
    expect(await now(second)).toBe(answered);
  });

  it('whatever holdPollSeconds is, an answer more than a minute old is too old: exactly a minute is handed over, a millisecond more is not', async () => {
    expect(HAND_OVER_MAX_AGE_SECONDS).toBe(60);
    // The rig's holdPollSeconds is of 100,000 s: the interval is no bound here.
    const r = await holding(['S1-B-3'], { wrap: failing('readHold', 'NETWORK') });
    const answered = r.state().hold;
    await r.advance(60 * SECOND);
    expect(await outcome(r, 0)).toBe(answered);

    vi.useRealTimers();
    const old = await holding(['S1-B-3'], { wrap: failing('readHold', 'NETWORK') });
    await old.advance(60 * SECOND + 1);
    const failed = (await outcome(old, 0)) as SettleError;
    expect(failed).toBeInstanceOf(SettleError);
    expect(failed.ageMs).toBe(60_001);
    expect(failed.readOwed).toBe(false);
  });

  it('what a call was promised does not outlive it: after a call that was refused, a later one made while the read is tried again is judged by the age then', async () => {
    const code = 'INTERNAL_ERROR';
    let hang = false;
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], {
      picker: SLOW_READ,
      mock: { rules: { holdSeconds: 1800, maxSeatsPerOrder: 8 } },
      wrap: wrapped((inner) => override(inner, { readHold: () => (hang ? new Promise<AdapterResult<Hold>>(() => undefined) : Promise.resolve({ ok: false, code })) }), noting('readHold', reads)),
    });
    const answered = r.state().hold;
    await r.advance(1000);
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    // In time, and refused for a fault: right. The read stays owed, and is tried again at the polls.
    const refused = (await outcome(r, 0)) as SettleError;
    expect(refused).toBeInstanceOf(SettleError);
    expect(refused.code).toBe('INTERNAL_ERROR');
    await r.advance(300 * SECOND);
    // Five minutes on the route no longer answers. A call made while one of those tries is under way.
    hang = true;
    const before = reads.length;
    for (let second = 0; second < 40 && reads.length === before; second += 1) await r.advance(SECOND);
    expect(reads.length).toBe(before + 1);
    const late = (await outcome(r, 10_000)) as SettleError;
    expect(late).toBeInstanceOf(SettleError);
    expect(late.hold).toBe(answered);
    expect(late.ageMs).toBeGreaterThan(300 * SECOND);
    expect(late.readOwed).toBe(false);
  });

  it('and with nobody waiting, a read that was once taken for a confirmation is a read like any other that is owed: a try that gets no answer says so, and busy stays', async () => {
    let code = 'INTERNAL_ERROR';
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, wrap: (inner) => override(inner, { readHold: () => Promise.resolve({ ok: false, code }) }) });
    await r.advance(1000);
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    expect(await outcome(r, 0)).toBeInstanceOf(SettleError);
    code = 'NETWORK';
    await r.advance(20 * SECOND);
    expect(r.state().busy).toBe(true);
    expect(r.state().message).toEqual({ key: 'code.NETWORK' });
  });

  it('a hold that the last answer showed as ended is never handed over', async () => {
    let down = false;
    const r = await holding(['S1-B-3'], { wrap: failing('readHold', 'NETWORK', () => down) });
    const held = r.state().hold;
    ok(await r.direct(r.window.releaseHold(held?.holdId ?? '', fresh())));
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    expect(r.state().hold).toBeNull();
    down = true;
    r.forget();
    expect(await outcome(r)).toBeNull();
    expect(r.holdCalls()).toEqual([]);
  });

  it('two calls at once are answered alike; and a tap made while it waits is in the hold it hands over', async () => {
    const r = await holding(['S1-B-3'], { wrap: failing('readHold', 'SEATING_BUSY') });
    const first = r.store.settle();
    const second = r.store.settle();
    await r.advance(1600);
    expect(await now(first)).toBe(r.state().hold);
    expect(await now(second)).toBe(r.state().hold);
    const waiting = r.store.settle();
    r.store.toggleSeat('S1-B-4');
    await r.advance(1600);
    const handed = await now(waiting);
    expect(handed).not.toBe('unanswered');
    expect(ids(handed === 'unanswered' ? null : handed)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it('when something else comes to rest on the read while it is under way, it is no longer only a confirmation: it is rejected', async () => {
    const r = await holding(['S1-B-3'], { wrap: hanging(() => true) });
    const settled = r.store.settle().catch((error: unknown) => error as SettleError);
    await r.advance(100);
    // The hold goes into payment somewhere else, and the buyer taps: the change is refused, and the store owes a
    // read of the hold for what the lock did to it. That read has the three sends of a read that something rests on.
    r.service.lock(r.state().hold?.holdId ?? '');
    r.store.toggleSeat('S1-B-4');
    await r.advance(31_600);
    const failed = await now(settled);
    expect(failed).toBeInstanceOf(SettleError);
    expect((failed as SettleError).code).toBe('NETWORK');
    expect((failed as SettleError).hold?.state).toBe('locked');
    expect((failed as SettleError).readOwed).toBe(true);
    expect(r.state().busy).toBe(true);
  });

  it('stop() while it waits: the error carries what the store knows', async () => {
    const r = await holding(['S1-B-3'], { wrap: hanging(() => true) });
    const shown = r.state().hold;
    await r.advance(500);
    const settled = r.store.settle().catch((error: unknown) => error as SettleError);
    r.store.stop();
    const error = (await now(settled)) as SettleError;
    expect(error.code).toBe('STOPPED');
    expect(error.hold).toBe(shown);
    expect(error.ageMs).toBe(500);
    expect(error.readOwed).toBe(false);
    const none = new SettleError('NETWORK');
    expect([none.hold, none.ageMs, none.readOwed]).toEqual([null, null, false]);
  });
});

describe('answers that do not hold together', () => {
  it('a change or a read answered with another hold\'s id cannot be read', async () => {
    let on = false;
    const r = await holding(['S1-B-3'], { wrap: wrapped(tampering('changeHold', (value) => ({ ...value, holdId: 'another' }), () => on), tampering('readHold', (value) => ({ ...value, holdId: 'another' }), () => on)) });
    const hold = r.state().hold;
    on = true;
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().hold).toBe(hold);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().busy).toBe(true);
    on = false;
    await r.advance(2000);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  const times: [string, (value: Record<string, unknown>) => unknown][] = [
    ['an expiresAt in milliseconds', (value) => ({ ...value, expiresAt: (value.expiresAt as number) * 1000 })],
    ['a now of 0', (value) => ({ ...value, now: 0 })],
    ['an expiresAt before its now', (value) => ({ ...value, expiresAt: (value.now as number) - 5 })],
  ];
  it.each(times)('a live hold with %s cannot be read: no hold is shown from it and no countdown', async (_name, change) => {
    const r = await rig({ wrap: tampering('createHold', change) });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.holds).toEqual([]);
  });

  it('a hold that has ended may have its expiresAt at or before its now: it is read as ended', async () => {
    const r = await rig(seated(['S1-B-3'], (service, hold) => service.adapter('buyer-1').releaseHold(hold.holdId, fresh())));
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    expect(r.holds).toEqual([null]);
  });
});

describe('more of what is owed, and of what is said', () => {
  it('a write that stop() gave up is read about at the next start(), before anything is sent', async () => {
    const r = await holding(['S1-B-3'], { mock: { latencyMs: 100 } });
    r.store.toggleSeat('S1-B-4');
    await r.advance(10);
    r.store.stop();
    expect(r.state().busy).toBe(true);
    await r.advance(1000);
    r.forget();
    r.store.start();
    await r.advance(300);
    expect(r.state().status).toBe('ready');
    expect(r.calls('readHold')).toHaveLength(1);
    expect(r.state().busy).toBe(false);
    // The mock stops a call that is given up before it arrives: the seat was not added, and the store shows that.
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('a session that cannot be renewed is not asked for at every poll: the read waits for the buyer or the host', async () => {
    const refreshes: unknown[][] = [];
    let dead = true;
    const r = await rig({ ...seated(['S1-B-3']), wrap: wrapped(failing('readHold', 'SESSION_INVALID', () => dead), noting('refreshSession', refreshes)) });
    await r.advance(20 * SECOND);
    expect(refreshes).toHaveLength(1);
    expect(r.errors).toEqual(['SESSION_INVALID']);
    expect(r.state().busy).toBe(true);
    expect(r.state().message).toEqual({ key: 'code.SESSION_INVALID' });
    // The buyer acts: one more try.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(refreshes).toHaveLength(2);
    dead = false;
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
  });

  it('settle() does not wait for the chart: a hold that was to be resumed is read for it while the store is still loading', async () => {
    const r = await rig({ ...seated(['S1-B-3']), start: false });
    for (let count = 0; count < 20; count += 1) r.service.failNext('readMap', { ok: false, code: 'NETWORK' });
    r.store.start();
    await r.advance(1000);
    expect(r.state().status).toBe('loading');
    expect(r.calls('readHold')).toEqual([]);
    expect(ids(await r.store.settle())).toEqual(['S1-B-3']);
    expect(r.state().status).toBe('loading');
  });

  it('where there is no map to show, a hold that was to be resumed is read all the same: it is the buyer\'s, and can be given up', async () => {
    const r = await rig({ ...seated(['S1-B-3']), start: false });
    r.service.failNext('readMap', { ok: false, code: 'NOT_FOUND' });
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('unavailable');
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().busy).toBe(false);
    expect(await r.store.releaseHold()).toBe(true);
  });

  it('why seats cannot be chosen is said before the hint about a single seat', async () => {
    const r = await holding(['S1-B-2']);
    expect(r.state().message).toEqual({ key: 'hint.stranded' });
    r.service.setState('closed');
    await r.advance(6000);
    expect(r.state().stranded).toEqual(['S1-B-1']);
    expect(r.state().message).toEqual({ key: 'state.closed' });
  });

  it('readCurrentHold answered with a hold that has ended is no live hold', async () => {
    const r = await rig({
      current: true,
      setup: async (service) => { ok(await service.adapter('buyer-1').createHold({ seats: ['S1-B-3'] }, fresh())); return {}; },
      wrap: tampering('readCurrentHold', (value) => ({ ...value, state: 'released', seats: [] })),
    });
    await r.settle();
    expect(r.calls('readCurrentHold')).toHaveLength(1);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.holds).toEqual([]);
  });

  it('HOLD_IN_PAYMENT whose two times do not hold together offers no countdown', async () => {
    for (const fields of [{ expiresAt: T0S - 5, now: T0S }, { expiresAt: T0S, now: T0S }, { expiresAt: (T0S + 600) * 1000, now: T0S }, { expiresAt: T0S + 600, now: 0 }]) {
      const r = await rig();
      r.service.failNext('createHold', { ok: false, code: 'HOLD_IN_PAYMENT', holdId: 'theirs', ...fields });
      r.store.toggleSeat('S1-B-3');
      await r.settle();
      expect(r.state().otherHold).toBeNull();
      expect(r.state().message).toEqual({ key: 'code.HOLD_IN_PAYMENT' });
      vi.useRealTimers();
    }
  });
});

describe('smaller things', () => {
  it('on becoming visible the map is read at once: a sale that closed while nobody looked is closed at once', async () => {
    const r = await rig();
    r.store.setVisible(false);
    r.service.setState('closed');
    await r.advance(3600 * SECOND);
    expect(r.state().selectable).toBe(true);
    r.store.setVisible(true);
    await r.settle();
    expect(r.state().selectable).toBe(false);
    expect(r.state().message).toEqual({ key: 'state.closed' });
  });

  it('on a split chart, a seat that was marked as taken is unmarked by its section\'s document though the section itself is not loaded when that document comes', async () => {
    let stale = true;
    const gate: { wait?: Promise<void> } = {};
    const r = await rig({
      mock: { split: true },
      wrap: wrapped(
        tampering('readSectionTaken', (value) => ({ ...value, taken: [] }), () => stale),
        (inner) => override(inner, { readChartSection: async (map, id) => { await gate.wait; return inner.readChartSection?.(map, id) ?? { ok: false, code: 'NOT_FOUND' }; } }),
      ),
    });
    r.store.openSection('S1');
    await r.settle();
    const theirs = ok(await r.other.createHold({ seats: ['S1-B-5'] }, fresh()));
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(true);
    ok(await r.other.releaseHold(theirs.holdId, fresh()));
    r.store.closeSection('S1');
    await r.advance(3000);
    stale = false;
    // Opened again: the taken seats come first, and the section's seats after.
    const opened = deferred<void>();
    gate.wait = opened.promise;
    r.store.openSection('S1');
    await r.settle();
    opened.resolve();
    await r.settle();
    expect(r.state().sections.S1?.id).toBe('S1');
    expect(r.state().taken.S1?.has('S1-B-5')).toBe(false);
    r.store.toggleSeat('S1-B-5');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-5']);
  });

  it('a limit that a refusal gave does not outlive the run: after stop() and start() it is the map\'s again', async () => {
    const r = await holding(['S1-B-1', 'S1-B-2'], { mock: { buyerLimit: 2 } });
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.state().maxSeats).toBe(2);
    r.store.stop();
    r.store.start();
    await r.settle();
    expect(r.state().maxSeats).toBe(8);
  });

  it('a second stop() gives up a release that was begun after the first', async () => {
    // The release takes five seconds to reach the service: one timer of this test's own.
    const slow = (inner: Parameters<typeof override>[0]) => override(inner, {
      releaseHold: async (holdId, options) => {
        await new Promise((resolve) => setTimeout(resolve, 5000));
        return inner.releaseHold(holdId, options);
      },
    });
    const r = await holding(['S1-B-3'], { wrap: slow });
    r.store.stop();
    expect(vi.getTimerCount()).toBe(0);
    let released: boolean | undefined;
    void r.store.releaseHold().then((value) => {
      released = value;
    });
    await r.advance(100);
    // This test's timer, and the deadline the store gave the write.
    expect(vi.getTimerCount()).toBe(2);
    r.store.stop();
    expect(vi.getTimerCount()).toBe(1);
    await r.advance(0);
    expect(released).toBe(false);
    // Whether the release was carried out, nobody read: the hold is unconfirmed, and the store says so.
    expect(r.state().busy).toBe(true);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('a wait the service asks for is never longer than the hold has left', async () => {
    const r = await holding(['S1-B-3']);
    await r.advance(590 * SECOND);
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 3000 });
    r.forget();
    r.store.toggleSeat('S1-B-4');
    await r.advance(9 * SECOND);
    expect(methods(r.holdCalls())).toEqual(['changeHold']);
    expect(r.state().busy).toBe(true);
    await r.advance(2 * SECOND);
    // Not an hour later: when the hold's time was up, the service was asked, and the seat that waited made a new hold.
    expect(r.state().busy).toBe(false);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
  });

  it('a renewed session has the three sends of any call: a refusal for the session is no send that got no answer', async () => {
    const r = await rig();
    r.service.failNext('createHold', { ok: false, code: 'SESSION_INVALID' });
    r.service.failNext('createHold', { ok: false, code: 'NETWORK' });
    r.service.failNext('createHold', { ok: false, code: 'NETWORK' });
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.advance(1600);
    expect(methods(r.holdCalls())).toEqual(['createHold', 'refreshSession', 'createHold', 'createHold', 'createHold']);
    expect(new Set(r.calls('createHold').map((call) => (call.args[1] as { idempotencyKey: string }).idempotencyKey)).size).toBe(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('a request for the best seats that waits to be sent counts toward the limit of a tap', async () => {
    const r = await rig({ mock: { latencyMs: 100 }, picker: { maxSeats: 3 } });
    r.forget();
    r.store.toggleSeat('S1-B-1');
    r.store.requestBestAvailable('B', 2);
    r.store.toggleSeat('S1-B-2');
    expect(r.state().message).toEqual({ key: 'limit.max', vars: { max: 3 } });
    await r.advance(500);
    expect(r.state().hold?.seats).toHaveLength(3);
    expect(ids(r.state().hold)).not.toContain('S1-B-2');
  });

  it('the host is told of a hold once: a refusal that leaves the hold as it is does not tell it again', async () => {
    const r = await holding(['S1-B-3']);
    r.service.lock(r.state().hold?.holdId ?? '');
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.state().hold?.state).toBe('locked');
    const told = r.holds.length;
    // A release of a hold that is in payment is refused; the hold is locked already, and is the object it was.
    r.service.failNext('releaseHold', { ok: false, code: 'HOLD_LOCKED' });
    r.service.failNext('readHold', { ok: false, code: 'INTERNAL_ERROR' });
    expect(await r.store.releaseHold()).toBe(false);
    expect(r.holds).toHaveLength(told);
    for (let index = 1; index < r.holds.length; index += 1) expect(r.holds[index]).not.toBe(r.holds[index - 1]);
  });

  it('while the documents are tried again at the start, a chart that could not be had is asked for by a map that is read again', async () => {
    const r = await rig({ start: false });
    r.service.failNext('readChart', { ok: false, code: 'SEATING_BUSY' });
    r.store.start();
    await r.advance(400);
    expect(r.state().status).toBe('ready');
    expect(methods(r.calls())).toEqual(['readMap', 'readChart', 'readAvailability', 'readMap', 'readChart']);
  });
});

describe('a check of the hold never stands between the buyer and a change of the hold that is shown', () => {
  /** An adapter whose reads of the hold answer what the service had when they were asked, and only once `hang` is resolved. */
  const slowly = (hang: Promise<void>, reads: unknown[][]) => (inner: SeatingAdapter): SeatingAdapter =>
    override(inner, {
      readHold: async (holdId) => {
        reads.push([holdId]);
        const answer = inner.readHold(holdId);
        await hang;
        return answer;
      },
    });

  it.each(['NETWORK', 'INTERNAL_ERROR', 'UNREADABLE', 'HOLD_RATE_LIMITED', 'SEATING_BUSY'])(
    'while the read of the hold is answered %s a seat can still be added and removed: the answer of the change is the word of the service, and what was owed is settled by it',
    async (code) => {
      const reads: unknown[][] = [];
      const r = await holding(['S1-B-1'], { picker: SLOW_READ, wrap: wrapped(failing('readHold', code), noting('readHold', reads)) });
      await r.advance(31 * SECOND);
      expect(reads.length).toBeGreaterThan(0);
      expect(r.state().busy).toBe(true);
      expect(r.state().message).not.toBeNull();
      // The hand-off stays strict: while nobody has answered about the hold, it is not handed over.
      const refused = r.store.settle().catch((error: unknown) => error);
      await r.settle();
      expect(await refused).toBeInstanceOf(SettleError);
      r.forget();
      r.store.toggleSeat('S1-B-2');
      await r.settle();
      expect(methods(r.holdCalls())).toEqual(['changeHold']);
      expect(ids(r.state().hold)).toEqual(['S1-B-1', 'S1-B-2']);
      expect(r.state().busy).toBe(false);
      expect(r.state().message).toBeNull();
      r.store.toggleSeat('S1-B-2');
      await r.settle();
      expect(methods(r.holdCalls())).toEqual(['changeHold', 'changeHold']);
      expect(ids(r.state().hold)).toEqual(['S1-B-1']);
    },
  );

  it('a tap takes the place of a check that is in flight: the change is sent at once, and the answer of the read, which was sent before it, is dropped', async () => {
    const hang = deferred<void>();
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, wrap: slowly(hang.promise, reads) });
    await r.advance(30 * SECOND);
    expect(reads).toHaveLength(1);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.calls('changeHold')).toHaveLength(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().busy).toBe(false);
    // The read was sent before the change: what it answers is older than what the change answered.
    hang.resolve();
    await r.settle();
    expect(r.state().hold?.version).toBe(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(reads).toHaveLength(1);
    expect(r.state().busy).toBe(false);
  });

  it('the read on becoming visible gives way to a tap too, and a change that is refused leaves the read owed', async () => {
    const hang = deferred<void>();
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { wrap: slowly(hang.promise, reads) });
    r.store.setVisible(false);
    r.store.setVisible(true);
    await r.settle();
    expect(reads).toHaveLength(1);
    r.other.createHold({ seats: ['S1-B-4'] }, fresh()).then(ok, () => undefined);
    await r.settle();
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.calls('changeHold')).toHaveLength(1);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
    // The change said nothing of the hold: the check is made again.
    expect(reads).toHaveLength(2);
    expect(r.state().busy).toBe(true);
    hang.resolve();
    await r.settle();
    expect(r.state().busy).toBe(false);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('giving the hold up does not wait for a check that is in flight', async () => {
    const hang = deferred<void>();
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, wrap: slowly(hang.promise, reads) });
    await r.advance(30 * SECOND);
    expect(reads).toHaveLength(1);
    const released = r.store.releaseHold();
    await r.settle();
    expect(await released).toBe(true);
    expect(r.calls('releaseHold')).toHaveLength(1);
    hang.resolve();
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
  });

  /** An adapter whose look for the live hold answers what the service had when it was asked, and only once `hang` is resolved. */
  const looking = (hang: Promise<void>) => (inner: SeatingAdapter): SeatingAdapter =>
    override(inner, {
      readCurrentHold: async () => {
        const answer = inner.readCurrentHold?.() ?? Promise.resolve<AdapterResult<Hold | null>>({ ok: true, value: null });
        await hang;
        return answer;
      },
    });
  const elsewhere = async (service: MockService) => {
    ok(await service.adapter('buyer-1').createHold({ seats: ['S1-C-1'] }, fresh()));
    return {};
  };

  it('the look for the live hold at the start has a short deadline of its own: after it the tap that waited is sent, and the late answer of the look is dropped', async () => {
    const hang = deferred<void>();
    const r = await rig({ current: true, wrap: looking(hang.promise), setup: elsewhere });
    expect(r.state().status).toBe('ready');
    r.store.toggleSeat('S1-B-3');
    await r.advance(CURRENT_HOLD_DEADLINE_MS - 1);
    expect(r.calls('createHold')).toEqual([]);
    expect(r.state().busy).toBe(true);
    await r.advance(1);
    expect(r.calls('createHold')).toHaveLength(1);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.state().message).toBeNull();
    hang.resolve();
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(r.holds).toHaveLength(1);

    vi.useRealTimers();
    const short = await rig({ current: true, wrap: looking(deferred<void>().promise), picker: { currentHoldDeadlineMs: 500 } });
    short.store.toggleSeat('S1-B-3');
    await short.advance(499);
    expect(short.calls('createHold')).toEqual([]);
    await short.advance(1);
    expect(short.calls('createHold')).toHaveLength(1);
  });

  it('a late answer of that look is taken when nothing was done meanwhile', async () => {
    const hang = deferred<void>();
    const r = await rig({ current: true, wrap: looking(hang.promise), setup: elsewhere });
    await r.advance(CURRENT_HOLD_DEADLINE_MS);
    expect(r.state().busy).toBe(false);
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toBeNull();
    await r.advance(5 * SECOND);
    hang.resolve();
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.holds).toHaveLength(1);
    // Counted from when the look was sent, not from when its answer came.
    expect(r.state().remainingSeconds).toBe(592);
  });

  it('a late answer of that look is dropped when a hold was made and given up meanwhile: it is older than both', async () => {
    const hang = deferred<void>();
    const r = await rig({ current: true, wrap: looking(hang.promise), setup: elsewhere });
    await r.advance(CURRENT_HOLD_DEADLINE_MS);
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
    expect(await r.direct(r.store.releaseHold())).toBe(true);
    expect(r.state().hold).toBeNull();
    hang.resolve();
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(last(r.holds)).toBeNull();
  });

  it('where the store shows no hold, a tap waits for the read that is owed: when the read finds the hold to resume ended, the tap makes a new hold', async () => {
    const r = await rig({ ...seated(['S1-B-3'], (service, hold) => service.adapter('buyer-1').releaseHold(hold.holdId, fresh())), mock: { latencyMs: 100 }, start: false });
    r.store.start();
    await r.advance(200);
    expect(r.state().status).toBe('ready');
    r.store.toggleSeat('S1-B-4');
    expect(r.state().pending).toEqual({ add: ['S1-B-4'], remove: [] });
    expect(r.calls('createHold')).toEqual([]);
    await r.advance(300);
    expect(methods(r.holdCalls())).toEqual(['readHold', 'createHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-4']);
  });

  it('HOLD_RATE_LIMITED on the read after HOLD_CHANGED: the change is not made, the buyer is told, and nothing waits behind that read', async () => {
    const r = await holding(['S1-B-3']);
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_CHANGED', version: 5 });
    r.service.failNext('readHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 30 });
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.HOLD_RATE_LIMITED', vars: { seconds: 30 } });
    expect(r.state().busy).toBe(true);
    // The buyer taps again: sent at once, as a change of the hold that is shown.
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readHold', 'changeHold']);
    expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
    expect(r.state().busy).toBe(false);
  });
});

describe('a read of the hold that cannot be had is asked for again less and less often', () => {
  const LONG = { rules: { holdSeconds: 1800, maxSeatsPerOrder: 8 } };

  it('a busy service is asked once a try, after 2 s, 4 s, 8 s and 16 s and then at the slow read\'s own turn: 7 reads in the two minutes after the first, 23 in ten', async () => {
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, mock: LONG, wrap: wrapped(failing('readHold', 'SEATING_BUSY'), noting('readHold', reads)) });
    await r.advance(30 * SECOND);
    expect(reads).toHaveLength(1);
    reads.length = 0;
    let passed = 0;
    for (const [after, count] of [[1, 0], [2, 1], [5, 1], [6, 2], [13, 2], [14, 3], [29, 3], [30, 4], [59, 4], [60, 5], [90, 6], [119, 6], [120, 7]] as const) {
      await r.advance((after - passed) * SECOND);
      passed = after;
      expect([after, reads.length]).toEqual([after, count]);
    }
    expect(r.state().busy).toBe(true);
    expect(r.state().message).toEqual({ key: 'code.SEATING_BUSY' });
    await r.advance(480 * SECOND);
    expect(reads).toHaveLength(23);
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it.each(['INTERNAL_ERROR', 'UNREADABLE', 'NETWORK'])('answered %s it is the same: one send a try', async (code) => {
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, mock: LONG, wrap: wrapped(failing('readHold', code), noting('readHold', reads)) });
    await r.advance(30 * SECOND);
    reads.length = 0;
    await r.advance(120 * SECOND);
    expect(reads).toHaveLength(7);
  });

  it('where the refusal says how long to wait, the read is not asked for sooner', async () => {
    for (const [refusal, first, second] of [
      [{ ok: false, code: 'SEATING_BUSY', retryAfterSec: 45 }, 46, 46],
      [{ ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 7 }, 8, 8],
    ] as const) {
      const reads: unknown[][] = [];
      const r = await holding(['S1-B-3'], { picker: SLOW_READ, mock: LONG, wrap: wrapped(refusing('readHold', refusal, 1000), noting('readHold', reads)) });
      await r.advance(30 * SECOND);
      expect(reads).toHaveLength(1);
      await r.advance((first - 2) * SECOND);
      expect(reads).toHaveLength(1);
      await r.advance(2 * SECOND);
      expect(reads).toHaveLength(2);
      await r.advance((second - 2) * SECOND);
      expect(reads).toHaveLength(2);
      await r.advance(2 * SECOND);
      expect(reads).toHaveLength(3);
      // Nothing waits behind the wait of a read: a change of the hold is sent.
      r.store.toggleSeat('S1-B-4');
      await r.settle();
      expect(ids(r.state().hold)).toEqual(['S1-B-3', 'S1-B-4']);
      vi.useRealTimers();
    }
  });

  it.each([['a text', '5'], ['a number below zero', -1], ['no number', Number.NaN], ['a number without end', Number.POSITIVE_INFINITY], ['null', null], ['an object', {}]])(
    'beside SEATING_BUSY a wait that is %s is as if it were not there: the call is sent again as any call that met a busy service',
    async (_name, wait) => {
      const r = await rig({ wrap: refusing('createHold', { ok: false, code: 'SEATING_BUSY', retryAfterSec: wait }) });
      r.store.toggleSeat('S1-B-3');
      await r.advance(399);
      expect(r.calls('createHold')).toEqual([]);
      await r.advance(1);
      expect(r.calls('createHold')).toHaveLength(1);
      expect(ids(r.state().hold)).toEqual(['S1-B-3']);
      expect(r.state().message).toBeNull();
    },
  );

  it.each([['a text', 'soon'], ['no number', Number.NaN], ['a number without end', Number.POSITIVE_INFINITY]])('and a read that is owed is asked for again as if the refusal had said nothing of a wait: %s', async (_name, wait) => {
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, wrap: wrapped(refusing('readHold', { ok: false, code: 'SEATING_BUSY', retryAfterSec: wait }, 1000), noting('readHold', reads)) });
    await r.advance(30 * SECOND);
    expect(reads).toHaveLength(1);
    expect(r.state().message).toEqual({ key: 'code.SEATING_BUSY' });
    await r.advance(2 * SECOND);
    expect(reads).toHaveLength(2);
  });

  it('a tap does not ask for a parked read again before the wait its refusal asked for is over: six refused taps make no read', async () => {
    const reads: unknown[][] = [];
    const changes: unknown[][] = [];
    const r = await holding(['S1-B-3'], {
      picker: SLOW_READ,
      wrap: wrapped(refusing('readHold', { ok: false, code: 'SEATING_BUSY', retryAfterSec: 45 }, 1000), failing('changeHold', 'SEAT_NOT_AVAILABLE'), noting('readHold', reads), noting('changeHold', changes)),
    });
    await r.advance(30 * SECOND);
    expect(reads).toHaveLength(1);
    for (let tap = 0; tap < 6; tap += 1) {
      r.store.toggleSeat(`S1-C-${tap + 1}`);
      await r.advance(5 * SECOND);
    }
    expect(changes).toHaveLength(6);
    expect(reads).toHaveLength(1);
    // When the wait is over the read is asked for again, by the poll.
    await r.advance(16 * SECOND);
    expect(reads).toHaveLength(2);
  });

  it('once that wait is over, a tap asks for the read again without waiting for the turn the back-off gave it', async () => {
    const reads: unknown[][] = [];
    const r = await holding(['S1-B-3'], {
      picker: SLOW_READ,
      mock: LONG,
      wrap: wrapped(refusing('readHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 7 }, 1000), failing('changeHold', 'SEAT_NOT_AVAILABLE'), noting('readHold', reads)),
    });
    // The reads go at 30 s, 38 s, 46 s, 54 s and 70 s; the next turn is 30 s after that.
    await r.advance(70 * SECOND);
    expect(reads).toHaveLength(5);
    await r.advance(4 * SECOND);
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(reads).toHaveLength(5);
    await r.advance(4 * SECOND);
    r.store.toggleSeat('S1-C-2');
    await r.settle();
    expect(reads).toHaveLength(6);
  });

  it('where the store shows no hold and the read may not be asked for again, a tap is answered with what was said of the read, and is not kept waiting', async () => {
    const reads: unknown[][] = [];
    const r = await rig({ ...seated(['S1-B-3']), wrap: wrapped(refusing('readHold', { ok: false, code: 'HOLD_RATE_LIMITED', retryAfterSec: 60 }, 1000), noting('readHold', reads)) });
    await r.advance(10 * SECOND);
    expect(reads).toHaveLength(1);
    r.forget();
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(reads).toHaveLength(1);
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.HOLD_RATE_LIMITED', vars: { seconds: 60 } });
    // It is the tap that waits. What the host asks is asked at once.
    void r.store.settle().catch(() => undefined);
    await r.settle();
    expect(reads).toHaveLength(2);
  });
});

describe('the host is told of a read route that is down once for the outage', () => {
  it('however many reads fail in that time, also when answered taps come between them; and again when it has come back and gone down again', async () => {
    let down = true;
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, mock: { rules: { holdSeconds: 1800, maxSeatsPerOrder: 8 } }, wrap: failing('readHold', 'UNREADABLE', () => down) });
    await r.advance(30 * SECOND);
    expect(r.errors).toEqual(['UNREADABLE']);
    for (const seat of ['S1-B-4', 'S1-B-5', 'S1-B-6']) {
      // An answered tap settles what was owed; half a minute later the slow read fails anew.
      r.store.toggleSeat(seat);
      await r.settle();
      expect(r.state().busy).toBe(false);
      await r.advance(30 * SECOND);
      expect(r.state().busy).toBe(true);
    }
    expect(r.errors).toEqual(['UNREADABLE']);
    down = false;
    await r.advance(60 * SECOND);
    expect(r.state().busy).toBe(false);
    down = true;
    await r.advance(30 * SECOND);
    expect(r.errors).toEqual(['UNREADABLE', 'UNREADABLE']);
  });

  it.each(['HOLD_NOT_FOUND', 'HOLD_ENDED'])('a read that is answered %s is an answer too: a failure after it is told anew', async (gone) => {
    let code = 'UNREADABLE';
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, wrap: (inner) => override(inner, { readHold: () => Promise.resolve({ ok: false, code }) }) });
    await r.advance(30 * SECOND);
    expect(r.errors).toEqual(['UNREADABLE']);
    code = gone;
    await r.advance(2 * SECOND);
    expect(r.state().hold).toBeNull();
    code = 'UNREADABLE';
    r.store.toggleSeat('S1-C-1');
    await r.advance(30 * SECOND);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.errors).toEqual(['UNREADABLE', 'UNREADABLE']);
  });

  it('another code in the same outage is told too, once', async () => {
    let code = 'UNREADABLE';
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, wrap: (inner) => override(inner, { readHold: () => Promise.resolve({ ok: false, code }) }) });
    await r.advance(30 * SECOND);
    code = 'BAD_REQUEST';
    await r.advance(30 * SECOND);
    code = 'UNREADABLE';
    await r.advance(60 * SECOND);
    expect(r.errors).toEqual(['UNREADABLE', 'BAD_REQUEST']);
  });
});

describe('two windows of one buyer, and a hold that ended in one of them', () => {
  /** This window holds S1-B-3; then another window of the buyer makes a hold of S1-C-1, which ends this window's. */
  const elsewhere = async (options: Parameters<typeof rig>[0] = {}): Promise<{ r: Rig; theirs: Hold }> => {
    const r = await holding(['S1-B-3'], { current: true, ...options });
    const theirs = ok(await r.direct(r.window.createHold({ seats: ['S1-C-1'] }, fresh())));
    r.forget();
    return { r, theirs };
  };

  it('after HOLD_ENDED on an addition the live hold is looked for before a new one is made: the tap goes into the hold of the other window, which is not ended', async () => {
    const { r, theirs } = await elsewhere();
    r.store.toggleSeat('S1-B-4');
    expect(r.state().pending).toEqual({ add: ['S1-B-4'], remove: [] });
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readCurrentHold', 'changeHold']);
    expect(r.state().hold?.holdId).toBe(theirs.holdId);
    expect(ids(r.state().hold)).toEqual(['S1-B-4', 'S1-C-1']);
    expect(r.state().busy).toBe(false);
    expect(r.state().pending).toEqual(NONE);
    // The seat this window held is gone, and the buyer is told that their seats were changed in another window and
    // that the tap went into them: not that their hold ended, beside a hold that has their tap in it.
    expect(r.state().message).toEqual({ key: 'hold.joined' });
    expect(ok(await r.direct(r.window.readHold(theirs.holdId))).state).toBe('active');
  });

  it('where the look finds no live hold, or cannot be had, the tap makes a new hold as it does without the look', async () => {
    const none = await elsewhere();
    ok(await none.r.direct(none.r.window.releaseHold(none.theirs.holdId, fresh())));
    none.r.forget();
    none.r.store.toggleSeat('S1-B-4');
    await none.r.settle();
    expect(methods(none.r.holdCalls())).toEqual(['changeHold', 'readCurrentHold', 'createHold']);
    expect(ids(none.r.state().hold)).toEqual(['S1-B-4']);

    vi.useRealTimers();
    let blind = false;
    const looks: unknown[][] = [];
    const failed = await elsewhere({ wrap: wrapped(failing('readCurrentHold', 'NETWORK', () => blind), noting('readCurrentHold', looks)) });
    blind = true;
    looks.length = 0;
    failed.r.store.toggleSeat('S1-B-4');
    await failed.r.settle();
    // One look, worth a try and no more; then the new hold.
    expect(looks).toHaveLength(1);
    expect(methods(failed.r.holdCalls())).toEqual(['changeHold', 'createHold']);
    expect(ids(failed.r.state().hold)).toEqual(['S1-B-4']);
  });

  it('the look is made once for a tap: an addition that is refused HOLD_ENDED again is not sent a third time, and no new hold is made', async () => {
    // Refused four times and then carried out: a store that went on looking and adding would be seen to.
    let left = 0;
    const changes: unknown[][] = [];
    const { r } = await elsewhere({ wrap: wrapped(failing('changeHold', 'HOLD_ENDED', () => (left -= 1) >= 0), noting('changeHold', changes)) });
    left = 4;
    r.store.toggleSeat('S1-B-4');
    await r.advance(5 * SECOND);
    expect(changes).toHaveLength(2);
    expect(r.calls('readCurrentHold')).toHaveLength(1);
    expect(r.calls('createHold')).toEqual([]);
    expect(r.state().hold).toBeNull();
    expect(r.state().busy).toBe(false);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.HOLD_ENDED' });
  });

  it('a look that is refused in a way that ends every call makes no new hold after it', async () => {
    let refused = false;
    const { r } = await elsewhere({ wrap: failing('readCurrentHold', 'ORIGIN_REFUSED', () => refused) });
    refused = true;
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(r.calls('createHold')).toEqual([]);
    expect(r.state().status).toBe('unavailable');
    expect(r.state().pending).toEqual(NONE);
    expect(r.errors).toEqual(['ORIGIN_REFUSED']);
  });

  it('a live hold that is found in payment is shown as it is, and the tap is not put into it', async () => {
    const { r, theirs } = await elsewhere();
    r.service.lock(theirs.holdId);
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readCurrentHold']);
    expect(r.state().hold?.state).toBe('locked');
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.state().pending).toEqual(NONE);
    expect(r.state().message).toEqual({ key: 'code.HOLD_LOCKED' });
  });

  it('a seat that the hold of the other window has already is not asked for twice', async () => {
    const { r, theirs } = await elsewhere();
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(methods(r.holdCalls())).toEqual(['changeHold', 'readCurrentHold']);
    expect(r.state().hold?.holdId).toBe(theirs.holdId);
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.state().busy).toBe(false);
    expect(r.state().message).toEqual({ key: 'hold.joined' });
  });

  it('an addition that is refused when it goes into the hold of the other window says why, and not that it was added', async () => {
    const { r } = await elsewhere();
    r.service.failNext('changeHold', { ok: false, code: 'HOLD_ENDED' });
    r.service.failNext('changeHold', { ok: false, code: 'SEAT_NOT_AVAILABLE', seats: ['S1-B-4'] });
    r.store.toggleSeat('S1-B-4');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
  });

  it('releaseHold() that found nothing to give up is something asked of the hold: a late answer of the look at the start does not bring another window\'s hold after it said true', async () => {
    const hang = deferred<void>();
    const looking = (inner: SeatingAdapter): SeatingAdapter =>
      override(inner, {
        readCurrentHold: async () => {
          const answer = inner.readCurrentHold?.() ?? Promise.resolve<AdapterResult<Hold | null>>({ ok: true, value: null });
          await hang.promise;
          return answer;
        },
      });
    const r = await rig({ current: true, wrap: looking, setup: async (service) => { ok(await service.adapter('buyer-1').createHold({ seats: ['S1-C-1'] }, fresh())); return {}; } });
    await r.advance(CURRENT_HOLD_DEADLINE_MS);
    expect(r.state().busy).toBe(false);
    r.forget();
    expect(await r.store.releaseHold()).toBe(true);
    expect(r.holdCalls()).toEqual([]);
    hang.resolve();
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.holds).toEqual([]);
  });
});

describe('a hold to resume that cannot be read, for good', () => {
  it('the host is told once that it will not pass; when no hold of that id can still be live the id is forgotten, the host is told null, and the buyer can choose', async () => {
    const reads: unknown[][] = [];
    const r = await rig({ ...seated(['S1-B-3']), wrap: wrapped(failing('readHold', 'UNREADABLE'), noting('readHold', reads)) });
    await r.advance(10 * SECOND);
    expect(r.errors).toEqual(['UNREADABLE']);
    expect(r.state().busy).toBe(true);
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(r.calls('createHold')).toEqual([]);
    await r.advance(588 * SECOND);
    expect(r.state().busy).toBe(true);
    expect(r.holds).toEqual([]);
    await r.advance(2 * SECOND);
    expect(r.state().busy).toBe(false);
    expect(r.holds).toEqual([null]);
    // What was said stays until the buyer acts.
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.errors).toEqual(['UNREADABLE']);
    // 2 s, 4 s, 8 s, 16 s, and then every half minute; and the one the tap asked for.
    expect(reads.length).toBeLessThanOrEqual(26);
    const asked = reads.length;
    await r.advance(60 * SECOND);
    expect(reads).toHaveLength(asked);
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(ids(r.state().hold)).toEqual(['S1-C-1']);
    expect(r.state().message).toBeNull();
  });

  it('answered with what may pass, the host is not told; the bound is the same', async () => {
    const r = await rig({ ...seated(['S1-B-3']), wrap: failing('readHold', 'INTERNAL_ERROR') });
    await r.advance(598 * SECOND);
    expect(r.errors).toEqual([]);
    expect(r.state().busy).toBe(true);
    await r.advance(2 * SECOND);
    expect(r.state().busy).toBe(false);
    expect(r.holds).toEqual([null]);
    expect(r.errors).toEqual([]);
    // What was said of the read stays, though the buyer did nothing meanwhile that was answered with it.
    expect(r.state().message).toEqual({ key: 'code.INTERNAL_ERROR' });
  });

  it('a session that cannot be renewed is told once, however often the read is tried', async () => {
    const r = await rig({ ...seated(['S1-B-3']), wrap: failing('readHold', 'SESSION_INVALID') });
    await r.advance(10 * SECOND);
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    r.store.toggleSeat('S1-C-1');
    await r.settle();
    expect(r.errors).toEqual(['SESSION_INVALID']);
  });
});

describe('smaller things of the hold that is read', () => {
  it('settle() hands over a hold that is in payment as it is: its state says so', async () => {
    const r = await holding(['S1-B-3']);
    r.service.lock(r.state().hold?.holdId ?? '');
    const hold = await r.direct(r.store.settle());
    expect(hold?.state).toBe('locked');
    expect(ids(hold)).toEqual(['S1-B-3']);
  });

  it('settle() before start() reads the hold that was to be resumed', async () => {
    const r = await rig({ ...seated(['S1-B-3']), start: false });
    expect(ids(await r.direct(r.store.settle()))).toEqual(['S1-B-3']);
    expect(methods(r.holdCalls())).toEqual(['readHold']);
    r.store.start();
    await r.settle();
    expect(r.state().status).toBe('ready');
    expect(ids(r.state().hold)).toEqual(['S1-B-3']);
  });

  it('null for the live hold after a new hold nobody answered: no seat is in doubt any more, and a tap on one that is taken is not sent', async () => {
    let lost = true;
    const r = await rig({ current: true, wrap: failing('createHold', 'NETWORK', () => lost) });
    await r.settle();
    r.store.openSection('S1');
    r.store.toggleSeat('S1-B-3');
    await r.advance(4 * SECOND);
    expect(last(methods(r.holdCalls()))).toBe('readCurrentHold');
    expect(r.state().busy).toBe(false);
    lost = false;
    ok(await r.direct(r.other.createHold({ seats: ['S1-B-3'] }, fresh())));
    await r.advance(4 * SECOND);
    expect(r.state().taken.S1?.has('S1-B-3')).toBe(true);
    r.forget();
    r.store.toggleSeat('S1-B-3');
    await r.settle();
    expect(r.holdCalls()).toEqual([]);
    expect(r.state().message).toEqual({ key: 'code.SEAT_NOT_AVAILABLE' });
  });

  it('a live hold whose time is up to the second is a hold whose time is up: one more read decides, and no more', async () => {
    const reads: unknown[][] = [];
    const r = await rig({ ...seated(['S1-B-3']), wrap: wrapped(tampering('readHold', (value) => ({ ...value, expiresAt: value.now })), noting('readHold', reads)) });
    await r.advance(5 * SECOND);
    expect(reads).toHaveLength(2);
    expect(r.state().hold).toBeNull();
    expect(r.state().remainingSeconds).toBe(0);
    expect(r.state().message).toEqual({ key: 'countdown.ended' });
    expect(last(r.holds)).toBeNull();
    expect(r.state().busy).toBe(false);
  });

  it('a live hold with no seat and no place cannot be read: a hold is never empty', async () => {
    const r = await rig({ ...seated(['S1-B-3']), wrap: tampering('readHold', (value) => ({ ...value, seats: [] })) });
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    expect(r.state().busy).toBe(true);
    expect(r.holds).toEqual([]);
  });

  it('a live hold whose only places are none, a quantity of 0, cannot be read either: it holds nothing', async () => {
    const none = { areaId: 'GA1', area: 'Standing floor', category: 'standing', quantity: 0 };
    const r = await rig({ ...seated(['S1-B-3']), wrap: tampering('readHold', (value) => ({ ...value, seats: [], places: [none, { ...none }] })) });
    await r.settle();
    expect(r.state().hold).toBeNull();
    expect(r.state().message).toEqual({ key: 'code.unknown' });
    // One place of a quantity from 1 is something held, beside one of 0.
    const some = await rig({ ...seated(['S1-B-3']), wrap: tampering('readHold', (value) => ({ ...value, seats: [], places: [none, { ...none, quantity: 1 }] })) });
    await some.settle();
    expect(some.state().hold?.places).toEqual([none, { ...none, quantity: 1 }]);
  });

  it('holdPollSeconds has a floor: below it the hold is read every HOLD_POLL_SECONDS_MIN seconds, and never more often than the polls', async () => {
    expect(HOLD_POLL_SECONDS_MIN).toBe(5);
    for (const given of [0.001, 0.5, 1, 4.9]) {
      const r = await holding(['S1-B-3'], { picker: { holdPollSeconds: given } });
      // At a poll every 2 s, the first poll at or after 5 s is the third.
      await r.advance(4 * SECOND);
      expect(r.calls('readHold')).toHaveLength(0);
      await r.advance(2 * SECOND);
      expect(r.calls('readHold')).toHaveLength(1);
      await r.advance(114 * SECOND);
      expect(r.calls('readHold')).toHaveLength(20);
      vi.useRealTimers();
    }
    const slow = await holding(['S1-B-3'], { picker: { holdPollSeconds: 5 }, mock: { pollSeconds: 30 } });
    await slow.advance(29 * SECOND);
    expect(slow.calls('readHold')).toHaveLength(0);
    await slow.advance(1 * SECOND);
    expect(slow.calls('readHold')).toHaveLength(1);
  });

  it('the host is told of a hold when something it can show has changed, and not for a read that only moved the service\'s clock', async () => {
    const r = await holding(['S1-B-3'], { picker: SLOW_READ });
    expect(r.holds).toHaveLength(1);
    const first = r.state().hold;
    await r.advance(65 * SECOND);
    expect(r.calls('readHold')).toHaveLength(2);
    expect(r.holds).toHaveLength(1);
    // The state has the hold as it was last answered, with the service's clock of that answer.
    expect(r.state().hold).not.toBe(first);
    expect(r.state().hold?.now).toBe((first?.now ?? 0) + 60);
    // Another window adds a seat: that is something to show.
    ok(await r.direct(r.window.changeHold(first?.holdId ?? '', { version: 0, add: { seats: ['S1-C-1'] } }, fresh())));
    await r.advance(30 * SECOND);
    expect(r.holds).toHaveLength(2);
    expect(ids(last(r.holds) ?? null)).toEqual(['S1-B-3', 'S1-C-1']);
    // A lock moves the state and the expiry.
    r.service.lock(first?.holdId ?? '');
    await r.advance(30 * SECOND);
    expect(r.holds).toHaveLength(3);
    expect(last(r.holds)?.state).toBe('locked');
  });

  const shown: [string, (value: Record<string, unknown>) => Record<string, unknown>][] = [
    ['state', (value) => ({ ...value, state: 'locked' })],
    ['version', (value) => ({ ...value, version: (value.version as number) + 1 })],
    ['expiresAt', (value) => ({ ...value, expiresAt: (value.expiresAt as number) + 60 })],
    ['seats', (value) => ({ ...value, seats: [...(value.seats as Record<string, unknown>[]), { ...(value.seats as Record<string, unknown>[])[0], seatId: 'S1-C-9', seat: '9' }] })],
    ['places', (value) => ({ ...value, places: [{ areaId: 'GA1', area: 'Standing', category: 'A', quantity: 2 }] })],
  ];
  it.each(shown)('the host is told when only the %s of the hold differs', async (_name, change) => {
    let on = false;
    const r = await holding(['S1-B-3'], { picker: SLOW_READ, wrap: tampering('readHold', change, () => on) });
    await r.advance(30 * SECOND);
    expect(r.holds).toHaveLength(1);
    on = true;
    await r.advance(30 * SECOND);
    expect(r.holds).toHaveLength(2);
    await r.advance(30 * SECOND);
    expect(r.holds).toHaveLength(2);
  });
});

describe('whatever happens on the way, the hold handed over is the hold the service has', () => {
  /** A small generator of numbers that is the same on every run. */
  const numbers = (seed: number) => () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
  const SEATS = ['S1-A-3', 'S1-A-4', 'S1-A-5', 'S1-B-1', 'S1-B-2', 'S1-B-3', 'S1-C-7', 'S1-C-8', 'S2-D-1', 'S2-D-2', 'S2-E-9', 'S2-E-10'];
  const CODES = [
    'SEAT_NOT_AVAILABLE', 'NOT_ON_SALE', 'HOLD_LIMIT_REACHED', 'HOLD_LOCKED', 'HOLD_ENDED', 'HOLD_CHANGED', 'HOLD_RATE_LIMITED', 'SESSION_INVALID', 'HOLD_NOT_FOUND',
    'SEATING_BUSY', 'BAD_REQUEST', 'NOT_FOUND', 'INTERNAL_ERROR', 'NETWORK', 'UNREADABLE', 'SOMETHING_NEW',
  ];
  const METHODS = ['createHold', 'changeHold', 'releaseHold', 'readHold', 'readAvailability', 'readSectionTaken', 'readMap'] as const;

  it.each([false, true])('twenty-four runs of taps, releases, refusals, lost answers, another window, hiding and stopping (readCurrentHold: %s)', async (current) => {
    const rejections: unknown[] = [];
    const caught = (reason: unknown): void => {
      rejections.push(reason);
    };
    process.on('unhandledRejection', caught);
    try {
      for (let seed = 1; seed <= 24; seed += 1) {
        const next = numbers(seed * 7919 + (current ? 1 : 0));
        const pick = <T>(list: readonly T[]): T => list[Math.floor(next() * list.length)] as T;
        // Answers of changes and releases are lost while `lose` is true: carried out, and answered as no answer.
        let lose = false;
        let queued = 0;
        const r = await rig({
          current,
          picker: { holdPollSeconds: undefined },
          mock: { latencyMs: pick([0, 0, 30]), rules: { holdSeconds: 600, maxSeatsPerOrder: pick([2, 8]) } },
          wrap: wrapped(failing('changeHold', 'NETWORK', () => lose, true), failing('releaseHold', 'NETWORK', () => lose, true)),
        });
        r.store.openSection('S1');
        for (let step = 0; step < 60; step += 1) {
          const roll = next();
          if (roll < 0.4) r.store.toggleSeat(pick(SEATS));
          else if (roll < 0.47) void r.store.releaseHold();
          else if (roll < 0.52) r.store.requestBestAvailable(pick(['A', 'B']), 1 + Math.floor(next() * 2));
          else if (roll < 0.62) {
            queued += 1;
            r.service.failNext(pick(METHODS), { ok: false, code: pick(CODES), retryAfterSec: 1, max: 2 });
          }
          else if (roll < 0.66) lose = !lose;
          else if (roll < 0.7) r.store.setVisible(next() < 0.5);
          else if (roll < 0.73) {
            r.store.stop();
            r.store.start();
          } else if (roll < 0.79) {
            // Another window of the buyer changes the hold this one has.
            const mine = r.state().hold;
            const theirs = mine === null ? undefined : await r.direct(r.window.readHold(mine.holdId));
            if (theirs?.ok === true && theirs.value.state === 'active') {
              const seat = pick(SEATS);
              const has = theirs.value.seats.some((entry) => entry.seatId === seat);
              if (!has) await r.direct(r.window.changeHold(theirs.value.holdId, { version: theirs.value.version, add: { seats: [seat] } }, fresh()));
              else if (theirs.value.seats.length > 1) await r.direct(r.window.changeHold(theirs.value.holdId, { version: theirs.value.version, remove: { seats: [seat] } }, fresh()));
            }
          } else if (roll < 0.82) void r.store.settle().catch(() => undefined);
          await r.advance(Math.floor(next() * 900));
          // Never a seat in the hold that the service did not answer: the hold is an answer, whole.
          const shown = r.state().hold;
          if (shown !== null) expect(Object.isFrozen(shown) || shown.state === 'locked', `seed ${seed} step ${step}`).toBe(true);
        }
        // The trouble ends. Whatever failure is still queued is used up, by calls that change nothing, and the store
        // is given time.
        lose = false;
        for (let count = 0; count < queued; count += 1) {
          await r.direct(r.other.createHold({ seats: [] }, fresh()));
          await r.direct(r.other.changeHold('none', { version: 0, remove: { seats: ['S1-A-3'] } }, fresh()));
          await r.direct(r.other.releaseHold('none', fresh()));
          await r.direct(r.other.readHold('none'));
          await r.direct(r.other.readAvailability());
          await r.direct(r.other.readSectionTaken('S1'));
          await r.direct(r.other.readMap());
        }
        r.store.setVisible(true);
        r.store.start();
        for (let rounds = 0; rounds < 12; rounds += 1) {
          await r.advance(5000);
          await Promise.all([r.store.settle().catch(() => undefined), r.advance(4000)]);
        }
        const [settled] = await Promise.all([r.store.settle(), r.advance(4000)]);
        expect(r.state().busy, `seed ${seed}`).toBe(false);
        expect(settled, `seed ${seed}`).toBe(r.state().hold);
        // What the service holds for this buyer is what was handed over: no seat more, and none less.
        const taken = [...ok(await r.direct(r.other.readSectionTaken('S1'))).taken, ...ok(await r.direct(r.other.readSectionTaken('S2'))).taken].sort();
        expect(ids(settled), `seed ${seed}`).toEqual(taken);
        if (settled !== null) expect(ok(await r.direct(r.window.readHold(settled.holdId))).version, `seed ${seed}`).toBe(settled.version);
        r.store.stop();
        // The service's own timers, for answers that were on their way, run out; the store has none.
        await r.advance(100);
        expect(vi.getTimerCount(), `seed ${seed}`).toBe(0);
        vi.useRealTimers();
      }
    } finally {
      process.off('unhandledRejection', caught);
    }
    expect(rejections).toEqual([]);
  });
});
