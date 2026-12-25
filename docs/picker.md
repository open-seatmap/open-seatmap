# The picker

This text is what a host of the picker reads: how a picker is put on a page, its options, its texts, its theme, what it does with every answer of a seating service, and what it never does. The adapter it talks through is `docs/adapter.md`.

The store is the state a seat picker is drawn from, and the one part of the picker that talks to a seating service. It talks through the adapter its host supplies (`docs/adapter.md`), draws nothing, and needs no framework and no document: `createPickerStore(options)` runs wherever JavaScript does. This text says what the store does. The types are in `src/picker/api.ts`.

```ts
const store = createPickerStore({ adapter, onError });
const end = store.subscribe(() => draw(store.getState()));
store.start();

// The buyer taps a seat.
store.toggleSeat('S1-A-3');

// The buyer goes on to pay. The host takes the hold from settle(), and from nowhere else.
try {
  const hold = await store.settle();
  store.stop();
  if (hold === null) chooseAgain();
  else if (hold.state === 'active') pay(hold.holdId);
  else showPaymentUnderWay(hold); // 'locked': a payment for it has begun already. Do not begin another.
} catch (error) {
  // A SettleError: the service could not be brought to say what the hold is. Not "no hold":
  // the picker stays open, getState().message says why, and the buyer tries again.
  // error.hold, error.ageMs and error.readOwed say what the store knows ("Going on to payment").
}
```

`getState()` answers the same object until something changes, and every change makes a new one. What did not change keeps its identity: the index, the record of sections, each section, each set of taken seats. A tap copies no seat. The state is frozen, and so are its two questions, `confirmation` and `awaitingHost` (the object `confirmAccessibleRequest` is handed), and the map and each seat of the chart with its flags, which the store freezes where it reads them, as the adapter answered them: a view or a host that writes to one of them is refused, in strict code with a `TypeError`, and the store asks the questions before an accessible seat by the map's rule and a seat's flags as it read them, and takes a yes for the seat or the request it asked about.

## A picker on a page

`createPicker(container, options)` of `open-seatmap/picker` makes a store, draws it in `container`, and starts it. Where the page has a 2D context it draws its views, one at a time: the map, the list, and between the two any other view it is given (the 3D view of the venue). One switch (`.sp-views`) has a button for each view (`.sp-view-button`), Map first (`view.map`), then 3D (`view.venue3d`) where the picker has the 3D view ("The 3D view", below), and List last (`view.list`), the one shown pressed (`aria-pressed`); it goes first in the bar of the view shown: at the start of the map's bar (`.sp-overlay-start`), before the level switch, and in a bar of its own at the top of the list (`.sp-list-bar`). A press of a button is `showView`: the view is shown, the focus stays on the button, and `onViewChange` is told. Where the focus was in the view that goes, or in the host's element (`setOverlay`) as it leaves the document with the map, it goes to the button of the view shown, never to the page; a focus outside the picker stays where it is. The view shown first is the map, or the one `initialView` names where the picker has it ("The map" below). Where the page has none it draws the list alone, and shows no switch. It is what a host calls when it wants a picker and not the parts of one: `createPickerStore`, `mountListView` and `mountMapView` stay for a host that draws a store itself.

```ts
import { createPicker } from 'open-seatmap/picker';

const picker = createPicker(document.getElementById('seats')!, { adapter, onHoldChange: showCart });

// The buyer goes on to payment: with what settle() gives, as "Going on to payment" says.
const hold = await picker.settle();

// The page is left: nothing more is read, and no timer is left. The hold is not given up.
picker.destroy();
```

| Method | What it does |
|---|---|
| `getHold()` | the hold as the service last answered it, or `null`: the store's `getState().hold` |
| `getState()` | the store's `getState()`: the whole state, with `busy` and `remainingSeconds`, the same object until something changes |
| `subscribe(listener)` | the store's `subscribe()`: calls `listener` after every change of the state, and answers a function that ends the subscription, which `destroy()` does not end |
| `settle()` | the store's `settle()`, what a host goes to payment with |
| `releaseHold()` | gives up the hold; resolves when the service has answered or could not be reached, and is never rejected |
| `tryReleaseHold()` | gives up the hold as `releaseHold()` does, and resolves with the store's answer: `true` where the buyer holds nothing now, `false` where the hold is still there, its seats are bought, or nobody can tell |
| `setOptions(options)` | changes the options that can change while the picker runs, below |
| `toggleSeat(seatId)` | toggles a seat as a tap on it in the view shown does: said as a tap is, refused with the reason, through every check of the store, and the questions before an accessible seat, the wheelchair question in the view's foot and then the host's own (`confirmAccessibleRequest`), with nothing sent before an exact `true` ("Accessible seats") |
| `removeSeat(seatId)` | what the cart's Remove does: the seat is given up, and said; a seat of a section that is not loaded, of a split chart, has its section opened first, and is given up once its seats are read. A seat the hold does not have and that is not on its way to it, or one already being given up, sends nothing and says nothing: a cart drawn from the state a moment late, or a second press, asks for no seat and takes no removal back |
| `giveUpHold()` | what the cart's Give up all seats does: the store's `releaseHold()`, and the outcome said |
| `focusSeat(seatId)` | the store's `focusSeat()` ("The focused seat and the highlighted category") |
| `setHighlight(categoryId)` | the store's `setHighlight()` ("The focused seat and the highlighted category") |
| `showView(view)` | shows `'map'`, `'venue3d'` or `'list'`, as a press of its button does; a view the picker does not have, or the one shown, changes nothing |
| `getView()` | the view shown |
| `viewFromSeat(seatId)` | brings the 3D view to the view from a seat of the hold, `seatId` or, with none, the most recent, for a host's own View from your seat: where the 3D view is shown, it flies there, from the whole venue or from another seat, where `showView('venue3d')` changes nothing; else the 3D view is shown, as `showView('venue3d')` shows it (`onViewChange('venue3d')`), at that seat's view. The view then follows the hold as ever. It holds nothing and sends nothing. With no seat held and no `seatId`, with a `seatId` the hold does not have, or where the picker has no 3D view (none given, the device cannot draw it, or it failed), it changes nothing |
| `openBestAvailable(category)` | opens the best-available form of the view shown, the map's or the 3D view's popover or the list's form, with `category` chosen where the form offers it, and puts the focus in it; with no category, the one chosen stays. The map's or the 3D view's popover, opened so, gives the focus back as it closes to the element that had it when this was called, a button of the host's say, where that still takes the focus; else to Best available seats in the view's bar, unless a style of the host's hides it; else where the view puts the focus of a control that goes. A browser that gives a button no focus when it is clicked, as Safari does, leaves the focus where it was: a button of the host's that is to get the focus back takes it itself (`focus()`), in its click handler, before it calls this. Whether the form is open is the state's `bestAvailableOpen`: `true` while the map's or the 3D view's popover is open or the list's row of Best available seats is expanded, in the view shown, and `false` otherwise, at first too, so that a host's own button says so in its `aria-expanded`. It turns `true` as the form opens from the bar, from this call or from the list's row, and `false` as it closes, by the Escape key, by a hold its request made, by a press on the map's canvas or the 3D view's stage, by another view shown, by Best available seats leaving the page, and by `closeBestAvailable()`. The 3D view's popover is the map's: its bar carries Best available seats, and it opens, closes, gives the focus back and closes on a hold as the map's does |
| `closeBestAvailable()` | closes the best-available form of the view shown where it is open, for a host's own control that closes it, such as a sheet it makes of the popover on a phone: the map's or the 3D view's popover, the focus that was in it going back as the Escape key gives it (to the element of the host's that opened it with `openBestAvailable`, where that still takes the focus, else to Best available seats in the view's bar, else where the view puts the focus of a control that goes), or the list's row of Best available seats, the focus that was in its form going to the row. A focus outside the form stays where it is. `bestAvailableOpen` turns `false`. It holds nothing and asks the store for nothing; where nothing is open, it does nothing, and nothing is said |
| `setOverlay(element)` | puts an element of the host's in the slot under the bar of the map (`.sp-overlay-slot`), and of the 3D view, whichever is shown, where a fit keeps the map below it as it does the bar; while the list is shown the element is out of the document. `null` takes it out again, and so does `destroy()`: the picker changes nothing of it |
| `setVenuePanel(element)` | gives the 3D view a panel of the host's: while the map or the list is shown, the picker's one 3D view lies in it, with picking off, and its module is loaded for it; for the 3D view it moves into the picker's frame, and back after. `null` takes the view out of the panel, out of the document and inactive, never disposed: a new element (a panel the host drew again, at another size of window) gets the same view. A picker with no 3D view changes nothing ("The 3D view") |
| `destroy()` | takes the views out of the container, which gets back the inline values it had, and stops the store. It releases nothing: `releaseHold()` and `settle()` still work afterwards, as the store's do after `stop()`. Await `releaseHold()` or `tryReleaseHold()` before `destroy()`: `destroy()` stops the store, and a release still in flight is given up. A second call does nothing |

The picker reads nothing while its document is hidden, and reads at once when it is shown again: it hands the document's `visibilitychange` to the store's `setVisible` ("Polling").

**The styles** are `open-seatmap/picker.css`, which the host loads as a file: a `<link rel="stylesheet">`, or the import of a bundler that writes it to a file of its own. The picker injects no `<style>`, and writes no `style` attribute, neither in markup nor with `setAttribute`: the theme's colours are custom properties set on the container through its style object, which a content security policy does not refuse (the container then has a `style` attribute in the document, which no policy reads). A page under `style-src 'self'`, with no `'unsafe-inline'`, shows the picker as it is. (A bundler's development server that injects imported styles as a `<style>` element is refused by such a policy; that is the server's doing, not the picker's.)

**What can change after the picker is made.** `setOptions` takes seven options. A key that is there with `undefined` takes the option away; a key that is not there leaves it as it is.

| Option | Taken from |
|---|---|
| `onHoldChange`, `onError` | the next call |
| `newIdempotencyKey` | the next write |
| `oneCategoryPerHold` | the next tap |
| `confirmAccessibleRequest` | the next request it would be asked about |
| `onViewChange` | the next view shown |
| `onVenueStatus` | the next status of the 3D view |

Every other option is read once, when the picker is made, and `setOptions` leaves it as it was: neither the list nor the store is made again for it, so a host that hands the same options anew each time, as a React component does, changes nothing. To change one of them, a host destroys the picker and makes another; in React, it gives the component a new `key`. They are `adapter`, `mode`, `strings`, `theme`, `categoryText`, `maxSeats`, `resumeHoldId`, `now`, `holdPollSeconds`, `currentHoldDeadlineMs`, `readDeadlineMs`, `writeDeadlineMs`, `initialView`, `cart`, `touchPreview`, `legendCategories` and `venue3d`. The list draws its texts and its theme when it is mounted; the store works out its limit, its deadlines, its intervals and its clock when it is made, reads `resumeHoldId` at its first start, and keeps the names, prices and colours of the categories with the map it read. `initialView` is read by `createPicker` once: it says which view is shown first, and the buyer switches with the buttons from then on, the host with `showView`. `cart` is read by each view when it is mounted. `touchPreview` and `legendCategories` are read by the map when it is mounted, and `touchPreview` by the 3D view too. `venue3d` is read by `createPicker` once: with it the picker has the 3D view, or has none for good.

### A host's own cart

With `cart: 'host'` no view draws the toolkit's cart (`.sp-cart`) or the line of the hold in its foot (`.sp-summary`), for a host that draws its own from `getState()`. Everything else of each view stays: the foot, with its notices, the question before a wheelchair space is held, the other hold in payment and the status region, which says what it says beside the toolkit's cart: the outcome of each seat pressed, the seats and places a request held or gave up, that the cart is empty once the hold has ended, and the time left at 300, 120, 60 and 30 seconds. So does what the cart does beneath its buttons: a seat of a split chart whose section is not loaded is given up once its section is read. The host's own controls go through the handle: its Remove is `removeSeat(seatId)`, its Give up all seats `giveUpHold()`, a button that adds the seat the buyer looks at `toggleSeat(seatId)`. Each is the act of the view shown, said and refused as a press there is, with the questions before an accessible seat in the view's foot, and nothing sent before the host's own question is answered exactly `true`. Where the control that had the focus goes away (the question, once it is answered), the focus goes to the foot, never to the page: in this mode the foot takes the focus from a script while it is no stop of Tab (`tabindex="-1"`), and is named by `status.messages` always.

`cartOffers(state)` says what the toolkit's cart offers for a state, by the rules it draws by, so that a host's cart offers the same:

| Field | `true` where | The toolkit's cart |
|---|---|---|
| `startAgain` | there is no hold, the store is busy with no seat on its way, and its message is a code's: a hold to resume that cannot be read | shows Start again (`hold.startAgain`), which releases by the id the store was given (`giveUpHold()` does the same) |
| `giveUp` | there is a hold, or the store is busy | Give up all seats is enabled; else it is `aria-disabled` |
| `locked` | the hold is `locked`: in payment | shows the note `code.HOLD_LOCKED` |
| `removable` | seats can be chosen and the hold is not locked | each Remove is enabled; else each is `aria-disabled`, and a press on one says why |

### The 3D view

