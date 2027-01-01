// What the offer page takes in its fields and the words of the errors of its calls. Pure.
import type { ApiFailure } from "./api";
import { type ChosenPhoto, OFFER_TEXT_CHARS, type OfferText, type PhotoChoice } from "./offers-api";
import { defaultStatusText, type ErrorText, errorTextFor, isOneOf, statusErrorText } from "./text";

const OFFER_STATUSES = [400, 403, 404, 409, 413, 429] as const;
const FIELDS = ["validUntil", "link", "image"] as const;
const CONFLICTS = ["missing", "changed", "photos-full", "size"] as const;
// The server's answer starts with the field, or with what stops the offer (src/offers/errors.ts)
const REASON = /^([A-Za-z-]+): (.*)$/s;

// Of any document of an order: the confirmations answer the same way
export function failureReason(failure: ApiFailure): { status: number | null; reason: string; rest: string } {
  if (failure.kind !== "status") return { status: null, reason: "", rest: "" };
  const [, reason = "", rest = ""] = REASON.exec(failure.detail ?? "") ?? [];
  return { status: failure.status, reason, rest };
}

export function offerErrorOf(error: unknown): ErrorText {
  return errorTextFor(error, (failure: ApiFailure) => {
    const { status, reason, rest } = failureReason(failure);
    if (status === 409 && reason === "photo") return { message: ({ t }) => t("offers.conflicts.photo", { name: rest }), detail: null };
    if (status === 409 && isOneOf(CONFLICTS, reason)) return { message: ({ t }) => t(`offers.conflicts.${reason}`), detail: null };
    if (status === 400 && isOneOf(FIELDS, reason)) return { message: ({ t }) => t(`offers.invalid.${reason}`), detail: null };
    return statusErrorText(failure, (code) => (isOneOf(OFFER_STATUSES, code) ? ({ t }) => t(`offers.errors.${code}`) : defaultStatusText(code)));
  });
}

// What to save of a field, "" for none; undefined: the field does not take it
export function typedOfferText(key: OfferText, text: string): string | undefined {
  const typed = text.trim();
  if (typed.length > OFFER_TEXT_CHARS[key]) return undefined;
  if (key === "title" && !typed) return undefined;
  if (key === "link" && typed && !(URL.canParse(typed) && /^https?:$/.test(new URL(typed).protocol))) return undefined;
  return typed;
}

export const isSamePhoto = (left: ChosenPhoto, right: ChosenPhoto): boolean => left.url === right.url;

const choiceOf = (photo: ChosenPhoto): PhotoChoice => ("ownId" in photo ? { ownId: photo.ownId } : { photoId: photo.photoId });

// The photos with this one put in as the last, or taken out when it is among them
export function toggledPhotos(photos: ChosenPhoto[], photo: ChosenPhoto): PhotoChoice[] {
  const rest = photos.filter((each) => !isSamePhoto(each, photo));
  return [...rest, ...(rest.length < photos.length ? [] : [photo])].map(choiceOf);
}

export function photosWithMain(photos: ChosenPhoto[], main: ChosenPhoto): PhotoChoice[] {
  return [main, ...photos.filter((each) => !isSamePhoto(each, main))].map(choiceOf);
}
