import { existsSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { defineConfig } from 'tsup';

// One entry for each code export of package.json: `./format` is built from
// `src/format/index.ts` into `dist/format.js` and `dist/format.d.ts`. An entry
// is built once its source file exists.
const names = ['format', 'picker', 'react', 'mock', 'build', 'editor'];
const entry = Object.fromEntries(
  names.map((name) => [name, `src/${name}/index.ts`] as const).filter(([, file]) => existsSync(file)),
);

if (Object.keys(entry).length === 0) console.log('build: no entry has a source file yet, nothing to build');

// The styles of the picker are a file of their own, `./picker.css` of package.json: copied as they are, and never
// imported by the code, which injects no style.
const styles = 'src/picker/picker.css';

export default defineConfig(
  Object.keys(entry).length === 0
    ? []
    : {
        entry,
        format: 'esm',
        target: 'es2020',
        dts: true,
        clean: true,
        onSuccess: async () => {
          if (existsSync(styles)) await copyFile(styles, 'dist/picker.css');
        },
      },
);
