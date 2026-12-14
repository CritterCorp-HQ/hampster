/**
 * Open Library, books API (docs/integrations/open-library.md). No key; the data is CC0. Requests
 * carry a User-Agent with contact information, as Open Library asks.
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

export function parseOpenLibrary(body: string, isbn: string): SourceResult | null {
  let data: Record<string, { details?: Details }>;
  try {
    data = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  const details = data?.[`ISBN:${isbn}`]?.details;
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
};
