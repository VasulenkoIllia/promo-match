import { describe, expect, it } from "vitest";
import { isCreatedLink, isSignedInUser, linkFailure, signInFailure } from "./api";

describe("isSignedInUser", () => {
  it("takes a login and a known role", () => {
    expect(isSignedInUser({ login: "anna", role: "manager" })).toBe(true);
    expect(isSignedInUser({ login: "admin.1", role: "admin" })).toBe(true);
  });

  it.each([
    null, "anna", {}, { login: "", role: "admin" }, { login: "  ", role: "admin" }, { login: "anna" },
    { login: "anna", role: "owner" }, { login: 42, role: "admin" },
  ])("refuses %j", (value) => {
    expect(isSignedInUser(value)).toBe(false);
  });
});

describe("signInFailure", () => {
  const failure = (status: number) => signInFailure({ kind: "status", status, detail: null }, "busy", "timeout");

  it("reads a wrong login and a wrong password the same", () => {
    expect(failure(400)).toEqual({ kind: "credentials" });
    expect(failure(401)).toEqual({ kind: "credentials" });
  });

  it("counts down a limit of attempts and says when there is none to count", () => {
    expect(signInFailure({ kind: "limited", retryAfterSeconds: 90 }, "busy", "timeout"))
      .toEqual({ kind: "rateLimited", retryAfterSeconds: 90 });
    expect(failure(429)).toEqual({ kind: "rateLimited" });
  });

  it("names the rest without the server's English", () => {
    expect(failure(503)).toEqual({ kind: "message", message: "busy" });
    expect(failure(500)).toEqual({ kind: "server" });
    expect(signInFailure({ kind: "network" }, "busy", "timeout")).toEqual({ kind: "offline" });
    expect(signInFailure({ kind: "timeout" }, "busy", "timeout")).toEqual({ kind: "message", message: "timeout" });
    expect(signInFailure({ kind: "bad-answer" }, "busy", "timeout")).toEqual({ kind: "server" });
  });
});

describe("linkFailure", () => {
  const texts = { refused: "refused", otherPage: "other page", loginTaken: "taken", timeout: "timeout" };
  const failure = (status: number) => linkFailure({ kind: "status", status, detail: "x" }, texts);

  it("reads the server's answers of a link's page", () => {
    expect(failure(410)).toEqual({ kind: "linkInvalid" });
    expect(failure(409)).toEqual({ kind: "message", message: "taken" });
    expect(failure(400)).toEqual({ kind: "message", message: "refused" });
    expect(failure(403)).toEqual({ kind: "message", message: "other page" });
    expect(failure(502)).toEqual({ kind: "server" });
    expect(linkFailure({ kind: "limited", retryAfterSeconds: 600 }, texts)).toEqual({ kind: "rateLimited", retryAfterSeconds: 600 });
  });
});

describe("isCreatedLink", () => {
  const link = { kind: "invite", token: "tok_en-123", expiresAt: "2026-11-29T13:42:00.000Z" };

  it("takes the link the server makes", () => {
    expect(isCreatedLink(link)).toBe(true);
    expect(isCreatedLink({ ...link, kind: "reset" })).toBe(true);
  });

  it("refuses an answer that would show a broken link or date", () => {
    expect(isCreatedLink(null)).toBe(false);
    expect(isCreatedLink("<html>")).toBe(false);
    expect(isCreatedLink({ ...link, kind: "other" })).toBe(false);
    expect(isCreatedLink({ ...link, token: "" })).toBe(false);
    expect(isCreatedLink({ ...link, token: 42 })).toBe(false);
    expect(isCreatedLink({ ...link, expiresAt: "soon" })).toBe(false);
    expect(isCreatedLink({ kind: "invite", token: "tok_en-123" })).toBe(false);
  });
});
