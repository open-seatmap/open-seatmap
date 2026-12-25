// What the answer of a hold call does. An answer that was accepted
// (`accepted`), a change made once more at the version that was read
// (`repeat`), and a refusal, code by code, as the table of codes says
// (`refused`). This module sends nothing itself: it says whether the call in
// flight is done or is to be sent again, and `flight.ts` does the sending.

import type { Hold } from './adapter';
import { MAX_WAIT_SECONDS, RATE_WAITS, RESEND_DELAYS_MS, type PickerMessage } from './api';
import { actionFor } from './codes';
import type { Core } from './core';
import { clockBase, remainingAt } from './countdown';
import { MAX_HOLD_SECONDS, NETWORK, UNREADABLE, holdsSeats, readHoldDocument, readRefusal, readReleased, type Refusal } from './documents';
import type { QueueOp } from './hold-queue';
import { POLL_SECONDS, pollSecondsOf } from './polling';
import { NO_SEATS, codeMessage, valueOf, type Flight } from './shared';

/** Makes the functions of this module on the core they share, and hands back those that another module calls: `store.ts` adds them to the core. Nothing runs here. */
export function answersPart(core: Core): Pick<Core, 'answered'> {
  const { adapter, cancel, deviceNow, later, otherWaiters, pause, queue, releaseWaiters, report, steadyNow, troubles, unsure, writeDeadline } = core;

  /**
   * The flight came to nothing: what it asked is undone. `all` drops what
   * waits behind it too; `additions` drops the additions that wait and
   * leaves the removals; `this` leaves what waits to be sent. Those who wait
   * for a release are told that nothing was released.
   */
  function undo(flying: Flight, scope: 'this' | 'additions' | 'all'): void {
    const kind = flying.op.kind;
    if (kind === 'release-all') {
      core.releaseAsked = false;
      core.resolveAll(releaseWaiters, false);
    } else if (kind === 'release-other') {
      core.otherAsked = false;
      core.resolveAll(otherWaiters);
    } else {
      queue.settle('undone', core.held);
    }
    if (scope === 'all') queue.clear(core.held);
    else if (scope === 'additions') queue.clearAdditions(core.heldPlaces);
  }

  /** The hold the flight was about is no hold of the buyer's any more: nothing of it is sent, and a release of it is done. */
  function gone(flying: Flight): void {
    if (flying.op.kind === 'release-all') {
      core.releaseAsked = false;
      core.resolveAll(releaseWaiters, true);
    } else if (flying.op.kind !== 'release-other') {
      queue.settle('undone', core.held);
    }
    queue.clear(NO_SEATS);
  }

  /** A hold call was accepted: `value` is what the service answered. */
  function accepted(flying: Flight, value: unknown): 'again' | 'done' | Promise<'again' | 'done'> {
    const op = flying.op;
    if (op.kind === 'release-all' || op.kind === 'release-other' || op.kind === 'release') {
      const answer = readReleased(value);
      if (answer === undefined) return refused(flying, { code: UNREADABLE });
      if (op.kind === 'release-other') {
        core.otherAsked = false;
        // Released, or sold: either way it is no longer a hold to offer.
        if (answer.released || answer.state === 'booked') {
          core.otherBase = undefined;
          core.notice = answer.released ? null : { key: 'hold.booked' };
          core.publish({ otherHold: null });
        } else {
          core.notice = codeMessage(UNREADABLE);
        }
        core.resolveAll(otherWaiters);
        return 'done';
      }
      if (answer.released || answer.state === 'booked') {
        const seats = [...core.held];
        // Released: the seats are free. They are freed first, while the hold is shown and its release is still on its
        // way, so that no state is published in which a seat given up is the buyer's again, or taken: the document read
        // while it was held lists it as taken, and the hold still has it.
        if (answer.released) core.freed(seats);
        // What was tapped since the release was sent is the buyer's next choice, and stays to be sent.
        if (op.kind === 'release') queue.settle('done', NO_SEATS);
        core.releaseAsked = false;
        if (!answer.released) core.notice = { key: 'hold.booked' };
        core.dropHold(true, true);
        // Booked: the seats are sold to the buyer, nothing was released, and they are not free. They are marked once
        // the hold is dropped, as a mark is never made on a seat of the buyer's own hold.
        if (!answer.released) core.mark(seats);
        core.resolveAll(releaseWaiters, answer.released);
        core.clock();
        return 'done';
      }
      // Nothing was released, and the hold is in a state the picker does not know: it is read, to learn which.
      undo(flying, 'all');
      core.notice = codeMessage(UNREADABLE);
      if (core.state.hold !== null) core.owe(core.state.hold.holdId);
      return 'done';
    }

    if (op.kind === 'read' && op.holdId === null) {
      // The buyer's live hold, or null where there is none. A hold that has ended is none.
      const hold = value === null ? null : readHoldDocument(value);
      if (hold === undefined) return refused(flying, { code: UNREADABLE });
      core.clearOwed();
      troubles.delete('hold');
      const live = hold !== null && holdsSeats(hold.state) ? hold : null;
      if (live === null) unsure.clear();
      else core.takeHold(live, flying.sentAt, flying.steadyAt);
      const after = flying.after;
      // It was looked for because an addition was refused with HOLD_ENDED. Where the buyer has a live hold, made in
      // another window, the addition goes into it, at the version that was read; one that is in payment cannot be
      // changed, and is shown as it is. Where there is none, `answered` makes the addition a new hold.
      if (after === undefined || after.kind !== 'add' || live === null) return 'done';
      if (live.state === 'locked') {
        queue.clear(core.held);
        core.notice = codeMessage('HOLD_LOCKED');
        return 'done';
      }
      // The buyer's seats were changed in another window, and what they chose here goes into them: they are not told
      // that their hold ended, beside a hold that has their tap in it. A refusal of the addition says its own text.
      core.notice = { key: 'hold.joined' };
      return repeat(flying, after, live);
    }

    const hold = readHoldDocument(value);
    if (hold === undefined) return refused(flying, { code: UNREADABLE });
    // An answer about another hold than the one that was asked about is no answer to it.
    const asked = op.kind === 'read' ? op.holdId : op.kind === 'create' ? null : (core.state.hold?.holdId ?? null);
    if (asked !== null && hold.holdId !== asked) return refused(flying, { code: UNREADABLE });
    if (op.kind === 'read') {
      const atZero = op.atZero || core.sync?.atZero === true;
      core.readAnswered();
      core.clearOwed();
      troubles.delete('hold');
      if (atZero && holdsSeats(hold.state) && remainingAt(clockBase(hold.expiresAt, hold.now, flying.sentAt, flying.steadyAt), deviceNow(), steadyNow()) === 0) {
        // Asked because the count was at zero, and answered with a hold that has no time left, counted from when
        // the read was sent: its time is up.
        core.expire();
        return 'done';
      }
      const lives = core.applyHold(hold, op.quiet, flying.sentAt, flying.steadyAt, op.wished);
      const after = flying.after;
      if (after === undefined) {
        // The hold that was to be resumed is gone. Another window may have made one since: it is looked for, once.
        if (!lives && op.quiet) core.owe(null, { quiet: true, soft: true });
        return 'done';
      }
      if (!lives || hold.state === 'locked') {
        queue.clear(core.held);
        if (hold.state === 'locked') core.notice = codeMessage('HOLD_LOCKED');
        return 'done';
      }
      return repeat(flying, after, hold);
    }
    // Wheelchair spaces were asked for, and the service gave them: to ask was the buyer's own statement of what they
    // are for, so a wheelchair space tapped after this is not asked about.
    if ((op.kind === 'create' || op.kind === 'add') && op.ask.bestAvailable?.accessible !== undefined) core.wheelchairConfirmed = true;
    if (op.kind === 'remove') core.freed(op.seats.filter((seat) => !hold.seats.some((kept) => kept.seatId === seat)));
    queue.settle('done', new Set(hold.seats.map((seat) => seat.seatId)));
    if (!core.applyHold(hold, false, flying.sentAt, flying.steadyAt)) queue.clear(NO_SEATS);
    return 'done';
  }

  /**
   * The hold was read before a change is made: after `HOLD_CHANGED`, or
   * before a removal that would be a release. The change is made at the
   * version that was read, as far as it is still to be made. A seat that is
   * in the hold already is not added again, and one that is gone is not
   * removed again: a change that was sent twice may have been carried out
   * the first time. A removal that leaves the hold with nothing is a
   * release, and one that leaves it with something is not.
   */
  function repeat(flying: Flight, change: QueueOp, hold: Hold): 'again' | 'done' {
    let next: QueueOp | undefined;
    const placesHeld = [...core.heldPlaces.values()].reduce((sum, quantity) => sum + quantity, 0);
    if (change.kind === 'add' && change.ask.seats !== undefined) {
      const seats = change.ask.seats.filter((seat) => !core.held.has(seat));
      if (seats.length > 0) next = { kind: 'add', ask: { seats } };
    } else if (change.kind === 'add' && change.ask.places !== undefined) {
      const { areaId } = change.ask.places;
      const wanted = queue.placesWanted(areaId);
      const more = wanted === undefined ? 0 : wanted - (core.heldPlaces.get(areaId) ?? 0);
      if (more > 0) next = { kind: 'add', ask: { places: { areaId, quantity: more } } };
    } else if (change.kind === 'add' && change.ask.bestAvailable !== undefined) {
      // Which seats a service chose cannot be known. When a send of this got no answer and the hold has grown by as
      // many seats as were asked for, it was carried out: asking again would double them.
      if (!(flying.unsure && hold.seats.length - flying.seatsBefore >= change.ask.bestAvailable.quantity)) next = change;
    } else if (change.kind === 'remove') {
      const seats = change.seats.filter((seat) => core.held.has(seat));
      if (seats.length > 0) next = core.held.size - seats.length + placesHeld > 0 ? { kind: 'remove', seats } : { kind: 'release', of: { seats } };
    } else if (change.kind === 'remove-places') {
      const wanted = queue.placesWanted(change.areaId) ?? 0;
      const fewer = (core.heldPlaces.get(change.areaId) ?? 0) - wanted;
      const places = { areaId: change.areaId, quantity: fewer };
      if (fewer > 0) next = core.held.size + placesHeld - fewer > 0 ? { kind: 'remove-places', ...places } : { kind: 'release', of: { places } };
    }
    flying.after = undefined;
    if (next === undefined) {
      queue.settle('done', core.held);
      return 'done';
    }
    // Another request than the one that was refused: it has a key of its own.
    flying.op = next;
    flying.key = '';
    flying.sends = 0;
    return 'again';
  }

  /** The addition of a flight becomes a new hold, sent from here: another request, with a key of its own. */
  function create(flying: Flight, addition: Extract<QueueOp, { kind: 'add' }>): 'again' {
    flying.after = undefined;
    flying.op = { kind: 'create', ask: addition.ask };
    flying.key = '';
    flying.sends = 0;
    return 'again';
  }

  /** A hold call was refused, or its answer could not be read: what the table of codes says for the code. */
  function refused(flying: Flight, refusal: Refusal): 'again' | 'done' | Promise<'again' | 'done'> {
    const op = flying.op;
    const code = refusal.code;
    const action = actionFor(code);
    if (action !== 'wait') core.rateWaits = 0;
    const releasing = op.kind === 'release-all' || op.kind === 'release-other' || op.kind === 'release';
    /** The text for the code: its own, or the general one for a code the table does not have. */
    const said = codeMessage(action === 'unknown' ? UNREADABLE : code);

    /** A read of the hold could not be had: it stays owed, or is let go. `owed-read.ts` says which, and how long it waits. */
    const park = (how: 'poll' | 'act', text: PickerMessage = said): 'done' => core.park(flying, refusal, how, text);

    switch (action) {
      case 'resend': {
        // An answer that did not come: nobody knows whether the call was carried out. SEATING_BUSY is a refusal: it was not.
        if (code === NETWORK) flying.unsure = true;
        // A check, a look that is only worth a try, and a try after one that failed are sent once.
        const delay = op.kind === 'read' && op.single ? undefined : RESEND_DELAYS_MS[flying.sends - 1];
        if (delay !== undefined) return pause(delay).then(() => 'again' as const);
        if (op.kind === 'read') return park('poll');
        undo(flying, 'all');
        core.notice = said;
        // After a write nobody knows the outcome of, the hold is read, so that the seats shown are the seats held.
        if (flying.unsure && op.kind !== 'release-other') {
          if (core.state.hold !== null) core.owe(core.state.hold.holdId, { wished: releasing });
          else core.unanswered(flying);
        }
        return 'done';
      }
      case 'refresh-session': {
        const refresh = adapter.refreshSession;
        if (refresh === undefined || flying.refreshed) {
          if (op.kind === 'read') return park('act');
          report(code);
          undo(flying, 'all');
          core.notice = said;
          return 'done';
        }
        // Once, and then the same call once more, with the same key. The renewed session is given the three sends
        // of any call: those that went before it were refused for the session, not for want of an answer.
        flying.refreshed = true;
        flying.sends = 0;
        return new Promise<void>((resolve) => {
          const timer = later(writeDeadline, resolve);
          const done = (): void => {
            cancel(timer);
            resolve();
          };
          try {
            Promise.resolve(refresh.call(adapter)).then(done, done);
          } catch {
            done();
          }
        }).then(() => 'again' as const);
      }
      case 'wait': {
        const seconds = refusal.retryAfterSec ?? pollSecondsOf(core.state.map?.pollSeconds);
        // A read does not make the buyer wait: it stays owed, and is asked for again no sooner than the service said.
        if (op.kind === 'read') return park('poll', { key: 'code.HOLD_RATE_LIMITED', vars: { seconds } });
        core.rateWaits += 1;
        if (core.rateWaits > RATE_WAITS) {
          core.rateWaits = 0;
          core.notice = { key: 'code.HOLD_RATE_LIMITED', vars: { seconds } };
          undo(flying, 'all');
          return 'done';
        }
        core.notice = { key: 'code.HOLD_RATE_LIMITED', vars: { seconds } };
        // Nothing is undone: what was asked waits, with whatever is tapped meanwhile, and is sent when the time is up.
        if (op.kind !== 'release-all' && op.kind !== 'release-other') queue.settle('again', core.held);
        // At least a second, so that a service that says 0 is not asked in a loop. At most an hour, whatever it says,
        // and never longer than the hold has left: a wait that outlives the hold serves nobody.
        const left = core.state.hold !== null && core.holdBase !== undefined ? Math.max(POLL_SECONDS.min, remainingAt(core.holdBase, deviceNow(), steadyNow())) : MAX_WAIT_SECONDS;
        core.waitTimer = later(Math.max(POLL_SECONDS.min, Math.min(seconds, left, MAX_WAIT_SECONDS)) * 1000, () => {
          core.waitTimer = undefined;
          if (core.notice?.key === 'code.HOLD_RATE_LIMITED') core.notice = null;
          core.pump();
        });
        return 'done';
      }
      case 'forget': {
        if (op.kind === 'release-other') {
          core.otherAsked = false;
          core.otherBase = undefined;
          core.publish({ otherHold: null });
          core.resolveAll(otherWaiters);
          return 'done';
        }
        if (op.kind === 'read' && op.holdId === null) {
          // The buyer has no live hold.
          core.clearOwed();
          troubles.delete('hold');
          unsure.clear();
          return 'done';
        }
        // The service knows no such hold of this buyer. When the buyer was giving it up, or it was only being read to
        // resume it, there is nothing to say.
        const quiet = op.kind === 'read' && op.quiet;
        if (op.kind === 'read') core.readAnswered();
        gone(flying);
        if (!(releasing || quiet)) core.notice = said;
        core.dropHold(quiet || releasing);
        if (quiet) core.owe(null, { quiet: true, soft: true });
        core.clock();
        return 'done';
      }
      case 'stop':
        if (op.kind === 'read') park('act');
        else undo(flying, 'all');
        // Said once: a store that has stopped asking stays stopped (`halt`). It stops one that waits after NOT_FOUND too.
        core.halt(code);
        return 'done';
      default:
    }

    if (op.kind === 'read' && action === 'restart' && op.holdId !== null) {
      // A read is not refused with HOLD_ENDED. Where one is, it says what it says: the hold has ended.
      core.readAnswered();
      gone(flying);
      if (!op.quiet) core.notice = said;
      core.dropHold(op.quiet);
      core.clock();
      return 'done';
    }
    // What is left is nothing a read of a hold should meet: a fault of the service, a code of another call, a code
    // nobody knows, an answer that cannot be read. None of them says that the hold is gone. The read stays owed, the
    // buyer is told, and it is asked for again at the next poll, never sooner: a poll is no loop.
    if (op.kind === 'read') return park('poll');

    switch (action) {
      case 'mark-taken':
        // The seats it names are gone. Nothing is concluded of the others of the request: they are what the documents
        // say, and the section is read again.
        undo(flying, 'this');
        core.mark(refusal.seats ?? []);
        core.notice = said;
        return 'done';
      case 'view-only':
        core.notOnSaleAt = deviceNow();
        undo(flying, 'additions');
        core.notice = said;
        return 'done';
      case 'show-other-hold': {
        undo(flying, 'additions');
        core.notice = said;
        const { holdId, expiresAt, now } = refusal;
        // A countdown is shown from the service's two times, where they hold together, or not at all. It counts from
        // when the refused request was sent.
        if (holdId !== undefined && expiresAt !== undefined && now !== undefined && expiresAt - now > 0 && expiresAt - now <= MAX_HOLD_SECONDS) {
          core.otherBase = clockBase(expiresAt, now, flying.sentAt, flying.steadyAt);
          core.publish({ otherHold: { holdId, expiresAt, remainingSeconds: remainingAt(core.otherBase, deviceNow(), steadyNow()) } });
          core.clock();
        }
        return 'done';
      }
      case 'revert':
        if (refusal.max !== undefined) core.learnedMax = Math.min(core.learnedMax ?? Infinity, refusal.max);
        undo(flying, 'additions');
        core.publish();
        core.notice = { key: 'code.HOLD_LIMIT_REACHED', vars: { max: refusal.max ?? core.state.maxSeats } };
        return 'done';
      case 'reread-map':
        // The service keeps a rule the picker did not hold this change to: it knows more of the chart or of the hold
        // than this window does, or the rule changed since the map was read. Only this change is undone: what waits
        // behind it is another request, and the service answers that one for itself. The seats are nobody else's, so
        // none is marked. The map is read again, so that the rule the picker goes by is the one the service has.
        undo(flying, 'this');
        core.notice = said;
        if (core.started && core.state.status === 'ready') core.readMapNow();
        return 'done';
      case 'freeze': {
        undo(flying, 'all');
        core.notice = said;
        const hold = core.state.hold;
        if (hold !== null) {
          // It is in payment. What the store has of it says so from now; one read gives its state and its expiry,
          // which a lock moves, so that the countdown does not end before the hold does.
          core.publish({ hold: hold.state === 'locked' ? hold : { ...hold, state: 'locked' } });
          core.tell(core.state.hold);
          core.owe(hold.holdId);
        }
        return 'done';
      }
      case 'restart':
        if (op.kind === 'add' && flying.looked !== true) {
          // The hold has ended. The refused addition is sent once as a new hold: a new call, with a key of its own.
          // Once: what is in flight from here is a new hold, and a new hold that is refused is not sent again.
          core.notice = said;
          core.dropHold();
          // The buyer's live hold is looked for first, once and with the short deadline of a look that is worth a
          // try: another window of the buyer may have made a hold since, which is why this one ended, and a new hold
          // here would end that one in its turn. Where the adapter cannot say what the live hold is, the look is
          // answered at once with none, and the addition makes the new hold.
          flying.looked = true;
          flying.after = op;
          flying.op = { kind: 'read', holdId: null, quiet: false, soft: true, atZero: false, wished: false, single: true };
          flying.sends = 0;
          return 'again';
        }
        // On a new hold, on the second in a row, and on a removal there is nothing to send again by itself: two
        // windows of one buyer would otherwise end each other's holds in turn. The buyer chooses again.
        gone(flying);
        core.notice = said;
        core.dropHold();
        // Where the adapter can say what the buyer's live hold is, the one another window made is read and taken.
        if (op.kind === 'create') core.owe(null, { soft: true });
        core.clock();
        return 'done';
      case 'reread-and-repeat': {
        const hold = core.state.hold;
        if (hold === null || releasing || op.kind === 'create') {
          undo(flying, 'all');
          core.notice = said;
          return 'done';
        }
        if (flying.reread) {
          // A second one in a row: only the message. The hold is read once more, and the change is not made again.
          undo(flying, 'all');
          core.notice = said;
          core.owe(hold.holdId);
          return 'done';
        }
        flying.reread = true;
        flying.after = op;
        flying.op = { kind: 'read', holdId: hold.holdId, quiet: false, soft: false, atZero: false, wished: false, single: false };
        flying.sends = 0;
        return 'again';
      }
      case 'reject':
      case 'fault':
        undo(flying, 'all');
        core.notice = said;
        report(code);
        return 'done';
      default:
        // `unavailable` on a hold call, and every code the table does not have: undone, said, and nothing more sent.
        undo(flying, 'all');
        core.notice = said;
        // An answer that could not be read may be the answer of a call that was carried out: the hold is read once,
        // and for a new hold, the buyer's live hold where the adapter can say what it is.
        if (code === UNREADABLE && op.kind !== 'release-other') {
          if (core.state.hold !== null) core.owe(core.state.hold.holdId, { wished: releasing });
          else core.unanswered(flying);
        }
        return 'done';
    }
  }

  async function answered(flying: Flight, result: unknown, mine: number): Promise<'again' | 'done'> {
    const got = valueOf(result);
    if (got !== undefined) core.rateWaits = 0;
    const outcome = await (got === undefined ? refused(flying, readRefusal(result)) : accepted(flying, got.value));
    if (mine !== core.run || core.flight !== flying) return 'done';
    // The look for the live hold after HOLD_ENDED on an addition found none, or could not be had: the addition
    // makes a new hold, as it does where the adapter cannot look at all. Not where the look was refused in a way
    // that ends every call.
    const op = flying.op;
    const looking = op.kind === 'read' && op.holdId === null && flying.after?.kind === 'add' ? flying.after : undefined;
    if (outcome === 'done' && looking !== undefined && core.state.hold === null && !core.halted) return create(flying, looking);
    // A read that stood in for a change, and failed: the change is undone with it.
    if (outcome === 'done' && flying.after !== undefined) {
      flying.after = undefined;
      queue.settle('undone', core.held);
      queue.clear(core.held);
    }
    return outcome;
  }

  return { answered };
}
