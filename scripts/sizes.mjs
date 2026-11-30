// The built sizes of the package, as `npm run build` wrote it in `dist/`,
// and their budget. Two are held to it, gzipped by Node's zlib at its
// default level, as a server sends a script:
//
//   dist/picker.js   the picker's entry alone, as the file is
//   a list-only host the bundle of a host that imports `createPickerStore`
//                    and `mountListView` from dist/picker.js and nothing
//                    else, made by Vite (the site's bundler) as an
//                    application's build is: minified, tree-shaken, with
//                    the package's own `sideEffects`
//
// `scripts/sizes.test.mjs` holds them to `SIZE_BUDGET`; the benchmark
// records them with the size of every entry, which no budget holds.

import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** The most each may be, gzipped, in bytes. */
export const SIZE_BUDGET = Object.freeze({ pickerGzip: 64 * 1024, listOnlyGzip: 40 * 1024 });

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const HOST = '\0list-only-host';

/** The size of bytes gzipped by Node's zlib at its default level. */
export function gzipSize(bytes) {
  return gzipSync(bytes).length;
}

/** Whether sizes are within the budget, and the rules they are over. */
export function sizeVerdict(sizes) {
  const failures = [];
  if (!(sizes.picker.gzip <= SIZE_BUDGET.pickerGzip)) failures.push('pickerGzip');
  if (!(sizes.listOnly.gzip <= SIZE_BUDGET.listOnlyGzip)) failures.push('listOnlyGzip');
  return { pass: failures.length === 0, failures };
}

/** The files a built file imports by a relative path, and those they import, each once. */
function withImports(file) {
  const seen = new Set([file]);
  const queue = [file];
  while (queue.length > 0) {
    const current = queue.shift();
    const text = readFileSync(current, 'utf8');
    // The import statements esbuild writes: `import ... from "./x.js";` and `import "./x.js";`, each at a line's start.
    for (const match of text.matchAll(/^(?:import|export)\s[^;]*?["'](\.{1,2}\/[^"']+\.js)["'];?$/gm)) {
      const next = resolve(dirname(current), match[1]);
      if (!seen.has(next)) {
        seen.add(next);
        queue.push(next);
      }
    }
  }
  return [...seen];
}

/** The code entries of the package: each export of package.json whose default is a script in `dist/`. */
function entriesOf(dist) {
  const manifest = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
  const entries = {};
  for (const [name, target] of Object.entries(manifest.exports)) {
    const file = typeof target === 'object' && target !== null ? target.default : undefined;
    if (typeof file !== 'string' || !file.startsWith('./dist/') || !file.endsWith('.js')) continue;
    entries[name.replace(/^\.\//, '').replace(/\/index$/, '')] = join(dist, relative('dist', file.slice(2)));
  }
  return entries;
}

/** The bundle of a host that uses the list and the store alone, made by Vite in memory: its code and what it exports. */
async function listOnlyBundle(dist) {
  const { build } = await import('vite');
  const picker = join(dist, 'picker.js');
  const host = {
    name: 'list-only-host',
    resolveId: (id) => (id === HOST ? HOST : undefined),
    load: (id) => (id === HOST ? `export { createPickerStore, mountListView } from ${JSON.stringify(picker)};\n` : undefined),
  };
  const result = await build({
    configFile: false,
    envDir: false,
    logLevel: 'silent',
    root: dist,
    publicDir: false,
    plugins: [host],
    build: { write: false, minify: true, modulePreload: false, copyPublicDir: false, reportCompressedSize: false, rolldownOptions: { input: HOST, preserveEntrySignatures: 'strict' } },
  });
  const chunks = (Array.isArray(result) ? result : [result]).flatMap((output) => output.output).filter((item) => item.type === 'chunk');
  if (chunks.length !== 1) throw new Error(`a list-only host was built into ${chunks.length} scripts, where one was expected`);
  return { code: chunks[0].code, exports: [...chunks[0].exports].sort() };
}

/**
 * The sizes of the build in `dist`: the picker's entry and the list-only
 * host, which the budget holds, and each entry of the package alone and with
 * the chunks it imports, which it does not.
 *
 * @throws {Error} when `dist` holds no build of the picker.
 */
export async function measureSizes(dist = DIST) {
  const pickerFile = join(dist, 'picker.js');
  if (!existsSync(pickerFile)) throw new Error(`${pickerFile} is not there: run npm run build first`);
  const picker = readFileSync(pickerFile);
  const host = await listOnlyBundle(dist);
  const entries = {};
  for (const [name, file] of Object.entries(entriesOf(dist))) {
    let bytes;
    try {
      bytes = readFileSync(file);
    } catch {
      continue;
    }
    const files = withImports(file).map((path) => readFileSync(path));
    entries[name] = {
      bytes: bytes.length,
      gzip: gzipSize(bytes),
      withChunks: { files: files.length, bytes: files.reduce((sum, item) => sum + item.length, 0), gzip: files.reduce((sum, item) => sum + gzipSize(item), 0) },
    };
  }
  const hostBytes = Buffer.from(host.code, 'utf8');
  return {
    picker: { bytes: picker.length, gzip: gzipSize(picker) },
    listOnly: { bytes: hostBytes.length, gzip: gzipSize(hostBytes), exports: host.exports, code: host.code },
    entries,
  };
}
