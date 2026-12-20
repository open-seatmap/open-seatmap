// The documents are held to the code they describe, so that neither moves
// without the other: every text of the picker with its default and its
// placeholders, the fields of the theme, the small chart of docs/format.md,
// the worked adapter of docs/adapter.md, the editor's colours, draft key and
// the engine its memory figures were measured in, and the record of the pass
// by hand with a screen reader.

import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { CATEGORY_COLORS } from '../src/editor/index.ts';
import { DRAFT_KEY } from '../src/editor/ui/draft.ts';
import { parseChart } from '../src/format/index.ts';
import { STRING_KEYS, defaultStrings } from '../src/picker/strings.ts';
import { defaultTheme } from '../src/picker/theme.ts';

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8');
/** The part of a document under a heading, to the next heading of its rank or above. */
function section(text, heading) {
  const start = text.indexOf(`\n${heading}\n`);
  if (start === -1) throw new Error(`no ${heading}`);
  const rank = heading.indexOf(' ');
  const rest = text.slice(start + heading.length + 2);
  const next = rest.search(new RegExp(`\\n#{1,${rank}} `));
  return next === -1 ? rest : rest.slice(0, next);
}
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

describe('docs/picker.md', () => {
  const picker = read('docs/picker.md');

  it('lists every text of the picker, with its English default and its placeholders', () => {
    const texts = section(picker, '## The texts');
    for (const key of STRING_KEYS) {
      const value = defaultStrings[key];
      expect(typeof value, key).toBe('string');
      const shown = key === 'text.separator' ? `\`"${value}"\`` : value;
      const placeholders = [...new Set([...value.matchAll(/\{(\w+)\}/g)].map((match) => `\`{${match[1]}}\``))].join(', ');
      expect(texts, key).toMatch(new RegExp(`\\n\\| \`${escape(key)}\` \\| ${escape(shown)} \\| ${escape(placeholders)} \\|\\n`));
    }
    expect(read('CHANGELOG.md')).toContain(`the ${STRING_KEYS.length} that \`docs/picker.md\` lists`);
    // And no row for a key the picker does not have.
    const rows = [...texts.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
    expect(rows.filter((key) => !STRING_KEYS.includes(key))).toEqual([]);
    expect(rows).toHaveLength(STRING_KEYS.length);
  });

  it('lists every field of the theme, with its custom property and its default', () => {
    const theme = section(picker, '## The theme');
    for (const [field, value] of Object.entries(defaultTheme)) {
      const property = `--sp-${field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`;
      expect(theme, field).toMatch(new RegExp(`\\n\\| \`${field}\` \\| \`${escape(property)}\` \\| \`${escape(String(value))}\` \\|`));
    }
    for (const field of ['categoryColors', 'noCategoryColors']) expect(theme).toContain(`| \`${field}\` |`);
    // And no row for a field the theme does not have.
    const fields = [...Object.keys(defaultTheme), 'categoryColors', 'noCategoryColors'];
    const rows = [...theme.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
    expect(rows.filter((field) => !fields.includes(field))).toEqual([]);
    expect(rows).toHaveLength(fields.length);
  });

  it("says that declineConfirmation() withdraws a question of the host's own, where acceptConfirmation() does nothing", () => {
    const accessible = section(picker, '## Accessible seats');
    expect(accessible).not.toContain('Both do nothing');
    for (const words of ['`acceptConfirmation()` does nothing where `confirmation` is `null`', "`declineConfirmation()` then only withdraws a question of the host's own"]) expect(accessible).toContain(words);
  });

  it('says what the picker never does, and how a chart is shown with no server', () => {
    const never = section(picker, '## What the picker never does');
    for (const words of ['never pays', 'never navigates', 'never releases a hold on its own']) expect(never).toContain(words);
    const view = section(picker, '## Display only, no server');
    expect(view).toContain("createMockService({ chart, now: Date.now })");
    expect(view).toContain("adapter: service.adapter('viewer'), mode: 'view'");
    expect(view).toContain('takeAsOther');
  });
});

it("docs/format.md: the small chart it explains is valid, as the reference validator reads it", () => {
  const block = /```json\n([\s\S]*?)```/.exec(read('docs/format.md'))?.[1];
  const { chart, problems } = parseChart(block ?? '');
  expect(problems).toEqual([]);
  expect(chart?.levels[0]?.sections?.[0]?.rows.flatMap((row) => row.seats.map((seat) => seat.id))).toEqual(['S1-A-1', 'S1-A-2', 'S1-A-3', 'S1-B-1', 'S1-B-2']);
});

it('docs/adapter.md: the worked adapter is docs/examples/fetch-adapter.ts as it is, which the type check reads', () => {
  const worked = section(read('docs/adapter.md'), '## A worked adapter over fetch');
  const block = /```ts\n([\s\S]*?)```/.exec(worked)?.[1];
  expect(block).toBe(read('docs/examples/fetch-adapter.ts'));
  expect(JSON.parse(readFileSync(new URL('../tsconfig.json', import.meta.url), 'utf8').replace(/^\s*\/\/.*$/gm, '')).include).toContain('docs/examples');
});

it("docs/editor.md: the split entries, EditorError's field, CATEGORY_COLORS, a shape found by its object, the history's limit, draftKey and the engine of the memory figures", () => {
  const editor = read('docs/editor.md');
  for (const words of ['`open-seatmap/editor`', '`open-seatmap/editor/react`', '`field`', '`ShapeRef`', 'ref.shape === held.shape', '`limit`', '`draftKey`', `\`${DRAFT_KEY}\``, 'measured in Node 24']) expect(editor).toContain(words);
  expect(editor).toContain(CATEGORY_COLORS.map((colour) => `\`${colour}\``).join(', '));
  expect(editor).toMatch(/reads the host's `--sp-\*` colours once, when it is mounted/);
});

it('docs/accessibility.md: the eight steps of the pass by hand, and its record, not yet run', () => {
  const pass = section(read('docs/accessibility.md'), '## The pass by hand with a screen reader');
  const steps = [...pass.matchAll(/^(\d)\. \*\*/gm)].map((match) => Number(match[1]));
  expect(steps).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
  for (const words of ['section `101`', 'best 2 in `UPPER`', '`?others=on`', 'Give up all seats']) expect(pass.replace(/\n/g, ' ')).toContain(words);
  expect(pass).toMatch(/\n\| Not yet run \| \| \| \| \| \|\n/);
});
