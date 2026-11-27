// The theme of a picker, handed to its styles. `picker.css` draws with CSS
// custom properties, one for each colour and the font of `PickerTheme`, and
// this sets them on the element the picker is mounted in. Setting a property
// through the style object is no inline style that a content security policy
// refuses, and nothing a host hands over is read as anything but the value of
// one property.

import { defaultTheme, type PickerTheme } from '../theme';

/** The fields of a theme that are one value each. `categoryColors` is a colour for each category, and is not one of them. */
const FIELDS = ['font', 'background', 'text', 'seatFree', 'seatTaken', 'seatYours', 'seatPending', 'sectionStroke', 'focusRing'] as const satisfies readonly (keyof PickerTheme)[];

/** The custom property of a field: `--sp-` and the field's name in lower case, its words joined by hyphens: `seatFree` is `--sp-seat-free`. */
const propertyOf = (field: string): string => `--sp-${field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;

/**
 * Sets one CSS custom property on the container for each field of the
 * theme: the host's value where it gave one, a text that is not empty, and
 * the default where it did not.
 */
export function applyTheme(container: HTMLElement, theme: Partial<PickerTheme>): void {
  const given: Partial<Record<string, unknown>> = typeof theme === 'object' && theme !== null ? theme : {};
  for (const field of FIELDS) {
    const value = Object.prototype.hasOwnProperty.call(given, field) ? given[field] : undefined;
    container.style.setProperty(propertyOf(field), typeof value === 'string' && value.trim() !== '' ? value : defaultTheme[field]);
  }
}

/** Takes away what `applyTheme` set: the list leaves the container as it found it. */
export function removeTheme(container: HTMLElement): void {
  for (const field of FIELDS) container.style.removeProperty(propertyOf(field));
}
