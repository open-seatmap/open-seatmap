// The controls the editor's forms are made of, each with a visible label:
// text, numbers, a list of choices, a choice of a category, and the fields of
// a numbering rule. A field's value is the text the person typed, read into a
// number only when the form is applied.

import { useId, useState, type ReactElement, type ReactNode } from 'react';
import type { Category } from '../../format/index';

/** A text the form proposes until the person types their own: `[value, set, forget]`, `forget` going back to the proposal. */
export function useProposal(proposal: string): [string, (value: string) => void, () => void] {
  const [own, setOwn] = useState<string | null>(null);
  return [own ?? proposal, setOwn, () => setOwn(null)];
}

interface FieldProps {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  /** Words under the field, which it is described by. */
  hint?: string;
  /** A number: the field takes digits, a sign and a point, and any step. */
  number?: boolean;
  multiline?: boolean;
  autoComplete?: string;
}

export function Field({ label, value, onChange, hint, number = false, multiline = false, autoComplete = 'off' }: FieldProps): ReactElement {
  const id = useId();
  const hintId = `${id}-hint`;
  const described = hint === undefined ? undefined : hintId;
  return (
    <div className="se-field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea id={id} value={value} rows={5} spellCheck={false} aria-describedby={described} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input
          id={id}
          type={number ? 'number' : 'text'}
          step={number ? 'any' : undefined}
          value={value}
          autoComplete={autoComplete}
          spellCheck={false}
          aria-describedby={described}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
      {hint === undefined ? null : (
        <p id={hintId} className="se-hint">
          {hint}
        </p>
      )}
    </div>
  );
}

/** A choice of one of a few, as radio buttons in a group named by `legend`. */
export function Choice<T extends string>({ legend, options, value, onChange }: { legend: string; options: readonly (readonly [T, string])[]; value: T; onChange: (value: T) => void }): ReactElement {
  const name = useId();
  return (
    <fieldset className="se-choice">
      <legend>{legend}</legend>
      {options.map(([option, words]) => (
        <label key={option} className="se-option">
          <input type="radio" name={name} value={option} checked={value === option} onChange={() => onChange(option)} />
          {words}
        </label>
      ))}
    </fieldset>
  );
}

/** A choice of one of the chart's categories, or of `none` where it is given. */
export function CategoryField({ label, categories, value, onChange, none }: { label: string; categories: readonly Category[]; value: string; onChange: (value: string) => void; none?: string }): ReactElement {
  const id = useId();
  return (
    <div className="se-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} onChange={(event) => onChange(event.target.value)}>
        {none === undefined ? null : <option value="">{none}</option>}
        {categories.map((category) => (
          <option key={category.id} value={category.id}>
            {category.name}
          </option>
        ))}
      </select>
    </div>
  );
}

/** What a person typed of a numbering rule: letters from a start, skipping some, or numbers from a start, by a step. */
export interface NumberingText {
  kind: 'letter' | 'number';
  start: string;
  step: string;
  skip: string;
}

export const letters = (start = 'A'): NumberingText => ({ kind: 'letter', start, step: '1', skip: '' });
export const numbers = (start = '1', step = '1'): NumberingText => ({ kind: 'number', start, step, skip: '' });

/** The fields of a numbering rule: what labels the rows, the seats or the chairs, and where it starts. */
export function NumberingFields({ what, value, onChange }: { what: 'row' | 'seat' | 'chair'; value: NumberingText; onChange: (value: NumberingText) => void }): ReactElement {
  const What = what.charAt(0).toUpperCase() + what.slice(1);
  return (
    <fieldset className="se-group">
      <legend>{`${What} labels`}</legend>
      <Choice
        legend={`${What}s are labelled with`}
        options={[
          ['letter', 'Letters'],
          ['number', 'Numbers'],
        ]}
        value={value.kind}
        onChange={(kind) => onChange({ ...value, kind, start: kind === 'letter' ? 'A' : '1' })}
      />
      <Field label={`First ${what} label`} value={value.start} onChange={(start) => onChange({ ...value, start })} />
      {value.kind === 'letter' ? (
        <Field label={`${What} letters to skip`} value={value.skip} onChange={(skip) => onChange({ ...value, skip })} hint="Letters separated by commas, such as I, O." />
      ) : (
        <Field label={`${What} label step`} number value={value.step} onChange={(step) => onChange({ ...value, step })} hint="1 or 2, or -1 or -2 to count down." />
      )}
    </fieldset>
  );
}

/** Words that a screen reader says and the eye does not see. */
export const Unseen = ({ children }: { children: ReactNode }): ReactElement => <span className="se-visually-hidden">{children}</span>;
