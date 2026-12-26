// What every part of the list shares: the context it is drawn in, and a few
// helpers that build elements with DOM calls only. No markup is parsed
// anywhere in the list, and every text is put in as a text node: nothing a
// host, a chart or a service hands over is read as anything but text.

import type { PickerOptions, PickerState, PickerStore } from '../api';
import { markShapeSvg, type MarkColours } from '../canvas/marks';
import type { StringKey } from '../strings';
import { defaultTheme } from '../theme';
import { propertyOf } from './apply-theme';

/** What a part of the list is drawn with. */
export interface ListContext {
  doc: Document;
  store: PickerStore;
  options: PickerOptions;
  /** Every listener of the list is added with this signal, and unmounting aborts it. */
  signal: AbortSignal;
  /** The text of a key, the host's where it gave one. */
  text: (key: StringKey, vars?: Record<string, string | number>) => string;
  /** An id no other element of the document has, for `aria-labelledby` and `aria-controls`. */
  id: () => string;
  /** Draws the list again from the store's state, as after a change of it. */
  redraw: () => void;
  /** Runs an act of the buyer once the list is drawn: an act asks the store, and the store's change draws the list again. */
  later: (act: () => void) => void;
  /**
   * Something the buyer did, which asks the store: `run` is called, and the
   * list drawn again. Where the store changed nothing, the status region says
   * why again (the store's message, or that seats cannot be chosen), and the
   * seat that was pressed: a screen reader hears an answer to every press.
   * `seatId`: the seat that was pressed, whose outcome is said once the
   * store has an answer for it. `onSeat`: the act is a tap on a seat, also
   * where no seat of the list is watched for it (a remove button of the
   * cart): a tap the store did not take says that seats cannot be chosen.
   */
  act: (run: () => void, seatId?: string, onSeat?: boolean) => void;
  /** Says texts in the status region, beside the store's message, each a line of its own; nothing empties what was said. */
  say: (texts: readonly string[]) => void;
  /** The parts of one name, joined by `text.separator`. */
  join: (parts: readonly string[]) => string;
  /** The time left, in the form of `countdown.time`. */
  clock: (seconds: number) => string;
  /** Whether the focus is nowhere the buyer put it: on the page, or where the list put it when a control went away. */
  looseFocus: () => boolean;
  /**
   * Puts the focus where the list puts it when the control that had it goes away: the heading of the cart. For a
   * control that a host's style takes off the page, which sets no `hidden` the list could find when it next draws.
   */
  focusHome: () => void;
  /** The places opened or closed the best-available form they keep (the map's popover): the view says so to the store. */
  bestChanged: () => void;
}

/** An element with a class and attributes. */
export function make<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className: string, attributes: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const element = doc.createElement(tag);
  element.className = className;
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  return element;
}

/**
 * An element that holds a text of its own: a label of something. Its
 * direction follows its text (`dir="auto"`), so that a name in a language
 * written from right to left reads in its own order beside the others.
 */
export function label<K extends keyof HTMLElementTagNameMap>(doc: Document, tag: K, className: string, text: string, attributes: Record<string, string> = {}): HTMLElementTagNameMap[K] {
  const element = make(doc, tag, className, { ...attributes, dir: 'auto' });
  element.textContent = text;
  return element;
}

/**
 * Nodes with a space between each two. The parts of what a control shows (a
 * name, its counts, a seat's label and its flags) are elements side by side,
 * and their text read together must be words, as the eye reads them: a
 * speech user says the words a button shows, and its accessible name holds
 * them only so. Between the items of a flex box a space is not drawn, so the
 * space changes nothing on the screen.
 */
export function spaced(nodes: readonly Node[]): (Node | string)[] {
  return nodes.flatMap((node, index) => (index === 0 ? [node] : [' ', node]));
}

/** Sets the text of an element where it differs, as one text node. */
export function setText(element: HTMLElement, text: string): void {
  if (element.textContent !== text) element.textContent = text;
}

