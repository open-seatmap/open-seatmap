// The store: the state a seat picker is drawn from, and the one place that
// talks to the seating service, through the adapter its host supplies. It
// reads the map, the chart and availability, reads them again at an
// interval, keeps the buyer's hold in step with their taps, counts the hold
// down by the service's clock, and does for every refusal what the table of
// codes says. It draws nothing and needs no framework and no document: it
// runs wherever JavaScript does.
//
// `docs/adapter.md` says what every document, call, field and code means.
// `docs/picker.md` says what the store does with them, in words.
//
// This file makes the store and wires its modules; it has the three methods
// that begin and end a run (`start`, `stop`, `setVisible`). The rest:
// `api.ts`, the public numbers and types; `core.ts`, what the modules share;
// `view.ts`, what is shown; `loader.ts`, the documents and the polls;
// `hold.ts`, the hold the store has; `owed-read.ts`, the read of the hold
// that is owed, and `settle()`; `flight.ts`, the one hold call in flight;
// `answers.ts`, what its answer does; `acts.ts`, what the buyer does.

import { actsPart } from './acts';
import { answersPart } from './answers';
import type { PickerOptions, PickerStore } from './api';
import { createCore, type Core, type CoreParts } from './core';
import { record } from './documents';
import { flightPart } from './flight';
import { holdPart } from './hold';
import { loaderPart } from './loader';
import { owedReadPart } from './owed-read';
import { SECTION_TROUBLE, STOPPED, isName, own } from './shared';
import { viewPart } from './view';

export { CURRENT_HOLD_DEADLINE_MS, HAND_OVER_MAX_AGE_SECONDS, HOLD_POLL_SECONDS, HOLD_POLL_SECONDS_MIN, MAX_WAIT_SECONDS, RATE_WAITS, READ_DEADLINE_MS, RESEND_DELAYS_MS, SettleError, WRITE_DEADLINE_MS } from './api';
export type { AccessibleRequest, CategoryText, PickerMessage, PickerOptions, PickerState, PickerStore, PickerView } from './api';

/**
 * Makes a store for one event. Nothing is read until `start()`.
 *
 * The store never throws at its host: an adapter that throws is answered as
 * an answer that did not come, and a callback or a subscriber of the host
 * that throws is not let stop it: what it threw is reported, by
 * `reportError` in a page and on the console elsewhere. Of its promises one may be rejected:
 * `settle()`, with a `SettleError`, when the hold cannot be confirmed.
 */
