import { describe, expect, it } from "vitest";
import { Prisma } from "../generated/prisma/client.js";
import { CLIENT, contentOf, orderRow, quantity, SECRETS, SELLER } from "../offers/offer-fixture.js";
import { deliveryNoteContent } from "./content.js";

const net = (price: string) => ({ markupPercent: null, netPrice: new Prisma.Decimal(price) });
const delivered = (row = orderRow([quantity(5, 100, net("2")), quantity(6, 250, net("1.83"))]), deliveryAddress: string | null = null) => deliveryNoteContent({
  confirmationNumber: "AB-1000", offer: { number: "AN-1000", content: contentOf(row, { printNote: "Tampondruck" }), quantities: [250] }, seller: SELLER,
  manager: "Erika Beispiel", deliveryAddress,
});

describe("deliveryNoteContent", () => {
  it("has each product in the quantity ordered and no field for a price", () => {
    const content = delivered();
    expect(content.products).toEqual([{ title: "Tasse", features: expect.stringContaining("Farbe: weiß") as string, printNote: "Tampondruck", quantity: 250 }]);
    expect(Object.keys(content).sort()).toEqual(["client", "confirmationNumber", "deliveryAddress", "manager", "products", "seller"]);
  });

  it("has no price, discount or sum in it, nor a cost, a markup or the supplier", () => {
    for (const client of [CLIENT, { ...CLIENT, kind: "person", companyName: null } as const]) {
      const row = orderRow([quantity(5, 100), quantity(6, 250, net("1.83"))], client);
      const content = JSON.stringify(delivered(row));
      const prices = contentOf(row).products.flatMap((product) =>
        product.prices.flatMap(({ unitPrice, discountAmount, net: withoutVat, gross }) => [unitPrice, discountAmount, withoutVat, gross, product.discountPercent]));
      expect(prices).toContain(client.kind === "person" ? "2.18" : "1.83");
      for (const secret of [...prices, ...SECRETS]) expect(content).not.toContain(secret);
      expect(content.toLowerCase()).not.toContain("geheimlieferant");
    }
  });

  it("names the delivery address only where it is not the client's own", () => {
    expect(delivered(undefined, "Muster GmbH\nHerrn Max Muster\nWeg 2\n12345 Musterstadt\nDeutschland").deliveryAddress).toBeNull();
    expect(delivered(undefined, "Lager 5\n54321 Hafen").deliveryAddress).toBe("Lager 5\n54321 Hafen");
  });
});
