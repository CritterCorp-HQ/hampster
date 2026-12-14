/**
 * Films by EAN (HAM-4): what a retail title says about the release. Retail titles read like
 * "Blu-ray - Stan & Ollie (+ DVD) (Limited 3-Disc Collector's Edition)"; the film is what is left
 * once format, discs and edition are taken out, and that is what the film database is asked.
 */

export type FilmFormat = "dvd" | "bluray" | "uhd";

export interface RetailTitle {
  /** The film's title without format, disc count and edition. */
  title: string;
  /** The highest format named (4K over Blu-ray over DVD). */
  format: FilmFormat | null;
  discs: number | null;
  /** Steelbook, Mediabook, Limited / Collector's / Special Edition, Director's Cut, … */
  editionName: string | null;
}

const UHD = /\b(?:4k(?:\s*ultra\s*hd)?|uhd|ultra[\s-]?hd)\b/i;
const BLURAY = /\bblu[\s-]?ray\b|\bbd\b/i;
const DVD = /\bdvd\b/i;
const DISCS = /\b(\d{1,2})[\s-]*(?:disc|disk|dvd|blu[\s-]?ray)s?\b(?!\s*(?:\w+\s+){0,2}\d)/i;
const DISC_WORDS: Record<string, number> = { doppel: 2, double: 2, dreifach: 3, triple: 3 };

/** Words that make a phrase an edition name. */
const EDITION =
  /\b(steel\s?book|media\s?book|digibook|digipack|slipcase|limited|collector'?s?|special|ultimate|anniversary|jubil\w+|deluxe|director'?s?\s+cut|extended|uncut|remastered|unrated|theatrical|kinofassung|langfassung|edition|version|cut)\b/i;

const hasFormat = (text: string) => UHD.test(text) || BLURAY.test(text) || DVD.test(text);

/** Format and disc words and the "+" that joins them, which say nothing else. */
function withoutFormat(text: string) {
  return text
    .replace(/\b(?:4k\s*ultra\s*hd|4k|uhd|ultra[\s-]?hd)\b/gi, " ")
    .replace(/\bblu[\s-]?ray\b/gi, " ")
    .replace(/\bdvd\b/gi, " ")
    .replace(/\b\d{1,2}[\s-]*discs?\b/gi, " ")
    .replace(/\b(?:doppel|double|dreifach|triple)[\s-]*(?:disc|disk)?\b/gi, " ");
}

const tidy = (text: string) =>
  text
    .replace(/\s+/g, " ")
    .replace(/^[\s\-–:+,/|]+|[\s\-–:+,/|]+$/g, "")
    .trim();

/** The format, discs, edition name and clean title of a retail title. */
export function cleanRetailTitle(raw: string): RetailTitle {
  const text = raw.normalize("NFC").replace(/\s+/g, " ").trim();
  const format: FilmFormat | null = UHD.test(text)
    ? "uhd"
    : BLURAY.test(text)
      ? "bluray"
      : DVD.test(text)
        ? "dvd"
        : null;

  let discs: number | null = null;
  const counted = DISCS.exec(text);
  if (counted?.[1]) discs = Number(counted[1]);
  else {
    const word = /\b(doppel|double|dreifach|triple)[\s-]*(?:disc|disk|dvd|blu[\s-]?ray)/i.exec(
      text,
    );
    if (word?.[1]) discs = DISC_WORDS[word[1].toLowerCase()] ?? null;
  }

  const editions: string[] = [];
  // Groups in brackets are the usual place for edition and format; keep the ones that are neither.
  let rest = text.replace(/[([]([^)\]]*)[)\]]/g, (_, inside: string) => {
    const group = tidy(inside);
    if (/^\d{4}$/.test(group)) return " ";
    if (EDITION.test(group)) {
      const name = tidy(withoutFormat(group));
      if (name) editions.push(name);
      return " ";
    }
    if (hasFormat(group) || group === "" || /^\+/.test(group)) return " ";
    return ` (${group}) `;
  });

  // Edition words outside brackets: "… Extended Edition 4K UHD Blu-ray".
  rest = withoutFormat(rest);
  const free =
    /\b((?:(?:limited|collector'?s?|special|ultimate|anniversary|deluxe|extended|uncut|unrated|remastered|theatrical)\s+)*(?:edition|version|cut)|steel\s?book|media\s?book|digibook|director'?s?\s+cut|kinofassung|langfassung)\b/i;
  for (let match = free.exec(rest); match; match = free.exec(rest)) {
    editions.push(tidy(match[1] ?? ""));
    rest = rest.replace(match[0], " ");
  }

  const title = tidy(rest.replace(/\(\s*\)/g, " ").replace(/\s+\+\s+/g, " "));
  const editionName = [...new Set(editions.map((e) => e.replace(/\s+/g, " ")))].join(", ");
  return { title, format, discs, editionName: editionName || null };
}

/** Whether a retail title (or its category) is about a film on disc. */
export const looksLikeFilm = (rawTitle: string, category?: string | null) =>
  hasFormat(rawTitle) || /\b(dvd|blu-?ray|movies?|film)\b/i.test(category ?? "");

/** A title as the film database matches it: folded, without punctuation and "und"/"and". */
export function matchKey(title: string): string {
  return title
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/\bund\b/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}
