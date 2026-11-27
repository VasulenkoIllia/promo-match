import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { type SignedInUser, signOut as signOutCall } from "@/core/api";
import { fetchMe } from "./api";
import { isUnauthorized, nextSession, setExpiredListener } from "./session-guard";

export type SessionState =
  | { kind: "checking" }
  | { kind: "check-failed"; error: unknown }
  // Why there is no session: none at the start, a call of the session got 401 (the sign-in page says why it is back), or
  // the person signed out (the next sign-in, maybe someone else's, starts from the search, not from their last page)
  | { kind: "signed-out"; reason: "no-session" | "expired" | "signed-out" }
  | { kind: "signed-in"; user: SignedInUser };

interface Session {
  state: SessionState;
  signedIn: (user: SignedInUser) => void;
  // Throws when the server did not end the session: saying otherwise would leave the prices on screen for whoever comes
  // next
  signOut: () => Promise<void>;
  retryCheck: () => void;
}

const SessionContext = createContext<Session | null>(null);

export function useSession(): Session {
  const session = useContext(SessionContext);
  if (!session) throw new Error("useSession outside SessionProvider");
  return session;
}

// The signed-in user of the gate (src/app/App.tsx): only its pages call this
export function useSignedInUser(): SignedInUser {
  const { state } = useSession();
  if (state.kind !== "signed-in") throw new Error("useSignedInUser outside the signed-in pages");
  return state.user;
}

// Whether the browser is signed in decides what is on the page. The end of a session takes the shell away with its pages:
// they hold purchase prices, and whoever signs in next may be someone else.
export function SessionProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<SessionState>({ kind: "checking" });
  const [checks, setChecks] = useState(0);

  useEffect(() => {
    setExpiredListener(() => setState({ kind: "signed-out", reason: "expired" }));
    return () => setExpiredListener(() => undefined);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    fetchMe(controller.signal).then(
      (user) => {
        if (!controller.signal.aborted) setState({ kind: "signed-in", user });
      },
      (error: unknown) => {
        if (controller.signal.aborted) return;
        setState(isUnauthorized(error) ? { kind: "signed-out", reason: "no-session" } : { kind: "check-failed", error });
      },
    );
    return () => controller.abort();
  }, [checks]);

  const signedIn = useCallback((user: SignedInUser) => {
    nextSession();
    setState({ kind: "signed-in", user });
  }, []);

  const signOut = useCallback(async () => {
    try {
      await signOutCall();
    } catch (error) {
      // 401: the session had already ended on the server, which is what was asked
      if (!isUnauthorized(error)) throw error;
    }
    nextSession();
    setState({ kind: "signed-out", reason: "signed-out" });
  }, []);

  const retryCheck = useCallback(() => {
    setState({ kind: "checking" });
    setChecks((count) => count + 1);
  }, []);

  const session = useMemo(() => ({ state, signedIn, signOut, retryCheck }), [state, signedIn, signOut, retryCheck]);
  return <SessionContext value={session}>{children}</SessionContext>;
}
