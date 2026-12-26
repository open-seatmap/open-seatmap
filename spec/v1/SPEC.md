# The seat map format, version 1

Specification version 1.1.0.

A chart is the seating plan of a venue, as one JSON document: price categories, and levels that hold sections of rows of seats, tables with seats, standing areas, and shapes that are only drawn. This folder is the whole format. Everything in it can be copied as it is and used without the rest of the repository.

| File | What it is |
|---|---|
| `SPEC.md` | this text |
| `chart.schema.json` | the shape of a chart, as a JSON Schema (draft 2020-12) |
| `text.json` | the code point lists of the printable-text rule, with the noncharacters, which no string of a chart holds |
| `ceilings.json` | the ceilings: the most of each thing a chart may hold |
| `samples/*.chart.json` | charts a reader must accept |
| `samples/invalid/*.chart.json` | files a reader must refuse |
| `samples/invalid/index.json` | which rule each of those breaks, the ceiling entries, and the seat category entries |
| `split.vectors.json` | what the split of a chart into an index and section documents is: the vectors a splitter must reproduce |
| `MANIFEST.json` | the SHA-256 of every other file of this folder |

A chart is valid when it is read as "Reading a chart" says, matches the schema, and keeps every rule below. The schema cannot state all of them, so a validator is a schema check followed by checks in code.

## A chart

| Object | Fields | Notes |
|---|---|---|
| chart | `schemaVersion`, `name`, `units`, `categories`, `levels`; optional `$schema`, `ext` | `schemaVersion` is `1`. `units` is `"cm"` or `"m"`, the unit of every coordinate. `$schema` is for editors and is not read; it is any string that is well-formed (below) |
| category | `id`, `name`, `color`; optional `ext` | `color` is `#RRGGBB` |
| level | `id`, `name`; optional `sections`, `areas`, `tables`, `shapes`, `ext` | holds at least one section, area or table |
| section | `id`, `name`, `defaultCategory`, `rows`; optional `entrance`, `ext` | |
| row | `id`, `label`, `seats`; optional `category`, `ext` | |
| seat | `id`, `label`, `x`, `y`, `rank`, `flags`; optional `category`, `ext` | `flags` holds any of `wheelchair`, `companion`, `restricted_view`, each once |
| area | `id`, `name`, `capacity`, `defaultCategory`, `shape`; optional `entrance`, `ext` | a standing area: `capacity` places that are counted and have no seat; `shape` is its outline |
| table | `id`, `name`, `defaultCategory`, `seats`; optional `entrance`, `ext` | |
| shape | `kind`, `points`; optional `label`, `ext` | `kind` is `stage`, `wall` or `decor` |

**The flags of a seat** say what kind of place the seat is.

- `wheelchair`: a space for a wheelchair user, where a wheelchair stands. The rules below call it a wheelchair seat.
- `companion`: a seat for the person who comes with a wheelchair user. The rules below call it a companion seat.
- `restricted_view`: a seat from which part of what is shown cannot be seen.

A seat may carry more than one of them. The flags describe the seat, and the one rule of the format that reads them is `companion-needs-wheelchair`.

A name, a label and an entrance are printable text (below). An id matches `^[A-Za-z0-9][A-Za-z0-9_.-]{0,63}$` as a whole string.

**The strings of a chart.** No string of a valid chart holds a lone surrogate, which is half of a pair with the other half missing. And none holds a noncharacter, which is one of the 66 code points that are set aside for good and stand for no character: U+FDD0 to U+FDEF, and the last two code points of each of the 17 planes, from U+FFFE and U+FFFF to U+10FFFE and U+10FFFF. They are the list `noncharacters` of `text.json`. A name, a label and an entrance are held to both by the text rule; an id and a category by their pattern; the keys of an `ext` by their pattern and its strings by its bounds; and `units`, a `color`, a `kind` and a flag by the schema, which says what each may be, as it says for every other key by knowing each property by its name. That leaves `$schema`, which no rule reads. It may be any string but one that holds a lone surrogate or a noncharacter: such a chart is refused, under the rule `schema`.

There are two reasons. A text in UTF-8 cannot hold a lone surrogate, so a file can only carry one as a JSON escape, and a chart read from that file could not be written again. And a chart is then I-JSON (RFC 7493) once it is read: no string and no key of it holds a surrogate or a noncharacter, no object holds a key twice, and its numbers are doubles. Software that takes nothing but I-JSON, as a library for the form of "The bytes of a document" may, takes every valid chart and every document made from one. This is said of the chart as it is read, not of every file. A file may write a key twice, which I-JSON does not allow, and "Reading a chart" says which value is read. And a file may write a number with more digits than a double holds, which I-JSON advises against: `2.00000000000000000001` is in a valid sample. As it is read, that number is a double ("Numbers").

