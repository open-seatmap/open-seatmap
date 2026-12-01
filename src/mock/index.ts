// The mock: an in-memory seating service behind the adapter interface, so
// that a picker can be tested, and shown, against the rules of holding seats
// without a server. `service.ts` says what it does; `best-available.ts` is its
// demonstration of choosing seats.

export { createMockService } from './service';
export type { MockOptions, MockService } from './service';
export { bestAvailable } from './best-available';
