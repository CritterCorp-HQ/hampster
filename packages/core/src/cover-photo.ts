/**
 * The maths behind "Cover fotografieren" (HAM-16): ordering the four corners of a cover found in a
 * photo, estimating its aspect ratio and snapping it to a known format, the default frame per media
 * type and mild auto levels. Pure; the browser (OpenCV.js, canvas) does the pixels.
 */
import type { MediaType } from "./catalog.ts";

export interface Point {
  x: number;
  y: number;
}

/** Corners in the order top left, top right, bottom right, bottom left. */
export type Corners = [Point, Point, Point, Point];

/** Width divided by height of the formats a cover usually has. */
export const KNOWN_RATIOS = [
  { name: "square", ratio: 1 },
  { name: "dvd", ratio: 0.71 },
  { name: "bluray", ratio: 0.87 },
  { name: "book", ratio: 2 / 3 },
] as const;

/** How far (relative) an estimate may be from a known format to snap to it. */
export const SNAP_TOLERANCE = 0.05;

/** Element `i` of an array whose length is known to cover it. */
const at = <T>(items: ArrayLike<T>, i: number): T => items[i] as T;

const distance = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);

/** Four unordered points as top left, top right, bottom right, bottom left (image coordinates). */
export function orderCorners(points: readonly Point[]): Corners {
  if (points.length !== 4) throw new Error("four corners expected");
  const bySum = [...points].sort((a, b) => a.x + a.y - (b.x + b.y));
  const byDiff = [...points].sort((a, b) => a.y - a.x - (b.y - b.x));
  // Top left has the smallest x+y, bottom right the largest; top right the smallest y-x, bottom left the largest.
  return [at(bySum, 0), at(byDiff, 0), at(bySum, 3), at(byDiff, 3)];
}

/** Width / height of the quadrilateral, from the mean of its opposite edges. */
export function estimateRatio(corners: Corners): number {
  const [tl, tr, br, bl] = corners;
  const width = (distance(tl, tr) + distance(bl, br)) / 2;
  const height = (distance(tl, bl) + distance(tr, br)) / 2;
  return height === 0 ? 1 : width / height;
}

/** The nearest known format if the ratio is within the tolerance of it, otherwise the ratio itself. */
export function snapRatio(ratio: number): number {
  let best: number = ratio;
  let bestError = SNAP_TOLERANCE;
  for (const known of KNOWN_RATIOS) {
    const error = Math.abs(ratio - known.ratio) / known.ratio;
    if (error <= bestError) {
      best = known.ratio;
      bestError = error;
    }
  }
  return best;
}

/** Size of the straightened cover: the longer side is `longSide` pixels (at most the source's). */
export function outputSize(ratio: number, longSide: number): { width: number; height: number } {
  return ratio >= 1
    ? { width: longSide, height: Math.max(1, Math.round(longSide / ratio)) }
    : { width: Math.max(1, Math.round(longSide * ratio)), height: longSide };
}

/** Frame a cover usually fills: upright for books, films and other, square for music. */
export function defaultFrame(type: string, width: number, height: number): Corners {
  const ratio = (type as MediaType) === "music" ? 1 : 2 / 3;
  const fill = 0.8;
  let h = height * fill;
  let w = h * ratio;
  if (w > width * fill) {
    w = width * fill;
    h = w / ratio;
  }
  const left = (width - w) / 2;
  const top = (height - h) / 2;
  return [
    { x: left, y: top },
    { x: left + w, y: top },
    { x: left + w, y: top + h },
    { x: left, y: top + h },
  ];
}

/** Rotates a point by a quarter turn clockwise in an image of the given size before the turn. */
export function rotateCornersClockwise(corners: Corners, height: number): Corners {
  return orderCorners(corners.map((p) => ({ x: height - p.y, y: p.x })));
}

/** Whether the corners form a usable convex quadrilateral of some size inside the image. */
export function validCorners(corners: Corners, width: number, height: number): boolean {
  const inside = corners.every((p) => p.x >= 0 && p.y >= 0 && p.x <= width && p.y <= height);
  if (!inside) return false;
  let sign = 0;
  for (let i = 0; i < 4; i++) {
    const a = at(corners, i);
    const b = at(corners, (i + 1) % 4);
    const c = at(corners, (i + 2) % 4);
    const cross = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (cross === 0) return false;
    if (sign === 0) sign = Math.sign(cross);
    else if (Math.sign(cross) !== sign) return false;
  }
  const [tl, tr, br, bl] = corners;
  const area =
    Math.abs(
      tl.x * tr.y -
        tr.x * tl.y +
        tr.x * br.y -
        br.x * tr.y +
        br.x * bl.y -
        bl.x * br.y +
        bl.x * tl.y -
        tl.x * bl.y,
    ) / 2;
  return area >= width * height * 0.02;
}

/**
 * Mild auto levels and white balance on RGBA pixels, in place: each channel is stretched so its
 * 1st and 99th percentile reach `LEVEL_LOW` and `LEVEL_HIGH`, but never more than `MAX_GAIN`, so a
 * cover that is really dark or tinted is not turned into something else. Alpha is untouched.
 */
