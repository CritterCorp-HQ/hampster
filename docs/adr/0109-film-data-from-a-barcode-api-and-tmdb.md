# 0109 — Film data from a barcode API and TMDb

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Films on DVD, Blu-ray or 4K carry an EAN that film databases don't know. Research (2026-12-14, with
two German Blu-rays) found no free source with an API that returns German release data by EAN:
OFDb has the best data but no API, its terms forbid reuse without written consent and its
`robots.txt` blocks the search; Blu-ray.com has no API and scraping it is a grey area; Amazon's
Creators API needs sales; OMDb, Wikidata (GTIN on works, not releases), Open EAN DB, Trakt and
JustWatch don't help. Paid barcode APIs are a separate work item (HAM-15).

## Decision

- Film data comes from a **chain**: a barcode API turns the EAN into a retail title, TMDb turns
  the cleaned title into film data (director, running time, FSK, German release date, poster).
- **UPCitemdb** (trial endpoint, no key, 100 requests a day, 15 per 30 s) is the barcode API and
  is on by default. Its retail title is taken apart by a pure function (`cleanRetailTitle` in
  `@hampster/core`): the highest format named, the number of discs, the edition name (Steelbook,
  Mediabook, Limited / Collector's / Special Edition, Director's Cut, Extended, …) and the title
  that is left. Format, discs and edition name become fields of the edition; the title is what
  TMDb is searched with.
- A barcode API answers for every product. Under "Automatisch" its answer counts as a **film**
  only if the retail title names a disc format or its category says DVD, Blu-ray or movies;
  otherwise the family didn't answer. A fixed type "Film" takes any title.
- Under "Automatisch" an EAN that is not an ISBN asks the record and the film sources; if both
  families answer (a concert DVD that MusicBrainz knows) the scan is `ambiguous` and the person
  decides ([ADR 0107](0107-routing-by-code-and-type-candidates-instead-of-guessing.md)); the
  candidates carry their family.
- **One EAN is one edition** ([ADR 0103](0103-editions-and-copies.md)): Steelbook, director's cut
  and 4K are separate editions with their own EAN, the variant goes into `details.editionName`.
  There is no work level.
- **TMDb** (second part of HAM-4) needs a personal key per collection and uses the source
  credentials of [ADR 0108](0108-credentials-of-data-sources.md); without a key it is "nicht
  eingerichtet". TMDb forbids caching its content for more than six months and using it as an
  image host. Our reading: values a household takes over into its edition are its own catalogue
  data, shown, confirmed and correctable. The snapshot stores TMDb's ID and the merged values but
  **not TMDb's raw response**; UPCitemdb's raw response is kept.
- **OFDb** is not used; asking the operator for permission or an official endpoint is HAM-17.

## Consequences

- A film is created even when TMDb knows nothing or has no key: from the cleaned retail title.
  Director, running time and FSK describe the film, not this release, and may be off for extended
  cuts; corrections survive a refresh (ADR 0105).
- UPCitemdb's per-IP limit is shared by everything on the instance; one throttle of one request
  per 2 s protects it, and the daily limit shows as a failure of that source (`429`).
- Cover images of the barcode API come from retailer hosts; the server fetches them only from an
  allow-list of those hosts.
