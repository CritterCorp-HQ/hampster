/**
 * Asks the enabled record sources for a barcode or a release ID (HAM-5): the releases found,
 * merged where they are equal in every field we fill, and the result for one chosen release.
 */
import {
  type Candidate,
  MUSIC_SOURCES,
  mergeEqualCandidates,
  mergeSources,
  type ReleaseIds,
  type SourceId,
  type SourceValues,
  type ValueField,
} from "@hampster/core";
import type { ProcessedCover } from "../catalog/covers.ts";
import { fetchCover } from "./covers.ts";
import { type LookupResult, SOURCE_TIMEOUT_MS, type SourceOutcome } from "./lookup.ts";
import { type MusicContext, type MusicSource, musicbrainz, type Release } from "./musicbrainz.ts";
import { SourceError } from "./types.ts";

type MusicSourceId = (typeof MUSIC_SOURCES)[number];

export const MUSIC: Record<MusicSourceId, MusicSource> = { musicbrainz };

/** A release found, with the raw responses it was built from, by source. */
export interface MusicCandidate extends Candidate {
  coverUrls: string[];
  raw: Partial<Record<SourceId, string>>;
}

export interface MusicSearch {
  candidates: MusicCandidate[];
  outcomes: SourceOutcome[];
}

const failure = (error: unknown) =>
  error instanceof SourceError ? error.message : "Unexpected error";

export async function findMusic({
  barcode,
  enabled,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  barcode: string;
  enabled: readonly SourceId[];
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<MusicSearch> {
  const context: MusicContext = { fetch, timeoutMs };
  const found: MusicCandidate[] = [];
  const outcomes: SourceOutcome[] = [];
  for (const id of MUSIC_SOURCES.filter((source) => enabled.includes(source))) {
    let releases: Release[];
    try {
      releases = await MUSIC[id].findByBarcode(barcode, context);
    } catch (error) {
      outcomes.push({ id, status: "error", message: failure(error) });
      continue;
    }
    outcomes.push({ id, status: releases.length > 0 ? "ok" : "not_found" });
    for (const release of releases)
      found.push({
        ids: release.ids,
        values: release.values,
        coverUrls: release.coverUrls,
        raw: { [id]: release.raw },
      });
  }
  return { candidates: mergeEqualCandidates(found), outcomes };
}

/** One release by its IDs (a chosen candidate, a refresh), from every source that has an ID. */
export async function findMusicById({
  ids,
  enabled,
  fetch,
  timeoutMs = SOURCE_TIMEOUT_MS,
}: {
  ids: ReleaseIds;
  enabled: readonly SourceId[];
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<{ candidate: MusicCandidate | null; outcomes: SourceOutcome[] }> {
  const context: MusicContext = { fetch, timeoutMs };
  const results: Partial<Record<SourceId, SourceValues>> = {};
  const outcomes: SourceOutcome[] = [];
  const found: MusicCandidate[] = [];
  for (const id of MUSIC_SOURCES.filter((source) => enabled.includes(source) && ids[source])) {
    let release: Release | null;
    try {
      release = await MUSIC[id].byId(ids[id] as string, context);
    } catch (error) {
      outcomes.push({ id, status: "error", message: failure(error) });
      continue;
    }
    outcomes.push({ id, status: release ? "ok" : "not_found" });
    if (!release) continue;
    results[id] = release.values;
    found.push({
      ids: release.ids,
      values: release.values,
      coverUrls: release.coverUrls,
      raw: { [id]: release.raw },
    });
  }
  const [first] = found;
  if (!first) return { candidate: null, outcomes };
  const { values } = mergeSources(results);
  return {
    candidate: {
      ids: Object.assign({}, ...found.map((c) => c.ids)),
      values,
      coverUrls: found.flatMap((c) => c.coverUrls),
      raw: Object.assign({}, ...found.map((c) => c.raw)),
    },
    outcomes,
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
  barcode: string;
  candidate: MusicCandidate;
  outcomes: SourceOutcome[];
  fetch: typeof globalThis.fetch;
  timeoutMs?: number;
}): Promise<LookupResult> {
  const source = (Object.keys(candidate.ids)[0] ?? "musicbrainz") as MusicSourceId;
  let best: (ProcessedCover & { pixels: number }) | null = null;
  for (const url of candidate.coverUrls) {
    const cover = await fetchCover(
      url,
      MUSIC[source].coverHosts,
      fetch,
      AbortSignal.timeout(timeoutMs),
    );
    const pixels = cover ? cover.width * cover.height : 0;
    if (cover && pixels > (best?.pixels ?? 0)) {
      const { width: _w, height: _h, ...processed } = cover;
      best = { ...processed, pixels };
    }
  }
  const origin: Partial<Record<ValueField, SourceId>> = {};
  for (const [field, value] of Object.entries(candidate.values)) {
    if (value !== null && !(Array.isArray(value) && value.length === 0))
      origin[field as ValueField] = source;
  }
  return {
    barcode,
    values: candidate.values,
    origin,
    outcomes,
    raw: candidate.raw,
    cover: best ? { image: best.image, thumbnail: best.thumbnail, hash: best.hash, source } : null,
    releaseIds: candidate.ids,
  };
}
