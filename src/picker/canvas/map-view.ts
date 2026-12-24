// The map mode of the picker: the chart drawn on a canvas, which a buyer
// drags with one finger, pinches with two, zooms with a wheel or the zoom
// buttons, and taps. Around it is everything else the list mode has, made by
// the list's own code (`mountView`): the status region and its notices, the
// question before a wheelchair space is held, the other hold in payment, the
// cart and the best-available form. So both modes show the same cart, the
// same time left and the same messages, from one store, and a tap on the map
// is said as a press in the list is.
//
// A tap is taken by how the place under it is drawn:
//
//   drawn whole   the map zooms to the place and opens it, and says its name
//                 and what is free in it
//   dots, seats   by the rule of `touch.ts`, at the pitch of the place: a
//   and ground    mouse zooms in about the tap to a pitch of 20 CSS pixels
//                 below it, and else a click on a seat is the store's
//                 `toggleSeat`; a finger or a pen zooms in about the tap to a
//                 pitch of 44 below that, and never chooses a seat there; from
//                 44 a tap on a seat focuses it (`focusSeat`) where the host
//                 asked for `touchPreview`, or takes the focus away where the
//                 seat has it (but for the second tap of a double tap, which
//                 keeps it), and else chooses it, and a tap off every seat
//                 takes the focus away. The ground is taken at the level's
//                 pitch
//   standing area its name and what is free are said, and the list's form for
//                 a number of its places is shown under the map
//
// The frame: the canvas, with one bar inside its top edge (the level switch
// at its start; Best available seats at its end with every pointer, which
// opens the best-available form in a popover, and after it the fit button
// with a coarse pointer, once the map is zoomed), a slot under the bar for a
// host's own element, and a foot inside its bottom edge: the line of words,
// the key, and with a fine pointer the zoom buttons. The popover is never
// open without its button: it closes when the button leaves the page and
// when the map is hidden. While there is no map to choose from, the button
// is `aria-disabled` and opens nothing. A fit and a zoom to a place keep the
// map between the band the bar and the slot take at the top and the one the
// foot takes at the bottom, as they measure, and the map's element carries
// the two (`data-band-top`, `data-band-bottom`).
//
// Words, not only pixels: the canvas is hidden from a screen reader, and
// what the map tells by its marks is told in words too. A tapped seat's
// section, row and seat, a tapped place's name and what is free in it, are
// said in the status region and shown on the line in the foot, whose row is
// kept with no words, so that what it says never moves the map; the seat
// under a mouse is shown there too. The line also names the place in the
// middle of the map once the map is moved at the dots and seats levels, for
// a screen reader, which hears nothing of the captions the canvas draws over
// the plates there. The words are `words.ts`'s, and so are the captions the
// draw is handed: the canvas writes no word of its own. The key draws each
// mark the shown level has as the canvas draws it (`../list/key.ts`), with its
// words, and then each category with its colour, name and price.
//
// The store's focused seat is drawn with the focused mark, and the seat under
// a mouse with the hover ring. The store's highlighted category is drawn as
// the renderer dims the others, eased in and out over `HIGHLIGHT_MS` by the
// strength the draw is handed (from one category to another, the first out
// and the next in, half of it each), and at once with reduced motion.
//
// Sections on demand: a place that meets the canvas at the dots level or
// finer is opened in the store, and one that leaves is closed. The map draws
// a place's seats from the store's `taken` of the moment and keeps no copy of
// it: a section the store has closed has no entry there, so it is drawn whole
// until it is opened and read again, and no seat is ever shown free from a
// set the store no longer keeps current. So that a place does not go and come
// back while a buyer drags the map about, an open place is kept open while
// it meets the canvas grown by half its size on every side, and while its
// pitch is no less than 0.9 of the dots threshold; and it is opened only when
// it meets the canvas itself, at the threshold or finer. The places of a
// level that is not shown, and every place while the map is not shown, are
// closed.
//
// Drawing: a frame is drawn on `requestAnimationFrame` only when something
// drawn changed, one draw a frame at most. What the draw is handed of the
// store is made when the store changes, not at each frame. Each level has a
// viewport of its own, fitted the first time the level is shown and kept
// from then on, also when a section read later widens the level; while the
// buyer has not moved it, a new size of the canvas fits it again. The
// canvas's backing store is the size of its box at the ratio the device has,
// which `draw` is handed. Under forced colours the map is drawn in the
// system's colours without the colours of categories; every colour of the
// theme, and its font, is resolved by the page before it is handed to `draw`.

import type { SeatFlag, Section } from '../../format/index';
import type { PickerOptions, PickerState, PickerStore } from '../api';
import { button, label, make, setAttribute, setText, show, type ListContext } from '../list/dom';
import { createAreaForm, type AreaForm } from '../list/forms';
import { KEY_MARKS, keyItem, type KeyFacts } from '../list/key';
import { mountView, type MountedView } from '../list/list-view';
import { knownStatus, type Places } from '../list/section';
import { defaultTheme, type PickerTheme } from '../theme';
import { captionOf, freeWords, placeWords, seatName as seatWords, type SeatInfo, type Words } from '../words';
import { TAP_MS, createGestures, zoomAbout } from './gestures';
import { TAP_ZOOM_PITCH_PX, TOUCH_SEAT_PX, isCoarse, touchAction } from './touch';
import { DOTS_FROM_PX, LOD_HYSTERESIS, detailOf, lodFor, numbersAt, type Lod } from './lod';
import type { MarkState } from './marks';
import { addSection, buildModel, type CanvasModel, type ModelArea, type ModelLevel, type ModelSection } from './model';
import { draw, type Caption, type DrawContext, type DrawState } from './renderer';
import { sectionAt, seatAt } from './seat-index';
import { seatStates } from './seat-states';
import { FIT_PADDING, MAP_LEAST, bandsWithin, fit, fitBelowLine, usable, viewRect, type Viewport } from './viewport';

/**
 * The most the map zooms in: a seat pitch of this many CSS pixels, at the level's pitch. Where that would draw a
 * place's seats less than `TOUCH_SEAT_PX` apart, the map zooms further, as far as draws the closest of them that far
 * apart, and at most `MAX_RAISE` times as far (`limitsOf`).
 */
export const MAX_PITCH_PX = 64;
/**
 * The most a place whose seats stand close raises the most zoom, as a multiple of `MAX_PITCH_PX`: a place drawn with
 * seats nearly on top of each other does not take the whole level that far in. Where even this zoom draws a place's
 * seats less than `TAP_ZOOM_PITCH_PX` apart, a click or a tap there only zooms, and the list chooses them; a finger or
 * a pen chooses none drawn less than `TOUCH_SEAT_PX` apart.
 */
const MAX_RAISE = 3;
/** The seat pitch a click of a mouse below it zooms in to, in CSS pixels (`touch.ts`). */
export { TAP_ZOOM_PITCH_PX };
/** How much a zoom button zooms. */
export const ZOOM_STEP = 2;
/** How long a zoom of a button or a tap takes, in milliseconds; with reduced motion it is a jump. */
export const ZOOM_MS = 250;
/**
 * How long a change of the highlighted category takes to draw, in milliseconds; with reduced motion it is at once.
 * From one category to another, the first goes out in half of it and the next comes in in the other half.
 */
export const HIGHLIGHT_MS = 160;
/** How far past a pitch a zoom aims, as a share of it: the arithmetic of a zoom rounds, and never lands it short. */
const AIM_PAST = 1 + 1e-12;
/**
 * The scale at which seats `pitch` apart, in chart units, are drawn `px` CSS pixels apart, or a hair more: a scale a
 * rounding short of it would draw them below `px`, where the tap rule reads a tap as one to zoom again.
 */
const scaleFor = (px: number, pitch: number): number => (px / pitch) * AIM_PAST;
/** How far round the canvas an open place is kept open, as a share of the canvas's size on each side. */
export const KEEP_OPEN = 0.5;
/** How much a tap zooms that comes while the map is still moving from a tap or a button, or just after a tap that zoomed. */
export const TAP_AGAIN_ZOOM = 2;
/** The least of the level a drag leaves on the canvas, as a share of the canvas's width and height. */
export const KEEP_IN_VIEW = 0.25;
/**
 * The room a fit and a zoom to a place keep between the bar over the canvas's
 * top (and what a host put under it) and the map, in CSS pixels: the bar's
 * inset, 16 px, and 12 px in a phone's window (`PHONE_WINDOW`).
 */
export const BAR_GAP_PX = 16;
export const BAR_GAP_PHONE_PX = 12;
/** The room between the bar's foot and the popover of the best-available form under it, in CSS pixels. */
const POP_GAP_PX = 8;
/**
 * The least the foot may take of the canvas, in CSS pixels, a row of buttons: it takes at most what the bar leaves of
 * the three quarters of the canvas that a fit gives the bands (`MAP_LEAST`), and never less than this.
 */
const FOOT_LEAST_PX = 44;

