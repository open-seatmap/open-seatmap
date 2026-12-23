import { describe, expect, it } from 'vitest';
import { PICKER_CODES, SERVICE_CODES } from './codes';
import { STRING_KEYS, defaultStrings, formatString, missingStringKeys, type PickerStrings, type StringKey } from './strings';

describe('the strings of the picker', () => {
  it('missingStringKeys(defaultStrings) is empty', () => {
    expect(missingStringKeys(defaultStrings)).toEqual([]);
  });

  it('missingStringKeys({}) lists every key', () => {
    expect(missingStringKeys({})).toEqual([...STRING_KEYS]);
    expect(new Set(STRING_KEYS).size).toBe(STRING_KEYS.length);
    expect(Object.keys(defaultStrings).sort()).toEqual([...STRING_KEYS].sort());
  });

  it('every code of PICKER_CODES that is a service code has a code. key, and so have NETWORK and unknown', () => {
    const keys: readonly string[] = STRING_KEYS;
    for (const code of Object.keys(PICKER_CODES)) {
      if (SERVICE_CODES.includes(code)) expect(keys).toContain(`code.${code}`);
    }
    expect(SERVICE_CODES).toHaveLength(17);
    expect(keys).toContain('code.NETWORK');
    expect(keys).toContain('code.unknown');
    // No `code.` key stands for a code the table does not have.
    const codes = keys.filter((key) => key.startsWith('code.')).map((key) => key.slice('code.'.length));
    expect(codes.sort()).toEqual([...Object.keys(PICKER_CODES), 'unknown'].sort());
  });

  it('has the keys a picker draws with: views, levels, sections, seats, the cart, the countdown and the map states', () => {
    const wanted: StringKey[] = [
      'view.list', 'view.map', 'level.name', 'level.switch', 'section.name', 'section.free', 'row.name',
      'seat.name', 'seat.free', 'seat.taken', 'seat.yours', 'seat.pending', 'seat.wheelchair', 'seat.companion', 'seat.restrictedView',
      'cart.heading', 'cart.empty', 'cart.remove', 'cart.release', 'countdown.label', 'countdown.announce', 'countdown.ended',
      'best.heading', 'best.category', 'best.quantity', 'best.submit', 'area.quantity', 'area.submit', 'hint.stranded',
      'limit.max', 'limit.category', 'other.heading', 'other.release', 'map.zoomIn', 'map.zoomOut', 'map.fit',
      'status.loading', 'status.unavailable', 'status.viewOnly',
      'state.paused_admissions', 'state.paused_holds', 'state.paused_payments', 'state.closed', 'hold.booked',
      // What the list draws beyond those: a way to try again where the map is unavailable, a way to start again where
      // a hold to resume cannot be read, the places of a standing area in the cart, how many of the best seats are to
      // be wheelchair spaces, and what the buyer reads where a tap went into a hold another window made.
      'status.retry', 'hold.startAgain', 'cart.places', 'best.wheelchair', 'hold.joined',
      // The punctuation of a name and the form of the clock, which a language may write otherwise, and what the cart
      // says of a seat it cannot remove on its own.
      'text.separator', 'countdown.time', 'cart.notFound',
    ];
    const keys: readonly string[] = STRING_KEYS;
    for (const key of wanted) expect(keys).toContain(key);
  });

  it('has the texts of accessible seats: the notice for a wheelchair space, its two answers, and the three of a companion seat', () => {
    const wanted: StringKey[] = [
      'wheelchair.notice', 'wheelchair.confirm', 'wheelchair.cancel',
      'companion.needsWheelchair', 'companion.noWheelchairFree', 'companion.removedWith', 'code.COMPANION_NEEDS_WHEELCHAIR',
    ];
    const keys: readonly string[] = STRING_KEYS;
    for (const key of wanted) expect(keys).toContain(key);
    // The two answers are short, for a button; none of the texts leaves a placeholder unfilled.
    expect((defaultStrings['wheelchair.confirm'] as string).length).toBeLessThan(40);
    expect((defaultStrings['wheelchair.cancel'] as string).length).toBeLessThan(40);
    for (const key of wanted) expect(formatString(undefined, key, { count: 1 })).not.toMatch(/[{}]/);
    // The default says how many companion seats went, in a form that needs no plural.
    expect(defaultStrings['companion.removedWith']).toContain('{count}');
    expect(formatString(undefined, 'companion.removedWith', { count: 1 })).toMatch(/\b1\b/);
    expect(formatString(undefined, 'companion.removedWith', { count: 3 })).toMatch(/\b3\b/);
    // The rule is said as the rule is: the same row or the same table, and in words that do not also mean "not free".
    for (const key of ['companion.needsWheelchair', 'companion.noWheelchairFree', 'code.COMPANION_NEEDS_WHEELCHAIR'] as const) {
      const text = defaultStrings[key] as string;
      expect(text, key).toContain('in the same row or at the same table');
      expect(text, key).not.toMatch(/\btaken\b|\bbeside\b/);
    }
    expect(defaultStrings['companion.removedWith']).not.toMatch(/\bbeside\b|seating/);
    // Where no wheelchair space of the row is free, the buyer is told so, and is not told to choose one.
    expect(defaultStrings['companion.needsWheelchair']).toMatch(/Please choose the wheelchair space first\.$/);
    expect(defaultStrings['companion.noWheelchairFree']).toMatch(/\bnone is free\b/);
    expect(defaultStrings['companion.noWheelchairFree']).not.toMatch(/choose the wheelchair space/);
    // Three situations, three texts: a host that translates one does not find it used for another.
    expect(new Set([defaultStrings['companion.needsWheelchair'], defaultStrings['companion.noWheelchairFree'], defaultStrings['code.COMPANION_NEEDS_WHEELCHAIR']]).size).toBe(3);
    // A host's own text is handed how many companion seats went with the space.
    const plural = (vars: Record<string, string | number>): string => (vars.count === 1 ? 'one seat went with it' : `${vars.count} seats went with it`);
    expect(formatString({ 'companion.removedWith': plural }, 'companion.removedWith', { count: 2 })).toBe('2 seats went with it');
  });

  it('a key whose value is neither a text nor a function is missing, and so is an empty text', () => {
    const strings = { ...defaultStrings, 'view.list': '', 'view.map': 7 } as unknown as Partial<PickerStrings>;
    expect(missingStringKeys(strings)).toEqual(['view.list', 'view.map']);
    expect(missingStringKeys(null as unknown as Partial<PickerStrings>)).toEqual([...STRING_KEYS]);
  });

  it('a tap that went into a hold of another window is not answered with the text of a hold that ended', () => {
    // The buyer holds what they chose: the text says what changed, and says nothing of choosing again.
    const text = defaultStrings['hold.joined'] as string;
    expect(text).not.toBe(defaultStrings['code.HOLD_ENDED']);
    expect(text).not.toMatch(/no longer held|choose again|try again/i);
    expect(formatString(undefined, 'cart.places', { count: 3 })).toMatch(/\b3\b/);
  });

  it("has the map's word for a stage the chart does not name: map.stage, Stage, with no placeholder", () => {
    const keys: readonly string[] = STRING_KEYS;
    expect(keys).toContain('map.stage');
    expect(defaultStrings['map.stage']).toBe('Stage');
    expect(formatString({ 'map.stage': 'Bühne' }, 'map.stage')).toBe('Bühne');
  });

  it("has the words of a place's caption: section.category, {name} · {price}, and section.summary, {category} · {free}", () => {
    const keys: readonly string[] = STRING_KEYS;
    expect(keys).toContain('section.category');
    expect(keys).toContain('section.summary');
    expect(defaultStrings['section.category']).toBe('{name} · {price}');
    expect(defaultStrings['section.summary']).toBe('{category} · {free}');
    expect(formatString(undefined, 'section.category', { name: 'Band A', price: '$25.00' })).toBe('Band A · $25.00');
    expect(formatString(undefined, 'section.summary', { category: 'Band A · $25.00', free: 'Free: 23' })).toBe('Band A · $25.00 · Free: 23');
    expect(formatString({ 'section.category': '{price} ({name})' }, 'section.category', { name: 'A석', price: '₩25,000' })).toBe('₩25,000 (A석)');
  });

  it("has the words of the venue's 3D view: the seven keys, each with its English and no placeholder", () => {
    const keys: readonly string[] = STRING_KEYS;
    const wanted: [StringKey, string][] = [
      ['view.venue3d', '3D'],
      ['venue3d.fromSeat', 'View from your seat'],
      ['venue3d.wholeVenue', 'Whole venue'],
      ['venue3d.dragHint', 'Drag to look around'],
      ['venue3d.unavailable', '3D view is not available here. The seat map still works.'],
      ['venue3d.description', 'A 3D picture of the venue. The seat map and the list show the same seats.'],
      ['venue3d.keyboardNote', 'This 3D map works with a pointer or touch. To choose seats with a keyboard or a screen reader, use the List view.'],
    ];
    for (const [key, english] of wanted) {
      expect(keys, key).toContain(key);
      expect(defaultStrings[key], key).toBe(english);
      expect(formatString(undefined, key), key).not.toMatch(/[{}]/);
    }
    // The switch reads Map, 3D, List in the order of the keys too.
    expect(keys.indexOf('view.venue3d')).toBe(keys.indexOf('view.map') + 1);
    expect(formatString({ 'view.venue3d': '3D 보기' }, 'view.venue3d')).toBe('3D 보기');
  });

  it('a section is named by its own name; the separator and the clock give the English forms', () => {
    expect(formatString(undefined, 'section.name', { name: 'Section 1' })).toBe('Section 1');
    expect(defaultStrings['text.separator']).toBe(', ');
    expect(formatString(undefined, 'countdown.time', { minutes: 4, seconds: '05' })).toBe('4:05');
  });

  it('every default is a text that is not empty, and the defaults cannot be changed', () => {
    for (const key of STRING_KEYS) {
      const value = defaultStrings[key];
      expect(typeof value).toBe('string');
      expect((value as string).trim()).not.toBe('');
    }
    expect(Object.isFrozen(defaultStrings)).toBe(true);
  });

  it('formatString fills {name} placeholders, and falls back to the default for a key the host left out', () => {
    expect(formatString({ 'level.name': 'Floor {name}' }, 'level.name', { name: 'Balcony' })).toBe('Floor Balcony');
    expect(formatString({}, 'limit.max', { max: 8 })).toBe(formatString(undefined, 'limit.max', { max: 8 }));
    expect(formatString(undefined, 'limit.max', { max: 8 })).toContain('8');
    expect(formatString(undefined, 'code.HOLD_LIMIT_REACHED', { max: 4 })).toContain('4');
  });

  it('formatString leaves a placeholder it has no value for, and takes a value as text, never as a pattern', () => {
    expect(formatString({ 'level.name': '{name} of {venue}' }, 'level.name', { name: '$&{name}' })).toBe('$&{name} of {venue}');
    expect(formatString({ 'level.name': '{constructor}' }, 'level.name', {})).toBe('{constructor}');
  });

  it('formatString calls a function with the values, and uses the default when the function throws or answers no text', () => {
    const plural = (vars: Record<string, string | number>): string => (vars.max === 1 ? 'one seat' : `${vars.max} seats`);
    expect(formatString({ 'limit.max': plural }, 'limit.max', { max: 1 })).toBe('one seat');
    expect(formatString({ 'limit.max': plural }, 'limit.max', { max: 3 })).toBe('3 seats');
    const broken = { 'limit.max': () => { throw new Error('no'); }, 'view.map': () => 7 } as unknown as Partial<PickerStrings>;
    expect(formatString(broken, 'limit.max', { max: 2 })).toBe(formatString(undefined, 'limit.max', { max: 2 }));
    expect(formatString(broken, 'view.map')).toBe(defaultStrings['view.map']);
  });
});
