// The controls the editor's forms are made of, each with a visible label:
// text, numbers, a list of choices, a choice of a category, and the fields of
// a numbering rule. A field's value is the text the person typed, read into a
// number only when the form is applied.
//
// A form that refuses what it was given says so in three ways at once
// (`useRefusal`): the field it names is marked `aria-invalid` and described by
// the reason, which stands in the form above its button; the reason is said
// in the editor's status region; and the focus goes to the field. A refusal
// that names no field is described on the form's button.

import { useEffect, useId, useRef, useState, type ReactElement, type ReactNode, type RefObject } from 'react';
import type { Category } from '../../format/index';

/** A text the form proposes until the person types their own: `[value, set, forget]`, `forget` going back to the proposal. */
export function useProposal(proposal: string): [string, (value: string) => void, () => void] {
  const [own, setOwn] = useState<string | null>(null);
  return [own ?? proposal, setOwn, () => setOwn(null)];
}

/** What a field is told of a refusal: its name in its form, whether it is the field refused, and the id of the reason. */
export interface Refused {
  field?: string;
  invalid?: boolean;
  errorId?: string;
}

/** The attributes a refused control takes: `aria-invalid`, and the reason beside its own description. */
const refusedAttributes = ({ field, invalid = false, errorId }: Refused, described: string | undefined): Record<string, string | undefined> => ({
  'data-field': field,
  'aria-invalid': invalid ? 'true' : undefined,
  'aria-describedby': [described, invalid ? errorId : undefined].filter((id) => id !== undefined).join(' ') || undefined,
});

interface FieldProps extends Refused {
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

export function Field({ label, value, onChange, hint, number = false, multiline = false, autoComplete = 'off', ...refused }: FieldProps): ReactElement {
  const id = useId();
  const hintId = `${id}-hint`;
  const marks = refusedAttributes(refused, hint === undefined ? undefined : hintId);
  return (
    <div className="se-field">
      <label htmlFor={id}>{label}</label>
      {multiline ? (
        <textarea id={id} value={value} rows={5} spellCheck={false} {...marks} onChange={(event) => onChange(event.target.value)} />
      ) : (
        <input
          id={id}
          type={number ? 'number' : 'text'}
          step={number ? 'any' : undefined}
          value={value}
          autoComplete={autoComplete}
          spellCheck={false}
          {...marks}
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
export function CategoryField({ label, categories, value, onChange, none, ...refused }: { label: string; categories: readonly Category[]; value: string; onChange: (value: string) => void; none?: string } & Refused): ReactElement {
  const id = useId();
  return (
    <div className="se-field">
      <label htmlFor={id}>{label}</label>
      <select id={id} value={value} {...refusedAttributes(refused, undefined)} onChange={(event) => onChange(event.target.value)}>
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

/**
 * The fields of a numbering rule: what labels the rows, the seats or the chairs, and where it starts. Its fields are
 * named in their form `${what}Start`, `${what}Step` and `${what}Skip`.
 */
export function NumberingFields({ what, value, onChange, on }: { what: 'row' | 'seat' | 'chair'; value: NumberingText; onChange: (value: NumberingText) => void; on?: (field: string) => Refused }): ReactElement {
  const refusedOf = (field: string): Refused => on?.(field) ?? {};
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
      <Field label={`First ${what} label`} value={value.start} onChange={(start) => onChange({ ...value, start })} {...refusedOf(`${what}Start`)} />
      {value.kind === 'letter' ? (
        <Field label={`${What} letters to skip`} value={value.skip} onChange={(skip) => onChange({ ...value, skip })} hint="Letters separated by commas, such as I, O." {...refusedOf(`${what}Skip`)} />
      ) : (
        <Field label={`${What} label step`} number value={value.step} onChange={(step) => onChange({ ...value, step })} hint="1 or 2, or -1 or -2 to count down." {...refusedOf(`${what}Step`)} />
      )}
    </fieldset>
  );
}

/** Words that a screen reader says and the eye does not see. */
export const Unseen = ({ children }: { children: ReactNode }): ReactElement => <span className="se-visually-hidden">{children}</span>;

/** A refusal of a form: its reason, and the field it names, if it names one. */
export interface Refusal {
  message: string;
  field?: string;
}

/** Which field a refusal of the model names, by its words: the first whose pattern its message matches. */
export type FieldWords = readonly (readonly [string, RegExp])[];

/**
 * Which field of a form each path of the model's arguments is (`EditorError.field`): a path, or the nearest
 * path above it, that is a key here names the field.
 */
export type FieldPaths = Readonly<Record<string, string>>;

/** The field of a form a path of the model names: the path itself, or the nearest path above it, that `paths` has. */
export function fieldOfPath(path: string | undefined, paths: FieldPaths): string | undefined {
  for (let at = path; at !== undefined && at !== ''; at = at.includes('.') ? at.slice(0, at.lastIndexOf('.')) : undefined) {
    if (Object.prototype.hasOwnProperty.call(paths, at)) return paths[at];
  }
  return undefined;
}

export interface RefusalHandle {
  formRef: RefObject<HTMLFormElement | null>;
  refusal: Refusal | null;
  /**
   * Refuses what the form was given: marks the field, puts the reason in the form, says it (unless `said`, where
   * the editor said it already), and gives the field the focus.
   */
  refuse(message: string, field?: string, said?: boolean): void;
  /**
   * A refusal of the model, which the editor said already. Its field is the one the model's path names (`field`, by
   * `paths`); where the model names none, or none of this form's, the one its words name; else none, and the reason
   * describes the form's button.
   */
  refused(message: string, words: FieldWords, field?: string, paths?: FieldPaths): void;
  /** Takes the refusal away: the form was accepted. */
  accept(): void;
  /** What the field `field` is told. */
  on(field: string): Refused;
  /** What the form's button is told: described by the reason of a refusal that names no field. */
  button: { 'aria-describedby'?: string };
  /** The reason, to stand in the form above its button. */
  line: ReactElement | null;
}

export function useRefusal(say: (text: string) => void): RefusalHandle {
  const [refusal, setRefusal] = useState<Refusal | null>(null);
  const errorId = useId();
  const formRef = useRef<HTMLFormElement | null>(null);
  // The focus goes to a refused field once it is drawn marked and described, so that it says itself whole.
  useEffect(() => {
    if (refusal?.field === undefined) return;
    formRef.current?.querySelector<HTMLElement>(`[data-field="${refusal.field}"]`)?.focus();
  }, [refusal]);
  const refuse = (message: string, field?: string, said = false): void => {
    setRefusal(field === undefined ? { message } : { message, field });
    if (!said) say(message);
  };
  return {
    formRef,
    refusal,
    refuse,
    refused: (message, words, path, paths = {}) => refuse(message, fieldOfPath(path, paths) ?? words.find(([, pattern]) => pattern.test(message))?.[0], true),
    accept: () => setRefusal(null),
    on: (field) => ({ field, invalid: refusal?.field === field, errorId }),
    button: refusal !== null && refusal.field === undefined ? { 'aria-describedby': errorId } : {},
    line:
      refusal === null ? null : (
        <p id={errorId} className="se-error">
          {refusal.message}
        </p>
      ),
  };
}
