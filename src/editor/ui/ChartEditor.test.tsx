// @vitest-environment jsdom
// The chart editor's screen, in a document of jsdom: its forms, its panels,
// its undo history, its draft, and what it does on its canvas, driven as a
// person drives them, through the controls and the canvas's pointer events.
// The canvas has a stand-in for its 2D context (`RecordingContext`) and for
// the observer of its size. Every chart a test starts from is a sample of the
// format, as its file has it.

import { readFileSync, readdirSync } from 'node:fs';
import { URL as NodeUrl } from 'node:url';
import axe from 'axe-core';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CEILINGS, validateChart, type Chart, type Problem, type Shape } from '../../format/index';
import { RecordingContext } from '../../picker/canvas/recording-context';
import { draw } from '../../picker/canvas/renderer';
import { fit } from '../../picker/canvas/viewport';
import { serializeChart } from '../index';
import { ChartEditor, type ChartEditorProps } from './ChartEditor';
import { DRAFT_DELAY_MS, DRAFT_KEY } from './draft';
import { drawingOf } from './drawing';

// The renderer as it is, watched: the theme the canvas hands it is read from its calls.
vi.mock('../../picker/canvas/renderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../picker/canvas/renderer')>();
  return { ...actual, draw: vi.fn(actual.draw) };
});

