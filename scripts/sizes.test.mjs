// The budget of the built sizes, on the package as `npm run build` wrote it
// in `dist/`: build first. The picker's entry, the bundle of a host that uses
// the list and the store alone, and the 3D view's entry, each gzipped.

import { mkdirSync, mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { SIZE_BUDGET, gzipSize, measureSizes, sizeVerdict, staleSources } from './sizes.mjs';

/** The section of docs/benchmark.md on the size budget. */
function sizeSection() {
  const docs = readFileSync(new URL('../docs/benchmark.md', import.meta.url), 'utf8');
  return docs.slice(docs.indexOf('## The size budget'));
}

/**
 * The sentences of that section that give sizes of the build as it is, which
 * the test holds to the measured ones: the picker's entry and the 3D view's
 * entry, as the files are, which tsup builds from the sources. The list-only
 * host's sizes are not among them: Vite builds the host, and a new version of
 * it makes other bytes from the same sources.
 */
function sizesWritten({ picker, venue3d }) {
  // A number as the docs write it: 80,940.
  const written = (value) => String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return [
    `the file is ${written(venue3d.gzip)} bytes gzipped by that measure`,
    `\`dist/picker.js\` is ${written(picker.bytes)} bytes, ${written(picker.gzip)} gzipped by the rule's measure`,
  ];
}

describe('the size budget', () => {
  it('is 88 KiB for dist/picker.js, 44 KiB for a list-only host and 40 KiB for dist/venue3d/index.js, gzipped', () => {
    expect(SIZE_BUDGET).toEqual({ pickerGzip: 88 * 1024, listOnlyGzip: 44 * 1024, venue3dGzip: 40 * 1024 });
  });

  it("a gzipped size is that of Node's gzip at its default level", () => {
    // Text that the levels compress to different sizes, so that the level is seen.
    const bytes = Buffer.from(Array.from({ length: 3000 }, (_, index) => `seat-${(index * 37) % 1000} row ${index % 17}`).join(' '));
    expect(gzipSync(bytes, { level: 9 }).length).not.toBe(gzipSync(bytes, { level: 6 }).length);
    expect(gzipSync(bytes, { level: 1 }).length).not.toBe(gzipSync(bytes, { level: 6 }).length);
    expect(gzipSize(bytes)).toBe(gzipSync(bytes, { level: 6 }).length);
    expect(gzipSize(bytes)).toBe(gzipSync(bytes).length);
  });

  it('a picker of 88 KiB passes and one byte more fails', () => {
    const within = { picker: { gzip: 90_112 }, listOnly: { gzip: 45_056 }, venue3d: { gzip: 40_960 } };
    expect(sizeVerdict(within)).toEqual({ pass: true, failures: [] });
    expect(sizeVerdict({ ...within, picker: { gzip: 90_113 } })).toEqual({ pass: false, failures: ['pickerGzip'] });
  });

  it('a list-only host of 44 KiB passes and one byte more fails', () => {
    const within = { picker: { gzip: 90_112 }, listOnly: { gzip: 45_056 }, venue3d: { gzip: 40_960 } };
    expect(sizeVerdict(within)).toEqual({ pass: true, failures: [] });
    expect(sizeVerdict({ ...within, listOnly: { gzip: 45_057 } })).toEqual({ pass: false, failures: ['listOnlyGzip'] });
    expect(sizeVerdict({ ...within, picker: { gzip: NaN }, listOnly: { gzip: 1 } }).failures).toEqual(['pickerGzip']);
    expect(sizeVerdict({ ...within, picker: { gzip: 1 }, listOnly: { gzip: NaN } }).failures).toEqual(['listOnlyGzip']);
  });

  it('a 3D view of 40 KiB passes and one byte more fails', () => {
    const within = { picker: { gzip: 90_112 }, listOnly: { gzip: 45_056 }, venue3d: { gzip: 40_960 } };
    expect(sizeVerdict(within)).toEqual({ pass: true, failures: [] });
    expect(sizeVerdict({ ...within, venue3d: { gzip: 40_961 } })).toEqual({ pass: false, failures: ['venue3dGzip'] });
    expect(sizeVerdict({ ...within, venue3d: { gzip: NaN } }).failures).toEqual(['venue3dGzip']);
  });

  it('a dist/ older than the sources it was built from is refused, and a test written since is no source of it', () => {
    const root = mkdtempSync(join(tmpdir(), 'sizes-'));
    try {
      mkdirSync(join(root, 'dist', 'react'), { recursive: true });
      mkdirSync(join(root, 'src', 'picker', 'list'), { recursive: true });
      const files = { built: join(root, 'dist', 'picker.js'), builtToo: join(root, 'dist', 'react', 'index.js'), source: join(root, 'src', 'picker', 'list', 'list-view.ts'), test: join(root, 'src', 'picker', 'store.test.ts'), config: join(root, 'tsup.config.ts') };
      for (const file of Object.values(files)) writeFileSync(file, '');
      const at = (file, seconds) => utimesSync(file, seconds, seconds);
      at(files.built, 2000);
      at(files.builtToo, 2000);
      at(files.source, 1000);
      at(files.test, 3000);
      at(files.config, 1000);
      const options = { dist: join(root, 'dist'), sources: [join(root, 'src'), files.config] };
      expect(staleSources(options)).toEqual([]);
      // A source changed after the build: every file of dist/ is older than it.
      at(files.source, 2500);
      expect(staleSources(options)).toEqual([files.source]);
      // The oldest script of dist/ decides, in a folder of it too.
      at(files.source, 1500);
      at(files.builtToo, 1200);
      expect(staleSources(options)).toEqual([files.source]);
      at(files.builtToo, 2000);
      at(files.config, 2500);
      expect(staleSources(options)).toEqual([files.config]);
      at(files.config, 1000);
      expect(staleSources(options)).toEqual([]);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});

describe('the build', () => {
  it('the build measured is not older than the sources it was built from', () => {
    expect(staleSources()).toEqual([]);
  });

  it('a dist/ older than the sources is not measured: measuring it throws', async () => {
    const dist = mkdtempSync(join(tmpdir(), 'sizes-dist-'));
    try {
      const picker = join(dist, 'picker.js');
      writeFileSync(picker, 'export const picker = 1;\n');
      // Built long before any source of the package was written.
      utimesSync(picker, 1000, 1000);
      await expect(measureSizes(dist)).rejects.toThrow(/is older than src\/.+, which it was built from: run npm run build first/);
    } finally {
      rmSync(dist, { recursive: true, force: true });
    }
  });

  it('dist/picker.js, a list-only host and dist/venue3d/index.js are within the size budget', async () => {
    const sizes = await measureSizes();
    const said = `dist/picker.js ${sizes.picker.gzip} bytes gzipped (at most ${SIZE_BUDGET.pickerGzip}); a list-only host ${sizes.listOnly.gzip} (at most ${SIZE_BUDGET.listOnlyGzip}); dist/venue3d/index.js ${sizes.venue3d.gzip} (at most ${SIZE_BUDGET.venue3dGzip})`;
    expect(sizeVerdict(sizes), said).toEqual({ pass: true, failures: [] });
  });

  it("the sizes docs/benchmark.md gives for the picker's entry and the 3D view's entry, as the files are, are the ones measured: a change of one fails here until the docs give the new one", async () => {
    const section = sizeSection();
    for (const sentence of sizesWritten(await measureSizes())) expect(section).toContain(sentence);
  });

  it("a list-only host that a new version of Vite builds to other bytes from the same sources leaves those docs right, and the docs say that the host's sizes are not checked", () => {
    const built = { picker: { bytes: 331_111, gzip: 80_940 }, venue3d: { bytes: 121_438, gzip: 34_627 }, listOnly: { bytes: 154_058, gzip: 41_168 } };
    // The same sources, the host built by a later Vite.
    expect(sizesWritten({ ...built, listOnly: { bytes: 153_792, gzip: 41_006 } })).toEqual(sizesWritten(built));
    // A byte more in either entry is a size the docs must give anew.
    for (const other of [
      { ...built, picker: { bytes: 331_112, gzip: 80_940 } },
      { ...built, picker: { bytes: 331_111, gzip: 80_941 } },
      { ...built, venue3d: { bytes: 121_438, gzip: 34_628 } },
    ]) {
      expect(sizesWritten(other)).not.toEqual(sizesWritten(built));
    }
    expect(sizeSection()).toContain("The list-only host's sizes are not checked");
  });

  it('the list-only host is the list and the store without the map', async () => {
    const { listOnly } = await measureSizes();
    expect(listOnly.exports).toEqual(['createPickerStore', 'mountListView']);
    // What is held to the budget is the gzip of that code, whole.
    expect(listOnly.gzip).toBe(gzipSize(Buffer.from(listOnly.code, 'utf8')));
    expect(listOnly.bytes).toBe(Buffer.byteLength(listOnly.code, 'utf8'));
    // The map's own words: the class of its canvas, and the box its observer asks for.
    expect(listOnly.code).toContain('sp-list');
    expect(listOnly.code).not.toContain('sp-canvas');
    expect(listOnly.code).not.toContain('device-pixel-content-box');
  });

  it('each entry of the package is measured, alone and with the chunks it imports', async () => {
    const { entries, picker, venue3d } = await measureSizes();
    expect(Object.keys(entries)).toEqual(expect.arrayContaining(['format', 'picker', 'react', 'venue3d', 'mock', 'build', 'editor', 'editor/react']));
    // The editor's screen takes the model from the model's own entry, which needs no React.
    expect(entries['editor/react'].withChunks.files).toBeGreaterThan(entries.editor.withChunks.files);
    expect(entries.picker.gzip).toBe(picker.gzip);
    expect(entries.venue3d.gzip).toBe(venue3d.gzip);
    for (const entry of Object.values(entries)) {
      expect(entry.withChunks.bytes).toBeGreaterThanOrEqual(entry.bytes);
      expect(entry.withChunks.gzip).toBeGreaterThanOrEqual(entry.gzip);
    }
    // The picker's entry imports the chunk it shares with the format.
    expect(entries.picker.withChunks.bytes).toBeGreaterThan(entries.picker.bytes);
  });
});
