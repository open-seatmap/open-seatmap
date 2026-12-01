#!/usr/bin/env node
// Writes spec/v1/MANIFEST.json: the SHA-256 of every file of the folder but
// the manifest itself.
//
//   node scripts/build-manifest.mjs [--dir <folder>]           writes the file
//   node scripts/build-manifest.mjs --check [--dir <folder>]   exits 1 when a file differs, is missing or is unlisted
//
// The manifest is how a copy of the format is held to the original. Whoever
// copies spec/v1 keeps the hash of the manifest, and checks every file of the
// copy against it; "Copying this folder" in spec/v1/SPEC.md says how. So the
// manifest has one form, and nothing of the machine that wrote it is in it:
// no path outside the folder, no date. It holds the version SPEC.md states,
// the paths from the folder in order, and the hash of the bytes of each file.
//
// `--check` prints one line for each difference, `<what> <path>`, where
// `<what>` is `changed`, `missing`, `unlisted`, `version` or `form`.

import { createHash } from 'node:crypto';
import { lstatSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const USAGE = 'usage: node scripts/build-manifest.mjs [--check] [--dir <folder>]';
const MANIFEST = 'MANIFEST.json';
/** One part of a path: letters, digits, `.`, `_` and `-`. The order of such paths is the same in every language. */
const PLAIN = /^[A-Za-z0-9._-]+$/;

class Failure extends Error {}

function parseArguments(argv) {
  const options = { check: false, dir: fileURLToPath(new URL('../spec/v1/', import.meta.url)) };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--check') {
      options.check = true;
    } else if (argv[i] === '--dir' && argv[i + 1] !== undefined && argv[i + 1] !== '') {
      options.dir = argv[i + 1];
      i += 1;
    } else {
      throw new Failure(`unknown option ${argv[i]}\n${USAGE}`);
    }
  }
  return options;
}

/** Every file under the folder, as a path from it with `/` between its parts. */
function filesOf(dir, prefix = '') {
  const paths = [];
  for (const name of readdirSync(dir)) {
    const path = `${prefix}${name}`;
    if (!PLAIN.test(name)) throw new Failure(`${JSON.stringify(path)} is not a plain name: letters, digits, ".", "_" and "-"`);
    const stat = lstatSync(join(dir, name));
    if (stat.isDirectory()) paths.push(...filesOf(join(dir, name), `${path}/`));
    else if (stat.isFile()) paths.push(path);
    else throw new Failure(`${path} is neither a file nor a folder: a link has no bytes of its own to hash`);
  }
  return paths;
}

/** The version SPEC.md states, on its line `Specification version 1.0.0.` */
function versionOf(dir) {
  let text;
  try {
    text = readFileSync(join(dir, 'SPEC.md'), 'utf8');
  } catch (error) {
    throw new Failure(`SPEC.md cannot be read: ${error.message}`);
  }
  const stated = /^Specification version (\d+\.\d+\.\d+)\.$/m.exec(text);
  if (stated === null) throw new Failure('SPEC.md states no specification version');
  return stated[1];
}

/** What the manifest of a folder holds: the version, and every file but the manifest with the hash of its bytes, in order. */
function manifestOf(dir) {
  const paths = filesOf(dir)
    .filter((path) => path !== MANIFEST)
    // By code unit, which for plain names is by byte.
    .sort();
  const files = paths.map((path) => [path, createHash('sha256').update(readFileSync(join(dir, ...path.split('/')))).digest('hex')]);
  return { spec: versionOf(dir), files };
}

/** The one form of the manifest. Written out line by line, so that no key is moved by the language. */
function render({ spec, files }) {
  const lines = files.map(([path, hash]) => `    ${JSON.stringify(path)}: ${JSON.stringify(hash)}`);
  return `{\n  "spec": ${JSON.stringify(spec)},\n  "files": {${lines.length === 0 ? '' : `\n${lines.join(',\n')}\n  `}}\n}\n`;
}

/** The differences between the manifest that is there and the folder, one line each. */
function differences(dir, expected) {
  let text;
  try {
    text = readFileSync(join(dir, MANIFEST), 'utf8');
  } catch (error) {
    throw new Failure(`${MANIFEST} cannot be read: ${error.message}`);
  }
  let listed;
  try {
    listed = JSON.parse(text);
  } catch (error) {
    throw new Failure(`${MANIFEST} is not JSON: ${error.message}`);
  }
  const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value);
  if (!isObject(listed) || typeof listed.spec !== 'string' || !isObject(listed.files) || !Object.values(listed.files).every((hash) => typeof hash === 'string')) {
    throw new Failure(`${MANIFEST} is not a manifest: an object with the version as \`spec\` and a hash for each path under \`files\``);
  }

  const found = new Map(expected.files);
  const lines = [];
  if (listed.spec !== expected.spec) lines.push(`version ${MANIFEST} says ${listed.spec}, SPEC.md says ${expected.spec}`);
  for (const path of [...new Set([...found.keys(), ...Object.keys(listed.files)])].sort()) {
    const own = Object.hasOwn(listed.files, path);
    if (!found.has(path)) lines.push(`missing ${path}`);
    else if (!own) lines.push(`unlisted ${path}`);
    else if (listed.files[path] !== found.get(path)) lines.push(`changed ${path}`);
  }
  // The same hashes in another layout: whoever copied the folder keeps the hash of the manifest itself.
  if (lines.length === 0 && text !== render(expected)) lines.push(`form ${MANIFEST}`);
  return lines;
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  const expected = manifestOf(options.dir);
  if (!options.check) {
    writeFileSync(join(options.dir, MANIFEST), render(expected));
    return 0;
  }
  const lines = differences(options.dir, expected);
  for (const line of lines) console.log(line);
  if (lines.length === 0) return 0;
  console.error(`build-manifest: ${lines.length} difference${lines.length === 1 ? '' : 's'} between ${MANIFEST} and the folder; if the folder is right, run \`npm run spec:manifest\``);
  return 1;
}

try {
  process.exitCode = main();
} catch (error) {
  if (!(error instanceof Failure)) throw error;
  console.error(`build-manifest: ${error.message}`);
  process.exitCode = 1;
}
