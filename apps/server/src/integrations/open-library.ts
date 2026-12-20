/**
 * Open Library, books API (docs/integrations/open-library.md). No key; the data is CC0. Requests
 * carry a User-Agent with contact information, as Open Library asks.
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

interface Details {
  title?: string;
  full_title?: string;
  subtitle?: string;
  authors?: { name?: string }[];
  contributors?: { name?: string; role?: string }[];
  publishers?: string[];
  publish_date?: string;
  number_of_pages?: number;
  physical_format?: string;
  languages?: { key?: string }[];
}

/** The API's key for an entry: `ISBN:<isbn>`, or `OLID:<edition key>` for an edition without one. */
function parseDetails(body: string, bibkey: string): SourceResult | null {
  let data: Record<string, { details?: Details }>;
  try {
    data = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  const details = data?.[bibkey]?.details;
  if (!details) return null;

  const values = emptyValues();
  const { title, subtitle } = cleanTitle(
    details.title ?? details.full_title ?? "",
    details.subtitle,
  );
  values.title = title;
  values.subtitle = subtitle;
  for (const author of details.authors ?? []) {
    if (author.name) values.creators.push({ name: naturalName(author.name), role: "author" });
  }
  for (const person of details.contributors ?? []) {
    if (person.name)
      values.creators.push({ name: naturalName(person.name), role: creatorRole(person.role) });
  }
  values.publisher = details.publishers?.[0]?.trim() || null;
  const year = /\b(\d{4})\b/.exec(details.publish_date ?? "")?.[1];
  values.year = year ? Number(year) : null;
  // Only a clean single language; several mean a multilingual edition.
  values.language =
    details.languages?.length === 1
      ? languageCode(details.languages[0]?.key?.split("/").pop())
      : null;
  values.pages =
    Number.isInteger(details.number_of_pages) && (details.number_of_pages ?? 0) > 0
      ? (details.number_of_pages ?? null)
      : null;
  values.format = bindingFormat(details.physical_format);
  return { values, coverUrls: [], raw: body };
}

export const parseOpenLibrary = (body: string, isbn: string) => parseDetails(body, `ISBN:${isbn}`);

/** One edition by its key (`OL123M`), as a title search names it. */
export const parseOpenLibraryEdition = (body: string, key: string) =>
  parseDetails(body, `OLID:${key}`);

interface SearchDoc {
  title?: string;
  subtitle?: string;
  author_name?: string[];
  first_publish_year?: number;
  publisher?: string[];
  isbn?: string[];
  number_of_pages_median?: number;
  edition_key?: string[];
  cover_edition_key?: string;
  cover_i?: number;
  language?: string[];
}

/**
 * The hits of `search.json`: works, each with the key of one edition (the cover edition, else the
 * first); a hit without any key can't be fetched again and is left out.
 */
export function parseOpenLibrarySearch(body: string): BookHit[] {
  let data: { docs?: SearchDoc[] };
  try {
    data = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  return (data.docs ?? []).flatMap((doc) => {
    const key = doc.cover_edition_key ?? doc.edition_key?.[0];
    if (!key || !doc.title) return [];
    const values = emptyValues();
    const { title, subtitle } = cleanTitle(doc.title, doc.subtitle);
    values.title = title;
    values.subtitle = subtitle;
    values.creators = (doc.author_name ?? []).map((name) => ({
      name: naturalName(name),
      role: "author" as const,
    }));
    values.publisher = doc.publisher?.[0]?.trim() || null;
    values.year = Number.isInteger(doc.first_publish_year)
      ? (doc.first_publish_year ?? null)
      : null;
    values.pages =
      Number.isInteger(doc.number_of_pages_median) && (doc.number_of_pages_median ?? 0) > 0
        ? (doc.number_of_pages_median ?? null)
        : null;
    values.language = doc.language?.length === 1 ? languageCode(doc.language[0]) : null;
    const isbn =
      (doc.isbn ?? [])
        .map((code) => normalizeBarcode(code))
        .find((code) => code?.startsWith("97")) ?? null;
    return [
      {
        ids: { "open-library": key },
        values,
        isbn,
        coverUrl: doc.cover_i ? `https://covers.openlibrary.org/b/id/${doc.cover_i}-S.jpg` : null,
      },
    ];
  });
}

export const openLibrary: BookSource = {
  id: "open-library",
  coverHosts: ["covers.openlibrary.org", "*.archive.org"],
  async lookup(isbn, context) {
    const query = new URLSearchParams({
      bibkeys: `ISBN:${isbn}`,
      format: "json",
      jscmd: "details",
    });
    const body = await getText(
      `https://openlibrary.org/api/books?${query}`,
      context,
      "application/json",
    );
    const result = parseOpenLibrary(body, isbn);
    if (!result) return null;
    // `default=false`: a 404 instead of a 1×1 pixel when there is no cover.
    result.coverUrls = [`https://covers.openlibrary.org/b/isbn/${isbn}-L.jpg?default=false`];
    return result;
  },
  async search(query: BookQuery, context) {
    const params = new URLSearchParams({
      title: query.title,
      limit: String(MAX_SEARCH_CANDIDATES),
      fields:
        "title,subtitle,author_name,first_publish_year,publisher,isbn,number_of_pages_median,edition_key,cover_edition_key,cover_i,language",
    });
    if (query.author) params.set("author", query.author);
    return parseOpenLibrarySearch(
      await getText(`https://openlibrary.org/search.json?${params}`, context, "application/json"),
    );
  },
  async lookupById(key, context) {
    if (!/^OL\d{1,12}M$/.test(key)) return null;
    const query = new URLSearchParams({ bibkeys: `OLID:${key}`, format: "json", jscmd: "details" });
    const body = await getText(
      `https://openlibrary.org/api/books?${query}`,
      context,
      "application/json",
    );
    return parseOpenLibraryEdition(body, key);
  },
};
