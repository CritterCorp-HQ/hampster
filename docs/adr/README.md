# Architecture decision records

Short records of decisions that are hard to reverse. Format: [template.md](template.md).
Status is one of _Proposed_, _Accepted_, _Superseded by NNNN_.

## Numbering

- **0001–0099: platform** (this template). They were decided in
  [Budget Budget](https://github.com/CritterCorp-HQ/budget-budget), where the platform started, and keep
  their numbers from there, so code comments ("ADR 0024") mean the same in every app. The gaps are
  Budget Budget's domain decisions. Their context talks about budgets, bank import and YNAB: read
  _budget_ as _workspace_; the decisions themselves are what the code implements. A new platform
  decision takes the next number that is free in both the template and Budget Budget.
- **0100 and up: the app.** An app built from the template numbers its own decisions from 0100,
  so template updates never collide with them ([template.md](../template.md#numbering)).

## Platform

| #                                                   | Decision                                                           | Status   |
| --------------------------------------------------- | ------------------------------------------------------------------ | -------- |
| [0001](0001-record-architecture-decisions.md)       | Record architecture decisions                                      | Accepted |
| [0002](0002-typescript-monorepo.md)                 | TypeScript monorepo, server runs on Node type stripping            | Accepted |
| [0003](0003-postgresql.md)                          | PostgreSQL as the only datastore                                   | Accepted |
| [0007](0007-authentication-with-better-auth.md)     | Authentication with better-auth                                    | Proposed |
| [0008](0008-web-stack.md)                           | Web: React SPA with Vite, TanStack, Mantine                        | Accepted |
| [0009](0009-updates-via-updater-sidecar.md)         | Updates from the admin page via an updater sidecar                 | Accepted |
| [0018](0018-release-channels.md)                    | Releases and update channels: moving tags, notes in the image      | Accepted |
| [0019](0019-migration-path-check.md)                | Updates only with a valid migration path, rollback if DB unchanged | Accepted |
| [0021](0021-two-factor-authentication-with-totp.md) | Two-factor authentication with TOTP (optional, per user)           | Accepted |
| [0022](0022-password-rules-and-breach-check.md)     | Password rules: 12 characters, breached passwords rejected         | Accepted |
| [0023](0023-per-account-sign-in-backoff.md)         | Per-account backoff for wrong passwords                            | See 0034 |
| [0024](0024-sessions-and-user-management.md)        | Sessions, disabling and deleting users, one instance owner         | Accepted |
| [0025](0025-signed-images-and-verified-updates.md)  | Signed images, verified by the updater; pinned build inputs        | Accepted |
| [0026](0026-csrf-protection-by-origin.md)           | CSRF protection: state-changing requests only from the app origin  | Accepted |
| [0027](0027-workspace-as-isolation-boundary.md)     | The workspace is the boundary of all data                          | Accepted |
| [0033](0033-license-agpl.md)                        | License: AGPL-3.0-or-later, no CLA                                 | Accepted |
| [0034](0034-known-device-backoff.md)                | Independent password backoff for known devices                     | Accepted |
| [0035](0035-setup-token.md)                         | Require a setup token for the first account                        | Accepted |

## App

| #                                                           | Decision                                                                        | Status   |
| ----------------------------------------------------------- | ------------------------------------------------------------------------------- | -------- |
| [0100](0100-collection-is-the-workspace.md)                 | The workspace is a "Sammlung", shared by a household; groups are "Kollektionen" | Accepted |
| [0101](0101-no-reference-product.md)                        | No reference product; domain questions are decided one by one                   | Accepted |
| [0102](0102-money-as-integer-minor-units.md)                | Money as integer minor units                                                    | Accepted |
| [0103](0103-editions-and-copies.md)                         | Editions and copies; common columns plus JSONB per media type                   | Accepted |
| [0104](0104-covers-in-postgresql.md)                        | Covers stored in PostgreSQL, processed with sharp                               | Accepted |
| [0105](0105-source-snapshot-and-corrected-fields.md)        | Source snapshot and corrected fields                                            | Accepted |
| [0106](0106-capture-through-stored-scans.md)                | Capture through stored scans, processed by a background worker                  | Accepted |
| [0110](0110-wishes-as-editions-with-a-wish-row.md)          | Wishes are editions with a `wishes` row                                         | Accepted |
| [0111](0111-crittercorp-styleguide.md)                      | Hampster follows the CritterCorp styleguide                                     | Accepted |
| [0112](0112-cover-correction-in-the-browser-with-opencv.md) | Cover photos corrected in the browser with OpenCV.js                            | Accepted |
