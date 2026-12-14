# Documentation

| Document                                                     | What's in it                                                                 |
| ------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| [vision.md](vision.md)                                       | Why this exists, product principles, hard requirements and their status      |
| [architecture.md](architecture.md)                           | System overview, repository layout, runtime                                  |
| [platform.md](platform.md)                                   | Users, workspaces, roles, invitations: what every app gets from the template |
| [template.md](template.md)                                   | Starting an app from the template, taking template updates, numbering rules  |
| [operations/deployment.md](operations/deployment.md)         | Running Hampster with Docker                                                 |
| [operations/releasing.md](operations/releasing.md)           | Cutting releases, release notes, update channels                             |
| [development.md](development.md)                             | Local setup, commands, conventions                                           |
| [adr/](adr/)                                                 | Architecture decision records                                                |
| [domain/catalog.md](domain/catalog.md)                       | The catalogue: editions, copies, media types, barcodes, search, covers       |
| [domain/capture.md](domain/capture.md)                       | Bulk capture: scans, background worker, the queue "Zu klären"                |
| [integrations/dnb.md](integrations/dnb.md)                   | Book data from the Deutsche Nationalbibliothek (SRU)                         |
| [integrations/open-library.md](integrations/open-library.md) | Book data and covers from Open Library                                       |
| [integrations/google-books.md](integrations/google-books.md) | Book data and covers from Google Books                                       |
| [integrations/musicbrainz.md](integrations/musicbrainz.md)   | Record data and covers from MusicBrainz                                      |
| [integrations/discogs.md](integrations/discogs.md)           | Record data from Discogs (optional, token)                                   |
| [integrations/upcitemdb.md](integrations/upcitemdb.md)       | Film release data from UPCitemdb (EAN to retail title)                       |
| [integrations/tmdb.md](integrations/tmdb.md)                 | Film data from TMDb (key, matching, attribution)                             |

The app's own domain gets its documents under `domain/` (model, rules, screens) and
`integrations/` (one per external service), linked here.

Docs are part of the code: a change that alters behaviour described here updates the doc in the
same commit. Decisions that are hard to reverse get an ADR.
