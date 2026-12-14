/**
 * What the ISBN lookup needs besides the sources themselves: the collection's switches, recording
 * each source's last outcome, and the snapshot of a result (ADR 0105). Shared by the lookup
 * routes and the capture worker (ADR 0106).
 */
import { BOOK_SOURCES } from "@hampster/core";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { dataSources } from "../db/schema.ts";
import { type LookupResult, lookupBook } from "../integrations/lookup.ts";
import type { SnapshotInput } from "./lookup-routes.ts";

/** Only ISBNs have sources so far (HAM-4 and HAM-5 add films and records). */
export const isIsbn = (barcode: string) => barcode.startsWith("978") || barcode.startsWith("979");

export function lookupService({ db, fetch }: { db: Database; fetch: typeof globalThis.fetch }) {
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

  return { sourceRows, ask, toSnapshot };
}

export type LookupService = ReturnType<typeof lookupService>;
