# The picker's store

The store is the state a seat picker is drawn from, and the one part of the picker that talks to a seating service. It talks through the adapter its host supplies (`docs/adapter.md`), draws nothing, and needs no framework and no document: `createPickerStore(options)` runs wherever JavaScript does. This text says what the store does. The types are in `src/picker/store.ts`.

```ts
const store = createPickerStore({ adapter, onHoldChange, onError });
const end = store.subscribe(() => draw(store.getState()));
store.start();
// the buyer taps a seat
store.toggleSeat('S1-A-3');
// the buyer goes on to pay: the hold is what onHoldChange last gave
store.stop();
```

`getState()` answers the same object until something changes, and every change makes a new one. What did not change keeps its identity: the index, the record of sections, each section, each set of taken seats. A tap copies no seat.

## Loading

`start()` reads the map, and then the chart and availability together. `status` is `loading` until all three are read, and then `ready`.

- A chart that comes whole is validated and split with `splitChart`, and all its sections are loaded. A chart that comes as an index has no section loaded until `openSection` asks for it. The state is the same in both cases: `index`, and `sections` with what is loaded.
- A chart that is not a chart, an index that has not the shape of one, an index from an adapter that has no `readChartSection`, and a map, a chart or availability answered `NOT_FOUND` give `status: 'unavailable'`. Nothing is thrown, and nothing more is read.
- While a document cannot be had for a reason that may pass (`NETWORK`, `SEATING_BUSY`, `INTERNAL_ERROR`), the store stays `loading` and asks again: after 400 ms, after another 1,200 ms, and from then on after 2 s, 4 s, 8 s, 16 s and every 30 s. After the third try it shows the code's message.
- With `resumeHoldId`, that hold is read once the chart is loaded ("A hold that is read").

## The states of a map

A seat can be chosen only while the map's `state` is exactly `on_sale` and the store's `mode` is `select`: that is `selectable`. In every other state the picker is view-only: it shows the map, availability and the buyer's hold, and a tap sends nothing. A hold the buyer has can be released in every state.

| `state` | `selectable` | The message, by its key in `strings.ts` |
|---|---|---|
| `on_sale` | yes | none |
| `paused_admissions` | no | `state.paused_admissions` |
| `paused_holds` | no | `state.paused_holds` |
| `paused_payments` | no | `state.paused_payments` |
| `closed` | no | `state.closed` |
| any other text | no | `status.viewOnly` |

The picker makes no difference between the states but the message. A state it does not know is not taken to be on sale.

A service may refuse a hold with `NOT_ON_SALE` while the map the picker read still says `on_sale`: a document is served for a while after it was built. The picker is then view-only at once, and believes the map again when it has read one at least `pollSeconds` after the refusal.

## Polling

| What | When |
|---|---|
| availability | every `pollSeconds` |
| the map | at every third poll |
| the taken seats of a section or table | only while it is open, only when availability says it changed, and never sooner than `pollSeconds` after it was last read |
| the chart | when the map names another `chartHash` |

- `pollSeconds` is the map's, when it is a number from 1 to 30. Any other value, a missing one, a text, 0, 31, is 2. The three numbers are `POLL_SECONDS`.
- A section changed when the `v` availability gives it differs from the `v` availability gave it when its taken seats were last asked for. Where there is no `v`, it changed when its free counts did. `v` is compared for equality and for nothing else.
- Nothing is read while `setVisible(false)`. Becoming visible reads availability at once, and the interval begins again from then.
- Every read has a number. An answer that arrives after a newer one was applied is dropped, and so is an answer for a section the buyer has closed.
- A read has a deadline, 10 s unless `readDeadlineMs` says otherwise. A read that takes longer no longer stands in the way of the next one; while it does, no second read of the same document is sent.
- A standing area has no document of taken seats and is never asked for one.

## The hold

`toggleSeat(seatId)` is a tap: a seat the buyer wants becomes not wanted, and the other way round. `pending` holds the seats on their way, and `busy` says whether any hold call is in flight or waits.

