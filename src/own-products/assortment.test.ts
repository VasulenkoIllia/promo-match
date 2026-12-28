import { describe, expect, it, vi } from "vitest";
import type { CatalogItem } from "../catalog/store.js";
import { assembleCard, type LinkRow, ownProductItem, pageWhere, type ProductRow, type SuggestionRow } from "./assortment.js";
import type { OwnProductsQuery } from "./request.js";

// config.ts reads DATABASE_URL on import, through the catalogue's reads
vi.mock("../config.js", () => ({ ConfigError: class extends Error {}, required: () => "" }));

const SHA = "cd".repeat(32);
const product: ProductRow = {
  id: 1, name: "Кружка", code: "K-1", description: "Біла", isArchived: false,
  createdAt: new Date("2026-12-01T10:00:00Z"), updatedAt: new Date("2026-12-02T10:00:00Z"), chosenCoverModelId: null,
  categoryCode: "drinkware.mugs", categoryName: "Кружки", groupName: "Посуд для напоїв",
  coverModelId: 7, coverKind: "supplier", photoUrl: "https://files.axpol.com/a.jpg", thumbSha256: SHA,
  same: 2, analog: 1, suppliers: 2, competitors: 1,
};
const item = (modelId: number, kind: "supplier" | "competitor", code = kind === "supplier" ? "axpol" : "competitor-a"): CatalogItem => ({
  modelId, source: { code, name: code, kind }, code: `V${modelId}`, name: "Mug", category: [], textLanguage: "en", categoryLanguage: "en", isActive: true,
  photo: null,
  variants: 1, stock: null, offers: [], price: { amount: "1.20", currency: "EUR", minQuantity: 250 },
});
const link = (modelId: number, sourceCode = "axpol", type: LinkRow["type"] = "same"): LinkRow => ({
  modelId, type, linkedAt: new Date("2026-12-02T09:00:00Z"), sourceCode, priceTerms: null,
  collectedAt: sourceCode === "axpol" ? null : "2026-11-30T08:00:00Z",
});
const suggestion = (modelId: number, isSame: boolean): SuggestionRow => ({
  modelId, isSame, forModelIds: [7], sourceCode: "competitor-b", priceTerms: "unprinted-net", collectedAt: "2026-11-29T08:00:00Z",
});

describe("ownProductItem", () => {
  it("gives the category, the counts and a supplier's cover with our copy first", () => {
    expect(ownProductItem(product)).toEqual({
      id: 1, name: "Кружка", code: "K-1", category: { code: "drinkware.mugs", name: "Кружки", groupName: "Посуд для напоїв" },
      isArchived: false, cover: { url: "https://files.axpol.com/a.jpg", thumbUrl: `/api/photos/stored/${SHA}.webp` },
      links: { same: 2, analog: 1, suppliers: 2, competitors: 1 },
    });
  });

  it("shows a competitor's cover only as our copy, and no cover with no linked photo", () => {
    expect(ownProductItem({ ...product, coverKind: "competitor", photoUrl: "https://shop.example/a.jpg" }).cover)
      .toEqual({ url: `/api/photos/stored/${SHA}.webp`, thumbUrl: `/api/photos/stored/${SHA}.webp` });
    expect(ownProductItem({ ...product, coverModelId: null, coverKind: null, photoUrl: null, thumbSha256: null }).cover).toBeNull();
    expect(ownProductItem({ ...product, categoryCode: null }).category).toBeNull();
  });
});

describe("assembleCard", () => {
  const items = new Map([[7, item(7, "supplier")], [8, item(8, "competitor")], [9, item(9, "competitor", "competitor-b")]]);

  it("gives the links in order, a competitor's price with its terms and date, a supplier's without", () => {
    const card = assembleCard(product, [link(7), link(8, "competitor-a", "analog")], [suggestion(9, true)], items);
    expect(card.links.map((each) => [each.modelId, each.type, each.priceTerms, each.collectedAt])).toEqual([
      [7, "same", null, null], [8, "analog", "page-quantity", "2026-11-30T08:00:00Z"],
    ]);
    expect(card.links[0]?.linkedAt).toBe("2026-12-02T09:00:00.000Z");
    expect(card.suggestions).toEqual([{
      ...item(9, "competitor", "competitor-b"), type: "same", forModelIds: [7], priceTerms: "unprinted-net",
      collectedAt: "2026-11-29T08:00:00Z",
    }]);
    expect(card).toMatchObject({
      description: "Біла", createdAt: "2026-12-01T10:00:00.000Z", updatedAt: "2026-12-02T10:00:00.000Z", coverModelId: 7,
      chosenCoverModelId: null, isComplete: true,
    });
  });

  it("gives a competitor this code does not know its date, without terms", () => {
    const card = assembleCard(product, [link(10, "competitor-c")], [], new Map([[10, item(10, "competitor", "competitor-c")]]));
    expect(card.links.map((each) => [each.priceTerms, each.collectedAt])).toEqual([[null, "2026-11-30T08:00:00Z"]]);
  });

  it("suggests an analog when the competitor sells only an analog of the product", () => {
    expect(assembleCard(product, [link(7)], [suggestion(9, false)], items).suggestions[0]?.type).toBe("analog");
  });

  it("keeps the chosen cover only while its model is linked", () => {
    expect(assembleCard({ ...product, chosenCoverModelId: 8 }, [link(7), link(8, "competitor-a")], [], items).chosenCoverModelId).toBe(8);
    expect(assembleCard({ ...product, chosenCoverModelId: 5 }, [link(7)], [], items).chosenCoverModelId).toBeNull();
  });

  it("leaves out a model gone between the reads, and says when the links or suggestions were cut", () => {
    expect(assembleCard(product, [link(7), link(404)], [], items).links.map((each) => each.modelId)).toEqual([7]);
    const many = Array.from({ length: 201 }, (_item, index) => link(index + 1));
    const card = assembleCard(product, many, [], new Map());
    expect(card.isComplete).toBe(false);
    const suggestions = Array.from({ length: 51 }, (_item, index) => suggestion(index + 1, true));
    expect(assembleCard(product, [], suggestions, new Map()).isComplete).toBe(false);
  });
});

describe("pageWhere", () => {
  const query: OwnProductsQuery = { words: [], category: null, links: null, isArchivedShown: false, order: "newest", page: 1 };
  const sqlOf = (next: Partial<OwnProductsQuery>, categories: number[] | null = null) =>
    pageWhere({ ...query, ...next }, categories);

  it("leaves the archive out unless asked, and asks for nothing else by default", () => {
    expect(sqlOf({}).sql).toBe("NOT o.is_archived");
    expect(sqlOf({ isArchivedShown: true }).sql).toBe("true");
  });

  it("takes each word in the name or the code, its % and _ as they are", () => {
    const where = sqlOf({ words: ["50%", "mug"] });
    expect(where.values).toEqual(["%50\\%%", "%50\\%%", "%mug%", "%mug%"]);
  });

  it("takes the categories, and products with or without links", () => {
    expect(sqlOf({ isArchivedShown: true }, [3, 4]).values).toEqual([[3, 4]]);
    expect(sqlOf({ isArchivedShown: true, links: "with" }).sql).toMatch(/^EXISTS/);
    expect(sqlOf({ isArchivedShown: true, links: "without" }).sql).toMatch(/^NOT EXISTS/);
  });
});