export const LEVEL_LOW = 8;
export const LEVEL_HIGH = 247;
export const MAX_GAIN = 1.6;

export function autoLevels(data: Uint8ClampedArray): void {
  for (let channel = 0; channel < 3; channel++) {
    const histogram = new Uint32Array(256);
    let count = 0;
    for (let i = channel; i < data.length; i += 4) {
      histogram[at(data, i)] = at(histogram, at(data, i)) + 1;
      count++;
    }
    if (count === 0) continue;
    const percentile = (share: number) => {
      const target = count * share;
      let sum = 0;
      for (let v = 0; v < 256; v++) {
        sum += at(histogram, v);
        if (sum >= target) return v;
      }
      return 255;
    };
    let low = percentile(0.01);
    let high = percentile(0.99);
    if (high - low < 16) continue; // a flat channel: nothing to stretch
    // Limit the stretch: widen the range around the middle until the gain is at most MAX_GAIN.
    const minRange = (LEVEL_HIGH - LEVEL_LOW) / MAX_GAIN;
    if (high - low < minRange) {
      const grow = (minRange - (high - low)) / 2;
      low = Math.max(0, low - grow);
      high = Math.min(255, high + grow);
    }
    const scale = (LEVEL_HIGH - LEVEL_LOW) / (high - low);
    const lookup = new Uint8ClampedArray(256);
    for (let v = 0; v < 256; v++) lookup[v] = LEVEL_LOW + (v - low) * scale;
    for (let i = channel; i < data.length; i += 4) data[i] = at(lookup, at(data, i));
  }
}

/** Solves the 8 unknowns of the homography that maps the unit rectangle `w`×`h` onto `corners`. */
function homography(corners: Corners, w: number, h: number): number[] {
  const src: Point[] = [
    { x: 0, y: 0 },
    { x: w, y: 0 },
    { x: w, y: h },
    { x: 0, y: h },
  ];
  // Rows of the linear system A·p = b for p = (a, b, c, d, e, f, g, h) with
  // X = (a·x + b·y + c) / (g·x + h·y + 1), Y = (d·x + e·y + f) / (g·x + h·y + 1).
  const m: number[][] = [];
  for (let i = 0; i < 4; i++) {
    const { x, y } = at(src, i);
    const { x: X, y: Y } = at(corners, i);
    m.push([x, y, 1, 0, 0, 0, -x * X, -y * X, X]);
    m.push([0, 0, 0, x, y, 1, -x * Y, -y * Y, Y]);
  }
  for (let col = 0; col < 8; col++) {
    let pivot = col;
    for (let row = col + 1; row < 8; row++)
      if (Math.abs(at(at(m, row), col)) > Math.abs(at(at(m, pivot), col))) pivot = row;
    [m[col], m[pivot]] = [at(m, pivot), at(m, col)];
    const lead = at(m, col);
    if (Math.abs(at(lead, col)) < 1e-12) throw new Error("degenerate corners");
    for (let row = 0; row < 8; row++) {
      if (row === col) continue;
      const line = at(m, row);
      const factor = at(line, col) / at(lead, col);
      for (let k = col; k < 9; k++) line[k] = at(line, k) - factor * at(lead, k);
    }
  }
  return m.map((row, i) => at(row, 8) / at(row, i));
}

/**
 * Straightens the quadrilateral `corners` of an RGBA picture into a `width`×`height` picture
 * (bilinear sampling).
 */
export function warpPerspective(
  source: { data: Uint8ClampedArray; width: number; height: number },
  corners: Corners,
  width: number,
  height: number,
): Uint8ClampedArray {
  const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0, g = 0, h = 0] = homography(
    corners,
    width,
    height,
  );
  const out = new Uint8ClampedArray(width * height * 4);
  const { data, width: sw, height: sh } = source;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const w = g * (x + 0.5) + h * (y + 0.5) + 1;
      const sx = (a * (x + 0.5) + b * (y + 0.5) + c) / w - 0.5;
      const sy = (d * (x + 0.5) + e * (y + 0.5) + f) / w - 0.5;
      const x0 = Math.min(sw - 1, Math.max(0, Math.floor(sx)));
      const y0 = Math.min(sh - 1, Math.max(0, Math.floor(sy)));
      const x1 = Math.min(sw - 1, x0 + 1);
      const y1 = Math.min(sh - 1, y0 + 1);
      const fx = Math.min(1, Math.max(0, sx - x0));
      const fy = Math.min(1, Math.max(0, sy - y0));
      const o = (y * width + x) * 4;
      for (let ch = 0; ch < 4; ch++) {
        const px = (row: number, col: number) => at(data, (row * sw + col) * 4 + ch);
        const top = px(y0, x0) * (1 - fx) + px(y0, x1) * fx;
        const bottom = px(y1, x0) * (1 - fx) + px(y1, x1) * fx;
        out[o + ch] = top * (1 - fy) + bottom * fy;
      }
    }
  }
  return out;
}
