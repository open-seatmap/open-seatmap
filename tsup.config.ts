import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { defineConfig } from 'tsup';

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

// The styles of the picker are a file of their own, `./picker.css` of package.json: copied as they are, and never
// imported by the code, which injects no style.
const styles = 'src/picker/picker.css';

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

export default defineConfig(
  Object.keys(entry).length === 0
    ? []
    : {
        entry,
        format: 'esm',
        target: 'es2020',
        dts: true,
        clean: true,
        esbuildPlugins: [pickerEntry],
        onSuccess: async () => {
          if (existsSync(styles)) await copyFile(styles, 'dist/picker.css');
        },
      },
);
