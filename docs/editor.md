# The chart editor

The editor makes and changes charts of the format (`docs/format.md`). It is two entries:

| Entry | What it is | Needs |
|---|---|---|
| `open-seatmap/editor` | the model: pure functions that edit a chart and give a new one, an undo history, the seat list, and the text a chart is saved as | nothing: it runs wherever JavaScript runs, in a browser, in Node, on a server and under React's server components |
| `open-seatmap/editor/react` | the screen: `ChartEditor`, a React client component on the model, with its styles in `open-seatmap/editor.css` | React and React DOM `^19.0.0`, optional peer dependencies of this entry alone |

A host that builds its own screen, or edits charts on a server, imports the model and never loads React. The screen's built file begins with `'use client'` and takes the model, the validator and the builders from their own entries, so a page that uses the model and the screen has one copy of each.

## The model

```ts
import { addSection, createHistory, emptyChart, serializeChart } from 'open-seatmap/editor';

let chart = emptyChart('A small hall', 'cm');
const history = createHistory(chart, { limit: 50 });
chart = addSection(chart, chart.levels[0]!.id, { id: 'S1', name: 'Stalls', defaultCategory: chart.categories[0]!.id }, {
  idPrefix: 'S1', origin: [0, 0], rows: 5, seatsPerRow: 12, seatPitch: 50, rowPitch: 90, angle: 0, curvature: 0,
  rowLabels: { kind: 'letter', start: 'A' }, seatLabels: { kind: 'number', start: 1, step: 1 }, rank: 1,
});
history.apply(chart);
const file = serializeChart(chart); // two spaces, the keys in the order of the schema, a final line end
```

**The edits.** `emptyChart`, `addLevel`, `addCategory`, `removeCategory`, `updateCategory`, `addSection`, `addArea`, `addTable`, `addShape`, `setCategory`, `setOwnCategory`, `setFlags`, `relabel`, `rename`, `setEntrance`, `setCapacity`, `moveItems`, `moveSeats`, `moveShape`, `removeShape`, `removeItems`, `renameChart` and `setUnits`. Each gives a new chart and leaves the one it was given as it was. It shares with it every object it did not change, keeps every `ext` it did not edit, and gives back the chart it was given where it would change no value. An addition refuses a key it does not take, in the spec of rows, in a numbering and in the options too, so that a misspelt `decimals` or `skip` is refused rather than read as absent. A move rounds what it writes to the `decimals` it is given, as the builders do; without them nothing is rounded. `setUnits` changes the unit a chart says it is in and converts no coordinate.

**`EditorError`.** An edit that cannot be made throws an `EditorError`, whose `code` is `not_found` (a level, a category or an item the chart has not), `in_use` (an id the chart has, or a category something names) or `invalid` (anything else). Its `field`, where the edit knows which argument it refuses, is the path of that argument, by the names of the edit's signature and the keys of the objects it takes:

| Refused | `field` |
|---|---|
| the name of a section | `section.name` |
| a letter to skip that is two letters | `rows.rowLabels.skip` |
| a step of 3 in the numbering of the seats | `rows.seatLabels.step` |
| a numbering of seats that counts below 1 | `rows.seatLabels` |
| more rows than a section holds | `rows.rows` |
| the second corner of an area's outline | `area.shape.1` |
| decimals out of range in the options of a move | `options.decimals` |
| a spec of rows refused as a whole (a curvature too small for the pitch) | `rows` |

An error with no one argument at fault has no `field` key. A screen marks the field the path names; the editor's own screen does so, and falls back to the words of the message where the path names the spec as a whole.

**`CATEGORY_COLORS`.** The colours the model gives the categories it makes, in turn: `#1F6FEB`, `#D29922`, `#8250DF`, `#CF222E`, `#1A7F37`, `#6E7781`, `#BF3989`, `#0A7EA4`. The list is frozen.