export function createPickerStore(options: PickerOptions): PickerStore {
  // The modules call each other through the core, so each is handed the core before the others have added to it.
  // That is safe because none of them calls anything while it is being wired: nothing runs until the host does.
  const core = createCore(options) as Core;
  // What the seven hand back, held together against the list of what the core is to have: a function that no module
  // hands back does not compile.
  const parts: CoreParts = { ...viewPart(core), ...loaderPart(core), ...holdPart(core), ...owedReadPart(core), ...flightPart(core), ...answersPart(core), ...actsPart(core) };
  Object.assign(core, parts);
  const {
    adapter, cancel, deviceNow, forced, heldInfo, listeners, marks, mode, noDocument, noSection, otherWaiters, places, queue, refs, releaseWaiters,
    sectionReads, sectionWaits, seers, timers, track, troubles, unlocatable, watches,
  } = core;

  function start(): void {
    if (core.started) return;
    core.started = true;
    core.run += 1;
    core.halted = false;
    core.ended = undefined;
    core.retry = undefined;
    core.ticks = 0;
    core.mapTrack = track();
    core.availabilityTrack = track();
    core.availability = record();
    core.chartFlying = false;
    core.loadedHash = undefined;
    core.mapText = undefined;
    refs.clear();
    places.clear();
    watches.clear();
    sectionReads.clear();
    sectionWaits.clear();
    noDocument.clear();
    noSection.clear();
    marks.clear();
    forced.clear();
    heldInfo.clear();
    unlocatable.clear();
    troubles.clear();
    core.notice = null;
    core.why = null;
    core.notOnSaleAt = undefined;
    // A limit a refusal gave is the service's for the buyer then: a new run learns it again.
    core.learnedMax = undefined;
    core.levelChosen = false;
    core.rateWaits = 0;
    core.ticksSinceHold = 0;
    queue.clear(core.held);
    core.levelFromHold = false;
    core.locating += 1;
    core.searching = false;
    if (mode === 'select') {
      if (core.sync !== undefined) {
        // A read that was owed when the store was stopped is owed still.
        core.unpark();
        core.sync.gated = true;
        if (core.sync.text !== undefined) troubles.set('hold', core.sync.text);
      } else if (core.state.hold !== null) {
        // The hold the store had before it was stopped: read again, to learn what became of it meanwhile.
        core.owe(core.state.hold.holdId, { gated: true });
      } else if (!core.resumed && isName(options.resumeHoldId)) {
        core.resumed = true;
        core.levelFromHold = true;
        core.owe(options.resumeHoldId, { quiet: true, gated: true, since: deviceNow() });
      } else {
        // No hold to resume. Where the adapter can say what the buyer's live hold is, it is asked once: another
        // window, or this page before it was loaded again, may have made one, and the first tap here would end it.
        core.levelFromHold = adapter.readCurrentHold !== undefined;
        core.owe(null, { quiet: true, soft: true, gated: true });
      }
    }
    core.publish({ status: 'loading', map: null, index: null, levels: [], level: null, sections: record(), free: record(), taken: record() });
    core.clock();
    void core.load(core.run);
  }

  function stop(): void {
    // A store that is stopped may still have a release or a settling in flight, begun after it was stopped: a second
    // stop() gives that up.
    if (!core.started && core.flight === undefined && timers.size === 0) return;
    core.started = false;
    core.run += 1;
    // The write in flight is given up. Whether the service carried it out, nobody will read here: the hold is to be
    // read before it is trusted again.
    const given = core.flight;
    core.flight?.controller?.abort();
    core.flight = undefined;
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    core.pollTimer = undefined;
    core.clockTimer = undefined;
    core.waitTimer = undefined;
    seers.length = 0;
    queue.clear(core.held);
    core.releaseAsked = false;
    core.otherAsked = false;
    // A question that was open is closed, the host's own too, and what the buyer said of a wheelchair space is said for
    // this run only, as the host's yes is.
    core.asking = null;
    core.wheelchairConfirmed = false;
    core.gating = null;
    core.hostAgreed = false;
    if (given !== undefined && given.op.kind !== 'read' && given.op.kind !== 'release-other') {
      if (core.state.hold !== null) core.owe(core.state.hold.holdId, { parked: 'act' });
      else core.unanswered(given);
    }
    if (core.sync !== undefined && core.sync.parked === false) core.sync.parked = 'act';
    // A section whose seats could not be had is read no more: nothing more is said of it.
    for (const source of [...troubles.keys()]) if (source.startsWith(SECTION_TROUBLE)) troubles.delete(source);
    // The store reads nothing more by itself: its timers are gone.
    core.retry = undefined;
    // The focus is of the run, and goes with it.
    core.publish({ focused: null });
    core.resolveAll(releaseWaiters, false);
    core.resolveAll(otherWaiters);
    core.tellWaiters();
    core.refuseSettlers(STOPPED);
  }

  function setVisible(next: boolean): void {
    const now = next !== false;
    if (now === core.visible) return;
    core.visible = now;
    if (!core.started) return;
    if (!core.visible) {
      cancel(core.pollTimer);
      core.pollTimer = undefined;
      return;
    }
    for (const resolve of seers.splice(0)) resolve();
    core.clock();
    // The hold may have ended or changed while nobody looked: it is read at once.
    if (core.state.hold !== null) core.owe(core.state.hold.holdId, { check: true });
    else if (core.sync !== undefined && core.sync.parked === 'poll') core.unpark();
    if (core.state.status === 'ready' && !core.halted) {
      // One read of each at once, and the interval begins again from now. The map too: the sale may have closed.
      core.readAvailabilityNow();
      core.readMapNow();
      core.checkSections();
      core.schedule();
    }
    core.pump();
  }

  return {
    getState: () => core.state,
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    start,
    stop,
    settle: core.settle,
    toggleSeat: core.toggleSeat,
    acceptConfirmation: core.acceptConfirmation,
    declineConfirmation: core.declineConfirmation,
    requestBestAvailable: core.requestBestAvailable,
    requestPlaces: core.requestPlaces,
    releaseHold: core.releaseHold,
    releaseOtherHold: core.releaseOtherHold,
    openSection: core.openSection,
    closeSection: core.closeSection,
    setLevel: (levelId) => {
      if (!core.state.levels.some((level) => level.id === levelId)) return;
      core.levelChosen = true;
      // Another level: the seat with the focus is not shown on it.
      core.publish(levelId === core.state.level ? { level: levelId } : { level: levelId, focused: null });
    },
    focusSeat: (seatId) => {
      // A seat the store can place: one of a section that is loaded, by the store's own lookup.
      if (seatId !== null && (typeof seatId !== 'string' || !refs.has(seatId))) return;
      core.publish({ focused: seatId });
    },
    setHighlight: (categoryId) => {
      if (categoryId !== null && (typeof categoryId !== 'string' || !own(core.state.categories, categoryId))) return;
      core.publish({ highlight: categoryId });
    },
    setBestAvailableOpen: (open) => core.publish({ bestAvailableOpen: open === true }),
    setVisible,
  };
}
