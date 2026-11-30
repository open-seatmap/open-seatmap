# Security

## Supported versions

The latest release. A fix is made on it, and released as a new version.

## Reporting a vulnerability

Please report it privately, through this repository's private vulnerability reporting: the Security tab, then "Report a vulnerability". No e-mail address is published for reports. Please do not open a public issue for it.

Say what is affected, how to reproduce it (a chart, a page or a script is best), and what an attacker gains. You will have an answer when the report has been read, and word of the fix before it is released.

## In scope

- **The validator on a hostile chart.** `parseChart`, `parseChartBytes` and `validateChart` of `open-seatmap/format`, handed a file built to hurt: deep nesting, a key named `__proto__`, huge numbers or lists, bytes that are not UTF-8. A reader must refuse such a file, and never throw, hang, or change anything outside the document it was handed (`spec/v1/SPEC.md`, "Reading a chart").
- **The picker under a strict content policy.** `open-seatmap/picker` and `open-seatmap/react` on a page of `script-src 'self'; style-src 'self'`: anything that makes the picker need `eval`, an inline script or style, a request of its own, or a navigation; and anything in a chart or a service's answer that makes the picker run code or show markup it was handed.
- **The editor's file import.** Open and the seat list of `open-seatmap/editor/react`, and `parseSeatList`, handed a hostile file: one too large, one built to hang the reader, or one whose names would be taken for markup.

## Out of scope

A seating service, its adapter and its payments are the host application's, not this repository's. The mock seating service is for tests and demonstrations, and is not a server.
