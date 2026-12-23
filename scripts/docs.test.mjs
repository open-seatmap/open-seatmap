// The documents are held to the code they describe, so that neither moves
// without the other: every text of the picker with its default and its
// placeholders, the fields of the theme, the loop that shows a countdown,
// which is run as it is written, the small chart of docs/format.md,
// the worked adapter of docs/adapter.md, the editor's colours, draft key and
// the engine its memory figures were measured in, and the record of the pass
// by hand with a screen reader.

import { readFileSync } from 'node:fs';
import { runInThisContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { CATEGORY_COLORS } from '../src/editor/index.ts';
import { DRAFT_KEY } from '../src/editor/ui/draft.ts';
import { parseChart } from '../src/format/index.ts';
import { startHoldCountdown } from '../src/picker/index.ts';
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
    // The first version says how many it lists; each later one names the keys it adds, under "New string keys".
    const changelog = read('CHANGELOG.md');
    const first = changelog.indexOf('\n## 0.1.0\n');
    const added = [...changelog.slice(0, first).matchAll(/\n### New string keys\n\n((?:- .*\n)+)/g)].flatMap((match) => [...match[1].matchAll(/`([^`]+)`/g)].map((key) => key[1]));
    expect(added.filter((key) => !STRING_KEYS.includes(key))).toEqual([]);
    expect(changelog.slice(first)).toContain(`the ${STRING_KEYS.length - new Set(added).size} that \`docs/picker.md\` lists`);
    // And no row for a key the picker does not have.
    const rows = [...texts.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
    expect(rows.filter((key) => !STRING_KEYS.includes(key))).toEqual([]);
    expect(rows).toHaveLength(STRING_KEYS.length);
  });

  it('lists every field of the theme, with its custom property and its default', () => {
    const theme = section(picker, '## The theme');
    for (const [field, value] of Object.entries(defaultTheme)) {
      // A number of the theme is no custom property: `applyTheme` sets texts alone, and the cell of its property is empty.
      const property = typeof value === 'number' ? '' : ` \`--sp-${field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}\``;
      expect(theme, field).toMatch(new RegExp(`\\n\\| \`${field}\` \\|${escape(property)} \\| \`${escape(String(value))}\` \\|`));
    }
    const optional = ['categoryColors', 'noCategoryColors', 'venueColors'];
    for (const field of optional) expect(theme).toContain(`| \`${field}\` |`);
    // And no row for a field the theme does not have.
    const fields = [...Object.keys(defaultTheme), ...optional];
    const rows = [...theme.matchAll(/^\| `([^`]+)` \|/gm)].map((match) => match[1]);
    expect(rows.filter((field) => !fields.includes(field))).toEqual([]);
    expect(rows).toHaveLength(fields.length);
  });

  it("says when the map reads a theme of the page's custom properties, which the list and the map's styled parts follow at once, and the canvas and the key's marks when the map is next shown", () => {
    const theme = section(picker, '## The theme');
    for (const words of [
      'The map resolves them when it is shown, the first time and each time again, and when forced colours turn on or off',
      "reaches at once the list and everything of the map's mode that `picker.css` styles (its buttons, the cart and the foot), and the canvas and the marks of the key, which are drawn in the colours the map resolved, only when the map is next shown",
    ])
      expect(theme).toContain(words);
    expect(theme).not.toContain('its legend, the cart and the foot');
  });

  it('names every member of the store, and says which fields of the state are for the views, with the calls that set them', () => {
    const api = read('src/picker/api.ts');
    const start = api.indexOf('export interface PickerStore {');
    const members = [...api.slice(start, api.indexOf('\n}\n', start)).matchAll(/^ {2}(\w+)\??\(/gm)].map((match) => match[1]);
    expect(members).toEqual(expect.arrayContaining(['getState', 'focusSeat', 'setHighlight', 'setBestAvailableOpen']));
    for (const member of members) expect(picker, member).toContain(member);
    const views = section(picker, '### The focused seat and the highlighted category');
    expect(views).toContain('Three fields of the state are for the views');
    for (const words of ['`focused`', '`highlight`', '`bestAvailableOpen`', '`setBestAvailableOpen(open)`']) expect(views).toContain(words);
    // The switch's order in the changes of the version, with the 3D view.
    expect(read('CHANGELOG.md')).toContain('\n- The view switch reads Map, then 3D where the picker has the 3D view, then List.\n');
  });

  it("says that declineConfirmation() withdraws a question of the host's own, where acceptConfirmation() does nothing", () => {
    const accessible = section(picker, '## Accessible seats');
    expect(accessible).not.toContain('Both do nothing');
    for (const words of ['`acceptConfirmation()` does nothing where `confirmation` is `null`', "`declineConfirmation()` then only withdraws a question of the host's own"]) expect(accessible).toContain(words);
  });

  it('the loop that shows a countdown never leaves a second up that is gone, and ends at 0, whenever the answer comes', async () => {
    const block = /```ts\n([\s\S]*?)```/.exec(section(picker, '## The countdown'))?.[1] ?? '';
    const code = block.replace("import { startHoldCountdown } from 'open-seatmap/picker';\n", '');
    const example = runInThisContext(`(async ({ startHoldCountdown, adapter, holdId, showTimeLeft, setTimeout }) => {${code}})`);
    const END = 10_000;
    // The answer comes at each millisecond of the hold's last two seconds. The clock goes on while the page works, as
    // a real one does: by a millisecond whenever it is read, and by three whenever the page draws.
    for (let before = 1; before <= 2000; before += 1) {
      let clock = 0;
      let timer;
      const shown = [];
      await example({
        startHoldCountdown: () => startHoldCountdown({ now: () => clock++ }),
        adapter: {
          readHold: async () => {
            clock = END - before;
            return { ok: true, value: { expiresAt: END / 1000, now: 0 } };
          },
        },
        holdId: 'h1',
        showTimeLeft: (seconds) => {
          shown.push({ seconds, at: clock });
          clock += 3;
        },
        setTimeout: (tick, wait) => {
          timer = { tick, at: clock + wait };
        },
      });
      for (let ticks = 0; timer !== undefined && ticks < 10; ticks += 1) {
        const { tick, at } = timer;
        timer = undefined;
        clock = Math.max(clock, at);
        tick();
      }
      const start = `the answer came ${before} ms before the end`;
      expect(timer, start).toBeUndefined();
      expect(shown[shown.length - 1].seconds, start).toBe(0);
      // Each number is up until the next is drawn. Its second may be over by then for as long as the page worked.
      for (let i = 1; i < shown.length; i += 1) {
        expect(shown[i].at - (END - (shown[i - 1].seconds - 1) * 1000), `${start}: how long ${shown[i - 1].seconds} was up after its second`).toBeLessThanOrEqual(10);
      }
    }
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

it("docs/accessibility.md: the limit of the popover of Best available seats says the order of Tab with a mouse and with a finger, which the map's tests hold", () => {
  const limits = section(read('docs/accessibility.md'), '## Known limits');
  const limit = limits.split('\n').find((line) => line.startsWith('- **The popover of Best available seats'));
  expect(limit).toBeDefined();
  // With a mouse the foot's zoom buttons come between the button and the form; with a finger at the fit nothing does.
  expect(limit).toContain('With a mouse, from Best available seats, Tab goes on to the line and the zoom buttons in the foot');
  expect(limit).toContain("With a finger the foot has no zoom buttons: at the fit, Tab from Best available seats goes straight into the popover's form, and Shift+Tab from the form comes back to the button");
});
