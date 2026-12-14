# 0108 — Credentials of data sources

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Discogs (HAM-5) only answers with a personal token; later sources (eBay, …) will need keys too.
Infrastructure config belongs in the environment, but everything user-facing (credentials,
schedules, URLs) is set up in the UI and the database. A token belongs to whoever entered it, so
it is part of the collection (ADR 0027), not of the instance.

## Decision

- A **source with credentials** (`SOURCES_WITH_CREDENTIALS` in `@hampster/core`, today Discogs) is
  only asked when its collection has a credential. Without one it shows "nicht eingerichtet" in
  "Datenquellen" and is skipped, whatever its switch says.
- Owners enter it under "Datenquellen". It is **checked with a test request** before it is stored
  (rejected: `400 invalid_credentials`, source unreachable: `502`), stored **sealed with
  `SecretBox`** in `data_sources.credentials` (per collection, cascading with it) and can be
  removed again. Rotating `APP_SECRET` makes it unreadable; it has to be entered again.
- The API **never returns** a credential, only a masked hint (`••••` and the last four
  characters). It is opened only for the request to the source and never logged.
- A source's check is its own method (`MusicSource.check`), so a later integration adds a source
  to the list and implements one request; settings, storage and masking are shared.

## Consequences

- One column and one migration (`0005_source_credentials`); no new table.
- A credential is not shared between collections; two households using one Discogs account enter
  the token twice.
- The throttle is per source and process, not per token; Discogs' 60 requests a minute are
  shared by all collections of the instance.
