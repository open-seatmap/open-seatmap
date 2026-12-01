// What is selected, and how it is changed: a form for its name or label, its
// entrance, its category and a standing area's capacity; the flags of its
// seats; a move by numbers; and its removal. Below it, the outline of the
// level shown: a button for each section, area, table and shape, and the rows
// and seats of what holds the selection, so that a keyboard selects whatever
// a pointer selects on the canvas. And the chart's own name and units.

import { useId, useMemo, useState, type FormEvent, type ReactElement } from 'react';
import type { Area, Chart, Section, SeatFlag, Table } from '../../format/index';
import { relabel, rename, renameChart, setCapacity, setCategory, setEntrance, setFlags, setOwnCategory, setUnits, shapeRefs } from '../index';
import type { EditorApi } from './api';
import { CategoryField, Choice, Field, useProposal, useRefusal, type FieldPaths, type FieldWords } from './fields';
import { parseNumber } from './names';
import { itemTitle, seatsOf, selectionTitle, shapeTitle, type Item, type Selection } from './selection';

type Place = Section | Area | Table;
type Labelled = { id: string; label: string; category?: string };

/** The object of the chart an item names. */
function objectOf(chart: Chart, item: Item): Place | Labelled | undefined {
  const level = chart.levels.find((each) => each.id === item.levelId);
  if (level === undefined) return undefined;
  switch (item.kind) {
    case 'section':
      return level.sections?.find((section) => section.id === item.id);
    case 'area':
      return level.areas?.find((area) => area.id === item.id);
    case 'table':
      return level.tables?.find((table) => table.id === item.id);
    case 'row':
      return level.sections?.find((section) => section.id === item.sectionId)?.rows.find((row) => row.id === item.id);
    case 'seat':
      if (item.tableId !== undefined) return level.tables?.find((table) => table.id === item.tableId)?.seats.find((seat) => seat.id === item.id);
      return level.sections
        ?.find((section) => section.id === item.sectionId)
        ?.rows.find((row) => row.id === item.rowId)
        ?.seats.find((seat) => seat.id === item.id);
    default:
      return undefined;
  }
}

const WORDS: Record<Item['kind'], string> = { level: 'level', section: 'section', row: 'row', seat: 'seat', area: 'area', table: 'table' };

// The edits of these forms name the field of every refusal (`EditorError.field`): no words are needed to find it.
const PLACE_WORDS: FieldWords = [];
const LABEL_WORDS: FieldWords = [];
const CHART_WORDS: FieldWords = [];
// Which field each path of the model's arguments is (`EditorError.field`), first; the words above where it names none.
const PLACE_PATHS: FieldPaths = { name: 'name', entrance: 'entrance', categoryId: 'category', capacity: 'capacity' };
const LABEL_PATHS: FieldPaths = { label: 'label', categoryId: 'own' };
const CHART_PATHS: FieldPaths = { name: 'name', units: 'units' };
const MOVE_PATHS: FieldPaths = { dx: 'dx', dy: 'dy' };

function PlaceForm({ api, item, place }: { api: EditorApi; item: Item; place: Place }): ReactElement {
  const word = WORDS[item.kind];
  const [name, setName, forgetName] = useProposal(place.name);
  const [entrance, setEntranceText, forgetEntrance] = useProposal(place.entrance ?? '');
  const [category, setCategoryId, forgetCategory] = useProposal(place.defaultCategory);
  const [capacity, setCapacityText, forgetCapacity] = useProposal('capacity' in place ? String(place.capacity) : '');
  const refusal = useRefusal(api.say);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const count = item.kind === 'area' ? parseNumber(capacity) : undefined;
    if (item.kind === 'area' && count === undefined) return refusal.refuse('Capacity: a number is needed', 'capacity');
    const result = api.edit(
      `The ${word} was not saved`,
      (chart) => {
        let next = rename(chart, item.id, name);
        next = setEntrance(next, item.id, entrance.trim() === '' ? null : entrance);
        next = setCategory(next, item.id, category);
        return count === undefined ? next : setCapacity(next, item.id, count);
      },
      { said: () => `Saved the ${word} ${name}.` },
    );
    if ('error' in result) return refusal.refused(result.error, PLACE_WORDS, result.field, PLACE_PATHS);
    refusal.accept();
    forgetName();
    forgetEntrance();
    forgetCategory();
    forgetCapacity();
  };
  return (
    <form ref={refusal.formRef} className="se-form" aria-label={`The ${word}`} onSubmit={submit} noValidate>
      <Field label={`Name of the ${word}`} value={name} onChange={setName} {...refusal.on('name')} />
      <Field label={`Entrance of the ${word} (optional)`} value={entrance} onChange={setEntranceText} {...refusal.on('entrance')} />
      <CategoryField label={`Category of the ${word}`} categories={api.categories} value={category} onChange={setCategoryId} {...refusal.on('category')} />
      {item.kind === 'area' ? <Field label="Capacity of the area" number value={capacity} onChange={setCapacityText} {...refusal.on('capacity')} /> : null}
      {refusal.line}
      <button type="submit" {...refusal.button}>{`Save the ${word}`}</button>
    </form>
  );
}

