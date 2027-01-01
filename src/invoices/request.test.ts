import { describe, expect, it } from "vitest";
import { parseInvoice, parsePayment, parsePrepayment } from "./request.js";

const TODAY = "2027-01-02";
const VERSION = "2027-01-02T10:00:00.000Z";

describe("parseInvoice", () => {
  const terms = (deliveredOn: string, paymentDays: number | null = 14) => parseInvoice({ deliveredOn, paymentDays, version: VERSION }, TODAY);
  it("takes a delivery of any day within a year and a payment at once", () => {
    expect(terms("2026-12-30")).toEqual({ deliveredOn: "2026-12-30", paymentDays: 14 });
    expect(terms("2027-01-05", 0)).toEqual({ deliveredOn: "2027-01-05", paymentDays: 0 });
  });
  it("refuses a day that is none or a year mistyped, and no number of days", () => {
    for (const day of ["2027-02-30", "0207-01-02", "2206-01-02", "2025-12-30"]) expect(() => terms(day)).toThrow("deliveredOn: ");
    expect(() => terms(TODAY, null)).toThrow("paymentDays: give a number");
  });
});

describe("parsePrepayment", () => {
  const terms = (change: object) => parsePrepayment({ percent: 60, deliveredOn: "2027-01-20", paymentDays: 14, version: VERSION, ...change }, TODAY);
  it("takes a part with no day of the delivery, or with one", () => {
    expect(terms({})).toEqual({ percent: 60, deliveredOn: "2027-01-20", paymentDays: 14 });
    expect(terms({ percent: 100, deliveredOn: "2027-01-21", paymentDays: 0 })).toEqual({ percent: 100, deliveredOn: "2027-01-21", paymentDays: 0 });
  });
  it("refuses no percent, no number of days and a day that is none", () => {
    expect(() => terms({ percent: null })).toThrow("percent: give a number");
    expect(() => terms({ paymentDays: null })).toThrow("paymentDays: give a number");
    expect(() => terms({ deliveredOn: "2027-02-30" })).toThrow("deliveredOn: ");
  });
});

describe("parsePayment", () => {
  const payment = (change: object) => parsePayment({ amount: "100.00", paidOn: TODAY, note: null, ...change }, TODAY);
  it("tidies the note and takes an empty one for none", () => {
    expect(payment({ note: " Überweisung \n Sparkasse " })).toEqual({ amount: "100.00", paidOn: TODAY, note: "Überweisung Sparkasse" });
    expect(payment({ note: "  ", amount: "0.01" })).toEqual({ amount: "0.01", paidOn: TODAY, note: null });
  });
  it("refuses a payment of nothing, and a day to come or that is none", () => {
    for (const amount of ["0", "0.00", "000.0"]) expect(() => payment({ amount })).toThrow("amount: ");
    for (const paidOn of ["2027-01-03", "2026-02-30", "0207-01-02"]) expect(() => payment({ paidOn })).toThrow("paidOn: ");
  });
});
