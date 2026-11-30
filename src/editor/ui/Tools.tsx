// The editor's tools, a button each, and the form of the tool chosen. Every
// tool that a pointer works on the canvas has a form of numbers, so that a
// keyboard does all that a pointer does: a tap on the canvas only fills in
// the form (the first seat of a section, the centre of a table, a corner of
// an area or a shape, the focus of the ranks), and the form's button makes
// the edit, once. What a form would add is shown faintly on the canvas while
// it is filled in.

import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactElement } from 'react';
import { generateRows, generateTable, rankByDistance, type Numbering, type RowsSpec } from '../../build/index';
import type { Point, Shape } from '../../format/index';
import { PALETTE, addArea, addCategory, addSection, addShape, addTable, removeCategory, setCategory, setOwnCategory, shapeRefs, updateCategory } from '../index';
import type { EditorApi, Preview, Tapped } from './api';
import { CategoryField, Choice, Field, NumberingFields, Unseen, letters, numbers, useProposal, type NumberingText } from './fields';
import { belowContent, freeId, freeName, idsOf, lengthsFor, middleOfLevel, parseCorners, parseNumber, placeNames, rectangleAt, shownCorners, shownNumber } from './names';
import type { Selection } from './selection';

export type Tool = 'select' | 'section' | 'area' | 'table' | 'shape' | 'categories' | 'rank';

export const TOOLS: readonly (readonly [Tool, string])[] = [
  ['select', 'Select and move'],
  ['section', 'Section with rows'],
  ['area', 'Standing area'],
  ['table', 'Table'],
  ['shape', 'Shape'],
  ['categories', 'Categories'],
  ['rank', 'Rank by distance'],
];

/** The tools a tap on the canvas gives a point to, rather than selects with. */
export const POINT_TOOLS: ReadonlySet<Tool> = new Set<Tool>(['section', 'area', 'table', 'shape', 'rank']);

interface FormProps {
  api: EditorApi;
  tapped: Tapped | null;
  onPreview: (preview: Preview | null) => void;
}

/** Calls `take` with each point tapped after the form was shown, once. */
function useTapped(tapped: Tapped | null, take: (at: Point) => void): void {
  const seen = useRef(tapped?.serial ?? 0);
  const latest = useRef(take);
  latest.current = take;
  useEffect(() => {
    if (tapped === null || tapped.serial === seen.current) return;
    seen.current = tapped.serial;
    latest.current(tapped.at);
  }, [tapped]);
}

/** Hands the canvas what the form would add, as it changes, and nothing once the form is gone. */
function usePreview(preview: Preview | null, onPreview: (preview: Preview | null) => void): void {
  const latest = useRef(onPreview);
  latest.current = onPreview;
  useEffect(() => {
    latest.current(preview);
  }, [preview]);
  useEffect(() => () => latest.current(null), []);
}

/** Numbers typed into fields, each by its label: the numbers, or the words of the first field that holds none. */
function numbersOf<K extends string>(fields: Record<K, [string, string]>): Record<K, number> | string {
  const values = {} as Record<K, number>;
  for (const key of Object.keys(fields) as K[]) {
    const [label, text] = fields[key];
    const value = parseNumber(text);
    if (value === undefined) return `${label}: a number is needed`;
    values[key] = value;
  }
  return values;
}

/** A numbering rule as typed, or the words of what is missing. */
function numberingOf(text: NumberingText, what: string): Numbering | string {
  if (text.kind === 'letter') {
    const skip = text.skip
      .split(',')
      .map((letter) => letter.trim())
      .filter((letter) => letter !== '');
    return skip.length > 0 ? { kind: 'letter', start: text.start.trim(), skip } : { kind: 'letter', start: text.start.trim() };
  }
  const start = parseNumber(text.start);
  const step = parseNumber(text.step);
  if (start === undefined) return `${what}: the first label is a number`;
  if (step === undefined) return `${what}: the step is a number`;
  return { kind: 'number', start, step: step as 1 | -1 | 2 | -2 };
}