**Ids and names.** An id tells a thing apart and a name is what people read. The ids of levels and of categories are unique, each in its namespace (rules `id-unique` and `category-id-unique`). Their names need not be: two levels with one name are valid, and so are two categories with one name. Only the names of sections, areas and tables are held unique (rule `place-name-unique`), because a ticket prints them.

**The category of a seat.** A section, an area and a table each name a category with `defaultCategory`. A row and a seat may name one with `category`, so that the front rows of a section, or one seat with a poor view, can be priced apart without splitting the section. Every reader resolves the category of a seat the same way:

1. the seat's own `category`, when it has one;
2. else the `category` of its row, when the seat is in a row and the row has one;
3. else the `defaultCategory` of its section or of its table.

A seat at a table has no row, so step 2 does not apply to it. A standing area has one category, its `defaultCategory`.

**Entrance.** A section, an area and a table may each say their `entrance`: the door a ticket sends its holder to.

**Rank.** `rank` is a whole number from 1 up. A lower rank is a better seat: 1 is the best. Ranks compare across the whole chart, whatever the level, the section or the table, and seats may share one.

**The label of a shape.** A shape may carry a `label` that says what it is: "Stage", "Bar", "Exit". It is printable text like a name. No rule reads it and it need not be unique; a picker may draw it and read it to a screen reader.

## Numbers

A number of a chart is read as an IEEE 754 double, which is what the JSON parser of most languages gives. That settles the following, the same in every reader:

- A number that is not finite as a double is refused, whether it is written `1e999` or as a whole number of 400 digits, which another language could hold exactly. Outside `ext` the bounds of the schema refuse such a number too. In an `ext` nothing else does, and there it is the rule `ext-bounds`.
- A whole number is a double without a fraction, however it is written: `2`, `2.0`, `2e0` and `20e-1` are the same rank. `1.5` is not a whole number. `schemaVersion`, `rank` and `capacity` are whole numbers.
- A number is the double it reads as. `2.00000000000000000001` reads as 2, so it is the whole number 2; a coordinate written with more digits than a double holds is the nearest double, and that double is what a bound is compared with.
- `-0` is zero.
- `true` and `false` are not numbers. A `schemaVersion` of `true` is refused, though in some languages `true` equals 1.

A reader that writes a chart again may write a number in another form of the same double. A writer does not rely on more than a double holds: a whole number above 9,007,199,254,740,991 in an `ext` may come back changed.

## The rules

Each rule has an id. The reference validator reports every problem with the id of its rule, a JSON Pointer to the place, and a message. Another validator does not have to report ids; when it does, it uses these.

| Rule id | The rule |
|---|---|
| `schema` | The file is read as "Reading a chart" says, and the chart matches `chart.schema.json`. The schema refuses a property it does not know. A `$schema` that holds a lone surrogate or a noncharacter is refused under this rule too; the schema cannot state that, so it is checked in code. |
| `id-safe` | Every id matches its pattern as a whole string: an id with a line end in it, at its end or elsewhere, is refused. The value of a `defaultCategory` and of a `category` is an id and is held to the same pattern. |
| `id-unique` | Level, section, row, seat, area and table ids share one namespace and are unique across the chart, whatever their kind. |
| `category-id-unique` | Category ids are a namespace of their own. They are unique among categories, and may equal an id of another kind. |
| `category-known` | Every `defaultCategory`, and every `category` of a row or of a seat, equals the id of a category of the chart. |
| `coordinate-finite` | Every `x`, every `y` and every coordinate of an outline is a finite number, as "Numbers" defines it. |
| `seat-label-unique` | Seat labels are unique within their row, and within their table. Two labels are the same when their label keys (below) are equal. |
| `row-label-unique` | Row labels are unique within their section, compared the same way. |
| `place-name-unique` | Section, area and table names are unique across the chart as one set, whatever their kind and their level, compared the same way. A ticket prints the name of the section, area or table, then the row label, then the seat label, and never the level. |
| `text-printable` | Every name, label and entrance, the label of a shape included, is printable text (below). |
| `companion-needs-wheelchair` | A companion seat has a wheelchair seat in its row or at its table, and that seat is another seat than itself. A seat may be both; it then still needs another wheelchair seat. A table counts as the row. |
| `capacity-range` | The capacity of a standing area is a whole number from 1 up. How large it may be is the ceiling `placesPerArea`. |
| `ext-bounds` | An `ext` is within its bounds (below). |
| `ceiling` | The chart holds no more of anything than the ceilings (below) allow. |