- **One write at a time.** The first tap is a new hold of that seat. Taps made while a write is in flight are folded into the next writes: one change for the removals, then one for the additions. A seat tapped twice before it is sent is never sent. A seat tapped again while it is being added is removed afterwards.
- **A hold is never left empty.** Removing the last of what it has is a release. Swapping the only seat for another adds first and removes afterwards.
- **What is not sent.** A tap on a seat that is shown as taken, on a seat of a section that is not loaded, beyond `maxSeats` (`limit.max`), or, with `oneCategoryPerHold`, on a seat of another category than what is held (`limit.category`). `maxSeats` is the smallest of the option, the map's `rules.maxSeatsPerOrder`, and the `max` of a `HOLD_LIMIT_REACHED` the service answered.
- **`requestBestAvailable(category, quantity)`** asks for that many more seats of one of the seller's categories. A second request while one is on its way is not taken: it would double the seats.
- **`requestPlaces(area, quantity)`** sets how many places of a standing area the buyer wants in all. The store sends the difference, and the same number twice asks for nothing.
- **`releaseHold()`** drops what waits to be sent, lets a write that is in flight land, and releases the hold. It resolves when the service has answered or could not be reached, and is never rejected. It works after `stop()` too, for a host that stopped the picker to take payment and has to give the seats up.
- **`stop()` releases nothing.** It gives up the write in flight through its signal, and whether the service carried that write out is not read. A host that goes on to payment waits until `busy` is false, so that the hold it pays for is the hold the buyer saw. After `stop()`, `start()` begins again: it reads the documents, and reads the hold the store had.
- **`unavailable` is the end of a run.** Nothing more is read until `stop()` and `start()`. A picker that shows the map as unavailable offers the buyer a way to try again, and that is what it calls.
- **A write has a deadline**, 15 s unless `writeDeadlineMs` says otherwise. At the deadline it is given up through `options.signal` and counts as an answer that did not come.

A seat the buyer holds is theirs whatever a document says: every document lists it as taken, and `hold` wins over `taken`.

### The idempotency key

Every write carries a key from `newIdempotencyKey()`, or from the function the host hands over. The same request sent again carries the same key: after `NETWORK`, after `SEATING_BUSY`, after a session was renewed. A request that is another one has a key of its own: the change repeated at a newer version after `HOLD_CHANGED`, the new hold after `HOLD_ENDED`, whatever is sent after a wait.

The store does not count on a service acting on the key. A new hold that was sent twice may have been made twice: the second takes the place of the first, and the store shows the answer it got. A change that was sent twice may meet `HOLD_CHANGED` the second time: the store reads the hold, finds the change made, and sends nothing more.

## The countdown

`remainingSeconds` is worked out from the hold's `expiresAt` and the service's `now`, less what has passed on this device since the answer arrived. This device's clock is read for the time that passed and for nothing else, so a clock that is wrong by minutes or hours changes nothing. It is worked out again at every tick and never counted down: after the device slept, the next tick reads what is left.

The last second reads 1, and it reads 0 exactly when no time is left. At 0 the hold is dropped here, `onHoldChange(null)` is called once, the message is `countdown.ended`, and nothing is released. The countdown goes on while the picker is hidden.

## What each code does

The table of codes is in `docs/adapter.md`. The store does what a row says on the call the row is about. On the other calls:

