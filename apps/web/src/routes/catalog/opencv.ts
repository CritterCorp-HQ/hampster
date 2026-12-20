/**
 * OpenCV.js finds the cover in the camera picture (HAM-16). It is a 13 MB file with the wasm
 * embedded: the app serves it itself and loads it only when the cover photo dialog opens.
 */
import type { Corners, Point } from "@hampster/core";
import { orderCorners, validCorners } from "@hampster/core";
import opencvUrl from "@techstark/opencv-js/dist/opencv.js?url";

// Only the parts used here; the package's own typings are far larger than the use.
interface Mat {
  rows: number;
  cols: number;
  data32S: Int32Array;
  delete(): void;
  intPtr(row: number, col: number): Int32Array;
}
interface MatVector {
  size(): number;
  get(index: number): Mat;
  delete(): void;
}
interface Cv {
  Mat: new () => Mat;
  MatVector: new () => MatVector;
  Size: new (width: number, height: number) => unknown;
  matFromImageData(data: ImageData): Mat;
  cvtColor(src: Mat, dst: Mat, code: number): void;
  GaussianBlur(src: Mat, dst: Mat, size: unknown, sigma: number): void;
  Canny(src: Mat, dst: Mat, low: number, high: number): void;
  dilate(src: Mat, dst: Mat, kernel: Mat, anchor: unknown, iterations: number): void;
  findContours(src: Mat, contours: MatVector, hierarchy: Mat, mode: number, method: number): void;
  contourArea(contour: Mat): number;
  arcLength(contour: Mat, closed: boolean): number;
  approxPolyDP(contour: Mat, out: Mat, epsilon: number, closed: boolean): void;
  isContourConvex(contour: Mat): boolean;
  getStructuringElement(shape: number, size: unknown): Mat;
  COLOR_RGBA2GRAY: number;
  MORPH_RECT: number;
  RETR_LIST: number;
  CHAIN_APPROX_SIMPLE: number;
}

let loading: Promise<Cv> | undefined;

/** Loads OpenCV.js once; rejects if the file can't be loaded. */
export function loadOpenCv(): Promise<Cv> {
  loading ??= new Promise<Cv>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = opencvUrl;
    script.async = true;
    script.onerror = () => reject(new Error("opencv.js failed to load"));
    script.onload = () => {
      const global = (window as unknown as { cv?: unknown }).cv;
      // Depending on the build, `cv` is the module or a promise of it.
      Promise.resolve(global)
        .then((cv) => (cv ? resolve(cv as Cv) : reject(new Error("opencv.js did not start"))))
        .catch(reject);
    };
    document.head.append(script);
  });
  // A failed load may be tried again the next time the dialog opens.
  loading.catch(() => {
    loading = undefined;
  });
  return loading;
}

/** The four corners of the largest quadrilateral in the picture, or `null`. */
export function findCover(cv: Cv, picture: ImageData): Corners | null {
  const src = cv.matFromImageData(picture);
  const gray = new cv.Mat();
  const edges = new cv.Mat();
  const kernel = cv.getStructuringElement(cv.MORPH_RECT, new cv.Size(3, 3));
  const contours = new cv.MatVector();
  const hierarchy = new cv.Mat();
  const approx = new cv.Mat();
  try {
    cv.cvtColor(src, gray, cv.COLOR_RGBA2GRAY);
    cv.GaussianBlur(gray, gray, new cv.Size(5, 5), 0);
    cv.Canny(gray, edges, 50, 150);
    cv.dilate(edges, edges, kernel, undefined, 1);
    cv.findContours(edges, contours, hierarchy, cv.RETR_LIST, cv.CHAIN_APPROX_SIMPLE);

    const frameArea = picture.width * picture.height;
    let best: Point[] | null = null;
    let bestArea = frameArea * 0.1;
    for (let i = 0; i < contours.size(); i++) {
      const contour = contours.get(i);
      try {
        const area = cv.contourArea(contour);
        if (area <= bestArea || area > frameArea * 0.98) continue;
        cv.approxPolyDP(contour, approx, 0.02 * cv.arcLength(contour, true), true);
        if (approx.rows !== 4 || !cv.isContourConvex(approx)) continue;
        const points: Point[] = [];
        for (let k = 0; k < 4; k++)
          points.push({ x: approx.data32S[k * 2] ?? 0, y: approx.data32S[k * 2 + 1] ?? 0 });
        best = points;
        bestArea = area;
      } finally {
        contour.delete();
      }
    }
    if (!best) return null;
    const ordered = orderCorners(best);
    return validCorners(ordered, picture.width, picture.height) ? ordered : null;
  } finally {
    for (const mat of [src, gray, edges, kernel, hierarchy, approx]) mat.delete();
    contours.delete();
  }
}
