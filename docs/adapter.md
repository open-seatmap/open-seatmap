# Writing an adapter

The picker makes no network call of its own. Everything it asks of a seating service, it asks through an adapter: an object with the methods of `SeatingAdapter`, which the host application supplies. This text is for whoever writes that object for a service that speaks the documents and routes below. It names every document and every call with all their fields, the codes a refusal carries, and what an adapter must do.

No adapter for a real service is part of this package. The types are in `src/picker/adapter.ts` and the table of codes in `src/picker/codes.ts`. An example of every document, answer, request body and refusal below, as it is on the wire, is the package's `open-seatmap/adapter-examples.json`: data a host's tests can hold the shapes they meet to. Each example in it is `{ "source", "value" }`: `value` is the body, and `source` says where it was taken from, `recorded` for an answer a service gave and `published` for one written from the service's description of its shapes. Every id, hash and time in it is made up.

## How to read this

**The mark.** A field marked `reserved` is set aside: its name and its shape are kept for it, a service may leave it out, and the picker never requires it. Every other field, route and code here is the adapter of this version, and a change to one is a change of the package's major version (`docs/versioning.md`).

**Absent.** A field that may be absent is absent as a key. No document here holds a `null`.

**Ids.** A section id, a seat id and an area id are ids of the chart the map names (`spec/v1/SPEC.md`, "A chart"). Every category id in these documents and requests is the seller's, as "The map" says.

**Times.** `expiresAt` and `now` are epoch seconds. Every other time in a document or a refusal is a number of seconds.

**The service.** "The service" is whatever seating service the adapter talks to. Its origin (scheme, host and port) is a constant of the adapter.

**The session, the tenant and the event key.** A session is what the host application got from its own backend before it opened the picker: a token for the hold routes, and the event key. How it gets one is outside this text. The tenant is the name the service knows the host application by: one constant for every event that application shows.

**Addresses.** An adapter percent-encodes whatever it puts into an address: the tenant, the event key, a section id, a hold id.

## The interface

```ts
interface SeatingAdapter {
  readMap(): Promise<AdapterResult<MapDocument>>;
  readChart(map: MapDocument): Promise<AdapterResult<Chart | ChartIndex>>;
  readChartSection?(map: MapDocument, sectionId: string): Promise<AdapterResult<SectionDocument>>;
  readAvailability(): Promise<AdapterResult<AvailabilityDocument>>;
  readSectionTaken(sectionId: string): Promise<AdapterResult<SectionTakenDocument>>;
  createHold(request: CreateHoldRequest, options: CallOptions): Promise<AdapterResult<Hold>>;
  changeHold(holdId: string, request: ChangeHoldRequest, options: CallOptions): Promise<AdapterResult<Hold>>;
  releaseHold(holdId: string, options: CallOptions): Promise<AdapterResult<{ released: boolean; state?: string }>>;
  readHold(holdId: string): Promise<AdapterResult<Hold>>;
  readCurrentHold?(): Promise<AdapterResult<Hold | null>>;
  refreshSession?(): Promise<void>;
}

type AdapterResult<T> =
  | { ok: true; value: T }
  | { ok: false; code: string; seats?: string[]; area?: string; holdId?: string; expiresAt?: number; now?: number;
      max?: number; version?: number; retryAfterSec?: number };

interface CallOptions { idempotencyKey: string; signal?: AbortSignal }
```

Eight methods are required. `readChartSection`, `readCurrentHold` and `refreshSession` may be left out.

| Method | What it sends | What it answers |
|---|---|---|
| `readMap()` | `GET /v1/{tenant}/events/{eventKey}/map`, no token | the map |
| `readChart(map)` | a request for the chart the map names | the chart, or its index |
| `readChartSection(map, sectionId)` | a request for one section of a chart that was answered as an index | that section's document |
| `readAvailability()` | `GET /v1/{tenant}/events/{eventKey}/availability`, no token | availability |
| `readSectionTaken(sectionId)` | `GET /v1/{tenant}/events/{eventKey}/sections/{sectionId}/taken`, no token | the taken seats of one section |
| `createHold(request, options)` | `POST /v1/holds` with the token; the body is `request` | the hold |
| `changeHold(holdId, request, options)` | `PATCH /v1/holds/{holdId}` with the token; the body is `request` | the hold |
| `releaseHold(holdId, options)` | `DELETE /v1/holds/{holdId}` with the token | whether it was released |
| `readHold(holdId)` | `GET /v1/holds/{holdId}` with the token | the hold |
| `readCurrentHold()` | whatever asks the service for the buyer's live hold for this event, with the token | that hold, or `null` when the buyer has none |
| `refreshSession()` | whatever gets the host application a new session | nothing |

## Answers and refusals

Every method but `refreshSession` answers an `AdapterResult`, and **an adapter never throws**: no method throws, and no promise it returns is rejected.

- **The service answered with a success status.** The adapter answers `{ ok: true, value }`, where `value` is the body, parsed from JSON and otherwise untouched. An adapter renames nothing, adds nothing and leaves nothing out: the types of this package are the shapes on the wire, field for field. An adapter is a request and a check of its status.
- **The service refused.** A refusal is an answer with any other status. Its body is a JSON object whose `detail` is the code, a string, and it may carry fields beside it. The adapter answers `{ ok: false, code }`, where `code` is `detail` unchanged, and copies those of the eight fields below that the body has, under the same names.
- **No answer came.** The request failed, timed out, or was given up through `options.signal`. The adapter answers `{ ok: false, code: 'NETWORK' }`. `NETWORK` is the adapter's own word: no service answers it.

The fields a refusal may carry:

