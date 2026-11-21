import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { devNull, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./check-public.mjs', import.meta.url));

// Every planted text is put together from parts, so that this file passes the
// check it tests.
const glue = (...parts) => parts.join('');

const planted = {
  'twelve-digits': glue('1234', '5678', '9012'),
  'cloud-host': glue('https://abc.execute', '-api.us-east-1.amazon', 'aws.com'),
  'home-path': glue('/Us', 'ers/someone/x'),
  secret: glue('AKIA', 'ABCDEFGHIJKLMNOP'),
  email: glue('someone', '@corp.test'),
};

// Each test works on a git repository of its own, with nothing read from the
// machine's git configuration, a fixed identity and a fixed date.
const author = { name: 'Test Author', address: 'author@localhost' };
const committer = { name: 'Test Committer', address: 'committer@localhost' };
const env = {
  PATH: process.env.PATH,
  GIT_CONFIG_GLOBAL: devNull,
  GIT_CONFIG_NOSYSTEM: '1',
  GIT_AUTHOR_NAME: author.name,
  GIT_AUTHOR_EMAIL: author.address,
  GIT_AUTHOR_DATE: '2001-01-01T00:00:00Z',
  GIT_COMMITTER_NAME: committer.name,
  GIT_COMMITTER_EMAIL: committer.address,
  GIT_COMMITTER_DATE: '2001-01-01T00:00:00Z',
};

const made = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'check-public-'));
  made.push(dir);
  return dir;
}

