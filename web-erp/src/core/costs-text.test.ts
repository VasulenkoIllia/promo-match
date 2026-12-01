import { describe, expect, it } from "vitest";
import { actionName, costMonths, providerName } from "./costs-text";

describe("costMonths", () => {
  it("gives this month first and the ones before it, each by its middle", () => {
    const [december, november, ...rest] = costMonths(new Date(Date.UTC(2026, 11, 15, 12)), 12);
    expect(december).toEqual({ value: "2026-12", middle: new Date(Date.UTC(2026, 11, 15, 12)) });
    expect(november?.value).toBe("2026-11");
    expect(rest.at(-1)?.value).toBe("2026-01");
  });

  it("starts at the month of Kyiv, as the server counts", () => {
    // 2026-11-30 23:30 in London is already December 1 in Kyiv
    expect(costMonths(new Date(Date.UTC(2026, 10, 30, 23, 30)), 1).map((month) => month.value)).toEqual(["2026-12"]);
    expect(costMonths(new Date(Date.UTC(2026, 10, 30, 21, 30)), 1).map((month) => month.value)).toEqual(["2026-11"]);
  });
});

describe("the names of the page", () => {
  it("names the actions and where the call went, never with a model or a price", () => {
    expect(actionName("search_vectors")).toBe("Пошук: вектори фото й тексту");
    expect(actionName("competitor_translation")).toBe("Переклад текстів конкурентів");
    expect([providerName("claude"), providerName("gemini")]).toEqual(["Claude", "Gemini"]);
  });
});
