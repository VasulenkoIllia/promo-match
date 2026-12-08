import { createContext, type ReactNode, useContext, useMemo, useState } from "react";
import type { CreatedLink, LinkKind } from "@/core/users-api";
import type { Message } from "@/core/words";

// A one-time link the admin has just made. The server keeps only its hash, so it cannot be shown again: it stays on
// screen until the next one or the end of the session, also while the admin looks at another page.
export interface ShownLink {
  // Put together when shown: the link outlives a change of the interface's language
  title: Message;
  url: string;
  // ISO time
  expiresAt: string;
}

// The page of the link on this screen (src/pages/LinkPage.tsx): /invite#<token>, /reset#<token>. The token goes
// after #, which the browser sends to no server, proxy or log.
export function linkHref(origin: string, base: string, kind: LinkKind, token: string): string {
  return `${origin}${base.endsWith("/") ? base : `${base}/`}${kind}#${token}`;
}

export function shownLink(link: CreatedLink, title: Message): ShownLink {
  return { title, url: linkHref(window.location.origin, import.meta.env.BASE_URL, link.kind, link.token), expiresAt: link.expiresAt };
}

interface CreatedLinkState {
  link: ShownLink | null;
  show: (link: ShownLink) => void;
}

const CreatedLinkContext = createContext<CreatedLinkState | null>(null);

export function CreatedLinkProvider({ children }: { children: ReactNode }) {
  const [link, setLink] = useState<ShownLink | null>(null);
  const value = useMemo(() => ({ link, show: setLink }), [link]);
  return <CreatedLinkContext value={value}>{children}</CreatedLinkContext>;
}

export function useCreatedLink(): CreatedLinkState {
  const state = useContext(CreatedLinkContext);
  if (!state) throw new Error("useCreatedLink outside CreatedLinkProvider");
  return state;
}
