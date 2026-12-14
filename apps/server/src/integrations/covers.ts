/**
 * Cover images from the sources (ADR 0104, HAM-2): fetched by the server, only from each source's
 * known hosts (an SSRF guard: a response can't make the server call arbitrary addresses), at most
 * `MAX_COVER_BYTES`, then processed like an upload. Placeholders count as no cover.
 */

import sharp from "sharp";
import { MAX_COVER_BYTES, type ProcessedCover, processCover } from "../catalog/covers.ts";
import { USER_AGENT } from "./types.ts";

const MAX_REDIRECTS = 3;
/** Below this width a picture is a placeholder (a 1×1 pixel, "image not available"). */
const MIN_WIDTH = 80;

/** Whether an https URL points at one of the hosts (`*.host` allows subdomains, not the host). */
export function isAllowedCoverUrl(raw: string, hosts: readonly string[]): boolean {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return false;
  }
  if (url.protocol !== "https:" || url.username || url.password) return false;
  if (url.port && url.port !== "443") return false;
  const host = url.hostname.toLowerCase();
  return hosts.some((allowed) =>
    allowed.startsWith("*.") ? host.endsWith(allowed.slice(1)) : host === allowed,
  );
}

/** The processed cover behind the URL, or `null` (not allowed, missing, too large, placeholder). */
export async function fetchCover(
  startUrl: string,
  hosts: readonly string[],
  fetchFn: typeof fetch,
  signal: AbortSignal,
): Promise<(ProcessedCover & { width: number; height: number }) | null> {
  let url = startUrl;
  try {
    for (let hop = 0; hop <= MAX_REDIRECTS; hop++) {
      if (!isAllowedCoverUrl(url, hosts)) return null;
      const res = await fetchFn(url, {
        signal,
        redirect: "manual",
        headers: { "user-agent": USER_AGENT, accept: "image/*" },
      });
      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get("location");
        if (!location) return null;
        url = new URL(location, url).toString();
        continue;
      }
      if (!res.ok) return null;
      const length = Number(res.headers.get("content-length") ?? 0);
      if (length > MAX_COVER_BYTES) return null;
      const bytes = new Uint8Array(await res.arrayBuffer());
      if (bytes.length > MAX_COVER_BYTES) return null;
      const { width = 0, height = 0 } = await sharp(bytes).metadata();
      if (width < MIN_WIDTH) return null;
      return { ...(await processCover(bytes)), width, height };
    }
  } catch {
    return null;
  }
  return null;
}
