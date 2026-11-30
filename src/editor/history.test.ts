import { describe, expect, it } from 'vitest';
import { addCategory, createHistory, emptyChart } from './index';

const start = emptyChart('Venue', 'cm');
const first = addCategory(start, { id: 'C2', name: 'Box', color: '#8250DF' });
const second = addCategory(first, { id: 'C3', name: 'Gallery', color: '#D29922' });

describe('createHistory', () => {
  it('starts at the chart it is given, with nothing to undo or redo', () => {
    const history = createHistory(start);
    expect(history.current()).toBe(start);
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(false);
    expect(history.current()).toBe(start);
  });

  it('undo after two applies returns the first chart, redo the second, and an apply after an undo drops the redo', () => {
    const history = createHistory(start);
    history.apply(first);
    history.apply(second);
    expect(history.current()).toBe(second);

    expect(history.undo()).toBe(true);
    expect(history.current()).toBe(first);
    expect(history.redo()).toBe(true);
    expect(history.current()).toBe(second);
    expect(history.redo()).toBe(false);

    expect(history.undo()).toBe(true);
    const third = addCategory(first, { id: 'C4', name: 'Terrace', color: '#CF222E' });
    history.apply(third);
    expect(history.current()).toBe(third);
    expect(history.redo()).toBe(false);
    expect(history.current()).toBe(third);

    expect(history.undo()).toBe(true);
    expect(history.current()).toBe(first);
    expect(history.undo()).toBe(true);
    expect(history.current()).toBe(start);
    expect(history.undo()).toBe(false);
    expect(history.current()).toBe(start);
  });

  it('an apply of the chart it holds is no step: there is nothing to undo after it', () => {
    const history = createHistory(start);
    history.apply(start);
    expect(history.undo()).toBe(false);
    history.apply(first);
    history.undo();
    // The redo is kept: nothing was changed.
    history.apply(start);
    expect(history.redo()).toBe(true);
    expect(history.current()).toBe(first);
  });

  it('keeps each history on its own', () => {
    const one = createHistory(start);
    const two = createHistory(start);
    one.apply(first);
    expect(two.current()).toBe(start);
    expect(two.undo()).toBe(false);
  });
});
