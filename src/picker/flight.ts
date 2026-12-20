// The one hold call in flight. Which call is next (`plan`), sending it and
// sending it again (`pump`, `fly`, `send`), and those who wait for a release
// to be answered. A change of a hold that is shown goes before a read that
// is owed; a new hold waits for one. What an answer means is `answers.ts`;
// what waits to be sent is `hold-queue.ts`.
//
// No request leaves that the service is known to refuse for the companion
// rule. Before any request leaves, what it would leave the buyer holding,
// were it answered yes, keeps the companion rule, under the rule of the
// event as the picker last read it. A waiting change that cannot keep it is
// reordered behind the addition it depends on, or dropped when that addition
// is refused. The check stands at the one place every request passes: `fly`
// asks `fits` before each send, of a request the queue planned and of one an
// answer made of it (a change made again at a version that was read, an
// addition sent again as a new hold). The order is the queue's, which `plan`
// tells which removals can only follow an addition. `docs/picker.md`,
// "Accessible seats", says it in words.
//
// The same place holds an addition to the most seats and places a hold may
// have, as the store knows it: one that would take the hold over it, seats
// and places counted together, is not sent. A buyer meets the limit at the
// tap, which counts what will still be held while the addition is sent
// (`acts.ts`); this is for what a tap cannot know, a hold that grew in
// another window or a removal that was refused.

import { companionsNewlyAlone, wheelchairSpacesBeside } from './accessible';
import type { AdapterResult, CallOptions } from './adapter';
import type { Core } from './core';
import { codeMessage, type Flight, type Op } from './shared';

