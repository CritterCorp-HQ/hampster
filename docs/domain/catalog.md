# Catalogue

What a collection owns: its media. Decided in the refinement of HAM-1; the model is
[ADR 0103](../adr/0103-editions-and-copies.md), covers are [ADR 0104](../adr/0104-covers-in-postgresql.md),
the terms are in [`GLOSSARY.md`](../../GLOSSARY.md).

## Model

- An **edition** (`editions`) is what has a barcode and metadata: one edition of a book, one
  release of a film or a record. It belongs to a collection (the workspace).
- A **copy** (`copies`) is a physical piece of an edition. An edition in the media list has at least
  one copy; a wish is an edition with a `wishes` row and no copies (see [Wishlist](#wishlist)).
  Deleting the last copy deletes the edition, unless it is kept as a wish.
- A **cover** (`edition_covers`) is optional, one per edition.
- A **source snapshot** (`edition_snapshots`) records where an edition's data came from
  ([ADR 0105](../adr/0105-source-snapshot-and-corrected-fields.md)); **data sources**
  (`data_sources`) hold each source's switch and last outcomes per collection.
- **Collection settings** (`collection_settings`) hold what only Hampster needs per collection:
  the currency of purchase prices (default EUR).

### Media types

Fixed in code (`MEDIA_TYPES` in `packages/core/src/catalog.ts`), physical media only. Each type
has its formats and its type-specific fields (`details`, validated by `DETAILS_SCHEMAS`):

| Type              | Formats                                | Type-specific fields                                |
| ----------------- | -------------------------------------- | --------------------------------------------------- |
| Buch / Book       | hardcover, paperback, softcover, other | pages                                               |
| Film              | DVD, Blu-ray, 4K UHD, other            | edition name, running time, age rating (FSK), discs |
| Musik / Music     | LP, single/EP, CD, cassette, other     | catalogue number, country, discs, special features  |
| Sonstiges / Other | —                                      | —                                                   |

Every edition has: title (required), subtitle, creators (ordered name + role), year, format,
publisher (label for music), language (ISO 639), barcode, note and an optional sort title.

A copy has, all optional: condition (one general scale: new, like new, very good, good,
acceptable, poor; packaging and content are not graded separately), purchase date, purchase price
with its currency ([ADR 0102](../adr/0102-money-as-integer-minor-units.md)) and a note. A price
keeps the currency it was entered in when the collection's currency changes later.

Creator roles: author, translator, illustrator, editor, director, artist, other.

## Metadata from sources

HAM-2, for books by ISBN; the decisions are in
[ADR 0105](../adr/0105-source-snapshot-and-corrected-fields.md), the sources in
[DNB](../integrations/dnb.md), [Open Library](../integrations/open-library.md),
[Google Books](../integrations/google-books.md).

- **"Medium hinzufügen"** starts with an "EAN / ISBN" field (any notation). A code already in the
  collection offers "add another copy". Otherwise the sources are asked in parallel (5 s each) and
  the form opens filled, with the type set to book, the cover as a preview and a line "Daten von
  …"; failed sources give a non-blocking hint. No match, or a non-ISBN EAN, opens the form with
  only the barcode. "Ohne Daten weiter" abandons a slow lookup.
- **Merging** is per field in a fixed priority (DNB first for German-language books, then Open
  Library, then Google Books; otherwise Open Library, Google Books, DNB); the first non-empty value
  wins. The cover with the highest resolution wins. A failing source is skipped for this lookup.
- **Normalisation:** names in natural order, no catalogue artefacts in titles, "Title : Subtitle"
  split, language as ISO 639-1 where one exists, the year of this edition, the binding only when
  unambiguous, unknown roles as `other`. Filled: title, subtitle, creators, year, publisher,
  language, pages, format, cover. Blurb and series stay in the snapshot's raw responses.
- **Covers** are fetched by the server only from each source's known hosts (https, no
  credentials, at most 3 redirects, each checked), processed like an upload and never hotlinked;
  placeholders count as no cover.
- **Corrections and refresh:** "Daten aktualisieren" on the edition page (editors, with an
  ISBN barcode, or for any record) shows a dialog per differing field; uncorrected fields are preselected, fields
  the person changed (and an uploaded cover) are marked "von dir geändert" and not selected.
  Editions without a snapshot can be enriched the same way. "Alles aktuell" if nothing differs.
- **Records (HAM-5):** a non-ISBN EAN (or the type "Musik") is looked up at
  [MusicBrainz](../integrations/musicbrainz.md): title, artists, label (publisher), catalogue
  number, year of the pressing, country, format, number of discs, cover. Several releases that
  differ in what we fill are shown as candidates to pick from ([ADR 0107](../adr/0107-routing-by-code-and-type-candidates-instead-of-guessing.md));
  the snapshot keeps the release ID, and "Daten aktualisieren" uses it before the barcode.
  `POST …/lookup` takes an optional `type` and answers `found`, `ambiguous` (with `candidates`),
  `not_found` or `exists`; `POST …/lookup/release` fetches one picked release.
- **Discogs (HAM-5)** is an optional second record source, active only when an owner has entered
  a token under "Datenquellen" ([ADR 0108](../adr/0108-credentials-of-data-sources.md),
  [Discogs](../integrations/discogs.md)): MusicBrainz wins per field, Discogs fills gaps. The
  token is checked when saved (`PUT …/data-sources/:source/credentials`, `DELETE` removes it) and
  never returned, only masked.
- **Search without barcode (HAM-5, HAM-14, HAM-13):** "Medium hinzufügen" has one link "Ohne
  Barcode suchen" for all types. The panel has a type switch (Musik / Buch / Film), preset to the
  form's type, with the fields of that type, and lists at most 20 candidates
  (`POST …/lookup/search` with `type`; `POST …/lookup/release` with `type` and an optional `code`).
  Picking one fills the form, including a snapshot with the sources' IDs and, unless it has an ISBN,
  without a barcode. The capture screen stays barcode-only. In every candidate list a release
  whose ID is in a snapshot of this collection (or, for books, whose ISBN is a barcode) is marked;
  "Medium hinzufügen" and the queue then offer "Noch ein Exemplar" instead of a new edition.
  Release IDs are not unique; the barcode stays unique.
  - **Musik:** "Katalognummer" and "Künstler / Titel" (at least one). Asks MusicBrainz and, with a
    token, Discogs; one candidate per release (a Discogs hit that is the same release as a
    MusicBrainz one adds its ID to it).
  - **Film (HAM-14):** "Titel" (required) and "Jahr" (optional) go to TMDb's `search/movie`
    unfiltered; each candidate has a poster thumbnail, title, original title (if different) and
    year, no director (it would need a request per hit). Picking fetches the film by its TMDb ID and
    fills German title, director, running time, FSK and year by the rules of HAM-4; format, discs
    and edition name stay empty, the original title isn't filled, and the poster is not taken over
    as a cover (HAM-29). The snapshot keeps the TMDb ID and no barcode. A TMDb ID names the film,
    so it never marks a candidate as owned. Without a TMDb key the panel says so (owners get a link
    to "Datenquellen").
  - **Buch (HAM-13):** "Titel" (required) and "Autor" (optional) go to DNB (SRU `tit`/`per`), Open
    Library (`search.json`) and Google Books (`intitle:`/`inauthor:`) in parallel, as far as they
    are switched on. One merged list: hits with the same ISBN-13 are one candidate that collects
    all their sources' IDs, hits without ISBN stand alone; order by the sources' priority, within
    a source by its relevance. A candidate shows title, author, year, publisher, binding, pages,
    ISBN, the sources and a cover thumbnail. Picking one **with** ISBN runs the normal ISBN lookup
    (the ISBN becomes the barcode, an ISBN already in the collection offers "Noch ein Exemplar");
    **without** ISBN the edition is fetched by its source IDs (DNB number, Open Library edition
    key, Google Books volume ID), which the snapshot keeps in `releaseIds`. No cover is taken over.
- **Enriching media by hand:** "Daten aktualisieren" also works for media without barcode and
  stored IDs: it opens the search, prefilled (records: artist / title and catalogue number; films:
  title and year; books: title and author), and picking a candidate leads to the usual comparison
  dialog (ADR 0105). A book without ISBN but with stored IDs asks each source by its ID and merges
  by priority; a film with a TMDb ID asks TMDb by it.
- **Films (HAM-4):** an EAN that is no ISBN is also asked at
  [UPCitemdb](../integrations/upcitemdb.md), whose retail title is cleaned into title, format
  (DVD, Blu-ray, 4K), discs and edition name ([ADR 0109](../adr/0109-film-data-from-a-barcode-api-and-tmdb.md));
  the cover is the retailer image. The lookup type "Film" takes any retail title. When a record
  and a film source both answer, the candidates (with their family) are listed to pick from.
- **TMDb (HAM-4)** adds director, running time, FSK and the year of the German release to a film
  once an owner has entered a key ([TMDb](../integrations/tmdb.md)); the title is matched against
  the cleaned retail title, several matches become candidates, "Daten aktualisieren" uses the
  stored TMDb ID. TMDb's raw response is not stored.
- **Attribution:** the edition page permanently shows "Daten von … · abgerufen am …".
- **Settings** ("Datenquellen", owners): each source on or off (default on) with its last success
  and last error (green, yellow, red). Disabled sources are not asked.

## Wishlist

R4, HAM-6; the model is [ADR 0110](../adr/0110-wishes-as-editions-with-a-wish-row.md).

- A **wish** is an edition with a `wishes` row: priority (high, normal, low), a note and who wants
  it (a member of the collection, optional). No maximum price until the prices (HAM-7).
- An edition is owned or wished, never both. Adding the first copy (the "Gekauft" button on the
  wishlist and on the wish, a scan's "Noch ein Exemplar") deletes the wish and keeps the edition;
  the copy with its date and price is the history.
- **"Medium hinzufügen"** has the switch "Besitzen / Wünschen": the same lookup, candidates and
  form, with the wish fields instead of the copy fields. "Wunsch hinzufügen" on the wishlist starts
  in wish mode. From the capture queue the switch remembers the last choice; scans themselves have
  no target. A known code says whether the edition is owned (another copy) or on the wishlist
  ("Gekauft" adds the copy).
- **Deleting the last copy** offers "Als Wunsch behalten" next to the deletion; a wish never arises
  by itself. Deleting a wish deletes its edition.
- **The wishlist** is its own page ("Wunschliste"): search, type, format, priority and person
  filters, the most wanted first. The media list does not show wishes. In the shop the capture
  screen on the phone (the phone camera as the source) shows owned or wished for a known code.
- Wishes are shared like everything else; editors add and change them, there are no private wishes.
  `wantedBy` is checked against the collection's members.

## Rules

- **Barcodes** are stored as EAN-13 (`normalizeBarcode`): EAN-13 and ISBN-13 as they are, ISBN-10
  converted to 978…, UPC-A with a leading 0; hyphens and spaces don't matter, a wrong check digit is
  refused. A barcode is unique per collection: adding an edition with a barcode that is already
  there answers `409 barcode_exists` with the existing edition, and the UI offers to add another
  copy to it instead.
- **Sorting by title** ignores a leading German or English article ("Der Hobbit" under H,
  "The Wall" under W) and diacritics. A sort title replaces this when set ("Die Hard" under D).
  Sorting by creator uses the first creator's name, also without a leading article.
- **Search** looks at title, subtitle, creators, publisher, catalogue number, edition name and
  barcode, folded into `editions.search_text`. Every word of the query must occur, literally or as
  a similar word (a typo; PostgreSQL's `pg_trgm`, word similarity ≥ 0.5). A query that is a valid
  barcode in any notation also finds the edition with that barcode.
- **Roles**: viewers read, editors add, change and delete, owners change the collection settings.

## API

All under `/api/workspaces/:workspaceId`:

| Method and path                                                | What                                                                        |
| -------------------------------------------------------------- | --------------------------------------------------------------------------- |
| `GET /media?q=&type=&format=&sort=&page=`                      | the media list, 48 per page; `sort` is `added`, `title`, `creator`, `year`  |
| `POST /editions`                                               | `{ edition, copy }`: a new edition with its first copy                      |
| `GET`, `PUT`, `DELETE /editions/:id`                           | one edition with its copies; `PUT` replaces it; `DELETE` takes all copies   |
| `POST /editions/:id/copies`                                    | another copy; the first one ends a wish                                     |
| `PUT`, `DELETE /editions/:id/copies/:copyId`                   | change or delete a copy (`{ editionDeleted, wished }`; `?keepAsWish=true`)  |
| `GET /wishes?q=&type=&format=&priority=&wantedBy=&sort=&page=` | the wishlist, 48 per page, the most wanted first                            |
| `POST /wishes`                                                 | `{ edition, wish, snapshot? }`: a new edition as a wish                     |
| `PUT /editions/:id/wish`                                       | `{ priority, note, wantedBy }`: change the wish of an edition               |
| `PUT`, `DELETE`, `GET /editions/:id/cover`                     | upload (`{ data: base64 }`), remove, fetch (`?size=thumb`, `?v=hash`)       |
| `GET`, `PUT /collection-settings`                              | `{ currency }`                                                              |
| `POST /lookup`                                                 | `{ code }` → `exists`, `found` (values, cover, snapshot) or `not_found`     |
| `POST /editions/:id/refresh`                                   | preview: the differing fields, preselected or not, the cover, a snapshot    |
| `POST /editions/:id/refresh/apply`                             | `{ fields, snapshot, cover? }`: applies the selected, replaces the snapshot |
| `GET /data-sources`, `PUT /data-sources/:id`                   | owners: the sources with status; `{ enabled }`                              |

Covers are uploaded as base64 in JSON because the API only takes JSON bodies
([ADR 0026](../adr/0026-csrf-protection-by-origin.md)); up to 10 MB of JPEG, PNG, WebP or AVIF.

## Screens

- **Medien** (the collection's start page): table (default) or cover grid, remembered per
  browser; search, type and format filters, sort, paging. The state is in the URL. On phones the
  table is a compact list.
- **Medium hinzufügen**: the barcode lookup (see above), type, the fields of that type, cover, the first copy's details
  (collapsed). "Danach noch eins" keeps the type and starts over for the next item.
- **An edition**: cover, data and its copies; editors edit both in place.
- **Cover fotografieren** ([ADR 0112](../adr/0112-cover-correction-in-the-browser-with-opencv.md)),
  next to "Cover wählen" on an edition and in "Medium hinzufügen" (editors and owners; not in
  "Erfassen"). A dialog with the camera of "Erfassen" outlines the cover live (OpenCV.js, loaded
  only now); the shutter (button or Space) opens a review with four draggable corners, the
  straightened and levelled result, "Nochmal" and "90° drehen". The ratio snaps to square, DVD
  (0.71), Blu-ray (0.87) or book (2:3) within 5 %. On an edition "Übernehmen" uploads the JPEG
  at once, in "Medium hinzufügen" it replaces the chosen cover. It counts as a corrected cover,
  so a refresh doesn't preselect replacing it. Without OpenCV.js or a detected cover the corners
  start on the type's frame (upright; square for music).
- **Settings** of the collection: the currency, for owners.
