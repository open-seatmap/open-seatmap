// The 3D view of the venue in a picker: the view between the map and the
// list of a picker that has a loader of `open-seatmap/venue3d`
// (`PickerOptions.venue3d`), on a device that can draw it (`probeVenueTier`).
//
// It is a view as the map is, made by the list's own code (`mountView`) with
// places of its own: so a tap in it is the view's act, said as a press in the
// list is, through every check of the store and the questions before an
// accessible seat, the wheelchair question in its foot and the host's own
// after it. Its frame holds, in order: a note for a keyboard and a screen
// reader, unseen; the bar, where a picker puts its switch, with Best
// available seats at its end, which opens the best-available form in a
// popover as the map's does (`best-pop.ts`); the slot of the host's element;
// the stage, where the view lies while it is shown; its foot, with the key;
// the popover; and the form of a standing area tapped.
//
// One `VenueView` for each picker, mounted from the module when it is first
// needed (the 3D view shown, or a host's panel given), and moved, never made
// again: into the frame with picking on while the 3D view is shown; into the
// host's panel with picking off while another view is shown and a panel is
// given; else out of the document. Its element is named and moves with its
// controls: the caption (from the seat, or the whole venue), the toggle
// between the two, the zoom buttons and the refit. The view is active only
// where it lies in the frame or a panel, while the document is shown.
//
// It follows the hold: a seat newly held is flown to; where the seat it shows
// leaves the hold, the most recent seat that remains, else the whole venue. A
// host's own View from your seat (`viewFromSeat`) flies it to a seat of the
// hold, the 3D view shown first where it is not, and holds nothing. A
// seat of a section the store has not read is one the view cannot build: the
// section is opened for it, and closed once the seat is no longer asked for.
// The caption names a seat only once the view says it shows one. A module that
// cannot be loaded, or a view that fails, is disposed, and the picker takes
// the 3D view away (`gone`), the hold as it was.

import type { PickerOptions, PickerState, PickerStore, Venue3dModule, VenueColours, VenueFailureCode, VenueStatus, VenueView, VenueWords } from '../api';
import type { MarkColours } from '../canvas/marks';
import { TAP_MS } from '../canvas/gestures';
import { flagBits } from '../canvas/seat-index';
import { isCoarse, touchAction } from '../canvas/touch';
import { applyTheme } from '../list/apply-theme';
import { createBestPop } from '../list/best-pop';
import { button, label, make, setText, show, type ListContext } from '../list/dom';
import { createAreaForm, type AreaForm } from '../list/forms';
import { KEY_MARKS, keyItem, takenByOthers } from '../list/key';
import { mountView, type MountedView } from '../list/list-view';
import type { Places } from '../list/section';
import { formatString } from '../strings';
import { defaultTheme, type PickerTheme } from '../theme';
import { captionOf, seatName, type SeatInfo } from '../words';
import { probeVenueTier } from './probe';

/** The colour of a chair whose category the theme gives none. */
const CHAIR_DEFAULT = '#D4D4D8';
/** How far a host's panel's own edges reach in over the view, in CSS pixels: the caption above, the toggle and the zoom below. */
const PANEL_INSETS = { top: 56, right: 12, bottom: 64, left: 12 };
/** The pitch a finger's tap on seats drawn too close zooms to, in CSS pixels. */
const ZOOM_PITCH_PX = 48;
const PHONE_WINDOW = '(max-width: 767.98px)';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';

/** What a picker does for a view it shows beside the map and the list. */
export interface ViewHooks {
  /** The view can no longer be shown: the picker takes its button away, and shows the map where it was shown. */
  gone: () => void;
  /**
   * The store's `openSection` and `closeSection` again, and nothing else of it, with a count of open sections of its
   * own in the picker's one count: a section opened through it stays open while the view closes the same section
   * through the store it was handed, and the other way round.
   */
  sections: SectionCalls;
}

/** The two calls of the store a 3D view's module makes: it opens and closes the sections it shows. */
export type SectionCalls = Pick<PickerStore, 'openSection' | 'closeSection'>;

