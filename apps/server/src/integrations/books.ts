/**
 * Books without a barcode (HAM-13): a title (and author) search across the enabled book sources,
 * and the lookup of an edition by the IDs the sources gave it. Like `lookup.ts`, each source is
 * asked in parallel with its own timeout, and a failing one is only reported.
 */
import {
  type BookHit,
  mergeBookHits,
  mergeSources,
  type ReleaseIds,
  SOURCES_OF_TYPE,
  type SourceId,
  type SourceValues,
  type ValueField,
} from "@hampster/core";
import { type LookupResult, SOURCE_TIMEOUT_MS, SOURCES, type SourceOutcome } from "./lookup.ts";
import { type BookQuery, SourceError, type SourceResult } from "./types.ts";

type BookSourceId = (typeof SOURCES_OF_TYPE)["book"][number];

const failure = (error: unknown) =>
  error instanceof SourceError ? error.message : "Unexpected error";

/** The enabled book sources, in the settings' order. */
const asked = (enabled: readonly SourceId[]) =>
  SOURCES_OF_TYPE.book.filter((id): id is BookSourceId => enabled.includes(id));

export async function searchBooks({
  query,
  enabled,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  query: BookQuery;
  enabled: readonly SourceId[];
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<{ candidates: BookHit[]; total: number; outcomes: SourceOutcome[] }> {
  const settled = await Promise.all(
    asked(enabled).map(async (id) => {
      const source = SOURCES[id];
      try {
        await source.throttle?.wait();
        const hits =
          (await source.search?.(query, { fetch, signal: AbortSignal.timeout(timeoutMs) })) ?? [];
        return {
          id,
          hits,
          outcome: { id, status: hits.length > 0 ? "ok" : "not_found" } as SourceOutcome,
        };
      } catch (error) {
        return {
          id,
          hits: [] as BookHit[],
          outcome: { id, status: "error", message: failure(error) } as SourceOutcome,
        };
      }
    }),
  );
  const { candidates, total } = mergeBookHits(
    Object.fromEntries(settled.map((entry) => [entry.id, entry.hits])),
  );
  return { candidates, total, outcomes: settled.map((entry) => entry.outcome) };
}

/**
 * An edition by its source IDs: every enabled source that has an ID for it is asked, the answers
 * are merged by priority. No cover is taken over from this path for now (HAM-29).
 */
export async function lookupBooksByIds({
  ids,
  enabled,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  ids: ReleaseIds;
  enabled: readonly SourceId[];
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<LookupResult> {
  const settled = await Promise.all(
    asked(enabled).flatMap((id) => {
      const key = ids[id];
      if (!key) return [];
      return [
        (async () => {
          const source = SOURCES[id];
          let result: SourceResult | null = null;
          try {
            await source.throttle?.wait();
            result =
              (await source.lookupById?.(key, {
                fetch,
                signal: AbortSignal.timeout(timeoutMs),
              })) ?? null;
          } catch (error) {
            return {
              id,
              key,
              outcome: { id, status: "error", message: failure(error) } as SourceOutcome,
            };
          }
          return {
            id,
            key,
            result,
            outcome: { id, status: result ? "ok" : "not_found" } as SourceOutcome,
          };
        })(),
      ];
    }),
  );

  const results: Partial<Record<SourceId, SourceValues>> = {};
  const raw: Partial<Record<SourceId, string>> = {};
  const releaseIds: ReleaseIds = {};
  for (const entry of settled) {
    if (!("result" in entry) || !entry.result) continue;
    results[entry.id] = entry.result.values;
    raw[entry.id] = entry.result.raw;
    releaseIds[entry.id] = entry.key;
  }
  const { values, origin } = mergeSources(results);
  return {
    barcode: null,
    values,
    origin: origin as Partial<Record<ValueField, SourceId>>,
    outcomes: settled.map((entry) => entry.outcome),
    raw,
    cover: null,
    releaseIds,
  };
}
