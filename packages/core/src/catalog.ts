/**
 * The catalogue's domain rules (ADR 0103): media types and their formats and fields, the input
 * schemas of editions and copies, barcodes, sort keys and the search text. Server and web share
 * them, so a form and the API agree on what is valid.
 */
import { z } from "zod";

// --- Media types ------------------------------------------------------------------------------

export const MEDIA_TYPES = ["book", "film", "music", "other"] as const;
export type MediaType = (typeof MEDIA_TYPES)[number];

/** The formats of each type, in the order a form offers them. "other" has none. */
export const FORMATS = {
  book: ["hardcover", "paperback", "softcover", "other"],
  film: ["dvd", "bluray", "uhd", "other"],
  music: ["lp", "single", "cd", "cassette", "other"],
  other: [],
} as const satisfies Record<MediaType, readonly string[]>;
export type Format = (typeof FORMATS)[MediaType][number];

export const CREATOR_ROLES = [
  "author",
  "translator",
  "illustrator",
  "editor",
  "director",
  "artist",
  "other",
] as const;
export type CreatorRole = (typeof CREATOR_ROLES)[number];

/** The role a new creator gets by default, per type. */
export const DEFAULT_CREATOR_ROLE: Record<MediaType, CreatorRole> = {
  book: "author",
  film: "director",
  music: "artist",
  other: "other",
};

/** Age ratings of films (FSK). */
export const AGE_RATINGS = ["0", "6", "12", "16", "18"] as const;

/** Condition of a copy: one general scale for every type, no separate grading of packaging. */
export const CONDITIONS = ["new", "like_new", "very_good", "good", "acceptable", "poor"] as const;
export type Condition = (typeof CONDITIONS)[number];

export const MAX_TITLE_LENGTH = 500;
export const MAX_TEXT_LENGTH = 200;
export const MAX_NOTE_LENGTH = 5000;
export const MAX_CREATORS = 50;

// --- Text folding, sort keys and search ------------------------------------------------------

/** Lower case, without diacritics, single spaces: what sorting and searching compare. */
export function fold(text: string): string {
  return text
    .normalize("NFKD")
    .replace(/\p{M}/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/\s+/g, " ")
    .trim();
}

/** Leading articles that don't count for sorting (German and English). */
const LEADING_ARTICLE = /^(der|die|das|ein|eine|the|a|an) (?=\S)/;

/**
 * The key a title sorts by: folded, without a leading article ("Der Hobbit" under H, "The Wall"
 * under W). An explicit sort title replaces the title but is folded the same way, articles
 * included: whoever sets one means it as written.
 */
export function titleSortKey(title: string, sortTitle?: string | null): string {
  if (sortTitle?.trim()) return fold(sortTitle);
  return fold(title).replace(LEADING_ARTICLE, "");
}

/** The key "sort by creator" uses: the first creator's name ("The Beatles" under B). */
export function creatorSortKey(creators: readonly { name: string }[]): string {
  const first = creators[0]?.name;
  return first ? fold(first).replace(LEADING_ARTICLE, "") : "";
}

/** Everything the search field looks at, folded into one string (trigram-indexed). */
export function searchText(edition: {
  title: string;
  subtitle?: string | null;
  creators: readonly { name: string }[];
  publisher?: string | null;
  barcode?: string | null;
  details?: Record<string, unknown>;
}): string {
  const details = edition.details ?? {};
  return fold(
    [
      edition.title,
      edition.subtitle,
      ...edition.creators.map((creator) => creator.name),
      edition.publisher,
      typeof details.catalogueNumber === "string" ? details.catalogueNumber : null,
      typeof details.editionName === "string" ? details.editionName : null,
      edition.barcode,
    ]
      .filter((part): part is string => typeof part === "string" && part.trim() !== "")
      .join(" "),
  );
}

// --- Barcodes ----------------------------------------------------------------------------------

