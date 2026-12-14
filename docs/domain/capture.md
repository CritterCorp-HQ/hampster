# Capture

Bulk capture (R3, HAM-3): codes go in one after the other without a click per item; whatever needs
a decision waits in a queue. The decisions are in
[ADR 0106](../adr/0106-capture-through-stored-scans.md). It builds on the lookup of
[catalog.md](catalog.md#metadata-from-sources).

## Flow

1. The capture screen posts every code (typed, or read by a USB/Bluetooth scanner in keyboard
   mode, which types into the code field) as a **scan**. Any notation is accepted
   (`normalizeBarcode`); an invalid code (wrong check digit) is not stored, the field shows an
   error.
2. A background worker processes scans oldest first, 2 at a time, one after another per code.
3. The outcome is one of:

| Status        | Meaning                                                                                 |
| ------------- | --------------------------------------------------------------------------------------- |
| `waiting`     | stored, not picked up yet                                                               |
| `processing`  | being looked up                                                                         |
| `added`       | edition (with cover and source snapshot) and copy created, no confirmation              |
| `no_data`     | queue: no source knows the code, or all sources of its type are off                     |
| `exists`      | queue: the barcode is already in the collection; never an automatic second copy         |
| `unreachable` | queue: every enabled source failed (or an unexpected error); may work later             |
| `ambiguous`   | queue: several releases fit; up to 10 candidates are listed, a person picks one (HAM-5) |
| `resolved`    | a queue entry that was dealt with                                                       |
| `discarded`   | a queue entry that was dropped                                                          |
| `undone`      | an added scan that was taken back                                                       |

Scans still `waiting` or `processing` at server start are resumed. Finished scans (`added`,
`resolved`, `discarded`, `undone`) are deleted after 30 days; open queue entries stay.

## Type choice and records (HAM-5)

Under "Für alle Exemplare" the capture screen has a type choice: Automatisch (default), Buch,
Musik, Film; remembered per browser, stored per scan. Automatisch sends an ISBN to the book sources and
any other EAN to the record and film sources (if both answer, the scan is `ambiguous`); a fixed type asks only that type's sources, so a CD with an ISBN
goes to the record sources ([ADR 0107](../adr/0107-routing-by-code-and-type-candidates-instead-of-guessing.md)).
Releases equal in every field we fill are merged; one left is added at once, several become an
`ambiguous` entry whose candidates (cover, label, catalogue number, country, year, format) the
queue lists, with "weitere über die Suche" when there are more than 10. Picking one creates it
with the scan's copy defaults; a candidate the collection already has (its release ID is in a
snapshot) is marked and offers "Noch ein Exemplar" instead (scan `resolved`). Records are slower in the worker (MusicBrainz allows one request a
second), which the asynchronous worker absorbs.

## Copy defaults

"Für alle Exemplare" (collapsed on the capture screen): condition and purchase date, both empty by
default. They are stored on each scan and applied to every automatically created copy and to
"Noch ein Exemplar" from the queue. No purchase price, no location.

## Screens

- **Erfassen** (editors and owners; also a button on "Medien"): the code field, "Für alle
  Exemplare", and the person's **last scans** (cover, title, status, "Rückgängig"; their own scans
  of the last four hours). While scans are open the page polls every second. When every data
  source is switched off it says so, with a link to the settings for owners.
- **Zu klären** (editors and owners; the navigation entry carries a counter): the whole
  collection's open entries.
  - no data: "Erfassen" opens "Medium hinzufügen" with the barcode and the scan's defaults (an
    ISBN → type book); saving resolves the entry. "Verwerfen".
  - already in the collection: "Noch ein Exemplar", "Zur Ausgabe", "Verwerfen".
  - sources unreachable: "Erneut versuchen", "Ohne Daten erfassen" (as for no data), "Verwerfen".
- **Rückgängig** deletes the created copy, and the edition too if this scan created it and it has
  no other copies. In the queue the same is "Verwerfen".

Viewers see neither screen and get 403 from the API.

## API

All under `/api/workspaces/:workspaceId`, editors and owners:

| Method and path           | What                                                                       |
| ------------------------- | -------------------------------------------------------------------------- |
| `POST /scans`             | `{ code, condition?, acquiredOn?, type? }` → `201 { id, code }` at once    |
| `GET /scans`              | the person's own scans of the last 4 h, newest first, `allSourcesDisabled` |
| `GET /scans/queue`        | the open queue entries of the collection, oldest first, `total`            |
| `GET /scans/:id`          | one scan (the form behind "Erfassen" in the queue reads it)                |
| `POST /scans/:id/undo`    | `added` → `undone`; `{ editionDeleted }`                                   |
| `POST /scans/:id/discard` | queue entry → `discarded`                                                  |
| `POST /scans/:id/retry`   | `unreachable` → `waiting`                                                  |
| `POST /scans/:id/copy`    | `exists` → `resolved`, one more copy with the scan's defaults              |
| `POST /scans/:id/pick`    | `{ index }`: `ambiguous` → `added` with the candidate's release            |
| `POST /scans/:id/resolve` | `{ editionId }`: queue entry → `resolved` (medium added by hand)           |

A wrong state answers 409; an unknown scan or edition (or one of another collection) 404.

## Camera

The capture screen keeps the laptop (or phone) camera open next to the code field; both feed the
same scans. Phones use the same web app (`getUserMedia` needs HTTPS or `localhost`); there is no
paired remote scanner.

- **Recognition** in the browser with the npm package `barcode-detector` (zxing-wasm), which uses
  the browser's native `BarcodeDetector` where it knows the formats. One code path for Chromium,
  Safari and Firefox; formats EAN-13, EAN-8, UPC-A and UPC-E. The `.wasm` file is bundled and
  served by the app itself (no third-party host). EAN-8 and UPC-E are recognised but not stored
  (a barcode is an EAN-13, ISBN or UPC-A, see [catalog.md](catalog.md)): they show the red frame.
- **Debounce** (`debounceFrame` in `packages/core/src/debounce.ts`, unit-tested): a code counts
  after the same value in 3 consecutive frames (about 10 frames a second). Then exactly that code
  is ignored until a different code is recognised or no code was in view for about 5 s; scanned
  again after that it is a normal scan ("already in the collection" → queue).
- **Feedback**: a short sound (muted with the speaker button, remembered per browser; a lower
  tone for an invalid code) and a coloured frame around the picture: blue while the scan is
  processed, then green = added, yellow = queue, red = invalid or error.
- **Camera selection** is remembered per browser; a remembered camera that is gone falls back to
  the default (on phones the back camera).
- The camera runs only while the page is visible and is released on a tab switch and on leaving
  the screen. Without a camera or permission the screen says so and the code field stays usable.

## Delivery

HAM-3 came in two pull requests: scans, worker, queue and the code field first, then the camera.
