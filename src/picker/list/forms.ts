// What the buyer asks for in a form: the best seats of a category, with as
// many wheelchair spaces among them as they say; a number of places in a
// standing area; and the answer to the question the store asks before a
// wheelchair space is held. Each control is a native one, in the tab order,
// and each asks the store and nothing else: what may be asked is the
// store's to say, and it says why in the status region when it may not.

import type { Area } from '../../format/index';
import type { PickerState } from '../api';
import { button, freeLines, label, make, setAttribute, setText, show, spaced, type ListContext } from './dom';

/** A number input with a label of its own: `<label for>` beside it, so that the label holds its text and nothing else. */
function numberField(ctx: ListContext, text: string, attributes: Record<string, string>): { field: HTMLElement; input: HTMLInputElement; labelId: string } {
  const inputId = ctx.id();
  const labelId = ctx.id();
  const field = make(ctx.doc, 'div', 'sp-field');
  const input = make(ctx.doc, 'input', 'sp-number', { type: 'number', id: inputId, step: '1', inputmode: 'numeric', ...attributes });
  field.append(label(ctx.doc, 'label', 'sp-field-label', text, { for: inputId, id: labelId }), input);
  return { field, input, labelId };
}

/** A whole number from an input whose value the browser holds to its `min`, `max` and `step`; `undefined` where it says the value is not one. */
function wholeOf(input: HTMLInputElement): number | undefined {
  if (!input.checkValidity()) {
    input.reportValidity();
    return undefined;
  }
  const value = Number(input.value);
  return Number.isInteger(value) ? value : undefined;
}

export interface AreaForm {
  element: HTMLElement;
  update: (state: PickerState) => void;
}

/**
 * A standing area, a card as a section is: its name, a line for each category with what is free of it, as a section's
 * heading shows it (`freeLines`), how many places the buyer wants in all, and a button that asks for them.
 */
export function createAreaForm(ctx: ListContext, area: Area, heading: 'h2' | 'h3'): AreaForm {
  const { doc } = ctx;
  const nameId = ctx.id();
  const element = make(doc, 'div', 'sp-place sp-area', { 'data-area': area.id });
  const free = make(doc, 'p', 'sp-free');
  const form = make(doc, 'form', 'sp-area-form');
  const { field, input, labelId } = numberField(ctx, ctx.text('area.quantity'), { min: '0', value: '0' });
  // Named by the area and by what is asked, so that two areas are two fields to a screen reader.
  input.setAttribute('aria-labelledby', `${nameId} ${labelId}`);
  const submit = make(doc, 'button', 'sp-submit', { type: 'submit' });
  submit.append(label(doc, 'span', 'sp-button-text', ctx.text('area.submit')));
  form.append(field, submit);
  element.append(label(doc, heading, 'sp-place-heading sp-area-name', area.name, { id: nameId }), free, form);
  /** The places held, as the input was last set to them. */
  let shown = 0;
  let freeFrom: unknown[] = [];

  form.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      const quantity = wholeOf(input);
      if (quantity === undefined) return;
      ctx.act(() => ctx.store.requestPlaces(area.id, quantity));
    },
    { signal: ctx.signal },
  );

  function update(state: PickerState): void {
    const from = [state.free[area.id], state.categories, state.map];
    if (!from.every((value, index) => value === freeFrom[index])) {
      freeFrom = from;
      free.replaceChildren(...spaced(freeLines(ctx, state, state.free[area.id]).lines));
    }
    setAttribute(input, 'max', String(Math.max(0, state.maxSeats)));
    // Nothing can be asked for while seats cannot be chosen: the button says so, and a press on it says why.
    setAttribute(submit, 'aria-disabled', state.selectable ? null : 'true');
    // The places held, where the buyer is not typing a number of their own.
    const held = state.hold?.places?.find((entry) => entry.areaId === area.id)?.quantity ?? 0;
    if (held !== shown && doc.activeElement !== input) {
      input.value = String(held);
      shown = held;
    }
  }

  return { element, update };
}

export interface BestForm {
  element: HTMLFormElement;
  update: (state: PickerState) => void;
  /** Chooses a category, where the form offers it, and leaves the one chosen as it is otherwise. */
  choose: (category?: string) => void;
  /** The form's first control, which takes the focus where the form is opened. */
  first: HTMLElement;
}

