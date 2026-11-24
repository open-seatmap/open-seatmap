// What the buyer does: a tap on a seat, a request for the best seats, a
// number of places, giving a hold up. Each checks what may be asked now, says
// why when it may not, puts what is asked into the queue, and lets the flight
// go. `settle()` is in `owed-read.ts`; opening a section is `loader.ts`.

import type { Core } from './core';
import { wantedOf } from './hold-queue';
import { NO_PLACES, codeMessage, isWhole, own, type SeatRef } from './shared';

/** Makes the functions of this module on the core they share, and hands back those that another module calls: `store.ts` adds them to the core. Nothing runs here. */
export function actsPart(core: Core): Pick<Core, 'toggleSeat' | 'requestBestAvailable' | 'requestPlaces' | 'releaseHold' | 'releaseOtherHold'> {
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

  function toggleSeat(seatId: string): void {
    if (!choosing()) return;
    const ref = typeof seatId === 'string' ? refs.get(seatId) : undefined;
    // A seat the chart does not have, or of a section that is not loaded, is no seat to ask for.
    if (ref === undefined) {
      core.publish();
      return;
    }
    if (!queue.wants(seatId, core.held)) {
      // A seat that is shown as taken is not asked for, and the buyer is told. But a seat of a new hold that nobody
      // answered may be the buyer's own, held by a hold the picker cannot see: it is asked for, whatever the
      // documents say, and the service's answer decides.
      const perhapsMine = (unsure.get(seatId) ?? -Infinity) > deviceNow();
      const taken = !core.held.has(seatId) && !perhapsMine && (marks.has(seatId) || core.state.taken[ref.sectionId]?.has(seatId) === true);
      if (taken) {
        core.notice = codeMessage('SEAT_NOT_AVAILABLE');
        core.publish();
        return;
      }
      if (wantedOf(queue, core.held).count + 1 > core.state.maxSeats) {
        core.notice = { key: 'limit.max', vars: { max: core.state.maxSeats } };
        core.publish();
        return;
      }
      if (options.oneCategoryPerHold === true && otherCategory(ref)) {
        core.notice = { key: 'limit.category' };
        core.publish();
        return;
      }
    }
    queue.toggle(seatId, core.held);
    core.pump();
  }

  function requestBestAvailable(category: string, quantity: number): void {
    if (!choosing()) return;
    const map = core.state.map;
    if (map === null || typeof category !== 'string' || !own(map.categories, category) || !isWhole(quantity, 1)) {
      core.publish();
      return;
    }
    if (wantedOf(queue, core.held).count + quantity > core.state.maxSeats) {
      core.notice = { key: 'limit.max', vars: { max: core.state.maxSeats } };
      core.publish();
      return;
    }
    queue.askBest(category, quantity);
    core.pump();
  }

  function requestPlaces(area: string, quantity: number): void {
    if (!choosing()) return;
    if (typeof area !== 'string' || places.get(area)?.kind !== 'area' || !isWhole(quantity, 0)) {
      core.publish();
      return;
    }
    if (quantity > core.state.maxSeats) {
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

  return { toggleSeat, requestBestAvailable, requestPlaces, releaseHold, releaseOtherHold };
}
