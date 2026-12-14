/**
 * MusicBrainz web service (docs/integrations/musicbrainz.md). No key; at most one request a
 * second (`throttles.musicbrainz`), the timeout starts with the request, not with the waiting.
 * Covers come from the Cover Art Archive.
 */
import { emptyValues, musicFormat, type ReleaseIds, type SourceValues } from "@hampster/core";
import { type Throttle, throttles } from "./throttle.ts";
import { getText, SourceError } from "./types.ts";

const API = "https://musicbrainz.org/ws/2/release";

/** A release one source found: its IDs, the normalised values, covers and the response. */
export interface Release {
  ids: ReleaseIds;
  values: SourceValues;
  coverUrls: string[];
  raw: string;
}

/** What a search without barcode looks for; at least one of the two. */
export interface ReleaseQuery {
  catalogueNumber?: string | undefined;
  /** "Artist / Title", or any words of either. */
  text?: string | undefined;
}

/** The artist and the title of "Artist / Title" (also with " - "); `null` if it is not that. */
export function splitArtistTitle(text: string): { artist: string; title: string } | null {
  const match = /^(.+?)\s+(?:\/|-|–)\s+(.+)$/.exec(text.trim());
  return match?.[1] && match[2] ? { artist: match[1].trim(), title: match[2].trim() } : null;
}

export interface MusicContext {
  fetch: typeof fetch;
  timeoutMs: number;
  throttle?: Throttle | undefined;
  /** The collection's credential for sources that need one. */
  token?: string | undefined;
}

export interface MusicSource {
  id: "musicbrainz" | "discogs";
  coverHosts: string[];
  /** The releases with this barcode; empty if the source doesn't know it. */
  findByBarcode(barcode: string, context: MusicContext): Promise<Release[]>;
  /** Releases that fit the query, best first. */
  search(query: ReleaseQuery, context: MusicContext): Promise<Release[]>;
  /** One release by the source's own ID; `null` if it is gone. */
  byId(id: string, context: MusicContext): Promise<Release | null>;
  /** Sources with credentials: throws a `SourceError` if the credential doesn't work. */
  check?(context: MusicContext): Promise<void>;
}

interface Credit {
  name?: string;
  artist?: { name?: string };
}
interface MbRelease {
  id?: string;
  title?: string;
  date?: string;
  country?: string;
  "artist-credit"?: Credit[];
  "label-info"?: { "catalog-number"?: string | null; label?: { name?: string } | null }[];
  media?: { format?: string | null }[];
  "release-group"?: { "primary-type"?: string | null };
  "cover-art-archive"?: { front?: boolean };
  relations?: { url?: { resource?: string } }[];
}

const COUNTRIES: Record<string, string> = { XW: "Worldwide", XE: "Europe" };

export function parseRelease(release: MbRelease, raw: string): Release | null {
  const id = release.id;
  if (!id || !release.title) return null;
  const values = emptyValues();
  values.title = release.title.trim() || null;
  const seen = new Set<string>();
  for (const credit of release["artist-credit"] ?? []) {
    const name = (credit.name ?? credit.artist?.name)?.trim();
    if (name && !seen.has(name)) {
      seen.add(name);
      values.creators.push({ name, role: "artist" });
    }
  }
  const info = release["label-info"] ?? [];
  values.publisher = info.find((i) => i.label?.name)?.label?.name?.trim() || null;
  // "[none]" is MusicBrainz's way to say there is no catalogue number.
  values.catalogueNumber =
    info.map((i) => i["catalog-number"]?.trim()).find((n) => n && n !== "[none]") || null;
  const year = /^(\d{4})/.exec(release.date ?? "")?.[1];
  values.year = year ? Number(year) : null;
  values.country = release.country ? (COUNTRIES[release.country] ?? release.country) : null;
  const media = release.media ?? [];
  values.discs = media.length > 0 ? media.length : null;
  values.format =
    media.length > 0
      ? musicFormat(
          media.map((m) => m.format),
          release["release-group"]?.["primary-type"],
        )
      : null;
  const coverUrls =
    release["cover-art-archive"]?.front === false
      ? []
      : [`https://coverartarchive.org/release/${id}/front-500`];
  // MusicBrainz often links the same release at Discogs.
  const discogs = release.relations
    ?.map((r) =>
      /^https?:\/\/(?:www\.)?discogs\.com\/(?:[\w-]+\/)?release\/(\d+)/.exec(r.url?.resource ?? ""),
    )
    .find((m) => m)?.[1];
  return { ids: { musicbrainz: id, ...(discogs && { discogs }) }, values, coverUrls, raw };
}

export function parseSearch(body: string): Release[] {
  let data: { releases?: MbRelease[] };
  try {
    data = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  return (data.releases ?? []).flatMap((release) => {
    const parsed = parseRelease(release, JSON.stringify(release));
    return parsed ? [parsed] : [];
  });
}

/** The barcode as MusicBrainz may have it: EAN-13, and UPC-A without the leading zero. */
export function barcodeQuery(barcode: string): string {
  return barcode.startsWith("0")
    ? `barcode:(${barcode} OR ${barcode.slice(1)})`
    : `barcode:${barcode}`;
}

const lucene = (text: string) => `"${text.replace(/["\\]/g, " ").trim()}"`;

/** The Lucene query of a search without barcode. */
export function searchQuery({ catalogueNumber, text }: ReleaseQuery): string {
  const parts: string[] = [];
  if (catalogueNumber?.trim()) parts.push(`catno:${lucene(catalogueNumber)}`);
  if (text?.trim()) {
    const split = splitArtistTitle(text);
    parts.push(
      split
        ? `artist:${lucene(split.artist)} AND release:${lucene(split.title)}`
        : `(release:${lucene(text)} OR artist:${lucene(text)})`,
    );
  }
  return parts.join(" AND ");
}

export function createMusicBrainz(): MusicSource {
  async function get(url: string, { fetch, timeoutMs, throttle }: MusicContext) {
    await (throttle ?? throttles.musicbrainz).wait();
    return getText(url, { fetch, signal: AbortSignal.timeout(timeoutMs) }, "application/json");
  }
  return {
    id: "musicbrainz",
    coverHosts: ["coverartarchive.org", "*.archive.org"],
    async findByBarcode(barcode, context) {
      const query = new URLSearchParams({
        query: barcodeQuery(barcode),
        fmt: "json",
        limit: "25",
      });
      return parseSearch(await get(`${API}?${query}`, context));
    },
    async search(query, context) {
      const q = searchQuery(query);
      if (!q) return [];
      const params = new URLSearchParams({ query: q, fmt: "json", limit: "20" });
      return parseSearch(await get(`${API}?${params}`, context));
    },
    async byId(id, context) {
      if (!/^[0-9a-f-]{36}$/.test(id)) return null;
      const query = new URLSearchParams({
        inc: "artist-credits+labels+media+release-groups+url-rels",
        fmt: "json",
      });
      let body: string;
      try {
        body = await get(`${API}/${id}?${query}`, context);
      } catch (error) {
        if (error instanceof SourceError && error.message.startsWith("404")) return null;
        throw error;
      }
      try {
        return parseRelease(JSON.parse(body), body);
      } catch {
        throw new SourceError("Invalid response");
      }
    },
  };
}

export const musicbrainz = createMusicBrainz();
