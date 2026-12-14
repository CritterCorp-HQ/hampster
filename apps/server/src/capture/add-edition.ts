/**
 * Creates the edition a scan found, with its first copy (from the scan's copy defaults), the
 * source snapshot and the cover. Shared by the worker (one release fits) and the queue (a person
 * picked one of several, HAM-5).
 */
import {
  detailsOfValues,
  editionInputSchema,
  FORMATS,
  type SourcedType,
  type SourceValues,
} from "@hampster/core";
import { and, eq } from "drizzle-orm";
import { editionRow } from "../catalog/edition-row.ts";
import type { LookupService } from "../catalog/lookup-service.ts";
import type { Database } from "../db/client.ts";
import { copies, editionCovers, editionSnapshots, editions, type scans } from "../db/schema.ts";
import type { LookupResult } from "../integrations/lookup.ts";
import { isUniqueViolation } from "../lib/pg-errors.ts";

type ScanRow = typeof scans.$inferSelect;

export type AddResult =
  | { status: "no_data" }
  | { status: "exists"; editionId: string; title: string }
  | { status: "added"; editionId: string; copyId: string | null; title: string };

export async function addEditionFromResult({
  db,
  lookup,
  scan,
  type,
  result,
}: {
  db: Database;
  lookup: LookupService;
  scan: ScanRow;
  type: SourcedType;
  result: LookupResult;
}): Promise<AddResult> {
  const snapshot = lookup.toSnapshot(result, new Date());
  if (!snapshot) return { status: "no_data" };

  const values = result.values as SourceValues;
  const formats: readonly string[] = FORMATS[type];
  const parsed = editionInputSchema.safeParse({
    type,
    title: values.title,
    subtitle: values.subtitle,
    creators: values.creators,
    year: values.year,
    publisher: values.publisher,
    language: values.language,
    format: values.format && formats.includes(values.format) ? values.format : null,
    barcode: scan.code,
    details: detailsOfValues(type, values),
  });
  if (!parsed.success) return { status: "no_data" };
  const edition = parsed.data;

  try {
    return await db.transaction(async (tx) => {
      const [created] = await tx
        .insert(editions)
        .values({ workspaceId: scan.workspaceId, ...editionRow(edition) })
        .returning({ id: editions.id });
      if (!created) throw new Error("edition insert returned no row");
      const [copy] = await tx
        .insert(copies)
        .values({ editionId: created.id, condition: scan.condition, acquiredOn: scan.acquiredOn })
        .returning({ id: copies.id });
      await tx.insert(editionSnapshots).values({
        editionId: created.id,
        barcode: snapshot.barcode,
        sources: snapshot.sources,
        fetchedAt: new Date(snapshot.fetchedAt),
        values: snapshot.values as unknown as Record<string, unknown>,
        raw: snapshot.raw as Record<string, string>,
        coverSourceHash: snapshot.coverSourceHash,
        releaseIds: snapshot.releaseIds,
        // Stored as delivered, so a refresh sees the cover as unchanged.
        coverStoredHash: result.cover?.hash ?? null,
      });
      if (result.cover)
        await tx.insert(editionCovers).values({
          editionId: created.id,
          image: result.cover.image,
          thumbnail: result.cover.thumbnail,
          hash: result.cover.hash,
        });
      return {
        status: "added" as const,
        editionId: created.id,
        copyId: copy?.id ?? null,
        title: edition.title,
      };
    });
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
    const [winner] = await db
      .select({ id: editions.id, title: editions.title })
      .from(editions)
      .where(and(eq(editions.workspaceId, scan.workspaceId), eq(editions.barcode, scan.code)));
    if (winner) return { status: "exists", editionId: winner.id, title: winner.title };
    throw error;
  }
}
