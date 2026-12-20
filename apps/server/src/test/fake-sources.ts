/**
 * Recorded responses of the book sources (integrations/fixtures) as a fake `fetch`: an ISBN
 * without a fixture is "not found"; `behaviour` makes a source fail for every request.
 */
import { readFileSync } from "node:fs";
import sharp from "sharp";

/** The token the fake Discogs accepts. */
export const GOOD_TOKEN = "good-token-1234";
/** The key the fake TMDb accepts. */
export const GOOD_TMDB_KEY = "tmdb-key-1234";

type SourceName =
  | "dnb"
  | "open-library"
  | "google-books"
  | "musicbrainz"
  | "discogs"
  | "upcitemdb"
  | "tmdb";

const fixture = (path: string) => {
  try {
    return readFileSync(new URL(`../integrations/fixtures/${path}`, import.meta.url), "utf8");
  } catch {
    return undefined;
  }
};

export async function createFakeSources() {
  const cover = await sharp({
    create: { width: 300, height: 450, channels: 3, background: "#a33" },
  })
    .png()
    .toBuffer();
  const state = {
    /** `"429"` / `"timeout"`: that source fails. */
    behaviour: {} as Partial<Record<SourceName, "429" | "timeout">>,
    requests: [] as string[],
    /** What the title searches of the book sources were asked (HAM-13). */
    queries: [] as string[],
    /** The `year` of every TMDb search (HAM-14). */
    tmdbYears: [] as string[],
    /** The `api_key` of every TMDb request. */
    tmdbKeys: [] as string[],
    /** The `Authorization` header of every Discogs request. */
    authorizations: [] as string[],
  };

  function serve(source: SourceName, isbn: string, ext: string, notFound: string): Response {
    const mode = state.behaviour[source];
    if (mode === "429") return new Response("{}", { status: 429 });
    if (mode === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
    const dir = source;
    return new Response(fixture(`${dir}/${isbn}.${ext}`) ?? fixture(`${dir}/${notFound}`));
  }

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const u = new URL(String(input instanceof Request ? input.url : input));
    state.requests.push(u.host);
    if (u.host === "services.dnb.de") {
      const query = u.searchParams.get("query") ?? "";
      state.queries.push(query);
      // The title search and the lookup by DNB number (HAM-13) have their own fixtures.
      if (query.startsWith("tit="))
        return serve(
          "dnb",
          /herr der ringe/i.test(query) ? "search-ring" : "none",
          "xml",
          "not-found.xml",
        );
      if (query.startsWith("idn="))
        return serve("dnb", `idn-${query.replace("idn=", "")}`, "xml", "not-found.xml");
      return serve("dnb", query.replace("num=", ""), "xml", "not-found.xml");
    }
    if (u.host === "openlibrary.org" && u.pathname === "/search.json") {
      state.queries.push(u.searchParams.get("title") ?? "");
      return serve(
        "open-library",
        /ring/i.test(u.searchParams.get("title") ?? "") ? "search-ring" : "none",
        "json",
        "not-found.json",
      );
    }
    if (u.host === "openlibrary.org" && u.searchParams.get("bibkeys")?.startsWith("OLID:"))
      return serve(
        "open-library",
        `edition-${u.searchParams.get("bibkeys")?.replace("OLID:", "")}`,
        "json",
        "not-found.json",
      );
    if (u.host === "www.googleapis.com" && u.pathname.startsWith("/books/v1/volumes/"))
      return serve(
        "google-books",
        `volume-${u.pathname.split("/").pop()}`,
        "json",
        "not-found.json",
      );
    if (u.host === "www.googleapis.com" && u.searchParams.get("q")?.startsWith("intitle:")) {
      const q = u.searchParams.get("q") ?? "";
      state.queries.push(q);
      return serve(
        "google-books",
        /ringe/i.test(q) ? "search-ring" : "none",
        "json",
        "not-found.json",
      );
    }
    if (u.host === "openlibrary.org")
      return serve(
        "open-library",
        u.searchParams.get("bibkeys")?.replace("ISBN:", "") ?? "",
        "json",
        "not-found.json",
      );
    if (u.host === "www.googleapis.com")
      return serve(
        "google-books",
        u.searchParams.get("q")?.replace("isbn:", "") ?? "",
        "json",
        "not-found.json",
      );
    if (u.host === "musicbrainz.org") {
      const mode = state.behaviour.musicbrainz;
      if (mode === "429") return new Response("{}", { status: 429 });
      if (mode === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
      const id = /\/ws\/2\/release\/([^/?]+)/.exec(u.pathname)?.[1];
      if (id) {
        const body = fixture(`musicbrainz/release/${id}.json`);
        return new Response(body ?? "{}", { status: body ? 200 : 404 });
      }
      const query = u.searchParams.get("query") ?? "";
      // A search without barcode (the fixtures know "rubber soul" and nothing else).
      if (!/\d{12,13}/.test(query))
        return new Response(
          fixture(
            /rubber soul|PMC 1267/i.test(query)
              ? "musicbrainz/search-rubber-soul.json"
              : "musicbrainz/not-found.json",
          ),
        );
      const code = /\d{12,13}/.exec(query)?.[0] ?? "";
      return new Response(
        fixture(`musicbrainz/${code}.json`) ?? fixture("musicbrainz/not-found.json"),
      );
    }
    if (u.host === "api.upcitemdb.com") {
      const mode = state.behaviour.upcitemdb;
      if (mode === "429") return new Response("{}", { status: 429 });
      if (mode === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
      const code = u.searchParams.get("upc") ?? "";
      return new Response(fixture(`upcitemdb/${code}.json`) ?? fixture("upcitemdb/not-found.json"));
    }
    if (u.host === "api.themoviedb.org") {
      const mode = state.behaviour.tmdb;
      if (mode === "429") return new Response("{}", { status: 429 });
      if (mode === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
      const key = u.searchParams.get("api_key");
      state.tmdbKeys.push(key ?? "");
      if (key !== GOOD_TMDB_KEY) return new Response("{}", { status: 401 });
      if (u.pathname === "/3/configuration") return new Response("{}");
      const id = /\/movie\/(\d+)/.exec(u.pathname)?.[1];
      if (id) {
        const body = fixture(`tmdb/movie/${id}.json`);
        return new Response(body ?? "{}", { status: body ? 200 : 404 });
      }
      const query = (u.searchParams.get("query") ?? "").toLowerCase();
      if (u.pathname === "/3/search/movie") state.tmdbYears.push(u.searchParams.get("year") ?? "");
      return new Response(
        fixture(
          query.startsWith("stan")
            ? "tmdb/search-stan.json"
            : query.startsWith("dune")
              ? "tmdb/search-dune.json"
              : "tmdb/search-none.json",
        ),
      );
    }
    if (u.host === "m.media-amazon.com" || u.host === "image.tmdb.org")
      return new Response(new Uint8Array(cover), { headers: { "content-type": "image/png" } });
    if (u.host === "api.discogs.com") {
      state.authorizations.push(new Headers(init?.headers).get("authorization") ?? "");
      const mode = state.behaviour.discogs;
      if (mode === "429") return new Response("{}", { status: 429 });
      if (mode === "timeout") throw new DOMException("The operation timed out", "TimeoutError");
      if (u.pathname === "/oauth/identity")
        return new Response("{}", {
          status:
            new Headers(init?.headers).get("authorization") === `Discogs token=${GOOD_TOKEN}`
              ? 200
              : 401,
        });
      const id = /\/releases\/(\d+)/.exec(u.pathname)?.[1];
      if (id) {
        const body = fixture(`discogs/release/${id}.json`);
        return new Response(body ?? "{}", { status: body ? 200 : 404 });
      }
      if (!u.searchParams.has("barcode"))
        return new Response(
          fixture(
            /rubber soul|PMC 1267/i.test(
              `${u.searchParams.get("q")} ${u.searchParams.get("catno")}`,
            )
              ? "discogs/search-rubber-soul.json"
              : "discogs/not-found.json",
          ),
        );
      const code = u.searchParams.get("barcode") ?? "";
      return new Response(fixture(`discogs/${code}.json`) ?? fixture("discogs/not-found.json"));
    }
    if (u.host === "i.discogs.com")
      return new Response(new Uint8Array(cover), { headers: { "content-type": "image/png" } });
    if (u.host === "covers.openlibrary.org" || u.host === "coverartarchive.org")
      return new Response(new Uint8Array(cover), { headers: { "content-type": "image/png" } });
    return new Response("", { status: 404 });
  };

  return { fetch, state };
}
