# TMDb

Film data by title ([ADR 0109](../adr/0109-film-data-from-a-barcode-api-and-tmdb.md),
[ADR 0108](../adr/0108-credentials-of-data-sources.md)). Code: `apps/server/src/integrations/tmdb.ts`,
`film.ts`.

- **Interface:** `GET https://api.themoviedb.org/3/search/movie?query=<cleaned title>&language=de-DE`,
  `GET /3/movie/<id>?append_to_response=credits,release_dates&language=de-DE`, key check
  `GET /3/configuration`.
- **Access:** a personal API key (v3 key, or a v4 read token which is sent as a bearer token) that an
  owner enters under "Datenquellen"; checked when saved, stored sealed, masked. Without a key the
  source is "nicht eingerichtet" and never asked. A modest throttle (`throttles.tmdb`, 4 requests a
  second); 429 and 503 are a failure of this source.
- **Matching:** the barcode API's cleaned title is searched; the results whose title or original
  title equals it (folded, punctuation and "&"/"und"/"and" ignored) are the matches. One match: the
  edition is created automatically. Several: the scan is `ambiguous` with film candidates (poster,
  title, year, director); in "Medium hinzufügen" the form already holds the retail title's values
  and "Keiner davon" keeps them. No match, no key or a failing TMDb: the edition is created from the
  retail title alone.
- **Fields:** director (role `director`), running time, German FSK (`release_dates` for DE, only
  0/6/12/16/18), year (the German physical release if there is one, else the film's). Title, edition
  name, format and discs stay those of the retail title. Cast, genre and original title are not
  filled.
- **Title search (HAM-14):** "Ohne Barcode suchen" with type film sends the typed title (and `year`)
  to `search/movie` and lists TMDb's first 20 hits as TMDb ranks them, without the exact-title
  filter of the barcode path; poster thumbnails are TMDb's `w185` images, shown by the browser in
  the list only. Picking one asks `movie/<id>` and fills German title, director, running time, FSK
  and year, but takes no poster as a cover. Without a key the search says so.
- **Cover:** the retailer image comes first; TMDb's poster (`image.tmdb.org`) only if there is none.
  Fetched and stored by the server, never hotlinked.
- **Snapshot:** stores the TMDb ID and the merged values, **not** TMDb's raw response (its caching
  rule). A refresh asks TMDb by the stored ID and only without one searches by title. The ID names
  the film, not the release, so it never makes a candidate "already in the collection".
- **Terms:** TMDb forbids caching its content for more than six months and using it as an image
  host. Our reading: what a household takes over into its edition is its own catalogue data, shown,
  confirmed and correctable; the remaining risk is that TMDb reads the rule more strictly. The
  required notice ("This product uses the TMDB API but is not endorsed or certified by TMDB.") and
  the logo are shown under "Datenquellen"; the edition page names "TMDb" among its sources.
- **Tests:** `capture/routes.test.ts` against hand-written responses in
  `integrations/fixtures/tmdb/`.
