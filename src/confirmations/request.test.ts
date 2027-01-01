import { describe, expect, it } from "vitest";
import { parseDelivery } from "./request.js";

describe("parseDelivery", () => {
  it("tidies each text, keeps the lines of an address and a comment, and takes an empty one for none", () => {
    expect(parseDelivery({ deliveryTime: " 10 \n Arbeitstage ", deliveryAddress: " Lager 5 \r\n 54321 Hafen ", comment: " Eins\n\n\n\nZwei " })).toEqual({
      deliveryTime: "10 Arbeitstage", deliveryAddress: "Lager 5\n54321 Hafen", comment: "Eins\n\nZwei",
    });
    expect(parseDelivery({ deliveryTime: " ", deliveryAddress: "\n", comment: null })).toEqual({ deliveryTime: null, deliveryAddress: null, comment: null });
  });
  it("refuses an address longer than one can be", () => {
    expect(() => parseDelivery({ deliveryTime: null, deliveryAddress: "a\n".repeat(9), comment: null })).toThrow("deliveryAddress: at most 8 lines");
  });
});
