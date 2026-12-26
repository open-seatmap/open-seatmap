// The picker: the adapter interface through which it talks to a seating
// service, the table of codes, the store a seat picker is drawn from, the
// list mode, which draws a store for a keyboard and a screen reader, the map
// mode, which draws it on a canvas a buyer drags, pinches and taps, and
// `createPicker`, which puts a store and its views in a container of the
// page, with the switch between them; and `cartOffers`, the rules of the
// cart for a host that draws its own.
// `docs/adapter.md` is for whoever writes an adapter; `docs/picker.md` says
// what the store does, and how a picker is put on a page.

export { createPicker } from './create';
export type { Picker } from './create';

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
export { wheelchairSpacesFor } from './accessible';
export { PICKER_CODES, SERVICE_CODES, actionFor } from './codes';
export type { CodeAction } from './codes';
export { startHoldCountdown } from './countdown';
export type { HoldCountdown } from './countdown';
export { CURRENT_HOLD_DEADLINE_MS, HAND_OVER_MAX_AGE_SECONDS, HOLD_POLL_SECONDS, HOLD_POLL_SECONDS_MIN, MAX_WAIT_SECONDS, RATE_WAITS, READ_DEADLINE_MS, RESEND_DELAYS_MS, SettleError, WRITE_DEADLINE_MS, createPickerStore } from './store';
export type { AccessibleRequest, CategoryText, PickerMessage, PickerOptions, PickerState, PickerStore, PickerView } from './store';
export { MAP_EVERY, POLL_SECONDS, pollSecondsOf } from './polling';
export { strandedSeats } from './stranded';
export { STRING_KEYS, defaultStrings, formatString, missingStringKeys } from './strings';
export type { PickerStrings, StringKey } from './strings';
export { defaultTheme } from './theme';
export type { PickerTheme } from './theme';
export { mountListView } from './list/list-view';
export { cartOffers } from './list/cart';
export type { CartOffers } from './list/cart';
export { mountMapView } from './canvas/map-view';
export { drawMark, markSvg } from './canvas/marks';
export type { MarkColours, MarkSpec, MarkState } from './canvas/marks';
export { seatStates } from './canvas/seat-states';
export type { SeatDrawState } from './canvas/seat-states';
export type { VenueColours } from './api';
export type { Caption, CameraPreset, Venue3dModule, VenueFailureCode, VenueInsets, VenueStatus, VenueView, VenueViewOptions, VenueWords } from './api';
export { probeVenueTier } from './venue/probe';
export type { VenueTier } from './venue/probe';
export { createGestures } from './canvas/gestures';
export type { GestureHandlers, GestureOptions } from './canvas/gestures';
export { DOTS_FROM_PX } from './canvas/lod';
export type { DrawContext } from './canvas/renderer';
export { applyTheme } from './list/apply-theme';
export { newIdempotencyKey } from './ids';
