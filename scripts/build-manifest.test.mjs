import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFileSync, cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./build-manifest.mjs', import.meta.url));
const root = fileURLToPath(new URL('../', import.meta.url));
const SPEC = fileURLToPath(new URL('../spec/v1/', import.meta.url));

const made = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** A copy of spec/v1 in a folder of its own, under another name than `v1`. */
function copy(name = 'copy') {
  const parent = mkdtempSync(join(tmpdir(), 'build-manifest-'));
  made.push(parent);
  const dir = join(parent, name);
  cpSync(SPEC, dir, { recursive: true });
  return dir;
}

function run(dir, ...args) {
  const result = spawnSync(process.execPath, [script, '--dir', dir, ...args], { encoding: 'utf8' });
  return { status: result.status, out: result.stdout, err: result.stderr };
}

/** Every file under a folder, as a path with `/`, found without the script. */
function filesOf(dir, prefix = '') {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) =>
    entry.isDirectory() ? filesOf(join(dir, entry.name), `${prefix}${entry.name}/`) : [`${prefix}${entry.name}`],
  );
}

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex');
const manifestOf = (dir) => JSON.parse(readFileSync(join(dir, 'MANIFEST.json'), 'utf8'));

describe('writing the manifest', () => {
  it('a fresh manifest passes', () => {
    const dir = copy();
    rmSync(join(dir, 'MANIFEST.json'), { force: true });
    expect(run(dir, '--check').status).toBe(1);

    const written = run(dir);
    expect(written).toEqual({ status: 0, out: '', err: '' });
    expect(run(dir, '--check')).toEqual({ status: 0, out: '', err: '' });
  });

  it('it lists every file of the folder but itself, with the SHA-256 of its bytes', () => {
    const dir = copy();
    mkdirSync(join(dir, 'deep', 'deeper'), { recursive: true });
    writeFileSync(join(dir, 'deep', 'deeper', 'MANIFEST.json'), 'only the one at the top is the manifest\n');
    expect(run(dir).status).toBe(0);

    const manifest = manifestOf(dir);
    const expected = filesOf(dir).filter((path) => path !== 'MANIFEST.json');
    expect(Object.keys(manifest)).toEqual(['spec', 'files']);
    expect(Object.keys(manifest.files).sort()).toEqual([...expected].sort());
    expect(Object.keys(manifest.files)).toContain('deep/deeper/MANIFEST.json');
    expect(Object.keys(manifest.files)).toContain('samples/invalid/bytes-utf-16.chart.json');
    expect(Object.keys(manifest.files)).not.toContain('MANIFEST.json');
    for (const [path, hash] of Object.entries(manifest.files)) expect(hash, path).toBe(sha256(join(dir, path)));
    // More than a hundred files, and each has a hash of its own form.
    expect(expected.length).toBeGreaterThan(100);
    for (const hash of Object.values(manifest.files)) expect(hash).toMatch(/^[0-9a-f]{64}$/);
  });

  it('it has one form: the paths in order, two spaces of indent, one line end at the end', () => {
    const dir = copy();
    expect(run(dir).status).toBe(0);
    const text = readFileSync(join(dir, 'MANIFEST.json'), 'utf8');
    const manifest = JSON.parse(text);
    const paths = Object.keys(manifest.files);
    expect(paths).toEqual([...paths].sort((a, b) => Buffer.compare(Buffer.from(a), Buffer.from(b))));
    expect(text).toBe(`${JSON.stringify(manifest, null, 2)}\n`);
    expect(text.includes('\r')).toBe(false);
  });

  it('it is the same wherever the folder stands and whenever it is written', () => {
    const first = copy('one');
    const second = copy('another-name');
    expect(run(first).status).toBe(0);
    expect(run(second).status).toBe(0);
    const text = readFileSync(join(first, 'MANIFEST.json'), 'utf8');
    expect(readFileSync(join(second, 'MANIFEST.json'), 'utf8')).toBe(text);
    // No path of the machine and no date: only the version, the paths from the folder and the hashes.
    expect(text).not.toContain(tmpdir());
    expect(text).not.toContain('build-manifest-');
    expect(text).not.toMatch(/\d{4}-\d{2}-\d{2}/);
    expect(Object.keys(JSON.parse(text).files).every((path) => /^[A-Za-z0-9._-]+(\/[A-Za-z0-9._-]+)*$/.test(path))).toBe(true);
  });

  it('its version is the one SPEC.md states', () => {
    const dir = copy();
    expect(run(dir).status).toBe(0);
    const stated = /^Specification version (\d+\.\d+\.\d+)\.$/m.exec(readFileSync(join(dir, 'SPEC.md'), 'utf8'));
    expect(manifestOf(dir).spec).toBe(stated?.[1]);

    writeFileSync(join(dir, 'SPEC.md'), 'A specification that states no version.\n');
    const run2 = run(dir);
    expect(run2.status).toBe(1);
    expect(run2.err).toContain('SPEC.md states no specification version');
  });

  it('it refuses a path that is not plain, and a link', () => {
    const spaced = copy();
    writeFileSync(join(spaced, 'two words.txt'), 'x\n');
    const first = run(spaced);
    expect(first.status).toBe(1);
    expect(first.err).toContain('two words.txt');

    const linked = copy();
    symlinkSync(join(linked, 'SPEC.md'), join(linked, 'link.md'));
    const second = run(linked);
    expect(second.status).toBe(1);
    expect(second.err).toContain('link.md');
    expect(run(linked, '--check').status).toBe(1);
  });
});

