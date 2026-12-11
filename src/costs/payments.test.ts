import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { paymentCents, paymentCommand, runCostsPayments } from "./payments.js";

// config.ts reads DATABASE_URL on import; nothing here needs it
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const TODAY = "2026-12-11";

describe("paymentCents", () => {
  it.each([["20", 2000], ["20.5", 2050], ["20.50", 2050], ["0.01", 1], ["0020", 2000], ["9999999999.99", 999_999_999_999]])(
    "reads %s as %d cents", (raw, cents) => {
      expect(paymentCents(raw)).toBe(cents);
    },
  );

  it.each(["0", "0.00", "20,50", "20.505", "1e3", "0x10", "", " 20", "$20", "12345678901"])("refuses %j", (raw) => {
    expect(() => paymentCents(raw)).toThrow(/an amount above 0 with up to 2 decimal places/);
  });
});

describe("paymentCommand", () => {
  it("reads add, remove and list", () => {
    expect(paymentCommand(["add", "20", "--on", "2026-12-11"], TODAY))
      .toEqual({ kind: "add", cents: 2000, paidOn: "2026-12-11", isAgain: false });
    expect(paymentCommand(["add", "20.50", "--on", "2026-11-30", "--again"], TODAY))
      .toEqual({ kind: "add", cents: 2050, paidOn: "2026-11-30", isAgain: true });
    expect(paymentCommand(["remove", "7"], TODAY)).toEqual({ kind: "remove", id: 7 });
    expect(paymentCommand(["list"], TODAY)).toEqual({ kind: "list" });
  });

  it.each([
    ["no day", ["add", "20"], /add needs --on/],
    ["a day that is none", ["add", "20", "--on", "2026-02-31"], /--on must be a day as YYYY-MM-DD/],
    ["a day after today", ["add", "20", "--on", "2026-12-12"], /--on must not be after today, 2026-12-11/],
    ["an amount that is none", ["add", "20,50", "--on", TODAY], /an amount above 0/],
    ["no amount", ["add", "--on", TODAY], /^usage:/],
    ["an id that is none", ["remove", "7a"], /<id> must be a payment's number/],
    ["an id of 0", ["remove", "0"], /<id> must be a payment's number/],
    ["no id", ["remove"], /^usage:/],
    ["an option of add on remove", ["remove", "7", "--again"], /^usage:/],
    ["an option on list", ["list", "--on", TODAY], /^usage:/],
    ["a word too many", ["list", "all"], /^usage:/],
    ["no command", [], /^usage:/],
    ["a command it does not know", ["pay", "20"], /^usage:/],
    ["an option it does not know", ["add", "20", "--on", TODAY, "--month", "2026-12"], /Unknown option.*; usage:/],
  ])("refuses %s", (_name, argv, error) => {
    expect(() => paymentCommand(argv, TODAY)).toThrow(error);
  });
});

describe("runCostsPayments", () => {
  // Refused before any read or write
  const db = {} as PrismaClient;

  it("takes today by Kyiv's calendar, not the server's", async () => {
    // 23:30 UTC on 2026-12-11 is already 2026-12-12 in Kyiv
    await expect(runCostsPayments(db, ["add", "20", "--on", "2026-12-13"], vi.fn(), new Date("2026-12-11T23:30:00Z")))
      .rejects.toThrow(/after today, 2026-12-12/);
  });
});
