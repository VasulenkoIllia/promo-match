import { describe, expect, it } from "vitest";
import { onlineDiscountOf, onlineDiscountView, onlinePrice, onlineRun, withOnlinePrice } from "./online-discount.js";

describe("onlineDiscountOf", () => {
  it("takes the admin's percent, else the site's own, and none once it is turned off", () => {
    expect(onlineDiscountOf("competitor-b", null)).toBe(3);
    expect(onlineDiscountOf("competitor-c", 5)).toBe(5);
    expect(onlineDiscountOf("competitor-c", 0)).toBeNull();
  });

  it("gives none for a competitor without such a discount, or a supplier whatever its row holds", () => {
    expect(onlineDiscountOf("competitor-a", null)).toBeNull();
    expect(onlineDiscountOf("competitor-a", 3)).toBeNull();
    // Our own discount of a supplier, which its prices hold already
    expect(onlineDiscountOf("axpol", 25)).toBeNull();
  });
});

describe("onlinePrice", () => {
  it("rounds to a cent on the digits, half a cent up", () => {
    expect(onlinePrice("1.0100", 3)).toEqual({ percent: 3, amount: "0.98" });
    // 0.485: half a cent; 0.4753; a price of whole euros; one under a cent less
    expect(onlinePrice("0.5", 3).amount).toBe("0.49");
    expect(onlinePrice("0.49", 3).amount).toBe("0.48");
    expect(onlinePrice("100", 3).amount).toBe("97.00");
    expect(onlinePrice("0.01", 3).amount).toBe("0.01");
    // A float gives 1.0049999999999999 here, and a cent less
    expect(onlinePrice("2.01", 50).amount).toBe("1.01");
  });

  it("makes a run's sum from the sum, not from the rounded price per piece", () => {
    // 500 × 1.01; 500 × 0.98 would be 490.00
    expect(onlinePrice("505.00", 3).amount).toBe("489.85");
  });
});

describe("onlineRun", () => {
  it("makes the price per piece from the sum before it is rounded", () => {
    expect(onlineRun("505.00", 500, 3)).toEqual({ unitPrice: "0.98", total: "489.85" });
    // 104.50 for 100 is shown as 1.05 a piece, and 1.05 less 3% would be 1.02
    expect(onlineRun("104.50", 100, 3)).toEqual({ unitPrice: "1.01", total: "101.37" });
  });
});

describe("withOnlinePrice", () => {
  it("leaves a price without a discount as it was", () => {
    const price = { amount: "4.94", currency: "EUR", minQuantity: 25 };
    expect(withOnlinePrice(price, null)).toBe(price);
    expect(withOnlinePrice(price, 3)).toEqual({ ...price, online: { percent: 3, amount: "4.79" } });
  });
});

describe("onlineDiscountView", () => {
  it("shows the site's percent until one is saved, then who saved it", () => {
    expect(onlineDiscountView({ code: "competitor-c", name: "Shop C", settings: null }))
      .toEqual({ code: "competitor-c", name: "Shop C", percent: 3, defaultPercent: 3, updatedAt: null, updatedBy: null });
    expect(onlineDiscountView({
      code: "competitor-c", name: "Shop C", settings: { discountPercent: 0, updatedAt: new Date("2026-12-28T10:00:00Z"), updatedBy: { login: "boss" } },
    })).toMatchObject({ percent: 0, updatedAt: "2026-12-28T10:00:00.000Z", updatedBy: "boss" });
    expect(onlineDiscountView({ code: "competitor-a", name: "Shop A", settings: null })).toBeNull();
  });
});
