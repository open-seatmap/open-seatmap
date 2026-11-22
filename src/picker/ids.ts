// The idempotency key: one for every write the picker makes, and the same one
// when it sends that write again. An adapter passes it on unchanged.

let counter = 0;

const hex = (byte: number): string => (byte < 16 ? '0' : '') + byte.toString(16);

/** Sixteen random bytes from the platform, or `undefined` where it has no source of them. */
function randomBytes(): Uint8Array | undefined {
  try {
    const source: unknown = globalThis.crypto;
    if (typeof source !== 'object' || source === null) return undefined;
    const fill: unknown = (source as { getRandomValues?: unknown }).getRandomValues;
    if (typeof fill !== 'function') return undefined;
    const bytes = new Uint8Array(16);
    (fill as (array: Uint8Array) => unknown).call(source, bytes);
    return bytes;
  } catch {
    return undefined;
  }
}

/**
 * A new idempotency key: lower-case letters, digits and hyphens, at most 64
 * characters, and so safe as the value of a header.
 *
 * Where the platform has `crypto.getRandomValues`, which every browser this
 * package supports has, the key is 122 random bits in the form of a version 4
 * UUID. Where it has none, the key begins with `weak-` and is made from the
 * time, a count and `Math.random`: it tells two writes of one page apart, and
 * is no more than that. It is not unguessable, and two devices could make the
 * same one. A service that acts on the key should not trust such a key across
 * buyers.
 */
export function newIdempotencyKey(): string {
  const bytes = randomBytes();
  if (bytes !== undefined) {
    // The version and the variant of a random UUID.
    bytes[6] = ((bytes[6] ?? 0) & 0x0f) | 0x40;
    bytes[8] = ((bytes[8] ?? 0) & 0x3f) | 0x80;
    const digits = Array.from(bytes, hex).join('');
    return `${digits.slice(0, 8)}-${digits.slice(8, 12)}-${digits.slice(12, 16)}-${digits.slice(16, 20)}-${digits.slice(20)}`;
  }
  counter += 1;
  const random = (): string => Math.floor(Math.random() * 0x100000000).toString(36);
  return `weak-${Date.now().toString(36)}-${counter.toString(36)}-${random()}-${random()}`;
}