/** The best seats of one of the seller's categories: a category, how many, how many of them wheelchair spaces. */
export function createBestForm(ctx: ListContext): BestForm {
  const { doc } = ctx;
  const headingId = ctx.id();
  const element = make(doc, 'form', 'sp-best', { 'aria-labelledby': headingId });
  const selectId = ctx.id();
  const categoryField = make(doc, 'div', 'sp-field');
  const select = make(doc, 'select', 'sp-select', { id: selectId });
  categoryField.append(label(doc, 'label', 'sp-field-label', ctx.text('best.category'), { for: selectId }), select);
  const quantity = numberField(ctx, ctx.text('best.quantity'), { min: '1', value: '1', required: '' });
  // 0 asks for none. Never more than the seats asked for: the browser holds the number to it.
  const spaces = numberField(ctx, ctx.text('best.wheelchair'), { min: '0', max: '1', value: '0' });
  const submit = make(doc, 'button', 'sp-submit', { type: 'submit' });
  submit.append(label(doc, 'span', 'sp-button-text', ctx.text('best.submit')));
  element.append(label(doc, 'h2', 'sp-heading', ctx.text('best.heading'), { id: headingId }), categoryField, quantity.field, spaces.field, submit);
  let optionsFrom: unknown[] = [];

  const limitSpaces = (): void => {
    const asked = Number(quantity.input.value);
    setAttribute(spaces.input, 'max', String(Number.isInteger(asked) && asked > 0 ? asked : 1));
  };
  quantity.input.addEventListener('input', limitSpaces, { signal: ctx.signal });

  element.addEventListener(
    'submit',
    (event) => {
      event.preventDefault();
      limitSpaces();
      const count = wholeOf(quantity.input);
      if (count === undefined) return;
      const wheelchair = wholeOf(spaces.input);
      if (wheelchair === undefined) return;
      const category = select.value;
      ctx.act(() => ctx.store.requestBestAvailable(category, count, wheelchair > 0 ? { wheelchair } : undefined));
    },
    { signal: ctx.signal },
  );

  function update(state: PickerState): void {
    show(element, state.status === 'ready' && state.map !== null);
    setAttribute(quantity.input, 'max', String(Math.max(1, state.maxSeats)));
    setAttribute(submit, 'aria-disabled', state.selectable ? null : 'true');
    const from = [state.map, state.categories];
    if (from.every((value, index) => value === optionsFrom[index])) return;
    optionsFrom = from;
    const chosen = select.value;
    // A category the host and the chart give no name is not offered: its id is no name for a buyer.
    const options = Object.keys(state.map?.categories ?? {}).flatMap((id) => {
      const known = state.categories[id];
      if (known?.name === undefined) return [];
      const option = label(doc, 'option', 'sp-option', ctx.join(known.price === undefined ? [known.name] : [known.name, known.price]));
      option.value = id;
      return [option];
    });
    select.replaceChildren(...options);
    if (options.some((option) => option.value === chosen)) select.value = chosen;
  }

  function choose(category?: string): void {
    if (category !== undefined && [...select.options].some((option) => option.value === category)) select.value = category;
  }

  return { element, update, choose, first: select };
}

export interface Question {
  element: HTMLElement;
  /** Draws the question from the store's state; the answer is whether it opened in this draw. */
  update: (state: PickerState, seatButton: (seatId: string) => HTMLButtonElement | undefined) => boolean;
}

/**
 * The question the store asks before a wheelchair space is held: what the
 * space is for, and the two answers. It takes the focus when it opens, so
 * that it is read and answered where the buyer is, and gives the focus back
 * to the seat it was about when it closes. The view it is in scrolls it to
 * the top of the foot as it opens, from what `update` answers, and the page
 * only where the foot is out of sight. The Escape key in it, while it is
 * open, is its no, and is taken (`preventDefault`), so that a host's own use
 * of the key (a step back that gives up the hold) does nothing more.
 */
export function createQuestion(ctx: ListContext): Question {
  const { doc } = ctx;
  const noticeId = ctx.id();
  const element = make(doc, 'div', 'sp-question', { role: 'group', 'aria-labelledby': noticeId, tabindex: '-1' });
  const notice = label(doc, 'p', 'sp-question-text', ctx.text('wheelchair.notice'), { id: noticeId });
  const answers = make(doc, 'div', 'sp-answers');
  const no = (): void => ctx.act(() => ctx.store.declineConfirmation());
  answers.append(
    button(ctx, 'sp-answer sp-answer--yes', ctx.text('wheelchair.confirm'), () => ctx.act(() => ctx.store.acceptConfirmation())),
    button(ctx, 'sp-answer', ctx.text('wheelchair.cancel'), no),
  );
  element.append(notice, answers);
  element.hidden = true;
  /** The seat the open question is about. */
  let about: string | undefined;
  // Only while it is open: closed, a no would withdraw the host's own question that its yes opened.
  element.addEventListener(
    'keydown',
    (event) => {
      if (event.key !== 'Escape' || about === undefined) return;
      event.preventDefault();
      no();
    },
    { signal: ctx.signal },
  );

  function update(state: PickerState, seatButton: (seatId: string) => HTMLButtonElement | undefined): boolean {
    const asked = state.confirmation?.seatId;
    if (asked === about) return false;
    const focused = element.contains(doc.activeElement);
    const before = about;
    about = asked;
    show(element, asked !== undefined);
    setText(notice, ctx.text('wheelchair.notice'));
    // The view scrolls it into sight itself (`update` answers that it opened): a browser's own scroll to the focus
    // would move the page to show the whole of a question taller than the foot, and the places with it.
    if (asked !== undefined) element.focus({ preventScroll: true });
    else if (before !== undefined && (focused || doc.activeElement === doc.body)) seatButton(before)?.focus();
    return asked !== undefined;
  }

  return { element, update };
}