const ean13CheckDigit = (twelve: string) => {
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(twelve[i]) * (i % 2 === 0 ? 1 : 3);
  return String((10 - (sum % 10)) % 10);
};

const isbn10Valid = (isbn: string) => {
  let sum = 0;
  for (let i = 0; i < 10; i++) {
    const char = isbn[i] as string;
    sum += (char === "X" ? 10 : Number(char)) * (10 - i);
  }
  return sum % 11 === 0;
};

/**
 * A barcode as stored: EAN-13. Accepts EAN-13, ISBN-13, ISBN-10 (converted to 978…) and UPC-A
 * (12 digits, common on records and US films; a leading 0 makes it EAN-13), with or without
 * hyphens and spaces. `null` if it is none of these or its check digit is wrong.
 */
export function normalizeBarcode(input: string): string | null {
  const code = input.replace(/[\s-]/g, "").toUpperCase();
  if (/^\d{13}$/.test(code)) {
    return ean13CheckDigit(code.slice(0, 12)) === code[12] ? code : null;
  }
  if (/^\d{12}$/.test(code)) return normalizeBarcode(`0${code}`);
  if (/^\d{9}[\dX]$/.test(code)) {
    if (!isbn10Valid(code)) return null;
    const twelve = `978${code.slice(0, 9)}`;
    return twelve + ean13CheckDigit(twelve);
  }
  return null;
}

// --- Input schemas -------------------------------------------------------------------------------

/** Trimmed text; empty becomes `null`. */
const optionalText = (max: number) =>
  z
    .string()
    .max(max * 2)
    .nullish()
    .transform((value) => {
      const trimmed = value?.trim().replace(/\s+/g, " ") ?? "";
      return trimmed === "" ? null : trimmed.slice(0, max);
    });

const optionalNote = z
  .string()
  .max(MAX_NOTE_LENGTH)
  .nullish()
  .transform((value) => (value?.trim() ? value.trim() : null));

const optionalInt = (min: number, max: number) => z.number().int().min(min).max(max).nullish();

export const creatorSchema = z.object({
  name: z
    .string()
    .max(MAX_TEXT_LENGTH * 2)
    .transform((value) => value.trim().replace(/\s+/g, " ").slice(0, MAX_TEXT_LENGTH))
    .pipe(z.string().min(1)),
  role: z.enum(CREATOR_ROLES),
});
export type Creator = z.infer<typeof creatorSchema>;

/** Type-specific fields (the `details` JSONB column), one schema per type. */
export const DETAILS_SCHEMAS = {
  book: z.strictObject({ pages: optionalInt(1, 100_000) }),
  film: z.strictObject({
    editionName: optionalText(MAX_TEXT_LENGTH),
    runningTime: optionalInt(1, 10_000),
    ageRating: z.enum(AGE_RATINGS).nullish(),
    discs: optionalInt(1, 1000),
  }),
  music: z.strictObject({
    catalogueNumber: optionalText(MAX_TEXT_LENGTH),
    country: optionalText(MAX_TEXT_LENGTH),
    discs: optionalInt(1, 1000),
    specialFeatures: optionalText(MAX_TEXT_LENGTH),
  }),
  other: z.strictObject({}),
} as const satisfies Record<MediaType, z.ZodType>;

export type EditionDetails = { [T in MediaType]: z.infer<(typeof DETAILS_SCHEMAS)[T]> };

const barcode = z
  .string()
  .max(40)
  .nullish()
  .transform((value, ctx) => {
    if (!value?.trim()) return null;
    const normalized = normalizeBarcode(value);
    if (normalized === null) {
      ctx.addIssue({ code: "custom", message: "invalid_barcode", path: [] });
      return z.NEVER;
    }
    return normalized;
  });

