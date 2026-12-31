import sharp from "sharp";
import { describe, expect, it } from "vitest";
import { ProfileInputError } from "./errors.js";
import { makeProfilePhoto } from "./photo.js";

const picture = (width: number, height: number) =>
  sharp({ create: { width, height, channels: 4, background: { r: 200, g: 30, b: 30, alpha: 0.5 } } });

describe("makeProfilePhoto", () => {
  it("makes a square JPEG with no metadata of the file it came from", async () => {
    const source = await picture(900, 600).jpeg().withExif({ IFD0: { Artist: "somebody" } }).toBuffer();
    const { jpeg, sha256 } = await makeProfilePhoto(source);
    const made = await sharp(jpeg).metadata();
    expect([made.format, made.width, made.height, made.exif]).toEqual(["jpeg", 480, 480, undefined]);
    expect(sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  it("takes a PNG with transparency", async () => {
    const { jpeg } = await makeProfilePhoto(await picture(300, 500).png().toBuffer());
    expect((await sharp(jpeg).metadata()).hasAlpha).toBe(false);
  });

  it("refuses what is not a picture, and one cut short", async () => {
    await expect(makeProfilePhoto(Buffer.from("<svg/>"))).rejects.toThrow(ProfileInputError);
    const png = await picture(300, 300).png().toBuffer();
    await expect(makeProfilePhoto(png.subarray(0, 60))).rejects.toThrow("the photo cannot be read");
  });
});