**Whole strings.** A pattern of the schema matches a whole string. In some regex dialects `$` also matches before a final line end, and in some at the end of every line, so the schema does not rest on `$` alone. Beside every pattern that ends with `$` it either refuses a string that holds a line end, by a `not` (ids, the keys of an `ext`, printable text), or fixes the length (`color`). The line ends are the five code points a dialect may take for one: U+000A, U+000D, U+0085, U+2028 and U+2029. The pattern of an id, of a key and of a text refuses each of them already; the `not` only takes the dialect out of the answer. It names the type `string`, so that a value that is not a string is refused for its type and is a `schema` problem. A validator that does not use the schema matches against the whole string.

The schema states some of the rules in part, and the same rule keeps its id whichever layer finds the fault:

- A refusal by the schema of a name, a label or an entrance for its pattern, its line end or its length is `text-printable`; of an id, a `defaultCategory` or a `category` for its pattern or its line end, `id-safe`; of anything inside an `ext`, `ext-bounds`; by the `if` and `then` of a list of seats, `companion-needs-wheelchair`. A name or an id that is not a string at all is `schema`.
- A coordinate that is a number and not finite is `coordinate-finite`, whichever keyword refuses it.
- A refusal by a `maxItems`, a `maximum` or a `minimum` that states a ceiling is `ceiling`. Any other refusal of a `capacity` is `capacity-range`.
- A number that is not finite is never a `ceiling`, though it is above every `maximum`: it is not a large number, it is no number of a chart. Where a ceiling exists it is `coordinate-finite` for a coordinate, `schema` for a rank (it is no whole number), `capacity-range` for a capacity, and in an `ext` it is `ext-bounds`.
- Every other refusal by the schema is `schema`, and so is a file that is not UTF-8 or not JSON.

A validator may stop at the first refusal of the schema. The rules the schema cannot state are checked on a chart the schema accepts, and the reference validator then reports every problem it finds.

Labels are copied onto tickets. Two seats that print the same section, row and seat cannot be told apart at the door, and a label that holds a line break or a right-to-left override can print as another label. The label rules and the text rule are what stops both.

## Printable text

The rule is stated by explicit code points, so that every implementation gives the same answer for every string. No Unicode category and no Unicode version is consulted.

The four lists are `text.json`: `spaces`, `ignorable`, `forbidden` and `noncharacters`, each a list of ranges `[first, last]` of code points, as integers, both ends included, and `maxCodePoints`. A validator reads its lists from that file and holds none of its own. The description of `$defs/text` in the schema repeats them for a reader.

A text is printable when all of these hold:

1. It has 1 to `maxCodePoints` (100) code points. The count is in code points, not in code units, and it counts every code point, an ignorable one too.
2. It is well-formed: it holds no lone surrogate.
3. It holds no forbidden code point. These are the controls, the characters that reorder or hide text, and the characters that are blank where a reader expects ink.
4. It has at least one code point that is neither a space nor ignorable.
5. It does not begin or end with a space, where the beginning is the first code point that is not ignorable and the end is the last one. An ignorable code point prints as nothing by itself, so a space behind one at the edge is at the edge.
6. It holds no noncharacter. No string of a chart does ("The strings of a chart"); in a name, a label or an entrance it is this rule that refuses one.

The ignorable code points are the two joiners and the variation selectors. They are allowed anywhere, because Persian spelling, joined emoji, emoji presentation, some names and Mongolian script need them. A code point of the list is ignorable wherever it lies: U+E0100 to U+E01EF, beyond the basic plane, as much as U+FE0F.

A space is allowed inside a text. U+180E, the Mongolian vowel separator, is on the list of spaces: it is part of ordinary Mongolian spelling inside a word, and at the edge of a text it would be a blank like any other.

Nothing else is refused. A private-use code point, an unassigned one but for the noncharacters, and a format character that is on none of the lists (U+0600, for one) are accepted, and the `edges` sample holds one of each: a validator that asked a Unicode table for the category of a code point would refuse what this rule allows.

The pattern of `$defs/text` states rules 3, 4, 5 and 6 for the basic plane, with `\uXXXX` escapes only, and gives the same answer with or without a Unicode flag. What it cannot say is checked in code: the listed code points outside the basic plane, among them the noncharacters from U+1FFFE on, and lone surrogates.

### Label keys

Two labels, or two names, are the same when their label keys are equal. The label key of a text is made in this order:

1. Remove every ignorable code point.
2. Replace every space code point by U+0020.
3. Replace every run of U+0020 by one U+0020.

Nothing else changes: no case folding and no normalization. So `2` and `2` followed by U+FE0F are one label, `A 1` with a space and `A 1` with a no-break space are one label, and `a` and `A` are two.

### What the text rule does not cover

Look-alikes that need Unicode data are not caught: a composed character against its decomposed form, and letters of two scripts that look the same. The rule consults no Unicode table on purpose, and a rule that did would give different answers under different Unicode versions. A service that needs more compares on top of this rule, not in place of it.

## Extension fields: `ext`

