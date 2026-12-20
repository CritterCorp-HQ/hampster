/**
 * Google Books, volumes API (docs/integrations/google-books.md). Works without a key; the data
 * may be shown with attribution (the edition page names its sources).
 */
import {
  type BookHit,
  cleanTitle,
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

interface Volume {
  id?: string;
  volumeInfo?: {
    title?: string;
    subtitle?: string;
    authors?: string[];
    publisher?: string;
    publishedDate?: string;
    pageCount?: number;
    language?: string;
    imageLinks?: { thumbnail?: string; smallThumbnail?: string };
    industryIdentifiers?: { type?: string; identifier?: string }[];
  };
}

function parseJson<T>(body: string): T {
  try {
    return JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
}

function parseVolume(volume: Volume | undefined): SourceResult | null {
  const info = volume?.volumeInfo;
  if (!volume || !info) return null;

  const values = emptyValues();
  const { title, subtitle } = cleanTitle(info.title ?? "", info.subtitle);
  values.title = title;
  values.subtitle = subtitle;
  values.creators = (info.authors ?? [])
    .filter((name) => name.trim() !== "")
    .map((name) => ({ name: naturalName(name), role: "author" as const }));
  values.publisher = info.publisher?.trim() || null;
  const year = /^(\d{4})/.exec(info.publishedDate ?? "")?.[1];
  values.year = year ? Number(year) : null;
  values.language = languageCode(info.language);
  values.pages =
    Number.isInteger(info.pageCount) && (info.pageCount ?? 0) > 0 ? (info.pageCount ?? null) : null;

  const thumbnail = info.imageLinks?.thumbnail ?? info.imageLinks?.smallThumbnail;
  const coverUrls = thumbnail
    ? [
        thumbnail
          .replace(/^http:/, "https:")
          .replace(/&edge=curl/, "")
          .replace(/zoom=\d/, "zoom=2"),
      ]
    : [];
  return { values, coverUrls, raw: "" };
}

export function parseGoogleBooks(body: string): SourceResult | null {
  const data = parseJson<{ items?: Volume[] }>(body);
  const result = parseVolume(data.items?.[0]);
  return result && { ...result, raw: body };
}

/** One volume by its ID (the response is the volume itself, not a list). */
export function parseGoogleVolume(body: string): SourceResult | null {
  const result = parseVolume(parseJson<Volume>(body));
  return result && { ...result, raw: body };
}

/** The volumes of a title search (HAM-13); `ids["google-books"]` is the volume ID. */
export function parseGoogleSearch(body: string): BookHit[] {
  const data = parseJson<{ items?: Volume[] }>(body);
  return (data.items ?? []).flatMap((volume) => {
    const result = parseVolume(volume);
    if (!volume.id || !result?.values.title) return [];
    const isbn =
      (volume.volumeInfo?.industryIdentifiers ?? [])
        .map((identifier) => normalizeBarcode(identifier.identifier ?? ""))
        .find((code) => code?.startsWith("97")) ?? null;
    return [
      {
        ids: { "google-books": volume.id },
        values: result.values,
        isbn,
        coverUrl: result.coverUrls[0] ?? null,
      },
    ];
  });
}

export const googleBooks: BookSource = {
  id: "google-books",
  coverHosts: ["books.google.com", "books.googleusercontent.com"],
  async lookup(isbn, context) {
    const query = new URLSearchParams({ q: `isbn:${isbn}`, maxResults: "1" });
    const body = await getText(
      `https://www.googleapis.com/books/v1/volumes?${query}`,
      context,
      "application/json",
    );
    return parseGoogleBooks(body);
  },
  async search(query: BookQuery, context) {
    const q = [`intitle:${query.title}`, query.author && `inauthor:${query.author}`]
      .filter(Boolean)
      .join(" ");
    const params = new URLSearchParams({ q, maxResults: String(MAX_SEARCH_CANDIDATES) });
    return parseGoogleSearch(
      await getText(
        `https://www.googleapis.com/books/v1/volumes?${params}`,
        context,
        "application/json",
      ),
    );
  },
  async lookupById(id, context) {
    if (!/^[\w-]{1,30}$/.test(id)) return null;
    try {
      return parseGoogleVolume(
        await getText(
          `https://www.googleapis.com/books/v1/volumes/${id}`,
          context,
          "application/json",
        ),
      );
    } catch (error) {
      if (error instanceof SourceError && error.message.startsWith("404")) return null;
      throw error;
    }
  },
};
