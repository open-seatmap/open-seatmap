// The theme of a picker, handed to its styles. `picker.css` draws with CSS
// custom properties, one for each colour and the font of `PickerTheme`, each
// with the default theme as its fallback; this sets on the element the
// picker is mounted in the ones a host gave. Setting a property through the
// style object is no inline style that a content security policy refuses,
// and nothing a host hands over is read as anything but the value of one
// property.

import type { PickerTheme } from '../theme';

/**
 * The fields of a theme that are one text each. `categoryColors` and
 * `venueColors` are a colour for each category, and `seatRadius` and
 * `plateAlpha` are numbers that only the map reads: none of them is one.
 */
const FIELDS = ['font', 'background', 'text', 'seatFree', 'seatTaken', 'seatYours', 'seatPending', 'sectionStroke', 'focusRing', 'textMuted', 'seatTakenFill', 'stageFill', 'stageText'] as const satisfies readonly (keyof PickerTheme)[];

/** The custom property of a field: `--sp-` and the field's name in lower case, its words joined by hyphens: `seatFree` is `--sp-seat-free`. */
export const propertyOf = (field: string): string => `--sp-${field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

/**
 * Sets one CSS custom property on the container for each field of the theme
 * that the host gave as a text that is not empty, and nothing for the
 * others: for those, whatever the host's own styles set on the container
 * holds, and else the default of `picker.css`.
 */
export function applyTheme(container: HTMLElement, theme: Partial<PickerTheme>): void {
  const given: Partial<Record<string, unknown>> = typeof theme === 'object' && theme !== null ? theme : {};
  for (const field of FIELDS) {
    const value = Object.prototype.hasOwnProperty.call(given, field) ? given[field] : undefined;
    if (typeof value === 'string' && value.trim() !== '') container.style.setProperty(propertyOf(field), value);
  }
}

/**
 * Notes the inline values the container has now for the properties of a
 * theme, and answers a function that puts them back: a value the container
 * had is set again, with its priority, and a property it did not have is
 * removed.
 */
export function keepTheme(container: HTMLElement): () => void {
  const before = FIELDS.map((field) => {
    const name = propertyOf(field);
    return { name, value: container.style.getPropertyValue(name), priority: container.style.getPropertyPriority(name) };
  });
  return () => {
    for (const { name, value, priority } of before) {
      if (value === '') container.style.removeProperty(name);
      else container.style.setProperty(name, value, priority);
    }
  };
}
