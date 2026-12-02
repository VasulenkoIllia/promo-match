import { describe, expect, it } from "vitest";
import type { OwnProductCard } from "./assortment-api";
import {
  assortmentParamsOf, assortmentQueryOf, assortmentStateOf, catalogHrefOf, changeOf, EMPTY_ASSORTMENT_STATE, fieldsOf,
  hasAssortmentFilters, isTextInvalid, withProduct,
} from "./assortment-query";

const CARD: OwnProductCard = {
  id: 5, name: "Кружка біла", code: "K-1", description: "Опис", category: { code: "drinkware.mugs", name: "Кружки", groupName: "Посуд" },
  isArchived: false, createdAt: "2026-12-02T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z", coverModelId: 7,
  chosenCoverModelId: null, links: [], suggestions: [], isComplete: true,
};

describe("the address", () => {
  it("gives a plain address for the plain page, and reads it back", () => {
    expect(assortmentParamsOf(EMPTY_ASSORTMENT_STATE).toString()).toBe("");
    expect(assortmentStateOf(new URLSearchParams())).toEqual(EMPTY_ASSORTMENT_STATE);
  });

  it("keeps the filters, the order, the page and the card open", () => {
    const state = {
      form: { text: " кружка ", category: "drinkware", links: "without" as const, isArchivedShown: true },
      order: "name" as const, page: 3, productId: 12,
    };
    const params = assortmentParamsOf(state);
    expect(params.toString()).toBe("q=%D0%BA%D1%80%D1%83%D0%B6%D0%BA%D0%B0&cat=drinkware&links=without&archive=1&order=name&page=3&product=12");
    expect(assortmentStateOf(params)).toEqual({ ...state, form: { ...state.form, text: "кружка" } });
  });

  it("takes a value it cannot read as the default, never an error", () => {
    expect(assortmentStateOf(new URLSearchParams("links=some&order=price&page=0&product=abc&archive=yes"))).toEqual(EMPTY_ASSORTMENT_STATE);
    expect(assortmentStateOf(new URLSearchParams("page=1001&product=2147483648"))).toEqual(EMPTY_ASSORTMENT_STATE);
  });

  it("opens a product's card over the same list, and a model's card in the catalogue whoever's it is", () => {
    expect(withProduct("q=mug&page=2", 9)).toBe("?q=mug&page=2&product=9");
    expect(catalogHrefOf(75120)).toBe("/catalog?scope=all&model=75120");
  });
});

describe("the query", () => {
  it("sends only what is set", () => {
    expect(assortmentQueryOf(EMPTY_ASSORTMENT_STATE)).toEqual({
      text: undefined, category: undefined, links: undefined, isArchivedShown: undefined, order: "newest", page: 1,
    });
    expect(hasAssortmentFilters(EMPTY_ASSORTMENT_STATE.form)).toBe(false);
    expect(hasAssortmentFilters({ ...EMPTY_ASSORTMENT_STATE.form, text: " " })).toBe(false);
    expect(hasAssortmentFilters({ ...EMPTY_ASSORTMENT_STATE.form, isArchivedShown: true })).toBe(true);
  });

  it("refuses more than five different words, as the API", () => {
    expect(isTextInvalid("a b c d e")).toBe(false);
    expect(isTextInvalid("a b c d e a A")).toBe(false);
    expect(isTextInvalid("a b c d e f")).toBe(true);
  });

  it("leaves out of the query what the API would refuse, from an address typed by hand", () => {
    const query = assortmentQueryOf(assortmentStateOf(new URLSearchParams({ q: "a b c d e f", cat: "x".repeat(101) })));
    expect(query).toMatchObject({ text: undefined, category: undefined });
    expect(assortmentQueryOf(assortmentStateOf(new URLSearchParams({ q: " a b ", cat: "drinkware" }))))
      .toMatchObject({ text: "a b", category: "drinkware" });
  });
});

describe("a change", () => {
  it("sends nothing for the card as it is, or for spaces the server would tidy away", () => {
    expect(changeOf(CARD, fieldsOf(CARD))).toEqual({});
    expect(changeOf(CARD, { ...fieldsOf(CARD), name: " Кружка  біла ", description: "Опис\n" })).toEqual({});
  });

  it("sends only the fields changed, a field emptied as empty and a choice cleared as null", () => {
    const fields = { ...fieldsOf(CARD), code: "", category: null, coverModelId: 7 };
    expect(changeOf(CARD, fields)).toEqual({ code: "", category: null, coverModelId: 7 });
    expect(changeOf({ ...CARD, chosenCoverModelId: 7 }, { ...fieldsOf({ ...CARD, chosenCoverModelId: 7 }), coverModelId: null }))
      .toEqual({ coverModelId: null });
  });
});
