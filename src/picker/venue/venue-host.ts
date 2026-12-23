// The 3D view of the venue in a picker: the view between the map and the
// list of a picker that has a loader of `open-seatmap/venue3d`
// (`PickerOptions.venue3d`), on a device that can draw it (`probeVenueTier`).
//
// It is a view as the map is, made by the list's own code (`mountView`) with
// places of its own: so a tap in it is the view's act, said as a press in the
// list is, through every check of the store and the questions before an
// accessible seat, the wheelchair question in its foot and the host's own
// after it. Its frame holds, in order: a note for a keyboard and a screen
// reader, unseen; the bar, where a picker puts its switch; the slot of the
// host's element; the stage, where the view lies while it is shown; and its
// foot, with the key. Then the best-available form, and the form of a
// standing area tapped.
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
// module that cannot be loaded, or a view that fails, is disposed, and the
// picker takes the 3D view away (`gone`), the hold as it was.

import type { PickerOptions, PickerState, PickerStore, Venue3dModule, VenueColours, VenueFailureCode, VenueStatus, VenueView, VenueWords } from '../api';
import type { MarkColours } from '../canvas/marks';
import { flagBits } from '../canvas/seat-index';
import { touchAction } from '../canvas/touch';
import { button, label, make, setText, show, type ListContext } from '../list/dom';
import { createAreaForm, type AreaForm } from '../list/forms';
import { KEY_MARKS, keyItem } from '../list/key';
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
}

/** A picker's 3D view, with what only it has: the host's panel. */
export type VenueMounted = MountedView & { setPanel: (element: HTMLElement | null) => void };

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
    const mounted = mountView(
      host,
      store,
      options,
      (ctx, tap) => {
        const made = createVenue(ctx, tap, given.load.bind(given), tier, hooks);
        setPanel = made.setPanel;
        return made.places;
      },
      'venue',
    );
    return { ...mounted, setPanel: (element) => setPanel(element) };
  },
};