function LabelForm({ api, item, labelled }: { api: EditorApi; item: Item; labelled: Labelled }): ReactElement {
  const word = WORDS[item.kind];
  const [label, setLabel, forgetLabel] = useProposal(labelled.label);
  const [own, setOwn, forgetOwn] = useProposal(labelled.category ?? '');
  const refusal = useRefusal(api.say);
  const holder = item.kind === 'row' ? 'its section' : item.tableId !== undefined ? 'its table' : 'its row or section';
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const result = api.edit(`The ${word} was not saved`, (chart) => setOwnCategory(relabel(chart, item.id, label), [item.id], own === '' ? null : own), { said: () => `Saved the ${word} ${label}.` });
    if ('error' in result) return refusal.refused(result.error, LABEL_WORDS, result.field, LABEL_PATHS);
    refusal.accept();
    forgetLabel();
    forgetOwn();
  };
  return (
    <form ref={refusal.formRef} className="se-form" aria-label={`The ${word}`} onSubmit={submit} noValidate>
      <Field label={`Label of the ${word}`} value={label} onChange={setLabel} {...refusal.on('label')} />
      <CategoryField label={`Own category of the ${word}`} categories={api.categories} value={own} onChange={setOwn} none={`The same as ${holder}`} {...refusal.on('own')} />
      {refusal.line}
      <button type="submit" {...refusal.button}>{`Save the ${word}`}</button>
    </form>
  );
}

const FLAGS: readonly (readonly [SeatFlag, string])[] = [
  ['wheelchair', 'Wheelchair space'],
  ['companion', 'Companion seat'],
  ['restricted_view', 'Restricted view'],
];

/** The flags every one of the seats has. */
function sharedFlags(chart: Chart, ids: readonly string[]): Set<SeatFlag> {
  const wanted = new Set(ids);
  let shared: Set<SeatFlag> | undefined;
  const visit = (seat: { id: string; flags: SeatFlag[] }): void => {
    if (!wanted.has(seat.id)) return;
    const own = new Set(seat.flags);
    shared = shared === undefined ? own : new Set([...shared].filter((flag) => own.has(flag)));
  };
  for (const level of chart.levels) {
    for (const section of level.sections ?? []) for (const row of section.rows) row.seats.forEach(visit);
    for (const table of level.tables ?? []) table.seats.forEach(visit);
  }
  return shared ?? new Set();
}

function FlagsForm({ api, seatIds }: { api: EditorApi; seatIds: readonly string[] }): ReactElement {
  const shared = useMemo(() => sharedFlags(api.chart, seatIds), [api.chart, seatIds]);
  const [own, setOwn] = useState<Set<SeatFlag> | null>(null);
  const checked = own ?? shared;
  const count = seatIds.length;
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const flags = FLAGS.map(([flag]) => flag).filter((flag) => checked.has(flag));
    const result = api.edit('The flags were not set', (chart) => setFlags(chart, [...seatIds], flags), { said: () => `Set the flags of ${count === 1 ? 'the seat' : `${count} seats`}.` });
    if (!('error' in result)) setOwn(null);
  };
  return (
    <form className="se-form" aria-label="Flags" onSubmit={submit} noValidate>
      <fieldset className="se-group">
        <legend>{count === 1 ? 'Flags of the seat' : `Flags of ${count} seats`}</legend>
        {FLAGS.map(([flag, words]) => (
          <label key={flag} className="se-option">
            <input
              type="checkbox"
              checked={checked.has(flag)}
              onChange={(event) => {
                const next = new Set(checked);
                if (event.target.checked) next.add(flag);
                else next.delete(flag);
                setOwn(next);
              }}
            />
            {words}
          </label>
        ))}
      </fieldset>
      <button type="submit">Set the flags</button>
    </form>
  );
}

