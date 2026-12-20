/**
 * Metadata from external sources (HAM-2, ADR 0105): what a source delivers, how it is cleaned up
 * and merged, and how a refresh compares it with an edition. Pure: the integrations in
 * `apps/server` fetch and parse, this decides.
 */
import { z } from "zod";
import {
  type Creator,
  type CreatorRole,
  creatorSchema,
  FORMATS,
  fold,
  type MediaType,
} from "./catalog.ts";

/** The sources of book data, in the fixed order the settings show them. */
export const BOOK_SOURCES = ["dnb", "open-library", "google-books"] as const;
/** The sources of record data (HAM-5). */
export const MUSIC_SOURCES = ["musicbrainz", "discogs"] as const;
/** Sources that need a credential (a token) an owner enters before they are asked. */
export const SOURCES_WITH_CREDENTIALS = ["discogs", "tmdb"] as const;
/** The sources of film data (HAM-4): a barcode API and TMDb. */
export const FILM_SOURCES = ["upcitemdb", "tmdb"] as const;
/** Every source, in the order the settings show them. */
export const SOURCE_IDS = [...BOOK_SOURCES, ...MUSIC_SOURCES, ...FILM_SOURCES] as const;
export type SourceId = (typeof SOURCE_IDS)[number];

/** The media type each source's data is about; a lookup of that type asks exactly these. */
export const SOURCES_OF_TYPE = {
  book: BOOK_SOURCES,
  music: MUSIC_SOURCES,
  film: FILM_SOURCES,
} as const satisfies Partial<Record<MediaType, readonly SourceId[]>>;
/** The types that have sources, in the order the capture screen offers them. */
export type SourcedType = keyof typeof SOURCES_OF_TYPE;
export const SOURCED_TYPES = Object.keys(SOURCES_OF_TYPE) as SourcedType[];

/** The IDs a source knows a release by (MusicBrainz MBID, …), by source. */
export type ReleaseIds = Partial<Record<SourceId, string>>;
export const releaseIdsSchema = z.partialRecord(z.enum(SOURCE_IDS), z.string().min(1).max(100));

/** The fields a source can fill, normalised. `null`/empty means the source doesn't know. */
export interface SourceValues {
  title: string | null;
  subtitle: string | null;
  creators: Creator[];
  year: number | null;
  publisher: string | null;
  /** ISO 639-1 where one exists, else ISO 639-3. */
  language: string | null;
  pages: number | null;
  /** A format of the edition's type, only when unambiguous. */
  format: string | null;
  /** Records: the catalogue number, the country of the pressing and the number of discs. */
  catalogueNumber: string | null;
  country: string | null;
  discs: number | null;
  /** Films: the edition ("Steelbook", "Director's Cut"), the running time in minutes, the FSK. */
  editionName: string | null;
  runningTime: number | null;
  ageRating: string | null;
}

/** `SourceValues` as it travels between the lookup, the form and the snapshot. */
export const sourceValuesSchema = z.object({
  title: z.string().max(1000).nullable(),
  subtitle: z.string().max(1000).nullable(),
  creators: z.array(creatorSchema).max(50),
  year: z.number().int().min(1000).max(2999).nullable(),
  publisher: z.string().max(400).nullable(),
  language: z
    .string()
    .regex(/^[a-z]{2,3}$/)
    .nullable(),
  pages: z.number().int().min(1).max(100_000).nullable(),
  format: z.string().max(20).nullable(),
  catalogueNumber: z.string().max(200).nullable().optional(),
  country: z.string().max(200).nullable().optional(),
  discs: z.number().int().min(1).max(1000).nullable().optional(),
  editionName: z.string().max(200).nullable().optional(),
  runningTime: z.number().int().min(1).max(10_000).nullable().optional(),
  ageRating: z.string().max(10).nullable().optional(),
});