function git(dir, args, extra = {}) {
  return execFileSync('git', args, {
    cwd: dir,
    env: { ...env, ...extra },
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

/** Writes the files (a null content removes one) and commits everything. Returns the commit. */
function commit(dir, files, message, extra = {}) {
  for (const [path, content] of Object.entries(files)) {
    if (content === null) {
      rmSync(join(dir, path));
    } else {
      mkdirSync(dirname(join(dir, path)), { recursive: true });
      writeFileSync(join(dir, path), content);
    }
  }
  git(dir, ['add', '--all', '--force']);
  git(dir, ['commit', '--quiet', '--allow-empty', '--message', message], extra);
  return git(dir, ['rev-parse', 'HEAD']);
}

function repo(files = { 'readme.txt': 'A plain line.\n' }) {
  const dir = folder();
  git(dir, ['init', '--quiet', '--initial-branch', 'main']);
  commit(dir, files, 'Start');
  return dir;
}

function denyFile(text) {
  const path = join(folder(), 'deny.txt');
  writeFileSync(path, text);
  return path;
}

/** An allow list that names the two test identities, and whatever a test adds. */
function allowFile(...entries) {
  const path = join(folder(), 'allow.json');
  const identities = [author, committer].map(({ name, address }) => ({
    identity: `${name} <${address}>`,
    reason: 'an identity of these tests',
  }));
  writeFileSync(path, JSON.stringify([...identities, ...entries]));
  return path;
}

function start(dir, args) {
  const child = spawnSync(process.execPath, [script, ...args], { cwd: dir, env, encoding: 'utf8' });
  expect(child.error, 'the check could not be started').toBeUndefined();
  expect(child.signal, 'the check was ended by a signal').toBeNull();
  return { status: child.status, signal: child.signal, out: child.stdout, err: child.stderr };
}

/** Runs the check with the allow list of the tests, unless the arguments give one. */
function check(dir, ...args) {
  return start(dir, args.includes('--allow-file') ? args : [...args, '--allow-file', allowFile()]);
}

/** Runs the check with the allow list of this repository. */
function checkWithOwnList(dir, ...args) {
  return start(dir, args);
}

const short = (id) => id.slice(0, 12);
const lines = (text) => text.trim().split('\n');

describe('the tree', () => {
  it('a clean tree passes', () => {
    const run = check(repo(), '--tree');
    expect(run.out).toBe('');
    expect(run.status).toBe(0);
  });

  it.each(Object.entries(planted))('the %s rule finds a planted line', (rule, text) => {
    const run = check(repo({ 'notes.txt': `first\nsee ${text} here\n` }), '--tree');
    expect(run.status).toBe(1);
    expect(lines(run.out)).toHaveLength(1);
    expect(run.out).toMatch(new RegExp(`^${rule} notes\\.txt:2 `));
  });

  it.each([
    ['cloud-host', glue('bucket.s3.amazon', 'aws.com')],
    ['cloud-host', glue('d111abcdef8.cloud', 'front.net')],
    ['cloud-host', glue('abc123.execute', '-api.eu-west-1')],
    ['cloud-host', glue('abc123.appsync', '-api.eu-west-1')],
    ['cloud-host', glue('pool.auth.eu-west-1.amazon', 'cognito.com')],
    ['cloud-host', glue('BUCKET.S3.AMAZON', 'AWS.COM')],
    ['home-path', glue('/Us', 'ers/')],
    ['home-path', glue('/ho', 'me/someone')],
    ['home-path', glue('C:', '\\Us', 'ers\\someone')],
    ['secret', glue('AKIA', '0123456789ABCDEF')],
    ['secret', glue('ASIA', '0123456789ABCDEF')],
    ['secret', glue('-----BEG', 'IN RSA PRIV', 'ATE KEY-----')],
    ['secret', glue('-----BEG', 'IN PRIV', 'ATE KEY-----')],
    ['secret', glue('sk_', 'live_', 'abc')],
    ['secret', glue('sk_', 'test_', 'abc')],
    ['secret', glue('pk_', 'live_', 'abc')],
    ['secret', glue('wh', 'sec_', 'abc')],
    ['secret', glue('gh', 'p_', 'a1'.repeat(18))],
    ['secret', glue('gh', 's_', 'a1'.repeat(18))],
    ['secret', glue('github', '_pat_', 'a1_'.repeat(8))],
    ['secret', glue('np', 'm_', 'a1'.repeat(18))],
  ])('every form a rule lists is found: %s %s', (rule, text) => {
    const run = check(repo({ 'notes.txt': `${text}\n` }), '--tree');
    expect(run.status).toBe(1);
    expect(run.out).toMatch(new RegExp(`^${rule} notes\\.txt:1 `));
  });

  it('a run of eleven or thirteen digits passes', () => {
    const run = check(repo({ 'notes.txt': `${glue('1234', '5678', '901')} and ${glue('1234', '5678', '90123')}\n` }), '--tree');
    expect(run.out).toBe('');
    expect(run.status).toBe(0);
  });

  it('a package at a version is not an address', () => {
    const run = check(repo({ 'notes.txt': 'installs some-package@1.2.3 and scope/name@v4\n' }), '--tree');
    expect(run.out).toBe('');
    expect(run.status).toBe(0);
  });

  it('a line that holds a secret is not printed', () => {
    const key = glue('sk_', 'live_', 'abc123def456');
    const run = check(repo({ 'notes.txt': `the key ${key} of ${planted.email}\n` }), '--tree');
    expect(run.status).toBe(1);
    expect(run.out).toMatch(/^secret notes\.txt:1 /m);
    expect(run.out).toMatch(/^email notes\.txt:1 /m);
    expect(run.out).not.toContain('abc123def456');
    expect(run.out).not.toContain(planted.email);
  });

  it('a finding far into a very long line is found, and printed with the text around it', () => {
    const filler = 'a'.repeat(500_000);
    const run = check(repo({ 'notes.txt': `${filler} ${planted.email} ${filler}\n` }), '--tree');
    expect(run.status).toBe(1);
    expect(run.out).toMatch(/^email notes\.txt:1 /);
    expect(run.out).toContain(planted.email);
    expect(run.out.length).toBeLessThan(400);
  });

  it('a file name is read', () => {
    const run = check(repo({ [glue('notes-', planted['twelve-digits'], '.txt')]: 'plain\n' }), '--tree');
    expect(run.status).toBe(1);
    expect(run.out).toMatch(/^twelve-digits notes-\d+\.txt:0 /);
  });

  it('the target of a link is read', () => {
    const dir = repo();
    symlinkSync(`${planted['home-path']}/notes.txt`, join(dir, 'link.txt'));
    commit(dir, {}, 'Add a link');

    const run = check(dir, '--tree');
    expect(run.status).toBe(1);
    expect(run.out).toMatch(/^home-path link\.txt:1 /);
  });

  it('a file that is not text is a finding, unless the allow list names its path', () => {
    const dir = repo({
      'art/logo.bin': Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x00, 0x01, 0x02]),
      'art/wide.txt': Buffer.from('plain words', 'utf16le'),
    });

    const run = check(dir, '--tree');
    expect(run.status).toBe(1);
    expect(lines(run.out)).toEqual(['binary art/logo.bin:0 art/logo.bin', 'binary art/wide.txt:0 art/wide.txt']);

    const named = allowFile({ binary: 'art/logo\\.bin', reason: 'a picture' });
    const rest = check(dir, '--tree', '--allow-file', named);
    expect(rest.status).toBe(1);
    expect(lines(rest.out)).toEqual(['binary art/wide.txt:0 art/wide.txt']);

    const part = allowFile({ binary: 'logo\\.bin', reason: 'a part of a path is not the path' });
    expect(lines(check(dir, '--tree', '--allow-file', part).out)).toHaveLength(2);
  });

  it('a file that is not UTF-8 is not text either, also where it holds no NUL byte', () => {
    // Bytes in the shape of a compressed stream, and a word in a one-byte encoding.
    const packed = Buffer.from([0x78, 0x9c, 0xcb, 0x48, 0xcd, 0xc9, 0xc9, 0x07, 0x62, 0x06, 0x2c, 0x02, 0x15]);
    const oneByte = Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]);
    expect(packed.includes(0) || oneByte.includes(0)).toBe(false);
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const added = commit(dir, { 'data/packed.bin': packed, 'data/word.txt': oneByte }, 'Add two files');

    const tree = check(dir, '--tree');
    expect(tree.status).toBe(1);
    expect(lines(tree.out)).toEqual(['binary data/packed.bin:0 data/packed.bin', 'binary data/word.txt:0 data/word.txt']);

    const range = check(dir, '--range', `${base}..HEAD`);
    expect(range.status).toBe(1);
    expect(lines(range.out)).toEqual([
      `binary ${short(added)}:data/packed.bin:0 data/packed.bin`,
      `binary ${short(added)}:data/word.txt:0 data/word.txt`,
    ]);

    const named = allowFile({ binary: 'data/.*', reason: 'two files that are not text' });
    expect(check(dir, '--tree', '--range', `${base}..HEAD`, '--allow-file', named).status).toBe(0);
  });

  it('a tracked file that is gone from the working tree exits 1', () => {
    const dir = repo({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
    rmSync(join(dir, 'b.txt'));

    const run = check(dir, '--tree');
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/the tracked file b\.txt cannot be read/);
  });

  it('outside a git repository it exits 1', () => {
    const run = check(folder(), '--tree');
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/git could not be read \(rev-parse\)/);
  });
});

