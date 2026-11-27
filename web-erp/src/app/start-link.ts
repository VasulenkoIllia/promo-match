import { linkPageOf } from "@/core/links";
import type { LinkKind } from "@/core/users-api";

// A one-time link as its page holds it
export interface TakenLink {
  // The address's # it came from, "" for none
  hash: string;
  // null: no whole token, as on a reload after the page took it out of the address
  token: string | null;
}

interface StartLink extends TakenLink {
  kind: LinkKind;
}

// pathname and hash inside the screen's base path (/invite and #<token>)
export function takenOf(pathname: string, hash: string): TakenLink {
  return { hash, token: linkPageOf(pathname, hash)?.token ?? null };
}

// The link of the address the page opened with (/invite#<token>), base without its last slash ("" for /)
export function linkAtAddress(base: string, pathname: string, hash: string): StartLink | null {
  if (!hash || !pathname.startsWith(`${base}/`)) return null;
  const page = linkPageOf(pathname.slice(base.length), hash);
  return page ? { kind: page.kind, hash, token: page.token } : null;
}

// main.tsx takes the link before the first render, as the old screen does: the token leaves the address before any
// chunk loads (a failed one would keep the address with it in the kit's reload memory), and waits here for its page
let atStart: StartLink | null = null;

export function keepStartLink(link: StartLink): void {
  atStart = link;
}

export function startLinkFor(kind: LinkKind): TakenLink | null {
  return atStart?.kind === kind ? { hash: atStart.hash, token: atStart.token } : null;
}

// Once the page holds it: a later visit to the page without # gets no old token
export function forgetStartLink(): void {
  atStart = null;
}