export const VALUE_FIELDS = [
  "title",
  "subtitle",
  "creators",
  "year",
  "publisher",
  "language",
  "pages",
  "format",
  "catalogueNumber",
  "country",
  "discs",
  "editionName",
  "runningTime",
  "ageRating",
] as const satisfies readonly (keyof SourceValues)[];
export type ValueField = (typeof VALUE_FIELDS)[number];

export const emptyValues = (): SourceValues => ({
  title: null,
  subtitle: null,
  creators: [],
  year: null,
  publisher: null,
  language: null,
  pages: null,
  format: null,
  catalogueNumber: null,
  country: null,
  discs: null,
  editionName: null,
  runningTime: null,
  ageRating: null,
});

const isEmpty = (value: SourceValues[ValueField]) =>
  value === null || (Array.isArray(value) && value.length === 0);

// --- Cleaning up what catalogues deliver ----------------------------------------------------------

/** "Pratchett, Terry" → "Terry Pratchett"; life dates and a trailing comma are dropped. */
export function naturalName(raw: string): string {
  const name = raw
    .normalize("NFC")
    .replace(/\s*\(.*?\)\s*/g, " ")
    .replace(/[,\s]+\d{4}\s*-\s*(\d{4})?\s*$/, "")
    .replace(/[,;\s]+$/, "")
    .replace(/\s+/g, " ")
    .trim();
  const comma = name.indexOf(",");
  if (comma < 0) return name;
  const family = name.slice(0, comma).trim();
  const given = name.slice(comma + 1).trim();
  return given && !given.includes(",") ? `${given} ${family}` : name;
}

/**
 * A title as printed: without DNB's non-sorting markers (`¬Der¬ Hobbit`, or the C1 controls
 * U+0098/U+009C the MARC export uses) and, if there is no explicit subtitle, split at " : ".
 */
export function cleanTitle(
  rawTitle: string,
  rawSubtitle?: string | null,
): { title: string | null; subtitle: string | null } {
  const strip = (text: string) =>
    text
      .normalize("NFC")
      .replace(/[\u0098\u009c¬]/g, "")
      .replace(/\s+/g, " ")
      .replace(/\s*[/:;,.]+$/, "")
      .trim();
  let title = strip(rawTitle);
  let subtitle = rawSubtitle ? strip(rawSubtitle) : "";
  const split = title.indexOf(" : ");
  if (!subtitle && split > 0) {
    subtitle = title.slice(split + 3).trim();
    title = title.slice(0, split).trim();
  }
  return { title: title || null, subtitle: subtitle || null };
}

/** ISO 639-2 (bibliographic and terminologic) to ISO 639-1; the languages books come in. */
const LANGUAGE_639_1: Record<string, string> = {
  ger: "de",
  deu: "de",
  eng: "en",
  fre: "fr",
  fra: "fr",
  spa: "es",
  ita: "it",
  dut: "nl",
  nld: "nl",
  swe: "sv",
  dan: "da",
  nor: "no",
  fin: "fi",
  pol: "pl",
  cze: "cs",
  ces: "cs",
  por: "pt",
  rus: "ru",
  jpn: "ja",
  chi: "zh",
  zho: "zh",
  kor: "ko",
  lat: "la",
  tur: "tr",
  gre: "el",
  ell: "el",
  hun: "hu",
  ara: "ar",
  heb: "he",
  ukr: "uk",
};

