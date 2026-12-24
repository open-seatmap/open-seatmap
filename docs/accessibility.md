# Accessibility

The picker is meant to be used to the end, a purchase included, with a keyboard alone and with a screen reader. Its list mode is where both are served: the map and the 3D view of the venue are pictures of the same state, and every seat they show is a button of the list. This text says how the keyboard moves, what is checked by machine, what is checked by hand and when, and what is known not to be done yet.

## The keyboard

The views of one picker are Map, 3D and List, switched by their buttons at the top of the view shown; 3D is there only where the host gives the picker the 3D view and the device can draw it. The 3D view is for the eye; the list is the path for a keyboard and a screen reader, and a keyboard user takes it.

| Where | Key | What it does |
|---|---|---|
| anywhere | Tab, Shift+Tab | from control to control: the mode buttons, the best-seats form, the heading of each place, one seat of each open section, the cart's buttons, the foot |
| the heading of a section, a table or a standing area | Enter or Space | opens it, or closes it |
| a seat | Space or Enter | holds it, or gives it up; a taken seat is `aria-disabled`, can be reached, and sends nothing |
| a seat | Left, Right | the seat before or after in its row, stopping at its ends; in a list that runs right to left, the way the row is seen |
| a seat | Up, Down | the seat at the same place in the row before or after, or the last of a shorter row |
| a seat | Home, End | the first or the last seat of the row |
| a seat at a table | Left, Right | along the table, which is one row; Up and Down stay |
| a standing area | the number field and its button | holds that many places |
| the question before a wheelchair space is held | its two buttons, Escape | yes, the space is needed; or no, another seat. The Escape key, while the question is open and the focus is in it, is the no, and is the question's alone (`preventDefault`), so a host's own use of it, such as a step back, is left alone: nothing is held and the host's own question is not asked |
| the cart | Remove, Give up all seats | gives up one seat, or the whole hold |
| the foot, where it holds more than it shows and has no control | Tab, then the arrows | it is a stop of Tab itself, named "Messages", and the keyboard scrolls it |
| the map | the zoom buttons and Show the whole map | the canvas is `aria-hidden`; what it shows is in the list. With a mouse or a trackpad, Zoom in, Zoom out and Show the whole map are in the map's foot, after the key; with a finger, the bar over the map has Show the whole map after Best available seats once the map is zoomed or moved, and not at the fit |
| the bar over the map, with every pointer | Best available seats | the first stop of Tab after the level buttons; it opens the best-seats form in a popover over the map, `aria-expanded`, and takes the focus to the form's first control. While there is no map to choose from (the map is unavailable), it is `aria-disabled`: a press opens nothing and says why, and a popover open then closes, the focus back on the button |
| the popover of Best available seats | Escape, or Best available seats again | closes it; the Escape key gives the focus back to Best available seats, and is the popover's alone (`preventDefault`), so a host's own use of it is left alone. The popover also closes once a request from it has held seats, the focus going back to Best available seats, at a press on the map's canvas or the 3D view's stage, and when the list is shown; a refused request leaves it open. Where a host hides Best available seats, the popover closes with it, and the focus that was in it, or on the button, goes to the heading of the cart. A host that hides it for a button of its own opens the popover with `openBestAvailable`, its button taking the focus itself first, as Safari gives a clicked button none, and may close it with `closeBestAvailable`, which gives the focus back as the Escape key does: closed, the popover gives the focus back to the host's button, or, where that takes no focus, to the heading of the cart (the foot, where the host draws the cart), and never to the hidden one |
| the line in the map's foot, where it holds more than it shows | Tab, then the arrows or Page Down | a stop of Tab after the bar's buttons and before the zoom buttons, a group named "Map details"; the keyboard scrolls the rest of its words |
| the key in the map's foot | none | a list, not a stop of Tab: each mark of the shown level as the map draws it, with its words, then each category with its colour, name and price |
| the 3D view | Tab | first in its frame, a note that only a screen reader reads: the 3D view works with a pointer or touch, and the list is the way to choose seats with a keyboard or a screen reader. Then the switch, List among its buttons, before any control of the 3D view, and Best available seats at the bar's end, which opens the best-available form in a popover as the map's does. The switch's 3D button has the note as its description, so a buyer who presses it hears the note there, and List is the next stop |
| the picture of the 3D view | the arrows, + and -, Home, Escape | the picture is a stop of Tab, an image named "A 3D picture of the venue. The seat map and the list show the same seats.", its canvas hidden from a screen reader: the arrows look around, + and - zoom, Home flies to the whole venue, and Escape leaves the view from a seat. A key a host's own handler took first (its default prevented) is left to the host. It chooses no seat |
| the controls of the 3D view | Whole venue or View from your seat, Zoom in, Zoom out, Whole venue | in that order: the toggle between the view from the buyer's seat and the whole venue, there while a seat is held; the zoom buttons; and the button back to the whole venue, there once the camera was moved |

One seat of each open section is in the order of Tab, and it follows the focus, so that a section of 300 seats is one press of Tab, not 300. WebKit on macOS leaves buttons out of the order of Tab unless the system's setting, or Option with Tab, puts them in; that is Safari's, not the picker's.

**The status region.** One region (`role="status"`) says the store's message, the outcome of each press, the seats a request held or gave up, and the time left at 300, 120, 60 and 30 seconds. The countdown itself is a timer that is not live: it is read when it is reached, and not every second.

