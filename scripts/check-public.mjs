#!/usr/bin/env node
// Finds text that does not belong in a public repository.
//
//   node scripts/check-public.mjs [--tree] [--range <a>..<b>] [--ref <name>]...
//                                 [--deny-file <path>] [--allow-file <path>]
//
//   --tree    every tracked file: its name and its content
//   --range   every commit of the range: who made it, its message, the lines
//             it adds and the names of the files it touches. A line a commit
//             adds stays in the history after a later commit takes it out, so
//             the range is read commit by commit. One commit instead of a
//             range means everything that can be reached from it.
//   --ref     the name of a branch or a tag, and for an annotated tag who
//             made it and its message
//
// The rules in this file name nothing. They are shapes: a key or a token, an
// account number, the address of a hosted service, a path inside a home
// folder, an e-mail address, a file that is not text, and an author the allow
// list does not name. Names that must not be published are read from a list
// outside the repository (--deny-file); without it only the shape rules run.
//
// It prints one line for each finding, `<rule> <place> <text>`, and exits 1
// when there is one, or when it could not do its work. A place is
// `<file>:<line>` or `<commit>:<file>:<line>`, where line 0 is the name of
// the file; `<commit>:<line>` for a line of a message; `<commit>:author`,
// `<commit>:committer`, `<tag>:tagger`; `<name>:ref`.
//
// The patterns below are written so that this file passes its own reading.

import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync, readlinkSync } from 'node:fs';
import { join } from 'node:path';

const USAGE =
  'usage: node scripts/check-public.mjs [--tree] [--range <a>..<b>] [--ref <name>]... [--deny-file <path>] [--allow-file <path>]';

/** Access keys, private keys, payment keys, signing secrets and tokens. No allow entry lets one through. */
const SECRET = new RegExp(
  [
    /A[KS]IA[0-9A-Z]{16}/,
    /-{5}BEGIN[A-Z ]*PRIVATE KEY/,
    /(?:[sp]k_live|sk_test)_/,
    /whsec[_]/,
    /gh[pousr]_[A-Za-z0-9]{36,}/,
    /github_pat_[A-Za-z0-9_]{22,}/,
    /npm_[A-Za-z0-9]{36}/,
  ]
    .map((form) => form.source)
    .join('|'),
);

/** The shapes that an allow entry may let through, where it covers the whole match. */
const SHAPES = [
  // A run of exactly twelve digits, the shape of a cloud account number.
  { rule: 'twelve-digits', pattern: /(?<!\d)\d{12}(?!\d)/g },
  // Addresses of hosted services.
  { rule: 'cloud-host', pattern: /amazonaws\.com|cloudfront\.net|(?:execute|appsync)-api|amazoncognito\.com/gi },
  // A path inside somebody's home folder.
  { rule: 'home-path', pattern: /\/Users\/|\/home\/[\w.-]+|[A-Za-z]:\\Users/g },
];

/** The two halves of an e-mail address. The last label is letters, so `name@1.2.3` is not one. */
const ADDRESS_NAME = /[\w.%+-]/;
const ADDRESS_HOST = /[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)*\.[A-Za-z]{2,}/y;