/** ISO 639-1 where one exists (`ger` → `de`), else the ISO 639-3 code; `null` if it is none. */
export function languageCode(raw: string | null | undefined): string | null {
  const code =
    raw
      ?.trim()
      .toLowerCase()
      .replace(/^\/languages\//, "") ?? "";
  if (/^[a-z]{2}$/.test(code)) return code;
  if (!/^[a-z]{3}$/.test(code) || code === "und" || code === "zxx" || code === "mul") return null;
  return LANGUAGE_639_1[code] ?? code;
}

/** The book format a binding description names, only when it is unambiguous. */
export function bindingFormat(raw: string | null | undefined): string | null {
  const text = raw?.toLowerCase() ?? "";
  const hardcover = /\b(gb\.?|hardcover|hardback|gebunden|leinen|fester einband)\b/.test(text);
  const paperback = /\b(pb\.?|paperback|taschenbuch|tb\.?|mass market)\b/.test(text);
  const softcover = /\b(kart\.?|kartoniert|broschur|broschiert|softcover|brosch\.?)\b/.test(text);
  const hits = [hardcover, paperback, softcover].filter(Boolean).length;
  if (hits !== 1) return null;
  const format = hardcover ? "hardcover" : paperback ? "paperback" : "softcover";
  return (FORMATS.book as readonly string[]).includes(format) ? format : null;
}

const ROLE_BY_MARC: Record<string, CreatorRole> = {
  aut: "author",
  trl: "translator",
  ill: "illustrator",
  edt: "editor",
  hrsg: "editor",
};

/** A creator role from a MARC relator code or a word ("Herausgeber", "translator"). */
export function creatorRole(raw: string | null | undefined): CreatorRole {
  const text = raw?.trim().toLowerCase().replace(/\.$/, "") ?? "";
  if (ROLE_BY_MARC[text]) return ROLE_BY_MARC[text];
  if (/herausgeber|editor|hrsg/.test(text)) return "editor";
  if (/übersetz|translat/.test(text)) return "translator";
  if (/illustr|zeichner/.test(text)) return "illustrator";
  if (/verfasser|autor|author|writer/.test(text)) return "author";
  return "other";
}

// --- Merging ---------------------------------------------------------------------------------------

/**
 * The sources' priority: DNB first for German-language books, otherwise Open Library, Google Books,
 * and DNB last (its records are cataloguing data, best where the book is German).
 */
export function sourcePriority(german: boolean): SourceId[] {
  const books: SourceId[] = german
    ? ["dnb", "open-library", "google-books"]
    : ["open-library", "google-books", "dnb"];
  return [...books, ...MUSIC_SOURCES, ...FILM_SOURCES];
}

/** Per field, the first non-empty value of the sources in priority order. */
export function mergeSources(results: Partial<Record<SourceId, SourceValues>>): {
  values: SourceValues;
  /** The source each filled field came from. */
  origin: Partial<Record<ValueField, SourceId>>;
} {
  const german = Object.values(results).some((r) => r?.language === "de");
  const values = emptyValues();
  const origin: Partial<Record<ValueField, SourceId>> = {};
  for (const id of sourcePriority(german)) {
    const from = results[id];
    if (!from) continue;
    for (const field of VALUE_FIELDS) {
      if (!isEmpty(values[field]) || isEmpty(from[field])) continue;
      (values as unknown as Record<string, unknown>)[field] = from[field];
      origin[field] = id;
    }
  }
  return { values, origin };
}

// --- Corrections and refresh -----------------------------------------------------------------------

/** What an edition holds of the fields a source fills. */
export function valuesOfEdition(edition: {
  title: string;
  subtitle: string | null;
  creators: readonly { name: string; role: string }[];
  year: number | null;
  publisher: string | null;
  language: string | null;
  format: string | null;
  details: Record<string, unknown>;
}): SourceValues {
  const { pages, catalogueNumber, country, discs, editionName, runningTime, ageRating } =
    edition.details;
  return {
    title: edition.title,
    subtitle: edition.subtitle,
    creators: edition.creators.map(({ name, role }) => ({ name, role: role as CreatorRole })),
    year: edition.year,
    publisher: edition.publisher,
    language: edition.language,
    pages: typeof pages === "number" ? pages : null,
    format: edition.format,
    catalogueNumber: typeof catalogueNumber === "string" ? catalogueNumber : null,
    country: typeof country === "string" ? country : null,
    discs: typeof discs === "number" ? discs : null,
    editionName: typeof editionName === "string" ? editionName : null,
    runningTime: typeof runningTime === "number" ? runningTime : null,
    ageRating: typeof ageRating === "string" ? ageRating : null,
  };
}

/** The type-specific `details` of an edition of `type`, from source values. */
export function detailsOfValues(type: MediaType, values: SourceValues): Record<string, unknown> {
  if (type === "book") return { pages: values.pages };
  if (type === "music")
    return {
      catalogueNumber: values.catalogueNumber,
      country: values.country,
      discs: values.discs,
    };
  if (type === "film")
    return {
      editionName: values.editionName,
      runningTime: values.runningTime,
      ageRating: values.ageRating,
      discs: values.discs,
    };
  return {};
}

const same = (a: unknown, b: unknown) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

export interface FieldDifference {
  field: ValueField;
  current: SourceValues[ValueField];
  source: SourceValues[ValueField];
  /** The person changed it since the snapshot (or there is no snapshot and it is filled). */
  corrected: boolean;
  /** Offered preselected in the refresh dialog. */
  selected: boolean;
}

/**
 * The fields where the source differs from the edition. A field is *corrected* when the edition's
 * value differs from the snapshot's; without a snapshot every filled field counts as corrected.
 * Corrected fields are shown but not preselected. A field the source leaves empty is not offered:
 * a refresh never blanks anything.
 */
export function compareWithSource(
  current: SourceValues,
  source: SourceValues,
  snapshot: SourceValues | null,
): FieldDifference[] {
  const result: FieldDifference[] = [];
  for (const field of VALUE_FIELDS) {
    if (isEmpty(source[field]) || same(current[field], source[field])) continue;
    const corrected = snapshot ? !same(current[field], snapshot[field]) : !isEmpty(current[field]);
    result.push({
      field,
      current: current[field],
      source: source[field],
      corrected,
      selected: !corrected,
    });
  }
  return result;
}

export interface CoverHashes {
  /** The hash of the processed cover the source delivered. */
  source: string | null;
  /** The hash of the cover as stored from it. */
  stored: string | null;
}

/**
 * Whether the source's cover is offered in a refresh, and whether it is preselected: the same rule
 * as for fields, by hash. An uploaded cover (stored hash unknown to the snapshot) is corrected.
 */
export function compareCover(
  currentHash: string | null,
  sourceHash: string | null,
  snapshot: CoverHashes | null,
): { offered: boolean; corrected: boolean; selected: boolean } {
  if (!sourceHash) return { offered: false, corrected: false, selected: false };
  const corrected = snapshot ? currentHash !== snapshot.stored : currentHash !== null;
  const unchanged =
    snapshot !== null && currentHash === snapshot.stored && sourceHash === snapshot.source;
  if (unchanged) return { offered: false, corrected: false, selected: false };
  return { offered: true, corrected, selected: !corrected };
}

// --- Records ---------------------------------------------------------------------------------------

/**
 * The format of a record from the formats of its media ("12\" Vinyl", "CD") and the release
 * group's type: singles and EPs are `single` whatever they are pressed on, else LP, CD or
 * cassette when all media agree, otherwise `other`.
 */
export function musicFormat(
  mediaFormats: readonly (string | null | undefined)[],
  primaryType?: string | null,
): string {
  if (primaryType && /^(single|ep)$/i.test(primaryType)) return "single";
  const kinds = new Set(
    mediaFormats.map((raw) => {
      const text = raw?.toLowerCase() ?? "";
      if (/vinyl|flexi|shellac/.test(text)) return "lp";
      if (/cassette/.test(text)) return "cassette";
      if (/\bcd\b|cd-r|hdcd|enhanced cd/.test(text) && !/sacd|vcd/.test(text)) return "cd";
      return "other";
    }),
  );
  const [only] = kinds;
  return kinds.size === 1 && only ? only : "other";
}

/** What decides whether two releases are the same for us: every field a record fills but title. */
const candidateKey = (values: SourceValues) =>
  JSON.stringify(
    [
      values.publisher,
      values.catalogueNumber,
      values.country,
      values.year,
      values.format,
      values.discs,
    ].map((v) => (typeof v === "string" ? fold(v) : (v ?? null))),
  );

/** A release a lookup found, from one or more sources. */
export interface Candidate {
  ids: ReleaseIds;
  values: SourceValues;
}

/**
 * Candidates that are equal in every field we would fill (label, catalogue number, country, year,
 * format, discs) become one: the first stays, the others' IDs are added where it has none.
 */
export function mergeEqualCandidates<T extends Candidate>(candidates: readonly T[]): T[] {
  const byKey = new Map<string, T>();
  for (const candidate of candidates) {
    const key = candidateKey(candidate.values);
    const first = byKey.get(key);
    if (!first) byKey.set(key, { ...candidate, ids: { ...candidate.ids } });
    else first.ids = { ...candidate.ids, ...first.ids };
  }
  return [...byKey.values()];
}

/** Candidates a search without barcode lists at most; the capture queue lists fewer. */
export const MAX_SEARCH_CANDIDATES = 20;

const normalizedCatalogueNumber = (value: string | null) =>
  fold(value ?? "").replace(/[^a-z0-9]/g, "");

/**
 * Whether two releases from different sources are the same: the same catalogue number and year,
 * or, without a catalogue number on either side, the same title, label and year. A missing year
 * doesn't contradict.
 */
export function sameRelease(a: SourceValues, b: SourceValues): boolean {
  if (a.year !== null && b.year !== null && a.year !== b.year) return false;
  const catA = normalizedCatalogueNumber(a.catalogueNumber);
  const catB = normalizedCatalogueNumber(b.catalogueNumber);
  if (catA && catB) return catA === catB;
  if (catA || catB) return false;
  return (
    fold(a.title ?? "") === fold(b.title ?? "") &&
    fold(a.publisher ?? "") === fold(b.publisher ?? "")
  );
}

// --- Search by title ---------------------------------------------------------------------------------

/** A book a title search found at one source; hits with the same ISBN are one candidate. */
export interface BookHit {
  /** The source's own ID of the edition (DNB IDN, Open Library edition key, Google Books volume ID). */
  ids: ReleaseIds;
  values: SourceValues;
  /** The ISBN-13, if the hit has one. */
  isbn: string | null;
  coverUrl: string | null;
}

/**
 * The hits of the book sources as one list: in the sources' priority, within a source in its own
 * order. Hits with the same ISBN become one candidate that collects the IDs and fills the gaps of
 * the first; hits without ISBN stand alone. The list is cut at `limit`.
 */
export function mergeBookHits(
  hitsBySource: Partial<Record<SourceId, readonly BookHit[]>>,
  limit = MAX_SEARCH_CANDIDATES,
): { candidates: BookHit[]; total: number } {
  const german = Object.values(hitsBySource).some((hits) =>
    hits?.some((hit) => hit.values.language === "de"),
  );
  const merged: BookHit[] = [];
  const byIsbn = new Map<string, BookHit>();
  for (const id of sourcePriority(german)) {
    for (const hit of hitsBySource[id] ?? []) {
      const same = hit.isbn ? byIsbn.get(hit.isbn) : undefined;
      if (!same) {
        const copy = { ...hit, ids: { ...hit.ids }, values: { ...hit.values } };
        merged.push(copy);
        if (hit.isbn) byIsbn.set(hit.isbn, copy);
        continue;
      }
      same.ids = { ...hit.ids, ...same.ids };
      same.coverUrl ??= hit.coverUrl;
      for (const field of VALUE_FIELDS) {
        if (isEmpty(same.values[field]) && !isEmpty(hit.values[field]))
          (same.values as unknown as Record<string, unknown>)[field] = hit.values[field];
      }
    }
  }
  return { candidates: merged.slice(0, limit), total: merged.length };
}
