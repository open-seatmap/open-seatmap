// The chart editor's screen, on the editor's model: a canvas that draws one
// level of the chart through the picker's own renderer, the tools that add to
// it, the selection's form, the outline of the level, the problems
// `validateChart` finds, the seat list, undo and redo, and a file opened and
// saved.
//
// Every change of the chart is one step of a history of `HISTORY_LIMIT`
// steps: an edit made by a form's button, by a drag of the selection when the
// pointer is lifted, by Enter in a form. Nothing is a step for each move of a
// pointer. The chart shown is kept as a draft in the browser's storage, and a
// draft is offered again when the editor is shown anew (`draft.ts`).
//
// One status region says what each action did, as the picker's list says
// what a press did: new lines each time, so that a line said twice is heard
// twice. Its words are English.
//
// It keeps every `ext` of a chart it opens or is given, and offers no way to
// edit one. It does not change the chart it is given, and reads it once.

import { useEffect, useId, useMemo, useRef, useState, type FC, type FormEvent, type KeyboardEvent, type ReactElement } from 'react';
import { CEILINGS, labelKey, parseChart, validateChart, type Chart, type Problem } from '../../format/index';
import { addLevel, createHistory, emptyChart, moveItems, moveShape, removeItems, removeShape, serializeChart, shapeRefs, type History } from '../index';
import { reasonOf, type EditOptions, type EditResult, type EditorApi, type Preview, type Tapped } from './api';
import { Canvas, type Hit } from './Canvas';
import { DRAFT_KEY, browserStore, createDraftKeeper, readDraft, type DraftKeeper } from './draft';
import { drawingOf, type Drawing } from './drawing';
import { Field, Unseen, useProposal, useRefusal } from './fields';
import { decimalsFor, fileNameOf, freeId, freeName, idsOf, roundTo } from './names';
import { Problems, problemText } from './Problems';
import { ChartForm, Outline, Properties } from './Properties';
import { SeatList, textOf } from './SeatList';
import { itemsOf, levelOfSelection, marksOf, reselect, selectionTitle, targetOf, type ItemIndex, type Selection } from './selection';
import { pageTimers } from './timers';
import { POINT_TOOLS, Tools, type Tool } from './Tools';

/** How many steps the history keeps to go back to. */
export const HISTORY_LIMIT = 50;
/** How long a saved file's address is kept for the browser to take it, in milliseconds. */
const SAVED_URL_MS = 30_000;

export interface ChartEditorProps {
  /** The chart the editor starts with, read once; a new chart with one empty level where there is none. */
  initialChart?: Chart;
  /** Called with the chart after each change of it (an edit, an undo, a redo, a file opened, a draft restored), and the problems `validateChart` finds in it. */
  onChange?(chart: Chart, problems: Problem[]): void;
  /**
   * The key of the browser's `localStorage` the chart is kept under as a draft, read once. Default
   * `open-seatmap.editor.draft`; a host that edits more than one chart gives each a key of its own. `null` keeps no
   * draft, and offers none.
   */
  draftKey?: string | null;
}

/** A keeper that keeps nothing: the editor's, where the host wants no draft. */
const NO_DRAFT: DraftKeeper = { schedule: () => undefined, flush: () => undefined, cancel: () => undefined, hold: () => undefined, resume: () => undefined };

/** What is said when the browser would not keep the draft. */
const NOT_KEPT = 'Draft not kept: this browser would not store the chart, which may be more than it keeps, so no draft of it is offered on return. Export saves it as a file.';

// What the editor works out of a chart, once for each chart: a chart is never changed, so its object is the key.
const problemsCache = new WeakMap<Chart, Problem[]>();
const itemsCache = new WeakMap<Chart, ItemIndex>();
const drawingCache = new WeakMap<Chart, Drawing>();
function once<T>(cache: WeakMap<Chart, T>, chart: Chart, make: (chart: Chart) => T): T {
  let value = cache.get(chart);
  if (value === undefined) {
    value = make(chart);
    cache.set(chart, value);
  }
  return value;
}
const problemsOf = (chart: Chart): Problem[] => once(problemsCache, chart, (each) => validateChart(each));
const itemsFor = (chart: Chart): ItemIndex => once(itemsCache, chart, itemsOf);
const drawingFor = (chart: Chart): Drawing => once(drawingCache, chart, drawingOf);