Every object of a chart may carry an optional `ext`: the chart, a category, a level, a section, a row, a seat, an area, a table, a shape. It is the one place for fields that are not the format's own, and a writer that keeps fields of its own puts them there, under a prefix of its own.

Its bounds are all that a validator checks of it:

- It is an object of at most 16 keys.
- Each key matches `^[a-z][a-z0-9_]{0,31}$` as a whole string: a key with a trailing line feed or carriage return is refused.
- Each value is a string of at most 256 code points with no lone surrogate and no noncharacter, or a number that is finite as a double, or `true` or `false`. The string is otherwise free: it is not printable text, and it may be empty.
- It is flat: a value is never `null`, a list or an object.

The schema states the count, the keys, the three kinds of value and the length. The lone surrogate, the noncharacter and the finite number are checked in code.

The format gives `ext` no meaning. No rule reads it: not the uniqueness of ids, labels or names, not the label key, not the category of a seat, not a ceiling. No service may change what it does because of a key that this specification has not registered.

Registered keys:

| Key | On | Meaning | Since |
|---|---|---|---|
| `elevation` | level, section | A number: the height of the floor under the place's front row above the floor of the first level, in the chart's units. A section's value is used instead of its level's. | 1.1.0 |
| `rake` | section, level | A number: how much the floor rises from one row to the next, in the chart's units. A section's value is used instead of its level's. | 1.1.0 |
| `height` | shape of kind `stage` or `wall` | A number: the height of a stage's deck, or of a wall, in the chart's units. | 1.1.0 |
| `depth` | shape of kind `stage` | A number: how far a stage's deck reaches past its drawn shape, away from the seats, in the chart's units. | 1.1.0 |

A reader that draws heights uses its own value for a key that is absent, is not a number, or lies outside what it supports.

## Ceilings

Every size has a ceiling, and a validator enforces it. The numbers are `ceilings.json`, and a validator reads them from that file. Each bounds a named thing:

| Ceiling | Value | What it bounds |
|---|---|---|
| `categories` | 64 | the categories of a chart: the legend of a map |
| `levels` | 32 | the levels of a chart: the level switch of a map |
| `sectionsAndTables` | 1,000 | the sections and tables of a chart, counted together: a service that says how many seats are free has one entry for each |
| `areas` | 100 | the standing areas of a chart: one such entry each |
| `rowsPerSection` | 500 | the rows of one section: the list of a section's rows |
| `seatsPerRow` | 500 | the seats of one row: a row read out as a list |
| `seatsPerTable` | 100 | the seats at one table, which is drawn as one group |
| `seatsPerSection` | 5,000 | the seats of one section over all its rows: what is read at a time for one section, and the list of its taken seats |
| `seats` | 30,000 | the seats of a chart, in rows and at tables: the largest chart a reader of this version is asked to take. It is raised only together with a measurement, kept in this repository, at the new number |
| `placesPerArea` | 100,000 | the capacity of one standing area |
| `places` | 100,000 | the capacities of all the standing areas of a chart, added up |
| `shapesPerLevel` | 500 | the shapes of one level: what is drawn that is not a seat |
| `pointsPerShape` | 1,000 | the corners of one shape, and of the outline of one standing area |
| `coordinateAbs` | 10,000,000 | how far from zero a coordinate may be, in either direction, so that the arithmetic of a renderer stays finite |
| `rank` | 1,000,000 | the largest rank of a seat |
| `chartBytes` | 16,777,216 | the bytes of a chart, counted before they are parsed |

