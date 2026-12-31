// Whether the focus is in a part of the page about to go, or went with it. Only then is it moved: somebody who types in
// another field by the time the answer comes stays there, and a half-typed number is not saved by the way
export function isFocusGoing(part: HTMLElement | null): boolean {
  return document.activeElement === document.body || Boolean(part?.contains(document.activeElement));
}
