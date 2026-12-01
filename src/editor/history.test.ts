import { describe, expect, it } from 'vitest';
import { EditorError, addCategory, createHistory, emptyChart } from './index';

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

  it('canUndo and canRedo say whether undo and redo would change anything, and change nothing themselves', () => {
    const history = createHistory(start);
    const can = (): [boolean, boolean] => [history.canUndo(), history.canRedo()];
    expect(can()).toEqual([false, false]);
    history.apply(first);
    expect(can()).toEqual([true, false]);
    history.apply(second);
    history.undo();
    expect(can()).toEqual([true, true]);
    expect(can()).toEqual([true, true]);
    expect(history.current()).toBe(first);
    history.undo();
    expect(can()).toEqual([false, true]);
    history.redo();
    history.redo();
    expect(can()).toEqual([true, false]);
    history.undo();
    history.apply(start);
    expect(can()).toEqual([true, false]);
  });

  it('keeps at most limit charts to go back to, dropping the oldest', () => {
    const third = addCategory(second, { id: 'C4', name: 'Terrace', color: '#CF222E' });
    const history = createHistory(start, { limit: 2 });
    history.apply(first);
    history.apply(second);
    history.apply(third);
    expect(history.undo()).toBe(true);
    expect(history.undo()).toBe(true);
    expect(history.current()).toBe(first);
    expect(history.canUndo()).toBe(false);
    expect(history.undo()).toBe(false);
    expect(history.redo()).toBe(true);
    expect(history.redo()).toBe(true);
    expect(history.current()).toBe(third);
    // Without a limit, every chart is kept.
    const all = createHistory(start);
    for (const chart of [first, second, third]) all.apply(chart);
    let steps = 0;
    while (all.undo()) steps += 1;
    expect(steps).toBe(3);
  });

  it('refuses a limit that is not a whole number from 1 up', () => {
    for (const limit of [0, -1, 1.5, Number.NaN, '2' as unknown as number]) {
      let error: unknown;
      try {
        createHistory(start, { limit });
      } catch (caught) {
        error = caught;
      }
      expect(error, String(limit)).toBeInstanceOf(EditorError);
      expect((error as EditorError).code).toBe('invalid');
    }
  });

  it('refuses an option it does not know, which would otherwise leave the history without its limit', () => {
    for (const options of [{ limt: 1 }, null, 5]) {
      let error: unknown;
      try {
        createHistory(start, options as unknown as { limit?: number });
      } catch (caught) {
        error = caught;
      }
      expect(error, JSON.stringify(options)).toBeInstanceOf(EditorError);
      expect((error as EditorError).code).toBe('invalid');
    }
  });

  it('keeps each history on its own', () => {
    const one = createHistory(start);
    const two = createHistory(start);
    one.apply(first);
    expect(two.current()).toBe(start);
    expect(two.undo()).toBe(false);
  });
});
