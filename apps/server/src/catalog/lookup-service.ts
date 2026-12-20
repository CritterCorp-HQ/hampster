/**
 * What the lookups need besides the sources themselves: routing a code to the sources of a
 * type, the collection's switches, recording each source's last outcome, and the snapshot of a
 * result (ADR 0105, ADR 0107). Shared by the lookup routes and the capture worker (ADR 0106).
 */
import {
  emptyValues,
  MAX_SCAN_CANDIDATES,
  type ReleaseIds,
  type ScanType,
  SOURCE_IDS,
  SOURCES_OF_TYPE,
  SOURCES_WITH_CREDENTIALS,
  type SourcedType,
  type SourceId,
  type SourceValues,
} from "@hampster/core";
import { and, eq, inArray } from "drizzle-orm";
import type { Database } from "../db/client.ts";
import { dataSources, editionSnapshots, editions } from "../db/schema.ts";
import { lookupBooksByIds, searchBooks } from "../integrations/books.ts";
import { matchTmdb, mergeFilm, searchTmdb, tmdbById, withTmdb } from "../integrations/film.ts";
import {
  type LookupResult,
  lookupByCode,
  SOURCE_TIMEOUT_MS,
  type SourceOutcome,
} from "../integrations/lookup.ts";
import {
  findMusic,
  findMusicById,
  MUSIC,
  musicResult,
  searchMusic,
  settleOutcomes,
} from "../integrations/music.ts";
import type { ReleaseQuery } from "../integrations/musicbrainz.ts";
import { tmdb } from "../integrations/tmdb.ts";
import { SourceError } from "../integrations/types.ts";
import type { SecretBox } from "../lib/secret-box.ts";
import type { SnapshotInput } from "./lookup-routes.ts";

export const isIsbn = (barcode: string) => barcode.startsWith("978") || barcode.startsWith("979");

/**
 * The type whose sources are asked: a fixed type whatever the code looks like, `auto` by the
 * code (an ISBN to the book sources, any other EAN to the record sources).
 */
export const sourcedTypesOf = (code: string, type: ScanType = "auto"): SourcedType[] =>
  type !== "auto" ? [type] : isIsbn(code) ? ["book"] : ["music", "film"];

/** A release of an `ambiguous` result, as it is kept with the scan and shown in a list. */
export interface ScanCandidate {
  /** Which family of sources found it (a code can be a record or a film). */
  type: SourcedType;
  ids: ReleaseIds;
  values: SourceValues;
  coverUrl: string | null;
  /** Films found by a title search: the original title, when it differs. */
  originalTitle?: string;
  /** Books found by a title search: the ISBN-13, if the hit has one. */
  isbn?: string | null;
}

/** What the search without barcode asks (HAM-5, HAM-14, HAM-13). */
export type ReleaseSearchQuery =
  | { type: "music"; catalogueNumber?: string | undefined; text?: string | undefined }
  | { type: "film"; title: string; year?: number | undefined }
  | { type: "book"; title: string; author?: string | undefined };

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
      /** Films: what the retail title alone gives, for "Keiner davon". */
      base?: LookupResult;
    };

const needsCredentials = (id: SourceId) =>
  (SOURCES_WITH_CREDENTIALS as readonly string[]).includes(id);

