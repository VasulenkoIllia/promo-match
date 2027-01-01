// What a confirmation of an order says (docs/integrations.md, «Підтвердження»): made of the offer approved, which is kept as
// the client has it, and never of the order, which may have changed since. So no cost, markup, purchase price or supplier
// can come in: the offer has none (src/offers/content.ts). Each field is named one by one all the same. Pure.
import { addressLines } from "../documents/german.js";
import type { Sum } from "../documents/paper.js";
import type { Recipient, Seller } from "../documents/parties.js";
import { Prisma } from "../generated/prisma/client.js";
import type { OfferContent, OfferPrice, OfferProduct } from "../offers/content.js";
import { orderSums } from "../orders/pricing.js";
import type { DeliveryTerms } from "./request.js";

const CENT_PLACES = 2;

// Money as text with a point, in EUR: net for an organisation, with VAT for a person
export interface ConfirmedProduct {
  title: string;
  // Those of the offer, which tell one colour of a product from another; null: none
  features: string | null;
  printNote: string | null;
  quantity: number;
  unitPrice: string;
  discountPercent: string;
  // Off the pieces at that price, "0.00" with no discount
  discountAmount: string;
  // After the discount
  total: string;
}

export interface ConfirmationContent extends DeliveryTerms {
  offerNumber: string;
  seller: Seller;
  // «Ihr Ansprechpartner»
  manager: string;
  client: Recipient;
  vatPercent: string;
  products: ConfirmedProduct[];
  sum: Sum;
}

// As the client pays it
export const totalOf = ({ net, gross }: OfferPrice, { kind }: Pick<Recipient, "kind">): string => (kind === "person" ? gross : net);

// The price of each product in the quantity chosen; null: the quantities are not of this offer
export function chosenPrices(products: Pick<OfferProduct, "prices">[], quantities: number[]): OfferPrice[] | null {
  if (quantities.length !== products.length) return null;
  const chosen = products.flatMap(({ prices }, index) => prices.find(({ quantity }) => quantity === quantities[index]) ?? []);
  return chosen.length === products.length ? chosen : null;
}

export interface ApprovedOffer {
  number: string;
  content: OfferContent;
  quantities: number[];
}

// The products as ordered, and their sum
export function confirmedOrder({ number, content: { products, client, vatPercent }, quantities }: ApprovedOffer): { products: ConfirmedProduct[]; sum: Sum } {
  const prices = chosenPrices(products, quantities);
  // Checked when it was approved, and neither changes after
  if (!prices) throw new Error(`the quantities approved are not of offer ${number}`);
  const totals = prices.map((price) => new Prisma.Decimal(totalOf(price, client)));
  const { net, vat, gross } = orderSums(totals, { isPerson: client.kind === "person", vatPercent: new Prisma.Decimal(vatPercent) });
  return {
    products: products.flatMap(({ title, features, printNote, discountPercent }, index) => {
      const price = prices[index];
      return price ? [{
        title, features, printNote, discountPercent, quantity: price.quantity, unitPrice: price.unitPrice, discountAmount: price.discountAmount,
        total: totalOf(price, client),
      }] : [];
    }),
    sum: { net: net.toFixed(CENT_PLACES), vat: vat.toFixed(CENT_PLACES), gross: gross.toFixed(CENT_PLACES) },
  };
}

export interface ConfirmationParts {
  offer: ApprovedOffer;
  // As the settings have it now: where to pay and whom to call may have changed since the offer
  seller: Seller;
  manager: string;
  terms: DeliveryTerms;
}

export function confirmationContent({ offer, seller, manager, terms: { deliveryTime, deliveryAddress, comment } }: ConfirmationParts): ConfirmationContent {
  const { client, vatPercent } = offer.content;
  // The client's own stands at the head already
  const isElsewhere = deliveryAddress !== null && deliveryAddress !== addressLines(client).join("\n");
  return {
    offerNumber: offer.number, seller, manager, client, vatPercent, deliveryTime, deliveryAddress: isElsewhere ? deliveryAddress : null, comment,
    ...confirmedOrder(offer),
  };
}
