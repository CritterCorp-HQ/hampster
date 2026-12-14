/**
 * Discogs database API (docs/integrations/discogs.md). Needs a personal token an owner enters
 * under "Datenquellen" (sent as `Authorization: Discogs token=…`); without one it isn't asked.
 * At most 60 requests a minute (`throttles.discogs`).
 */
import { emptyValues, musicFormat } from "@hampster/core";
import {
  type MusicContext,
  type MusicSource,
  type Release,
  splitArtistTitle,
} from "./musicbrainz.ts";
import { throttles } from "./throttle.ts";
import { getText, SourceError } from "./types.ts";

const API = "https://api.discogs.com";

interface Format {
  name?: string;
  qty?: string | number;
  descriptions?: string[];
}
interface Item {
  id?: number;
  title?: string;
  year?: number | string;
  country?: string;
  /** Search results: labels and the catalogue number; releases: `labels`. */
  label?: string[];
  catno?: string;
  labels?: { name?: string; catno?: string }[];
  artists?: { name?: string }[];
  formats?: Format[];
  images?: { uri?: string; width?: number; height?: number; type?: string }[];
  cover_image?: string;
}

/** Discogs tells artists of the same name apart by "(2)". */
const artistName = (raw: string) => raw.replace(/\s*\(\d+\)$/, "").trim();

export function parseItem(item: Item, raw: string): Release | null {
  if (!item.id || !item.title) return null;
  const values = emptyValues();
  let title = item.title.trim();
  if (item.artists?.length) {
    for (const artist of item.artists)
      if (artist.name && !values.creators.some((c) => c.name === artistName(artist.name ?? "")))
        values.creators.push({ name: artistName(artist.name), role: "artist" });
  } else {
    // Search results only have "Artist - Title".
    const split = title.indexOf(" - ");
    if (split > 0) {
      values.creators.push({ name: artistName(title.slice(0, split)), role: "artist" });
      title = title.slice(split + 3).trim();
    }
  }
  values.title = title || null;
  values.publisher = item.labels?.[0]?.name?.trim() || item.label?.[0]?.trim() || null;
  const catno = (item.labels?.find((l) => l.catno && l.catno !== "none")?.catno ?? item.catno)
    ?.split(",")[0]
    ?.trim();
  values.catalogueNumber = catno && catno.toLowerCase() !== "none" ? catno : null;
  const year = Number(item.year);
  values.year = Number.isInteger(year) && year >= 1000 && year <= 2999 ? year : null;
  values.country = item.country?.trim() || null;
  const formats = item.formats ?? [];
  if (formats.length > 0) {
    const descriptions = formats.flatMap((f) => f.descriptions ?? []);
    const single = descriptions.some((d) => /^(single|ep|7"|45 rpm)$/i.test(d));
    values.format = musicFormat(
      formats.map((f) => f.name),
      single ? "Single" : null,
    );
    const discs = formats.reduce((sum, f) => sum + (Number(f.qty) || 1), 0);
    values.discs = discs > 0 ? discs : null;
  }
  const images = [...(item.images ?? [])].sort(
    (a, b) => (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0),
  );
  const coverUrls = [images[0]?.uri, item.cover_image].filter(
    (url): url is string => typeof url === "string" && url.startsWith("https://"),
  );
  return { ids: { discogs: String(item.id) }, values, coverUrls: [...new Set(coverUrls)], raw };
}

export function parseSearch(body: string): Release[] {
  let data: { results?: Item[] };
  try {
    data = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  return (data.results ?? []).flatMap((item) => {
    const release = parseItem(item, JSON.stringify(item));
    return release ? [release] : [];
  });
}

export function createDiscogs(): MusicSource {
  async function get(url: string, { fetch, timeoutMs, throttle, token }: MusicContext) {
    if (!token) throw new SourceError("No token");
    await (throttle ?? throttles.discogs).wait();
    return getText(url, { fetch, signal: AbortSignal.timeout(timeoutMs) }, "application/json", {
      authorization: `Discogs token=${token}`,
    });
  }
  return {
    id: "discogs",
    coverHosts: ["i.discogs.com", "img.discogs.com"],
    async findByBarcode(barcode, context) {
      const query = new URLSearchParams({ barcode, type: "release", per_page: "25" });
      return parseSearch(await get(`${API}/database/search?${query}`, context));
    },
    async search({ catalogueNumber, text }, context) {
      const params = new URLSearchParams({ type: "release", per_page: "20" });
      if (catalogueNumber?.trim()) params.set("catno", catalogueNumber.trim());
      if (text?.trim()) {
        const split = splitArtistTitle(text);
        if (split) {
          params.set("artist", split.artist);
          params.set("release_title", split.title);
        } else params.set("q", text.trim());
      }
      if (!params.has("catno") && !params.has("q") && !params.has("artist")) return [];
      return parseSearch(await get(`${API}/database/search?${params}`, context));
    },
    async byId(id, context) {
      if (!/^\d{1,12}$/.test(id)) return null;
      let body: string;
      try {
        body = await get(`${API}/releases/${id}`, context);
      } catch (error) {
        if (error instanceof SourceError && error.message.startsWith("404")) return null;
        throw error;
      }
      try {
        return parseItem(JSON.parse(body), body);
      } catch {
        throw new SourceError("Invalid response");
      }
    },
    /** Whether the token works: the identity of the account it belongs to. */
    async check(context) {
      await get(`${API}/oauth/identity`, context);
    },
  };
}

export const discogs = createDiscogs();
