# Vision

## The problem

A household's books, films and records are worth knowing about: what we have, what it is worth,
what we still want, and what we would sell. Keeping that list by hand doesn't survive the first
shelf. The tools that exist each cover a part: Discogs and Goodreads one kind of media each, CLZ
one app and subscription per kind, Delicious Library (scanning with the laptop camera) is
discontinued. None of them combines the catalogue with current new and used prices, a wishlist
and a page that shows what is for sale.

Hampster is the self-hosted place for all of it: capture a whole shelf by holding one item after
the other in front of the camera, let the data come from sources, and always know what the
collection is worth.

## Product principles

1. **Feels like software, not like a database.** Every screen is designed around a task, not
   around an entity. Sensible defaults, few required fields, keyboard-friendly, fast.
2. **Everything is configurable in the UI.** Environment variables are for infrastructure
   (database, URL, secrets) only. Integrations, schedules and monitoring are set up — and
   repaired — in the app.
3. **Shared by design.** What a person creates belongs to a workspace that others can be invited
   to, with roles. In Hampster a workspace is a _Sammlung_ (collection), shared by a household
   ([ADR 0100](adr/0100-collection-is-the-workspace.md)).
4. **Self-hosting is boring.** One `docker compose up`, updates from the System page, backups
   before every update, signed images.
5. **Capturing is fast.** Cataloguing is mostly done in bulk: items held up to the camera one after
   the other are added without a click each. Whatever needs a decision (no match, several
   matches) waits in a queue instead of stopping the next scan.
6. **Data comes from sources, not from typing.** Metadata and prices are fetched; typing is the
   fallback. What a person corrected stays corrected when the source is asked again.
7. **Nothing is public by accident.** Only what is put into a showcase on purpose can be seen
   without an account.

## Hard requirements

These are non-negotiable. They don't all have to exist on day one, but no decision may make them
impossible. Status is updated as work lands.

### Platform (from the template)

| ID  | Requirement                                                                           | Status                                        | Where                                                               |
| --- | ------------------------------------------------------------------------------------- | --------------------------------------------- | ------------------------------------------------------------------- |
| P1  | Runs in Docker, one container plus PostgreSQL.                                        | Images on GHCR, releases with update channels | [deployment.md](operations/deployment.md)                           |
| P2  | Updates from the UI, with a database backup first and no unsafe migration path.       | Updater sidecar, migration path check         | [ADR 0009](adr/0009-updates-via-updater-sidecar.md)                 |
| P3  | Only images built by this repository's CI are installed.                              | Keyless signatures, verified by the updater   | [ADR 0025](adr/0025-signed-images-and-verified-updates.md)          |
| P4  | Several people share a workspace, with roles; new people join by invitation only.     | Workspaces, members, roles, invitations       | [platform.md](platform.md)                                          |
| P5  | Accounts are protected: strong passwords, optional TOTP, backoff, session management. | ADRs 0021–0024                                | [architecture.md](architecture.md#authentication-and-authorization) |
| P6  | German and English UI, German first.                                                  | i18n with typed keys                          | [development.md](development.md#conventions)                        |

### The app

R1–R4 are the core of 1.0; R5 is deferred, R6–R8 come after it.

| ID  | Requirement                                                                                                                                                                          | Status                                                   | Where                                                                                       |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| R1  | Any kind of media can be catalogued, not only books, films and records; those three come first.                                                                                      | Books, films, music, other; editions and copies (HAM-1)  | [catalog.md](domain/catalog.md)                                                             |
| R2  | Metadata comes automatically from external sources, per media type; sources for more types can be added later.                                                                       | Books by ISBN (HAM-2); films and records open            | [integrations/](integrations/dnb.md), [catalog.md](domain/catalog.md#metadata-from-sources) |
| R3  | Barcode capture with the laptop camera, made for bulk: items held up one after the other are recognised and added in quick succession.                                               | Camera, code field, queue (HAM-3)                        | [capture.md](domain/capture.md)                                                             |
| R4  | A wishlist of things we would like to have.                                                                                                                                          | Priority, who wants it, note; bought in one step (HAM-6) | [catalog.md](domain/catalog.md#wishlist)                                                    |
| R5  | Current new and used value for the collection and the wishlist, from price comparison sites and marketplaces (eBay, Kleinanzeigen, …).                                               | Deferred (HAM-7); instead HAM-21, HAM-22, HAM-23         |                                                                                             |
| R6  | Public showcases: pages without sign-in that show what is for sale, with asking price and condition, to be linked from anywhere. Contact happens elsewhere (e.g. Mastodon).          | Open                                                     |                                                                                             |
| R7  | For an item for sale, record where it is listed (eBay, Kleinanzeigen, BoardGameGeek, …); integrations where they make sense, e.g. noticing that a Kleinanzeigen listing has expired. | Open                                                     |                                                                                             |
| R8  | Kollektionen (sets) such as "Discworld novels" or "Mad Max": created from data sources where they exist, otherwise maintained by hand.                                               | Open                                                     |                                                                                             |

## Ideas

- _(open — collect here; not yet requirements)_

## Non-goals (for now)

- Selling through Hampster: no cart, checkout or payment. A showcase ends in "get in touch".
- Hosting the app as a service for others.
- Native mobile apps. The web app must work well on phones instead.
