import { describe, expect, it } from "vitest";
import { historyText, returnPathOf } from "./return-path";

describe("returnPathOf", () => {
  it("goes back to the page the gate passed", () => {
    expect(returnPathOf({ from: "/users" })).toBe("/users");
    expect(returnPathOf({ from: "/" })).toBe("/");
  });

  it("goes to the start without a path of this screen", () => {
    expect(returnPathOf(undefined)).toBe("/");
    expect(returnPathOf(null)).toBe("/");
    expect(returnPathOf({})).toBe("/");
    expect(returnPathOf({ from: 42 })).toBe("/");
    expect(returnPathOf({ from: "" })).toBe("/");
    expect(returnPathOf({ from: "users" })).toBe("/");
    expect(returnPathOf({ from: "//evil.example" })).toBe("/");
    expect(returnPathOf({ from: "/\\evil.example" })).toBe("/");
    expect(returnPathOf({ from: "https://evil.example/" })).toBe("/");
  });
});

describe("historyText", () => {
  it("reads a non-empty string only", () => {
    expect(historyText({ login: "qa-user" }, "login")).toBe("qa-user");
    expect(historyText({ login: "" }, "login")).toBeUndefined();
    expect(historyText({ login: ["qa-user"] }, "login")).toBeUndefined();
    expect(historyText("qa-user", "login")).toBeUndefined();
  });
});