/** What may stand at the start of a line of a comment, a list or a quotation. */
const LINE_LEADER = /^(?:\/\/+|#+|\*+|>+|--+|;+)\s*/;

/**
 * What tells that a file is not text: a NUL byte, or the mark that decoding
 * leaves where the bytes are not UTF-8.
 */
const NOT_TEXT = /[\0\uFFFD]/;

const EXCERPT_LENGTH = 160;

class Failure extends Error {}

function parseArguments(argv) {
  const options = { tree: false, range: undefined, refs: [], denyFile: undefined, allowFile: undefined };
  const valued = { '--range': 'range', '--ref': 'refs', '--deny-file': 'denyFile', '--allow-file': 'allowFile' };
  for (let i = 0; i < argv.length; i += 1) {
    const argument = argv[i];
    if (argument === '--tree') {
      options.tree = true;
    } else if (Object.hasOwn(valued, argument)) {
      const value = argv[i + 1];
      if (value === undefined || value === '') throw new Failure(`${argument} needs a value\n${USAGE}`);
      if (argument === '--range' && value.startsWith('-')) throw new Failure(`--range does not take ${value}\n${USAGE}`);
      if (argument === '--ref') options.refs.push(value);
      else options[valued[argument]] = value;
      i += 1;
    } else {
      throw new Failure(`unknown option ${argument}\n${USAGE}`);
    }
  }
  if (!options.tree && options.range === undefined && options.refs.length === 0) {
    throw new Failure(`give --tree, --range or --ref\n${USAGE}`);
  }
  return options;
}

/**
 * The allow list. Every entry has a reason and is one of three kinds:
 * `pattern`, a stretch of text that a shape rule lets through; `identity`,
 * the whole `Name <address>` of an author, a committer or a tagger; `binary`,
 * the whole path of a file that is not text.
 */
function readAllowList(path) {
  const from = path ?? new URL('./public-allow.json', import.meta.url);
  let entries;
  try {
    entries = JSON.parse(readFileSync(from, 'utf8'));
  } catch (error) {
    throw new Failure(`the allow list cannot be read: ${error.message}`);
  }
  if (!Array.isArray(entries)) throw new Failure('the allow list is not a list');
  const allow = { pattern: [], identity: [], binary: [] };
  for (const [index, entry] of entries.entries()) {
    const usable = entry !== null && typeof entry === 'object' && typeof entry.reason === 'string' && entry.reason.trim() !== '';
    const kinds = usable ? Object.keys(allow).filter((kind) => Object.hasOwn(entry, kind)) : [];
    const source = kinds.length === 1 ? entry[kinds[0]] : undefined;
    if (typeof source !== 'string' || source === '') {
      throw new Failure(`the allow list entry ${index + 1} needs a reason and one of pattern, identity, binary`);
    }
    try {
      allow[kinds[0]].push(kinds[0] === 'pattern' ? new RegExp(source, 'g') : new RegExp(`^(?:${source})$`));
    } catch (error) {
      throw new Failure(`the allow list entry ${index + 1} is not a pattern: ${error.message}`);
    }
  }
  return allow;
}

/** The deny file: one entry on a line, matched in any case; `re:` marks a pattern, `#` a comment. */
function readDenyFile(path) {
  let text;
  try {
    text = readFileSync(path, 'utf8');
  } catch (error) {
    throw new Failure(`the deny file cannot be read: ${error.message}`);
  }
  const entries = [];
  for (const [index, raw] of text.split(/\r?\n/).entries()) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const source = line.startsWith('re:') ? line.slice(3) : line.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    try {
      entries.push(new RegExp(source, 'gi'));
    } catch (error) {
      throw new Failure(`the deny file line ${index + 1} is not a pattern: ${error.message}`);
    }
  }
  if (entries.length === 0) throw new Failure('the deny file has no entry');
  return entries;
}

/**
 * The e-mail addresses in a text, found from each `@` outwards, so that a
 * very long line costs no more than its length.
 */
function* addressesIn(text) {
  for (let at = text.indexOf('@'); at !== -1; at = text.indexOf('@', at + 1)) {
    let start = at;
    while (start > 0 && ADDRESS_NAME.test(text[start - 1])) start -= 1;
    if (start === at) continue;
    ADDRESS_HOST.lastIndex = at + 1;
    const host = ADDRESS_HOST.exec(text);
    if (host) yield { start, end: at + 1 + host[0].length };
  }
}

