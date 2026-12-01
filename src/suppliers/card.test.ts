import { describe, expect, it } from "vitest";
import { type CardRunRow, ERROR_CHARS, errorStart, runView } from "./card.js";

const STARTED = new Date("2026-11-29T00:17:00Z");
const FINISHED = new Date("2026-11-29T00:31:00Z");

function row(patch: Partial<CardRunRow> = {}): CardRunRow {
  return {
    id: 7, kind: "catalog", status: "succeeded", startedAt: STARTED, finishedAt: FINISHED, planModels: null, deactivated: null,
    discountPercent: null, provider: null, photosEmbedded: null, textsEmbedded: null, error: null, ...patch,
  };
}

describe("runView", () => {
  it("shows what a succeeded import did and the discount it priced with", () => {
    const view = runView(row({ planModels: { created: 2, changed: 5, reactivated: 1 }, deactivated: { models: 4 }, discountPercent: 25 }));
    expect(view).toEqual({
      id: 7, kind: "catalog", status: "succeeded", startedAt: STARTED.toISOString(), finishedAt: FINISHED.toISOString(),
      models: { created: 2, changed: 5, missing: 4, reactivated: 1 }, discountPercent: 25, embedded: null, error: null,
    });
  });

  it("shows no model changes of a failed import, whose plan may be written in part", () => {
    expect(runView(row({ status: "failed", planModels: { created: 2 }, deactivated: { models: 0 } })).models).toBeNull();
  });

  it("shows what an embeddings run embedded, never what it cost at list prices", () => {
    const view = runView(row({ kind: "embed", provider: "gemini", photosEmbedded: 120, textsEmbedded: 4 }));
    expect(view).toMatchObject({ kind: "embed", models: null, discountPercent: null,
      embedded: { provider: "gemini", photos: 120, texts: 4 } });
    expect(view.embedded).not.toHaveProperty("spentUsd");
  });
});

describe("errorStart", () => {
  it("puts a driver's message on one line and cuts a long one", () => {
    expect(errorStart("\nInvalid `prisma.$executeRaw()` invocation:\n\n\nRaw query failed.")).toBe(
      "Invalid `prisma.$executeRaw()` invocation: Raw query failed.");
    const cut = errorStart("x".repeat(ERROR_CHARS + 50));
    expect(cut).toHaveLength(ERROR_CHARS);
    expect(cut?.endsWith("…")).toBe(true);
    expect(errorStart("  ")).toBeNull();
    expect(errorStart(null)).toBeNull();
  });

  it("shows no amount at list prices", () => {
    expect(errorStart("budget reached: spent $4.9985 of $5, the next call costs $0.0012 (EMBED_BUDGET_USD)")).toBe(
      "budget reached: spent $… of $…, the next call costs $… (EMBED_BUDGET_USD)");
  });
});
