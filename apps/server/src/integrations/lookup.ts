/**
 * Asks the enabled book sources for an ISBN in parallel, each with its own timeout, and merges
 * what they answer (ADR 0105). A failing source is skipped for this lookup and reported.
 */
import {
  BOOK_SOURCES,
  mergeSources,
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

export const SOURCES: Record<SourceId, BookSource> = {
  dnb,
  "open-library": openLibrary,
  "google-books": googleBooks,
};

export const SOURCE_TIMEOUT_MS = 5000;

export type SourceOutcome =
  | { id: SourceId; status: "ok" }
  | { id: SourceId; status: "not_found" }
  | { id: SourceId; status: "error"; message: string };

export interface LookupResult {
  isbn: string;
  values: SourceValues;
  origin: Partial<Record<ValueField, SourceId>>;
  outcomes: SourceOutcome[];
  /** The raw responses of the sources that answered. */
  raw: Partial<Record<SourceId, string>>;
  cover: (ProcessedCover & { source: SourceId }) | null;
}

function failure(error: unknown): string {
  if (error instanceof SourceError) return error.message;
  return "Unexpected error";
}

export async function lookupBook({
  isbn,
  enabled,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  isbn: string;
  enabled: readonly SourceId[];
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<LookupResult> {
  const sources = BOOK_SOURCES.filter((id) => enabled.includes(id));

  const settled = await Promise.all(
    sources.map(async (id) => {
      const source = SOURCES[id];
      const signal = AbortSignal.timeout(timeoutMs);
      let result: SourceResult | null;
      try {
        result = await source.lookup(isbn, { fetch, signal });
      } catch (error) {
        return { id, outcome: { id, status: "error", message: failure(error) } as SourceOutcome };
      }
      if (!result) return { id, outcome: { id, status: "not_found" } as SourceOutcome };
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
  return { isbn, values, origin, outcomes: settled.map((entry) => entry.outcome), raw, cover };
}