| Code | On a new hold | On a change | On a release | On a read of the hold |
|---|---|---|---|---|
| `SEAT_NOT_AVAILABLE` | the request is undone; the seats it names are shown as taken | the same; the hold and its version stay | | |
| `NOT_ON_SALE` | undone; view-only | undone; view-only; a removal that waited is still sent | | |
| `HOLD_IN_PAYMENT` | undone; `otherHold` | | | |
| `HOLD_LIMIT_REACHED` | undone; `maxSeats` is the `max` it carries | the same; a removal that waited is still sent | | |
| `HOLD_LOCKED` | | undone with what waits; the hold is `locked`; it is read once, for its expiry | | |
| `HOLD_ENDED` | undone with what waits; nothing is sent again | an addition is sent once as a new hold; a removal: no hold | no hold | |
| `HOLD_CHANGED` | | the hold is read, and the change made once more at that version | | |
| `HOLD_RATE_LIMITED` | waits, then sends | waits, then sends | waits, then sends | waits, then reads |
| `SESSION_INVALID` | one refresh, one repeat | the same | the same | the same |
| `HOLD_NOT_FOUND`, `HOLD_NOT_YOURS` | | no hold | no hold, no message | no hold |
| `SEATING_BUSY`, `NETWORK` | three sends, then undone | three sends, then undone | three sends; the hold stays | three sends; asked again at a poll |
| `BAD_REQUEST` | undone; `onError` | undone; `onError` | the hold stays; `onError` | given up |
| `INTERNAL_ERROR` | undone; `onError` | undone; `onError` | the hold stays; `onError` | asked again at a poll |
| `ORIGIN_REFUSED` | the map is unavailable; `onError` | the same | the same | the same |
| any other code | undone; `code.unknown` | undone; `code.unknown` | the hold stays; `code.unknown` | given up |

- **What is undone.** The refused request always. What waited behind it too, but after `SEAT_NOT_AVAILABLE`, where the other taps are about other seats, and after `NOT_ON_SALE` and `HOLD_LIMIT_REACHED`, where a removal that waited is still worth sending.
- **`SEAT_NOT_AVAILABLE`.** The refusal may name only the first seat that was refused. Those it names are marked as taken at once. Nothing is concluded of the others: they are what the documents say. A seat of the buyer's own hold is never marked. The section is read again `pollSeconds` after the refusal, and a mark is dropped only by a document that was asked for at least `pollSeconds` after it: one asked for sooner may be older than the refusal and show the seat free.
- **`HOLD_IN_PAYMENT`.** `otherHold` has the other hold's id and the seconds it has left, from the refusal's `expiresAt` and `now`. `releaseOtherHold()` releases it. A refusal that lacks one of the three shows the message and offers nothing: a countdown is never made up.
- **`HOLD_ENDED` on a new hold.** There is no addition to send again and the refusal names no other hold. The store sends nothing by itself: two windows of one buyer would otherwise end each other's holds in turn.
- **`HOLD_CHANGED`.** The `version` beside the code is not what the store goes by: it reads the hold. A second `HOLD_CHANGED` in a row sets the message; the hold is read once more, so that the seats shown are the seats held, and the change is not made again.
- **`HOLD_RATE_LIMITED`.** Nothing is undone: the change waits `retryAfterSec`, with whatever is tapped meanwhile, and is sent then. Without `retryAfterSec` the wait is `pollSeconds`. A wait is at least one second and at most an hour. After three waits in a row the change is undone.
- **`SEATING_BUSY` and `NETWORK`.** Three sends in all, 400 ms and then 1,200 ms apart, with one key. After `NETWORK` on a change or a release nobody knows whether the service carried it out, so the hold is read once.
- **An answer that cannot be read** (`UNREADABLE`, or anything that is neither an answer nor a refusal) is `unknown`. On a change or a release the hold is read once, because the call may have been carried out. That read is not repeated.

On a document:

| Code | At the start | At a poll |
|---|---|---|
| `NOT_FOUND` | unavailable | the map and availability: unavailable. A section's taken seats: the section has none, and is not asked again until `chartHash` changes |
| `ORIGIN_REFUSED` | unavailable; `onError` | unavailable; polling stops; `onError` |
| `NETWORK`, `SEATING_BUSY` | asked again, as "Loading" says | the last document is kept, and it is read at the next poll. After three in a row, the code's message |
| `INTERNAL_ERROR`, `HOLD_RATE_LIMITED` | asked again, as "Loading" says | the last document is kept, and it is read at the next poll. Nothing that is shown changes |
| any other code | unavailable; `code.unknown` | the last document is kept; `code.unknown` once; read at the next poll and no sooner |

`unavailable` ends the polling until `start()` is called again. A hold the buyer has stays theirs, its countdown goes on, and it can be released.

## What the store reads is checked

