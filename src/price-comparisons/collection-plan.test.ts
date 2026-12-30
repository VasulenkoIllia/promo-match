import { describe, expect, it, vi } from "vitest";
import { isToCollect, pagesToCollect, sitesToCollect } from "./collection-plan.js";
import type { CollectedPrice, NearPrices } from "./print-price.js";
import type { ComparisonOffer, ComparisonRow, OfferPrice } from "./table.js";

vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const NOW = Date.parse("2026-12-30T12:00:00Z");
const DAILY: OfferPrice = { kind: "price", amount: "1.00", currency: "EUR", isLowest: false };
const collected = (collectedAt: string): CollectedPrice => ({
  kind: "collected", amount: "1.90", currency: "EUR", isLowest: false, total: "475.00", parts: [], prints: [], isDeliveryIncluded: false,
  isVatIncluded: false, isComplete: true, isNarrow: false, collectedAt,
});
const near = (collectedAt: string): NearPrices => ({ currency: "EUR", isVatIncluded: false, isComplete: true, isNarrow: false, collectedAt, places: [] });
const offer = (modelId: number, code: string, ...prices: OfferPrice[]) => ({ modelId, source: { code, name: code }, prices }) as ComparisonOffer;
const row = (modelId: number, offers: ComparisonOffer[], isActive = true) => ({ modelId, item: { modelId, isActive }, offers }) as ComparisonRow;

describe("isToCollect", () => {
  it.each<[string, OfferPrice, boolean]>([
    ["a price never collected", { kind: "not-collected" }, true],
    ["a printing left out of the collection", { kind: "print-not-collected" }, true],
    ["a printing no collection has room for", { kind: "print-not-collected", isLeftOut: true }, false],
    ["a quantity not asked for", { kind: "quantity-not-collected", quantities: [100], isAll: true }, true],
    ["a price the service could not read", { kind: "site-reason", reason: "failed" }, true],
    ["a word of the site's own", { kind: "site-reason", reason: "below_minimum" }, false],
    ["a printing the site does not have", { kind: "print-absent" }, false],
    ["a printing the site does not name", { kind: "print-unnamed", prints: ["Transfer"] }, false],
    ["prices of a printing the site does not name", { kind: "print-unnamed", prints: ["Transfer"], near: near("2026-12-23T12:00:00Z") }, false],
    ["those over 7 days old", { kind: "print-unnamed", prints: ["Transfer"], near: near("2026-12-23T11:59:59Z") }, true],
    ["prices of another printing over 7 days old", { kind: "print-absent", near: near("2026-12-01T12:00:00Z") }, true],
    ["the daily price of the goods", DAILY, false],
    ["a daily price that is missing", { kind: "no-price" }, false],
    ["a price of 7 days", collected("2026-12-23T12:00:00Z"), false],
    ["a price over 7 days old", collected("2026-12-23T11:59:59Z"), true],
  ])("%s: %#", (_name, price, expected) => {
    expect(isToCollect(price, NOW)).toBe(expected);
  });
});

describe("pagesToCollect", () => {
  it("takes a page for any of its quantities, once, in the order of the rows", () => {
    const missing: OfferPrice = { kind: "not-collected" };
    expect(pagesToCollect([
      row(1, [offer(21, "competitor-c", collected("2026-12-30T10:00:00Z"), missing), offer(22, "competitor-a", DAILY)]),
      row(2, [offer(23, "competitor-a", missing), offer(21, "competitor-c", missing)]),
    ], NOW)).toEqual([{ modelId: 21, code: "competitor-c" }, { modelId: 23, code: "competitor-a" }]);
  });

  it("leaves out a competitor's product that is off its site", () => {
    const own = [offer(21, "competitor-c", { kind: "not-collected" })];
    expect(pagesToCollect([row(21, own, false)], NOW)).toEqual([]);
    expect(pagesToCollect([row(21, own)], NOW)).toHaveLength(1);
  });
});

describe("sitesToCollect", () => {
  it("counts the pages by site and says which site cannot be collected now", async () => {
    const pages = [21, 22].map((modelId) => ({ modelId, code: "competitor-f" as const }));
    await expect(sitesToCollect([...pages, { modelId: 23, code: "competitor-a" }], (code) => Promise.resolve(code !== "competitor-a"))).resolves.toEqual([
      { code: "competitor-a", pages: 1, pace: "minutes", canCollect: false }, { code: "competitor-f", pages: 2, pace: "long", canCollect: true },
    ]);
  });
});
