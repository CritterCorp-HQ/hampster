/**
 * Deutsche Nationalbibliothek, SRU interface (docs/integrations/dnb.md): MARC 21 XML for an ISBN.
 * No key; the data is CC0.
 */
import {
  type BookHit,
  bindingFormat,
  cleanTitle,
  creatorRole,
  emptyValues,
  languageCode,
  MAX_SEARCH_CANDIDATES,
  naturalName,
  normalizeBarcode,
} from "@hampster/core";
import {
  type BookQuery,
  type BookSource,
  getText,
  SourceError,
  type SourceResult,
} from "./types.ts";

interface Field {
  tag: string;
  subfields: { code: string; text: string }[];
}

interface MarcRecord {
  fields: Field[];
  language008: string | null;
  /** The record's DNB number (001). */
  idn: string | null;
}

const decode = (text: string) =>
  text
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => String.fromCodePoint(Number.parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&amp;/g, "&");

/** The MARC records of an SRU response; a small reader for this one response shape. */
export function marcRecords(xml: string): MarcRecord[] {
  const records: MarcRecord[] = [];
  for (const record of xml.matchAll(
    /<(?:\w+:)?record\b[^>]*type="Bibliographic"[^>]*>([\s\S]*?)<\/(?:\w+:)?record>/g,
  )) {
    const body = record[1] ?? "";
    const fields: Field[] = [];
    for (const match of body.matchAll(
      /<(?:\w+:)?datafield\b[^>]*\btag="(\d{3})"[^>]*>([\s\S]*?)<\/(?:\w+:)?datafield>/g,
    )) {
      const subfields = [
        ...(match[2] ?? "").matchAll(
          /<(?:\w+:)?subfield\b[^>]*\bcode="(.)"[^>]*>([\s\S]*?)<\/(?:\w+:)?subfield>/g,
        ),
      ].map((sub) => ({ code: sub[1] as string, text: decode((sub[2] as string).trim()) }));
      fields.push({ tag: match[1] as string, subfields });
    }
    const control = (tag: string) =>
      new RegExp(`<(?:\\w+:)?controlfield\\b[^>]*\\btag="${tag}"[^>]*>([^<]*)<`).exec(body)?.[1];
    const control008 = control("008");
    records.push({
      fields,
      language008: control008 && control008.length >= 38 ? control008.slice(35, 38) : null,
      idn: control("001")?.trim() || null,
    });
  }
  return records;
}

/** The first MARC record's data fields. */
export const marcFields = (xml: string) => marcRecords(xml)[0] ?? null;

const sub = (field: Field | undefined, code: string) =>
  field?.subfields.find((s) => s.code === code)?.text;

function valuesOfRecord(record: MarcRecord) {
  const { fields } = record;
  const first = (tag: string) => fields.find((f) => f.tag === tag);
  const all = (tag: string) => fields.filter((f) => f.tag === tag);

  const values = emptyValues();
  const t245 = first("245");
  const titleParts = [sub(t245, "a"), sub(t245, "n"), sub(t245, "p")].filter(Boolean).join(" ");
  const { title, subtitle } = cleanTitle(titleParts, sub(t245, "b"));
  values.title = title;
  values.subtitle = subtitle;

  // Persons: main entry (100) and added entries (700), in record order.
  for (const field of [...all("100"), ...all("700")]) {
    const name = sub(field, "a");
    if (!name) continue;
    const role = creatorRole(sub(field, "4") ?? sub(field, "e"));
    const natural = naturalName(name);
    if (natural && !values.creators.some((c) => c.name === natural && c.role === role))
      values.creators.push({ name: natural, role });
  }

  const imprint = first("264") ?? first("260");
  values.publisher = sub(imprint, "b")?.replace(/[,;:\s]+$/, "") || null;
  const year = /\b(\d{4})\b/.exec(sub(imprint, "c") ?? "")?.[1];
  values.year = year ? Number(year) : null;

  values.language = languageCode(sub(first("041"), "a") ?? record.language008);
  const pages = /(\d+)\s*(?:S\.|Seiten|p\b|pages)/i.exec(sub(first("300"), "a") ?? "")?.[1];
  values.pages = pages ? Number(pages) : null;
  return values;
}