| Field | Type | Comes with | What it is |
|---|---|---|---|
| `seats` | list of strings | `SEAT_NOT_AVAILABLE`, `COMPANION_NEEDS_WHEELCHAIR` | with `SEAT_NOT_AVAILABLE`: ids of seats that could not be had. The list may name only the first seat that was refused. A picker may conclude that the seats named are taken, and nothing of the other seats of the request: they may be taken too, which is why the picker reads the section again. For a request for the best seats that found none to hold, the list is empty. With `COMPANION_NEEDS_WHEELCHAIR`: a list of one, the id of a companion seat the request would newly leave in the hold without a wheelchair space of its row or table: one that is without one after the request and was not before it ("Accessible seats"). Where the request would leave more than one so, it names the first of them in the order of the chart. That seat is not taken, and a picker marks none |
| `area` | string | `SEAT_NOT_AVAILABLE`, when places were asked for | the `id` of the standing area whose places could not be had: the one the request named as `areaId`. This is not the `area` of a hold, which is the printed name |
| `holdId` | string | `HOLD_IN_PAYMENT` | the buyer's other hold, the one that is in payment |
| `expiresAt` | number | `HOLD_IN_PAYMENT` | when that hold ends, in epoch seconds |
| `now` | number | `HOLD_IN_PAYMENT` | the service's clock when it answered, in epoch seconds |
| `max` | number | `HOLD_LIMIT_REACHED` | how many seats and places together one buyer may hold. It may be lower than the map's `rules.maxSeatsPerOrder`, and a picker goes by the `max` it was given |
| `version` | number | `HOLD_CHANGED` | a version of the hold, as the service answers it. The picker reads the hold all the same |
| `retryAfterSec` | number | `HOLD_RATE_LIMITED` | how many seconds to send nothing |

Each may be absent, and is absent for every other code.

**An answer with no code that can be read.** An answer may come and be neither of the first two: a refusal whose body is not JSON, or has no `detail`, or whose `detail` is not a string; or a success whose body is not JSON. A proxy or a gateway in front of a service, and a server of static files, answer with a status of their own and no `detail`. The chart file is such a static file, so a refusal of it never carries a code. The adapter still does not throw, and still answers `{ ok: false, code }`. For an answer with no code that can be read:

1. a status of 500 or more, or 429, is answered as `NETWORK`: the call may or may not have been carried out, as when no answer came;
2. otherwise, a refused chart file is answered as `NOT_FOUND`;
3. anything else is answered as `UNREADABLE`, which is not in the table of codes and so is `unknown`.

`UNREADABLE` is the one word for the third case, so that adapters agree. No adapter makes up another.

## The three documents

The map, availability and the taken seats of a section are public: a request for one carries no token.

Their addresses hold a tenant and an event key. The picker holds neither. **The tenant is a constant of the adapter**, like the origin, and **the event key comes from the adapter's session**.

### The map

`GET /v1/{tenant}/events/{eventKey}/map`

```json
{
  "state": "on_sale",
  "chartHash": "07b06b1383aa636aa9b3a58594cc361393cb92420162836cda1a520c68130491",
  "chartPath": "/charts/07b06b1383aa636aa9b3a58594cc361393cb92420162836cda1a520c68130491.json",
  "categories": { "stalls": { "priceRef": "stalls-evening" }, "balcony": { "priceRef": "balcony-evening" } },
  "rules": { "holdSeconds": 600, "maxSeatsPerOrder": 8, "accessibleSeats": "reserved" },
  "pollSeconds": 5
}
```

| Field | Type | May be absent | Mark | What it is |
|---|---|---|---|---|
| `state` | string | no | | one of `on_sale`, `paused_admissions`, `paused_holds`, `paused_payments`, `closed`. What the picker does in each state is in `docs/picker.md`, "The states of a map". A later release may add a value; an adapter hands on whatever it reads |
| `chartHash` | string | no | | the SHA-256 of the bytes of the chart file, as 64 lower-case hexadecimal digits. Another value means another chart. An adapter may check the file against it, and the picker may use it as a cache key |
| `chartPath` | string | no | | where the chart file is: a path that begins with `/`, on the origin the map was read from, for example `/charts/<chartHash>.json`. "The chart" says how an adapter resolves it |
| `categories` | object | no | | the seller's categories for the event: for each category id, an object with `priceRef` |
| `categories.<id>.priceRef` | string | no | | the host application's own reference to what it sells in that category. The host application resolves it; this package holds no price and no currency |
| `rules` | object | no | | the rules below |
| `rules.holdSeconds` | number | no | | how long a hold lasts, in seconds |
| `rules.maxSeatsPerOrder` | number | no | | the most one order may have, seats and places counted together: a place in a standing area counts as one seat. A service refuses with `HOLD_LIMIT_REACHED` a request that would take a hold's seats and places together over it, and a picker counts the two together as well |
| `rules.accessibleSeats` | string | yes | | `reserved` or `released`: whether the seats the chart flags `wheelchair` and `companion` are kept for the buyers who need them, or sold like any seat. "Accessible seats" says what a service does for each. A map without it is taken as `reserved`, and so is a value the picker does not know. A later release may add a value; an adapter hands on whatever it reads |
| `pollSeconds` | number | yes | | the interval at which the picker polls, in seconds: a number from 1 to 30 is used as it is, and any other value, or none, is 2 (`POLL_SECONDS`). After `SEAT_NOT_AVAILABLE` the picker reads the section again no sooner than this |
| `chartIndexPath` | string | yes | `reserved` | where the index of the chart is, for a chart that is split (`spec/v1/SPEC.md`, "Splitting a chart"). A path like `chartPath`, resolved the same way |
| `overlay` | object | yes | `reserved` | for an event that sells part of the chart in another category than the chart gives it. Its two fields may each be absent |
| `overlay.sections` | object | yes | `reserved` | for a section id, the seller's category id its seats are sold in |
| `overlay.seats` | object | yes | `reserved` | for a seat id, the seller's category id that seat is sold in |

**The seller's categories.** Every category id on the wire is the seller's for this event, what a seat is sold as: the keys of `categories` here, the keys of `free` in availability, the `category` of a held seat and of held places, and the `category` a `bestAvailable` request names. They may differ from the categories the chart gives its seats, because an event may price seats otherwise than the chart groups them. Where an event sells its seats as the chart's own categories, the ids are the same. An adapter derives neither from the other.

