import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import type { ChosenPhoto } from "./offers-api";
import { offerErrorOf, photosWithMain, toggledPhotos, typedOfferText } from "./offers-text";
import { wordsIn } from "./words-fixture";

const ofCatalogue = (photoId: number): ChosenPhoto => ({ photoId, url: `https://cdn.test/${photoId}.jpg`, thumbUrl: null });
const own: ChosenPhoto = { ownId: 1, url: "/api/orders/2/offer/items/3/photos/1.jpg", thumbUrl: null };

describe("the photos of a product", () => {
  const photos = [ofCatalogue(1), own, ofCatalogue(2)];
  it("take one more at the end, or lose it", () => {
    expect(toggledPhotos(photos, ofCatalogue(9))).toEqual([{ photoId: 1 }, { ownId: 1 }, { photoId: 2 }, { photoId: 9 }]);
    expect(toggledPhotos(photos, own)).toEqual([{ photoId: 1 }, { photoId: 2 }]);
  });
  it("tell one of the catalogue from the user's own with the same id", () => {
    expect(toggledPhotos(photos, ofCatalogue(1))).toEqual([{ ownId: 1 }, { photoId: 2 }]);
  });
  it("put the main one first and keep the rest in order", () => {
    expect(photosWithMain(photos, ofCatalogue(2))).toEqual([{ photoId: 2 }, { photoId: 1 }, { ownId: 1 }]);
  });
});

describe("typedOfferText", () => {
  it("takes an empty text where there may be none", () => {
    expect(typedOfferText("description", "  ")).toBe("");
    expect(typedOfferText("link", "")).toBe("");
    expect(typedOfferText("title", " ")).toBeUndefined();
  });
  it("takes a link to a page only", () => {
    expect(typedOfferText("link", " https://example.test/a ")).toBe("https://example.test/a");
    for (const link of ["example.test", "javascript:alert(1)", "ftp://example.test"]) expect(typedOfferText("link", link)).toBeUndefined();
  });
});

const words = await wordsIn("uk");

describe("offerErrorOf", () => {
  const failed = (status: number, detail: string | null) => offerErrorOf(new ApiError({ kind: "status", status, detail }));
  it("names the product whose photo did not come", () => {
    expect(failed(409, "photo: Tasse: groß").message(words)).toContain("Tasse: groß");
  });
  it("has words for each reason, without the server's own line", () => {
    for (const reason of ["missing: no-price", "changed: read the order again", "photos-full: at most 6", "size: take out some"]) {
      expect(failed(409, reason).detail).toBeNull();
    }
    expect(failed(400, "validUntil: in the past").detail).toBeNull();
    expect(failed(400, "body must be object").detail).toBe("body must be object");
  });
});