/** The colours of the theme, which the page resolves before a draw. */
const COLOUR_FIELDS = ['background', 'text', 'seatFree', 'seatTaken', 'seatYours', 'seatPending', 'sectionStroke', 'focusRing', 'textMuted', 'seatTakenFill', 'stageFill', 'stageText'] as const;
/** The theme under forced colours: the system's colours, which tell every state by shape. */
const SYSTEM_COLOURS: Pick<PickerTheme, (typeof COLOUR_FIELDS)[number]> = {
  background: 'Canvas',
  text: 'CanvasText',
  seatFree: 'CanvasText',
  seatTaken: 'GrayText',
  seatYours: 'Highlight',
  seatPending: 'Highlight',
  sectionStroke: 'CanvasText',
  focusRing: 'Highlight',
  textMuted: 'CanvasText',
  seatTakenFill: 'Canvas',
  stageFill: 'Canvas',
  stageText: 'CanvasText',
};
/** The least and the most of each number of the theme. */
const SEAT_RADIUS_RANGE = [0.2, 0.45] as const;
const PLATE_ALPHA_RANGE = [0, 0.3] as const;
/** A number of the theme: the one given, held to its range, or the default where what is given is no finite number. */
const numberIn = (value: unknown, fallback: number, [least, most]: readonly [number, number]): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(most, Math.max(least, value)) : fallback);
const FORCED_COLOURS = '(forced-colors: active)';
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
/** A window narrower than 768 CSS pixels, a phone's: the map is drawn at a phone's size there, its stage's label smaller. */
const PHONE_WINDOW = '(max-width: 767.98px)';
/** A mouse or a trackpad: the zoom buttons are in the foot. Else a finger's, and the bar's own fit button once zoomed. */
const FINE_POINTER = '(pointer: fine)';

const own = (object: object, key: string): boolean => Object.prototype.hasOwnProperty.call(object, key);
/** A number, or 0 where it is none: what a box of an element that is not laid out may answer. */
const finite = (value: number): number => (Number.isFinite(value) ? value : 0);
/** A computed length in CSS pixels, or no number where it is none (`none`, a share, a formula the browser kept). */
const pixels = (value: string): number => (/^-?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?px$/i.test(value) ? Number.parseFloat(value) : Number.NaN);
const record = <T>(): Record<string, T> => Object.create(null) as Record<string, T>;

/** What the line in the map's foot is about. */
type About = { kind: 'seat' | 'place' | 'area'; id: string };

/** A zoom of a button or a tap, on its way. */
interface Flight {
  level: string;
  from: Viewport;
  to: Viewport;
  touched: boolean;
  start: number | undefined;
}

/** What the store hands a draw, made when the store changes. */
type Inputs = Pick<DrawState, 'free' | 'taken' | 'yours' | 'pending' | 'releasing' | 'overlay'>;

/**
 * Draws the map mode of a store into `container`, and keeps it drawn as the
 * store changes: the canvas in its frame, with its bar, its foot and the key, and around it
 * what the list mode has but its places. `options` are the options the store
 * was made with. The answer unmounts it as `mountListView`'s does, and
 * closes every section the map opened. Where the page has no 2D context the
 * canvas is left blank; the words, the key and the cart are there all the
 * same.
 */
export function mountMapView(container: HTMLElement, store: PickerStore, options: PickerOptions): () => void {
  return mountMap(container, store, options).unmount;
}

/**
 * `mountMapView` for a picker that shows it beside other views: the view's
 * controller, whose `bar` is the start of the map's bar, where the picker
 * puts the switch of its views before the level switch, whose `slot` takes
 * the host's element, and whose `setShown(false)` closes the map's sections
 * and its popover while another view is shown.
 */
export function mountMap(container: HTMLElement, store: PickerStore, options: PickerOptions): MountedView {
  return mountView(container, store, options, createMap, 'map');
}

/** Whether a box `[minX, minY, maxX, maxY]` meets another. */
const boxMeets = (bounds: readonly number[], x0: number, y0: number, x1: number, y1: number): boolean =>
  !((bounds[2] as number) < x0 || (bounds[0] as number) > x1 || (bounds[3] as number) < y0 || (bounds[1] as number) > y1);

/** Whether a point lies inside a polygon of the format, by the even-odd rule. */
function inPolygon(points: readonly (readonly number[])[], x: number, y: number): boolean {
  let inside = false;
  for (let at = 0, before = points.length - 1; at < points.length; before = at, at += 1) {
    const [ax, ay] = points[at] as [number, number];
    const [bx, by] = points[before] as [number, number];
    if (ay > y !== by > y && x < ((bx - ax) * (y - ay)) / (by - ay) + ax) inside = !inside;
  }
  return inside;
}

