# 0104 — Covers stored in PostgreSQL, processed with sharp

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Every edition can have a cover: uploaded by hand (a phone photo) and, from HAM-2 on, fetched from
the metadata sources. A collection of a few thousand editions has a few thousand covers.

The platform runs as one app container plus PostgreSQL (P1). The app container has no volume,
and the backup before every update is a database dump (P2). Linking to the sources' images
instead of storing them breaks when a source removes them and makes every visitor of a public
showcase (R6) send requests to third parties.

## Decision

- Covers are stored in PostgreSQL (`bytea`), in a table of their own next to `editions`, so that
  lists don't load image data.
- They are processed on the server with `sharp`: a WebP of at most 600 px on the longer side and
  a 120 px thumbnail for lists. The original is not kept.
- Uploads are accepted up to 10 MB as JPEG, PNG, WebP or AVIF. HEIC is not: `sharp`'s prebuilt
  binaries leave it out for patent reasons, and iPhones convert photos to JPEG when a browser
  uploads them. Covers from sources go through the same processing; Hampster never
  hotlinks images.
- The API serves covers with a content-derived `ETag` and long cache lifetimes, so browsers fetch
  each one once.

## Consequences

- Backups, restores and the update rollback include the covers without any extra step.
- The database grows by roughly 50–80 KB per edition (some hundred MB for a large collection);
  dumps get bigger and slower accordingly.
- `sharp` is a native dependency. It ships prebuilt binaries for `linux-musl` x64 and arm64 (the
  `node:alpine` image); a platform without them would need a build toolchain.
- Re-processing at another size later needs the sources again (or uses the 600 px version), since
  the original is not kept.
