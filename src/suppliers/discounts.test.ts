import { describe, expect, it } from "vitest";
import { AXPOL_DISCOUNT_PERCENT, lessPercent } from "./discounts.js";

describe("lessPercent", () => {
  it("takes the percent off on the digits", () => {
    expect(lessPercent("3.40", AXPOL_DISCOUNT_PERCENT)).toBe("2.55");
    expect(lessPercent("0.03", AXPOL_DISCOUNT_PERCENT)).toBe("0.0225");
    expect(lessPercent("162", AXPOL_DISCOUNT_PERCENT)).toBe("121.5");
    expect(lessPercent("4", AXPOL_DISCOUNT_PERCENT)).toBe("3");
    expect(lessPercent("0.1", 30)).toBe("0.07");
  });
});
