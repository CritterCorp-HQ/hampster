/**
 * `/api/workspaces/:workspaceId/…`: the catalogue (docs/domain/catalog.md, ADR 0103): editions,
 * their copies and covers, and the collection's settings.
 *
 * Roles: viewers read; editors add, change and delete; only owners change the settings.
 * Every id from the client is checked against the workspace of the route (ADR 0027).
 */

import {
  copyInputSchema,
  DEFAULT_CURRENCY,
  editionInputSchema,
  fold,
  isCurrency,
  MEDIA_TYPES,
  normalizeBarcode,
} from "@hampster/core";
import { and, asc, count, desc, eq, exists, ilike, ne, or, type SQL, sql } from "drizzle-orm";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { z } from "zod";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { Database } from "../db/client.ts";
import {
  collectionSettings,
  copies,
  editionCovers,
  editionSnapshots,
  editions,
} from "../db/schema.ts";
import { isUuid } from "../lib/uuid.ts";
import { jsonBody, queryParams } from "../lib/validate.ts";
import { MAX_COVER_BYTES, processCover, UnsupportedImageError } from "./covers.ts";
import { editionRow } from "./edition-row.ts";
import { snapshotInput } from "./lookup-routes.ts";

export const PAGE_SIZE = 48;

/** Similarity a search term needs to match a word of an edition despite a typo (pg_trgm). */
const WORD_SIMILARITY = 0.5;

const listQuery = z.object({
  q: z.string().max(200).optional(),
  type: z.enum(MEDIA_TYPES).optional(),
  format: z.string().max(20).optional(),
  sort: z.enum(["added", "title", "creator", "year"]).default("added"),
  page: z.coerce.number().int().min(1).max(100_000).default(1),
});

const createEdition = z.object({
  edition: editionInputSchema,
  copy: copyInputSchema,
  /** From the ISBN lookup (ADR 0105); ignored unless it is for the edition's barcode. */
  snapshot: snapshotInput.optional(),
});

const coverUpload = z.object({
  data: z.string().max(Math.ceil((MAX_COVER_BYTES * 4) / 3) + 4),
  /** Set when the image is the source's cover, unchanged: the snapshot then records its hash. */
  sourceHash: z.string().max(64).optional(),
});
const coverQuery = z.object({ size: z.enum(["full", "thumb"]).default("full") });

const settingsInput = z.object({
  currency: z.string().refine((code) => isCurrency(code), "invalid_currency"),
});

const notFound = { error: "not_found" as const };

const editionColumns = {
  id: editions.id,
  type: editions.type,
  format: editions.format,
  title: editions.title,
  subtitle: editions.subtitle,
  creators: editions.creators,
  year: editions.year,
  publisher: editions.publisher,
  language: editions.language,
  barcode: editions.barcode,
  note: editions.note,
  sortTitle: editions.sortTitle,
  details: editions.details,
  cover: editionCovers.hash,
  createdAt: editions.createdAt,
};

const copyColumns = {
  id: copies.id,
  condition: copies.condition,
  acquiredOn: copies.acquiredOn,
  purchasePrice: copies.purchasePrice,
  purchaseCurrency: copies.purchaseCurrency,
  note: copies.note,
  createdAt: copies.createdAt,
};

const escapeLike = (text: string) => text.replace(/[\\%_]/g, (char) => `\\${char}`);

/** Whether an error is PostgreSQL's unique violation (directly or wrapped by drizzle). */
function isUniqueViolation(error: unknown): boolean {
  const code = (e: unknown) => (e as { code?: unknown } | null)?.code;
  return code(error) === "23505" || code((error as { cause?: unknown } | null)?.cause) === "23505";
}