/** The flat points of the seats `make` would make, or none where it refuses. */
function dotsOf(make: () => { x: number; y: number }[]): Preview | null {
  try {
    return { dots: make().flatMap((seat) => [seat.x, seat.y]) };
  } catch {
    return null;
  }
}

const Errors = ({ error }: { error: string }): ReactElement | null =>
  error === '' ? null : (
    <p className="se-error" aria-live="off">
      {error}
    </p>
  );

const levelNeeded = 'Add a level first: the chart has none.';

function SectionForm({ api, tapped, onPreview }: FormProps): ReactElement {
  const { chart, levelId, decimals } = api;
  const lengths = lengthsFor(chart.units);
  const used = useMemo(() => idsOf(chart), [chart]);
  const [id, setId, forgetId] = useProposal(freeId(used, 'S'));
  const [name, setName, forgetName] = useProposal(freeName(placeNames(chart), 'Section'));
  const [entrance, setEntrance] = useState('');
  const [category, setCategoryId] = useProposal(chart.categories[0]?.id ?? '');
  const [idPrefix, setIdPrefix, forgetPrefix] = useProposal(id);
  const below = belowContent(chart, levelId, lengths.rowPitch * 2, decimals);
  const [x, setX, forgetX] = useProposal(shownNumber(below[0]));
  const [y, setY, forgetY] = useProposal(shownNumber(below[1]));
  const [rows, setRows] = useState('5');
  const [seatsPerRow, setSeatsPerRow] = useState('12');
  const [seatPitch, setSeatPitch] = useState(shownNumber(lengths.seatPitch));
  const [rowPitch, setRowPitch] = useState(shownNumber(lengths.rowPitch));
  const [angle, setAngle] = useState('0');
  const [curvature, setCurvature] = useState('0');
  const [rank, setRank] = useState('1');
  const [rowLabels, setRowLabels] = useState<NumberingText>(letters());
  const [seatLabels, setSeatLabels] = useState<NumberingText>(numbers());
  const [error, setError] = useState('');
  useTapped(tapped, (at) => {
    setX(shownNumber(at[0]));
    setY(shownNumber(at[1]));
  });

  const spec = (prefix: string): RowsSpec | string => {
    const values = numbersOf({
      x: ['First seat x', x],
      y: ['First seat y', y],
      rows: ['Number of rows', rows],
      seatsPerRow: ['Seats in each row', seatsPerRow],
      seatPitch: ['Seat pitch', seatPitch],
      rowPitch: ['Row pitch', rowPitch],
      angle: ['Angle', angle],
      curvature: ['Curvature', curvature],
      rank: ['Rank', rank],
    });
    if (typeof values === 'string') return values;
    const rowRule = numberingOf(rowLabels, 'Row labels');
    if (typeof rowRule === 'string') return rowRule;
    const seatRule = numberingOf(seatLabels, 'Seat labels');
    if (typeof seatRule === 'string') return seatRule;
    const { x: ox, y: oy, ...rest } = values;
    return { idPrefix: prefix, origin: [ox, oy], ...rest, rowLabels: rowRule, seatLabels: seatRule, decimals };
  };
  const preview = useMemo(() => {
    const made = spec('P');
    return typeof made === 'string' ? null : dotsOf(() => generateRows(made).flatMap((row) => row.seats));
    // The fields the spec is made of.
  }, [x, y, rows, seatsPerRow, seatPitch, rowPitch, angle, curvature, rank, rowLabels, seatLabels, decimals]);
  usePreview(preview, onPreview);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (levelId === undefined) return setError(levelNeeded);
    const made = spec(idPrefix.trim());
    if (typeof made === 'string') return setError(made);
    const section = { id: id.trim(), name, defaultCategory: category, ...(entrance.trim() === '' ? {} : { entrance }) };
    const result = api.edit('The section was not added', (current) => addSection(current, levelId, section, made), {
      select: { kind: 'items', ids: [section.id] },
      said: () => `Added the section ${name}: ${made.rows * made.seatsPerRow} seats.`,
    });
    if ('error' in result) return setError(result.error);
    setError('');
    forgetId();
    forgetName();
    forgetPrefix();
    forgetX();
    forgetY();
  };

  return (
    <form className="se-form" aria-label="Add a section" onSubmit={submit} noValidate>
      <p className="se-hint">A tap on the map puts the first seat of the first row there.</p>
      <Field label="Section id" value={id} onChange={setId} />
      <Field label="Section name" value={name} onChange={setName} />
      <Field label="Entrance (optional)" value={entrance} onChange={setEntrance} />
      <CategoryField label="Category" categories={chart.categories} value={category} onChange={setCategoryId} />
      <fieldset className="se-group">
        <legend>Rows</legend>
        <Field label="Id prefix" value={idPrefix} onChange={setIdPrefix} hint="Rows are named prefix-R1, prefix-R2 and on, and seats row-1, row-2 and on." />
        <Field label="First seat x" number value={x} onChange={setX} />
        <Field label="First seat y" number value={y} onChange={setY} />
        <Field label="Number of rows" number value={rows} onChange={setRows} />
        <Field label="Seats in each row" number value={seatsPerRow} onChange={setSeatsPerRow} />
        <Field label="Seat pitch" number value={seatPitch} onChange={setSeatPitch} hint={`From seat to seat along a row, in ${chart.units}.`} />
        <Field label="Row pitch" number value={rowPitch} onChange={setRowPitch} hint={`From row to row, in ${chart.units}.`} />
        <Field label="Angle" number value={angle} onChange={setAngle} hint="In degrees, clockwise, about the first seat." />
        <Field label="Curvature" number value={curvature} onChange={setCurvature} hint={`The radius of the first row's arc, in ${chart.units}; 0 for straight rows.`} />
      </fieldset>
      <NumberingFields what="row" value={rowLabels} onChange={setRowLabels} />
      <NumberingFields what="seat" value={seatLabels} onChange={setSeatLabels} />
      <Field label="Rank" number value={rank} onChange={setRank} hint="1 is the best. Rank by distance gives each seat its own." />
      <Errors error={error} />
      <button type="submit">Add the section</button>
    </form>
  );
}