/** The chart's text, or `null` where it has a value no file holds. */
function textOfChart(chart: Chart): string | null {
  try {
    return serializeChart(chart);
  } catch {
    return null;
  }
}

function LevelBar({ api, onLevel, onAdd }: { api: EditorApi; onLevel: (id: string) => void; onAdd: (name: string) => { error: string; field?: string } | null }): ReactElement {
  const { chart, levelId } = api;
  const names = useMemo(() => new Set(chart.levels.map((level) => labelKey(level.name))), [chart]);
  const [name, setName, forgetName] = useProposal(freeName(names, 'Level'));
  const refusal = useRefusal(api.say);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const refused = onAdd(name);
    if (refused !== null) return refusal.refused(refused.error, [], refused.field, { 'level.name': 'name' });
    refusal.accept();
    forgetName();
  };
  return (
    <div className="se-levels-bar">
      <div className="se-levels" role="group" aria-label="Levels">
        {chart.levels.map((level) => (
          <button key={level.id} type="button" aria-pressed={level.id === levelId} onClick={() => onLevel(level.id)}>
            {level.name}
          </button>
        ))}
      </div>
      <form ref={refusal.formRef} className="se-inline" aria-label="Add a level" onSubmit={submit} noValidate>
        <Field label="Name of the new level" value={name} onChange={setName} {...refusal.on('name')} />
        <button type="submit" {...refusal.button}>
          Add level
        </button>
        {refusal.line}
      </form>
    </div>
  );
}

