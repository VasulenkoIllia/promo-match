import { describe, expect, it } from "vitest";
import { catalogErrorText, catalogModelErrorText, printNames } from "./catalog-text";

describe("printNames", () => {
  it("names the shared techniques and shows an unknown code as it is", () => {
    expect(printNames(["laser", "wrap", "X9"])).toBe("лазерне гравірування, друк по колу 360°, X9");
    expect(printNames([])).toBe("");
  });
});

describe("catalogErrorText and catalogModelErrorText", () => {
  it("says what a refusal means here, with the server's own line kept", () => {
    expect(catalogErrorText({ kind: "status", status: 400, detail: "bad price" })).toEqual({
      message: "Сервер не прийняв фільтри. Перевірте поля й спробуйте ще раз.", detail: "bad price",
    });
    expect(catalogModelErrorText({ kind: "status", status: 404, detail: null }).message).toMatch(/^Такої моделі немає/);
    expect(catalogErrorText({ kind: "status", status: 429, detail: "too many pages in a minute" }).message).toMatch(/^Забагато сторінок/);
    expect(catalogErrorText({ kind: "status", status: 504, detail: "took too long" }).message).toMatch(/задовго/);
    expect(catalogErrorText({ kind: "limited", retryAfterSeconds: 12 }).message).toBe("Забагато сторінок каталогу за хвилину. Спробуйте за 12 с.");
  });
});
