# The format, read through

A chart is the seating plan of a venue as one JSON document. The format is the folder [`spec/v1`](../spec/v1): [`SPEC.md`](../spec/v1/SPEC.md) is its specification, and the folder can be copied whole into another project. This text reads the specification in an order that is easier to start with, and explains one small chart. Where the two differ, `SPEC.md` is right.

## What a chart holds

A chart has a name, the unit of its coordinates (`"cm"` or `"m"`), its price categories and its levels. A level holds what can be sold and what is only drawn:

- **sections** of rows of seats, the usual block of a theatre or an arena;
- **tables**, each a group of seats with no rows;
- **standing areas**, each a number of places to stand, counted and not seated, inside an outline;
- **shapes**: a stage, a wall or a decoration, drawn and never sold.

Every seat has an `id`, a `label` that a ticket prints, a place (`x`, `y`), a `rank` (1 is the best seat; ranks compare across the whole chart) and its `flags`: `wheelchair`, `companion` and `restricted_view`. A seat's category is its own `category`, else its row's, else the `defaultCategory` of its section or table (SPEC.md, "The category of a seat").

Ids tell things apart; names and labels are what people read. Ids are of the shape `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$`, and sections, rows, seats, areas, tables and levels share one namespace; categories have their own. Names of sections, areas and tables are unique across the chart, because a ticket prints that name, then the row label, then the seat label, and never the level.

## The rules, in short

`SPEC.md`, "The rules", names fourteen rules, each with an id that the reference validator reports with every problem. In short:

- the file is UTF-8 JSON with no byte order mark, and matches `chart.schema.json` (`schema`); a key that an object holds twice is read as its last value;
- ids have their shape and are unique (`id-safe`, `id-unique`, `category-id-unique`), and every category named exists (`category-known`);
- labels are unique within their row or table, row labels within their section, and names of places across the chart, compared by their label keys: ignorable code points dropped and every run of spaces one space, so that `A 1` with a space and `A 1` with a no-break space are one label, and `a` and `A` are two (`seat-label-unique`, `row-label-unique`, `place-name-unique`);
- every name, label and entrance is printable text: 1 to 100 code points, with no control (a line break among them), no character that reorders or hides text, no blank where ink is expected, and no space at either end (`text-printable`, and SPEC.md, "Printable text", which lists the code points in `text.json`);
- a companion seat has a wheelchair space in its row or at its table (`companion-needs-wheelchair`);
- coordinates are finite, a capacity is a whole number from 1, `ext` stays within its bounds, and nothing passes its ceiling (`coordinate-finite`, `capacity-range`, `ext-bounds`, `ceiling`).

Labels are copied onto tickets. The label rules and the text rule are what stop two seats from printing the same section, row and seat, or a label from printing as another.

## The ceilings

The most of each thing a chart may hold, from [`ceilings.json`](../spec/v1/ceilings.json). A validator enforces each, and reads them from that file.

| Ceiling | The most |
|---|---|
| `categories` | 64 |
| `levels` | 32 |
| `sectionsAndTables` | 1,000 |
| `areas` | 100 |
| `rowsPerSection` | 500 |
| `seatsPerRow` | 500 |
| `seatsPerTable` | 100 |
| `seatsPerSection` | 5,000 |
| `seats` | 30,000 |
| `placesPerArea` | 100,000 |
| `places` | 100,000 |
| `shapesPerLevel` | 500 |
| `pointsPerShape` | 1,000 |
| `coordinateAbs` | 10,000,000, the farthest a coordinate may be from 0 |
| `rank` | 1,000,000 |
| `chartBytes` | 16,777,216, the bytes of the file |

The sample arena of this repository (`npm run gen:arena -- --out arena.chart.json`) holds 30,000 seats, the most a chart may.

## A small chart, explained

```json
{
  "schemaVersion": 1,
  "name": "A small hall",
  "units": "cm",
  "categories": [
    { "id": "front", "name": "Front", "color": "#2E6FD8" },
    { "id": "back", "name": "Back", "color": "#7A4FCF" }
  ],
  "levels": [
    {
      "id": "floor",
      "name": "Floor",
      "sections": [
        {
          "id": "S1",
          "name": "Stalls",
          "entrance": "Door 2",
          "defaultCategory": "back",
          "rows": [
            {
              "id": "S1-A",
              "label": "A",
              "category": "front",
              "seats": [
                { "id": "S1-A-1", "label": "1", "x": 0, "y": 0, "rank": 1, "flags": ["wheelchair"] },
                { "id": "S1-A-2", "label": "2", "x": 60, "y": 0, "rank": 1, "flags": ["companion"] },
                { "id": "S1-A-3", "label": "3", "x": 120, "y": 0, "rank": 1, "flags": [] }
              ]
            },
            {
              "id": "S1-B",
              "label": "B",
              "seats": [
                { "id": "S1-B-1", "label": "1", "x": 0, "y": 90, "rank": 2, "flags": [] },
                { "id": "S1-B-2", "label": "2", "x": 60, "y": 90, "rank": 2, "flags": ["restricted_view"] }
              ]
            }
          ]
        }
      ],
      "areas": [
        {
          "id": "GA1",
          "name": "Standing",
          "capacity": 40,
          "defaultCategory": "back",
          "shape": [[300, 0], [600, 0], [600, 200], [300, 200]]
        }
      ],
      "shapes": [
        { "kind": "stage", "label": "Stage", "points": [[0, -300], [600, -300], [600, -150], [0, -150]] }
      ]
    }
  ]
}
```

