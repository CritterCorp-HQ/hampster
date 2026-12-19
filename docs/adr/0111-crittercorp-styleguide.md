# 0111 — Hampster follows the CritterCorp styleguide

- **Status:** Accepted
- **Date:** 2026-12-19

## Context

[ADR 0008](0008-web-stack.md) chose Mantine. The [CritterCorp styleguide](https://styleguide.crittercorp.app)
now supplies a common Mantine theme, interaction rules and voice for the suite.

## Decision

Pin `@crittercorp/brand` exactly. Import its fonts and styles after Mantine's CSS and pass
`themeFor("hampster")` and `cssVariablesResolver` to the provider. Keep theme changes upstream.
Ink is primary on paper. Hampster's pink accent (#FC71A8) highlights selections and illustration
fields. Use the shared tokens for layout rules, pill navigation and the lift on interactive cards.

Use success, warning, danger and info for status. Pair status colours with ink icons and text.
Keep error copy in ink and reserve red action buttons for destructive confirmations.
Validate forms on submit. Address the reader as “du” in German.

## Consequences

The provider and HTML force light mode. Users who chose a dark system appearance lose automatic
dark mode because the shared palette defines only light. Inter and Inter Tight ship with the
app and load from its own origin. Updating the theme requires a package bump and visual review.
The logo, icons and six decorative scenes use the suite’s hamster character. The adjacent
Markdown files in `apps/web/src/assets/illustrations/` and `apps/web/public/icons.md` record
the reference images, generation prompts and post-processing. Scene copy carries the message,
so illustrations have empty alt text.
