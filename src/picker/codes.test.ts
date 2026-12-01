import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PICKER_CODES, SERVICE_CODES, actionFor } from './codes';

// The table of codes, written out here a second time: this copy and the one
// in `codes.ts` are two transcriptions of one table, and they must agree.
const TABLE: Record<string, string> = {
  SEAT_NOT_AVAILABLE: 'mark-taken',
  NOT_ON_SALE: 'view-only',
  HOLD_IN_PAYMENT: 'show-other-hold',
  HOLD_LIMIT_REACHED: 'revert',
  COMPANION_NEEDS_WHEELCHAIR: 'reread-map',
  HOLD_LOCKED: 'freeze',
  HOLD_ENDED: 'restart',
  HOLD_CHANGED: 'reread-and-repeat',
  HOLD_RATE_LIMITED: 'wait',
  SESSION_INVALID: 'refresh-session',
  HOLD_NOT_FOUND: 'forget',
  HOLD_NOT_YOURS: 'forget',
  SEATING_BUSY: 'resend',
  BAD_REQUEST: 'reject',
  NOT_FOUND: 'unavailable',
  ORIGIN_REFUSED: 'stop',
  INTERNAL_ERROR: 'fault',
  NETWORK: 'resend',
};

/** The seventeen codes a service answers, in the order of the table. */
const SEVENTEEN = [
  'SEAT_NOT_AVAILABLE',
  'NOT_ON_SALE',
  'HOLD_IN_PAYMENT',
  'HOLD_LIMIT_REACHED',
  'COMPANION_NEEDS_WHEELCHAIR',
  'HOLD_LOCKED',
  'HOLD_ENDED',
  'HOLD_CHANGED',
  'HOLD_RATE_LIMITED',
  'SESSION_INVALID',
  'HOLD_NOT_FOUND',
  'HOLD_NOT_YOURS',
  'SEATING_BUSY',
  'BAD_REQUEST',
  'NOT_FOUND',
  'ORIGIN_REFUSED',
  'INTERNAL_ERROR',
];

describe('the table of codes', () => {
  it('PICKER_CODES has exactly eighteen keys with these actions', () => {
    expect(Object.keys(TABLE)).toHaveLength(18);
    expect(Object.keys(PICKER_CODES)).toHaveLength(18);
    expect({ ...PICKER_CODES }).toStrictEqual(TABLE);
  });

  it('SERVICE_CODES is those keys without NETWORK', () => {
    expect(SEVENTEEN).toHaveLength(17);
    expect([...SERVICE_CODES]).toStrictEqual(SEVENTEEN);
    expect(SERVICE_CODES).not.toContain('NETWORK');
    expect([...SERVICE_CODES, 'NETWORK'].sort()).toStrictEqual(Object.keys(PICKER_CODES).sort());
  });

  it('actionFor answers the action of every code of the table', () => {
    for (const [code, action] of Object.entries(TABLE)) expect([code, actionFor(code)]).toStrictEqual([code, action]);
  });

  it("actionFor('SOMETHING_NEW') and actionFor('HOLD_BUDGET_SPENT') are 'unknown'", () => {
    expect(actionFor('SOMETHING_NEW')).toBe('unknown');
    expect(actionFor('HOLD_BUDGET_SPENT')).toBe('unknown');
  });

  it("actionFor answers 'unknown' for a name that every object has, and for a code in another case", () => {
    for (const name of ['toString', 'constructor', '__proto__', 'hasOwnProperty', 'valueOf', 'isPrototypeOf']) {
      expect([name, actionFor(name)]).toStrictEqual([name, 'unknown']);
    }
    for (const name of ['', 'network', 'Network', ' NETWORK', 'NETWORK ', 'seat_not_available']) {
      expect([name, actionFor(name)]).toStrictEqual([name, 'unknown']);
    }
  });

  it("actionFor('UNREADABLE'), the word for an answer with no code that can be read, is 'unknown'", () => {
    expect(Object.keys(PICKER_CODES)).not.toContain('UNREADABLE');
    expect(actionFor('UNREADABLE')).toBe('unknown');
  });

  it('PICKER_CODES is frozen', () => {
    expect(Object.isFrozen(PICKER_CODES)).toBe(true);
    const open = PICKER_CODES as Record<string, string>;
    expect(() => {
      open.NETWORK = 'stop';
    }).toThrow(TypeError);
    expect(() => {
      open.SOMETHING_NEW = 'stop';
    }).toThrow(TypeError);
    expect(() => {
      delete open.NETWORK;
    }).toThrow(TypeError);
    expect(actionFor('NETWORK')).toBe('resend');
    expect(actionFor('SOMETHING_NEW')).toBe('unknown');
  });

  it('SERVICE_CODES is frozen', () => {
    expect(Object.isFrozen(SERVICE_CODES)).toBe(true);
    expect(() => {
      (SERVICE_CODES as string[]).push('NETWORK');
    }).toThrow(TypeError);
  });
});

