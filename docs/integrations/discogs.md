# Discogs

Optional second source for records ([ADR 0107](../adr/0107-routing-by-code-and-type-candidates-instead-of-guessing.md),
[ADR 0108](../adr/0108-credentials-of-data-sources.md)). Code: `apps/server/src/integrations/discogs.ts`,
`music.ts`.

- **Interface:** search `GET https://api.discogs.com/database/search?barcode=<EAN-13>&type=release`,
  release `GET /releases/<id>`, token check `GET /oauth/identity`.
- **Access:** a personal token that an owner enters under "Datenquellen" (sent as
  `Authorization: Discogs token=…`, plus the common User-Agent). Without a token the source is
  "nicht eingerichtet" and never asked. At most 60 requests a minute for the whole server process
  (`throttles.discogs`); 429 and 503 are a failure of this source.
- **Role:** per field MusicBrainz wins and Discogs fills gaps; the cover with the highest
  resolution wins. Candidates are MusicBrainz releases. The matching Discogs release is the one
  MusicBrainz links (URL relation), else the one with the same barcode and catalogue number; if
  that is not unique either, Discogs stays empty for that release. If MusicBrainz doesn't know the
  barcode, Discogs' hits are the candidates.
- **Fields:** title and artists (`Name (2)` loses its number), label, catalogue number (first of
  several), year of the pressing, country (as Discogs writes it), format and number of discs
  (from the formats and their quantity), cover. Tracklist, genre and credits stay in the raw
  response.
- **Cover:** from `i.discogs.com` only.
- **Release ID:** the Discogs release ID is kept in the snapshot, also when MusicBrainz only links
  it and no token is set (price links, HAM-23, use it).
- **Out of scope:** importing a Discogs collection (HAM-12), marketplace prices (HAM-7, deferred).
- **Tests:** `capture/routes.test.ts` against hand-written responses in
  `integrations/fixtures/discogs/`.
- **Search without barcode:** `GET /database/search?type=release&catno=…&artist=…&release_title=…`
  (or `q=…`), at most 20 hits.
