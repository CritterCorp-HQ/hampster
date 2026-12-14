/**
 * Asks the enabled book sources for an ISBN in parallel, each with its own timeout, and merges
 * what they answer (ADR 0105). A failing source is skipped for this lookup and reported.
 */
import {
  mergeSources,
  type ReleaseIds,
  SOURCES_OF_TYPE,
  type SourceId,
  type SourceValues,
  type ValueField,
} from "@hampster/core";
import type { ProcessedCover } from "../catalog/covers.ts";
import { fetchCover } from "./covers.ts";
import { dnb } from "./dnb.ts";
import { googleBooks } from "./google-books.ts";
import { openLibrary } from "./open-library.ts";
import { type BookSource, SourceError, type SourceResult } from "./types.ts";
import { upcitemdb } from "./upcitemdb.ts";

/** Not TMDb: it is asked with a title, after the barcode API (`film.ts`). */
type CodeSourceId = Exclude<(typeof SOURCES_OF_TYPE)["book" | "film"][number], "tmdb">;

/** The sources that are asked with the code alone (books by ISBN, films by EAN). */
export const SOURCES: Record<CodeSourceId, BookSource> = {
  dnb,
  "open-library": openLibrary,
  "google-books": googleBooks,
  upcitemdb,
};

export const SOURCE_TIMEOUT_MS = 5000;

export type SourceOutcome =
  | { id: SourceId; status: "ok" }
  | { id: SourceId; status: "not_found" }
  | { id: SourceId; status: "error"; message: string };

export interface LookupResult {
  /** The code that was looked up; null for a release found without one. */
  barcode: string | null;
  values: SourceValues;
  origin: Partial<Record<ValueField, SourceId>>;
  outcomes: SourceOutcome[];
  /** The raw responses of the sources that answered. */
  raw: Partial<Record<SourceId, string>>;
  cover: (ProcessedCover & { source: SourceId }) | null;
  /** The sources' release IDs of what was found (records), kept in the snapshot. */
  releaseIds: ReleaseIds;
}

function failure(error: unknown): string {
  if (error instanceof SourceError) return error.message;
  return "Unexpected error";
}

export async function lookupByCode({
  code,
  family,
  enabled,
  accept = () => true,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  code: string;
  family: "book" | "film";
  enabled: readonly SourceId[];
  /** A source whose result is not accepted counts as not knowing the code. */
  accept?: (result: SourceResult) => boolean;
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<LookupResult> {
  const sources = SOURCES_OF_TYPE[family].filter(
    (id): id is CodeSourceId => id in SOURCES && enabled.includes(id),
  );

  const settled = await Promise.all(
    sources.map(async (id) => {
      const source = SOURCES[id];
      let result: SourceResult | null;
      try {
        // The timeout starts with the request, not while it waits for its turn.
        await source.throttle?.wait();
        const signal = AbortSignal.timeout(timeoutMs);
        result = await source.lookup(code, { fetch, signal });
      } catch (error) {
        return { id, outcome: { id, status: "error", message: failure(error) } as SourceOutcome };
      }
      if (!result || !accept(result))
        return { id, outcome: { id, status: "not_found" } as SourceOutcome };
      const covers = await Promise.all(
        result.coverUrls.map((url) =>
          fetchCover(url, source.coverHosts, fetch, AbortSignal.timeout(timeoutMs)),
        ),
      );
      return { id, result, covers, outcome: { id, status: "ok" } as SourceOutcome };
    }),
  );

  const results: Partial<Record<SourceId, SourceValues>> = {};
  const raw: Partial<Record<SourceId, string>> = {};
  let best: (ProcessedCover & { source: SourceId; pixels: number }) | null = null;
  for (const entry of settled) {
    if (!("result" in entry) || !entry.result) continue;
    results[entry.id] = entry.result.values;
    raw[entry.id] = entry.result.raw;
    for (const cover of entry.covers) {
      const pixels = cover ? cover.width * cover.height : 0;
      if (cover && pixels > (best?.pixels ?? 0)) {
        const { width: _w, height: _h, ...processed } = cover;
        best = { ...processed, source: entry.id, pixels };
      }
    }
  }

  const { values, origin } = mergeSources(results);
  const cover = best
    ? { image: best.image, thumbnail: best.thumbnail, hash: best.hash, source: best.source }
    : null;
  return {
    barcode: code,
    values,
    origin,
    outcomes: settled.map((entry) => entry.outcome),
    raw,
    cover,
    releaseIds: {},
  };
}
