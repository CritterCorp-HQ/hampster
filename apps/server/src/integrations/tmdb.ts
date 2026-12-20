/**
 * TMDb (docs/integrations/tmdb.md): turns the cleaned retail title into film data. Needs a
 * personal API key per collection (a v3 key or a v4 read token). TMDb forbids caching its
 * content for more than six months, so its raw response is never stored (ADR 0109).
 */
import { AGE_RATINGS, type SourceValues } from "@hampster/core";
import type { MusicContext } from "./musicbrainz.ts";
import { throttles } from "./throttle.ts";
import { getText, SourceError } from "./types.ts";

const API = "https://api.themoviedb.org/3";
const IMAGE = "https://image.tmdb.org/t/p/w500";
const THUMBNAIL = "https://image.tmdb.org/t/p/w185";

export interface TmdbHit {
  id: string;
  title: string;
  originalTitle: string;
  year: number | null;
  /** A small poster, only for the candidate list. */
  thumbnailUrl: string | null;
}

export interface TmdbFilm {
  id: string;
  /** The German title (what a picked search hit fills; a retail title keeps its own). */
  title: string;
  /** What TMDb adds to the retail title: director, running time, FSK, year. */
  values: Partial<SourceValues>;
  posterUrl: string | null;
}

interface Movie {
  id?: number;
  title?: string;
  original_title?: string;
  release_date?: string;
  runtime?: number | null;
  poster_path?: string | null;
  credits?: { crew?: { job?: string; name?: string }[] };
  release_dates?: {
    results?: {
      iso_3166_1?: string;
      release_dates?: { certification?: string; type?: number; release_date?: string }[];
    }[];
  };
}

const yearOf = (date: string | undefined) => {
  const year = Number(/^(\d{4})/.exec(date ?? "")?.[1]);
  return year >= 1800 && year <= 2999 ? year : null;
};

export function parseSearch(body: string): TmdbHit[] {
  let data: { results?: Movie[] };
  try {
    data = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  return (data.results ?? []).flatMap((movie) =>
    movie.id && movie.title
      ? [
          {
            id: String(movie.id),
            title: movie.title,
            originalTitle: movie.original_title ?? movie.title,
            year: yearOf(movie.release_date),
            thumbnailUrl: movie.poster_path ? `${THUMBNAIL}${movie.poster_path}` : null,
          },
        ]
      : [],
  );
}

export function parseMovie(body: string): TmdbFilm | null {
  let movie: Movie;
  try {
    movie = JSON.parse(body);
  } catch {
    throw new SourceError("Invalid response");
  }
  if (!movie.id) return null;
  const values: Partial<SourceValues> = {};
  const director = movie.credits?.crew?.find((c) => c.job === "Director" && c.name)?.name;
  if (director) values.creators = [{ name: director, role: "director" }];
  if (movie.runtime && movie.runtime > 0) values.runningTime = movie.runtime;
  const german = movie.release_dates?.results?.find((r) => r.iso_3166_1 === "DE")?.release_dates;
  const rating = german?.find((r) => r.certification)?.certification?.trim();
  if (rating && (AGE_RATINGS as readonly string[]).includes(rating)) values.ageRating = rating;
  // The year of this release: the German physical one (type 5), else the film's.
  const physical = german?.find((r) => r.type === 5 && r.release_date);
  values.year = yearOf(physical?.release_date) ?? yearOf(movie.release_date);
  return {
    id: String(movie.id),
    title: movie.title ?? "",
    values,
    posterUrl: movie.poster_path ? `${IMAGE}${movie.poster_path}` : null,
  };
}

/** A v4 read token is a JWT and goes into a header; a v3 key into the query. */
function request(path: string, params: Record<string, string>, token: string) {
  const query = new URLSearchParams({ language: "de-DE", ...params });
  const headers: Record<string, string> = {};
  if (token.startsWith("eyJ")) headers.authorization = `Bearer ${token}`;
  else query.set("api_key", token);
  return { url: `${API}${path}?${query}`, headers };
}

async function get(path: string, params: Record<string, string>, context: MusicContext) {
  if (!context.token) throw new SourceError("No key");
  const { url, headers } = request(path, params, context.token);
  await (context.throttle ?? throttles.tmdb).wait();
  return getText(
    url,
    { fetch: context.fetch, signal: AbortSignal.timeout(context.timeoutMs) },
    "application/json",
    headers,
  );
}

export const tmdb = {
  id: "tmdb" as const,
  /** TMDb's posters, nowhere else. */
  coverHosts: ["image.tmdb.org"],
  async search(title: string, context: MusicContext, year?: number): Promise<TmdbHit[]> {
    const params: Record<string, string> = { query: title };
    if (year) params.year = String(year);
    return parseSearch(await get("/search/movie", params, context));
  },
  async byId(id: string, context: MusicContext): Promise<TmdbFilm | null> {
    if (!/^\d{1,10}$/.test(id)) return null;
    try {
      return parseMovie(
        await get(`/movie/${id}`, { append_to_response: "credits,release_dates" }, context),
      );
    } catch (error) {
      if (error instanceof SourceError && error.message.startsWith("404")) return null;
      throw error;
    }
  },
  /** Whether the key works. */
  async check(context: MusicContext): Promise<void> {
    await get("/configuration", {}, context);
  },
};