const commonEditionFields = {
  title: z
    .string()
    .max(MAX_TITLE_LENGTH * 2)
    .transform((value) => value.trim().replace(/\s+/g, " ").slice(0, MAX_TITLE_LENGTH))
    .pipe(z.string().min(1)),
  subtitle: optionalText(MAX_TITLE_LENGTH),
  creators: z.array(creatorSchema).max(MAX_CREATORS).default([]),
  year: optionalInt(1000, 2999),
  publisher: optionalText(MAX_TEXT_LENGTH),
  /** ISO 639 code, e.g. "de". */
  language: z
    .string()
    .regex(/^[a-z]{2,3}$/)
    .nullish()
    .transform((value) => value ?? null),
  barcode,
  note: optionalNote,
  /** Overrides the computed sort key (see `titleSortKey`). */
  sortTitle: optionalText(MAX_TITLE_LENGTH),
};

function editionOfType<T extends MediaType, D extends z.ZodType>(type: T, details: D) {
  const formats = FORMATS[type] as readonly string[];
  return z.object({
    type: z.literal(type),
    format: z
      .string()
      .nullish()
      .transform((value) => value ?? null)
      .refine((value) => value === null || formats.includes(value), "invalid_format"),
    details,
    ...commonEditionFields,
  });
}

/** An edition as the API accepts it (create and full update). */
export const editionInputSchema = z.discriminatedUnion("type", [
  editionOfType("book", DETAILS_SCHEMAS.book.prefault({})),
  editionOfType("film", DETAILS_SCHEMAS.film.prefault({})),
  editionOfType("music", DETAILS_SCHEMAS.music.prefault({})),
  editionOfType("other", DETAILS_SCHEMAS.other.prefault({})),
]);
export type EditionInput = z.input<typeof editionInputSchema>;
export type Edition = z.output<typeof editionInputSchema>;

/** A copy as the API accepts it. The purchase price is in minor units (ADR 0102). */
export const copyInputSchema = z.object({
  condition: z
    .enum(CONDITIONS)
    .nullish()
    .transform((value) => value ?? null),
  acquiredOn: z
    .string()
    .regex(/^\d{4}-\d{2}-\d{2}$/)
    .refine((value) => {
      const date = new Date(`${value}T00:00:00Z`);
      return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
    }, "not a calendar date")
    .nullish()
    .transform((value) => value ?? null),
  purchasePrice: z
    .number()
    .int()
    .min(0)
    .max(Number.MAX_SAFE_INTEGER)
    .nullish()
    .transform((value) => value ?? null),
  /**
   * The price's currency. Left out, the collection's currency applies; editing a copy sends its
   * stored currency back, so changing the collection's currency never relabels old prices.
   */
  purchaseCurrency: z
    .string()
    .refine((code) => isCurrency(code), "invalid_currency")
    .nullish()
    .transform((value) => value ?? null),
  note: optionalNote,
});
export type CopyInput = z.input<typeof copyInputSchema>;
export type Copy = z.output<typeof copyInputSchema>;

export const WISH_PRIORITIES = ["high", "normal", "low"] as const;
export type WishPriority = (typeof WISH_PRIORITIES)[number];
export const DEFAULT_WISH_PRIORITY: WishPriority = "normal";

/** What a wish adds to an edition (HAM-6): how much it is wanted, a note, and who wants it. */
export const wishInputSchema = z.object({
  priority: z
    .enum(WISH_PRIORITIES)
    .nullish()
    .transform((value) => value ?? DEFAULT_WISH_PRIORITY),
  note: optionalNote,
  /** A member of the collection; checked by the server. */
  wantedBy: z
    .string()
    .max(64)
    .nullish()
    .transform((value) => value || null),
});
export type WishInput = z.input<typeof wishInputSchema>;
export type Wish = z.output<typeof wishInputSchema>;

/** ISO 4217 codes `Intl` knows. */
export function isCurrency(code: string): boolean {
  return /^[A-Z]{3}$/.test(code) && Intl.supportedValuesOf("currency").includes(code);
}

export const DEFAULT_CURRENCY = "EUR";
