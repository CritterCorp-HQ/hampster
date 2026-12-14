# 0107 — Routing by code and type, candidates instead of guessing

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

With records (HAM-5) a code no longer has one family of sources: an ISBN belongs to the book
sources, any other EAN to the record sources (films follow with HAM-4), and some items break the
rule (a CD with an ISBN). One barcode may also match several releases (reissues, countries,
formats) that differ in exactly what a collector cares about. Guessing wrongly would put the
wrong pressing into the collection unnoticed; bulk capture (ADR 0106) must still not stop.

## Decision

- **Routing.** The capture screen has a type choice under "Für alle Exemplare": `auto` (default),
  `book`, `music`, later `film`. It only lists types that have sources and is remembered per
  browser. It is stored per scan (`scans.media_type`) like the copy defaults. With `auto` an ISBN
  goes to the book sources and any other EAN to the other sources; a fixed type asks only that
  type's sources, whatever the code looks like. If nothing is found the scan is `no_data`, and
  "Erfassen" opens the form. When several families answer under `auto` (once films exist) a
  person decides in the queue; until then only one non-book family exists.
- **Candidates.** Releases that are equal in every field we would fill (label, catalogue number,
  country, year, format, discs) are merged into one candidate. Exactly one left: the edition is
  created automatically. Otherwise the scan gets the status `ambiguous` and lists at most 10
  candidates (`scans.candidates`, with the total) in the queue. Picking one creates that release
  with the scan's copy defaults. Hampster never guesses.
- **Release IDs.** The source snapshot stores the sources' own release IDs
  (`edition_snapshots.release_ids`, `{ musicbrainz: <MBID> }`). A refresh asks for these before
  the barcode, so a pressing chosen once stays the chosen one. A changed barcode still discards
  the snapshot (ADR 0105). Release IDs are not made unique; the barcode stays unique per
  collection.
- **Search without barcode.** Records without a barcode (older pressings) are found by
  catalogue number or artist / title; the snapshot then has no barcode (`edition_snapshots.barcode`
  is nullable) and a refresh uses the release IDs. A release already in the collection is
  recognised by its release ID in a snapshot, never by a uniqueness rule.
- **Rate limits.** One throttle per source in the server process, shared by all collections
  (MusicBrainz: one request a second). The 5 s timeout starts with the request, not with the
  waiting. A 429 or 503 is a failure of that source.

## Consequences

- The candidate list is one component (`candidate-list.tsx`) used by the queue, the refresh and
  "Medium hinzufügen"; the search without barcode (HAM-5, HAM-13) reuses it.
- Bulk capture of records is slower (about 1–2 s per record in the worker); acceptable because
  the worker is asynchronous.
- A new scan status (`ambiguous`) and two columns (migration `0004_music_sources`); the
  throttle is per process, so several server processes would each allow their own rate (there is
  one).