/** The corners of an outline a form holds: typed, or tapped on the canvas one after another. */
function useCorners(proposal: Point[], tapped: Tapped | null): { text: string; set: (text: string) => void; clear: () => void; forget: () => void } {
  const [own, setOwn] = useState<string | null>(null);
  useTapped(tapped, (at) => {
    const line = shownCorners([at]);
    setOwn((before) => (before === null || before.trim() === '' ? line : `${before.replace(/\s+$/, '')}\n${line}`));
  });
  return { text: own ?? shownCorners(proposal), set: setOwn, clear: () => setOwn(''), forget: () => setOwn(null) };
}

function outlinePreview(text: string): Preview | null {
  const parsed = parseCorners(text);
  if (!('corners' in parsed) || parsed.corners.length === 0) return null;
  const outline = parsed.corners.flatMap(([x, y]) => [x, y]);
  return { dots: outline, outline };
}

function AreaForm({ api, tapped, onPreview }: FormProps): ReactElement {
  const { chart, levelId, decimals } = api;
  const lengths = lengthsFor(chart.units);
  const used = useMemo(() => idsOf(chart), [chart]);
  const [id, setId, forgetId] = useProposal(freeId(used, 'GA'));
  const [name, setName, forgetName] = useProposal(freeName(placeNames(chart), 'Area'));
  const [entrance, setEntrance] = useState('');
  const [capacity, setCapacity] = useState('100');
  const [category, setCategoryId] = useProposal(chart.categories[0]?.id ?? '');
  const corners = useCorners(rectangleAt(belowContent(chart, levelId, lengths.rowPitch * 2, decimals), lengths.area, decimals), tapped);
  const [error, setError] = useState('');
  usePreview(
    useMemo(() => outlinePreview(corners.text), [corners.text]),
    onPreview,
  );

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (levelId === undefined) return setError(levelNeeded);
    const parsed = parseCorners(corners.text);
    if ('line' in parsed) return setError(`Corners: line ${parsed.line} is not a corner, x and y`);
    const count = parseNumber(capacity);
    if (count === undefined) return setError('Capacity: a number is needed');
    const area = { id: id.trim(), name, ...(entrance.trim() === '' ? {} : { entrance }), capacity: count, defaultCategory: category, shape: parsed.corners };
    const result = api.edit('The area was not added', (current) => addArea(current, levelId, area), { select: { kind: 'items', ids: [area.id] }, said: () => `Added the standing area ${name}.` });
    if ('error' in result) return setError(result.error);
    setError('');
    forgetId();
    forgetName();
    corners.forget();
  };

  return (
    <form className="se-form" aria-label="Add a standing area" onSubmit={submit} noValidate>
      <p className="se-hint">Each tap on the map adds a corner. Clear the corners to start again.</p>
      <Field label="Area id" value={id} onChange={setId} />
      <Field label="Area name" value={name} onChange={setName} />
      <Field label="Entrance (optional)" value={entrance} onChange={setEntrance} />
      <Field label="Capacity" number value={capacity} onChange={setCapacity} hint="How many people stand in it." />
      <CategoryField label="Category" categories={chart.categories} value={category} onChange={setCategoryId} />
      <Field label="Corners" multiline value={corners.text} onChange={corners.set} hint={`A corner on each line: x, y, in ${chart.units}.`} />
      <button type="button" onClick={corners.clear}>
        Clear the corners
      </button>
      <Errors error={error} />
      <button type="submit">Add the area</button>
    </form>
  );
}