function MoveForm({ api, onMove, units }: { api: EditorApi; onMove: (dx: number, dy: number) => { error: string; field?: string } | null; units: string }): ReactElement {
  const [dx, setDx] = useState('0');
  const [dy, setDy] = useState('0');
  const refusal = useRefusal(api.say);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const x = parseNumber(dx);
    const y = parseNumber(dy);
    if (x === undefined) return refusal.refuse('Move by x: a number is needed', 'dx');
    if (y === undefined) return refusal.refuse('Move by y: a number is needed', 'dy');
    const refused = onMove(x, y);
    if (refused === null) refusal.accept();
    else refusal.refused(refused.error, [], refused.field, MOVE_PATHS);
  };
  return (
    <form ref={refusal.formRef} className="se-form" aria-label="Move" onSubmit={submit} noValidate>
      <fieldset className="se-group">
        <legend>{`Move, in ${units}`}</legend>
        <Field label="Move by x" number value={dx} onChange={setDx} {...refusal.on('dx')} />
        <Field label="Move by y" number value={dy} onChange={setDy} {...refusal.on('dy')} />
      </fieldset>
      {refusal.line}
      <button type="submit" {...refusal.button}>
        Move
      </button>
    </form>
  );
}

/** A key that stays the same while the same thing is selected, so that a form keeps what was typed in it; a shape keeps its place across its own move. */
const keyOf = (selection: Selection): string => (selection === null ? 'none' : selection.kind === 'shape' ? `shape ${selection.ref.levelId} ${selection.ref.index}` : `items ${selection.ids.join(' ')}`);

export function Properties({ api, onMove, onRemove, onClear, headingId }: { api: EditorApi; onMove: (dx: number, dy: number) => { error: string; field?: string } | null; onRemove: () => void; onClear: () => void; headingId: string }): ReactElement {
  const { chart, items, selection } = api;
  const key = keyOf(selection);
  const single = selection?.kind === 'items' && selection.ids.length === 1 ? items.get(selection.ids[0] as string) : undefined;
  const object = single === undefined ? undefined : objectOf(chart, single);
  const seatIds = useMemo(() => seatsOf(chart, selection, items), [chart, selection, items]);
  return (
    <section className="se-panel" aria-label="Selection">
      <h2 id={headingId} tabIndex={-1}>
        {selection === null ? 'Selection' : selectionTitle(selection, items)}
      </h2>
      {selection === null ? (
        <p>Nothing is selected.</p>
      ) : (
        <>
          {single === undefined ? null : <p className="se-hint">{`Id: ${single.id}`}</p>}
          {single !== undefined && object !== undefined && (single.kind === 'section' || single.kind === 'area' || single.kind === 'table') ? <PlaceForm key={`${key} place`} api={api} item={single} place={object as Place} /> : null}
          {single !== undefined && object !== undefined && (single.kind === 'row' || single.kind === 'seat') ? <LabelForm key={`${key} label`} api={api} item={single} labelled={object as Labelled} /> : null}
          {seatIds.length > 0 ? <FlagsForm key={`${key} flags`} api={api} seatIds={seatIds} /> : null}
          <MoveForm key={`${key} move`} api={api} onMove={onMove} units={chart.units} />
          <div className="se-buttons">
            <button type="button" onClick={onRemove}>
              Remove the selection
            </button>
            <button type="button" onClick={onClear}>
              Clear the selection
            </button>
          </div>
        </>
      )}
    </section>
  );
}

