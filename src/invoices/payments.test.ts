import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client.js";
import { balanceOf, isOverdue } from "./payments.js";

const balance = (gross: string, ...payments: string[]) => balanceOf(new Prisma.Decimal(gross), payments.map((amount) => new Prisma.Decimal(amount)));

describe("balanceOf", () => {
  it("leaves all of an invoice nobody has paid", () => {
    expect(balance("461.72")).toEqual({ state: "unpaid", paid: "0.00", left: "461.72", overpaid: "0.00" });
  });
  it("counts the parts paid, down to the last cent", () => {
    expect(balance("461.72", "277.03")).toEqual({ state: "partly", paid: "277.03", left: "184.69", overpaid: "0.00" });
    expect(balance("461.72", "277.03", "184.68")).toMatchObject({ state: "partly", left: "0.01" });
    expect(balance("461.72", "277.03", "184.69")).toEqual({ state: "paid", paid: "461.72", left: "0.00", overpaid: "0.00" });
  });
  it("tells what is paid in excess from what is left", () => {
    expect(balance("461.72", "461.72", "461.72")).toEqual({ state: "overpaid", paid: "923.44", left: "0.00", overpaid: "461.72" });
    expect(balance("461.72", "461.73")).toMatchObject({ state: "overpaid", left: "0.00", overpaid: "0.01" });
  });
  it("adds cents a float would lose", () => {
    expect(balance("0.30", "0.10", "0.20")).toMatchObject({ state: "paid", paid: "0.30" });
    expect(balance("999999999999.99", ...Array.from({ length: 3 }, () => "333333333333.33"))).toMatchObject({ state: "paid" });
  });
  it("has nothing left to pay of an invoice for nothing", () => {
    expect(balance("0.00")).toEqual({ state: "nothing", paid: "0.00", left: "0.00", overpaid: "0.00" });
    expect(balance("0.00", "5").state).toBe("overpaid");
  });
});

describe("isOverdue", () => {
  const dueOn = new Date("2027-01-15");
  it("is so from the day after the last one to pay, while something is left", () => {
    expect([isOverdue({ state: "unpaid" }, dueOn, "2027-01-15"), isOverdue({ state: "unpaid" }, dueOn, "2027-01-16"), isOverdue({ state: "partly" }, dueOn, "2027-02-01")]).toEqual([false, true, true]);
    for (const state of ["nothing", "paid", "overpaid"] as const) expect(isOverdue({ state }, dueOn, "2027-02-01")).toBe(false);
  });
});