function TableForm({ api, tapped, onPreview }: FormProps): ReactElement {
  const { chart, levelId, decimals } = api;
  const lengths = lengthsFor(chart.units);
  const used = useMemo(() => idsOf(chart), [chart]);
  const [id, setId, forgetId] = useProposal(freeId(used, 'T'));
  const [name, setName, forgetName] = useProposal(freeName(placeNames(chart), 'Table'));
  const [entrance, setEntrance] = useState('');
  const [category, setCategoryId] = useProposal(chart.categories[0]?.id ?? '');
  const below = belowContent(chart, levelId, lengths.rowPitch * 2 + lengths.radius, decimals);
  const [x, setX, forgetX] = useProposal(shownNumber(below[0] + lengths.radius));
  const [y, setY, forgetY] = useProposal(shownNumber(below[1]));
  const [chairs, setChairs] = useState('8');
  const [radius, setRadius] = useState(shownNumber(lengths.radius));
  const [rank, setRank] = useState('1');
  const [labels, setLabels] = useState<NumberingText>(numbers());
  const [error, setError] = useState('');
  useTapped(tapped, (at) => {
    setX(shownNumber(at[0]));
    setY(shownNumber(at[1]));
  });

  const spec = (tableId: string) => {
    const values = numbersOf({ x: ['Centre x', x], y: ['Centre y', y], chairs: ['Chairs', chairs], radius: ['Radius', radius], rank: ['Rank', rank] });
    if (typeof values === 'string') return values;
    const seatLabels = numberingOf(labels, 'Chair labels');
    if (typeof seatLabels === 'string') return seatLabels;
    return { id: tableId, name, defaultCategory: category, centre: [values.x, values.y] as Point, chairs: values.chairs, radius: values.radius, seatLabels, rank: values.rank, decimals };
  };
  const preview = useMemo(() => {
    const made = spec('P');
    return typeof made === 'string' ? null : dotsOf(() => generateTable(made).seats);
  }, [x, y, chairs, radius, rank, labels, name, category, decimals]);
  usePreview(preview, onPreview);

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (levelId === undefined) return setError(levelNeeded);
    const made = spec(id.trim());
    if (typeof made === 'string') return setError(made);
    const table = entrance.trim() === '' ? made : { ...made, entrance };
    const result = api.edit('The table was not added', (current) => addTable(current, levelId, table), { select: { kind: 'items', ids: [made.id] }, said: () => `Added the table ${name}: ${made.chairs} chairs.` });
    if ('error' in result) return setError(result.error);
    setError('');
    forgetId();
    forgetName();
    forgetX();
    forgetY();
  };

  return (
    <form className="se-form" aria-label="Add a table" onSubmit={submit} noValidate>
      <p className="se-hint">A tap on the map puts the table's centre there.</p>
      <Field label="Table id" value={id} onChange={setId} />
      <Field label="Table name" value={name} onChange={setName} />
      <Field label="Entrance (optional)" value={entrance} onChange={setEntrance} />
      <CategoryField label="Category" categories={chart.categories} value={category} onChange={setCategoryId} />
      <Field label="Centre x" number value={x} onChange={setX} />
      <Field label="Centre y" number value={y} onChange={setY} />
      <Field label="Chairs" number value={chairs} onChange={setChairs} />
      <Field label="Radius" number value={radius} onChange={setRadius} hint={`From the centre to each chair, in ${chart.units}.`} />
      <NumberingFields what="chair" value={labels} onChange={setLabels} />
      <Field label="Rank" number value={rank} onChange={setRank} />
      <Errors error={error} />
      <button type="submit">Add the table</button>
    </form>
  );
}

