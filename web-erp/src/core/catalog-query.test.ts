import { describe, expect, it } from "vitest";
import {
  catalogBodyOf, catalogParamsOf, catalogStateOf, type CatalogState, EMPTY_CATALOG_FORM, EMPTY_CATALOG_STATE, hasFilters, invalidFields,
  parsePrice, withModel,
} from "./catalog-query";

const state = (patch: Partial<CatalogState> = {}): CatalogState => ({ ...EMPTY_CATALOG_STATE, ...patch });

describe("catalogStateOf and catalogParamsOf", () => {
  it("leaves the defaults out of the address and reads them back", () => {
    expect(catalogParamsOf(state()).toString()).toBe("");
    expect(catalogStateOf(new URLSearchParams())).toEqual(state());
  });

  it("keeps every filter, the order, the page, the view and the open card through the address", () => {
    const full = state({
      form: {
        sources: ["axpol"], supplierCategories: [{ source: "axpol", path: ["BAGS", "backpacks"] }], sharedCategories: ["drinkware"],
        minStock: "100", text: "pen", priceMin: "0,5", priceMax: "2", offers: ["sale"], isInactiveShown: true,
      },
      order: "price-asc", page: 3, view: "table", modelId: 42,
    });
    expect(catalogStateOf(catalogParamsOf(full))).toEqual(full);
  });

  it("keeps whose models through the address and the API's body, the suppliers' left out as the default", () => {
    for (const scope of ["competitors", "all"] as const) {
      expect(catalogParamsOf(state({ scope })).toString()).toBe(`scope=${scope}`);
      expect(catalogStateOf(new URLSearchParams(`scope=${scope}`)).scope).toBe(scope);
      expect(catalogBodyOf(state({ scope }))).toMatchObject({ scope });
    }
    expect(catalogBodyOf(state())).not.toHaveProperty("scope");
    expect(catalogStateOf(new URLSearchParams("scope=rivals")).scope).toBe("suppliers");
  });

  // An address is typed by hand too: what cannot be read is the default, never a broken page
  it("reads a value it cannot read as the default", () => {
    const read = catalogStateOf(new URLSearchParams("order=cheap&page=0&view=list&model=x&offer=new&cat=notjson&source=a&source=b"));
    expect(read).toMatchObject({ order: "code", page: 1, view: "grid", modelId: null });
    expect(read.form.offers).toEqual([]);
    // A supplier's tree holds only with that one supplier chosen
    expect(read.form.supplierCategories).toEqual([]);
    expect(catalogStateOf(new URLSearchParams('source=a&cat=["X"]')).form.supplierCategories).toEqual([{ source: "a", path: ["X"] }]);
    // Past a Postgres integer the API would refuse the card
    expect(catalogStateOf(new URLSearchParams("model=2147483648")).modelId).toBeNull();
  });

  it("opens a card on the list's own address, the same as the whole state would write", () => {
    const list = state({ form: { ...EMPTY_CATALOG_FORM, sources: ["axpol"] }, page: 2 });
    expect(withModel(catalogParamsOf(list).toString(), 7)).toBe(`?${catalogParamsOf({ ...list, modelId: 7 }).toString()}`);
    expect(withModel("", 7)).toBe("?model=7");
  });
});

describe("parsePrice and invalidFields", () => {
  it("reads a price with a comma or a dot, and refuses words, signs and a range upside down", () => {
    expect(parsePrice("0,55")).toBe(0.55);
    expect(parsePrice(" 2 ")).toBe(2);
    expect(parsePrice("")).toBeUndefined();
    expect(parsePrice("-1")).toBe("invalid");
    expect(parsePrice("1e3")).toBe("invalid");
    expect(invalidFields({ ...EMPTY_CATALOG_FORM, priceMin: "5", priceMax: "1" })).toEqual(["priceMax"]);
    expect(invalidFields({ ...EMPTY_CATALOG_FORM, minStock: "0", priceMin: "x" })).toEqual(["minStock", "priceMin"]);
    expect(invalidFields({ ...EMPTY_CATALOG_FORM, text: "a b c d e f" })).toEqual(["text"]);
    expect(invalidFields({ ...EMPTY_CATALOG_FORM, text: "a a a a a a" })).toEqual([]);
  });
});

describe("catalogBodyOf", () => {
  it("sends only the filters set, the shared filters in the search's shape", () => {
    expect(catalogBodyOf(state())).toEqual({ order: "code", page: 1 });
    const body = catalogBodyOf(state({
      form: { ...EMPTY_CATALOG_FORM, sources: ["axpol"], minStock: "10", text: " pen ", priceMax: "1,5", offers: ["promotion"] },
      order: "stock-desc", page: 2,
    }));
    expect(body).toEqual({
      filters: { sources: ["axpol"], minStock: 10 }, text: "pen", price: { max: 1.5 }, offers: ["promotion"], order: "stock-desc", page: 2,
    });
  });

  it("leaves out what it cannot read rather than send a refusal", () => {
    const body = catalogBodyOf(state({ form: { ...EMPTY_CATALOG_FORM, minStock: "lots", priceMin: "3", priceMax: "1" } }));
    expect(body).toEqual({ order: "code", page: 1 });
  });

  it("knows when a filter is set", () => {
    expect(hasFilters(EMPTY_CATALOG_FORM)).toBe(false);
    expect(hasFilters({ ...EMPTY_CATALOG_FORM, isInactiveShown: true })).toBe(true);
  });
});
