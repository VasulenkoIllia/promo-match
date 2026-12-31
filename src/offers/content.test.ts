import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client.js";
import { orderCard } from "../orders/card.js";
import { defaultTexts, missingOf, shownTexts } from "./content.js";
import { CATALOGUE, CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "./offer-fixture.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });

describe("offerContent", () => {
  it("has no cost, markup, purchase price or supplier in it", () => {
    const row = orderRow([quantity(5, 100), quantity(6, 250)]);
    // They are in the order it is made of
    const order = JSON.stringify(orderCard(row));
    for (const secret of ["7.7777", "6.6666", "1.2345", "43.21", "33.33", "9.4443", "944.43", "Geheimlieferant"]) expect(order).toContain(secret);
    const content = JSON.stringify(contentOf(row));
    for (const secret of SECRETS) expect(content).not.toContain(secret);
    expect(content.toLowerCase()).not.toContain("geheimlieferant");
  });

  it("keeps of the client what is printed, and no phone, email or site", () => {
    expect(contentOf(orderRow()).client).toEqual({
      kind: "organisation", salutation: "mr", companyName: "Muster GmbH", firstName: "Max", lastName: "Muster", street: "Weg 2", postalCode: "12345",
      city: "Musterstadt", country: "Deutschland",
    });
  });

  it("gives each quantity its net and gross sum: an organisation's price is net, a person's has VAT", () => {
    const quantities = [quantity(5, 100, net("2"))];
    expect(contentOf(orderRow(quantities)).products[0]?.prices).toEqual([{ quantity: 100, unitPrice: "2.00", discountAmount: "6.00", net: "194.00", gross: "230.86" }]);
    const person = contentOf(orderRow(quantities, { ...CLIENT, kind: "person", companyName: null }));
    expect(person.products[0]?.prices).toEqual([{ quantity: 100, unitPrice: "2.38", discountAmount: "7.14", net: "194.00", gross: "230.86" }]);
    expect(person.sum).toEqual({ net: "194.00", vat: "36.86", gross: "230.86" });
  });

  it("has the order's sum only with one quantity of each product", () => {
    expect(contentOf(orderRow([quantity(5, 100, net("2"))])).sum).not.toBeNull();
    expect(contentOf(orderRow([quantity(5, 100, net("2")), quantity(6, 250, net("1.8"))])).sum).toBeNull();
  });

  it("does not come of a quantity without a price", () => {
    expect(() => contentOf(orderRow([quantity(5, 100, { markupPercent: null })]))).toThrow("without a price");
  });
});

describe("the texts of a product", () => {
  const [item] = orderCard(orderRow()).items;
  if (!item) throw new Error("no product");
  const texts = defaultTexts(item, CATALOGUE);

  it("come from the order and the catalogue, without what is not there", () => {
    expect(texts).toEqual({
      title: "Tasse", description: "Tasse aus Keramik.", features: "Material: Keramik\nMaße: 8 x 9 cm\nFarbe: weiß\nVolumen: 300 ml\nGewicht: 312,5 g",
      printNote: null, link: null,
    });
    const none = { description: " ", material: null, dimensions: null, volumeMl: null, weightGrams: new Prisma.Decimal(0) };
    expect(defaultTexts({ ...item, color: null }, none)).toMatchObject({ description: null, features: null });
    // A supplier's dash is not a material
    expect(defaultTexts(item, { ...none, material: " - " }).features).toBe("Farbe: weiß");
  });

  it("give way to the user's, an empty one leaving the text out", () => {
    const changed = { title: "Tasse mit Logo", description: "", features: null, printNote: "1-farbig", link: null };
    expect(shownTexts(texts, changed)).toEqual({ ...texts, title: "Tasse mit Logo", description: null, printNote: "1-farbig" });
    expect(shownTexts(texts, null)).toEqual(texts);
  });
});

describe("missingOf", () => {
  it("names everything the offer lacks", () => {
    const order = orderCard(orderRow());
    expect(missingOf(order, SELLER, "Erika Beispiel")).toEqual([]);
    const unpriced = orderCard(orderRow([quantity(5, 100), quantity(6, 250, { markupPercent: null })]));
    expect(missingOf(unpriced, { name: null }, null)).toEqual(["no-price", "no-seller", "no-manager"]);
    expect(missingOf({ items: [] }, SELLER, "Erika Beispiel")).toEqual(["no-items"]);
  });
});