The schema states the ones it can, with `maxItems`, `maximum` and `minimum`: `categories`, `levels`, `rowsPerSection`, `seatsPerRow` (on every list of seats, so on a table's too), `shapesPerLevel`, `pointsPerShape`, `coordinateAbs`, `rank` and `placesPerArea`. The others are totals, or belong to one kind of list, and are checked in code. `chartBytes` is checked on the bytes.

These are the ceilings of the format. A reader may be given lower ones, and a service that holds its own charts to less says so in its own contract. A reader is never given higher ones: the reference validator refuses an override above the format's number, so that a chart one reader accepts is a chart every reader of the format may be handed.

**Too large.** A chart that is refused, and for which every problem found is a `ceiling`, is too large for this reader and is not thereby invalid. A reader promises this answer only for a chart that is otherwise valid. A chart that is above a ceiling and also breaks another rule may be reported as too large, as invalid, or as both: a validator may stop at the first refusal of the schema, and a chart above a ceiling that the schema states is then not examined further.

## Reading a chart

A chart is text in UTF-8, and it is JSON as RFC 8259 defines it. A reader gives one answer for a file, however the file reaches it.

- **Bytes.** A reader that is handed bytes refuses bytes that are not well-formed UTF-8, and puts nothing in their place: a byte that is no UTF-8 at all, a letter written in more bytes than its one form, a surrogate written as three bytes, a file in UTF-16. A reader that is handed text which something else decoded cannot tell how it was decoded, so a file is handed to a reader as bytes.
- **The byte order mark.** Every reader refuses a text that starts with U+FEFF (the bytes EF BB BF). It does not drop the mark: some decoders drop it and some keep it, and a file must have one answer.
- **JSON only.** `NaN`, `Infinity`, comments, trailing commas and single quotes are not JSON, and a text that holds one is refused, though the parser of some languages reads them.
- **Size.** A reader counts the bytes before it parses, and refuses more than `chartBytes` without parsing them. That refusal is a `ceiling`.
- **One problem.** Bytes that are not UTF-8, a mark, and a text that is not JSON are each refused as one `schema` problem.
- **Duplicate keys.** A key that an object holds twice is read as its last value. A file may hold one, and a valid sample does, so a reader does not read chart files with a parser that refuses a repeated key.
- **Hostile documents.** A reader does not fail on a hostile document. Deep nesting, a key named `__proto__`, a number such as `1e999` and a list of a hundred thousand items each get a refusal, and none makes the reader throw, hang, or change anything outside the document it was handed.

## Splitting a chart

A map does not need every seat at once. A chart can be split into an **index**, which holds everything of the chart but the rows and seats of its sections, and one **section document** for each section, which holds that section whole. A reader draws the venue from the index, and reads the document of a section when someone looks at that section.

Splitting is a function of the chart and of nothing else: no clock, no setting, no order in which a language happens to keep keys. The same chart gives the same documents in every implementation, byte for byte. "The bytes of a document" says what the bytes are, and `split.vectors.json` holds an implementation to it.

Only sections are split off. A table and a standing area stay whole in the index, a table with its seats: a table is small, and a venue of tables would otherwise be hundreds of documents.

### What is split

A splitter is handed a chart as a validator is. It validates the chart first, by every rule of this document, and for a chart it refuses it writes no document. So everything below is about a valid chart, in which every section has a row and every row has a seat. Every string of a valid chart is well-formed and holds no noncharacter, and every number is finite ("The strings of a chart"). So every document of a split can be written: there is no valid chart whose index or section document has no bytes.

### Copied

"Copied" means that the value is in the document as it is in the chart: an object with the same keys and the same values, a list with the same items in the same order, a string with the same code points, a number that is the same double. Nothing is normalized, sorted, rounded or left out. Two rules follow from it:

- A key the chart does not have is not in the document. No key is written with `null`, with an empty list or with an empty object where the chart has no such key.
- A value the chart has is kept, though it is empty. A level with `"tables": []` has `"tables": []` in the index, and an `ext` without keys stays an `ext` without keys.

### The index

The index is an object with these keys and no other:

| Key | Value |
|---|---|
| `schemaVersion` | `1` |
| `kind` | `"chart-index"` |
| `chartSchema` | the `$schema` of the chart, copied, when the chart has one. The index has no `$schema`: that address is of the schema of a chart, and the index is not a chart |
| `name`, `units`, `categories` | copied |
| `ext` | copied, when the chart has one |
| `levels` | one level entry for each level of the chart, in the order of the chart |

A **level entry** has `id` and `name`, copied, and each of `sections`, `areas`, `tables`, `shapes` and `ext` when the level has that key, and only then. `areas`, `tables`, `shapes` and `ext` are copied, so a table is in the index with its seats. `sections` holds one section entry for each section of the level, in the order of the level.

A **section entry** has these keys and no other:

| Key | Value |
|---|---|
| `id`, `name`, `defaultCategory` | copied |
| `entrance` | copied, when the section has one |
| `seatCount` | the number of seats of the section, over all its rows |
| `seatsByCategory` | an object: for each category that at least one seat of the section has, the id of the category as the key, and the number of seats of the section that have it as the value. The category of a seat is the one that "The category of a seat" resolves, and no other rule is used here: the seat's own, else its row's, else the `defaultCategory` of the section. A category that no seat of the section has is not a key, so every value is a whole number from 1 up and the values add up to `seatCount` |
| `bounds` | `[minX, minY, maxX, maxY]`: the smallest `x`, the smallest `y`, the largest `x` and the largest `y` among all the seats of the section |
| `rows` | one row entry for each row of the section, in the order of the section |

A **row entry** has these keys and no other: `id` and `label`, copied; `seatCount`, the number of seats of the row; and `span`, the coordinates of three seats of the row as `[x, y, x, y, x, y]`: its first seat, the seat at index `floor(seatCount / 2)` counting from 0, and its last seat. A row of one seat gives that seat three times, a row of two gives its second seat twice, and a row of four gives its seats 0, 2 and 3.

No arithmetic touches a coordinate. The numbers of a `span` are copied from seats, and each number of `bounds` is found by comparing and is the `x` or the `y` of some seat. So two implementations cannot differ by a rounding. A `seatCount` and a value of `seatsByCategory` are counts.

A section entry is what a map needs before it shows seats: where the section is, how its rows run, and how many seats it has in which category. It does not hold the `ext` of the section, a row entry does not hold the `category` or the `ext` of the row, and neither holds a seat. Those are in the section document.

**Whose counts these are.** `seatsByCategory` counts the seats of a section by the categories of the chart, as the chart gives them. It says nothing of an event. A seller that prices the seats of an event otherwise than by the chart's categories must not show these counts as the counts of that event.

**The size of the index.** The index is small when the seats of a chart are in sections with rows of many seats, because a row is then one entry instead of its seats: for 30,000 seats in rows of 25, the index is about a twentieth of the chart. It is not small otherwise, and nothing here bounds it below the chart. Every table is in the index whole, with each of its seats, so a chart of 30,000 seats that are all at tables has an index as large as the chart, about 2 MB, and no section document. And a row entry is about as large as a seat, so a chart whose rows hold one seat each has an index nearly as large as the chart too. A reader that needs a small first document for such a chart does not get it from this split.

### The section document

There is one for each section of the chart, in the order of the chart: the levels in their order, and within a level its sections in their order. It is an object with these keys and no other:

| Key | Value |
|---|---|
| `schemaVersion` | `1` |
| `kind` | `"chart-section"` |
| `levelId` | the `id` of the level the section is on |
| `section` | the section, copied whole: its `id`, `name` and `defaultCategory`, its `entrance` and its `ext` when it has them, and its rows with every seat, every `category` and every `ext` |

A chart without a section has an index and no section document.

### Where each `ext` goes

Splitting reads no `ext` and loses none. Every `ext` of the chart is copied, whole, into exactly one document, whatever its keys are and whether or not the splitter knows them:

| The `ext` of | is in |
|---|---|
| the chart, a category, a level | the index |
| an area, a table, a seat at a table, a shape | the index, in the area, the table, the seat or the shape |
| a section, a row, a seat of a row | the document of that section |

The index does not repeat the `ext` of a section. A reader that needs it reads the document of that section.

### Putting the chart together again

Nothing is lost by splitting. The chart is put together from the index and all the section documents: take the index, name `chartSchema` `$schema` again, drop `kind`, and put in the place of each section entry the `section` of the document whose `levelId` is the `id` of that level and whose section has the `id` of the entry. Joining the split of a valid chart gives a chart equal to it, value for value. That sentence is what "nothing is lost" means.

The counts, the bounds and the spans of the index are not read when joining. A joiner refuses a set of documents in which a section entry has no document on its level, a section has two documents, or a document belongs to no section entry. It checks nothing else: documents that came from somewhere else are a chart only when a validator accepts what was joined.

### The bytes of a document

An index and a section document are stored, compared and hashed as bytes, so their bytes are fixed. A document is JSON in UTF-8, written in this one way:

1. **Nothing that is not needed.** No space, tab or line end between tokens, no byte order mark at the start and no line end at the end. The first byte is `{` and the last is `}`.
2. **Keys in order.** The members of every object, at every depth, are written in ascending order of their keys. Keys are compared by their UTF-16 code units, each unit as a number, which is the order of RFC 8785; a key that is the beginning of another comes first. Every key of these documents is ASCII (the names this specification gives, the keys of an `ext`, and the ids of categories), and for such keys this is also the order of their code points and of their bytes: `-` and `.` come before the digits, the digits before the capital letters, the capital letters before `_`, and `_` before the small letters. So `"10"` is before `"2"`, `"B"` before `"a"`, and `"seatCount"` before `"seatsByCategory"`. The order in which the chart file, a parser or a language holds the keys plays no part. A list is never reordered.
3. **Strings.** A string is `"`, its code points, and `"`. U+0022 is written `\"` and U+005C is written `\\`. U+0008, U+0009, U+000A, U+000C and U+000D are written `\b`, `\t`, `\n`, `\f` and `\r`. Every other code point below U+0020 is written as `\u00` and two hexadecimal digits in lower case: U+001F is `\u001f`. Every other code point is written as itself, in UTF-8, and never as an escape: `/`, U+007F, U+2028 and U+2029, a letter outside ASCII, and a code point beyond the basic plane, which is four bytes and not two escaped surrogates. No string is normalized.
4. **Numbers.** A number is the double it was read as ("Numbers"), and is written from that double, not from the text it came in:
   - Zero is `0`, and negative zero is `0` too.
   - A negative number is `-` followed by the form of its absolute value.
   - For a positive number, take its **digits**: the shortest run of decimal digits `d1 d2 ... dk`, with `d1` not 0, for which there is a whole number `n` such that `0.d1d2...dk` times 10 to the power `n` reads as the same double. When several runs of that length do, it is the one whose value is nearest to the exact value of the double, and of two equally near the one whose last digit is even. Then:
     - when `k <= n <= 21`, the digits followed by `n - k` zeros: `100`, `123456789012345680000`;
     - else when `0 < n <= 21`, the first `n` digits, a `.`, and the other digits: `99.99`;
     - else when `-6 < n <= 0`, `0.`, then `-n` zeros, then the digits: `0.000001`, for which `n` is -5;
     - else the first digit, then a `.` and the other digits when there are any, then `e`, then `+` or `-`, then `n - 1` without its sign and without leading zeros: `1e+21`, `1e-7`, `1.5e-7`, `1.7976931348623157e+308`.

   So a whole number below 10 to the power 21 has no fraction and no exponent: `1` and never `1.0`, whether the chart said `1`, `1.0` or `1e0`.
5. **The other values.** `true` and `false`. No document holds `null`.

This is the form of RFC 8785, the JSON Canonicalization Scheme: the bytes of a document are what that scheme gives for the document. This section is meant to add nothing to that form and to leave nothing of it out, and no difference between the two is known. On two points the scheme has no sentence and this section has one: no byte order mark at the start, and no line end at the end. The scheme forbids whitespace between tokens and names neither of the two; the bytes of its own samples have neither. The number form is the one ECMAScript gives a number, which the scheme takes over.

The scheme asks that what it is handed be I-JSON. Every valid chart is, once it is read, and so is every document of its split ("The strings of a chart"). So an implementation may hand a document to any conforming library of that scheme, with its numbers as doubles, and store what comes back; a library that refuses what is not I-JSON refuses no document of a valid chart. The rules are stated here in full all the same, so that this folder is enough.

Two things are narrower here than in that scheme, and neither is a difference of form. A document holds no `null`, which the scheme can write. And every key of a document is ASCII, so the one rule of the scheme on which languages differ by nature, the order of keys beyond ASCII, never decides the bytes of a document: by UTF-16 code unit a key that holds U+1F600 comes before a key that holds U+FB33, and by code point after it. One entry of `canonical` in the vectors has such keys, the seven of the sample that the scheme gives for sorting, in the scheme's order, so that a writer is seen to follow the scheme and not an order of its own.

When a document is hashed, the hash is of these bytes. The format fixes the bytes and nothing about keeping them: where the documents are stored, under which names or hashes, and how a reader finds the document of a section belong to the service that stores them. All the documents of one split belong to one chart. A hash of the chart, where one is kept, is the hash of the bytes of the chart file, not of any document.

### The vectors

`split.vectors.json` holds:

- `vectors`: charts and their split. Each entry has a `name`; `chart`, which is either a string, the path of a sample from this folder, read from its bytes as "Reading a chart" says, or an object, the chart itself; `index` and `sections`, the index and the section documents in their order, as JSON values; and `bytes`, which gives for the index and for each section document, in the same order, `length`, the number of its bytes, and `sha256`, the SHA-256 of its bytes in lower-case hexadecimal. There is one entry for every sample a validator must accept, and one for each of a set of small charts that each isolate a rule.
- `refused`: values a splitter refuses. Each entry has a `name`; `chart`, the value itself and never a path; and `rule`, the rule the value breaks.
- `canonical`: the rules of "The bytes of a document", apart from any chart. Each entry has a `name`; `json`, a JSON text; and `canonical`, the text that the value read from `json` is written as. The value is read as a chart is read: its numbers as doubles, and a key written twice as its last value. The bytes are the UTF-8 of `canonical`. The entries hold what the other lists cannot: the vectors file is JSON itself, so a negative zero or `1.0` can stand in it only inside a text. One of them has keys beyond ASCII, which no document has, in the order of RFC 8785.
- `counts`: how many entries each list has.

The values `index` and `sections` are there so that a difference can be found. In them, as anywhere in a JSON file, a number may be written in another form of the same double.

### Provisional

The chart is the format. The index and the section document are provisional: they are fixed by the vectors of this version of the specification. The rule of "Versions and readers" that no property is added, removed or renamed inside major version 1 is about charts. A later 1.y may change what an index or a section document holds; it then changes the vectors with it, and says so under a new specification version. Nothing inside a document says which version of the specification wrote it, so whoever stores documents records that version with them.

## Versions and readers

The schema refuses a property it does not know, on purpose: when a validator says yes, every rule was checked. That decides what a later version may do.

1. A chart carries `schemaVersion`, the major version, and nothing else about versions. A reader handed a `schemaVersion` it does not implement refuses with one `schema` problem that names the number.
2. Inside major version 1, a later minor version may only raise a ceiling, register a meaning for an `ext` key, and add samples, fixtures, vectors and clarifications. It never adds, removes or renames a property outside `ext`, never changes the bounds of `ext`, never forbids a code point that was allowed, and never changes the label key. Any of those is `schemaVersion` 2, under `spec/v2/`.
3. So a reader of 1.x validates a chart written under a later 1.y by its own rules, and the only thing that can refuse it is one of the reader's own ceilings. "Too large", as defined under Ceilings, tells "larger than this reader takes" from "invalid". A reader does not fail on an `ext` key it does not know: it ignores the key, and keeps it when it writes the chart again.
4. A patch version changes no answer of the reference validator.

## Validator conformance

Conformance has levels, and this is the first: the validator's. An implementation conforms as a validator when it enforces every rule of this document: it reads a file as "Reading a chart" says, reads numbers as "Numbers" says, accepts every chart that keeps every rule, and refuses every chart that breaks one. It takes its code point lists from `text.json` and its ceilings from `ceilings.json`, and it follows the reader rule of "Versions and readers".

The samples hold it to that. A conforming validator

- accepts every file that `samples/invalid/index.json` lists under `valid`;
- refuses every file it lists under `fixtures`;
- for every entry it lists under `ceilings`, refuses the sample when given the entry's lowered ceiling, as too large and for no other reason, and accepts it when given that ceiling one higher (the `chartBytes` entry is about the bytes of the file);
- for every entry it lists under `seatCategories`, resolves the category of each seat of the sample to the one the entry gives for its id.

The samples are cases of the rules and not the whole of them: a rule of this document binds a validator whether or not a file here breaks it.

What conformance is about is whether a file is accepted, the category of a seat, and, for a validator that reports rule ids, the set of ids it reports: for a fixture, the one rule its entry names; for a ceiling entry, `ceiling` alone. The number of problems, their order, their paths and their messages are not part of it.

`index.json` says of every fixture which valid sample it is, what was changed in it, and which rule the change breaks. Whether the schema alone refuses a fixture depends on the validator: a regex engine, a JSON parser and a number type differ between languages. A validator is correct when it refuses every fixture, by its schema layer or by its own checks.

## Splitter conformance

The second level is the splitter's. An implementation conforms as a splitter when it conforms as a validator and splits a chart as "Splitting a chart" says: it refuses what a validator refuses, and for a valid chart it writes the index and the section documents which that section defines, each in the bytes it defines.

The vectors hold it to that. A conforming splitter

- for every entry of `vectors` in `split.vectors.json`, writes an index and section documents, in their order, whose bytes have the `length` and the `sha256` the entry gives. Read as JSON, they are then the entry's `index` and `sections`;
- for every entry of `refused`, refuses the value and writes no document;
- for every entry of `canonical`, writes the value read from `json` as the bytes of `canonical`.

The vectors are cases of the rules and not the whole of them, as the samples are for a validator: a rule of "Splitting a chart" binds a splitter whether or not a vector would catch its breach.

What this level is about is the documents: how many there are, their order and their bytes. How a splitter reports a refusal is not part of it. Neither is joining: "Putting the chart together again" says what a joiner does, and no vector asks for one.

An implementation says which level it claims. There are two because they are needed at different times. An implementation that only validates charts needs the first; one that also serves a chart section by section needs the second.

## Copying this folder

`MANIFEST.json` lists every file of this folder but itself:

```json
{
  "spec": "1.1.0",
  "files": {
    "SPEC.md": "<sha256>",
    "samples/club-12.chart.json": "<sha256>"
  }
}
```

`spec` is the version of this specification. Each key of `files` is the path of a file from this folder, with `/` between its parts, and its value is the SHA-256 of the bytes of that file in lower-case hexadecimal. A path holds only ASCII letters, digits, `.`, `_` and `-` between its `/`. The keys are in ascending order of their bytes, the file is indented by two spaces and ends with one line end, so the manifest has one form and a hash of its own.

The files are hashed as bytes. Their line ends are LF, and a few fixtures are not text at all, on purpose: a tool that rewrites line ends or an encoding while it copies changes what is hashed.

This folder is the one copy of the format that is edited. Whoever uses the format elsewhere copies the folder whole, at a tagged commit of this repository, and keeps with the copy the id of that commit and the SHA-256 of `MANIFEST.json`. A check of the copy, run with the tests of the place that holds it, does three things:

1. it hashes `MANIFEST.json` and compares the hash with the one it kept;
2. it hashes every file the manifest lists and compares each with the hash listed, and fails for a listed file that is not there;
3. it fails for a file of the folder that the manifest does not list.

A change to a rule, a sample or a vector is made here first, under a new specification version, and reaches a copy only when the copy is replaced whole, and the commit id and the hash kept with it are replaced too. Nothing in this repository can check a copy: that check belongs to whoever holds one. For the folder itself, this repository runs steps 2 and 3 on every change (`npm run spec:check`), and `npm run spec:manifest` writes the manifest.
