// What a delivery note says (docs/integrations.md, «Накладні»): made of the offer approved, as the confirmation it
// delivers. Each field is named one by one: no price of any kind has a field to come in by, nor a cost, a markup or the
// supplier, which the offer has none of. Pure.
import { type ApprovedOffer, confirmedOrder } from "../confirmations/content.js";
import { otherAddress } from "../documents/german.js";
import type { Recipient, Seller } from "../documents/parties.js";
import type { ListedProduct } from "../documents/product-table.js";

export interface DeliveryNoteContent {
  confirmationNumber: string;
  seller: Seller;
  // «Ihr Ansprechpartner»
  manager: string;
  client: Recipient;
  // null: the client's own
  deliveryAddress: string | null;
  products: ListedProduct[];
}

export interface DeliveryNoteParts {
  confirmationNumber: string;
  offer: ApprovedOffer;
  // As the settings have it now
  seller: Seller;
  manager: string;
  deliveryAddress: string | null;
}

// As ordered, without the prices
export const deliveredProducts = (offer: ApprovedOffer): ListedProduct[] =>
  confirmedOrder(offer).products.map(({ title, features, printNote, quantity }) => ({ title, features, printNote, quantity }));

export function deliveryNoteContent({ confirmationNumber, offer, seller, manager, deliveryAddress }: DeliveryNoteParts): DeliveryNoteContent {
  const { client } = offer.content;
  return { confirmationNumber, seller, manager, client, deliveryAddress: otherAddress(deliveryAddress, client), products: deliveredProducts(offer) };
}
