// The picker: the adapter interface through which it talks to a seating
// service, the table of codes, and the store a seat picker is drawn from.
// `docs/adapter.md` is for whoever writes an adapter; `docs/picker.md` says
// what the store does.

export type {
  AdapterResult,
  AvailabilityDocument,
  CallOptions,
  ChangeHoldRequest,
  CreateHoldRequest,
  HeldPlaces,
  HeldSeat,
  Hold,
  MapDocument,
  MapState,
  SeatingAdapter,
  SectionTakenDocument,
} from './adapter';
export { PICKER_CODES, SERVICE_CODES, actionFor } from './codes';
export type { CodeAction } from './codes';
export { MAX_WAIT_SECONDS, RATE_WAITS, READ_DEADLINE_MS, RESEND_DELAYS_MS, WRITE_DEADLINE_MS, createPickerStore } from './store';
export type { CategoryText, PickerMessage, PickerOptions, PickerState, PickerStore } from './store';
export { MAP_EVERY, POLL_SECONDS, pollSecondsOf } from './polling';
export { remainingAt } from './countdown';
export type { ClockBase } from './countdown';
export { strandedSeats } from './stranded';
export { STRING_KEYS, defaultStrings, formatString, missingStringKeys } from './strings';
export type { PickerStrings, StringKey } from './strings';
export { defaultTheme } from './theme';
export type { PickerTheme } from './theme';
export { newIdempotencyKey } from './ids';
