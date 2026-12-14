/**
 * One request rate per source, shared by every collection in this server process (HAM-5): a
 * source that allows a request a second gets one even when several collections capture at once.
 */

export interface Throttle {
  /** Resolves when the caller may send its request; callers are served in order. */
  wait(): Promise<void>;
  setInterval(ms: number): void;
}

export function createThrottle(
  intervalMs: number,
  {
    now = Date.now,
    sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)),
  }: { now?: () => number; sleep?: (ms: number) => Promise<void> } = {},
): Throttle {
  let interval = intervalMs;
  // The earliest time the next request may start.
  let next = 0;
  return {
    async wait() {
      // Reserved synchronously, so concurrent callers queue up behind each other.
      const start = Math.max(now(), next);
      next = start + interval;
      const delay = start - now();
      if (delay > 0) await sleep(delay);
    },
    setInterval(ms) {
      interval = ms;
    },
  };
}

/** MusicBrainz allows about one request a second, Discogs 60 a minute. */
export const throttles = {
  musicbrainz: createThrottle(1000),
  /** UPCitemdb's trial allows 15 requests per 30 s (and 100 a day) per IP. */
  upcitemdb: createThrottle(2000),
  /** TMDb's limits are generous; a modest pace is enough. */
  tmdb: createThrottle(250),
  /** Discogs allows 60 requests a minute with a token. */
  discogs: createThrottle(1000),
};
