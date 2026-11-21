import { existsSync } from 'node:fs';
import { defineConfig } from 'tsup';

// One entry for each code export of package.json: `./format` is built from
// `src/format/index.ts` into `dist/format.js` and `dist/format.d.ts`. An entry
// is built once its source file exists.
const names = ['format', 'picker', 'react', 'mock', 'build', 'editor'];
const entry = Object.fromEntries(
  names.map((name) => [name, `src/${name}/index.ts`] as const).filter(([, file]) => existsSync(file)),
);

if (Object.keys(entry).length === 0) console.log('build: no entry has a source file yet, nothing to build');

export default defineConfig(
  Object.keys(entry).length === 0
    ? []
    : {
        entry,
        format: 'esm',
        target: 'es2020',
        dts: true,
        clean: true,
      },
);
