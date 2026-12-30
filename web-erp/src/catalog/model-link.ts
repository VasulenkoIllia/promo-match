import { catalogHrefOf } from "@/core/assortment-query";

// A card opened by a link on the list carries this in the history's state: closing it goes back to the list's own entry
// rather than adding another. A card opened from an address typed or shared has none and closes in place.
export const FROM_LIST = { isFromList: true } as const;

export function isFromList(state: unknown): boolean {
  return typeof state === "object" && state !== null && (state as { isFromList?: unknown }).isFromList === true;
}

// A card opened to put a pair by hand: its form is open already
export const FOR_PAIRING = { ...FROM_LIST, isPairing: true } as const;

export function isPairing(state: unknown): boolean {
  return typeof state === "object" && state !== null && (state as { isPairing?: unknown }).isPairing === true;
}

// The whole address of a product's card, for a tab of its own
export const cardUrlOf = (modelId: number): string => `${import.meta.env.BASE_URL.replace(/\/$/, "")}${catalogHrefOf(modelId)}`;