const drawMock = vi.mocked(draw);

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
/** The 2D contexts the canvas was given, newest last. */
let contexts: RecordingContext[] = [];

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  saved = [];
  contexts = [];
  HTMLCanvasElement.prototype.getContext = function getContext(kind: string) {
    if (kind !== '2d') return null;
    const context = new RecordingContext();
    contexts.push(context);
    return context;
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

function mount(initialChart?: Chart, more: Omit<ChartEditorProps, 'initialChart' | 'onChange'> = {}): Rig {
  const changes: { chart: Chart; problems: Problem[] }[] = [];
  const view = render(<ChartEditor initialChart={initialChart} onChange={(chart, problems) => changes.push({ chart, problems })} {...more} />);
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
  it("is the export of open-seatmap/editor/react, and not of the model's entry", async () => {
    const screenEntry = await import('./index');
    expect(screenEntry.ChartEditor).toBe(ChartEditor);
    const model = (await import('../index')) as Record<string, unknown>;
    expect(model.ChartEditor).toBeUndefined();
    expect(typeof model.serializeChart).toBe('function');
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
    expect((within(region('Selection')).getByLabelText('Label of the seat') as HTMLInputElement).value).toBe('1');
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
    set('Name of the section', 'Front');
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
    expect(within(within(outline()).getByRole('list')).getAllByRole('button').map((item) => item.textContent)).toEqual(['Section: Stalls', 'Section: Circle', 'Stage']);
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

    it('with Bar selected, a change that removes the stage keeps Bar, and the Delete key takes Bar, never Plant', () => {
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
      fireEvent.keyDown(button('Decor: Bar', outline()), { key: 'Delete' });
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

describe('the tool forms', () => {
  it('the standing area form adds an area with its name, entrance, capacity, category and corners', () => {
    const rig = mount(sample('theatre-50'));
    tool('Standing area');
    const form = screen.getByRole('form', { name: 'Add a standing area' });
    set('Area name', 'Pit', form);
    set('Entrance (optional)', 'Door 4', form);
    set('Capacity', '250', form);
    set('Category', 'B', form);
    set('Corners', '0, 700\n400, 700\n400, 900', form);
    press('Add the area', form);
    expect(rig.chart().levels[0]?.areas).toEqual([{ id: 'GA1', name: 'Pit', entrance: 'Door 4', capacity: 250, defaultCategory: 'B', shape: [[0, 700], [400, 700], [400, 900]] }]);
    expect(selected()).toBe('Area: Pit');
    expect(validateChart(rig.chart())).toEqual([]);
  });

  it('the table form adds a table of its chairs, at its centre, with its entrance', () => {
    const rig = mount(sample('theatre-50'));
    tool('Table');
    const form = screen.getByRole('form', { name: 'Add a table' });
    set('Table name', 'Table 9', form);
    set('Entrance (optional)', 'Door 2', form);
    set('Centre x', '300', form);
    set('Centre y', '900', form);
    set('Chairs', '6', form);
    set('Radius', '60', form);
    press('Add the table', form);
    const table = rig.chart().levels[0]?.tables?.[0];
    expect(table?.seats).toHaveLength(6);
    expect(table).toMatchObject({ id: 'T1', name: 'Table 9', entrance: 'Door 2' });
    // The first chair is straight above the centre, one radius away.
    expect(table?.seats[0]).toMatchObject({ x: 300, y: 840, label: '1' });
    expect(validateChart(rig.chart())).toEqual([]);
  });

  it('the shape form adds a shape of the kind chosen, with its label', () => {
    const rig = mount(sample('theatre-50'));
    tool('Shape');
    const form = screen.getByRole('form', { name: 'Add a shape' });
    fireEvent.click(within(form).getByRole('radio', { name: 'Wall' }));
    set('Label (optional)', 'Rail', form);
    set('Corners', '0, -50\n500, -50\n500, -40\n0, -40', form);
    press('Add the shape', form);
    const shapes = rig.chart().levels[0]?.shapes ?? [];
    expect(shapes[shapes.length - 1]).toEqual({ kind: 'wall', label: 'Rail', points: [[0, -50], [500, -50], [500, -40], [0, -40]] });
    expect(selected()).toBe('Wall: Rail');
  });

  it('the flags form sets the flags of the seats of the selection', () => {
    const rig = mount(sample('theatre-50'));
    pick('Section: Stalls');
    press(/^Row A$/, outline());
    press(/^Seat 3$/, outline());
    const flags = screen.getByRole('form', { name: 'Flags' });
    fireEvent.click(within(flags).getByRole('checkbox', { name: 'Restricted view' }));
    press('Set the flags', flags);
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[0]?.seats[2]?.flags).toEqual(['restricted_view']);
    // A row selected: every seat of it.
    press(/^Row B$/, outline());
    const ofRow = screen.getByRole('form', { name: 'Flags' });
    expect(within(ofRow).getByRole('group', { name: 'Flags of 10 seats' })).toBeTruthy();
    fireEvent.click(within(ofRow).getByRole('checkbox', { name: 'Restricted view' }));
    press('Set the flags', ofRow);
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[1]?.seats.every((seat) => seat.flags.join() === 'restricted_view')).toBe(true);
  });
});

describe('the selection form', () => {
  it("sets and takes away a section's entrance", () => {
    const rig = mount(sample('mixed-floor'));
    pick('Section: Front rows');
    const form = region('Selection');
    set('Entrance of the section (optional)', 'North door', form);
    press('Save the section', form);
    expect(rig.chart().levels[0]?.sections?.[0]?.entrance).toBe('North door');
    set('Entrance of the section (optional)', '', form);
    press('Save the section', form);
    expect(rig.chart().levels[0]?.sections?.[0]).not.toHaveProperty('entrance');
  });

  it("sets a standing area's capacity", () => {
    const rig = mount(sample('mixed-floor'));
    pick('Area: Standing floor');
    set('Capacity of the area', '120', region('Selection'));
    press('Save the area', region('Selection'));
    expect(rig.chart().levels[0]?.areas?.[0]?.capacity).toBe(120);
  });

  it("gives a seat a category of its own, and takes it away again", () => {
    const rig = mount(sample('mixed-floor'));
    pick('Section: Front rows');
    press(/^Row Row 2$/, outline());
    press(/^Seat 3$/, outline());
    const form = region('Selection');
    set('Own category of the seat', 'R', form);
    press('Save the seat', form);
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[1]?.seats[2]?.category).toBe('R');
    set('Own category of the seat', '', form);
    press('Save the seat', form);
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[1]?.seats[2]).not.toHaveProperty('category');
    // And a row's own category.
    press(/^Row Row 1$/, outline());
    set('Own category of the row', '', region('Selection'));
    press('Save the row', region('Selection'));
    expect(rig.chart().levels[0]?.sections?.[0]?.rows[0]).not.toHaveProperty('category');
  });
});

describe('the keyboard', () => {
  it('Ctrl or Cmd with Z undoes, with Shift redoes, and Ctrl with Y redoes', () => {
    const rig = mount(sample('theatre-50'));
    set('Chart name', 'Renamed');
    press('Save the chart');
    const on = button('Export');
    fireEvent.keyDown(on, { key: 'z', ctrlKey: true });
    expect(rig.chart().name).toBe(sample('theatre-50').name);
    fireEvent.keyDown(on, { key: 'Z', metaKey: true, shiftKey: true });
    expect(rig.chart().name).toBe('Renamed');
    fireEvent.keyDown(on, { key: 'z', metaKey: true });
    expect(rig.chart().name).toBe(sample('theatre-50').name);
    fireEvent.keyDown(on, { key: 'y', ctrlKey: true });
    expect(rig.chart().name).toBe('Renamed');
    // In a field the browser's own undo stays the field's.
    fireEvent.keyDown(screen.getByLabelText('Chart name'), { key: 'z', ctrlKey: true });
    expect(rig.chart().name).toBe('Renamed');
  });

  it('Escape clears the selection', () => {
    mount(sample('theatre-50'));
    pick('Section: Stalls');
    fireEvent.keyDown(button('Section: Stalls', outline()), { key: 'Escape' });
    expect(within(region('Selection')).getByText('Nothing is selected.')).toBeTruthy();
  });

  it('a line said again is a new line of the status region, so that it is heard again', () => {
    const rig = mount(sample('theatre-50'));
    press('Undo');
    const first = rig.root.querySelector('[role="status"] p');
    press('Undo');
    const second = rig.root.querySelector('[role="status"] p');
    expect(first?.textContent).toBe('There is nothing to undo.');
    expect(second?.textContent).toBe('There is nothing to undo.');
    expect(second).not.toBe(first);
  });
});

describe('the focus', () => {
  const heading = (): HTMLElement => within(region('Selection')).getByRole('heading');
  const levelButton = (name: string): HTMLElement => button(name, screen.getByRole('group', { name: 'Levels' }));
  /** Gives the focus to a control and presses it, as a keyboard does. */
  const pressWithFocus = (target: HTMLElement): void => {
    target.focus();
    fireEvent.click(target);
  };

  it('after Remove goes to the heading of the selection, never to the page', () => {
    mount(sample('theatre-50'));
    pick('Section: Stalls');
    pressWithFocus(button('Remove the selection'));
    expect(document.activeElement).toBe(heading());
  });

  it('after the Delete key on an item of the outline goes to the heading of the selection', () => {
    mount(sample('theatre-50'));
    pick('Section: Circle');
    const item = button('Section: Circle', outline());
    item.focus();
    fireEvent.keyDown(item, { key: 'Delete' });
    expect(document.activeElement).toBe(heading());
  });

  it('after Clear goes to the heading of the selection', () => {
    mount(sample('theatre-50'));
    pick('Section: Stalls');
    pressWithFocus(button('Clear the selection'));
    expect(document.activeElement).toBe(heading());
  });

  it("after the Escape key on the selection's form goes to its heading, and elsewhere stays where it is", () => {
    mount(sample('theatre-50'));
    pick('Section: Stalls');
    const move = button('Move');
    move.focus();
    fireEvent.keyDown(move, { key: 'Escape' });
    expect(document.activeElement).toBe(heading());
    pick('Section: Stalls');
    const toolButton = button('Table', screen.getByRole('group', { name: 'Tools' }));
    toolButton.focus();
    fireEvent.keyDown(toolButton, { key: 'Escape' });
    expect(within(region('Selection')).getByText('Nothing is selected.')).toBeTruthy();
    expect(document.activeElement).toBe(toolButton);
  });

  it('after Restore and after Discard goes to the button of the level shown', () => {
    localStorage.setItem(DRAFT_KEY, serializeChart(sample('balcony-2-levels')));
    const first = mount();
    pressWithFocus(button('Restore the draft'));
    expect(document.activeElement).toBe(levelButton('Stalls'));
    first.unmount();
    localStorage.setItem(DRAFT_KEY, serializeChart(sample('balcony-2-levels')));
    mount();
    pressWithFocus(button('Discard the draft'));
    expect(document.activeElement).toBe(levelButton('Level 1'));
  });

  it("a problem's button takes the focus to what it names: a seat's form, a category's name, a level", () => {
    const chart = sample('theatre-50');
    const row = chart.levels[0]?.sections?.[0]?.rows[0];
    if (row?.seats[1] === undefined || row.seats[0] === undefined) throw new Error('theatre-50 has no first row');
    row.seats[1].label = row.seats[0].label;
    mount(chart);
    const problems = (): HTMLElement[] => within(region('Problems')).getAllByRole('button');
    pressWithFocus(problems()[0] as HTMLElement);
    expect(document.activeElement).toBe(heading());
    cleanup();
    // A category's name that is not printable text: the problem names the category.
    const named = sample('theatre-50');
    const category = named.categories[1];
    if (category === undefined) throw new Error('theatre-50 has no second category');
    category.name = 'Band\u0007B';
    mount(named);
    expect(problems().map((item) => item.textContent?.slice(0, 15))).toEqual(['Category Band\u0007B']);
    pressWithFocus(problems()[0] as HTMLElement);
    expect(document.activeElement).toBe(screen.getByLabelText('Name of the category Band\u0007B'));
    cleanup();
    mount();
    pressWithFocus(problems()[0] as HTMLElement);
    expect(document.activeElement).toBe(levelButton('Level 1'));
  });
});

describe('a refused form', () => {
  const describedBy = (field: HTMLElement): string =>
    (field.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' | ');

  it('marks the field it refuses, describes it by the reason, says the reason, and takes the focus there', () => {
    const rig = mount(sample('theatre-50'));
    tool('Section with rows');
    const form = screen.getByRole('form', { name: 'Add a section' });
    set('Number of rows', 'many', form);
    press('Add the section', form);
    const rows = within(form).getByLabelText('Number of rows');
    expect(rows.getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(rows)).toContain('Number of rows: a number is needed');
    expect(status(rig)).toContain('Number of rows: a number is needed');
    expect(document.activeElement).toBe(rows);
    expect(rig.changes).toEqual([]);
    // Put right, it is no longer marked.
    set('Number of rows', '2', form);
    press('Add the section', form);
    expect(rows.getAttribute('aria-invalid')).toBeNull();
    expect(rig.changes).toHaveLength(1);
  });

  it("marks the field of a refusal of the model: an id the chart has", () => {
    const rig = mount(sample('theatre-50'));
    tool('Section with rows');
    const form = screen.getByRole('form', { name: 'Add a section' });
    set('Section id', 'S1', form);
    press('Add the section', form);
    const id = within(form).getByLabelText('Section id');
    expect(id.getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(id)).toContain('the id "S1" is the id of a section of the chart already');
    expect(status(rig)).toContain('The section was not added: the id "S1" is the id of a section of the chart already');
    expect(document.activeElement).toBe(id);
  });

  it('marks a corner that is not one, and a move by what is not a number', () => {
    const rig = mount(sample('theatre-50'));
    tool('Standing area');
    const area = screen.getByRole('form', { name: 'Add a standing area' });
    set('Corners', '0, 0\nnorth', area);
    press('Add the area', area);
    const corners = within(area).getByLabelText('Corners');
    expect(corners.getAttribute('aria-invalid')).toBe('true');
    expect(describedBy(corners)).toContain('Corners: line 2 is not a corner, x and y');
    expect(status(rig)).toContain('Corners: line 2 is not a corner');
    pick('Section: Stalls');
    const move = screen.getByRole('form', { name: 'Move' });
    set('Move by x', 'left', move);
    press('Move', move);
    const x = within(move).getByLabelText('Move by x');
    expect(x.getAttribute('aria-invalid')).toBe('true');
    expect(status(rig)).toContain('Move by x: a number is needed');
    expect(within(move).getByLabelText('Move by y').getAttribute('aria-invalid')).toBeNull();
    expect(rig.changes).toEqual([]);
  });
});

describe('the draft, kept and held', () => {
  it('is written at once when the page is hidden, and when the editor goes', () => {
    const first = mount();
    tool('Section with rows');
    press('Add the section');
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(localStorage.getItem(DRAFT_KEY)).toBe(serializeChart(first.chart()));
    set('Chart name', 'Later');
    press('Save the chart');
    first.unmount();
    expect(localStorage.getItem(DRAFT_KEY)).toBe(serializeChart(first.chart()));
  });

  it('Restore is a step that Undo takes back', () => {
    localStorage.setItem(DRAFT_KEY, serializeChart(sample('theatre-50')));
    const rig = mount();
    press('Restore the draft');
    expect(rig.chart().name).toBe(sample('theatre-50').name);
    expect(status(rig)).toBe('Restored the draft.');
    press('Undo');
    expect(rig.chart().name).toBe('New chart');
    expect(rig.changes).toHaveLength(2);
  });

  it('is not written over while it is offered; Discard keeps the chart as it is now, Restore the draft', () => {
    const early = serializeChart(sample('theatre-50'));
    localStorage.setItem(DRAFT_KEY, early);
    const first = mount();
    tool('Section with rows');
    press('Add the section');
    act(() => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS * 2);
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(localStorage.getItem(DRAFT_KEY)).toBe(early);
    press('Discard the draft');
    act(() => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS);
    });
    expect(localStorage.getItem(DRAFT_KEY)).toBe(serializeChart(first.chart()));
    first.unmount();
    // Leaving while it is offered keeps it as it was: the going editor writes nothing over it.
    localStorage.setItem(DRAFT_KEY, early);
    const second = mount();
    tool('Section with rows');
    press('Add the section');
    second.unmount();
    expect(localStorage.getItem(DRAFT_KEY)).toBe(early);
    const third = mount();
    press('Restore the draft');
    act(() => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS);
    });
    expect(localStorage.getItem(DRAFT_KEY)).toBe(early);
    expect(third.chart().name).toBe(sample('theatre-50').name);
  });

  it('a draft the storage refuses is said, and the older one is taken away, so that it is never offered as the chart now', () => {
    const rig = mount(sample('theatre-50'));
    set('Chart name', 'Kept');
    press('Save the chart');
    act(() => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS);
    });
    expect(localStorage.getItem(DRAFT_KEY)).toContain('"Kept"');
    const quota = vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('the quota is exceeded', 'QuotaExceededError');
    });
    set('Chart name', 'Too large');
    press('Save the chart');
    act(() => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS);
    });
    expect(status(rig)).toContain('Draft not kept');
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    quota.mockRestore();
    rig.unmount();
    mount(sample('theatre-50'));
    expect(screen.queryByRole('region', { name: 'Draft' })).toBeNull();
  });

  it('is kept under the key a host gives, and with none, not at all', () => {
    const keyed = mount(undefined, { draftKey: 'my-venue.draft' });
    tool('Section with rows');
    press('Add the section');
    act(() => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS);
    });
    expect(localStorage.getItem('my-venue.draft')).toBe(serializeChart(keyed.chart()));
    expect(localStorage.getItem(DRAFT_KEY)).toBeNull();
    keyed.unmount();
    mount(undefined, { draftKey: 'my-venue.draft' });
    expect(region('Draft')).toBeTruthy();
    cleanup();
    localStorage.clear();
    localStorage.setItem(DRAFT_KEY, serializeChart(sample('theatre-50')));
    const none = mount(undefined, { draftKey: null });
    expect(screen.queryByRole('region', { name: 'Draft' })).toBeNull();
    tool('Section with rows');
    press('Add the section');
    act(() => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS);
    });
    none.unmount();
    expect(Object.keys(localStorage)).toEqual([DRAFT_KEY]);
    expect(localStorage.getItem(DRAFT_KEY)).toBe(serializeChart(sample('theatre-50')));
  });
});

