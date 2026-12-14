# MusicBrainz

Record data and covers by barcode ([ADR 0105](../adr/0105-source-snapshot-and-corrected-fields.md),
[ADR 0107](../adr/0107-routing-by-code-and-type-candidates-instead-of-guessing.md)). Code:
`apps/server/src/integrations/musicbrainz.ts`, `music.ts`, `throttle.ts`.

- **Interface:** search `GET https://musicbrainz.org/ws/2/release?query=barcode:<EAN-13>&fmt=json&limit=25`
  (an EAN with a leading zero also searches the UPC-A form), one release
  `GET /ws/2/release/<MBID>?inc=artist-credits+labels+media+release-groups+url-rels&fmt=json`; a Discogs URL relation gives the Discogs release ID.
- **Access:** no key, always on (switchable per collection). Every request sends the User-Agent
  with contact information MusicBrainz requires. At most **one request a second** for the whole
  server process (`throttles.musicbrainz`); the 5 s timeout starts when the request is sent.
- **Fields:** title, artists (role `artist`, in order), label (as publisher), catalogue number
  (`[none]` counts as empty), year of this release, country (`XW` Worldwide, `XE` Europe, else the
  ISO code), format (`lp`, `single` for singles and EPs, `cd`, `cassette`, else `other`), number
  of discs. Tracklist and genre stay out.
- **Candidates:** every release of the search; releases equal in all filled fields except the ID
  are merged. The release ID (MBID) is kept in the snapshot.
- **Cover:** Cover Art Archive `https://coverartarchive.org/release/<MBID>/front-500`, redirects to
  `*.archive.org` within the allowed hosts.
- **Errors:** HTTP error (429 and 503 included), timeout or an unparsable response is a failure of
  this source for this lookup.
- **Tests:** `integrations/sources.test.ts`, `throttle.test.ts` and `capture/routes.test.ts`
  against the (hand-written) responses in `integrations/fixtures/musicbrainz/`.
- **Search without barcode:** `GET /ws/2/release?query=catno:"…" AND artist:"…" AND release:"…"`
  (`Artist / Title` is split at `/` or `-`, else the words are looked for in title and
  artist), at most 20 hits.