function createReader({ allow, deny }) {
  const findings = new Set();

  /** The text around a finding, short enough to print. A line that holds a secret is never printed. */
  function excerpt(text, index) {
    const secret = SECRET.exec(text);
    if (secret) return `${secret[0].slice(0, 8)}… (the rest of this line is not shown)`;
    const from = text.length > EXCERPT_LENGTH ? Math.max(0, index - 40) : 0;
    const cut = text.slice(from, from + EXCERPT_LENGTH).trim().replace(/\s+/g, ' ');
    return `${from > 0 ? '…' : ''}${cut}${from + EXCERPT_LENGTH < text.length ? '…' : ''}`;
  }

  /**
   * Reads one line of text that stands at `place`. An address is not read as
   * an e-mail address where the line is an identity, which has its own rule.
   */
  function readLine(text, place, { isIdentity = false } = {}) {
    const report = (rule, index) => findings.add(`${rule} ${place} ${excerpt(text, index)}`);

    const secret = SECRET.exec(text);
    if (secret) report('secret', secret.index);

    // A shape passes only where an allow entry covers the whole of it.
    let stretches;
    const allowed = (start, end) => {
      if (stretches === undefined) {
        stretches = [];
        for (const pattern of allow.pattern) {
          for (const match of text.matchAll(pattern)) {
            if (match[0] !== '') stretches.push([match.index, match.index + match[0].length]);
          }
        }
      }
      return stretches.some(([from, to]) => from <= start && to >= end);
    };
    for (const { rule, pattern } of SHAPES) {
      for (const match of text.matchAll(pattern)) {
        if (!allowed(match.index, match.index + match[0].length)) {
          report(rule, match.index);
          break;
        }
      }
    }
    if (!isIdentity) {
      for (const { start, end } of addressesIn(text)) {
        if (!allowed(start, end)) {
          report('email', start);
          break;
        }
      }
    }

    // No allow entry lets a denied name through.
    const spaced = text.trim().replace(/\s+/g, ' ');
    for (const pattern of deny) {
      const match = [...text.matchAll(pattern), ...spaced.matchAll(pattern)].find((found) => found[0] !== '');
      if (match) {
        report('deny', match.input === text ? match.index : 0);
        break;
      }
    }
  }

  /**
   * Reads lines that follow each other: each line by itself, and then all of
   * them as one text, with every run of spaces and line ends as one space, so
   * that a denied name of several words is found where a line wrap splits it.
   */
  function readLines(lines, placeOf) {
    lines.forEach((line, index) => readLine(line, placeOf(index)));
    if (deny.length === 0) return;

    let joined = '';
    const starts = [];
    lines.forEach((line, index) => {
      const piece = line.trim().replace(LINE_LEADER, '').replace(/\s+/g, ' ');
      if (piece === '') return;
      starts.push([joined.length, index]);
      joined += `${piece} `;
    });
    const lineAt = (offset) => {
      let line = 0;
      for (const [start, index] of starts) {
        if (start > offset) break;
        line = index;
      }
      return line;
    };
    for (const pattern of deny) {
      for (const match of joined.matchAll(pattern)) {
        if (match[0] === '') continue;
        const first = lineAt(match.index);
        if (first === lineAt(match.index + match[0].length - 1)) continue;
        const around = joined.slice(Math.max(0, match.index - 40), match.index + EXCERPT_LENGTH - 40);
        findings.add(`deny ${placeOf(first)} ${excerpt(around, 0)}`);
        break;
      }
    }
  }

  /** The name of a file, of a branch or of a tag. */
  function readName(name, place) {
    readLine(name, place);
  }

  /** An author, a committer or a tagger: the allow list has to name the whole of it. */
  function readIdentity(name, address, place) {
    const identity = `${name} <${address}>`;
    if (!allow.identity.some((pattern) => pattern.test(identity))) findings.add(`identity ${place} ${excerpt(identity, 0)}`);
    readLine(identity, place, { isIdentity: true });
  }

  /** A file that is not text, which the rules cannot read, is a finding, unless the allow list names its path. */
  function readBinary(path, place) {
    if (!allow.binary.some((pattern) => pattern.test(path))) findings.add(`binary ${place} ${path}`);
  }

  return { findings, readLines, readName, readIdentity, readBinary };
}