/**
 * The store's `openSection` and `closeSection`, in a frozen object that holds nothing else: what a 3D view's module is
 * handed of the store, none of its acts, and no call of the module's own can be added to the object. A seat is held or
 * given up only through a tap the module tells, which meets every check of the store and both questions before an
 * accessible seat; a module runs in the page, and is code the host trusts. Each call is handed on with the section's
 * id alone, and gives nothing back.
 */
export function sectionCalls(store: SectionCalls): SectionCalls {
  return Object.freeze({
    openSection: (sectionId: string): void => {
      store.openSection(sectionId);
    },
    closeSection: (sectionId: string): void => {
      store.closeSection(sectionId);
    },
  });
}

/**
 * A picker's 3D view, with what only it has: the host's panel; the id of the note its button in the switch is
 * described by (`aria-describedby`), so that a buyer who presses it hears the note there; and `viewFrom`, which flies
 * the view to a seat of the hold, `seatId` or else the most recent, once `show` has shown the 3D view, and does nothing
 * (`show` not called) where there is no such seat or the view failed.
 */
export type VenueMounted = MountedView & { setPanel: (element: HTMLElement | null) => void; describedBy: string; viewFrom: ViewFrom };

/** What `viewFromSeat` asks of a picker's 3D view: a seat of the hold, or the most recent, and how to show the 3D view. */
export type ViewFrom = (seatId: string | undefined, show: () => void) => void;

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);

/** The button of the 3D view in the switch, and the view in its box: `undefined` where the picker has no loader, or the device cannot draw it. */
export const venueMaker = {
  name: (options: PickerOptions): string => formatString(options.strings, 'view.venue3d'),
  mount: (host: HTMLElement, store: PickerStore, options: PickerOptions, hooks: ViewHooks): VenueMounted | undefined => {
    const given = options.venue3d;
    if (typeof given !== 'object' || given === null || typeof given.load !== 'function') return undefined;
    const tier = probeVenueTier(host.ownerDocument, given);
    if (tier === 'off') return undefined;
    let setPanel: VenueMounted['setPanel'] = () => undefined;
    let viewFrom: ViewFrom = () => undefined;
    let describedBy = '';
    const mounted = mountView(
      host,
      store,
      options,
      (ctx, tap) => {
        const made = createVenue(ctx, tap, given.load.bind(given), tier, hooks);
        setPanel = made.setPanel;
        viewFrom = made.viewFrom;
        describedBy = made.note;
        return made.places;
      },
      'venue',
    );
    return { ...mounted, setPanel: (element) => setPanel(element), viewFrom: (seatId, shown) => viewFrom(seatId, shown), describedBy };
  },
};

