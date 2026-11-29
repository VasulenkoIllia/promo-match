// A card opened by a link on the list carries this in the history's state: closing it goes back to the list's own entry
// rather than adding another. A card opened from an address typed or shared has none and closes in place.
export const FROM_LIST = { isFromList: true } as const;

export function isFromList(state: unknown): boolean {
  return typeof state === "object" && state !== null && (state as { isFromList?: unknown }).isFromList === true;
}
