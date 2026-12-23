import { existsSync } from 'node:fs';
import { copyFile, readFile } from 'node:fs/promises';
import { dirname, relative, resolve, sep } from 'node:path';
import { defineConfig, type Options } from 'tsup';

// One entry for each code export of package.json: `./format` is built from
// `src/format/index.ts` into `dist/format.js` and `dist/format.d.ts`, and
// `./react` and `./venue3d` into `dist/react/index.js` and
// `dist/venue3d/index.js`, each a folder of its own (below). The editor's
// screen, `./editor/react`, is built from `src/editor/ui/index.ts` into
// `dist/editor/react.js`, beside the model's `./editor`. An entry is built
// once its source file exists.
const names = ['format', 'picker', 'react', 'venue3d', 'mock', 'build', 'editor'];
/** The entries built into a folder of their own, as `index.js`: each imports the picker from beside that folder. */
const inFolder = new Set(['react', 'venue3d']);
const entry = Object.fromEntries(
  [...names.map((name) => [inFolder.has(name) ? `${name}/index` : name, `src/${name}/index.ts`] as const), ['editor/react', 'src/editor/ui/index.ts'] as const].filter(([, file]) => existsSync(file)),
);

if (Object.keys(entry).length === 0) console.log('build: no entry has a source file yet, nothing to build');

// The styles of the picker and of the editor's screen are files of their own, `./picker.css` and `./editor.css` of
// package.json: copied as they are, and never imported by the code, which injects no style.
const styles = ['picker', 'editor'].map((name) => [`src/${name}/${name}.css`, `dist/${name}.css`] as const);
// The examples of the adapter's documents, requests and refusals, `./adapter-examples.json` of package.json: data,
// copied as they are, byte for byte.
const data = [['src/picker/adapter.examples.json', 'dist/adapter-examples.json']] as const;

// The React component imports the picker from its sources, `../picker/index`. In the build that import is the
// picker's own entry, `dist/picker.js`, and is left to it: the react entry carries no copy of the picker, so that a
// page that uses both entries has one picker, one count of the lists mounted, and ids that never meet. React is a
// peer dependency, which the build leaves to the host by itself. The 3D view, `./venue3d`, takes the picker the same
// way, and three, its peer dependency, is left to the host as React is.
const pickerEntry = {
  name: 'picker-entry',
  setup(build: { onResolve: (options: { filter: RegExp }, resolve: (args: { importer: string }) => { path: string; external: boolean } | undefined) => void }) {
    build.onResolve({ filter: /^\.\.\/picker\/index$/ }, (args) => (/[\\/]src[\\/](react|venue3d)[\\/]/.test(args.importer) ? { path: '../picker.js', external: true } : undefined));
  },
};

// The editor's screen draws with the picker's own renderer, from the picker's sources. Imported as they are, those
// modules would be shared by the `picker` and `editor/react` entries, and code splitting would move them out of
// `dist/picker.js` into a chunk that both import: the picker's entry would shrink by what it hands over, and its size,
// which the budget holds (`scripts/sizes.mjs`), would no longer be the picker's. So a module of `src/picker` that the
// screen's sources import, and what such a module imports of `src/picker` in turn, is read again as a module of its own:
// the screen's entry holds its own copy of what it draws with, and `dist/picker.js` is the same with the editor as
// without it. Such a module is named by its path in the repository, which the built file prints beside it, and never
// by its place on the machine that builds it.
//
// The screen, and that copy, take the model, the format and the builders from their own entries, `dist/editor.js`,
// `dist/format.js` and `dist/build.js`, left to them as the react entry leaves the picker to `dist/picker.js`: a page
// that uses the model and the screen has one model, and the chunks the other entries share are cut as they were
// without the screen, so that `dist/picker.js` imports them under the same names.
const OWN_ENTRIES: readonly (readonly [RegExp, string])[] = [
  [/[\\/]src[\\/]editor[\\/]index\.ts$/, '../editor.js'],
  [/[\\/]src[\\/]format[\\/]index\.ts$/, '../format.js'],
  [/[\\/]src[\\/]build[\\/]index\.ts$/, '../build.js'],
];
/** An esbuild plugin, as tsup takes one. */
type Plugin = NonNullable<Options['esbuildPlugins']>[number];
const COPY = 'editor-copy';
const editorCopy: Plugin = {
  name: COPY,
  setup(build) {
    build.onResolve({ filter: /^\.\.?\// }, async (args) => {
      if (args.pluginData === COPY) return undefined;
      const inCopy = args.namespace === COPY;
      const fromScreen = args.namespace === 'file' && /[\\/]src[\\/]editor[\\/]ui[\\/]/.test(args.importer);
      if (!inCopy && !fromScreen) return undefined;
      const importer = inCopy ? resolve(args.importer) : args.importer;
      const found = await build.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, importer, pluginData: COPY });
      // What cannot be found is left to the build, which says so.
      if (found.errors.length > 0) return undefined;
      for (const [file, built] of OWN_ENTRIES) if (file.test(found.path)) return { path: built, external: true };
      // The path in the repository, with forward slashes on every system: what the built file prints of the copy.
      if (/[\\/]src[\\/]picker[\\/]/.test(found.path)) return { path: relative(process.cwd(), found.path).split(sep).join('/'), namespace: COPY };
      return { path: found.path };
    });
    build.onLoad({ filter: /.*/, namespace: COPY }, async (args) => {
      const file = resolve(args.path);
      return { contents: await readFile(file, 'utf8'), loader: file.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: dirname(file) };
    });
  },
};

export default defineConfig(
  Object.keys(entry).length === 0
    ? []
    : {
        entry,
        format: 'esm',
        target: 'es2020',
        dts: true,
        clean: true,
        esbuildPlugins: [pickerEntry, editorCopy],
        onSuccess: async () => {
          for (const [from, to] of [...styles, ...data]) if (existsSync(from)) await copyFile(from, to);
        },
      },
);
