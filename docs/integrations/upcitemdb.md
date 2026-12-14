# UPCitemdb

EAN to retail title ([ADR 0109](../adr/0109-film-data-from-a-barcode-api-and-tmdb.md)). Code:
`apps/server/src/integrations/upcitemdb.ts`, `packages/core/src/film.ts`.

- **Interface:** `GET https://api.upcitemdb.com/prod/trial/lookup?upc=<EAN-13>`; a code it doesn't
  know answers `total: 0`, an exhausted limit `429`.
- **Access:** the trial endpoint needs no key: 100 requests a day and 15 per 30 s **per IP**, shared
  by everything that runs on the instance. One process-wide throttle of one request per 2 s
  (`throttles.upcitemdb`). A `429` is a failure of this source for this lookup. On by default.
- **Fields:** from the retail title only: title, format (`dvd`, `bluray`, `uhd`; the highest one
  named), number of discs, edition name. The rest of the item (brand, offers) stays in the raw
  response.
- **Is it a film?** The title names a disc format, or the category mentions DVD, Blu-ray or movies.
  Under "Automatisch" anything else counts as "not a film"; a fixed type "Film" takes it anyway.
- **Cover:** the first retailer image, fetched by the server only from a fixed list of retailer
  hosts (`*.media-amazon.com`, `*.ssl-images-amazon.com`, `*.ebayimg.com`, `*.walmartimages.com`,
  `pisces.bbystatic.com`) and stored like any cover.
- **Tests:** `capture/routes.test.ts` and `packages/core/src/film.test.ts` (real retail titles)
  against hand-written responses in `integrations/fixtures/upcitemdb/`.
