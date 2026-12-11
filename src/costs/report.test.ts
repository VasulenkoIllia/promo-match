import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { settle } from "./balance.js";
import { accountLine, reportLines, runCostsReport } from "./report.js";

// config.ts reads DATABASE_URL on import; nothing here needs it
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const NOTHING = settle([], 0);

describe("reportLines", () => {
  it("gives each action's units, its list price and what the client sees, with the markup", () => {
    expect(reportLines({
      fromDay: "2026-12-01", toDay: "2027-01-01", listUsd: "0.00023", clientUsd: "0.00069", account: NOTHING,
      lines: [{
        action: "search_vectors", provider: "gemini", model: "gemini-embedding-2/1536", count: 1, inputTokens: "0",
        outputTokens: "0", photos: "1", textChars: "7", listUsd: "0.00012", clientUsd: "0.00036", minMarkup: "3", maxMarkup: "3",
      }, {
        action: "search_reading", provider: "claude", model: "claude-haiku-5-5", count: 1, inputTokens: "900", outputTokens: "40",
        photos: "0", textChars: "0", listUsd: "0.00011", clientUsd: "0.00033", minMarkup: "2", maxMarkup: "3",
      }],
    })).toEqual([
      "AI costs 2026-12-01 to 2027-01-01 (Europe/Kyiv, the last day not included)",
      "search_vectors gemini gemini-embedding-2/1536: 1 actions, tokens in 0 out 0, photos 1, text chars 7; list $0.00012, client $0.00036 (x3)",
      "search_reading claude claude-haiku-5-5: 1 actions, tokens in 900 out 40, photos 0, text chars 0; list $0.00011, client $0.00033 (x2-3)",
      "total: list $0.00023, client $0.00069",
      "account of all time: costs $0.00, paid $0.00, due $0.00",
    ]);
  });

  it("says when the period paid for nothing", () => {
    expect(reportLines({ fromDay: "2026-12-01", toDay: "2027-01-01", lines: [], listUsd: "0", clientUsd: "0", account: NOTHING })[1])
      .toBe("no paid actions");
  });

  it("ends with the account and the state of each month the period touches", () => {
    const account = settle([
      { month: "2026-09", cents: 100 }, { month: "2026-10", cents: 1761 }, { month: "2026-11", cents: 5312 },
      { month: "2026-12", cents: 2927 }, { month: "2027-01", cents: 50 },
    ], 2100);
    expect(reportLines({ fromDay: "2026-10-15", toDay: "2027-01-01", lines: [], listUsd: "0", clientUsd: "0", account }).slice(2))
      .toEqual([
        "account of all time: costs $101.50, paid $21.00, due $80.50",
        "2026-10: paid",
        "2026-11: partly paid, $50.73 left",
        "2026-12: not paid",
      ]);
  });
});

describe("accountLine", () => {
  it("says the overpayment instead of what is due", () => {
    expect(accountLine(settle([{ month: "2026-12", cents: 10_000 }], 12_000)))
      .toBe("account of all time: costs $100.00, paid $120.00, overpaid $20.00");
  });
});

describe("runCostsReport", () => {
  // Refused before any read
  const db = {} as PrismaClient;

  it.each([["--from", "2026-02-31"], ["--to", "2026-13-01"], ["--from", "1.12.2026"]])("refuses %s %s, which is no day", async (...args) => {
    await expect(runCostsReport(db, args, vi.fn())).rejects.toThrow(/must be a day as YYYY-MM-DD/);
  });

  it("says an unknown option in one line", async () => {
    await expect(runCostsReport(db, ["--month", "2026-12"], vi.fn())).rejects.toThrow(/the options: --from, --to/);
  });
});
