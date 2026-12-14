# 0102 — Money as integer minor units

- **Status:** Accepted
- **Date:** 2026-12-14

## Context

Hampster handles prices: new and used values from price comparison sites and marketplaces (R5)
and the asking prices in showcases (R6). Floating point can't represent most decimal amounts
exactly (`0.1 + 0.2 !== 0.3`), and sources deliver prices as decimal strings in various formats.

Budget Budget solved this in its ADR 0004; the template left it out because no app needed it yet
([template.md](../template.md#not-in-the-template)).

## Decision

As in Budget Budget's ADR 0004, taken over with its helpers (`packages/core/src/money.ts`):

- All amounts are integers in the currency's minor unit (cents for EUR), stored together with
  their currency.
- Database: `bigint`. JavaScript: `number`, checked with `Number.isSafeInteger`. JSON carries plain
  integers.
- Decimal strings are parsed digit by digit (`parseDecimal`), never via `parseFloat`. The
  minor-unit exponent comes from `Intl` (EUR 2, JPY 0).
- Formatting for display happens only at the edge (`formatMoney`).

## Consequences

- Arithmetic is exact. Averages over several offers need an explicit rounding rule at the call
  site.
- Prices in other currencies are kept as they are; converting them for a total needs exchange
  rates, which is a separate decision.
- If a second app needs money, the helpers move into the template (and this ADR becomes the
  platform's 0004).
