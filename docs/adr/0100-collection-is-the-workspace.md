# 0100 — The workspace is a "Sammlung", shared by a household; groups are "Kollektionen"

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

The template's workspace ([ADR 0027](0027-workspace-as-isolation-boundary.md)) needs a name in
Hampster's UI, and it has to be decided whether people share one at all; if nobody does, the
template offers a single-person mode (a workspace created on first sign-in, the switcher hidden).

The media at home usually belong to the household, not to one person: the shelf is shared, and
so are the wishlist and what is for sale.

The obvious word for the workspace, _Sammlung_, is also the obvious word for a group of related
media such as "Discworld novels" or "Mad Max" (requirement R8). One of them needs another word.

## Decision

- A workspace is called **Sammlung** in German and **Collection** in English. Code, tables and
  API keep the word `workspace`.
- Collections are **shared**: a household works in one collection, with the platform's roles and
  invitations. No single-person mode.
- A group of related media (R8) is called **Kollektion** in German and **Set** in English. The code
  term is settled when the area is designed; it must not be `collection`.

The terms are kept in [`GLOSSARY.md`](../../GLOSSARY.md).

## Consequences

- The platform's workspace screens work as they are; only their texts say "Sammlung".
- _Sammlung_ and _Kollektion_ are close: the UI must never use one for the other, and English
  texts must not call a set a "collection".
- Someone who wants to keep their own media apart from the household's creates a second
  collection; moving items between collections is not possible unless it is built.
