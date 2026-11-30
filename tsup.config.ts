import { existsSync } from 'node:fs';
import { copyFile, readFile } from 'node:fs/promises';
import { dirname } from 'node:path';
import { defineConfig, type Options } from 'tsup';

// One entry for each code export of package.json: `./format` is built from
// `src/format/index.ts` into `dist/format.js` and `dist/format.d.ts`, and
// `./react` into `dist/react/index.js`, a folder of its own (below). An entry
// is built once its source file exists.
const names = ['format', 'picker', 'react', 'mock', 'build', 'editor'];
const entry = Object.fromEntries(
  names
    .map((name) => [name === 'react' ? 'react/index' : name, `src/${name}/index.ts`] as const)
    .filter(([, file]) => existsSync(file)),
);

if (Object.keys(entry).length === 0) console.log('build: no entry has a source file yet, nothing to build');

// The styles of the picker and of the editor's screen are files of their own, `./picker.css` and `./editor.css` of
// package.json: copied as they are, and never imported by the code, which injects no style.
const styles = ['picker', 'editor'].map((name) => [`src/${name}/${name}.css`, `dist/${name}.css`] as const);

// The React component imports the picker from its sources, `../picker/index`. In the build that import is the
// picker's own entry, `dist/picker.js`, and is left to it: the react entry carries no copy of the picker, so that a
// page that uses both entries has one picker, one count of the lists mounted, and ids that never meet. React is a
// peer dependency, which the build leaves to the host by itself.
const pickerEntry = {
  name: 'picker-entry',
  setup(build: { onResolve: (options: { filter: RegExp }, resolve: (args: { importer: string }) => { path: string; external: boolean } | undefined) => void }) {
    build.onResolve({ filter: /^\.\.\/picker\/index$/ }, (args) => (/[\\/]src[\\/]react[\\/]/.test(args.importer) ? { path: '../picker.js', external: true } : undefined));
  },
};

// The editor's screen draws with the picker's own renderer, from the picker's sources. Imported as they are, those
// modules would be shared by the `picker` and `editor` entries, and code splitting would move them out of
// `dist/picker.js` into a chunk that both import: the picker's entry would shrink by what it hands over, and its size,
// which the budget holds (`scripts/sizes.mjs`), would no longer be the picker's. So a module of `src/picker` that the
// editor's sources import, and what such a module imports of `src/picker` in turn, is read again as a module of its own:
// the editor's entry carries its own copy of what it draws with, and `dist/picker.js` is the same with the editor as
// without it.
//
// The screen and that copy take the format (`validateChart`, `parseChart`, `seatCategory`) from the format's own
// entry, `dist/format.js`, left to it as the react entry leaves the picker to `dist/picker.js`: were the validator
// built into the editor's entry, the chunks the picker and the format share would be cut anew, and `dist/picker.js`
// would import them under other names. The editor's model, which reads only parts of the format, takes them as before.
/** An esbuild plugin, as tsup takes one. */
type Plugin = NonNullable<Options['esbuildPlugins']>[number];
const COPY = 'editor-copy';
const editorCopy: Plugin = {
  name: COPY,
  setup(build) {
    build.onResolve({ filter: /^\.\.?\// }, async (args) => {
      if (args.pluginData === COPY) return undefined;
      const fromEditor = args.namespace === 'file' && /[\\/]src[\\/]editor[\\/]/.test(args.importer);
      if (!fromEditor && args.namespace !== COPY) return undefined;
      const found = await build.resolve(args.path, { kind: args.kind, resolveDir: args.resolveDir, importer: args.importer, pluginData: COPY });
      // What cannot be found is left to the build, which says so.
      if (found.errors.length > 0) return undefined;
      if (/[\\/]src[\\/]format[\\/]index\.ts$/.test(found.path) && (args.namespace === COPY || /[\\/]src[\\/]editor[\\/]ui[\\/]/.test(args.importer))) return { path: './format.js', external: true };
      return /[\\/]src[\\/]picker[\\/]/.test(found.path) ? { path: found.path, namespace: COPY } : { path: found.path };
    });
    build.onLoad({ filter: /.*/, namespace: COPY }, async (args) => ({ contents: await readFile(args.path, 'utf8'), loader: args.path.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: dirname(args.path) }));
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
          for (const [from, to] of styles) if (existsSync(from)) await copyFile(from, to);
        },
      },
);
