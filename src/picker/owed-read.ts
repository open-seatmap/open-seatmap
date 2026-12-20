// The read of the hold that is owed. Owing one (`owe`); parking one that
// could not be had, and how long it then waits (`park`); its turn at a poll,
// with the slow read of a hold that is shown (`atPoll`); its end, when no
// hold it could find can still be live (`outlived`); when a read in flight
// gives way to what the buyer asks (`givesWay`); the late answer of a look
// for the live hold (`lateLook`); a new hold nobody answered (`unanswered`);
// and `settle()`, which is answered when nothing is owed any more.
//
// It does not send the read (`flight.ts` plans and sends it) and does not
// read its answer (`answers.ts`). Whoever tries a parked read again calls
// `unpark`: `owe`, `atPoll` and `settle` here, a tap and `releaseHold()`
// (`acts.ts`), `start()` and `setVisible()` (`store.ts`). And whoever finds
// that no read is owed any more calls `clearOwed`.

import type { Hold } from './adapter';
import { HAND_OVER_MAX_AGE_SECONDS, MAX_WAIT_SECONDS, SettleError, type PickerMessage } from './api';
import { passedMs } from './countdown';
import type { Core } from './core';
import { NETWORK, UNREADABLE, holdsSeats, readHoldDocument, type Refusal } from './documents';
import { isName, valueOf, verdictOf, type Flight, type Owed } from './shared';

