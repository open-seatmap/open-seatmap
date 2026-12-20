'use client';

// `open-seatmap/react`: the picker as a React component. The directive above
// is the first statement of the built file too, so that a framework that
// renders on the server takes the component for one of the browser's. The
// built file takes React from the host and the picker from
// `open-seatmap/picker`: a page that uses both entries has one picker.

export { SeatPicker } from './SeatPicker';
export type { SeatPickerHandle, SeatPickerProps } from './SeatPicker';
export { useSeatPickerState } from './useSeatPickerState';
