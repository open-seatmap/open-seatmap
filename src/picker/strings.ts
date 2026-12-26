// Every text a picker shows, by key, with English defaults. A host hands over
// the texts of its own language under the same keys; a key it leaves out
// falls back to the default here. `docs/picker.md` says what the keys of the
// codes and of the map's states are shown for.

/** The keys of every text a picker shows. */
export const STRING_KEYS = [
  // One for each code of the table of codes (`codes.ts`), and one for every code the table does not have.
  'code.SEAT_NOT_AVAILABLE',
  'code.NOT_ON_SALE',
  'code.HOLD_IN_PAYMENT',
  'code.HOLD_LIMIT_REACHED',
  'code.COMPANION_NEEDS_WHEELCHAIR',
  'code.HOLD_LOCKED',
  'code.HOLD_ENDED',
  'code.HOLD_CHANGED',
  'code.HOLD_RATE_LIMITED',
  'code.SESSION_INVALID',
  'code.HOLD_NOT_FOUND',
  'code.HOLD_NOT_YOURS',
  'code.SEATING_BUSY',
  'code.BAD_REQUEST',
  'code.NOT_FOUND',
  'code.ORIGIN_REFUSED',
  'code.INTERNAL_ERROR',
  'code.NETWORK',
  'code.unknown',
  // The views.
  'view.list',
  'view.map',
  'view.venue3d',
  // Levels, sections, rows and seats.
  'level.name',
  'level.switch',
  'section.name',
  'section.free',
  'section.category',
  'section.summary',
  'row.name',
  'seat.name',
  'seat.free',
  'seat.taken',
  'seat.yours',
  'seat.pending',
  'seat.releasing',
  'seat.wheelchair',
  'seat.companion',
  'seat.restrictedView',
  // What the buyer holds.
  'cart.heading',
  'cart.empty',
  'cart.remove',
  'cart.release',
  'cart.places',
  'cart.count',
  'cart.notFound',
  'countdown.label',
  'countdown.announce',
  'countdown.ended',
  'countdown.time',
  'hold.booked',
  'hold.joined',
  'hold.startAgain',
  // Asking for the best seats, and for places in a standing area.
  'best.heading',
  'best.category',
  'best.quantity',
  'best.submit',
  'best.wheelchair',
  'area.quantity',
  'area.submit',
  // Hints and limits.
  'hint.stranded',
  'limit.max',
  'limit.category',
  // Accessible seats: what is said before a wheelchair space is asked for, the two answers, and the three texts of a
  // companion seat.
  'wheelchair.notice',
  'wheelchair.confirm',
  'wheelchair.cancel',
  'companion.needsWheelchair',
  'companion.noWheelchairFree',
  'companion.removedWith',
  // Another hold of the same buyer, which is in payment.
  'other.heading',
  'other.release',
  // The controls of the map, and the word on a stage the chart does not name.
  'map.zoomIn',
  'map.zoomOut',
  'map.fit',
  'map.line',
  'map.stage',
  // The 3D view of the venue: its caption, its toggle, what a drag does, why it is gone, its name, and the note for a
  // keyboard and a screen reader.
  'venue3d.fromSeat',
  'venue3d.wholeVenue',
  'venue3d.dragHint',
  'venue3d.unavailable',
  'venue3d.description',
  'venue3d.keyboardNote',
  // What the picker as a whole is doing, and the states of a map in which seats cannot be chosen.
  'status.loading',
  'status.unavailable',
  'status.viewOnly',
  'status.retry',
  'status.messages',
  'state.paused_admissions',
  'state.paused_holds',
  'state.paused_payments',
  'state.closed',
  // What joins the parts of one name: of a seat, of an item of the cart, of a category with its price.
  'text.separator',
] as const;

export type StringKey = (typeof STRING_KEYS)[number];

/**
 * The texts of a picker. A value is a text, in which `{name}` stands for the
 * value of that name, or a function that is handed the values and answers the
 * text: for a language whose words change with a number.
 */
export type PickerStrings = Record<StringKey, string | ((vars: Record<string, string | number>) => string)>;

