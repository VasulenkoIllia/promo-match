import { describe, expect, it } from "vitest";
import { linkHref } from "./created-link";

describe("linkHref", () => {
  it("puts the token after # on the screen's page", () => {
    expect(linkHref("https://pm.example.test", "/", "invite", "tok_en-123")).toBe("https://pm.example.test/invite#tok_en-123");
    expect(linkHref("https://pm.example.test", "/new/", "invite", "tok_en-123")).toBe("https://pm.example.test/new/invite#tok_en-123");
    expect(linkHref("https://pm.example.test", "/new", "reset", "abc")).toBe("https://pm.example.test/new/reset#abc");
  });
});
