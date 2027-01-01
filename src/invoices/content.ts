// What an invoice after the delivery says (docs/integrations.md, «Рахунки й оплати»): made of the offer approved, as the
// delivery note it names, and never of the order, which may have changed since. No cost, markup, purchase price or
// supplier can come in: the offer has none (src/offers/content.ts). Each field is named one by one all the same. Pure.
import { type ApprovedOffer, confirmedOrder } from "../confirmations/content.js";
import type { Sum } from "../documents/paper.js";
import type { Recipient, Seller } from "../documents/parties.js";
import type { PricedProduct } from "../documents/product-table.js";
import type { InvoiceTerms } from "./request.js";

export interface InvoiceContent extends InvoiceTerms {
  deliveryNoteNumber: string;
  seller: Seller;
  // «Ihr Ansprechpartner»
  manager: string;
  client: Recipient;
  // null: the offer was given before it was kept
  clientNumber: string | null;
  vatPercent: string;
  products: PricedProduct[];
  sum: Sum;
}

export interface InvoiceParts {
  deliveryNoteNumber: string;
  offer: ApprovedOffer;
  // As the settings have it now: where to pay may have changed since the offer
  seller: Seller;
  manager: string;
  terms: InvoiceTerms;
}

export function invoiceContent({ deliveryNoteNumber, offer, seller, manager, terms: { deliveredOn, paymentDays } }: InvoiceParts): InvoiceContent {
  const { client, clientNumber, vatPercent } = offer.content;
  return { deliveryNoteNumber, seller, manager, client, clientNumber: clientNumber ?? null, vatPercent, deliveredOn, paymentDays, ...confirmedOrder(offer) };
}