export function lookupService({
  db,
  fetch,
  secrets,
}: {
  db: Database;
  fetch: typeof globalThis.fetch;
  secrets: SecretBox;
}) {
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
        needsCredentials: needsCredentials(id),
        /** A source with credentials is only asked once it has them. */
        configured: !needsCredentials(id) || Boolean(row?.credentials),
        lastSuccessAt: row?.lastSuccessAt ?? null,
        lastErrorAt: row?.lastErrorAt ?? null,
        lastError: row?.lastError ?? null,
      };
    });
  }

  async function enabledSources(workspaceId: string, type: SourcedType) {
    const ofType: readonly string[] = SOURCES_OF_TYPE[type];
    const rows = await sourceRows(workspaceId);
    return rows
      .filter((row) => row.enabled && row.configured && ofType.includes(row.id))
      .map((row) => row.id);
  }

  /** The collection's credentials, opened; only for the requests to the sources. */
  async function tokens(workspaceId: string) {
    const rows = await db
      .select({ source: dataSources.source, credentials: dataSources.credentials })
      .from(dataSources)
      .where(eq(dataSources.workspaceId, workspaceId));
    const result: Partial<Record<SourceId, string>> = {};
    for (const row of rows) {
      if (!row.credentials) continue;
      try {
        result[row.source as SourceId] = secrets.open(row.credentials);
      } catch {
        // Sealed with another APP_SECRET: it has to be entered again.
      }
    }
    return result;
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
  async function ask(
    workspaceId: string,
    code: string,
    family: "book" | "film" = "book",
    auto = false,
  ): Promise<LookupResult> {
    const enabled = await enabledSources(workspaceId, family);
    const result = await lookupByCode({
      code,
      family,
      enabled,
      // Under "Automatisch" a barcode API's answer only counts when it is about a film on disc.
      ...(family === "film" && auto && { accept: (found) => found.kind === "film" }),
      fetch,
    });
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
    const families = sourcedTypesOf(code, type);
    const located = await Promise.all(
      families.map((family) => locateFamily(workspaceId, code, family, type === "auto")),
    );
    const answered = located.filter((l) => l.kind !== "none");
    const [first, ...others] = answered;
    if (!first)
      return {
        kind: "none",
        type: families[0] ?? "book",
        outcomes: located.flatMap((l) => (l.kind === "none" ? l.outcomes : [])),
        noSources: located.every((l) => l.kind === "none" && l.noSources),
      };
    if (others.length === 0) return first;

    // Several families answered (a music DVD): a person decides which one it is (ADR 0107).
    const candidates = answered.flatMap((l) =>
      l.kind === "ambiguous"
        ? l.candidates
        : l.kind === "found"
          ? [{ ids: l.result.releaseIds, values: l.result.values, coverUrl: null, type: l.type }]
          : [],
    );
    return {
      kind: "ambiguous",
      type: first.type,
      candidates: candidates.slice(0, MAX_SCAN_CANDIDATES),
      total: answered.reduce((n, l) => n + (l.kind === "ambiguous" ? l.total : 1), 0),
      outcomes: settleOutcomes(
        answered.flatMap((l) => (l.kind === "found" ? l.result.outcomes : l.outcomes)),
      ),
    };
  }

  /** What one family of sources makes of a code. */
  async function locateFamily(
    workspaceId: string,
    code: string,
    family: SourcedType,
    auto: boolean,
  ): Promise<Located> {
    const enabled = await enabledSources(workspaceId, family);
    if (enabled.length === 0) return { kind: "none", type: family, outcomes: [], noSources: true };

    if (family === "film") {
      const base = await ask(workspaceId, code, family, auto);
      if (!base.outcomes.some((o) => o.status === "ok"))
        return { kind: "none", type: family, outcomes: base.outcomes, noSources: false };
      return completeFilm(workspaceId, base);
    }

    if (family === "book") {
      const result = await ask(workspaceId, code, family, auto);
      return result.outcomes.some((o) => o.status === "ok")
        ? { kind: "found", type: family, result }
        : { kind: "none", type: family, outcomes: result.outcomes, noSources: false };
    }

    const asking = { enabled, tokens: await tokens(workspaceId), fetch };
    const search = await findMusic({ barcode: code, ...asking });
    await record(workspaceId, search.outcomes);
    const [only, ...more] = search.candidates;
    if (!only) return { kind: "none", type: family, outcomes: search.outcomes, noSources: false };
    if (more.length === 0) {
      // One release: complete it from the other sources, by its IDs.
      const full = await findMusicById({
        ids: only.ids,
        barcode: code,
        fallback: only,
        ...asking,
      });
      const outcomes = [...search.outcomes, ...full.outcomes];
      await record(workspaceId, full.outcomes);
      return {
        kind: "found",
        type: family,
        result: await musicResult({
          barcode: code,
          candidate: full.candidate ?? only,
          outcomes: settleOutcomes(outcomes),
          fetch,
        }),
      };
    }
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
    code: string | null,
    ids: ReleaseIds,
    type: SourcedType = "music",
  ): Promise<Located> {
    // Films and books are looked up by their code; a picked one asks again.
    if (type === "film") {
      if (!code) return ids.tmdb ? filmByTmdbId(workspaceId, ids.tmdb) : none(type);
      const base = await ask(workspaceId, code, "film", false);
      if (!base.outcomes.some((o) => o.status === "ok"))
        return { kind: "none", type, outcomes: base.outcomes, noSources: false };
      return completeFilm(workspaceId, base, ids.tmdb);
    }
    if (type === "book" && SOURCES_OF_TYPE.book.some((source) => ids[source]))
      return bookByIds(workspaceId, code, ids);
    if (type !== "music") return code ? locateFamily(workspaceId, code, type, false) : none(type);
    const enabled = await enabledSources(workspaceId, type);
    if (enabled.length === 0) return { kind: "none", type, outcomes: [], noSources: true };
    const { candidate, outcomes } = await findMusicById({
      ids,
      barcode: code ?? "",
      enabled,
      tokens: await tokens(workspaceId),
      fetch,
    });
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

  /**
   * Asks TMDb with the cleaned retail title (or for a known ID) and merges what it adds. One
   * film matches: found. Several: the person picks, "Keiner davon" keeps the retail title's
   * values. No key, no match or a failing TMDb: the edition comes from the retail title alone.
   */
  async function completeFilm(
    workspaceId: string,
    base: LookupResult,
    tmdbId?: string,
  ): Promise<Located> {
    const found = (result: LookupResult): Located => ({ kind: "found", type: "film", result });
    const enabled = await enabledSources(workspaceId, "film");
    const token = (await tokens(workspaceId)).tmdb;
    const title = base.values.title;
    if (!enabled.includes("tmdb") || !token || (!tmdbId && !title)) return found(base);

    const match = tmdbId
      ? await tmdbById({ id: tmdbId, token, fetch })
      : await matchTmdb({ title: title as string, token, fetch });
    await record(workspaceId, [match.outcome]);
    const [first, ...more] = match.films;
    if (!first) return found({ ...base, outcomes: [...base.outcomes, match.outcome] });
    if (more.length === 0)
      return found(await withTmdb({ base, film: first, outcome: match.outcome, fetch }));

    return {
      kind: "ambiguous",
      type: "film",
      candidates: match.films.slice(0, MAX_SCAN_CANDIDATES).map((film) => ({
        type: "film" as const,
        ids: { tmdb: film.id },
        values: mergeFilm(base.values, film),
        coverUrl: film.posterUrl,
      })),
      total: match.films.length,
      outcomes: [...base.outcomes, match.outcome],
      base,
    };
  }

  /**
   * A film a title search found, by its TMDb ID alone: no retail title to start from, so TMDb's
   * German title, director, running time, FSK and year fill the form; no cover (HAM-14).
   */
  async function filmByTmdbId(workspaceId: string, id: string): Promise<Located> {
    const enabled = await enabledSources(workspaceId, "film");
    const token = (await tokens(workspaceId)).tmdb;
    if (!enabled.includes("tmdb") || !token)
      return { kind: "none", type: "film", outcomes: [], noSources: true };
    const match = await tmdbById({ id, token, fetch });
    await record(workspaceId, [match.outcome]);
    const [film] = match.films;
    if (!film) return { kind: "none", type: "film", outcomes: [match.outcome], noSources: false };
    const result = await withTmdb({
      base: {
        barcode: null,
        values: emptyValues(),
        origin: {},
        outcomes: [],
        raw: {},
        cover: null,
        releaseIds: {},
      },
      film,
      outcome: match.outcome,
      poster: false,
      fetch,
    });
    return {
      kind: "found",
      type: "film",
      result: {
        ...result,
        values: { ...result.values, title: film.title },
        origin: { ...result.origin, title: "tmdb" },
      },
    };
  }

  /** A book by the IDs of its sources (a search hit without ISBN, or a stored snapshot). */
  async function bookByIds(
    workspaceId: string,
    code: string | null,
    ids: ReleaseIds,
  ): Promise<Located> {
    const enabled = await enabledSources(workspaceId, "book");
    if (enabled.length === 0) return { kind: "none", type: "book", outcomes: [], noSources: true };
    const result = await lookupBooksByIds({ ids, enabled, fetch });
    await record(workspaceId, result.outcomes);
    return result.outcomes.some((o) => o.status === "ok")
      ? { kind: "found", type: "book", result: { ...result, barcode: code } }
      : { kind: "none", type: "book", outcomes: result.outcomes, noSources: false };
  }

  const none = (type: SourcedType): Located => ({
    kind: "none",
    type,
    outcomes: [],
    noSources: false,
  });

  /**
   * The releases that fit what was typed, without a barcode: records by catalogue number or
   * artist / title, films by title (and year) at TMDb, books by title (and author).
   */
  async function search(workspaceId: string, query: ReleaseSearchQuery) {
    const nothing = (noSources: boolean) => ({
      candidates: [] as ScanCandidate[],
      total: 0,
      outcomes: [] as SourceOutcome[],
      noSources,
    });
    const enabled = await enabledSources(workspaceId, query.type);
    if (enabled.length === 0) return nothing(true);

    if (query.type === "film") {
      const token = (await tokens(workspaceId)).tmdb;
      if (!token) return nothing(true);
      const found = await searchTmdb({ title: query.title, year: query.year, token, fetch });
      await record(workspaceId, [found.outcome]);
      return {
        candidates: found.hits.map(
          (hit): ScanCandidate => ({
            type: "film",
            ids: { tmdb: hit.id },
            values: { ...emptyValues(), title: hit.title, year: hit.year },
            coverUrl: hit.thumbnailUrl,
            ...(hit.originalTitle !== hit.title && { originalTitle: hit.originalTitle }),
          }),
        ),
        total: found.hits.length,
        outcomes: [found.outcome],
        noSources: false,
      };
    }

    if (query.type === "book") {
      const found = await searchBooks({
        query: { title: query.title, author: query.author },
        enabled,
        fetch,
      });
      await record(workspaceId, found.outcomes);
      return {
        candidates: found.candidates.map(
          (hit): ScanCandidate => ({
            type: "book",
            ids: hit.ids,
            values: hit.values,
            coverUrl: hit.coverUrl,
            isbn: hit.isbn,
          }),
        ),
        total: found.total,
        outcomes: found.outcomes,
        noSources: false,
      };
    }

    const found = await searchMusic({
      query: { catalogueNumber: query.catalogueNumber, text: query.text } as ReleaseQuery,
      enabled,
      tokens: await tokens(workspaceId),
      fetch,
    });
    await record(workspaceId, found.outcomes);
    return {
      candidates: found.candidates.map(toScanCandidate),
      total: found.total,
      outcomes: found.outcomes,
      noSources: false,
    };
  }

  /**
   * Marks the candidates whose release ID is already in a snapshot of this collection, with the
   * edition it belongs to ("Noch ein Exemplar" instead of a new edition).
   */
  async function markOwned<T extends { ids: ReleaseIds; isbn?: string | null | undefined }>(
    workspaceId: string,
    candidates: T[],
  ) {
    if (candidates.length === 0) return candidates.map((c) => ({ ...c, owned: null }));
    const rows = await db
      .select({
        editionId: editions.id,
        title: editions.title,
        releaseIds: editionSnapshots.releaseIds,
      })
      .from(editionSnapshots)
      .innerJoin(editions, eq(editions.id, editionSnapshots.editionId))
      .where(eq(editions.workspaceId, workspaceId));
    const isbns = candidates.flatMap((candidate) => (candidate.isbn ? [candidate.isbn] : []));
    const byBarcode =
      isbns.length === 0
        ? []
        : await db
            .select({ editionId: editions.id, title: editions.title, barcode: editions.barcode })
            .from(editions)
            .where(and(eq(editions.workspaceId, workspaceId), inArray(editions.barcode, isbns)));
    return candidates.map((candidate) => {
      const owned =
        // An ISBN names the edition, like a source's own ID (TMDb's ID names the film, not this
        // release: it doesn't make a candidate "owned").
        byBarcode.find((row) => row.barcode === candidate.isbn) ??
        rows.find((row) =>
          Object.entries(candidate.ids).some(
            ([source, id]) => source !== "tmdb" && row.releaseIds[source] === id,
          ),
        );
      return {
        ...candidate,
        owned: owned ? { editionId: owned.editionId, title: owned.title } : null,
      };
    });
  }

  /** Tries a token with a request to its source. */
  async function checkCredentials(
    id: SourceId,
    token: string,
  ): Promise<"ok" | "invalid" | "unreachable"> {
    const check = id === "tmdb" ? tmdb.check : MUSIC[id as keyof typeof MUSIC]?.check;
    try {
      await check?.({ fetch, timeoutMs: SOURCE_TIMEOUT_MS, token });
      return "ok";
    } catch (error) {
      const message = error instanceof SourceError ? error.message : "";
      return /^40[13]\b/.test(message) ? "invalid" : "unreachable";
    }
  }

  /** Stores (sealed) or removes a source's credential. */
  async function setCredentials(workspaceId: string, source: SourceId, token: string | null) {
    const credentials = token === null ? null : secrets.seal(token);
    await db
      .insert(dataSources)
      .values({ workspaceId, source, credentials })
      .onConflictDoUpdate({
        target: [dataSources.workspaceId, dataSources.source],
        set: { credentials },
      });
  }

  return {
    sourceRows,
    ask,
    locate,
    locateById,
    toSnapshot,
    tokens,
    search,
    markOwned,
    checkCredentials,
    setCredentials,
  };
}

export type LookupService = ReturnType<typeof lookupService>;

const toScanCandidate = (candidate: {
  ids: ReleaseIds;
  values: SourceValues;
  covers: { url: string }[];
}): ScanCandidate => ({
  type: "music",
  ids: candidate.ids,
  values: candidate.values,
  coverUrl: candidate.covers[0]?.url ?? null,
});