**What a category is called, and what it costs.** The map gives a category no name, no colour and no price. `priceRef` is the host application's own reference to what it sells in that category: the host resolves it into the name and the price a buyer reads, and hands them to the picker by the category id. The picker takes what the host gives first. For a colour, and for a name where the host gives none, the picker uses the chart's category of the same id when the chart has one.

### Availability

`GET /v1/{tenant}/events/{eventKey}/availability`

```json
{
  "sections": {
    "S1": { "v": "9f2c41ab", "free": { "stalls": 112, "balcony": 0 } },
    "T4": { "v": "03d7e6b0", "free": { "stalls": 6 } },
    "pit": { "v": "c48a1f52", "free": { "standing": 240 } }
  }
}
```

| Field | Type | May be absent | What it is |
|---|---|---|---|
| `sections` | object | no | one entry for each section, each table and each standing area of the chart, under its id. All three kinds are under this one key |
| `sections.<id>.free` | object | no | for each of the seller's category ids, how many places of it are free there |
| `sections.<id>.v` | string | yes | a string that changes when the taken set of that section changes. An opaque string: compare it for equality only. A picker takes a service that never sends it, and then goes by the free counts |

### The taken seats of one section

`GET /v1/{tenant}/events/{eventKey}/sections/{sectionId}/taken`

```json
{ "v": "9f2c41ab", "taken": ["S1-A-1", "S1-A-2", "S1-C-14"] }
```

| Field | Type | May be absent | What it is |
|---|---|---|---|
| `taken` | list of strings | no | the ids of the seats that are taken. A picker counts on no order of them |
| `v` | string | yes | a string that changes when the taken set of the section changes. An opaque string: compare it for equality only |

**The two `v` of a section are one value.** The `v` that availability gives a section and the `v` of that section's document of taken seats are the same string for the same taken set. So they can be compared with each other, for equality: where they differ, one of the two documents is older than the other. Neither says which, and neither has an order.

`sectionId` is the id of a section or of a table, as availability lists it. A standing area has no such document: the service answers `404` for it, a refusal whose code is `NOT_FOUND`, and the adapter hands it on like any other refusal.

## The chart

`readChart(map)` answers the chart the map names. The map names it by `chartPath`, and the picker hands the adapter the map document it read.

`chartPath` is a path on the origin the map document was read from, and it begins with `/`. **An adapter resolves it against the address it read the map from, as a URL reference**, and reads the chart file there: with the map at `https://seats.example/v1/demo/events/e1/map`, the path `/charts/abc.json` is `https://seats.example/charts/abc.json`. The chart file is public like the three documents: the request for it carries no token.

The bytes of the file have the SHA-256 that `chartHash` names, in lower-case hexadecimal. An adapter may check them against it, and need not. The body is a chart of `spec/v1`, and the adapter hands it on as it parsed it: `Chart` in `open-seatmap/format` is its type.

**The index** (`reserved`). A chart may be split into an index and one document for each section (`spec/v1/SPEC.md`, "Splitting a chart"). When the map has a `chartIndexPath`, `readChart` may answer the index (`ChartIndex`) in place of the chart, and the picker then asks for one section at a time with `readChartSection(map, sectionId)`, which answers that section's document (`SectionDocument`). `chartIndexPath` is resolved as `chartPath` is. An adapter answers the index only when the map names one, and an adapter that never answers an index leaves `readChartSection` out. No address for a section's document is set here: a service that splits its charts says where they are.

## Holds

The four hold routes carry the token of the adapter's session as `Authorization: Bearer <token>`. **Their addresses hold no tenant.** **The adapter holds the session and the token itself**: the picker never sees either, and no method takes one. The body of a `POST` and of a `PATCH` is the request, as JSON.

### A hold

`createHold`, `changeHold` and `readHold` answer a hold.

```json
{
  "holdId": "h_8f3a",
  "state": "active",
  "version": 2,
  "expiresAt": 1800000600,
  "now": 1800000000,
  "seats": [
    { "seatId": "S1-A-1", "section": "Stalls", "row": "A", "seat": "1", "category": "stalls" },
    { "seatId": "T4-2", "section": "Table 4", "seat": "2", "category": "stalls" }
  ],
  "places": [{ "areaId": "pit", "area": "Pit", "category": "standing", "quantity": 2 }]
}
```

| Field | Type | May be absent | What it is |
|---|---|---|---|
| `holdId` | string | no | the hold |
| `state` | string | no | `active` or `locked` while the hold holds its seats. A hold that is read after it ended has another value (`released`, `lapsed` or `booked`), and nothing of it can be changed. An adapter hands on whatever it reads |
| `version` | number | no | the version of the hold. A whole number from 0 up: a new hold has version 0. A change names the version it changes |
| `expiresAt` | number | no | when the hold ends, in epoch seconds |
| `now` | number | no | the service's clock when it answered, in epoch seconds. The picker shows a countdown from `expiresAt` and `now` |
| `seats` | list of objects | no | the seats of the hold. An empty list when it has none |
| `seats[].seatId` | string | no | the `id` of the seat in the chart |
| `seats[].section` | string | no | printed text: the name of the section the seat is in, or of its table |
| `seats[].row` | string | yes | printed text: the label of its row. Left out for a seat at a table |
| `seats[].seat` | string | no | printed text: the label of the seat |
| `seats[].category` | string | no | the seller's category the seat is held in |
| `places` | list of objects | yes | the places of the hold in standing areas. Left out when it has none |
| `places[].areaId` | string | no | the `id` of the standing area in the chart |
| `places[].area` | string | no | printed text: the name of the standing area |
| `places[].category` | string | no | the seller's category the places are held in |
| `places[].quantity` | number | no | how many places |

`category` here is the seller's category for the event, what the seat is sold as, which may differ from the category the chart gives that seat when an event prices seats otherwise.

