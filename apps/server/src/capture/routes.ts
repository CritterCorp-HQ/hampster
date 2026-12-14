/**
 * `/api/workspaces/:workspaceId/…`: capture through stored scans (HAM-3, ADR 0106): posting a
 * scan, the person's last scans, undo, and the queue "Zu klären" with its actions.
 *
 * Roles: editors and owners only; viewers have neither capture nor queue.
 */
import {
  copyDefaultsSchema,
  normalizeBarcode,
  QUEUE_STATUSES,
  SOURCE_IDS,
  scanTypeSchema,
} from "@hampster/core";
import { and, count, desc, eq, gte, inArray, sql } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { LookupService, ScanCandidate } from "../catalog/lookup-service.ts";
import { insertCopy } from "../catalog/wishes.ts";
import type { Database } from "../db/client.ts";
import { copies, dataSources, editionCovers, editions, scans, users } from "../db/schema.ts";
import { isUuid } from "../lib/uuid.ts";
import { jsonBody } from "../lib/validate.ts";
import { addEditionFromResult } from "./add-edition.ts";
import type { ScanWorker } from "./worker.ts";

/** "Last scans" are the person's own of this many hours; after a longer pause the list is empty. */
export const RECENT_HOURS = 4;
const RECENT_LIMIT = 100;
const QUEUE_LIMIT = 500;

const scanInput = copyDefaultsSchema.extend({
  code: z.string().max(40),
  /** The type choice of the capture screen (ADR 0107). */
  type: scanTypeSchema.default("auto"),
});
const pickInput = z.object({ index: z.number().int().min(0) });
const resolveInput = z.object({ editionId: z.string().refine(isUuid) });

const notFound = { error: "not_found" as const };
const wrongState = { error: "wrong_state" as const };

const scanColumns = {
  id: scans.id,
  code: scans.code,
  status: scans.status,
  condition: scans.condition,
  acquiredOn: scans.acquiredOn,
  editionId: scans.editionId,
  title: sql<string | null>`coalesce(${editions.title}, ${scans.title})`,
  cover: editionCovers.hash,
  detail: scans.detail,
  mediaType: scans.mediaType,
  candidates: scans.candidates,
  createdAt: scans.createdAt,
  createdBy: scans.createdBy,
  createdByName: users.name,
};

