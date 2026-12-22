// The state of each seat as the map and the venue's 3D view draw it: one
// derivation, which the map hands its draw and the 3D view colours its chairs
// by.

import { describe, expect, it } from 'vitest';
import { splitChart, type Chart } from '../../format/index';
import type { PickerState } from '../api';
import { built, levelOf, sample } from './canvas-rig.test';
import { detailOf } from './lod';
import { seatStates } from './seat-states';

/** The state of a store that has read every section of a chart, with the taken seats of the places `taken` names and nothing else known. */
function stateOf(chart: Chart, taken: Record<string, string[]>, pending: { add: string[]; remove: string[] } = { add: [], remove: [] }): PickerState {
  const { index, sections } = splitChart(chart);
  return {
    status: 'ready',
    selectable: true,
    map: null,
    index,
    levels: index.levels.map((level) => ({ id: level.id, name: level.name })),
    level: index.levels[0]?.id ?? null,
    sections: Object.fromEntries(sections.map((document) => [document.section.id, document.section])),
    free: {},
    taken: Object.fromEntries(Object.entries(taken).map(([place, seats]) => [place, new Set(seats)])),
    hold: null,
    pending,
    otherHold: null,
    remainingSeconds: null,
    message: null,
    stranded: [],
    maxSeats: 10,
    busy: false,
    categories: {},
    holdFlags: {},
    holdSections: {},
    accessibleSeats: 'reserved',
    confirmation: null,
    awaitingHost: null,
  };
}

describe('seatStates', () => {
  it("seatStates agrees with the map's states: pending, releasing, yours, taken, free, and unknown where the place has no taken entry", () => {
    const chart = sample('theatre-50');
    // S1's taken seats are known; S2 has no entry, as a place the store has closed.
    const state = stateOf(chart, { S1: ['S1-B-1', 'S1-C-1'] }, { add: ['S1-B-2'], remove: ['S1-B-3'] });
    const held = new Set(['S1-B-3', 'S1-B-4', 'S2-D-1']);
    const states = seatStates(state, held);
    expect(['S1-B-2', 'S1-B-3', 'S1-B-4', 'S1-B-1', 'S1-B-5', 'S2-D-2', 'S2-D-1', 'no-such-seat'].map((id) => states(id))).toEqual([
      'pending',
      'releasing',
      'yours',
      'taken',
      'free',
      'unknown',
      'yours',
      'unknown',
    ]);

    // What the map's draw is handed: the seats on their way as sets, the hold and the taken seats as the store has them,
    // the same sets for as long as the store keeps the same `pending`.
    expect([...states.pending]).toEqual(['S1-B-2']);
    expect([...states.releasing]).toEqual(['S1-B-3']);
    expect(states.yours).toBe(held);
    expect(states.taken).toBe(state.taken);
    const again = seatStates({ ...state, taken: { ...state.taken, S2: new Set() } }, held);
    expect(again.pending).toBe(states.pending);
    expect(again.releasing).toBe(states.releasing);
    expect(again('S2-D-2')).toBe('free');

    // The map draws a place with no entry in `taken` whole, with no mark of a seat: every seat of it that is not the
    // buyer's own is unknown here, and no seat of a place the map draws seat by seat is.
    const level = levelOf(built(chart).model, 'main');
    let counted = 0;
    for (const place of level.places) {
      const drawnSeatBySeat = detailOf(place, 1, state.taken).lod !== 'sections';
      for (const id of place.seats?.ids ?? []) {
        if (held.has(id) || state.pending.add.includes(id)) continue;
        expect(states(id) === 'unknown', id).toBe(!drawnSeatBySeat);
        counted += 1;
      }
    }
    expect(counted).toBe(46);

    // A table's seats too, by the table's own entry.
    const club = sample('club-12');
    expect(seatStates(stateOf(club, { T1: ['T1-2'] }), new Set())('T1-1')).toBe('free');
    expect(seatStates(stateOf(club, { T1: ['T1-2'] }), new Set())('T1-2')).toBe('taken');
    expect(seatStates(stateOf(club, {}), new Set())('T1-1')).toBe('unknown');
  });
});
