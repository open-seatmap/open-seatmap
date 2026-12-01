#!/usr/bin/env node
// Writes the sample arena, a chart of 30,000 seats, to a file.
//
//   node scripts/gen-arena.mjs --out <file> [--pin <file>]
//
// `--out` names the file, and there is no default: the sample is seven
// megabytes that git does not track, so it goes where whoever runs this
// says, and nowhere in the repository by itself. The chart is
// `generateArena()` of src/samples/arena.ts and the bytes are `arenaText` of
// it, which is the text whose length and SHA-256 src/samples/arena.pin.json
// pins (`--pin` names another pin, for a test). The script checks the bytes
// against the pin before it writes, and writes nothing when they differ: the
// sample is made with the trigonometry of the JavaScript engine, and the pin
// was made under the Node of .node-version; a refusal names this Node, its
// platform and its processor. It prints nothing when it succeeds.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = 'usage: node scripts/gen-arena.mjs --out <file> [--pin <file>]';
const DEFAULT_PIN = fileURLToPath(new URL('../src/samples/arena.pin.json', import.meta.url));

class Failure extends Error {}

function parseArguments(argv) {
  const options = { out: undefined, pin: DEFAULT_PIN };
  for (let i = 0; i < argv.length; i += 1) {
    const value = argv[i + 1];
    if (argv[i] === '--out' || argv[i] === '--pin') {
      if (value === undefined || value === '') throw new Failure(`${argv[i]} needs a file\n${USAGE}`);
      options[argv[i].slice(2)] = resolve(value);
      i += 1;
    } else {
      throw new Failure(`unknown option ${argv[i]}\n${USAGE}`);
    }
  }
  if (options.out === undefined) throw new Failure(`--out needs a file\n${USAGE}`);
  return options;
}

async function main() {
  const { out, pin: pinFile } = parseArguments(process.argv.slice(2));
  // The sample is TypeScript; Vite, which the tests run on, loads it.
  const { runnerImport } = await import('vite');
  const { module } = await runnerImport(fileURLToPath(new URL('../src/samples/arena.ts', import.meta.url)), { configFile: false, logLevel: 'silent' });
  const bytes = Buffer.from(module.arenaText(module.generateArena()), 'utf8');

  const pin = JSON.parse(readFileSync(pinFile, 'utf8'));
  const sha256 = createHash('sha256').update(bytes).digest('hex');
  if (bytes.length !== pin.bytes || sha256 !== pin.sha256) {
    const pinnedUnder = readFileSync(new URL('../.node-version', import.meta.url), 'utf8').trim();
    throw new Failure(
      `the sample made here is not the pinned one: ${bytes.length} bytes with the SHA-256 ${sha256}, where the pin has ${String(pin.bytes)} and ${String(pin.sha256)}. The pin is made under Node ${pinnedUnder}; this is Node ${process.versions.node} on ${process.platform} ${process.arch}. Nothing was written.`,
    );
  }
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, bytes);
  return 0;
}

try {
  process.exitCode = await main();
} catch (error) {
  if (!(error instanceof Failure)) throw error;
  console.error(`gen-arena: ${error.message}`);
  process.exitCode = 1;
}
