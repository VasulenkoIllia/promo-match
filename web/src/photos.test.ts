import { describe, expect, it } from "vitest";
import type { Photo } from "./PhotoInput";
import { addPhotos, MAX_PHOTOS, NO_PHOTOS, type PhotoChoice, removePhoto, selectedPhoto, withCrop } from "./photos";

// Only what the choice reads: a photo by its object URL
function photo(url: string): Photo {
  return { url, width: 100, height: 80, crop: null } as unknown as Photo;
}

const urls = (choice: PhotoChoice) => choice.photos.map((each) => each.url);

function choiceOf(...names: string[]): PhotoChoice {
  return { photos: names.map(photo), selectedUrl: names[0] ?? null };
}

describe("addPhotos", () => {
  it("adds the photos in their order and selects the last one added", () => {
    const added = addPhotos(choiceOf("a"), [photo("b"), photo("c")]);
    expect(urls(added)).toEqual(["a", "b", "c"]);
    expect(added.selectedUrl).toBe("c");
    expect(added.rejected).toEqual([]);
  });

  it("stops at the limit and gives back the photos past it", () => {
    const added = addPhotos(choiceOf("a", "b", "c"), [photo("d"), photo("e"), photo("f")]);
    expect(urls(added)).toEqual(["a", "b", "c", "d"]);
    expect(added.photos).toHaveLength(MAX_PHOTOS);
    expect(added.selectedUrl).toBe("d");
    expect(added.rejected.map((each) => each.url)).toEqual(["e", "f"]);
  });

  it("keeps the photos and the selection as they were when none fit", () => {
    const full = choiceOf("a", "b", "c", "d");
    const added = addPhotos(full, [photo("e")]);
    expect(added.photos).toBe(full.photos);
    expect(added.selectedUrl).toBe("a");
    expect(added.rejected.map((each) => each.url)).toEqual(["e"]);
  });

  it("starts from no photos", () => {
    const added = addPhotos(NO_PHOTOS, [photo("a")]);
    expect(urls(added)).toEqual(["a"]);
    expect(added.selectedUrl).toBe("a");
  });
});

describe("removePhoto", () => {
  it("selects the photo that takes the place of the selected one removed", () => {
    const removed = removePhoto({ ...choiceOf("a", "b", "c"), selectedUrl: "b" }, "b");
    expect(urls(removed)).toEqual(["a", "c"]);
    expect(removed.selectedUrl).toBe("c");
  });

  it("selects the one before when the selected one removed was the last", () => {
    expect(removePhoto({ ...choiceOf("a", "b", "c"), selectedUrl: "c" }, "c").selectedUrl).toBe("b");
  });

  it("keeps the selection when another photo goes", () => {
    const removed = removePhoto({ ...choiceOf("a", "b", "c"), selectedUrl: "c" }, "a");
    expect(urls(removed)).toEqual(["b", "c"]);
    expect(removed.selectedUrl).toBe("c");
  });

  it("selects nothing once the last photo goes, and ignores a photo it does not have", () => {
    expect(removePhoto(choiceOf("a"), "a")).toBe(NO_PHOTOS);
    const choice = choiceOf("a");
    expect(removePhoto(choice, "x")).toBe(choice);
  });
});

describe("withCrop", () => {
  it("crops one photo and gives a new photos array, so the search shown reads as made of other photos", () => {
    const choice = choiceOf("a", "b");
    const crop = { x: 1, y: 2, width: 30, height: 40 };
    const cropped = withCrop(choice, "b", crop);
    expect(cropped.photos).not.toBe(choice.photos);
    expect(cropped.photos[0]).toBe(choice.photos[0]);
    expect(cropped.photos[1]?.crop).toEqual(crop);
    expect(cropped.selectedUrl).toBe("a");
  });

  it("keeps the choice for the same crop, so a click without a drag leaves the search shown as it was", () => {
    const choice = choiceOf("a", "b");
    expect(withCrop(choice, "b", null)).toBe(choice);
    const cropped = withCrop(choice, "b", { x: 1, y: 2, width: 30, height: 40 });
    expect(withCrop(cropped, "b", { x: 1, y: 2, width: 30, height: 40 })).toBe(cropped);
    expect(withCrop(choice, "x", null)).toBe(choice);
  });
});

describe("selectedPhoto", () => {
  it("gives the selected photo, or the last one when the selection is gone", () => {
    expect(selectedPhoto({ ...choiceOf("a", "b"), selectedUrl: "a" })?.url).toBe("a");
    expect(selectedPhoto({ ...choiceOf("a", "b"), selectedUrl: "x" })?.url).toBe("b");
    expect(selectedPhoto(NO_PHOTOS)).toBeNull();
  });
});
