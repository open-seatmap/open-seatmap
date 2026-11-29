// The colours and the font a picker draws with. A host hands over the ones it
// wants otherwise, and the rest stay as they are here.

export interface PickerTheme {
  /** A CSS font family. */
  font: string;
  background: string;
  text: string;
  /** A seat that can be chosen, where its category gives it no colour. */
  seatFree: string;
  seatTaken: string;
  /** A seat of the buyer's hold. */
  seatYours: string;
  /** A seat the buyer chose, before the service has answered. */
  seatPending: string;
  sectionStroke: string;
  focusRing: string;
  /**
   * A colour for a category, by the seller's category id. A category that has
   * none here is drawn in the colour the chart gives the category of that id.
   */
  categoryColors?: Record<string, string>;
  /**
   * Whether the drawn map leaves the colours of categories out: places and
   * standing areas are filled with `background`, a free seat with `seatFree`,
   * and every state is told by its shape alone. For a theme of system colours,
   * as under forced colours, where a category's colour would sit under text
   * of a colour nobody can know. Off unless it is `true`.
   */
  noCategoryColors?: boolean;
}

/** The theme of a picker whose host gives none. Light, and legible without the colours of the categories. */
export const defaultTheme: PickerTheme = Object.freeze({
  font: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
  background: '#FFFFFF',
  text: '#1F2328',
  seatFree: '#57606A',
  // At least 3:1 against the background, as a border that tells a state must be: 3.45:1 on white.
  seatTaken: '#818B98',
  seatYours: '#1A7F37',
  seatPending: '#9A6700',
  sectionStroke: '#8C959F',
  focusRing: '#0969DA',
});
