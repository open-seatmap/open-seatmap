// @vitest-environment jsdom
// The chart editor's screen, in a document of jsdom: its forms, its panels,
// its undo history, its draft, and what it does on its canvas, driven as a
// person drives them, through the controls and the canvas's pointer events.
// The canvas has a stand-in for its 2D context (`RecordingContext`) and for
// the observer of its size. Every chart a test starts from is a sample of the
// format, as its file has it.

import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { URL as NodeUrl, fileURLToPath } from 'node:url';
import axe from 'axe-core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { validateChart, type Chart, type Problem, type Shape } from '../../format/index';
import { RecordingContext } from '../../picker/canvas/recording-context';
import { fit } from '../../picker/canvas/viewport';
import { serializeChart } from '../index';
import { ChartEditor } from './ChartEditor';
import { DRAFT_DELAY_MS, DRAFT_KEY } from './draft';
import { drawingOf } from './drawing';

// Node's URL: the document's own, which jsdom puts in its place, does not read a file's address.
const sampleText = (name: string): string => readFileSync(new NodeUrl(`../../../spec/v1/samples/${name}.chart.json`, import.meta.url), 'utf8');
const sample = (name: string): Chart => JSON.parse(sampleText(name)) as Chart;

// ——— The browser's parts that jsdom has not: a 2D context, the observer of a size, a URL for a file to save.

const realGetContext = HTMLCanvasElement.prototype.getContext;
const SIZE = { width: 800, height: 600 };

/** An observer of a size that tells at once that what it watches is `SIZE`. */
class SizedObserver {
  private readonly callback: ResizeObserverCallback;

  constructor(callback: ResizeObserverCallback) {
    this.callback = callback;
  }