function createVenue(ctx: ListContext, tap: (seatId: string) => void, load: () => Promise<Venue3dModule>, tier: 'full' | 'lite', hooks: ViewHooks): { places: Places; setPanel: (element: HTMLElement | null) => void } {
  const { doc, store, options } = ctx;
  const win = doc.defaultView;
  const matches = (media: string): boolean => typeof win?.matchMedia === 'function' && win.matchMedia(media).matches;
  // Read once: a finger's tap on a seat focuses it, for the host to show, rather than choosing it.
  const touchPreview = options.touchPreview === true;
  const status = (next: VenueStatus, code?: VenueFailureCode): void => {
    if (code === undefined) options.onVenueStatus?.(next);
    else options.onVenueStatus?.(next, code);
  };

  // The frame.
  const element = make(doc, 'div', 'sp-venue');
  const note = label(doc, 'p', 'sp-visually-hidden sp-venue-note', ctx.text('venue3d.keyboardNote'));
  const bar = make(doc, 'div', 'sp-overlay');
  const barHome = make(doc, 'div', 'sp-overlay-start');
  bar.append(barHome);
  const slot = make(doc, 'div', 'sp-overlay-slot');
  const stage = make(doc, 'div', 'sp-venue-stage');
  const foot = make(doc, 'div', 'sp-venue-foot');
  const legend = make(doc, 'ul', 'sp-legend', { 'aria-hidden': 'true' });
  foot.append(legend);
  const areaBox = make(doc, 'div', 'sp-venue-area');
  element.append(note, bar, slot, stage, foot, areaBox);
  // The box: the view's element and its controls, which move together between the stage and the host's panel.
  const box = make(doc, 'div', 'sp-list sp-venue-box');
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
  /** The camera, as the view last told it; the seat it shows, or `null` for the whole venue. */
  let mode: 'overview' | 'seat' = 'overview';
  let moved = false;
  let viewed: string | null = null;
  /** The seats of the hold, the most recent last. */
  let order: string[] = [];
  /** The sections the cart asked to have read (`open`), closed at the end. */
  const asked = new Set<string>();
  let areaForm: { id: string; form: AreaForm } | undefined;
  /** The seats and rows of the loaded chart, and the bits of their flags, made again when the chart or a section comes. */
  let learnedFrom: unknown[] = [];
  const seats = new Map<string, SeatInfo>();
  const rows = new Map<string, string>();
  let flags = 0;
  let keyFrom = '';

  const latest = (): string | undefined => order[order.length - 1];
  const seatWords = (seatId: string): string | undefined => seatName(seatId, { state, held, seats, text: ctx.text, join: ctx.join });

  function learn(now: PickerState): void {
    const from = [now.index, now.sections];
    if (from.every((value, index) => value === learnedFrom[index])) return;
    learnedFrom = from;
    seats.clear();
    rows.clear();
    flags = 0;
    for (const level of now.index?.levels ?? []) {
      for (const table of level.tables ?? []) {
        for (const seat of table.seats) {
          seats.set(seat.id, { placeId: table.id, name: table.name, row: undefined, seat, place: table });
          flags |= flagBits(seat.flags);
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
          flags |= flagBits(seat.flags);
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
    if (view === undefined) return;
    if (at === 'frame') view.setPlacement({ preset: matches(PHONE_WINDOW) ? 'phone' : 'desktop', picking: true, insets });
    else if (at === 'panel') view.setPlacement({ preset: 'panel', picking: false, insets: { ...PANEL_INSETS } });
    activate();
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
        if (!gone && !failed) mount(module);
      },
      () => fail('LOAD_FAILED'),
    );
  }

  function mount(module: Venue3dModule): void {
    try {
      view = module.mountVenueView(box, store, {
        tier,
        colours: coloursNow(),
        words,
        reducedMotion: () => matches(REDUCED_MOTION),
        onSeatTap,
        onSeatHover: () => undefined,
        onAreaTap,
        onCamera: (camera) => {
          mode = camera.mode;
          moved = camera.moved;
          // The buyer left the view from the seat (the Escape key, Home): the whole venue is what is shown.
          if (mode === 'overview') viewed = null;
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
    else if (action === 'focus') store.focusSeat(seatId);
    else if (action === 'zoom') view?.zoomToPitch(seatId, ZOOM_PITCH_PX);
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

  /** Flies to the view from a seat, or to the whole venue (`null`). */
  function look(seatId: string | null): void {
    viewed = seatId;
    mode = seatId === null ? 'overview' : 'seat';
    if (seatId === null) view?.show('overview');
    else view?.show('seat', seatId);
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
    const seat = mode === 'seat' ? viewed : null;
    setText(captionTitle, ctx.text(seat === null ? 'venue3d.wholeVenue' : 'venue3d.fromSeat'));
    setText(captionLine, seat === null ? ctx.text('venue3d.dragHint') : heldWords(seat));
    show(toggle, latest() !== undefined);
    setText(toggle.firstElementChild as HTMLElement, ctx.text(mode === 'seat' ? 'venue3d.wholeVenue' : 'venue3d.fromSeat'));
    show(refit, moved);
  }

  /** The key, in the frame's foot: the map's marks as the view's plaques show them, and the buyer's seat with a held chair. */
  function drawKey(now: PickerState): void {
    const has = { taken: Object.values(now.taken).some((taken) => taken.size > 0), pending: now.pending.add.length > 0, flags };
    const key = `${String(has.taken)} ${String(has.pending)} ${has.flags} ${String(probe.isConnected)}`;
    if (key === keyFrom) return;
    keyFrom = key;
    const marks = marksNow();
    legend.replaceChildren(
      ...KEY_MARKS.filter((mark) => mark.when(has)).map((mark) => {
        const item = keyItem(doc, mark.state, mark.flags, ctx.text(mark.key), marks);
        if (mark.state === 'yours') item.prepend(chairSvg(marks.seatYours));
        return item;
      }),
    );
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

  // Measured again as the frame's bar, slot and foot, and the box, change their size.
  const Observer = win?.ResizeObserver;
  const observer =
    typeof Observer === 'function'
      ? new Observer(() => {
          if (view === undefined) return;
          if (where() === 'frame') place();
          else view.resize();
        })
      : undefined;
  for (const part of [box, bar, slot, foot]) observer?.observe(part);
  doc.addEventListener('visibilitychange', activate, { signal: ctx.signal });
  if (typeof win?.matchMedia === 'function') win.matchMedia(PHONE_WINDOW).addEventListener?.('change', place, { signal: ctx.signal });
  ctx.signal.addEventListener(
    'abort',
    () => {
      gone = true;
      observer?.disconnect();
      view?.dispose();
      view = undefined;
      box.remove();
      for (const id of asked) store.closeSection(id);
      asked.clear();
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
      areaForm?.form.update(now);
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
    reopen: () => {
      for (const id of asked) store.openSection(id);
    },
    barHome,
    slot,
    setShown: (now) => {
      shown = now;
      place();
      if (now) keyFrom = '';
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
  };
}
