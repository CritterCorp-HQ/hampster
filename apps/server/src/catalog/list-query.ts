/** What the media list and the wishlist share: the search, the filters and the sort orders. */
import { fold, MEDIA_TYPES, normalizeBarcode } from "@hampster/core";
import { and, asc, desc, eq, ilike, or, type SQL, sql } from "drizzle-orm";
import { z } from "zod";
import { editions } from "../db/schema.ts";

export const PAGE_SIZE = 48;

/** Similarity a search term needs to match a word of an edition despite a typo (pg_trgm). */
export const WORD_SIMILARITY = 0.5;

export const listQuery = z.object({
  q: z.string().max(200).optional(),
  type: z.enum(MEDIA_TYPES).optional(),
  format: z.string().max(20).optional(),
  sort: z.enum(["added", "title", "creator", "year"]).default("added"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});
export type ListQuery = z.infer<typeof listQuery>;

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`);

/** The conditions of the search text, the type and the format on `editions`. */
export function listConditions(query: ListQuery): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [];
  if (query.type) conditions.push(eq(editions.type, query.type));
  if (query.format) conditions.push(eq(editions.format, query.format));
  const terms = fold(query.q ?? "")
    .split(" ")
    .filter((term) => term !== "")
    .slice(0, 10);
  if (terms.length > 0) {
    // Every term must occur, literally or as a close enough word (a typo).
    const allTerms = and(
      ...terms.map((term) =>
        or(
          ilike(editions.searchText, `%${escapeLike(term)}%`),
          sql`${term} <% ${editions.searchText}`,
        ),
      ),
    );
    const code = normalizeBarcode(query.q ?? "");
    conditions.push(code ? or(eq(editions.barcode, code), allTerms) : allTerms);
  }
  return conditions;
}

export function listOrder(sort: ListQuery["sort"]) {
  return {
    added: [desc(editions.createdAt), desc(editions.id)],
    title: [asc(editions.titleSortKey), asc(editions.id)],
    creator: [
      sql`${editions.creatorSortKey} = ''`,
      asc(editions.creatorSortKey),
      asc(editions.titleSortKey),
      asc(editions.id),
    ],
    year: [
      sql`${editions.year} is null`,
      asc(editions.year),
      asc(editions.titleSortKey),
      asc(editions.id),
    ],
  }[sort];
}

/** Only for this transaction: how close a word must be to count as a typo. */
export const setWordSimilarity = (tx: { execute: (query: SQL) => unknown }) =>
  tx.execute(sql.raw(`set local pg_trgm.word_similarity_threshold = ${WORD_SIMILARITY}`));