describe('checking the manifest', () => {
  /** A copy with a manifest that is right for it. */
  function fresh() {
    const dir = copy();
    expect(run(dir).status).toBe(0);
    return dir;
  }

  it('a changed byte exits 1', () => {
    const dir = fresh();
    appendFileSync(join(dir, 'ceilings.json'), ' ');
    const text = fresh();
    const raw = join(text, 'samples', 'invalid', 'bytes-not-utf8.chart.json');
    const bytes = readFileSync(raw);
    bytes[bytes.length - 2] ^= 1;
    writeFileSync(raw, bytes);

    expect(run(dir, '--check')).toEqual({ status: 1, out: 'changed ceilings.json\n', err: expect.stringContaining('1 difference') });
    expect(run(text, '--check')).toEqual({ status: 1, out: 'changed samples/invalid/bytes-not-utf8.chart.json\n', err: expect.stringContaining('1 difference') });
  });

  it('a line end rewritten in a text file is a changed byte', () => {
    const dir = fresh();
    const path = join(dir, 'text.json');
    writeFileSync(path, readFileSync(path, 'utf8').replace(/\n/g, '\r\n'));
    expect(run(dir, '--check').out).toBe('changed text.json\n');
  });

  it('a missing file exits 1', () => {
    const dir = fresh();
    rmSync(join(dir, 'samples', 'club-12.chart.json'));
    expect(run(dir, '--check')).toEqual({ status: 1, out: 'missing samples/club-12.chart.json\n', err: expect.stringContaining('1 difference') });
  });

  it('an unlisted file exits 1', () => {
    const dir = fresh();
    writeFileSync(join(dir, 'notes.txt'), '');
    mkdirSync(join(dir, 'samples', 'more'));
    writeFileSync(join(dir, 'samples', 'more', 'extra.chart.json'), '{}\n');
    expect(run(dir, '--check')).toEqual({
      status: 1,
      out: 'unlisted notes.txt\nunlisted samples/more/extra.chart.json\n',
      err: expect.stringContaining('2 differences'),
    });
  });

  it('a file changed, one missing and one unlisted are all reported', () => {
    const dir = fresh();
    appendFileSync(join(dir, 'SPEC.md'), '\n');
    rmSync(join(dir, 'text.json'));
    writeFileSync(join(dir, 'zz.json'), '{}\n');
    expect(run(dir, '--check').out).toBe('changed SPEC.md\nmissing text.json\nunlisted zz.json\n');
  });

  it('a manifest for another specification version exits 1', () => {
    const dir = fresh();
    const path = join(dir, 'MANIFEST.json');
    writeFileSync(path, readFileSync(path, 'utf8').replace(/"spec": "\d+\.\d+\.\d+"/, '"spec": "9.9.9"'));
    expect(run(dir, '--check')).toEqual({ status: 1, out: expect.stringMatching(/^version /), err: expect.stringContaining('1 difference') });
  });

  it('a manifest with the right hashes in another form exits 1, because its own hash is recorded by whoever copies the folder', () => {
    const dir = fresh();
    const path = join(dir, 'MANIFEST.json');
    writeFileSync(path, JSON.stringify(manifestOf(dir)));
    expect(run(dir, '--check')).toEqual({ status: 1, out: 'form MANIFEST.json\n', err: expect.stringContaining('1 difference') });
  });

  it('a manifest that is missing or is not a manifest exits 1', () => {
    const gone = fresh();
    rmSync(join(gone, 'MANIFEST.json'));
    expect(run(gone, '--check').status).toBe(1);

    for (const text of ['not json', '[]', '{"spec":"1.0.0"}', '{"spec":"1.0.0","files":{"SPEC.md":7}}', 'null']) {
      const dir = fresh();
      writeFileSync(join(dir, 'MANIFEST.json'), text);
      const result = run(dir, '--check');
      expect(result.status, text).toBe(1);
      expect(result.err, text).toContain('MANIFEST.json');
    }
  });

  it('checking writes nothing', () => {
    const dir = fresh();
    const before = readFileSync(join(dir, 'MANIFEST.json'));
    appendFileSync(join(dir, 'SPEC.md'), '\n');
    expect(run(dir, '--check').status).toBe(1);
    expect(readFileSync(join(dir, 'MANIFEST.json')).equals(before)).toBe(true);
  });

  it('an option it does not know exits 1 and writes nothing', () => {
    const dir = copy();
    rmSync(join(dir, 'MANIFEST.json'), { force: true });
    const result = run(dir, '--chek');
    expect(result.status).toBe(1);
    expect(result.err).toContain('usage:');
    expect(existsSync(join(dir, 'MANIFEST.json'))).toBe(false);
  });
});

describe('the manifest of this repository', () => {
  it('is current: every file of spec/v1 is listed with the hash of its bytes, and nothing else is', () => {
    const result = spawnSync(process.execPath, [script, '--check'], { encoding: 'utf8', cwd: tmpdir() });
    expect({ status: result.status, out: result.stdout, err: result.stderr }).toEqual({ status: 0, out: '', err: '' });
  });

  it('names the version the code implements', async () => {
    const { SPEC_VERSION } = await import('../src/format/model.ts');
    expect(manifestOf(SPEC).spec).toBe(SPEC_VERSION);
  });

  it('lists the files git holds for spec/v1, so that what is hashed is what is committed', () => {
    let tracked;
    try {
      // What is committed or about to be: tracked files, and new ones that no ignore rule leaves out.
      tracked = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-files', '-z', '--cached', '--others', '--exclude-standard', '--', 'spec/v1'], {
        cwd: root,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'ignore'],
      });
    } catch {
      return; // not a clone: a packed copy has no history to compare with
    }
    const paths = tracked
      .split('\0')
      .filter(Boolean)
      .map((path) => path.slice('spec/v1/'.length))
      .filter((path) => path !== 'MANIFEST.json');
    expect(Object.keys(manifestOf(SPEC).files).sort()).toEqual(paths.sort());
  });
});