/** Makes the functions of this module on the core they share, and hands back those that another module calls: `store.ts` adds them to the core. Nothing runs here. */
export function flightPart(core: Core): Pick<Core, 'pump' | 'resolveAll' | 'staying' | 'tellWaiters'> {
  const { adapter, deviceNow, lookDeadline, makeKey, otherWaiters, pollMs, queue, readDeadline, refs, releaseWaiters, settlers, steadyNow, within, writeDeadline } = core;

  /** The companion seats a change of the hold's seats would newly leave without a wheelchair space, where such seats are kept. */
  const newlyAlone = (before: ReadonlySet<string>, after: ReadonlySet<string>): string[] =>
    core.state.accessibleSeats === 'reserved' ? companionsNewlyAlone(before, after, (id) => refs.get(id)) : [];

  /** Of seats that are to be removed from a hold of these seats, the wheelchair spaces that cannot go as that hold is: a companion seat that stays would be left alone. */
  function staying(removals: readonly string[], held: ReadonlySet<string>): string[] {
    const after = new Set(held);
    for (const seat of removals) after.delete(seat);
    const spaces = new Set<string>();
    for (const companion of newlyAlone(held, after)) {
      const ref = refs.get(companion);
      for (const space of ref === undefined ? [] : wheelchairSpacesBeside(ref)) spaces.add(space);
    }
    return removals.filter((seat) => spaces.has(seat));
  }

  /**
   * Holds a request to the companion rule before it is sent, and answers
   * whether anything of it is left to send. Seats that would leave a
   * companion seat without a wheelchair space are taken out of it: a
   * companion seat out of an addition or a new hold, a wheelchair space out
   * of a removal. They are undone as a tap that was refused is, with no
   * round trip. What the buyer is told is the message of the refusal that
   * brought this about, where one is shown. Where none is: for a seat that
   * is not added, the rule; for a seat that is not removed, that the hold
   * was changed somewhere else, which is how a removal the buyer could tap
   * comes not to keep the rule.
   *
   * An addition that would take the hold over the most seats and places it
   * may have, the two counted together, is not sent at all, with the
   * limit's own text where no refusal is shown.
   */
  function fits(flying: Flight): boolean {
    const op = flying.op;
    const adds = op.kind === 'create' || op.kind === 'add';
    if (adds) {
      // A new hold is made only where the store has none, and then `core.held` is empty.
      const more = op.ask.seats?.length ?? op.ask.places?.quantity ?? op.ask.bestAvailable?.quantity ?? 0;
      let places = 0;
      for (const quantity of core.heldPlaces.values()) places += quantity;
      if (core.held.size + places + more > core.state.maxSeats) {
        if (core.notice === null) core.notice = { key: 'limit.max', vars: { max: core.state.maxSeats } };
        return false;
      }
    }
    let left: string[];
    let out: string[];
    if (adds && op.ask.seats !== undefined) {
      const alone = new Set(newlyAlone(core.held, new Set([...core.held, ...op.ask.seats])));
      out = [...alone];
      left = op.ask.seats.filter((seat) => !alone.has(seat));
      if (out.length > 0 && left.length > 0) flying.op = { kind: op.kind, ask: { seats: left } };
    } else if (op.kind === 'remove') {
      out = staying(op.seats, core.held);
      left = op.seats.filter((seat) => !out.includes(seat));
      if (out.length > 0 && left.length > 0) flying.op = { kind: 'remove', seats: left };
    } else {
      return true;
    }
    if (out.length === 0) return true;
    queue.unfly(out);
    // What is left is another request than the one that was planned: it has a key of its own.
    flying.key = '';
    if (core.notice === null) core.notice = adds ? { key: 'companion.needsWheelchair' } : codeMessage('HOLD_CHANGED');
    core.publish();
    return left.length > 0;
  }

  /**
   * Those who wait for a release are answered once the store has finished with it: when the call is no longer in
   * flight and the state says so. Until then they are kept here.
   */
  const answeredWaiters: (() => void)[] = [];
  function resolveAll(waiters: (() => void)[]): void;
  function resolveAll(waiters: ((released: boolean) => void)[], released: boolean): void;
  function resolveAll(waiters: ((released: boolean) => void)[], released = false): void {
    for (const resolve of waiters.splice(0)) answeredWaiters.push(() => resolve(released));
  }
  const tellWaiters = (): void => {
    for (const resolve of answeredWaiters.splice(0)) resolve();
  };

  /** The next change the queue has for the hold as the store has it, or a new hold where it has none. The queue is told which removals can only follow an addition. */
  const change = (): Op | null => queue.next(core.state.hold === null ? null : { seats: core.held, places: core.heldPlaces }, staying, core.state.maxSeats);

  /** The next hold call, when none is in flight and the store is not waiting. */
  function plan(): Op | null {
    core.outlived();
    if (core.otherAsked) {
      if (core.state.otherHold !== null) return { kind: 'release-other', holdId: core.state.otherHold.holdId };
      core.otherAsked = false;
      resolveAll(otherWaiters);
    }
    if (core.releaseAsked) {
      // The hold the store has, or the one it only knows by the id it was to read.
      const holdId = core.state.hold?.holdId ?? core.sync?.holdId ?? null;
      if (holdId !== null) return { kind: 'release-all', holdId };
      if (core.sync === undefined || core.sync.parked !== false) {
        // Nothing to release, as far as anybody knows; or a live hold that cannot be looked for, and then nobody can tell.
        core.releaseAsked = false;
        resolveAll(releaseWaiters, core.sync === undefined);
      }
      // Else the buyer's live hold is being looked for, and the release waits for that read.
    }
    if (core.sync !== undefined) {
      // A read that is owed holds back a new hold, which would take the place of a hold the buyer may have. It holds
      // back no change of the hold the store shows: a change carries the version it was shown at, and the service
      // answers it with the hold, or refuses it with HOLD_CHANGED or HOLD_ENDED, which say what a read would.
      if (core.state.hold !== null && core.state.hold.state !== 'locked') {
        const next = change();
        if (next !== null) return next;
      }
      if (core.sync.parked !== false) return null;
      // A read owed from the start waits for the chart, unless somebody waits for it: `settle()`, or a release asked
      // of a store that was stopped before its chart came, which no chart will follow.
      if (core.sync.gated && core.started && core.state.status === 'loading' && settlers.length === 0) return null;
      return { kind: 'read', holdId: core.sync.holdId, quiet: core.sync.quiet, soft: core.sync.soft, atZero: core.sync.atZero, wished: core.sync.wished, single: core.sync.check || core.sync.soft || core.sync.confirm !== undefined || core.sync.fails > 0 };
    }
    if (core.state.hold?.state === 'locked') return null;
    return change();
  }

  function pump(): void {
    // The read stays owed. Its answer, should it come, is dropped: it was sent before what is sent now, so it is no
    // newer than what that is answered with.
    if (core.flight?.owed !== undefined && core.givesWay()) core.flight = undefined;
    if (core.flight === undefined && core.waitTimer === undefined) {
      const op = plan();
      if (op !== null) {
        const made: Flight = { op, key: '', sends: 0, refreshed: false, reread: false, unsure: false, seatsBefore: core.held.size, sentAt: deviceNow(), steadyAt: undefined };
        if (op.kind === 'read') made.owed = core.sync;
        if (op.kind === 'release' && core.state.hold !== null) {
          // A removal of the last this window knows of the hold. The hold is read first: where another window added
          // to it, these are removed at the version read, and nothing is released.
          made.op = { kind: 'read', holdId: core.state.hold.holdId, quiet: false, soft: false, atZero: false, wished: false, single: false };
          made.after = op.of.seats !== undefined ? { kind: 'remove', seats: op.of.seats } : { kind: 'remove-places', areaId: op.of.places.areaId, quantity: op.of.places.quantity };
        }
        core.flight = made;
        void fly(made, core.run);
      }
    }
    core.publish();
    if (core.flight === undefined) {
      tellWaiters();
      core.settleUp();
    }
  }

  /**
   * A flight whose run has ended takes nothing of its answer: that belongs to the run, not to the one after it. Where it
   * is still the flight, it was begun after `stop()` (a release, or a read for `settle()` or for a release, asked of a
   * stopped store), and `start()` came before its answer. It is let go, and what it was for is planned again in the new
   * run: the release is still asked, the read still owed. Were it kept, nothing would ever be sent again.
   */
  function outrun(flying: Flight): void {
    if (core.flight !== flying) return;
    core.flight = undefined;
    pump();
  }

  async function fly(flying: Flight, mine: number): Promise<void> {
    for (let again = false; ; again = true) {
      // Nothing of a request that would break the companion rule is sent: where none of it is left, it is undone below.
      if (!fits(flying)) break;
      // Once a code has ended the run, the store sends nothing again by itself: what it would send again (a resend, a
      // call repeated after a renewed session or after a read) is answered with that code, as the service would
      // answer it, and is not sent.
      const ended = core.ended;
      const result = again && ended !== undefined ? { ok: false, code: ended } : await send(flying);
      if (mine !== core.run || core.flight !== flying) return outrun(flying);
      const next = await core.answered(flying, result, mine);
      if (mine !== core.run || core.flight !== flying) return outrun(flying);
      if (next === 'done') break;
    }
    // Whatever the answer was, nothing stays in flight: a request that was neither carried out nor undone would be
    // sent again by the next look at the queue, and again after that.
    queue.settle('undone', core.held);
    core.flight = undefined;
    // And a read that was answered is no longer owed as it was: its answer took it, parked it or let it go. Were one
    // left as it was, it would be sent again at once, and the hold read as fast as the service answers. It waits
    // for a poll.
    if (flying.owed !== undefined && core.sync === flying.owed && core.sync.parked === false) {
      core.sync.parked = 'poll';
      core.sync.ticks = 0;
      core.sync.waitMs = pollMs();
    }
    pump();
  }

  /** Sends the call of a flight once. A write is handed its key and a signal, and is given up at its deadline. */
  function send(flying: Flight): Promise<unknown> {
    flying.sends += 1;
    core.holdSends += 1;
    // The countdown of whatever this is answered with runs from here.
    flying.sentAt = deviceNow();
    flying.steadyAt = steadyNow();
    const op = flying.op;
    const hold = core.state.hold;
    const write = (call: (options: CallOptions) => Promise<AdapterResult<unknown>>): Promise<unknown> => {
      const controller = typeof AbortController === 'function' ? new AbortController() : undefined;
      flying.controller = controller;
      if (flying.key === '') flying.key = makeKey();
      const callOptions: CallOptions = controller === undefined ? { idempotencyKey: flying.key } : { idempotencyKey: flying.key, signal: controller.signal };
      return within(writeDeadline, () => call(callOptions), () => controller?.abort());
    };
    switch (op.kind) {
      case 'read': {
        const holdId = op.holdId;
        const current = adapter.readCurrentHold;
        if (holdId !== null) return within(readDeadline, () => adapter.readHold(holdId));
        if (current === undefined) return Promise.resolve({ ok: true, value: null });
        if (!op.soft) return within(readDeadline, () => current.call(adapter));
        // A look that is only worth a try: a tap may wait behind it, so its deadline is a short one of its own. Its
        // answer may come later all the same, and is taken then where nothing was asked of the hold meanwhile.
        const sent = core.holdSends;
        const mine = core.run;
        return within(lookDeadline, () => {
          const answer = Promise.resolve(current.call(adapter));
          answer.then(
            (late) => core.lateLook(late, flying, sent, mine),
            () => undefined,
          );
          return answer;
        });
      }
      case 'create':
        return write((callOptions) => adapter.createHold(op.ask, callOptions));
      case 'release-other':
      case 'release-all':
        return write((callOptions) => adapter.releaseHold(op.holdId, callOptions));
      default:
    }
    // The rest are of the buyer's hold. A change is planned only for a hold there is, and nothing drops the hold
    // while a call is in flight; were there none all the same, the call is what a change of an ended hold is.
    if (hold === null) return Promise.resolve({ ok: false, code: 'HOLD_ENDED' });
    switch (op.kind) {
      case 'add':
        return write((callOptions) => adapter.changeHold(hold.holdId, { version: hold.version, add: op.ask }, callOptions));
      case 'remove':
        return write((callOptions) => adapter.changeHold(hold.holdId, { version: hold.version, remove: { seats: op.seats } }, callOptions));
      case 'remove-places':
        return write((callOptions) => adapter.changeHold(hold.holdId, { version: hold.version, remove: { places: { areaId: op.areaId, quantity: op.quantity } } }, callOptions));
      default:
        return write((callOptions) => adapter.releaseHold(hold.holdId, callOptions));
    }
  }

  return { pump, resolveAll, staying, tellWaiters };
}
