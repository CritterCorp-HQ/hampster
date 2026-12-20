import type { BookHit, SourceId, SourceValues } from "@hampster/core";
import type { Throttle } from "./throttle.ts";

/** What one source delivers for an ISBN. */
export interface SourceResult {
  values: SourceValues;
  /** Candidate cover URLs, best first; only fetched from the source's known hosts. */
  coverUrls: string[];
  /** Set by a source that can tell the code is a film on disc (a retail title in a barcode API). */
  kind?: "film" | undefined;
  /** The response as received, kept in the edition's snapshot (blurb, series, … for later). */
  raw: string;
}

export interface SourceContext {
  fetch: typeof fetch;
  /** Aborts the request (the lookup's per-source timeout). */
  signal: AbortSignal;
}

/** A failure of one source: shown in its status, never fails the lookup. */
export class SourceError extends Error {}

/** What the title search of a book source is asked. */
export interface BookQuery {
  title: string;
  author?: string | undefined;
}

export interface BookSource {
  id: SourceId;
  /** Hosts this source's covers may come from (`*.host` matches subdomains). */
  coverHosts: string[];
  /** Spaces the source's requests (one per process, shared by all collections). */
  throttle?: Throttle | undefined;
  /** `null`: the source doesn't know the book. Throws `SourceError` on any failure. */
  lookup(isbn: string, context: SourceContext): Promise<SourceResult | null>;
  /** The editions that fit a title (and author), most relevant first (HAM-13). */
  search?(query: BookQuery, context: SourceContext): Promise<BookHit[]>;
  /** One edition by the ID this source gave it in `search`; `null` if it is gone. */
  lookupById?(id: string, context: SourceContext): Promise<SourceResult | null>;
}

/** Sent to every source; Open Library asks for contact information (the project's page). */
export const USER_AGENT = "Hampster/0.1 (+https://github.com/CritterCorp-HQ/hampster)";

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request",
  401: "Unauthorized",
  403: "Forbidden",
  404: "Not Found",
  429: "Too Many Requests",
  500: "Internal Server Error",
  502: "Bad Gateway",
  503: "Service Unavailable",
};

/** GETs a URL and returns the body text, turning every failure into a `SourceError`. */
export async function getText(
  url: string,
  { fetch, signal }: SourceContext,
  accept: string,
  headers: Record<string, string> = {},
): Promise<string> {
  let res: Response;
  try {
    res = await fetch(url, { signal, headers: { "user-agent": USER_AGENT, accept, ...headers } });
  } catch (error) {
    if (signal.aborted || (error as { name?: string }).name === "TimeoutError")
      throw new SourceError("Timeout");
    throw new SourceError("Unreachable");
  }
  if (!res.ok)
    throw new SourceError(
      `${res.status} ${STATUS_TEXT[res.status] ?? res.statusText ?? "Error"}`.trim(),
    );
  try {
    return await res.text();
  } catch {
    throw new SourceError(signal.aborted ? "Timeout" : "Unreachable");
  }
}