function createVenue(ctx: ListContext, tap: (seatId: string) => void, load: () => Promise<Venue3dModule>, tier: 'full' | 'lite', hooks: ViewHooks): { places: Places; setPanel: (element: HTMLElement | null) => void; note: string; viewFrom: ViewFrom } {
  const { doc, store, options } = ctx;
  // What the module is handed of the store: its opens and closes of sections, counted as the view's, and no more.
  const moduleSections = sectionCalls(store);
  const win = doc.defaultView;
  const matches = (media: string): boolean => typeof win?.matchMedia === 'function' && win.matchMedia(media).matches;
  const clock = (): number => (typeof win?.performance?.now === 'function' ? win.performance.now() : Date.now());
  // Read once: a finger's tap on a seat focuses it, for the host to show, rather than choosing it; and whether the key
  // lists the categories, as the map's does.
  const touchPreview = options.touchPreview === true;
  const legendCategories = options.legendCategories !== false;
  const status = (next: VenueStatus, code?: VenueFailureCode): void => {
    if (code === undefined) options.onVenueStatus?.(next);
    else options.onVenueStatus?.(next, code);
  };

  // The frame.
  const element = make(doc, 'div', 'sp-venue');
  const note = label(doc, 'p', 'sp-visually-hidden sp-venue-note', ctx.text('venue3d.keyboardNote'));
  note.id = ctx.id();
  const bar = make(doc, 'div', 'sp-overlay');
  const barHome = make(doc, 'div', 'sp-overlay-start');
  const barEnd = make(doc, 'div', 'sp-overlay-end');
  const slot = make(doc, 'div', 'sp-overlay-slot');
  const stage = make(doc, 'div', 'sp-venue-stage');
  // Best available seats at the bar's end, and its popover over the stage, which ends above the stage's foot by the
  // bar's inset, as the map's does.
  const best = createBestPop(ctx, element, bar, stage, () => (matches(PHONE_WINDOW) ? 12 : 16));
  // A press on the stage closes it, as a press on the map's canvas closes the map's: the buyer has gone back to the venue.
  stage.addEventListener('pointerdown', () => best.set(false), { signal: ctx.signal });
  barEnd.append(best.opener);
  bar.append(barHome, barEnd);
  const foot = make(doc, 'div', 'sp-venue-foot');
  const legend = make(doc, 'ul', 'sp-legend', { 'aria-hidden': 'true' });
  foot.append(legend);
  const areaBox = make(doc, 'div', 'sp-venue-area');
  element.append(note, bar, slot, stage, foot, best.pop, areaBox);
  // The box: the view's element and its controls, which move together between the stage and the host's panel. It
  // carries the theme's custom properties itself, as the picker's container does: in a host's panel it is outside it.
  const box = make(doc, 'div', 'sp-list sp-venue-box');
  applyTheme(box, options.theme ?? {});
  const caption = make(doc, 'div', 'sp-venue-caption');
  const captionTitle = label(doc, 'p', 'sp-venue-caption-title', '');
  const captionLine = label(doc, 'p', 'sp-venue-caption-line', '');
  caption.append(captionTitle, captionLine);
  const controls = make(doc, 'div', 'sp-venue-controls');
  const toggle = button(ctx, 'sp-venue-toggle', '', () => {
    const seat = latest();
    if (mode === 'seat' || seat === undefined) look(null);
    else look(seat);
  });
  const refit = button(ctx, 'sp-venue-refit', ctx.text('venue3d.wholeVenue'), () => view?.refit());
  controls.append(toggle, button(ctx, 'sp-venue-zoom-in', ctx.text('map.zoomIn'), () => view?.zoom(1)), button(ctx, 'sp-venue-zoom-out', ctx.text('map.zoomOut'), () => view?.zoom(-1)), refit);
  // What the page makes of a colour, for the view: an element of the box's that is never seen.
  const probe = make(doc, 'span', 'sp-probe', { 'aria-hidden': 'true' });
  box.append(caption, controls, probe);
  stage.append(box);

  let view: VenueView | undefined;
  /** The module, come while the view lay nowhere: mounted where the view next lies, where the page resolves its colours. */
  let waiting: Venue3dModule | undefined;
  let state: PickerState | undefined;
  let held: ReadonlySet<string> = new Set();
  let loading = false;
  let failed = false;
  let gone = false;
  let readied = false;
  let ready = false;
  /** The 3D view is shown, and the host's panel. */
  let shown = false;
  let panel: HTMLElement | null = null;
  /** The camera, as the view last told it. */
  let mode: 'overview' | 'seat' = 'overview';
  let moved = false;
  /** The seat the view was asked to show, or `null` for the whole venue: kept apart from the camera, which goes to the seat only once the view has built it. */
  let viewed: string | null = null;
  /** The seat the view shows while its camera is at a seat: the one asked for once the view can build it, its section read, else the one before. */
  let atSeat: string | null = null;
  /** The section opened for the seat asked for, which the view cannot build until the store has read it. */
  let seatSection: string | undefined;
  /** The seats of the hold, the most recent last. */
  let order: string[] = [];
  /** The sections the cart asked to have read (`open`), closed at the end. */
  const asked = new Set<string>();
  let areaForm: { id: string; form: AreaForm } | undefined;
  /** The seat the view's last tap that focused one focused, and when, by the page's clock: a tap on it that soon after is a double tap's second. */
  let focusTap: { id: string; at: number } | undefined;
  /**
   * The seats and rows of the loaded chart and the level of each place, made again when the chart or a section comes;
   * and the bits of the flags of each level's seats known since the frame was made, or since the chart it has came:
   * the store forgets a section as the view closes it, which it does as its camera moves, and the key's flag marks
   * would come and go with it.
   */
  let learnedFrom: unknown[] = [];
  const seats = new Map<string, SeatInfo>();
  const rows = new Map<string, string>();
  const placeLevels = new Map<string, string>();
  const levelFlags = new Map<string, number>();
  let keyFrom: unknown[] = [];
  /**
   * The places a taken seat not of the buyer's hold has been known in since the frame was made, or since the chart it
   * has came (`takenByOthers`): the store forgets a section's taken seats as the view closes it, which it does as its
   * camera moves, and the key's Taken would come and go with them.
   */
  const takenKnown = new Set<string>();

  const latest = (): string | undefined => order[order.length - 1];
  const seatWords = (seatId: string): string | undefined => seatName(seatId, { state, held, seats, text: ctx.text, join: ctx.join });

  function learn(now: PickerState): void {
    const from = [now.index, now.sections];
    if (from.every((value, index) => value === learnedFrom[index])) return;
    // Another chart: what was known of the one before is not of it.
    if (now.index !== learnedFrom[0]) {
      levelFlags.clear();
      takenKnown.clear();
    }
    learnedFrom = from;
    seats.clear();
    rows.clear();
    placeLevels.clear();
    const flag = (levelId: string | undefined, bits: number): void => {
      if (levelId !== undefined) levelFlags.set(levelId, (levelFlags.get(levelId) ?? 0) | bits);
    };
    for (const level of now.index?.levels ?? []) {
      for (const section of level.sections ?? []) placeLevels.set(section.id, level.id);
      for (const table of level.tables ?? []) {
        placeLevels.set(table.id, level.id);
        for (const seat of table.seats) {
          seats.set(seat.id, { placeId: table.id, name: table.name, row: undefined, seat, place: table });
          flag(level.id, flagBits(seat.flags));
        }
      }
    }
    for (const [id, section] of Object.entries(now.sections)) {
      if (section === undefined) continue;
      const name = ctx.text('section.name', { name: section.name });
      for (const row of section.rows) {
        rows.set(row.id, row.label);
        for (const seat of row.seats) {
          seats.set(seat.id, { placeId: id, name, row, seat, place: section });
          flag(placeLevels.get(id), flagBits(seat.flags));
        }
      }
    }
  }

  /** A colour as the page computes it, through the probe, where the page reads it: a `var()` included. */
  function resolve(colour: string): string {
    if (!probe.isConnected || win === null) return colour;
    probe.style.color = '';
    probe.style.color = colour;
    if (probe.style.color === '') return colour;
    const computed = win.getComputedStyle(probe).color;
    probe.style.color = '';
    return computed !== '' ? computed : colour;
  }

  function marksNow(): MarkColours {
    const given: Partial<PickerTheme> = options.theme ?? {};
    const pick = (field: 'seatFree' | 'text' | 'background' | 'seatYours' | 'seatPending' | 'seatTaken' | 'seatTakenFill'): string => {
      const value: unknown = own(given, field) ? given[field] : undefined;
      return resolve(typeof value === 'string' && value.trim() !== '' ? value : defaultTheme[field]);
    };
    return { fill: pick('seatFree'), text: pick('text'), background: pick('background'), seatYours: pick('seatYours'), seatPending: pick('seatPending'), seatTaken: pick('seatTaken'), seatTakenFill: pick('seatTakenFill') };
  }

  function coloursNow(): VenueColours {
    const marks = marksNow();
    const chairs: Record<string, string> = {};
    const venue: unknown = options.theme?.venueColors;
    if (typeof venue === 'object' && venue !== null) for (const [id, colour] of Object.entries(venue)) if (typeof colour === 'string') chairs[id] = resolve(colour);
    return { chairs, chairDefault: CHAIR_DEFAULT, yours: marks.seatYours, marks };
  }

  const words: VenueWords = {
    caption: (placeId) => (state === undefined ? null : captionOf(placeId, state, options, ctx.text)),
    stage: (name) => name ?? ctx.text('map.stage'),
    yours: ctx.text('seat.yours'),
    row: (rowId) => rows.get(rowId) ?? '',
    tooltip: (seatId) => seatWords(seatId) ?? '',
  };

  /** Where the view lies: the frame while the 3D view is shown, else the host's panel, else nowhere. */
  const where = (): 'frame' | 'panel' | null => (shown ? 'frame' : panel !== null ? 'panel' : null);

  /** The bands of the frame the bar with the slot, and the foot, lie over, in CSS pixels. */
  function frameInsets(): { top: number; right: number; bottom: number; left: number } {
    const at = stage.getBoundingClientRect();
    const below = (part: HTMLElement): number => {
      const rect = part.getBoundingClientRect();
      return rect.height > 0 ? rect.bottom - at.top : 0;
    };
    const footRect = foot.getBoundingClientRect();
    const top = Math.max(0, Math.ceil(Math.max(below(bar), below(slot))));
    const bottom = footRect.height > 0 ? Math.max(0, Math.ceil(at.bottom - footRect.top)) : 0;
    return { top, right: 0, bottom, left: 0 };
  }

  /**
   * What the view is fitted inside in the frame, and above whose bottom the view from a seat first shows the stage's
   * front edge: the frame's bands, the bottom one reaching up to the top of the toggle and the zoom buttons, which lie
   * over the foot. Measured once the controls are placed over the foot's band.
   */
  function viewInsets(bands: { top: number; right: number; bottom: number; left: number }): { top: number; right: number; bottom: number; left: number } {
    const rect = controls.getBoundingClientRect();
    const over = rect.height > 0 ? Math.ceil(stage.getBoundingClientRect().bottom - rect.top) : 0;
    return { ...bands, bottom: Math.max(bands.bottom, over) };
  }

  /** Puts the box where the view lies, the view placed for it, and asks for the module where it is needed. */
  function place(): void {
    if (gone || failed) return;
    const at = where();
    if (at === 'panel' && panel !== null) {
      if (box.parentNode !== panel) panel.append(box);
    } else if (box.parentNode !== stage) stage.append(box);
    // The controls keep clear of the frame's bar and foot; in a panel, of nothing of the picker's.
    const insets = at === 'frame' ? frameInsets() : { top: 0, right: 0, bottom: 0, left: 0 };
    box.style.setProperty('--sp-venue-top', `${insets.top}px`);
    box.style.setProperty('--sp-venue-bottom', `${insets.bottom}px`);
    if (at !== null) need();
    openSeatSection();
    if (view === undefined) {
      // The module came while the view lay nowhere: it is mounted now, where it lies.
      if (at !== null && waiting !== undefined) mount(waiting);
      return;
    }
    if (at === 'frame') view.setPlacement({ preset: matches(PHONE_WINDOW) ? 'phone' : 'desktop', picking: true, insets: viewInsets(insets) });
    else if (at === 'panel') view.setPlacement({ preset: 'panel', picking: false, insets: { ...PANEL_INSETS } });
    activate();
  }

  /**
   * Opens the section of the seat the view is asked to show, where the view cannot build that seat yet, its section not
   * read: through the store's own count of it (`hooks.sections`), so that the view's closing the same section does not
   * close it, nor this the view's. Kept open while that seat is asked for and the view lies in the frame or a panel;
   * closed once it is not, and at the end.
   */
  function openSeatSection(): void {
    const placeId = viewed !== null && !gone && !failed && where() !== null ? state?.holdSections[viewed] : undefined;
    const wanted = placeId !== undefined && viewed !== null && (placeId === seatSection || !seats.has(viewed)) ? placeId : undefined;
    if (wanted === seatSection) return;
    if (seatSection !== undefined) hooks.sections.closeSection(seatSection);
    seatSection = wanted;
    if (wanted !== undefined) hooks.sections.openSection(wanted);
  }

  /** The seat the view shows once its camera is at a seat: the one asked for, as soon as the view can build it. */
  function track(): void {
    if (viewed === null) atSeat = null;
    else if (seats.has(viewed)) atSeat = viewed;
  }

  function activate(): void {
    view?.setActive(where() !== null && doc.visibilityState !== 'hidden');
  }

  function need(): void {
    if (loading) return;
    loading = true;
    status('loading');
    let loaded: Promise<Venue3dModule>;
    try {
      loaded = Promise.resolve(load());
    } catch {
      fail('LOAD_FAILED');
      return;
    }
    loaded.then(
      (module) => {
        if (gone || failed) return;
        // Mounted only where the view lies: in the frame or a panel, where the page resolves the colours it is handed.
        waiting = module;
        if (where() !== null) mount(module);
      },
      () => fail('LOAD_FAILED'),
    );
  }

  function mount(module: Venue3dModule): void {
    waiting = undefined;
    try {
      view = module.mountVenueView(box, moduleSections, {
        tier,
        colours: coloursNow(),
        words,
        reducedMotion: () => matches(REDUCED_MOTION),
        onSeatTap,
        onSeatHover: () => undefined,
        onAreaTap,
        onGroundTap,
        onCamera: (camera) => {
          // The buyer left the view from a seat (the Escape key, Home, the refit): the whole venue is shown, and no seat
          // is asked for. The whole venue told before the camera was at a seat (a first build without the seat asked
          // for, which the view flies to once it has built it) leaves the seat asked for.
          const left = camera.mode === 'overview' && mode === 'seat';
          const dropped = left && viewed !== null;
          if (left) {
            viewed = null;
            atSeat = null;
          }
          mode = camera.mode;
          moved = camera.moved;
          // A seat asked for that the view has not built yet, which it would fly to once built (its refit keeps it), is
          // dropped by the view too: the whole venue asked for, where the camera already goes, ends the wait and no more.
          if (dropped) view?.show('overview');
          openSeatSection();
          if (state !== undefined) drawKey(state);
          drawChrome();
        },
        onFailure: (code) => fail(code),
        onReady: () => {
          readied = true;
          tellReady();
        },
      });
    } catch {
      fail('LOAD_FAILED');
      return;
    }
    const shownView = view;
    shownView.element.setAttribute('role', 'img');
    shownView.element.setAttribute('aria-label', ctx.text('venue3d.description'));
    shownView.element.querySelector('canvas')?.setAttribute('aria-hidden', 'true');
    box.prepend(shownView.element);
    if (state !== undefined) shownView.update(state, held);
    if (viewed !== null) shownView.show('seat', viewed);
    place();
    tellReady();
  }

  /** The first frame is drawn: said once, and the view's element marked, which a host's style fades in. */
  function tellReady(): void {
    if (ready || !readied || view === undefined || failed) return;
    ready = true;
    view.element.setAttribute('data-ready', '');
    status('ready');
  }

  /**
   * The view can no longer be shown: it is disposed, said, and taken away; the hold is as it was. Not inside a call of
   * the view's own, but once it is done. Once: the first failure takes the view away, and the picker its view, which
   * ends this; one after the picker has ended says nothing.
   */
  function fail(code: VenueFailureCode): void {
    failed = true;
    void Promise.resolve().then(() => {
      if (gone) return;
      view?.dispose();
      view = undefined;
      waiting = undefined;
      box.remove();
      status('failed', code);
      hooks.gone();
    });
  }

  function onSeatTap(seatId: string, pointerType: string, pitchPx: number): void {
    // A tap in a host's panel, where picking is off, does nothing.
    if (!shown || failed) return;
    const action = touchAction({ pointerType, pitchPx, onSeat: true, touchPreview });
    if (action === 'toggle') tap(seatId);
    else if (action === 'focus') {
      const now = clock();
      if (seatId !== store.getState().focused) {
        focusTap = { id: seatId, at: now };
        store.focusSeat(seatId);
      }
      // A second tap on the seat with the focus takes it away, and the host's preview of it closes; unless it comes
      // within `TAP_MS` of the tap that gave the focus, as the second tap of a double tap does, which keeps it.
      else if (focusTap?.id !== seatId || now - focusTap.at >= TAP_MS) store.focusSeat(null);
    } else if (action === 'zoom') view?.zoomToPitch(seatId, ZOOM_PITCH_PX);
  }

  /** A tap on no seat and no standing area: a finger's takes the focus away, as on the map; a mouse's does nothing. */
  function onGroundTap(pointerType: string): void {
    // A tap in a host's panel, where picking is off, does nothing.
    if (!shown || failed) return;
    if (isCoarse(pointerType)) store.focusSeat(null);
  }

  function onAreaTap(areaId: string): void {
    if (!shown || failed) return;
    const area = (state?.index?.levels ?? []).flatMap((level) => level.areas ?? []).find((one) => one.id === areaId);
    if (area === undefined) return;
    if (areaForm?.id !== areaId) {
      areaForm = { id: areaId, form: createAreaForm(ctx, area, 'h2') };
      areaBox.replaceChildren(areaForm.form.element);
    }
    if (state !== undefined) areaForm.form.update(state);
  }

  /**
   * Asks the view for the view from a seat, or for the whole venue (`null`). The camera, and so the caption, follow
   * once the view says so (`onCamera`): a seat it has not built is flown to once it has, its section read.
   */
  function look(seatId: string | null): void {
    viewed = seatId;
    track();
    if (seatId === null) view?.show('overview');
    else view?.show('seat', seatId);
    openSeatSection();
    drawChrome();
  }

  /** A seat newly held is flown to; where the seat shown left the hold, the most recent that remains, else the whole venue. */
  function follow(now: ReadonlySet<string>): void {
    const fresh = [...now].filter((seatId) => !order.includes(seatId));
    order = [...order.filter((seatId) => now.has(seatId)), ...fresh];
    const newest = fresh[fresh.length - 1];
    if (newest !== undefined) look(newest);
    else if (viewed !== null && !now.has(viewed)) look(latest() ?? null);
  }

  /** What the cart says of a seat of the hold, its section, row and seat; else its name. */
  function heldWords(seatId: string): string {
    const seat = state?.hold?.seats.find((one) => one.seatId === seatId);
    if (seat === undefined) return seatWords(seatId) ?? '';
    const parts = [seat.row === undefined ? seat.section : ctx.text('section.name', { name: seat.section })];
    if (seat.row !== undefined) parts.push(ctx.text('row.name', { name: seat.row }));
    parts.push(ctx.text('seat.name', { name: seat.seat }));
    return ctx.join(parts);
  }

  function drawChrome(): void {
    const seat = mode === 'seat' ? atSeat : null;
    setText(captionTitle, ctx.text(seat === null ? 'venue3d.wholeVenue' : 'venue3d.fromSeat'));
    setText(captionLine, seat === null ? ctx.text('venue3d.dragHint') : heldWords(seat));
    show(toggle, latest() !== undefined);
    setText(toggle.firstElementChild as HTMLElement, ctx.text(mode === 'seat' ? 'venue3d.wholeVenue' : 'venue3d.fromSeat'));
    show(refit, moved);
  }

  /**
   * The key, in the frame's foot, as the map's: the marks of the levels the view shows (the shown level and those
   * under it over the whole venue, every level from a seat), as the view's plaques show them, the buyer's beside a
   * held chair, Taken once a seat of a place of those levels, not of the buyer's hold, has been known to be taken, and
   * each flag's mark once a seat of those levels with that flag has been known, so that the key does not change as the
   * view opens and closes places; then, unless the host draws them itself (`legendCategories`), each category with its
   * name and its price beside a chair in the colour the view draws its chairs.
   */
  function drawKey(now: PickerState): void {
    for (const [placeId, taken] of Object.entries(now.taken)) if (takenByOthers(taken, held, now.pending.add)) takenKnown.add(placeId);
    const levels = now.levels.map((level) => level.id);
    const at = levels.indexOf(now.level ?? '');
    const shownLevels = new Set(mode === 'seat' || at < 0 ? levels : levels.slice(0, at + 1));
    const shownPlace = (placeId: string): boolean => shownLevels.has(placeLevels.get(placeId) ?? '');
    const has = {
      taken: [...takenKnown].some(shownPlace),
      pending: now.pending.add.length > 0,
      flags: [...shownLevels].reduce((bits, levelId) => bits | (levelFlags.get(levelId) ?? 0), 0),
    };
    const from = [has.taken, has.pending, has.flags, probe.isConnected, now.map, now.categories];
    if (from.length === keyFrom.length && from.every((value, index) => value === keyFrom[index])) return;
    keyFrom = from;
    const colours = coloursNow();
    const items = KEY_MARKS.filter((mark) => mark.when(has)).map((mark) => {
      const item = keyItem(doc, mark.state, mark.flags, ctx.text(mark.key), colours.marks);
      if (mark.state === 'yours') item.prepend(chairSvg(colours.yours));
      return item;
    });
    for (const id of legendCategories ? Object.keys(now.map?.categories ?? {}) : []) {
      const known = now.categories[id];
      if (known?.name === undefined) continue;
      const item = make(doc, 'li', 'sp-legend-item');
      item.append(chairSvg(own(colours.chairs, id) ? (colours.chairs[id] ?? colours.chairDefault) : colours.chairDefault), label(doc, 'span', 'sp-legend-text', ctx.join(known.price === undefined ? [known.name] : [known.name, known.price])));
      items.push(item);
    }
    legend.replaceChildren(...items);
  }

  /** A held chair, 16 px square, in the buyer's colour: its seat, its back and its legs. */
  function chairSvg(colour: string): SVGSVGElement {
    const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('viewBox', '0 0 16 16');
    svg.setAttribute('width', '16');
    svg.setAttribute('height', '16');
    svg.setAttribute('class', 'sp-venue-chair');
    const path = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M4 2h8v7H4zM3 9h10v2H3zM4 11h1.5v4H4zM10.5 11H12v4h-1.5z');
    path.setAttribute('fill', colour);
    svg.append(path);
    return svg;
  }

  // Measured again as the frame's bar, slot and foot, the view's controls, and the box, change their size; and the
  // popover placed again. Best available seats with no box is a button a host's style took off the page (`keepOpener`).
  const Observer = win?.ResizeObserver;
  const observer =
    typeof Observer === 'function'
      ? new Observer((entries) => {
          for (const entry of entries) if (entry.target === best.opener) best.keepOpener(entry.contentRect);
          best.place();
          if (view === undefined) return;
          if (where() === 'frame') place();
          else view.resize();
        })
      : undefined;
  for (const part of [box, bar, slot, foot, controls, best.opener]) observer?.observe(part);
  doc.addEventListener('visibilitychange', activate, { signal: ctx.signal });
  if (typeof win?.matchMedia === 'function') win.matchMedia(PHONE_WINDOW).addEventListener?.('change', place, { signal: ctx.signal });
  ctx.signal.addEventListener(
    'abort',
    () => {
      gone = true;
      observer?.disconnect();
      view?.dispose();
      view = undefined;
      waiting = undefined;
      box.remove();
      for (const id of asked) store.closeSection(id);
      asked.clear();
      openSeatSection();
    },
    { once: true },
  );
  drawChrome();

  const places: Places = {
    element,
    update: (now, heldNow) => {
      if (areaForm !== undefined && now.index !== state?.index) {
        areaForm = undefined;
        areaBox.replaceChildren();
      }
      state = now;
      held = heldNow;
      learn(now);
      if (view !== undefined && !failed) view.update(now, heldNow);
      follow(heldNow);
      // The seat asked for, once its section is read, is the one the view flies to; and its section, once the store has
      // found it, is opened for it.
      track();
      openSeatSection();
      areaForm?.form.update(now);
      best.update(now, heldNow);
      drawKey(now);
      drawChrome();
    },
    seatName: seatWords,
    seatButton: () => undefined,
    // A seat of the hold in a section that is not loaded, to be removed: its section is read, and the view flies to it.
    open: (placeId) => {
      asked.add(placeId);
      store.openSection(placeId);
      const seat = [...order].reverse().find((seatId) => state?.holdSections[seatId] === placeId);
      if (seat !== undefined) look(seat);
    },
    // The section of the seat asked for is not among them: a store started again knows no seat's section until it has
    // found it again, and the seat's section is closed until then, and opened again once it is found (`update`).
    reopen: () => {
      for (const id of asked) store.openSection(id);
    },
    barHome,
    slot,
    bestHome: best.pop,
    openBest: best.openBest,
    bestOpen: best.isOpen,
    closeBest: () => best.set(false),
    setShown: (now) => {
      shown = now;
      // Hidden, the popover closes: shown again, the view opens with nothing over it.
      if (!now) best.set(false, false);
      place();
      if (now) keyFrom = [];
      if (now && state !== undefined) drawKey(state);
    },
  };
  return {
    places,
    setPanel: (next) => {
      if (next === panel) return;
      panel = next;
      place();
    },
    note: note.id,
    // A seat of the hold only, as the toggle's: the view follows the hold, and leaves a seat that is not in it.
    viewFrom: (seatId, showIt) => {
      const seat = seatId ?? latest();
      if (failed || seat === undefined || !order.includes(seat)) return;
      showIt();
      look(seat);
    },
  };
}