  observe(target: Element): void {
    const entry = { target, contentRect: { ...SIZE, top: 0, left: 0, right: SIZE.width, bottom: SIZE.height, x: 0, y: 0 } };
    this.callback([entry as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
  }

  unobserve(): void {}

  disconnect(): void {}
}

/** What was saved through the page's URL of a file: the blobs, in order. */
let saved: Blob[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  saved = [];
  HTMLCanvasElement.prototype.getContext = function getContext(kind: string) {
    return kind === '2d' ? new RecordingContext() : null;
  } as unknown as typeof realGetContext;
  vi.stubGlobal('ResizeObserver', SizedObserver);
  // jsdom has no URL of a blob, and does not follow a link: the blob is kept, and the link's click does nothing.
  URL.createObjectURL = vi.fn((blob: Blob) => {
    saved.push(blob);
    return `blob:test/${saved.length}`;
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  HTMLCanvasElement.prototype.getContext = realGetContext;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  localStorage.clear();
});

// ——— A rig: the editor mounted, what it handed `onChange`, and the controls a person uses.

interface Rig {
  root: HTMLElement;
  changes: { chart: Chart; problems: Problem[] }[];
  /** The chart the editor handed `onChange` last, or the one it was given. */
  chart: () => Chart;
  unmount: () => void;
}

function mount(initialChart?: Chart): Rig {
  const changes: { chart: Chart; problems: Problem[] }[] = [];
  const view = render(<ChartEditor initialChart={initialChart} onChange={(chart, problems) => changes.push({ chart, problems })} />);
  const root = view.container.querySelector<HTMLElement>('.se-editor');
  if (root === null) throw new Error('no editor was drawn');
  return {
    root,
    changes,
    chart: () => {
      const last = changes[changes.length - 1];
      if (last !== undefined) return last.chart;
      if (initialChart === undefined) throw new Error('the editor has not changed its chart yet');
      return initialChart;
    },
    unmount: () => view.unmount(),
  };
}

const button = (name: string | RegExp, within_: HTMLElement = document.body): HTMLElement => within(within_).getByRole('button', { name });
const press = (name: string | RegExp, scope?: HTMLElement): void => {
  fireEvent.click(button(name, scope));
};
const region = (name: string | RegExp): HTMLElement => screen.getByRole('region', { name });
const set = (label: string | RegExp, value: string, scope: HTMLElement = document.body): void => {
  fireEvent.change(within(scope).getByLabelText(label), { target: { value } });
};
const tool = (name: string): void => press(name, screen.getByRole('group', { name: 'Tools' }));
/** The outline of the level shown: a button for each section, area, table and shape. */
const outline = (): HTMLElement => region('On this level');
const pick = (name: string | RegExp): void => press(name, outline());
const selected = (): string => within(region('Selection')).getByRole('heading').textContent ?? '';
const status = (rig: Rig): string => rig.root.querySelector('[role="status"]')?.textContent ?? '';
const disabled = (name: string): boolean => button(name).getAttribute('aria-disabled') === 'true';

const seatsOf = (chart: Chart): number =>
  chart.levels.reduce(
    (sum, level) =>
      sum + (level.sections ?? []).reduce((count, section) => count + section.rows.reduce((rows, row) => rows + row.seats.length, 0), 0) + (level.tables ?? []).reduce((count, table) => count + table.seats.length, 0),
    0,
  );

/** Lets what is due happen: answers of promises, and timers up to `ms` from now. */
const settle = (ms = 0): Promise<void> =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

/** Opens a file through the editor's own control, and waits until it is read. */
async function open(name: string, text: string): Promise<void> {
  const input = screen.getByLabelText('Open a chart file') as HTMLInputElement;
  fireEvent.change(input, { target: { files: [new File([text], name, { type: 'application/json' })] } });
  for (let tries = 0; tries < 20; tries += 1) await settle(10);
}

/** Presses Export, and answers the text of the file it saved, or `undefined` when it saved none. */
async function exported(): Promise<string | undefined> {
  const before = saved.length;
  press('Export');
  const blob = saved[before];
  return blob === undefined ? undefined : blob.text();
}

describe('ChartEditor', () => {
  it('is the editor entry\'s export', async () => {
    const entry = await import('../index');
    expect(entry.ChartEditor).toBe(ChartEditor);
  });

  it('the rows form with 3 rows of 10 adds 30 seats and the problems panel is empty', () => {
    const rig = mount();
    tool('Section with rows');
    set('Number of rows', '3');
    set('Seats in each row', '10');
    press('Add the section');
    expect(seatsOf(rig.chart())).toBe(30);
    expect(validateChart(rig.chart())).toEqual([]);
    expect(rig.changes[rig.changes.length - 1]?.problems).toEqual([]);
    const problems = region('Problems');
    expect(within(problems).queryAllByRole('button')).toEqual([]);
    expect(within(problems).getByText('No problems: the chart is valid.')).toBeTruthy();
    // The new section is the selection, and Export is on.
    expect(selected()).toBe('Section: Section 1');
    expect(disabled('Export')).toBe(false);
  });

  it('Export is disabled for an empty chart and names the problem', async () => {
    const rig = mount();
    const exportButton = button('Export');
    expect(exportButton.getAttribute('aria-disabled')).toBe('true');
    // Disabled, and still in the order of Tab, with its reason as its description: the first problem.
    expect(exportButton.hasAttribute('disabled')).toBe(false);
    const why = document.getElementById(exportButton.getAttribute('aria-describedby') ?? '');
    expect(why?.textContent).toContain('a level holds at least one section, area or table');
    expect(within(region('Problems')).getAllByRole('button').map((item) => item.textContent)).toEqual(['Level 1: a level holds at least one section, area or table']);
    // A press saves nothing, and says why.
    expect(await exported()).toBeUndefined();
    expect(status(rig)).toContain('a level holds at least one section, area or table');
  });

  it("a problem's button selects the seat it names", () => {
    const chart = sample('theatre-50');
    const row = chart.levels[0]?.sections?.[0]?.rows[0];
    if (row === undefined || row.seats[1] === undefined || row.seats[0] === undefined) throw new Error('theatre-50 has no first row');
    // The second seat of row A takes the label of the first.
    row.seats[1].label = row.seats[0].label;
    mount(chart);
    const buttons = within(region('Problems')).getAllByRole('button');
    expect(buttons.map((item) => item.textContent)).toEqual(['Seat 1, row A, Stalls: another seat of the row has the label "1"']);
    fireEvent.click(buttons[0] as HTMLElement);
    expect(selected()).toBe('Seat 1, row A, Stalls');
    expect(within(region('Selection')).getByText('Id: S1-A-2')).toBeTruthy();
    expect((within(region('Selection')).getByLabelText('Label') as HTMLInputElement).value).toBe('1');
  });

  it('undo removes the section', () => {
    const rig = mount();
    tool('Section with rows');
    press('Add the section');
    expect(rig.chart().levels[0]?.sections).toHaveLength(1);
    expect(disabled('Undo')).toBe(false);
    press('Undo');
    expect(rig.chart().levels[0]?.sections).toBeUndefined();
    expect(seatsOf(rig.chart())).toBe(0);
    expect(status(rig)).toContain('Undone');
    // The section it removed is no longer the selection.
    expect(within(region('Selection')).getByText('Nothing is selected.')).toBeTruthy();
    expect(disabled('Undo')).toBe(true);
    expect(disabled('Redo')).toBe(false);
    press('Redo');
    expect(rig.chart().levels[0]?.sections).toHaveLength(1);
  });

  it('a pasted seat list with one extra line shows it under "not in the chart"', () => {
    const chart = sample('theatre-50');
    mount(chart);
    const lines = ['section,row,seat'];
    for (const section of chart.levels[0]?.sections ?? []) for (const row of section.rows) for (const seat of row.seats) lines.push(`${section.name},${row.label},${seat.label}`);
    lines.push('Stalls,Z,1');
    set('Seat list (CSV)', lines.join('\n'));
    press('Compare');
    const items = (name: RegExp): string[] => within(region(name)).queryAllByRole('listitem').map((item) => item.textContent ?? '');
    expect(items(/^Not in the chart/)).toEqual(['Stalls, row Z, seat 1']);
    expect(items(/^Not in the list/)).toEqual([]);
    expect(items(/^Another category/)).toEqual([]);
    expect(within(region('Seat list')).getByRole('heading', { name: 'Not in the chart (1)' })).toBeTruthy();
  });

  it('a seat list starts a chart', () => {
    const rig = mount();
    set('Seat list (CSV)', 'section,row,seat\nStalls,A,1\nStalls,A,2\nStalls,B,1');
    press('Compare');
    press('Create from this list');
    expect(seatsOf(rig.chart())).toBe(3);
    expect(validateChart(rig.chart())).toEqual([]);
    // In centimetres, so a coordinate is to a tenth of one at most.
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[1]?.seats[0]).toMatchObject({ x: 0, y: 80 });
  });

  it('the palette adds a category, gives it to a section as its own, to a seat as the seat\'s own, and takes the seat\'s away again', () => {
    const rig = mount(sample('theatre-50'));
    tool('Categories');
    set('Name of the new category', 'Front');
    press('Add the category');
    const front = rig.chart().categories.find((category) => category.name === 'Front');
    expect(front?.id).toBe('C1');
    expect(screen.getByLabelText('Name of the category Front')).toBeTruthy();
    pick('Section: Circle');
    press('Use Front for the selection');
    expect(rig.chart().levels[0]?.sections?.[1]?.defaultCategory).toBe('C1');
    pick('Section: Stalls');
    press(/^Row A$/, outline());
    press(/^Seat 3$/, outline());
    press('Use Front for the selection');
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[0]?.seats[2]?.category).toBe('C1');
    expect(rig.chart().levels[0]?.sections?.[0]?.defaultCategory).toBe('A');
    press("Give the selected rows and seats their section's category");
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[0]?.seats[2]).not.toHaveProperty('category');
    expect(validateChart(rig.chart())).toEqual([]);
    // A category something names is not removed, and says why.
    press('Remove Front');
    expect(rig.chart().categories.map((category) => category.name)).toContain('Front');
    expect(status(rig)).toContain('The category Front was not removed: the category "C1" is the category of the section "S2"');
  });

  it('adding a level and a section on it gives a chart of two levels that validates', () => {
    const rig = mount();
    tool('Section with rows');
    press('Add the section');
    set('Name of the new level', 'Balcony');
    press('Add level');
    // The new level is shown.
    expect(button('Balcony', screen.getByRole('group', { name: 'Levels' })).getAttribute('aria-pressed')).toBe('true');
    expect(validateChart(rig.chart()).map((problem) => problem.message)).toEqual(['a level holds at least one section, area or table']);
    press('Add the section');
    const chart = rig.chart();
    expect(chart.levels.map((level) => [level.id, level.name, (level.sections ?? []).map((section) => section.name)])).toEqual([
      ['L1', 'Level 1', ['Section 1']],
      ['L2', 'Balcony', ['Section 2']],
    ]);
    expect(validateChart(chart)).toEqual([]);
  });

  it('opening mixed-floor and exporting it unchanged gives the same text, ext included', async () => {
    const rig = mount();
    const text = sampleText('mixed-floor');
    expect(text).toContain('"ext"');
    await open('mixed-floor.chart.json', text);
    expect(rig.chart().name).toBe(sample('mixed-floor').name);
    expect(disabled('Export')).toBe(false);
    expect(await exported()).toBe(text);
    // An edit keeps every ext it does not touch.
    pick('Section: Front rows');
    set('Name', 'Front');
    press('Save the section');
    const after = await exported();
    expect(after).toBe(text.replace('"name": "Front rows"', '"name": "Front"'));
  });

  it('a file that is not a chart shows its problems and leaves the chart as it was', async () => {
    const rig = mount(sample('theatre-50'));
    await open('broken.chart.json', '{"schemaVersion": 1, "name": "Broken"');
    expect(rig.changes).toEqual([]);
    const said = screen.getByRole('alert');
    expect(said.textContent).toContain('broken.chart.json is not a chart');
    expect(said.textContent).toContain('the text is not JSON');
    expect(within(outline()).getByRole('button', { name: 'Section: Stalls' })).toBeTruthy();
    // A valid file after it is opened, and the problems go.
    await open('club-12.chart.json', sampleText('club-12'));
    expect(rig.chart().name).toBe(sample('club-12').name);
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('initialChart is shown and onChange is called with the edited chart', () => {
    const chart = sample('theatre-50');
    const rig = mount(chart);
    expect(button('Auditorium', screen.getByRole('group', { name: 'Levels' })).getAttribute('aria-pressed')).toBe('true');
    expect(within(outline()).getAllByRole('button').map((item) => item.textContent)).toEqual(['Section: Stalls', 'Section: Circle', 'Stage']);
    expect((screen.getByLabelText('Chart name') as HTMLInputElement).value).toBe(chart.name);
    expect(rig.changes).toEqual([]);
    set('Chart name', 'Little theatre');
    press('Save the chart');
    expect(rig.changes).toHaveLength(1);
    expect(rig.changes[0]?.chart.name).toBe('Little theatre');
    expect(rig.changes[0]?.problems).toEqual([]);
    // The rest is the chart it was given: an edit shares what it did not change.
    expect(rig.changes[0]?.chart.levels).toBe(chart.levels);
  });

  it('Undo and Redo are disabled, not hidden, by what the history can do', () => {
    mount(sample('theatre-50'));
    expect([disabled('Undo'), disabled('Redo')]).toEqual([true, true]);
    set('Chart name', 'Renamed');
    press('Save the chart');
    expect([disabled('Undo'), disabled('Redo')]).toEqual([false, true]);
    press('Undo');
    expect([disabled('Undo'), disabled('Redo')]).toEqual([true, false]);
    // A press of a disabled one changes nothing.
    press('Undo');
    expect((screen.getByLabelText('Chart name') as HTMLInputElement).value).toBe(sample('theatre-50').name);
  });

  it('the history keeps 50 steps to go back to', () => {
    const rig = mount(sample('theatre-50'));
    for (let step = 1; step <= 51; step += 1) {
      set('Chart name', `Name ${step}`);
      press('Save the chart');
    }
    let undone = 0;
    while (!disabled('Undo') && undone < 60) {
      press('Undo');
      undone += 1;
    }
    expect(undone).toBe(50);
    expect(rig.chart().name).toBe('Name 1');
  });

  it('a move is rounded to the decimals of the chart\'s units', () => {
    const chart = sample('club-12');
    const seat = chart.levels[0]?.sections?.[0]?.rows[0]?.seats[0];
    if (seat === undefined) throw new Error('club-12 has no first seat');
    seat.x = 1.55;
    // The sum as a double is not 1.65: what the editor writes is.
    expect(1.55 + 0.1).not.toBe(1.65);
    const rig = mount(chart);
    expect(chart.units).toBe('m');
    pick('Section: Stalls');
    press(/^Row A$/, outline());
    press(/^Seat 1$/, outline());
    set('Move by x', '0.1');
    press('Move');
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[0]?.seats[0]?.x).toBe(1.65);
  });

  describe('a shape is held by its object', () => {
    const shapes: Shape[] = [
      { kind: 'stage', label: 'Main stage', points: [[0, -6], [4, -6], [4, -4], [0, -4]] },
      { kind: 'decor', label: 'Bar', points: [[6, -6], [8, -6], [8, -5], [6, -5]] },
      { kind: 'decor', label: 'Plant', points: [[10, -6], [11, -6], [11, -5], [10, -5]] },
    ];
    const withShapes = (): Chart => {
      const chart = sample('club-12');
      const level = chart.levels[0];
      if (level === undefined) throw new Error('club-12 has no level');
      level.shapes = structuredClone(shapes);
      return chart;
    };
    const labels = (rig: Rig): (string | undefined)[] => (rig.chart().levels[0]?.shapes ?? []).map((shape) => shape.label);

    it('with Bar selected, a change that removes the stage keeps Bar, and Remove takes Bar, never Plant', () => {
      const rig = mount(withShapes());
      pick('Stage: Main stage');
      press('Remove the selection');
      expect(labels(rig)).toEqual(['Bar', 'Plant']);
      press('Undo');
      expect(labels(rig)).toEqual(['Main stage', 'Bar', 'Plant']);
      pick('Decor: Bar');
      expect(selected()).toBe('Decor: Bar');
      // The stage goes again, by a redo: Bar is now at place 0, and Plant at place 1, where Bar was.
      press('Redo');
      expect(labels(rig)).toEqual(['Bar', 'Plant']);
      expect(selected()).toBe('Decor: Bar');
      press('Remove the selection');
      expect(labels(rig)).toEqual(['Plant']);
      press('Undo');
      press('Undo');
      expect(labels(rig)).toEqual(['Main stage', 'Bar', 'Plant']);
    });

    it('a shape moved by the editor stays selected at its place, and moves again', () => {
      const rig = mount(withShapes());
      pick('Decor: Bar');
      set('Move by x', '1');
      press('Move');
      expect(selected()).toBe('Decor: Bar');
      press('Move');
      expect(rig.chart().levels[0]?.shapes?.[1]?.points[0]).toEqual([8, -6]);
      press('Remove the selection');
      expect(labels(rig)).toEqual(['Main stage', 'Plant']);
    });

    it('the Delete key removes the selection, and not while a field has the focus', () => {
      const rig = mount(withShapes());
      pick('Decor: Bar');
      const name = screen.getByLabelText('Chart name');
      fireEvent.keyDown(name, { key: 'Delete' });
      expect(labels(rig)).toEqual(['Main stage', 'Bar', 'Plant']);
      fireEvent.keyDown(button('Decor: Bar', outline()), { key: 'Delete' });
      expect(labels(rig)).toEqual(['Main stage', 'Plant']);
    });
  });

  describe('the canvas', () => {
    /** Where a point of the chart is on the canvas, as the editor first fits the level. */
    function screenOf(chart: Chart, levelId: string, x: number, y: number): { x: number; y: number; scale: number } {
      const level = drawingOf(chart).model.levels.find((item) => item.id === levelId);
      if (level === undefined) throw new Error(`no level ${levelId}`);
      const viewport = fit(level, SIZE.width, SIZE.height);
      return { x: (x - viewport.x) * viewport.scale, y: (y - viewport.y) * viewport.scale, scale: viewport.scale };
    }
    const canvasOf = (rig: Rig): HTMLCanvasElement => {
      const canvas = rig.root.querySelector('canvas');
      if (canvas === null) throw new Error('no canvas');
      return canvas;
    };
    const pointer = (target: HTMLElement, type: string, x: number, y: number): void => {
      target.dispatchEvent(new PointerEvent(type, { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
    };

    it('a drag of the selection is one step, made when the pointer is lifted', () => {
      const chart = sample('theatre-50');
      const rig = mount(chart);
      pick('Section: Stalls');
      const seat = chart.levels[0]?.sections?.[0]?.rows[1]?.seats[4];
      if (seat === undefined) throw new Error('theatre-50 has no seat S1-R2-5');
      const at = screenOf(chart, 'main', seat.x, seat.y);
      const canvas = canvasOf(rig);
      act(() => {
        pointer(canvas, 'pointerdown', at.x, at.y);
        for (let step = 1; step <= 10; step += 1) pointer(canvas, 'pointermove', at.x + 4 * step, at.y);
      });
      // Nothing is changed while the pointer is down.
      expect(rig.changes).toEqual([]);
      act(() => pointer(canvas, 'pointerup', at.x + 40, at.y));
      expect(rig.changes).toHaveLength(1);
      const moved = rig.chart().levels[0]?.sections?.[0]?.rows[1]?.seats[4];
      expect(moved?.x).toBe(Math.round((seat.x + 40 / at.scale) * 10) / 10);
      expect(moved?.y).toBe(seat.y);
      // The other section is where it was.
      expect(rig.chart().levels[0]?.sections?.[1]).toBe(chart.levels[0]?.sections?.[1]);
      expect(selected()).toBe('Section: Stalls');
      press('Undo');
      expect(rig.chart()).toBe(chart);
      expect(disabled('Undo')).toBe(true);
    });

    it('a drag that does not start on the selection moves the view, not the chart', () => {
      const chart = sample('theatre-50');
      const rig = mount(chart);
      pick('Section: Circle');
      const seat = chart.levels[0]?.sections?.[0]?.rows[1]?.seats[4];
      if (seat === undefined) throw new Error('theatre-50 has no seat S1-R2-5');
      const at = screenOf(chart, 'main', seat.x, seat.y);
      const canvas = canvasOf(rig);
      act(() => {
        pointer(canvas, 'pointerdown', at.x, at.y);
        for (let step = 1; step <= 10; step += 1) pointer(canvas, 'pointermove', at.x + 4 * step, at.y);
        pointer(canvas, 'pointerup', at.x + 40, at.y);
      });
      expect(rig.changes).toEqual([]);
    });

    it('a tap selects the seat under it, and with the rank tool sets the focus and changes nothing until Rank', () => {
      const chart = sample('theatre-50');
      const rig = mount(chart);
      const seat = chart.levels[0]?.sections?.[0]?.rows[1]?.seats[4];
      if (seat === undefined) throw new Error('theatre-50 has no seat S1-R2-5');
      const at = screenOf(chart, 'main', seat.x, seat.y);
      const canvas = canvasOf(rig);
      act(() => {
        pointer(canvas, 'pointerdown', at.x, at.y);
        pointer(canvas, 'pointerup', at.x, at.y);
      });
      expect(selected()).toBe(`Seat ${seat.label}, row B, Stalls`);
      tool('Rank by distance');
      act(() => {
        pointer(canvas, 'pointerdown', at.x, at.y);
        pointer(canvas, 'pointerup', at.x, at.y);
      });
      expect(rig.changes).toEqual([]);
      expect((screen.getByLabelText('Focus x') as HTMLInputElement).value).toBe(String(seat.x));
      expect((screen.getByLabelText('Focus y') as HTMLInputElement).value).toBe(String(seat.y));
      set('Band width', '100');
      press('Rank every seat');
      expect(rig.changes).toHaveLength(1);
      const ranked = rig.chart().levels[0]?.sections?.[0]?.rows[1]?.seats;
      expect(ranked?.[4]?.rank).toBe(1);
      expect(ranked?.[0]?.rank).toBe(1 + Math.floor(Math.hypot((ranked?.[0]?.x ?? 0) - seat.x, (ranked?.[0]?.y ?? 0) - seat.y) / 100));
      press('Undo');
      expect(rig.chart()).toBe(chart);
    });
  });

  describe('the draft', () => {
    it('is saved after a commit, once for a burst, and offered again on return: Restore brings it back, Discard forgets it', () => {
      const writes = vi.spyOn(Storage.prototype, 'setItem');
      const first = mount();
      tool('Section with rows');
      press('Add the section');
      set('Chart name', 'Draft hall');
      press('Save the chart');
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
      act(() => {
        vi.advanceTimersByTime(DRAFT_DELAY_MS);
      });
      const kept = first.chart();
      expect(localStorage.getItem(DRAFT_KEY)).toBe(serializeChart(kept));
      expect(writes.mock.calls.filter(([key]) => key === DRAFT_KEY)).toHaveLength(1);
      first.unmount();

      const second = mount();
      const offer = region('Draft');
      expect(offer.textContent).toContain('Draft hall');
      press('Restore the draft', offer);
      expect(second.chart()).toEqual(kept);
      expect(screen.queryByRole('region', { name: 'Draft' })).toBeNull();
      second.unmount();

      const third = mount();
      press('Discard the draft', region('Draft'));
      expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
      expect(screen.queryByRole('region', { name: 'Draft' })).toBeNull();
      expect(third.changes).toEqual([]);
    });

    it('is not offered when it is the chart the editor was given', () => {
      localStorage.setItem(DRAFT_KEY, serializeChart(sample('theatre-50')));
      mount(sample('theatre-50'));
      expect(screen.queryByRole('region', { name: 'Draft' })).toBeNull();
    });

    it('a draft that is not a chart is not offered', () => {
      localStorage.setItem(DRAFT_KEY, '{"levels": "none"}');
      mount();
      expect(screen.queryByRole('region', { name: 'Draft' })).toBeNull();
    });

    it('storage that throws at every turn: the editor edits, undoes and exports as before, and keeps no draft', async () => {
      const refuse = (): never => {
        throw new DOMException('the storage is not available', 'SecurityError');
      };
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(refuse);
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(refuse);
      vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(refuse);
      const rig = mount();
      tool('Section with rows');
      press('Add the section');
      act(() => {
        vi.advanceTimersByTime(DRAFT_DELAY_MS * 2);
      });
      expect(seatsOf(rig.chart())).toBeGreaterThan(0);
      expect(await exported()).toBe(serializeChart(rig.chart()));
      press('Undo');
      expect(seatsOf(rig.chart())).toBe(0);
      rig.unmount();
    });

    it('a page whose storage cannot even be reached: the editor works without it', () => {
      const descriptor = Object.getOwnPropertyDescriptor(window, 'localStorage');
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        get() {
          throw new DOMException('the storage is not available', 'SecurityError');
        },
      });
      try {
        const rig = mount();
        tool('Section with rows');
        press('Add the section');
        act(() => {
          vi.advanceTimersByTime(DRAFT_DELAY_MS * 2);
        });
        expect(seatsOf(rig.chart())).toBeGreaterThan(0);
        rig.unmount();
      } finally {
        if (descriptor !== undefined) Object.defineProperty(window, 'localStorage', descriptor);
      }
    });
  });

  it('under StrictMode one edit is one step and one call of onChange', () => {
    const changes: Chart[] = [];
    render(
      <StrictMode>
        <ChartEditor onChange={(chart) => changes.push(chart)} />
      </StrictMode>,
    );
    tool('Section with rows');
    press('Add the section');
    expect(changes).toHaveLength(1);
    press('Undo');
    expect(changes).toHaveLength(2);
    expect(disabled('Undo')).toBe(true);
  });

  it("the screen's code reads no clock and no randomness, makes no network call, and waits only through the page's timers", () => {
    const folder = new NodeUrl('./', import.meta.url);
    const sources = readdirSync(folder).filter((name) => /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name));
    expect(sources.length).toBeGreaterThan(10);
    for (const name of sources) {
      const text = readFileSync(new NodeUrl(name, folder), 'utf8');
      expect(text, name).not.toMatch(/\bDate\b|Math\.random|performance\.|crypto|fetch\(|XMLHttpRequest|WebSocket|sendBeacon|window\.open|location\.(?:assign|replace|href)|import\(|setInterval|eval\(|new Function/);
      if (name !== 'timers.ts') expect(text, name).not.toMatch(/\bsetTimeout\b|\bclearTimeout\b/);
    }
  });

  it('axe finds no violation in the forms and panels', async () => {
    const chart = sample('mixed-floor');
    const row = chart.levels[0]?.sections?.[0]?.rows[0];
    if (row?.seats[1] !== undefined && row.seats[0] !== undefined) row.seats[1].label = row.seats[0].label;
    const rig = mount(chart);
    // Rules about a whole page, which a part of one cannot keep, and the contrast of colours, which needs a page that is drawn.
    const rules = Object.fromEntries(['region', 'page-has-heading-one', 'landmark-one-main', 'color-contrast'].map((rule) => [rule, { enabled: false }]));
    const violations = async (state: string): Promise<string[]> => {
      let results: axe.AxeResults | undefined;
      const running = axe.run(rig.root, { rules, resultTypes: ['violations'] }).then((done) => {
        results = done;
      });
      for (let steps = 0; steps < 200 && results === undefined; steps += 1) await settle(10);
      await running;
      if (results === undefined) throw new Error('axe did not finish');
      return results.violations.flatMap((violation) => violation.nodes.map((node) => `${state}: ${violation.id}: ${String(node.target[0])}`));
    };
    const found: string[] = [];
    for (const name of ['Select and move', 'Section with rows', 'Standing area', 'Table', 'Shape', 'Categories', 'Rank by distance']) {
      tool(name);
      found.push(...(await violations(name)));
    }
    pick('Section: Front rows');
    found.push(...(await violations('a section selected')));
    press(/^Row Row 1$/, outline());
    // Two seats of the row share the label 1: the problem the chart was given.
    fireEvent.click(within(outline()).getAllByRole('button', { name: /^Seat 1$/ })[0] as HTMLElement);
    found.push(...(await violations('a seat selected')));
    set('Seat list (CSV)', 'section,row,seat\nFront rows,Row 1,1\nNowhere,A,1');
    press('Compare');
    found.push(...(await violations('a seat list compared')));
    await open('broken.chart.json', '{');
    found.push(...(await violations('a file that is not a chart')));
    expect(found).toEqual([]);
  });
});

describe('the built editor entry', () => {
  const dist = new NodeUrl('../../../dist/', import.meta.url);
  const read = (path: string): string => {
    const file = fileURLToPath(new NodeUrl(path, dist));
    if (!existsSync(file)) throw new Error(`${file} is not there: run \`npm run build\` before the tests`);
    return readFileSync(file, 'utf8');
  };
  const sources = (text: string): Set<string> => new Set([...text.matchAll(/\bfrom\s*["']([^"']+)["']/g)].map((match) => match[1] as string));

  it('takes React from the host and the format from its own entry, and draws with a copy of its own of the picker\'s renderer', () => {
    const text = read('editor.js');
    const from = [...sources(text)];
    expect(from.filter((source) => !/^\.\/chunk-[A-Z0-9]+\.js$/.test(source)).sort()).toEqual(['./format.js', 'react', 'react/jsx-runtime']);
    // The renderer is in it, and the validator is not: that is the format's entry's.
    expect(text).toMatch(/function draw\(/);
    expect(text).not.toMatch(/validateSchema|function validateChart\(/);
  });

  it("the picker's entry keeps its own renderer, shares none of it with the editor, and holds no code of the editor", () => {
    const picker = read('picker.js');
    // Were the renderer shared with the editor, it would be in a chunk the two import, and not in the picker's file.
    expect(picker).toMatch(/function draw\(/);
    expect(picker).not.toMatch(/se-editor|ChartEditor|open-seatmap\.editor\.draft/);
    for (const chunk of [...sources(picker)].filter((source) => source.startsWith('./chunk-'))) expect(read(chunk), chunk).not.toMatch(/function draw\(|se-editor|from\s*["']react/);
  });

  it('publishes the styles of the screen beside the picker\'s', () => {
    const manifest = JSON.parse(readFileSync(new NodeUrl('../../../package.json', import.meta.url), 'utf8')) as { exports: Record<string, unknown> };
    expect(manifest.exports['./editor.css']).toBe('./dist/editor.css');
    expect(read('editor.css')).toBe(readFileSync(new NodeUrl('../editor.css', import.meta.url), 'utf8'));
  });
});
