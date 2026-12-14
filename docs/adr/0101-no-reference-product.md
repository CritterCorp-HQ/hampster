# 0101 — No reference product; domain questions are decided one by one

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Apps on this platform may name a reference product whose behaviour is the default answer for open
domain questions (Budget Budget follows YNAB). That saves a decision each time and keeps the app
consistent with something people already know.

For Hampster no product fits as a whole: the existing ones cover one kind of media (Discogs,
Goodreads), one kind per app (CLZ) or are discontinued (Delicious Library), and none covers prices,
showcases and external listings together.

## Decision

Hampster has no reference product. Open domain questions are decided one by one, during
refinement of the work item that raises them; a decision that is hard to reverse gets an ADR.
Existing products may be looked at for a single question, and the refinement notes say so.

## Consequences

- Refinement takes a bit longer: agents can't fall back on "do it like X" and ask instead.
- Decisions stay in the work item descriptions and ADRs, so the reasoning is findable later.