**`ShapeRef`, and finding a shape by its object.** A shape has no id. It is named by a `ShapeRef`, `{ levelId, index, shape }`, which `shapeRefs(chart, levelId)` gives for every shape of a level. An edit that takes a reference refuses it, `not_found`, where the shape at that place is not the very object of the reference, so that a reference read before an earlier shape was removed is never taken for the shape now in its place. After any change but its own move of a shape, a screen finds its reference again by the shape object, never by the place:

```ts
const again = shapeRefs(next, held.levelId).find((ref) => ref.shape === held.shape); // undefined: the shape is gone
```

After `moveShape`, which makes a new object at the same place, the reference at the same index is the moved shape.

**The history.** `createHistory(chart, { limit })` undoes and redoes (`undo()`, `redo()`, `canUndo()`, `canRedo()`, `current()`, `apply(next)`). Without a `limit` it keeps every chart. A screen gives one: a step costs what its edit changed, about 2.4 KB for one seat, and 3 to 4.4 MB for an edit of every seat of a chart of 30,000. Those figures were measured in Node 24, whose engine is V8; a browser's engine differs. The editor's screen keeps 50 steps.

**The seat list.** A CSV with the header `section,row,seat` and an optional `category`, in any case and with spaces around the names, read as RFC 4180 has it. `parseSeatList` names the line of each problem; `compareWithSeatList` holds a chart against it by label keys and names the chart's seats by their ids; `chartFromSeatList` starts a chart from it, laid out as a grid.

## The screen

```tsx
import { ChartEditor } from 'open-seatmap/editor/react';
import 'open-seatmap/editor.css'; // or a <link rel="stylesheet"> of the file

<ChartEditor initialChart={chart} onChange={(next, problems) => save(next, problems)} draftKey="venue-42" />;
```

| Prop | What it is |
|---|---|
| `initialChart` | the chart it starts with, read once; a new chart with one empty level where there is none |
| `onChange(chart, problems)` | called after each change of the chart (an edit, an undo, a redo, a file opened, a draft restored), with the problems `validateChart` finds in it |
| `draftKey` | the key of the browser's `localStorage` the chart is kept under as a draft, read once. Default `open-seatmap.editor.draft`; a host that edits more than one chart gives each a key of its own. `null` keeps no draft and offers none |

It draws one level at a time through the picker's own renderer, so a chart looks as a buyer will see it. Its tools are select and move, a section of rows, a standing area, a table, a shape, the category palette and ranks from a focus point. Every tool has a form of numbers, so a keyboard does all that a pointer does, and an outline of the level selects anything. Every change is one step of the history; Ctrl or Cmd with Z undoes and redoes, Delete removes the selection and Escape clears it. The problems the validator finds are each a button that selects what they name. Export saves the chart's file, and is disabled while the chart has a problem. Open reads a file through `parseChart`; a file that is not a chart shows its problems and changes nothing, and one larger than `chartBytes` (16,777,216 bytes) is not read at all. What is said of a file that was not opened goes with the next change of the chart.

**The draft** is written half a second after the last change, and at once when the page is hidden or left. It is offered again, to restore or discard, when the editor is shown anew; nothing is written over a draft while it is offered. A draft the storage will not keep is said ("Draft not kept"), and the older draft is taken away, so that it is never offered as the chart now.

**The styles** are `editor.css`, every rule under `.se-editor`, every colour one of the picker's custom properties (`--sp-text`, `--sp-background`, `--sp-section-stroke`, `--sp-focus-ring`, `--sp-font`), with the defaults of the picker's theme. **The canvas reads the host's `--sp-*` colours once, when it is mounted.** A host that changes them later, for a theme of its own that switches, mounts the editor again (a new `key` in React) to have the canvas follow; the forms and panels, which are styled by CSS, follow at once. Under forced colours the canvas draws in the system's colours and follows a change of them.

Its words are English, and are not texts of `strings` as the picker's are.
