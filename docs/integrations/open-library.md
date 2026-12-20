# Open Library

Book data and covers by ISBN ([ADR 0105](../adr/0105-source-snapshot-and-corrected-fields.md)). Code: `apps/server/src/integrations/open-library.ts`.

- **Interface:** `GET https://openlibrary.org/api/books?bibkeys=ISBN:<EAN-13>&format=json&jscmd=details`.
- **Access:** no key. The data is CC0. Open Library asks for a User-Agent with contact information; every request sends `Hampster/0.1 (+repository URL; contact e-mail)`.
- **Fields:** title, subtitle, authors and contributors (when the edition record has them), publisher, publication year, number of pages, language (only a single one), binding (`physical_format`).
- **Cover:** `https://covers.openlibrary.org/b/isbn/<ISBN>-L.jpg?default=false` (a 404 instead of a 1×1 pixel placeholder); redirects to `*.archive.org` are followed, hop by hop, within the allowed hosts.
- **Errors:** HTTP error, timeout or an unparsable response is a failure of this source for this lookup.
- **Tests:** `integrations/sources.test.ts` against recorded responses in `integrations/fixtures/open-library/`.
- **Title search (HAM-13):** `GET https://openlibrary.org/search.json?title=<title>&author=<author>&limit=20&fields=…`
  returns works; each hit's ID is the key of its cover edition (else its first edition), a work
  without an edition key is left out. A hit is fetched again with `api/books?bibkeys=OLID:<key>`.
  The cover thumbnail in the list is `covers.openlibrary.org/b/id/<cover_i>-S.jpg`.