describe('the canvas, more', () => {
  const pointer = (target: HTMLElement, type: string, id: number, x: number, y: number): void => {
    target.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', isPrimary: id === 1, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y, bubbles: true, cancelable: true }));
  };
  const canvasOf = (rig: Rig): HTMLCanvasElement => rig.root.querySelector('canvas') as HTMLCanvasElement;
  const at = (chart: Chart, x: number, y: number): { x: number; y: number; scale: number; viewport: { x: number; y: number; scale: number } } => {
    const level = drawingOf(chart).model.levels[0];
    if (level === undefined) throw new Error('no level');
    const viewport = fit(level, SIZE.width, SIZE.height);
    return { x: (x - viewport.x) * viewport.scale, y: (y - viewport.y) * viewport.scale, scale: viewport.scale, viewport };
  };

  it('a second finger ends a drag of the selection: the fingers pinch the view, and nothing moves', () => {
    const chart = sample('theatre-50');
    const rig = mount(chart);
    pick('Section: Stalls');
    const seat = chart.levels[0]?.sections?.[0]?.rows[1]?.seats[4];
    if (seat === undefined) throw new Error('no seat');
    const p = at(chart, seat.x, seat.y);
    const canvas = canvasOf(rig);
    act(() => {
      pointer(canvas, 'pointerdown', 1, p.x, p.y);
      pointer(canvas, 'pointermove', 1, p.x + 20, p.y);
      pointer(canvas, 'pointerdown', 2, p.x + 100, p.y);
      pointer(canvas, 'pointermove', 1, p.x + 40, p.y);
      pointer(canvas, 'pointermove', 2, p.x + 140, p.y);
      pointer(canvas, 'pointerup', 2, p.x + 140, p.y);
      pointer(canvas, 'pointermove', 1, p.x + 60, p.y);
      pointer(canvas, 'pointerup', 1, p.x + 60, p.y);
    });
    expect(rig.changes).toEqual([]);
  });

  it('Zoom in doubles the scale about the middle: a tap away from it lands half as far from the middle', () => {
    const chart = sample('theatre-50');
    mount(chart);
    tool('Rank by distance');
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    const { viewport } = at(chart, 0, 0);
    const middle = { x: viewport.x + SIZE.width / 2 / viewport.scale, y: viewport.y + SIZE.height / 2 / viewport.scale };
    const tapAt = (x: number, y: number): number => {
      act(() => {
        pointer(canvas, 'pointerdown', 1, x, y);
        pointer(canvas, 'pointerup', 1, x, y);
      });
      return Number((screen.getByLabelText('Focus x') as HTMLInputElement).value);
    };
    const before = tapAt(100, 300);
    press('Zoom in');
    const after = tapAt(100, 300);
    expect(after - middle.x).toBeCloseTo((before - middle.x) / 2, 0);
    press('Zoom out');
    expect(tapAt(100, 300)).toBeCloseTo(before, 0);
  });

  it('under forced colours draws in the system colours and without the colours of categories, and follows a change of them', () => {
    let forced = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (media: string) => ({
      get matches() {
        return media === '(forced-colors: active)' && forced;
      },
      media,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }));
    mount(sample('theatre-50'));
    const fills = (): string[] => {
      act(() => {
        vi.advanceTimersByTime(50);
      });
      const context = contexts[contexts.length - 1];
      const calls = context?.calls ?? [];
      const lastFrame = calls.map((call) => call.op).lastIndexOf('setTransform');
      return calls.slice(lastFrame).filter((call) => call.op === 'fill' || call.op === 'fillRect').map((call) => call.fillStyle);
    };
    // The system's colour of a canvas, as the page computes it.
    const probe = document.createElement('span');
    document.body.append(probe);
    probe.style.color = 'Canvas';
    const canvasColour = getComputedStyle(probe).color;
    probe.remove();
    expect(canvasColour).not.toBe('');
    const forcedFills = fills();
    expect(forcedFills.length).toBeGreaterThan(0);
    expect(forcedFills[0]).toBe(canvasColour);
    expect(forcedFills.map((fill) => fill.toUpperCase())).not.toContain('#1F6FEB');
    forced = false;
    act(() => {
      for (const listener of listeners) listener();
    });
    const plain = fills();
    expect(plain[0]?.toUpperCase()).toBe('#FFFFFF');
    expect(plain.map((fill) => fill.toUpperCase())).toContain('#1F6FEB');
  });

  it("under forced colours every colour of the theme is the system's and no plate is drawn, and otherwise muted text, a taken seat's fill and the stage are the page's custom properties", () => {
    let forced = true;
    const listeners = new Set<() => void>();
    vi.stubGlobal('matchMedia', (media: string) => ({
      get matches() {
        return media === '(forced-colors: active)' && forced;
      },
      media,
      addEventListener: (_type: string, listener: () => void) => listeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) => listeners.delete(listener),
    }));
    /** A colour as the page computes it. */
    const computed = (colour: string): string => {
      const probe = document.createElement('span');
      document.body.append(probe);
      probe.style.color = colour;
      const value = getComputedStyle(probe).color;
      probe.remove();
      return value;
    };
    /** The theme of the last frame the canvas drew. */
    const drawnTheme = () => {
      act(() => {
        vi.advanceTimersByTime(50);
      });
      const theme = drawMock.mock.lastCall?.[3].theme;
      if (theme === undefined) throw new Error('nothing drawn');
      return theme;
    };
    drawMock.mockClear();
    mount(sample('theatre-50'));
    expect(drawnTheme()).toMatchObject({ textMuted: computed('CanvasText'), seatTakenFill: computed('Canvas'), stageFill: computed('Canvas'), stageText: computed('CanvasText'), plateAlpha: 0, noCategoryColors: true });
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    canvas.style.setProperty('--sp-text-muted', '#010203');
    canvas.style.setProperty('--sp-seat-taken-fill', '#040506');
    canvas.style.setProperty('--sp-stage-fill', '#070809');
    canvas.style.setProperty('--sp-stage-text', '#0A0B0C');
    drawMock.mockClear();
    forced = false;
    act(() => {
      for (const listener of listeners) listener();
    });
    expect(drawnTheme()).toMatchObject({ textMuted: 'rgb(1, 2, 3)', seatTakenFill: 'rgb(4, 5, 6)', stageFill: 'rgb(7, 8, 9)', stageText: 'rgb(10, 11, 12)', plateAlpha: 0.08 });
  });
});

