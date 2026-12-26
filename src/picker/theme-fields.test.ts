// @vitest-environment jsdom
// The theme's fields for muted text, a taken seat's fill, the stage, the
// seat's radius, the plates and the venue's chairs: their defaults, and what
// `applyTheme` sets of them on a container, and the fallbacks `picker.css`
// reads them with.

import { readFileSync } from 'node:fs';
import { URL as NodeUrl } from 'node:url';
import { describe, expect, it } from 'vitest';
import { applyTheme } from './list/apply-theme';
import { defaultTheme } from './theme';

/** The field of the theme a custom property is set for, as `applyTheme` names it: `--sp-seat-free` is `seatFree`. */
const fieldOf = (property: string): string => property.slice('--sp-'.length).replace(/-([a-z])/g, (_whole, letter: string) => letter.toUpperCase());

/** Each `var(--sp-…)` of a stylesheet: its custom property, and its fallback as written, or `undefined` where it has none. */
function readsOf(css: string): { property: string; fallback: string | undefined }[] {
  const reads: { property: string; fallback: string | undefined }[] = [];
  for (const match of css.matchAll(/var\(\s*(--sp-[a-z-]+)\s*([,)])/g)) {
    const property = match[1] ?? '';
    const start = (match.index ?? 0) + match[0].length;
    if (match[2] === ')') {
      reads.push({ property, fallback: undefined });
      continue;
    }
    // The fallback runs to the parenthesis that closes this `var(`, and may hold a `var(` of its own.
    let depth = 1;
    let end = start;
    for (; end < css.length && depth > 0; end += 1) {
      if (css[end] === '(') depth += 1;
      else if (css[end] === ')') depth -= 1;
    }
    reads.push({ property, fallback: css.slice(start, end - 1).trim() });
  }
  return reads;
}

describe("the theme's fields", () => {
  it('the default theme carries four new colours and two numbers', () => {
    expect(defaultTheme).toMatchObject({ textMuted: '#57606A', seatTakenFill: '#D0D7DE', stageFill: '#D0D7DE', stageText: '#424A53', seatRadius: 0.38, plateAlpha: 0.08 });
    expect('venueColors' in defaultTheme).toBe(false);
  });

  it('applyTheme writes the four colours as custom properties and never a number or a record', () => {
    const el = document.createElement('div');
    applyTheme(el, { textMuted: 'red', seatTakenFill: 'blue', stageFill: 'green', stageText: 'black', seatRadius: 0.26, plateAlpha: 0.06, venueColors: { A: 'white' } });
    expect(el.style.getPropertyValue('--sp-text-muted')).toBe('red');
    expect(el.style.getPropertyValue('--sp-seat-taken-fill')).toBe('blue');
    expect(el.style.getPropertyValue('--sp-stage-fill')).toBe('green');
    expect(el.style.getPropertyValue('--sp-stage-text')).toBe('black');
    expect(el.getAttribute('style')).not.toMatch(/0\.26|0\.06|white/);
  });

  it("every field of the theme that picker.css reads falls back to the default theme's value", () => {
    const css = readFileSync(new NodeUrl('./picker.css', import.meta.url), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');
    const theme: Record<string, unknown> = { ...defaultTheme };
    const reads = readsOf(css).filter(({ property }) => Object.prototype.hasOwnProperty.call(theme, fieldOf(property)));
    expect(new Set(reads.map(({ property }) => property)).size).toBeGreaterThan(5);
    for (const { property, fallback } of reads) expect(fallback, property).toBe(theme[fieldOf(property)]);
  });
});
