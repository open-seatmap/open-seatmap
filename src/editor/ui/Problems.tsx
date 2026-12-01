// The problems `validateChart` finds in the chart shown: each a button that
// says where the problem is and what it is, and selects what it names.

import type { ReactElement } from 'react';
import type { Chart, Problem } from '../../format/index';
import { placeOfProblem, type ItemIndex } from './selection';

/** The most problems listed: the rest are counted. */
export const PROBLEMS_SHOWN = 100;

/** A problem in words: where it is, and what it is. */
export const problemText = (chart: Chart, problem: Problem, items: ItemIndex): string => `${placeOfProblem(chart, problem.path, items)}: ${problem.message}`;

export function Problems({ chart, problems, items, onPick }: { chart: Chart; problems: readonly Problem[]; items: ItemIndex; onPick: (problem: Problem) => void }): ReactElement {
  const shown = problems.slice(0, PROBLEMS_SHOWN);
  return (
    <section className="se-panel" aria-label="Problems">
      <h2>Problems</h2>
      {problems.length === 0 ? (
        <p>No problems: the chart is valid.</p>
      ) : (
        <>
          <p>{problems.length === 1 ? 'One problem stands between the chart and a valid file. Its button selects what it names.' : `${problems.length} problems stand between the chart and a valid file. Each button selects what it names.`}</p>
          <ul className="se-problems">
            {shown.map((problem, index) => (
              <li key={`${index} ${problem.path} ${problem.rule}`}>
                <button type="button" onClick={() => onPick(problem)}>
                  {problemText(chart, problem, items)}
                </button>
              </li>
            ))}
          </ul>
          {problems.length > shown.length ? <p>{`And ${problems.length - shown.length} more.`}</p> : null}
        </>
      )}
    </section>
  );
}
