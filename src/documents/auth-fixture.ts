// A session of a manager, user 1, for the tests of the routes of the documents
import type { AuthOptions } from "../auth/routes.js";

export const SESSION = { cookie: "session=t1" };
export const SIGNED_IN: AuthOptions = {
  isCookieSecure: false,
  service: {
    signIn: () => Promise.resolve(null),
    userOfSession: (token) => Promise.resolve(token === "t1" ? { id: 1, login: "worker", role: "manager" } : null),
    signOut: () => Promise.resolve(),
  },
};
