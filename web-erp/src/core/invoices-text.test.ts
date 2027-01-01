import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import type { InvoiceHead } from "./invoices-api";
import {
  deliveryDays, documentDay, invoiceBadge, invoiceErrorOf, invoiceNote, isDayWithin, paymentDayRange, paymentErrorOf, reminderErrorOf, reminderName, typedAmount, typedPaymentDays, typedPercent, validUntilDays,
} from "./invoices-text";
import { wordsIn } from "./words-fixture";

const words = await wordsIn("uk");
const failure = (status: number, detail: string | null) => new ApiError({ kind: "status", status, detail });

describe("typedPaymentDays", () => {
  it("takes whole days up to a year, nothing among the wrong ones", () => {
    expect(["0", " 14 ", "365"].map(typedPaymentDays)).toEqual([0, 14, 365]);
    expect(["", "366", "-1", "7,5", "тиждень"].map(typedPaymentDays)).toEqual([null, null, null, null, null]);
  });
});

describe("typedPercent", () => {
  it("takes a whole percent up to all of the sum, never none of it", () => {
    expect(["1", " 60 ", "100"].map(typedPercent)).toEqual([1, 60, 100]);
    expect(["", "0", "101", "33,3", "-5"].map(typedPercent)).toEqual([null, null, null, null, null]);
  });
});

describe("invoiceNote", () => {
  const head: InvoiceHead = {
    id: 1, kind: "delivery", number: "RE-1001", issuedOn: "2027-01-05", dueOn: "2027-01-19", confirmationNumber: "AB-1000", deliveryNoteNumber: "LI-1000", percent: null,
    prepaymentNumber: null, gross: "184.69", state: "unpaid", paid: "0.00", left: "184.69", overpaid: "0.00", payments: [],
    isOverdue: false, reminders: [], nextReminder: null,
  };
  it("says what each kind of invoice is of", () => {
    expect(invoiceNote(words, head)).toContain("за накладною LI-1000");
    const part = invoiceNote(words, { ...head, kind: "prepayment", deliveryNoteNumber: null, percent: 60 });
    for (const each of ["60 %", "за підтвердженням AB-1000", "сплатити до"]) expect(part).toContain(each);
    expect(invoiceNote(words, { ...head, kind: "final", prepaymentNumber: "RE-1000" })).toMatch(/підсумковий.*RE-1000 враховано, сплатити до/);
  });
  it("names no day to pay by where nothing is left to pay", () => {
    expect(invoiceNote(words, { ...head, kind: "final", prepaymentNumber: "RE-1000", gross: "0.00", state: "nothing", left: "0.00" })).not.toContain("сплатити до");
  });
});

describe("invoiceBadge", () => {
  it("says overdue before how much is paid", () => {
    expect(invoiceBadge(words, { state: "partly", isOverdue: true })).toMatchObject({ label: "Прострочено", tone: "destructive" });
    expect(invoiceBadge(words, { state: "partly", isOverdue: false })).toMatchObject({ label: "Оплачено частково", tone: "warning" });
  });
});

describe("reminderName", () => {
  it("names them as the documents do", () => {
    expect([1, 2, 3].map((level) => reminderName(words, level))).toEqual(["Zahlungserinnerung", "Mahnung 1", "Mahnung 2"]);
  });
});

describe("reminderErrorOf", () => {
  it("says why there is no reminder, and that someone was quicker", () => {
    expect(reminderErrorOf(failure(409, "not-overdue: no")).message(words)).toContain("нічого не прострочено");
    expect(reminderErrorOf(failure(409, "changed: read the invoice again")).message(words)).toContain("тим часом змінились");
    expect(reminderErrorOf(failure(409, "missing: no-manager")).message(words)).toContain("Моєму акаунті");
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

  it("takes an offer's last day from its own day to a year ahead", () => {
    const range = validUntilDays("2027-01-05");
    expect(["2027-01-04", "2027-01-05", "2028-01-05", "2028-01-06", ""].map((day) => isDayWithin(day, range))).toEqual([false, true, true, false, false]);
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
    for (const reason of [
      "not-approved: x", "not-confirmed: x", "not-delivered: x", "invoiced: RE-1", "prepaid: RE-1", "prepayment-differs: x", "prepayment-exceeds: x", "missing: no-iban",
      "changed: read again",
    ]) {
      expect(invoiceErrorOf(failure(409, reason)).detail).toBeNull();
    }
    expect(invoiceErrorOf(failure(409, "invoiced: RE-1")).message(words)).toContain("вже видано");
    expect(invoiceErrorOf(failure(400, "paymentDays: 0 to 365")).message(words)).toContain("365");
    expect(invoiceErrorOf(failure(400, "percent: it comes to nothing")).message(words)).toContain("від 1 до 100");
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