- **The units.** Every coordinate is in centimetres: the seats of row A stand 60 cm apart, and row B is 90 cm behind it. `y` grows away from the stage, which is drawn in front of row A.
- **The categories.** Row A names `front` itself, so its seats are Front; row B names none, so its seats are of the section's `defaultCategory`, Back. The standing area is Back too.
- **The flags.** `S1-A-1` is a wheelchair space and `S1-A-2` a companion seat beside it: the rule `companion-needs-wheelchair` holds, because the companion has a wheelchair space in its row. `S1-B-2` has a restricted view.
- **The ranks.** Row A is rank 1 and row B rank 2, so a request for the best seats looks at row A first.
- **The standing area** has 40 places and an outline of four corners; its places have no seat and no coordinates of their own.
- **The shape** is the stage, drawn and never sold. Its label is read by a picker to a screen reader.
- **What a ticket prints** for `S1-B-2`: "Stalls", "B", "2", and the entrance, "Door 2".

`npm test` holds this chart to the reference validator, so it stays valid as the format reads it.

## Heights, in registered `ext` keys

The format gives `ext` no meaning, but for the keys SPEC.md registers ("Registered keys"). Since 1.1.0 four are registered, for a reader that draws the venue in three dimensions; each is a number in the chart's units, and each is optional:

| Key | Written on | What it is |
|---|---|---|
| `elevation` | a level, or a section | the height of the floor under the front row, above the floor of the first level; a section's value is used instead of its level's |
| `rake` | a section, or a level | how much the floor rises from one row to the next; a section's value is used instead of its level's |
| `height` | a shape of kind `stage` or `wall` | the height of the stage's deck, or of the wall |
| `depth` | a shape of kind `stage` | how far the stage's deck reaches past its drawn shape, away from the seats |

A shape has no id, so its keys are on the shape itself. A reader that draws heights uses its own value for a key that is absent, is not a number, or lies outside what it supports; `docs/picker.md`, "The venue's heights", gives the values the picker's 3D view uses. A reader of 1.0 ignores these keys, as it ignores every key it does not know. The sample `balcony-heights` is `balcony-2-levels` with its balcony raised to 4.5 m, rising 0.3 m a row, and a stage 1 m high that reaches 3 m upstage.

## Reading and checking a chart in code

```ts
import { parseChart } from 'open-seatmap/format';

const { chart, problems } = parseChart(text);
if (chart === null) for (const problem of problems) console.log(problem.rule, problem.path, problem.message);
```

`parseChart` reads the text as SPEC.md, "Reading a chart", says (a byte order mark and anything that is not JSON are refused, a key held twice is read as its last value, a number is read as a double) and validates it. `parseChartBytes` takes the bytes of a file and refuses them before reading where they are more than `chartBytes`. `validateChart` validates a chart already parsed. Each problem has its rule's id, a JSON Pointer to the place, and a message.

## Splitting, versions and conformance

- **Splitting.** A large chart may be served as an index and one document for each section, so that a picker reads only the sections a buyer opens (SPEC.md, "Splitting a chart"). `splitChart` and `joinChart` of `open-seatmap/format` do it, byte for byte as `split.vectors.json` says.
- **Versions.** A chart says `"schemaVersion": 1`. How the specification's own version moves, and what a reader of version 1 does with a chart of another, is [`versioning.md`](versioning.md) and SPEC.md, "Versions and readers".
- **Conformance.** A validator of another language conforms when it enforces every rule; `samples/invalid/index.json` holds it to that: it accepts the files listed as `valid`, refuses the `fixtures` (for the rule each names, where it reports ids), refuses each `ceilings` entry at its lowered ceiling and accepts it one higher, and resolves the category of each seat of the `seatCategories` entries as listed (SPEC.md, "Validator conformance"). A splitter conforms when it reproduces the vectors.
- **The schema** is served at its `$id`, `https://open-seatmap.github.io/open-seatmap/spec/v1/chart.schema.json`, once the site is published, for an editor that validates as you type.
