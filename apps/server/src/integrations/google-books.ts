/**
 * Google Books, volumes API (docs/integrations/google-books.md). Works without a key; the data
 * may be shown with attribution (the edition page names its sources).
 */
import { cleanTitle, emptyValues, languageCode, naturalName } from "@hampster/core";
import { type BookSource, getText, SourceError, type SourceResult } from "./types.ts";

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
  };
}

export function parseGoogleBooks(body: string): SourceResult | null {
  let data: { items?: Volume[]; error?: { message?: string } };
  try {
    data = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  const volume = data.items?.[0];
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
  return { values, coverUrls, raw: body };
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
};
