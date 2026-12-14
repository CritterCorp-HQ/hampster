/**
 * Barcode recognition in the browser: the native `BarcodeDetector` where it knows the formats we
 * need, otherwise the `barcode-detector` ponyfill (zxing-wasm). The wasm file is served by the app
 * itself, so capture needs no third-party host (and works behind a strict CSP or offline).
 */
import wasmUrl from "zxing-wasm/reader/zxing_reader.wasm?url";

export const CAPTURE_FORMATS = ["ean_13", "ean_8", "upc_a", "upc_e"] as const;

export interface CodeDetector {
  /** The first code in view, or `null`. */
  detect(source: HTMLVideoElement): Promise<string | null>;
}

interface DetectedCode {
  rawValue: string;
}
interface DetectorLike {
  detect(source: HTMLVideoElement): Promise<DetectedCode[]>;
}
type DetectorClass = {
  new (options: { formats: readonly string[] }): DetectorLike;
  getSupportedFormats?: () => Promise<string[]>;
};

export async function createDetector(): Promise<CodeDetector> {
  const native = (globalThis as { BarcodeDetector?: DetectorClass }).BarcodeDetector;
  let Detector: DetectorClass | undefined;
  if (native) {
    const supported = (await native.getSupportedFormats?.().catch(() => [])) ?? [];
    if (CAPTURE_FORMATS.every((format) => supported.includes(format))) Detector = native;
  }
  if (!Detector) {
    const ponyfill = await import("barcode-detector/ponyfill");
    ponyfill.prepareZXingModule({
      overrides: {
        locateFile: (path: string, prefix: string) =>
          path.endsWith(".wasm") ? wasmUrl : prefix + path,
      },
    });
    Detector = ponyfill.BarcodeDetector as unknown as DetectorClass;
  }
  const detector = new Detector({ formats: CAPTURE_FORMATS });
  return {
    async detect(source) {
      const found = await detector.detect(source);
      return found[0]?.rawValue ?? null;
    },
  };
}