export function captureRoutes({
  db,
  mw: { requireSession, requireWorkspaceRole },
  worker,
  lookup,
}: {
  db: Database;
  mw: ReturnType<typeof authMiddleware>;
  worker: ScanWorker;
  lookup: LookupService;
}) {
  const selectScans = () =>
    db
      .select(scanColumns)
      .from(scans)
      .leftJoin(editions, eq(editions.id, scans.editionId))
      .leftJoin(editionCovers, eq(editionCovers.editionId, scans.editionId))
      .leftJoin(users, eq(users.id, scans.createdBy));

  /** Marks the releases of an `ambiguous` entry that the collection already has. */
  async function withOwned<T extends { candidates: { items: unknown[]; total: number } | null }>(
    workspaceId: string,
    items: T[],
  ) {
    return Promise.all(
      items.map(async (item) =>
        item.candidates
          ? {
              ...item,
              candidates: {
                total: item.candidates.total,
                items: await lookup.markOwned(
                  workspaceId,
                  item.candidates.items as ScanCandidate[],
                ),
              },
            }
          : item,
      ),
    );
  }

  /**
   * Adds one copy with the scan's defaults to an edition of the collection and resolves the scan
   * (`exists` or `ambiguous`); `null` if the scan was in another state, `"gone"` if the edition is.
   */
  async function addCopyOf(scan: typeof scans.$inferSelect, editionId: string) {
    return db.transaction(async (tx) => {
      const [edition] = await tx
        .select({ id: editions.id })
        .from(editions)
        .where(and(eq(editions.id, editionId), eq(editions.workspaceId, scan.workspaceId)))
        .for("update");
      if (!edition) return "gone" as const;
      const [marked] = await tx
        .update(scans)
        .set({
          status: "resolved",
          editionId: edition.id,
          candidates: null,
          finishedAt: new Date(),
        })
        .where(and(eq(scans.id, scan.id), inArray(scans.status, ["exists", "ambiguous"])))
        .returning({ id: scans.id });
      if (!marked) return null;
      // A wished-for edition is owned with its first copy (HAM-6).
      const copy = await insertCopy(tx, edition.id, {
        condition: scan.condition,
        acquiredOn: scan.acquiredOn,
      });
      await tx
        .update(scans)
        .set({ copyId: copy?.id ?? null })
        .where(eq(scans.id, scan.id));
      return { editionId: edition.id };
    });
  }

  async function findScan(workspaceId: string, scanId: string) {
    if (!isUuid(scanId)) return undefined;
    const [row] = await db
      .select()
      .from(scans)
      .where(and(eq(scans.id, scanId), eq(scans.workspaceId, workspaceId)));
    return row;
  }

  /** Moves a scan that is in one of `from` to `status`; false if it was in another state. */
  async function transition(
    scanId: string,
    from: readonly string[],
    set: Partial<typeof scans.$inferInsert>,
  ) {
    const changed = await db
      .update(scans)
      .set(set)
      .where(and(eq(scans.id, scanId), inArray(scans.status, [...from])))
      .returning({ id: scans.id });
    return changed.length > 0;
  }

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)

      // The request answers at once; the worker does the rest.
      .post(
        "/:workspaceId/scans",
        requireWorkspaceRole("editor"),
        jsonBody(scanInput),
        async (c) => {
          const { code, condition, acquiredOn, type } = c.req.valid("json");
          const barcode = normalizeBarcode(code);
          if (barcode === null) return c.json({ error: "invalid_barcode" as const }, 400);
          const [created] = await db
            .insert(scans)
            .values({
              workspaceId: c.get("workspace").id,
              createdBy: c.get("user").id,
              code: barcode,
              condition,
              acquiredOn,
              mediaType: type,
            })
            .returning({ id: scans.id });
          if (!created) throw new Error("scan insert returned no row");
          worker.kick();
          return c.json({ id: created.id, code: barcode }, 201);
        },
      )

      // The person's own scans of the last hours, newest first.
      .get("/:workspaceId/scans", requireWorkspaceRole("editor"), async (c) => {
        const since = new Date(Date.now() - RECENT_HOURS * 60 * 60 * 1000);
        const items = await selectScans()
          .where(
            and(
              eq(scans.workspaceId, c.get("workspace").id),
              eq(scans.createdBy, c.get("user").id),
              gte(scans.createdAt, since),
            ),
          )
          .orderBy(desc(scans.createdAt), desc(scans.id))
          .limit(RECENT_LIMIT);
        // Editors can't read the data sources (owners' settings), but need to know when none is on.
        const switches = await db
          .select({ enabled: dataSources.enabled })
          .from(dataSources)
          .where(eq(dataSources.workspaceId, c.get("workspace").id));
        const allSourcesDisabled =
          switches.filter((row) => !row.enabled).length === SOURCE_IDS.length;
        return c.json({ items, allSourcesDisabled });
      })

      // The queue "Zu klären": the whole collection's, oldest first.
      .get("/:workspaceId/scans/queue", requireWorkspaceRole("editor"), async (c) => {
        const where = and(
          eq(scans.workspaceId, c.get("workspace").id),
          inArray(scans.status, [...QUEUE_STATUSES]),
        );
        const [total] = await db.select({ n: count() }).from(scans).where(where);
        const items = await selectScans()
          .where(where)
          .orderBy(scans.createdAt, scans.id)
          .limit(QUEUE_LIMIT);
        return c.json({
          items: await withOwned(c.get("workspace").id, items),
          total: total?.n ?? 0,
        });
      })

      .get("/:workspaceId/scans/:scanId", requireWorkspaceRole("editor"), async (c) => {
        const scan = await findScan(c.get("workspace").id, c.req.param("scanId"));
        if (!scan) return c.json(notFound, 404);
        const [item] = await selectScans().where(eq(scans.id, scan.id));
        return c.json(item);
      })

      // "Rückgängig": deletes the copy this scan created, and the edition too if the scan created
      // it and it has no other copies.
      .post("/:workspaceId/scans/:scanId/undo", requireWorkspaceRole("editor"), async (c) => {
        const scan = await findScan(c.get("workspace").id, c.req.param("scanId"));
        if (!scan) return c.json(notFound, 404);
        const result = await db.transaction(async (tx) => {
          if (scan.editionId) {
            // Serializes with other copies being added to or removed from the same edition.
            await tx.execute(
              sql`select 1 from ${editions} where ${editions.id} = ${scan.editionId} for update`,
            );
          }
          const [marked] = await tx
            .update(scans)
            .set({ status: "undone", finishedAt: new Date() })
            .where(and(eq(scans.id, scan.id), eq(scans.status, "added")))
            .returning({ id: scans.id });
          if (!marked) return null;
          if (scan.copyId) await tx.delete(copies).where(eq(copies.id, scan.copyId));
          let editionDeleted = false;
          if (scan.createdEdition && scan.editionId) {
            const [left] = await tx
              .select({ n: count() })
              .from(copies)
              .where(eq(copies.editionId, scan.editionId));
            if ((left?.n ?? 0) === 0) {
              await tx.delete(editions).where(eq(editions.id, scan.editionId));
              editionDeleted = true;
            }
          }
          return { editionDeleted };
        });
        if (!result) return c.json(wrongState, 409);
        return c.json(result);
      })

      // In the queue the same as "Rückgängig": drops the entry.
      .post("/:workspaceId/scans/:scanId/discard", requireWorkspaceRole("editor"), async (c) => {
        const scan = await findScan(c.get("workspace").id, c.req.param("scanId"));
        if (!scan) return c.json(notFound, 404);
        if (
          !(await transition(scan.id, QUEUE_STATUSES, {
            status: "discarded",
            finishedAt: new Date(),
          }))
        )
          return c.json(wrongState, 409);
        return c.json({ id: scan.id });
      })

      // "Erneut versuchen": the sources may answer now.
      .post("/:workspaceId/scans/:scanId/retry", requireWorkspaceRole("editor"), async (c) => {
        const scan = await findScan(c.get("workspace").id, c.req.param("scanId"));
        if (!scan) return c.json(notFound, 404);
        if (!(await transition(scan.id, ["unreachable"], { status: "waiting", detail: null })))
          return c.json(wrongState, 409);
        worker.kick();
        return c.json({ id: scan.id });
      })

      // "Noch ein Exemplar": one more copy of the edition the code already belongs to.
      .post("/:workspaceId/scans/:scanId/copy", requireWorkspaceRole("editor"), async (c) => {
        const scan = await findScan(c.get("workspace").id, c.req.param("scanId"));
        if (!scan) return c.json(notFound, 404);
        if (scan.status !== "exists" || !scan.editionId) return c.json(wrongState, 409);
        const result = await addCopyOf(scan, scan.editionId);
        if (result === "gone") return c.json(notFound, 404);
        if (!result) return c.json(wrongState, 409);
        return c.json(result);
      })

      // "Das ist es": the person picked one of the releases an `ambiguous` scan lists.
      .post(
        "/:workspaceId/scans/:scanId/pick",
        requireWorkspaceRole("editor"),
        jsonBody(pickInput),
        async (c) => {
          const scan = await findScan(c.get("workspace").id, c.req.param("scanId"));
          if (!scan) return c.json(notFound, 404);
          if (scan.status !== "ambiguous") return c.json(wrongState, 409);
          const picked = (scan.candidates?.items as ScanCandidate[] | undefined)?.[
            c.req.valid("json").index
          ];
          if (!picked) return c.json(notFound, 404);

          // A release the collection has already: one more copy, not a second edition.
          const [owned] = await lookup.markOwned(scan.workspaceId, [picked]);
          if (owned?.owned) {
            const copied = await addCopyOf(scan, owned.owned.editionId);
            if (copied === "gone") return c.json(notFound, 404);
            if (!copied) return c.json(wrongState, 409);
            return c.json({ editionId: owned.owned.editionId, status: "resolved" as const });
          }

          const located = await lookup.locateById(
            scan.workspaceId,
            scan.code,
            picked.ids,
            picked.type ?? "music",
          );
          if (located.kind !== "found") return c.json({ error: "unreachable" as const }, 503);
          const added = await addEditionFromResult({
            db,
            lookup,
            scan,
            type: located.type,
            result: located.result,
          });
          if (added.status === "no_data") return c.json({ error: "unreachable" as const }, 503);
          const done =
            added.status === "added"
              ? {
                  status: "added" as const,
                  editionId: added.editionId,
                  copyId: added.copyId,
                  createdEdition: true,
                }
              : { status: "exists" as const, editionId: added.editionId, createdEdition: false };
          if (
            !(await transition(scan.id, ["ambiguous"], {
              ...done,
              title: added.title,
              candidates: null,
              finishedAt: done.status === "added" ? new Date() : null,
            }))
          )
            return c.json(wrongState, 409);
          return c.json({ editionId: added.editionId, status: done.status });
        },
      )

      // The entry was dealt with by adding the medium by hand ("Medium hinzufügen" from the queue).
      .post(
        "/:workspaceId/scans/:scanId/resolve",
        requireWorkspaceRole("editor"),
        jsonBody(resolveInput),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const scan = await findScan(workspaceId, c.req.param("scanId"));
          if (!scan) return c.json(notFound, 404);
          const { editionId } = c.req.valid("json");
          const [edition] = await db
            .select({ id: editions.id, title: editions.title })
            .from(editions)
            .where(and(eq(editions.id, editionId), eq(editions.workspaceId, workspaceId)));
          if (!edition) return c.json(notFound, 404);
          if (
            !(await transition(scan.id, QUEUE_STATUSES, {
              status: "resolved",
              editionId: edition.id,
              title: edition.title,
              finishedAt: new Date(),
            }))
          )
            return c.json(wrongState, 409);
          return c.json({ id: scan.id });
        },
      )
  );
}
