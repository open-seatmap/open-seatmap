// When the picker reads the documents again. The interval is the map's
// `pollSeconds`, held to a range; availability is read at every interval, the
// map at every third, and a section's taken seats only when availability
// says the section changed.

/**
 * The range of the polling interval, in seconds, as data a host's checks can
 * read. A map's `pollSeconds` from `min` to `max` is used as it is. Any other
 * value, a missing one, one that is not a number, one below `min` or above
 * `max`, is `fallback`.
 */
export const POLL_SECONDS: { readonly min: 1; readonly max: 30; readonly fallback: 2 } = Object.freeze({ min: 1, max: 30, fallback: 2 });

/** The map is read at every third poll: at the default interval every six seconds. */
export const MAP_EVERY = 3;

/** The polling interval for a map's `pollSeconds`, in seconds. */
export function pollSecondsOf(value: unknown): number {
  return typeof value === 'number' && value >= POLL_SECONDS.min && value <= POLL_SECONDS.max ? value : POLL_SECONDS.fallback;
}

/** What availability says of one section: its `v` when it has one, and its free counts. */
export interface SectionSeen {
  v?: string;
  free: Readonly<Record<string, number>>;
}

/** Whether two sets of free counts are the same: the same categories with the same numbers. */
export function sameFree(a: Readonly<Record<string, number>>, b: Readonly<Record<string, number>>): boolean {
  const keys = Object.keys(a);
  if (keys.length !== Object.keys(b).length) return false;
  return keys.every((key) => Object.prototype.hasOwnProperty.call(b, key) && a[key] === b[key]);
}

/**
 * Whether a section changed between what availability said of it when its
 * taken seats were last asked for (`seen`) and what it says now. With a `v`
 * on both sides, the section changed when the two differ: `v` is compared for
 * equality and nothing else. Without one, it changed when its free counts
 * did. A section that availability does not list has not changed.
 */
export function sectionChanged(seen: SectionSeen | undefined, now: SectionSeen | undefined): boolean {
  if (now === undefined) return false;
  if (seen === undefined) return true;
  if (seen.v !== undefined && now.v !== undefined) return seen.v !== now.v;
  return !sameFree(seen.free, now.free);
}