function createMap(ctx: ListContext, tap: (seatId: string) => void): Places {
  const { doc, store, options } = ctx;
  const view = doc.defaultView;
  // Read once: a finger's tap on a seat focuses it, for the host to show, rather than choosing it.
  const touchPreview = options.touchPreview === true;

  const element = make(doc, 'div', 'sp-map');
  // The frame: the bar and the slot under it lie over the canvas's top, and the foot over its bottom (`picker.css`).
  const top = make(doc, 'div', 'sp-map-top');
  const overlay = make(doc, 'div', 'sp-overlay');
  const overlayStart = make(doc, 'div', 'sp-overlay-start');
  const overlayEnd = make(doc, 'div', 'sp-overlay-end');
  const levels = make(doc, 'div', 'sp-levels', { role: 'group', 'aria-label': ctx.text('level.switch') });
  levels.hidden = true;
  // A picker puts the switch of its views before it (`barHome`).
  overlayStart.append(levels);
  const popId = ctx.id();
  // Best available seats, with every pointer: the best-available form in a popover. With a coarse pointer the fit button
  // comes after it, once the map is zoomed. While there is no map to choose from it is `aria-disabled` (`showControls`),
  // and a press on it says why, as a press on any control that cannot act now does.
  const bestOpen = button(ctx, 'sp-best-open', ctx.text('best.heading'), () => {
    if (bestUsable()) setPopOpen(pop.hidden !== false);
    else ctx.act(() => undefined);
  });
  bestOpen.setAttribute('aria-expanded', 'false');
  bestOpen.setAttribute('aria-controls', popId);
  const barFit = button(ctx, 'sp-fit', ctx.text('map.fit'), () => fitLevel());
  barFit.hidden = true;
  overlayEnd.append(bestOpen, barFit);
  overlay.append(overlayStart, overlayEnd);
  // Empty here: a host's own element, under the bar, which a picker puts in it (`setOverlay`).
  const slot = make(doc, 'div', 'sp-overlay-slot');
  const stage = make(doc, 'div', 'sp-map-stage');
  const canvas = make(doc, 'canvas', 'sp-canvas', { 'aria-hidden': 'true' });
  stage.append(canvas);
  top.append(overlay, slot, stage);
  // The foot: the line, whose row is kept with no words (`picker.css`), the key, and the zoom buttons with a fine pointer.
  const foot = make(doc, 'div', 'sp-map-foot');
  const line = label(doc, 'p', 'sp-map-line', '');
  const legend = make(doc, 'ul', 'sp-legend');
  const zoom = make(doc, 'div', 'sp-zoom');
  const fitButton = button(ctx, 'sp-zoom-fit', ctx.text('map.fit'), () => fitLevel());
  zoom.append(
    button(ctx, 'sp-zoom-in', ctx.text('map.zoomIn'), () => zoomBy(ZOOM_STEP)),
    button(ctx, 'sp-zoom-out', ctx.text('map.zoomOut'), () => zoomBy(1 / ZOOM_STEP)),
    fitButton,
  );
  foot.append(line, legend, zoom);
  // The best-available form is put in it by the view (`bestHome`).
  const pop = make(doc, 'div', 'sp-best-pop', { id: popId });
  pop.hidden = true;
  // The Escape key in the popover, or on its button while it is open, closes it, and is the popover's: a host's own use
  // of the Escape key (a step back, say) leaves it alone, as the event says that it was taken.
  element.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || pop.hidden !== false || !(event.target instanceof Node) || !(pop.contains(event.target) || bestOpen.contains(event.target))) return;
      event.preventDefault();
      // From inside the popover the focus comes back to the button; pressed on the button, it stays there.
      setPopOpen(false);
    },
    { signal: ctx.signal },
  );
  // A browser drops the focus of a button that a style takes off the page on the page itself, in a task of its own that
  // can come before the observer's word of its box (`keepOpener`): a blur with no element after it, the button with no
  // box. The focus goes home then too. The same blur of a button still on the page (the window loses the focus, a press
  // on the page's ground) moves nothing.
  bestOpen.addEventListener(
    'blur',
    (event) => {
      if (event.relatedTarget === null && bestOpen.getClientRects().length === 0) openerGone(true);
    },
    { signal: ctx.signal },
  );
  // A request the form in the open popover sends: the seats held as it goes, before the form asks the store; and once
  // the form has asked, nothing on its way (a request refused at once, or none sent) is no request to wait for.
  pop.addEventListener(
    'submit',
    () => {
      if (pop.hidden === false) sent = { from: held, asking: true };
    },
    { capture: true, signal: ctx.signal },
  );
  pop.addEventListener(
    'submit',
    () => {
      if (sent === undefined) return;
      sent.asking = false;
      const now = store.getState();
      if (!now.busy && now.awaitingHost === null) sent = undefined;
    },
    { signal: ctx.signal },
  );
  const areaBox = make(doc, 'div', 'sp-map-area');
  // What the page makes of a colour or a font, for the canvas: an element of the map's that is never seen.
  const probe = make(doc, 'span', 'sp-probe', { 'aria-hidden': 'true' });
  element.append(top, foot, pop, areaBox, probe);

  let context: DrawContext | null = null;
  try {
    context = canvas.getContext('2d');
  } catch {
    context = null;
  }

  let state: PickerState | undefined;
  let held: ReadonlySet<string> = new Set();
  let model: CanvasModel | null = null;
  let modelFrom: unknown = null;
  let sectionsFrom: unknown;
  /** The level of each section and table, by id. */
  const levelOfPlace = new Map<string, string>();
  /** The sections whose seats are in the model, with the section they were read from. */
  const added = new Map<string, Section>();
  const seats = new Map<string, SeatInfo>();
  let inputs: Inputs = { free: {}, taken: {}, yours: new Set(), pending: new Set(), releasing: new Set() };
  /** Each level's viewport, and whether the buyer has moved it since it was fitted. */
  const views = new Map<string, { viewport: Viewport; touched: boolean }>();
  /** The level of detail each place of a level was drawn at in the last frame of it. */
  const lods = new Map<string, Record<string, Lod>>();
  /** Whether each place of a level was drawn with its seats' numbers in the last frame of it. */
  const numberedOf = new Map<string, Record<string, boolean>>();
  /** The captions of the places of the level shown, and what they were made from. */
  let captionsOf: { from: unknown[]; value: Record<string, Caption> } | undefined;
  /** The canvas's box in CSS pixels, and the ratio of its backing store to it. */
  let size = { width: 0, height: 0, ratio: 1 };
  let shown = true;
  /** The places the map opened in the store. */
  const opened = new Set<string>();
  /** The frame asked for: one is asked for when something drawn changed, and only then. */
  let frame: number | undefined;
  let gone = false;
  let flight: Flight | undefined;
  /** When the last tap that zoomed was, by the page's clock: a tap that soon after zooms again, and holds nothing. */
  let zoomedAt = -Infinity;
  /** The seat the map's last tap that focused one focused, and when, by the page's clock: a tap on it that soon after is a double tap's second. */
  let focusTap: { id: string; at: number } | undefined;
  /** The seat under a mouse, which the draw rings; none under a finger, and none off the canvas. */
  let hover: string | null = null;
  /** The highlighted category as it is drawn, and how strongly: eased toward the store's (`fade`). */
  let litCategory: string | null = null;
  let litStrength = 0;
  /** A change of the highlight on its way: from and to which strength, the frame it began at, and how long it takes. */
  let fade: { from: number; to: number; start: number | undefined; ms: number } | undefined;
  /** The level that was shown when the store last changed. */
  let shownLevel: string | undefined;
  /** The buyer moved the map since the last frame: the line names what is in its middle. */
  let moved = false;
  let about: About | undefined;
  let areaForm: { id: string; form: AreaForm } | undefined;
  const levelButtons = new Map<string, HTMLButtonElement>();
  let levelsFrom: unknown;
  let legendFrom: unknown[] = [];
  /** The key's entry for a seat on its way, while it has one: the bands are measured without it. */
  let keyPending: HTMLElement | undefined;
  /** The flags of the seats of each level the model has, made again when a section is added or the model made anew. */
  let flagsOf: { from: unknown; added: number; value: Map<string, number> } | undefined;
  let themeOf: { key: string; theme: PickerTheme } | undefined;
  // Read once: the key lists the categories after the marks, unless the host draws them itself.
  const legendCategories = options.legendCategories !== false;
  /**
   * The bands of the canvas a fit and a zoom to a place keep the map clear of, in whole CSS pixels, as last measured:
   * at a fit, a zoom to a place and a new size of the canvas, and when the observer says the bar, the slot, the key or
   * the zoom buttons changed their size. The draw keeps the stage's label and the captions below the top one. A frame,
   * and a change of the line's words, measure nothing.
   */
  let bands = { top: 0, bottom: 0 };
  /**
   * The height of the line that the bottom band counts: the line's as it was at the last fit, zoom to a place or new
   * size of the canvas. A measure for a new size of the bar, the slot, the key or the zoom buttons counts the line at
   * this height, so that the line's words move the map neither by themselves nor with any of those.
   */
  let lineShare = 0;
  /**
   * A request the form in the popover sent: the seats held as it went, and whether the form is still asking the store
   * for it. Until it is answered, the popover waits for its seats.
   */
  let sent: { from: ReadonlySet<string>; asking: boolean } | undefined;
  /**
   * Where a host opened the popover (`openBest`), the element that had the focus then, a button of the host's say, which
   * gets it back as the popover closes. None while the popover is closed, or where Best available seats opened it.
   */
  let popOpener: HTMLElement | null = null;
  /** Whether the observer last said that Best available seats has no box: a host's style hides it, for a button of its own. */
  let openHidden = false;
  let coloursOf: { from: unknown; key: string; value: Record<string, string> } | undefined;

  const forcedQuery = typeof view?.matchMedia === 'function' ? view.matchMedia(FORCED_COLOURS) : undefined;
  const reducedMotion = (): boolean => (typeof view?.matchMedia === 'function' ? view.matchMedia(REDUCED_MOTION).matches : false);
  const phoneQuery = typeof view?.matchMedia === 'function' ? view.matchMedia(PHONE_WINDOW) : undefined;
  const fineQuery = typeof view?.matchMedia === 'function' ? view.matchMedia(FINE_POINTER) : undefined;
  /** Whether the pointer is fine: a page that cannot say is taken as one, and shows every button. */
  const finePointer = (): boolean => fineQuery === undefined || fineQuery.matches;
  const clock = (): number => (typeof view?.performance?.now === 'function' ? view.performance.now() : Date.now());

  // ——— What is drawn: the model, the viewports, the frames.

  const currentLevel = (): ModelLevel | undefined => model?.levels.find((level) => level.id === state?.level) ?? model?.levels[0];

  /** The viewport of a level at the canvas's size: fitted the first time, and kept; `undefined` while the canvas has no size. */
  function viewOf(level: ModelLevel): Viewport | undefined {
    const { width, height } = size;
    if (!(width > 0) || !(height > 0)) return undefined;
    let entry = views.get(level.id);
    if (entry === undefined) {
      const measured = bandsNow();
      entry = { viewport: fitBelowLine(level, width, height, measured.top, measured.bottom), touched: false };
      views.set(level.id, entry);
    } else if (entry.viewport.width !== width || entry.viewport.height !== height) {
      // A new size: fitted again while the buyer has not moved the map, else the same middle at the same scale.
      const before = entry.viewport;
      const middleX = before.x + before.width / 2 / before.scale;
      const middleY = before.y + before.height / 2 / before.scale;
      entry.viewport = entry.touched ? { x: middleX - width / 2 / before.scale, y: middleY - height / 2 / before.scale, scale: before.scale, width, height } : refitted(level, width, height);
    }
    return entry.viewport;
  }

  /**
   * The bands of the canvas a fit and a zoom to a place keep the map clear
   * of, measured now, in whole CSS pixels (rounded up), from the canvas's
   * top: at the top, down to the foot of the bar, then the slot under it,
   * then the bar's inset (`BAR_GAP_PX`); at the bottom, the foot's height,
   * or as much of the canvas as the view's own foot lies over where that is
   * more. Kept for the draw, and set on the map's element. For a fit (`atFit`)
   * the foot counts as it is, the line in it as tall as its words make it;
   * else (a part of the frame changed its size) the line counts as it did at
   * the last fit, and the foot as tall as it would be with the line so, which
   * is never taller than its most height. The key's entry for a seat on its
   * way counts for nothing: it comes and goes with a request, and the foot
   * lies over the map by it meanwhile.
   */
  function bandsNow(atFit = true): { top: number; bottom: number } {
    const under = canvas.getBoundingClientRect();
    const gap = phoneQuery?.matches === true ? BAR_GAP_PHONE_PX : BAR_GAP_PX;
    const top = Math.ceil(Math.max(0, finite(overlay.getBoundingClientRect().bottom - under.top)) + Math.max(0, finite(slot.getBoundingClientRect().height)) + gap);
    // First the room the bar leaves the foot, which the foot's height then follows.
    keepFootRoom(size.height, top);
    // The foot without the entry of a seat on its way, laid out with it again once it is measured.
    const pendingEntry = keyPending;
    pendingEntry?.style.setProperty('display', 'none');
    const footHeight = Math.max(0, finite(foot.getBoundingClientRect().height));
    const lineHeight = Math.max(0, finite(line.getBoundingClientRect().height));
    let bottom = footHeight;
    if (atFit) lineShare = lineHeight;
    else {
      // What the foot scrolls past its cap, which a line of another height would change, where the foot is at its cap.
      const beyond = Math.max(0, finite(foot.scrollHeight - foot.clientHeight));
      const atShare = footHeight + beyond - (lineHeight - lineShare);
      bottom = Math.max(0, Math.min(beyond > 1 ? footHeight : Infinity, footMost(), atShare));
    }
    pendingEntry?.style.removeProperty('display');
    const viewFoot = element.parentElement?.querySelector(':scope > .sp-foot');
    if (viewFoot instanceof HTMLElement) {
      const over = viewFoot.getBoundingClientRect();
      if (over.height > 0 && under.height > 0) bottom = Math.max(bottom, finite(Math.min(under.bottom, over.bottom) - Math.max(under.top, over.top)));
    }
    bands = { top, bottom: Math.ceil(bottom) };
    setAttribute(element, 'data-band-top', String(bands.top));
    setAttribute(element, 'data-band-bottom', String(bands.bottom));
    return bands;
  }

  /**
   * The most of the canvas the foot takes, set on it for `picker.css`: what the band of the bar leaves of the three
   * quarters of the canvas that a fit gives the bands, so that the map keeps a quarter in sight between the two
   * whatever the size of text, the foot scrolling inside itself beyond it; and at least a row of buttons. Nothing while
   * the canvas has no height.
   */
  function keepFootRoom(height: number, top: number): void {
    if (height > 0) foot.style.setProperty('--sp-foot-room', `${Math.max(FOOT_LEAST_PX, Math.floor(height * (1 - MAP_LEAST) - top))}px`);
    else foot.style.removeProperty('--sp-foot-room');
  }

  /**
   * The most height the foot's style gives it, in pixels of its whole box: its `max-height`, with its padding and its
   * border where that height is of its content. None where the style gives no length in pixels.
   */
  function footMost(): number {
    if (view === null || !foot.isConnected) return Infinity;
    const style = view.getComputedStyle(foot);
    const most = pixels(style.maxHeight);
    if (!Number.isFinite(most)) return Infinity;
    if (style.boxSizing === 'border-box') return most;
    return most + finite(pixels(style.paddingTop)) + finite(pixels(style.paddingBottom)) + finite(pixels(style.borderTopWidth)) + finite(pixels(style.borderBottomWidth));
  }

  /**
   * The bar, the slot, the key or the zoom buttons changed their size: the bands are measured again, the line counted
   * as at the last fit, and a level the buyer has not moved is fitted to them again, as a new size of the canvas fits
   * it. A fit on its way goes on to the fit of these bands, from where it is: the bar's own fit button goes as the fit
   * begins, and the bar with it. One the buyer moved, and a zoom on its way, stay as they are.
   */
  function bandsChanged(): void {
    const before = bands;
    const now = bandsNow(false);
    placePop();
    if (now.top === before.top && now.bottom === before.bottom) return;
    const level = currentLevel();
    if (level !== undefined && size.width > 0 && size.height > 0) {
      const going = flight;
      if (going !== undefined) {
        if (going.level === level.id && !going.touched) {
          flight = { level: level.id, from: views.get(level.id)?.viewport ?? going.from, to: fitBelowLine(level, size.width, size.height, now.top, now.bottom), touched: false, start: undefined };
        }
      } else if (views.get(level.id)?.touched === false) views.set(level.id, { viewport: fitBelowLine(level, size.width, size.height, now.top, now.bottom), touched: false });
    }
    invalidate();
  }

  const refitted = (level: ModelLevel, width: number, height: number): Viewport => {
    const measured = bandsNow();
    return fitBelowLine(level, width, height, measured.top, measured.bottom);
  };

  /**
   * How far a level zooms: out to half its fit, in to a seat pitch of `MAX_PITCH_PX` at the level's pitch, and further
   * where that would draw a place's seats less than `TOUCH_SEAT_PX` apart: as far as draws the closest of them
   * `TOUCH_SEAT_PX` apart, where a finger chooses them, and no further, nor past `MAX_RAISE` times `MAX_PITCH_PX`.
   * The fit here is of the whole canvas, without the bands of the bar and the foot: what lies over the canvas comes
   * and goes, and the least zoom does not move with it.
   */
  function limitsOf(level: ModelLevel): { min: number; max: number } {
    const min = fit(level, size.width, size.height).scale / 2;
    let closest = level.pitch;
    for (const place of level.places) closest = Math.min(closest, place.pitch);
    const most = MAX_PITCH_PX / level.pitch;
    return { min, max: Math.max(min, most, Math.min(scaleFor(TOUCH_SEAT_PX, closest), MAX_RAISE * most)) };
  }

  /**
   * A level's viewport set, held so that a quarter of the canvas's width and
   * of its height still shows the level, or all of it where it is smaller:
   * the map cannot be dragged off the canvas.
   */
  function setViewport(level: ModelLevel, viewport: Viewport, touched = true): void {
    if (!usable(viewport)) return;
    const [minX, minY, maxX, maxY] = level.bounds;
    const spanX = viewport.width / viewport.scale;
    const spanY = viewport.height / viewport.scale;
    const keepX = Math.min(spanX * KEEP_IN_VIEW, maxX - minX);
    const keepY = Math.min(spanY * KEEP_IN_VIEW, maxY - minY);
    const x = Math.min(Math.max(viewport.x, minX + keepX - spanX), maxX - keepX);
    const y = Math.min(Math.max(viewport.y, minY + keepY - spanY), maxY - keepY);
    views.set(level.id, { viewport: x === viewport.x && y === viewport.y ? viewport : { ...viewport, x, y }, touched });
    invalidate();
  }

  /** Moves a level's viewport to `target`: in steps over `ZOOM_MS`, or at once with reduced motion. */
  function flyTo(level: ModelLevel, target: Viewport, touched = true): void {
    const from = viewOf(level);
    if (from === undefined || !usable(target)) return;
    if (reducedMotion()) {
      flight = undefined;
      setViewport(level, target, touched);
      return;
    }
    flight = { level: level.id, from, to: target, touched, start: undefined };
    invalidate();
  }

  /** A zoom on its way ends at its target, on its own level, at once. */
  function land(): void {
    const going = flight;
    if (going === undefined) return;
    flight = undefined;
    views.set(going.level, { viewport: going.to, touched: going.touched });
    invalidate();
  }

  function step(time: number): void {
    const going = flight;
    const level = currentLevel();
    if (going === undefined) return;
    if (level === undefined || level.id !== going.level) {
      flight = undefined;
      return;
    }
    going.start ??= time;
    const t = Math.min(1, Math.max(0, (time - going.start) / ZOOM_MS));
    if (t >= 1) {
      flight = undefined;
      views.set(level.id, { viewport: going.to, touched: going.touched });
      return;
    }
    const eased = 1 - (1 - t) ** 3;
    const { from, to } = going;
    const scale = from.scale * (to.scale / from.scale) ** eased;
    const middle = (viewport: Viewport): [number, number] => [viewport.x + viewport.width / 2 / viewport.scale, viewport.y + viewport.height / 2 / viewport.scale];
    const [fx, fy] = middle(from);
    const [tx, ty] = middle(to);
    const x = fx + (tx - fx) * eased;
    const y = fy + (ty - fy) * eased;
    views.set(level.id, { viewport: { x: x - to.width / 2 / scale, y: y - to.height / 2 / scale, scale, width: to.width, height: to.height }, touched: going.touched });
  }

  function invalidate(): void {
    if (frame === undefined && !gone && view !== null) frame = view.requestAnimationFrame(onFrame);
  }

  /**
   * The highlight's strength at a frame, as far between its two as the time since its change says. Gone out, the
   * store's category comes in from this frame over half of `HIGHLIGHT_MS`, where it is another; else none is drawn.
   */
  function fadeStep(time: number): void {
    const going = fade;
    if (going === undefined) return;
    going.start ??= time;
    const t = Math.min(1, Math.max(0, (time - going.start) / going.ms));
    litStrength = going.from + (going.to - going.from) * t;
    if (t < 1) return;
    fade = undefined;
    litStrength = going.to;
    if (litStrength > 0) return;
    const next = state?.highlight ?? null;
    if (next !== null && next !== litCategory) {
      litCategory = next;
      fade = { from: 0, to: 1, start: time, ms: HIGHLIGHT_MS / 2 };
    } else litCategory = null;
  }

  /**
   * The store's highlight changed. Its strength goes to full, or to none where the highlight ended, over
   * `HIGHLIGHT_MS`. From one category drawn to another, the one drawn goes out over half of it, and the next comes in
   * over the other half (`fadeStep`): one category is drawn at a time. At once with reduced motion, and at the first
   * state the map is handed.
   */
  function followHighlight(next: string | null, atOnce: boolean): void {
    if (atOnce || reducedMotion()) {
      fade = undefined;
      litCategory = next;
      litStrength = next === null ? 0 : 1;
    } else if (next !== null && litCategory !== null && next !== litCategory && litStrength > 0) {
      fade = { from: litStrength, to: 0, start: undefined, ms: HIGHLIGHT_MS / 2 };
    } else {
      if (next !== null) litCategory = next;
      fade = { from: litStrength, to: next === null ? 0 : 1, start: undefined, ms: HIGHLIGHT_MS };
    }
    invalidate();
  }

  function onFrame(time: number): void {
    frame = undefined;
    if (gone) return;
    if (flight !== undefined) step(time);
    if (fade !== undefined) fadeStep(time);
    paint();
    syncSections();
    // A zoom or a change of the highlight on its way asks for the next frame; nothing else does.
    if (flight !== undefined || fade !== undefined) invalidate();
  }

  function paint(): void {
    const level = currentLevel();
    const viewport = level === undefined || !shown ? undefined : viewOf(level);
    if (context === null || level === undefined || viewport === undefined) return;
    const before = lods.get(level.id);
    const numberedBefore = numberedOf.get(level.id);
    const theme = themeNow();
    // The stage's word and the captions are the host's; the bar lies over the canvas's top; in a phone's window the map
    // is at a phone's size, whatever its own width.
    const handed: DrawState = {
      ...inputs,
      theme,
      categoryColors: coloursNow(),
      dpr: size.ratio,
      seatRadius: theme.seatRadius,
      stageLabel: ctx.text('map.stage'),
      bandTop: bands.top,
      compact: phoneQuery?.matches === true,
      captions: captionsNow(level),
    };
    if (before !== undefined) handed.lods = before;
    if (numberedBefore !== undefined) handed.numbered = numberedBefore;
    // The store's focused seat, the seat under a mouse, and the highlight as far as it has come.
    const focused = state?.focused ?? null;
    if (focused !== null) handed.focused = focused;
    if (hover !== null) handed.hover = hover;
    if (litCategory !== null) handed.highlight = { category: litCategory, strength: litStrength };
    draw(context, level, viewport, handed);
    const after = record<Lod>();
    const numbered = record<boolean>();
    for (const place of level.places) {
      const detail = detailOf(place, viewport.scale, inputs.taken, before, theme.seatRadius);
      after[place.id] = detail.lod;
      numbered[place.id] = detail.lod === 'seats' && numbersAt(detail.pitchPx, numberedBefore?.[place.id]);
    }
    lods.set(level.id, after);
    numberedOf.set(level.id, numbered);
    if (moved) {
      moved = false;
      nameMiddle(level, viewport);
    }
    showControls();
  }

  /**
   * The buttons of the pointer there is. With a fine one, the zoom buttons in the foot. With a coarse one, where a tap
   * zooms and a pinch works, none there: the bar's own fit button, after Best available seats, once the shown level is
   * not at its fit. Best available seats is in the bar with either. A control that had the focus and goes hands it to
   * the view, which puts it where it puts the focus of any control that goes. While there is no map to choose from
   * (the map unavailable, or read again), Best available seats is `aria-disabled`, as the form in the popover is
   * hidden then, and a popover open then closes, the focus that was in it back on the button.
   */
  function showControls(): void {
    const fine = finePointer();
    const level = currentLevel();
    const zoomed = level !== undefined && views.get(level.id)?.touched === true;
    const hadFocus = [zoom, barFit].some((control) => control.contains(doc.activeElement));
    show(zoom, fine);
    show(barFit, !fine && zoomed);
    const usable = bestUsable();
    setAttribute(bestOpen, 'aria-disabled', usable ? null : 'true');
    if (!usable) setPopOpen(false);
    if (hadFocus && doc.activeElement !== null && doc.activeElement.closest('[hidden]') !== null) ctx.redraw();
  }

  /** Whether the best-available form can be shown: the store is ready, with a map (`forms.ts`, `createBestForm`). */
  function bestUsable(): boolean {
    return state !== undefined && state.status === 'ready' && state.map !== null;
  }

  /**
   * Opens or closes the popover of the best-available form. Opened, it is placed under the bar and the focus goes to
   * its first control; closed from inside it, the focus goes back (`giveFocusBack`), unless `focusBack` is false (the
   * map is being hidden). Best available seats is `aria-expanded` while the popover is open, unless a host's style
   * hides it. Closed, it waits for no request it sent.
   */
  function setPopOpen(open: boolean, focusBack = true): void {
    if (open === !pop.hidden) return;
    const inside = pop.contains(doc.activeElement);
    const opener = popOpener;
    show(pop, open);
    setAttribute(bestOpen, 'aria-expanded', open && !openHidden ? 'true' : 'false');
    if (open) {
      placePop();
      pop.querySelector<HTMLElement>('select, input, button')?.focus();
    } else {
      sent = undefined;
      popOpener = null;
      if (inside && focusBack) giveFocusBack(opener, false);
    }
    ctx.bestChanged();
  }

  /**
   * Gives the focus back as the popover closes: to the element that had it where a host opened the popover, where that
   * takes the focus still; else to Best available seats; else where the view puts the focus of a control that goes.
   * Never to Best available seats where a host's style hides it, or where it has just left the page (`gone`). A browser
   * asked to focus an element it does not lay out, or one that is disabled or gone, leaves the focus where it was.
   */
  function giveFocusBack(opener: HTMLElement | null, gone: boolean): void {
    for (const target of [opener, bestOpen]) {
      if (target === null || (target === bestOpen && (gone || openHidden))) continue;
      target.focus();
      if (doc.activeElement === target) return;
    }
    ctx.focusHome();
  }

  /**
   * The popover is never open without its button: where Best available seats leaves the page (a host that hides it for
   * a button of its own, or the map's box hidden), the popover closes, and the focus that was in it, or on the button,
   * open or closed, goes where the view puts the focus of a control that goes, or back to the element of a host's that
   * opened the popover. A host's style sets no `hidden` the view could find when it next draws, so the focus is put
   * there at once. Asked when the observer says the button's box changed; a box with no size is the box of an element
   * that is not laid out. Where the browser has dropped the button's focus before that word, the button's blur has
   * sent it home already. A popover that a host opens while the button is hidden stays open; where the button comes
   * back while it is open, the button says that it is.
   */
  function keepOpener(box: { width: number; height: number }): void {
    openHidden = !(box.width > 0 || box.height > 0);
    if (!openHidden) {
      setAttribute(bestOpen, 'aria-expanded', pop.hidden ? 'false' : 'true');
      return;
    }
    openerGone(pop.contains(doc.activeElement) || bestOpen.contains(doc.activeElement));
  }

  /**
   * Best available seats has left the page: the popover closes, and the focus that was in it or on it goes back, to
   * the element of a host's that opened the popover, or home.
   */
  function openerGone(hadFocus: boolean): void {
    const opener = popOpener;
    setPopOpen(false, false);
    if (hadFocus) giveFocusBack(opener, true);
  }

  /**
   * Places the open popover over the map, out of the frame's sizing (`picker.css`): its top `POP_GAP_PX` under the
   * bar's foot, as the page lays the bar out, and its foot no lower than the bar's inset above the canvas's foot, what
   * does not fit scrolling inside it. Asked as it opens, and as the bar or the canvas changes its size while it is open.
   */
  function placePop(): void {
    if (pop.hidden !== false) return;
    const frame = element.getBoundingClientRect();
    const under = canvas.getBoundingClientRect();
    const gap = phoneQuery?.matches === true ? BAR_GAP_PHONE_PX : BAR_GAP_PX;
    const top = Math.round(Math.max(0, finite(overlay.getBoundingClientRect().bottom - frame.top)) + POP_GAP_PX);
    pop.style.setProperty('top', `${top}px`);
    if (under.height > 0) pop.style.setProperty('max-height', `${Math.max(0, Math.floor(finite(under.bottom - frame.top) - gap - top))}px`);
    else pop.style.removeProperty('max-height');
  }

  /** Opens the places that meet the canvas at the dots level or finer, and closes those that left it. */
  function syncSections(): void {
    if (state?.status !== 'ready') return;
    const level = currentLevel();
    const viewport = level === undefined || !shown ? undefined : viewOf(level);
    const wanted = new Set<string>();
    const near = new Set<string>();
    if (level !== undefined && viewport !== undefined) {
      const [x0, y0, x1, y1] = viewRect(viewport);
      const mx = (x1 - x0) * KEEP_OPEN;
      const my = (y1 - y0) * KEEP_OPEN;
      for (const place of level.places) {
        const pitch = place.pitch * viewport.scale;
        if (boxMeets(place.bounds, x0, y0, x1, y1) && lodFor(pitch) !== 'sections') wanted.add(place.id);
        else if (boxMeets(place.bounds, x0 - mx, y0 - my, x1 + mx, y1 + my) && pitch >= DOTS_FROM_PX * (1 - LOD_HYSTERESIS)) near.add(place.id);
      }
    }
    for (const id of wanted) {
      if (opened.has(id)) continue;
      opened.add(id);
      store.openSection(id);
    }
    // Not while a zoom is on its way: the place it goes to stays open through it.
    if (flight !== undefined) return;
    for (const id of [...opened]) {
      if (wanted.has(id) || near.has(id)) continue;
      opened.delete(id);
      store.closeSection(id);
    }
  }

  // ——— The theme, as the page resolves it.

  /** A colour as the page computes it, where the page reads it: so that `draw` is handed a colour it can parse. */
  function resolve(colour: string): string {
    if (!probe.isConnected || view === null) return colour;
    probe.style.color = '';
    probe.style.color = colour;
    if (probe.style.color === '') return colour;
    const computed = view.getComputedStyle(probe).color;
    probe.style.color = '';
    return computed !== '' ? computed : colour;
  }

  /** Each colour of a record of colours a host gave, by id, as `resolve` answers it; nothing where the host gave no record. */
  function resolveEach(hosted: unknown): Record<string, string> | undefined {
    if (typeof hosted !== 'object' || hosted === null) return undefined;
    const colours = record<string>();
    for (const [id, colour] of Object.entries(hosted)) if (typeof colour === 'string') colours[id] = resolve(colour);
    return colours;
  }

  /**
   * A font family as the page computes it, where the page can say: so that the canvas is handed a family it can parse,
   * and not a `var()`. Where the page cannot (the probe is in no page, there is no window, or the page refuses the
   * value), the family is answered as it was given, and a canvas refuses a `var()` in it and draws in its own font.
   */
  function resolveFont(font: string): string {
    if (!probe.isConnected || view === null) return font;
    probe.style.fontFamily = '';
    probe.style.fontFamily = font;
    if (probe.style.fontFamily === '') return font;
    const computed = view.getComputedStyle(probe).fontFamily;
    probe.style.fontFamily = '';
    return computed !== '' ? computed : font;
  }

  /** What the theme is resolved by: whether colours are forced, and whether the map is in a page that can resolve them. */
  const themeKey = (): string => `${String(forcedQuery?.matches === true)} ${String(probe.isConnected)}`;

  function themeNow(): PickerTheme {
    const forced = forcedQuery?.matches === true;
    const key = themeKey();
    if (themeOf !== undefined && themeOf.key === key) return themeOf.theme;
    const given: Record<string, unknown> = typeof options.theme === 'object' && options.theme !== null ? options.theme : {};
    const theme: PickerTheme = { ...defaultTheme };
    const font = given.font;
    if (typeof font === 'string' && font.trim() !== '') theme.font = resolveFont(font);
    for (const field of COLOUR_FIELDS) {
      const value = own(given, field) ? given[field] : undefined;
      const colour = forced ? SYSTEM_COLOURS[field] : typeof value === 'string' && value.trim() !== '' ? value : defaultTheme[field];
      theme[field] = resolve(colour);
    }
    theme.seatRadius = numberIn(own(given, 'seatRadius') ? given.seatRadius : undefined, defaultTheme.seatRadius, SEAT_RADIUS_RANGE);
    // Under forced colours no plate takes a colour: the plates would sit under the system's text.
    theme.plateAlpha = forced ? 0 : numberIn(own(given, 'plateAlpha') ? given.plateAlpha : undefined, defaultTheme.plateAlpha, PLATE_ALPHA_RANGE);
    const categoryColors = resolveEach(given.categoryColors);
    if (categoryColors !== undefined) theme.categoryColors = categoryColors;
    // The venue's colours are left out under forced colours, as the map leaves out the categories' there.
    const venueColors = forced ? undefined : resolveEach(given.venueColors);
    if (venueColors !== undefined) theme.venueColors = venueColors;
    if (forced || given.noCategoryColors === true) theme.noCategoryColors = true;
    themeOf = { key, theme };
    return theme;
  }

  function coloursNow(): Record<string, string> {
    const key = themeKey();
    const from = state?.categories;
    if (coloursOf !== undefined && coloursOf.from === from && coloursOf.key === key) return coloursOf.value;
    const value = record<string>();
    for (const [id, entry] of Object.entries(from ?? {})) if (typeof entry?.color === 'string') value[id] = resolve(entry.color);
    coloursOf = { from, key, value };
    return value;
  }

  // ——— The store's state.

  function rebuild(index: PickerState['index']): void {
    modelFrom = index;
    model = index === null ? null : buildModel(index);
    levelOfPlace.clear();
    added.clear();
    seats.clear();
    views.clear();
    lods.clear();
    numberedOf.clear();
    captionsOf = undefined;
    flight = undefined;
    sectionsFrom = undefined;
    areaForm = undefined;
    areaBox.replaceChildren();
    about = undefined;
    for (const level of index?.levels ?? []) {
      for (const section of level.sections ?? []) levelOfPlace.set(section.id, level.id);
      for (const table of level.tables ?? []) {
        levelOfPlace.set(table.id, level.id);
        for (const seat of table.seats) seats.set(seat.id, { placeId: table.id, name: table.name, row: undefined, seat, place: table });
      }
    }
  }

  /** Adds to the model the sections the store has read since. */
  function addLoaded(sections: PickerState['sections']): boolean {
    if (model === null) return false;
    let any = false;
    for (const id of Object.keys(sections)) {
      const section = sections[id];
      const levelId = levelOfPlace.get(id);
      if (section === undefined || levelId === undefined || added.get(id) === section) continue;
      addSection(model, { schemaVersion: 1, kind: 'chart-section', levelId, section });
      added.set(id, section);
      const name = ctx.text('section.name', { name: section.name });
      for (const row of section.rows) for (const seat of row.seats) seats.set(seat.id, { placeId: id, name, row, seat, place: section });
      any = true;
    }
    return any;
  }

  function update(next: PickerState, heldNow: ReadonlySet<string>): void {
    const before = state;
    state = next;
    held = heldNow;
    let changed = false;
    if (next.index !== modelFrom) {
      rebuild(next.index);
      changed = true;
    }
    if (next.sections !== sectionsFrom) {
      sectionsFrom = next.sections;
      if (addLoaded(next.sections)) changed = true;
    }
    const overlay = next.map?.overlay;
    if (before === undefined || next.free !== inputs.free || next.taken !== inputs.taken || heldNow !== inputs.yours || next.pending !== before.pending || overlay !== inputs.overlay) {
      // The seats' states as the 3D view has them too: the sets of the seats on their way are kept while `pending` is.
      const states = seatStates(next, heldNow);
      inputs = { free: next.free, taken: states.taken, yours: states.yours, pending: states.pending, releasing: states.releasing };
      if (overlay !== undefined) inputs.overlay = overlay;
      changed = true;
    }
    if (before === undefined || next.categories !== before.categories || next.level !== before.level || next.focused !== before.focused) changed = true;
    if (before === undefined ? (next.highlight ?? null) !== null : next.highlight !== before.highlight) followHighlight(next.highlight ?? null, before === undefined);
    const levelNow = currentLevel()?.id;
    if (levelNow !== shownLevel) {
      // Another level: a zoom on its way lands on the level it was for, and the line has nothing to say of this one yet.
      shownLevel = levelNow;
      land();
      about = undefined;
    }
    show(element, next.index !== null);
    drawLevels();
    drawLegend();
    showControls();
    // A form of a standing area of a level that is not shown goes.
    if (areaForm !== undefined && !(currentLevel()?.areas.some((area) => area.id === areaForm?.id) ?? false)) {
      areaForm = undefined;
      areaBox.replaceChildren();
    }
    areaForm?.form.update(next);
    drawLine();
    // A request the popover sent: once it holds a seat, the popover has done its work and closes; answered with none
    // held (refused), it stays open for another try.
    const request = sent;
    if (request !== undefined) {
      if ([...heldNow].some((seatId) => !request.from.has(seatId))) setPopOpen(false);
      else if (!request.asking && !next.busy && next.awaitingHost === null) sent = undefined;
    }
    if (changed) invalidate();
  }

  // ——— Words.

  /** What the words of a seat and of a place are made from, as the store's state is now (`words.ts`). */
  const words = (): Words => ({ state, held, seats, text: ctx.text, join: ctx.join });

  /** A seat in words (`words.ts`): its place, row and label, its price and flags, and its state where that is known. */
  function seatName(seatId: string): string | undefined {
    return seatWords(seatId, words());
  }

  function areaWords(area: ModelArea): string {
    return ctx.join([area.name, ...freeWords(state?.free[area.id], words())]);
  }

  /**
   * The caption of each place and standing area of a level, in the host's words (`captionOf`): made again only when
   * what it is made from changed, so that a draw at each frame of a pan is handed the same captions.
   */
  function captionsNow(level: ModelLevel): Record<string, Caption> {
    const from = [level, state?.index, state?.free, state?.map, state?.categories];
    if (captionsOf !== undefined && from.every((value, index) => value === captionsOf?.from[index])) return captionsOf.value;
    const value = record<Caption>();
    if (state !== undefined) {
      for (const place of [...level.places, ...level.areas]) {
        const caption = captionOf(place.id, state, options, ctx.text);
        if (caption !== null) value[place.id] = caption;
      }
    }
    captionsOf = { from, value };
    return value;
  }

  function wordsOf(subject: About): string | undefined {
    const level = currentLevel();
    if (subject.kind === 'seat') return seatName(subject.id);
    if (level === undefined) return undefined;
    if (subject.kind === 'place') return placeWords(level, subject.id, words());
    const area = level.areas.find((candidate) => candidate.id === subject.id);
    return area === undefined ? undefined : areaWords(area);
  }

  function drawLine(): void {
    // A seat whose state is no longer known, its place closed: the line names the place instead.
    if (about?.kind === 'seat' && state !== undefined) {
      const info = seats.get(about.id);
      if (info !== undefined && knownStatus(state, held, about.id, info.placeId) === undefined) about = { kind: 'place', id: info.placeId };
    }
    // The seat under a mouse, while there is one; else what was tapped, or what is in the middle of the map.
    const shown: About | undefined = hover !== null ? { kind: 'seat', id: hover } : about;
    const words = shown === undefined ? '' : (wordsOf(shown) ?? '');
    // Asked only when the words change: the question lays the page out, and a pan draws the line at every frame. Its row
    // is kept with no words, so the bands are not measured again for it.
    if (line.textContent === words) return;
    setText(line, words);
    keepLineReachable();
  }

  /**
   * The line takes at most half of the map and scrolls inside itself (`picker.css`). While it holds more than it shows
   * (a long name at a large size of text), it is a stop of Tab, a group named by `map.line`, which the keyboard
   * scrolls; it stops being one, and loses the name, once it shows all it holds. Where it had the focus then, the focus
   * goes to Show the whole map: the zoom group's with a fine pointer, else the bar's where it is shown; else (a coarse
   * pointer at the fit) to Best available seats; and where that control takes no focus (a style of the host's hides
   * it, which sets no `hidden`), to the heading of the cart. Asked when its words change, and when the observer says
   * that its size changed (the canvas's height, the width, the size of text).
   */
  function keepLineReachable(): void {
    const more = line.scrollHeight > line.clientHeight + 1;
    // Read before the tabindex goes: Chromium drops the focus of an element the moment it stops being focusable, WebKit
    // only later.
    const hadFocus = doc.activeElement === line;
    setAttribute(line, 'tabindex', more ? '0' : null);
    setAttribute(line, 'role', more ? 'group' : null);
    setAttribute(line, 'aria-label', more ? ctx.text('map.line') : null);
    if (more || !hadFocus) return;
    const controls = [fitButton, barFit, bestOpen];
    controls.find((control) => control.closest('[hidden]') === null)?.focus();
    if (!controls.some((control) => control === doc.activeElement)) ctx.focusHome();
  }

  /** Says what a tap found, in the status region, and shows it on the line. */
  function tell(subject: About): void {
    about = subject;
    const words = wordsOf(subject);
    drawLine();
    if (words !== undefined) ctx.say([words]);
  }

  /** At the dots and seats levels, where the canvas draws no names, the line names the place in the middle of the map. */
  function nameMiddle(level: ModelLevel, viewport: Viewport): void {
    if (level.pitch * viewport.scale < DOTS_FROM_PX) return;
    const x = viewport.width / 2;
    const y = viewport.height / 2;
    const placeId = sectionAt(level, viewport, x, y);
    const area = placeId === null ? areaAt(level, viewport, x, y) : undefined;
    const subject: About | undefined = placeId !== null ? { kind: 'place', id: placeId } : area !== undefined ? { kind: 'area', id: area.id } : undefined;
    if (subject === undefined || (about?.kind === subject.kind && about.id === subject.id)) return;
    about = subject;
    drawLine();
  }

  // ——— What the buyer does.

  function areaAt(level: ModelLevel, viewport: Viewport, x: number, y: number): ModelArea | undefined {
    const cx = viewport.x + x / viewport.scale;
    const cy = viewport.y + y / viewport.scale;
    for (let at = level.areas.length - 1; at >= 0; at -= 1) {
      const area = level.areas[at] as ModelArea;
      const [minX, minY, maxX, maxY] = area.bounds;
      if (cx < minX || cx > maxX || cy < minY || cy > maxY) continue;
      if (inPolygon(area.shape, cx, cy)) return area;
    }
    return undefined;
  }

  /** Zooms to a place drawn whole: the whole of it where it fits at the dots level or finer, else about (x, y). */
  function zoomToPlace(level: ModelLevel, place: ModelSection, x?: number, y?: number): void {
    const viewport = viewOf(level);
    if (viewport === undefined) return;
    const { width, height } = viewport;
    const measured = bandsNow();
    const { above: band, under } = bandsWithin(height, measured.top, measured.bottom);
    const [minX, minY, maxX, maxY] = place.bounds;
    const room = (span: number, side: number): number => (span > 0 ? Math.max(side - 2 * FIT_PADDING, 1) / span : Infinity);
    const whole = Math.min(room(maxX - minX, width), room(maxY - minY, height - band - under));
    const least = (DOTS_FROM_PX * (1 + LOD_HYSTERESIS)) / place.pitch;
    let scale = Math.min(Math.max(whole, least, viewport.scale), limitsOf(level).max);
    if (!(scale > 0) || !Number.isFinite(scale)) scale = viewport.scale;
    const fits = scale <= whole * (1 + 1e-9);
    const [cx, cy] = fits || x === undefined || y === undefined ? [minX / 2 + maxX / 2, minY / 2 + maxY / 2] : [viewport.x + x / viewport.scale, viewport.y + y / viewport.scale];
    // In the middle of the canvas between the band of the bar and that of the foot.
    flyTo(level, { x: cx - width / 2 / scale, y: cy - (band + (height - band - under) / 2) / scale, scale, width, height });
  }

  function openNow(placeId: string): void {
    opened.add(placeId);
    store.openSection(placeId);
  }

  /** The seat at (x, y) of the canvas, as the draw drew it: at its share of the pitch, the focused seat as far as its larger mark. */
  function seatUnder(level: ModelLevel, viewport: Viewport, x: number, y: number): string | null {
    const before = lods.get(level.id);
    const focused = state?.focused ?? null;
    return seatAt(level, viewport, x, y, before === undefined ? { taken: inputs.taken, focused } : { taken: inputs.taken, lods: before, focused }, undefined, themeNow().seatRadius);
  }

  function tapAt(x: number, y: number, pointerType: string): void {
    const level = currentLevel();
    if (level === undefined || viewOf(level) === undefined) return;
    const now = clock();
    if (flight !== undefined || now - zoomedAt < TAP_MS) {
      // The map is still moving, or has just been moved by a tap: what is under the finger is not what the buyer aimed
      // at. The zoom on its way lands, and this tap zooms in again about itself, as a double tap does, and holds nothing.
      land();
      const landed = viewOf(level);
      if (landed === undefined) return;
      zoomedAt = now;
      flyTo(level, zoomAbout(landed, TAP_AGAIN_ZOOM, x, y, limitsOf(level)));
      return;
    }
    const viewport = viewOf(level) as Viewport;
    const seatId = seatUnder(level, viewport, x, y);
    const placeId = seatId === null ? sectionAt(level, viewport, x, y) : (seats.get(seatId)?.placeId ?? null);
    const place = placeId === null ? undefined : level.places.find((candidate) => candidate.id === placeId);
    if (seatId === null && place !== undefined && detailOf(place, viewport.scale, inputs.taken, lods.get(level.id), themeNow().seatRadius).lod === 'sections') {
      // Drawn whole: the map zooms to it and opens it. The words first: the zoom keeps the map above the foot as tall
      // as they make the line in it.
      zoomedAt = now;
      openNow(place.id);
      tell({ kind: 'place', id: place.id });
      zoomToPlace(level, place, x, y);
      return;
    }
    const area = seatId === null && place === undefined ? areaAt(level, viewport, x, y) : undefined;
    if (area !== undefined) {
      if (areaForm?.id !== area.id) {
        const form = createAreaForm(ctx, area, 'h2');
        areaForm = { id: area.id, form };
        areaBox.replaceChildren(form.element);
      }
      if (state !== undefined) areaForm.form.update(state);
      tell({ kind: 'area', id: area.id });
      return;
    }
    if (place === undefined) {
      // Off every place and standing area: no seat is near, and the map stays where it is. A finger takes the focus
      // away; a mouse does nothing.
      if (isCoarse(pointerType)) store.focusSeat(null);
      return;
    }
    // Seats drawn as dots or marks, and the ground of their place between them: by the rule of `touch.ts`, at the
    // place's pitch. A finger never chooses a seat drawn closer than 44 px to the next.
    const pitch = place.pitch;
    const action = touchAction({ pointerType, pitchPx: pitch * viewport.scale, onSeat: seatId !== null, touchPreview });
    if (action === 'zoom') {
      zoomedAt = now;
      const scale = Math.max(scaleFor(isCoarse(pointerType) ? TOUCH_SEAT_PX : TAP_ZOOM_PITCH_PX, pitch), viewport.scale);
      flyTo(level, zoomAbout(viewport, scale / viewport.scale, x, y, limitsOf(level)));
    } else if (action === 'clear') store.focusSeat(null);
    else if (seatId !== null && action === 'focus') {
      // A second tap on the seat with the focus takes it away, and the host's preview of it closes; unless it comes
      // within `TAP_MS` of the tap that gave the focus, as the second tap of a double tap does, which keeps it.
      if (seatId === store.getState().focused) {
        if (focusTap?.id !== seatId || now - focusTap.at >= TAP_MS) store.focusSeat(null);
        return;
      }
      // Shown, for the host to offer, and said: in the status region and on the line.
      focusTap = { id: seatId, at: now };
      store.focusSeat(seatId);
      tell({ kind: 'seat', id: seatId });
    } else if (seatId !== null && action === 'toggle') {
      about = { kind: 'seat', id: seatId };
      tap(seatId);
    }
  }

  function zoomBy(factor: number): void {
    const level = currentLevel();
    const viewport = level === undefined ? undefined : viewOf(level);
    if (level === undefined || viewport === undefined) return;
    moved = true;
    flyTo(level, zoomAbout(flight?.to ?? viewport, factor, viewport.width / 2, viewport.height / 2, limitsOf(level)));
  }

  function fitLevel(): void {
    const level = currentLevel();
    if (level === undefined || !(size.width > 0) || !(size.height > 0)) return;
    const measured = bandsNow();
    flyTo(level, fitBelowLine(level, size.width, size.height, measured.top, measured.bottom), false);
  }

  const endGestures = createGestures(canvas, {
    onPan: (dx, dy) => {
      const level = currentLevel();
      const viewport = level === undefined ? undefined : viewOf(level);
      if (level === undefined || viewport === undefined) return;
      flight = undefined;
      moved = true;
      if (hover !== null) hoverAt(undefined);
      setViewport(level, { ...viewport, x: viewport.x - dx / viewport.scale, y: viewport.y - dy / viewport.scale });
    },
    onZoom: (factor, cx, cy) => {
      const level = currentLevel();
      const viewport = level === undefined ? undefined : viewOf(level);
      if (level === undefined || viewport === undefined) return;
      flight = undefined;
      moved = true;
      if (hover !== null) hoverAt(undefined);
      setViewport(level, zoomAbout(viewport, factor, cx, cy, limitsOf(level)));
    },
    onTap: tapAt,
  });

  /** The seat under a mouse at (x, y) of the canvas, or none: drawn again where it changed, and said on the line. */
  function hoverAt(at: { x: number; y: number } | undefined): void {
    const level = currentLevel();
    const viewport = level === undefined || !shown ? undefined : viewOf(level);
    const next = at === undefined || level === undefined || viewport === undefined ? null : seatUnder(level, viewport, at.x, at.y);
    if (next === hover) return;
    hover = next;
    drawLine();
    invalidate();
  }
  // A mouse's move with no button down rings the seat under it; any other pointer's move, and leaving the canvas, end it.
  canvas.addEventListener(
    'pointermove',
    (event) => {
      if (event.pointerType !== 'mouse' || event.buttons !== 0) {
        hoverAt(undefined);
        return;
      }
      const box = canvas.getBoundingClientRect();
      hoverAt({ x: event.clientX - box.left, y: event.clientY - box.top });
    },
    { signal: ctx.signal },
  );
  canvas.addEventListener('pointerleave', () => hoverAt(undefined), { signal: ctx.signal });
  // A press on the map outside the popover closes it: the buyer has gone back to the map.
  canvas.addEventListener('pointerdown', () => setPopOpen(false), { signal: ctx.signal });

  // ——— The level switch and the legend.

  function drawLevels(): void {
    const list = model?.levels ?? [];
    if (list !== levelsFrom) {
      levelsFrom = list;
      levelButtons.clear();
      levels.replaceChildren(
        ...list.map((level) => {
          const made = make(doc, 'button', 'sp-level-button', { type: 'button', 'aria-pressed': 'false' });
          made.append(label(doc, 'span', 'sp-button-text', ctx.text('level.name', { name: level.name })));
          made.addEventListener('click', () => store.setLevel(level.id), { signal: ctx.signal });
          levelButtons.set(level.id, made);
          return made;
        }),
      );
    }
    show(levels, list.length > 1);
    const current = currentLevel()?.id;
    for (const [id, made] of levelButtons) setAttribute(made, 'aria-pressed', id === current ? 'true' : 'false');
  }

  /** An item of the key (`keyItem`): the mark the canvas draws, of the theme's colours with `fill` for a free seat's, and its words. */
  function keyItemOf(mark: MarkState, flags: readonly SeatFlag[], words: string, theme: PickerTheme, fill: string): HTMLElement {
    return keyItem(doc, mark, flags, words, { fill, text: theme.text, background: theme.background, seatYours: theme.seatYours, seatPending: theme.seatPending, seatTaken: theme.seatTaken, seatTakenFill: theme.seatTakenFill });
  }

  /** The flags of the seats of a level that the model has: of a split chart, those of the sections read. */
  function levelFlags(level: ModelLevel): number {
    if (flagsOf === undefined || flagsOf.from !== model || flagsOf.added !== added.size) flagsOf = { from: model, added: added.size, value: new Map() };
    let flags = flagsOf.value.get(level.id);
    if (flags === undefined) {
      flags = 0;
      for (const place of level.places) for (const bits of place.seats?.flags ?? []) flags |= bits;
      flagsOf.value.set(level.id, flags);
    }
    return flags;
  }

  /**
   * The key, in the map's foot: the buyer's mark, then the marks the shown level has (`KEY_MARKS`), each drawn as the
   * canvas draws it, of the colours it draws with; then each category of the map with its colour, its name and its
   * price, or, without the colours of categories, a free seat's mark, unless the host draws the categories itself
   * (`legendCategories`). Drawn again only when what it is made of changed.
   */
  function drawLegend(): void {
    if (state === undefined) return;
    const theme = themeNow();
    const level = currentLevel();
    const plain = theme.noCategoryColors === true;
    const has: KeyFacts = {
      taken: level?.places.some((place) => (inputs.taken[place.id]?.size ?? 0) > 0) === true,
      pending: state.pending.add.length > 0,
      flags: level === undefined ? 0 : levelFlags(level),
    };
    const colours = coloursNow();
    const from = [state.map, state.categories, theme, colours, has.taken, has.pending, has.flags];
    if (from.length === legendFrom.length && from.every((value, index) => value === legendFrom[index])) return;
    legendFrom = from;
    keyPending = undefined;
    const items = KEY_MARKS.filter((mark) => mark.when(has)).map((mark) => {
      const item = keyItemOf(mark.state, mark.flags, ctx.text(mark.key), theme, theme.seatFree);
      if (mark.state === 'pending') keyPending = item;
      return item;
    });
    if (legendCategories && plain) items.push(keyItemOf('free', [], ctx.text('seat.free'), theme, theme.seatFree));
    else if (legendCategories) {
      const themed = theme.categoryColors;
      for (const id of Object.keys(state.map?.categories ?? {})) {
        const known = state.categories[id];
        if (known?.name === undefined) continue;
        // The colour the canvas fills the category's seats with: the theme's for it, else the store's, else the chart's.
        const fill = (themed !== undefined && own(themed, id) ? themed[id] : undefined) ?? (own(colours, id) ? colours[id] : undefined) ?? (level !== undefined && own(level.chartColors, id) ? level.chartColors[id] : undefined) ?? theme.seatFree;
        items.push(keyItemOf('free', [], ctx.join(known.price === undefined ? [known.name] : [known.name, known.price]), theme, fill));
      }
    }
    legend.replaceChildren(...items);
  }

  // ——— The size of the canvas, the media, and the end.

  function resized(width: number, height: number, device: { inlineSize: number; blockSize: number } | undefined): void {
    const ratio = typeof view?.devicePixelRatio === 'number' && view.devicePixelRatio > 0 ? view.devicePixelRatio : 1;
    // The device pixels the browser says the box covers, where they are of this ratio to within a pixel (the browser
    // snaps the box to them). A browser that emulates another screen reports CSS pixels there: the box at the ratio.
    const exact = device !== undefined && Math.abs(device.inlineSize - width * ratio) <= 1 && Math.abs(device.blockSize - height * ratio) <= 1;
    const pixelWidth = exact ? device.inlineSize : Math.round(width * ratio);
    const pixelHeight = exact ? device.blockSize : Math.round(height * ratio);
    if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
    if (canvas.height !== pixelHeight) canvas.height = pixelHeight;
    size = { width, height, ratio: width > 0 && pixelWidth > 0 ? pixelWidth / width : ratio };
    // The room the foot may take follows the canvas's height, from the band of the bar as last measured.
    keepFootRoom(height, bands.top);
    placePop();
    invalidate();
  }

  const Observer = view?.ResizeObserver;
  let observer: ResizeObserver | undefined;
  if (typeof Observer === 'function') {
    observer = new Observer((entries) => {
      let part = false;
      for (const entry of entries) {
        if (entry.target === canvas) resized(entry.contentRect.width, entry.contentRect.height, entry.devicePixelContentBoxSize?.[0]);
        else if (entry.target === line) keepLineReachable();
        else if (entry.target === bestOpen) keepOpener(entry.contentRect);
        else part = true;
      }
      // The bar, the slot, the key or the zoom buttons: measured once for all of them. Not the foot, which also grows
      // and shrinks with the line's words: those move nothing.
      if (part) bandsChanged();
    });
    try {
      observer.observe(canvas, { box: 'device-pixel-content-box' });
    } catch {
      observer.observe(canvas);
    }
    for (const part of [line, overlay, slot, legend, zoom, bestOpen]) observer.observe(part);
  } else if (view !== null) {
    const measure = (): void => {
      resized(canvas.clientWidth, canvas.clientHeight, undefined);
      keepLineReachable();
      bandsChanged();
    };
    view.addEventListener('resize', measure, { signal: ctx.signal });
    view.requestAnimationFrame(measure);
  }

  forcedQuery?.addEventListener('change', () => invalidateTheme(), { signal: ctx.signal });
  // A window that crosses 768 px with no new size of the map (a canvas of a fixed width) draws again at the other size,
  // and keeps the room below the bar of that size.
  phoneQuery?.addEventListener('change', () => bandsChanged(), { signal: ctx.signal });
  // A mouse that comes or goes (a tablet's keyboard and trackpad): the buttons of the pointer there is.
  fineQuery?.addEventListener('change', () => showControls(), { signal: ctx.signal });
  showControls();

  /**
   * A new pixel ratio with no new size (a window moved to another screen, or
   * a zoom of the page where the browser tells no device pixels): the
   * backing store follows it. A query of the ratio there is now, asked again
   * at each change.
   */
  let resolutionWatch: AbortController | undefined;
  function watchResolution(): void {
    resolutionWatch?.abort();
    resolutionWatch = undefined;
    if (gone || typeof view?.matchMedia !== 'function') return;
    const ratio = typeof view.devicePixelRatio === 'number' && view.devicePixelRatio > 0 ? view.devicePixelRatio : 1;
    const watch = new AbortController();
    resolutionWatch = watch;
    view.matchMedia(`(resolution: ${ratio}dppx)`).addEventListener(
      'change',
      () => {
        if (size.width > 0 && size.height > 0) resized(size.width, size.height, undefined);
        watchResolution();
      },
      { signal: watch.signal },
    );
  }
  watchResolution();

  function invalidateTheme(): void {
    themeOf = undefined;
    coloursOf = undefined;
    drawLegend();
    invalidate();
  }

  ctx.signal.addEventListener(
    'abort',
    () => {
      gone = true;
      if (frame !== undefined) view?.cancelAnimationFrame(frame);
      frame = undefined;
      observer?.disconnect();
      resolutionWatch?.abort();
      endGestures();
      for (const id of [...opened]) store.closeSection(id);
      opened.clear();
    },
    { once: true },
  );

  return {
    element,
    update,
    seatName,
    bestHome: pop,
    // As Best available seats does; and where the popover is open already, the focus goes back into it. The element that
    // had the focus, a host's own button say, gets it back as the popover closes; asked again with the focus in the
    // popover, the element that opened it keeps that.
    openBest: () => {
      if (!bestUsable()) {
        ctx.act(() => undefined);
        return;
      }
      const active = doc.activeElement;
      if (active instanceof HTMLElement && active !== doc.body && !pop.contains(active)) popOpener = active;
      if (pop.hidden) setPopOpen(true);
      else pop.querySelector<HTMLElement>('select, input, button')?.focus();
    },
    bestOpen: () => pop.hidden === false,
    barHome: overlayStart,
    slot,
    seatButton: () => undefined,
    open: (placeId) => {
      // A seat of the hold in a section that is not loaded is to be removed: the map goes to its section and opens it.
      const levelId = levelOfPlace.get(placeId);
      if (levelId !== undefined && levelId !== currentLevel()?.id) store.setLevel(levelId);
      const level = model?.levels.find((candidate) => candidate.id === levelId);
      const place = level?.places.find((candidate) => candidate.id === placeId);
      openNow(placeId);
      if (level !== undefined && place !== undefined) zoomToPlace(level, place);
    },
    reopen: () => {
      for (const id of opened) store.openSection(id);
    },
    setShown: (now) => {
      if (shown === now) return;
      shown = now;
      // Hidden, the map closes its popover: shown again, it opens with nothing over it.
      if (!now) setPopOpen(false, false);
      // Shown again: the theme is resolved anew, by the page it is in now, and the key with it.
      themeOf = undefined;
      drawLegend();
      invalidate();
    },
  };
}
