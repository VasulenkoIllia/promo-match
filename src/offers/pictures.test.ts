import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterAll, describe, expect, it, vi } from "vitest";
import type { SupplierPhotos } from "../photos/proxy.js";
import { storeThumb } from "../photos/thumbs.js";
import { OfferInputError } from "./errors.js";
import { createPictureReader, makeOwnPhoto, OWN_PHOTO_SIDE } from "./pictures.js";

const SHA = "a".repeat(64);
const store = await mkdtemp(path.join(tmpdir(), "offer-pictures-"));
const image = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: "red" } });
await storeThumb(store, SHA, await image(300, 200).jpeg().toBuffer());

afterAll(() => rm(store, { recursive: true }));

const sizeOf = async (answer: Awaited<ReturnType<ReturnType<typeof createPictureReader>>>) => {
  if ("reason" in answer) return answer.reason;
  const { format, width, height } = await sharp(answer.jpeg).metadata();
  return { format, width, height };
};

describe("createPictureReader", () => {
  const download = vi.fn();
  it("takes the copy on this server and asks nobody", async () => {
    const read = createPictureReader(store, [], download);
    expect(await sizeOf(await read({ url: "https://cdn.test/1.jpg", thumbSha256: SHA }))).toEqual({ format: "jpeg", width: 300, height: 200 });
    expect(download).not.toHaveBeenCalled();
  });

  it("goes to the supplier when there is no copy, through this server's access where the photo needs one", async () => {
    download.mockResolvedValueOnce({ kind: "ok", bytes: await image(1800, 900).png().toBuffer() });
    const readClosed = vi.fn<SupplierPhotos["read"]>(async () => ({ kind: "ok", mimeType: "image/jpeg", bytes: await image(50, 50).jpeg().toBuffer() }));
    const photos: SupplierPhotos = { read: readClosed };
    const read = createPictureReader(store, [{ origin: "https://closed.test/", photos }, { origin: "https://off.test/", photos: undefined }], download);
    expect(await sizeOf(await read({ url: "https://cdn.test/1.jpg", thumbSha256: "b".repeat(64) }))).toEqual({ format: "jpeg", width: 900, height: 450 });
    expect(await sizeOf(await read({ url: "https://closed.test/a/1.jpg", thumbSha256: null }))).toMatchObject({ width: 50 });
    expect(readClosed).toHaveBeenCalledWith("a/1.jpg");
    expect(await sizeOf(await read({ url: "https://off.test/1.jpg", thumbSha256: null }))).toBe("no access to this supplier's photos");
    expect(download).toHaveBeenCalledTimes(1);
  });

  it("says why a photo did not come", async () => {
    download.mockResolvedValueOnce({ kind: "failed", error: "HTTP 404" }).mockResolvedValueOnce({ kind: "ok", bytes: Buffer.from("not a picture") });
    const read = createPictureReader(undefined, [], download);
    expect(await sizeOf(await read({ url: "https://cdn.test/1.jpg", thumbSha256: SHA }))).toBe("HTTP 404");
    expect(await sizeOf(await read({ url: "https://cdn.test/2.jpg", thumbSha256: null }))).toContain("unsupported image format");
  });
});

describe("makeOwnPhoto", () => {
  it("makes a JPEG of a bounded size, without what came with it", async () => {
    const made = await makeOwnPhoto(await image(2000, 1000).withMetadata({ exif: { IFD0: { Artist: "Somebody" } } }).png().toBuffer());
    expect(await sharp(made).metadata()).toMatchObject({ format: "jpeg", width: OWN_PHOTO_SIDE, height: OWN_PHOTO_SIDE / 2 });
    expect(made.includes("Somebody")).toBe(false);
  });
  it("refuses what is no picture", async () => {
    await expect(makeOwnPhoto(Buffer.from("<svg/>"))).rejects.toThrow(OfferInputError);
  });
});