`seatId` and `areaId` are ids of the chart. `section`, `row`, `seat` and `area` are printed texts, what a ticket prints: a host application shows them as they are and never looks them up in the chart. So one name has two readings, and neither carries over to the other: `area` in a hold is the printed name of the area, and `area` beside the code `SEAT_NOT_AVAILABLE` is the area's `id`.

### Making a hold

`createHold(request, options)` sends `POST /v1/holds`. The body is `request`, which is **exactly one of** three objects:

| Body | Asks for |
|---|---|
| `{ "seats": ["S1-A-1", "S1-A-2"] }` | these seats, by id |
| `{ "places": { "areaId": "pit", "quantity": 2 } }` | this many places in one standing area |
| `{ "bestAvailable": { "category": "stalls", "quantity": 2 } }` | this many of the best free seats of one of the seller's categories |
| `{ "bestAvailable": { "category": "stalls", "quantity": 2, "accessible": { "wheelchair": 1 } } }` | the same, of which this many are wheelchair spaces ("Accessible seats") |

| Field | Type |
|---|---|
| `seats` | list of strings: seat ids of the chart |
| `places.areaId` | string: the id of a standing area of the chart |
| `places.quantity` | number |
| `bestAvailable.category` | string: a category id of the seller's |
| `bestAvailable.quantity` | number |
| `bestAvailable.accessible` | object, sent only when wheelchair spaces are asked for: it holds `wheelchair` and nothing else |
| `bestAvailable.accessible.wheelchair` | number: how many of the `quantity` are to be wheelchair spaces, a whole number from 1 to `quantity` |

A body has one of the keys `seats`, `places` and `bestAvailable`, and never two. The TypeScript type refuses a value with two of them. An adapter in another language has only this sentence, and sends the one key it was given.

Which seats a service chooses for a best-available request is the service's, within what "Accessible seats" says of the seats a chart flags `wheelchair` and `companion`. While the map's `rules.accessibleSeats` is `reserved`, which it also is for a service that never sends the rule, a request for the best seats is given no such seat unless it asks for wheelchair spaces with `accessible`: those seats are for the buyers who need them, and a request for the best seats may come from anyone. While it is `released`, a service chooses them like any seat. A hold may hold a flagged seat under either rule, asked for by its id or chosen by the service, and a picker shows the flags of every seat of a hold, however the seat came to be in it.

A service may keep one live hold for a buyer and an event. A new hold can then end an earlier hold of the same buyer, and the next change to that earlier hold is refused with `HOLD_ENDED`.

**A new hold that got no answer.** A request for a new hold may be carried out and its answer lost. The picker sends it three times, and when none of the three is answered it has no hold id: `readHold` needs one. What it can do then depends on the adapter and on the service.

- **With `readCurrentHold`** ("The buyer's live hold") the picker asks what the buyer's live hold is, and takes what is answered: the hold that was made, or `null` when none was.
- **Without it**, the picker cannot learn of a hold that was made. It remembers the seats it asked for, for as long as a hold made then could live (`rules.holdSeconds`), and sends a tap on one of them whatever the documents say of the seat. On a service that keeps one live hold for a buyer and lets a new hold have the seats of the hold it replaces, that tap makes a new hold with the seat, and the unseen hold is ended. On a service that keeps several holds for a buyer, the tap is refused with `SEAT_NOT_AVAILABLE`, and the seat stays held by the unseen hold until that hold's time is up: the picker cannot release what it has no id for.

A service that sells to many buyers at once should therefore keep one live hold for a buyer, or answer `readCurrentHold`, or both.

### Changing a hold

`changeHold(holdId, request, options)` sends `PATCH /v1/holds/{holdId}`. The body is `request`: a `version` and **exactly one of** `add` and `remove`.

| Body | What it does |
|---|---|
| `{ "version": 2, "add": <a body of "Making a hold"> }` | adds to the hold what a new hold could ask for: exactly one of `seats`, `places`, `bestAvailable` |
| `{ "version": 2, "remove": { "seats": ["S1-A-2"] } }` | takes these seats out of the hold |
| `{ "version": 2, "remove": { "places": { "areaId": "pit", "quantity": 1 } } }` | takes this many places of one standing area out of the hold |

| Field | Type | May be absent | What it is |
|---|---|---|---|
| `version` | number | no | the version of the hold that the picker last read |
| `add` | object | when `remove` is there | exactly one of the three bodies of "Making a hold" |
| `remove` | object | when `add` is there | exactly one of `seats` and `places`, with the shapes they have in "Making a hold" |

A body has `add` or `remove`, never both and never neither. Inside `add` there is exactly one of `seats`, `places` and `bestAvailable`. Inside `remove` there is exactly one of `seats` and `places`. The TypeScript types refuse a value with two keys in any of the three places.

A refused `add` leaves the hold's seats, its places and its version as they were. Only `HOLD_CHANGED` says that the version moved.

A `remove` of seats may be refused with `COMPANION_NEEDS_WHEELCHAIR`, where it would take a wheelchair space from beside a companion seat that stays in the hold ("Accessible seats"). It leaves the hold as it was too.

A hold is never left empty: a `remove` that would leave it with no seat and no place is refused with `BAD_REQUEST`, and nothing changes. To give up the last of what it holds, a picker releases the hold.

### Accessible seats

A chart flags a seat `wheelchair`, a space for a wheelchair user, or `companion`, a seat for the person who comes with them (`spec/v1/SPEC.md`, "A chart"). Whether those seats are kept for the buyers who need them is a rule of the event, which the seller sets: `rules.accessibleSeats` of the map, `reserved` or `released`. A service that never sends the rule is taken as `reserved`.

| | While `reserved`, and for a map without the rule | While `released` |
|---|---|---|
| A request for the best seats without `accessible` | is never given a seat flagged `wheelchair` or `companion` | may be given one, like any seat |
| A request for the best seats with `accessible` | is answered as "Asking for wheelchair spaces" says | the same: a buyer who needs a space can always ask for one |
| A wheelchair space asked for by its id | is held like any seat | the same |
| A companion seat | is held only with a wheelchair space of its row or table: "The companion rule" | is held like any seat |

