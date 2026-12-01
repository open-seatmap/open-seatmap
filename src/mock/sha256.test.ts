import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { sha256 } from './sha256';

const utf8 = (text: string): Uint8Array => new TextEncoder().encode(text);
const reference = (bytes: Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

describe('sha256', () => {
  it('gives the standard vectors', () => {
    expect(sha256(utf8(''))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(sha256(utf8('abc'))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    // 448 bits: the padding needs a block of its own.
    expect(sha256(utf8('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq'))).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1');
    // 896 bits.
    const b896 = 'abcdefghbcdefghicdefghijdefghijkefghijklfghijklmghijklmnhijklmnoijklmnopjklmnopqklmnopqrlmnopqrsmnopqrstnopqrstu';
    expect(sha256(utf8(b896))).toBe('cf5b16a778af8380036ce59e7b0492370b249b11e8f07a51afac45037afee9d1');
  });

  it('gives the vector of a million times "a"', () => {
    expect(sha256(utf8('a'.repeat(1_000_000)))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0');
  });

  it('agrees with a reference for every length across three blocks, and for bytes of every value', () => {
    const bytes = Uint8Array.from({ length: 200 }, (_, i) => (i * 37 + 11) % 256);
    for (let length = 0; length <= bytes.length; length += 1) {
      const part = bytes.subarray(0, length);
      expect(sha256(part), String(length)).toBe(reference(part));
    }
    const every = Uint8Array.from({ length: 256 }, (_, i) => i);
    expect(sha256(every)).toBe(reference(every));
  });

  it('agrees with a reference on a text of several megabytes, and leaves its bytes as they were', () => {
    const text = JSON.stringify(Array.from({ length: 120_000 }, (_, i) => ({ id: `S-${i}`, label: `Seat ${i} – é`, rank: i % 97 })));
    const bytes = utf8(text);
    const copy = bytes.slice();
    expect(bytes.length).toBeGreaterThan(4_000_000);
    expect(sha256(bytes)).toBe(reference(bytes));
    expect(Buffer.from(bytes).equals(Buffer.from(copy))).toBe(true);
  });
});
