# Google Books

Book data and covers by ISBN ([ADR 0105](../adr/0105-source-snapshot-and-corrected-fields.md)). Code: `apps/server/src/integrations/google-books.ts`.

- **Interface:** `GET https://www.googleapis.com/books/v1/volumes?q=isbn:<EAN-13>&maxResults=1`.
- **Access:** no key in v1. Without a key the quota is shared and can run out (`429`); that is a failure of this source for this lookup, shown in its status, and the other sources answer. A key can be added later as a setting if it becomes a problem.
- **Terms:** the data may be shown with attribution; the edition page permanently names its sources ("Daten von … · abgerufen am …").
- **Fields:** title, subtitle, authors, publisher, publication year, page count, language. No binding.
- **Cover:** `imageLinks.thumbnail`, upgraded to https and `zoom=2`, only from `books.google.com` and `books.googleusercontent.com`.
- **Tests:** `integrations/sources.test.ts`; the fixtures in `integrations/fixtures/google-books/` are written by hand in the documented format (the keyless quota was exhausted while recording), except the recorded 429 answer.
