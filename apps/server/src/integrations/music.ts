/**
 * Asks the enabled record sources for a barcode or a release (HAM-5): MusicBrainz first, Discogs
 * as the optional second source that fills gaps. Candidates are MusicBrainz releases (Discogs' own
 * hits only when MusicBrainz doesn't know the barcode); the Discogs release of a candidate is the
 * one MusicBrainz links, otherwise the one with the same barcode and catalogue number, and none
 * if that is ambiguous too.
 */
import {
  type Candidate,
  fold,
  MAX_SEARCH_CANDIDATES,
  MUSIC_SOURCES,
  mergeEqualCandidates,
  mergeSources,
  type ReleaseIds,
  type SourceId,
  type SourceValues,
  sameRelease,
  type ValueField,
} from "@hampster/core";
import type { ProcessedCover } from "../catalog/covers.ts";
import { fetchCover } from "./covers.ts";
import { discogs } from "./discogs.ts";
import { type LookupResult, SOURCE_TIMEOUT_MS, type SourceOutcome } from "./lookup.ts";
import {
  type MusicContext,
  type MusicSource,
  musicbrainz,
  type Release,
  type ReleaseQuery,
} from "./musicbrainz.ts";
import { SourceError } from "./types.ts";

type MusicSourceId = (typeof MUSIC_SOURCES)[number];

export const MUSIC: Record<MusicSourceId, MusicSource> = { musicbrainz, discogs };

/** A release found, from one or more sources. */
export interface MusicCandidate extends Candidate {
  /** What each source delivered, merged in `values`. */
  parts: Partial<Record<SourceId, SourceValues>>;
  covers: { url: string; source: MusicSourceId }[];
  raw: Partial<Record<SourceId, string>>;
}

export interface MusicSearch {
  candidates: MusicCandidate[];
  outcomes: SourceOutcome[];
}

interface Asking {
  enabled: readonly SourceId[];
  /** The collection's credentials by source. */
  tokens?: Partial<Record<SourceId, string>>;
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}

const failure = (error: unknown) =>
  error instanceof SourceError ? error.message : "Unexpected error";

const contextOf = (id: MusicSourceId, asking: Asking): MusicContext => ({
  fetch: asking.fetch,
  timeoutMs: asking.timeoutMs ?? SOURCE_TIMEOUT_MS,
  token: asking.tokens?.[id],
});

const fromRelease = (id: MusicSourceId, release: Release): MusicCandidate => ({
  ids: release.ids,
  values: release.values,
  parts: { [id]: release.values },
  covers: release.coverUrls.map((url) => ({ url, source: id })),
  raw: { [id]: release.raw },
});

/** One request to a source; its outcome and what it found. */
async function ask<T>(
  id: MusicSourceId,
  outcomes: SourceOutcome[],
  run: () => Promise<T | null | readonly unknown[]>,
): Promise<T | null> {
  try {
    const found = await run();
    const empty = found === null || (Array.isArray(found) && found.length === 0);
    outcomes.push({ id, status: empty ? "not_found" : "ok" });
    return empty ? null : (found as T);
  } catch (error) {
    outcomes.push({ id, status: "error", message: failure(error) });
    return null;
  }
}

/** The releases with this barcode. */
export async function findMusic({
  barcode,
  ...asking
}: Asking & { barcode: string }): Promise<MusicSearch> {
  const outcomes: SourceOutcome[] = [];
  const on = (id: MusicSourceId) => asking.enabled.includes(id);
  let found: MusicCandidate[] = [];
  if (on("musicbrainz")) {
    const releases = await ask(
      "musicbrainz",
      outcomes,
      async () => await musicbrainz.findByBarcode(barcode, contextOf("musicbrainz", asking)),
    );
    found = (releases ?? []).map((release) => fromRelease("musicbrainz", release));
  }
  // Discogs' own hits are the candidates only when MusicBrainz doesn't know the barcode.
  if (found.length === 0 && on("discogs")) {
    const releases = await ask(
      "discogs",
      outcomes,
      async () => await discogs.findByBarcode(barcode, contextOf("discogs", asking)),
    );
    found = (releases ?? []).map((release) => fromRelease("discogs", release));
  }
  return { candidates: mergeEqualCandidates(found), outcomes };
}

/**
 * The releases that fit a catalogue number or artist/title: MusicBrainz first, then the Discogs
 * hits that aren't the same release (those add their ID to the MusicBrainz candidate).
 */
export async function searchMusic({
  query,
  ...asking
}: Asking & { query: ReleaseQuery }): Promise<MusicSearch & { total: number }> {
  const outcomes: SourceOutcome[] = [];
  const on = (id: MusicSourceId) => asking.enabled.includes(id);
  const found: MusicCandidate[] = [];
  for (const id of MUSIC_SOURCES.filter(on)) {
    const releases = await ask(
      id,
      outcomes,
      async () => await MUSIC[id].search(query, contextOf(id, asking)),
    );
    for (const release of releases ?? []) {
      const candidate = fromRelease(id, release);
      const same = found.find(
        (other) => !other.ids[id] && sameRelease(other.values, candidate.values),
      );
      if (same) same.ids = { ...candidate.ids, ...same.ids };
      else found.push(candidate);
    }
  }
  const candidates = mergeEqualCandidates(found);
  return {
    candidates: candidates.slice(0, MAX_SEARCH_CANDIDATES),
    total: candidates.length,
    outcomes,
  };
}