function ShapeForm({ api, tapped, onPreview }: FormProps): ReactElement {
  const { chart, levelId, decimals } = api;
  const lengths = lengthsFor(chart.units);
  const [kind, setKind] = useState<Shape['kind']>('stage');
  const [label, setLabel] = useState('');
  const corners = useCorners(rectangleAt(belowContent(chart, levelId, lengths.rowPitch * 2, decimals), lengths.area, decimals), tapped);
  const [error, setError] = useState('');
  usePreview(
    useMemo(() => outlinePreview(corners.text), [corners.text]),
    onPreview,
  );

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    if (levelId === undefined) return setError(levelNeeded);
    const parsed = parseCorners(corners.text);
    if ('line' in parsed) return setError(`Corners: line ${parsed.line} is not a corner, x and y`);
    const shape: Shape = { kind, ...(label.trim() === '' ? {} : { label }), points: parsed.corners };
    const result = api.edit('The shape was not added', (current) => addShape(current, levelId, shape), {
      select: (next): Selection => {
        const refs = shapeRefs(next, levelId);
        const ref = refs[refs.length - 1];
        return ref === undefined ? null : { kind: 'shape', ref };
      },
      said: () => 'Added the shape.',
    });
    if ('error' in result) return setError(result.error);
    setError('');
    setLabel('');
    corners.forget();
  };

  return (
    <form className="se-form" aria-label="Add a shape" onSubmit={submit} noValidate>
      <p className="se-hint">Each tap on the map adds a corner. Clear the corners to start again.</p>
      <Choice
        legend="Kind"
        options={[
          ['stage', 'Stage'],
          ['wall', 'Wall'],
          ['decor', 'Decor'],
        ]}
        value={kind}
        onChange={setKind}
      />
      <Field label="Label (optional)" value={label} onChange={setLabel} />
      <Field label="Corners" multiline value={corners.text} onChange={corners.set} hint={`A corner on each line: x, y, in ${chart.units}.`} />
      <button type="button" onClick={corners.clear}>
        Clear the corners
      </button>
      <Errors error={error} />
      <button type="submit">Add the shape</button>
    </form>
  );
}

