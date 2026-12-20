Responses of the three sources, as the integrations' tests replay them (no network in CI).

- `dnb/*.xml`, `open-library/*.json`: recorded from the live services on 2026-12-14.
- `google-books/*.json`, `open-library/not-found.json`, `dnb/not-found.xml`: written by hand in the documented response format, except `429.json`,
  which is the live answer for an exhausted keyless quota. Replace them with recordings when the
  quota allows.
- `musicbrainz/*.json`: written by hand in the documented response format (a search result per
  barcode, `release/<mbid>.json` per release lookup); the releases are made up. `<barcode>.json`:
  one release (`6025479247712`), two that differ (`0946382416216`), two equal in every field we
  fill (`7243855229254`).
- `discogs/*.json`: written by hand in the documented format as well (a search per barcode,
  `release/<id>.json`). `4011222330017`, `…24`, `…31` (see `capture/routes.test.ts`): MusicBrainz knows
  the release but not country and discs, which Discogs fills; two Discogs releases with the same
  catalogue number, so none is used; only Discogs knows the barcode.
- `upcitemdb/*.json`: hand-written in the documented format; the titles of the two real German
  Blu-rays (`4042564196405`, `5051890288202`) are as UPCitemdb lists them, the others are made up
  (`4011222330048`: a CD, `…55`: a concert DVD that MusicBrainz knows too).
- `tmdb/*.json`: hand-written in the documented format (search, `movie/<id>.json` with credits and
  German release dates); `Dune` has two exact title matches (1984 and 2021), `Stan & Ollie` one.
- Title search (HAM-13, HAM-14), all hand-written: `dnb/search-ring.xml` (two records, one with
  ISBN `9783608939811` that Google Books knows too, one without) and `dnb/idn-450000001.xml` (that
  one by its DNB number), `open-library/search-ring.json` (one edition, one doc without an edition
  key) and `open-library/edition-OL7353617M.json`, `google-books/search-ring.json` (two volumes)
  and `google-books/volume-gbRing2.json`. The film search reuses `tmdb/search-dune.json`.