/**
 * The English texts. The values a text is given: `{max}` in the two limits;
 * `{seconds}` in `code.HOLD_RATE_LIMITED`; `{name}` in the names of a level,
 * a section, a row and a seat; in `section.category`, a category's `{name}`
 * and `{price}`, as the host's `categoryText` gives them; in
 * `section.summary`, `{category}`, a category's words, and `{free}`, the
 * words of what is free; `{count}` in `section.free`, in `cart.places`
 * how many places of a standing area are held, in `cart.count` how many
 * tickets the hold has (its seats and its places to stand, each one), and in
 * `companion.removedWith` how many companion seats went with the wheelchair
 * space; `{time}` in the text of the countdown that is announced, the time
 * left in the form of `countdown.time`, beside `{seconds}`, the same time in
 * seconds, for a host whose text is a function; in `countdown.time`,
 * `{minutes}` and `{seconds}`, the seconds always of two digits (`4:05`). A
 * section's name is the chart's own by default, which names it already:
 * `{name}`.
 */
export const defaultStrings: PickerStrings = Object.freeze({
  'code.SEAT_NOT_AVAILABLE': 'Not all of that is free any more. Please choose again.',
  'code.NOT_ON_SALE': 'Seats cannot be chosen right now.',
  'code.HOLD_IN_PAYMENT': 'You have seats that are being paid for. Finish that payment, or give those seats up to choose again.',
  'code.HOLD_LIMIT_REACHED': 'The most seats you can hold: {max}.',
  'code.COMPANION_NEEDS_WHEELCHAIR': 'A companion seat can only be chosen together with a wheelchair space in the same row or at the same table.',
  'code.HOLD_LOCKED': 'Your seats are being paid for and cannot be changed now.',
  'code.HOLD_ENDED': 'The seats you had are no longer held. Please choose again.',
  'code.HOLD_CHANGED': 'Your seats were changed somewhere else. Please check them and try again.',
  'code.HOLD_RATE_LIMITED': 'That was too fast. Your change is sent in a moment.',
  'code.SESSION_INVALID': 'Your session has ended. Please start again.',
  'code.HOLD_NOT_FOUND': 'Your seats are no longer held. Please choose again.',
  'code.HOLD_NOT_YOURS': 'Those seats are not held for you. Please choose again.',
  'code.SEATING_BUSY': 'It is very busy right now. Please try again in a moment.',
  'code.BAD_REQUEST': 'That did not work. Please load the page again.',
  'code.NOT_FOUND': 'This seat map is not available.',
  'code.ORIGIN_REFUSED': 'This seat map cannot be shown here.',
  'code.INTERNAL_ERROR': 'Something went wrong. Please try again.',
  'code.NETWORK': 'No answer came. Please check your connection and try again.',
  'code.unknown': 'That did not work. Please try again.',
  'view.list': 'List',
  'view.map': 'Map',
  'view.venue3d': '3D',
  'level.name': 'Level: {name}',
  'level.switch': 'Choose a level',
  'section.name': '{name}',
  'section.free': '{count} free',
  'section.category': '{name} · {price}',
  'section.summary': '{category} · {free}',
  'row.name': 'Row {name}',
  'seat.name': 'Seat {name}',
  'seat.free': 'Free',
  'seat.taken': 'Taken',
  'seat.yours': 'Yours',
  'seat.pending': 'Being held for you',
  'seat.releasing': 'Being given up',
  'seat.wheelchair': 'Wheelchair space',
  'seat.companion': 'Companion seat',
  'seat.restrictedView': 'Restricted view',
  'cart.heading': 'Your seats',
  'cart.empty': 'You have not chosen a seat yet.',
  'cart.remove': 'Remove',
  'cart.release': 'Give up all seats',
  'cart.places': 'Places: {count}',
  'cart.count': 'Tickets held: {count}',
  'cart.notFound': 'This seat is not on the seat map, so it cannot be removed on its own. You can give up all seats.',
  'countdown.label': 'Time left',
  'countdown.announce': 'Your seats are held for {time} more.',
  'countdown.ended': 'Your time ran out, and your seats are no longer held.',
  'countdown.time': '{minutes}:{seconds}',
  'hold.booked': 'These seats are bought.',
  'hold.joined': 'Your seats were changed in another window, and what you chose here was added to them. Please check them.',
  'hold.startAgain': 'Start again',
  'best.heading': 'Best available seats',
  'best.category': 'Category',
  'best.quantity': 'How many seats',
  'best.submit': 'Find seats',
  'best.wheelchair': 'How many of them are wheelchair spaces',
  'area.quantity': 'How many places',
  'area.submit': 'Hold places',
  'hint.stranded': 'This leaves a single seat on its own.',
  'limit.max': 'The most seats you can choose: {max}.',
  'limit.category': 'All the seats of one order are of one category.',
  'wheelchair.notice': 'This is a space for a wheelchair user. Please choose it only if someone in your group needs it.',
  'wheelchair.confirm': 'Yes, we need this space',
  'wheelchair.cancel': 'No, choose another seat',
  'companion.needsWheelchair': 'A companion seat can only be chosen together with a wheelchair space in the same row or at the same table. Please choose the wheelchair space first.',
  'companion.noWheelchairFree': 'A companion seat can only be chosen together with a wheelchair space in the same row or at the same table, and none is free there.',
  'companion.removedWith': 'Companion seats removed together with that wheelchair space: {count}.',
  'other.heading': 'You have seats in payment',
  'other.release': 'Give those seats up',
  'map.zoomIn': 'Zoom in',
  'map.zoomOut': 'Zoom out',
  'map.fit': 'Show the whole map',
  'map.line': 'Map details',
  'map.stage': 'Stage',
  'venue3d.fromSeat': 'View from your seat',
  'venue3d.wholeVenue': 'Whole venue',
  'venue3d.dragHint': 'Drag to look around',
  'venue3d.unavailable': '3D view is not available here. The seat map still works.',
  'venue3d.description': 'A 3D picture of the venue. The seat map and the list show the same seats.',
  'venue3d.keyboardNote': 'This 3D map works with a pointer or touch. To choose seats with a keyboard or a screen reader, use the List view.',
  'status.loading': 'Loading the seat map',
  'status.unavailable': 'This seat map is not available.',
  'status.viewOnly': 'Seats cannot be chosen right now. You can look at the map.',
  'status.retry': 'Try again',
  'status.messages': 'Messages',
  'state.paused_admissions': 'The sale is paused. You can look at the map, and choose seats when it goes on.',
  'state.paused_holds': 'Choosing seats is paused. You can look at the map, and choose seats when it goes on.',
  'state.paused_payments': 'Payments are paused, so seats cannot be chosen right now. You can look at the map.',
  'state.closed': 'The sale is closed. You can look at the map.',
  'text.separator': ', ',
});

