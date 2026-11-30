// The two workflows that publish: the site (pages.yml) and a release
// (release.yml). Neither runs on a push to a working branch such as `v0.1`:
// the site is deployed from `main` alone, or by hand, and a release is made
// from a tag `v*` alone, as a draft that a maintainer publishes. Neither
// publishes anything to the npm registry. GitHub reads a workflow's triggers
// from its `on:` block, which is held here as text, line for line, so that
// no other trigger can be added without this test saying so.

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

  it('the reading of triggers above tells a push to a working branch from one it runs on', () => {
    const both = ['on:', '  push:', '    branches: [main, v0.1]'].join('\n');
    expect(runsOnPush(both, 'refs/heads/v0.1')).toBe(true);
    expect(runsOnPush(['on:', '  push:', "    tags: ['v*']"].join('\n'), 'refs/tags/v2')).toBe(true);
    expect(runsOnPush(['on:', '  push:', "    tags: ['v*']"].join('\n'), 'refs/heads/v0.1')).toBe(false);
  });
});