export function catalogRoutes({
  db,
  mw: { requireSession, requireWorkspaceRole },
}: {
  db: Database;
  mw: ReturnType<typeof authMiddleware>;
}) {
  async function currencyOf(workspaceId: string) {
    const [row] = await db
      .select({ currency: collectionSettings.currency })
      .from(collectionSettings)
      .where(eq(collectionSettings.workspaceId, workspaceId));
    return row?.currency ?? DEFAULT_CURRENCY;
  }

  /** The edition with this barcode in the workspace (other than `except`), if there is one. */
  async function editionWithBarcode(workspaceId: string, barcode: string | null, except?: string) {
    if (barcode === null) return undefined;
    const [row] = await db
      .select({ id: editions.id, title: editions.title })
      .from(editions)
      .where(
        and(
          eq(editions.workspaceId, workspaceId),
          eq(editions.barcode, barcode),
          except ? ne(editions.id, except) : undefined,
        ),
      );
    return row;
  }

  const barcodeExists = (row: { id: string; title: string }) => ({
    error: "barcode_exists" as const,
    editionId: row.id,
    title: row.title,
  });

  /** The edition's id if it exists in the workspace. */
  async function findEdition(workspaceId: string, editionId: string) {
    if (!isUuid(editionId)) return undefined;
    const [row] = await db
      .select({ id: editions.id })
      .from(editions)
      .where(and(eq(editions.id, editionId), eq(editions.workspaceId, workspaceId)));
    return row?.id;
  }

  /** The copy's price currency: the stored one if given back, otherwise the collection's. */
  async function priceCurrency(
    workspaceId: string,
    copy: { purchasePrice: number | null; purchaseCurrency: string | null },
  ) {
    if (copy.purchasePrice === null) return null;
    return copy.purchaseCurrency ?? (await currencyOf(workspaceId));
  }

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)

      // --- Settings ----------------------------------------------------------------------
      .get("/:workspaceId/collection-settings", requireWorkspaceRole("viewer"), async (c) =>
        c.json({ currency: await currencyOf(c.get("workspace").id) }),
      )
      .put(
        "/:workspaceId/collection-settings",
        requireWorkspaceRole("owner"),
        jsonBody(settingsInput),
        async (c) => {
          const { currency } = c.req.valid("json");
          const workspaceId = c.get("workspace").id;
          await db
            .insert(collectionSettings)
            .values({ workspaceId, currency })
            .onConflictDoUpdate({ target: collectionSettings.workspaceId, set: { currency } });
          return c.json({ currency });
        },
      )

      // --- The media list ----------------------------------------------------------------
      .get("/:workspaceId/media", requireWorkspaceRole("viewer"), queryParams(listQuery), (c) => {
        const query = c.req.valid("query");
        const workspaceId = c.get("workspace").id;

        // Owned media only: an edition without copies is a wish (HAM-6).
        const conditions: (SQL | undefined)[] = [
          eq(editions.workspaceId, workspaceId),
          exists(db.select({ one: sql`1` }).from(copies).where(eq(copies.editionId, editions.id))),
        ];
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
        const where = and(...conditions);

        const order = {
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
        }[query.sort];

        return db.transaction(async (tx) => {
          // Only for this transaction: how close a word must be to count as a typo.
          await tx.execute(
            sql.raw(`set local pg_trgm.word_similarity_threshold = ${WORD_SIMILARITY}`),
          );
          const [total] = await tx.select({ n: count() }).from(editions).where(where);
          const items = await tx
            .select({
              id: editions.id,
              type: editions.type,
              format: editions.format,
              title: editions.title,
              subtitle: editions.subtitle,
              creators: editions.creators,
              year: editions.year,
              cover: editionCovers.hash,
              copies: sql<number>`(select count(*)::int from ${copies} where ${copies.editionId} = ${editions.id})`,
            })
            .from(editions)
            .leftJoin(editionCovers, eq(editionCovers.editionId, editions.id))
            .where(where)
            .orderBy(...order)
            .limit(PAGE_SIZE)
            .offset((query.page - 1) * PAGE_SIZE);
          return c.json({ items, total: total?.n ?? 0, page: query.page, pageSize: PAGE_SIZE });
        });
      })

      // --- Editions ------------------------------------------------------------------------
      // A new edition always comes with its first copy.
      .post(
        "/:workspaceId/editions",
        requireWorkspaceRole("editor"),
        jsonBody(createEdition),
        async (c) => {
          const { edition, copy, snapshot } = c.req.valid("json");
          const workspaceId = c.get("workspace").id;
          const existing = await editionWithBarcode(workspaceId, edition.barcode);
          if (existing) return c.json(barcodeExists(existing), 409);
          const currency = await priceCurrency(workspaceId, copy);
          try {
            const id = await db.transaction(async (tx) => {
              const [created] = await tx
                .insert(editions)
                .values({ workspaceId, ...editionRow(edition) })
                .returning({ id: editions.id });
              if (!created) throw new Error("edition insert returned no row");
              await tx
                .insert(copies)
                .values({ editionId: created.id, ...copy, purchaseCurrency: currency });
              if (snapshot && snapshot.barcode === edition.barcode)
                await tx.insert(editionSnapshots).values({
                  editionId: created.id,
                  barcode: snapshot.barcode,
                  sources: snapshot.sources,
                  fetchedAt: new Date(snapshot.fetchedAt),
                  values: snapshot.values as unknown as Record<string, unknown>,
                  raw: snapshot.raw as Record<string, string>,
                  coverSourceHash: snapshot.coverSourceHash,
                });
              return created.id;
            });
            return c.json({ id }, 201);
          } catch (error) {
            // Someone else saved the same barcode in the meantime.
            const winner = isUniqueViolation(error)
              ? await editionWithBarcode(workspaceId, edition.barcode)
              : undefined;
            if (winner) return c.json(barcodeExists(winner), 409);
            throw error;
          }
        },
      )
      .get("/:workspaceId/editions/:editionId", requireWorkspaceRole("viewer"), async (c) => {
        const editionId = c.req.param("editionId");
        if (!isUuid(editionId)) return c.json(notFound, 404);
        const [edition] = await db
          .select(editionColumns)
          .from(editions)
          .leftJoin(editionCovers, eq(editionCovers.editionId, editions.id))
          .where(and(eq(editions.id, editionId), eq(editions.workspaceId, c.get("workspace").id)));
        if (!edition) return c.json(notFound, 404);
        const editionCopies = await db
          .select(copyColumns)
          .from(copies)
          .where(eq(copies.editionId, edition.id))
          .orderBy(asc(copies.createdAt), asc(copies.id));
        const [snapshot] = await db
          .select({
            sources: editionSnapshots.sources,
            fetchedAt: editionSnapshots.fetchedAt,
            barcode: editionSnapshots.barcode,
          })
          .from(editionSnapshots)
          .where(eq(editionSnapshots.editionId, edition.id));
        return c.json({
          ...edition,
          copies: editionCopies,
          source: snapshot ? { sources: snapshot.sources, fetchedAt: snapshot.fetchedAt } : null,
        });
      })
      .put(
        "/:workspaceId/editions/:editionId",
        requireWorkspaceRole("editor"),
        jsonBody(editionInputSchema),
        async (c) => {
          const edition = c.req.valid("json");
          const workspaceId = c.get("workspace").id;
          const editionId = await findEdition(workspaceId, c.req.param("editionId"));
          if (!editionId) return c.json(notFound, 404);
          const existing = await editionWithBarcode(workspaceId, edition.barcode, editionId);
          if (existing) return c.json(barcodeExists(existing), 409);
          try {
            await db.transaction(async (tx) => {
              await tx.update(editions).set(editionRow(edition)).where(eq(editions.id, editionId));
              // The snapshot is about the barcode it was looked up with (ADR 0105).
              await tx
                .delete(editionSnapshots)
                .where(
                  and(
                    eq(editionSnapshots.editionId, editionId),
                    sql`${editionSnapshots.barcode} is distinct from ${edition.barcode}`,
                  ),
                );
            });
          } catch (error) {
            const winner = isUniqueViolation(error)
              ? await editionWithBarcode(workspaceId, edition.barcode, editionId)
              : undefined;
            if (winner) return c.json(barcodeExists(winner), 409);
            throw error;
          }
          return c.json({ id: editionId });
        },
      )
      // Deletes the edition with all its copies and its cover.
      .delete("/:workspaceId/editions/:editionId", requireWorkspaceRole("editor"), async (c) => {
        const editionId = await findEdition(c.get("workspace").id, c.req.param("editionId"));
        if (!editionId) return c.json(notFound, 404);
        await db.delete(editions).where(eq(editions.id, editionId));
        return c.body(null, 204);
      })

      // --- Copies ----------------------------------------------------------------------------
      .post(
        "/:workspaceId/editions/:editionId/copies",
        requireWorkspaceRole("editor"),
        jsonBody(copyInputSchema),
        async (c) => {
          const copy = c.req.valid("json");
          const workspaceId = c.get("workspace").id;
          const editionId = await findEdition(workspaceId, c.req.param("editionId"));
          if (!editionId) return c.json(notFound, 404);
          const [created] = await db
            .insert(copies)
            .values({
              editionId,
              ...copy,
              purchaseCurrency: await priceCurrency(workspaceId, copy),
            })
            .returning({ id: copies.id });
          return c.json({ id: created?.id }, 201);
        },
      )
      .put(
        "/:workspaceId/editions/:editionId/copies/:copyId",
        requireWorkspaceRole("editor"),
        jsonBody(copyInputSchema),
        async (c) => {
          const copy = c.req.valid("json");
          const workspaceId = c.get("workspace").id;
          const editionId = await findEdition(workspaceId, c.req.param("editionId"));
          const copyId = c.req.param("copyId");
          if (!editionId || !isUuid(copyId)) return c.json(notFound, 404);
          const updated = await db
            .update(copies)
            .set({ ...copy, purchaseCurrency: await priceCurrency(workspaceId, copy) })
            .where(and(eq(copies.id, copyId), eq(copies.editionId, editionId)))
            .returning({ id: copies.id });
          if (updated.length === 0) return c.json(notFound, 404);
          return c.json({ id: copyId });
        },
      )
      // Deleting the last copy deletes the edition too: an edition without copies would be a wish.
      .delete(
        "/:workspaceId/editions/:editionId/copies/:copyId",
        requireWorkspaceRole("editor"),
        async (c) => {
          const editionId = await findEdition(c.get("workspace").id, c.req.param("editionId"));
          const copyId = c.req.param("copyId");
          if (!editionId || !isUuid(copyId)) return c.json(notFound, 404);
          const result = await db.transaction(async (tx) => {
            // Serializes concurrent deletes of the same edition's copies.
            await tx.execute(
              sql`select 1 from ${editions} where ${editions.id} = ${editionId} for update`,
            );
            const deleted = await tx
              .delete(copies)
              .where(and(eq(copies.id, copyId), eq(copies.editionId, editionId)))
              .returning({ id: copies.id });
            if (deleted.length === 0) return null;
            const [left] = await tx
              .select({ n: count() })
              .from(copies)
              .where(eq(copies.editionId, editionId));
            if ((left?.n ?? 0) > 0) return { editionDeleted: false };
            await tx.delete(editions).where(eq(editions.id, editionId));
            return { editionDeleted: true };
          });
          if (!result) return c.json(notFound, 404);
          return c.json(result);
        },
      )

      // --- Covers (ADR 0104) -----------------------------------------------------------------
      // JSON with the image as base64: the API only accepts JSON bodies (ADR 0026).
      .put(
        "/:workspaceId/editions/:editionId/cover",
        requireWorkspaceRole("editor"),
        bodyLimit({
          maxSize: Math.ceil((MAX_COVER_BYTES * 4) / 3) + 1024,
          onError: (c) => c.json({ error: "too_large" as const }, 413),
        }),
        jsonBody(coverUpload),
        async (c) => {
          const editionId = await findEdition(c.get("workspace").id, c.req.param("editionId"));
          if (!editionId) return c.json(notFound, 404);
          const bytes = Buffer.from(c.req.valid("json").data, "base64");
          if (bytes.length > MAX_COVER_BYTES) return c.json({ error: "too_large" as const }, 413);
          let cover: Awaited<ReturnType<typeof processCover>>;
          try {
            cover = await processCover(bytes);
          } catch (error) {
            if (error instanceof UnsupportedImageError)
              return c.json({ error: "unsupported_image" as const }, 415);
            throw error;
          }
          const { sourceHash } = c.req.valid("json");
          await db.transaction(async (tx) => {
            await tx
              .insert(editionCovers)
              .values({ editionId, ...cover })
              .onConflictDoUpdate({ target: editionCovers.editionId, set: cover });
            // The source's own cover, unchanged: remember the hash it is stored under.
            if (sourceHash)
              await tx
                .update(editionSnapshots)
                .set({ coverStoredHash: cover.hash })
                .where(
                  and(
                    eq(editionSnapshots.editionId, editionId),
                    eq(editionSnapshots.coverSourceHash, sourceHash),
                  ),
                );
          });
          return c.json({ cover: cover.hash });
        },
      )
      .delete(
        "/:workspaceId/editions/:editionId/cover",
        requireWorkspaceRole("editor"),
        async (c) => {
          const editionId = await findEdition(c.get("workspace").id, c.req.param("editionId"));
          if (!editionId) return c.json(notFound, 404);
          await db.delete(editionCovers).where(eq(editionCovers.editionId, editionId));
          return c.body(null, 204);
        },
      )
      // The URL carries the hash (`?v=`), so a changed cover is a new URL and browsers may keep
      // each one for good.
      .get(
        "/:workspaceId/editions/:editionId/cover",
        requireWorkspaceRole("viewer"),
        queryParams(coverQuery),
        async (c) => {
          const editionId = await findEdition(c.get("workspace").id, c.req.param("editionId"));
          if (!editionId) return c.json(notFound, 404);
          const { size } = c.req.valid("query");
          const [row] = await db
            .select({
              hash: editionCovers.hash,
              data: size === "thumb" ? editionCovers.thumbnail : editionCovers.image,
            })
            .from(editionCovers)
            .where(eq(editionCovers.editionId, editionId));
          if (!row) return c.json(notFound, 404);
          const etag = `"${row.hash}-${size}"`;
          const headers = {
            etag,
            "cache-control": "private, max-age=31536000, immutable",
          };
          if (c.req.header("if-none-match") === etag) return c.body(null, 304, headers);
          return c.body(new Uint8Array(row.data), 200, {
            ...headers,
            "content-type": "image/webp",
          });
        },
      )
  );
}
