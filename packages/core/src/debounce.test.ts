import { describe, expect, it } from "vitest";
import { type DebounceState, debounceFrame, initialDebounce, RELEASE_MS } from "./debounce.ts";

/** Feeds frames 100 ms apart; returns what was recognised, in order. */
function run(frames: (string | null)[], start: DebounceState = initialDebounce(), t0 = 0) {
  let state = start;
  const recognised: string[] = [];
  frames.forEach((code, i) => {
    const step = debounceFrame(state, code, t0 + i * 100);
    state = step.state;
    if (step.recognised) recognised.push(step.recognised);
  });
  return { state, recognised };
}

describe("debounceFrame", () => {
  it("recognises a code only after three consecutive frames", () => {
    expect(run(["A", "A"]).recognised).toEqual([]);
    expect(run(["A", "A", "A"]).recognised).toEqual(["A"]);
  });

  it("starts counting again when a different value interrupts", () => {
    expect(run(["A", "A", "B", "A", "A"]).recognised).toEqual([]);
    expect(run(["A", "A", null, "A"]).recognised).toEqual([]);
  });

  it("ignores the recognised code while it stays in view", () => {
    expect(run(Array(40).fill("A")).recognised).toEqual(["A"]);
  });

  it("ignores it through gaps shorter than the release time", () => {
    const { recognised } = run(["A", "A", "A", null, null, "A", "A", "A", "A"]);
    expect(recognised).toEqual(["A"]);
  });

  it("recognises a different code at once and releases the previous one", () => {
    const { recognised } = run(["A", "A", "A", "B", "B", "B", "A", "A", "A"]);
    expect(recognised).toEqual(["A", "B", "A"]);
  });

  it("does not release the code because another one flickers past", () => {
    const { recognised } = run(["A", "A", "A", "B", "A", "A", "A"]);
    expect(recognised).toEqual(["A"]);
  });

  it("treats the same code as a normal scan after no code was in view for the release time", () => {
    const first = run(["A", "A", "A"]);
    const later = run(["A", "A", "A"], first.state, 200 + RELEASE_MS);
    expect(later.recognised).toEqual(["A"]);
    const tooSoon = run(["A", "A", "A"], first.state, 200 + RELEASE_MS - 1000);
    expect(tooSoon.recognised).toEqual([]);
  });

  it("releases on empty frames alone", () => {
    const first = run(["A", "A", "A"]);
    const empty = debounceFrame(first.state, null, 200 + RELEASE_MS);
    expect(empty.state.ignored).toBeNull();
  });
});
