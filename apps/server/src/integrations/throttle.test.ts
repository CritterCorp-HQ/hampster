import { describe, expect, it } from "vitest";
import { createThrottle } from "./throttle.ts";

const fakeClock = () => {
  const slept: number[] = [];
  return {
    slept,
    now: () => 10_000,
    sleep: async (ms: number) => void slept.push(ms),
  };
};

describe("throttle", () => {
  it("spaces concurrent callers by the interval, each behind the one before", async () => {
    const clock = fakeClock();
    const throttle = createThrottle(1000, clock);
    await Promise.all([throttle.wait(), throttle.wait(), throttle.wait()]);
    // The first goes at once, the others wait 1 s and 2 s.
    expect(clock.slept).toEqual([1000, 2000]);
  });

  it("follows a changed interval", async () => {
    const clock = fakeClock();
    const throttle = createThrottle(0, clock);
    await Promise.all([throttle.wait(), throttle.wait()]);
    expect(clock.slept).toEqual([]);
    throttle.setInterval(500);
    await Promise.all([throttle.wait(), throttle.wait()]);
    expect(clock.slept).toEqual([500]);
  });
});
