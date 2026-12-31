// The photo a user puts on their documents (docs/integrations.md, «Документи»): a square JPEG, since the PDF takes JPEG
// and PNG only, made from what the screen sends and never stored as it came.
import { createHash } from "node:crypto";
import sharp from "sharp";
import { inspectImage, MAX_IMAGE_PIXELS } from "../embeddings/image.js";
import { ProfileInputError } from "./errors.js";

// 4 cm on paper at 300 dpi
const PHOTO_SIDE = 480;
const JPEG_QUALITY = 88;

export interface ProfilePhoto {
  jpeg: Buffer;
  sha256: string;
}

export async function makeProfilePhoto(bytes: Buffer): Promise<ProfilePhoto> {
  const info = inspectImage(bytes);
  if (typeof info === "string") throw new ProfileInputError(`the photo cannot be used: ${info}`);
  let jpeg: Buffer;
  try {
    jpeg = await sharp(bytes, { failOn: "error", limitInputPixels: MAX_IMAGE_PIXELS })
      .rotate()
      .resize(PHOTO_SIDE, PHOTO_SIDE, { fit: "cover" })
      .flatten({ background: "white" })
      .jpeg({ quality: JPEG_QUALITY })
      .toBuffer();
  } catch {
    // The header was fine, the picture is not; libvips' own words say nothing to the person
    throw new ProfileInputError("the photo cannot be read");
  }
  return { jpeg, sha256: createHash("sha256").update(jpeg).digest("hex") };
}