function RankForm({ api, tapped, onPreview }: FormProps): ReactElement {
  const { chart, levelId, decimals } = api;
  const middle = middleOfLevel(chart, levelId, decimals);
  const [x, setX] = useProposal(shownNumber(middle[0]));
  const [y, setY] = useProposal(shownNumber(middle[1]));
  const [band, setBand] = useState(shownNumber(lengthsFor(chart.units).band));
  const [error, setError] = useState('');
  useTapped(tapped, (at) => {
    setX(shownNumber(at[0]));
    setY(shownNumber(at[1]));
  });
  const fx = parseNumber(x);
  const fy = parseNumber(y);
  usePreview(
    useMemo(() => (fx === undefined || fy === undefined ? null : { dots: [], cross: [fx, fy] as Point }), [fx, fy]),
    onPreview,
  );

  const submit = (event: FormEvent): void => {
    event.preventDefault();
    const values = numbersOf({ x: ['Focus x', x], y: ['Focus y', y], band: ['Band width', band] });
    if (typeof values === 'string') return setError(values);
    const result = api.edit('The seats were not ranked', (current) => rankByDistance(current, [values.x, values.y], values.band), { said: () => 'Every seat is ranked by its distance from the focus.' });
    setError('error' in result ? result.error : '');
  };

  return (
    <form className="se-form" aria-label="Rank by distance" onSubmit={submit} noValidate>
      <p className="se-hint">Every seat gets the rank of its distance from the focus: 1 within one band of it, 2 within the next, and so on. A tap on the map puts the focus there; nothing changes until Rank every seat.</p>
      <Field label="Focus x" number value={x} onChange={setX} />
      <Field label="Focus y" number value={y} onChange={setY} />
      <Field label="Band width" number value={band} onChange={setBand} hint={`In ${chart.units}.`} />
      <Errors error={error} />
      <button type="submit">Rank every seat</button>
    </form>
  );
}

/** A category of the palette: its name and colour, saved together, and the buttons that give it to the selection and remove it. */
function CategoryRow({ api, id, name, color }: { api: EditorApi; id: string; name: string; color: string }): ReactElement {
  const [ownName, setName, forgetName] = useProposal(name);
  const [ownColor, setColor, forgetColor] = useProposal(color);
  const save = (event: FormEvent): void => {
    event.preventDefault();
    const result = api.edit(`The category ${name} was not saved`, (chart) => updateCategory(chart, id, { name: ownName, color: ownColor }), { said: () => `Saved the category ${ownName}.` });
    if (!('error' in result)) {
      forgetName();
      forgetColor();
    }
  };
  return (
    <li>
      <form className="se-category" aria-label={`Category ${name}`} onSubmit={save} noValidate>
        <Field
          label={
            <>
              Name <Unseen>of the category {name}</Unseen>
            </>
          }
          value={ownName}
          onChange={setName}
        />
        <ColourField name={name} value={ownColor} onChange={setColor} />
        <div className="se-buttons">
          <button type="submit">
            Save <Unseen>{name}</Unseen>
          </button>
          <button type="button" onClick={() => giveCategory(api, id, name)}>
            Use <Unseen>{name} for the selection</Unseen>
          </button>
          <button type="button" onClick={() => api.edit(`The category ${name} was not removed`, (chart) => removeCategory(chart, id), { said: () => `Removed the category ${name}.` })}>
            Remove <Unseen>{name}</Unseen>
          </button>
        </div>
      </form>
    </li>
  );
}

function ColourField({ name, value, onChange }: { name: string; value: string; onChange: (value: string) => void }): ReactElement {
  const id = useId();
  return (
    <div className="se-field se-colour">
      <label htmlFor={id}>
        Colour <Unseen>of the category {name}</Unseen>
      </label>
      <input id={id} type="color" value={value} onChange={(event) => onChange(event.target.value.toUpperCase())} />
    </div>
  );
}

