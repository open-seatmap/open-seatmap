// The budget of the built sizes, on the package as `npm run build` wrote it
// in `dist/`: build first. The picker's entry, and the bundle of a host that
// uses the list and the store alone, each gzipped.

import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SIZE_BUDGET, gzipSize, measureSizes, sizeVerdict } from './sizes.mjs';

describe('the size budget', () => {
  it('is 64 KiB for dist/picker.js and 40 KiB for a list-only host, gzipped', () => {
    expect(SIZE_BUDGET).toEqual({ pickerGzip: 64 * 1024, listOnlyGzip: 40 * 1024 });
  });

  it("a gzipped size is that of Node's gzip at its default level", () => {
    // Text that the levels compress to different sizes, so that the level is seen.
    const bytes = Buffer.from(Array.from({ length: 3000 }, (_, index) => `seat-${(index * 37) % 1000} row ${index % 17}`).join(' '));
    expect(gzipSync(bytes, { level: 9 }).length).not.toBe(gzipSync(bytes, { level: 6 }).length);
    expect(gzipSync(bytes, { level: 1 }).length).not.toBe(gzipSync(bytes, { level: 6 }).length);
    expect(gzipSize(bytes)).toBe(gzipSync(bytes, { level: 6 }).length);
    expect(gzipSize(bytes)).toBe(gzipSync(bytes).length);
  });

  it('a picker of 64 KiB passes and one byte more fails', () => {
    const within = { picker: { gzip: 65_536 }, listOnly: { gzip: 40_960 } };
    expect(sizeVerdict(within)).toEqual({ pass: true, failures: [] });
    expect(sizeVerdict({ ...within, picker: { gzip: 65_537 } })).toEqual({ pass: false, failures: ['pickerGzip'] });
  });

  it('a list-only host of 40 KiB passes and one byte more fails', () => {
    const within = { picker: { gzip: 65_536 }, listOnly: { gzip: 40_960 } };
    expect(sizeVerdict({ ...within, listOnly: { gzip: 40_961 } })).toEqual({ pass: false, failures: ['listOnlyGzip'] });
    expect(sizeVerdict({ picker: { gzip: NaN }, listOnly: { gzip: 1 } }).failures).toEqual(['pickerGzip']);
  });
});

describe('the build', () => {
  it('dist/picker.js and a list-only host are within the size budget', async () => {
    const sizes = await measureSizes();
    const said = `dist/picker.js ${sizes.picker.gzip} bytes gzipped (at most ${SIZE_BUDGET.pickerGzip}); a list-only host ${sizes.listOnly.gzip} (at most ${SIZE_BUDGET.listOnlyGzip})`;
    expect(sizeVerdict(sizes), said).toEqual({ pass: true, failures: [] });
  });

  it('the list-only host is the list and the store without the map', async () => {
    const { listOnly } = await measureSizes();
    expect(listOnly.exports).toEqual(['createPickerStore', 'mountListView']);
    // The map's own words: the class of its canvas, and the box its observer asks for.
    expect(listOnly.code).toContain('sp-list');
    expect(listOnly.code).not.toContain('sp-canvas');
    expect(listOnly.code).not.toContain('device-pixel-content-box');
  });

  it('each entry of the package is measured, alone and with the chunks it imports', async () => {
    const { entries, picker } = await measureSizes();
    expect(Object.keys(entries)).toEqual(expect.arrayContaining(['format', 'picker', 'react', 'mock', 'build']));
    expect(entries.picker.gzip).toBe(picker.gzip);
    for (const entry of Object.values(entries)) {
      expect(entry.withChunks.bytes).toBeGreaterThanOrEqual(entry.bytes);
      expect(entry.withChunks.gzip).toBeGreaterThanOrEqual(entry.gzip);
    }
    // The picker's entry imports the chunk it shares with the format.
    expect(entries.picker.withChunks.bytes).toBeGreaterThan(entries.picker.bytes);
  });
});
