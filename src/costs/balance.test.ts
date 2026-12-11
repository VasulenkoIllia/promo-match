import { describe, expect, it } from "vitest";
import { centsToUsd, clientAccount, clientMonthStatus, settle } from "./balance.js";

const MONTHS = [{ month: "2026-10", cents: 1761 }, { month: "2026-11", cents: 5312 }, { month: "2026-12", cents: 2927 }];

describe("settle", () => {
  it("pays the oldest months first and leaves the rest due", () => {
    const account = settle(MONTHS, 2000);
    expect(account).toMatchObject({ totalCents: 10_000, paidCents: 2000, dueCents: 8000, overpaidCents: 0 });
    expect(Object.fromEntries(account.months)).toEqual({
      "2026-10": { kind: "paid" }, "2026-11": { kind: "partial", leftCents: 5073 }, "2026-12": { kind: "unpaid" },
    });
  });

  it("takes the months in their order, whatever order they come in", () => {
    expect(settle([...MONTHS].reverse(), 2000).months.get("2026-10")).toEqual({ kind: "paid" });
  });

  it("pays every month with what is paid exactly, nothing due and nothing over", () => {
    const account = settle(MONTHS, 10_000);
    expect(account).toMatchObject({ dueCents: 0, overpaidCents: 0 });
    expect([...account.months.values()].every((status) => status.kind === "paid")).toBe(true);
  });

  it("keeps what is paid over all the months as the overpayment", () => {
    const account = settle(MONTHS, 12_000);
    expect(account).toMatchObject({ totalCents: 10_000, dueCents: 0, overpaidCents: 2000 });
    expect(account.months.get("2026-12")).toEqual({ kind: "paid" });
  });

  it("gives a month of nothing to pay no state, and pays the next one", () => {
    const account = settle([{ month: "2026-10", cents: 0 }, { month: "2026-11", cents: 500 }], 500);
    expect(account.months.has("2026-10")).toBe(false);
    expect(account.months.get("2026-11")).toEqual({ kind: "paid" });
  });

  it("is all overpayment with no costs, and all due with no payments", () => {
    expect(settle([], 2000)).toMatchObject({ totalCents: 0, dueCents: 0, overpaidCents: 2000 });
    expect(settle(MONTHS, 0)).toMatchObject({ dueCents: 10_000, overpaidCents: 0 });
    expect(settle(MONTHS, 0).months.get("2026-10")).toEqual({ kind: "unpaid" });
  });
});

describe("centsToUsd", () => {
  it.each([[0, "0.00"], [5, "0.05"], [2050, "20.50"], [123_456_789, "1234567.89"]])("%d cents are %s", (cents, usd) => {
    expect(centsToUsd(cents)).toBe(usd);
  });

  it.each([-50, 0.5, Number.NaN])("refuses %d cents rather than print a broken amount", (cents) => {
    expect(() => centsToUsd(cents)).toThrow(/whole amount not below 0/);
  });
});

describe("the client's view", () => {
  it("names what is due and what is over in USD with cents", () => {
    expect(clientAccount(settle(MONTHS, 2000)))
      .toEqual({ totalUsd: "100.00", paidUsd: "20.00", dueUsd: "80.00", overpaidUsd: "0.00" });
    expect(clientAccount(settle(MONTHS, 12_000)))
      .toEqual({ totalUsd: "100.00", paidUsd: "120.00", dueUsd: "0.00", overpaidUsd: "20.00" });
  });

  it("gives each month's state with what is left in USD, and nothing for a month with nothing to pay", () => {
    const { months } = settle(MONTHS, 2000);
    expect(clientMonthStatus(months.get("2026-10"))).toEqual({ kind: "paid" });
    expect(clientMonthStatus(months.get("2026-11"))).toEqual({ kind: "partial", leftUsd: "50.73" });
    expect(clientMonthStatus(months.get("2026-12"))).toEqual({ kind: "unpaid" });
    expect(clientMonthStatus(months.get("2027-01"))).toBeNull();
  });
});