export function parseDnb(xml: string): SourceResult | null {
  if (/<(?:\w+:)?diagnostic\b/.test(xml)) throw new SourceError("Invalid response");
  const record = marcRecords(xml)[0];
  if (!record) return null;
  // The binding sits in the 020 field of the requested ISBN: `bindingOf`, set by the lookup.
  return { values: valuesOfRecord(record), coverUrls: [], raw: xml };
}

/** The first ISBN-13 of a record (020 `$a`) and the binding its field names. */
function isbnOf(record: MarcRecord): { isbn: string; binding: string | null } | null {
  for (const field of record.fields.filter((f) => f.tag === "020")) {
    const isbn = normalizeBarcode(sub(field, "a") ?? "");
    if (isbn && /^97[89]/.test(isbn))
      return {
        isbn,
        binding: bindingFormat([sub(field, "c"), sub(field, "q")].filter(Boolean).join(" ")),
      };
  }
  return null;
}

/** The editions of a title search response (HAM-13): `ids.dnb` is the DNB number. */
export function parseDnbSearch(xml: string): BookHit[] {
  if (/<(?:\w+:)?diagnostic\b/.test(xml)) throw new SourceError("Invalid response");
  return marcRecords(xml).flatMap((record) => {
    if (!record.idn) return [];
    const values = valuesOfRecord(record);
    if (!values.title) return [];
    const isbn = isbnOf(record);
    values.format = isbn?.binding ?? null;
    return [
      {
        ids: { dnb: record.idn },
        values,
        isbn: isbn?.isbn ?? null,
        coverUrl: isbn ? `https://portal.dnb.de/opac/mvb/cover?isbn=${isbn.isbn}` : null,
      },
    ];
  });
}

/** CQL string: double quotes would end it. */
const quoted = (text: string) => `"${text.replace(/["\\]/g, " ").trim()}"`;

/** The 020 field of an ISBN-13, for its binding (`$c`: "Gb.", "kart. : EUR 14.95", …). */
export function bindingOf(xml: string, isbn: string): string | null {
  const fields = marcFields(xml)?.fields ?? [];
  const field = fields.find((f) => f.tag === "020" && sub(f, "a") === isbn);
  return bindingFormat([sub(field, "c"), sub(field, "q")].filter(Boolean).join(" "));
}

const sru = (query: string, maximumRecords: number) =>
  `https://services.dnb.de/sru/dnb?${new URLSearchParams({
    version: "1.1",
    operation: "searchRetrieve",
    query,
    recordSchema: "MARC21-xml",
    maximumRecords: String(maximumRecords),
  })}`;

export const dnb: BookSource = {
  id: "dnb",
  coverHosts: ["portal.dnb.de"],
  async lookup(isbn, context) {
    const xml = await getText(sru(`num=${isbn}`, 1), context, "application/xml");
    const result = parseDnb(xml);
    if (!result) return null;
    result.values.format = bindingOf(xml, isbn);
    result.coverUrls = [`https://portal.dnb.de/opac/mvb/cover?isbn=${isbn}`];
    return result;
  },
  async search(query: BookQuery, context) {
    const cql = [`tit=${quoted(query.title)}`, query.author && `per=${quoted(query.author)}`]
      .filter(Boolean)
      .join(" and ");
    return parseDnbSearch(
      await getText(sru(cql, MAX_SEARCH_CANDIDATES), context, "application/xml"),
    );
  },
  async lookupById(idn, context) {
    if (!/^[0-9X]{1,15}$/.test(idn)) return null;
    const xml = await getText(sru(`idn=${idn}`, 1), context, "application/xml");
    const result = parseDnb(xml);
    const record = marcRecords(xml)[0];
    if (!result || !record) return null;
    result.values.format = isbnOf(record)?.binding ?? null;
    return result;
  },
};
