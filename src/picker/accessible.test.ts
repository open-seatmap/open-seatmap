import { describe, expect, it } from 'vitest';
import { splitChart, type Chart, type Seat } from '../format/index';
import { companionsLeftAlone, companionsNewlyAlone, hasBothFlags, isCompanion, isWheelchair, sameLine, wheelchairSpacesBeside, wheelchairSpacesFor, type Standing } from './accessible';
import * as entry from './index';
import { MIXED, THEATRE, flagged } from './rig.test';

// theatre-50 with more flags: row A as the sample has it (S1-A-1 a wheelchair space, S1-A-2 its companion); row B
// with two wheelchair spaces and one companion seat between other seats; row C with two seats that have both flags,
// and a companion seat, S1-C-5, whose only wheelchair spaces they are.
const FLAGS = flagged(THEATRE, {
  'S1-B-4': ['wheelchair'],
  'S1-B-5': ['companion'],
  'S1-B-6': ['wheelchair'],
  'S1-C-1': ['wheelchair', 'companion'],
  'S1-C-2': ['companion', 'wheelchair'],
  'S1-C-5': ['companion'],
  'S1-C-9': ['restricted_view'],
});
// mixed-floor with a wheelchair space and its companion at the table T2.
const TABLES = flagged(MIXED, { 'T2-3': ['wheelchair'], 'T2-4': ['companion'] });

/** Where every seat of a chart stands, by seat id. */
function standings(chart: Chart): Map<string, Standing> {
  const all = new Map<string, Standing>();
  for (const level of chart.levels) {
    for (const section of level.sections ?? []) for (const row of section.rows) for (const seat of row.seats) all.set(seat.id, { seat, row, place: section });
    for (const table of level.tables ?? []) for (const seat of table.seats) all.set(seat.id, { seat, row: undefined, place: table });
  }
  return all;
}

const IN_FLAGS = standings(FLAGS);
const AT_TABLES = standings(TABLES);
const at = (all: Map<string, Standing>, id: string): Standing => {
  const found = all.get(id);
  if (found === undefined) throw new Error(`no seat ${id}`);
  return found;
};
const idsOf = (seats: readonly Seat[]): string[] => seats.map((seat) => seat.id);
const range = (prefix: string, from: number, to: number): string[] => Array.from({ length: to - from + 1 }, (_, i) => `${prefix}${from + i}`);

describe('which seats are wheelchair spaces and which are companion seats', () => {
  it('a seat is what its flags say, and a seat with both flags is a wheelchair space and no companion seat', () => {
    const flags = (id: string): [boolean, boolean] => [isWheelchair(at(IN_FLAGS, id).seat), isCompanion(at(IN_FLAGS, id).seat)];
    expect(flags('S1-A-1')).toStrictEqual([true, false]);
    expect(flags('S1-A-2')).toStrictEqual([false, true]);
    // Whichever of the two flags the chart writes first.
    expect(flags('S1-C-1')).toStrictEqual([true, false]);
    expect(flags('S1-C-2')).toStrictEqual([true, false]);
    expect(flags('S1-C-5')).toStrictEqual([false, true]);
    expect(flags('S1-C-9')).toStrictEqual([false, false]);
    expect(flags('S1-A-3')).toStrictEqual([false, false]);
  });

  it('hasBothFlags tells the seat that can serve either way from a space that is a space only and from a companion seat', () => {
    const both = (id: string): boolean => hasBothFlags(at(IN_FLAGS, id).seat);
    expect(both('S1-C-1')).toBe(true);
    expect(both('S1-C-2')).toBe(true);
    expect(both('S1-A-1')).toBe(false);
    expect(both('S1-A-2')).toBe(false);
    expect(both('S1-C-5')).toBe(false);
    expect(both('S1-C-9')).toBe(false);
  });
});

describe('the same row or the same table', () => {
  it('for a seat in a row: the seats of that row, in its order, and of no other row of the section', () => {
    expect(idsOf(sameLine(at(IN_FLAGS, 'S1-B-5')))).toStrictEqual(range('S1-B-', 1, 10));
    expect(idsOf(sameLine(at(IN_FLAGS, 'S1-A-1')))).toStrictEqual(range('S1-A-', 1, 10));
  });

  it('for a seat at a table: the seats of that table, which counts as the row', () => {
    expect(idsOf(sameLine(at(AT_TABLES, 'T2-4')))).toStrictEqual(range('T2-', 1, 6));
    expect(idsOf(sameLine(at(AT_TABLES, 'T1-1')))).toStrictEqual(range('T1-', 1, 6));
  });
});

