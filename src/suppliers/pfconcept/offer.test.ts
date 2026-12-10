import { describe, expect, it } from "vitest";
import { Checks } from "../checks.js";
import { pfconceptPrices, pfconceptStock } from "./offer.js";
import type { PriceItem, StockItem } from "./records.js";

const TODAY = "2026-12-10";

function item(overrides: Partial<PriceItem> = {}): PriceItem {
  return {
    code: "10029601", currency: "eur", clearance: "", decoCharge: "PAD04", minDecoQty: "50",
    scales: [
      { quantity: "100", net: "1.30", catalog: "5.72", type: "N" },
      { quantity: "1", net: "1.39", catalog: "5.94", type: "N" },
    ],
    promotion: null, raw: {}, ...overrides,
  };
}

const promotion = (startDate: string, endDate: string) => ({
  startDate, endDate, scales: [{ quantity: "1", regular: "3.24" }, { quantity: "100", regular: "3.12" }],
});

describe("pfconceptPrices", () => {
  it("takes nettPrice of each scale as the net price, the smallest primary, industryCol beside as the catalogue price", () => {
    const checks = new Checks();
    const { prices, offer } = pfconceptPrices(item(), TODAY, checks);
    expect(prices).toEqual([
      { kind: "net", currency: "EUR", minQuantity: 1, amount: "1.39", isPrimary: true, validUntil: null },
      { kind: "net", currency: "EUR", minQuantity: 100, amount: "1.30", isPrimary: false, validUntil: null },
      { kind: "catalog", currency: "EUR", minQuantity: 1, amount: "5.94", isPrimary: false, validUntil: null },
      { kind: "catalog", currency: "EUR", minQuantity: 100, amount: "5.72", isPrimary: false, validUntil: null },
    ]);
    expect(offer).toBeNull();
    expect(checks.counts).toEqual({});
  });

  // industryCol is 0 or blank for 3862 variants (2026-12-10): no catalogue price, the net one stands
  it("leaves out a catalogue price of 0 and a scale of an unknown type, counting the type", () => {
    const checks = new Checks();
    const { prices } = pfconceptPrices(item({ scales: [
      { quantity: "1", net: "1.39", catalog: "0", type: "N" },
      { quantity: "50", net: "1.10", catalog: "", type: "S" },
    ] }), TODAY, checks);
    expect(prices.map((price) => `${price.kind} ${price.minQuantity} ${price.amount}`)).toEqual(["net 1 1.39"]);
    expect(checks.counts).toEqual({ "price scales of a type other than N": 1 });
  });

  it("marks clearance as a sale with the regular price of each scale, though a promotion runs too", () => {
    const { prices, offer, promotion: dates } = pfconceptPrices(item({ clearance: "C", promotion: promotion("2026-10-16", "2049-12-31") }),
      TODAY, new Checks());
    expect(offer).toBe("sale");
    expect(dates).toEqual({ startDate: "2026-10-16", endDate: "2049-12-31" });
    expect(prices.filter((price) => price.kind === "regular").map((price) => [price.minQuantity, price.amount]))
      .toEqual([[1, "3.24"], [100, "3.12"]]);
  });

  it("marks a current promotion, and reads none outside its dates", () => {
    expect(pfconceptPrices(item({ promotion: promotion("2026-12-01", "2026-12-31") }), TODAY, new Checks()).offer).toBe("promotion");
    const checks = new Checks();
    const ended = pfconceptPrices(item({ promotion: promotion("2026-11-01", "2026-12-09") }), TODAY, checks);
    expect(ended.offer).toBeNull();
    expect(ended.prices.some((price) => price.kind === "regular")).toBe(false);
    expect(checks.counts).toEqual({ "promotions outside their dates, not read": 1 });
  });

  it("counts a regular price that is not above the net one: the screen then shows none", () => {
    const checks = new Checks();
    pfconceptPrices(item({ promotion: { startDate: "", endDate: "", scales: [{ quantity: "1", regular: "1.20" }] } }), TODAY, checks);
    expect(checks.counts).toEqual({ "regular prices not above the net price": 1 });
  });

  it("counts what it leaves out or reads in doubt: an empty promotion, another currency, a scale without a quantity", () => {
    const checks = new Checks();
    const empty = pfconceptPrices(item({ promotion: { startDate: "", endDate: "", scales: [] } }), TODAY, checks);
    expect(empty.offer).toBeNull();
    const pln = pfconceptPrices(item({ currency: "pln", scales: [
      { quantity: "", net: "1.50", catalog: "", type: "N" },
      { quantity: "50", net: "1.20", catalog: "", type: "N" },
    ] }), TODAY, checks);
    expect(pln.prices).toEqual([{ kind: "net", currency: "PLN", minQuantity: 50, amount: "1.20", isPrimary: true, validUntil: null }]);
    pfconceptPrices(item({ scales: [
      { quantity: "1", net: "0", catalog: "5.94", type: "N" }, { quantity: "100", net: "1.30", catalog: "", type: "N" },
    ] }), TODAY, checks);
    expect(checks.counts).toEqual({
      "empty promotions, not read": 1, "prices in a currency other than EUR": 1, "price scales without a quantity": 1,
      "variants whose smallest scale has no net price": 1,
    });
  });

  it("gives no price without an ISO currency", () => {
    const checks = new Checks();
    expect(pfconceptPrices(item({ currency: "euro" }), TODAY, checks).prices).toEqual([]);
    expect(checks.counts).toEqual({ "prices without an ISO currency": 1 });
    expect(pfconceptPrices(undefined, TODAY, checks).prices).toEqual([]);
  });
});

