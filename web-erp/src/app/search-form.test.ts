import { beforeAll, describe, expect, it, vi } from "vitest";
import { ApiError, type SearchOptions } from "@/core/api";
import type { SearchSettings } from "@/core/search-settings";
import type { Words } from "@/core/words";
import { wordsIn } from "@/core/words-fixture";
import {
  createSingleFlight, EMPTY_FILTERS, formIssue, initialModel, isPageSearchKey, isSearchKey, isStaleSearch, MAX_TEXT_CHARS, resultsViewOf, type ResultsView, type SearchForm, searchBody,
  searchFailure, type SearchState, type ShownSearch, shownOf, textCount,
} from "./search-form";

const form = (overrides: Partial<SearchForm<string>> = {}): SearchForm<string> => ({
  query: "", photos: [], filters: { ...EMPTY_FILTERS, model: "gemini" }, overrides: {}, ...overrides,
});
const encode = (photo: string) => Promise.resolve(`data:image/jpeg;base64,${photo}`);

let uk: Words;
beforeAll(async () => {
  uk = await wordsIn("uk");
});
// What a refusal says, in Ukrainian; a body is not a refusal
const said = (issue: unknown) => (typeof issue === "function" ? (issue as (words: Words) => string)(uk) : issue);

describe("formIssue", () => {
  it("says what the form lacks before any photo is encoded, and nothing for a form that can search", () => {
    expect(said(formIssue(form({ query: "  " })))).toBe("Додайте фото, опис чи обидва.");
    expect(said(formIssue(form({ query: "mug", filters: EMPTY_FILTERS })))).toBe("На сервері немає ключа жодної моделі ембедінгів.");
    expect(said(formIssue(form({ query: "mug", filters: { ...EMPTY_FILTERS, model: "gemini", minStock: "1e3" } }))))
      .toBe("Мінімальний залишок: ціле число від 1 до 10\u00a0000\u00a0000.");
    expect(formIssue(form({ photos: ["a"] }))).toBeNull();
    expect(formIssue(form({ query: "mug" }))).toBeNull();
  });
});

describe("textCount", () => {
  it("counts what is typed and says when no more fits", () => {
    expect([0, 12, MAX_TEXT_CHARS - 1, MAX_TEXT_CHARS].map((length) => said(textCount("a".repeat(length))))).toEqual([
      "0 з 1\u00a0000 знаків", "12 з 1\u00a0000 знаків", "999 з 1\u00a0000 знаків", "1\u00a0000 з 1\u00a0000 знаків, далі не вміщується",
    ]);
  });
});

describe("searchBody", () => {
  it("asks for a photo or a text", async () => {
    expect(said(await searchBody(form({ query: "  " }), encode))).toBe("Додайте фото, опис чи обидва.");
  });

  it("says there is no model with a key", async () => {
    expect(said(await searchBody(form({ query: "mug", filters: EMPTY_FILTERS }), encode))).toBe("На сервері немає ключа жодної моделі ембедінгів.");
  });

  it("refuses a minimum stock that is not a whole number", async () => {
    const filters = { ...EMPTY_FILTERS, model: "gemini", minStock: "1e3" };
    expect(said(await searchBody(form({ query: "mug", filters }), encode))).toMatch(/^Мінімальний залишок: ціле число/);
  });

  it("names a photo that could not be prepared, rather than search without it", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    const failing = () => Promise.reject(new Error("no canvas"));
    expect(said(await searchBody(form({ photos: ["a"] }), failing))).toBe("Не вдалося підготувати фото. Спробуйте інше.");
    expect(error).toHaveBeenCalledOnce();
    error.mockRestore();
  });

  it("sends the trimmed text, every photo in order, the changed settings and the most results", async () => {
    const filters = { ...EMPTY_FILTERS, model: "gemini", sources: ["axpol"], minStock: " 50 " };
    const body = await searchBody(form({ query: " red mug ", photos: ["a", "b"], filters, overrides: { photoOrder: "photo-heavier" } }), encode);
    expect(body).toEqual({
      text: "red mug",
      images: ["data:image/jpeg;base64,a", "data:image/jpeg;base64,b"],
      model: "gemini",
      settings: { photoOrder: "photo-heavier" },
      filters: { sources: ["axpol"], minStock: 50 },
      limit: 100,
    });
  });

  it("sends the conditions to hold as the switch or the ticks ask", async () => {
    expect(await searchBody(form({ query: "80 аркушів", exactConditions: "all" }), encode)).toMatchObject({ exactConditions: "all" });
    expect(await searchBody(form({ query: "80 аркушів", exactConditions: ["sheets"] }), encode)).toMatchObject({ exactConditions: ["sheets"] });
    expect(await searchBody(form({ query: "80 аркушів" }), encode)).not.toHaveProperty("exactConditions");
  });

  it("leaves out what the form does not set", async () => {
    expect(await searchBody(form({ photos: ["a"] }), encode)).toEqual({
      images: ["data:image/jpeg;base64,a"], model: "gemini", filters: {}, limit: 100,
    });
  });
});

describe("initialModel", () => {
  const model = (name: string, isDefault: boolean, isConfigured: boolean) => ({ name, provider: "x", isDefault, isConfigured });
  const options = (models: SearchOptions["models"]): SearchOptions => ({ models, sources: [], categories: [], sharedCategories: [] });

  it("takes the default model with a key, else the first with a key, else none", () => {
    expect(initialModel(options([model("a", false, true), model("b", true, true)]))).toBe("b");
    expect(initialModel(options([model("a", true, false), model("b", false, true)]))).toBe("b");
    expect(initialModel(options([model("a", true, false)]))).toBe("");
  });
});

