// What the buyer does: a tap on a seat, an answer to the question about a
// wheelchair space, a request for the best seats, a number of places, giving
// a hold up. Each checks what may be asked now, says why when it may not,
// puts what is asked into the queue, and lets the flight go. A request for
// an accessible seat may wait for a question of the host's own first
// (`askHost`). `settle()` is in `owed-read.ts`; opening a section is
// `loader.ts`. What a wheelchair space and a companion seat are, and which
// stand together, is `accessible.ts`.

import { companionsNewlyAlone, isCompanion, isWheelchair, wheelchairSpacesBeside } from './accessible';
import type { AccessibleRequest } from './api';
import type { Core } from './core';
import { wantedOf } from './hold-queue';
import { NO_PLACES, codeMessage, isWhole, own, reportThrown, type SeatRef } from './shared';

/** Makes the functions of this module on the core they share, and hands back those that another module calls: `store.ts` adds them to the core. Nothing runs here. */
export function actsPart(core: Core): Pick<Core, 'toggleSeat' | 'acceptConfirmation' | 'declineConfirmation' | 'requestBestAvailable' | 'requestPlaces' | 'releaseHold' | 'releaseOtherHold'> {
  const { deviceNow, marks, mode, options, otherWaiters, places, queue, refs, releaseWaiters, unsure } = core;

  /**
   * Whether the buyer can choose now. A tap that is not sent says why: on a
   * hold that is in payment, and on a map whose seats cannot be chosen.
   */
  function choosing(): boolean {
    if (!core.started || core.state.status !== 'ready') return false;
    if (!core.state.selectable) {
      if (mode === 'select') {
        // Whatever was being said gives way to why nothing can be chosen: the refusal, or the text of the map's state.
        core.notice = core.notOnSaleAt !== undefined ? codeMessage('NOT_ON_SALE') : null;
        core.publish();
      }
      return false;
    }
    core.notice = null;
    if (core.state.hold?.state === 'locked') {
      core.notice = codeMessage('HOLD_LOCKED');
      core.publish();
      return false;
    }
    // A read of the hold that could not be had is tried again for the tap: before it, where the store shows no hold
    // and the tap would make one; after it, where the tap is a change of the hold that is shown. Not while the wait
    // its refusal asked for is not over. A change of a hold that is shown goes all the same. A tap that would make a
    // hold cannot: it is not kept waiting, and what is said of the read is what the buyer reads.
    if (!core.unpark(true) && core.state.hold === null) {
      core.publish();
      return false;
    }
    return true;
  }

  /** Whether a seat is sold in another category than what the buyer holds and has chosen, as far as the picker can tell. */
  function otherCategory(ref: SeatRef): boolean {
    const wanted = new Set<string>();
    for (const seat of core.state.hold?.seats ?? []) {
      wanted.add(seat.category);
      const known = refs.get(seat.seatId);
      // Where the service sells a seat as something the picker would not have guessed, its guesses are not to be
      // trusted, and the rule is left to the service.
      if (known !== undefined && core.soldAs(known) !== seat.category) return false;
    }
    for (const entry of core.state.hold?.places ?? []) wanted.add(entry.category);
    for (const seat of wantedOf(queue, core.held).coming) {
      const known = refs.get(seat);
      if (known !== undefined) wanted.add(core.soldAs(known));
    }
    return wanted.size > 0 && !wanted.has(core.soldAs(ref));
  }

  /**
   * Whether a seat is shown as taken: by its section's document, or by a
   * refusal that named it. A seat of the buyer's own hold is never taken,
   * whatever a document says, and neither is a seat of a new hold that
   * nobody answered, which may be the buyer's own.
   */
  function shownAsTaken(seatId: string, sectionId: string): boolean {
    const perhapsMine = (unsure.get(seatId) ?? -Infinity) > deviceNow();
    return !core.held.has(seatId) && !perhapsMine && (marks.has(seatId) || core.state.taken[sectionId]?.has(seatId) === true);
  }

  /**
   * A question that is open gives way to whatever the buyer does next about
   * the hold: it was not answered, and nothing of its seat is sent. A picker
   * that shows it beside the map is not left with seats that do nothing. So
   * does a question of the host's own: its answer, when it comes, does
   * nothing.
   */
  function giveWay(): void {
    if (core.asking === null && core.gating === null) return;
    core.asking = null;
    core.gating = null;
    core.publish();
  }

  /** Whether the host has a question of its own before an accessible seat is sent, and has not said yes to it in this run. */
  const hostAsks = (): boolean => typeof options.confirmAccessibleRequest === 'function' && !core.hostAgreed;

  /**
   * Asks the host about a request, and sends nothing of it. On its yes, the
   * exact `true`, the act is made again with every check and is held to what
   * is so then: the map may have gone off sale meanwhile, or the hold into
   * payment. Any other answer is a no, and so is a throw or a rejection,
   * which is reported. An answer counts only while its request is still the
   * one that is open: whatever the buyer did since has taken its place. The
   * request is frozen: the state hands the same object to every view before
   * the host is asked about it.
   */
  function askHost(request: AccessibleRequest, again: () => void): void {
    core.gating = request;
    core.publish();
    // A subscriber may have done something about the hold as it was told, which withdrew the request: the host is not
    // asked about it.
    if (core.gating !== request) return;
    let answer: Promise<unknown>;
    try {
      answer = Promise.resolve(options.confirmAccessibleRequest?.(request));
    } catch (error) {
      answer = Promise.reject(error);
    }
    const answered = (yes: boolean): void => {
      if (core.gating !== request) return;
      core.gating = null;
      if (yes) {
        core.hostAgreed = true;
        // Nothing is published between the line that closes the question and this one. A view that drew the state in
        // between would find the seat neither asked about nor on its way, and would say that it is free.
        again();
      }
      core.publish();
    };
    answer.then(
      (value) => answered(value === true),
      (error: unknown) => {
        reportThrown(error);
        answered(false);
      },
    );
  }

  /** The companion seats the buyer wants that would be left without a wheelchair space once this seat is not wanted, and are not left so already. */
  function leftAloneWithout(seatId: string, wanted: ReadonlySet<string>): string[] {
    const without = new Set(wanted);
    without.delete(seatId);
    return companionsNewlyAlone(wanted, without, (id) => refs.get(id));
  }

  function toggleSeat(seatId: string): void {
    const asked = core.asking;
    giveWay();
    // A tap on the seat the question was about is the tap taken back.
    if (asked !== null && asked.seatId === seatId) return;
    tap(seatId);
  }

  /** A tap on a seat, with no question open. */
  function tap(seatId: string): void {
    if (!choosing()) return;
    const ref = typeof seatId === 'string' ? refs.get(seatId) : undefined;
    // A seat the chart does not have, or of a section that is not loaded, is no seat to ask for.
    if (ref === undefined) {
      core.publish();
      return;
    }
    const wanted = wantedOf(queue, core.held);
    const reserved = core.state.accessibleSeats === 'reserved';
    if (queue.wants(seatId, core.held)) {
      // The buyer gives the seat up. A wheelchair space takes with it the companion seats that would be left without
      // one: the service would refuse the space alone, and the seats go in the one request.
      const alone = reserved ? leftAloneWithout(seatId, wanted.seats) : [];
      queue.toggle(seatId, core.held);
      for (const companion of alone) queue.toggle(companion, core.held);
      if (alone.length > 0) core.notice = { key: 'companion.removedWith', vars: { count: alone.length } };
    } else {
      // A seat that is shown as taken is not asked for, and the buyer is told. But a seat of a new hold that nobody
      // answered may be the buyer's own, held by a hold the picker cannot see: it is asked for, whatever the
      // documents say, and the service's answer decides.
      if (shownAsTaken(seatId, ref.sectionId)) {
        core.notice = codeMessage('SEAT_NOT_AVAILABLE');
        core.publish();
        return;
      }
      // The most seats and places together, at every moment of the order the requests are sent in. A wheelchair
      // space that waits to be given up behind the other of its row is still held while this seat is added, and
      // counts until it is gone. So does a place that is being given up: seats are sent before places.
      if (wanted.count + 1 + queue.heldBack(core.held, core.staying) + queue.placesCount(core.heldPlaces, true) > core.state.maxSeats) {
        core.notice = { key: 'limit.max', vars: { max: core.state.maxSeats } };
        core.publish();
        return;
      }
      if (options.oneCategoryPerHold === true && otherCategory(ref)) {
        core.notice = { key: 'limit.category' };
        core.publish();
        return;
      }
      // A companion seat is taken with a wheelchair space of its row or table that the buyer wants: one they hold, or
      // one on its way. A space that was only asked about is not wanted.
      const spaces = reserved && isCompanion(ref.seat) ? wheelchairSpacesBeside(ref) : undefined;
      if (spaces !== undefined && !spaces.some((space) => wanted.seats.has(space))) {
        // The buyer is told to choose the space first, but where none of them is free to choose: a row is one
        // section's, so its spaces are shown as taken where this seat's section says so.
        const noneFree = spaces.every((space) => shownAsTaken(space, ref.sectionId));
        core.notice = { key: noneFree ? 'companion.noWheelchairFree' : 'companion.needsWheelchair' };
        core.publish();
        return;
      }
      // A wheelchair space is asked about before it is sent, until the buyer has said once what it is for. Last of
      // the checks: a question is asked only about a tap that would be sent. Frozen, as the state that hands it to every
      // view and to the host is: the buyer's yes holds the seat it names.
      if (reserved && isWheelchair(ref.seat) && !core.wheelchairConfirmed) {
        core.asking = Object.freeze({ kind: 'wheelchair', seatId });
        core.publish();
        return;
      }
      // The host's own question comes after the picker's, and only while such seats are kept: on a map that lets them
      // go the seat is on sale to everyone, and a tap on it says nothing about the buyer.
      if (reserved && (isWheelchair(ref.seat) || isCompanion(ref.seat)) && hostAsks()) {
        // As for the buyer's yes, the host's is not taken for a tap that gives the seat up.
        askHost(Object.freeze({ kind: 'seat', seatId, flags: ref.seat.flags, rule: core.state.accessibleSeats }), () => {
          if (!queue.wants(seatId, core.held)) tap(seatId);
        });
        return;
      }
      queue.toggle(seatId, core.held);
    }
    core.pump();
  }

  function acceptConfirmation(): void {
    const asked = core.asking;
    if (asked === null) return;
    core.asking = null;
    core.wheelchairConfirmed = true;
    // The yes is held to what is so now: the seat is tapped again, with every check a tap meets but this question.
    // Where the seat has become the buyer's meanwhile, in another window, there is nothing to add, and the yes is
    // not taken for a tap that gives the seat up.
    if (!queue.wants(asked.seatId, core.held)) tap(asked.seatId);
    core.publish();
  }

  function declineConfirmation(): void {
    giveWay();
  }

  function requestBestAvailable(category: string, quantity: number, accessible?: { wheelchair: number }): void {
    giveWay();
    if (!choosing()) return;
    const map = core.state.map;
    // How many of them are to be wheelchair spaces, where that was said: a whole number from 1 to the quantity.
    const asksSpaces = accessible !== undefined;
    const spaces: unknown = asksSpaces && typeof accessible === 'object' && accessible !== null ? accessible.wheelchair : undefined;
    if (map === null || typeof category !== 'string' || !own(map.categories, category) || !isWhole(quantity, 1) || (asksSpaces && (!isWhole(spaces, 1) || spaces > quantity))) {
      core.publish();
      return;
    }
    // It is sent last, after every seat and place that waits to go has gone: it is held to what there will be then.
    if (wantedOf(queue, core.held).count + quantity + queue.placesCount(core.heldPlaces, false) > core.state.maxSeats) {
      core.notice = { key: 'limit.max', vars: { max: core.state.maxSeats } };
      core.publish();
      return;
    }
    // Asking for wheelchair spaces says something about the buyer whatever the rule of the event is: the host is asked
    // under both.
    if (isWhole(spaces, 1) && hostAsks()) {
      // Made again with the number the host was asked about: the caller may have changed its own object since.
      askHost(Object.freeze({ kind: 'bestAvailable', category, quantity, wheelchair: spaces }), () => requestBestAvailable(category, quantity, { wheelchair: spaces }));
      return;
    }
    queue.askBest(category, quantity, isWhole(spaces, 1) ? spaces : undefined);
    core.pump();
  }

  function requestPlaces(area: string, quantity: number): void {
    giveWay();
    if (!choosing()) return;
    if (typeof area !== 'string' || places.get(area)?.kind !== 'area' || !isWhole(quantity, 0)) {
      core.publish();
      return;
    }
    // Places count with the seats. More places than are held are sent after the seats, so they are held to the
    // seats the buyer wants, with the places of other areas; fewer are never refused.
    if (quantity > (core.heldPlaces.get(area) ?? 0) && wantedOf(queue, core.held).count + queue.placesCount(core.heldPlaces, true, area) + quantity > core.state.maxSeats) {
      core.notice = { key: 'limit.max', vars: { max: core.state.maxSeats } };
      core.publish();
      return;
    }
    // The number wanted in all: the queue sends the difference, and for the same number again it sends nothing.
    queue.setPlaces(area, quantity);
    core.pump();
  }

  function releaseHold(): Promise<boolean> {
    if (mode === 'view') return Promise.resolve(false);
    giveWay();
    core.notice = null;
    // Everything that waits to be sent is dropped. A write in flight is let land, and what it made is released.
    queue.clearAdditions(NO_PLACES);
    if (core.state.hold === null && core.flight === undefined && core.sync === undefined) {
      // No hold, none on its way, and none that is still to be read: there is nothing to release. It was asked all
      // the same, and is counted: a look for the live hold that was given up before, and answers after this, is older
      // than this answer and does not bring a hold after it.
      core.holdSends += 1;
      queue.clear(core.held);
      core.pump();
      return Promise.resolve(true);
    }
    core.releaseAsked = true;
    // Where the buyer's live hold is still being looked for, it is looked for at once.
    if (core.sync !== undefined && core.sync.holdId === null) core.unpark();
    const done = new Promise<boolean>((resolve) => {
      releaseWaiters.push(resolve);
    });
    // A release waits behind a write that is in flight, and behind a wait the service asked for, like any other call.
    core.pump();
    return done;
  }

  function releaseOtherHold(): Promise<void> {
    if (mode === 'view' || core.state.otherHold === null) return Promise.resolve();
    core.notice = null;
    core.otherAsked = true;
    const done = new Promise<void>((resolve) => {
      otherWaiters.push(resolve);
    });
    core.pump();
    return done;
  }

  return { toggleSeat, acceptConfirmation, declineConfirmation, requestBestAvailable, requestPlaces, releaseHold, releaseOtherHold };
}