**Asking for wheelchair spaces.** A `bestAvailable` request may carry `accessible: { "wheelchair": n }`, where `n` is a whole number from 1 to `quantity`. The service then chooses `n` free wheelchair spaces, and takes the rest of the quantity from the companion seats beside them first and then from the seats next to those. Every seat of the answer is free, of the category asked, and in one row or at one table. A seat with both flags is a wheelchair space for the `n`. For the rest of the quantity it is the last to be taken, after the companion seats and after every seat with no flag of the row, and only when the row has nothing else: to take it is to use up a wheelchair space for a seat that was not asked for as one. A seat flagged `wheelchair` only is never taken for the rest. Which row, and which of its seats, is the service's own ranking, as for any request for the best seats. When no row and no table can give all of it, the service answers `SEAT_NOT_AVAILABLE` with an empty `seats`, as for any request for the best seats that found none to hold: it does not gather the seats across rows. What it answers keeps the companion rule, so such a request is never refused with `COMPANION_NEEDS_WHEELCHAIR`. An `accessible` whose `wheelchair` is not a whole number from 1 to `quantity`, or that holds any other key, is `BAD_REQUEST`. `bestAvailable` of `src/mock/best-available.ts` is one way of choosing, written out in words in its comment.

**A wheelchair space is taken by its id like any seat.** A service asks for no proof and stores nothing about the buyer, and no request says who the seat is for. Telling the buyer what the space is for, and asking them to confirm before the request is sent, is the picker's (`docs/picker.md`, "Accessible seats"), in words the host application supplies.

**The companion rule.** While the rule is `reserved`, a hold holds a companion seat, which is a seat flagged `companion` and not `wheelchair`, only while it also holds a seat flagged `wheelchair` of the same row or at the same table. A table counts as the row, as in the format's rule `companion-needs-wheelchair`, which makes every companion seat of a chart stand in a row or at a table with a wheelchair seat.

**A seat with both flags is a wheelchair space.** It is held alone like any wheelchair space, and needs no other in the hold; and it is itself a wheelchair space that a companion seat of its row or table may accompany. The companion rule is never about it, and a refusal's `seats` never names it. The format asks of a chart that such a seat have another wheelchair seat in its row or at its table, so that it can serve as the companion seat to that one: that is a rule about the chart, which stands as it is, and none about who may hold the seat. A wheelchair user who comes alone takes one of a pair of such seats, and a row whose only spaces are such seats is chosen seat by seat like any other.

A service refuses with `COMPANION_NEEDS_WHEELCHAIR`, status 409, a request that would leave a companion seat in the hold without such a space:

- a new hold of seats by their ids, and an `add` of seats by their ids, where a companion seat among them would have no wheelchair space of its row or table in the hold as the request would leave it. The space may be in the same request, or in the hold already;
- a `remove` of seats that takes a wheelchair space from beside a companion seat the hold keeps. A `remove` of both in one request is allowed, and so is a `remove` of one of two wheelchair spaces of the row, which leaves the companion seat with the other.

The refusal carries `seats`, a list of one: a companion seat the request would leave without a wheelchair space, the first of them in the order of the chart where there are more. Nothing is written: the hold's seats, its places and its version are as they were, and no seat is taken from another buyer.

A hold may break the rule already: it was made while the rule was `released`, and the seller has set it to `reserved` since. A service leaves such a hold as it is, and refuses only what a request would newly leave alone: the seat `seats` names is without a wheelchair space after the request and was not before it. So such a hold can be changed in every way that leaves no further companion seat alone, and every seat of it can be removed.

**Where the rule stands among the refusals.** A request may break more than one rule. A service answers `COMPANION_NEEDS_WHEELCHAIR` after every refusal that is of the request's shape, of the sale, of the hold and its version, and of the limit, and before the one that is of what is free:

- on a new hold: after `BAD_REQUEST`, `NOT_ON_SALE`, `HOLD_IN_PAYMENT` and `HOLD_LIMIT_REACHED`, and before `SEAT_NOT_AVAILABLE`;
- on an `add`: after `BAD_REQUEST`, `HOLD_NOT_FOUND`, `HOLD_NOT_YOURS`, `HOLD_ENDED`, `HOLD_LOCKED`, `NOT_ON_SALE`, `HOLD_CHANGED` and `HOLD_LIMIT_REACHED`, and before `SEAT_NOT_AVAILABLE`;
- on a `remove` of seats: after `BAD_REQUEST`, `HOLD_NOT_FOUND`, `HOLD_NOT_YOURS`, `HOLD_ENDED`, `HOLD_LOCKED` and `HOLD_CHANGED`. A `remove` is answered in every state of the map, and the rule holds for it in every state.

So a request for a companion seat that is another buyer's, with no wheelchair space, is told of the rule and not of the seat; and one that keeps the rule and names a taken seat is told of the seat. The rule comes before a taken seat because it is of the request, the chart and the hold alone: a service can say it before it looks at what another buyer holds, and the answer does not change with who else is buying.

**Same price, same moment.** Nothing here prices or times a flagged seat otherwise than the seats around it. A wheelchair space and a companion seat are sold in the category the seller gives them, like any seat, and they are on sale when the map is.

The law on selling accessible seats differs from place to place, and it is the seller's to know: what is described here is a practice, not legal advice.

### Releasing a hold

`releaseHold(holdId, options)` sends `DELETE /v1/holds/{holdId}`, with no body. Both answers below are answers and not refusals: each comes with a success status and is handed on as `{ ok: true, value }`.

| Answer | What it means |
|---|---|
| `{ "released": true }` | the hold is ended and holds no seat any more. This is also the answer when the hold had already ended |
| `{ "released": false, "state": "booked" }` | nothing was released and nothing changed: the seats of the hold have been sold to its buyer, so there is no hold left to release. `state` says what the hold is, and `booked` is the one value this text knows |