function createGit(root) {
  const run = (args) =>
    execFileSync('git', ['-c', 'core.quotePath=false', ...args], {
      cwd: root,
      encoding: 'utf8',
      maxBuffer: 1024 * 1024 * 1024,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  const git = (args) => {
    try {
      return run(args);
    } catch (error) {
      throw new Failure(`git could not be read (${args[0]}): ${String(error.stderr || error.message).trim()}`);
    }
  };
  /** The same, for a question that may have no answer. */
  git.orNothing = (args) => {
    try {
      return run(args);
    } catch {
      return undefined;
    }
  };
  return git;
}

/** Every tracked file: its name, and its content as it stands in the working tree. */
function readTree(root, git, reader) {
  const paths = git(['ls-files', '-z']).split('\0').filter(Boolean);
  for (const path of paths) {
    reader.readName(path, `${path}:0`);
    let content;
    try {
      const file = join(root, path);
      const stat = lstatSync(file);
      if (stat.isSymbolicLink()) content = readlinkSync(file);
      else if (stat.isFile()) content = readFileSync(file, 'utf8');
      else continue;
    } catch (error) {
      throw new Failure(`the tracked file ${path} cannot be read: ${error.message}`);
    }
    if (NOT_TEXT.test(content)) reader.readBinary(path, `${path}:0`);
    reader.readLines(content.split(/\r?\n/), (index) => `${path}:${index + 1}`);
  }
}

/** The path in the header line of a file's diff, `diff --git a/<path> b/<path>`. */
function pathOfHeader(rest) {
  const path = rest.slice(2, 2 + (rest.length - 5) / 2);
  return rest === `a/${path} b/${path}` ? path : rest;
}

/** Every commit of the range: who made it, its message, the lines it adds and the files it touches. */
function readRange(range, git, reader) {
  const fields = git([
    'rev-list',
    '--reverse',
    '--no-commit-header',
    '--format=%H%x00%an%x00%ae%x00%cn%x00%ce%x00%B%x00',
    range,
    '--',
  ]).split('\0');
  if (fields.length < 6) console.error(`check-public: the range ${range} holds no commit`);
  for (let i = 0; i + 5 < fields.length; i += 6) {
    const [id, authorName, authorAddress, committerName, committerAddress, message] = fields.slice(i, i + 6);
    const commit = id.trim();
    const label = commit.slice(0, 12);
    reader.readIdentity(authorName, authorAddress, `${label}:author`);
    reader.readIdentity(committerName, committerAddress, `${label}:committer`);
    reader.readLines(message.split(/\r?\n/), (index) => `${label}:${index + 1}`);

    // The diff against every parent, with no context lines. A hunk header says
    // how many lines the hunk removes and adds, which tells a line of content
    // from the header of the next file whatever the content is.
    const diff = git(['diff-tree', '-p', '-m', '-r', '--root', '--no-commit-id', '--no-renames', '--text', '-U0', commit]);
    let path;
    let binary = false;
    let removed = 0;
    let added = 0;
    let hunk = [];
    let firstLine = 0;
    const endHunk = () => {
      const [lines, from, file] = [hunk, firstLine, path];
      hunk = [];
      if (lines.length > 0) reader.readLines(lines, (index) => `${label}:${file}:${from + index}`);
    };
    for (const line of diff.split('\n')) {
      if (removed === 0 && added === 0) {
        endHunk();
        if (line.startsWith('diff --git ')) {
          path = pathOfHeader(line.slice('diff --git '.length));
          binary = false;
          reader.readName(path, `${label}:${path}:0`);
          continue;
        }
        const header = /^@@ -\d+(?:,(\d+))? \+(\d+)(?:,(\d+))? @@/.exec(line);
        if (header) {
          removed = header[1] === undefined ? 1 : Number(header[1]);
          added = header[3] === undefined ? 1 : Number(header[3]);
          firstLine = Number(header[2]);
        }
        continue;
      }
      if (line.startsWith('-')) {
        removed -= 1;
      } else if (line.startsWith('+')) {
        added -= 1;
        if (!binary && NOT_TEXT.test(line)) {
          binary = true;
          reader.readBinary(path, `${label}:${path}:0`);
        }
        hunk.push(line.slice(1).replace(/\r$/, ''));
      }
    }
    // git ends its output with a line end, so the loop has read the last
    // hunk already. This is for an output that does not.
    endHunk();
  }
}

/** The commit or tag a range ends at: `b` of `a..b`, or the one name it is. */
function endOfRange(range) {
  return range.slice(range.lastIndexOf('..') === -1 ? 0 : range.lastIndexOf('..') + 2) || 'HEAD';
}

/** An annotated tag, and any annotated tag it points at: its name, who made it, its message. */
function readTags(name, git, reader) {
  let id = git.orNothing(['rev-parse', '--verify', '--quiet', '--end-of-options', `${name}^{object}`])?.trim();
  while (id && git(['cat-file', '-t', id]).trim() === 'tag') {
    const text = git(['cat-file', 'tag', id]);
    const split = text.indexOf('\n\n');
    const headers = new Map(
      text
        .slice(0, split === -1 ? text.length : split)
        .split('\n')
        .map((line) => [line.slice(0, line.indexOf(' ')), line.slice(line.indexOf(' ') + 1)]),
    );
    const label = id.slice(0, 12);
    reader.readName(headers.get('tag') ?? '', `${label}:tag`);
    const tagger = /^(.*) <(.*)> \d+ [+-]\d+$/.exec(headers.get('tagger') ?? '');
    if (tagger) reader.readIdentity(tagger[1], tagger[2], `${label}:tagger`);
    else reader.readIdentity('', headers.get('tagger') ?? '', `${label}:tagger`);
    const message = split === -1 ? '' : text.slice(split + 2);
    reader.readLines(message.split(/\r?\n/), (index) => `${label}:${index + 1}`);
    id = headers.get('type') === 'tag' ? headers.get('object') : undefined;
  }
}

function main() {
  const options = parseArguments(process.argv.slice(2));
  const reader = createReader({
    allow: readAllowList(options.allowFile),
    deny: options.denyFile === undefined ? [] : readDenyFile(options.denyFile),
  });

  const root = createGit(process.cwd())(['rev-parse', '--show-toplevel']).trim();
  const git = createGit(root);
  if (options.tree) readTree(root, git, reader);
  if (options.range !== undefined) {
    readRange(options.range, git, reader);
    readTags(endOfRange(options.range), git, reader);
  }
  for (const ref of options.refs) {
    reader.readName(ref, `${ref}:ref`);
    readTags(ref, git, reader);
  }

  for (const finding of reader.findings) console.log(finding);
  if (reader.findings.size > 0) {
    console.error(`check-public: ${reader.findings.size} finding(s)`);
    return 1;
  }
  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  if (!(error instanceof Failure)) throw error;
  console.error(`check-public: ${error.message}`);
  process.exitCode = 1;
}