/** Sets an attribute where it differs; `null` removes it. */
export function setAttribute(element: Element, name: string, value: string | null): void {
  if (value === null) {
    if (element.hasAttribute(name)) element.removeAttribute(name);
  } else if (element.getAttribute(name) !== value) {
    element.setAttribute(name, value);
  }
}

/** Shows or hides an element. */
export function show(element: HTMLElement, visible: boolean): void {
  if (element.hidden === visible) element.hidden = !visible;
}

/** A button with a text, which calls `act` when it is pressed. */
export function button(ctx: ListContext, className: string, text: string, act: () => void): HTMLButtonElement {
  const made = make(ctx.doc, 'button', className, { type: 'button' });
  made.append(label(ctx.doc, 'span', 'sp-button-text', text));
  made.addEventListener('click', act, { signal: ctx.signal });
  return made;
}

/** The values of `countdown.time` for a time left: whole minutes, and the seconds beyond them, always of two digits. */
export function clockValues(seconds: number): { minutes: number; seconds: string } {
  const whole = Math.max(0, Math.floor(seconds));
  return { minutes: Math.floor(whole / 60), seconds: String(whole % 60).padStart(2, '0') };
}

/** Whether the focus is on this element or inside it. */
export const holdsFocus = (element: Element, doc: Document): boolean => doc.activeElement !== null && element.contains(doc.activeElement);

/** The side of the SVG of a band's dot, in CSS pixels: a free seat's mark drawn at this pitch is a disc 9.9 pixels across. */
const DOT_PX = 13;

/**
 * The colours of the list's marks: the theme's, as its styles read them, each its custom property with the default
 * theme's value where the host set none; `fill`, where given, for a free seat's.
 */
export function listColours(fill?: string): MarkColours {
  const themed = (field: 'seatFree' | 'text' | 'background' | 'seatYours' | 'seatPending' | 'seatTaken' | 'seatTakenFill'): string => `var(${propertyOf(field)}, ${defaultTheme[field]})`;
  return { fill: fill ?? themed('seatFree'), text: themed('text'), background: themed('background'), seatYours: themed('seatYours'), seatPending: themed('seatPending'), seatTaken: themed('seatTaken'), seatTakenFill: themed('seatTakenFill') };
}

/**
 * What is free in a place, a line for each of its categories, in the order of the map's: the category's dot, in its
 * colour (`seatFree` where it has none, or under `noCategoryColors`), and `section.summary` of its words (its name and
 * price, joined by `section.category`, or either alone) and `section.free`; the free count alone where neither is
 * known. `words` are the same parts one by one, for the place's name, in the same order.
 */
export function freeLines(ctx: ListContext, state: PickerState, counts: Record<string, number> | undefined): { lines: HTMLElement[]; words: string[] } {
  const lines: HTMLElement[] = [];
  const words: string[] = [];
  for (const id of new Set([...Object.keys(state.map?.categories ?? {}), ...Object.keys(counts ?? {})])) {
    if (counts === undefined || !Object.prototype.hasOwnProperty.call(counts, id)) continue;
    const { name, price, color } = state.categories[id] ?? {};
    const free = ctx.text('section.free', { count: counts[id] ?? 0 });
    const category = name !== undefined && price !== undefined ? ctx.text('section.category', { name, price }) : (name ?? price);
    words.push(...[name, price, free].filter((word): word is string => word !== undefined));
    const line = label(ctx.doc, 'span', 'sp-section-line', category === undefined ? free : ctx.text('section.summary', { category, free }));
    const dot = markShapeSvg(ctx.doc, { state: 'free', flags: [], colours: listColours(ctx.options.theme?.noCategoryColors === true ? undefined : color) }, DOT_PX);
    dot.setAttribute('class', 'sp-section-dot');
    line.prepend(dot);
    lines.push(line);
  }
  return { lines, words };
}
