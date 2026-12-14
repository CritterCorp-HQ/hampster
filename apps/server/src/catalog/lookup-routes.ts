/**
 * `/api/workspaces/:workspaceId/…`: metadata from external sources (HAM-2, ADR 0105): the ISBN
 * lookup of "Medium hinzufügen", the refresh of an edition and the collection's data sources.
 *
 * Roles: editors look up and refresh; only owners switch sources on and off.
 */
import {
  BOOK_SOURCES,
  compareCover,
  compareWithSource,
  type Edition,
  editionInputSchema,
  FORMATS,
  normalizeBarcode,
  type SourceValues,
  sourceValuesSchema,
  VALUE_FIELDS,
  valuesOfEdition,
} from "@hampster/core";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import { z } from "zod";
import type { authMiddleware, SessionEnv } from "../auth/middleware.ts";
import type { Database } from "../db/client.ts";
import { dataSources, editionCovers, editionSnapshots, editions } from "../db/schema.ts";
import { type LookupResult, lookupBook } from "../integrations/lookup.ts";
import { isUuid } from "../lib/uuid.ts";
import { jsonBody } from "../lib/validate.ts";
import { MAX_COVER_BYTES, processCover, UnsupportedImageError } from "./covers.ts";
import { editionRow } from "./edition-row.ts";

const sourceId = z.enum(BOOK_SOURCES);
const MAX_RAW = 400_000;

/** What a lookup hands the form and the form hands back on save (ADR 0105). */
export const snapshotInput = z.object({
  barcode: z.string().max(13),
  sources: z.array(sourceId).max(BOOK_SOURCES.length),
  fetchedAt: z.iso.datetime(),
  values: sourceValuesSchema,
  raw: z.partialRecord(sourceId, z.string().max(MAX_RAW)).default({}),
  coverSourceHash: z.string().max(64).nullable(),
});
export type SnapshotInput = z.infer<typeof snapshotInput>;

const lookupInput = z.object({ code: z.string().max(40) });
const coverInput = z.object({
  data: z.string().max(Math.ceil((MAX_COVER_BYTES * 4) / 3) + 4),
  sourceHash: z.string().max(64),
});
const applyInput = z.object({
  /** The values of the selected fields, by field. */
  fields: sourceValuesSchema.partial(),
  snapshot: snapshotInput,
  cover: coverInput.optional(),
});

const notFound = { error: "not_found" as const };

/** Only ISBNs have sources so far (HAM-4 and HAM-5 add films and records). */
const isIsbn = (barcode: string) => barcode.startsWith("978") || barcode.startsWith("979");

