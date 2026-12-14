# 0110 — Wishes are editions with a `wishes` row

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

The wishlist (R4, HAM-6) holds things the household would like to have: found through the same
metadata sources as owned items, with the same metadata and cover, and moved into the collection
once bought. [ADR 0103](0103-editions-and-copies.md) said "an edition without copies is a wish".
Two things don't fit that sentence alone: a wish has fields of its own (priority, who wants it, a
note), and an edition without copies must not appear by accident (the last copy was sold, a
deletion went wrong) as a wish.

## Decision

- A **wish** is an edition with a row in `wishes` (one to one with `editions`, `edition_id` is the
  primary key, cascading). The wishlist is `wishes`, not "editions without copies". The media list
  still shows only editions with copies.
- `wishes` holds a **priority** (`high`, `normal`, `low`), a **note** and **`wanted_by`**, a user
  who is a member of the collection (set to null if the user is deleted; the API checks the
  membership on every write). The maximum price waits for the prices (HAM-7); "wanted edition or
  format" is the edition itself.
- An edition is **owned or wished, not both**: adding a copy (the "Gekauft" button, "Weiteres
  Exemplar", a scan's "Noch ein Exemplar") deletes the wish in the same transaction and keeps the
  edition with its metadata, cover and snapshot. The copy with its date and price is the history;
  there is no separate wish history. Wanting a further copy of an owned edition is out of scope.
- **Deleting the last copy** deletes the edition as before. Only the explicit "Als Wunsch
  behalten" (`?keepAsWish=true`) turns the edition into a wish with the default priority. A wish
  never arises by itself.
- The barcode stays **unique per collection** across owned and wished editions; looking up a known
  code answers `exists` with the number of copies (0 means wished).
- Wishes are shared like everything else in the collection: editors add, change and delete, viewers
  read, there are no private wishes.

## Consequences

- No status column on `editions`, no second edition table: lists, search, covers, the lookup and
  the refresh work for wishes unchanged.
- Code that adds a copy has to go through `insertCopy`, or the wish stays behind on an owned
  edition. The wish routes and the list queries tolerate such a row, but it shows up on both lists.
- Deleting the user who wanted something keeps the wish and forgets the person.
