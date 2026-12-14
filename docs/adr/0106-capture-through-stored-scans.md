# 0106 — Capture through stored scans

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Bulk capture (R3, HAM-3) means holding item after item in front of the camera, or typing codes
from a USB scanner, without waiting for each one. A lookup asks up to three external sources and
takes seconds; some items need a decision (no data, already in the collection, sources down), and
that must never stop the next scan (product principle 5). 50 books in a row must not trigger the
sources' rate limits.

## Decision

- Every recognised or typed code is first stored as a **scan** (`scans`, belongs to the collection
  with a cascading foreign key, [ADR 0027](0027-workspace-as-isolation-boundary.md)): person,
  time, normalised code, the copy defaults of that moment, status and result. `POST …/scans`
  answers at once; the camera or the code field never waits.
- An **in-process background worker** processes scans oldest first, at most 2 at a time. Scans of
  the same code in the same collection are processed one after another, so the second sees the
  edition the first created (no race on the unique barcode). Scans that were `waiting` or
  `processing` at server start are resumed. There is no queue service, no second process.
- The client **polls** about once a second while it has open scans; no SSE or WebSockets.
- There is **no session entity**. The "last scans" are the person's own scans of the last four
  hours; after a longer pause the list starts empty.
- Outcome per scan: an ISBN with data creates the edition (with cover and source snapshot as in
  [ADR 0105](0105-source-snapshot-and-corrected-fields.md)) and a copy with the defaults, without
  confirmation. Everything that needs a decision becomes a queue entry ("Zu klären") instead of a
  guess: **no data** (no source knows the ISBN, a non-ISBN EAN, all sources switched off),
  **already in the collection** (never an automatic second copy) and **sources unreachable** (all
  of them failed; kept apart because it may work later). No placeholder editions are created.
- **Undo** deletes the copy the scan created, and the edition too if that scan created it and it
  has no other copies. There is no time limit while the scan is listed.
- **Retention**: scans that reached a final state (added, resolved, discarded, undone) are deleted
  after 30 days; open queue entries stay until someone decides. There is no permanent scan
  history: the source snapshot records where an edition came from.
- Capturing and resolving the queue are for editors and owners; the queue shows the whole
  collection, the list of last scans only the person's own.

## Consequences

- The capture screen stays responsive regardless of source latency, and a reload or a server
  restart loses no scan.
- A collection with several people capturing at once still goes through one worker; the limit of
  2 keeps the sources' rate limits in view at the price of a slower tail for very large batches.
- The worker lives in the server process. Running several server processes would need claiming
  with row locks; today there is exactly one.
- A scan stored for a barcode that is meanwhile added by hand ends in the queue as "already in the
  collection"; that is the safe direction.
