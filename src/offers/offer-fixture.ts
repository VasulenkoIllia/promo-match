// An order with a cost, a markup and a supplier told apart from everything an offer may say, for the tests
import type { Seller } from "../documents/parties.js";
import { Prisma } from "../generated/prisma/client.js";
import { orderCard, type OrderRow, type QuantityRow } from "../orders/card.js";
import { defaultTexts, type ItemTexts, offerContent } from "./content.js";

const decimal = (value: string) => new Prisma.Decimal(value);

// None of them may be in an offer, nor rounded as money is: the purchase price typed and listed, the print and other costs, the markup, the unit and
// run costs that come of them, and whose product it is
export const SECRETS = ["7.7777", "7,7777", "7.78", "7,78", "6.6666", "6.67", "6,67", "1.2345", "43.21", "43,21", "33.33", "33,33", "9.4443", "944.43", "944,43", "Geheimlieferant", "SKU-SECRET", "CODE-SECRET"];

const quantity = (id: number, pieces: number, row: Partial<QuantityRow> = {}): QuantityRow => ({
  id, quantity: pieces, listPrice: decimal("6.6666"), listCurrency: "EUR", listMinimum: null, listReadAt: new Date("2026-12-31T10:00:00Z"),
  purchasePrice: decimal("7.7777"), printCost: decimal("1.2345"), otherCost: decimal("43.21"), markupPercent: decimal("33.33"), netPrice: null, ...row,
});

export const CLIENT: OrderRow["client"] = {
  id: 7, number: "1000", kind: "organisation", salutation: "mr", companyName: "Muster GmbH", firstName: "Max", lastName: "Muster", street: "Weg 2",
  postalCode: "12345", city: "Musterstadt", country: "Deutschland", phone: "+49 111", email: "max@example.test", website: "muster.test", isArchived: false,
};

export const SELLER: Seller = {
  name: "Beispiel Werbung", owner: "Erika Beispiel", street: "Straße 1", postalCode: "12345", city: "Musterstadt", country: "Deutschland",
  phone: "+49 222", email: "info@example.test", website: "example.test", vatId: "DE000000000", taxNumber: "00/000", bankName: "Musterbank",
  iban: "DE89370400440532013000", bic: "COBADEFFXXX",
};

export const CATALOGUE = { description: "Tasse aus Keramik.", material: "Keramik", dimensions: "8 x 9 cm", volumeMl: 300, weightGrams: decimal("312.5") };

export function orderRow(quantities: QuantityRow[] = [quantity(5, 100)], client = CLIENT): OrderRow {
  return {
    id: 12, status: "open", vatPercent: decimal("19"), createdAt: new Date("2026-12-31T10:00:00Z"), updatedAt: new Date("2026-12-31T11:00:00Z"), client,
    items: [{
      id: 1, ownProductId: null, name: "Tasse", code: "CODE-SECRET", supplierName: "Geheimlieferant", sku: "SKU-SECRET", color: "weiß", size: null,
      photoUrl: "https://geheimlieferant.test/tasse.jpg", thumbSha256: null, discountPercent: decimal("3"), variant: { modelId: 3 }, quantities,
    }],
  };
}

export { quantity };

export function contentOf(row: OrderRow, changed: Partial<ItemTexts> = {}) {
  const order = orderCard(row);
  const texts = new Map(order.items.map((item) => [item.id, { ...defaultTexts(item, CATALOGUE), ...changed }]));
  return offerContent({ order, texts, seller: SELLER, manager: "Erika Beispiel", productionTime: "6-8 Arbeitstage" });
}
