import { describe, expect, it } from "vitest";
import {
  autoLevels,
  type Corners,
  defaultFrame,
  estimateRatio,
  orderCorners,
  outputSize,
  rotateCornersClockwise,
  snapRatio,
  validCorners,
  warpPerspective,
} from "./cover-photo.ts";

const rect = (w: number, h: number): Corners => [
  { x: 0, y: 0 },
  { x: w, y: 0 },
  { x: w, y: h },
  { x: 0, y: h },
];

describe("orderCorners", () => {
  it("orders shuffled points", () => {
    const [tl, tr, br, bl] = rect(100, 150);
    expect(orderCorners([br, tl, bl, tr])).toEqual([tl, tr, br, bl]);
  });

  it("orders a skewed quadrilateral", () => {
    const tl = { x: 20, y: 10 };
    const tr = { x: 120, y: 30 };
    const br = { x: 110, y: 170 };
    const bl = { x: 5, y: 150 };
    expect(orderCorners([bl, tr, tl, br])).toEqual([tl, tr, br, bl]);
  });

  it("needs four points", () => {
    expect(() => orderCorners([{ x: 0, y: 0 }])).toThrow();
  });
});

describe("estimateRatio and snapRatio", () => {
  it("estimates width over height", () => {
    expect(estimateRatio(rect(200, 300))).toBeCloseTo(2 / 3);
  });

  it("snaps within 5 % to a known format", () => {
    expect(snapRatio(0.99)).toBe(1);
    expect(snapRatio(0.7)).toBe(0.71);
    expect(snapRatio(0.88)).toBe(0.87);
    expect(snapRatio(0.65)).toBe(2 / 3);
  });

  it("keeps the estimate otherwise", () => {
    expect(snapRatio(0.5)).toBe(0.5);
    expect(snapRatio(1.4)).toBe(1.4);
  });
});

describe("outputSize", () => {
  it("fits the longer side", () => {
    expect(outputSize(0.5, 1000)).toEqual({ width: 500, height: 1000 });
    expect(outputSize(2, 1000)).toEqual({ width: 1000, height: 500 });
  });
});

describe("defaultFrame", () => {
  it("is upright for books and square for music, centred", () => {
    const upright = defaultFrame("book", 1920, 1080);
    expect(estimateRatio(upright)).toBeCloseTo(2 / 3);
    const square = defaultFrame("music", 1920, 1080);
    expect(estimateRatio(square)).toBeCloseTo(1);
    expect((square[0].x + square[1].x) / 2).toBeCloseTo(960);
    expect(validCorners(upright, 1920, 1080)).toBe(true);
  });

  it("stays inside a portrait image", () => {
    expect(validCorners(defaultFrame("music", 600, 1000), 600, 1000)).toBe(true);
  });
});

describe("rotateCornersClockwise", () => {
  it("turns a frame by a quarter", () => {
    const turned = rotateCornersClockwise(rect(200, 100), 100);
    expect(turned).toEqual([
      { x: 0, y: 0 },
      { x: 100, y: 0 },
      { x: 100, y: 200 },
      { x: 0, y: 200 },
    ]);
  });
});

describe("validCorners", () => {
  it("rejects points outside, twisted and tiny quadrilaterals", () => {
    expect(validCorners(rect(100, 100), 100, 100)).toBe(true);
    expect(validCorners(rect(101, 100), 100, 100)).toBe(false);
    const [tl, tr, br, bl] = rect(100, 100);
    expect(validCorners([tl, br, tr, bl], 100, 100)).toBe(false);
    expect(validCorners(rect(5, 5), 100, 100)).toBe(false);
  });
});

describe("autoLevels", () => {
  const pixels = (values: number[][]) => new Uint8ClampedArray(values.flat());

  it("stretches a washed-out picture, within the gain limit", () => {
    const data = pixels(Array.from({ length: 100 }, (_, i) => [100 + i, 100 + i, 100 + i, 255]));
    autoLevels(data);
    expect(data[0]).toBeLessThan(100);
    expect(data[99 * 4]).toBeGreaterThan(199);
    expect(data[3]).toBe(255);
  });

  it("evens out a colour cast", () => {
    const data = pixels(Array.from({ length: 100 }, (_, i) => [60 + i, 40 + i, 20 + i, 255]));
    autoLevels(data);
    const mean = (c: number) => {
      let sum = 0;
      for (let i = c; i < data.length; i += 4) sum += data[i] ?? 0;
      return sum / 100;
    };
    expect(Math.abs(mean(0) - mean(2))).toBeLessThan(20);
  });

  it("leaves a flat picture alone", () => {
    const data = pixels(Array.from({ length: 10 }, () => [90, 90, 90, 255]));
    autoLevels(data);
    expect([...data.slice(0, 4)]).toEqual([90, 90, 90, 255]);
  });
});

describe("warpPerspective", () => {
  it("cuts out and straightens a skewed quadrilateral", () => {
    // 8×8 picture: a 4×4 block of red at (2..6, 2..6) on blue.
    const size = 8;
    const data = new Uint8ClampedArray(size * size * 4);
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) {
        const red = x >= 2 && x < 6 && y >= 2 && y < 6;
        data.set(red ? [255, 0, 0, 255] : [0, 0, 255, 255], (y * size + x) * 4);
      }
    const corners: Corners = [
      { x: 2, y: 2 },
      { x: 6, y: 2 },
      { x: 6, y: 6 },
      { x: 2, y: 6 },
    ];
    const out = warpPerspective({ data, width: size, height: size }, corners, 4, 4);
    for (let i = 0; i < 16; i++) {
      expect(out[i * 4]).toBeGreaterThan(200);
      expect(out[i * 4 + 2]).toBeLessThan(50);
    }
  });

  it("rejects degenerate corners", () => {
    const p = { x: 1, y: 1 };
    const data = new Uint8ClampedArray(16);
    expect(() => warpPerspective({ data, width: 2, height: 2 }, [p, p, p, p], 2, 2)).toThrow();
  });
});
