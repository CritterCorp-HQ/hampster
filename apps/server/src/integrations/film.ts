/**
 * Film data in two steps (HAM-4, ADR 0109): the barcode API's retail title is cleaned, then TMDb
 * is asked with that title. This merges what TMDb adds into the lookup result of the first step.
 */
import {
  emptyValues,
  MAX_SEARCH_CANDIDATES,
  matchKey,
  mergeSources,
  type SourceId,
  type SourceValues,
  type ValueField,
} from "@hampster/core";
import { fetchCover } from "./covers.ts";
import { type LookupResult, SOURCE_TIMEOUT_MS, type SourceOutcome } from "./lookup.ts";
import type { MusicContext } from "./musicbrainz.ts";
import { type TmdbFilm, type TmdbHit, tmdb } from "./tmdb.ts";
import { SourceError } from "./types.ts";

/** At most this many TMDb films are looked at when the title matches several. */
export const MAX_FILM_CANDIDATES = 10;

export interface TmdbMatch {
  /** Why TMDb didn't give a film: nothing matched, or it failed. */
  outcome: SourceOutcome;
  films: TmdbFilm[];
}

const failure = (error: unknown) =>
  error instanceof SourceError ? error.message : "Unexpected error";

/** The TMDb films whose title is the cleaned retail title (normalised); details included. */
export async function matchTmdb({
  title,
  token,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  title: string;
  token: string;
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<TmdbMatch> {
  const context: MusicContext = { fetch, timeoutMs, token };
  try {
    const key = matchKey(title);
    const hits = (await tmdb.search(title, context)).filter(
      (hit) => matchKey(hit.title) === key || matchKey(hit.originalTitle) === key,
    );
    const films: TmdbFilm[] = [];
    for (const hit of hits.slice(0, MAX_FILM_CANDIDATES)) {
      const film = await tmdb.byId(hit.id, context);
      if (film) films.push(film);
    }
    return { outcome: { id: "tmdb", status: films.length > 0 ? "ok" : "not_found" }, films };
  } catch (error) {
    return { outcome: { id: "tmdb", status: "error", message: failure(error) }, films: [] };
  }
}

/** The TMDb films a title (and year) search lists, as TMDb ranks them; no exact-title filter. */
export async function searchTmdb({
  title,
  year,
  token,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  title: string;
  year?: number | undefined;
  token: string;
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<{ outcome: SourceOutcome; hits: TmdbHit[] }> {
  try {
    const hits = (await tmdb.search(title, { fetch, timeoutMs, token }, year)).slice(
      0,
      MAX_SEARCH_CANDIDATES,
    );
    return { outcome: { id: "tmdb", status: hits.length > 0 ? "ok" : "not_found" }, hits };
  } catch (error) {
    return { outcome: { id: "tmdb", status: "error", message: failure(error) }, hits: [] };
  }
}

/** One TMDb film by its ID (a picked candidate, or the one a snapshot remembers). */
export async function tmdbById({
  id,
  token,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  id: string;
  token: string;
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<TmdbMatch> {
  try {
    const film = await tmdb.byId(id, { fetch, timeoutMs, token });
    return {
      outcome: { id: "tmdb", status: film ? "ok" : "not_found" },
      films: film ? [film] : [],
    };
  } catch (error) {
    return { outcome: { id: "tmdb", status: "error", message: failure(error) }, films: [] };
  }
}

/** The retail title's values with what TMDb adds (it never replaces the title, format, discs). */
export function mergeFilm(base: SourceValues, film: TmdbFilm): SourceValues {
  const { values } = mergeSources({
    upcitemdb: base,
    tmdb: { ...emptyValues(), ...film.values },
  });
  return values;
}

/** The first step's result with TMDb's film merged in; the poster only if there is no cover. */
export async function withTmdb({
  base,
  film,
  outcome,
  poster = true,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  base: LookupResult;
  film: TmdbFilm;
  outcome: SourceOutcome;
  /** Whether TMDb's poster becomes the cover when there is none (not for a picked search hit). */
  poster?: boolean;
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<LookupResult> {
  const { origin } = mergeSources({
    upcitemdb: base.values,
    tmdb: { ...emptyValues(), ...film.values },
  });
  let cover = base.cover;
  if (poster && !cover && film.posterUrl) {
    const poster = await fetchCover(
      film.posterUrl,
      tmdb.coverHosts,
      fetch,
      AbortSignal.timeout(timeoutMs),
    );
    if (poster) {
      const { width: _w, height: _h, ...processed } = poster;
      cover = { ...processed, source: "tmdb" as SourceId };
    }
  }
  return {
    ...base,
    values: mergeFilm(base.values, film),
    origin: origin as Partial<Record<ValueField, SourceId>>,
    outcomes: [...base.outcomes.filter((o) => o.id !== "tmdb"), outcome],
    // TMDb's raw response is never stored (its caching rule); only its ID.
    raw: base.raw,
    cover,
    releaseIds: { ...base.releaseIds, tmdb: film.id },
  };
}
