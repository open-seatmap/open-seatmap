// The documents. Loading the map, the chart and availability at the start;
// the chart as the store keeps it (where every seat is, what is loaded);
// and the polls: availability, the map, the taken seats of a section that
// is open, with opening and closing one. At each poll the hold has its turn
// too, which is one call into `owed-read.ts`. This module makes no hold call
// and decides nothing about a hold.

import { splitChart, type ChartIndex, type Seat, type Section, type SectionDocument } from '../format/index';
import type { AdapterResult, MapDocument } from './adapter';
import { RESEND_DELAYS_MS, type PickerMessage, type PickerState } from './api';
import { actionFor } from './codes';
import type { Core } from './core';
import { UNREADABLE, readAvailabilityDocument, readChartIndex, readMapDocument, readRefusal, readSectionDocument, readSectionTakenDocument, record, saysIndex, type Refusal } from './documents';
import { MAP_EVERY, POLL_SECONDS, pollSecondsOf, sameFree, sectionChanged, type SectionSeen } from './polling';
import { NO_ANSWER, NO_SEATS, SECTION_TROUBLE, codeMessage, frozenAll, jsonOf, own, sameJson, valueOf, verdictOf, type Track, type Watch } from './shared';

/**
 * The least wait, in milliseconds, before the map, the chart and availability are asked for again after one of them
 * was answered `NOT_FOUND`: the event has no map yet, or not any more. The wait is the polling interval where that is
 * longer.
 */
const NOT_FOUND_AGAIN_MS = 5000;

/**
 * A seat as the store keeps it: frozen, with its flags, where it is read. The state hands the same seat to every view
 * and to the host, and the questions before an accessible seat are asked by its flags: none of them can write those.
 */
function kept(seat: Seat): Seat {
  if (seat.flags !== undefined) Object.freeze(seat.flags);
  return Object.freeze(seat);
}

