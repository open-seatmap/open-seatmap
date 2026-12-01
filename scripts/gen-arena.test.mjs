import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';

const script = fileURLToPath(new URL('./gen-arena.mjs', import.meta.url));
const pin = JSON.parse(readFileSync(new URL('../src/samples/arena.pin.json', import.meta.url), 'utf8'));

const made = [];

afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function folder() {
  const dir = mkdtempSync(join(tmpdir(), 'gen-arena-'));
  made.push(dir);
  return dir;
}

const run = (...args) => {
  const result = spawnSync(process.execPath, [script, ...args], { encoding: 'utf8' });
  return { status: result.status, out: result.stdout, err: result.stderr };
};

describe('gen-arena', () => {
  it('writes the sample arena, in the bytes whose SHA-256 is pinned', { timeout: 60_000 }, () => {
    const out = join(folder(), 'deeper', 'arena.chart.json');
    expect(run('--out', out)).toEqual({ status: 0, out: '', err: '' });
    const bytes = readFileSync(out);
    expect(bytes.length).toBe(pin.bytes);
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(pin.sha256);
  });

  it('writes nothing when the sample is not the pinned one', { timeout: 60_000 }, () => {
    const dir = folder();
    const out = join(dir, 'arena.chart.json');
    for (const wrong of [{ ...pin, sha256: pin.sha256.replace(/^./, (c) => (c === '0' ? '1' : '0')) }, { ...pin, bytes: pin.bytes + 1 }]) {
      const pinFile = join(dir, 'pin.json');
      writeFileSync(pinFile, JSON.stringify(wrong));
      const result = run('--out', out, '--pin', pinFile);
      expect(result.status).toBe(1);
      expect(result.err).toMatch(/not the pinned one/);
      // The likelier cause of a difference is another processor, so the message names it.
      expect(result.err).toContain(`${process.platform} ${process.arch}`);
      expect(existsSync(out)).toBe(false);
    }
  });

  it('needs to be told where to write: without --out it says how it is used, and writes nothing anywhere', () => {
    for (const args of [[], ['--pin', fileURLToPath(new URL('../src/samples/arena.pin.json', import.meta.url))]]) {
      const result = run(...args);
      expect(result.status).toBe(1);
      expect(result.out).toBe('');
      expect(result.err).toContain('--out needs a file');
      expect(result.err).toMatch(/usage: node scripts\/gen-arena\.mjs --out <file> \[--pin <file>\]/);
    }
    // The folder a default once named, `site/public/samples`, is not made. `site` is the demonstration pages, which
    // have no `public` folder.
    expect(existsSync(fileURLToPath(new URL('../site/public', import.meta.url)))).toBe(false);
  });

  it('refuses an option it does not know, and writes nothing', () => {
    const out = join(folder(), 'arena.chart.json');
    const result = run('--out', out, '--fast');
    expect(result.status).toBe(1);
    expect(result.err).toMatch(/usage/);
    expect(existsSync(out)).toBe(false);
    for (const option of ['--out', '--pin']) {
      const lacking = run(option);
      expect(lacking.status).toBe(1);
      expect(lacking.err).toContain(`${option} needs a file`);
    }
  });
});