describe("isSearchKey", () => {
  const key = (overrides: Partial<Parameters<typeof isSearchKey>[0]> = {}) => ({
    key: "Enter", shiftKey: false, isComposing: false, keyCode: 13, ...overrides,
  });

  it("searches on Enter only, not with Shift nor while an input method composes", () => {
    expect(isSearchKey(key())).toBe(true);
    expect(isSearchKey(key({ shiftKey: true }))).toBe(false);
    expect(isSearchKey(key({ isComposing: true }))).toBe(false);
    expect(isSearchKey(key({ keyCode: 229 }))).toBe(false);
    expect(isSearchKey(key({ key: "a" }))).toBe(false);
  });
});

describe("isPageSearchKey", () => {
  const key = (overrides: Partial<Parameters<typeof isPageSearchKey>[0]> = {}) => ({
    key: "Enter", shiftKey: false, isComposing: false, keyCode: 13, repeat: false, defaultPrevented: false, ...overrides,
  });

  it("searches once on Enter, as in the text, unless a component took the key", () => {
    expect(isPageSearchKey(key())).toBe(true);
    // A held Enter would send a paid search on every repeat
    expect(isPageSearchKey(key({ repeat: true }))).toBe(false);
    expect(isPageSearchKey(key({ defaultPrevented: true }))).toBe(false);
    expect(isPageSearchKey(key({ shiftKey: true }))).toBe(false);
    expect(isPageSearchKey(key({ isComposing: true }))).toBe(false);
    expect(isPageSearchKey(key({ key: " " }))).toBe(false);
  });
});

describe("searchFailure", () => {
  const settings = { hasTextPhotoList: false, hasTextTextList: false } as SearchSettings;
  const refused = new ApiError({ kind: "status", status: 400, detail: null });

  it("names the switched-off text lists for a text alone refused", () => {
    const failure = searchFailure(refused, settings, false);
    expect(failure.message(uk)).toBe(uk.t("settings.noList"));
    expect(failure.detail).toBeNull();
  });

  it("keeps the server's own refusal with a photo or a text list on", () => {
    expect(searchFailure(refused, settings, true).message(uk)).not.toBe(uk.t("settings.noList"));
    expect(searchFailure(refused, { ...settings, hasTextTextList: true }, false).message(uk)).not.toBe(uk.t("settings.noList"));
  });
});

describe("createSingleFlight", () => {
  it("drops a second task while one runs and runs the next one after", async () => {
    const once = createSingleFlight();
    let finish = () => {};
    const first = vi.fn(() => new Promise<void>((resolve) => { finish = resolve; }));
    const second = vi.fn(() => Promise.resolve());
    const running = once(first);
    expect(await once(second)).toBe(false);
    finish();
    expect(await running).toBe(true);
    expect(await once(second)).toBe(true);
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it("frees the next task after a failed one", async () => {
    const once = createSingleFlight();
    await expect(once(() => Promise.reject(new Error("down")))).rejects.toThrow("down");
    expect(await once(() => Promise.resolve())).toBe(true);
  });
});

describe("shownOf", () => {
  const shown = { id: 1, query: "mug" } as unknown as ShownSearch<string>;
  const error = { message: () => "down", detail: null };

  it("gives the results on screen: the search done, or the one before a pending or failed search", () => {
    const states: [SearchState<string>, ShownSearch<string> | null][] = [
      [{ kind: "idle" }, null],
      [{ kind: "done", shown }, shown],
      [{ kind: "pending", previous: shown }, shown],
      [{ kind: "pending", previous: null }, null],
      [{ kind: "error", error, previous: shown }, shown],
      [{ kind: "error", error, previous: null }, null],
    ];
    for (const [state, expected] of states) expect(shownOf(state)).toBe(expected);
  });
});

describe("isStaleSearch", () => {
  it("is so once the text or the photos of the form are others than the search's, spaces around the text aside", () => {
    const photos = ["a"];
    const shown = { id: 1, query: "mug", photos } as unknown as ShownSearch<string>;
    expect(isStaleSearch(shown, " mug ", photos)).toBe(false);
    expect(isStaleSearch(shown, "red mug", photos)).toBe(true);
    expect(isStaleSearch(shown, "mug", ["a"])).toBe(true);
  });
});

describe("resultsViewOf", () => {
  const shown = { id: 1, query: "mug" } as unknown as ShownSearch<string>;
  const error = { message: () => "down", detail: null };

  it("shows the loading from the press on, while the photos are prepared too, unless results are on screen", () => {
    const cases: [SearchState<string>, boolean, ResultsView][] = [
      [{ kind: "idle" }, false, "idle"],
      [{ kind: "idle" }, true, "loading"],
      [{ kind: "pending", previous: null }, true, "loading"],
      [{ kind: "pending", previous: shown }, true, "results"],
      [{ kind: "done", shown }, false, "results"],
      [{ kind: "done", shown }, true, "results"],
      [{ kind: "error", error, previous: null }, false, "error"],
      [{ kind: "error", error, previous: null }, true, "loading"],
      [{ kind: "error", error, previous: shown }, false, "results"],
    ];
    for (const [state, isBusy, expected] of cases) expect(resultsViewOf(state, isBusy)).toBe(expected);
  });
});
