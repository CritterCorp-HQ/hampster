/**
 * Deutsche Nationalbibliothek, SRU interface (docs/integrations/dnb.md): MARC 21 XML for an ISBN.
 * No key; the data is CC0.
 */
import {
  bindingFormat,
  cleanTitle,
  creatorRole,
  emptyValues,
  languageCode,
  naturalName,
} from "@hampster/core";
import { type BookSource, getText, SourceError, type SourceResult } from "./types.ts";

interface Field {
  tag: string;
  subfields: { code: string; text: string }[];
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

/** The first MARC record's data fields; a small reader for this one response shape. */
export function marcFields(xml: string): { fields: Field[]; language008: string | null } | null {
  const record =
    /<(?:\w+:)?record\b[^>]*type="Bibliographic"[^>]*>([\s\S]*?)<\/(?:\w+:)?record>/.exec(xml);
  if (!record?.[1]) return null;
  const body = record[1];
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
  const control008 = /<(?:\w+:)?controlfield\b[^>]*\btag="008"[^>]*>([^<]*)</.exec(body)?.[1];
  const language008 = control008 && control008.length >= 38 ? control008.slice(35, 38) : null;
  return { fields, language008 };
}

const sub = (field: Field | undefined, code: string) =>
  field?.subfields.find((s) => s.code === code)?.text;

export function parseDnb(xml: string): SourceResult | null {
  if (/<(?:\w+:)?diagnostic\b/.test(xml)) throw new SourceError("Invalid response");
  const record = marcFields(xml);
  if (!record) return null;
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

  // The binding sits in the 020 field of the requested ISBN: `bindingOf`, set by the lookup.
  return { values, coverUrls: [], raw: xml };
}

/** The 020 field of an ISBN-13, for its binding (`$c`: "Gb.", "kart. : EUR 14.95", …). */
export function bindingOf(xml: string, isbn: string): string | null {
  const fields = marcFields(xml)?.fields ?? [];
  const field = fields.find((f) => f.tag === "020" && sub(f, "a") === isbn);
  return bindingFormat([sub(field, "c"), sub(field, "q")].filter(Boolean).join(" "));
}

export const dnb: BookSource = {
  id: "dnb",
  coverHosts: ["portal.dnb.de"],
  async lookup(isbn, context) {
    const query = new URLSearchParams({
      version: "1.1",
      operation: "searchRetrieve",
      query: `num=${isbn}`,
      recordSchema: "MARC21-xml",
      maximumRecords: "1",
    });
    const xml = await getText(
      `https://services.dnb.de/sru/dnb?${query}`,
      context,
      "application/xml",
    );
    const result = parseDnb(xml);
    if (!result) return null;
    result.values.format = bindingOf(xml, isbn);
    result.coverUrls = [`https://portal.dnb.de/opac/mvb/cover?isbn=${isbn}`];
    return result;
  },
};
