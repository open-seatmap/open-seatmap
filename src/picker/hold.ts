// The hold the store has. Taking a hold the service answered and dropping
// one; its countdown and the question at zero; the seats an answer said are
// gone or given up; and, for a split chart, finding the seats of a hold in
// sections that are not loaded. This module sends no hold call: what is
// asked of the service is `owed-read.ts` and `flight.ts`, and what an answer
// means is `answers.ts`.

import type { Hold } from './adapter';
import type { Core } from './core';
import { clockBase, remainingAt, untilNextSecond } from './countdown';
import { UNREADABLE, holdsSeats, readRefusal, readSectionDocument } from './documents';
import { NO_PLACES, NO_SEATS, codeMessage, own, valueOf, verdictOf } from './shared';

/** Makes the functions of this module on the core they share, and hands back those that another module calls: `store.ts` adds them to the core. Nothing runs here. */
export function holdPart(core: Core): Pick<Core, 'locate' | 'dropHold' | 'takeHold' | 'freed' | 'mark' | 'clock' | 'expire' | 'applyHold'> {
  const {
    adapter, cancel, deviceNow, forced, heldInfo, later, marks, noSection, places, pollMs, queue, readDeadline, refs, steadyNow, troubles,
    unlocatable, unsure, watches, within,
  } = core;

  /** By this device's count the hold's time is up, and the service was asked: it is asked once for each time the count reaches zero. */
  let zeroAsked = false;

  /** The countdowns: works out what is left, asks about a hold whose count is at zero, and sets the timer for the next second. */
  function clock(): void {
    cancel(core.clockTimer);
    core.clockTimer = undefined;
    const now = deviceNow();
    const steady = steadyNow();
    let ask = false;
    if (core.state.hold !== null && core.holdBase !== undefined && !zeroAsked && remainingAt(core.holdBase, now, steady) === 0) {
      if (core.ended !== undefined) {
        // A code ended the run: the read is not sent, so it cannot be had, and the hold is dropped as the count says.
        expire();
        return;
      }
      // By this device's count the hold's time is up. Whether it is, the service says: a clock that leapt forward
      // looks the same from here. The hold is read once, and the answer decides.
      zeroAsked = true;
      core.owe(core.state.hold.holdId, { atZero: true });
      ask = true;
    }
    if (core.state.otherHold !== null && core.otherBase !== undefined && remainingAt(core.otherBase, now, steady) === 0) {
      core.otherBase = undefined;
      core.publish({ otherHold: null });
    }
    core.publish();
    if (core.started) {
      const waits: number[] = [];
      if (core.state.hold !== null && core.holdBase !== undefined && !zeroAsked) waits.push(untilNextSecond(core.holdBase, now, steady));
      if (core.state.otherHold !== null && core.otherBase !== undefined) waits.push(untilNextSecond(core.otherBase, now, steady));
      if (waits.length > 0) core.clockTimer = later(Math.min(...waits), clock);
    }
    if (ask) core.pump();
  }

  /** The hold's time ran out, as far as anybody can tell. It is dropped here; nothing is released, because there is nothing left to release. */
  function expire(): void {
    core.ranOut = true;
    queue.clear(NO_SEATS);
    core.notice = { key: 'countdown.ended' };
    dropHold();
    clock();
  }

  /**
   * The buyer has no hold any more: it has ended, and its seats are free as a release's are (`freed`), its time up or
   * the service saying so. `gone`: the host is told so though the store had none, of a hold it asked to be read.
   * `keep`: the seats are not freed here, freed by the release already, or sold.
   */
  function dropHold(gone = false, keep = false): void {
    if (!keep) freed(core.held);
    core.holdBase = undefined;
    core.held = NO_SEATS;
    core.heldPlaces = NO_PLACES;
    heldInfo.clear();
    core.locating += 1;
    core.searching = false;
    zeroAsked = false;
    core.confirm = false;
    // Whatever was owed of it is answered: there is none.
    core.clearOwed();
    troubles.delete('hold');
    const had = core.state.hold !== null;
    core.publish({ hold: null });
    if (had || gone) core.tell(null);
  }

  /** Seats a hold call's answer said are gone: shown as taken from now, and their sections read again in pollSeconds. */
  function mark(seats: readonly string[]): void {
    const now = deviceNow();
    const touched = new Set<string>();
    for (const seat of seats) {
      // Never a seat of the buyer's own hold, whatever a refusal names.
      if (core.held.has(seat)) continue;
      // The service has answered for the seat: it is no longer one that may be the buyer's.
      unsure.delete(seat);
      const sectionId = refs.get(seat)?.sectionId;
      marks.set(seat, { at: now, sectionId });
      if (sectionId === undefined) continue;
      forced.set(sectionId, now + pollMs());
      touched.add(sectionId);
    }
    for (const sectionId of touched) core.rebuildTaken(sectionId);
  }

  /**
   * Seats the buyer gave up, by an answer of the service: free at once, though the document read before lists them,
   * until a document of their section asked for after that answer (`Watch.freed`), which is read at the next poll
   * (`Watch.again`), whatever availability says of it: one asked for before it, while they were held, and answered
   * after it lists them too. Availability alone never makes them taken again: it may be served from a document built
   * while they were held, with the `v` of the document that listed them; and the same free counts, which are all a
   * service with no `v` gives, do not say that nobody took them. A seat's section is the one the chart's read sections
   * say, else the one the hold found it in: a split chart's section closed and opened again has no seats until its
   * document of the chart is read again, while its taken seats, asked for meanwhile, may list the seat.
   */
  function freed(seats: Iterable<string>): void {
    const changed = new Set<string>();
    for (const seat of seats) {
      const sectionId = refs.get(seat)?.sectionId ?? heldInfo.get(seat)?.sectionId;
      const watch = sectionId === undefined ? undefined : watches.get(sectionId);
      if (sectionId === undefined || watch === undefined) continue;
      watch.again = true;
      watch.freed.set(seat, watch.track.sent);
      if (watch.listed?.has(seat) === true) changed.add(sectionId);
    }
    for (const sectionId of changed) core.rebuildTaken(sectionId);
  }

  /** A hold the service answered, which holds its seats: it is the buyer's hold from now. `sentAt`: when its request was sent. */
  function takeHold(hold: Hold, sentAt: number, steadyAt: number | undefined): void {
    core.holdBase = clockBase(hold.expiresAt, hold.now, sentAt, steadyAt);
    core.ranOut = false;
    // The service is asked once each time the count reaches zero. A hold that is answered with no time left has not
    // left zero: it is not asked about again.
    if (remainingAt(core.holdBase, deviceNow(), steadyNow()) > 0) zeroAsked = false;
    core.confirm = false;
    core.ticksSinceHold = 0;
    // The service has said what the hold is: no read of it is owed, and no seat is in doubt.
    core.clearOwed();
    troubles.delete('hold');
    unsure.clear();
    core.held = new Set(hold.seats.map((seat) => seat.seatId));
    core.heldPlaces = new Map((hold.places ?? []).map((entry) => [entry.areaId, entry.quantity]));
    for (const seat of [...heldInfo.keys()]) if (!core.held.has(seat)) heldInfo.delete(seat);
    // A seat the buyer came to hold is theirs, and no longer marked as gone.
    const unmarked = new Set<string>();
    for (const seat of core.held) {
      const marked = marks.get(seat);
      if (marked === undefined) continue;
      marks.delete(seat);
      const sectionId = refs.get(seat)?.sectionId ?? marked.sectionId;
      if (sectionId !== undefined) unmarked.add(sectionId);
    }
    // A locked hold cannot be changed: nothing that waits will be sent.
    if (hold.state === 'locked') queue.clear(core.held);
    core.publish({ hold });
    for (const sectionId of unmarked) core.rebuildTaken(sectionId);
    core.tell(hold);
    locate();
    clock();
  }

  /**
   * A hold as the service answered it, whatever its state. `active` and
   * `locked` hold their seats. Any other state is of a hold that has ended:
   * the buyer has none, and for one that was booked the seats are sold, so
   * they are shown as taken and never as free. `quiet`: the hold was read to
   * resume it, and nothing is said of one that was released. What waits to
   * be sent is left to the caller: a seat that was tapped meanwhile makes a
   * new hold, as a refused addition does after `HOLD_ENDED`.
   */
  function applyHold(hold: Hold, quiet: boolean, sentAt: number, steadyAt: number | undefined, wished = false): boolean {
    if (holdsSeats(hold.state)) {
      takeHold(hold, sentAt, steadyAt);
      return true;
    }
    const seats = hold.seats.length > 0 ? hold.seats.map((seat) => seat.seatId) : [...core.held];
    if (hold.state === 'booked') {
      core.notice = { key: 'hold.booked' };
    } else if (hold.state === 'lapsed') {
      core.ranOut = true;
      core.notice = { key: 'countdown.ended' };
    } else if (wished) {
      // The buyer gave it up, and it is given up: what was said of the answer that did not come no longer holds.
      core.notice = null;
    } else if (!quiet) {
      // Released, here or somewhere else: another window of the buyer, or whoever runs the sale.
      core.notice = codeMessage('HOLD_ENDED');
    }
    dropHold(quiet, hold.state === 'booked');
    if (hold.state === 'booked') mark(seats);
    clock();
    return false;
  }

  /**
   * For a split chart: finds the seats of the hold that are in sections the
   * buyer has not opened, for their flags and their level. The printed name
   * of the section says where to look first, and the seat's id decides: when
   * the name leads nowhere, the sections are read one by one. A section read
   * for this is not kept.
   */
  function locate(): void {
    const read = adapter.readChartSection;
    const map = core.state.map;
    if (core.whole || read === undefined || map === null || core.state.index === null || core.state.status !== 'ready') {
      settleLevel();
      return;
    }
    const missing = (): { seatId: string; section: string }[] =>
      (core.state.hold?.seats ?? []).filter((seat) => !refs.has(seat.seatId) && !heldInfo.has(seat.seatId) && !unlocatable.has(seat.seatId));
    if (core.searching || missing().length === 0) {
      settleLevel();
      return;
    }
    const mine = core.run;
    const job = (core.locating += 1);
    core.searching = true;
    const end = (): void => {
      core.searching = false;
      core.publish();
      settleLevel();
    };
    const scanned = new Set<string>();
    const sectionIds = [...places].filter(([, place]) => place.kind === 'section').map(([id]) => id);
    const step = (): void => {
      if (mine !== core.run || job !== core.locating) return;
      // A code ended the run while the last section was on its way: no other section is read.
      if (core.ended !== undefined) {
        end();
        return;
      }
      const wanted = missing();
      if (wanted.length === 0) {
        end();
        return;
      }
      const names = new Set(wanted.map((seat) => seat.section));
      const known = new Set([...heldInfo.values()].map((info) => info.sectionId));
      const open = (id: string): boolean => !scanned.has(id) && !noSection.has(id) && own(core.state.sections, id) === false;
      // Where the hold says the seat is; then where other seats of the hold were found; then every other section.
      const next =
        sectionIds.find((id) => open(id) && names.has(places.get(id)?.name ?? '')) ?? sectionIds.find((id) => open(id) && known.has(id)) ?? sectionIds.find(open);
      if (next === undefined) {
        // No section has them. They are not looked for again while the chart is the same.
        for (const seat of wanted) unlocatable.add(seat.seatId);
        end();
        return;
      }
      scanned.add(next);
      const levelId = places.get(next)?.levelId ?? '';
      void within(readDeadline, () => read.call(adapter, map, next)).then((result) => {
        if (mine !== core.run || job !== core.locating) return;
        const got = valueOf(result);
        const answer = got === undefined ? undefined : readSectionDocument(got.value, next, levelId);
        if (answer === undefined) {
          // Not now: the next answer of a hold, or the next poll, looks again. Anything else: the next section.
          if (verdictOf(got === undefined ? readRefusal(result).code : UNREADABLE) === 'later') end();
          else step();
          return;
        }
        // The flags are frozen as the store freezes a seat it reads: the state hands them to every view and to the host,
        // and an adapter may answer this same document when the section is read, whose seat then has these flags.
        for (const row of answer.section.rows) {
          for (const seat of row.seats) if (core.held.has(seat.id)) heldInfo.set(seat.id, { sectionId: next, levelId, flags: Object.freeze(seat.flags) });
        }
        step();
      });
    };
    step();
  }

  /** With a hold that was read to resume it, the level shown is the level of its first seat, unless the buyer chose one. */
  function settleLevel(): void {
    if (!core.levelFromHold) return;
    const first = core.state.hold?.seats[0]?.seatId;
    if (first === undefined) {
      core.levelFromHold = core.state.hold === null && core.sync !== undefined;
      return;
    }
    const levelId = refs.get(first)?.levelId ?? heldInfo.get(first)?.levelId;
    if (levelId === undefined) {
      // Not found yet; or never to be found, and then the level stays what it is.
      if (core.whole || unlocatable.has(first)) core.levelFromHold = false;
      return;
    }
    core.levelFromHold = false;
    if (!core.levelChosen) core.publish({ level: levelId });
  }

  return { locate, dropHold, takeHold, freed, mark, clock, expire, applyHold };
}
