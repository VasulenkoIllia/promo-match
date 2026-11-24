// The reference photos of one search: up to MAX_PHOTOS of the same product (different sides of a mug, say), each with
// its own crop, and the one shown in the crop area. The photo of each is in PhotoInput.tsx, the encoding in image.ts.
import type { Rect } from "./image";
import type { Photo } from "./PhotoInput";

// The API's bound (src/search/request.ts, MAX_QUERY_IMAGES)
export const MAX_PHOTOS = 4;

export interface PhotoChoice {
  photos: Photo[];
  // The photo in the crop area, by its object URL; none, or one gone, falls back to the last photo
  selectedUrl: string | null;
}

export const NO_PHOTOS: PhotoChoice = { photos: [], selectedUrl: null };

// The photos added in their order while there is room, the last one kept selected. Those past the limit come back as
// rejected, for the caller to let go of their object URLs.
export function addPhotos(choice: PhotoChoice, added: readonly Photo[]): PhotoChoice & { rejected: Photo[] } {
  const room = Math.max(0, MAX_PHOTOS - choice.photos.length);
  const kept = added.slice(0, room);
  const newest = kept.at(-1);
  return {
    photos: newest ? [...choice.photos, ...kept] : choice.photos,
    selectedUrl: newest ? newest.url : choice.selectedUrl,
    rejected: added.slice(room),
  };
}

// Without one photo. When it was the selected one, the photo that takes its place is selected, or the one before it
// when it was the last: the crop area does not jump back to the first photo. Without the last photo the form is as with
// none, so a search made without a photo still matches it (SearchView.tsx).
export function removePhoto(choice: PhotoChoice, url: string): PhotoChoice {
  const index = choice.photos.findIndex((photo) => photo.url === url);
  if (index < 0) return choice;
  const photos = choice.photos.filter((photo) => photo.url !== url);
  if (!photos.length) return NO_PHOTOS;
  if (choice.selectedUrl !== url) return { photos, selectedUrl: choice.selectedUrl };
  return { photos, selectedUrl: (photos[index] ?? photos[index - 1])?.url ?? null };
}

function isSameCrop(left: Rect | null, right: Rect | null): boolean {
  if (left === null || right === null) return left === right;
  return left.x === right.x && left.y === right.y && left.width === right.width && left.height === right.height;
}

// A new photos array for a new crop: the search shown compares it to tell whether the form still matches it
// (SearchView.tsx). The same crop, a click without a drag over a photo without a frame say, keeps the choice as it is.
export function withCrop(choice: PhotoChoice, url: string, crop: Rect | null): PhotoChoice {
  const photo = choice.photos.find((each) => each.url === url);
  if (!photo || isSameCrop(photo.crop, crop)) return choice;
  return { ...choice, photos: choice.photos.map((photo) => (photo.url === url ? { ...photo, crop } : photo)) };
}

export function selectedPhoto({ photos, selectedUrl }: PhotoChoice): Photo | null {
  return photos.find((photo) => photo.url === selectedUrl) ?? photos.at(-1) ?? null;
}
