// The seat list: a CSV of section, row and seat, and a category where it has
// one, pasted or read from a file. The editor reads it with `parseSeatList`,
// names the line of each problem, and holds the chart shown against it with
// `compareWithSeatList`: the seats of the list the chart has not, the seats of
// the chart the list has not, and the seats whose category differs. "Create
// from this list" starts a chart from it, laid out as a grid, in place of the
// chart shown (an undo brings that back).

import { useId, useMemo, useState, type ChangeEvent, type ReactElement } from 'react';
import { chartFromSeatList, compareWithSeatList, parseSeatList, type SeatListProblem, type SeatListRow } from '../index';
import type { EditorApi } from './api';
import { Field } from './fields';
import { decimalsFor, lengthsFor } from './names';

/** The most rows of a list shown: the rest are counted. */
const SHOWN = 200;

const rowText = (row: SeatListRow): string => `${row.section}, row ${row.row}, seat ${row.seat}`;

/** The text of a file the person chose. */
export async function textOf(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('the file could not be read'));
    reader.readAsText(file);
  });
}

function Listed({ title, rows, words }: { title: string; rows: readonly SeatListRow[]; words: (row: SeatListRow) => string }): ReactElement {
  const id = useId();
  const shown = rows.slice(0, SHOWN);
  return (
    <section aria-labelledby={id}>
      <h3 id={id}>{`${title} (${rows.length})`}</h3>
      {rows.length === 0 ? (
        <p>None.</p>
      ) : (
        <ul className="se-rows">
          {shown.map((row, index) => (
            <li key={index}>{words(row)}</li>
          ))}
        </ul>
      )}
      {rows.length > shown.length ? <p>{`And ${rows.length - shown.length} more.`}</p> : null}
    </section>
  );
}

export function SeatList({ api }: { api: EditorApi }): ReactElement {
  const { chart } = api;
  const [text, setText] = useState('');
  const [read, setRead] = useState<{ rows: SeatListRow[]; problems: SeatListProblem[] } | null>(null);
  const fileId = useId();
  const problemsId = useId();
  const compared = useMemo(() => (read === null || read.problems.length > 0 ? null : compareWithSeatList(chart, read.rows)), [chart, read]);

  const choose = async (event: ChangeEvent<HTMLInputElement>): Promise<void> => {
    const input = event.target;
    const file = input.files?.[0];
    if (file === undefined) return;
    try {
      setText(await textOf(file));
      setRead(null);
      api.say(`Read ${file.name}: press Compare to hold the chart against it.`);
    } catch {
      api.say(`${file.name} could not be read.`);
    }
    input.value = '';
  };

  const compare = (): void => {
    const parsed = parseSeatList(text);
    setRead(parsed);
    if (parsed.problems.length > 0) api.say(`The list has ${parsed.problems.length === 1 ? 'a problem' : `${parsed.problems.length} problems`}: nothing is compared.`);
    else {
      const found = compareWithSeatList(chart, parsed.rows);
      api.say(`Compared: ${found.missingInChart.length} not in the chart, ${found.extraInChart.length} not in the list, ${found.categoryDiffers.length} of another category.`);
    }
  };

  const create = (): void => {
    if (read === null || read.problems.length > 0) return;
    const rows = read.rows;
    const lengths = lengthsFor('cm');
    api.edit('No chart was made of the list', (current) => chartFromSeatList(current.name, rows, { seatPitch: lengths.seatPitch, rowPitch: lengths.rowPitch }, { decimals: decimalsFor('cm') }), {
      select: null,
      level: 'L1',
      said: (made) => `Made a chart of the list: ${rows.length} seats in ${made.levels[0]?.sections?.length ?? 0} sections, laid out as a grid in centimetres.`,
    });
  };

  return (
    <section className="se-panel" aria-label="Seat list">
      <h2>Seat list</h2>
      <p className="se-hint">A CSV whose first line is section,row,seat or section,row,seat,category, and then a seat on each line.</p>
      <Field label="Seat list (CSV)" multiline value={text} onChange={setText} />
      <div className="se-buttons">
        <input id={fileId} className="se-open-input" type="file" accept=".csv,text/csv,text/plain" onChange={(event) => void choose(event)} />
        <label className="se-open" htmlFor={fileId}>
          Read a CSV file
        </label>
        <button type="button" onClick={compare}>
          Compare
        </button>
        {read !== null && read.problems.length === 0 && read.rows.length > 0 ? (
          <button type="button" onClick={create}>
            Create from this list
          </button>
        ) : null}
      </div>
      {read !== null && read.problems.length > 0 ? (
        <section aria-labelledby={problemsId}>
          <h3 id={problemsId}>{`Problems of the list (${read.problems.length})`}</h3>
          <ul className="se-rows">
            {read.problems.slice(0, SHOWN).map((problem, index) => (
              <li key={index}>{`Line ${problem.line}: ${problem.message}`}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {compared === null ? null : (
        <>
          <Listed title="Not in the chart" rows={compared.missingInChart} words={(row) => rowText(row) + (row.category === undefined ? '' : `, ${row.category}`)} />
          <Listed title="Not in the list" rows={compared.extraInChart} words={rowText} />
          <Listed title="Another category" rows={compared.categoryDiffers} words={(row) => `${rowText(row)}: the list says ${row.category ?? ''}`} />
        </>
      )}
    </section>
  );
}
