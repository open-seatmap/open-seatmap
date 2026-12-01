// The page's timers: the one place the editor's screen waits. The draft is
// written a while after the last change, and the address of a file saved is
// given back a while after the browser took it. Each is looked up at its
// call, so that a test's fake timers move them.

export interface Timers {
  set(callback: () => void, ms: number): unknown;
  clear(handle: unknown): void;
}

export const pageTimers: Timers = {
  set: (callback, ms) => setTimeout(callback, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
};
