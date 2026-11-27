// What every part of the list shares: the context it is drawn in, and a few
// helpers that build elements with DOM calls only. No markup is parsed
// anywhere in the list, and every text is put in as a text node: nothing a
// host, a chart or a service hands over is read as anything but text.

import type { PickerOptions, PickerStore } from '../api';
import type { StringKey } from '../strings';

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

/** The time left as minutes and seconds: `4:05`. */
export function clockText(seconds: number): string {
  const whole = Math.max(0, Math.floor(seconds));
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`;
}

/** Whether the focus is on this element or inside it. */
export const holdsFocus = (element: Element, doc: Document): boolean => doc.activeElement !== null && element.contains(doc.activeElement);