/** Makes the functions of this module on the core they share, and hands back those that another module calls: `store.ts` adds them to the core. Nothing runs here. */
export function owedReadPart(core: Core): Pick<Core, 'owe' | 'unpark' | 'clearOwed' | 'readAnswered' | 'outlived' | 'givesWay' | 'settleUp' | 'refuseSettlers' | 'lateLook' | 'unanswered' | 'settle' | 'atPoll' | 'park'> {
  const { adapter, deviceNow, holdEveryMs, mode, options, pollMs, queue, report, settlers, steadyNow, troubles, unsure } = core;

  /** The codes the host was told of, through `onError`, since a read of the hold was last answered: each is told once for the time the reads fail. */
  const told = new Set<string>();

  /**
   * A read that is parked is tried again as soon as nothing is in flight.
   * Whoever un-parks one does it through here. A tap does not, while the
   * wait that the read's refusal asked for is not over: the polls since are
   * counted against it. Answers whether no read stays parked.
   */
  function unpark(byTap = false): boolean {
    if (core.sync === undefined) return true;
    if (byTap && core.sync.parked === 'poll' && core.sync.holdOffMs !== undefined && core.sync.ticks * pollMs() < core.sync.holdOffMs) return false;
    core.sync.parked = false;
    return true;
  }

  /** A read of the hold by its id was answered, with the hold or with word that it is gone: those reads are no longer failing, and a later failure is told anew. */
  function readAnswered(): void {
    told.clear();
  }

  /**
   * No read is owed any more: it was answered or let go, or there is no hold
   * left that it could be of. Whoever says so does it through here. A read
   * comes to be owed in `owe`, and in `park` for one that was part of a
   * change.
   */
  function clearOwed(): void {
    core.sync = undefined;
  }

  /**
   * Owes a read of the hold: by its id, or, with `null`, of the buyer's live
   * hold, whichever it is. One read is owed at a time. Until it is answered
   * no new hold is made, and the store is not done; a change of a hold that
   * is shown does not wait for it. A read that is owed already is asked for
   * at once, and answers for this one too.
   */
  function owe(
    holdId: string | null,
    how: { quiet?: boolean; soft?: boolean; atZero?: boolean; wished?: boolean; gated?: boolean; check?: boolean; confirm?: 'young' | 'old'; until?: number; since?: number; parked?: 'act' } = {},
  ): void {
    if (holdId === null && adapter.readCurrentHold === undefined) return;
    if (core.sync !== undefined) {
      if (how.parked === undefined) unpark();
      if (how.atZero === true) core.sync.atZero = true;
      // A read that something rests on is no check, whatever it was first owed as; and it is no longer the read
      // that `settle()` made only to confirm.
      if (how.check !== true) {
        core.sync.check = false;
        core.sync.confirm = undefined;
      }
      return;
    }
    core.sync = {
      holdId,
      quiet: how.quiet === true,
      soft: how.soft === true,
      atZero: how.atZero === true,
      wished: how.wished === true,
      gated: how.gated === true,
      parked: how.parked ?? false,
      check: how.check === true,
      fails: 0,
      ticks: 0,
      waitMs: 0,
    };
    // A check that comes to be owed while somebody waits in `settle()` confirms for them.
    if (how.confirm !== undefined) core.sync.confirm = how.confirm;
    else if (how.check === true && settlers.length > 0) core.sync.confirm = young();
    if (how.until !== undefined) core.sync.until = how.until;
    if (how.since !== undefined) core.sync.since = how.since;
  }

  /**
   * A read that is owed of a hold that can no longer be live is owed no
   * more: a new hold nobody answered, a hold's time after its last send; a
   * hold to resume, a hold's time after the store first had its id. For the
   * second the id is forgotten and the host is told that there is no hold;
   * what was said of the read stays until the buyer acts.
   */
  function outlived(): void {
    if (core.sync === undefined || core.flight?.owed !== undefined) return;
    const life = core.state.map === null ? undefined : core.state.map.rules.holdSeconds * 1000;
    const until = core.sync.until ?? (core.sync.since !== undefined && life !== undefined ? core.sync.since + life : undefined);
    if (until === undefined || deviceNow() < until) return;
    const resume = core.sync.since !== undefined;
    const said = troubles.get('hold');
    clearOwed();
    troubles.delete('hold');
    if (!resume) return;
    if (said !== undefined && core.notice === null) core.notice = said;
    core.dropHold(true);
  }

  /** A new hold may have been made that nobody answered: what the store keeps of it, and the read it owes where it can read. */
  function unanswered(flying: Flight): void {
    const op = flying.op;
    if (op.kind !== 'create') return;
    // A hold made by one of these sends has ended, at the latest, a hold's time after the last of them.
    const until = flying.sentAt + (core.state.map?.rules.holdSeconds ?? 0) * 1000;
    for (const seat of op.ask.seats ?? []) unsure.set(seat, until);
    owe(null, { until });
  }

  /** How long ago the service last answered about the hold the store has, in milliseconds, by this device's count; `null` with no hold. */
  const answerAge = (): number | null => (core.holdBase !== undefined ? passedMs(core.holdBase, deviceNow(), steadyNow()) : null);

  /**
   * Whether the service's last answer about the hold is young enough for the
   * hold to be handed over, should the read that confirms it get no answer:
   * no older than the interval at which a hold that is shown is read anyway,
   * and no older than a number of the store's own, whatever that interval.
   */
  const young = (): 'young' | 'old' => {
    const age = answerAge();
    return age !== null && age <= Math.min(holdEveryMs, HAND_OVER_MAX_AGE_SECONDS * 1000) ? 'young' : 'old';
  };

  /**
   * Whether something rests on a read that is owed: it was owed for a change
   * whose answer was lost or was given up, for a hold to resume that was
   * never read, for a count at zero. Nothing rests on a check, made as a
   * matter of routine or for `settle()`: the hold as last answered is the
   * service's last word, and the check would only say so again.
   */
  const restsOn = (read: Owed): boolean => !read.check && read.confirm === undefined;

  /** Whether a code says that no answer came, and nothing about the hold: the adapter's word for none, a service that is busy, an answer nobody can read. */
  const noAnswer = (code: string): boolean => code === NETWORK || code === 'SEATING_BUSY' || code === UNREADABLE;

  /**
   * Refuses those who wait in `settle()`, with what the store knows now: the
   * hold as last answered, how old that answer is, and whether a read is
   * owed that something rests on. Now, and not when they asked: a change
   * whose answer was lost while they waited is what they must be told of.
   */
  function refuseSettlers(code: string): void {
    const hold = core.state.hold;
    const ageMs = answerAge();
    const readOwed = core.sync !== undefined && restsOn(core.sync);
    for (const waiter of settlers.splice(0)) waiter.reject(new SettleError(code, { hold, ageMs, readOwed }));
    // What they were promised goes with them. The read that confirmed for them is from here a check like any that
    // is owed: a later call asks anew how young the last answer is, and with nobody waiting a try that gets no
    // answer is not let go.
    if (core.sync?.confirm !== undefined) {
      core.sync.confirm = undefined;
      core.sync.check = true;
    }
  }

  /**
   * Answers those who wait in `settle()`, once nothing is in flight, nothing
   * waits and no read is owed: with the hold as the service last answered
   * it. A hold that no answer of the service has confirmed since they began
   * to wait is read first. A read that is owed and cannot be had is a hold
   * that cannot be confirmed: they are refused, with the code that stood in
   * the way. One case is not refused, and `park` has it: the read that was
   * made only to confirm gets no answer, and the last answer is young.
   */
  function settleUp(): void {
    if (settlers.length === 0 || core.flight !== undefined || core.waitTimer !== undefined || core.releaseAsked || core.otherAsked) return;
    if (core.sync !== undefined && core.sync.parked === false) return;
    if (core.sync === undefined && core.confirm && core.state.hold !== null) {
      // Asked for once. From here the read is owed, and what becomes of it is what they are answered with.
      core.confirm = false;
      owe(core.state.hold.holdId, { confirm: young() });
      core.pump();
      return;
    }
    if (core.sync !== undefined) {
      refuseSettlers(core.sync.code ?? NETWORK);
      return;
    }
    for (const waiter of settlers.splice(0)) waiter.resolve(core.state.hold);
  }

  /**
   * Whether a read that is owed and in flight gives way: to a change of the
   * hold the store shows, and to giving up a hold whose id the store has.
   */
  const givesWay = (): boolean => {
    if (core.waitTimer !== undefined) return false;
    if (core.releaseAsked) return (core.state.hold?.holdId ?? core.sync?.holdId ?? null) !== null;
    return core.state.hold !== null && core.state.hold.state !== 'locked' && !queue.idle();
  };

  /**
   * The answer of a look for the buyer's live hold, whenever it comes. One
   * that comes while the look is in flight is the flight's own business.
   * One that comes after the look was given up is taken where nothing was
   * asked of the hold meanwhile: no hold call was sent after the look. Then
   * there is no hold, none on its way, and no read owed, and the look's
   * answer is the newest word there is.
   */
  function lateLook(result: unknown, flying: Flight, sent: number, mine: number): void {
    if (mine !== core.run || core.flight === flying || core.holdSends !== sent) return;
    const got = valueOf(result);
    const hold = got === undefined || got.value === null ? undefined : readHoldDocument(got.value);
    if (hold === undefined || !holdsSeats(hold.state)) return;
    core.takeHold(hold, flying.sentAt, flying.steadyAt);
    core.pump();
  }

  function settle(): Promise<Hold | null> {
    if (mode === 'view') return Promise.resolve(null);
    // The buyer goes on to pay with what they have: a question of the host's own that is open gives way, and a yes that
    // comes later adds nothing to the hold.
    if (core.gating !== null) {
      core.gating = null;
      core.publish();
    }
    return new Promise((resolve, reject) => {
      // A store that was never started has not read the hold it was to resume: it is read for this.
      if (!core.started && !core.resumed && core.state.hold === null && core.sync === undefined && isName(options.resumeHoldId)) {
        core.resumed = true;
        owe(options.resumeHoldId, { quiet: true, since: deviceNow() });
      }
      settlers.push({ resolve, reject });
      // A check that is owed, or under way, confirms the hold for this call: how young the last answer is, is asked
      // now. Not where a read already confirms for an earlier call that still waits: what that call was promised
      // stands, and this one is answered with it.
      const owed = core.sync;
      if (owed !== undefined && !restsOn(owed) && owed.confirm === undefined) owed.confirm = young();
      // The hold is handed on as the service has it now, not as it was when it was last heard of.
      core.confirm = core.state.hold !== null;
      // A read that could not be had is tried once more for this.
      unpark();
      core.pump();
    });
  }

  /**
   * The hold's turn at a poll. A read of the hold that could not be had is
   * asked for again, when it has waited its time: longer after each try that
   * failed. And while a hold is shown it is read on a slow turn of its own,
   * counted in polls from the service's last answer about it: a hold that
   * ended or changed somewhere else is then not shown as it was for the rest
   * of its time.
   */
  function atPoll(): void {
    if (core.sync?.parked === 'poll') {
      core.sync.ticks += 1;
      if (core.sync.ticks * pollMs() >= core.sync.waitMs) unpark();
      core.pump();
    } else if (core.sync !== undefined) {
      core.pump();
    } else if (core.state.hold !== null) {
      core.ticksSinceHold += 1;
      if (core.ticksSinceHold * pollMs() >= holdEveryMs) {
        owe(core.state.hold.holdId, { check: true });
        core.pump();
      }
    }
  }

  /**
   * A read of the hold could not be had. It stays owed: nobody said the
   * hold is gone, so nobody acts as if it were. `poll`: it is asked for
   * again at a poll, with one send, after the polling interval, then after
   * twice that, and so on up to the slow read's own turn, and no sooner
   * than the refusal asks; `act`: when the buyer or the host next does
   * something. Three reads are let go instead: one that was only worth a
   * try, one of the buyer's live hold that got an answer nobody can use,
   * and one that was made because the count was at zero, where the hold is
   * dropped as the count says. The host is told through `onError` of a
   * code that will not pass by itself, once for as long as the reads fail.
   */
  function park(flying: Flight, refusal: Refusal, how: 'poll' | 'act', text: PickerMessage): 'done' {
    const op = flying.op;
    const code = refusal.code;
    if (op.kind !== 'read') return 'done';
    if (op.atZero || core.sync?.atZero === true) {
      core.expire();
      return 'done';
    }
    if (core.sync?.confirm === 'young' && noAnswer(code)) {
      // The read that `settle()` made to confirm, and nothing else rested on it; no answer came; and the service's
      // last answer about the hold was young when it was asked for. The hold stands as it was last answered, and
      // nothing is said: `settle()` hands it over. What guards a payment is the seller's payment step, which
      // checks the hold itself; a read that is down is not let stop every payment. Whoever asked meanwhile is
      // answered by this read too: it is not made a second time for them.
      clearOwed();
      troubles.delete('hold');
      core.confirm = false;
      return 'done';
    }
    if (op.soft || (op.holdId === null && verdictOf(code) !== 'later')) {
      // Let go: the picker goes on as one whose adapter cannot say what the live hold is, and what waits is sent.
      clearOwed();
      troubles.delete('hold');
      return 'done';
    }
    // A change that needed this read is not made. And where the store shows no hold, nothing is sent in the place of
    // the one that cannot be read. The buyer is told. What waits to be sent of a hold that is shown stays, and is sent.
    if (flying.after !== undefined) {
      core.notice = text;
    } else if (core.state.hold === null && !queue.idle()) {
      core.notice = text;
      queue.clear(core.held);
    }
    if (core.sync === undefined) {
      core.sync = { holdId: op.holdId, quiet: op.quiet, soft: false, atZero: false, wished: op.wished, gated: false, parked: how, check: false, fails: 0, ticks: 0, waitMs: 0 };
    }
    core.sync.parked = how;
    core.sync.code = code;
    core.sync.text = text;
    core.sync.fails += 1;
    core.sync.ticks = 0;
    const most = Math.max(holdEveryMs, pollMs());
    core.sync.waitMs = Math.max(Math.min(pollMs() * 2 ** (core.sync.fails - 1), most), Math.min(refusal.retryAfterSec ?? 0, MAX_WAIT_SECONDS) * 1000);
    core.sync.holdOffMs = refusal.retryAfterSec === undefined ? undefined : Math.min(refusal.retryAfterSec, MAX_WAIT_SECONDS) * 1000;
    troubles.set('hold', text);
    const verdict = verdictOf(code);
    if (!told.has(code) && (verdict === 'unknown' || verdict === 'unavailable')) {
      told.add(code);
      report(code);
    }
    return 'done';
  }

  return { owe, unpark, clearOwed, readAnswered, outlived, givesWay, settleUp, refuseSettlers, lateLook, unanswered, settle, atPoll, park };
}
