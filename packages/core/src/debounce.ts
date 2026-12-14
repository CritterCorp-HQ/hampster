/**
 * Debouncing of the camera's frames (HAM-3): a held-up code is seen in many consecutive frames and
 * must count once. Pure; the capture screen feeds it one result per analysed frame.
 *
 * - A code is recognised only after the same value in `CONFIRM_FRAMES` consecutive frames.
 * - Then exactly that code is ignored until a different code is recognised, or until no code was in
 *   view for `RELEASE_MS`. Scanned again after that it is a normal scan.
 */

export const CONFIRM_FRAMES = 3;
export const RELEASE_MS = 5000;

export interface DebounceState {
  /** The value seen in the latest frames and how many in a row. */
  candidate: string | null;
  count: number;
  /** The code that was recognised last and is ignored while it stays in view. */
  ignored: string | null;
  /** When any code was last in view (ms). */
  lastSeenAt: number;
}

export const initialDebounce = (): DebounceState => ({
  candidate: null,
  count: 0,
  ignored: null,
  lastSeenAt: Number.NEGATIVE_INFINITY,
});

/** One analysed frame: the code in view (`null` if none) at time `at` (ms). */
export function debounceFrame(
  state: DebounceState,
  code: string | null,
  at: number,
): { state: DebounceState; recognised: string | null } {
  const ignored =
    state.ignored !== null && at - state.lastSeenAt >= RELEASE_MS ? null : state.ignored;

  if (code === null)
    return { state: { ...state, ignored, candidate: null, count: 0 }, recognised: null };

  const seen = { lastSeenAt: at };
  if (code === ignored)
    return { state: { ...state, ...seen, ignored, candidate: null, count: 0 }, recognised: null };

  const count = code === state.candidate ? state.count + 1 : 1;
  if (count >= CONFIRM_FRAMES)
    return {
      state: { candidate: null, count: 0, ignored: code, ...seen },
      recognised: code,
    };
  return { state: { ...state, ...seen, ignored, candidate: code, count }, recognised: null };
}
