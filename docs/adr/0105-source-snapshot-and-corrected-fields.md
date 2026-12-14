# 0105 — Source snapshot and corrected fields

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

From HAM-2 on, an edition's data comes from external sources (DNB, Open Library, Google Books for
books; films and records follow with HAM-4 and HAM-5). Product principle 6 says what a person
corrected must survive: a later refresh from the sources must not silently overwrite it. Every
later source follows the same rules, so they are decided once.

Per-field "locked" flags would need a flag for every field of every media type and would be
forgotten by every code path that writes an edition.

## Decision

- Every edition fetched from sources has one **source snapshot** (`edition_snapshots`): the barcode
  that was looked up, the sources that answered, when, the **normalised merged values**
  (`SourceValues` in `packages/core/src/lookup.ts`), the **raw responses** and two cover hashes (the
  cover as the source delivered it, and as stored from it). It belongs to the edition (cascading
  delete, [ADR 0027](0027-workspace-as-isolation-boundary.md)). Changing the barcode discards it.
- A field counts as **corrected** when the edition's current value differs from the snapshot's.
  There are no per-field flags: edits made in the form before the first save count too, and no
  code path that writes an edition has to remember anything. The cover is compared by hash; an
  uploaded cover differs from the stored hash and counts as corrected.
- A **refresh** compares the edition with a fresh lookup. Fields that differ are offered;
  uncorrected ones are preselected, corrected ones are shown, marked, and not selected. A field the
  source leaves empty is never offered, so a refresh never blanks anything. A refresh replaces the
  snapshot, so what the person declined stays as it is the next time.
- An edition **without a snapshot** (made by hand, or before HAM-2) counts every filled field as
  corrected and every empty field as uncorrected: the way to enrich existing editions.
- The merge across sources is per field in a fixed priority (DNB first for German-language books,
  then Open Library, then Google Books; otherwise Open Library, Google Books, DNB): the first
  non-empty value wins. There is no response cache; the snapshot is the record.
- The lookup is stateless on the server: it returns the values, the cover and the snapshot to the
  client, which sends the snapshot back when it saves (the server accepts it only for the same
  barcode). The raw responses are kept for fields the model doesn't have yet (blurb, series).

## Consequences

- The snapshot costs some storage per edition (the raw responses, up to a few ten KB).
- Refresh is a comparison of values, so a person who changes a value back to the source's value
  has "uncorrected" it. That is intended.
- The snapshot is client-supplied on save. It can't harm anyone else's data (it belongs to the
  edition of the same collection), but it also isn't proof of what a source said.
- Each new source delivers `SourceValues`, adds its raw response and joins the priority list; the
  corrections logic stays as it is.