const usable = (value: unknown): boolean => (typeof value === 'string' && value !== '') || typeof value === 'function';

/**
 * The keys a set of texts does not have: those that are absent, and those
 * whose value is neither a text that is not empty nor a function. A picker
 * shows the default for each of them. For a host's checks: a translation is
 * whole when this answers an empty list.
 */
export function missingStringKeys(strings: Partial<PickerStrings>): StringKey[] {
  const given: Record<string, unknown> = typeof strings === 'object' && strings !== null ? strings : {};
  return STRING_KEYS.filter((key) => !Object.prototype.hasOwnProperty.call(given, key) || !usable(given[key]));
}

/** A text with each `{name}` replaced by the value of that name. A name that has no value stays as it is written. */
function filled(text: string, vars: Record<string, string | number>): string {
  return text.replace(/\{([A-Za-z0-9_]+)\}/g, (whole, name: string) => (Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole));
}

/**
 * The text of a key: the host's when it has one, else the default, with the
 * values filled in. A host's function that throws, or answers no text, gives
 * the default. A value is put in as text and is never read as a pattern.
 */
export function formatString(strings: Partial<PickerStrings> | undefined, key: StringKey, vars: Record<string, string | number> = {}): string {
  const given: unknown = typeof strings === 'object' && strings !== null && Object.prototype.hasOwnProperty.call(strings, key) ? strings[key] : undefined;
  if (typeof given === 'function') {
    try {
      const text: unknown = (given as (values: Record<string, string | number>) => unknown)(vars);
      if (typeof text === 'string' && text !== '') return text;
    } catch {
      // The default below.
    }
  } else if (typeof given === 'string' && given !== '') {
    return filled(given, vars);
  }
  const fallback = defaultStrings[key];
  return typeof fallback === 'function' ? fallback(vars) : filled(fallback, vars);
}
