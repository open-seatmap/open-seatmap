// Printable text: the rule for every name, label and entrance of a chart, and
// the key two labels are compared by. The rule is stated by explicit code
// points, and the lists are `spec/v1/text.json`: this file holds none of its
// own, so another implementation that reads the same file gives the same
// answer for every string. No Unicode table is consulted.

import data from '../../spec/v1/text.json';

type Range = readonly number[];

const MAX_CODE_POINTS: number = data.maxCodePoints;
const SPACES: readonly Range[] = data.spaces;
const IGNORABLE: readonly Range[] = data.ignorable;
const FORBIDDEN: readonly Range[] = data.forbidden;
const NONCHARACTERS: readonly Range[] = data.noncharacters;

const within = (codePoint: number, ranges: readonly Range[]): boolean =>
  ranges.some((range) => (range[0] as number) <= codePoint && codePoint <= (range[1] as number));

const named = (codePoint: number): string => `U+${codePoint.toString(16).toUpperCase().padStart(4, '0')}`;

/**
 * The code point that starts at `index`, and how many code units it takes.
 * A surrogate that is not half of a pair is returned as it is, with `lone`.
 * This is the toolkit's own loop over code units: `isWellFormed` is newer
 * than the oldest browser the package supports.
 */
function codePointAt(text: string, index: number): { codePoint: number; units: 1 | 2; lone: boolean } {
  const unit = text.charCodeAt(index);
  if (unit >= 0xd800 && unit <= 0xdbff) {
    const next = index + 1 < text.length ? text.charCodeAt(index + 1) : 0;
    if (next >= 0xdc00 && next <= 0xdfff) {
      return { codePoint: (unit - 0xd800) * 0x400 + (next - 0xdc00) + 0x10000, units: 2, lone: false };
    }
    return { codePoint: unit, units: 1, lone: true };
  }
  return { codePoint: unit, units: 1, lone: unit >= 0xdc00 && unit <= 0xdfff };
}

/** The first lone surrogate of a text, or -1 when the text is well-formed. */
export function loneSurrogate(text: string): number {
  for (let index = 0; index < text.length; ) {
    const { codePoint, units, lone } = codePointAt(text, index);
    if (lone) return codePoint;
    index += units;
  }
  return -1;
}

/**
 * The first noncharacter of a text, or -1 when it holds none. The 66 code
 * points that are set aside for good are in no string of a chart: not in a
 * name or a label, not in a string of an `ext`, not in `$schema`. A lone
 * surrogate is not one; `loneSurrogate` finds those.
 */
export function noncharacter(text: string): number {
  for (let index = 0; index < text.length; ) {
    const { codePoint, units, lone } = codePointAt(text, index);
    if (!lone && within(codePoint, NONCHARACTERS)) return codePoint;
    index += units;
  }
  return -1;
}

/**
 * Why a name, a label or an entrance is not printable text, or `null` when it
 * is. The whole rule: 1 to 100 code points; no lone surrogate; no forbidden
 * code point and no noncharacter; at least one code point that is neither a space nor ignorable;
 * and no space at either end, where the end is the first and the last code
 * point that is not ignorable, because an ignorable one prints as nothing and
 * so cannot hide a space.
 */
export function textProblem(value: string): string | null {
  if (typeof value !== 'string') return 'it is not a string';
  if (value.length === 0) return 'it is empty';
  let count = 0;
  let visible = false;
  let startsWithSpace: boolean | undefined;
  let endsWithSpace = false;
  for (let index = 0; index < value.length; ) {
    const { codePoint, units, lone } = codePointAt(value, index);
    if (lone) return `it holds a lone surrogate, ${named(codePoint)}`;
    if (within(codePoint, FORBIDDEN)) return `it holds the forbidden code point ${named(codePoint)}`;
    if (within(codePoint, NONCHARACTERS)) return `it holds the noncharacter ${named(codePoint)}`;
    index += units;
    count += 1;
    if (within(codePoint, IGNORABLE)) continue;
    endsWithSpace = within(codePoint, SPACES);
    if (startsWithSpace === undefined) startsWithSpace = endsWithSpace;
    if (!endsWithSpace) visible = true;
  }
  if (count > MAX_CODE_POINTS) return `it has more than ${MAX_CODE_POINTS} code points`;
  if (!visible) return 'it has nothing visible: every code point of it is a space or an ignorable one';
  if (startsWithSpace === true || endsWithSpace) return 'it starts or ends with a space';
  return null;
}

/**
 * What two labels, or two names, are compared by: the text with every
 * ignorable code point removed, every space read as U+0020, and every run of
 * U+0020 read as one. Nothing else changes: no case folding and no
 * normalization. Two labels with the same key print alike, and are the same
 * seat to a person at the door.
 */
export function labelKey(text: string): string {
  let key = '';
  let afterSpace = false;
  for (let index = 0; index < text.length; ) {
    const { codePoint, units, lone } = codePointAt(text, index);
    const from = index;
    index += units;
    if (!lone && within(codePoint, IGNORABLE)) continue;
    if (!lone && within(codePoint, SPACES)) {
      if (!afterSpace) key += ' ';
      afterSpace = true;
      continue;
    }
    key += text.slice(from, index);
    afterSpace = false;
  }
  return key;
}
