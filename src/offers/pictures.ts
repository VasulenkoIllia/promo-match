// The photos of an offer as JPEGs for its PDF (docs/integrations.md, «Пропозиції»): one of the catalogue from the reduced
// copy on this server, else from its supplier the way the screen gets it (src/photos/), and one the user sends.
import sharp from "sharp";
import { downloadImage, inspectImage, MAX_IMAGE_PIXELS } from "../embeddings/image.js";
import type { SupplierPhotos } from "../photos/proxy.js";
import { readThumb } from "../photos/thumbs.js";
import { OfferInputError } from "./errors.js";

// The main photo is 53 mm on paper: over 400 dpi; a layout is read closer than a product
export const OWN_PHOTO_SIDE = 1_200;
const CATALOGUE_PHOTO_SIDE = 900;
const JPEG_QUALITY = 85;
// The largest a supplier has beside its reduced copy, 4500×4500 (Makito), and twice that: a PNG is decoded whole
const MAX_PICTURE_PIXELS = 50_000_000;
// A person waits for the PDF
const DOWNLOAD_TIMEOUT_MS = 20_000;

export interface CataloguePicture {
  // The supplier's link
  url: string;
  thumbSha256: string | null;
}

// What came, or why it did not, for the log: no token in it
export type PictureAnswer = { jpeg: Buffer } | { reason: string };
export type PictureReader = (picture: CataloguePicture) => Promise<PictureAnswer>;

// The suppliers whose photos need this server's token, login or archive, by the start of the photo's link; undefined: this
// server has no access to them
export type PhotoSources = { origin: string; photos: SupplierPhotos | undefined }[];

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

const jpegOf = (bytes: Buffer, side: number, maxPixels: number): Promise<Buffer> =>
  sharp(bytes, { failOn: "error", limitInputPixels: maxPixels })
    .rotate()
    .resize(side, side, { fit: "inside", withoutEnlargement: true })
    .flatten({ background: "white" })
    .jpeg({ quality: JPEG_QUALITY })
    .toBuffer();

async function supplierBytes(url: string, sources: PhotoSources, download: typeof downloadImage): Promise<{ bytes: Buffer } | { reason: string }> {
  const source = sources.find(({ origin }) => url.startsWith(origin));
  if (source && !source.photos) return { reason: "no access to this supplier's photos" };
  if (source?.photos) {
    const answer = await source.photos.read(url.slice(source.origin.length));
    if (answer.kind === "ok") return { bytes: answer.bytes };
    return { reason: answer.kind === "failed" ? answer.reason : answer.kind };
  }
  const answer = await download(url, AbortSignal.timeout(DOWNLOAD_TIMEOUT_MS), undefined, MAX_PICTURE_PIXELS);
  return answer.kind === "ok" ? { bytes: answer.bytes } : { reason: answer.error };
}

export function createPictureReader(storeDir: string | undefined, sources: PhotoSources, download = downloadImage): PictureReader {
  return async ({ url, thumbSha256 }) => {
    try {
      const copy = storeDir !== undefined && thumbSha256 !== null ? await readThumb(storeDir, thumbSha256) : null;
      const found = copy ? { bytes: copy } : await supplierBytes(url, sources, download);
      return "reason" in found ? found : { jpeg: await jpegOf(found.bytes, CATALOGUE_PHOTO_SIDE, MAX_PICTURE_PIXELS) };
    } catch (error) {
      return { reason: reasonOf(error) };
    }
  };
}

// A photo of the product or a layout the user adds: made anew, never kept as it came
export async function makeOwnPhoto(bytes: Buffer): Promise<Buffer> {
  const info = inspectImage(bytes);
  if (typeof info === "string") throw new OfferInputError(`image: cannot be used: ${info}`);
  try {
    return await jpegOf(bytes, OWN_PHOTO_SIDE, MAX_IMAGE_PIXELS);
  } catch {
    // The header was fine, the picture is not; libvips' own words say nothing to the person
    throw new OfferInputError("image: cannot be read");
  }
}