describe('docs/adapter.md', () => {
  const document = (): string => readFileSync(new URL('../../docs/adapter.md', import.meta.url), 'utf8');
  /** The rows of the first table after `from`, up to `to` or the end, without the row whose first cell is `head`. */
  const rowsOf = (from: string, to: string, head: string): string[][] => {
    const text = document();
    const start = text.indexOf(from);
    expect(start, from).toBeGreaterThan(-1);
    const end = text.indexOf(to, start + from.length);
    return text
      .slice(start, end === -1 ? undefined : end)
      .split('\n')
      .filter((line) => line.startsWith('| ') && !line.startsWith(`| ${head} `) && !line.startsWith('|---'))
      .map((line) => line.replace(/^\|\s*/, '').replace(/\s*\|$/, '').split(/\s*\|\s*/));
  };
  // The rows of the table under "The codes": `| code(s) | carries | action | what the picker does |`.
  const tableRows = (): string[][] => rowsOf('\n## The codes\n', '\n## ', 'Code');
  const names = (cell: string, form: RegExp): string[] => (cell.match(form) ?? []).map((name) => name.slice(1, -1));

  it('has a section "The codes" whose every row has four columns, none of the last two empty', () => {
    const rows = tableRows();
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row, row[0]).toHaveLength(4);
      expect(row[2], row[0]).toMatch(/^`[a-z-]+`$/);
      expect((row[3] ?? '').trim(), row[0]).not.toBe('');
    }
  });

  it('lists every code of the table once, with its action, and any other code as unknown', () => {
    const listed: Record<string, string> = {};
    let other: string | undefined;
    for (const [codes = '', , action = ''] of tableRows()) {
      const names = codes.match(/`[A-Z_]+`/g) ?? [];
      if (names.length === 0) {
        expect(codes).toBe('any other code');
        expect(other).toBeUndefined();
        other = action.slice(1, -1);
      }
      for (const name of names) {
        expect(Object.keys(listed)).not.toContain(name.slice(1, -1));
        listed[name.slice(1, -1)] = action.slice(1, -1);
      }
    }
    expect(listed).toStrictEqual(TABLE);
    expect(other).toBe('unknown');
  });

  it('names what each code carries as the refusal has it', () => {
    const carried = Object.fromEntries(
      tableRows().flatMap(([codes = '', carries = '']) =>
        (codes.match(/`[A-Z_]+`/g) ?? []).map((name) => [name.slice(1, -1), (carries.match(/`\w+`/g) ?? []).map((field) => field.slice(1, -1))]),
      ),
    );
    expect(Object.fromEntries(Object.entries(carried).filter(([, fields]) => fields.length > 0))).toStrictEqual({
      SEAT_NOT_AVAILABLE: ['seats', 'area'],
      HOLD_IN_PAYMENT: ['holdId', 'expiresAt', 'now'],
      HOLD_LIMIT_REACHED: ['max'],
      COMPANION_NEEDS_WHEELCHAIR: ['seats'],
      HOLD_CHANGED: ['version'],
      HOLD_RATE_LIMITED: ['retryAfterSec'],
    });
  });

  it("the demonstration's panel sends beside a code only fields the table gives that code", () => {
    const page = readFileSync(new URL('../../site/demo/main.ts', import.meta.url), 'utf8');
    const block = /const FIELDS[^=]*= \{\n([\s\S]*?)\n\};/.exec(page)?.[1];
    if (block === undefined) throw new Error('site/demo/main.ts has no FIELDS');
    const carried = Object.fromEntries(
      tableRows().flatMap(([codes = '', carries = '']) => names(codes, /`[A-Z_]+`/g).map((code) => [code, names(carries, /`\w+`/g)])),
    ) as Record<string, string[]>;
    const sent = block.split('\n').map((line) => /^\s+([A-Z_]+): \{ (.*) \},$/.exec(line));
    expect(sent.every((line) => line !== null), block).toBe(true);
    for (const line of sent) {
      const [, code = '', fields = ''] = line ?? [];
      for (const field of fields.split(', ').map((pair) => pair.split(':')[0] ?? '')) expect(carried[code] ?? [], `${code} ${field}`).toContain(field);
    }
  });

  it('lists the eight fields a refusal may carry, each with the codes that "The codes" gives it', () => {
    // `| field | type | comes with | what it is |`, under "The fields a refusal may carry".
    const fields = rowsOf('\nThe fields a refusal may carry', '\n\n**', 'Field');
    expect(fields.map(([field = '']) => field)).toStrictEqual([
      '`seats`',
      '`area`',
      '`holdId`',
      '`expiresAt`',
      '`now`',
      '`max`',
      '`version`',
      '`retryAfterSec`',
    ]);
    for (const row of fields) expect(row, row[0]).toHaveLength(4);
    const comesWith = Object.fromEntries(fields.map(([field = '', , codes = '']) => [field.slice(1, -1), names(codes, /`[A-Z_]+`/g)]));
    const carriedBy: Record<string, string[]> = {};
    for (const [codes = '', carries = ''] of tableRows()) {
      for (const field of names(carries, /`\w+`/g)) carriedBy[field] = [...(carriedBy[field] ?? []), ...names(codes, /`[A-Z_]+`/g)];
    }
    expect(comesWith).toStrictEqual(carriedBy);
  });
});