/** Per source the last outcome that says more than "didn't know". */
export function settleOutcomes(outcomes: SourceOutcome[]): SourceOutcome[] {
  const byId = new Map<SourceId, SourceOutcome>();
  for (const outcome of outcomes) {
    const before = byId.get(outcome.id);
    if (!before || outcome.status !== "not_found" || before.status === "not_found")
      byId.set(outcome.id, outcome);
  }
  return [...byId.values()];
}

/**
 * One release by its IDs, completed from the other sources: a picked candidate, the release a
 * snapshot remembers, or the only hit of a search. `fallback` is used if the source that found
 * it doesn't answer a second time.
 */
export async function findMusicById({
  ids,
  barcode,
  fallback,
  ...asking
}: Asking & {
  ids: ReleaseIds;
  /** Empty for a release found without a barcode. */
  barcode: string;
  fallback?: MusicCandidate;
}): Promise<{ candidate: MusicCandidate | null; outcomes: SourceOutcome[] }> {
  const outcomes: SourceOutcome[] = [];
  const on = (id: MusicSourceId) => asking.enabled.includes(id);
  const known: ReleaseIds = { ...ids };
  const parts: MusicCandidate[] = [];

  if (on("musicbrainz") && known.musicbrainz) {
    const mbid = known.musicbrainz;
    const release = await ask(
      "musicbrainz",
      outcomes,
      async () => await musicbrainz.byId(mbid, contextOf("musicbrainz", asking)),
    );
    if (release) {
      parts.push(fromRelease("musicbrainz", release));
      // MusicBrainz' link to Discogs, if it has one.
      if (release.ids.discogs && !known.discogs) known.discogs = release.ids.discogs;
    }
  }

  if (on("discogs") && !known.discogs && known.musicbrainz && barcode) {
    const mb = parts[0] ?? fallback;
    // Same barcode and catalogue number; ambiguous means no Discogs data.
    const hits = await ask(
      "discogs",
      outcomes,
      async () => await discogs.findByBarcode(barcode, contextOf("discogs", asking)),
    );
    const catno = mb?.values.catalogueNumber ? fold(mb.values.catalogueNumber) : null;
    const same = (hits ?? []).filter(
      (hit) => !catno || fold(hit.values.catalogueNumber ?? "") === catno,
    );
    const [only] = same;
    if (only && same.length === 1) known.discogs = only.ids.discogs as string;
  }

  if (on("discogs") && known.discogs) {
    const id = known.discogs;
    const release = await ask(
      "discogs",
      outcomes,
      async () => await discogs.byId(id, contextOf("discogs", asking)),
    );
    if (release) parts.push(fromRelease("discogs", release));
  }

  if (parts.length === 0) {
    return { candidate: fallback ?? null, outcomes: settleOutcomes(outcomes) };
  }
  const { values } = mergeSources(Object.assign({}, ...parts.map((p) => p.parts)));
  return {
    candidate: {
      ids: Object.assign({}, ...parts.map((p) => p.ids)),
      values,
      parts: Object.assign({}, ...parts.map((p) => p.parts)),
      covers: parts.flatMap((p) => p.covers),
      raw: Object.assign({}, ...parts.map((p) => p.raw)),
    },
    outcomes: settleOutcomes(outcomes),
  };
}

/** The lookup result of one release: its values, raw responses and the best cover. */
export async function musicResult({
  barcode,
  candidate,
  outcomes,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  barcode: string | null;
  candidate: MusicCandidate;
  outcomes: SourceOutcome[];
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<LookupResult> {
  // The cover with the most pixels wins, whichever source it is from.
  let best: (ProcessedCover & { pixels: number; source: SourceId }) | null = null;
  for (const { url, source } of candidate.covers) {
    const cover = await fetchCover(
      url,
      MUSIC[source].coverHosts,
      fetch,
      AbortSignal.timeout(timeoutMs),
    );
    const pixels = cover ? cover.width * cover.height : 0;
    if (cover && pixels > (best?.pixels ?? 0)) {
      const { width: _w, height: _h, ...processed } = cover;
      best = { ...processed, pixels, source };
    }
  }
  const { origin } = mergeSources(candidate.parts);
  return {
    barcode,
    values: candidate.values,
    origin: origin as Partial<Record<ValueField, SourceId>>,
    outcomes,
    raw: candidate.raw,
    cover: best
      ? { image: best.image, thumbnail: best.thumbnail, hash: best.hash, source: best.source }
      : null,
    releaseIds: candidate.ids,
  };
}