| Field | Type | May be absent |
|---|---|---|
| `released` | boolean | no |
| `state` | string | yes: it is there when `released` is `false` |

### Reading a hold

`readHold(holdId)` sends `GET /v1/holds/{holdId}` and answers the hold. The picker calls it after `HOLD_CHANGED`, to learn the version it must name, and when it starts again with the id of a hold it had (after the page was loaded again).

A read answers the hold in whatever state it is. The record of a hold outlives the hold for a while, so a hold that ended is still read, with the state `released`, `lapsed` or `booked`, and nothing of it can be changed. A read is never refused with `HOLD_ENDED`.

The picker also reads the hold it shows from time to time, so that a hold which ended or changed somewhere else (in another window of the buyer, or by whoever runs the sale) is not shown as it was for long: when the picker becomes visible again, before a removal of the last seat it knows of, when its countdown reaches zero, and at an interval of its own, half a minute unless the host says otherwise. A service should expect these reads. A read that fails is asked for again with one send and less often each time, up to that interval: a service that answers `SEATING_BUSY` is not asked the more for it. It is not asked for sooner than the `retryAfterSec` of a `HOLD_RATE_LIMITED`. The picker holds a read back in the same way for a `retryAfterSec` that a service sends beside `SEATING_BUSY`, though the table of codes gives that code no field.

### The buyer's live hold

`readCurrentHold()` (optional) answers the buyer's live hold for the event of the adapter's session: the one hold of that buyer whose state is `active` or `locked`. It takes nothing: the session says who the buyer is and which event it is.

| Answer | What it means |
|---|---|
| `{ ok: true, value: <a hold> }` | the buyer's live hold, as `readHold` would answer it |
| `{ ok: true, value: null }` | the buyer has no live hold: never made one, or the last one was released, has lapsed, or is booked |
| `{ ok: false, code }` | the question could not be answered. It says nothing about whether there is a hold |

`null` is an answer and a refusal is not: an adapter answers `null` only when the service said that there is no live hold, and never for a request that failed. A service that answers "no hold" with a status of its own, for one `404`, is translated by the adapter into `{ ok: true, value: null }`; the picker also reads a refusal with the code `HOLD_NOT_FOUND` as no live hold.

**It makes nothing.** `readCurrentHold` creates no hold, changes none, and does not restart a hold's time. It is a read.

No address is set here for it: a service that can answer it says where. An adapter leaves the method out when its service has no such read, or keeps more than one live hold for a buyer and an event, so that "the" live hold is not one thing. The picker then does without, as "Making a hold" says.

The picker calls it when it starts with no hold to resume, so that a second window, or a page loaded again by a host that kept no hold id, takes the hold the buyer has in place of ending it with its first tap; after a new hold whose three sends got no answer; after `HOLD_ENDED` on a new hold; after `HOLD_ENDED` on an addition, before it makes a new hold of the seat, so that the addition goes into a hold another window made; and when the hold it was to resume is gone.

### The header `Idempotency-Key`

The picker makes one key for every write and hands it over as `options.idempotencyKey`. The key is an opaque string of 1 to 255 printable ASCII characters other than the space, `!` to `~`: the picker sends no other. **The adapter sends it unchanged as the header `Idempotency-Key`** on `POST`, `PATCH` and `DELETE`. It makes none of its own and changes none. When the picker sends a call again, it hands over the same key.

A service may accept the header without acting on it. So neither the picker nor an adapter may count on it: a call that is sent twice may be carried out twice.

### `options.signal`

When `options.signal` is there, the adapter hands it to its request, so that the picker can give a call up. A call that was given up has no answer: the adapter answers `NETWORK` for it, and does not throw.

## The session

`refreshSession()` asks the host application for a new session, and resolves when the adapter has one to call with. The picker calls it after `SESSION_INVALID`, once, and then repeats the refused call once. It is the one method that answers no `AdapterResult`, and it does not throw either: when no new session could be had, it resolves all the same, the repeated call is refused with `SESSION_INVALID` again, and the picker stops there.

An adapter whose host application has no way to renew a session leaves the method out.

## The codes

A refusal's code is the `detail` of its body. "Carries" names the fields that come beside the code, which the adapter copies into its answer. "Action" is the value of `PICKER_CODES` in `src/picker/codes.ts` for the code, which `actionFor` answers. `SERVICE_CODES` there lists the seventeen codes a service answers: every code of the table but `NETWORK`.