describe('the allow list', () => {
  const pin = glue('abcdef', planted['twelve-digits'], 'abcdefabcdefabcdefabcd');
  const pinned = { pattern: '@[0-9a-f]{40}\\b', reason: 'a commit id that pins an action' };

  it('an entry lets through the shape it covers', () => {
    const dir = repo({ 'ci.yml': `uses: some/action@${pin} # v1\n` });

    const without = check(dir, '--tree');
    expect(without.status).toBe(1);
    expect(without.out).toMatch(/^twelve-digits ci\.yml:1 /);

    const run = check(dir, '--tree', '--allow-file', allowFile(pinned));
    expect(run.out).toBe('');
    expect(run.status).toBe(0);
  });

  it('an entry does not excuse another finding on the same line', () => {
    const dir = repo({ 'ci.yml': `uses: some/action@${pin} # ${planted['twelve-digits']}\n` });
    const run = check(dir, '--tree', '--allow-file', allowFile(pinned));
    expect(run.status).toBe(1);
    expect(run.out).toMatch(/^twelve-digits ci\.yml:1 /);
  });

  it('an entry lets through the address it covers, and no other', () => {
    const named = allowFile({ pattern: glue('Signed-off-by: A Bot <bot', '@corp\\.test>'), reason: 'a trailer' });
    const trailer = glue('Signed-off-by: A Bot <bot', '@corp.test>');

    const run = check(repo({ 'notes.txt': `${trailer}\n` }), '--tree', '--allow-file', named);
    expect(run.out).toBe('');
    expect(run.status).toBe(0);

    const other = check(repo({ 'notes.txt': `write to ${glue('bot', '@corp.test')}\n` }), '--tree', '--allow-file', named);
    expect(other.status).toBe(1);
    expect(other.out).toMatch(/^email notes\.txt:1 /);
  });

  it('no entry lets a secret through', () => {
    const key = glue('sk_', 'live_', 'abc123def456');
    const named = allowFile({ pattern: glue('sk_', 'live_', '\\w+'), reason: 'an entry that must not work' });
    const run = check(repo({ 'notes.txt': `${key}\n` }), '--tree', '--allow-file', named);
    expect(run.status).toBe(1);
    expect(run.out).toMatch(/^secret notes\.txt:1 /);
  });

  it('no entry hides a name the deny file lists', () => {
    const deny = denyFile('Blue Harbor\n');
    const named = allowFile(
      { pattern: 'Blue Harbor', reason: 'an entry that must not work' },
      { pattern: glue('crew', '@corp\\.test'), reason: 'an address on the same line' },
    );
    const dir = repo({ 'notes.txt': `Blue Harbor stands beside ${glue('crew', '@corp.test')}\n` });

    const run = check(dir, '--tree', '--deny-file', deny, '--allow-file', named);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toHaveLength(1);
    expect(run.out).toMatch(/^deny notes\.txt:1 /);
  });

  it.each([
    ['is not JSON', 'not a list', /the allow list cannot be read/],
    ['is not a list', '{}', /the allow list is not a list/],
    ['has an entry without a reason', '[{ "pattern": "x" }]', /entry 1 needs a reason/],
    ['has an entry with an empty reason', '[{ "pattern": "x", "reason": " " }]', /entry 1 needs a reason/],
    ['has an entry of no kind', '[{ "reason": "none" }]', /entry 1 needs a reason and one of/],
    ['has an entry of two kinds', '[{ "pattern": "x", "identity": "y", "reason": "two" }]', /entry 1 needs a reason and one of/],
    ['has a broken pattern', '[{ "pattern": "(", "reason": "broken" }]', /entry 1 is not a pattern/],
  ])('a list that %s exits 1', (_what, text, message) => {
    const path = join(folder(), 'allow.json');
    writeFileSync(path, text);
    const run = check(repo(), '--tree', '--allow-file', path);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(message);
  });

  it('a missing list exits 1', () => {
    const run = check(repo(), '--tree', '--allow-file', join(folder(), 'no-such-file.json'));
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/the allow list cannot be read/);
  });
});