**The hold's countdown is a time limit of the essential kind** (WCAG 2.2.1, the essential exception): seats are held for one buyer for a time the seller sets, so that a seat nobody pays for goes back to the others; a buyer cannot be given longer without taking the seat from everyone else for that time. The picker shows the time left, says it at the four times above, and says when it has run out.

## What the machines check

`npm test` and `npm run e2e` (Chromium and WebKit) check, on every change:

- **axe** (WCAG 2.1 A and AA): no violation on the demonstration in list mode, on the map and its buttons, on the bar over the map and its foot with the popover of Best available seats closed and open, nor on the editor with a section selected and a problem listed;
- **a purchase by keyboard alone**, in both browsers: open a section, hold two seats, hold the best two of a category from the form, and give everything up from the cart;
- **names**: every seat's name says its section, row, seat, price, flags and state in words, and what a button shows is in its name (WCAG 2.5.3);
- **one live region**, and a line said twice in a row reaching it as a new node both times;
- **size**: every seat and control at least 44 by 44 CSS pixels at a phone's width; no sideways scroll at 320 CSS pixels with a name of 100 code points or one in Persian;
- **the focus**: a visible ring on the focused seat, and no control under the foot when it takes the focus; the focus kept where a buyer had it when the store answers;
- **colour**: no state told by colour alone; the border of a taken seat at least 3:1 against its background; the map, the list's key and the marks on the list's seats in the system's colours under forced colours;
- **motion**: with reduced motion, a zoom is a jump (in the unit tests of the map).

## The pass by hand with a screen reader

What the machines cannot hear is checked by hand, with VoiceOver: the keyboard purchase, heard. Each step names what must be heard.

1. **Reach section `101`.** On `/demo/?view=list`, from the top of the page, move to the heading of section 101. Heard: its name, "101", its category and how many seats are free, and that it is a button that is collapsed.
2. **Open it.** Heard: that it is expanded, and once, that its seats are loading, then nothing more until a key is pressed.
3. **Move along a row.** With the arrows, from seat 1 of row A. Heard for each seat: section, row and seat, the price, any flag, and "Free".
4. **Hold two seats.** Press two free seats. Heard after each: that it is held, from the status region, and its state "Yours" when it is reached again.
5. **Hear the countdown.** Wait, or use a hold of the mock that ends soon. Heard: the time left at 300, 120, 60 and 30 seconds, and nothing each second.
6. **Ask for the best 2 in `UPPER`.** In the best-seats form, choose the upper tier and 2, and press Find seats. Heard: which seats were held, by section, row and seat.
7. **Hear a refused seat with `?others=on`.** On `/demo/?view=list&others=on`, press a seat another buyer has just taken. Heard: that not all of it is free any more, and the seat's state now "Taken".
8. **Release from the cart.** Press Give up all seats. Heard: that the seats were given up, and that the cart is empty.

Beside the eight steps, the group that the foot becomes when it holds more than it shows ("Messages") is reached with Tab and its name is heard.

### Record

| Date | Screen reader and version | Browser and version | System | Steps passed | Notes |
|---|---|---|---|---|---|
| Not yet run | | | | | |

On a phone (VoiceOver on iOS, TalkBack on Android) the pass is not measured yet, and is recorded here when it is.

## Known limits

- **The map is for the eye.** Its canvas is `aria-hidden`; a screen reader user is served by the list, which holds every seat, and the map's buttons say what they do.
- **The 3D view is for the eye too.** Its canvas cannot follow the system's colours under forced colours, and it chooses seats with a pointer or a finger only; its controls are buttons with names, and a hold made in it is said by the status region as one made elsewhere. Where it cannot be drawn, or fails, it is not offered, and the buyer is moved to the map with the focus on the switch.
- **The line in the map's foot** takes at most a quarter of the window's height, and the foot at most half of the map's least height and at most what the bar leaves of three quarters of the canvas, so that a quarter of the canvas always shows the map; at three times the size of text a long name scrolls inside the line, which the keyboard reaches, the foot scrolls inside itself, and a tap on either does nothing. The line's words never move the map: where they take more rows, the foot grows over the map until the next fit. The list holds the same words, at any size.
- **The popover of Best available seats comes after the foot in the document.** It takes the focus as it opens. With a mouse, from Best available seats, Tab goes on to the line and the zoom buttons in the foot, and Shift+Tab from the form's first control goes back to the stop before the popover in the document, Show the whole map in the foot, not to Best available seats. With a finger the foot has no zoom buttons: at the fit, Tab from Best available seats goes straight into the popover's form, and Shift+Tab from the form comes back to the button; once the map is zoomed, the bar's Show the whole map comes between them. With either, the line comes between them too while it is a stop of Tab.
- **The reading order of the foot.** The foot (a notice, the question about a wheelchair space, the other hold in payment, the store's message) comes after every place in the document, so that nothing above the places moves when the store answers. A screen reader in browse mode reaches it last; the status region says what it says when it changes.
- **The legend names no faded or sold-out place.** At the level of whole places the map draws a place fainter as less of it is free, down to a quarter of its colour where nothing is, and a place with nothing free with a dashed outline too; the legend names the marks of seats and the colours of categories, not these two. Each place's heading in the list says how many seats are free.
- **At 412 CSS pixels and twice the size of text,** the map's foot reaches its cap, half of the map's least height, and scrolls inside itself: the zoom buttons, one to a row, lie below the key, out of sight until Tab reaches them or the foot is scrolled. The canvas gives up no room for them, and the popover of Best available seats scrolls inside itself too.
- **At 320 by 256 CSS pixels** the canvas begins below the first screen.
- **The editor's words are English**, and its screen has had no pass by hand with a screen reader.
