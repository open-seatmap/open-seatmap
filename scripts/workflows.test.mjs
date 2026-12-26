// The two workflows that publish: the site (pages.yml) and a release
// (release.yml). Neither runs on a push to a working branch such as `v0.1`:
// the site is deployed from `main` alone, or by hand, and a release is made
// from a tag `v*` alone, as a draft that a maintainer publishes. Neither
// publishes anything to the npm registry. GitHub reads a workflow's triggers
// from its `on:` block, which is held here as text, line for line, so that
// no other trigger can be added without this test saying so. And the limit of
// the browser tests' job in ci.yml, the workflow of every push.

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const workflow = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), 'utf8');

/** The `on:` block of a workflow: its line and the lines under it, up to the next key of the top level. */
function triggersOf(text) {
  const lines = text.split('\n');
  const start = lines.findIndex((line) => /^on:/.test(line));
  if (start === -1) throw new Error('no on: block');
  const end = lines.findIndex((line, index) => index > start && /^[A-Za-z]/.test(line));
  return lines
    .slice(start, end === -1 ? undefined : end)
    .map((line) => line.replace(/\s+#.*$/, '').trimEnd())
    .filter((line) => line.trim() !== '' && !/^\s*#/.test(line))
    .join('\n');
}

/**
 * Every `permissions:` block of a workflow, where it stands (`workflow` at the
 * top level, else the job it is in) and what it grants, line by line.
 */
function permissionsOf(text) {
  const blocks = [];
  let job = 'workflow';
  const lines = text.split('\n');
  lines.forEach((line, index) => {
    const named = /^ {2}([\w-]+):$/.exec(line);
    if (named !== null && lines.slice(0, index).some((before) => before === 'jobs:')) job = named[1];
    const block = /^( *)permissions:\s*(.*)$/.exec(line);
    if (block === null) return;
    const grants = [];
    if (block[2] !== '' && !block[2].startsWith('#')) grants.push(block[2]);
    for (const next of lines.slice(index + 1)) {
      const grant = new RegExp(`^${block[1]} {2}([\\w-]+: \\w+)`).exec(next);
      if (grant === null) {
        if (/^\s*#/.test(next)) continue;
        break;
      }
      grants.push(grant[1]);
    }
    blocks.push({ at: block[1] === '' ? 'workflow' : job, grants });
  });
  return blocks;
}

/**
 * Whether a workflow whose `on:` block is one of the two forms below runs for
 * a push of `ref`, as GitHub decides it for those forms: `branches` lists the
 * branches a push runs it on, `tags` the patterns of tags, and a push of a
 * ref that neither names runs nothing.
 */
function runsOnPush(triggers, ref) {
  const branches = /\n {4}branches: \[([^\]]*)\]/.exec(triggers)?.[1];
  const tags = /\n {4}tags: \[([^\]]*)\]/.exec(triggers)?.[1];
  const list = (value) => (value ?? '').split(',').map((item) => item.trim().replace(/^['"]|['"]$/g, '')).filter((item) => item !== '');
  const glob = (pattern) => new RegExp(`^${pattern.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*')}$`);
  if (ref.startsWith('refs/heads/')) return list(branches).some((pattern) => glob(pattern).test(ref.slice('refs/heads/'.length)));
  if (ref.startsWith('refs/tags/')) return list(tags).some((pattern) => glob(pattern).test(ref.slice('refs/tags/'.length)));
  return false;
}

describe('the workflows that publish', () => {
  it('pages.yml runs on a push to main and by hand, and on nothing else', () => {
    const triggers = triggersOf(workflow('pages.yml'));
    expect(triggers).toBe(['on:', '  push:', '    branches: [main]', '  workflow_dispatch:'].join('\n'));
    expect(runsOnPush(triggers, 'refs/heads/v0.1')).toBe(false);
    expect(runsOnPush(triggers, 'refs/heads/main')).toBe(true);
    expect(runsOnPush(triggers, 'refs/tags/v0.1.0')).toBe(false);
  });

  it('pages.yml deploys only what was built from main: a run by hand on another branch builds and deploys nothing', () => {
    const text = workflow('pages.yml');
    const deploy = text.slice(text.indexOf('\n  deploy:\n'));
    expect(deploy).toMatch(/\n {4}if: github\.ref == 'refs\/heads\/main'\n/);
    expect(deploy).toMatch(/actions\/deploy-pages@/);
    // The build job holds no deploy step of its own.
    expect(text.slice(0, text.indexOf('\n  deploy:\n'))).not.toMatch(/deploy-pages/);
  });

  it('release.yml runs on a tag v* and on nothing else, and makes a draft release with the tarball, the arena and the manifest', () => {
    const text = workflow('release.yml');
    const triggers = triggersOf(text);
    expect(triggers).toBe(['on:', '  push:', "    tags: ['v*']"].join('\n'));
    expect(runsOnPush(triggers, 'refs/heads/v0.1')).toBe(false);
    expect(runsOnPush(triggers, 'refs/heads/main')).toBe(false);
    expect(runsOnPush(triggers, 'refs/tags/v0.1.0')).toBe(true);
    // The spec's own tags are not a release of the package.
    expect(runsOnPush(triggers, 'refs/tags/spec-v1.0.0')).toBe(false);
    expect(text).toMatch(/gh release create "\$GITHUB_REF_NAME"[^\n]*--draft/);
    for (const file of ['open-seatmap-*.tgz', 'arena-30000.chart.json', 'spec/v1/MANIFEST.json']) expect(text).toContain(file);
  });

  it('neither publishes to the npm registry', () => {
    for (const name of ['pages.yml', 'release.yml']) {
      const text = workflow(name);
      expect(text, name).not.toMatch(/npm publish|registry-url|NODE_AUTH_TOKEN|NPM_TOKEN/);
    }
    // And the package refuses a publish of itself.
    const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));
    expect(manifest.private).toBe(true);
  });

  it('every action of both is pinned to the commit of a release, with the release named beside it', () => {
    for (const name of ['pages.yml', 'release.yml']) {
      const uses = [...workflow(name).matchAll(/^\s*(?:- )?uses: (.+)$/gm)].map((match) => match[1]);
      expect(uses.length, name).toBeGreaterThan(1);
      for (const use of uses) expect(use, `${name}: ${use}`).toMatch(/^[\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/);
    }
  });

  it('each job has only the permissions it needs: read by default, Pages and an identity token to deploy, contents to make a release', () => {
    expect(permissionsOf(workflow('pages.yml'))).toEqual([
      { at: 'workflow', grants: ['contents: read'] },
      { at: 'deploy', grants: ['pages: write', 'id-token: write'] },
    ]);
    expect(permissionsOf(workflow('release.yml'))).toEqual([
      { at: 'workflow', grants: ['contents: read'] },
      { at: 'release', grants: ['contents: write'] },
    ]);
  });

  it("a release is made only from a tag that names package.json's version", () => {
    const text = workflow('release.yml');
    const check = /^ {6}- run: (test "v\$\(node -p .+\)" = "\$GITHUB_REF_NAME")$/m.exec(text)?.[1];
    expect(check).toBeDefined();
    // It comes before anything is packed or released.
    expect(text.indexOf('- run: npm pack')).toBeGreaterThan(0);
    expect(text.indexOf(check)).toBeLessThan(text.indexOf('- run: npm pack'));
    expect(text.indexOf(check)).toBeLessThan(text.indexOf('- run: gh release create'));
    // And it does what it says, run as the workflow runs it.
    const version = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
    const run = (tag) => spawnSync('bash', ['-c', check], { cwd: new URL('../', import.meta.url), env: { ...process.env, GITHUB_REF_NAME: tag }, encoding: 'utf8' }).status;
    expect(run(`v${version}`)).toBe(0);
    expect(run(`v${version}.1`)).toBe(1);
    expect(run('v999.0.0')).toBe(1);
  });

  it('the reading of triggers above tells a push to a working branch from one it runs on', () => {
    const both = ['on:', '  push:', '    branches: [main, v0.1]'].join('\n');
    expect(runsOnPush(both, 'refs/heads/v0.1')).toBe(true);
    expect(runsOnPush(['on:', '  push:', "    tags: ['v*']"].join('\n'), 'refs/tags/v2')).toBe(true);
    expect(runsOnPush(['on:', '  push:', "    tags: ['v*']"].join('\n'), 'refs/heads/v0.1')).toBe(false);
  });
});

describe('the workflow of every push, ci.yml', () => {
  it("gives the browser tests' job 30 minutes: installing the browsers' system packages from a slow mirror once took 7 minutes for one package, and the job was cancelled at 15", () => {
    const ci = workflow('ci.yml');
    const job = ci.slice(ci.indexOf('\n  e2e:\n'), ci.indexOf('\n  bench:\n'));
    expect(job).toMatch(/\n {6}- run: npm run e2e\n/);
    expect(/\n {4}timeout-minutes: (\d+)\n/.exec(job)?.[1]).toBe('30');
  });
});