export function lookupRoutes({
  db,
  mw: { requireSession, requireWorkspaceRole },
  fetch,
}: {
  db: Database;
  mw: ReturnType<typeof authMiddleware>;
  fetch: typeof globalThis.fetch;
}) {
  async function sourceRows(workspaceId: string) {
    const rows = await db
      .select()
      .from(dataSources)
      .where(eq(dataSources.workspaceId, workspaceId));
    return BOOK_SOURCES.map((id) => {
      const row = rows.find((r) => r.source === id);
      return {
        id,
        enabled: row?.enabled ?? true,
        lastSuccessAt: row?.lastSuccessAt ?? null,
        lastErrorAt: row?.lastErrorAt ?? null,
        lastError: row?.lastError ?? null,
      };
    });
  }

  /** Asks the enabled sources and records each one's outcome in the collection's status. */
  async function ask(workspaceId: string, isbn: string): Promise<LookupResult> {
    const rows = await sourceRows(workspaceId);
    const enabled = rows.filter((row) => row.enabled).map((row) => row.id);
    const result = await lookupBook({ isbn, enabled, fetch });
    const now = new Date();
    for (const outcome of result.outcomes) {
      const patch =
        outcome.status === "error"
          ? { lastErrorAt: now, lastError: outcome.message.slice(0, 200) }
          : { lastSuccessAt: now };
      await db
        .insert(dataSources)
        .values({ workspaceId, source: outcome.id, ...patch })
        .onConflictDoUpdate({ target: [dataSources.workspaceId, dataSources.source], set: patch });
    }
    return result;
  }

  const toSnapshot = (result: LookupResult, fetchedAt: Date): SnapshotInput | null => {
    const sources = result.outcomes.filter((o) => o.status === "ok").map((o) => o.id);
    if (sources.length === 0) return null;
    return {
      barcode: result.isbn,
      sources,
      fetchedAt: fetchedAt.toISOString(),
      values: result.values,
      raw: result.raw,
      coverSourceHash: result.cover?.hash ?? null,
    };
  };

  const coverPayload = (result: LookupResult) =>
    result.cover
      ? {
          data: Buffer.from(result.cover.image).toString("base64"),
          hash: result.cover.hash,
          source: result.cover.source,
        }
      : null;

  async function findEdition(workspaceId: string, editionId: string) {
    if (!isUuid(editionId)) return undefined;
    const [row] = await db
      .select()
      .from(editions)
      .where(and(eq(editions.id, editionId), eq(editions.workspaceId, workspaceId)));
    return row;
  }

  return (
    new Hono<SessionEnv>()
      .use("*", requireSession)

      // --- The ISBN lookup of "Medium hinzufügen" -------------------------------------------
      .post(
        "/:workspaceId/lookup",
        requireWorkspaceRole("editor"),
        jsonBody(lookupInput),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const barcode = normalizeBarcode(c.req.valid("json").code);
          if (barcode === null) return c.json({ error: "invalid_barcode" as const }, 400);

          const [existing] = await db
            .select({ id: editions.id, title: editions.title })
            .from(editions)
            .where(and(eq(editions.workspaceId, workspaceId), eq(editions.barcode, barcode)));
          if (existing)
            return c.json({
              status: "exists" as const,
              barcode,
              editionId: existing.id,
              title: existing.title,
            });

          // No source knows a non-ISBN EAN yet: the form opens with only the barcode.
          if (!isIsbn(barcode))
            return c.json({ status: "not_found" as const, barcode, outcomes: [] });

          const result = await ask(workspaceId, barcode);
          const snapshot = toSnapshot(result, new Date());
          if (!snapshot)
            return c.json({ status: "not_found" as const, barcode, outcomes: result.outcomes });
          return c.json({
            status: "found" as const,
            barcode,
            values: result.values,
            outcomes: result.outcomes,
            cover: coverPayload(result),
            snapshot,
          });
        },
      )

      // --- Refresh an edition from its sources -----------------------------------------------
      // Preview: what differs, which fields are preselected. Nothing is written but the status.
      .post(
        "/:workspaceId/editions/:editionId/refresh",
        requireWorkspaceRole("editor"),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const edition = await findEdition(workspaceId, c.req.param("editionId"));
          if (!edition) return c.json(notFound, 404);
          if (!edition.barcode || !isIsbn(edition.barcode))
            return c.json({ error: "no_barcode" as const }, 400);

          const result = await ask(workspaceId, edition.barcode);
          const snapshot = toSnapshot(result, new Date());
          if (!snapshot) return c.json({ status: "no_data" as const, outcomes: result.outcomes });

          const [stored] = await db
            .select()
            .from(editionSnapshots)
            .where(eq(editionSnapshots.editionId, edition.id));
          const [cover] = await db
            .select({ hash: editionCovers.hash })
            .from(editionCovers)
            .where(eq(editionCovers.editionId, edition.id));
          const old = stored && stored.barcode === edition.barcode ? stored : null;

          const differences = compareWithSource(
            valuesOfEdition(edition),
            result.values,
            old ? (old.values as unknown as SourceValues) : null,
          );
          const coverState = compareCover(
            cover?.hash ?? null,
            result.cover?.hash ?? null,
            old ? { source: old.coverSourceHash, stored: old.coverStoredHash } : null,
          );
          const sourceCover = coverPayload(result);
          return c.json({
            status:
              differences.length === 0 && !coverState.offered
                ? ("current" as const)
                : ("differences" as const),
            outcomes: result.outcomes,
            differences,
            cover: coverState.offered && sourceCover ? { ...coverState, ...sourceCover } : null,
            snapshot,
          });
        },
      )
      // Applies the selected fields (and cover) and replaces the snapshot.
      .post(
        "/:workspaceId/editions/:editionId/refresh/apply",
        requireWorkspaceRole("editor"),
        jsonBody(applyInput),
        async (c) => {
          const workspaceId = c.get("workspace").id;
          const edition = await findEdition(workspaceId, c.req.param("editionId"));
          if (!edition) return c.json(notFound, 404);
          const { fields, snapshot, cover } = c.req.valid("json");
          if (snapshot.barcode !== edition.barcode)
            return c.json({ error: "barcode_changed" as const }, 409);

          const current = valuesOfEdition(edition);
          const next: SourceValues = { ...current };
          for (const field of VALUE_FIELDS) {
            if (field in fields)
              (next as unknown as Record<string, unknown>)[field] = fields[field];
          }
          const type = edition.type as keyof typeof FORMATS;
          const formats = FORMATS[type] as readonly string[];
          const parsed = editionInputSchema.safeParse({
            type: edition.type,
            format: next.format && formats.includes(next.format) ? next.format : edition.format,
            title: next.title ?? edition.title,
            subtitle: next.subtitle,
            creators: next.creators,
            year: next.year,
            publisher: next.publisher,
            language: next.language,
            barcode: edition.barcode,
            note: edition.note,
            sortTitle: edition.sortTitle,
            details: { ...edition.details, ...(type === "book" ? { pages: next.pages } : {}) },
          });
          if (!parsed.success) return c.json({ error: "invalid_request" as const }, 400);

          let processed: Awaited<ReturnType<typeof processCover>> | undefined;
          if (cover) {
            try {
              processed = await processCover(Buffer.from(cover.data, "base64"));
            } catch (error) {
              if (error instanceof UnsupportedImageError)
                return c.json({ error: "unsupported_image" as const }, 415);
              throw error;
            }
          }

          await db.transaction(async (tx) => {
            await tx
              .update(editions)
              .set(editionRow(parsed.data as Edition))
              .where(eq(editions.id, edition.id));
            if (processed)
              await tx
                .insert(editionCovers)
                .values({ editionId: edition.id, ...processed })
                .onConflictDoUpdate({ target: editionCovers.editionId, set: processed });
            // Without a new cover the stored hash stays, so an uploaded cover keeps counting as corrected.
            const [old] = await tx
              .select()
              .from(editionSnapshots)
              .where(eq(editionSnapshots.editionId, edition.id));
            const row = {
              barcode: snapshot.barcode,
              sources: snapshot.sources,
              fetchedAt: new Date(snapshot.fetchedAt),
              values: snapshot.values as unknown as Record<string, unknown>,
              raw: snapshot.raw as Record<string, string>,
              coverSourceHash: snapshot.coverSourceHash,
              coverStoredHash: processed ? processed.hash : (old?.coverStoredHash ?? null),
            };
            await tx
              .insert(editionSnapshots)
              .values({ editionId: edition.id, ...row })
              .onConflictDoUpdate({ target: editionSnapshots.editionId, set: row });
          });
          return c.json({ id: edition.id });
        },
      )

      // --- The collection's data sources (owners) ---------------------------------------------
      .get("/:workspaceId/data-sources", requireWorkspaceRole("owner"), async (c) =>
        c.json({ sources: await sourceRows(c.get("workspace").id) }),
      )
      .put(
        "/:workspaceId/data-sources/:source",
        requireWorkspaceRole("owner"),
        jsonBody(z.object({ enabled: z.boolean() })),
        async (c) => {
          const source = sourceId.safeParse(c.req.param("source"));
          if (!source.success) return c.json(notFound, 404);
          const workspaceId = c.get("workspace").id;
          const { enabled } = c.req.valid("json");
          await db
            .insert(dataSources)
            .values({ workspaceId, source: source.data, enabled })
            .onConflictDoUpdate({
              target: [dataSources.workspaceId, dataSources.source],
              set: { enabled },
            });
          return c.json({ sources: await sourceRows(workspaceId) });
        },
      )
  );
}
