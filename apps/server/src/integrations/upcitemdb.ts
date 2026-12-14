/**
 * UPCitemdb, trial endpoint (docs/integrations/upcitemdb.md). No key; 100 requests a day and 15
 * per 30 s per IP, so one request per 2 s for the whole process (`throttles.upcitemdb`). It turns
 * an EAN into a retail title, which `cleanRetailTitle` takes apart into title, format, discs and
 * edition name; the title is what the film database is asked (HAM-4).
 */
import { cleanRetailTitle, emptyValues, looksLikeFilm } from "@hampster/core";
import { throttles } from "./throttle.ts";
import { type BookSource, getText, SourceError, type SourceResult } from "./types.ts";

interface Item {
  title?: string;
  category?: string;
  images?: string[];
}

export function parseUpcitemdb(body: string): SourceResult | null {
  let data: { code?: string; items?: Item[] };
  try {
    data = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  if (data.code && data.code !== "OK") throw new SourceError(data.code);
  const item = data.items?.[0];
  if (!item?.title) return null;

  const retail = cleanRetailTitle(item.title);
  const values = emptyValues();
  values.title = retail.title || null;
  values.format = retail.format;
  values.discs = retail.discs;
  values.editionName = retail.editionName;
  return {
    values,
    coverUrls: (item.images ?? []).filter((url) => url.startsWith("https://")).slice(0, 3),
    kind: looksLikeFilm(item.title, item.category) ? "film" : undefined,
    raw: body,
  };
}

export const upcitemdb: BookSource = {
  id: "upcitemdb",
  // Retailer images only; the hosts the API's images come from.
  coverHosts: [
    "m.media-amazon.com",
    "*.media-amazon.com",
    "*.ssl-images-amazon.com",
    "*.ebayimg.com",
    "*.walmartimages.com",
    "pisces.bbystatic.com",
  ],
  throttle: throttles.upcitemdb,
  async lookup(ean, context) {
    const body = await getText(
      `https://api.upcitemdb.com/prod/trial/lookup?upc=${encodeURIComponent(ean)}`,
      context,
      "application/json",
    );
    return parseUpcitemdb(body);
  },
};
