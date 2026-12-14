# 0103 — Editions and copies; common columns plus JSONB per media type

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Hampster catalogues media of any kind (R1), books, films and music first. Three things need a
model that fits them all:

- **Metadata and prices** belong to what has a barcode: a particular edition of a book, a
  particular release of a film or record. Two copies of the same edition share them.
- **Condition, purchase and sale** belong to the physical piece.
- **A wish** (R4) is something with metadata and a price but no physical piece yet.

The media types differ in their fields (a book has pages and a binding, a record a catalogue
number and a country, a film a running time and an age rating), and more types will come (board
games, video games), each with its data source. Lists, search, prices and the wishlist, on the
other hand, work the same for every type.

A third level, the **work** ("Fury Road" independent of DVD or 4K, a novel independent of its
editions), would answer "do we have this in any edition?". It means cataloguing like a library:
every edition has to be attached to a work, and the data sources don't deliver that reliably.

## Decision

- **Two levels.** An **edition** (`editions`, UI "Ausgabe" / "Edition") holds the metadata, the
  barcode and the cover. A **copy** (`copies`, UI "Exemplar" / "Copy") is a physical piece of an
  edition in the collection, with condition, purchase date, purchase price and a note. An edition
  without copies is a wish (HAM-6; refined by [ADR 0110](0110-wishes-as-editions-with-a-wish-row.md): it has a
  `wishes` row). No work level for now; grouping across editions comes with
  Kollektionen (R8).
- **Fixed media types in code**: book, film, music, other. Physical media only. A new type is a
  code change, usually together with its data source.
- **One `editions` table** with the columns every type shares (type, title, subtitle, sort
  title, creators, year, format, publisher/label, language, barcode, note) and a JSONB column for
  the type-specific fields. Each type has a schema in `packages/core` that validates the JSONB on
  every write; the server never stores unvalidated type data.
- **Creators** are an ordered list of name and role on the edition (JSONB), not person records.
- **Barcodes** are stored normalised as EAN-13 (ISBN-10 converted) and are unique per collection
  when set (partial unique index on `(workspace_id, barcode)`).

## Consequences

- Lists, search, sorting, prices and the wishlist are built once for all types; a new type
  needs a schema and a form, no migration.
- The database checks the shared columns, not the type-specific ones: the schemas in
  `packages/core` are the only guard, and a change to a schema that makes stored data invalid
  needs a data migration.
- Filtering or sorting by a type-specific field (e.g. the catalogue number) needs an expression
  index on the JSONB path, added when it is needed.
- Without a work level, two editions of the same film are unrelated until a Kollektion or a later
  work level joins them.
- Without person records, "Terry Pratchett" and "Pratchett, Terry" are different names; filtering
  by creator is a text search.
