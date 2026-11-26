// What the gate or a link's page passed to the sign-in in the history state: the page asked for and the login just made
// or reset. The state is this screen's own, but a value of another shape is ignored.
export function historyText(state: unknown, key: "from" | "login"): string | undefined {
  if (typeof state !== "object" || state === null) return undefined;
  const value = (state as Record<string, unknown>)[key];
  return typeof value === "string" && value ? value : undefined;
}

// A path of this screen only ("/users"): never "//host" or "/\host", which a browser reads as another site. The router
// refuses those too; this does not lean on it.
const SCREEN_PATH = /^\/(?![/\\])/;

// Where the sign-in goes: the page asked for, or the start
export function returnPathOf(state: unknown): string {
  const from = historyText(state, "from");
  return from && SCREEN_PATH.test(from) ? from : "/";
}
