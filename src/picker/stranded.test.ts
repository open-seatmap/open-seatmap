import { describe, expect, it } from 'vitest';
import { strandedSeats } from './stranded';

const ROW = ['1', '2', '3', '4', '5'];
const set = (...ids: string[]): ReadonlySet<string> => new Set(ids);

describe('strandedSeats: the free seats a selection leaves with nobody beside them', () => {
  it('selecting 2 with 4 taken strands 3, between the two, and 1, at the end of the row', () => {
    expect(strandedSeats(ROW, set('4'), set('2'))).toEqual(['1', '3']);
  });

  it('selecting 2 alone strands 1, which has the end of the row on its other side', () => {
    expect(strandedSeats(ROW, set(), set('2'))).toEqual(['1']);
  });

  it('selecting 1 and 2 of five strands nothing', () => {
    expect(strandedSeats(ROW, set(), set('1', '2'))).toEqual([]);
  });

  it('a gap between two taken seats is not the buyer\'s doing and is not reported', () => {
    expect(strandedSeats(ROW, set('2', '4'), set())).toEqual([]);
    // Not even when the buyer selects elsewhere in the row: 3 is between two taken seats, and is not reported. 5 is
    // between a taken seat and the buyer's own, and is.
    expect(strandedSeats(['1', '2', '3', '4', '5', '6', '7'], set('2', '4'), set('6', '7'))).toEqual(['5']);
    expect(strandedSeats(['1', '2', '3', '4', '5', '6', '7'], set('2', '4'), set('7'))).toEqual([]);
  });

  it('selecting 4 strands 5 at the far end as it strands 1 at the near one', () => {
    expect(strandedSeats(ROW, set(), set('4'))).toEqual(['5']);
  });

  it('a seat between two selected seats is stranded', () => {
    expect(strandedSeats(ROW, set(), set('2', '4'))).toEqual(['1', '3', '5']);
  });

  it('a seat that is selected or taken is never reported, and nothing is with nothing selected', () => {
    expect(strandedSeats(ROW, set('1', '3', '5'), set('2', '4'))).toEqual([]);
    expect(strandedSeats(ROW, set(), set())).toEqual([]);
    expect(strandedSeats([], set(), set('1'))).toEqual([]);
  });

  it('a row of one seat that is free is not stranded: nothing beside it is selected', () => {
    expect(strandedSeats(['1'], set(), set())).toEqual([]);
  });

  it('a seat the buyer holds and a document lists as taken counts as selected', () => {
    // The buyer's own seats are taken in every document. 2 is theirs, so 1 is stranded by them.
    expect(strandedSeats(ROW, set('2'), set('2'))).toEqual(['1']);
  });

  it('answers in the order of the row and changes none of what it is handed', () => {
    const row = Object.freeze(['c', 'b', 'a', 'd', 'e']);
    const taken = Object.freeze(new Set<string>());
    expect(strandedSeats(row, taken, set('b', 'd'))).toEqual(['c', 'a', 'e']);
  });
});
