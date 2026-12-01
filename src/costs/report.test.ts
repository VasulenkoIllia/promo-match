import { describe, expect, it, vi } from "vitest";
import type { PrismaClient } from "../generated/prisma/client.js";
import { reportLines, runCostsReport } from "./report.js";

// config.ts reads DATABASE_URL on import; nothing here needs it
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

describe("reportLines", () => {
  it("gives each action's units, its list price and what the client sees, with the markup", () => {
    expect(reportLines({
      fromDay: "2026-12-01", toDay: "2027-01-01", listUsd: "0.00023", clientUsd: "0.00069",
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
    ]);
  });

  it("says when the period paid for nothing", () => {
    expect(reportLines({ fromDay: "2026-12-01", toDay: "2027-01-01", lines: [], listUsd: "0", clientUsd: "0" })[1]).toBe("no paid actions");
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
