import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import { deliveryDays, documentDay, invoiceErrorOf, isDayWithin, paymentDayRange, paymentErrorOf, typedAmount, typedPaymentDays } from "./invoices-text";
import { wordsIn } from "./words-fixture";

const words = await wordsIn("uk");
const failure = (status: number, detail: string | null) => new ApiError({ kind: "status", status, detail });

describe("typedPaymentDays", () => {
  it("takes whole days up to a year, nothing among the wrong ones", () => {
    expect(["0", " 14 ", "365"].map(typedPaymentDays)).toEqual([0, 14, 365]);
    expect(["", "366", "-1", "7,5", "тиждень"].map(typedPaymentDays)).toEqual([null, null, null, null, null]);
  });
});

describe("typedAmount", () => {
  it("takes a sum with a comma or a point, never nothing or parts of a cent", () => {
    expect(["100", "1190,50", "0.01"].map(typedAmount)).toEqual(["100", "1190.50", "0.01"]);
    expect(["", "0", "0,00", "-5", "1,005", "сто"].map(typedAmount)).toEqual([null, null, null, null, null, null]);
  });
});

describe("isDayWithin", () => {
  it("takes a delivery within a year and a payment until today, never a year mistyped or no day", () => {
    const delivery = deliveryDays("2027-01-05");
    expect(delivery).toEqual({ min: "2026-01-05", max: "2028-01-05" });
    expect(["2026-01-05", "2027-02-01", "2028-01-06", "0027-01-05", ""].map((day) => isDayWithin(day, delivery))).toEqual([true, true, false, false, false]);
    expect(["2027-01-05", "2027-01-06", "0027-01-05", ""].map((day) => isDayWithin(day, paymentDayRange("2027-01-05")))).toEqual([true, false, false, false]);
  });
});

describe("documentDay", () => {
  it("turns with the midnight of Berlin, in winter and in summer", () => {
    expect(["2026-12-31T22:59:00Z", "2026-12-31T23:00:00Z", "2027-07-01T22:00:00Z"].map((now) => documentDay(new Date(now))))
      .toEqual(["2026-12-31", "2027-01-01", "2027-07-02"]);
  });
});

describe("invoiceErrorOf", () => {
  it("has words for each reason, without the server's own line", () => {
    for (const reason of ["not-approved: x", "not-delivered: x", "invoiced: RE-1", "missing: no-iban", "changed: read again"]) {
      expect(invoiceErrorOf(failure(409, reason)).detail).toBeNull();
    }
    expect(invoiceErrorOf(failure(409, "invoiced: RE-1")).message(words)).toContain("вже видано");
    expect(invoiceErrorOf(failure(400, "paymentDays: 0 to 365")).message(words)).toContain("365");
    expect(invoiceErrorOf(failure(400, "body must be object")).detail).toBe("body must be object");
  });
});

describe("paymentErrorOf", () => {
  it("says that the payment may be written already, where the payments have changed", () => {
    expect(paymentErrorOf(failure(409, "changed: read again")).message(words)).toContain("вже пройшла");
    expect(paymentErrorOf(failure(400, "paidOn: not in the future")).message(words)).toContain("не пізнішу за сьогодні");
  });
  it("says what is the matter with a payment that is gone, and with one too many", () => {
    expect(paymentErrorOf(failure(404, "no such payment of the invoice")).message(words)).toContain("вже немає");
    expect(paymentErrorOf(failure(409, "full: at most 100 payments"))).toMatchObject({ detail: null });
  });
});