| Code | Carries | Action | What the picker does |
|---|---|---|---|
| `SEAT_NOT_AVAILABLE` | `seats`, or `area` for places | `mark-taken` | marks the named seats taken at once, in a set of its own; undoes the pending change; reads their section again no sooner than `pollSeconds` |
| `NOT_ON_SALE` | | `view-only` | shows the map as view-only; a hold that exists can still be released |
| `HOLD_IN_PAYMENT` | `holdId`, `expiresAt`, `now` | `show-other-hold` | shows that hold's countdown, from `expiresAt` and `now`, and offers to release it |
| `HOLD_LIMIT_REACHED` | `max` | `revert` | undoes the pending change and says how many seats and places together one buyer may hold |
| `COMPANION_NEEDS_WHEELCHAIR` | `seats`, a companion seat the request would newly leave alone | `reread-map` | undoes the pending change, says that a companion seat goes with a wheelchair space, marks no seat taken, and reads the map again, so that `rules.accessibleSeats` is what the service has now |
| `HOLD_LOCKED` | | `freeze` | keeps the hold as it is and sends no further change |
| `HOLD_ENDED` | | `restart` | drops the hold and sends the refused addition once as a new hold, or, where the adapter has `readCurrentHold` and the buyer has a live hold, into that hold; a second one in a row only shows the message |
| `HOLD_CHANGED` | `version` | `reread-and-repeat` | reads the hold with `GET` and repeats the change once at the version it read |
| `HOLD_RATE_LIMITED` | `retryAfterSec` | `wait` | sends nothing for that long, then the queued change |
| `SESSION_INVALID` | | `refresh-session` | asks its host for a new session once and repeats the call once; a second one goes to `onError` |
| `HOLD_NOT_FOUND`, `HOLD_NOT_YOURS` | | `forget` | forgets the hold |
| `SEATING_BUSY` | | `resend` | three sends in all, 400 ms and then 1,200 ms apart, then the message |
| `BAD_REQUEST` | | `reject` | undoes the pending change, shows the message, calls `onError`; never resends. It means a defect of the client, or a chart older than the map |
| `NOT_FOUND` | | `unavailable` | on the map, the chart or availability: the map is unavailable for now, and the three are read again no sooner than five seconds after, or `pollSeconds` where that is longer, until they are had. On one section's document: that section has no document, is read as nothing taken, and is not asked again until `chartHash` changes |
| `ORIGIN_REFUSED` | | `stop` | the adapter points at an address the service refuses: the map is unavailable, polling stops, `onError` once for the run; never resends |
| `INTERNAL_ERROR` | | `fault` | on a write: undoes the pending change, shows the message, calls `onError`, no resend. On a read: keeps the last document and reads again at the next poll |
| `NETWORK`, the adapter's own word for an answer that did not come | | `resend` | as `SEATING_BUSY` |
| any other code | | `unknown` | undoes the pending change, shows the one generic string, releases nothing and sends nothing more |

`HOLD_ENDED` has two cases. On a change that adds, the row above holds: the picker sends the refused addition once as a new hold. On `createHold` there is no addition, and the refusal names no other hold: the picker drops what it was making and sends nothing again by itself, and the buyer chooses again. A resend there would let two windows of one buyer end each other's holds in turn.

`COMPANION_NEEDS_WHEELCHAIR` comes with status 409 ("Accessible seats"). The picker holds every request to the companion rule itself before it sends it, as far as it can see the seats, so it meets the code only where the service knows more than this window does: a seat of a section it has not loaded, or a rule that changed since the map was read. A hold that another window changed is no such case: the service says `HOLD_CHANGED` or `HOLD_ENDED` first, and the picker holds the change to the rule again before it makes it again. That is why it reads the map again when it does meet the code. It does not read `seats`: it undoes the change it asked for, and that change only.

`NOT_FOUND` for the chart is the adapter's answer for a refused chart file, which carries no code ("Answers and refusals").

`ORIGIN_REFUSED` comes, for example, from a service that takes requests only through the address it publishes.

`HOLD_BUDGET_SPENT` is reserved: a service may answer it. This table has no row for it, so it is `unknown`, like any other code the table does not have.

The resends of `SEATING_BUSY` and `NETWORK` are the picker's. An adapter sends each call once and answers what came of it: the `idempotencyKey` is the caller's, so sending a call again is the picker's decision, made with the same key.

## What an adapter must do

1. **Never throw.** Every method but `refreshSession` answers an `AdapterResult`; none throws and none rejects.
2. **For a refusal, answer `{ ok: false, code }`** with the service's code, the body's `detail`, unchanged, and with the fields that came beside it, under their own names.
3. **For an answer that did not come, answer `NETWORK`.** For an answer with no code that can be read, answer `NETWORK`, `NOT_FOUND` or `UNREADABLE`, as "Answers and refusals" says which.
4. **Rename nothing.** A document is handed on as it was read, and a request is sent as it was given. The picker freezes the map and each seat of a chart or a section, with its flags, as it reads them: an adapter hands on a document it does not change afterwards, such as one just read from JSON.
5. **Send `options.idempotencyKey` unchanged as the header `Idempotency-Key`** on every write.
6. **Hold the session and the token itself.** The picker sees neither.
7. **Supply the tenant of the three documents' addresses as a constant of its own, and take the event key from its session.**
8. **Put no tenant into the address of a hold route.**
9. **Send each call once.** The `idempotencyKey` is the caller's, so waiting, sending again and reading again are the picker's, by the table of codes.
10. **Answer `null` from `readCurrentHold` only when the service said that the buyer has no live hold**, and leave the method out when the service cannot say.

## A sketch

Not part of the package, and not a whole adapter: two reads, one write and the function they go through. `ORIGIN`, `TENANT` and `session` are the adapter's own.

```ts
const BESIDE = ['seats', 'area', 'holdId', 'expiresAt', 'now', 'max', 'version', 'retryAfterSec'] as const;

async function call<T>(address: string, init?: RequestInit, chartFile = false): Promise<AdapterResult<T>> {
  let status: number;
  let body: unknown;
  try {
    const response = await fetch(address, init);
    status = response.status;
    body = await response.json().catch(() => undefined);
  } catch {
    return { ok: false, code: 'NETWORK' }; // no answer came
  }
  const success = status >= 200 && status < 300;
  const fields = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : undefined;
  if (success && fields !== undefined) return { ok: true, value: body as T };
  if (!success && fields !== undefined && typeof fields.detail === 'string') {
    const beside = Object.fromEntries(BESIDE.filter((name) => name in fields).map((name) => [name, fields[name]]));
    return { ok: false, code: fields.detail, ...beside };
  }
  // An answer with no code that can be read.
  if (status >= 500 || status === 429) return { ok: false, code: 'NETWORK' };
  if (!success && chartFile) return { ok: false, code: 'NOT_FOUND' };
  return { ok: false, code: 'UNREADABLE' };
}

const mapAddress = (): string =>
  `${ORIGIN}/v1/${encodeURIComponent(TENANT)}/events/${encodeURIComponent(session.eventKey)}/map`;

const readMap = (): Promise<AdapterResult<MapDocument>> => call(mapAddress());

const readChart = (map: MapDocument): Promise<AdapterResult<Chart>> =>
  call(new URL(map.chartPath, mapAddress()).href, undefined, true); // a path on the origin the map was read from; no token

const createHold = (request: CreateHoldRequest, options: CallOptions): Promise<AdapterResult<Hold>> =>
  call(`${ORIGIN}/v1/holds`, {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${session.token}`,
      'Content-Type': 'application/json',
      'Idempotency-Key': options.idempotencyKey,
    },
    body: JSON.stringify(request),
    signal: options.signal,
  });