function stock(overrides: Partial<StockItem> = {}): StockItem {
  return { code: "10016503", direct: "2810", nextPo: "4005", nextPoDate: "2027-01-27", future: "0", location: "PL", raw: {}, ...overrides };
}

describe("pfconceptStock", () => {
  it("takes stockDirect as in stock, the next purchase order as the arrival and the warehouse as an attribute", () => {
    const { stock: result, attributes } = pfconceptStock(stock(), "2026-12-10T11:49:52.000Z", new Checks());
    expect(result).toEqual({
      inStock: 2810, reserved: null, onOrder: null, nextArrivalQuantity: 4005, nextArrivalDate: "2027-01-27", leadTime: null,
      arrivals: [{ date: "2027-01-27", quantity: 4005 }], sourceUpdatedAt: "2026-12-10T11:49:52.000Z",
    });
    expect(attributes).toEqual({ stockLocation: "PL" });
  });

  it("reads no arrival from an empty order with a nil date", () => {
    const { stock: result, attributes } = pfconceptStock(stock({ nextPo: "0", nextPoDate: "", future: "120", location: "" }), null, new Checks());
    expect(result?.arrivals).toEqual([]);
    expect(result?.nextArrivalDate).toBeNull();
    expect(attributes).toEqual({ stockFuture: 120 });
  });

  it("keeps the date of an arrival whose quantity is negative, and counts the quantity", () => {
    const checks = new Checks();
    expect(pfconceptStock(stock({ nextPo: "-5" }), null, checks).stock?.arrivals).toEqual([{ date: "2027-01-27", quantity: null }]);
    expect(checks.counts).toEqual({ "negative arrival quantities": 1, "arrivals without a date or quantity": 1 });
  });

  it("leaves a variant without stock when the quantity does not read or is negative, and counts it", () => {
    const checks = new Checks();
    expect(pfconceptStock(stock({ direct: "n/a" }), null, checks).stock).toBeNull();
    expect(pfconceptStock(stock({ direct: "-3" }), null, checks).stock).toBeNull();
    expect(checks.counts).toEqual({
      "unreadable stock quantities": 1, "variants left without stock: the quantity does not read": 1, "negative stock quantities": 1,
    });
  });
});
