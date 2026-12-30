import { beforeAll, describe, expect, it } from "vitest";
import {
  collectionErrorText, collectionPercent, endedPages, failureGroups, pagesOf, siteProgressText, siteToCollectText,
} from "./collection-text";
import type { CollectionSite, SiteToCollect } from "./comparisons-api";
import type { Words } from "./words";
import { wordsIn } from "./words-fixture";

let uk: Words;
beforeAll(async () => {
  uk = await wordsIn("uk");
});

const toCollect = (changes: Partial<SiteToCollect> = {}): SiteToCollect => ({ code: "competitor-a", pages: 16, pace: "minutes", canCollect: true, ...changes });
const site = (changes: Partial<CollectionSite> = {}): CollectionSite =>
  ({ code: "competitor-a", pages: 16, done: 3, collecting: 3, waiting: 10, failures: [], ...changes });
const failure = (modelId: number, reason: string) => ({ modelId, name: `Becher ${modelId}`, reason });

describe("what a collection would ask for", () => {
  it("counts the pages of the sites that can be collected now alone", () => {
    expect(pagesOf([toCollect(), toCollect({ pages: 5, canCollect: false }), toCollect({ pages: 2 })])).toBe(18);
    expect(pagesOf([])).toBe(0);
  });

  it("names a site with its pages and time, or says it cannot be collected", () => {
    expect(siteToCollectText(uk, toCollect(), "Shop")).toBe("Shop: 16 сторінок, до 2 хв на кожен тираж сторінки");
    expect(siteToCollectText(uk, toCollect({ pages: 1, pace: "quick" }), "Shop")).toBe("Shop: 1 сторінка, до хвилини на сторінку");
    expect(siteToCollectText(uk, toCollect({ pages: 2, canCollect: false }), "Shop")).toBe("Shop: 2 сторінки, збір зараз недоступний");
  });
});

describe("how far a collection is", () => {
  it("says only what there is, and of a stopped one what will not be ordered", () => {
    expect(siteProgressText(uk, site(), false)).toBe("зібрано 3 з 16, замовлено 3, чекає 10");
    expect(siteProgressText(uk, site({ done: 15, collecting: 0, waiting: 0, failures: [failure(1, "product_gone")] }), false)).toBe("зібрано 15 з 16, без цін 1");
    expect(siteProgressText(uk, site({ collecting: 0, waiting: 13 }), true)).toBe("зібрано 3 з 16, не замовлено 13");
  });

  it("counts a page without prices as one that ended", () => {
    const run = { sites: [site({ pages: 3, done: 1, failures: [failure(1, "product_gone")] }), site({ pages: 1, done: 0 })] };
    expect(endedPages(run)).toBe(2);
    expect(collectionPercent(run)).toBe(50);
    expect(collectionPercent({ sites: [] })).toBe(0);
  });
});

describe("failureGroups", () => {
  it("gathers the products of one reason and counts those past the first few", () => {
    const failures = [failure(9, "product_gone"), ...Array.from({ length: 7 }, (_item, index) => failure(index + 1, "source_disabled"))];
    const [gone, disabled] = failureGroups(uk, { failures });
    expect(gone).toEqual({ reason: "Цього товару на сайті конкурента вже немає. Товари:", products: [{ modelId: 9, name: "Becher 9" }], more: null });
    expect(disabled).toMatchObject({ more: "і ще 2" });
    expect(disabled.products).toHaveLength(5);
  });

  it("puts codes it does not know under the general words, once", () => {
    expect(failureGroups(uk, { failures: [failure(1, "new_code"), failure(2, "another_new_code")] })).toEqual([{
      reason: "Зібрати ціни не вдалося. Товари:", products: [{ modelId: 1, name: "Becher 1" }, { modelId: 2, name: "Becher 2" }], more: null,
    }]);
  });
});

describe("collectionErrorText", () => {
  it("does not take a comparison with nothing to collect for a full one", () => {
    const status = (code: number) => collectionErrorText({ kind: "status", status: code, detail: null }).message(uk);
    expect(status(409)).toContain("Збирати вже нічого");
    expect(status(404)).toBe("Не знайшов це порівняння чи товар.");
  });
});
