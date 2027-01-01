import { describe, expect, it } from "vitest";
import { ApiError } from "./api";
import type { OfferChoices } from "./confirmations-api";
import { confirmationErrorOf, isAddressTooLong, startingQuantities } from "./confirmations-text";
import { wordsIn } from "./words-fixture";

const offered = (...quantities: number[]): OfferChoices["products"][number] => ({
  title: "Tasse", features: null, printNote: null, discountPercent: "0.00", prices: quantities.map((quantity) => ({ quantity, unitPrice: "1.00", total: "1.00" })),
});

describe("startingQuantities", () => {
  const products = [offered(100), offered(100, 250, 500)];
  it("leaves to the person only a product offered for several quantities", () => {
    expect(startingQuantities(products, null)).toEqual([100, null]);
  });
  it("starts from those approved before, where they are still offered", () => {
    expect(startingQuantities(products, [100, 250])).toEqual([100, 250]);
    expect(startingQuantities(products, [100, 300])).toEqual([100, null]);
  });
});

describe("isAddressTooLong", () => {
  it("counts the lines as the server does, without the empty ones at the ends or in a row", () => {
    const lines = (count: number) => Array.from({ length: count }, (_, index) => `Teil ${index}`).join("\n");
    expect([isAddressTooLong(""), isAddressTooLong(lines(8)), isAddressTooLong(lines(9))]).toEqual([false, false, true]);
    expect(isAddressTooLong(`\n \n${lines(4)}\n\n \n\n${lines(3)}\n\n`)).toBe(false);
  });
});

const words = await wordsIn("uk");

describe("confirmationErrorOf", () => {
  const failed = (status: number, detail: string | null) => confirmationErrorOf(new ApiError({ kind: "status", status, detail }));
  it("has words for each reason, without the server's own line", () => {
    for (const reason of ["not-approved: approve an offer first", "confirmed: approve another", "missing: no-seller", "changed: read again"]) {
      expect(failed(409, reason).detail).toBeNull();
    }
    expect(failed(409, "confirmed: approve another").message(words)).toContain("зняти затвердження не можна");
    expect(failed(400, "deliveryAddress: at most 8 lines").detail).toBeNull();
    expect(failed(400, "body must be object").detail).toBe("body must be object");
  });
});
