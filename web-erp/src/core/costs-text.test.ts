import { beforeAll, describe, expect, it } from "vitest";
import type { ApiFailure } from "./api";
import type { AiAction } from "./costs-api";
import { actionName, costMonths, costsErrorText, providerName } from "./costs-text";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

let uk: Words;
let en: Words;
beforeAll(async () => {
  [uk, en] = await Promise.all([wordsIn("uk"), wordsIn("en")]);
});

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
    expect(actionName(uk, "search_vectors")).toBe("Пошук: вектори фото й тексту");
    expect(actionName(uk, "competitor_translation")).toBe("Переклад текстів конкурентів");
    expect(actionName(en, "search_vectors")).toBe("Search: photo and text vectors");
    expect([providerName("claude"), providerName("gemini")]).toEqual(["Claude", "Gemini"]);
  });

  it("shows an action a newer server adds as it is", () => {
    expect(actionName(en, "image_tags" as AiAction)).toBe("image_tags");
  });

  it("names a refusal in the page's words", () => {
    const forbidden: ApiFailure = { kind: "status", status: 403, detail: "admin only" };
    expect(costsErrorText(forbidden).message(uk)).toBe("Цей розділ лише для адміністратора. Оновіть сторінку.");
    expect(costsErrorText(forbidden).message(en)).toBe("This section is for the administrator only. Reload the page.");
  });
});

// The admin's pages count rows with the kit's own number (DataTable countLabel), in the plural forms of each language
describe("the counts of the admin's pages", () => {
  const COUNTS = [1, 2, 5, 11, 21, 22, 25, 101];
  const countText = (words: Words, key: "users.count" | "costs.actionsCount" | "costs.entriesCount", count: number) =>
    words.t(key, { count, formatted: words.format.number(count) });

  it("says users, kinds of action and actions in Ukrainian", () => {
    expect(COUNTS.map((count) => countText(uk, "users.count", count))).toEqual([
      "1 користувач", "2 користувачі", "5 користувачів", "11 користувачів", "21 користувач", "22 користувачі",
      "25 користувачів", "101 користувач",
    ]);
    expect(COUNTS.map((count) => countText(uk, "costs.actionsCount", count))).toEqual([
      "1 вид дії", "2 види дій", "5 видів дій", "11 видів дій", "21 вид дії", "22 види дій", "25 видів дій", "101 вид дії",
    ]);
    expect(COUNTS.map((count) => countText(uk, "costs.entriesCount", count))).toEqual([
      "1 дія", "2 дії", "5 дій", "11 дій", "21 дія", "22 дії", "25 дій", "101 дія",
    ]);
  });

  it("says them in English", () => {
    expect(COUNTS.map((count) => countText(en, "users.count", count))).toEqual([
      "1 user", "2 users", "5 users", "11 users", "21 users", "22 users", "25 users", "101 users",
    ]);
    expect(COUNTS.map((count) => countText(en, "costs.actionsCount", count))).toEqual([
      "1 kind of action", "2 kinds of action", "5 kinds of action", "11 kinds of action", "21 kinds of action",
      "22 kinds of action", "25 kinds of action", "101 kinds of action",
    ]);
    expect(COUNTS.map((count) => countText(en, "costs.entriesCount", count))).toEqual([
      "1 action", "2 actions", "5 actions", "11 actions", "21 actions", "22 actions", "25 actions", "101 actions",
    ]);
  });

  it("writes the number of the latest actions in the interface's locale", () => {
    expect(en.t("costs.incomplete", { count: 1500 })).toContain("latest 1,500 actions");
    expect(uk.t("costs.incomplete", { count: 1500 })).toContain(`останні ${uk.format.number(1500)} дій`);
    expect(uk.format.number(1500)).not.toBe("1500");
  });
});