/** The outline of the level shown: its sections, areas, tables and shapes, and the rows and seats of what holds the selection. */
export function Outline({ api }: { api: EditorApi }): ReactElement {
  const { chart, items, selection, levelId } = api;
  const addingHint = useId();
  const level = chart.levels.find((each) => each.id === levelId);
  const ids = new Set(selection?.kind === 'items' ? selection.ids : []);
  const open = new Set<string>();
  for (const id of ids) {
    const item = items.get(id);
    if (item === undefined) continue;
    open.add(id);
    for (const holder of [item.sectionId, item.rowId, item.tableId]) if (holder !== undefined) open.add(holder);
  }
  const [adding, setAdding] = useState(false);
  /** Selects an item; with Add to the selection pressed, or Shift held, adds it to the selection or takes it out. */
  const pick = (id: string, shift: boolean): void => {
    if (!(adding || shift) || selection?.kind !== 'items') return api.select({ kind: 'items', ids: [id] }, level?.id);
    const next = ids.has(id) ? selection.ids.filter((each) => each !== id) : [...selection.ids, id];
    api.select(next.length === 0 ? null : { kind: 'items', ids: next }, level?.id);
  };
  const itemButton = (id: string, words: string): ReactElement => (
    <button type="button" aria-pressed={ids.has(id)} onClick={(event) => pick(id, event.shiftKey)}>
      {words}
    </button>
  );
  const seatList = (seats: readonly { id: string; label: string }[]): ReactElement => (
    <ul>
      {seats.map((seat) => (
        <li key={seat.id}>{itemButton(seat.id, `Seat ${seat.label}`)}</li>
      ))}
    </ul>
  );
  const shapes = level === undefined ? [] : shapeRefs(chart, level.id);
  return (
    <section className="se-panel" aria-label="On this level">
      <h2>On this level</h2>
      <button type="button" className="se-adding" aria-pressed={adding} aria-describedby={addingHint} onClick={() => setAdding(!adding)}>
        Add to the selection
      </button>
      <p id={addingHint} className="se-hint">
        Pressed, a press of an item adds it to the selection or takes it out, as Shift and a tap do on the map.
      </p>
      {level === undefined ? (
        <p>The chart has no level.</p>
      ) : (level.sections ?? []).length + (level.areas ?? []).length + (level.tables ?? []).length + shapes.length === 0 ? (
        <p>Nothing yet.</p>
      ) : (
        <ul className="se-outline">
          {(level.sections ?? []).map((section) => (
            <li key={section.id}>
              {itemButton(section.id, itemTitle({ kind: 'section', id: section.id, levelId: level.id, name: section.name }, items))}
              {open.has(section.id) ? (
                <ul>
                  {section.rows.map((row) => (
                    <li key={row.id}>
                      {itemButton(row.id, `Row ${row.label}`)}
                      {open.has(row.id) ? seatList(row.seats) : null}
                    </li>
                  ))}
                </ul>
              ) : null}
            </li>
          ))}
          {(level.areas ?? []).map((area) => (
            <li key={area.id}>{itemButton(area.id, `Area: ${area.name}`)}</li>
          ))}
          {(level.tables ?? []).map((table) => (
            <li key={table.id}>
              {itemButton(table.id, `Table: ${table.name}`)}
              {open.has(table.id) ? seatList(table.seats) : null}
            </li>
          ))}
          {shapes.map((ref) => (
            <li key={`shape ${ref.index}`}>
              <button type="button" aria-pressed={selection?.kind === 'shape' && selection.ref.levelId === ref.levelId && selection.ref.index === ref.index} onClick={() => api.select({ kind: 'shape', ref }, ref.levelId)}>
                {shapeTitle(ref.shape)}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** The chart's own name and units. */
export function ChartForm({ api, nameId }: { api: EditorApi; nameId?: string }): ReactElement {
  const { chart } = api;
  const [name, setName, forgetName] = useProposal(chart.name);
  const [units, setUnitsText, forgetUnits] = useProposal(chart.units);
  const refusal = useRefusal(api.say);
  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const result = api.edit('The chart was not saved', (current) => setUnits(renameChart(current, name), units === 'm' ? 'm' : 'cm'), { said: () => `Saved the chart ${name}.` });
    if ('error' in result) return refusal.refused(result.error, CHART_WORDS, result.field, CHART_PATHS);
    refusal.accept();
    forgetName();
    forgetUnits();
  };
  return (
    <section className="se-panel" aria-label="Chart">
      <h2>Chart</h2>
      <form ref={refusal.formRef} className="se-form" aria-label="The chart" onSubmit={submit} noValidate>
        <div data-chart={nameId}>
          <Field label="Chart name" value={name} onChange={setName} {...refusal.on('name')} />
        </div>
        <Choice
          legend="Units"
          options={[
            ['cm', 'Centimetres'],
            ['m', 'Metres'],
          ]}
          value={units === 'm' ? 'm' : 'cm'}
          onChange={setUnitsText}
        />
        <p className="se-hint">A change of the units converts no coordinate: a chart drawn in metres and set to centimetres reads a hundred times smaller.</p>
        {refusal.line}
        <button type="submit" {...refusal.button}>
          Save the chart
        </button>
      </form>
    </section>
  );
}