With `venue3d`, a loader of `open-seatmap/venue3d` (`{ load: () => import('open-seatmap/venue3d') }`, three being that entry's peer dependency), a picker on a device that can draw it has a third view, between the map and the list: its button in the switch reads `view.venue3d`. Whether the device can is `probeVenueTier(document, { tier })` ("For open-seatmap/venue3d", below): `off` leaves the picker without the view, as one without `venue3d` is. `onVenueStatus` is then called once with `none`, as the picker is made, and the switch reads Map, List: nothing was promised, and nothing is said. Otherwise the module is loaded when the view is first needed, once: the 3D view shown, or a panel given (`setVenuePanel`). The view is mounted where it lies when the module comes, in the frame or the panel, where the page resolves the colours it is handed; a module that comes once the 3D view is no longer shown, with no panel, waits, and the view is mounted where it next lies. `onVenueStatus('loading')` is called then, and `onVenueStatus('ready')` once the view's first frame is drawn, when its element gets `data-ready`, which a host's style may fade in. The 2D map never waits for it.

A picker has one 3D view, which it moves and never makes twice: in the 3D view's frame while the 3D view is shown, with the pose of a phone in a window narrower than 768 CSS pixels and of a large frame otherwise, picking on, fitted inside what the bar, the slot and the foot leave; in the host's panel while the map or the list is shown and a panel is given, with the pose of a panel and picking off, fitted inside 56 pixels at the top, 64 at the bottom and 12 at each side; and out of the document, inactive, otherwise. It draws only where it lies in the frame or a panel, and while the document is shown. `destroy()` disposes it, and with it its context, so that a buyer who goes back and forth between a page and the picker never runs out of contexts.

The frame (`.sp-list.sp-venue-mode`, then `.sp-venue`) holds, in order: a note for a keyboard and a screen reader, unseen (`venue3d.keyboardNote`, `.sp-venue-note`), which says that the list is their way to choose seats; the bar (`.sp-overlay`), where the switch goes, so that the note is followed by the switch's buttons and List among them before any control of the 3D view, and the switch's 3D button has the note as its description (`aria-describedby`), so that a buyer who presses it, the focus staying on it, hears the note there, List being the next stop; the slot of the host's element (`setOverlay`); the stage (`.sp-venue-stage`); and the foot (`.sp-venue-foot`), with the key: the marks the map's key lists, of the levels the view shows (the shown level and those under it over the whole venue, every level from a seat), drawn as the map draws them, the buyer's beside a held chair in the buyer's colour, a taken seat's once a place of those levels has been known to have one not of the buyer's hold, nor on its way into it, since the frame was made or the chart it shows came, though the view has closed it since, and the mark of a wheelchair space, a companion seat or a restricted view once a seat of those levels with that flag has been known since the frame was made or the chart it shows came, though the view has closed its section since, so that the key and the foot do not change as the view opens and closes places with its camera; then, unless `legendCategories` is `false`, each category with its name and its price beside a chair in the colour the view draws that category's chairs (`venueColors`, else the default). The bar holds at its end (`.sp-overlay-end`) Best available seats (`.sp-best-open`), which opens the best-available form in a popover over the stage (`.sp-best-pop`, after the foot), as the map's bar does: the same button, the same popover, the Escape key, the focus given back, the close on a hold its request made, at a press on the stage (the view, its caption and its controls), on another view shown and as the button leaves the page; the popover lies under the bar's foot and ends above the stage's foot by the bar's inset. The form of a standing area tapped in the view comes after the frame. The view and its controls move together, in one box (`.sp-list.sp-venue-box`), into the stage or into the host's panel: the view's element, named by `venue3d.description` (`role="img"`, a stop of Tab, its canvas hidden from a screen reader), whose keys turn the camera and zoom; the caption (`.sp-venue-caption`): `venue3d.fromSeat` and the seat as the cart names it, its section, row and seat, while the view says it shows the view from that seat, else `venue3d.wholeVenue` and `venue3d.dragHint`; and the controls (`.sp-venue-controls`), in the order of Tab: the toggle (`.sp-venue-toggle`), `venue3d.wholeVenue` in the view from a seat and `venue3d.fromSeat` over the whole venue, there only while a seat is held; Zoom in and Zoom out (`map.zoomIn`, `map.zoomOut`); and the refit (`.sp-venue-refit`, named `venue3d.wholeVenue`), there once the buyer has moved the camera. The box takes the frame's bands as `--sp-venue-top` and `--sp-venue-bottom`, 0 in a panel; in the frame the view is handed them as its insets (`setPlacement`), the bottom one reaching up to the top of the controls, which lie over the foot's band, so that the whole venue is fitted, and the view from a seat first shows the stage's front edge, above the toggle and the zoom buttons; they are measured again as the bar, the slot, the foot, the controls or the box change their size. The box carries the theme's custom properties itself, as the picker's container does, so that its controls in a host's panel are drawn in the theme; the host's own styles reach it there as they reach the panel. In the frame, the view's canvas lies out of the flow, as the map's does, so that the frame follows a host's height down as well as up, its key and its controls with it, and the view measures itself anew; in a host's panel it stays in the flow, and a panel of no height of its own takes the canvas's.

The view's labels, in a layer over its canvas that a screen reader does not read, are each `.sp-venue-label` and `.sp-venue-label-<kind>`: `caption` for a place's caption and `stage` for the stage's name, a line for each part, the name first; `row` for a row's letter; `yours` for the pin over the buyer's seat; and `tooltip` for the words of the seat under a mouse. `picker.css` draws the first two in a pill of the venue's dark, the name in white and the rest in grey, a row's letter in grey alone, the pin in the buyer's colour (`seatYours`) with white words and an arrow 6 CSS pixels tall from the middle of its foot down to the seat, and the tooltip in a white pill with dark words, each at most 240 CSS pixels wide, its words kept whole (`word-break: keep-all`), but for a single word wider than that, which is broken where the width ends (`overflow-wrap: anywhere`) rather than run out of its pill.

A tap on a seat in the frame is taken by the map's rule ("Taps on a touch screen"), at the pitch the view draws the seats there: a choice is the view's own act, said as a press in the list is, through every check of the store and the questions before an accessible seat, the wheelchair question in the view's foot and then the host's own, with nothing sent before an exact `true`; a focus is the store's `focusSeat`, and a second tap on the seat with the focus takes the focus away, as on the map, but for the second tap of a double tap; a tap of a finger where the seats are drawn less than 44 pixels apart zooms in until they are drawn 48 apart, and chooses nothing. A tap on a standing area shows its form, as on the map. A tap of a finger or a pen on no seat and no standing area takes the focus away, as on the map; a click of a mouse there does nothing. In a host's panel a tap does nothing. The module is given none of the store's acts: of the store, the picker hands `mountVenueView` only `openSection` and `closeSection`, in a frozen object, and the state each `update` hands it is frozen, as are its two questions, and the map and each seat with its flags, which the questions before an accessible seat are decided by. A seat is held or given up only through a tap the module tells, which meets every check of the store and both questions, as a press in the list does. A module runs in the page, with the picker's elements in its reach, and is code the host trusts: as any script of the page can, it can tell a tap the buyer did not make, or press a button of the picker.

The view follows the hold: a seat newly held, in any view or by Best available, is flown to, the most recent where several were held at once; where the seat it shows leaves the hold, it flies to the most recent seat that remains, else to the whole venue, and the toggle goes with the last seat, also where the hold ended somewhere else and a read of it says so. A seat of a split chart's section that the store has not read is one the view cannot build: the picker opens that section for it, the view flies to the seat once it has built it, and the caption names the seat only from then on; the section is closed again once the seat is no longer the one asked for, or the view lies nowhere, unless a view has it open itself. A seat asked for stays asked for until the view flies to it, also where the view's first build, without it, shows the whole venue; the buyer who leaves the view from a seat (the Escape key, Home, the refit) asks for none. Whatever view holds it, a seat newly held on another level than the one shown moves the shown level to it, so that neither the map nor the 3D view shows a level without it. A host's own View from your seat calls `viewFromSeat()`, or `viewFromSeat(seatId)` for another seat of the hold: it brings the 3D view to that seat's view from the map, the list, the whole venue or another seat, and shows the 3D view first where it is not shown ("A picker on a page").

A module that cannot be loaded (`LOAD_FAILED`), or a view that can no longer be shown (`WEBGL_CONTEXT_LOST`, `TOO_SLOW`, `BUILD_FAILED`), is disposed, and the 3D view is taken away for the rest of the picker's run: its button goes, a buyer in it is moved to the map with the focus on the switch's Map button (`onViewChange('map')`), the hold is as it was, and `onVenueStatus('failed', code)` is called once. Nothing brings it back while the picker runs: a host shows `venue3d.unavailable` where the panel was, and once as its own notice.

## The list

`mountListView(container, store, options)` draws a store as a list, the whole purchase with a keyboard and a screen reader; `createPicker` shows it as its List view. Its parts, for a host's styles:

- **The top.** Best available seats (`best.heading`) is a row, `.sp-best-row`, a button whose `aria-expanded` says whether the best-available form under it (`.sp-best`, which `aria-controls` names) is shown; it is shown at first, a press hides it and the next shows it, and `openBestAvailable` shows it. The form's own heading, which says what the row says, is for a screen reader alone under the row. Then the key, `.sp-legend`: the marks the list shows, each drawn as the map draws it, in the theme's colours (the system's under forced colours, as the map's key): the buyer's always; a taken seat's while a place the store reads has one not of the buyer's hold, nor on its way into it, and a seat's on its way while one is, each keeping its room, unseen, while it is not shown; and a wheelchair space's, a companion seat's and a restricted view's where a seat the store has read has the flag. On a split chart each flag's entry keeps its room too, unseen, until a section read has a seat of the flag; a chart that came whole leaves out the entry of a flag none of its seats has. It lists no category, as each section's heading names its own. It is hidden from a screen reader (`aria-hidden`): each seat's name says its flags and its state in words.
- **A section or a table** is a card, `.sp-place`, whose heading is one button, `.sp-section-head`, with `aria-expanded` and `aria-controls`: the place's name (`.sp-section-name`), then a line (`.sp-section-line`) for each of its categories with free counts, in the order of the map's categories: a dot (`.sp-section-dot`, an `svg`, the map's mark of a free seat in the category's colour) and `section.summary` of the category's name and price, joined by `section.category` or either alone, and `section.free` (the free count alone where neither is known); and a chevron that `picker.css` draws as `::after`, turned while the place is open. The button's name is what it was in 0.2.0: the place's name and each category's name, price and free count, joined by `text.separator`. Its rows follow it when it is open, each named by `row.name` (`.sp-row-name`, which keeps 0.2.0's class `.sp-row-label` too); a table is one row, named by the table.
- **A seat** is a button, `.sp-seat`, at least 48 pixels square, as many to a line as fit 56 pixels wide (`grid-template-columns: repeat(auto-fill, minmax(56px, 1fr))`): in `.sp-seat-label`, the mark of its flags (`.sp-seat-glyph`, 16 pixels, the map's mark of a free seat of those flags in the button's text colour, the wheelchair's figure cut out in `background`, `aria-hidden`), for a wheelchair space, a companion seat or a restricted view, then its number (`.sp-seat-number`); its flags in words (`.sp-seat-flag`), shown to a screen reader alone, which hears them in the button's name; and, for a seat sold as another category than its place (its own, or its row's, or the map's overlay for it), that category's price on a second line (`.sp-seat-price`). No other seat shows a price: its place's heading says it. The button's name, its `aria-pressed` (the buyer's, or on its way) and its `aria-disabled` (taken, or while seats cannot be chosen) are as in 0.2.0, but for a seat on its way out of the hold: once the buyer gives it up and until the service answers, it is `.sp-seat--releasing`, not pressed, and its name ends in `seat.releasing`, where 0.2.0 showed and named it as free; the map's line names it so too. It is free once the service has answered, and the buyer's again where the service refused.
- **A standing area** is a card, `.sp-place.sp-area`: its name as a heading, a line for each category as a section's heading has them (in `.sp-free`), the number of places (`area.quantity`) and its button (`area.submit`).

## The map

`mountMapView(container, store, options)` draws a store as a map, as `mountListView` draws it as a list; `createPicker` draws both, and any other view it is given, one at a time. The map is a canvas a buyer drags with one finger, pinches with two, zooms with a wheel or with the buttons `map.zoomIn`, `map.zoomOut` and `map.fit`, and taps. Around the canvas is everything else of the list mode, made by the list's own code: the status region and its notices, the question before a wheelchair space is held, the other hold in payment, the cart and the best-available form. So both modes show the same cart, the same time left and the same messages, from one store. The canvas is hidden from a screen reader (`aria-hidden`); the list is always one button away.

A tap is taken by how the place under it is drawn. On a place drawn whole, the map zooms to it, opens it and says its name and what is free in it. On seats drawn as dots or as marks, and on the ground of their place between them, a tap is taken by the pointer that made it and how far apart the place's seats are drawn ("Taps on a touch screen", below): a click of a mouse where the seats are less than 20 CSS pixels apart zooms in about itself to a pitch of 20, or as far as the map zooms where its seats stand closer than that allows (below), and chooses nothing; elsewhere a click on a seat is `toggleSeat`, said as a press in the list is, by its section, row and seat, and a click between seats does nothing. A tap of a finger or a pen where the seats are less than 44 pixels apart zooms in about itself to a pitch of 44, or as far as the map zooms where its seats stand closer than that allows (below), and chooses nothing. Where even the most zoom draws a place's seats less than 20 pixels apart, a click or a tap there only zooms, and the list chooses them; between 20 and 44 pixels at the most zoom, a mouse chooses them and a finger or a pen does not. Off every place and standing area, a tap leaves the map where it is, however small the seats are drawn: a click does nothing, and a tap of a finger or a pen takes the focus away. On a standing area it says the area's name and what is free, and shows the list's form for a number of its places under the map. A tap that comes while the map is still moving from a tap or a button, or within 300 ms of a tap that zoomed, holds nothing: the zoom on its way lands where it was going, and the tap zooms in twice about itself, as a double tap does, and is a tap that zoomed: a third tap within 300 ms of it holds nothing either. The canvas is framed: one bar lies inside its top edge (`.sp-overlay`), and a foot inside its bottom edge (`.sp-map-foot`). The bar holds at its start (`.sp-overlay-start`) the switch of `createPicker`'s views, then the level switch, and at its end (`.sp-overlay-end`), with every pointer, Best available seats (`.sp-best-open`, named by `best.heading`), which opens the best-available form in a popover over the map (`.sp-best-pop`) and takes the focus to its first control: the button and the Escape key close it, and the Escape key there gives the focus back to the button and is the popover's (it calls `preventDefault`, so that a host's own use of the Escape key, a step back say, leaves it alone). It also closes once a request it sent has held seats, the focus going back to the button where it was in the popover, at a press on the canvas, and when the map is hidden or `createPicker` shows another view; a refused request leaves it open for another try. It is never open without its button: where the button leaves the page (a host that hides it for a button of its own, or a box of the host's around the map hidden), the popover closes with it, and the focus that was in it, or on the button, goes to the heading of the cart, or back to the element of the host's that opened it (`openBestAvailable`). A host that hides the button for one of its own, with a style of its own that sets no `hidden`, opens the popover with `openBestAvailable`: it stays open while the button stays hidden, the hidden button is not `aria-expanded`, and the popover, as it closes, gives the focus back to the element that had it when the host asked, never to the hidden button; where that element takes no focus then (it is disabled, or gone from the page), the focus goes to the heading of the cart, or to the foot with `cart: 'host'`. While there is no map to choose from (the store's `status` is not `ready`, or it has no map), the form in the popover is hidden and the button is `aria-disabled`: a press on it opens nothing and says why, and a popover open then closes, the focus that was in it back on the button. It lies under the bar's foot, as the page lays the bar out, at the bar's end in either direction of writing, so under the button on a page written right to left too, and ends above the canvas's foot, what does not fit scrolling inside it; it takes no room of the frame's, so opening it moves and grows nothing. With a coarse pointer (a finger or a pen, where `(pointer: fine)` does not match), where a tap zooms and a pinch works, Show the whole map (`.sp-fit`) comes after Best available seats once the map is zoomed or moved, and not at the fit. Under the bar is a slot for a host's own element (`.sp-overlay-slot`), which `createPicker`'s `setOverlay` fills, and which is empty otherwise. The foot holds the line, the key and, with a fine pointer (`(pointer: fine)`, a mouse or a trackpad), the zoom buttons (`.sp-zoom`: `map.zoomIn`, `map.zoomOut` and `map.fit`). A fit and a zoom to a place keep the map between two bands, measured from the canvas's top as the page lays them out: at the top, down to the foot of the bar, then the slot, then 16 CSS pixels (12 in a window narrower than 768); at the bottom, the foot's height, or as much of the canvas as the mode's foot lies over where that is more. The map's element (`.sp-map`) carries the two, in whole pixels, as `data-band-top` and `data-band-bottom`; they are measured at each fit, each zoom to a place and each new size of the canvas, and when the bar, the slot, the key or the zoom buttons change their size, which fits a level the buyer has not moved again, as a new size of the canvas does; a fit on its way goes on to the fit of the new bands, so that the bar's own fit button, which goes as the fit begins, leaves the map fitted to the bar without it. At a fit, a zoom to a place and a new size of the canvas, the line counts as tall as its words make it; when the bar, the slot, the key or the zoom buttons change, it counts as it did then, and the foot as tall as it would be with the line so, never taller than its most height (`max-height`). The key's entry for a seat on its way counts for nothing: it comes and goes with a request, and the foot lies over the map by it meanwhile, so that a click at the fit moves neither the bands nor the map. The top band comes first, up to three quarters of the canvas's height; the bottom band takes what is left of those three quarters; the map always keeps a quarter. The foot takes no more of the canvas than the top band leaves of those three quarters (and at least 44 pixels, a row of buttons), scrolling inside itself beyond that, so that the quarter shows the map whatever the size of text. The bar and the canvas are one block (`.sp-map-top`): where the bar's buttons take more rows, they take them of the canvas, which never moves down. What is said is also shown on the line in the foot (`.sp-map-line`), which, once the map is moved at the dots and seats levels, names the place in its middle: there the canvas names the places only in their captions, which a screen reader does not hear. While a mouse is over a seat, the line names that seat. Once the focus leaves the seat the line names (a second tap on it, a tap on the ground, `focusSeat(null)` of the host's), the line rests: it names the place in the middle of the map at the dots and seats levels, else nothing, and the status region says the same words, or nothing, so that neither keeps the seat's words. Where the focus goes because the seat joined the hold (a click on it, or a host's `toggleSeat`, an Add seat say), the line does not rest: it names the seat as the buyer's, as the status region says it. A seat is called free or taken only while its place's taken seats are read (or it is the buyer's, or on its way): where its place was closed since, the line names the place. With nothing to say the line is unseen and keeps its row; a change of its words, a mouse's seat or a tapped one, measures nothing and moves nothing, also where the words take more rows and the foot grows over the map with them. A tap on the foot is the foot's, and does nothing. The foot takes at most half of the map's least height, and the line a quarter of the window's height: a long name at a large size of text (three times the size, say) is not cut, and what does not fit scrolls inside the line, and the foot inside itself. While it holds more than it shows, the line is a stop of Tab, before the zoom buttons, and a group named by `map.line`, which the arrows and Page Down scroll; it stops being one once it shows all it holds, and where it had the focus then, the focus goes to Show the whole map, or, with a coarse pointer at the fit, where none is shown, to Best available seats; where that control takes no focus (a style of the host's hides it, which sets no `hidden`), the focus goes to the heading of the cart. A buyer who needs the text that large is served best by the list. The key (`.sp-legend`) draws each mark as the canvas draws it (`li.sp-legend-item` holds the `markSvg` of the mark, 16 pixels square, and its words): the buyer's seat always (`seat.yours`), so that a buyer knows the mark before choosing; a taken seat once a place of the shown level has been known to have one since the map was made or the chart it shows came, though the map has closed the place since, so that the key does not change as the map opens and closes places as the buyer zooms and pans (`seat.taken`), never a seat of the buyer's own hold, active or locked, which a section's document lists as taken as it lists every held seat (`docs/adapter.md`, "The three documents"), nor a seat on its way into it, which a document read after the request reached the service and before its answer came lists so too; a seat the service refuses, as another buyer's, counts from the next read; a seat on its way while one is (`seat.pending`); and a wheelchair space, a companion seat and a restricted view where a seat of the shown level has that flag (of a split chart, a seat of a section read). Then it lists each category of the map with a free seat's mark in the category's colour, its name and its price, or, without the colours of categories, one free seat's mark (`seat.free`); `legendCategories: false` leaves the categories out, for a host that draws its own key of them.

The canvas has `touch-action: none`: every touch on it is the map's, so the page is scrolled by a touch beside the map, not on it. A wheel over the map zooms it; a wheel that only goes sideways is left to the page. Safari's own pinch events on a Mac are taken, and a wheel of the same pinch is not taken again.

In the list Best available seats comes first, a row that shows and hides the best-available form under it, shown at first, so that the form is a few presses of Tab from the top; then the key of the marks, then the places, then the cart ("The list", above). In the map the canvas and its frame come first, so that a phone's first screen shows the whole canvas, and the form is in the popover that Best available seats opens from the bar: from the switch's last button, `view.list`, that button is the next press of Tab, after the level buttons on a chart of two levels, and then, with a coarse pointer, the bar's Show the whole map where it is shown, and the foot's line where it is a stop and, with a fine pointer, the zoom buttons; then the cart. The bar shows the button with every pointer, a mouse's or a finger's, so that the map drawn alone (`mountMapView`), which has no list, keeps a way to the form. What the store's answers bring and take away (the notices, the question before a wheelchair space is held, the other hold in payment, and the store's message) is at the foot of the mode, after them, and stays in sight at the bottom of the view. The form's height changes with no answer of the store, and the list's key keeps the room of the entries of a taken seat and of one on its way while it does not show them, and on a split chart the room of each flag's entry until a section read has a seat of the flag, so nothing above the canvas, or above the list's seats, changes its height when the store answers or the cart grows, at a phone's width too, where the key takes more than one line, and a seat does not move under the buyer's finger between two presses. While the hold has a seat, or a place held more than 0 times, the foot's last line shows how many tickets it has, its seats and its places to stand together (`cart.count`, "Tickets held: {count}"), the time left as the cart shows it, and a button named `cart.heading` that takes the focus to the cart; that time is not a second timer and is not spoken, and the line goes with the hold. The foot takes at most 40% of the view's height (`40svh`, the smallest view the browser's bars leave; `40vh` where a browser has no `svh`, before Safari 15.4 and Chrome 108), so that text at twice its size or a zoom of 400% leaves most of the view to the places: what does not fit scrolls inside the foot. The question, as it opens, is scrolled to the top of the foot, its first line in sight, and takes the focus without the browser's own scroll, which would move the page to show the whole of a question taller than the foot; the page is scrolled to the foot only where the foot is out of the view (a host's box that scrolls, with its bottom below the screen's). A browser without `preventScroll` (before Safari 15) scrolls as it did. The foot lies over what is below it: the picker's buttons, fields and seats keep a scroll margin of its height, which the mode keeps up to date as the foot changes, so that a control the browser scrolls to for the keyboard's focus is never under it. The foot has 6px of padding at its sides and a `scroll-padding` of 6px, the room of the focus ring of its own controls, which a box that scrolls would otherwise cut. While it holds more than it shows and has no control of its own (a message, with no hold, at a zoom of 400%), the foot is a stop of Tab itself, after the cart: a group named by `status.messages`, whose focus ring is drawn inside it, which the arrows, Page Down, Home and End scroll. It stops being one, and loses its name, once it shows all it holds (a taller view, a shorter message) or has a control, and where it had the focus then, the focus goes to the cart's heading. The foot is a `group` always, so that only its name comes and goes, never the role around the status region in it. In the list, that an open section's seats are on their way is said once by the status region, as well as shown. The words are spoken by the mode's one status region, as before.

A place is opened in the store (`openSection`) when it meets the canvas at the dots level or finer, and closed (`closeSection`) when it is far from it: it stays open while it meets the canvas grown by half its size on every side and its pitch is no less than 0.9 of the dots threshold. The map draws a place's seats from the store's `taken` of the moment, so a place the store closed is drawn whole until it is open and read again; no seat is shown free from seats the store no longer reads. The list does the same: an open section whose taken seats are not read (yet, or again) shows the loading line and no seat. It keeps the height of its rows meanwhile: they are drawn under the loading line, unseen (`.sp-row--reserve`), `inert`, hidden from a screen reader, out of the order of Tab and with no `data-seat`, each seat with the box its state will have (the buyer's and those on their way as such, the others as free, whose box a taken seat's is), so that the seats' coming changes no height and moves nothing below the section. A section of a split chart whose document is not read yet keeps the height its index entry gives: its rows' names and numbers of seats, the seats numbered from 1, with no flags and no price. That is exact for rows of seats numbered so, as the mark of a flag stands on the line of its seat's number; a row with a seat that shows a price is taller by the line of the price. Each level has a viewport of its own, fitted the first time it is shown and kept from then on; a section read later that widens the level does not fit it again, and `map.fit` does. A drag leaves at least a quarter of the canvas's width and height on the level. With more than one level, a group of buttons named by `level.switch`, one for each level named by `level.name`, sits beside the view buttons and calls `setLevel`; the map shows the store's `level` and nothing of another, and closes the places of a level that is not shown. A zoom stops at half the fit of the whole canvas (what lies over it, the line and the foot, does not move this) and at a seat pitch of 64 CSS pixels at the level's pitch, or, where that would draw a place's seats less than 44 pixels apart, further, as far as draws the closest of them 44 pixels apart, so that a finger can choose them, and at most to a seat pitch of 192 CSS pixels at the level's pitch (where even that zoom draws a place's seats less than 44 pixels apart, a tap of a finger or a pen there only zooms, and where it draws them less than 20 pixels apart, so does a click of a mouse: the list chooses those seats); a step outward never makes the map larger, also where a fit that keeps clear of the line and the foot is already smaller than that. A place goes from one level of detail to the next only once its pitch is a tenth past the threshold, so that a pinch that rests on one does not flip it. A frame is drawn only when something drawn changed, one draw a frame at most; with `prefers-reduced-motion` a zoom of a button or a tap is a jump. While `createPicker` shows the list, the map's places are closed; a section either mode has open is read.

**Both modes on one store, by hand.** `createPicker` counts, for each section, the views that have it open, and the store closes a section only when none has. A host that mounts `mountMapView` and `mountListView` on one store itself has no such count: the map closes the sections it leaves, those the list has open among them, and the list then shows such a section as loading until the buyer closes it and opens it again. Such a host keeps one of the two mounted at a time, or uses `createPicker`.

A new size of the canvas fits a level the buyer has not moved again, and keeps the middle and the scale of one the buyer moved. A canvas that shrinks (a host's sheet over the lower part of a phone's screen, say) while a seat of the shown level has the focus and lay in the canvas is then panned the least that keeps the seat in it: its cell, half its place's pitch round its middle, in the room the bands of the bar and of the foot leave and across the canvas, centred in that room where the room is smaller than the cell; at the same scale. Grown again, it keeps its middle and scale. The canvas's backing store is its box at the device's pixel ratio, and follows the ratio when it changes without a new size (a window moved to another screen). Under forced colours (`forced-colors: active`) the map is drawn in the system's colours with the theme's `noCategoryColors` on. Every colour of the theme is resolved by the page before it is drawn, and a colour the canvas refuses is drawn as the default theme's colour of the same name.

### The focused seat and the highlighted category

Three fields of the state are for the views, not for the hold: `focused`, the seat a view shows with the focus; `highlight`, the seller's category the views bring forward; and `bestAvailableOpen`, whether the best-available form of the view shown is open (`openBestAvailable`). The store sets them always, `null` at first for the first two and `false` for the third; a state a host makes itself may leave them out, which reads as `null`, and as `false`. Nothing of them is sent to the service, and none changes what can be chosen.

`setBestAvailableOpen(open)` is how the views say whether their form is open; the picker's views call it, and a host does not. It is optional: a store of a host's own may leave it out, and the state then says `false`.

`focusSeat(seatId)` puts the focus on a seat of a section that is loaded, a taken one among them, so that a host can show what it is and that it is taken. An id of no such seat changes nothing, and `focusSeat(null)` takes the focus away. The focus also goes when its seat joins the buyer's hold (a seat that is held already keeps a focus it is given), when `setLevel` moves to another level, and at `stop()`. The map draws the focused seat with the focused mark where it is free.

`setHighlight(categoryId)` brings forward one of the categories of `categories`: an id it does not have changes nothing, and `setHighlight(null)` ends it. The map draws the seats of every other category at 0.26 of their opacity, with their labels, and their places, plates and captions at 0.40; the names, the stage and the shapes as they are. The change is eased in and out over 160 ms; from one category to another, the first goes out in 80 ms and the next comes in in 80, so that one category is drawn forward at a time. It is made at once with `prefers-reduced-motion`.

**Taps on a touch screen.** A finger or a pen is wider than a seat drawn close to the next, so the map never lets one choose a seat drawn less than 44 CSS pixels from its neighbour: such a tap zooms in about itself to a pitch of 44 pixels, or as far as the map zooms where its seats stand closer than that allows (above), in 250 ms (a jump with `prefers-reduced-motion`), and chooses nothing, wherever it lands; where the map does not zoom that far (above), every tap there only zooms, and the list chooses those seats, or a mouse where the most zoom draws them 20 pixels apart or more. From 44 pixels on, a tap on a seat chooses it, as a click of a mouse does; with the option `touchPreview` it focuses the seat instead, and says it, by its section, row and seat, in the status region and on the line, so that the host shows the seat and chooses it with a control of its own; a second tap on the seat with the focus takes the focus away, so that the host's preview of it closes, and chooses nothing, but for a tap within 300 ms of the tap that gave the focus, the second tap of a double tap, which keeps it. A tap off every seat takes the focus away: between the seats of a place drawn 44 pixels apart or more, and anywhere off every place and standing area, where it does not zoom (but for a tap within 300 ms of one that zoomed, as above). A mouse chooses the seat it clicks, but where the seats are drawn less than 20 pixels apart a click zooms in about itself to a pitch of 20 and chooses nothing; where the map does not zoom that far (above), every click there only zooms, and the list chooses those seats. The map rings the free seat under a mouse with no button down; a finger rings nothing.

### In React

```tsx
'use client';
import { useRef } from 'react';
import type { SeatingAdapter } from 'open-seatmap/picker';
import { SeatPicker, type SeatPickerHandle } from 'open-seatmap/react';

// The page loads open-seatmap/picker.css as a stylesheet, as above.
export function Seats({ adapter }: { adapter: SeatingAdapter }) {
  const picker = useRef<SeatPickerHandle>(null);
  const pay = async () => {
    const hold = await picker.current?.settle();
    // ...
  };
  return <SeatPicker ref={picker} adapter={adapter} onHoldChange={showCart} className="seats" />;
}
```

A component that draws its own controls beside the picker, such as the way to payment, keeps the handle in its state and reads the picker's with `useSeatPickerState(handle)`:

```tsx
'use client';
import { useState } from 'react';
import type { SeatingAdapter } from 'open-seatmap/picker';
import { SeatPicker, useSeatPickerState, type SeatPickerHandle } from 'open-seatmap/react';

export function SeatsAndPayment({ adapter }: { adapter: SeatingAdapter }) {
  const [handle, setHandle] = useState<SeatPickerHandle | null>(null);
  const state = useSeatPickerState(handle);
  const pay = async () => {
    const hold = await handle?.settle();
    // ...
  };
  return (
    <>
      <SeatPicker ref={setHandle} adapter={adapter} className="seats" />
      <button type="button" disabled={state === null || state.busy || state.awaitingHost !== null} onClick={pay}>Continue</button>
    </>
  );
}
```

Continue waits for the host's own question too ("A question of the host's own"): while `awaitingHost` is not `null` nothing is on its way, so `busy` is false, and a `settle()` would withdraw the question. `useSeatPickerState(handle)` answers what `getState()` does, and draws the component that calls it again at every change of the state, which is once a second while a hold is counted down. It is `null` before the component has made its picker, once the component is gone (the callback ref then hands the hook `null`), and on a server. With a handle the host keeps all the same after the component is gone, it answers the state of the last picker the component made, and no change of that state draws the caller again. The handle comes from a callback ref, as here: a ref object changes without a drawing, and the hook would not see it. The handle is one object for as long as the component is mounted, so a callback ref written inline, such as `ref={(made) => setHandle(made)}`, which React hands the handle again at every drawing, keeps the same one in the state.

`SeatPicker` of `open-seatmap/react` makes one picker with `createPicker` when it is mounted, and destroys it when it is unmounted, so strict mode's mount, unmount and mount leaves one picker and no timer of the first. Later props go to `setOptions`: a new function, or a new object for an option, never mounts the picker again; an option that is read once is changed with a new `key`. React draws a `div` and nothing in it: the views in it are the picker's. The `div` has the class `sp-picker` beside the host's `className`, and fills its container: `picker.css` gives it the container's width and, where the container has a height, that height, the picker scrolling inside. The host sizes the container. A box that scrolls cuts what is drawn beyond the edge of its padding, so the box has a padding of 5px, inside the height it takes: the room of the focus ring, which is 3px wide and 2px off a control. Its `scroll-padding` is 6px, the same room and one pixel more, which keeps the ring whole where a browser scrolls a control into view to the nearest edge: a scroll position is a whole number of pixels. The theme gives the ring its colour and nothing else, so the room does not change with the theme. The rule is of no weight (`:where(.sp-picker)`), so a class of the host's on the `div` wins over it, and there is no inline style, which a policy refuses where a server wrote it. `:where()` is in Chrome and Edge from 88, Safari from 14 and Firefox from 78; a browser without it drops the rule, and the box is then as tall as the list and has no padding of its own, which a container that scrolls by itself, or one with no height, does not need; nothing else changes. A ref holds eighteen methods of the picker the component runs: `releaseHold()`, `tryReleaseHold()`, `getHold()`, `getState()`, `subscribe(listener)` and `settle()`, and the twelve a host's own controls call: `toggleSeat(seatId)`, `removeSeat(seatId)`, `giveUpHold()`, `focusSeat(seatId)`, `setHighlight(categoryId)`, `showView(view)`, `getView()`, `viewFromSeat(seatId)`, `openBestAvailable(category)`, `closeBestAvailable()`, `setOverlay(element)` and `setVenuePanel(element)`. Before the component has made its picker (in a parent's layout effect, which runs first), `getState()` and `getHold()` answer `null`, `releaseHold()` resolves, `tryReleaseHold()` resolves `false`, and `settle()` is rejected with a `SettleError` whose `code` is `STOPPED`, as for a store that does not run; `setOverlay()` and `setVenuePanel()` keep their elements and give them to the picker that runs, through strict mode's second mount too, `getView()` answers the view the picker is to show first (`initialView`, else `'map'`), and the other nine do nothing. In development, strict mode runs such a layout effect a second time after the component has made a first picker and destroyed it: the second time the handle reaches that destroyed picker, as a handle kept after the component is gone does, so `getState()` answers its state (its `status` is `loading`) and `tryReleaseHold()` and `settle()` ask it; a listener is told when the picker that runs is made. A listener given to `subscribe()` is the component's and not one picker's: given before there is a picker, and through strict mode's second mount, it hears the picker that runs, and it is also called when that picker is made. It ends with the component. A handle kept after the component is gone still reaches the picker it made: `releaseHold()`, `tryReleaseHold()` and `settle()` work as they do after `destroy()`, and `getState()` answers that picker's state, whose changes no listener is told of. The built file begins with `'use client'`, takes React from the host, and takes the picker from `open-seatmap/picker`, so that a page that uses both has one picker. React is an optional peer dependency, `^19.0.0`, the version the tests run: a host of `open-seatmap/picker` alone needs none.

## The options

`createPicker(container, options)`, `SeatPicker`'s props and `createPickerStore(options)` take the same options. Only `adapter` is needed.

| Option | What it is | Default |
|---|---|---|
| `adapter` | the host's adapter over its seating service (`docs/adapter.md`) | needed |
| `mode` | `'select'`, or `'view'`: the map and the list are shown, and no hold call of any kind is made ("Display only, no server") | `'select'` |
| `initialView` | `'map'`, `'venue3d'` or `'list'`: the view `createPicker` shows first, where it has it and the page can draw the map | `'map'` |
| `cart` | `'toolkit'`, or `'host'`: no view draws the cart or the line of the hold, for a host that draws its own ("A host's own cart") | `'toolkit'` |
| `touchPreview` | a tap of a finger or a pen on a seat of the map, where the seats are drawn 44 CSS pixels apart or more, focuses the seat for the host to show, rather than choosing it; a second touch on the previewed seat clears the focus, unless it comes within 300 ms of the first, as in a double tap ("Taps on a touch screen") | `false` |
| `legendCategories` | whether the map's key lists each category after the marks, with its colour, its name and its price; `false` leaves them out, for a host that draws its own key of them ("The map") | `true` |
| `strings` | the host's texts, by key ("The texts"); a key left out is the English default | none |
| `theme` | the host's colours and font ("The theme"); a field left out is the default's | none |
| `categoryText` | what each of the seller's categories is called and what it costs, by category id, as the host words them | the chart's names, and no price ("Categories and flags") |
| `maxSeats` | the most seats and places together the buyer may choose; the map's `rules.maxSeatsPerOrder` holds as well, and the smaller wins | the map's |
| `oneCategoryPerHold` | a tap on a seat of another category than the hold's is not sent | `false` |
| `confirmAccessibleRequest` | a question of the host's own before an accessible seat is held: a function that is handed the request and answers `true` or `false`, or a promise of one ("A question of the host's own" in "Accessible seats") | none: nothing more is asked |
| `resumeHoldId` | the id of a hold the buyer had before the page was loaded again; it is read once the chart is | none |
| `onHoldChange` | called with the hold when something a host can show of it changed, and with `null` when the buyer has none ("A hold that is read") | none |
| `onError` | called for what a buyer cannot mend: a session that cannot be renewed, a request the service calls malformed, a refused origin, a fault of the service | none |
| `onViewChange` | called with the view `createPicker` shows, each time it shows another: by a press of the switch, by `showView`, or by a 3D view that failed while it was shown, which shows the map; not for the first | none |
| `venue3d` | `{ load, tier }`: a loader of `open-seatmap/venue3d`, and the tier it is drawn at where the host chooses one, `'full'` or `'lite'` (`probeVenueTier`); with it `createPicker` has the 3D view on a device that can draw it ("The 3D view") | none: no 3D view |
| `onVenueStatus` | called with what the 3D view is doing: `'none'`, once, where the picker has none; `'loading'`, as its module is first asked for; `'ready'`, once its first frame is drawn; `'failed'` and the code, once, when it can no longer be shown ("The 3D view") | none |
| `holdPollSeconds` | how often the hold is read while one is shown | `HOLD_POLL_SECONDS` (30); at least `HOLD_POLL_SECONDS_MIN` (5) |
| `readDeadlineMs`, `writeDeadlineMs` | how long a read and a write may take before they count as no answer | `READ_DEADLINE_MS` (10,000), `WRITE_DEADLINE_MS` (15,000) |
| `currentHoldDeadlineMs` | how long the look for the buyer's live hold may take where a tap waits behind it | `CURRENT_HOLD_DEADLINE_MS` (3,000) |
| `newIdempotencyKey` | makes the key of each write: 1 to 255 printable ASCII characters other than the space ("The idempotency key") | `newIdempotencyKey` |
| `now` | this device's clock, in milliseconds, read for the time that passed | `Date.now`, with the platform's steady clock beside it |

Which of them can change while the picker runs is "What can change after the picker is made", above.

## The texts

Every word the picker shows or says is a text of `strings`, by its key. A host hands over the texts of its language, and a key it leaves out is shown in English: `missingStringKeys(strings)` lists them, which a host's test of its locale calls. A value is a text, in which `{name}` stands for the value of that name, or a function that is handed the values and answers the text, for a language whose words change with a number:

```ts
const plural = new Intl.PluralRules('ru');
const free = { one: 'свободное место', few: 'свободных места', many: 'свободных мест', other: 'свободного места' };
const strings: Partial<PickerStrings> = {
  'section.free': ({ count }) => `${count} ${free[plural.select(Number(count)) as keyof typeof free]}`,
  'seat.name': 'Место {name}',
};
```

The placeholders of each text are the values it is given. A name a text does not use may be left out of it; a name the picker does not give stays as it is written. Each text takes its direction from its own words, so a host's text in Arabic or Hebrew is shown right to left beside a seat label of digits. A new key is listed in `CHANGELOG.md` under "New string keys" in the version that adds it, and is shown in English until a host gives it.

| Key | The English default | Placeholders |
|---|---|---|
| `code.SEAT_NOT_AVAILABLE` | Not all of that is free any more. Please choose again. |  |
| `code.NOT_ON_SALE` | Seats cannot be chosen right now. |  |
| `code.HOLD_IN_PAYMENT` | You have seats that are being paid for. Finish that payment, or give those seats up to choose again. |  |
| `code.HOLD_LIMIT_REACHED` | The most seats you can hold: {max}. | `{max}` |
| `code.COMPANION_NEEDS_WHEELCHAIR` | A companion seat can only be chosen together with a wheelchair space in the same row or at the same table. |  |
| `code.HOLD_LOCKED` | Your seats are being paid for and cannot be changed now. |  |
| `code.HOLD_ENDED` | The seats you had are no longer held. Please choose again. |  |
| `code.HOLD_CHANGED` | Your seats were changed somewhere else. Please check them and try again. |  |
| `code.HOLD_RATE_LIMITED` | That was too fast. Your change is sent in a moment. |  |
| `code.SESSION_INVALID` | Your session has ended. Please start again. |  |
| `code.HOLD_NOT_FOUND` | Your seats are no longer held. Please choose again. |  |
| `code.HOLD_NOT_YOURS` | Those seats are not held for you. Please choose again. |  |
| `code.SEATING_BUSY` | It is very busy right now. Please try again in a moment. |  |
| `code.BAD_REQUEST` | That did not work. Please load the page again. |  |
| `code.NOT_FOUND` | This seat map is not available. |  |
| `code.ORIGIN_REFUSED` | This seat map cannot be shown here. |  |
| `code.INTERNAL_ERROR` | Something went wrong. Please try again. |  |
| `code.NETWORK` | No answer came. Please check your connection and try again. |  |
| `code.unknown` | That did not work. Please try again. |  |
| `view.list` | List |  |
| `view.map` | Map |  |
| `view.venue3d` | 3D |  |
| `level.name` | Level: {name} | `{name}` |
| `level.switch` | Choose a level |  |
| `section.name` | {name} | `{name}` |
| `section.free` | {count} free | `{count}` |
| `section.category` | {name} · {price} | `{name}`, `{price}` |
| `section.summary` | {category} · {free} | `{category}`, `{free}` |
| `row.name` | Row {name} | `{name}` |
| `seat.name` | Seat {name} | `{name}` |
| `seat.free` | Free |  |
| `seat.taken` | Taken |  |
| `seat.yours` | Yours |  |
| `seat.pending` | Being held for you |  |
| `seat.releasing` | Being given up |  |
| `seat.wheelchair` | Wheelchair space |  |
| `seat.companion` | Companion seat |  |
| `seat.restrictedView` | Restricted view |  |
| `cart.heading` | Your seats |  |
| `cart.empty` | You have not chosen a seat yet. |  |
| `cart.remove` | Remove |  |
| `cart.release` | Give up all seats |  |
| `cart.places` | Places: {count} | `{count}` |
| `cart.count` | Tickets held: {count} | `{count}` |
| `cart.notFound` | This seat is not on the seat map, so it cannot be removed on its own. You can give up all seats. |  |
| `countdown.label` | Time left |  |
| `countdown.announce` | Your seats are held for {time} more. | `{time}` |
| `countdown.ended` | Your time ran out, and your seats are no longer held. |  |
| `countdown.time` | {minutes}:{seconds} | `{minutes}`, `{seconds}` |
| `hold.booked` | These seats are bought. |  |
| `hold.joined` | Your seats were changed in another window, and what you chose here was added to them. Please check them. |  |
| `hold.startAgain` | Start again |  |
| `best.heading` | Best available seats |  |
| `best.category` | Category |  |
| `best.quantity` | How many seats |  |
| `best.submit` | Find seats |  |
| `best.wheelchair` | How many of them are wheelchair spaces |  |
| `area.quantity` | How many places |  |
| `area.submit` | Hold places |  |
| `hint.stranded` | This leaves a single seat on its own. |  |
| `limit.max` | The most seats you can choose: {max}. | `{max}` |
| `limit.category` | All the seats of one order are of one category. |  |
| `wheelchair.notice` | This is a space for a wheelchair user. Please choose it only if someone in your group needs it. |  |
| `wheelchair.confirm` | Yes, we need this space |  |
| `wheelchair.cancel` | No, choose another seat |  |
| `companion.needsWheelchair` | A companion seat can only be chosen together with a wheelchair space in the same row or at the same table. Please choose the wheelchair space first. |  |
| `companion.noWheelchairFree` | A companion seat can only be chosen together with a wheelchair space in the same row or at the same table, and none is free there. |  |
| `companion.removedWith` | Companion seats removed together with that wheelchair space: {count}. | `{count}` |
| `other.heading` | You have seats in payment |  |
| `other.release` | Give those seats up |  |
| `map.zoomIn` | Zoom in |  |
| `map.zoomOut` | Zoom out |  |
| `map.fit` | Show the whole map |  |
| `map.line` | Map details |  |
| `map.stage` | Stage |  |
| `venue3d.fromSeat` | View from your seat |  |
| `venue3d.wholeVenue` | Whole venue |  |
| `venue3d.dragHint` | Drag to look around |  |
| `venue3d.unavailable` | 3D view is not available here. The seat map still works. |  |
| `venue3d.description` | A 3D picture of the venue. The seat map and the list show the same seats. |  |
| `venue3d.keyboardNote` | This 3D map works with a pointer or touch. To choose seats with a keyboard or a screen reader, use the List view. |  |
| `status.loading` | Loading the seat map |  |
| `status.unavailable` | This seat map is not available. |  |
| `status.viewOnly` | Seats cannot be chosen right now. You can look at the map. |  |
| `status.retry` | Try again |  |
| `status.messages` | Messages |  |
| `state.paused_admissions` | The sale is paused. You can look at the map, and choose seats when it goes on. |  |
| `state.paused_holds` | Choosing seats is paused. You can look at the map, and choose seats when it goes on. |  |
| `state.paused_payments` | Payments are paused, so seats cannot be chosen right now. You can look at the map. |  |
| `state.closed` | The sale is closed. You can look at the map. |  |
| `text.separator` | `", "` |  |

`code.HOLD_RATE_LIMITED` is also given `{seconds}`, the wait the refusal asked for, and `countdown.announce` `{seconds}` beside `{time}`, for a host whose text is a function.

## The theme

`theme` holds the colours, the font and two numbers of the map's drawing; a field left out is the default's. `applyTheme` sets each colour and the font on the picker's container as a custom property, `--sp-` and the field's name with its words joined by hyphens (`seatFree` is `--sp-seat-free`), and `picker.css` reads nothing else. The map draws with the same colours. The two numbers, `seatRadius` and `plateAlpha`, are the map's alone and no custom property: the map holds each to its range, and reads one that is no finite number as the default.

| Field | Custom property | Default | What it sets |
|---|---|---|---|
| `font` | `--sp-font` | `system-ui, -apple-system, "Segoe UI", Roboto, sans-serif` | every text |
| `background` | `--sp-background` | `#FFFFFF` | the picker's box and the map |
| `text` | `--sp-text` | `#1F2328` | every text and border of a control |
| `seatFree` | `--sp-seat-free` | `#57606A` | a seat that can be chosen, where its category gives it no colour |
| `seatTaken` | `--sp-seat-taken` | `#818B98` | a seat that is taken (3.45:1 against white, as a border that tells a state must be at least 3:1); on the map also the dashed outline of a plate with nothing free, and decor |
| `seatYours` | `--sp-seat-yours` | `#1A7F37` | a seat of the buyer's hold |
| `seatPending` | `--sp-seat-pending` | `#9A6700` | a seat on its way, before the service has answered |
| `sectionStroke` | `--sp-section-stroke` | `#8C959F` | the outline of a place the map draws whole, and lines between parts |
| `focusRing` | `--sp-focus-ring` | `#0969DA` | the ring of the control that has the keyboard's focus |
| `textMuted` | `--sp-text-muted` | `#57606A` | text that says less than the rest: a caption, a count, a seat's number |
| `seatTakenFill` | `--sp-seat-taken-fill` | `#D0D7DE` | the fill of a seat that is taken |
| `stageFill` | `--sp-stage-fill` | `#D0D7DE` | the stage and walls on the map |
| `stageText` | `--sp-stage-text` | `#424A53` | the words on the stage (6.2:1 on the default `stageFill`) |
| `seatRadius` | | `0.38` | a seat's radius on the map, as a share of the pitch between seats: from 0.2 to 0.45 |
| `plateAlpha` | | `0.08` | how strongly the plate of a section, the top of a table and a standing area on the map take their category's colour, over `background`: from 0 to 0.3, and 0 under forced colours |
| `categoryColors` | | the chart's colours | the colour of each of the seller's categories, by id |
| `venueColors` | | none | the colour of the chairs of each of the seller's categories in the venue's 3D view, by id; left out under forced colours |
| `noCategoryColors` | | `false` | `true` draws every state by its shape alone, with no category's colour: for a theme of system colours |

Each colour, each value of `categoryColors` and `venueColors` and the font may be anything the page computes, a reference to one of its own custom properties among them, such as `font: 'var(--font-body)'` or `categoryColors: { A: 'var(--brand)' }`. The list's styles read such a value where it is set, and the map, whose canvas reads no `var()`, resolves each one in the picker's container before it draws: the font as it resolves the colours. A reference to a property the page does not define resolves as CSS resolves it there. The map resolves them when it is shown, the first time and each time again, and when forced colours turn on or off, and draws with what it resolved until then: a property the page changes later, or defines only later, reaches at once the list and everything of the map's mode that `picker.css` styles (its buttons, the cart and the foot), and the canvas and the marks of the key, which are drawn in the colours the map resolved, only when the map is next shown. To have the canvas and the key follow at once, a host makes the picker again, as for any other change of the theme; in React, it gives the component a new `key`.

No state is told by colour alone: a taken seat is struck through and dashed, a seat of the buyer's has a double border and bold text, a seat on its way has a dotted border, and a seat's flags are the map's marks beside its number, and words in its name; on the map each has a mark of its own (below), which the legend names. Under forced colours the map draws in the system's colours with `noCategoryColors` on, and the list's key takes the same colours; the mark beside a seat's number in the list is in the button's text colour, its figure cut out in the button's ground. A colour the canvas refuses is drawn as the default theme's colour of the same name.

## The marks of a seat

Where the map draws a seat as a mark, its radius `r` is the theme's `seatRadius` times the pitch between seats on the screen, and a tap reaches a seat within 22 CSS pixels of its middle, or 1.22 r where that is more, and the seat with the focus, whose mark is drawn 6% larger, within 1.06 × 1.22 r where that is more: what is hit is what is drawn, at every `seatRadius`. Every size of a mark is a share of `r`, some with a least size in CSS pixels:

| State | Mark |
|---|---|
| free | filled in its category's colour (`seatFree` where the category has none, or under `noCategoryColors`) |
| under a fine pointer | free, with a 1.5 px ring 2.5 px off it, in `seatTaken` |
| with the focus | free, 6% larger, with a 2.5 px ring max(3.5 px, 0.3 r) off it, in `seatYours` |
| the buyer's | filled in `seatYours`, with a 2 px ring of it max(3 px, 0.28 r) off it, and a tick max(1.8 px, 0.17 r) wide in `background` |
| on its way in | filled in `background`, its edge 2 px and dashed in `seatPending`, a dot of 0.28 r of it in the middle |
| on its way out | free, with a 1.5 px dashed ring 2.5 px off it, in `seatTaken` |
| taken | filled in `seatTakenFill`, with an × reaching 0.34 r each way, max(1.4 px, 0.13 r) wide, in `seatTaken` |

A seat's flags are in its shape, whatever its state: a wheelchair space is a square of half-side 0.95 r with corners rounded by 0.34 r and, while it is free, a figure of a wheelchair 1.45 r wide in `background`; a companion seat is a square of half-side 0.8 r turned on its corner, its corners rounded by 0.26 r; any other seat is a circle. A ring follows the shape. A seat with a restricted view has a bar r long and max(1.5 px, 0.12 r) thick in `text`, its middle 0.35 r over the top of its mark. Seats from 4 to 10 CSS pixels apart are dots: a free seat a square in its category's colour, a taken one a 1.5 px stroke in `seatTaken`, the buyer's a square 1.6 times as large in `seatYours`, one on its way in a hollow square of 1.5 px in `seatPending`, and one on its way out the square with a dashed ring.

A host draws the same marks for a key or a swatch of its own:

- `drawMark(ctx, x, y, r, mark)` draws the mark of one seat about (x, y), `r` its radius, onto a 2D context of a canvas, a worker's canvas or anything with the methods and values of `DrawContext` (a `Pick` of `CanvasRenderingContext2D`). It sets every value it draws with and uses no `Path2D`.
- `markSvg(document, mark, sizePx)` answers an `svg` element `sizePx` CSS pixels square with the same mark in its middle, drawn as the map draws a seat at a pitch of `sizePx` with the default `seatRadius`, 0.38: the same commands written as SVG paths, so the swatch cannot drift from the map. Its colours are set through each element's style (`style.setProperty`), so a colour may be a `var()` of the page and no `style` attribute is written as text; a ring that reaches past its box shows (`overflow: visible`). It is `aria-hidden`: the words are the host's, beside it.

`mark` is a `MarkSpec`: `state`, a `MarkState` (`'free'`, `'hover'`, `'focused'`, `'yours'`, `'pending'`, `'releasing'` or `'taken'`); `flags`, the seat's flags as the format writes them; `colours`, a `MarkColours` of `fill` (the seat's category colour) and the theme's `text`, `background`, `seatYours`, `seatPending`, `seatTaken` and `seatTakenFill`; and `label`, the seat's number, which a free, hovered, focused or releasing circle or diamond shows in its middle, 600 at 0.9 r from 10 to 13 px, in `background` or `text`, whichever stands out on `fill`.

## The places and the stage

Where the map draws a level whole (seats less than 4 CSS pixels apart, or a place whose taken seats are not read), a section or a table is its outline, filled in its category's colour as strongly as it is free, from full where all of it is free down to a quarter where nothing is, with a 1 px line in `sectionStroke`, dashed where nothing is free; its corners are rounded by the least of 22 CSS pixels and half the pitch between its seats on the screen.

From the dots level in, a section is drawn on its plate and a table on its top, in its category's colour at the theme's `plateAlpha` (`seatFree` under `noCategoryColors`), with no outline, but one 1.5 px wide, dashed 4 and 3, in `seatTaken` where nothing of it is free; the corners are rounded as above.

- A section's plate is the box of its seats in the frame of its front row (along the row and across it), so a section turned on the floor has a plate turned with it: 1.6 pitches past the ends of its rows, room for their labels, and 0.8 in front of the first row and behind the last. Where the level has a stage, the edge of the box farthest from it is 0.45 pitch longer at each end, so that the plate is a fan facing the stage, sideways for a section beside it. The plate is made from the index alone, and the map fits and culls it whole. A tap, and a section's name where the level is drawn whole, go by the place's outline as before.
- A table's top keeps 0.6 pitch clear of every seat's middle: a disc where three seats or more lie on a circle about their middle, within a tenth of the pitch, of their mean distance from it less that, and else a rectangle, the box of the seats less that on every side, along the line they lie widest along. Where its seats leave no room, as two seats a pitch apart or seats in a line, the table is drawn on its outline instead, as a plate, so that it keeps its tint and its dashed outline where nothing of it is free.
- A standing area is drawn as a place is, by the level's pitch: whole, as strong as it is free, where the level is drawn whole; from the dots level in, as a plate, its corners rounded and dashed where nothing of it is free.

From the dots level in, a section's plate carries a caption, one line above the edge of the plate that faces up the map most nearly, which is its front where its seats face up the map: the section's name (`section.name`) at weight 650, 14 CSS pixels (12.5 in a window narrower than 768), from the edge's left end; 6 pixels after it the name and price `categoryText` gives the category the section is sold as (the map's overlay for it, else its default category), joined by `section.category`, or either alone, at 500 and 13; and what is free in it, all its categories together, in `section.free`, at 500 and 13, to the edge's right end. The foot of the line stands 12 pixels above the plate, 9 in a narrow window. The detail and the free count are in `textMuted` where it stands out 4.5 to 1 from what is under them, and the name, as every label, in `text` or `background`, whichever stands out (else black or white). A caption is drawn whole or not at all: not where its parts, 6 pixels apart, do not fit between the edge's ends, where a part would leave the canvas or go under the bar over its top, where it would come within 2.5 pixels of how far a seat's dot or mark reaches in any state (a seat of another section beside a turned one, say), or where it would meet a shape or a label placed before it. Labels are placed in this order: the names of places drawn whole, the captions, the stage's label, the names of standing areas, the letters of rows, the labels of walls and decor. A standing area's caption, from the dots level in, is one line inside the area: its name, then its category's words and what is free in it, in the same sizes, 6 pixels apart, the line's middle at the area's centroid or, where it does not fit there, beside the shapes over the area, where its name would stand. It is drawn whole or not at all by the same rules, inside the area rather than above a plate and clipped to it; where it is not drawn, by those rules or because it meets a label placed before it (a section's caption, say), the area's name stands as it would with no caption, as at the sections level and in the editor. A category with no text of the host's gives no detail; a place availability says nothing of gives no free count. `section.summary` joins a category's words and what is free for a host's own line of a section.

At the seats level, a row is lettered beyond each of its end seats, the middle of the letter 0.92 of the pitch past the seat's middle, at weight 600, a quarter of the pitch from 11 to 13 CSS pixels, in `textMuted` where it stands out (else as a caption's name). A section's rows are lettered at both ends or at neither, by every row of it and its widest letter: not where a letter would reach its end seat's mark (the ring of a held or focused seat among it), lie outside the plate or on a shape, or meet a label placed before; and rows closer together than a letter is tall are not lettered. From a pitch of 44 CSS pixels, the mark of a free, hovered, focused or releasing seat that is not a wheelchair space carries the seat's label, as `drawMark` draws it: weight 600, 0.9 of the mark's radius from 10 to 13 pixels, in `background` or `text`, whichever stands out on the seat's colour. A label that does not fit inside its mark (the box the canvas measures for it inside the circle or the diamond) is not drawn on it. While the map is moved, a place whose marks carried their labels keeps them down to a pitch of 39.6, so that a pinch that rests near 44 does not flip them. The editor draws the letters and the labels too, and no caption.

A stage is filled in `stageFill`, with no outline, its corners rounded by the least of 16 CSS pixels and 0.32 of the level's pitch on the screen. The edge whose outer side faces the middle of the level's seats most nearly bulges toward them: it is one quadratic curve whose control point is the edge's middle, moved toward the seats by 12% of the stage's width along that edge. A stage with seats all round it has no such edge, and no curve. It is named by the chart's label, or else by the text `map.stage`, at weight 600, 15 CSS pixels, or 13 in a window narrower than 768 (a phone's, however wide the map is drawn), in `stageText`, in the middle of the part of the stage that is on the canvas, where the label fits there whole and clear of every other shape; otherwise it is not drawn. A wall is filled in `stageFill`; decor is a 1 px line in `seatTaken`; the label a chart gives either is drawn inside it where it fits. Under `noCategoryColors` the stage and each wall have a 1 px line in `sectionStroke` round them as well: under forced colours `stageFill` is the colour of the canvas, so the line is what shows them.

## The venue's heights

`open-seatmap/venue3d` is a view of the venue in three dimensions; three is a peer dependency of that entry alone, and no other entry imports it. It reads how high each floor, stage and wall stands from the chart's `ext` keys that `spec/v1/SPEC.md` registers ("Registered keys"), written in the chart's own units like every coordinate. Where a key is absent or is not a number, the default stands; a number outside its range is taken as the nearest end of the range.

| Height | Key, and where it is written | Default | Range |
|---|---|---|---|
| The floor of a level, under its front row | `elevation`, on the level | 0 m for the first level, and 3.2 m more for each level after it | 0 to 30 m |
| The floor of one section, under its front row | `elevation`, on the section | its level's | 0 to 30 m |
| How much the floor rises from one row to the next | `rake`, on the section, else on its level | 0.12 m on the first level when it has a stage, 0 when it has none; 0.35 m on every level after the first | 0 to 0.6 m |
| How high a stage's deck is | `height`, on the shape of kind `stage` | 0.9 m | 0 to 2.5 m |
| How far a stage's deck reaches past its drawn shape, away from the seats | `depth`, on the shape of kind `stage` | 1.5 m | 0 to 20 m |
| How high a wall is | `height`, on the shape of kind `wall` | 2.4 m | 0 to 20 m |

A shape has no id, so its keys are written on the shape itself. The floor of a level rises row by row from its front row, and goes on rising across its sections, so that a block farther from the stage stands higher than the rows in front of it; a section with an `elevation` of its own rises from its own front row. Nothing guesses a balcony from a gap between rows: a raised floor is one `elevation` on its level or section. Every key is optional, and a reader of the format that draws no heights ignores them all.

## For open-seatmap/venue3d: may change in any minor

The picker's entry hands `open-seatmap/venue3d` what it draws the seats with, so that the 3D view says of every seat what the map says. A host may use these too, but each of them may change in any minor version.

- `seatStates(state, held)` answers a function from a seat's id to its state as the map and the 3D view draw it, a `SeatDrawState`, from the store's `state` and the seats of the hold, `held`: `'pending'` for a seat on its way in, `'releasing'` for one on its way out, `'yours'` for a seat of `held`; any other seat `'taken'` or `'free'` by its place's own entry in `taken`, and `'unknown'` where its place has no entry there, as for a place the store has closed, or where the seat is in no section the store has read. No view draws a seat that is `'unknown'` as free: the map draws its place whole, and the 3D view draws a flat plate where its chair would stand. The function carries the sets it tells them from, `pending`, `releasing`, `yours` and `taken`, which the map hands its draw as they are.
- `VenueColours` are the colours the 3D view draws with, as the page resolved them: colours a canvas reads, never a `var()`. `chairs` is the colour of the chairs of each of the seller's categories, by its id, and `chairDefault` that of a category with none; `yours` is the colour of the buyer's seats; `marks` is the `MarkColours` of the marks the view shows over the seats, which are the map's marks.
- `drawMark` and `markSvg` draw those marks ("The marks of a seat", above).
- `createGestures(element, handlers, options)` takes the map's gestures from the pointer events of `element`, which is to have `touch-action: none`, and answers a function that removes its listeners. `GestureHandlers` are what it calls: `onPan(dx, dy, info)` for a drag, in CSS pixels, with the button of the press that began it, whether the shift key is held and how many pointers are down (two while a pinch moves); `onZoom(factor, x, y)` for a pinch or a wheel, about a point of the element; `onTap(x, y, pointerType)` for a press that moves less than 8 px and lasts less than 300 ms. `GestureOptions` has `buttons`: `'main'`, the default, takes the main button of a mouse alone; `'any'` takes every button, a press of another one dragging and never tapping, and keeps the browser's menu from opening on the element.
- `DOTS_FROM_PX`, 4: the least distance between seats on the screen, in CSS pixels, at which the map draws a place's seats rather than the place whole, and opens it to read its taken seats. The 3D view opens a place from the same distance.
- `Caption` is a place's caption in the host's words: `title`, its name; `detail`, its category's name and price; `free`, what is free in it.
- `Venue3dModule` is what `open-seatmap/venue3d` exports: `mountVenueView(element, store, options)`, which mounts the 3D view of the venue in `element` and answers a `VenueView`. `store` is what it needs of a picker's store, `Pick<PickerStore, 'openSection' | 'closeSection'>`, and a picker hands it no more than that, in a frozen object. It returns at once, and builds the venue in slices of at most 8 ms of work from the first state `update` hands over. It opens and closes, through `store`, the sections and tables it shows, at their floors or at their chairs' tops, where their seats are drawn `DOTS_FROM_PX` apart or more, and in the view from a seat those within 5 m of the eye and not behind the way it first looks, on a whole chart and a split one alike; it opens and closes those of a level as soon as `update` shows or hides it, and closes them all while it is inactive and when it is disposed, in the middle of a flight too; it calls nothing else of the store, and takes the state from `view.update`. It draws each chair at one of three levels of detail by its distance from the camera, sorted once the camera is still: on the full tier full detail to 14 m and less to 40 m, on the lite tier to 8 m and 25 m. Each chair has a contact shadow on the floor, on both tiers; the lite tier, which has no environment, has its floor's carpet glow a little in its place, so that the floor reads dark grey there as on the full tier and the shadows show on it, and its stage's dressing too, the deck a little and the back curtain, the deck's fascia, the proscenium and the masking as much as the carpet, so that the view from a seat, which looks at the stage, is about as bright there as on the full tier. In the view from a seat on the full tier it draws only the chairs whose reach meets the picture widened by 10° on each side, none behind the eye, and of those the 1,200 nearest the eye in full detail and the rest in less, or in the least where the distance gives them the least; it sorts them again when the eye, the zoom or the picture's size changes, and while the buyer turns, once the picture leaves those 10°, and before a zoom step flies, once, for the pictures at both of its ends, so that no frame of the step leaves out a chair in its picture, however the buyer turned. In the view from a seat on the lite tier it draws each chair within 10 m of the eye by its distance, wherever it stands, and a farther one, by its distance, only where its reach meets the picture widened by those 10°, those of the least detail with no contact shadow, sorted again on the same changes and turns. Every choice of the chairs' levels, over the whole venue, in the view from a seat at any look within its limits and stepped back, and at the start of every flight, holds what it draws, the chairs and all the rest, in the picture or not, to 1.5 M triangles on the full tier and 0.6 M on the lite tier: while the chairs come to more, one at a time goes down a level of detail, those outside the picture before those in it and the farthest first, twice over, then the farthest outside the picture are left out, which brings the lite tier's 10 m in, and only then the farthest in it, so that the chairs in the picture keep the most detail the cap allows. On a flight from one seat to another it leaves no chair out until it lands: each goes by its distance from the eye it left, and on the full tier at most the 1,200 nearest in full detail. Before it hands a venue it has built to its frames, the first and each built again once more of a split chart is read, it readies every program it draws with: it compiles them, the chairs of every bucket among them though none is drawn yet, and on the full tier the depth programs its shadow maps are drawn with, then uses each once, in short turns, so that no frame waits for a program to be compiled or linked. On the full tier it makes the room's environment in steps too: each program it is drawn with compiled in a step of its own, then each used, and the environment drawn last. A build asks the GPU nothing until the GPU has done what it was handed before the build began, on a first build the context's own making and the drawing buffer's size: it waits on a fence, which it asks once on each later turn and which never waits, and goes on after a second where the fence never signals.
- `VenueViewOptions`: `tier` (`'full'` or `'lite'`); `colours`, a `VenueColours`; `words`, a `VenueWords`; `reducedMotion()`, read each time (a flight is then a cut); `onSeatTap(seatId, pointerType, pitchPx)`, for a tap on a seat while picking is on and the whole venue is shown, with how far the seat is drawn from the nearest seat beside it; `onSeatHover(seatId)`, the seat under a mouse or `null`, at most once a frame, and again under a still mouse once the camera settles, after a resize, a placement, a flight or a build, the mouse's point read against where the canvas is in the page then, so that it names the seat a click there takes (none while a button of the mouse is held, nor once it has left the canvas, nor where a canvas that shrank under it left its point outside); `onAreaTap(areaId)`, a tap on a standing area; `onGroundTap(pointerType)`, a tap or a click on no seat and no standing area, while picking is on and the whole venue is shown, by what pointer (the picker takes the focus away for a finger or a pen); `onCamera({ mode, moved })`, the camera's mode and whether the buyer has moved it from its fitted pose of the whole venue; `onFailure(code)`, once, when the view can no longer be shown; and `onReady()`, once, after the first frame is drawn.
- `VenueView`: `element`, the canvas and its layer of labels (hidden from a screen reader), focusable, which the host names and puts where it shows the view; `update(state, held)`, which draws a frame only where the state changes what it draws or, over the whole venue, what a label says, and none for the hold's time left alone; `setPlacement({ preset, picking, insets })`, a `CameraPreset` (`'desktop'`, `'panel'` or `'phone'`, each with its own pose of the whole venue), whether a tap picks a seat, and the host's `VenueInsets` (`top`, `right`, `bottom`, `left`, in CSS pixels), which the whole venue is fitted inside, and above whose bottom the view from a seat first shows the stage's front edge: where its look at the stage would draw the middle of that edge, at the deck, lower than 10% of the way up the rectangle the insets leave, or not at all, as from the front rows, it first tilts down as far as draws it there, and until the buyer turns it (a drag or a key) that tilt is found again for each size and placement; `show('overview' | 'seat', seatId?)`, a flight to the whole venue or to the view from a seat, which lands at the seat's own eye and its first field of view; `zoom(1 | -1)`, a step in or out (1.35 times), as the buttons, the keys `+` and `-`, a wheel and a pinch zoom: over the whole venue a dolly, and in the view from a seat a narrower or wider field of view, from max(15°, a third of its first) to min(1.5 times its first, 90°), past which a step out moves the eye back from the seat, 1.5 m a step, along the reverse of the seat's facing, 0.3 m higher for each metre or, where that is higher, 0.35 m over the top of each chair, tread, raised floor, table, wall, standing area's floor or decoration within 0.6 m of it along the ground whose underside is lower than the eye, so that it follows the rows behind as they rise and is never lower than it was nearer the seat (a step's flight keeps to that way), that reach and clearance fading in over the first 0.5 m from none at the seat's own eye, which may stand within the reach of the chair behind, and the eye climbing there along the steepest straight line from the seat's eye that keeps them, and from 0.5 m on at most 1 m a metre, so that it starts a climb over a row that rises steeply earlier, never later and never lower, where it hopped up within a few centimetres, at most 6 m, never nearer than 0.5 m to the room's walls or its ceiling, and only as far as keeps it, on that way, 0.5 m under a floor over it, such as a balcony's soffit or the floor of a standing area or a decoration on a level above, which no row may hold up, that way found again on the venue built again once a section of a split chart is read, which may stand behind the seat at a height of its own only once it is read, the eye flying to it from the frame drawn last where that moves the eye or a step flies along the old way, its step back held to the new way's reach, still looking at the point the seat's view looks at (the stage point its first look aims at, as far ahead of the seat's eye along the way the buyer turned it), where a drag or an arrow key turns the camera about its own eye by as much as at the seat, within the same limits, and a step in to the seat lands looking the way the buyer turned it, and drawing the seat's own chair, which the view leaves out while its eye is at the seat, in the seat's state, as the whole venue draws it (held, in `colours.yours` with its ring; releasing, free or taken, as such), from the first frame of the step out until a step in lands back at the seat, and a step in brings the eye back to the seat before it narrows the view, as many turns of a wheel or a pinch in as out landing at the seat's own eye exactly (a step back of less than a micrometre is none); a new size or placement keeps the step back, at the new picture's widest field of view; `refit()`; `zoomToPitch(seatId, pitchPx)`, which does nothing while the camera flies to the view from a seat; `show`, `zoom`, `refit` and `zoomToPitch` called while the camera flies, as a key's move ("Keys" below), start from the pose the flight drew last, never from where it was going: each goes where it would go from the flight's end, so that steps made quickly add up, and flies there from that pose, along the seat's way back where both are of one seat's view, for as long as its own flight takes, or a turn for as long as the stopped flight had left, the house lights going on from their share then to the new flight's share, or the stopped one's where the new one sets none; `project(seatId)`, where a seat is drawn in the element, `null` off the screen; `inspect()`, what it shows and draws: its mode, its field of view, its turn and tilt (the orbit's azimuth and polar angle over the whole venue), the frames it has drawn, the draw calls and triangles of its last frame's picture, what that frame drew into the full tier's shadow maps left out, and its tier; `setActive(active)`; `resize()`, after the element's size changed; `dispose()`, which frees everything, then the renderer and its context.
- `VenueWords` are every word the 3D view shows: `caption(placeId)`, a `Caption` or `null`; `stage(label)`, from the chart's label of the stage, `undefined` where it has none; `yours`, over each of the buyer's seats; `row(rowId)`, a row's letter; and `tooltip(seatId)`, for the seat under a mouse. While the state's `highlight` names a band, the caption of a place sold in another band is shown at 40% opacity, set on its element, and a chair sold in another band, free or on its way out of the hold, is drawn 70% of the way to a dark grey, by the map's rule: a place is sold in the band the map's `overlay` names for it, else in its `defaultCategory`; a seat in the band the overlay names for the seat or its place, else in the chart's own category of the seat. Every other label stays whole.
- `probeVenueTier(document, options)` answers a `VenueTier`, the tier the 3D view is drawn at on the device: `'off'` with no WebGL2, where a context asked for with `failIfMajorPerformanceCaveat` is refused (a renderer in software), or with `navigator.deviceMemory` of 2 or less; `'lite'` with a coarse pointer (`(pointer: coarse)`), a `deviceMemory` of 4, or a `MAX_TEXTURE_SIZE` under 8192; `'full'` otherwise. `options.tier`, `'full'` or `'lite'`, is answered wherever the device has WebGL2, the caveat whatever. It gives back the context it asked for (`WEBGL_lose_context`) before it answers. `createPicker` asks it with the `tier` of `venue3d`.
- `VenueStatus`: `'none'`, `'loading'`, `'ready'` or `'failed'`, what `onVenueStatus` is called with ("The 3D view").
- `VenueFailureCode`: `'LOAD_FAILED'` (a host's own, for a module it could not load), `'WEBGL_CONTEXT_LOST'`, `'TOO_SLOW'` (the device kept up with neither tier) and `'BUILD_FAILED'`. A context given back brings nothing back.
- Keys, while the view's element has the focus: the arrows turn by 5° (4° up and down), `+` and `-` zoom a step, Home flies to the whole venue, and the Escape key lands a flight, at once where it was going, or leaves the view from a seat; any other key's move while the camera flies starts from the pose the flight drew last (`VenueView` above); the key is then taken (`preventDefault()`), and over the whole venue it is left to the page. A key a handler before the view's took already (its default prevented), such as a host's that closed a sheet of its own with the Escape key, is left to the page too: the view does nothing with it, so that one key is one step. A key pressed with Ctrl, Cmd or Alt is always left to the page, so that the browser's zoom of the page and its steps back and forward work over the view. A wheel zooms the 3D view by `exp(deltaY × 0.0015)` a turn, at most twice either way; a wheel with Ctrl, a trackpad's pinch, keeps the gestures' own rate.

## In a box that scrolls

The picker is as tall as what it shows, and the page scrolls it, unless its container has a height: then the picker scrolls inside it (`SeatPicker` fills its container so). Its foot (the messages, the question about a wheelchair space, the other hold in payment and the line of the hold) stays in sight at the bottom of whatever scrolls, and takes at most 40% of the height of the window, so that larger text or a zoom leaves most of it to the places. A host whose box is much shorter than the window gives the foot a height of its own, with a rule of its page that is more specific than the picker's:

```css
#seats .sp-list .sp-foot {
  max-height: 8rem;
}
```

What does not fit in the foot scrolls inside it, and a keyboard reaches it: while it holds more than it shows and has no control, it is a stop of Tab itself.

## What the picker never does

- **It never pays, and never goes to payment.** It holds seats; a host takes the hold that `settle()` gives to its own payment step, which checks the hold itself ("Going on to payment").
- **It never navigates and never opens a window.** No link, no `location`, no `window.open`.
- **It never releases a hold on its own because it is unmounted, destroyed or hidden.** `destroy()` and an unmounted `SeatPicker` stop it and leave the hold to its expiry, so that a buyer who reloads the page, or goes on to pay, keeps the seats. A host that wants them given up calls `releaseHold()`. Await `releaseHold()` or `tryReleaseHold()` before `destroy()`: `destroy()` stops the store, and a release still in flight is given up.
- **It makes no network call of its own.** Every read and write goes through the adapter. It loads no font, image or script from anywhere, injects no style, runs no `eval`, makes no worker, and carries no analytics.
- **It sends no request that it knows a service will refuse:** none over the seat limit, none that would leave a companion seat without its wheelchair space, and none while the map is not on sale.

## Display only, no server

A chart can be shown with no seating service at all: on a venue's page, as a seating plan in a brochure site, as a preview in a tool of your own. It is not a sale: nothing is held, and no call leaves the page. The mock seating service of `open-seatmap/mock` stands in for a server, on a chart the host already has:

```ts
import { createMockService } from 'open-seatmap/mock';
import { createPicker } from 'open-seatmap/picker';

const chart = await (await fetch('/venue.chart.json')).json(); // a chart the host already has, by its own means

const service = createMockService({ chart, now: Date.now });
service.takeAsOther(['S1-A-3', 'S1-A-4']); // optional: seats shown as taken
createPicker(document.getElementById('plan')!, { adapter: service.adapter('viewer'), mode: 'view' });
```

In the view mode a press on a seat changes nothing, and the picker makes no hold call of any kind: only the map, the chart and what is taken are read, from the mock, in the page. The site's page `/view/` is this example. The same works with the chart editor (`docs/editor.md`), which draws a chart and needs no server either.

## Known limits

- **A swap of wheelchair spaces at the seat limit.** Where the buyer's hold is at the most it may have and every seat of it is swapped for others that do not fit beside them, the hold is released first and the new seats make a new hold ("Between a release and a new hold"). A wheelchair space swapped for another of the same row so goes with its companion seats, which the buyer then chooses again. No two changes do it otherwise: a change either adds or removes, an addition first would pass the limit, and a removal first would leave the companion seat without a wheelchair space, which the service refuses. Holding the companion seats again in the new hold would let them go for a round trip, in which another buyer may take one and the whole new hold be refused.
- **A companion seat refused for want of a wheelchair space is not offered with one.** Where a tap on a companion seat is refused (`companion.needsWheelchair`), or the service refuses one with `COMPANION_NEEDS_WHEELCHAIR`, the picker says the rule and holds nothing: it does not offer, as one button, to hold the wheelchair space of that row or table together with the seat. The buyer chooses the space and then the seat. A host that wants to point at the spaces has `wheelchairSpacesFor` ("Accessible seats").
- **A seat of a section that is not loaded.** A hold resumed on a split chart may hold seats of a section the picker has not read. Their lines in the cart show; a press of Remove on one of them opens its section first, says that it waits for it, and is made once the section can be read ("Categories and flags"). A tap on the map reaches such a seat once its section is open.

## Going on to payment

**A host goes to payment with what `settle()` resolves, and with nothing else.** Not with `getState().hold`, not with what `onHoldChange` last gave, and not after `stop()` alone.

`settle()` resolves once nothing is in flight, nothing waits to be sent and no read of the hold is owed, with the hold as the service has it: the answer of the last hold call, where one came since `settle()` was called, and else the answer of one read of the hold that it makes for this. So a tap that was on its way is in the hold it resolves with, and a hold that ended or changed in another window is not handed over as it was. It resolves `null` when the buyer has no hold.

**Where that read gets no answer.** `settle()` is a courtesy to the buyer and not what keeps a payment safe: a seller's payment step checks the hold with the service itself. So a read that is down is not let stop every payment. `settle()` resolves with the hold as the service last answered it when all three of these are so:

- the read that confirms for it got no answer: the adapter's `NETWORK`, which is also what a read is that passes its deadline; `SEATING_BUSY`; or an answer that cannot be read. That read is sent once, and not again when no answer comes: nothing rests on it, and a read that hangs keeps the buyer for `readDeadlineMs`, not for three times that;
- no read of the hold is owed that something rests on: for a change whose answer was lost or is not in, for a hold to resume that was never read. A routine check that failed is no such read: the check on coming back to the page, or the slow read, which is the read of the hold the store makes by itself every `holdPollSeconds` while one is shown ("A hold that ended or changed somewhere else"). Such a check is taken for the confirmation, and tried once more;
- the service's last answer about the hold, to a change or to a read, was young when the read was taken for the confirmation: no older than `holdPollSeconds`, and no older than 60 seconds (`HAND_OVER_MAX_AGE_SECONDS`) whatever `holdPollSeconds` is. Exactly that old is young enough; a millisecond more is not.

Nothing is said to the buyer then, and `onError` is not called. A later call of `settle()` never changes what an earlier one is answered: a call made while a confirming read is under way is answered with that read, as the first is. A read that is refused with anything else says something, and is taken at its word: `HOLD_ENDED`, `HOLD_NOT_FOUND` and `HOLD_NOT_YOURS` mean there is no hold, and `settle()` resolves `null`; every other code is a rejection, as below.

**A host looks at the `state` of the hold it is handed.**

| `settle()` gives | What the host does |
|---|---|
| a hold whose `state` is `active` | goes to payment with it |
| a hold whose `state` is `locked` | a payment for it is under way already, in another window or begun before the page was loaded again: it shows that, and begins no other |
| `null` | there is nothing to pay for: the buyer chooses again |
| a rejection | nobody can tell: the picker stays open, and `message` says why |

**When the hold cannot be confirmed, `settle()` is rejected**, with a `SettleError` whose `code` is the code of the answer that stood in the way (`NETWORK` where no answer came; `STOPPED` where `stop()` was called while it waited). It is rejected, and not resolved with `null`, because `null` says "the buyer holds nothing", which a host acts on, and "nobody can tell" is not that: the service may hold seats for the buyer that the picker does not show. A host that awaits it cannot go on to payment by mistake. `message` says why, and `settle()` can be called again. It works after `stop()` too, and before `start()`: a hold that was to be resumed is then read for it.

The error carries what the store knows, so that a host can choose for itself:

| Field of the `SettleError` | What it is |
|---|---|
| `code` | the code of the answer that stood in the way |
| `hold` | the hold as the service last answered it, or `null` where the store has none |
| `ageMs` | how long ago the service gave that answer, in milliseconds, by this device's count; `null` where there is no hold |
| `readOwed` | whether, when the error was made, a read of the hold was owed that something rests on: a change whose answer was lost, also one that was lost or given up while `settle()` waited, or a hold to resume that was never read. `false`: only a check stood in the way, the read `settle()` made for itself or a routine one, and `hold` is the service's last word |

A host may go on to its payment step with `error.hold` all the same, because that step checks the hold with the service and refuses one that has ended or changed. The store still refuses by default: it cannot know that a host's step checks. Where `readOwed` is true the service may hold a seat for the buyer that `hold` does not show, and a host that goes on with `hold` then takes payment for less than the buyer holds; where it is false, `hold` is what the service last said, and only its age and the code are in the way.

One case of "nobody can tell" is answered `null`: after a new hold whose sends got no answer, where the adapter has no `readCurrentHold`. The service may then hold a seat for the buyer under an id the picker never got. There is nothing a host could pay for, and nothing the picker could read; "A new hold that got no answer" says what the buyer sees.

`busy` is true while the store is not done with the hold: a call is in flight or waits, or a read of the hold is owed, which is also so while that read cannot be had. A picker disables its way to payment while `busy` is true: a host of `createPicker` reads it with the picker's `getState()`, and follows it with its `subscribe()`. It disables it too while `awaitingHost` is not `null`: the host's own question holds a request of the buyer's back, nothing is on its way, so `busy` is false, and `settle()` would withdraw the question. In React, `useSeatPickerState(handle)` follows it. It is a sign for the screen; the hand-off itself is `settle()`.

`stop()` releases nothing, and gives up the call that is in flight through its signal. Whether the service carried that call out, nobody reads: the store then owes a read of the hold, `busy` stays true, and the next `settle()` or `start()` makes that read. A call the store was asked for after `stop()`, a release or the read of `settle()`, is not given up by a `start()` that comes before its answer: that answer is not taken, and the new run sends the call again.

A page that goes on counting the hold down after the picker is stopped takes `getState().remainingSeconds` when `settle()` has resolved, before it calls `stop()`, and counts down from that with `startHoldCountdown()` ("The countdown"). `remainingSeconds` is rounded up: the store's count has more than `remainingSeconds - 1` seconds left, and at most `remainingSeconds`. So the page hands over `{ expiresAt: remainingSeconds - 1, now: 0 }`: that count never goes up, is never above the store's, and is at most a second below it. It is as true as the store's own, which runs by the service's clock ("The countdown"): where the service answers in whole seconds, either may read up to a second more than the hold has, and a host that acts at 0 acts at most a second late:

```ts
const hold = await picker.settle();
const { remainingSeconds } = picker.getState();
const count = remainingSeconds === null ? null : startHoldCountdown()({ expiresAt: remainingSeconds - 1, now: 0 });
picker.destroy();
```

It does not work the time out from the hold's own `expiresAt` and `now`: the hold `settle()` gives may be an answer that was up to a minute old when `settle()` asked, and older still by the time a read that hung was given up; its `now` is the service's clock at that answer. `remainingSeconds` does not go on after `stop()`.

A page that reads a hold itself after the picker is stopped, such as a payment step after a payment extended the hold, counts that answer with `startHoldCountdown()` too, called just before the read: there the answer's own `expiresAt` and `now` are the ones to hand over.

## Loading

`start()` reads the map, and then the chart and availability together. `status` is `loading` until all three are read, and then `ready`, in one step: no subscriber sees `ready` without the chart, the map and the counts.

- A chart that comes whole is validated and split with `splitChart`, and all its sections are loaded. A chart that comes as an index has no section loaded until `openSection` asks for it. The state is the same in both cases: `index`, and `sections` with what is loaded.
- **A section of a split chart that cannot be read for now.** Where its document cannot be had for a reason that may pass (`NETWORK`, `SEATING_BUSY`, `INTERNAL_ERROR`, `HOLD_RATE_LIMITED`, and a read that is not answered by its deadline, which is `NETWORK`), the section stays open.
  - *How often it is read.* `openSection` reads it with the three sends of any call, 400 ms and then 1,200 ms apart. Where the refusal names a `retryAfterSec`, the store sends nothing more before that time. After that, the poll reads it again with one send at a time, and less often each time, as the documents are asked again ("Loading"): 2 s after the last try, then 4 s, 8 s, 16 s, and every 30 s from then on. It is never read sooner than a `retryAfterSec` the last refusal named. `openSection` asked again for such a section reads it at once, with three sends. Once the section is had, it is read no more. Closing it, or `stop()`, ends the reads.
  - *What is said.* Once the sends of the open have failed (three, or the one a `retryAfterSec` lets go), the code's text is said as for a document that cannot be read: it ranks below the answer to what the buyer last did, which stays until they act again. It goes when the section is had, when it is closed, and at `stop()`. `onError` is not called for these codes.
- A section the service has no document of (`NOT_FOUND`), and one answered with a code that does not pass (`BAD_REQUEST`, `SESSION_INVALID`, a code the table does not have, an answer that cannot be read), is closed after its read. The code's text is the answer to opening it. One of no document is not asked for again until `chartHash` changes; another is read again where `openSection` asks for it again. `ORIGIN_REFUSED` makes the map unavailable, and `onError` is called, as for any document.
- A chart that is not a chart, an index that has not the shape of one, and an index from an adapter that has no `readChartSection` give `status: 'unavailable'`. Nothing is thrown, and no document is read any more.
- **A map, a chart or availability answered `NOT_FOUND`** gives `status: 'unavailable'` too, with `code.NOT_FOUND`, at the start and at a poll: the event has no map yet, or not any more. But not for good: the store loads the three again, from the map, once five seconds have passed, or the polling interval of the map last read where that is longer (a map read at the start counts, though the chart or availability was not had), and again after each `NOT_FOUND`, never sooner. Meanwhile the state has `retrying`, `{ at }`: when the store reads again, by this device's clock in milliseconds; a host tells "not available yet" from the end of a run by it, and the list offers no way to try again while it is there. When all three are had, `status` is `ready`, `retrying` is gone and the map is polled as at any start; a hold the buyer has stays theirs throughout. An answer of a poll that was asked for before the `NOT_FOUND`, or before the load that had the three, is not taken when it comes later: it is older than what the store has. Nothing is read while the picker is not shown, and `stop()` ends the waiting with every other timer of the store, and takes `retrying` away. `onError` is not called.
- **`ORIGIN_REFUSED` beside `NOT_FOUND`**, in one load, one poll, or a hold call while the store waits: `ORIGIN_REFUSED` wins, whichever came first. The run ends: nothing is read again by itself, `retrying` goes, the message is `code.ORIGIN_REFUSED`, and `onError` is called once, at the start as at a poll.
- While a document cannot be had for a reason that may pass (`NETWORK`, `SEATING_BUSY`, `INTERNAL_ERROR`), the store stays `loading` and asks again: after 400 ms, after another 1,200 ms, and from then on after 2 s, 4 s, 8 s, 16 s and every 30 s. After the third try it shows the code's message. A chart that could not be had is asked for by a map that is read again.
- **`unavailable` is the end of a run**, except after `NOT_FOUND`. Nothing more is read until `stop()` and `start()`. A picker that shows the map as unavailable, with no `retrying`, offers the buyer a way to try again, and that is what it calls. A hold the buyer has stays theirs, its countdown goes on, and it can be released.
- Once the chart is loaded, the buyer's hold is read: the one `resumeHoldId` names; or, with none, the buyer's live hold, where the adapter has `readCurrentHold` ("A hold that is read").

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
| the taken seats of a section or table | only while it is open, only when availability says it changed or once after the buyer gave up a seat of it, and never sooner than `pollSeconds` after it was last read |
| the chart | when the map names another `chartHash` |
| the map, the chart and availability, after `NOT_FOUND` on one of them | every five seconds, or every `pollSeconds` where that is longer, until all three are had |
| the hold, while one is shown | every `holdPollSeconds` (30 unless the host says otherwise, and never less than 5), counted in polls from the service's last answer about the hold, so never more often than `pollSeconds` |

- `pollSeconds` is the map's, when it is a number from 1 to 30. Any other value, a missing one, a text, 0, 31, is 2. The three numbers are `POLL_SECONDS`.
- A section changed when the `v` availability gives it differs from the `v` availability gave it when its taken seats were last asked for. Where there is no `v`, it changed when its free counts did. `v` is compared for equality and for nothing else. The store compares availability's `v` with availability's own earlier one. It does not compare it with the `v` of the document of taken seats, though `docs/adapter.md` says the two are one value.
- Nothing is read while `setVisible(false)`, but a hold whose count reaches zero ("The countdown"). Becoming visible reads availability, the map and the hold at once, and the interval begins again from then.
- Every read has a number. An answer that arrives after a newer one was applied is dropped, and so is an answer for a section the buyer has closed.
- A read has a deadline, 10 s unless `readDeadlineMs` says otherwise. A read that is not answered by then is a read that got no answer: it is counted, the buyer is told after three in a row, and it is asked for again at the next poll. While a read is within its deadline, no second read of the same document is sent. An answer that comes after the deadline is still taken, when no newer one was.
- A standing area has no document of taken seats and is never asked for one.

## The hold

`toggleSeat(seatId)` is a tap: a seat the buyer wants becomes not wanted, and the other way round. `pending` holds the seats on their way.

- **One write at a time.** The first tap is a new hold of that seat. Taps made while a write is in flight are folded into the next writes: one change for the removals, then one for the additions. A seat tapped twice before it is sent is never sent. A seat tapped again while it is being added is removed afterwards.
- **A hold is never left empty.** Removing the last of what it has is a release. Before that release the hold is read: where another window of the buyer added to it, the seats this window knew of are removed at the version read, and nothing is released.
- **These in place of those.** Swapping every seat of the hold for others, with the taps made before anything of them is sent, goes one of two ways.
  - *Where the new seats fit beside the old ones* (the hold may have that many): the new seats are added first and the old ones removed afterwards, so that the hold is never empty and stays the hold it was. The removal belongs to the addition: when the addition is refused (a seat is taken, the service's limit is lower than the store knew), the removal is not sent, and the buyer keeps what they had.
  - *Where they do not fit*, at the seat limit: the hold is read and released first, and the new seats are then sent as a new hold, with a new id and a new countdown. No tap is refused, and nothing is sent that the service would refuse for the limit. This is what the store sends when the buyer gives the seats up, waits, and then chooses. Where the new hold is refused (a seat was taken meanwhile), the buyer holds nothing and reads that refusal's message: the seats they tapped away are given up.
- **What is not sent, and what the buyer is told.** A tap on a seat that is shown as taken (`code.SEAT_NOT_AVAILABLE`); beyond `maxSeats` (`limit.max`); with `oneCategoryPerHold`, on a seat of another category than what is held (`limit.category`); on a hold that is in payment (`code.HOLD_LOCKED`); on a map whose seats cannot be chosen (the text of its state, or `code.NOT_ON_SALE`); on a companion seat with no wheelchair space of its row or table wanted (`companion.needsWheelchair` or `companion.noWheelchairFree`, in "Accessible seats", which also says when a tap on a wheelchair space is held back for a question). A tap on a seat the loaded chart does not have does nothing and says nothing: no picker draws such a seat. `maxSeats` is the smallest of the option, the map's `rules.maxSeatsPerOrder`, and the `max` of a `HOLD_LIMIT_REACHED` the service answered in this run. It is of seats and places together: a place in a standing area counts as a seat, as it does for a service. And it is held against the most the hold would have at any moment of the order the requests are sent in, not only against what the buyer wants in the end:
  - a tap on a seat counts the seats wanted, a wheelchair space that waits to be given up behind the other of its row ("Accessible seats"), which is still held while the tapped seat is added, and for each standing area the larger of the places held and the places asked for, since seats are sent before places;
  - `requestPlaces` with more places than are held counts the seats wanted and the places of the other areas beside the number asked for; fewer places are never refused;
  - `requestBestAvailable` is sent last, after everything that waits to go has gone, and counts what there will be then.

  Each is refused with `limit.max` where the count would pass `maxSeats`, and nothing of it is sent. And no addition leaves the store that would take the hold, as the store has it then with its seats and its places, over `maxSeats`: where the hold grew in another window, or a removal that made room was refused, the addition is not sent and the message is `limit.max`, or that of the refusal that came first.
- **`requestBestAvailable(category, quantity)`** asks for that many more seats of one of the seller's categories. A second request while one is on its way is not taken: it would double the seats. A third argument asks for wheelchair spaces among them: "Accessible seats".
- **`requestPlaces(area, quantity)`** sets how many places of a standing area the buyer wants in all. The store sends the difference, and the same number twice asks for nothing. Places count toward `maxSeats` with the seats.
- **`releaseHold()`** drops what waits to be sent, lets a write that is in flight land, and releases the hold. It resolves when the service has answered or could not be reached, and is never rejected: `true` when the buyer holds nothing now (released, gone already, or there was none), `false` when the hold is still there, its seats are sold, or nobody can tell. It needs no read of the hold first: it is what it says. It releases a hold the store only knows by the id it was to resume. It works after `stop()` too.
- **A write has a deadline**, 15 s unless `writeDeadlineMs` says otherwise. At the deadline it is given up through `options.signal` and counts as an answer that did not come.

A seat the buyer holds is theirs whatever a document says: every document lists it as taken, and `hold` wins over `taken`.

### A hold that ended or changed somewhere else

The service may end or change a hold without this window asking: another window of the buyer makes a hold or adds a seat, whoever runs the sale releases it, a payment locks it. So the store reads the hold it shows:

- every `holdPollSeconds` while one is shown and the picker is visible;
- at once when the picker becomes visible again;
- before a removal of the last it knows of the hold becomes a release;
- when its countdown reaches zero;
- when `settle()` is called.

A hold that the read finds ended is dropped, the host is told `null`, and the message is `code.HOLD_ENDED` (`countdown.ended` for one that lapsed, `hold.booked` for one whose seats are sold).

**None of these reads stands between the buyer and a change of the hold that is shown.** A tap is sent as a change at once, with the version the store has, also while such a read is in flight or cannot be had. The service answers the change with the hold, which is its word as much as a read's; or refuses it with `HOLD_CHANGED`, and the store reads and repeats; or with `HOLD_ENDED`, and an addition goes on as "What each code does" says for it. A read that was in flight when the tap came is still owed afterwards, unless the change was answered with the hold. Its own answer, should it come, is dropped: it was sent before the change, so it is no newer than what the change was answered with. Giving the hold up does not wait for such a read either.

The read before a release is part of the release, and the release waits for it.

### A read of the hold that is owed

A read of the hold is owed after a call whose outcome nobody knows, after `HOLD_CHANGED`, and at the moments above. While it is owed:

- **no new hold is made**: one made meanwhile would take the place of a hold the buyer may have. So where the store shows no hold (an id to resume that could not be read yet, a new hold nobody answered), a tap waits for the read, and is not sent when the read fails. A change of a hold that is shown does not wait, and neither does a release;
- **`busy` is true**, also while the read cannot be had: until the service has answered about the hold, by a read or by a change. **`settle()` is rejected** while a read that something rests on cannot be had. An answer of a change ends that too, but it does not stand for the read that confirms the hold for `settle()` at each call: where nothing rests on a read, `settle()` asks again, and "Going on to payment" says what it does when that read fails;
- **a read that fails stays owed.** Only an answer that says the hold is gone or is not the buyer's (`HOLD_NOT_FOUND`, `HOLD_NOT_YOURS`, `HOLD_ENDED`, a state other than `active` and `locked`) ends it. No answer, a fault, a code the table does not have, an answer that cannot be read: none of them says so, and none is taken to. The buyer is told.

**How often it is asked for again.** A read that failed is tried again with one send, at a poll, and less often each time: after `pollSeconds`, then after twice that, and so on, up to `holdPollSeconds`, where it stays. Where the refusal carries `retryAfterSec` (`HOLD_RATE_LIMITED`, and `SEATING_BUSY` where a service gives one), it is not tried sooner than that. So, at a `pollSeconds` of 2, a service that is busy is asked 7 times in the two minutes after the first failure, and once every `holdPollSeconds` from then on. The buyer's own act (a tap, `settle()`, giving the hold up) tries at once, with one exception: a tap does not, while the wait a refusal asked for with `retryAfterSec` is not over. A change of a hold that is shown is sent all the same, without the read; a tap that would make a hold is answered with what was said of the read, and is not kept waiting. After `SESSION_INVALID` twice, and after `ORIGIN_REFUSED`, it is tried again only when the buyer or the host next acts. The reads the store makes as a matter of routine (the slow read, the read on becoming visible) are one send from the start; a read that something rests on has the three sends of any call the first time.

**The host is told once for as long as the reads fail**, through `onError`, when a read is left owed with a code that will not pass by itself: anything but `NETWORK`, `SEATING_BUSY`, `INTERNAL_ERROR` and `HOLD_RATE_LIMITED`. Each such code is told once, however many reads fail with it and whatever the buyer does meanwhile, and again only when a read of the hold by its id has been answered since and a later one fails. A host can then renew its session, or load the page again.

**A hold to resume has an end.** No hold that was made before the store got its id can be live later than `rules.holdSeconds` after that. When that time has passed and the read still could not be had, the id is forgotten, the host is told `null` through `onHoldChange`, `busy` is false, and the buyer can choose; what was said stays until they do. Until then the buyer sees the code's text on a map where a tap is answered with that text. **A picker offers "start again" there**, which is `releaseHold()`: it releases by the id the store was given, and resolves `true` when the service answered that the hold is released or gone.

Two reads are let go when they fail: a look for the buyer's live hold that is only worth a try (at the start, after `HOLD_ENDED` on a new hold, when the hold to resume is gone); and any read of the live hold that is answered with something nobody can use, after which the picker goes on as one without `readCurrentHold`.

### A new hold that got no answer

Three sends of a new hold that are not answered leave the picker with no hold and no id. `docs/adapter.md`, "Making a hold", says what can be recovered; this is what the store does.

- **With `readCurrentHold`**, it reads the buyer's live hold and takes it. `null` means none was made. While that read gets no answer it stays owed, until no hold made by those sends could still be live (`rules.holdSeconds` after the last of them).
- **Without it**, the store remembers the seats it asked for, for that long. The documents will come to list such a seat as taken, because the service holds it, for this buyer. A tap on it is sent all the same: a service that keeps one live hold for a buyer answers with a new hold that has the seat; any other answers `SEAT_NOT_AVAILABLE`, and the seat is then a taken seat like any other. What a buyer sees meanwhile: the message of `NETWORK`, no hold, and their seat drawn as taken until they tap it again.

### The idempotency key

Every write carries a key from `newIdempotencyKey()`, or from the function the host hands over. A key is 1 to 255 printable ASCII characters other than the space, `!` to `~`, so that no header changes it on its way. A key of the host's function that is not, or that is no text, is not sent: the store sends one of its own for that write, and reports a `TypeError` that says what a key must be, once for the store (by `reportError` in a page, else `console.error`). Where the host's function throws, the store sends one of its own too, and reports what it threw, once for the store, apart from the `TypeError`. The same request sent again carries the same key: after `NETWORK`, after `SEATING_BUSY`, after a session was renewed. A request that is another one has a key of its own: the change repeated at a newer version after `HOLD_CHANGED`, the new hold after `HOLD_ENDED`, whatever is sent after a wait.

The store does not count on a service acting on the key. A new hold that was sent twice may have been made twice: the second takes the place of the first, and the store shows the answer it got. A change that was sent twice may meet `HOLD_CHANGED` the second time: the store reads the hold, finds the change made, and sends nothing more.

## Accessible seats

A chart flags a seat `wheelchair`, a space for a wheelchair user, or `companion`, a seat for the person who comes with them. `accessibleSeats` in the state is the rule of the event for those seats, as the map last read says it (`docs/adapter.md`, "Accessible seats"): `released` for a map whose `rules.accessibleSeats` is exactly that, and `reserved` for every other map: one that says `reserved`, one that says nothing, one that says a word the store does not know. It is `reserved` before a map is read, and it follows a map that changes between reads.

While it is `released`, the store does nothing of what follows, except the host's own question below about a request for the best seats with `accessible`, which is asked under both rules: a flagged seat is tapped, sent and removed like any seat. While it is `reserved`:

**A wheelchair space is asked about before it is sent.** A tap that would add a seat flagged `wheelchair` sends nothing. `confirmation` in the state becomes `{ kind: 'wheelchair', seatId }`, and `pending` does not show the seat. A picker says what the space is for (`wheelchair.notice`) and offers two answers:

- `acceptConfirmation()`: the seat is sent as any tap is. The yes is held to what is so when it is said: the seat meets every check a tap meets but this question, so a space that is shown as taken by then is not asked for, and the buyer is told. Where the seat has become the buyer's meanwhile, in another window, nothing is sent.
- `declineConfirmation()`: nothing was sent, and nothing is.

`acceptConfirmation()` does nothing where `confirmation` is `null`. `declineConfirmation()` then only withdraws a question of the host's own (`awaitingHost`, below), where one is open. `message` is not used for the question: it is a field of its own, so that a picker can draw it with its two answers.

Once the buyer has said yes, a later wheelchair space is added without the question, until `stop()`: a store that is started again asks again. A no is no yes, and neither is a question that gave way. A tap that removes a wheelchair space asks nothing. The question is the last of a tap's checks, so it is asked only about a tap that would be sent: not about a space that is shown as taken, one beyond `maxSeats`, one of another category under `oneCategoryPerHold`, or on a map whose seats cannot be chosen.

No proof is asked for and nothing about the buyer is kept or sent: the store keeps one yes for the length of a run, and the request for the seat is the request for any seat.

**A second act while a question is open: the question gives way.** Whatever the buyer does next about the hold takes the question away, and nothing of its seat is sent:

- a tap on another seat is carried out as the tap it is; where that seat is a wheelchair space, the question is asked about it in place of the first;
- a tap on the seat the question is about takes that tap back, as a second tap on a seat does anywhere;
- `requestBestAvailable`, `requestPlaces` and `releaseHold` are carried out.

It is not ignored, because a picker that shows the question beside the map would then be left with seats that do nothing when tapped; and no second question waits behind the first, because a picker would have to draw a queue of them. What is no act of the buyer on the hold leaves the question open: opening a section, changing the level, a poll, a read of the hold, the page hidden and shown.

**A map that turns to `released` while a question is open.** The question is dropped, and nothing is sent. A write begins with something the buyer does, never with a map that was read: the buyer had not said yes, so the seat is not added for them. The next tap on the space is sent at once.

**A companion seat is taken with a wheelchair space of its row or table.** A tap that would add a seat flagged `companion` while the buyer wants no wheelchair space of the same row, or at the same table, sends nothing, and the message is `companion.needsWheelchair`, which tells the buyer to choose the wheelchair space first; where every wheelchair space of that row or table is shown as taken, it is `companion.noWheelchairFree`, which does not. What the buyer wants is the hold as it will be once everything that is pending is carried out: a space that is held, or one that was confirmed and is on its way, counts: the two then go in one request, or the space first and the companion seat after it. A space that is being given up does not count, and neither does one that was only asked about. A table counts as the row.

`wheelchairSpacesFor(seatId, state)`, of the picker's entry, answers the wheelchair spaces a companion seat accompanies, seats with both flags among them, from the `index` and the `sections` of the state, so that a host application can point at them when it shows that message. It answers an empty list for a seat that is no companion seat, and for a seat of a section that is not loaded.

A seat with both flags is a wheelchair space, here as for a service (`docs/adapter.md`, "Accessible seats"). It is asked about like any wheelchair space, is never refused as a companion seat, and is held alone; it counts as the wheelchair space of a companion seat of its row or table; and it is never one of the companion seats that go with a wheelchair space that is removed. A companion seat, in everything this section says, is a seat flagged `companion` and not `wheelchair`.

**Removing a wheelchair space takes its companion seats with it.** A tap that removes a wheelchair space removes with it the companion seats the buyer wants that would be left without one, in the same request (`remove: { seats: [...] }`), and the message is `companion.removedWith`, with `{count}` the number of companion seats that went. A service would refuse the space alone. Where another wheelchair space of the row is wanted, the companion seat stays with that one, and nothing is said. Where that other space is still on its way, it is added first and the removal follows it. A companion seat that only waited to be sent is not sent.

**No request leaves that would break the rule.** The checks above are made at the tap, against what the buyer wants then. Taps are sent later and one write at a time, and what a request meets may have changed by then: the space a companion seat waited behind was refused, the hold ended or was changed in another window. So the store asks once more, at the one place every request for the hold passes, just before it is sent: what would this request leave the buyer holding, were it answered yes? It must keep the companion rule, under the rule as the map last read says it.

- A change that keeps the rule only once an addition that waits has landed is sent after that addition, where removals otherwise go first. Swapping one wheelchair space of a row for another is the case: the new space is added, then the old one removed, and the companion seat is never without one.
- A change that cannot keep the rule is not sent: a companion seat whose space was refused, a removal of a space whose replacement was refused, a companion seat that would be sent as a new hold after its hold ended. Only the seats that break the rule are taken out of the request, and the rest of it is sent. They are undone in the state as a refused tap is, and nothing is marked as taken that is not.
- The buyer is told once, by the message of the refusal that brought it about (`code.SEAT_NOT_AVAILABLE`, `code.HOLD_ENDED`). Where no refusal said anything, as after a hold that was changed in another window and read again: for a companion seat that is not added, the message is `companion.needsWheelchair`; for a wheelchair space that is not removed, it is `code.HOLD_CHANGED`, because the buyer holds the space and what they need to know is that their seats are not what this window showed. The next tap on the space takes its companion seat with it.
- The seat limit is part of it. The reordering keeps the old space in the hold while the new one is added, so a swap of spaces needs room for one seat more than the buyer wants in the end. A tap on a further seat that would not leave that room is refused at the tap with `limit.max` ("The hold"), and nothing of it is sent. A request for the best seats is not held to the old space: it is sent after the space has gone.

The same holds for a change that is made again at a version that was read, and for an addition that is sent again as a new hold: they pass the same place.

**A hold that breaks the rule as it is read.** A hold may come to the store with a companion seat and no wheelchair space: read back after the page was loaded again, made in another window, or made while the rule was `released`. It is shown as it is, with its flags in `holdFlags`, and nothing is said of it. Every seat of it can be removed, and it can be added to. Removing a wheelchair space from such a hold takes with it only the companion seats that the removal leaves alone, and not one that was alone already.

**The best seats, with wheelchair spaces.** `requestBestAvailable(category, quantity, accessible)` takes an optional third argument, `{ wheelchair: n }`, and sends it as `bestAvailable.accessible`: `n` of the seats are to be wheelchair spaces, and the service takes the rest from the companion seats beside them and then from the seats next to those, all in one row or at one table. `n` is a whole number from 1 to `quantity`; anything else is the caller's error, and nothing is sent, as with a `quantity` that is none. What is sent is `{ wheelchair: n }` and nothing else of the argument. The picker asks no question of its own: asking for wheelchair spaces is the buyer's statement. Once the request is answered, the buyer has said yes in the sense above. It is sent under `released` too. Without the third argument, a request for the best seats is given no flagged seat while the rule is `reserved`; that is the service's doing, and the store sends such a request as it always did.

**A question of the host's own.** A host that has something of its own to ask before an accessible seat is held hands over `confirmAccessibleRequest(request)`, which answers `true` or `false`, or a promise of one. It is asked:

- before a tap that would add a seat flagged `wheelchair` or `companion`, only while `accessibleSeats` is `reserved`, and after every check of the tap, the picker's own question among them. It is handed `{ kind: 'seat', seatId, flags, rule }`: `flags` are the chart's flags of the seat, and `rule` is the rule of the event, which is `reserved` for every seat it is asked about;
- before a request for the best seats with `accessible`, under both rules. It is handed `{ kind: 'bestAvailable', category, quantity, wheelchair }`.

It is not asked about a tap on a map that is `released`, a tap that removes a seat, a seat with neither flag, a request for the best seats without `accessible`, or a number of places.

Until it answers, `awaitingHost` in the state is the request, the same frozen object, and nothing of it is sent. On exactly `true` the request is made again with every check, and is held to what is so then: where the map has gone off sale meanwhile, nothing is sent and the buyer is told. `false`, any other value, a throw and a rejection send nothing, and what was thrown is reported. One yes holds until `stop()`: the host is not asked again in that run. After a no, the next such request is asked about again.

Whatever the buyer does next about the hold takes the place of a question that is open, as it does of the picker's own: a tap, a request for the best seats, a number of places, `declineConfirmation()`, `releaseHold()`. So do `settle()` and `stop()`. An answer that comes after them does nothing. A tap on the very seat the host was asked about asks the host anew. A map that turns to `released` leaves the question open: the buyer asked, and the host's answer stands. While the question is about a seat, the status region, in the list and at the foot of the map, says nothing of that seat, neither that it is free nor that it is the buyer's, until the host has answered; then it says what came of it, in whichever of the two is shown. Meanwhile the seat's button in the list and the line over the map name the seat without a word for its state, and the button is not pressed. When the host is asked, the focus is where the buyer's act left it: on the seat's button in the list, on the heading of the cart in the map once the picker's own question has closed, and on the form's button for the best seats. The picker does not move it when the host answers, so a host's question takes the focus while it is open and gives it back to the element that had it.

**What the store cannot see, the service decides.** The store keeps these rules for the seats it has loaded. A seat of the hold in a section that was never opened is no seat it can place, and it leaves the rule to the service, whose refusal is `COMPANION_NEEDS_WHEELCHAIR`: the refused change is undone, and only that one; the code's message is shown; no seat is marked as taken; and the map is read again, so that `accessibleSeats` is what the service has now.

| Text | Shown |
|---|---|
| `wheelchair.notice` | with an open `confirmation`: what a wheelchair space is for |
| `wheelchair.confirm`, `wheelchair.cancel` | the two answers, for `acceptConfirmation()` and `declineConfirmation()` |
| `companion.needsWheelchair` | in `message`, after a tap on a companion seat while no wheelchair space of its row or table is wanted and one of them can be chosen; and where a companion seat was held back from a request for the rule and no refusal said anything |
| `companion.noWheelchairFree` | in `message`, after such a tap while every wheelchair space of its row or table is shown as taken |
| `companion.removedWith` | in `message`, after a tap that removed a wheelchair space and `{count}` companion seats with it |
| `code.COMPANION_NEEDS_WHEELCHAIR` | in `message`, after the service refused a change with that code |

The defaults are short and make no legal claim. The law on selling accessible seats differs from place to place, and it is the seller's to know; a host hands over the words that fit its own.

## The countdown

`remainingSeconds` is worked out from the hold's `expiresAt` and the service's `now`, less what has passed on this device **since the request was sent** whose answer gave the two. From the sending, and not from the answer's arrival: the service read its clock after the request reached it, so the count runs early against the service's clock, by the round trip at most, and never late. It is as fine as the service's `now`: a service that answers in whole seconds leaves out the part of a second that had passed when it read its clock, so `expiresAt` less `now` may be up to a second more than the hold has, and so may the count. A host that acts at 0 then acts at most a second late.

- This device's clock is read for the time that passed and for nothing else, so a clock that is wrong by minutes or hours changes nothing.
- It is worked out again at every tick and never counted down: after the device slept, the next tick reads what is left.
- **The time that passed never goes down.** A device clock that is set back gives a hold no time. Where the platform has a clock that only goes forward, the store reads it beside the device's, and the larger of the two counts; a host that hands over a clock of its own (`now`) hands over the only one.
- The last second reads 1, and it reads 0 exactly when no time is left.
- **At 0 the hold is read once, and the answer decides.** A clock that leapt forward looks from here like a hold whose time is up. Where the service says the hold has lapsed, it is dropped, `onHoldChange(null)` is called once, the message is `countdown.ended`, and nothing is released. Where it says the hold is live and has time left, the count goes on from that answer. Where it says the hold is live with no time left (`expiresAt` equal to `now`), the time is up. Where the read cannot be had, the hold is dropped as the count says. This read is made while the picker is hidden too, but not after a code ended the run: then it cannot be had, and the hold is dropped as the count says.
- A hold that any answer gives as live with `expiresAt` equal to `now` is a hold at 0: it is read once, as above.

The other hold of `HOLD_IN_PAYMENT` counts the same way, from when the refused request was sent.

**`startHoldCountdown()` counts down a hold that a host read itself**, by the same rules, for a page that goes on after its picker was stopped. It is called just before the read, because the count runs from when the request was sent. It answers a function, which takes the answer's `expiresAt` and `now`, both in epoch seconds, and makes the countdown of that answer:

```ts
import { startHoldCountdown } from 'open-seatmap/picker';

const counted = startHoldCountdown();
const read = await adapter.readHold(holdId);
if (read.ok) {
  const count = counted(read.value);
  const tick = () => {
    const wait = count.msUntilNextSecond();
    const left = count.remainingSeconds();
    showTimeLeft(left);
    if (left > 0) setTimeout(tick, wait);
  };
  tick();
}
```

- `remainingSeconds()` is worked out from the clock each time it is called: the last second reads 1, 0 exactly when none is left, and it never goes up.
- `msUntilNextSecond()` is how long until that number changes, from 1 to 1,000 milliseconds: how long a page waits before it draws the time again. The page reads it before the number, and the number once, as above: where a second ends between the two reads or while the page draws, the wait is then short, and the next tick puts the number right. Read afterwards, it would be the wait for the second after that one, and the page would go on showing a second that is gone.
- A count does not go on from one read to the next: a page that reads the hold again calls `startHoldCountdown()` again, just before that read.
- It sets no timer, makes no request, and does nothing at 0. What happens then is the host's to decide, and whether the hold has ended is the service's to say.
- An answer whose `expiresAt` or `now` is not a number has no time left: it reads 0.
- The option `now` is a clock of the host's own, in milliseconds, as the picker takes one: it is then the only clock read.

## What each code does

The table of codes is in `docs/adapter.md`. The store does what a row says on the call the row is about. On the other calls:

| Code | On a new hold | On a change | On a release | On a read of the hold |
|---|---|---|---|---|
| `SEAT_NOT_AVAILABLE` | the request is undone; the seats it names are shown as taken | the same; the hold and its version stay | | stays owed |
| `NOT_ON_SALE` | undone; view-only | undone; view-only; a removal that waited is still sent | | stays owed |
| `HOLD_IN_PAYMENT` | undone; `otherHold` | | | |
| `HOLD_LIMIT_REACHED` | undone; `maxSeats` is the `max` it carries | the same; a removal that waited is still sent, but one that belonged to the refused addition | | |
| `COMPANION_NEEDS_WHEELCHAIR` | undone; the map is read again | the same; the hold and its version stay; what waited behind it is still sent | the hold stays; the map is read again | stays owed |
| `HOLD_LOCKED` | | undone with what waits; the hold is `locked`; it is read once, for its expiry | the same | |
| `HOLD_ENDED` | undone with what waits; nothing is sent again; the live hold is read where the adapter can | an addition: the buyer's live hold is looked for where the adapter can, and the addition goes into it; where there is none, or no look, it is sent once as a new hold. A removal: no hold | no hold | no hold |
| `HOLD_CHANGED` | | the hold is read, and the change made once more at that version | | |
| `HOLD_RATE_LIMITED` | waits, then sends | waits, then sends | waits, then sends | stays owed; nothing waits for it; read again no sooner than `retryAfterSec` |
| `SESSION_INVALID` | one refresh, one repeat | the same | the same | the same; then owed until the buyer or the host acts |
| `HOLD_NOT_FOUND`, `HOLD_NOT_YOURS` | | no hold | no hold, no message | no hold |
| `SEATING_BUSY`, `NETWORK` | three sends, then undone | three sends, then undone | three sends; the hold stays | three sends, or one for a routine read and for a later try; stays owed |
| `BAD_REQUEST` | undone; `onError` | undone; `onError` | the hold stays; `onError` | stays owed; `onError` once |
| `INTERNAL_ERROR` | undone; `onError` | undone; `onError` | the hold stays; `onError` | stays owed |
| `ORIGIN_REFUSED` | the map is unavailable; `onError`, once for the run | the same | the same | the same; owed until the buyer or the host acts |
| any other code | undone; `code.unknown` | undone; `code.unknown` | the hold stays; `code.unknown` | stays owed; `code.unknown`; `onError` once |

"Stays owed" is "A read of the hold that is owed", above.

- **What is undone.** The refused request always. What waited behind it too, but after `SEAT_NOT_AVAILABLE` and `COMPANION_NEEDS_WHEELCHAIR`, where the other taps are about other seats, and after `NOT_ON_SALE` and `HOLD_LIMIT_REACHED`, where a removal that waited is still worth sending.
- **`COMPANION_NEEDS_WHEELCHAIR`.** The store sends no request that it can see would break the companion rule ("Accessible seats"), so this comes from a service that knows more, of a seat in a section this window has not loaded, or whose rule changed since the map was read. No seat is marked as taken: the seats the refusal names are nobody else's. The map is read again at once, where there is a map to read and the store is started.
- **`SEAT_NOT_AVAILABLE`.** The refusal may name only the first seat that was refused. Those it names are marked as taken at once. Nothing is concluded of the others: they are what the documents say. A seat of the buyer's own hold is never marked. The section is read again `pollSeconds` after the refusal, and a mark is dropped only by a document that was asked for at least `pollSeconds` after it: one asked for sooner may be older than the refusal and show the seat free.
- **`HOLD_IN_PAYMENT`.** `otherHold` has the other hold's id and the seconds it has left, from the refusal's `expiresAt` and `now`. `releaseOtherHold()` releases it. A refusal that lacks one of the three, or whose two times do not hold together, shows the message and offers nothing: a countdown is never made up.
- **`HOLD_ENDED` on an addition.** The hold this window showed has ended, often because another window of the buyer made one. Where the adapter has `readCurrentHold`, the store looks for the buyer's live hold first: once, with the deadline of a look that is worth a try. A live hold that it finds is shown, and the addition goes into it at the version that was read, so the other window's hold is not ended; the message is then `hold.joined`, which says that the seats were changed in another window and that what was chosen here was added to them, and not that the hold ended: the buyer is looking at a hold that has their tap in it. Where that addition is refused, the message is the refusal's. One that is in payment is shown and not changed, and the message is `code.HOLD_LOCKED`. Where there is no live hold, the look cannot be had, or the adapter cannot look, the addition is sent once as a new hold. An addition that is refused `HOLD_ENDED` a second time is not sent again.
- **`HOLD_ENDED` on a new hold.** There is no addition to send again and the refusal names no other hold. The store sends nothing by itself: two windows of one buyer would otherwise end each other's holds in turn.
- **`HOLD_CHANGED`.** The `version` beside the code is not what the store goes by: it reads the hold. A second `HOLD_CHANGED` in a row sets the message; the hold is read once more, so that the seats shown are the seats held, and the change is not made again.
- **`HOLD_RATE_LIMITED`.** Nothing is undone: the change waits `retryAfterSec`, with whatever is tapped meanwhile, and is sent then. Without `retryAfterSec`, or with one that is not a number from 0 up, the wait is `pollSeconds`, never none. A wait is at least one second, at most an hour, and never longer than the hold has left. After three waits in a row the change is undone.
- **`SESSION_INVALID`.** One refresh, and the same call once more with the same key. The renewed session has the three sends of any call.
- **`ORIGIN_REFUSED`.** On whichever call or document it comes, it ends the run: nothing is read again by itself, and `onError` is called once for the run. A second refusal in the same run, two in one poll or a hold call after the first, is not told again. One that comes after the map went unavailable for another reason is told, as the first of the run. A load of the map that was on its way when it came asks for nothing more, and shows nothing of what it read; nor does a new chart a poll asked for, and the sections that were open are not read again for it. A new run, `start()` after `stop()`, tells it again. Nor does the store send anything again by itself once the run has ended: a hold call it would send again (the resends after `NETWORK` and `SEATING_BUSY`, the call repeated after a session was renewed) is answered with the code that ended the run, as the service would answer it, and is not sent; a section of a split chart is not read again after `NETWORK`; the seats of a hold are not looked for in another section; and a count that reaches zero is not read, but the hold is dropped as the count says. What the buyer or the host does after it (giving the hold up, `settle()`) is still sent, once.
- **`SEATING_BUSY` and `NETWORK`.** Three sends in all, 400 ms and then 1,200 ms apart, with one key. After `NETWORK` on a change or a release nobody knows whether the service carried it out, so a read of the hold is owed. A `retryAfterSec` beside `SEATING_BUSY` does not move the three sends of a write; it holds back the next try of a read that is owed.
- **An answer that cannot be read** (`UNREADABLE`, or anything that is neither an answer nor a refusal) is `unknown`. On a change or a release a read of the hold is owed, because the call may have been carried out; on a new hold, "A new hold that got no answer" holds.

On a document:

| Code | At the start | At a poll |
|---|---|---|
| `NOT_FOUND` | unavailable; the three are asked for again after five seconds, or `pollSeconds` where that is longer, until they are had | the map and availability: the same. A section's taken seats: the section has none, and is not asked again until `chartHash` changes |
| `ORIGIN_REFUSED` | unavailable; `onError`, once for the run | unavailable; polling stops; `onError`, once for the run |
| `NETWORK`, `SEATING_BUSY`, and a read that is not answered by its deadline | asked again, as "Loading" says | the last document is kept, and it is read at the next poll. After three in a row, the code's message |
| `INTERNAL_ERROR`, `HOLD_RATE_LIMITED` | asked again, as "Loading" says | the last document is kept, and it is read at the next poll. Nothing that is shown changes |
| any other code | unavailable; `code.unknown` | the last document is kept; `code.unknown` once; read at the next poll and no sooner |

## What the store reads is checked

The types of `src/picker/adapter.ts` say what an adapter hands over, and the store does not take their word for it. A document or a refusal with a field of the wrong type is an answer that cannot be read: a map without a `state`, a `taken` that is not a list, a hold whose `seats` are not a list or whose `version` is a text, a `max` that is no number. None of them is taken as zero, as empty or as on sale. One field is read otherwise, and says so below: a `retryAfterSec` that cannot be read is as if it were not there.

A hold must hold together too:

- a hold that is answered for a change or a read of another hold, under another `holdId`, cannot be read;
- a hold that holds its seats (`active`, `locked`) ends at its `now` or after it, and no more than a day after it. One whose `expiresAt` is before its `now`, or in milliseconds, or beside a `now` of 0, cannot be read: no countdown is made from it. One whose `expiresAt` equals its `now` has no time left ("The countdown"). A hold that has ended may end before its `now`;
- a hold that holds its seats has a seat, or places of a quantity from 1: a hold is never left empty, and one that is answered so (no seat, and no place or only places of 0) cannot be read.

Of a refusal the store reads the fields that come with its code and no others: `seats` and `area` with `SEAT_NOT_AVAILABLE`; `holdId`, `expiresAt` and `now` with `HOLD_IN_PAYMENT`; `max` with `HOLD_LIMIT_REACHED`; `retryAfterSec` with `HOLD_RATE_LIMITED`, and with `SEATING_BUSY` where a service sends one, which the table of codes does not ask of it. A `retryAfterSec` that is not a number from 0 up is as if it were not there, beside either code: a wait that cannot be read does not cost the buyer the call. After `HOLD_RATE_LIMITED` the store then waits `pollSeconds`, as it does where the refusal names no wait; it never takes such a value for zero. The `version` beside `HOLD_CHANGED` is not read at all.

Two fields are not held to a type. `pollSeconds` that is no interval is 2. The reserved `overlay` is read where it has its shape and ignored where it has not: the picker never requires it.

An adapter that throws, or whose promise is rejected, is answered as an answer that did not come.

## A hold that is read

| What the read answers | The store | `onHoldChange` | The message |
|---|---|---|---|
| `active` | has the hold | the hold | none |
| `locked` | has the hold, and sends no change of it | the hold | `code.HOLD_LOCKED` at a tap |
| `released` | has no hold | `null` | `code.HOLD_ENDED`; none when resuming, or when the buyer had asked for the release |
| `lapsed` | has no hold | `null` | `countdown.ended` |
| `booked` | has no hold; its seats are shown as taken | `null` | `hold.booked` |
| any other state | has no hold | `null` | as `released` |
| `HOLD_NOT_FOUND`, `HOLD_NOT_YOURS` | has no hold | `null` | none when resuming, else the code's |
| anything else | keeps what it had; the read stays owed | nothing | the code's |

`onHoldChange` is called when something a host can show has changed: the hold's id, its `state`, its `version`, its `expiresAt`, its seats or its places. A read that only moved the service's `now` calls nothing. `getState().hold` is the hold as it was last answered, `now` and all, and so is what `settle()` gives.

**Between a release and a new hold.** Where every seat of the hold is swapped for seats that do not fit beside it ("These in place of those"), the hold is released before the new one is made, and for that one round trip the buyer has no hold: `onHoldChange` is called with `null` and then with the new hold, and `getState().hold`, which is `getHold()` of a picker, is `null` meanwhile, while `busy` is true. A host that empties its own cart on `null` empties it for that moment too, and fills it again at the next call. A host of the store that says the cart is empty waits for `busy` to be false first, as the list does; the list of `createPicker` says so only then, and keeps the place of that line meanwhile, unseen and unread, so that nothing below it moves when it is said.

The seats a release gives up are free in the state that has its answer, though the document of their section that was read while they were held lists them as taken, as every document lists the buyer's seats: no state of the release itself shows them as taken, nor as the buyer's again, and the list says such a seat is free. They are shown free so until the next read of availability asked for after that answer, or the next document of their section, whichever comes first. Which read was asked for after it the store knows by its own count of the reads it sends, so that this device's clock, set back or forward meanwhile, changes nothing. Where that read gives the section the `v` of the document that listed such a seat, the document's own `v`, the section's taken seats are those that document lists, and the seat is taken again: another buyer took it meanwhile, so that the taken set is the one the document listed while the buyer held it, or the release did not land. Where the two `v` differ, or either is missing, the seat stays free until the next document of its section. That document is read at the first poll after the answer that may read the section, which is never sooner than `pollSeconds` after it was last asked for, whatever availability says of it: a document asked for while availability still gave the `v` of before the hold, as when the section was closed and opened again while the seat was held, lists the seat with a `v` that availability no longer gives once it is free, and the same free counts, which are all a service with no `v` gives, do not say that nobody took it. So a seat another buyer takes between the release and that read is shown as taken from that read, where it was shown free for as long as the section's `v` stayed the same, and on a service with no `v` from that document, where it was shown free for as long as the free counts stayed the same and the section was never read again. A later read can show them as taken again. A service serves a document for a while after it built it, as "The states of a map" says, and where the next read of the section is answered with a document built while the seats were held, they are listed as taken, and are shown so until a read is answered with a document built after the release. The same holds for the seats a change removes, and for those of a hold that ends otherwise, but for one whose seats are sold (`booked`): a hold whose time is up, by its count and the service's answer or by its count alone, and one an answer of the service says has ended, `lapsed`, `released` somewhere else or of a state the picker does not know, or refused with `HOLD_ENDED`, `HOLD_NOT_FOUND` or `HOLD_NOT_YOURS`. Its seats are free from the state that drops it until a read as above says otherwise, so that no key counts them as Taken for the document read while they were held.

**At the start.** With `resumeHoldId` the store reads that hold. Where it is gone, and the adapter has `readCurrentHold`, the buyer's live hold is looked for: another window may have made one since. With no `resumeHoldId`, the live hold is looked for where the adapter can say what it is: a second window, or a page that was loaded again by a host that kept no id, then takes the hold the buyer has, and its first tap changes that hold in place of ending it. That look is worth one try, and says nothing when it finds none. A tap made while it is under way waits for its answer, but no longer than `currentHoldDeadlineMs` (3 s unless the host says otherwise): then the tap is sent and makes a hold. An answer of the look that comes later still is taken when nothing was asked of the hold meanwhile, and dropped otherwise; a `releaseHold()` that found nothing to give up is something asked. In `view` mode no hold is read.

`level` becomes the level of the first seat of a hold that was taken at the start, unless the buyer chose a level meanwhile.

A release answers `{ released: true }`, also for a hold that had already ended: the store has no hold. It answers `{ released: false, state: 'booked' }` for a hold whose seats were sold to the buyer: the store has no hold, the host is told `null`, the message is `hold.booked`, and the seats are shown as taken, never as free.

## Categories and flags

Every category id the store reads from a service is the seller's. `categories` has, for each category of the map: the `name` and the `price` the host gave in `categoryText`; for a `color`, the host's `theme.categoryColors`, else the chart's category of the same id; for a `name` the host gave none for, the chart's. Where neither has one, the entry has none: nothing is made up.

`holdFlags` has the flags (`wheelchair`, `companion`, `restricted_view`) of every seat of the hold, however the seat came to be in it. What the store does about the first two is "Accessible seats". For a split chart a seat may be in a section the buyer never opened: the store reads that section for it and does not keep it. The printed name of the section says where to look first, and the seat's id decides.

`holdSections` has, beside it, the id of the section or the table each seat of the hold is in. It is the store's own lookup in the chart, by the seat's id: the section of a loaded seat, else the section the seat was found in by the reading above. It is never the printed `section` of the hold, which is text to show and is not looked up. A seat that no section has, and one that is still being looked for, has no entry. A picker that removes a seat of a section the buyer has not opened opens that section first: a tap is sent only for a seat of the loaded chart.

With `oneCategoryPerHold`, a seat's category is the map's `overlay` when it names one, else `seatCategory` of the chart. Where the service answers another category for a seat than the picker would have said, the picker cannot tell what a seat is sold as, and leaves the rule to the service.

## Messages and hints

`message` is one text at a time, the first there is of: the answer to what the buyer last did; a document or a hold that cannot be read; why there is no map; why seats cannot be chosen; the hint below. The answer to what the buyer did stays until they next act. The question about a wheelchair space is not a message: it is `confirmation`.

`stranded` lists the free seats the buyer's selection would leave on their own: `strandedSeats` says which, but for a companion seat that the buyer could not choose. While `accessibleSeats` is `reserved`, a companion seat whose row or table has no wheelchair space the buyer wants is not listed: a tap on it would be refused ("Accessible seats"), and the hint never points at a seat the store would refuse. The message is `hint.stranded`. It is a hint: no call is held back for it.

## The numbers

| Name | Value | What it is |
|---|---|---|
| `POLL_SECONDS` | 1, 30, 2 | the range of the polling interval, and the interval where the map gives none in range |
| `MAP_EVERY` | 3 | the map is read at every third poll |
| `HOLD_POLL_SECONDS` | 30 | how often the hold is read while one is shown; the option `holdPollSeconds` |
| `HOLD_POLL_SECONDS_MIN` | 5 | the least `holdPollSeconds` can be: a smaller number is taken as this one, and nothing is said of it |
| `CURRENT_HOLD_DEADLINE_MS` | 3000 | how long a look for the buyer's live hold may take where a tap waits behind it; the option `currentHoldDeadlineMs` |
| `HAND_OVER_MAX_AGE_SECONDS` | 60 | the oldest the service's last answer may be for `settle()` to hand the hold over when its read gets no answer, where `holdPollSeconds` is not less |
| `RESEND_DELAYS_MS` | 400, 1200 | the waits between the three sends of a call that was not answered |
| `READ_DEADLINE_MS` | 10000 | how long a read may take; the option `readDeadlineMs` |
| `WRITE_DEADLINE_MS` | 15000 | how long a write may take; the option `writeDeadlineMs` |
| `RATE_WAITS` | 3 | waits in a row after `HOLD_RATE_LIMITED` before the change is undone |
| `MAX_WAIT_SECONDS` | 3600 | the longest wait after `HOLD_RATE_LIMITED`, where there is no hold whose time is shorter |
