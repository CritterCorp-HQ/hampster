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

| Status        | Meaning                                                                                  |
| ------------- | ---------------------------------------------------------------------------------------- |
| `waiting`     | stored, not picked up yet                                                                |
| `processing`  | being looked up                                                                          |
| `added`       | edition (with cover and source snapshot) and copy created, no confirmation               |
| `no_data`     | queue: no source knows the ISBN, a non-ISBN EAN (no sources yet), or all sources are off |
| `exists`      | queue: the barcode is already in the collection; never an automatic second copy          |
| `unreachable` | queue: every enabled source failed (or an unexpected error); may work later              |
| `resolved`    | a queue entry that was dealt with                                                        |
| `discarded`   | a queue entry that was dropped                                                           |
| `undone`      | an added scan that was taken back                                                        |

Scans still `waiting` or `processing` at server start are resumed. Finished scans (`added`,
`resolved`, `discarded`, `undone`) are deleted after 30 days; open queue entries stay.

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
| `POST /scans`             | `{ code, condition?, acquiredOn? }` → `201 { id, code }` at once           |
| `GET /scans`              | the person's own scans of the last 4 h, newest first, `allSourcesDisabled` |
| `GET /scans/queue`        | the open queue entries of the collection, oldest first, `total`            |
| `GET /scans/:id`          | one scan (the form behind "Erfassen" in the queue reads it)                |
| `POST /scans/:id/undo`    | `added` → `undone`; `{ editionDeleted }`                                   |
| `POST /scans/:id/discard` | queue entry → `discarded`                                                  |
| `POST /scans/:id/retry`   | `unreachable` → `waiting`                                                  |
| `POST /scans/:id/copy`    | `exists` → `resolved`, one more copy with the scan's defaults              |
| `POST /scans/:id/resolve` | `{ editionId }`: queue entry → `resolved` (medium added by hand)           |

A wrong state answers 409; an unknown scan or edition (or one of another collection) 404.

## Delivery

HAM-3 comes in two pull requests: first scans, worker, queue and the capture screen with the code
field (usable with a USB scanner), then the camera with recognition, debounce, sound and frame.
