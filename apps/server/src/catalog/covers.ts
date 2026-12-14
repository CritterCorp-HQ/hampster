/**
 * Cover processing (ADR 0104): any accepted image becomes a WebP of at most 600 px and a 120 px
 * thumbnail. The original is not kept.
 */
import { createHash } from "node:crypto";
import sharp, { type Metadata } from "sharp";

export const MAX_COVER_BYTES = 10 * 1024 * 1024;
const FULL_SIZE = 600;
const THUMBNAIL_SIZE = 120;

export interface ProcessedCover {
  image: Uint8Array;
  thumbnail: Uint8Array;
  hash: string;
}

export class UnsupportedImageError extends Error {}

/** JPEG, PNG, WebP and AVIF. Not HEIC: sharp's prebuilt binaries can't decode it. */
async function checkFormat(input: Uint8Array) {
  let meta: Metadata;
  try {
    meta = await sharp(input).metadata();
  } catch {
    throw new UnsupportedImageError("not an image");
  }
  const ok =
    meta.format === "jpeg" ||
    meta.format === "png" ||
    meta.format === "webp" ||
    (meta.format === "heif" && meta.compression === "av1");
  if (!ok) throw new UnsupportedImageError(`unsupported format ${meta.format}`);
}

export async function processCover(input: Uint8Array): Promise<ProcessedCover> {
  await checkFormat(input);
  // `rotate()` applies the EXIF orientation of phone photos before the metadata is dropped.
  const resized = (size: number, quality: number) =>
    sharp(input, { failOn: "error", limitInputPixels: 100_000_000 })
      .rotate()
      .resize(size, size, { fit: "inside", withoutEnlargement: true })
      .webp({ quality })
      .toBuffer();
  try {
    const [image, thumbnail] = await Promise.all([
      resized(FULL_SIZE, 80),
      resized(THUMBNAIL_SIZE, 75),
    ]);
    const hash = createHash("sha256").update(image).digest("hex").slice(0, 16);
    return { image: new Uint8Array(image), thumbnail: new Uint8Array(thumbnail), hash };
  } catch {
    throw new UnsupportedImageError("could not process image");
  }
}
