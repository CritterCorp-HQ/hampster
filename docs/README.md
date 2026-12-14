# Documentation

| Document                                             | What's in it                                                                 |
| ---------------------------------------------------- | ---------------------------------------------------------------------------- |
| [vision.md](vision.md)                               | Why this exists, product principles, hard requirements and their status      |
| [architecture.md](architecture.md)                   | System overview, repository layout, runtime                                  |
| [platform.md](platform.md)                           | Users, workspaces, roles, invitations: what every app gets from the template |
| [template.md](template.md)                           | Starting an app from the template, taking template updates, numbering rules  |
| [operations/deployment.md](operations/deployment.md) | Running Hampster with Docker                                                 |
| [operations/releasing.md](operations/releasing.md)   | Cutting releases, release notes, update channels                             |
| [development.md](development.md)                     | Local setup, commands, conventions                                           |
| [adr/](adr/)                                         | Architecture decision records                                                |
| [domain/catalog.md](domain/catalog.md)               | The catalogue: editions, copies, media types, barcodes, search, covers       |

The app's own domain gets its documents under `domain/` (model, rules, screens) and
`integrations/` (one per external service), linked here.

Docs are part of the code: a change that alters behaviour described here updates the doc in the
same commit. Decisions that are hard to reverse get an ADR.
