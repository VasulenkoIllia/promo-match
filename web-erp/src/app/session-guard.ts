// Which session an API call belongs to. A 401 ends the session on screen only when the call started in the session that
// is on screen now: a slow call of a session that has already ended (or of the one before a new sign-in) answers 401
// late, and must not close the new one (the old screen's «До старту» list, stage 7).
import { ApiError } from "@/core/api";

let epoch = 0;
let onExpired: () => void = () => undefined;

export function isUnauthorized(error: unknown): boolean {
  return error instanceof ApiError && error.failure.kind === "status" && error.failure.status === 401;
}

// Who is told that the session on screen is over (src/app/session.tsx)
export function setExpiredListener(listener: () => void): void {
  onExpired = listener;
}

// A sign-in, a sign-out or an expiry: the calls started before belong to a session that is no longer on screen
export function nextSession(): void {
  epoch += 1;
}

// Runs an API call of the session on screen; its error is passed on as it is
export async function guarded<T>(work: () => Promise<T>): Promise<T> {
  const startedIn = epoch;
  try {
    return await work();
  } catch (error) {
    if (isUnauthorized(error) && startedIn === epoch) {
      nextSession();
      onExpired();
    }
    throw error;
  }
}