The types of `src/picker/adapter.ts` say what an adapter hands over, and the store does not take their word for it. A document or a refusal with a field of the wrong type is an answer that cannot be read: a map without a `state`, a `taken` that is not a list, a hold whose `seats` are not a list or whose `version` is a text, a `retryAfterSec` that is no number. None of them is taken as zero, as empty or as on sale.

Of a refusal the store reads the fields that come with its code and no others: `seats` and `area` with `SEAT_NOT_AVAILABLE`; `holdId`, `expiresAt` and `now` with `HOLD_IN_PAYMENT`; `max` with `HOLD_LIMIT_REACHED`; `retryAfterSec` with `HOLD_RATE_LIMITED`. The `version` beside `HOLD_CHANGED` is not read at all.

Two fields are not held to a type. `pollSeconds` that is no interval is 2. The reserved `overlay` is read where it has its shape and ignored where it has not: the picker never requires it.

An adapter that throws, or whose promise is rejected, is answered as an answer that did not come.

## A hold that is read

The store reads a hold in three cases: to resume it (`resumeHoldId`), after `HOLD_CHANGED`, and after a call whose outcome nobody knows.

| What the read answers | The store | `onHoldChange` | The message |
|---|---|---|---|
| `active` | has the hold | the hold | none |
| `locked` | has the hold, and sends no change of it | the hold | `code.HOLD_LOCKED` at a tap |
| `released` | has no hold | `null` | none |
| `lapsed` | has no hold | `null` | `countdown.ended` |
| `booked` | has no hold; its seats are shown as taken | `null` | `hold.booked` |
| any other state | has no hold | `null` | none |
| `HOLD_NOT_FOUND`, `HOLD_NOT_YOURS` | has no hold | `null` | none when resuming, else the code's |

A release answers `{ released: true }`, also for a hold that had already ended: the store has no hold. It answers `{ released: false, state: 'booked' }` for a hold whose seats were sold to the buyer: the store has no hold, the host is told `null`, the message is `hold.booked`, and the seats are shown as taken, never as free.

While a hold that is to be read cannot be read, no other hold call is sent: a new hold made meanwhile would take the place of the one the buyer has. The read is tried again at the next poll and at the buyer's next tap.

With `resumeHoldId`, `level` becomes the level of the hold's first seat, unless the buyer chose a level meanwhile.

## Categories and flags

Every category id the store reads from a service is the seller's. `categories` has, for each category of the map: the `name` and the `price` the host gave in `categoryText`; for a `color`, the host's `theme.categoryColors`, else the chart's category of the same id; for a `name` the host gave none for, the chart's. Where neither has one, the entry has none: nothing is made up.

`holdFlags` has the flags (`wheelchair`, `companion`, `restricted_view`) of every seat of the hold, however the seat came to be in it. For a split chart a seat may be in a section the buyer never opened: the store reads that section for it and does not keep it. The printed name of the section says where to look first, and the seat's id decides.

With `oneCategoryPerHold`, a seat's category is the map's `overlay` when it names one, else `seatCategory` of the chart. Where the service answers another category for a seat than the picker would have said, the picker cannot tell what a seat is sold as, and leaves the rule to the service.

## Hints

`stranded` lists the free seats the buyer's selection would leave on their own: `strandedSeats` says which. The message is `hint.stranded`. It is a hint: no call is held back for it.

## The numbers

| Name | Value | What it is |
|---|---|---|
| `POLL_SECONDS` | 1, 30, 2 | the range of the polling interval, and the interval where the map gives none in range |
| `MAP_EVERY` | 3 | the map is read at every third poll |
| `RESEND_DELAYS_MS` | 400, 1200 | the waits between the three sends of a call that was not answered |
| `READ_DEADLINE_MS` | 10000 | how long a read may take; the option `readDeadlineMs` |
| `WRITE_DEADLINE_MS` | 15000 | how long a write may take; the option `writeDeadlineMs` |
| `RATE_WAITS` | 3 | waits in a row after `HOLD_RATE_LIMITED` before the change is undone |
| `MAX_WAIT_SECONDS` | 3600 | the longest wait after `HOLD_RATE_LIMITED` |