describe('the wheelchair spaces a seat stands with', () => {
  it('the seats of its row that are flagged wheelchair, in the order of the row', () => {
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S1-A-2'))).toStrictEqual(['S1-A-1']);
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S1-B-5'))).toStrictEqual(['S1-B-4', 'S1-B-6']);
    // Any seat of the row stands with them, however far along the row it is.
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S1-B-10'))).toStrictEqual(['S1-B-4', 'S1-B-6']);
  });

  it('never the seat itself: a wheelchair space is not beside itself', () => {
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S1-A-1'))).toStrictEqual([]);
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S1-B-4'))).toStrictEqual(['S1-B-6']);
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S1-C-1'))).toStrictEqual(['S1-C-2']);
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S1-C-2'))).toStrictEqual(['S1-C-1']);
  });

  it('a seat with both flags is among the wheelchair spaces a companion seat of its row stands with', () => {
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S1-C-5'))).toStrictEqual(['S1-C-1', 'S1-C-2']);
  });

  it('none of another row, and at a table those of the table', () => {
    expect(wheelchairSpacesBeside(at(IN_FLAGS, 'S2-D-1'))).toStrictEqual([]);
    expect(wheelchairSpacesBeside(at(AT_TABLES, 'T2-4'))).toStrictEqual(['T2-3']);
    expect(wheelchairSpacesBeside(at(AT_TABLES, 'T3-4'))).toStrictEqual([]);
    // The table's space is not beside a seat of a row, nor the row's beside a seat of the table.
    expect(wheelchairSpacesBeside(at(AT_TABLES, 'S1-1-2'))).toStrictEqual(['S1-1-1']);
  });
});

describe('the companion seats a set of wanted seats leaves without a wheelchair space', () => {
  const alone = (all: Map<string, Standing>, ...wanted: string[]): string[] => companionsLeftAlone(new Set(wanted), (id) => all.get(id));

  it('a companion seat alone, and one with seats that are no wheelchair space', () => {
    expect(alone(IN_FLAGS, 'S1-A-2')).toStrictEqual(['S1-A-2']);
    expect(alone(IN_FLAGS, 'S1-A-2', 'S1-A-3', 'S1-B-1')).toStrictEqual(['S1-A-2']);
  });

  it('not one whose wheelchair space is wanted with it', () => {
    expect(alone(IN_FLAGS, 'S1-A-1', 'S1-A-2')).toStrictEqual([]);
    expect(alone(IN_FLAGS, 'S1-B-5', 'S1-B-6')).toStrictEqual([]);
    expect(alone(IN_FLAGS, 'S1-B-4', 'S1-B-5')).toStrictEqual([]);
    expect(alone(AT_TABLES, 'T2-3', 'T2-4')).toStrictEqual([]);
  });

  it('a wheelchair space of another row or of another table does not count', () => {
    expect(alone(IN_FLAGS, 'S1-A-2', 'S1-B-4')).toStrictEqual(['S1-A-2']);
    expect(alone(AT_TABLES, 'T2-4', 'S1-1-1')).toStrictEqual(['T2-4']);
    expect(alone(AT_TABLES, 'S1-1-2', 'T2-3')).toStrictEqual(['S1-1-2']);
  });

  it('a seat with both flags is a wheelchair space: it is never left alone, with or without another beside it', () => {
    expect(alone(IN_FLAGS, 'S1-C-1')).toStrictEqual([]);
    expect(alone(IN_FLAGS, 'S1-C-1', 'S1-C-3')).toStrictEqual([]);
    expect(alone(IN_FLAGS, 'S1-C-1', 'S1-C-2')).toStrictEqual([]);
    expect(alone(IN_FLAGS, 'S1-C-2', 'S1-A-2')).toStrictEqual(['S1-A-2']);
  });

  it('and it is a wheelchair space for a companion seat of its row: with one of them wanted, the companion seat is not alone', () => {
    expect(alone(IN_FLAGS, 'S1-C-5')).toStrictEqual(['S1-C-5']);
    expect(alone(IN_FLAGS, 'S1-C-5', 'S1-C-1')).toStrictEqual([]);
    expect(alone(IN_FLAGS, 'S1-C-2', 'S1-C-5')).toStrictEqual([]);
    expect(alone(IN_FLAGS, 'S1-C-5', 'S1-C-4', 'S1-B-4')).toStrictEqual(['S1-C-5']);
  });

  it('a wheelchair space alone, and seats with no flag, leave nothing', () => {
    expect(alone(IN_FLAGS, 'S1-A-1')).toStrictEqual([]);
    expect(alone(IN_FLAGS, 'S1-A-3', 'S1-C-9', 'S2-D-1')).toStrictEqual([]);
    expect(alone(IN_FLAGS)).toStrictEqual([]);
  });

  it('answers them in the order they were wanted in', () => {
    expect(alone(IN_FLAGS, 'S1-C-5', 'S1-B-5', 'S1-A-2')).toStrictEqual(['S1-C-5', 'S1-B-5', 'S1-A-2']);
    expect(alone(IN_FLAGS, 'S1-A-2', 'S1-B-5', 'S1-C-5')).toStrictEqual(['S1-A-2', 'S1-B-5', 'S1-C-5']);
  });

  it('companionsNewlyAlone: those a change leaves alone that were not alone before it', () => {
    const newly = (before: string[], after: string[]): string[] => companionsNewlyAlone(new Set(before), new Set(after), (id) => IN_FLAGS.get(id));
    expect(newly([], ['S1-A-2'])).toStrictEqual(['S1-A-2']);
    expect(newly(['S1-A-1', 'S1-A-2'], ['S1-A-2'])).toStrictEqual(['S1-A-2']);
    expect(newly(['S1-A-2'], ['S1-A-2', 'S1-B-1'])).toStrictEqual([]);
    expect(newly(['S1-A-2'], ['S1-A-2', 'S1-B-5'])).toStrictEqual(['S1-B-5']);
    expect(newly(['S1-A-2', 'S1-B-1'], ['S1-A-2'])).toStrictEqual([]);
    expect(newly(['S1-A-1'], ['S1-A-1', 'S1-A-2'])).toStrictEqual([]);
  });

  it('a seat nobody can say the place of is left out, and is no wheelchair space for another', () => {
    const known = new Map([...IN_FLAGS].filter(([id]) => id !== 'S1-A-1' && id !== 'S1-B-5'));
    // S1-B-5 is a companion seat with no space wanted: where it stands is not known, so nothing is said of it.
    expect(companionsLeftAlone(new Set(['S1-B-5']), (id) => known.get(id))).toStrictEqual([]);
    // S1-A-2 is known, and its row is the chart's row whatever is known of S1-A-1: the space counts.
    expect(companionsLeftAlone(new Set(['S1-A-2', 'S1-A-1']), (id) => known.get(id))).toStrictEqual([]);
    expect(companionsLeftAlone(new Set(['S1-A-2', 'nowhere']), (id) => known.get(id))).toStrictEqual(['S1-A-2']);
  });
});

