/**
 * What the lookups need besides the sources themselves: routing a code to the sources of a
 * type, the collection's switches, recording each source's last outcome, and the snapshot of a
 * result (ADR 0105, ADR 0107). Shared by the lookup routes and the capture worker (ADR 0106).
 */
import {
  MAX_SCAN_CANDIDATES,
  type ReleaseIds,
  type ScanType,
  SOURCE_IDS,
  SOURCES_OF_TYPE,
  type SourcedType,
  type SourceValues,
} from "@hampster/core";
import { eq } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { dataSources } from "../db/schema.ts";
import { type LookupResult, lookupBook, type SourceOutcome } from "../integrations/lookup.ts";
import { findMusic, findMusicById, musicResult } from "../integrations/music.ts";
import type { SnapshotInput } from "./lookup-routes.ts";

export const isIsbn = (barcode: string) => barcode.startsWith("978") || barcode.startsWith("979");

/**
 * The type whose sources are asked: a fixed type whatever the code looks like, `auto` by the
 * code (an ISBN to the book sources, any other EAN to the record sources).
 */
export const sourcedTypeOf = (code: string, type: ScanType = "auto"): SourcedType =>
  type !== "auto" ? type : isIsbn(code) ? "book" : "music";

/** A release of an `ambiguous` result, as it is kept with the scan and shown in a list. */
export interface ScanCandidate {
  ids: ReleaseIds;
  values: SourceValues;
  coverUrl: string | null;
}

export type Located =
  | { kind: "none"; type: SourcedType; outcomes: SourceOutcome[]; noSources: boolean }
  | { kind: "found"; type: SourcedType; result: LookupResult }
  | {
      kind: "ambiguous";
      type: SourcedType;
      candidates: ScanCandidate[];
      /** How many releases there were; the list is cut at `MAX_SCAN_CANDIDATES`. */
      total: number;
      outcomes: SourceOutcome[];
    };

export function lookupService({ db, fetch }: { db: Database; fetch: typeof globalThis.fetch }) {
  async function sourceRows(workspaceId: string) {
    const rows = await db
      .select()
      .from(dataSources)
      .where(eq(dataSources.workspaceId, workspaceId));
    return SOURCE_IDS.map((id) => {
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

  async function enabledSources(workspaceId: string, type: SourcedType) {
    const ofType: readonly string[] = SOURCES_OF_TYPE[type];
    const rows = await sourceRows(workspaceId);
    return rows.filter((row) => row.enabled && ofType.includes(row.id)).map((row) => row.id);
  }

  /** Records each source's outcome in the collection's status. */
  async function record(workspaceId: string, outcomes: readonly SourceOutcome[]) {
    const now = new Date();
    for (const outcome of outcomes) {
      const patch =
        outcome.status === "error"
          ? { lastErrorAt: now, lastError: outcome.message.slice(0, 200) }
          : { lastSuccessAt: now };
      await db
        .insert(dataSources)
        .values({ workspaceId, source: outcome.id, ...patch })
        .onConflictDoUpdate({ target: [dataSources.workspaceId, dataSources.source], set: patch });
    }
  }

  /** Asks the enabled book sources and records each one's outcome. */
  async function ask(workspaceId: string, code: string): Promise<LookupResult> {
    const enabled = await enabledSources(workspaceId, "book");
    const result = await lookupBook({ code, enabled, fetch });
    await record(workspaceId, result.outcomes);
    return result;
  }

  /**
   * Finds what a code is: routed by the code and the type choice (ADR 0107). One release (or one
   * book) is `found`, several releases that differ in what we fill are `ambiguous`.
   */
  async function locate(
    workspaceId: string,
    code: string,
    type: ScanType = "auto",
  ): Promise<Located> {
    const family = sourcedTypeOf(code, type);
    const enabled = await enabledSources(workspaceId, family);
    if (enabled.length === 0) return { kind: "none", type: family, outcomes: [], noSources: true };

    if (family === "book") {
      const result = await ask(workspaceId, code);
      return result.outcomes.some((o) => o.status === "ok")
        ? { kind: "found", type: family, result }
        : { kind: "none", type: family, outcomes: result.outcomes, noSources: false };
    }

    const search = await findMusic({ barcode: code, enabled, fetch });
    await record(workspaceId, search.outcomes);
    const [only, ...more] = search.candidates;
    if (!only) return { kind: "none", type: family, outcomes: search.outcomes, noSources: false };
    if (more.length === 0)
      return {
        kind: "found",
        type: family,
        result: await musicResult({
          barcode: code,
          candidate: only,
          outcomes: search.outcomes,
          fetch,
        }),
      };
    return {
      kind: "ambiguous",
      type: family,
      candidates: search.candidates.slice(0, MAX_SCAN_CANDIDATES).map(toScanCandidate),
      total: search.candidates.length,
      outcomes: search.outcomes,
    };
  }

  /** One release by its IDs: a picked candidate, or the release a snapshot remembers. */
  async function locateById(
    workspaceId: string,
    code: string,
    ids: ReleaseIds,
    type: SourcedType = "music",
  ): Promise<Located> {
    const enabled = await enabledSources(workspaceId, type);
    if (enabled.length === 0) return { kind: "none", type, outcomes: [], noSources: true };
    const { candidate, outcomes } = await findMusicById({ ids, enabled, fetch });
    await record(workspaceId, outcomes);
    if (!candidate) return { kind: "none", type, outcomes, noSources: false };
    return {
      kind: "found",
      type,
      result: await musicResult({ barcode: code, candidate, outcomes, fetch }),
    };
  }

  const toSnapshot = (result: LookupResult, fetchedAt: Date): SnapshotInput | null => {
    const sources = result.outcomes.filter((o) => o.status === "ok").map((o) => o.id);
    if (sources.length === 0) return null;
    return {
      barcode: result.barcode,
      sources,
      fetchedAt: fetchedAt.toISOString(),
      values: result.values,
      raw: result.raw,
      coverSourceHash: result.cover?.hash ?? null,
      releaseIds: result.releaseIds,
    };
  };

  return { sourceRows, ask, locate, locateById, toSnapshot };
}

export type LookupService = ReturnType<typeof lookupService>;

const toScanCandidate = (candidate: {
  ids: ReleaseIds;
  values: SourceValues;
  coverUrls: string[];
}): ScanCandidate => ({
  ids: candidate.ids,
  values: candidate.values,
  coverUrl: candidate.coverUrls[0] ?? null,
});
