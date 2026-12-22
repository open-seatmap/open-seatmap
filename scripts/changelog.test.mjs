// CHANGELOG.md: one section for each version of the package, newest first,
// each with the headings of docs/versioning.md in their order and only where
// they have an entry; the first section is the version package.json names.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { defaultTheme } from '../src/picker/theme.ts';

const changelog = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

/** The headings a section may have, in the order they come. */
const HEADINGS = ['Breaking', 'Added', 'Changed', 'Fixed', 'New string keys', 'Spec'];

/** Each section of a version: its version, and each of its headings with the lines under it. */
function sectionsOf(text) {
  const sections = [];
  for (const line of text.split('\n')) {
    const version = /^## (\S+)/.exec(line);
    if (version !== null) {
      sections.push({ version: version[1], headings: [] });
      continue;
    }
    const heading = /^### (.+)$/.exec(line);
    if (heading !== null) {
      sections.at(-1)?.headings.push({ name: heading[1], lines: [] });
      continue;
    }
    sections.at(-1)?.headings.at(-1)?.lines.push(line);
  }
  return sections;
}

describe('CHANGELOG.md', () => {
  it('the first section of CHANGELOG.md is the version of package.json', () => {
    const [first] = sectionsOf(changelog);
    expect(first?.version).toBe(manifest.version);
  });

  it('each section has only the headings of docs/versioning.md, in their order, each with an entry', () => {
    const sections = sectionsOf(changelog);
    expect(sections.length).toBeGreaterThan(0);
    for (const section of sections) {
      const names = section.headings.map((heading) => heading.name);
      expect(names.length, section.version).toBeGreaterThan(0);
      expect(names, section.version).toEqual(HEADINGS.filter((name) => names.includes(name)));
      for (const heading of section.headings) expect(heading.lines.some((line) => /^- \S/.test(line)), `${section.version} ${heading.name}`).toBe(true);
    }
    const docs = readFileSync(new URL('../docs/versioning.md', import.meta.url), 'utf8');
    for (const name of HEADINGS) expect(docs).toContain(`"${name}"`);
  });

  it('a version is newer than the one below it', () => {
    const versions = sectionsOf(changelog).map((section) => section.version.split('.').map(Number));
    for (let index = 1; index < versions.length; index += 1) {
      const [newer, older] = [versions[index - 1], versions[index]];
      const order = newer.findIndex((part, place) => part !== older[place]);
      expect(order === -1 ? false : newer[order] > older[order]).toBe(true);
    }
  });

  it('a field a version adds to the theme, which every theme has, is named under its "Breaking"', () => {
    // An object of the host's typed as the whole theme adds such a field, as docs/versioning.md says of a minor before 1.0.0.
    const everyThemeHas = (name) => Object.prototype.hasOwnProperty.call(defaultTheme, name);
    let named = 0;
    for (const section of sectionsOf(changelog)) {
      const added = section.headings.find((heading) => heading.name === 'Added')?.lines ?? [];
      const breaking = (section.headings.find((heading) => heading.name === 'Breaking')?.lines ?? []).join('\n');
      for (const line of added.filter((entry) => /^- Theme fields? /.test(entry))) {
        for (const [, name] of line.matchAll(/`(\w+)`/g)) {
          if (!everyThemeHas(name)) continue;
          named += 1;
          expect(breaking, `${section.version} ${name}`).toContain(`\`${name}\``);
        }
      }
    }
    expect(named).toBeGreaterThan(0);
  });

  it('the specification a version ships is the one spec/v1/MANIFEST.json names', () => {
    const [first] = sectionsOf(changelog);
    const spec = first?.headings.find((heading) => heading.name === 'Spec');
    const shipped = JSON.parse(readFileSync(new URL('../spec/v1/MANIFEST.json', import.meta.url), 'utf8')).spec;
    expect(spec?.lines.join('\n')).toContain(`\`${shipped}\``);
  });
});