describe('wheelchairSpacesFor: the wheelchair spaces a companion seat accompanies, from what a store shows of the chart', () => {
  const split = splitChart(FLAGS);
  const whole = { index: split.index, sections: Object.fromEntries(split.sections.map((document) => [document.section.id, document.section])) };
  const tables = splitChart(TABLES);

  it('for a companion seat in a section that is loaded: the wheelchair spaces of its row', () => {
    expect(wheelchairSpacesFor('S1-A-2', whole)).toStrictEqual(['S1-A-1']);
    expect(wheelchairSpacesFor('S1-B-5', whole)).toStrictEqual(['S1-B-4', 'S1-B-6']);
    // Seats with both flags are wheelchair spaces a companion seat accompanies.
    expect(wheelchairSpacesFor('S1-C-5', whole)).toStrictEqual(['S1-C-1', 'S1-C-2']);
  });

  it('is what the picker\'s entry hands a host, and of these rules the only one it hands on', () => {
    expect(entry.wheelchairSpacesFor).toBe(wheelchairSpacesFor);
    const names = Object.keys(entry);
    for (const name of ['companionsLeftAlone', 'companionsNewlyAlone', 'hasBothFlags', 'isCompanion', 'isWheelchair', 'sameLine', 'wheelchairSpacesBeside']) expect(names).not.toContain(name);
  });

  it('for a companion seat at a table: the wheelchair spaces of the table, which the index has whole', () => {
    expect(wheelchairSpacesFor('T2-4', { index: tables.index, sections: {} })).toStrictEqual(['T2-3']);
  });

  it('nothing for a seat that is no companion seat, for a seat of a section that is not loaded, and for no seat at all', () => {
    expect(wheelchairSpacesFor('S1-A-1', whole)).toStrictEqual([]);
    // A seat with both flags is a wheelchair space: it accompanies none.
    expect(wheelchairSpacesFor('S1-C-1', whole)).toStrictEqual([]);
    expect(wheelchairSpacesFor('S1-B-10', whole)).toStrictEqual([]);
    expect(wheelchairSpacesFor('S1-A-2', { index: split.index, sections: {} })).toStrictEqual([]);
    expect(wheelchairSpacesFor('S1-A-2', { index: split.index, sections: { S1: undefined } })).toStrictEqual([]);
    expect(wheelchairSpacesFor('S1-A-2', { index: null, sections: {} })).toStrictEqual([]);
    expect(wheelchairSpacesFor('nowhere', whole)).toStrictEqual([]);
    expect(wheelchairSpacesFor('T2-3', { index: tables.index, sections: {} })).toStrictEqual([]);
  });
});
