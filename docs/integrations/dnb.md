# Deutsche Nationalbibliothek (DNB)

Book data by ISBN, first choice for German-language books ([ADR 0105](../adr/0105-source-snapshot-and-corrected-fields.md)).
Code: `apps/server/src/integrations/dnb.ts`.

- **Interface:** SRU, `GET https://services.dnb.de/sru/dnb?version=1.1&operation=searchRetrieve&query=num=<EAN-13>&recordSchema=MARC21-xml&maximumRecords=1`.
- **Access:** no key, no registration. The data is CC0. Requests carry Hampster's User-Agent.
- **Fields:** title (245 `$a` `$n` `$p`, subtitle `$b`), persons (100/700; role from `$4`/`$e`), publisher and year (264/260), language (041, else 008), pages (300 `$a`), binding (020 `$c`/`$q` of the requested ISBN: "Gb." → hardcover, "Pb." → paperback, "kart."/"Broschur" → softcover; ambiguous → empty).
- **Cleaning:** non-sorting markers (`¬Der¬`, or U+0098/U+009C in the MARC export) are removed; "Title : Subtitle" is split; names are put in natural order.
- **Cover:** `https://portal.dnb.de/opac/mvb/cover?isbn=…`, only from `portal.dnb.de`.
- **Errors:** a response with a diagnostic, an HTTP error or a timeout (5 s) is a failure of this source for this lookup; it is shown in the source's status.
- **Tests:** `integrations/sources.test.ts` against recorded responses in `integrations/fixtures/dnb/`.
- **Title search (HAM-13):** `query=tit="<title>"` (and ` and per="<author>"`) with
  `maximumRecords=20`; each record's DNB number (001) is its ID, its ISBN-13 and binding come from
  the first 020 with an ISBN-13. A hit is fetched again with `query=idn=<number>`.