```

## A worked adapter over fetch

The sketch above made whole: every required method, and `refreshSession` where the host can renew a session, against a placeholder origin and a placeholder tenant. It is `docs/examples/fetch-adapter.ts`, which the repository's type check reads, so it compiles against the types of this release. Copy it, and put your service's origin and your tenant in place of `ORIGIN` and `TENANT`.

```ts
// A worked adapter over fetch, for a seating service that speaks the
// documents and routes of docs/adapter.md. Not part of the package: copy it,
// and put your service's origin and your tenant in place of the two
// placeholders. The session (the token of the hold routes and the event key)
// is your host application's, got from its own backend before the picker is
// opened; `renew` asks that backend for a new one.

import type { Chart, ChartIndex } from 'open-seatmap/format';
import type { AdapterResult, AvailabilityDocument, CallOptions, ChangeHoldRequest, CreateHoldRequest, Hold, MapDocument, SeatingAdapter, SectionTakenDocument } from 'open-seatmap/picker';

/** The service's origin: scheme, host and port. A placeholder. */
const ORIGIN = 'https://seats.example';
/** The name the service knows your application by. A placeholder. */
const TENANT = 'your-tenant';

export interface Session {
  token: string;
  eventKey: string;
}

/** The fields of a refusal the picker reads beside its code. */
const BESIDE = ['seats', 'area', 'holdId', 'expiresAt', 'now', 'max', 'version', 'retryAfterSec'] as const;

/**
 * One request, and its answer as the picker takes it: the body of a success;
 * a refusal with the code the service gave as `detail`, and the fields beside
 * it; `NETWORK` where no answer came, or the request was given up; and
 * `UNREADABLE` for an answer that is neither.
 */
async function call<T>(address: string, init: RequestInit = {}, chartFile = false): Promise<AdapterResult<T>> {
  let status: number;
  let body: unknown;
  try {
    const response = await fetch(address, { ...init, credentials: 'omit' });
    status = response.status;
    body = await response.json().catch(() => undefined);
  } catch {
    return { ok: false, code: 'NETWORK' };
  }
  const success = status >= 200 && status < 300;
  const fields = typeof body === 'object' && body !== null && !Array.isArray(body) ? (body as Record<string, unknown>) : undefined;
  if (success && fields !== undefined) return { ok: true, value: body as T };
  if (!success && fields !== undefined && typeof fields.detail === 'string') {
    const beside = Object.fromEntries(BESIDE.filter((name) => name in fields).map((name) => [name, fields[name]]));
    return { ok: false, code: fields.detail, ...beside };
  }
  if (status >= 500 || status === 429) return { ok: false, code: 'NETWORK' };
  if (!success && chartFile) return { ok: false, code: 'NOT_FOUND' };
  return { ok: false, code: 'UNREADABLE' };
}

export function createFetchAdapter(first: Session, renew?: () => Promise<Session | null>): SeatingAdapter {
  let session = first;
  const event = (): string => `${ORIGIN}/v1/${encodeURIComponent(TENANT)}/events/${encodeURIComponent(session.eventKey)}`;
  const hold = (holdId = ''): string => `${ORIGIN}/v1/holds${holdId === '' ? '' : `/${encodeURIComponent(holdId)}`}`;
  const write = (method: string, body: unknown, options: CallOptions): RequestInit => ({
    method,
    headers: {
      Authorization: `Bearer ${session.token}`,
      'Idempotency-Key': options.idempotencyKey,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    ...(options.signal === undefined ? {} : { signal: options.signal }),
  });
  const read = (): RequestInit => ({ headers: { Authorization: `Bearer ${session.token}` } });

  const adapter: SeatingAdapter = {
    // The three documents and the chart are public: no token.
    readMap: () => call<MapDocument>(`${event()}/map`),
    readChart: (map) => call<Chart | ChartIndex>(new URL(map.chartPath, `${event()}/map`).href, {}, true),
    readAvailability: () => call<AvailabilityDocument>(`${event()}/availability`),
    readSectionTaken: (sectionId) => call<SectionTakenDocument>(`${event()}/sections/${encodeURIComponent(sectionId)}/taken`),
    // The four hold routes carry the token, and no tenant.
    createHold: (request: CreateHoldRequest, options) => call<Hold>(hold(), write('POST', request, options)),
    changeHold: (holdId, request: ChangeHoldRequest, options) => call<Hold>(hold(holdId), write('PATCH', request, options)),
    releaseHold: (holdId, options) => call<{ released: boolean; state?: string }>(hold(holdId), write('DELETE', undefined, options)),
    readHold: (holdId) => call<Hold>(hold(holdId), read()),
  };
  // Where the host can renew a session: one try, which resolves whether or not a new session came, and never throws.
  if (renew !== undefined) {
    adapter.refreshSession = async () => {
      try {
        session = (await renew()) ?? session;
      } catch {
        // No new session: the call that is repeated is refused again, and the picker stops there.
      }
    };
  }
  // `readCurrentHold` and `readChartSection` are left out: no route is set for them, and the picker does without.
  return adapter;
}
```

On a page:

```ts
const adapter = createFetchAdapter(await sessionFromMyBackend(), () => sessionFromMyBackend());
const picker = createPicker(document.getElementById('seats')!, { adapter });
```

## What a later release may add

Optional methods on `SeatingAdapter`, and values of `state` and of `rules.accessibleSeats`: an adapter written for this release keeps working, and hands on a value it does not know. A table is a group of seats and a hold is a list of seat ids, so a table that is taken whole is a request for its seat ids.