export const ChartEditor: FC<ChartEditorProps> = function ChartEditor({ initialChart, onChange, draftKey }): ReactElement {
  const [initial] = useState<Chart>(() => initialChart ?? emptyChart('New chart', 'cm'));
  const historyRef = useRef<History | null>(null);
  if (historyRef.current === null) historyRef.current = createHistory(initial, { limit: HISTORY_LIMIT });
  const history = historyRef.current;
  const [chart, setChart] = useState<Chart>(initial);
  const [selection, setSelection] = useState<Selection>(null);
  const [levelChoice, setLevelChoice] = useState<string | undefined>(initial.levels[0]?.id);
  const [tool, setTool] = useState<Tool>('select');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [tapped, setTapped] = useState<Tapped | null>(null);
  const [sayings, setSayings] = useState<{ key: number; text: string }[]>([]);
  const [offer, setOffer] = useState<Chart | null>(null);
  /** A file not opened: what is said of it, and the problems the reader found in it. */
  const [opened, setOpened] = useState<{ headline: string; problems: Problem[] } | null>(null);
  const [focusOn, setFocusOn] = useState<string | null>(null);
  const counter = useRef(0);
  const rootRef = useRef<HTMLDivElement>(null);
  const onChangeRef = useRef(onChange);
  const ids = { why: useId(), heading: useId(), file: useId() };
  const [key] = useState<string | null>(() => (draftKey === undefined ? DRAFT_KEY : draftKey));
  const sayRef = useRef<(text: string) => void>(() => undefined);
  const keeper = useMemo(() => (key === null ? NO_DRAFT : createDraftKeeper(browserStore(key), pageTimers, { onRefused: () => sayRef.current(NOT_KEPT) })), [key]);

  useEffect(() => {
    onChangeRef.current = onChange;
  });

  const items = itemsFor(chart);
  const problems = problemsOf(chart);
  const drawing = drawingFor(chart);
  const levelId = chart.levels.some((level) => level.id === levelChoice) ? levelChoice : chart.levels[0]?.id;
  const decimals = decimalsFor(chart.units === 'm' ? 'm' : 'cm');

  const say = (text: string): void => {
    counter.current += 1;
    const serial = counter.current;
    // New nodes each time, so that a line said again is said again.
    setSayings([{ key: serial, text }]);
  };
  sayRef.current = say;

  /** Shows a chart the history now holds, with the selection kept or given, and tells whoever listens. */
  const show = (next: Chart, options: EditOptions): void => {
    const nextItems = itemsFor(next);
    const given = options.select;
    const nextSelection = given === undefined ? reselect(selection, next, nextItems, options.moved) : typeof given === 'function' ? given(next) : given;
    setChart(next);
    setSelection(nextSelection);
    // What was said of a file not read is of the chart it left as it was: once the chart changes, it goes.
    setOpened(null);
    const level = options.level ?? (given === undefined ? undefined : levelOfSelection(nextSelection, nextItems));
    if (level !== undefined) setLevelChoice(level);
    onChangeRef.current?.(next, problemsOf(next));
    keeper.schedule(next);
  };

  const edit = (what: string, make: (current: Chart) => Chart, options: EditOptions = {}): EditResult => {
    const current = history.current();
    let next: Chart;
    try {
      next = make(current);
    } catch (error) {
      const { message, code, field } = reasonOf(error);
      say(`${what}: ${message}`);
      return { error: message, ...(code === undefined ? {} : { code }), ...(field === undefined ? {} : { field }) };
    }
    if (next === current) {
      say('Nothing changed.');
      return { chart: next };
    }
    history.apply(next);
    show(next, options);
    if (options.said !== undefined) say(options.said(next));
    return { chart: next };
  };

  const select = (next: Selection, level?: string): void => {
    setSelection(next);
    const on = level ?? levelOfSelection(next, items);
    if (on !== undefined) setLevelChoice(on);
  };

  const undo = (): void => {
    if (!history.canUndo()) return say('There is nothing to undo.');
    history.undo();
    show(history.current(), {});
    say('Undone.');
  };

  const redo = (): void => {
    if (!history.canRedo()) return say('There is nothing to redo.');
    history.redo();
    show(history.current(), {});
    say('Redone.');
  };

  /** Moves the selection by dx and dy, rounded to the decimals of the chart's units; the reason where it was refused. */
  const moveSelection = (dx: number, dy: number): { error: string; field?: string } | null => {
    const held = selection;
    if (held === null) return { error: 'Nothing is selected.' };
    if (held.kind === 'shape') {
      const ref = held.ref;
      const result = edit('The shape was not moved', (current) => moveShape(current, ref, dx, dy, { decimals }), { moved: ref, said: () => `Moved ${selectionTitle(held, items)}.` });
      if ('error' in result && result.code === 'not_found') setSelection(null);
      return 'error' in result ? result : null;
    }
    const result = edit('The selection was not moved', (current) => moveItems(current, [...held.ids], dx, dy, { decimals }), { said: () => `Moved ${selectionTitle(held, items)}.` });
    return 'error' in result ? result : null;
  };

  const removeSelection = (): void => {
    const held = selection;
    if (held === null) return say('Nothing is selected.');
    const title = selectionTitle(held, items);
    // The control that had the focus may go with what it removed: the focus then goes to the heading of the selection.
    setFocusOn('lost:selection');
    if (held.kind === 'shape') {
      const ref = held.ref;
      const result = edit('The shape was not removed', (current) => removeShape(current, ref), { select: null, said: () => `Removed ${title}.` });
      if ('error' in result && result.code === 'not_found') setSelection(null);
      return;
    }
    edit('The selection was not removed', (current) => removeItems(current, [...held.ids]), { select: null, said: () => `Removed ${title}.` });
  };

  /** Selects nothing; where the control that had the focus went with the selection's form, the focus goes to its heading. */
  const clearSelection = (): void => {
    setSelection(null);
    setFocusOn('lost:selection');
  };

  const addTheLevel = (name: string): { error: string; field?: string } | null => {
    const id = freeId(idsOf(history.current()), 'L');
    const result = edit('The level was not added', (current) => addLevel(current, { id, name }), { select: null, level: id, said: () => `Added the level ${name}, shown now.` });
    return 'error' in result ? result : null;
  };

  const exportChart = (): void => {
    const current = history.current();
    const first = problemsOf(current)[0];
    if (first !== undefined) return say(`Export needs a chart without problems. The first: ${problemText(current, first, itemsFor(current))}`);
    const text = textOfChart(current);
    if (text === null) return say('The chart was not exported: it holds a number that no file holds.');
    const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = fileNameOf(current.name);
    link.hidden = true;
    (rootRef.current ?? document.body).append(link);
    link.click();
    link.remove();
    pageTimers.set(() => URL.revokeObjectURL(url), SAVED_URL_MS);
    say(`Exported the chart as ${link.download}.`);
  };

  const openFile = async (file: File): Promise<void> => {
    // A file larger than a chart may be is refused by its size, before a byte of it is read.
    if (file.size > CEILINGS.chartBytes) {
      const headline = `${file.name} is not read: it is ${file.size} bytes, more than the ${CEILINGS.chartBytes} a chart's file may be.`;
      setOpened({ headline, problems: [] });
      say(`${headline} The chart shown is as it was.`);
      return;
    }
    let text: string;
    try {
      text = await textOf(file);
    } catch {
      setOpened({ headline: `${file.name} is not a chart, and the chart shown is as it was:`, problems: [{ rule: 'schema', path: '', message: 'the file could not be read' }] });
      return;
    }
    const { chart: read, problems: found } = parseChart(text);
    if (read === null) {
      setOpened({ headline: `${file.name} is not a chart, and the chart shown is as it was:`, problems: found });
      say(`${file.name} is not a chart: the chart shown is as it was.`);
      return;
    }
    // Also where the file is the chart shown, which changes nothing.
    setOpened(null);
    edit(`${file.name} was not opened`, () => read, { select: null, level: read.levels[0]?.id, said: () => `Opened ${file.name}.` });
  };

  const pickProblem = (problem: Problem): void => {
    const target = targetOf(chart, problem.path, items);
    if (target.kind === 'select') {
      select(target.selection, target.levelId);
      setFocusOn('selection');
    } else if (target.kind === 'level') {
      setLevelChoice(target.levelId);
      setSelection(null);
      setFocusOn('level');
    } else if (target.kind === 'category') {
      setTool('categories');
      setFocusOn(`category ${target.id}`);
    } else setFocusOn('chart');
  };

  // The focus goes where an action sent it, once that is drawn: where a problem's button sends it, or, after an action
  // that took away the control that had it (`lost:`), to a control that stays. A `lost:` target is not taken while the
  // focus is still on a control of the page.
  useEffect(() => {
    if (focusOn === null) return;
    setFocusOn(null);
    const lost = focusOn.startsWith('lost:');
    const where = lost ? focusOn.slice('lost:'.length) : focusOn;
    const active = document.activeElement;
    if (lost && active !== null && active !== document.body && active.isConnected) return;
    const root = rootRef.current;
    let target: HTMLElement | null | undefined;
    if (where === 'selection') target = document.getElementById(ids.heading);
    else if (where === 'level') target = root?.querySelector<HTMLElement>('.se-levels [aria-pressed="true"]') ?? root?.querySelector<HTMLElement>('[aria-describedby="' + ids.why + '"]');
    else if (where === 'chart') target = root?.querySelector<HTMLElement>('[data-chart="chart-name"] input');
    else if (where.startsWith('category ')) {
      const id = where.slice('category '.length);
      const index = chart.categories.findIndex((category) => category.id === id);
      target = root?.querySelectorAll<HTMLElement>('.se-category input[type="text"]')[index];
    }
    target?.focus();
  }, [focusOn]);

  // The draft of an earlier visit, offered where it is not the chart the editor was given, and kept as it is while it
  // is offered: nothing is written over it until it is restored or discarded. And the draft written when the page is
  // hidden or the editor goes.
  useEffect(() => {
    const text = key === null ? null : browserStore(key).read();
    const draft = readDraft(text);
    if (draft !== null && text !== textOfChart(initial)) {
      setOffer(draft);
      keeper.hold();
    }
    const hidden = (): void => keeper.flush();
    // A phone that goes to another app hides the page and may end it without a pagehide.
    const hiding = (): void => {
      if (document.visibilityState === 'hidden') keeper.flush();
    };
    window.addEventListener('pagehide', hidden);
    document.addEventListener('visibilitychange', hiding);
    return () => {
      window.removeEventListener('pagehide', hidden);
      document.removeEventListener('visibilitychange', hiding);
      keeper.flush();
    };
  }, [keeper, initial, key]);

  /** The draft, in place of the chart shown, as a step an undo takes back; from then on the chart shown is kept again. */
  const restore = (): void => {
    if (offer === null) return;
    const draft = offer;
    setOffer(null);
    setFocusOn('lost:level');
    keeper.resume();
    edit('The draft was not restored', () => draft, { select: null, level: draft.levels[0]?.id, said: () => 'Restored the draft.' });
  };

  /** The draft forgotten; from then on the chart shown is kept, with what was done to it while the draft was offered. */
  const discard = (): void => {
    setOffer(null);
    setFocusOn('lost:level');
    if (key !== null) browserStore(key).clear();
    keeper.resume();
    say('The draft is discarded.');
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>): void => {
    const target = event.target as HTMLElement;
    if (target.closest('input, textarea, select, [contenteditable="true"]') !== null) return;
    const command = event.ctrlKey || event.metaKey;
    const pressed = event.key.toLowerCase();
    if (command && pressed === 'z') {
      event.preventDefault();
      if (event.shiftKey) redo();
      else undo();
    } else if (command && pressed === 'y') {
      event.preventDefault();
      redo();
    } else if (!command && (event.key === 'Delete' || event.key === 'Backspace') && selection !== null) {
      event.preventDefault();
      removeSelection();
    } else if (event.key === 'Escape' && selection !== null) {
      clearSelection();
    }
  };

  const tappedAt = (at: [number, number], hit: Hit | null, additive: boolean): void => {
    if (POINT_TOOLS.has(tool)) {
      counter.current += 1;
      setTapped({ at: [roundTo(at[0], decimals), roundTo(at[1], decimals)], serial: counter.current });
      return;
    }
    if (hit === null) {
      if (!additive) setSelection(null);
      return;
    }
    if (hit.kind === 'shape') {
      const ref = levelId === undefined ? undefined : shapeRefs(chart, levelId)[hit.index];
      setSelection(ref === undefined ? null : { kind: 'shape', ref });
      return;
    }
    if (additive && selection?.kind === 'items') {
      const ids = selection.ids.includes(hit.id) ? selection.ids.filter((id) => id !== hit.id) : [...selection.ids, hit.id];
      setSelection(ids.length === 0 ? null : { kind: 'items', ids });
      return;
    }
    setSelection({ kind: 'items', ids: [hit.id] });
  };

  const isSelected = (hit: Hit): boolean => {
    if (selection === null) return false;
    if (selection.kind === 'shape') return hit.kind === 'shape' && selection.ref.levelId === levelId && selection.ref.index === hit.index;
    if (hit.kind === 'shape') return false;
    const held = new Set(selection.ids);
    if (held.has(hit.id)) return true;
    const item = hit.kind === 'seat' ? items.get(hit.id) : undefined;
    return item !== undefined && [item.rowId, item.sectionId, item.tableId].some((holder) => holder !== undefined && held.has(holder));
  };

  const api: EditorApi = { chart, items, categories: chart.categories, levelId, selection, decimals, edit, select, say };
  const level = drawing.model.levels.find((each) => each.id === levelId);
  const marks = useMemo(() => marksOf(selection, chart, items, level), [selection, chart, items, level]);
  const firstProblem = problems[0];
  const exportOff = firstProblem !== undefined;

  return (
    <div className="se-editor" ref={rootRef} onKeyDown={onKeyDown}>
      <div className="se-status se-visually-hidden" role="status" aria-live="polite" aria-atomic="false">
        {sayings.map((saying) => (
          <p key={saying.key}>{saying.text}</p>
        ))}
      </div>
      {offer === null ? null : (
        <section className="se-panel se-offer" aria-label="Draft">
          <p>{`A draft of the chart "${offer.name}" from an earlier visit is kept in this browser. Until it is restored or discarded, what is done here is not kept as a draft.`}</p>
          <div className="se-buttons">
            <button type="button" onClick={restore}>
              Restore <Unseen>the draft</Unseen>
            </button>
            <button type="button" onClick={discard}>
              Discard <Unseen>the draft</Unseen>
            </button>
          </div>
        </section>
      )}
      <div className="se-top">
        <div className="se-buttons" role="group" aria-label="File">
          <input
            id={ids.file}
            className="se-open-input"
            type="file"
            accept=".json,application/json"
            onChange={(event) => {
              const input = event.target;
              const file = input.files?.[0];
              if (file !== undefined)
                void openFile(file).finally(() => {
                  input.value = '';
                });
            }}
          />
          <label className="se-open" htmlFor={ids.file}>
            Open <Unseen>a chart file</Unseen>
          </label>
          <button type="button" aria-disabled={exportOff} aria-describedby={ids.why} onClick={exportChart}>
            Export
          </button>
        </div>
        <div className="se-buttons" role="group" aria-label="History">
          <button type="button" aria-disabled={!history.canUndo()} aria-keyshortcuts="Control+Z Meta+Z" onClick={undo}>
            Undo
          </button>
          <button type="button" aria-disabled={!history.canRedo()} aria-keyshortcuts="Control+Shift+Z Meta+Shift+Z Control+Y" onClick={redo}>
            Redo
          </button>
        </div>
        <p id={ids.why} className="se-hint se-why">
          {firstProblem === undefined ? 'The chart is valid: Export saves it as a file.' : `Export needs a chart without problems. The first: ${problemText(chart, firstProblem, items)}`}
        </p>
      </div>
      {opened === null ? null : (
        <div className="se-panel se-refused" role="alert">
          <p>{opened.headline}</p>
          {opened.problems.length === 0 ? null : (
            <ul>
              {opened.problems.slice(0, 20).map((problem, index) => (
                <li key={index}>{problem.path === '' ? problem.message : `${problem.path}: ${problem.message}`}</li>
              ))}
            </ul>
          )}
        </div>
      )}
      <div className="se-body">
        <div className="se-map">
          <LevelBar
            api={api}
            onLevel={(id) => {
              setLevelChoice(id);
              setSelection(null);
            }}
            onAdd={addTheLevel}
          />
          <Canvas
            drawing={drawing}
            levelId={levelId}
            marks={marks}
            preview={preview}
            movable={tool === 'select' && selection !== null}
            isSelected={isSelected}
            onTap={tappedAt}
            onMove={(dx, dy) => void moveSelection(dx, dy)}
            empty={level === undefined || (level.places.length === 0 && level.areas.length === 0 && level.shapes.length === 0)}
          />
        </div>
        <div className="se-side">
          <Tools api={api} tool={tool} onTool={setTool} tapped={tapped} onPreview={setPreview} />
          <Properties api={api} onMove={moveSelection} onRemove={removeSelection} onClear={clearSelection} headingId={ids.heading} />
          <Outline api={api} />
          <Problems chart={chart} problems={problems} items={items} onPick={pickProblem} />
          <SeatList api={api} />
          <ChartForm api={api} nameId="chart-name" />
        </div>
      </div>
    </div>
  );
};
