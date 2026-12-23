// The built sizes of the package, as `npm run build` wrote it in `dist/`,
// and their budget. Three are held to it, gzipped by Node's zlib at its
// default level, as a server sends a script:
//
//   dist/picker.js   the picker's entry alone, as the file is
//   a list-only host the bundle of a host that imports `createPickerStore`
//                    and `mountListView` from dist/picker.js and nothing
//                    else, made by Vite (the site's bundler) as an
//                    application's build is: minified and tree-shaken. What
//                    the host does not import is left out by the bundler's
//                    own reading of the code: the size is the same whatever
//                    package.json's `sideEffects` says.
//   dist/venue3d/index.js
//                    the 3D view's entry alone, as the file is: without
//                    three, its peer dependency, and without the picker,
//                    which it imports from dist/picker.js
//
// `scripts/sizes.test.mjs` holds them to `SIZE_BUDGET`; the benchmark
// records them with the size of every entry, which no budget holds. A build
// older than a source it was made from is refused (`staleSources`), so that
// a size is never read from a `dist/` the sources have left behind.

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';

/** The most each may be, gzipped, in bytes. */
export const SIZE_BUDGET = Object.freeze({ pickerGzip: 88 * 1024, listOnlyGzip: 44 * 1024, venue3dGzip: 40 * 1024 });

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const DIST = join(ROOT, 'dist');
const HOST = '\0list-only-host';
/** What the build is made from: the sources, and the build's configuration. */
const SOURCES = [join(ROOT, 'src'), join(ROOT, 'tsup.config.ts')];
/** A test, which no build is made from. */
const TEST = /\.test(-d)?\.[cm]?[jt]sx?$/;

/** The size of bytes gzipped by Node's zlib at its default level. */
export function gzipSize(bytes) {
  return gzipSync(bytes).length;
}

/** Every file at or under `path`, in order of name; none where there is nothing there. */
function filesUnder(path) {
  if (!existsSync(path)) return [];
  if (!statSync(path).isDirectory()) return [path];
  return readdirSync(path)
    .sort()
    .flatMap((name) => filesUnder(join(path, name)));
}

/**
 * The sources that changed after the build in `dist` was made: every file
 * under `sources` but the tests that is newer than the oldest script of
 * `dist`. None where `dist` holds no script.
 */
export function staleSources({ dist = DIST, sources = SOURCES } = {}) {
  const built = filesUnder(dist).filter((file) => file.endsWith('.js'));
  if (built.length === 0) return [];
  const oldest = Math.min(...built.map((file) => statSync(file).mtimeMs));
  return sources.flatMap((path) => filesUnder(path)).filter((file) => !TEST.test(file) && statSync(file).mtimeMs > oldest);
}

/** Whether sizes are within the budget, and the rules they are over. */
export function sizeVerdict(sizes) {
  const failures = [];
  if (!(sizes.picker.gzip <= SIZE_BUDGET.pickerGzip)) failures.push('pickerGzip');
  if (!(sizes.listOnly.gzip <= SIZE_BUDGET.listOnlyGzip)) failures.push('listOnlyGzip');
  if (!(sizes.venue3d.gzip <= SIZE_BUDGET.venue3dGzip)) failures.push('venue3dGzip');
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
 * The sizes of the build in `dist`: the picker's entry, the list-only host
 * and the 3D view's entry, which the budget holds, and each entry of the
 * package alone and with the chunks it imports, which it does not.
 *
 * @throws {Error} when `dist` holds no build of the picker or of the 3D view, or one older than a source it was made from.
 */
export async function measureSizes(dist = DIST) {
  const pickerFile = join(dist, 'picker.js');
  const venue3dFile = join(dist, 'venue3d', 'index.js');
  if (!existsSync(pickerFile)) throw new Error(`${pickerFile} is not there: run npm run build first`);
  const stale = staleSources({ dist });
  if (stale.length > 0) {
    const more = stale.length > 1 ? ` and ${stale.length - 1} more` : '';
    throw new Error(`${dist} is older than ${relative(ROOT, stale[0] ?? '')}${more}, which it was built from: run npm run build first`);
  }
  if (!existsSync(venue3dFile)) throw new Error(`${venue3dFile} is not there: run npm run build first`);
  const picker = readFileSync(pickerFile);
  const venue3d = readFileSync(venue3dFile);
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
    venue3d: { bytes: venue3d.length, gzip: gzipSize(venue3d) },
    listOnly: { bytes: hostBytes.length, gzip: gzipSize(hostBytes), exports: host.exports, code: host.code },
    entries,
  };
}
