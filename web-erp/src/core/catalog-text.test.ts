import { beforeAll, describe, expect, it } from "vitest";
import { catalogErrorText, catalogModelErrorText, pairErrorText, printNames } from "./catalog-text";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

let uk: Words;
let en: Words;
beforeAll(async () => {
  [uk, en] = await Promise.all([wordsIn("uk"), wordsIn("en")]);
});

describe("printNames", () => {
  it("names the shared techniques in the interface's language and shows an unknown code as it is", () => {
    expect(printNames(uk, ["laser", "wrap", "X9"])).toBe("лазерне гравірування, друк по колу 360°, X9");
    expect(printNames(en, ["laser", "pad", "X9"])).toBe("laser engraving, pad printing, X9");
    expect(printNames(uk, [])).toBe("");
  });
});

describe("catalogErrorText and catalogModelErrorText", () => {
  it("says what a refusal means here, with the server's own line kept", () => {
    const refused = catalogErrorText({ kind: "status", status: 400, detail: "bad price" });
    expect(refused.message(uk)).toBe("Сервер не прийняв фільтри. Перевірте поля й спробуйте ще раз.");
    expect(refused.detail).toBe("bad price");
    expect(catalogModelErrorText({ kind: "status", status: 404, detail: null }).message(uk)).toMatch(/^Такої моделі немає/);
    expect(catalogErrorText({ kind: "status", status: 429, detail: "too many pages in a minute" }).message(uk)).toMatch(/^Забагато сторінок/);
    expect(catalogErrorText({ kind: "status", status: 504, detail: "took too long" }).message(uk)).toMatch(/задовго/);
    expect(catalogErrorText({ kind: "limited", retryAfterSeconds: 12 }).message(uk))
      .toBe("Забагато сторінок каталогу за хвилину. Спробуйте за 12 с.");
  });

  it("says why a pair could not be put, and any other refusal by its number", () => {
    expect(pairErrorText({ kind: "status", status: 409, detail: "20 pairs" }).message(uk)).toMatch(/^У товару вже 20 пар/);
    expect(pairErrorText({ kind: "status", status: 404, detail: null }).message(uk)).toMatch(/^Одного з двох товарів/);
    expect(pairErrorText({ kind: "status", status: 400, detail: null }).message(uk)).toMatch(/помилкою 400/);
  });

  it("says the same in English when the interface is English", () => {
    expect(catalogErrorText({ kind: "limited", retryAfterSeconds: 1200 }).message(en))
      .toBe("Too many catalogue pages in a minute. Try again in 1,200 s.");
    expect(catalogErrorText({ kind: "status", status: 418, detail: null }).message(en)).toBe("The server answered with error 418. Try again.");
  });
});
