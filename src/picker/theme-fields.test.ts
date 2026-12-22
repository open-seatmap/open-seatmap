// @vitest-environment jsdom
// The theme's fields for muted text, a taken seat's fill, the stage, the
// seat's radius, the plates and the venue's chairs: their defaults, and what
// `applyTheme` sets of them on a container.

import { describe, expect, it } from 'vitest';
import { applyTheme } from './list/apply-theme';
import { defaultTheme } from './theme';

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
});
