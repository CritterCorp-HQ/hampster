Responses of the three sources, as the integrations' tests replay them (no network in CI).

- `dnb/*.xml`, `open-library/*.json`: recorded from the live services on 2026-12-14.
- `google-books/*.json`, `open-library/not-found.json`, `dnb/not-found.xml`: written by hand in the documented response format, except `429.json`,
  which is the live answer for an exhausted keyless quota. Replace them with recordings when the
  quota allows.
