/**
 * `/api/workspaces/:workspaceId/…`: the wishlist (HAM-6, ADR 0110): editions the collection would
 * like to have and has no copy of yet. A wish is an edition with a `wishes` row; its first copy
 * deletes the row (`insertCopy`).
 *
 * Roles: viewers read; editors add and change. Deleting a wish deletes its edition (a wish has no
 * copies), which the catalogue routes already do. `wantedBy` and every id from the client are
 * checked against the workspace of the route (ADR 0027).
 */
import { editionInputSchema, WISH_PRIORITIES, wishInputSchema } from "@hampster/core";
import { and, count, eq, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { Database } from "../db/client.ts";
import {
  editionCovers,
  editionSnapshots,
  editions,
  users,
  wishes,
  workspaceMembers,
} from "../db/schema.ts";
import { isUniqueViolation } from "../lib/pg-errors.ts";
import { isUuid } from "../lib/uuid.ts";
import { jsonBody, queryParams } from "../lib/validate.ts";
import { editionRow } from "./edition-row.ts";
import {
  listConditions,
  listOrder,
  listQuery,
  PAGE_SIZE,
  setWordSimilarity,
} from "./list-query.ts";
import { snapshotInput } from "./lookup-routes.ts";
import { copyCount } from "./wishes.ts";

const wishListQuery = listQuery.extend({
  priority: z.enum(WISH_PRIORITIES).optional(),
  /** A user id of the collection's members. */
  wantedBy: z.string().max(64).optional(),
});

const createWish = z.object({
  edition: editionInputSchema,
  wish: wishInputSchema,
  /** From the barcode lookup (ADR 0105); ignored unless it is for the edition's barcode. */
  snapshot: snapshotInput.optional(),
});

const notFound = { error: "not_found" as const };

export function wishRoutes({
  db,
  mw: { requireSession, requireWorkspaceRole },
}: {
  db: Database;
  mw: ReturnType<typeof authMiddleware>;
}) {
  async function isMember(workspaceId: string, userId: string) {
    const [row] = await db
      .select({ userId: workspaceMembers.userId })
      .from(workspaceMembers)
      .where(
        and(eq(workspaceMembers.workspaceId, workspaceId), eq(workspaceMembers.userId, userId)),
      );
    return Boolean(row);
  }

  async function editionWithBarcode(workspaceId: string, barcode: string | null) {
    if (barcode === null) return undefined;
    const [row] = await db
      .select({ id: editions.id, title: editions.title, copies: copyCount })
      .from(editions)
      .where(and(eq(editions.workspaceId, workspaceId), eq(editions.barcode, barcode)));
    return row;
  }

  const barcodeExists = (row: { id: string; title: string; copies: number }) => ({
    error: "barcode_exists" as const,
    editionId: row.id,
    title: row.title,
    /** 0: the edition is a wish (HAM-6). */
    copies: row.copies,
  });

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)

      .get(
        "/:workspaceId/wishes",
        requireWorkspaceRole("viewer"),
        queryParams(wishListQuery),
        (c) => {
          const query = c.req.valid("query");
          const workspaceId = c.get("workspace").id;
          const where = and(
            eq(editions.workspaceId, workspaceId),
            query.priority ? eq(wishes.priority, query.priority) : undefined,
            query.wantedBy ? eq(wishes.wantedBy, query.wantedBy) : undefined,
            ...listConditions(query),
          );
          const order = listOrder(query.sort);

          return db.transaction(async (tx) => {
            await setWordSimilarity(tx);
            const [total] = await tx
              .select({ n: count() })
              .from(wishes)
              .innerJoin(editions, eq(editions.id, wishes.editionId))
              .where(where);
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
                priority: wishes.priority,
                note: wishes.note,
                wantedBy: wishes.wantedBy,
                wantedByName: users.name,
              })
              .from(wishes)
              .innerJoin(editions, eq(editions.id, wishes.editionId))
              .leftJoin(editionCovers, eq(editionCovers.editionId, editions.id))
              .leftJoin(users, eq(users.id, wishes.wantedBy))
              .where(where)
              .orderBy(
                // The most wanted first, then the chosen order.
                sql`case ${wishes.priority} when 'high' then 0 when 'normal' then 1 else 2 end`,
                ...order,
              )
              .limit(PAGE_SIZE)
              .offset((query.page - 1) * PAGE_SIZE);
            return c.json({ items, total: total?.n ?? 0, page: query.page, pageSize: PAGE_SIZE });
          });
        },
      )

      // A new wish: an edition without copies, with its wish.
      .post(
        "/:workspaceId/wishes",
        requireWorkspaceRole("editor"),
        jsonBody(createWish),
        async (c) => {
          const { edition, wish, snapshot } = c.req.valid("json");
          const workspaceId = c.get("workspace").id;
          const existing = await editionWithBarcode(workspaceId, edition.barcode);
          if (existing) return c.json(barcodeExists(existing), 409);
          if (wish.wantedBy && !(await isMember(workspaceId, wish.wantedBy)))
            return c.json({ error: "not_a_member" as const }, 400);
          try {
            const id = await db.transaction(async (tx) => {
              const [created] = await tx
                .insert(editions)
                .values({ workspaceId, ...editionRow(edition) })
                .returning({ id: editions.id });
              if (!created) throw new Error("edition insert returned no row");
              await tx.insert(wishes).values({ editionId: created.id, ...wish });
              if (snapshot && snapshot.barcode === edition.barcode)
                await tx.insert(editionSnapshots).values({
                  editionId: created.id,
                  barcode: snapshot.barcode,
                  sources: snapshot.sources,
                  fetchedAt: new Date(snapshot.fetchedAt),
                  values: snapshot.values as unknown as Record<string, unknown>,
                  raw: snapshot.raw as Record<string, string>,
                  coverSourceHash: snapshot.coverSourceHash,
                  releaseIds: snapshot.releaseIds,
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

      // Changes the wish of an edition that is one.
      .put(
        "/:workspaceId/editions/:editionId/wish",
        requireWorkspaceRole("editor"),
        jsonBody(wishInputSchema),
        async (c) => {
          const wish = c.req.valid("json");
          const workspaceId = c.get("workspace").id;
          const editionId = c.req.param("editionId");
          if (!isUuid(editionId)) return c.json(notFound, 404);
          if (wish.wantedBy && !(await isMember(workspaceId, wish.wantedBy)))
            return c.json({ error: "not_a_member" as const }, 400);
          const updated = await db
            .update(wishes)
            .set(wish)
            .where(
              and(
                eq(wishes.editionId, editionId),
                // Only through an edition of this workspace.
                sql`exists (select 1 from ${editions} where ${editions.id} = ${wishes.editionId} and ${editions.workspaceId} = ${workspaceId})`,
              ),
            )
            .returning({ editionId: wishes.editionId });
          if (updated.length === 0) return c.json(notFound, 404);
          return c.json({ id: editionId });
        },
      )
  );
}