/** Gives the selection a category: the sections, areas and tables as theirs, the rows and seats as their own; `null` takes the rows' and seats' own away. */
function giveCategory(api: EditorApi, categoryId: string | null, name: string): void {
  const selection = api.selection;
  if (selection === null || selection.kind !== 'items') {
    api.say('Select a section, an area, a table, a row or a seat first.');
    return;
  }
  const places = selection.ids.filter((id) => ['section', 'area', 'table'].includes(api.items.get(id)?.kind ?? ''));
  const own = selection.ids.filter((id) => ['row', 'seat'].includes(api.items.get(id)?.kind ?? ''));
  if (categoryId === null && own.length === 0) {
    api.say('Select rows or seats first: they take their section\'s category again.');
    return;
  }
  api.edit(
    'The category was not given',
    (chart) => {
      let next = chart;
      if (categoryId !== null) for (const id of places) next = setCategory(next, id, categoryId);
      if (own.length > 0) next = setOwnCategory(next, own, categoryId);
      return next;
    },
    { said: () => (categoryId === null ? 'The rows and seats take their section\'s category again.' : `The selection has the category ${name}.`) },
  );
}

function CategoryPalette({ api }: { api: EditorApi }): ReactElement {
  const { chart } = api;
  const [name, setName] = useState('');
  const [color, setColor, forgetColor] = useProposal(PALETTE[chart.categories.length % PALETTE.length] ?? '#1F6FEB');
  const [error, setError] = useState('');
  const add = (event: FormEvent): void => {
    event.preventDefault();
    const id = freeId(new Set(chart.categories.map((category) => category.id)), 'C');
    const result = api.edit('The category was not added', (current) => addCategory(current, { id, name, color }), { said: () => `Added the category ${name}.` });
    if ('error' in result) return setError(result.error);
    setError('');
    setName('');
    forgetColor();
  };
  const colourId = useId();
  return (
    <div className="se-palette">
      <p className="se-hint">Use gives the selected sections, areas and tables the category as theirs, and the selected rows and seats as their own.</p>
      <ul className="se-categories">
        {chart.categories.map((category) => (
          <CategoryRow key={category.id} api={api} id={category.id} name={category.name} color={category.color} />
        ))}
      </ul>
      <button type="button" onClick={() => giveCategory(api, null, '')}>
        Give the selected rows and seats their section&apos;s category
      </button>
      <form className="se-form" aria-label="Add a category" onSubmit={add} noValidate>
        <Field label="Name of the new category" value={name} onChange={setName} />
        <div className="se-field se-colour">
          <label htmlFor={colourId}>Colour of the new category</label>
          <input id={colourId} type="color" value={color} onChange={(event) => setColor(event.target.value.toUpperCase())} />
        </div>
        <Errors error={error} />
        <button type="submit">Add the category</button>
      </form>
    </div>
  );
}

export function Tools({ api, tool, onTool, tapped, onPreview }: { api: EditorApi; tool: Tool; onTool: (tool: Tool) => void; tapped: Tapped | null; onPreview: (preview: Preview | null) => void }): ReactElement {
  const form = { api, tapped, onPreview };
  return (
    <section className="se-panel" aria-label="Tool">
      <div className="se-tools" role="group" aria-label="Tools">
        {TOOLS.map(([id, words]) => (
          <button key={id} type="button" aria-pressed={tool === id} onClick={() => onTool(id)}>
            {words}
          </button>
        ))}
      </div>
      {tool === 'select' ? <p className="se-hint">A tap on the map selects a seat, a section, a table, an area or a shape, and with Shift adds it to the selection; a drag that starts on the selection moves it. The selection's form has the same by numbers.</p> : null}
      {tool === 'section' ? <SectionForm {...form} /> : null}
      {tool === 'area' ? <AreaForm {...form} /> : null}
      {tool === 'table' ? <TableForm {...form} /> : null}
      {tool === 'shape' ? <ShapeForm {...form} /> : null}
      {tool === 'categories' ? <CategoryPalette api={api} /> : null}
      {tool === 'rank' ? <RankForm {...form} /> : null}
    </section>
  );
}