/** Makes the functions of this module on the core they share, and hands back those that another module calls: `store.ts` adds them to the core. Nothing runs here. */
export function loaderPart(core: Core): Pick<Core, 'rebuildTaken' | 'load' | 'readAvailabilityNow' | 'readMapNow' | 'checkSections' | 'schedule' | 'openSection' | 'closeSection'> {
  const {
    adapter, cancel, deviceNow, forced, heldInfo, later, marks, noDocument, noSection, pause, places, pollMs, readDeadline, refs, sectionReads, sectionWaits, seen,
    track, troubles, unlocatable, watches, within,
  } = core;

  let sectionRead = 0;
  /**
   * The generation of the polled reads: one more at each `NOT_FOUND` that makes the map unavailable, after which no
   * poll is asked until a load has the three. An answer of a poll, or of a new chart, asked for in an earlier
   * generation is not taken: it is older than what the store has since, and a late `NOT_FOUND` would make a map that
   * came back unavailable again, or put off the store's own read.
   */
  let generation = 0;

  /**
   * Whether an answer asked for in generation `asked` is dropped: it is of an earlier one. Not a refusal that ends the
   * run: the service refuses this page whenever it was asked.
   */
  const stale = (asked: number, result: unknown): boolean =>
    asked !== generation && !(valueOf(result) === undefined && verdictOf(readRefusal(result).code) === 'stop');

  function addRefs(section: Section, levelId: string): void {
    for (const row of section.rows) for (const seat of row.seats) refs.set(seat.id, { sectionId: section.id, levelId, place: section, row, seat: kept(seat) });
  }

  /** What a chart answer is to the store: the index, with every section for a chart that came whole. */
  function modelOf(value: unknown): { index: ChartIndex; sections: SectionDocument[] | undefined } | undefined {
    if (saysIndex(value)) {
      // An index is of use only to an adapter that can read a section.
      const index = adapter.readChartSection === undefined ? undefined : readChartIndex(value);
      return index === undefined ? undefined : { index, sections: undefined };
    }
    try {
      // A whole chart is validated and split here, so that the store works on one model whichever way the chart came.
      const parts = splitChart(value);
      return { index: parts.index, sections: parts.sections };
    } catch {
      return undefined;
    }
  }

  function applyModel(model: { index: ChartIndex; sections: SectionDocument[] | undefined }, hash: string, also: Partial<PickerState> = {}): void {
    const { index } = model;
    core.loadedHash = hash;
    core.whole = model.sections !== undefined;
    refs.clear();
    places.clear();
    noDocument.clear();
    noSection.clear();
    heldInfo.clear();
    unlocatable.clear();
    core.locating += 1;
    core.searching = false;
    const sections = record<Section | undefined>();
    for (const level of index.levels) {
      for (const section of level.sections ?? []) places.set(section.id, { kind: 'section', levelId: level.id, name: section.name });
      for (const table of level.tables ?? []) {
        places.set(table.id, { kind: 'table', levelId: level.id, name: table.name });
        for (const seat of table.seats) refs.set(seat.id, { sectionId: table.id, levelId: level.id, place: table, row: undefined, seat: kept(seat) });
      }
      for (const area of level.areas ?? []) places.set(area.id, { kind: 'area', levelId: level.id, name: area.name });
    }
    for (const answer of model.sections ?? []) {
      sections[answer.section.id] = answer.section;
      addRefs(answer.section, answer.levelId);
    }
    // What was open stays open where the chart still has it, and is read again.
    const taken = record<ReadonlySet<string>>();
    for (const [id, watch] of [...watches]) {
      const place = places.get(id);
      if (place === undefined || place.kind === 'area') {
        watches.delete(id);
        continue;
      }
      watch.sentAt = -Infinity;
      if (!core.whole && place.kind === 'section') readSection(id);
    }
    const levels = index.levels.map((level) => ({ id: level.id, name: level.name }));
    const level = levels.some((entry) => entry.id === core.state.level) ? core.state.level : (levels[0]?.id ?? null);
    core.publish({ ...also, index, sections, taken, levels: sameJson(levels, core.state.levels) ? core.state.levels : levels, level });
    for (const [id, watch] of watches) readTaken(id, watch);
    core.locate();
  }

  /** The map names another chart than the one that is loaded: reads it. */
  function reloadChart(map: MapDocument): void {
    if (core.chartFlying || core.halted) return;
    core.chartFlying = true;
    const mine = core.run;
    const asked = generation;
    void within(readDeadline, () => adapter.readChart(map)).then((result) => {
      if (mine !== core.run) return;
      core.chartFlying = false;
      // A code ended the run while the chart was on its way (a hold call refused `ORIGIN_REFUSED`): nothing of it is
      // shown, and the sections that were open are not read again for it.
      if (core.ended !== undefined) return;
      if (stale(asked, result)) return;
      // Another chart again since: its own read follows at the next map.
      if (core.state.map?.chartHash !== map.chartHash) return;
      const got = valueOf(result);
      const model = got === undefined ? undefined : modelOf(got.value);
      if (model !== undefined) {
        applyModel(model, map.chartHash);
        return;
      }
      const code = got === undefined ? readRefusal(result).code : UNREADABLE;
      const verdict = verdictOf(code);
      if (verdict === 'later') return; // The next read of the map asks again.
      if (verdict === 'stop') core.halt(code);
      else if (verdict === 'unavailable') notYet(codeMessage(code));
      else core.unavailable(got === undefined ? codeMessage(code) : { key: 'status.unavailable' });
    });
  }

  /**
   * `NOT_FOUND` on the map, the chart or availability: the map is unavailable, as for any reason, but not for good.
   * The three are loaded again, from the map, once the larger of `NOT_FOUND_AGAIN_MS` and the polling interval has
   * passed, and again after each `NOT_FOUND`, until they are had: an event whose map is not there yet, or is between
   * two charts, is shown once it is. The wait is a timer of the store's, which stop() ends; a load waits for the
   * picker to be shown, as every read does. `map` is the map last read, whose `pollSeconds` the wait keeps: at the
   * start it is the one the load read, which is not the store's yet. A run that a code ended stays ended.
   */
  function notYet(message: PickerMessage, map: MapDocument | null = core.state.map): void {
    if (core.ended !== undefined) return;
    generation += 1;
    const mine = core.run;
    const wait = Math.max(NOT_FOUND_AGAIN_MS, pollSecondsOf(map?.pollSeconds) * 1000);
    // stop() clears every timer of the store, this one with them; a load of a run that has ended drops itself.
    const retry: NonNullable<typeof core.retry> = { timer: undefined, at: deviceNow() + wait };
    retry.timer = later(wait, () => {
      retry.timer = undefined;
      void load(mine);
    });
    core.unavailable(message, retry);
  }

  /**
   * Reads one section of a split chart, for a section that is open. `asked`: the section was opened, now or again,
   * and gets the three sends of any call; else the poll reads it again, with one send. A read that cannot be had for
   * a reason that may pass keeps the section open: its code is said as a document's is, beneath the answer to what
   * the buyer did, and the poll reads it again after the waits of the documents (2 s, 4 s, 8 s, 16 s, then every
   * 30 s), never sooner than a `retryAfterSec` the refusal named.
   */
  function readSection(id: string, asked = true): void {
    const place = places.get(id);
    const read = adapter.readChartSection;
    const map = core.state.map;
    if (place === undefined || read === undefined || map === null || noSection.has(id)) return;
    const mine = core.run;
    const number = (sectionRead += 1);
    sectionReads.set(id, number);
    const attempt = (sends: number): void => {
      void within(readDeadline, () => read.call(adapter, map, id)).then((result) => {
        // A section the buyer has left, or left and opened again since: this answer is not for it.
        if (mine !== core.run || sectionReads.get(id) !== number || !watches.has(id)) return;
        const got = valueOf(result);
        const answer = got === undefined ? undefined : readSectionDocument(got.value, id, place.levelId);
        if (answer !== undefined) {
          sectionReads.delete(id);
          sectionWaits.delete(id);
          troubles.delete(`${SECTION_TROUBLE}${id}`);
          addRefs(answer.section, answer.levelId);
          const sections = record<Section | undefined>();
          Object.assign(sections, core.state.sections);
          sections[id] = answer.section;
          core.publish({ sections });
          rebuildTaken(id);
          return;
        }
        const refusal: Refusal = got === undefined ? readRefusal(result) : { code: UNREADABLE };
        const code = refusal.code;
        const verdict = verdictOf(code);
        if (verdict === 'stop') {
          core.halt(code);
          return;
        }
        const wait = refusal.retryAfterSec === undefined ? undefined : refusal.retryAfterSec * 1000;
        // The three sends of a section that was opened; none sooner than the wait a refusal named.
        if (verdict === 'later' && asked && wait === undefined && sends <= RESEND_DELAYS_MS.length) {
          later(RESEND_DELAYS_MS[sends - 1] ?? 0, () => {
            // Not after a code that ended the run meanwhile: the store sends nothing again by itself then.
            if (mine === core.run && core.ended === undefined && sectionReads.get(id) === number && watches.has(id)) attempt(sends + 1);
          });
          return;
        }
        sectionReads.delete(id);
        if (verdict === 'later') {
          // It cannot be had now, for a reason that may pass: the section stays open. It is said as a document is that
          // cannot be read, and read again by the poll, less often each time.
          const before = sectionWaits.get(id);
          const tries = asked ? Math.max(before?.tries ?? 0, sends - 1) : (before?.tries ?? 0) + 1;
          sectionWaits.set(id, { tries, at: deviceNow() + Math.max(retryDelay(tries), wait ?? 0) });
          core.say(`${SECTION_TROUBLE}${id}`, codeMessage(code));
          return;
        }
        // It cannot be shown, and is closed: that is the answer to opening it. The buyer may open it again, but for a
        // section the service has no document of.
        core.notice = codeMessage(code);
        if (verdict === 'unavailable') noSection.add(id);
        closeSection(id);
        core.publish();
      });
    };
    attempt(1);
  }

  /**
   * Asks for a document, unless a read of it is in flight. `apply` is handed
   * the answer, when it was asked for and its number on the track, unless a
   * newer answer was applied before this one came. A read that takes longer
   * than the deadline is answered as one that got no answer, and no longer
   * stands in the way of the next one.
   */
  function ask(tracked: Track, call: () => Promise<AdapterResult<unknown>>, apply: (result: unknown, sentAt: number, number: number) => void): void {
    if (tracked.flying !== 0) return;
    const number = (tracked.sent += 1);
    const mine = core.run;
    const sentAt = deviceNow();
    tracked.flying = number;
    let came = false;
    const taken = (result: unknown): void => {
      if (mine !== core.run || number < tracked.applied) return;
      tracked.applied = number;
      apply(result, sentAt, number);
    };
    // At the deadline the read is what a read is that got no answer: counted, and asked for again. It stands in the
    // way of the next one no longer. Should its answer come after all, with no newer one applied, it is taken.
    const deadline = later(readDeadline, () => {
      if (tracked.flying === number) tracked.flying = 0;
      if (!came) taken(NO_ANSWER);
    });
    const arrived = (result: unknown): void => {
      came = true;
      cancel(deadline);
      if (tracked.flying === number) tracked.flying = 0;
      taken(result);
    };
    try {
      Promise.resolve(call()).then(arrived, () => arrived(NO_ANSWER));
    } catch {
      arrived(NO_ANSWER);
    }
  }

  /** A polled read got no document. The last one is kept, and the next poll asks again. */
  function pollFailed(source: string, tracked: Track, code: string): void {
    const verdict = verdictOf(code);
    if (verdict === 'unavailable') {
      notYet(codeMessage(code));
      return;
    }
    if (verdict === 'stop') {
      core.halt(code);
      return;
    }
    tracked.fails += 1;
    // An answer nobody can read is said at once. One that did not come, or met a busy service, is said when the third
    // in a row did: three sends, then the message. A fault of the service changes nothing that is shown.
    if (verdict === 'unknown' || (actionFor(code) === 'resend' && tracked.fails > RESEND_DELAYS_MS.length)) core.say(source, codeMessage(code));
  }

  function readAvailabilityNow(): void {
    const asked = generation;
    ask(core.availabilityTrack, () => adapter.readAvailability(), (result, _sentAt, number) => {
      if (stale(asked, result)) return;
      const got = valueOf(result);
      const answer = got === undefined ? undefined : readAvailabilityDocument(got.value);
      if (answer === undefined) {
        pollFailed('availability', core.availabilityTrack, got === undefined ? readRefusal(result).code : UNREADABLE);
        return;
      }
      core.availabilityTrack.fails = 0;
      troubles.delete('availability');
      applyAvailability(answer.sections);
      for (const watch of watches.values()) {
        if (watch.own === undefined || watch.own[1] >= number) continue;
        watch.seen = { free: watch.seen?.free ?? {}, v: watch.own[0] };
        watch.own = undefined;
      }
      checkSections();
    });
  }

  function applyAvailability(sections: Record<string, SectionSeen>): void {
    core.availability = sections;
    const before = core.state.free;
    const free = record<Record<string, number>>();
    const ids = Object.keys(sections);
    let same = Object.keys(before).length === ids.length;
    for (const id of ids) {
      const counts = sections[id]?.free ?? {};
      const old = own(before, id) ? before[id] : undefined;
      if (old !== undefined && sameFree(old, counts)) {
        free[id] = old;
      } else {
        free[id] = Object.assign(record<number>(), counts);
        same = false;
      }
    }
    core.publish(same ? {} : { free });
  }

  function readMapNow(): void {
    const asked = generation;
    ask(core.mapTrack, () => adapter.readMap(), (result, sentAt) => {
      if (stale(asked, result)) return;
      const got = valueOf(result);
      const answer = got === undefined ? undefined : readMapDocument(got.value);
      if (answer === undefined) {
        pollFailed('map', core.mapTrack, got === undefined ? readRefusal(result).code : UNREADABLE);
        return;
      }
      core.mapTrack.fails = 0;
      troubles.delete('map');
      applyMap(answer, sentAt);
    });
  }

  function applyMap(answer: MapDocument, sentAt: number): void {
    // After NOT_ON_SALE the map is believed again once it was read pollSeconds after the refusal: one read sooner
    // may be the document the refusal contradicted.
    if (core.notOnSaleAt !== undefined && sentAt >= core.notOnSaleAt + pollMs()) {
      core.notOnSaleAt = undefined;
      if (core.notice?.key === 'code.NOT_ON_SALE') core.notice = null;
    }
    // Compared as texts, and the new one written once: a map may carry a large overlay. A new one is frozen, as the
    // first is: the state hands it to every view and to the host, and the rule of accessible seats is read from it.
    const text = jsonOf(answer);
    const map = core.state.map !== null && text !== undefined && text === core.mapText ? core.state.map : frozenAll(answer);
    core.mapText = text;
    core.publish({ map });
    if (core.state.status === 'ready' && map.chartHash !== core.loadedHash) reloadChart(map);
  }

  const entryOf = (id: string): SectionSeen | undefined => (own(core.availability, id) ? core.availability[id] : undefined);

  /** The taken seats of a section as the picker shows them: what its document listed, but the seats given up, and the seats a refusal named. */
  function rebuildTaken(id: string): void {
    const watch = watches.get(id);
    if (watch === undefined) return;
    const set = new Set(watch.listed);
    for (const seat of watch.freed.keys()) set.delete(seat);
    // By the section the seat was in when it was marked: its section may not be loaded now.
    for (const [seat, marked] of marks) if ((marked.sectionId ?? refs.get(seat)?.sectionId) === id) set.add(seat);
    if (watch.listed === undefined && set.size === 0) return;
    const taken = record<ReadonlySet<string>>();
    Object.assign(taken, core.state.taken);
    taken[id] = set;
    core.publish({ taken });
  }

  function readTaken(id: string, watch: Watch): void {
    if (noDocument.has(id) || watch.track.flying !== 0) return;
    watch.sentAt = deviceNow();
    watch.seen = entryOf(id);
    watch.own = undefined;
    watch.again = false;
    const due = forced.get(id);
    if (due !== undefined && watch.sentAt >= due) forced.delete(id);
    ask(watch.track, () => adapter.readSectionTaken(id), (result, sentAt, number) => {
      // A section the buyer has left, or left and opened again: this answer is not for it.
      if (watches.get(id) !== watch) return;
      const got = valueOf(result);
      const answer = got === undefined ? undefined : readSectionTakenDocument(got.value);
      if (answer === undefined) {
        const code = got === undefined ? readRefusal(result).code : UNREADABLE;
        const verdict = verdictOf(code);
        if (verdict === 'unavailable') {
          // The section has no such document: nothing of it is taken, and it is not asked for again.
          noDocument.add(id);
          watch.listed = NO_SEATS;
          rebuildTaken(id);
        } else if (verdict === 'stop') {
          core.halt(code);
        } else if (verdict === 'later') {
          watch.again = true;
        } else {
          core.say('section', codeMessage(code));
        }
        return;
      }
      troubles.delete('section');
      watch.listed = new Set(answer.taken);
      // A seat given up after this document was asked for stays free: the document may be of while it was held.
      for (const [seat, asked] of watch.freed) if (asked < number) watch.freed.delete(seat);
      // The section's own v, which availability's is compared with once a read of availability sent after this answer
      // is answered: where a hold and its release bring availability's back to what it gave when this document was asked
      // for, the two differ, and the section is read again.
      watch.own = answer.v === undefined ? undefined : [answer.v, core.availabilityTrack.sent];
      // A seat a refusal named stays marked until a document that was asked for pollSeconds after the refusal: an
      // earlier one may be older than the refusal, and show the seat free.
      for (const [seat, marked] of marks) if (sentAt >= marked.at + pollMs() && (marked.sectionId ?? refs.get(seat)?.sectionId) === id) marks.delete(seat);
      rebuildTaken(id);
      core.publish();
    });
  }

  /**
   * Reads the taken seats of each open section that is due: never read, or
   * changed by what availability says, or named by a refusal pollSeconds
   * ago, or failed last time. And never sooner than pollSeconds after its
   * last read.
   */
  function checkSections(): void {
    if (!core.started || !core.visible || core.halted) return;
    const now = deviceNow();
    for (const [id, watch] of watches) {
      // An open section of a split chart whose seats could not be had yet, and that is not being read, is read again
      // with one send, once its wait is over.
      if (unread(id) && now >= (sectionWaits.get(id)?.at ?? -Infinity)) readSection(id, false);
      // Never sooner than pollSeconds after its last read by this device's clock, but where the clock was set back since.
      if (now >= watch.sentAt && now - watch.sentAt < pollMs()) continue;
      const due = forced.get(id);
      if (watch.sentAt === -Infinity || watch.again || (due !== undefined && now >= due) || sectionChanged(watch.seen, entryOf(id))) readTaken(id, watch);
    }
  }

  function schedule(): void {
    cancel(core.pollTimer);
    core.pollTimer = undefined;
    if (!core.started || !core.visible || core.halted || core.state.status !== 'ready') return;
    core.pollTimer = later(pollMs(), tick);
  }

  function tick(): void {
    core.pollTimer = undefined;
    core.ticks += 1;
    readAvailabilityNow();
    if (core.ticks % MAP_EVERY === 0) readMapNow();
    checkSections();
    // The hold has its turn: a read of it that is owed, and the slow read of one that is shown.
    core.atPoll();
    // The flags of seats that could not be found are asked for again.
    core.locate();
    schedule();
  }

  /** How long to wait before the documents are asked for again: the resends first, then the polling interval, doubled each time. */
  const retryDelay = (tries: number): number =>
    RESEND_DELAYS_MS[tries] ?? Math.min(POLL_SECONDS.max, POLL_SECONDS.fallback * 2 ** (tries - RESEND_DELAYS_MS.length)) * 1000;

  async function load(mine: number): Promise<void> {
    let map: MapDocument | undefined;
    let model: ReturnType<typeof modelOf>;
    let sections: Record<string, SectionSeen> | undefined;
    // The load is over after stop(), and after a code that ended the run while it waited: a hold call refused
    // `ORIGIN_REFUSED` meanwhile. Nothing it reads after that is shown, and it asks for nothing more.
    const over = (): boolean => mine !== core.run || core.ended !== undefined;
    for (let tries = 0; ; tries += 1) {
      await seen();
      if (over()) return;
      /** A code worth asking again for. */
      let again: string | undefined;
      /** Whether there is no map to show, and what to say. */
      let fatal: { code: string; message: PickerMessage } | undefined;
      // The first that is no passing trouble says why there is no map; a code that stops the run says it above all.
      const failed = (code: string, message: PickerMessage = codeMessage(code)): void => {
        const verdict = verdictOf(code);
        if (verdict === 'later') again = again ?? code;
        else if (fatal === undefined || (verdict === 'stop' && verdictOf(fatal.code) !== 'stop')) fatal = { code, message };
      };

      if (map === undefined) {
        const result = await within(readDeadline, () => adapter.readMap());
        if (over()) return;
        const got = valueOf(result);
        map = got === undefined ? undefined : readMapDocument(got.value);
        if (map === undefined) failed(got === undefined ? readRefusal(result).code : UNREADABLE);
      }
      if (map !== undefined) {
        const read = map;
        const [chart, free] = await Promise.all([
          model === undefined ? within(readDeadline, () => adapter.readChart(read)) : undefined,
          sections === undefined ? within(readDeadline, () => adapter.readAvailability()) : undefined,
        ]);
        if (over()) return;
        if (model === undefined) {
          const got = valueOf(chart);
          model = got === undefined ? undefined : modelOf(got.value);
          // A chart that is not a chart is no code of anybody's: the map is unavailable, and that is all there is to say.
          if (model === undefined) failed(got === undefined ? readRefusal(chart).code : UNREADABLE, got === undefined ? undefined : { key: 'status.unavailable' });
        }
        if (sections === undefined) {
          const got = valueOf(free);
          sections = got === undefined ? undefined : readAvailabilityDocument(got.value)?.sections;
          if (sections === undefined) failed(got === undefined ? readRefusal(free).code : UNREADABLE);
        }
      }

      const stop = fatal as { code: string; message: PickerMessage } | undefined;
      if (stop !== undefined) {
        const verdict = verdictOf(stop.code);
        if (verdict === 'stop') core.halt(stop.code);
        else if (verdict === 'unavailable') notYet(stop.message, map ?? core.state.map);
        else core.unavailable(stop.message);
        return;
      }
      if (map !== undefined && model !== undefined && sections !== undefined) {
        troubles.delete('load');
        // A load after NOT_FOUND that found all three: the map is no longer unavailable, and is polled again.
        core.halted = false;
        core.mapText = jsonOf(map);
        // Ready in one step: nobody is shown a map that is ready and has no chart or no counts. The map is frozen
        // first: the state hands it to every view and to the host, and the rule of accessible seats is read from it.
        applyAvailability(sections);
        applyModel(model, map.chartHash, { map: frozenAll(map), status: 'ready' });
        schedule();
        core.pump();
        return;
      }
      // Not there yet. After the third try in a row the buyer is told, and the store goes on asking, more slowly.
      const code = again as string | undefined;
      if (tries >= RESEND_DELAYS_MS.length && code !== undefined) core.say('load', codeMessage(code));
      // A chart that could not be had is asked for again by a map that is read again: the one read before may name
      // a chart that is no longer the event's.
      if (model === undefined) map = undefined;
      await pause(retryDelay(tries));
      if (over()) return;
    }
  }

  /** Whether a section of a split chart is open, has not been had, and is not being read: its read failed for a reason that may pass. */
  const unread = (id: string): boolean =>
    !core.whole && watches.has(id) && places.get(id)?.kind === 'section' && !own(core.state.sections, id) && !sectionReads.has(id) && !noSection.has(id);

  function openSection(sectionId: string): void {
    if (!core.started || core.state.status !== 'ready' || typeof sectionId !== 'string') return;
    if (watches.has(sectionId)) {
      // Opened again while its seats could not be had: they are asked for again at once.
      if (unread(sectionId)) readSection(sectionId);
      return;
    }
    const place = places.get(sectionId);
    // A standing area has no seats to show and no document of taken seats.
    if (place === undefined || place.kind === 'area') return;
    const watch: Watch = { track: track(), listed: undefined, freed: new Map(), seen: undefined, own: undefined, sentAt: -Infinity, again: false };
    watches.set(sectionId, watch);
    if (!core.whole && place.kind === 'section' && !own(core.state.sections, sectionId)) {
      if (noSection.has(sectionId)) {
        watches.delete(sectionId);
        return;
      }
      readSection(sectionId);
    }
    if (noDocument.has(sectionId)) {
      watch.listed = NO_SEATS;
      rebuildTaken(sectionId);
    } else {
      readTaken(sectionId, watch);
    }
  }

  function closeSection(sectionId: string): void {
    sectionWaits.delete(sectionId);
    const said = troubles.delete(`${SECTION_TROUBLE}${sectionId}`);
    if (!watches.delete(sectionId)) {
      if (said) core.publish();
      return;
    }
    sectionReads.delete(sectionId);
    const patch: Partial<PickerState> = {};
    if (own(core.state.taken, sectionId)) {
      const taken = record<ReadonlySet<string>>();
      for (const id of Object.keys(core.state.taken)) if (id !== sectionId) taken[id] = core.state.taken[id] ?? NO_SEATS;
      patch.taken = taken;
    }
    const section = core.state.sections[sectionId];
    if (!core.whole && section !== undefined) {
      // The seats of a split chart's section go with it. A seat of the hold keeps what the picker shows of it.
      for (const row of section.rows) {
        for (const seat of row.seats) {
          if (core.held.has(seat.id)) heldInfo.set(seat.id, { sectionId, levelId: refs.get(seat.id)?.levelId ?? '', flags: seat.flags });
          refs.delete(seat.id);
        }
      }
      const sections = record<Section | undefined>();
      for (const id of Object.keys(core.state.sections)) if (id !== sectionId) sections[id] = core.state.sections[id];
      patch.sections = sections;
    }
    core.publish(patch);
  }

  return { rebuildTaken, load, readAvailabilityNow, readMapNow, checkSections, schedule, openSection, closeSection };
}
