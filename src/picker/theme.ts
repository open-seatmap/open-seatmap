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
  /** Text that says less than `text`: a caption, a count, a seat's number. */
  textMuted: string;
  /** The fill of a seat that is taken. */
  seatTakenFill: string;
  /** The fill of the stage. */
  stageFill: string;
  /** The words on the stage. */
  stageText: string;
  /** A seat's radius on the map, as a share of the pitch between seats: between 0.2 and 0.45, and else the nearer of them; the default where it is no finite number. */
  seatRadius: number;
  /** How strongly a section's plate takes its category's colour, over the map's background: between 0 and 0.3, and else the nearer of them; the default where it is no finite number, and 0 under forced colours. */
  plateAlpha: number;
  /**
   * A colour for a category, by the seller's category id. A category that has
   * none here is drawn in the colour the chart gives the category of that id.
   */
  categoryColors?: Record<string, string>;
  /** A colour for the chairs of a category in the venue's 3D view, by the seller's category id. */
  venueColors?: Record<string, string>;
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
  textMuted: '#57606A',
  seatTakenFill: '#D0D7DE',
  stageFill: '#D0D7DE',
  stageText: '#424A53',
  seatRadius: 0.38,
  plateAlpha: 0.08,
});
