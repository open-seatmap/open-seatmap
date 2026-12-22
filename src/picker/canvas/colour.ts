// The colours a draw reads: a colour of a theme as its channels, the contrast
// of two colours, and the ink of a label or a seat's number, the one of two
// colours that stands out from what it is drawn on. Pure functions of what
// they are handed, shared by the renderer's labels and the marks of seats.

import type { PickerTheme } from '../theme';

/** A number of a colour function: a number, or a percentage of `full`; `undefined` for anything else. */
function amount(text: string, full: number): number | undefined {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(%?)$/.exec(text);
  if (match === null) return undefined;
  const value = Number(match[1]);
  return match[2] === '%' ? (value / 100) * full : value;
}

/** A hue in degrees, written as a number or with `deg`, `grad`, `rad` or `turn`. */
function hueOf(text: string): number | undefined {
  const match = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(deg|grad|rad|turn)?$/.exec(text);
  if (match === null) return undefined;
  const value = Number(match[1]);
  const unit = match[2] ?? 'deg';
  return unit === 'deg' ? value : unit === 'grad' ? value * 0.9 : unit === 'rad' ? (value * 180) / Math.PI : value * 360;
}

const clamp = (value: number, most: number): number => Math.min(most, Math.max(0, value));

/**
 * A colour as its three channels from 0 to 255 and its opacity from 0 to 1,
 * where it is written in one of these forms, as a theme may hold it: `#RGB`,
 * `#RGBA`, `#RRGGBB` or `#RRGGBBAA`; `rgb()` or `rgba()`, with commas or with
 * spaces and an optional `/ alpha`, each channel a number or a percentage;
 * `hsl()` or `hsla()` the same way, the hue a number or in `deg`, `grad`,
 * `rad` or `turn`. Values out of range are clamped, as CSS clamps them.
 * `undefined` for any other form: a named colour, a system colour, a newer
 * function. A draw has the context read those for it (`readColour`).
 */
export function parseColour(colour: string): [number, number, number, number] | undefined {
  const text = typeof colour === 'string' ? colour.trim().toLowerCase() : '';
  const hex = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/.exec(text);
  if (hex !== null) {
    const digits = hex[1] as string;
    const full = digits.length <= 4 ? [...digits].map((digit) => digit + digit).join('') : digits;
    const [r, g, b, a] = [0, 2, 4, 6].map((at) => parseInt(full.slice(at, at + 2), 16));
    return [r as number, g as number, b as number, full.length === 8 ? (a as number) / 255 : 1];
  }
  const call = /^(rgba?|hsla?)\((.*)\)$/.exec(text);
  if (call === null) return undefined;
  const inner = (call[2] as string).trim();
  let parts: string[];
  if (inner.includes(',')) parts = inner.split(',').map((part) => part.trim());
  else {
    const [main, alpha, extra] = inner.split('/');
    if (extra !== undefined || main === undefined) return undefined;
    parts = main.trim().split(/\s+/);
    if (alpha !== undefined) parts.push(alpha.trim());
  }
  if (parts.length !== 3 && parts.length !== 4) return undefined;
  const alpha = parts.length === 4 ? amount(parts[3] as string, 1) : 1;
  if (alpha === undefined) return undefined;
  if ((call[1] as string).startsWith('rgb')) {
    const values = parts.slice(0, 3).map((part) => amount(part, 255));
    if (values.some((value) => value === undefined)) return undefined;
    const [r, g, b] = values.map((value) => Math.round(clamp(value as number, 255)));
    return [r as number, g as number, b as number, clamp(alpha, 1)];
  }
  const hue = hueOf(parts[0] as string);
  const saturation = /%$/.test(parts[1] as string) ? amount(parts[1] as string, 1) : undefined;
  const lightness = /%$/.test(parts[2] as string) ? amount(parts[2] as string, 1) : undefined;
  if (hue === undefined || saturation === undefined || lightness === undefined) return undefined;
  const [h, sat, light] = [(((hue % 360) + 360) % 360) / 360, clamp(saturation, 1), clamp(lightness, 1)];
  const q = light < 0.5 ? light * (1 + sat) : light + sat - light * sat;
  const p = 2 * light - q;
  const channel = (t: number): number => {
    const u = t < 0 ? t + 1 : t > 1 ? t - 1 : t;
    const value = u < 1 / 6 ? p + (q - p) * 6 * u : u < 1 / 2 ? q : u < 2 / 3 ? p + (q - p) * (2 / 3 - u) * 6 : p;
    return Math.round(value * 255);
  };
  return sat === 0 ? [Math.round(light * 255), Math.round(light * 255), Math.round(light * 255), clamp(alpha, 1)] : [channel(h + 1 / 3), channel(h), channel(h - 1 / 3), clamp(alpha, 1)];
}

/**
 * What is painted under a point: `ground`, the colour there, where it can be
 * read; and `fill`, the topmost fill there whose colour can be read, as a
 * fallback where the ground cannot.
 */
export interface Ground {
  ground: number[] | undefined;
  fill: number[] | undefined;
}

/** The relative luminance of a colour, as WCAG 2 defines it. */
const luminanceOf = (rgb: readonly number[]): number => {
  const [r, g, b] = rgb.map((value) => {
    const c = value / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
};

/** The contrast ratio of two colours, from 1 to 21, as WCAG 2 defines it. */
export function contrastOf(a: readonly number[], b: readonly number[]): number {
  const [la, lb] = [luminanceOf(a), luminanceOf(b)];
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

/** The contrast a label has against what is under it, at the least. */
export const LABEL_CONTRAST = 4.5;

/**
 * The colour of a label on a ground: the theme's text or its background,
 * whichever has the more contrast with the ground, where that is 4.5 to 1 or
 * more; else black or white, whichever has the more, which is always more
 * than 4.5 to 1. Where the ground cannot be read but the fill the label is on
 * can, black or white against that fill. Where neither can be read, the
 * theme's text, which the theme pairs with its background.
 */
export function inkOn(ground: Ground, theme: Pick<PickerTheme, 'text' | 'background'>, read: (colour: string) => readonly number[] | undefined = parseColour): string {
  const under = ground.ground ?? ground.fill;
  if (under === undefined) return theme.text;
  if (ground.ground !== undefined) {
    let best: string | undefined;
    let most = 0;
    for (const token of [theme.text, theme.background]) {
      const rgb = read(token);
      if (rgb === undefined || (rgb[3] ?? 1) < 1) continue;
      const ratio = contrastOf(rgb, under);
      if (ratio > most) {
        best = token;
        most = ratio;
      }
    }
    if (best !== undefined && most >= LABEL_CONTRAST) return best;
  }
  return contrastOf([0, 0, 0], under) >= contrastOf([255, 255, 255], under) ? '#000000' : '#FFFFFF';
}