describe('a range of commits', () => {
  it('a line added in one commit and removed in the next is still found by --range', () => {
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const added = commit(dir, { 'a.txt': `one\n${planted['home-path']}\n` }, 'Add a line');
    commit(dir, { 'a.txt': 'one\n' }, 'Remove it');

    expect(check(dir, '--tree').status).toBe(0);

    const run = check(dir, '--range', `${base}..HEAD`);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toHaveLength(1);
    expect(run.out).toContain(`home-path ${short(added)}:a.txt:2 `);
  });

  it('a commit message and an author e-mail are read', () => {
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const told = commit(dir, { 'a.txt': 'two\n' }, `Change a\n\nThe third line names ${planted['home-path']} here.`);
    const authored = commit(dir, { 'a.txt': 'three\n' }, 'Change a again', { GIT_AUTHOR_EMAIL: planted.email });
    const committed = commit(dir, { 'a.txt': 'four\n' }, 'Change a once more', { GIT_COMMITTER_EMAIL: planted.email });

    const run = check(dir, '--range', `${base}..HEAD`);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toHaveLength(3);
    expect(run.out).toContain(`home-path ${short(told)}:3 `);
    expect(run.out).toContain(`identity ${short(authored)}:author `);
    expect(run.out).toContain(`identity ${short(committed)}:committer `);
  });

  it.each([
    ['an address without a dot', author.name, 'colleague@workstation'],
    ['an address that ends in a bracket', author.name, 'colleague@[10.0.0.1]'],
    ['an address with no at sign', author.name, 'colleague'],
    ['an address the list does not name', author.name, planted.email],
    ['a listed address with more in front', author.name, `x${author.address}`],
    ['a listed address with more behind', author.name, `${author.address}.example`],
    ['another name under a listed address', 'Somebody Else', author.address],
  ])('an author with %s is refused', (_what, name, address) => {
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const changed = commit(dir, { 'a.txt': 'two\n' }, 'Change a', { GIT_AUTHOR_NAME: name, GIT_AUTHOR_EMAIL: address });

    const run = check(dir, '--range', `${base}..HEAD`);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toEqual([`identity ${short(changed)}:author ${name} <${address}>`]);
  });

  it.each([
    ['the front', `${author.name} <author@local`],
    ['the back', `Author <${author.address}>`],
  ])('an entry that names only %s of an identity names nobody', (_what, part) => {
    const path = join(folder(), 'allow.json');
    const entries = [
      { identity: part, reason: 'a part of an identity' },
      { identity: `${committer.name} <${committer.address}>`, reason: 'the committer of these tests' },
    ];
    writeFileSync(path, JSON.stringify(entries));
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const changed = commit(dir, { 'a.txt': 'two\n' }, 'Change a');

    const run = check(dir, '--range', `${base}..HEAD`, '--allow-file', path);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toEqual([`identity ${short(changed)}:author ${author.name} <${author.address}>`]);
  });

  it('a name the deny file lists is found in an author', () => {
    const deny = denyFile('Harbor\n');
    const named = allowFile({ identity: 'Harbor Master <author@localhost>', reason: 'a listed identity' });
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const changed = commit(dir, { 'a.txt': 'two\n' }, 'Change a', { GIT_AUTHOR_NAME: 'Harbor Master' });

    const run = check(dir, '--range', `${base}..HEAD`, '--allow-file', named, '--deny-file', deny);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toEqual([`deny ${short(changed)}:author Harbor Master <author@localhost>`]);
  });

  it('the allow list of this repository names the dependency bot and the site, and nobody else', () => {
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const bump = 'Bump something from 1.0.0 to 1.0.1\n\nSigned-off-by: dependabot[bot] <support@github.com>';
    const bumped = commit(dir, { 'a.txt': 'two\n' }, bump, {
      GIT_AUTHOR_NAME: 'dependabot[bot]',
      GIT_AUTHOR_EMAIL: '49699333+dependabot[bot]@users.noreply.github.com',
      GIT_COMMITTER_NAME: 'GitHub',
      GIT_COMMITTER_EMAIL: glue('noreply', '@github.com'),
    });

    const own = checkWithOwnList(dir, '--range', `${base}..HEAD`);
    expect(own.out).toBe('');
    expect(own.status).toBe(0);

    // A list that does not name them refuses the same commit, three times over.
    const other = check(dir, '--range', `${base}..HEAD`);
    expect(other.status).toBe(1);
    expect(lines(other.out).map((line) => line.split(' ').slice(0, 2).join(' '))).toEqual([
      `identity ${short(bumped)}:author`,
      `identity ${short(bumped)}:committer`,
      `email ${short(bumped)}:3`,
    ]);

    // And the identities of these tests are not in the list of this repository.
    const mine = commit(dir, { 'a.txt': 'three\n' }, 'Change a');
    const refused = checkWithOwnList(dir, '--range', `${bumped}..HEAD`);
    expect(refused.status).toBe(1);
    expect(refused.out).toContain(`identity ${short(mine)}:author `);
    expect(refused.out).toContain(`identity ${short(mine)}:committer `);
  });

  it('the name of a file a commit adds is read, also when the file is gone again', () => {
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const name = glue('notes-', planted['twelve-digits'], '.txt');
    const added = commit(dir, { [name]: '' }, 'Add notes');
    commit(dir, { [name]: null }, 'Remove notes');

    expect(check(dir, '--tree').status).toBe(0);

    const run = check(dir, '--range', `${base}..HEAD`);
    expect(run.status).toBe(1);
    expect(run.out).toContain(`twelve-digits ${short(added)}:${name}:0 `);
  });

  it('a line that only a merge adds is read, once', () => {
    const dir = repo({ 'a.txt': 'one\n', 'b.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    git(dir, ['checkout', '--quiet', '-b', 'side']);
    commit(dir, { 'a.txt': 'two\n' }, 'Change a');
    git(dir, ['checkout', '--quiet', 'main']);
    commit(dir, { 'b.txt': 'two\n' }, 'Change b');
    git(dir, ['merge', '--quiet', '--no-ff', '--no-commit', 'side']);
    const merged = commit(dir, { 'c.txt': `${planted['home-path']}\n` }, 'Merge side');

    const run = check(dir, '--range', `${base}..HEAD`);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toHaveLength(1);
    expect(run.out).toContain(`home-path ${short(merged)}:c.txt:1 `);
  });

  it('a file that is not text is a finding in the commit that adds it, and what can be read of it is read', () => {
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const added = commit(dir, { 'blob.bin': `\0\0\n${planted['home-path']}\n` }, 'Add a blob');
    commit(dir, { 'blob.bin': null }, 'Remove the blob');

    const run = check(dir, '--range', `${base}..HEAD`);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toEqual([
      `binary ${short(added)}:blob.bin:0 blob.bin`,
      `home-path ${short(added)}:blob.bin:2 ${planted['home-path']}`,
    ]);

    const named = allowFile({ binary: 'blob\\.bin', reason: 'a blob' });
    const rest = check(dir, '--range', `${base}..HEAD`, '--allow-file', named);
    expect(lines(rest.out)).toEqual([`home-path ${short(added)}:blob.bin:2 ${planted['home-path']}`]);
  });

  it('a range that is one commit reads the whole history down to the first commit', () => {
    const dir = repo({ 'a.txt': `${planted['home-path']}\n` });
    const first = git(dir, ['rev-parse', 'HEAD']);
    commit(dir, { 'a.txt': 'one\n' }, 'Clean a');

    const run = check(dir, '--range', 'HEAD');
    expect(run.status).toBe(1);
    expect(run.out).toContain(`home-path ${short(first)}:a.txt:1 `);
  });

  it('a clean range passes, and the commits before it are not read', () => {
    const dir = repo({ 'a.txt': `${planted['home-path']}\n` });
    const cleaned = commit(dir, { 'a.txt': 'one\n' }, 'Clean a');
    commit(dir, { 'a.txt': 'two\n' }, 'Change a');

    const run = check(dir, '--range', `${cleaned}..HEAD`);
    expect(run.out).toBe('');
    expect(run.err).toBe('');
    expect(run.status).toBe(0);
  });

  it('a range that holds no commit says so', () => {
    const run = check(repo(), '--range', 'HEAD..HEAD');
    expect(run.out).toBe('');
    expect(run.err).toMatch(/the range HEAD\.\.HEAD holds no commit/);
    expect(run.status).toBe(0);
  });

  it('a range that git cannot read exits 1', () => {
    const run = check(repo(), '--range', 'no-such-branch..HEAD');
    expect(run.status).toBe(1);
    expect(run.out).toBe('');
    expect(run.err).toMatch(/git could not be read \(rev-list\)/);
  });
});

describe('the name of a branch or a tag', () => {
  it('a name is read', () => {
    const deny = denyFile('blue-harbor\n');
    const dir = repo();

    expect(check(dir, '--ref', 'refs/heads/blue-harbor-fix').status).toBe(0);

    const denied = check(dir, '--ref', 'refs/heads/Blue-Harbor-fix', '--deny-file', deny);
    expect(denied.status).toBe(1);
    expect(lines(denied.out)).toEqual(['deny refs/heads/Blue-Harbor-fix:ref refs/heads/Blue-Harbor-fix']);

    const name = glue('refs/tags/build-', planted['twelve-digits']);
    const shaped = check(dir, '--ref', name, '--ref', 'refs/heads/main');
    expect(shaped.status).toBe(1);
    expect(lines(shaped.out)).toEqual([`twelve-digits ${name}:ref ${name}`]);
  });

  it('a tag that is only a name adds nothing to read', () => {
    const dir = repo();
    git(dir, ['tag', 'light']);
    const run = check(dir, '--ref', 'refs/tags/light');
    expect(run.out).toBe('');
    expect(run.status).toBe(0);
  });

  it('the maker and the message of an annotated tag are read, by its name and at the end of a range', () => {
    const dir = repo();
    git(dir, ['tag', '--annotate', 'v1', '--message', `First\n\nBuilt at ${planted['home-path']}`], {
      GIT_COMMITTER_NAME: 'Somebody Else',
    });
    const tag = git(dir, ['rev-parse', 'refs/tags/v1']);
    const expected = [
      `identity ${short(tag)}:tagger Somebody Else <${committer.address}>`,
      `home-path ${short(tag)}:3 Built at ${planted['home-path']}`,
    ];

    const named = check(dir, '--ref', 'refs/tags/v1');
    expect(named.status).toBe(1);
    expect(lines(named.out)).toEqual(expected);

    const ranged = check(dir, '--range', `HEAD..${tag}`);
    expect(ranged.status).toBe(1);
    expect(lines(ranged.out)).toEqual(expected);
  });

  it('a clean annotated tag passes, and a tag of a tag is read through', () => {
    const dir = repo();
    git(dir, ['tag', '--annotate', 'v1', '--message', 'First']);
    expect(check(dir, '--ref', 'refs/tags/v1').status).toBe(0);

    git(dir, ['tag', '--annotate', 'inner', '--message', `Built at ${planted['home-path']}`]);
    git(dir, ['tag', '--annotate', 'outer', '--message', 'Around', 'refs/tags/inner']);
    const inner = git(dir, ['rev-parse', 'refs/tags/inner']);

    const run = check(dir, '--ref', 'refs/tags/outer');
    expect(run.status).toBe(1);
    expect(lines(run.out)).toEqual([`home-path ${short(inner)}:1 Built at ${planted['home-path']}`]);
  });

  it('the name a tag carries inside is read', () => {
    const deny = denyFile('blue-harbor\n');
    const dir = repo();
    git(dir, ['tag', '--annotate', 'blue-harbor-1', '--message', 'First']);
    const tag = git(dir, ['rev-parse', 'refs/tags/blue-harbor-1']);

    const run = check(dir, '--range', tag, '--deny-file', deny);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toEqual([`deny ${short(tag)}:tag blue-harbor-1`]);
  });
});

describe('the deny file', () => {
  it('a deny file entry is matched in any case and in a file name', () => {
    const deny = denyFile('# a comment line\n\nLanternfish\n');
    const dir = repo({ 'a.txt': 'it uses lanternfish here\n', 'docs/LANTERNFISH-notes.md': 'plain\n' });

    expect(check(dir, '--tree').status).toBe(0);

    const run = check(dir, '--tree', '--deny-file', deny);
    expect(run.status).toBe(1);
    expect(lines(run.out)).toHaveLength(2);
    expect(run.out).toMatch(/^deny a\.txt:1 /m);
    expect(run.out).toMatch(/^deny docs\/LANTERNFISH-notes\.md:0 /m);
  });

  it('an entry is read as plain text unless it is marked as a pattern', () => {
    const deny = denyFile('a.b\nre:queue-(dev|prod)-\n');

    const plain = check(repo({ 'a.txt': 'axb and queue-test-1\n' }), '--tree', '--deny-file', deny);
    expect(plain.out).toBe('');
    expect(plain.status).toBe(0);

    const found = check(repo({ 'a.txt': 'plain\nA.B\nQueue-Prod-1\n' }), '--tree', '--deny-file', deny);
    expect(found.status).toBe(1);
    expect(found.out).toMatch(/^deny a\.txt:2 /m);
    expect(found.out).toMatch(/^deny a\.txt:3 /m);
  });

  it('a deny file entry is matched in a commit of a range', () => {
    const deny = denyFile('Lanternfish\n');
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const told = commit(dir, { 'a.txt': 'two\n' }, 'Mention lanternfish');

    expect(check(dir, '--range', `${base}..HEAD`).status).toBe(0);

    const run = check(dir, '--range', `${base}..HEAD`, '--deny-file', deny);
    expect(run.status).toBe(1);
    expect(run.out).toContain(`deny ${short(told)}:1 `);
  });

  it('an entry of several words is found where the words are spread apart or a line wrap splits them', () => {
    const deny = denyFile('Blue Harbor\n');
    const dir = repo({
      'spread.txt': 'the words Blue \t Harbor with a gap\n',
      'wrapped.md': 'The first line ends in Blue\nHarbor starts the second.\n',
      'wrapped.ts': 'const a = 1;\n  // A comment that ends in Blue\n  // Harbor on its next line.\n',
      'apart.txt': 'Blue\n\nand, two lines on, a\nHarbor\n',
    });

    expect(check(dir, '--tree').status).toBe(0);

    const run = check(dir, '--tree', '--deny-file', deny);
    expect(run.status).toBe(1);
    expect(lines(run.out).map((line) => line.split(' ').slice(0, 2).join(' '))).toEqual([
      'deny spread.txt:1',
      'deny wrapped.md:1',
      'deny wrapped.ts:2',
    ]);
  });

  it('an entry of several words is found across a line wrap in a commit message and in the lines a commit adds', () => {
    const deny = denyFile('Blue Harbor\n');
    const dir = repo({ 'a.txt': 'one\n' });
    const base = git(dir, ['rev-parse', 'HEAD']);
    const told = commit(dir, { 'a.txt': 'two\n' }, 'Change a\n\nThe second paragraph ends in Blue\nHarbor on its next line.');
    const added = commit(dir, { 'a.txt': 'two\nBlue\nHarbor\n' }, 'Change a again');
    commit(dir, { 'a.txt': 'two\n' }, 'Take it out');

    const run = check(dir, '--range', `${base}..HEAD`, '--deny-file', deny);
    expect(run.status).toBe(1);
    expect(lines(run.out).map((line) => line.split(' ').slice(0, 2).join(' '))).toEqual([
      `deny ${short(told)}:3`,
      `deny ${short(added)}:a.txt:2`,
    ]);
  });

  it('a missing deny file given by --deny-file exits 1', () => {
    const dir = repo();
    expect(check(dir, '--tree').status).toBe(0);

    const run = check(dir, '--tree', '--deny-file', join(folder(), 'no-such-file.txt'));
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/the deny file cannot be read/);
  });

  it('a deny file with no entry exits 1', () => {
    const run = check(repo(), '--tree', '--deny-file', denyFile('# only a comment\n\n'));
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/the deny file has no entry/);
  });

  it('a deny file with a broken pattern exits 1', () => {
    const run = check(repo(), '--tree', '--deny-file', denyFile('Lanternfish\nre:(unclosed\n'));
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/deny file line 2 is not a pattern/);
  });
});

describe('the command line', () => {
  it('without --tree, --range or --ref it exits 1', () => {
    const run = check(repo());
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/give --tree, --range or --ref/);
  });

  it('an option it does not know exits 1', () => {
    const run = check(repo(), '--tree', '--quiet');
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/unknown option --quiet/);
  });

  it('an option without its value exits 1', () => {
    const run = start(repo(), ['--tree', '--deny-file']);
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/--deny-file needs a value/);
  });

  it('a range that starts with a dash is refused', () => {
    const run = check(repo(), '--range', '--all');
    expect(run.status).toBe(1);
    expect(run.err).toMatch(/--range does not take --all/);
  });
});