describe('the draft after Restore, and the page hidden', () => {
  it('after Restore, a later edit is kept as the draft again', () => {
    localStorage.setItem(DRAFT_KEY, serializeChart(sample('theatre-50')));
    const rig = mount();
    press('Restore the draft');
    set('Chart name', 'After the draft');
    press('Save the chart');
    act(() => {
      vi.advanceTimersByTime(DRAFT_DELAY_MS);
    });
    expect(localStorage.getItem(DRAFT_KEY)).toBe(serializeChart(rig.chart()));
    expect(localStorage.getItem(DRAFT_KEY)).toContain('"After the draft"');
  });

  it('the offer says that, until it is restored or discarded, what is done here is not kept as a draft', () => {
    localStorage.setItem(DRAFT_KEY, serializeChart(sample('theatre-50')));
    mount();
    expect(region('Draft').textContent).toContain('Until it is restored or discarded, what is done here is not kept as a draft.');
  });

  it('is written at once when the page is hidden without being left, as a phone does when it goes to another app', () => {
    const rig = mount();
    tool('Section with rows');
    press('Add the section');
    const visibility = Object.getOwnPropertyDescriptor(Document.prototype, 'visibilityState');
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    try {
      act(() => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
    } finally {
      delete (document as { visibilityState?: unknown }).visibilityState;
    }
    expect(visibility).toBeDefined();
    expect(localStorage.getItem(DRAFT_KEY)).toBe(serializeChart(rig.chart()));
  });

  it('after Restore of a draft that has no level, the focus goes to Export', () => {
    localStorage.setItem(DRAFT_KEY, JSON.stringify({ schemaVersion: 1, name: 'Bare', units: 'cm', categories: [{ id: 'C1', name: 'Standard', color: '#1F6FEB' }], levels: [] }));
    mount();
    const restoreButton = button('Restore the draft');
    restoreButton.focus();
    fireEvent.click(restoreButton);
    expect(document.activeElement).toBe(button('Export'));
  });
});

describe('a refused form, more', () => {
  const describedBy = (field: HTMLElement): string =>
    (field.getAttribute('aria-describedby') ?? '')
      .split(' ')
      .map((id) => document.getElementById(id)?.textContent ?? '')
      .join(' | ');
  const sectionForm = (): HTMLElement => screen.getByRole('form', { name: 'Add a section' });
  const invalid = (label: string): string | null => within(sectionForm()).getByLabelText(label).getAttribute('aria-invalid');

  it('a refusal of a numbering rule lands on the field of the part the model names', () => {
    const rig = mount(sample('theatre-50'));
    tool('Section with rows');
    set('Row letters to skip', 'AB', sectionForm());
    press('Add the section', sectionForm());
    expect(invalid('Row letters to skip')).toBe('true');
    expect(status(rig)).toContain('a letter to skip is one letter A to Z');
    set('Row letters to skip', '', sectionForm());
    set('First row label', '1', sectionForm());
    press('Add the section', sectionForm());
    expect(invalid('First row label')).toBe('true');
    expect(invalid('Row letters to skip')).toBeNull();
    set('First row label', 'A', sectionForm());
    set('Seat label step', '3', sectionForm());
    press('Add the section', sectionForm());
    expect(invalid('Seat label step')).toBe('true');
    expect(document.activeElement).toBe(within(sectionForm()).getByLabelText('Seat label step'));
    expect(rig.changes).toEqual([]);
  });

  it('a seat pitch of 0 lands on its field, and the field keeps its hint beside the reason', () => {
    mount(sample('theatre-50'));
    tool('Section with rows');
    set('Seat pitch', '0', sectionForm());
    press('Add the section', sectionForm());
    const pitch = within(sectionForm()).getByLabelText('Seat pitch');
    expect(pitch.getAttribute('aria-invalid')).toBe('true');
    // Its hint stays beside the reason.
    expect(describedBy(pitch)).toContain('From seat to seat along a row, in cm.');
    expect(describedBy(pitch)).toContain('the seat pitch is a finite number above 0: 0');
  });

  it('a corner the model refuses by its own path, area.shape.1, lands on Corners, the nearest field above it', () => {
    const rig = mount(sample('theatre-50'));
    tool('Standing area');
    const area = screen.getByRole('form', { name: 'Add a standing area' });
    set('Corners', '0, 700\n20000000, 700\n0, 900', area);
    press('Add the area', area);
    const corners = within(area).getByLabelText('Corners');
    expect(corners.getAttribute('aria-invalid')).toBe('true');
    expect(status(rig)).toContain('corner 2 of the outline of the area would be at 20000000');
    expect(rig.changes).toEqual([]);
  });

  it('a refusal of the spec as a whole that names the curvature lands on Curvature, by its words', () => {
    // The model names `rows` here, the spec as a whole: no one field of it is at fault, but the words say which to change.
    const rig = mount(sample('theatre-50'));
    tool('Section with rows');
    set('Curvature', '1', sectionForm());
    press('Add the section', sectionForm());
    expect(invalid('Curvature')).toBe('true');
    expect(describedBy(within(sectionForm()).getByLabelText('Curvature'))).toContain('the curvature is at least half the seat pitch');
    expect(within(sectionForm()).getByRole('button', { name: 'Add the section' }).getAttribute('aria-describedby') ?? '').not.toMatch(/\S/);
    expect(rig.changes).toEqual([]);
  });

  it('takes the focus to the field once it is marked and described', () => {
    mount(sample('theatre-50'));
    tool('Section with rows');
    const rows = within(sectionForm()).getByLabelText('Number of rows');
    const seen: [string | null, string][] = [];
    rows.addEventListener('focus', () => seen.push([rows.getAttribute('aria-invalid'), describedBy(rows)]));
    set('Number of rows', '', sectionForm());
    press('Add the section', sectionForm());
    expect(seen).toEqual([['true', 'Number of rows: a number is needed']]);
  });

  it('a refusal that names no field is described on the form\'s button', () => {
    const chart = sample('theatre-50');
    chart.levels = [];
    mount(chart);
    tool('Section with rows');
    press('Add the section', sectionForm());
    const add = button('Add the section', sectionForm());
    expect(describedBy(add)).toBe('Add a level first: the chart has none.');
    expect(within(sectionForm()).queryAllByRole('textbox').filter((field) => field.getAttribute('aria-invalid') === 'true')).toEqual([]);
  });
});

describe('the view, and a preview out of sight', () => {
  it('a preview that is not in sight brings the view to it, where the level was not moved', () => {
    const chart = sample('theatre-50');
    mount(chart);
    // A frame is drawn first: the view is fitted to the level, before any form shows what it would add.
    act(() => {
      vi.advanceTimersByTime(50);
    });
    expect(contexts[contexts.length - 1]?.calls.some((call) => call.op === 'fillRect')).toBe(true);
    tool('Section with rows');
    // The section the form proposes is below what the level holds: its last row is 4 row pitches below its first.
    const firstY = Number((screen.getByLabelText('First seat y') as HTMLInputElement).value);
    const lastRowY = firstY + 4 * 80;
    const level = drawingOf(chart).model.levels[0];
    if (level === undefined) throw new Error('no level');
    const before = fit(level, SIZE.width, SIZE.height);
    expect(before.y + SIZE.height / before.scale).toBeLessThan(lastRowY);
    // A tap at the bottom edge of the canvas: where it lands is what the canvas shows there now.
    const canvas = document.querySelector('canvas') as HTMLCanvasElement;
    act(() => {
      canvas.dispatchEvent(new PointerEvent('pointerdown', { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 1, clientX: SIZE.width / 2, clientY: SIZE.height, bubbles: true }));
      canvas.dispatchEvent(new PointerEvent('pointerup', { pointerId: 1, pointerType: 'mouse', isPrimary: true, button: 0, buttons: 0, clientX: SIZE.width / 2, clientY: SIZE.height, bubbles: true }));
    });
    expect(Number((screen.getByLabelText('First seat y') as HTMLInputElement).value)).toBeGreaterThanOrEqual(lastRowY);
  });
});

describe('the selection, more', () => {
  it("names the selection's fields after what is selected, so that no two fields of the screen share a name", () => {
    mount(sample('mixed-floor'));
    const names = (): string[] =>
      [...document.querySelectorAll<HTMLElement>('.se-editor input:not([type="radio"]):not([type="checkbox"]), .se-editor select, .se-editor textarea')].map((field) => (field as HTMLInputElement).labels?.[0]?.textContent ?? '');
    const repeated = (list: string[]): string[] => list.filter((name, index) => list.indexOf(name) !== index);
    for (const [toolName, item] of [
      ['Section with rows', 'Section: Front rows'],
      ['Standing area', 'Area: Standing floor'],
      ['Table', 'Table: Table 1'],
    ] as const) {
      tool(toolName);
      pick(item);
      expect(repeated(names()), toolName).toEqual([]);
    }
    pick('Area: Standing floor');
    expect(within(region('Selection')).getByLabelText('Capacity of the area')).toBeTruthy();
    expect(within(region('Selection')).getByLabelText('Entrance of the area (optional)')).toBeTruthy();
  });

  it('with Add to the selection pressed, the outline adds and takes away items, as Shift does on the map', () => {
    mount(sample('theatre-50'));
    const toggle = button('Add to the selection', outline());
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    pick('Section: Stalls');
    fireEvent.click(toggle);
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    pick('Section: Circle');
    expect(selected()).toBe('2 selected: Section: Stalls and 1 more');
    expect(button('Section: Circle', outline()).getAttribute('aria-pressed')).toBe('true');
    pick('Section: Stalls');
    expect(selected()).toBe('Section: Circle');
    fireEvent.click(toggle);
    pick('Section: Stalls');
    expect(selected()).toBe('Section: Stalls');
    // Shift with a press of the outline adds too.
    fireEvent.click(button('Section: Circle', outline()), { shiftKey: true });
    expect(selected()).toBe('2 selected: Section: Stalls and 1 more');
  });
});

describe('a file too large', () => {
  it('is not read, and says the most a chart file may be', async () => {
    const rig = mount(sample('theatre-50'));
    const read = vi.fn(async () => '{}');
    const file = new File(['{}'], 'huge.chart.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: CEILINGS.chartBytes + 1 });
    Object.defineProperty(file, 'text', { value: read });
    fireEvent.change(screen.getByLabelText('Open a chart file'), { target: { files: [file] } });
    await settle(10);
    expect(read).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain(`huge.chart.json is not read: it is ${CEILINGS.chartBytes + 1} bytes, more than the ${CEILINGS.chartBytes} a chart's file may be.`);
    expect(status(rig)).toContain('huge.chart.json is not read');
    expect(rig.changes).toEqual([]);
  });

  it('what is said of a file not read goes once the chart changes, and stays while it does not', async () => {
    const rig = mount(sample('theatre-50'));
    const file = new File(['{"schemaVersion": 1'], 'broken.chart.json', { type: 'application/json' });
    fireEvent.change(screen.getByLabelText('Open a chart file'), { target: { files: [file] } });
    await settle(10);
    expect(screen.getByRole('alert').textContent).toContain('broken.chart.json is not a chart');
    // A selection changes no chart: the alert stays.
    pick('Section: Stalls');
    expect(screen.queryByRole('alert')).not.toBeNull();
    // An edit does: what the alert says is no longer of the chart shown.
    set('Chart name', 'Renamed');
    fireEvent.submit(screen.getByRole('form', { name: 'The chart' }));
    expect(rig.changes.length).toBeGreaterThan(0);
    expect(screen.queryByRole('alert')).toBeNull();
    // And so does an undo, after another refusal.
    fireEvent.change(screen.getByLabelText('Open a chart file'), { target: { files: [file] } });
    await settle(10);
    expect(screen.queryByRole('alert')).not.toBeNull();
    press('Undo');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('a file of exactly the most a chart file may be is read, as parseChart reads such a text', async () => {
    const rig = mount(sample('theatre-50'));
    const text = sampleText('club-12');
    const read = vi.fn(async () => text);
    const file = new File([text], 'full.chart.json', { type: 'application/json' });
    Object.defineProperty(file, 'size', { value: CEILINGS.chartBytes });
    Object.defineProperty(file, 'text', { value: read });
    fireEvent.change(screen.getByLabelText('Open a chart file'), { target: { files: [file] } });
    await settle(10);
    expect(read).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(status(rig)).toContain('Opened full.chart.json.');
    expect(rig.changes).toHaveLength(1);
  });
});
