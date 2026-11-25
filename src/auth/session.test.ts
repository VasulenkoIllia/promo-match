import { describe, expect, it } from "vitest";
import { isLoopbackHostname, newSessionToken, sessionCookie, sessionTokensOf, tokenHash } from "./session.js";

describe("the session token", () => {
  it("is long, random and has only characters a cookie value takes", () => {
    const token = newSessionToken();
    expect(token).toMatch(/^[\w-]{43}$/);
    expect(newSessionToken()).not.toBe(token);
  });

  it("is stored as a hash that does not show it", () => {
    expect(tokenHash("t1")).toMatch(/^[0-9a-f]{64}$/);
    expect(tokenHash("t1")).not.toBe(tokenHash("t2"));
  });
});

describe("sessionTokensOf", () => {
  it("finds the cookie among others", () => {
    expect(sessionTokensOf("session=abc")).toEqual(["abc"]);
    expect(sessionTokensOf("theme=dark; session=abc; lang=uk")).toEqual(["abc"]);
  });

  it("keeps every session cookie in order, once each, up to three", () => {
    expect(sessionTokensOf("session=other; session=abc")).toEqual(["other", "abc"]);
    expect(sessionTokensOf("session=a; session=a; session=b")).toEqual(["a", "b"]);
    expect(sessionTokensOf("session=a; session=b; session=c; session=d")).toEqual(["a", "b", "c"]);
  });

  it("finds none when it is not there or empty", () => {
    expect(sessionTokensOf(undefined)).toEqual([]);
    expect(sessionTokensOf("")).toEqual([]);
    expect(sessionTokensOf("session=")).toEqual([]);
    expect(sessionTokensOf("mysession=abc")).toEqual([]);
  });
});

describe("sessionCookie", () => {
  it("is out of a script's reach, stays home, and is Secure when told", () => {
    const cookie = sessionCookie("abc", 60, true);
    expect(cookie.split("; ")).toEqual(["session=abc", "Path=/api", "HttpOnly", "SameSite=Strict", "Max-Age=60", "Secure"]);
    expect(sessionCookie("abc", 60, false)).not.toContain("Secure");
  });
});

describe("isLoopbackHostname", () => {
  it("is true for this machine only, never for all interfaces (HOST in Docker)", () => {
    expect(["127.0.0.1", "localhost", "::1", "[::1]", "LOCALHOST"].map(isLoopbackHostname)).toEqual([true, true, true, true, true]);
    expect(["0.0.0.0", "::", "192.168.1.5", "app.example.com"].map(isLoopbackHostname)).toEqual([false, false, false, false]);
  });
});
